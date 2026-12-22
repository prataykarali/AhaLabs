import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveNvidiaCredentials } from './nvidiaClient';

test('custom AI endpoints require an approved HTTPS base and a user key', (t) => {
  const previousList = process.env.NVIDIA_ALLOWED_BASE_URLS;
  const previousKey = process.env.NVIDIA_API_KEY;
  t.after(() => {
    if (previousList === undefined) delete process.env.NVIDIA_ALLOWED_BASE_URLS;
    else process.env.NVIDIA_ALLOWED_BASE_URLS = previousList;
    if (previousKey === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = previousKey;
  });

  const defaultUrl = 'https://integrate.api.nvidia.com/v1';
  const customUrl = 'https://provider.example/v1';
  process.env.NVIDIA_API_KEY = 'test-server-key';
  delete process.env.NVIDIA_ALLOWED_BASE_URLS;
  assert.deepEqual(resolveNvidiaCredentials(), { apiKey: 'test-server-key', baseUrl: defaultUrl, usedByok: false });
  assert.throws(() => resolveNvidiaCredentials({ baseUrl: customUrl, apiKey: 'test-user-key' }), { status: 403 });

  process.env.NVIDIA_ALLOWED_BASE_URLS = `${customUrl}/, http://insecure.example/v1`;
  assert.throws(() => resolveNvidiaCredentials({ baseUrl: `${customUrl}/other`, apiKey: 'test-user-key' }), { status: 403 });
  assert.throws(() => resolveNvidiaCredentials({ baseUrl: 'http://insecure.example/v1', apiKey: 'test-user-key' }), { status: 403 });
  assert.throws(() => resolveNvidiaCredentials({ baseUrl: customUrl }), { status: 401 });
  assert.deepEqual(resolveNvidiaCredentials({ baseUrl: `${customUrl}/`, apiKey: 'test-user-key' }), {
    apiKey: 'test-user-key', baseUrl: customUrl, usedByok: true,
  });
});
