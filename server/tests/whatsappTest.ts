import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';
if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'whatsappTest.ts.json') throw Error('Isolated test DB required');
process.env.JWT_SECRET ||= randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'whatsapp-data');
for (const name of Object.keys(process.env)) if (name.startsWith('WHATSAPP_')) delete process.env[name];
const { storage } = await import('../db/storage');
const { customersRouter } = await import('../routes/customers');
const { whatsappWebhookRouter, whatsappRawBody } = await import('../routes/whatsapp');
const { defaultDeny } = await import('../middleware/securityGate');
const { migrateMemberships } = await import('../security/memberships');
const { readWhatsAppStore, updateWhatsAppStore } = await import('../services/whatsappStore');
storage.update(db => {
  db.tenants = ['a', 'b'].map(id => ({ ...db.tenants[0], id, status: 'ACTIVE', isArchived: false, selectedServicePlanIds: undefined, erpSubscription: undefined }));
  db.users = ['admin', 'viewer', 'other'].map(id => ({ id, username: id, fullName: id, email: `${id}@example.test`, passwordHash: 'test-only-hash', createdAt: new Date().toISOString(), active: true, role: id === 'viewer' ? 'RAPOR' : 'COMPANY_ADMIN', companyId: id === 'other' ? 'b' : 'a', allowedCompanyIds: [id === 'other' ? 'b' : 'a'] }));
  db.tenantUsers = []; migrateMemberships(db);
  db.customers = [
    { ...db.customers[0], id: 'owned', tenantId: 'a', title: 'Owned', phone: '0537 512 78 10', mobilePhone: '' },
    { ...db.customers[0], id: 'cold', tenantId: 'a', title: 'No session', phone: '05551112233', mobilePhone: '' },
    { ...db.customers[0], id: 'foreign', tenantId: 'b', title: 'Foreign', phone: '0537 512 78 10', mobilePhone: '' },
  ];
});
const app = express();
app.use('/api/webhooks/whatsapp', whatsappRawBody); app.use(express.json()); app.use('/api', defaultDeny);
app.use('/api/webhooks/whatsapp', whatsappWebhookRouter); app.use('/api/customers', customersRouter);
const server = app.listen(0, '127.0.0.1'); await new Promise<void>(r => server.once('listening', r));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tokens = Object.fromEntries(['admin', 'viewer', 'other'].map(userId => [userId, jwt.sign({ userId, tenantId: userId === 'other' ? 'b' : 'a' }, process.env.JWT_SECRET!, { expiresIn: '5m' })]));
const nativeFetch = fetch; let gets = 0, sends = 0, mode = 'success', captured: Record<string, unknown> = {};
let release: (() => void) | undefined;
globalThis.fetch = (async (url, options) => {
  if (!String(url).startsWith('https://graph.facebook.com/')) return nativeFetch(url, options);
  assert.match(String(url), /^https:\/\/graph.facebook.com\/v99\.0\/123456789(?:\?|\/messages$)/);
  if (options?.method !== 'POST') { gets++; return Response.json({ id: '123456789', display_phone_number: '+90 216 555 00 00' }); }
  sends++; captured = JSON.parse(String(options.body));
  if (mode === 'pending') await new Promise<void>(r => { release = r; });
  if (mode === 'timeout') throw new DOMException('secret transport detail', 'TimeoutError');
  if (mode === 'failed') return Response.json({ error: { message: 'secret provider diagnostic' } }, { status: 401 });
  if (mode === 'early') await hook(event([], [{ id: `wamid.test-${sends}`, status: 'delivered' }]));
  return Response.json({ messages: [{ id: `wamid.test-${sends}` }] });
}) as typeof fetch;
const endpoint = (id = 'owned') => `/api/customers/${id}/communication/whatsapp`;
const call = (route: string, user = 'admin', body?: unknown) => nativeFetch(origin + route, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...(tokens[user] ? { Authorization: `Bearer ${tokens[user]}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const event = (messages: unknown[] = [], statuses: unknown[] = [], phoneId = '123456789') => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: phoneId }, messages, statuses } }] }] });
const hook = (payload: unknown, signed = true) => {
  const raw = JSON.stringify(payload); const signature = createHmac('sha256', 'app-secret-test').update(raw).digest('hex');
  return nativeFetch(origin + '/api/webhooks/whatsapp', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(signed ? { 'X-Hub-Signature-256': `sha256=${signature}` } : {}) }, body: raw });
};
try {
  assert.equal((await call(endpoint(), 'anonymous')).status, 401);
  const unavailable = await (await call(endpoint())).json(); assert.equal(unavailable.configured, false);
  assert.equal((await call(endpoint() + '/check', 'admin', {})).status, 503); assert.equal(gets, 0); assert.equal(sends, 0);
  Object.assign(process.env, { WHATSAPP_TENANT_ID: 'a', WHATSAPP_API_VERSION: 'v99.0', WHATSAPP_PHONE_NUMBER_ID: '123456789', WHATSAPP_ACCESS_TOKEN: 'access-token-test', WHATSAPP_APP_SECRET: 'app-secret-test', WHATSAPP_VERIFY_TOKEN: 'verify-token-test' });
  const verify = await nativeFetch(origin + '/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-token-test&hub.challenge=12345');
  assert.equal(verify.status, 200); assert.equal(await verify.text(), '12345');
  assert.equal((await nativeFetch(origin + '/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345')).status, 403);
  assert.equal((await hook(event(), false)).status, 403);
  assert.equal((await call(endpoint('foreign'))).status, 404);
  const other = await (await call(endpoint('foreign'), 'other')).json(); assert.equal(other.configured, false); assert.deepEqual(other.messages, []);
  assert.equal((await call(endpoint() + '/check', 'viewer', {})).status, 403);
  assert.equal((await call(endpoint() + '/send', 'viewer', { body: 'Forbidden', requestId: randomUUID() })).status, 403);
  assert.equal((await call(endpoint() + '/send', 'admin', { body: 'Not verified', requestId: randomUUID() })).status, 409);
  assert.equal((await call(endpoint() + '/check', 'admin', {})).status, 200); assert.equal(gets, 1); assert.equal(sends, 0);
  assert.equal((await call(endpoint('cold') + '/send', 'admin', { body: 'No window', requestId: randomUUID() })).status, 409);
  const incoming = { id: 'wamid.incoming', from: '905375127810', timestamp: String(Math.floor(Date.now() / 1000) - 30), type: 'text', text: { body: 'Bilgi alabilir miyim?' } };
  assert.equal((await hook(event([incoming]))).status, 200); assert.equal((await hook(event([incoming]))).status, 200);
  assert.equal((await hook(event([{ ...incoming, id: 'wrong-phone-id' }], [], '999999999'))).status, 200);
  assert.equal((await hook(event([{ ...incoming, id: 'future', timestamp: String(Math.floor(Date.now() / 1000) + 86400) }]))).status, 200);
  assert.equal(readWhatsAppStore().records.filter(r => r.direction === 'IN').length, 1);
  await call(endpoint());
  const primaryBefore = JSON.stringify(storage.getState());
  const requestId = randomUUID(), data = { body: 'Merhaba, nasıl yardımcı olabiliriz?', requestId, to: '15555550000', tenantId: 'b' };
  const accepted = await (await call(endpoint() + '/send', 'admin', data)).json(); assert.equal(accepted.state, 'ACCEPTED'); assert.equal(sends, 1);
  assert.equal(captured.to, '905375127810'); assert.equal(captured.messaging_product, 'whatsapp'); assert.equal(captured.type, 'text');
  assert.equal((await (await call(endpoint() + '/send', 'admin', data)).json()).state, 'ACCEPTED'); assert.equal(sends, 1);
  assert.equal((await call(endpoint() + '/send', 'admin', { ...data, body: 'Changed' })).status, 409);
  assert.equal((await (await call(endpoint() + '/send', 'admin', { ...data, requestId: randomUUID() })).json()).requestId, requestId); assert.equal(sends, 1);
  await hook(event([], [{ id: 'wamid.test-1', status: 'read' }])); await hook(event([], [{ id: 'wamid.test-1', status: 'sent' }, { id: 'wamid.test-1', status: 'failed' }]));
  const state = await (await call(endpoint())).json(); assert.equal(state.messages.find((m: { id: string }) => m.id === requestId).delivery, 'read');
  for (const secret of ['access-token-test', 'app-secret-test', 'verify-token-test', 'fingerprint']) assert.ok(!JSON.stringify(state).includes(secret));
  mode = 'timeout'; const ambiguous = { body: 'Timeout draft', requestId: randomUUID() };
  const uncertain = await call(endpoint() + '/send', 'admin', ambiguous); assert.equal(uncertain.status, 202); assert.equal((await uncertain.json()).state, 'UNKNOWN');
  const count = sends; assert.equal((await (await call(endpoint() + '/send', 'admin', { ...ambiguous, requestId: randomUUID() })).json()).state, 'UNKNOWN'); assert.equal(sends, count);
  mode = 'pending'; const pendingData = { body: 'Concurrent draft', requestId: randomUUID() }; const pending = call(endpoint() + '/send', 'admin', pendingData);
  const deadline = Date.now() + 3000; while (!release && Date.now() < deadline) await new Promise(r => setTimeout(r, 5)); assert.ok(release);
  assert.equal((await (await call(endpoint() + '/send', 'admin', pendingData)).json()).state, 'PENDING'); const concurrentCount = sends; release(); assert.equal((await (await pending).json()).state, 'ACCEPTED'); assert.equal(sends, concurrentCount);
  mode = 'failed'; const rejected = await (await call(endpoint() + '/send', 'admin', { body: 'Rejected draft', requestId: randomUUID() })).json(); assert.equal(rejected.state, 'FAILED'); assert.ok(!JSON.stringify(rejected).includes('secret'));
  mode = 'early'; const earlyId = randomUUID(); assert.equal((await call(endpoint() + '/send', 'admin', { body: 'Early receipt', requestId: earlyId })).status, 200);
  assert.equal(readWhatsAppStore().records.find(row => row.requestId === earlyId)!.delivery, 'delivered', 'Receipt before HTTP response is reconciled');
  updateWhatsAppStore(s => { for (const row of s.records) if (row.direction === 'IN') row.timestamp = Date.now() - 86400001; });
  assert.equal((await call(endpoint() + '/send', 'admin', { body: 'Expired window', requestId: randomUUID() })).status, 409);
  assert.equal(JSON.stringify(storage.getState()), primaryBefore, 'Accounting and customer DB unchanged');
  const file = `${process.env.DATABASE_PATH}.whatsapp.json`; const bytes = fs.readFileSync(file, 'utf8'); assert.ok(!bytes.includes('access-token-test')); assert.ok(!bytes.includes('app-secret-test'));
  fs.writeFileSync(file, '{corrupt'); const corruptResponse = await call(endpoint()); assert.equal(corruptResponse.status, 503); assert.equal(fs.readFileSync(file, 'utf8'), '{corrupt'); fs.writeFileSync(file, bytes);
  console.warn('whatsappTest: signed raw-body hooks, tenant/RBAC, number verification, 24h window, persistence, duplicate/concurrent/unknown sends, delivery order and immutable financial DB PASS. No external requests.');
} finally { globalThis.fetch = nativeFetch; await new Promise<void>(r => server.close(() => r())); }
