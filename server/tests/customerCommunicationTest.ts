import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';
if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'customerCommunicationTest.ts.json') throw Error('Isolated test DB required');
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'communication-data');
delete process.env.OPENAI_API_KEY; delete process.env.OPENAI_COMMUNICATION_MODEL; delete process.env.OPENAI_OPERATIONS_MODEL;
delete process.env.OPERATIONS_AI_PROVIDER; delete process.env.GROQ_API_KEY; delete process.env.GROQ_OPERATIONS_MODEL;
const { storage } = await import('../db/storage');
const { customersRouter } = await import('../routes/customers');
const { generateCommunicationDraft, validateCommunicationInput } = await import('../services/customerCommunication');
const { answerOperationsQuestion } = await import('../services/operationsAssistant');
const { migrateMemberships } = await import('../security/memberships');
const { communicationEmail, communicationPhone } = await import('../../src/utils/customerCommunicationLinks');
storage.update(db => {
  const template = db.tenants[0];
  db.tenants = ['a', 'b'].map(id => ({ ...template, id, name: `Company ${id}`, status: 'ACTIVE', isArchived: false, selectedServicePlanIds: undefined, erpSubscription: undefined }));
  db.users = ['admin', 'denied'].map(id => ({ id, username: id, fullName: id, email: `${id}@example.test`, passwordHash: 'test-only-unused-hash', createdAt: new Date().toISOString(), active: true, role: id === 'admin' ? 'COMPANY_ADMIN' : 'DEPO', companyId: 'a', allowedCompanyIds: ['a'] }));
  db.tenantUsers = []; migrateMemberships(db);
  db.tenantUsers.find(m => m.userId === 'denied')!.roleIds = [];
  db.customers = [
    { ...db.customers[0], id: 'owned', tenantId: 'a', title: 'Recipient', contactName: 'Contact', balance: 999999, phone: '05551112233', email: 'secret@example.test', taxNumber: '1234567890', notes: 'Private note' },
    { ...db.customers[0], id: 'foreign', tenantId: 'b', title: 'Foreign Secret' },
    { ...db.customers[0], id: 'unowned', tenantId: undefined, title: 'Unowned Secret' },
  ];
});
const app = express(); app.use(express.json()); app.use('/api/customers', customersRouter);
const server = app.listen(0, '127.0.0.1'); await new Promise<void>(r => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/customers`;
const tokens = Object.fromEntries(['admin', 'denied'].map(id => [id, jwt.sign({ userId: id, tenantId: 'a' }, process.env.JWT_SECRET!, { expiresIn: '5m' })]));
const nativeFetch = globalThis.fetch;
const sample = { purpose: 'reply', channel: 'whatsapp', tone: 'professional', context: 'Ürün detaylarını sor.', incomingMessage: 'Teklif alabilir miyim?' } as const;
let providerCalls = 0; let providerMode = 'success'; let captured: Record<string, unknown> = {}; let release: (() => void) | undefined;
globalThis.fetch = (async (url, options) => {
  if (String(url) === 'https://api.groq.com/openai/v1/responses') {
    const request = JSON.parse(String(options?.body));
    assert.equal(((options?.headers || {}) as Record<string, string>).Authorization, 'Bearer test-only-groq');
    assert.equal(options?.redirect, 'error');
    assert.equal(request.model, 'openai/gpt-oss-20b');
    assert.equal(request.store, false);
    assert.deepEqual(request.input, [{ role: 'user', content: 'KDV hakkında hangi resmî kaynağı kontrol etmeliyim?' }]);
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Önizlemeyi açın.' }] }] });
  }
  if (String(url) !== 'https://api.openai.com/v1/responses') return nativeFetch(url, options);
  providerCalls++; captured = JSON.parse(String(options?.body));
  assert.equal(((options?.headers || {}) as Record<string, string>).Authorization, 'Bearer test-only-key');
  if (providerMode === 'pending') await new Promise<void>(r => { release = r; });
  if (providerMode === 'error') return new Response('secret-key provider diagnostic', { status: 401 });
  if (providerMode === 'timeout') throw new DOMException('secret timeout detail', 'TimeoutError');
  if (providerMode === 'malformed') return new Response('{bad json', { status: 200 });
  return Response.json({ status: providerMode === 'incomplete' ? 'incomplete' : 'completed', output: [{ type: 'message', content: providerMode === 'refusal' ? [{ type: 'refusal', refusal: 'no' }] : [{ type: 'output_text', text: 'Merhaba, ürün detaylarını paylaşabilir misiniz?' }] }] });
}) as typeof fetch;
const request = (suffix: string, user = 'admin', data?: unknown) => nativeFetch(base + suffix, { method: data === undefined ? 'GET' : 'POST', headers: { ...(tokens[user] ? { Authorization: `Bearer ${tokens[user]}` } : {}), 'Content-Type': 'application/json' }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
// Existing auth initializes tenant configuration on first use; compare after that bootstrap.
assert.equal((await request('/owned/communication/status')).status, 200);
const before = Object.fromEntries(Object.entries(storage.getState()).map(([key, value]) => [key, JSON.stringify(value)]));
try {
  assert.equal((await request('/owned/communication/status', 'anonymous')).status, 401);
  assert.equal((await request('/owned/communication/status', 'denied')).status, 403);
  assert.equal((await request('/owned/communication/draft', 'anonymous', sample)).status, 401);
  assert.equal((await request('/owned/communication/draft', 'denied', sample)).status, 403);
  for (const id of ['foreign', 'unowned', 'missing']) {
    assert.equal((await request(`/${id}/communication/status`)).status, 404);
    assert.equal((await request(`/${id}/communication/draft`, 'admin', { ...sample, tenantId: 'b' })).status, 404);
  }
  const status = await request('/owned/communication/status'); assert.equal((await status.json()).ready, false); assert.equal(status.headers.get('cache-control'), 'no-store');
  assert.equal((await request('/owned/communication/draft', 'admin', sample)).status, 503); assert.equal(providerCalls, 0);
  for (const bad of [{ ...sample, channel: 'sms' }, { ...sample, context: 'x'.repeat(3001) }, { ...sample, incomingMessage: '' }, { ...sample, tone: {} }, { ...sample, purpose: ['reply'] }, null]) assert.throws(() => validateCommunicationInput(bad));
  process.env.OPENAI_API_KEY = 'test-only-key'; process.env.OPENAI_COMMUNICATION_MODEL = 'test-only-model';
  const response = await request('/owned/communication/draft', 'admin', { ...sample, tenantId: 'b', customerId: 'foreign', balance: 234, recipient: { title: 'Fake' } });
  assert.equal(response.status, 200); assert.match((await response.json()).body, /Merhaba/);
  assert.equal(captured.store, false); assert.equal(captured.model, 'test-only-model');
  const context = JSON.parse(captured.input as string); assert.deepEqual(context.recipient, { title: 'Recipient', contactName: 'Contact' }); assert.equal(context.companyName, 'Company a');
  for (const secret of ['Foreign Secret', 'Unowned Secret', '999999', '05551112233', 'secret@example.test', '1234567890', 'Private note', 'Fake']) assert.ok(!JSON.stringify(captured).includes(secret));
  for (const mode of ['error', 'timeout', 'malformed', 'incomplete', 'refusal']) {
    providerMode = mode;
    await assert.rejects(generateCommunicationDraft(sample, { title: 'Recipient' }, 'Company'), error => {
      assert.ok(error instanceof Error); assert.ok(!error.message.includes('secret')); return true;
    });
  }
  providerMode = 'pending';
  const pending = request('/owned/communication/draft', 'admin', sample);
  const deadline = Date.now() + 3000;
  while (!release && Date.now() < deadline) await new Promise(r => setTimeout(r, 5));
  assert.ok(release, 'Provider request started');
  assert.equal((await request('/owned/communication/draft', 'admin', sample)).status, 429);
  assert.equal((await request('/owned/communication/draft', 'admin', sample)).status, 429, 'Denied request must not release active lock');
  release(); assert.equal((await pending).status, 200);
  providerMode = 'success';
  for (let i = 0; i < 3; i++) assert.equal((await request('/owned/communication/draft', 'admin', sample)).status, 200);
  const callsBeforeLimit = providerCalls; assert.equal((await request('/owned/communication/draft', 'admin', sample)).status, 429); assert.equal(providerCalls, callsBeforeLimit);
  await assert.rejects(() => answerOperationsQuestion([{ role: 'system', content: 'Geçersiz rol' }]), /Sohbet biçimi/);
  process.env.OPENAI_OPERATIONS_MODEL = 'test-operations-model';
  const guideCalls = providerCalls;
  const guide = await answerOperationsQuestion([{ role: 'user', content: 'Fatura aktarımı nasıl yapılır?' }]);
  assert.match(guide.answer, /Hızlı Bilişim → Toplu Fatura Aktarımı/);
  assert.equal(providerCalls, guideCalls);
  const question = [{ role: 'user', content: 'KDV hakkında hangi resmî kaynağı kontrol etmeliyim?' }];
  const assistant = await answerOperationsQuestion(question);
  assert.equal(captured.store, false);
  assert.equal(captured.model, 'test-operations-model');
  assert.deepEqual(captured.input, question);
  assert.match(assistant.answer, /Merhaba/);
  assert.ok(assistant.sources.every(source => new URL(source.url).protocol === 'https:'));
  process.env.OPERATIONS_AI_PROVIDER = 'groq';
  await assert.rejects(() => answerOperationsQuestion(question), /bağlantısı henüz kurulmadı/);
  process.env.GROQ_API_KEY = 'test-only-groq';
  assert.equal((await answerOperationsQuestion(question)).answer, 'Önizlemeyi açın.');
  assert.equal(communicationPhone('0537 512 78 10'), '905375127810'); assert.equal(communicationPhone('5375127810'), '905375127810'); assert.equal(communicationPhone('00905375127810'), '905375127810'); assert.equal(communicationPhone('abc'), '');
  assert.equal(communicationPhone('2165550000'), '902165550000'); assert.equal(communicationPhone('+3512345678'), '3512345678');
  assert.equal(communicationEmail('a@example.com'), 'a@example.com'); assert.equal(communicationEmail('a@example.com?bcc=other@example.com'), ''); assert.equal(communicationEmail('a@example.com\r\nbcc:x@x.com'), '');
  const changed = Object.entries(storage.getState()).filter(([key, value]) => before[key] !== JSON.stringify(value)).map(([key]) => key);
  assert.deepEqual(changed, [], 'No database mutation from drafting, errors or authorization checks');
  console.warn('customerCommunicationTest: auth, RBAC, tenant isolation, data minimization, real provider contract, safe failures, concurrency/rate limits, links and immutable DB PASS.');
} finally { globalThis.fetch = nativeFetch; await new Promise<void>(r => server.close(() => r())); }
