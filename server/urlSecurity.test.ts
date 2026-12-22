import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { test } from 'node:test';
import { assertSafeExternalUrl, fetchSafeExternal, isPrivateOrReservedIp, readBoundedBody } from './urlSecurity';

test('external destinations exclude local and special-use IP ranges', async () => {
  for (const ip of ['127.0.0.1', '100.64.0.1', '198.18.0.1', '169.254.1.1', '::1', 'fe90::1', '::ffff:a00:1', '2002::1']) {
    assert.equal(isPrivateOrReservedIp(ip), true, ip);
  }
  for (const ip of ['1.1.1.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateOrReservedIp(ip), false, ip);
  }
  await assert.rejects(assertSafeExternalUrl('https://[::ffff:a00:1]/'), /restricted|reserved/i);
});

test('outbound connections use the public DNS policy at dial time', async (t) => {
  const lookup = t.mock.method(dns, 'lookup', async () => [
    { address: '93.184.216.34', family: 4 },
    { address: '192.168.0.1', family: 4 },
  ]);
  await assert.rejects(
    fetchSafeExternal('https://fixture.example.net/', { signal: AbortSignal.timeout(1000) }),
    (err: Error) => err.cause instanceof Error && /no usable public DNS records/.test(err.cause.message),
  );
  assert.equal(lookup.mock.callCount(), 1);
});

test('redirects honor the destination policy before sending another request', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response(null, { status: 302, headers: { location: 'https://other.example.net/' } }),
  );
  await assert.rejects(
    fetchSafeExternal('https://source.example.net/', {}, {
      allowHttp: false,
      allowUrl: (url) => url.hostname === 'source.example.net',
    }),
    /outside the allowed destination/,
  );
  assert.equal(fetch.mock.callCount(), 1);
});

test('credentials are not sent to a new origin on redirect', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response(null, { status: 302, headers: { location: 'https://other.example.net/' } }),
  );
  await assert.rejects(
    fetchSafeExternal('https://source.example.net/', { headers: { Authorization: 'Bearer fixture' } }),
    /cross-origin redirects/,
  );
  assert.equal(fetch.mock.callCount(), 1);
});

test('response size is bounded as bytes arrive, including without Content-Length', async () => {
  assert.deepEqual(await readBoundedBody(new Response('text'), 4), Buffer.from('text'));
  await assert.rejects(readBoundedBody(new Response('long response'), 4), /exceeds size limit/);
});
