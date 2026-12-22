import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertHostAiAllowed,
  canUseHostAiQuietly,
  isAuthRequiredForHostAi,
  resetHostAiQuotaForTests,
  resolveHostAiAuthorization,
} from './aiAccessControl';

function mockReq(headers: Record<string, string> = {}, ip = '203.0.113.10') {
  return {
    ip,
    socket: { remoteAddress: ip },
    header(name: string) {
      const lower = name.toLowerCase();
      for (const [k, v] of Object.entries(headers)) {
        if (k.toLowerCase() === lower) return v;
      }
      return undefined;
    },
  } as Parameters<typeof resolveHostAiAuthorization>[0];
}

function saveEnv(t: test.TestContext, keys: string[]) {
  const prev = new Map<string, string | undefined>();
  for (const k of keys) prev.set(k, process.env[k]);
  t.after(() => {
    resetHostAiQuotaForTests();
    for (const [k, v] of prev.entries()) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

test('production defaults to requiring auth for host AI while allowing BYOK without quota', async (t) => {
  saveEnv(t, ['NODE_ENV', 'REQUIRE_AUTH_FOR_HOST_AI', 'HOST_AI_DAILY_LIMIT_PER_USER', 'HOST_AI_DAILY_GLOBAL_LIMIT']);
  resetHostAiQuotaForTests();

  process.env.NODE_ENV = 'production';
  delete process.env.REQUIRE_AUTH_FOR_HOST_AI;
  assert.equal(isAuthRequiredForHostAi(), true);

  // BYOK bypasses auth and quota
  const byokRes = await resolveHostAiAuthorization(mockReq(), { hasByokKey: true });
  assert.deepEqual(byokRes, { allowed: true, mode: 'byok', subject: 'byok' });

  // Missing token is rejected with 401 AUTH_REQUIRED
  await assert.rejects(
    () => assertHostAiAllowed(mockReq()),
    { status: 401, errorCode: 'AUTH_REQUIRED', provider: 'host' }
  );
  assert.equal(await canUseHostAiQuietly(mockReq()), false);

  // Invalid token is rejected with 401 AUTH_REQUIRED
  const badTokenRes = await resolveHostAiAuthorization(mockReq({ 'x-firebase-id-token': 'bad.token.val' }), {
    verifyToken: async () => {
      throw new Error('bad token');
    },
  });
  assert.equal(badTokenRes.allowed, false);
  if (!badTokenRes.allowed) {
    assert.equal(badTokenRes.status, 401);
    assert.equal(badTokenRes.errorCode, 'AUTH_REQUIRED');
  }

  // Valid token is allowed and consumes quota
  process.env.HOST_AI_DAILY_LIMIT_PER_USER = '2';
  const ok1 = await assertHostAiAllowed(mockReq({ 'x-firebase-id-token': 'good.jwt.token' }), {
    verifyToken: async () => ({ uid: 'user_abc' }),
    nowMs: Date.parse('2026-12-22T01:00:00Z'),
  });
  assert.equal(ok1.uid, 'user_abc');

  const ok2 = await canUseHostAiQuietly(mockReq({ 'x-firebase-id-token': 'good.jwt.token' }), {
    verifyToken: async () => ({ uid: 'user_abc' }),
    nowMs: Date.parse('2026-12-22T02:00:00Z'),
  });
  assert.equal(ok2, true);

  // Third request hits daily user limit
  await assert.rejects(
    () =>
      assertHostAiAllowed(mockReq({ 'x-firebase-id-token': 'good.jwt.token' }), {
        verifyToken: async () => ({ uid: 'user_abc' }),
        nowMs: Date.parse('2026-12-22T03:00:00Z'),
      }),
    { status: 429, errorCode: 'QUOTA_EXCEEDED', provider: 'host' }
  );

  // Resets on next UTC day
  const nextDay = await canUseHostAiQuietly(mockReq({ 'x-firebase-id-token': 'good.jwt.token' }), {
    verifyToken: async () => ({ uid: 'user_abc' }),
    nowMs: Date.parse('2026-12-23T00:01:00Z'),
  });
  assert.equal(nextDay, true);
});

test('global quota and zero limit disable host AI cleanly even when anonymous opt-in is enabled', async (t) => {
  saveEnv(t, ['NODE_ENV', 'REQUIRE_AUTH_FOR_HOST_AI', 'HOST_AI_DAILY_LIMIT_PER_USER', 'HOST_AI_DAILY_GLOBAL_LIMIT']);
  resetHostAiQuotaForTests();

  process.env.NODE_ENV = 'production';
  process.env.REQUIRE_AUTH_FOR_HOST_AI = 'false';
  assert.equal(isAuthRequiredForHostAi(), false);

  process.env.HOST_AI_DAILY_LIMIT_PER_USER = '10';
  process.env.HOST_AI_DAILY_GLOBAL_LIMIT = '1';

  const first = await resolveHostAiAuthorization(mockReq({}, '198.51.100.1'), {
    nowMs: Date.parse('2026-12-22T05:00:00Z'),
  });
  assert.equal(first.allowed, true);

  const second = await resolveHostAiAuthorization(mockReq({}, '198.51.100.2'), {
    nowMs: Date.parse('2026-12-22T05:05:00Z'),
  });
  assert.equal(second.allowed, false);
  if (!second.allowed) {
    assert.equal(second.status, 429);
    assert.equal(second.errorCode, 'QUOTA_EXCEEDED');
  }

  process.env.HOST_AI_DAILY_GLOBAL_LIMIT = '0';
  const disabled = await resolveHostAiAuthorization(mockReq({}, '198.51.100.3'), {
    nowMs: Date.parse('2026-12-23T05:05:00Z'),
  });
  assert.equal(disabled.allowed, false);
  if (!disabled.allowed) {
    assert.equal(disabled.status, 429);
    assert.equal(disabled.errorCode, 'QUOTA_EXCEEDED');
  }
});
