import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mock } from 'node:test';
import { findGibUser, GibUserListError } from '../services/gibUserList';

const settings = ['GIB_USER_LIST_URL', 'GIB_USER_LIST_ACCESS_KEY', 'GIB_USER_LIST_SECRET_KEY'] as const;
const originalValues = settings.map(key => process.env[key]);
const identifier = '0123456789';
const firstPath = `/api/v1/einvoice/${identifier}`;
const secondPath = `/api/v1/edespatch/${identifier}`;
const syncHeaders = { 'X-Last-Sync-At': '2026-11-18T06:00:00.0000000Z' };
const requests: { url: URL; headers: Headers }[] = [];
const missing = () => new Response(null, { status: 404, headers: syncHeaders });
let reply: (url: URL) => Response = () => missing();
const transport = mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal);
  requests.push({ url, headers: new Headers(options.headers) });
  return reply(url);
});
const unavailable = (status: number) => (error: unknown) => error instanceof GibUserListError && error.status === status;

try {
  for (const key of settings) delete process.env[key];
  await assert.rejects(findGibUser(identifier), unavailable(503));
  assert.equal(requests.length, 0);

  process.env.GIB_USER_LIST_URL = 'https://registry.example.test';
  reply = () => Response.json({ identifier, title: '  Örnek Cari A.Ş.  ', aliases: [{ value: 'private' }] });
  assert.deepEqual(await findGibUser(identifier), { identifier, title: 'Örnek Cari A.Ş.' });
  assert.equal(requests[0].url.pathname, firstPath);
  assert.equal(requests[0].headers.has('X-Access-Key'), false);

  process.env.GIB_USER_LIST_ACCESS_KEY = 'test-client';
  await assert.rejects(findGibUser(identifier), unavailable(503));
  process.env.GIB_USER_LIST_SECRET_KEY = 'test-secret';
  requests.length = 0;
  reply = url => url.pathname === firstPath ? missing() : Response.json({ identifier, title: 'İrsaliye Carisi' });
  assert.equal((await findGibUser(identifier))?.title, 'İrsaliye Carisi');
  assert.deepEqual(requests.map(({ url }) => url.pathname), [firstPath, secondPath]);
  for (const { url, headers } of requests) {
    assert.equal(headers.get('X-Access-Key'), 'test-client');
    const timestamp = headers.get('X-Timestamp');
    assert.match(timestamp || '', /^\d+$/);
    assert.equal(headers.get('X-Signature'), createHmac('sha256', 'test-secret').update(`GET\n${url.pathname}\n${timestamp}`).digest('hex'));
  }

  reply = () => missing();
  assert.equal(await findGibUser(identifier), null);
  reply = () => Response.json({ identifier: '0123456788', title: 'Başka Cari' });
  await assert.rejects(findGibUser(identifier), unavailable(502));
  reply = () => Response.json({ identifier, title: '' });
  await assert.rejects(findGibUser(identifier), unavailable(502));
  reply = () => new Response(null, { status: 404 });
  await assert.rejects(findGibUser(identifier), unavailable(502));
  reply = () => new Response('unauthorized', { status: 401 });
  await assert.rejects(findGibUser(identifier), unavailable(502));
  reply = () => { throw new TypeError('network error'); };
  await assert.rejects(findGibUser(identifier), unavailable(502));
  console.log('Customer GİB lookup: PASS (exact match, e-İrsaliye fallback, HMAC, missing data and provider failures).');
} finally {
  transport.mock.restore();
  for (const [i, key] of settings.entries()) {
    const value = originalValues[i];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
