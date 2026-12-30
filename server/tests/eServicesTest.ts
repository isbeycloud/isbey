import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import express from 'express';
import { faturaXml } from './fixtures/ublFixtureBuilder';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.E_SERVICE_WEBHOOK_SECRET = randomBytes(48).toString('hex');
const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-eservice-'));
process.env.DATABASE_PATH = path.join(testDirectory, 'test.json');
process.env.ISBEY_DATA_DIR = testDirectory;
const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { migrateMemberships, membershipFor } = await import('../security/memberships');
const { AccountantService } = await import('../services/ai/accountantService');
const { createEServicesRouter } = await import('../routes/e-services');
const { defaultDeny } = await import('../middleware/securityGate');
const { membershipsRouter } = await import('../routes/memberships');
const { requireAuth } = await import('../middleware/authGuards');
const { menuAllowsView } = await import('../../src/data/erpMenus');
const { HizliConnectService } = await import('../services/hizliConnectService');
const { setTenantTokenForTest } = await import('../services/hizliTenantCredentialRegistry');
const { listHizliProviderDocuments } = await import('../services/hizliDocumentDirectory');
const { transferJobsRouter } = await import('../routes/transferJobs');
const { getTransferQueue } = await import('../services/transferQueue');
const { startTransferWorker } = await import('../services/transferQueueWorker');
storage.update(db => {
  const template = db.tenants[0];
  db.tenants = ['a', 'b'].map(id => ({ ...template, id, name: id, taxNumber: id === 'a' ? '1234567890' : '1234567891', status: 'ACTIVE', isArchived: false,
    erpSubscription: { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' } }));
  db.users = ['admin', 'a', 'b', 'accountant'].map(id => ({ id, username: id, fullName: id, email: `${id}@example.test`, active: true,
    role: id === 'admin' ? 'SUPER_ADMIN' : id === 'accountant' ? 'MUHASEBE' : 'COMPANY_ADMIN', companyId: id === 'b' ? 'b' : 'a', allowedCompanyIds: [id === 'b' ? 'b' : 'a'], passwordHash: '', createdAt: new Date().toISOString() }));
  db.tenantUsers = []; migrateMemberships(db); db.eServiceApplications = [];
  // Stale portfolio rows and legacy company lists must not grant access.
  db.users.find(u => u.id === 'accountant')!.allowedCompanyIds = ['a', 'b'];
  db.accountantClients = [{ id: 'stale', tenantId: 'b', accountantUserId: 'accountant' } as any];
  db.tenantEinvoiceSettings = ['a', 'b'].map(id => ({ id, tenantId: id, providerId: 'HIZLI', environment: 'TEST', senderIdentifier: db.tenants.find(t => t.id === id)!.taxNumber,
    integrationEnabled: true, status: 'ACTIVE', createdAt: '', updatedAt: '' }));
});
const tokens = Object.fromEntries(storage.getState().users.map(u => [u.id, generateToken(u, u.companyId)]));
const app = express(); app.use(express.json()); app.use('/api', defaultDeny);
app.use('/api/members', membershipsRouter);
app.get('/api/customers', requireAuth, (_req, res) => res.json({ success: true }));
app.get('/api/v1/customers', requireAuth, (_req, res) => res.json({ success: true }));
app.get('/api/products', requireAuth, (_req, res) => res.json({ success: true }));
app.use('/api/e-services', createEServicesRouter());
app.use('/api/transfer-jobs', transferJobsRouter);
let checkoutOrder: any;
app.use('/api/enabled', createEServicesRouter({ createCheckout: async order => { checkoutOrder = order; return { url: 'https://payments.example.test/checkout' }; } }));
const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
let checks = 0;
async function call(url: string, user: string, method = 'GET', body?: unknown, status = 200, headers: Record<string, string> = {}) {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(tokens[user] ? { Authorization: `Bearer ${tokens[user]}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await r.json(); assert.equal(r.status, status, `${method} ${url}: ${JSON.stringify(json)}`); checks++; return json;
}
const root = '/api/e-services';
try {
  const ownerMembership = { roleIds: ['role-company-admin'], status: 'active', isOwner: true };
  await call('/api/members/b/memberships/b', 'admin', 'PUT', { roleIds: ['role-company-admin'], status: 'active', allowedMenuIds: ['stok'] });
  await call('/api/customers', 'b', 'GET', undefined, 403);
  await call('/api/v1/customers', 'b', 'GET', undefined, 403);
  await call('/api/products', 'b');
  assert.equal(menuAllowsView(['stok'], 'cari'), false);
  assert.equal(menuAllowsView(['stok'], 'hizmetler'), true);
  await call('/api/members/b/memberships/b', 'admin', 'PUT', { roleIds: ['role-company-admin'], status: 'active', allowedMenuIds: ['platform-admin'] }, 400);
  await call('/api/members/b/memberships/b', 'admin', 'PUT', { roleIds: ['role-company-admin'], status: 'active', allowedMenuIds: null });
  await call('/api/customers', 'b');
  const plan = storage.getState().subscriptionPlans!.find(p => p.status === 'ACTIVE')!;
  await call(`${root}/plan-requests`, 'a', 'POST', { planId: plan.id, period: 'INVALID' }, 400);
  await call(`${root}/plan-requests`, 'a', 'POST', { planId: plan.id, period: 'YEARLY', amount: 1, tenantId: 'b' }, 201);
  const planRequest = storage.getState().servicePlanRequests![0];
  assert.equal(planRequest.tenantId, 'a'); assert.equal(planRequest.amount, plan.yearlyPrice);
  await call(`${root}/plan-requests`, 'a', 'POST', { planId: plan.id, period: 'YEARLY' }, 400);
  assert.equal((await call(`${root}/plan-requests`, 'b')).requests.length, 0);
  await call('/api/members/a/memberships/a', 'admin', 'PUT', ownerMembership);
  await call('/api/members/a/memberships/b', 'admin', 'PUT', ownerMembership);
  assert.equal(storage.getState().tenantUsers!.filter(m => m.userId === 'a' && m.isOwner).length, 2);
  await call('/api/members/b/memberships/b', 'a', 'PUT', ownerMembership, 403);
  await call('/api/members/b/memberships/b', 'admin', 'PUT', { ...ownerMembership, roleIds: ['role-accountant'] }, 400);
  await call(`${root}/applications`, '', 'GET', undefined, 401);
  const input = { contactName: 'Test', email: 'test@example.test', phone: '05555555555', services: ['EFATURA'], consent: true, tenantId: 'b', amountMinor: 1, status: 'PAID' };
  await call(`${root}/applications`, 'a', 'POST', { ...input, consent: false }, 400);
  const { application: a } = await call(`${root}/applications`, 'a', 'POST', input, 201);
  assert.equal(a.tenantId, 'a'); assert.equal(a.status, 'SUBMITTED'); assert.equal(a.amountMinor, undefined);
  await call(`${root}/applications`, 'a', 'POST', input, 400);
  assert.equal((await call(`${root}/applications`, 'b')).applications.length, 0);
  await call(`${root}/applications/${a.id}/quote`, 'a', 'POST', { amountMinor: 10000 }, 403);
  await call(`${root}/applications/${a.id}/quote`, 'admin', 'POST', { amountMinor: -1 }, 400);
  const { application: quoted } = await call(`${root}/applications/${a.id}/quote`, 'admin', 'POST', { amountMinor: 10000 });
  await call(`${root}/applications/${a.id}/quote`, 'admin', 'POST', { amountMinor: 20000 }, 400);
  await call(`${root}/applications/${a.id}/checkout`, 'b', 'POST', {}, 404);
  await call(`${root}/applications/${a.id}/checkout`, 'a', 'POST', {}, 503);
  await call(`/api/enabled/applications/${a.id}/checkout`, 'a', 'POST', { amountMinor: 1 });
  assert.equal(checkoutOrder.amountMinor, 10000); assert.equal(checkoutOrder.orderId, quoted.orderId);
  const callback = { orderId: quoted.orderId, amountMinor: 10000, currency: 'TRY', reference: 'payment-1', timestamp: Date.now() };
  const sign = (c: typeof callback) => createHmac('sha256', process.env.E_SERVICE_WEBHOOK_SECRET!).update(JSON.stringify([c.orderId, c.amountMinor, c.currency, c.reference, c.timestamp])).digest('hex');
  await call(`${root}/payment-callback`, '', 'POST', callback, 401);
  await call(`${root}/payment-callback`, '', 'POST', { ...callback, amountMinor: 1 }, 401, { 'x-payment-signature': sign(callback) });
  const wrong = { ...callback, amountMinor: 1 };
  await call(`${root}/payment-callback`, '', 'POST', wrong, 400, { 'x-payment-signature': sign(wrong) });
  await call(`${root}/payment-callback`, '', 'POST', callback, 200, { 'x-payment-signature': sign(callback) });
  await call(`${root}/payment-callback`, '', 'POST', callback, 200, { 'x-payment-signature': sign(callback) });
  assert.equal(storage.getState().eServiceApplications?.[0].status, 'PAID');
  // 2026-10-16: e-Dönüşüm başvurusu ÖDENDİYSE karar kaydı oluşur (kilit açılır).
  // Başvuru ödemesiz karar yerine GEÇMEZ; ödeme kararı netleştirir (ücretli geçiş).
  assert.equal(storage.getState().tenants.find(t => t.id === 'a')!.edonusumChoice, 'E_DONUSUM');
  assert.ok(storage.getState().tenants.find(t => t.id === 'a')!.edonusumChoiceAt, 'karar anı yazılmalı');
  assert.equal(menuAllowsView(storage.getState().tenantUsers!.find(m => m.userId === 'a' && m.tenantId === 'a')!.allowedMenuIds, 'edonusum'), true, 'e-Dönüşüm menü kapsamı açılmalı');
  await call(`${root}/applications/${a.id}/checkout`, 'a', 'POST', {}, 409);
  const expired = { ...callback, timestamp: Date.now() - 600_000 };
  await call(`${root}/payment-callback`, '', 'POST', expired, 401, { 'x-payment-signature': sign(expired) });
  assert.deepEqual(AccountantService.getClients('accountant').map(c => c.tenantId), ['a']);
  assert.equal(AccountantService.isAccountantAuthorizedForTenant('accountant', 'b'), false);
  storage.update(db => { membershipFor(db, 'accountant', 'a')!.status = 'passive'; });
  assert.equal(AccountantService.getClients('accountant').length, 0);
  assert.equal(AccountantService.isAccountantAuthorizedForTenant('accountant', 'a'), false);
  setTenantTokenForTest('a', true, 'only-a'); setTenantTokenForTest('b', true, 'only-b');
  const usedTokens: string[] = [];
  HizliConnectService.getDocumentList = async (_params, token) => { usedTokens.push(token); return { success: true, documents: [{ DocumentId: 'INV1', UUID: 'uuid', password: 'must-not-leak' }] }; };
  const history = '?startDate=2026-01-01&endDate=2026-01-31';
  const result = await call(`${root}/invoice-history${history}&tenantId=b`, 'a');
  assert.equal(result.documents[0].number, 'INV1'); assert.equal(result.documents[0].password, undefined);
  await call(`${root}/invoice-history${history}`, 'b'); assert.deepEqual(usedTokens, ['only-a', 'only-b']);
  await call(`${root}/invoice-history?startDate=wrong&endDate=wrong`, 'a', 'GET', undefined, 400);
  storage.update(db => { db.tenantEinvoiceSettings![0].senderIdentifier = '1234567891'; });
  await call(`${root}/invoice-history${history}`, 'a', 'GET', undefined, 409);
  assert.deepEqual(usedTokens, ['only-a', 'only-b'], 'Yanlış gönderici kimliğiyle sağlayıcı çağrılmamalı.');
  storage.update(db => { db.tenantEinvoiceSettings![0].senderIdentifier = '1234567890'; });
  const uuid = 'a1b2c3d4-1111-4222-8333-012345678901', number = 'IMP2026000000001';
  const dates = { startDate: '2026-01-01', endDate: '2026-01-31' };
  const importPath = `${root}/invoice-history/import`;
  await call(importPath, 'b', 'POST', { uuid, ...dates }, 409); // other firm's test connection cannot import
  await call(importPath, '', 'POST', { uuid, ...dates }, 401);
  await call(importPath, 'a', 'POST', { uuid, ...dates }, 409); // test account cannot create financial records
  HizliConnectService.login = async () => { throw new Error('Provider login must stay mocked'); };
  HizliConnectService.utilEncrypt = async () => { throw new Error('Provider credentials must stay mocked'); };
  process.env.HIZLI_BILISIM_ALLOW_PROD = 'true'; // Isolated process; all provider operations used below are mocked.
  storage.update(db => {
    db.tenantEinvoiceSettings![0].environment = 'PRODUCTION';
    db.customers.push({ ...db.customers[0], id: 'import-customer', tenantId: 'a', companyId: 'a', taxNumber: '1234567892', currency: 'TRY', active: true, deletedAt: undefined });
  });
  setTenantTokenForTest('a', false, 'only-live-a');
  let envelope = 1300, localReference = '';
  let providerUuid = uuid, providerNumber = number, buyerTax = '1234567892';
  HizliConnectService.getDocumentList = async (params, token, isTest) => {
    assert.equal(params.appType, 2); assert.equal(token, 'only-live-a'); assert.equal(isTest, false);
    return { success: true, documents: [{ DocumentId: providerNumber, UUID: providerUuid, EnvelopeStatus: envelope, StatusExp: 'Otomatik Onaylandı', LocalReferenceId: localReference }] };
  };
  let supplier = '1234567891', files = 0;
  let lineName = 'Kalem', lineCode = 'A', lineBarcode: string | undefined;
  HizliConnectService.getDocumentFile = async (kind, ettn, format, draft, token, isTest) => {
    assert.deepEqual([kind, ettn, format, draft, token, isTest], [2, providerUuid, 'XML', false, 'only-live-a', false]); files++;
    return { success: true, format, content: faturaXml({ uuid: providerUuid, belgeNo: providerNumber, tarih: '2026-01-15', saticiVkn: supplier, saticiUnvan: 'Satıcı', aliciVkn: buyerTax, aliciUnvan: 'Alıcı', parasalToplamlar: true, satirlar: [{ no: '1', ad: lineName, kod: lineCode, barkod: lineBarcode, miktar: 2, fiyat: 50, kdv: 20 }] }).replace('>ALIS<', '>SATIS<') };
  };
  const stockBefore = structuredClone(storage.getState().stockMovements);
  const initial = await call(`${root}/invoice-history${history}`, 'a');
  assert.equal(initial.documents[0].erpState, 'MISSING');
  envelope = 1100;
  await call(importPath, 'a', 'POST', { uuid, ...dates }, 409);
  assert.equal(files, 0);
  envelope = 1300;
  storage.update(db => { db.invoices.push({ ...db.invoices[0], id: 'legacy-import', tenantId: 'a', companyId: 'a', type: 'SALES', invoiceNo: 'LEGACY', eInvoiceUUID: undefined }); });
  localReference = 'LEGACY';
  assert.equal((await call(`${root}/invoice-history${history}`, 'a')).documents[0].erpState, 'CONFLICT');
  await call(importPath, 'a', 'POST', { uuid, ...dates }, 409);
  assert.equal(files, 0);
  localReference = '';
  await call(importPath, 'a', 'POST', { uuid, ...dates }, 409); // wrong issuer XML
  assert.equal(storage.getState().invoices.some(i => i.eInvoiceUUID === uuid), false);
  supplier = '1234567890';
  await call(importPath, 'a', 'POST', { uuid, ...dates, tenantId: 'b' }, 409);
  const pair = await Promise.all([call(importPath, 'a', 'POST', { uuid, ...dates, tenantId: 'a' }), call(importPath, 'a', 'POST', { uuid, ...dates })]);
  assert.deepEqual(pair.map(r => r.outcome).sort(), ['EXISTS', 'IMPORTED']);
  const saved = storage.getState().invoices.filter(i => i.eInvoiceUUID === uuid);
  assert.equal(saved.length, 1); assert.equal(saved[0].tenantId, 'a'); assert.equal(saved[0].invoiceNo, number); assert.equal(saved[0].grandTotal, 120); assert.equal(saved[0].eInvoiceStatus, 'SENT');
  const moves = storage.getState().currentTransactions.filter(t => t.relatedInvoiceId === saved[0].id);
  assert.equal(moves.length, 1); assert.equal(moves[0].debit, 120);
  assert.deepEqual(storage.getState().stockMovements, stockBefore);
  assert.equal((await call(`${root}/invoice-history${history}`, 'a')).documents[0].erpState, 'EXISTS');
  const bulkPath = `${root}/invoice-history/bulk-import`;
  await call(bulkPath, 'a', 'POST', { tenantId: 'b', uuids: [uuid], ...dates }, 409);
  await call(bulkPath, 'a', 'POST', { tenantId: 'a', uuids: [uuid, uuid], ...dates }, 400);
  const repeated = await call(bulkPath, 'a', 'POST', { tenantId: 'a', uuids: [uuid], ...dates });
  assert.equal(repeated.results[0].outcome, 'done');
  assert.equal(storage.getState().invoices.filter(i => i.eInvoiceUUID === uuid).length, 1);
  Object.assign(process.env, { HIZLI_BILISIM_TENANT_ID: 'a', HIZLI_BILISIM_VKN: '1234567890',
    HIZLI_BILISIM_API_KEY: 'fixture', HIZLI_BILISIM_SECRET_KEY: 'fixture', HIZLI_BILISIM_WS_USERNAME: 'fixture', HIZLI_BILISIM_WS_PASSWORD: 'fixture' });
  HizliConnectService.utilEncrypt = async () => ({ success: true, hashedUsername: 'fixture', hashedPassword: 'fixture' });
  HizliConnectService.login = async () => ({ success: true, token: 'only-live-a', vkn: '1234567890', message: 'Fixture' });
  const registry = () => listHizliProviderDocuments('a', 'outgoing-invoice', dates.startDate, dates.endDate, true);
  const linked = await registry();
  assert.equal(linked.transferEnabled, true);
  assert.deepEqual(linked.documents[0].transfer, { state: 'done', invoiceId: saved[0].id });
  const readOnly = await listHizliProviderDocuments('a', 'outgoing-invoice', dates.startDate, dates.endDate, false);
  assert.equal(readOnly.transferEnabled, false);
  assert.equal(readOnly.documents[0].transfer, undefined);
  providerUuid = 'a1b2c3d4-1111-4222-8333-012345678902';
  providerNumber = 'IMP2026000000002';
  buyerTax = '1234567893';
  storage.update(db => {
    db.customers.push({ ...db.customers[0], id: 'manual-buyer', tenantId: 'a', companyId: 'a', taxNumber: '', nationalId: '', currency: 'TRY', active: true, deletedAt: undefined });
    const product = { ...db.products[0], code: 'MANUAL-1', unit: 'C62', active: true, variants: [], deletedAt: undefined };
    db.products.push({ ...product, id: 'manual-product', tenantId: 'a', companyId: 'a' },
      { ...product, id: 'foreign-product', tenantId: 'b', companyId: 'b' });
  });
  const queueApi = '/api/transfer-jobs';
  const previewInput = { tenantId: 'a', direction: 'outgoing', ...dates };
  const preview = async (productId?: string, customerId = 'manual-buyer', robot = false) => {
    const matches = productId ? { customerId, lines: [{ lineNo: '1', productId }] } : undefined;
    const { data } = await call(`${queueApi}/invoice-preview`, 'a', 'POST',
      { ...previewInput, robot, documents: [{ id: providerUuid, matches }] });
    return data[0];
  };
  await call(`${queueApi}/invoice-preview`, 'b', 'POST', { ...previewInput, documents: [{ id: providerUuid }] }, 409);
  const pending = await preview();
  assert.equal(pending.state, 'review');
  assert.equal(pending.matching.party.taxNumber, buyerTax);
  assert.deepEqual(pending.matching.lines.map((line: { lineNo: string; code: string }) => [line.lineNo, line.code]), [['1', 'A']]);
  assert.equal((await preview('foreign-product')).state, 'review');
  assert.equal((await preview('manual-product', 'import-customer')).state, 'review');
  const approved = await preview('manual-product');
  assert.equal(approved.state, 'ready', approved.issue);
  assert.ok(approved.revision);
  assert.equal(storage.getState().invoices.some(invoice => invoice.eInvoiceUUID === providerUuid), false);
  const matches = { customerId: 'manual-buyer', lines: [{ lineNo: '1', productId: 'manual-product' }] };
  const queueItem = { id: providerUuid, ...dates, matches };
  await call(queueApi, 'a', 'POST', { ...previewInput, requestId: randomUUID(), items: [queueItem] }, 400);
  const enqueue = async (revision: string, item = queueItem) => {
    const { job } = await call(queueApi, 'a', 'POST', { ...previewInput, requestId: randomUUID(),
      items: [{ ...item, revision }] }, 202);
    for (let attempt = 0; attempt < 20; attempt++) {
      const { jobs } = await call(queueApi, 'a');
      const running = jobs.find((candidate: { id: string }) => candidate.id === job.id);
      if (running.status === 'completed') return running.results[0];
      await pause(100);
    }
    assert.fail('Fatura aktarım kuyruğu zamanında tamamlanmadı.');
  };
  startTransferWorker();
  const stockBeforeMatch = structuredClone(storage.getState().stockMovements);
  assert.equal((await enqueue('0'.repeat(64))).outcome, 'review');
  assert.equal(storage.getState().invoices.some(invoice => invoice.eInvoiceUUID === providerUuid), false);
  const imported = await enqueue(approved.revision);
  assert.equal(imported.outcome, 'imported', imported.message);
  const matched = storage.getState().invoices.find(invoice => invoice.eInvoiceUUID === providerUuid);
  assert.equal(matched?.customerId, matches.customerId);
  assert.equal(matched?.items[0].productId, 'manual-product');
  assert.equal(matched?.grandTotal, 120);
  assert.equal(storage.getState().currentTransactions.find(row => row.relatedInvoiceId === matched?.id)?.debit, 120);
  assert.deepEqual(storage.getState().stockMovements, stockBeforeMatch);
  providerUuid = 'a1b2c3d4-1111-4222-8333-012345678903';
  providerNumber = 'IMP2026000000003';
  assert.equal((await preview()).state, 'review');
  const suggested = await preview(undefined, undefined, true);
  assert.equal(suggested.state, 'ready', suggested.issue);
  assert.deepEqual(suggested.robotMatches, matches);
  assert.equal(suggested.matching.party.matchedBy, 'history');
  assert.equal(suggested.matching.lines[0].matchedBy, 'history');
  assert.equal((await preview('manual-product')).revision, suggested.revision);
  assert.equal(storage.getState().invoices.some(invoice => invoice.eInvoiceUUID === providerUuid), false);
  const robotImport = await enqueue(suggested.revision, { id: providerUuid, ...dates, matches: suggested.robotMatches });
  assert.equal(robotImport.outcome, 'imported', robotImport.message);
  const robotInvoice = storage.getState().invoices.find(invoice => invoice.eInvoiceUUID === providerUuid);
  assert.equal(robotInvoice?.customerId, 'manual-buyer');
  assert.equal(robotInvoice?.items[0].productId, 'manual-product');
  assert.deepEqual(storage.getState().stockMovements, stockBeforeMatch);

  providerUuid = 'a1b2c3d4-1111-4222-8333-012345678904';
  providerNumber = 'IMP2026000000004';
  buyerTax = '1234567892';
  lineName = '  Robot  Ürün ';
  lineCode = 'OTHER-1';
  storage.update(db => {
    const product = { ...db.products.find(card => card.id === 'manual-product')!, name: 'ROBOT ÜRÜN', barcode: '' };
    db.products.push({ ...product, id: 'robot-a', code: 'ROBOT-A' },
      { ...product, id: 'robot-b', code: 'ROBOT-B', tenantId: 'b', companyId: 'b' });
  });
  const unique = await preview(undefined, undefined, true);
  assert.equal(unique.state, 'ready', unique.issue);
  assert.equal(unique.matching.party.matchedBy, 'tax-id');
  assert.equal(unique.matching.lines[0].matchedBy, 'name-unit');
  assert.deepEqual(unique.robotMatches, { lines: [{ lineNo: '1', productId: 'robot-a' }] });
  const manualFirst = await preview('manual-product', 'import-customer', true);
  assert.equal(manualFirst.state, 'ready');
  assert.equal(manualFirst.matching.lines[0].matchedBy, 'manual');
  assert.deepEqual(manualFirst.robotMatches, {});
  storage.update(db => {
    const product = db.products.find(card => card.id === 'robot-a')!;
    db.products.push({ ...product, id: 'robot-conflict', code: 'ROBOT-CONFLICT', barcode: '8691234567890' });
  });
  const ambiguousName = await preview(undefined, undefined, true);
  assert.equal(ambiguousName.state, 'review');
  assert.match(ambiguousName.matching.lines[0].issue, /birden fazla aktif stok kartı/);
  assert.deepEqual(ambiguousName.robotMatches, {});
  lineCode = 'ROBOT-A'; lineBarcode = '8691234567890';
  const ambiguousCodes = await preview(undefined, undefined, true);
  assert.equal(ambiguousCodes.state, 'review');
  assert.match(ambiguousCodes.matching.lines[0].issue, /kod veya barkod birden fazla/);
  assert.deepEqual(ambiguousCodes.robotMatches, {});
  lineCode = 'OTHER-1';
  const directBarcode = await preview(undefined, undefined, true);
  assert.equal(directBarcode.state, 'ready', directBarcode.issue);
  assert.equal(directBarcode.matching.lines[0].matchedBy, 'product-code');
  assert.deepEqual(directBarcode.robotMatches, {});
  storage.update(db => { delete db.tenantEinvoiceSettings![0].integrationEnabled; });
  assert.equal((await registry()).transferEnabled, true, 'bayrağı hiç yazılmamış aktif bağlantı seçim/aktarımı açmalı');
  storage.update(db => { db.tenantEinvoiceSettings![0].integrationEnabled = false; });
  assert.equal((await registry()).transferEnabled, false);
  await call(`${root}/invoice-history${history}`, 'a', 'GET', undefined, 409);
  console.log(`e-Service applications, payment and portfolio: ${checks} HTTP checks PASS`);
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
  getTransferQueue().close();
}
