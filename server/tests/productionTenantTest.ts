import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import axios from 'axios';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.DATABASE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-production-')), 'database.json');
const { storage } = await import('../db/storage');
const { tenantContext } = await import('../db/tenantConfiguration');
const { generateToken } = await import('../routes/auth');
const { requireAuth } = await import('../middleware/authGuards');
const { settingsRouter } = await import('../routes/settings');
const { v1EinvoiceSettingsRouter } = await import('../routes/v1/e-invoice-settings');
const { v1InvoicesRouter } = await import('../routes/v1/invoices');
const { companiesRouter } = await import('../routes/companies');
const { hizliBilisimRouter } = await import('../routes/hizli-bilisim');
const { migrateMemberships } = await import('../security/memberships');
const { subscriptionState, validSubscriptionDates } = await import('../security/erpSubscription');
const { dispatchHizliInvoice } = await import('../services/hizliInvoiceDispatch');
const { HizliConnectService } = await import('../services/hizliConnectService');
const { ensureTenantToken } = await import('../services/hizliTenantCredentialRegistry');
const { decryptSecret } = await import('../security/credentialVault');
const { HizliBilisimClient } = await import('../services/hizliBilisim/hizliBilisimClient');
storage.update(db => {
  const t = db.tenants[0], u = db.users[0];
  db.tenants = ['a', 'b'].map((id, i) => ({ ...t, id, name: id, title: id, taxNumber: `123456789${i}`, status: 'ACTIVE', isArchived: false, externalCustomerId: undefined,
    erpSubscription: { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' } }));
  db.users = ['admin', 'a', 'b'].map(id => ({ ...u, id, username: id, active: true, role: id === 'admin' ? 'SUPER_ADMIN' : 'COMPANY_ADMIN', companyId: id === 'admin' ? 'a' : id, allowedCompanyIds: [id === 'admin' ? 'a' : id] }));
  db.tenantUsers = []; db.tenantConfigurations = {}; migrateMemberships(db);
  db.externalCustomers = [{ id: 'ext-a', externalId: 'provider-a', provider: 'HIZLI_BILISIM', taxNumber: '1234567890', companyName: 'A', title: 'A', taxOffice: '', contactName: '', phone: '', email: '', status: 'NEW', registeredAt: '', syncedAt: '' }];
});
const token = (id: string) => generateToken(storage.getState().users.find(u => u.id === id)!, id === 'admin' ? 'a' : id);
const app = express(); app.use(express.json());
app.use('/settings', settingsRouter); app.use('/companies', companiesRouter); app.use('/hizli', hizliBilisimRouter);
app.use('/einvoice', v1EinvoiceSettingsRouter);
app.use('/invoices', v1InvoicesRouter);
app.post('/sequence', requireAuth, async (_req, res) => {
  const value = await storage.runTransaction(async draft => {
    await new Promise(resolve => setTimeout(resolve, 5));
    return storage.nextSequenceInTransaction(draft, 'TEST');
  });
  res.json({ value });
});
const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
let checks = 0;
async function call(url: string, id: string, method = 'GET', body?: any, status = 200) {
  const response = await fetch(base + url, { method, headers: { Authorization: `Bearer ${token(id)}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await response.json(); assert.equal(response.status, status, `${url}: ${JSON.stringify(json)}`); checks++; return json;
}
try {
  await tenantContext.run('a', () => storage.runTransaction(draft => {
    draft.invoices.push({ id: 'address-fixture', tenantId: 'a', status: 'DRAFT', eInvoiceStatus: 'DRAFT', grandTotal: 120,
      hizliModel: { customer: { IdentificationID: '12345678901' } } } as any);
  }));
  const address = { StreetName: 'Fixture street', CityName: 'ADANA', CitySubdivisionName: 'SEYHAN', CountryName: 'TÜRKİYE', grandTotal: 999, IdentificationID: 'other' };
  await call('/invoices/address-fixture/recipient-address', 'b', 'PATCH', address, 404);
  await call('/invoices/address-fixture/recipient-address', 'a', 'PATCH', { ...address, StreetName: '' }, 400);
  await call('/invoices/address-fixture/recipient-address', 'a', 'PATCH', address);
  await tenantContext.run('a', () => storage.runTransaction(draft => {
    const inv = draft.invoices.find(i => i.id === 'address-fixture')!;
    assert.equal(inv.grandTotal, 120); assert.equal((inv as any).hizliModel.customer.IdentificationID, '12345678901');
    assert.equal((inv as any).hizliModel.customer.CityName, 'ADANA'); inv.eInvoiceStatus = 'SENDING';
  }));
  await call('/invoices/address-fixture/recipient-address', 'a', 'PATCH', address, 409);
  await tenantContext.run('a', async () => {
    await storage.runTransaction(draft => {
      draft.invoices.push({ ...draft.invoices[0], id: 'dispatch-fixture', tenantId: 'a', status: 'DRAFT', eInvoiceStatus: 'DRAFT' } as any);
    });
    const originalSend = HizliConnectService.sendInvoice;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    let sends = 0;
    HizliConnectService.sendInvoice = async () => { sends++; started(); await gate; return { success: false, requiresReconciliation: true }; };
    try {
      const first = dispatchHizliInvoice('dispatch-fixture', 'a');
      await ready;
      await assert.rejects(dispatchHizliInvoice('dispatch-fixture', 'a'), /işlemde/);
      release(); await first;
      await assert.rejects(dispatchHizliInvoice('dispatch-fixture', 'a'), /işlemde/);
      assert.equal(sends, 1);
      assert.equal(storage.getState().invoices.find(i => i.id === 'dispatch-fixture')?.eInvoiceStatus, 'SENDING');
      await assert.rejects(dispatchHizliInvoice('dispatch-fixture', 'b'), /bulunamadı/);
    } finally { release(); HizliConnectService.sendInvoice = originalSend; }
  });
  await call('/einvoice/settings', 'a', 'PUT', { providerId: 'HIZLI_TEKNOLOJI', defaultInvoicePrefix: 'btf' });
  assert.equal((await call('/einvoice/settings', 'a')).settings.defaultInvoicePrefix, 'BTF');
  assert.equal((await call('/einvoice/settings', 'b')).settings.defaultInvoicePrefix, undefined);
  await call('/einvoice/settings', 'a', 'PUT', { defaultInvoicePrefix: 'TOOLONG' }, 400);
  await call('/einvoice/settings', 'a', 'PUT', { autoSendToGib: false });
  assert.equal((await call('/einvoice/settings', 'a')).settings.defaultInvoicePrefix, 'BTF');
  const bBefore = await call('/settings', 'b');
  await call('/settings/company', 'a', 'PUT', { title: 'Only A', id: 'b' });
  await call('/settings/system', 'a', 'PUT', { receiptFooter: 'A footer' });
  assert.equal((await call('/settings', 'a')).company.title, 'Only A');
  assert.equal((await call('/settings', 'b')).company.title, bBefore.company.title);
  assert.equal((await call('/settings', 'b')).settings.receiptFooter, bBefore.settings.receiptFooter);
  assert.equal((await call('/settings', 'a')).company.id, 'a');
  await call('/companies/b', 'a', 'PUT', { title: 'Attack' }, 403);
  const values = await Promise.all(Array.from({ length: 8 }, () => call('/sequence', 'a', 'POST', {})));
  assert.equal(new Set(values.map(v => v.value)).size, 8);
  assert.ok((await call('/sequence', 'b', 'POST', {})).value.endsWith('000001'));
  const year = new Date().getFullYear();
  await call('/settings/sequences', 'a', 'PUT', { sequences: { TEST: { prefix: 'TES', year, lastNumber: 0, length: 6 } } }, 400);
  const sync = '/companies/a/hizli-portfolio-sync';
  const initialDetail = await call('/companies/a', 'admin');
  assert.equal(initialDetail.details.hizliIntegration.poolMatched, false);
  await call(sync, 'a', 'POST', undefined, 403);
  storage.update(db => {
    db.tenants[0].taxNumber = '123.456.7890';
    db.tenants[0].externalProvider = 'HIZLI_BILISIM';
    db.tenants[0].externalCustomerId = 'HB-1234567890';
  });
  Object.assign(process.env, {
    HIZLI_BILISIM_API_URL: 'https://econnecttest.hizliteknoloji.com.tr', HIZLI_BILISIM_ALLOW_PROD: 'false',
    HIZLI_BILISIM_API_KEY: 'fixture-api', HIZLI_BILISIM_SECRET_KEY: 'fixture-secret',
    HIZLI_BILISIM_WS_USERNAME: 'fixture-user', HIZLI_BILISIM_WS_PASSWORD: 'fixture-password',
  });
  const originalGet = axios.get;
  HizliBilisimClient.getAuthToken = async () => ({ token: 'fixture-token' });
  const gb = 'urn:mail:gb@example.test', pk = 'urn:mail:pk@example.test';
  axios.get = (async (url: string) => {
    assert.equal(url, 'https://econnecttest.hizliteknoloji.com.tr/HizliApi/RestApi/MusteriGetir?vergikimlikno=1234567890');
    return { data: { musteri: { vknTckn: '1234567890', unvan: 'Firma A', etiketListesi: [{ etiketTuru: 0, etiket: gb }, { etiketTuru: 1, etiket: pk }] } } };
  }) as typeof axios.get;
  try {
    const updated = await call(sync, 'admin', 'POST', { companyId: 'b' });
    assert.equal(updated.matched, true);
    assert.equal(updated.hizliIntegration.externalCustomerId, 'provider-a');
    assert.equal(updated.hizliIntegration.senderAliasGB, gb);
    assert.equal(updated.hizliIntegration.senderAliasPK, pk);
    assert.doesNotMatch(JSON.stringify(updated), /fixture-(api|secret|user|password|token)/);
    assert.deepEqual((await call('/companies/a', 'admin')).details.hizliIntegration, updated.hizliIntegration);
    assert.equal((await call('/companies/b', 'admin')).details.hizliIntegration.poolMatched, false);
    assert.equal((await call(sync, 'admin', 'POST')).changed, false);
  } finally { axios.get = originalGet; }
  await call('/hizli/match-company', 'admin', 'POST', { customerId: 'ext-a', companyId: 'b' }, 409);
  await call('/hizli/match-company', 'admin', 'POST', { customerId: 'ext-a', companyId: 'a' });
  await call('/hizli/match-company', 'admin', 'POST', { customerId: 'ext-a', companyId: 'a' });
  assert.equal(storage.getState().externalCustomers![0].isbeyCompanyId, 'a');
  const ownWs = '/einvoice/settings/hizli-connection';
  const adminWs = '/companies/a/hizli-ws-connection';
  const credentials = { username: 'fixture-customer-login', password: ' fixture-customer-password ', environment: 'TEST' };
  const readConnection = (await call(ownWs, 'a')).hizliIntegration;
  assert.equal(readConnection.webServiceUsername, '1234567890');
  assert.equal(readConnection.webServiceConfigured, false);
  assert.equal((await call(ownWs, 'b')).hizliIntegration.webServiceUsername, undefined);
  await call(adminWs, 'b', 'POST', credentials, 403);
  await call(ownWs, 'b', 'POST', { ...credentials, companyId: 'a' }, 409);
  await call(adminWs, 'admin', 'POST', { ...credentials, environment: 'PRODUCTION' }, 403);
  await call(adminWs, 'admin', 'POST', { ...credentials, password: '  ' }, 400);

  const originalEncrypt = HizliConnectService.utilEncrypt;
  const originalLogin = HizliConnectService.login;
  try {
    HizliConnectService.utilEncrypt = async () => ({ success: false, message: 'Hatalı secretKey!' });
    const rejected = await call(adminWs, 'admin', 'POST', credentials, 422);
    assert.match(rejected.message, /Test ortamında.*SecretKey/);
    assert.equal(storage.getState().tenantEinvoiceSettings?.find(s => s.tenantId === 'a')?.encryptedPassword, undefined);

    HizliConnectService.utilEncrypt = async (secret, username, password, isTest) => {
      assert.equal(secret, process.env.HIZLI_BILISIM_SECRET_KEY);
      assert.equal(username, credentials.username);
      assert.equal(password, credentials.password);
      assert.equal(isTest, true);
      return { success: true, hashedUsername: 'hashed-user', hashedPassword: 'hashed-pass' };
    };
    HizliConnectService.login = async () => ({ success: true, message: 'ok', token: 'fixture-ws-token', vkn: '1234567891' });
    await call(ownWs, 'a', 'POST', credentials, 422);
    assert.equal(storage.getState().tenantEinvoiceSettings?.find(s => s.tenantId === 'a')?.encryptedPassword, undefined);

    HizliConnectService.login = async apiKey => {
      assert.equal(apiKey, process.env.HIZLI_BILISIM_API_KEY);
      return { success: true, message: 'ok', token: 'fixture-ws-token', vkn: '1234567890' };
    };
    const savedWs = await call(ownWs, 'a', 'POST', credentials);
    assert.equal(savedWs.hizliIntegration.webServiceUsername, credentials.username);
    assert.equal(savedWs.hizliIntegration.webServiceConfigured, true);
    assert.doesNotMatch(JSON.stringify(savedWs), /fixture-customer-password|fixture-ws-token|hashed-pass|enc:v1/);
    const settingsAfter = storage.getState().tenantEinvoiceSettings!.find(s => s.tenantId === 'a')!;
    assert.equal(decryptSecret(settingsAfter.encryptedPassword, 'base64'), credentials.password);
    assert.match(settingsAfter.encryptedPassword!, /^enc:v1:/);
    assert.equal(settingsAfter.senderAliasGB, gb);
    assert.equal(settingsAfter.senderAliasPK, pk);
    assert.equal((await ensureTenantToken(settingsAfter, true)).token, 'fixture-ws-token');
    assert.equal((await call(adminWs, 'admin', 'POST', credentials)).hizliIntegration.companyId, 'a');
    assert.equal(storage.getState().tenantEinvoiceSettings?.some(s => s.tenantId === 'b'), false);
  } finally {
    HizliConnectService.utilEncrypt = originalEncrypt;
    HizliConnectService.login = originalLogin;
  }

  await call('/settings/company', 'a', 'PUT', { taxNumber: '9999999999' }, 400);
  await call('/companies/a', 'admin', 'PUT', { taxNumber: '9999999999' }, 400);
  storage.update(db => { db.externalCustomers!.push({ ...db.externalCustomers![0], id: 'duplicate', externalId: 'other-provider-id', isbeyCompanyId: undefined }); });
  await call('/hizli/match-company', 'admin', 'POST', { customerId: 'duplicate', companyId: 'a' }, 409);
  assert.equal(storage.getState().externalCustomers!.find(c => c.id === 'duplicate')!.isbeyCompanyId, undefined);
  storage.update(db => { db.externalCustomers = db.externalCustomers!.filter(c => c.id !== 'duplicate'); });
  const services = structuredClone(storage.getState().tenants[0].activeServices);
  await call('/companies/a/erp-subscription', 'admin', 'PUT', { startDate: '2020-01-01', endDate: '2021-01-01' });
  await call('/settings', 'a');
  await call('/settings/company', 'a', 'PUT', { name: 'expired edit' }, 403);
  await call('/sequence', 'a', 'POST', {}, 403);
  await call('/companies/a/erp-subscription', 'a', 'PUT', { startDate: '2020-01-01', endDate: '2099-01-01' }, 403);
  await call('/companies/a/erp-subscription', 'admin', 'PUT', { startDate: '2020-01-01', endDate: '2099-01-01' });
  await call('/settings/system', 'a', 'PUT', { receiptFooter: 'Renewed' });
  assert.deepEqual(storage.getState().tenants[0].activeServices, services);
  await call('/companies/a/erp-subscription', 'admin', 'PUT', { startDate: '2026-02-30', endDate: '2027-01-01' }, 400);
  assert.equal(validSubscriptionDates('2026-02-30', '2027-01-01'), false);
  const tenant = structuredClone(storage.getState().tenants[0]);
  tenant.erpSubscription = { startDate: '2026-09-01', endDate: '2026-09-22', expiryPolicy: 'READ_ONLY', updatedAt: '' };
  assert.equal(subscriptionState(tenant, Date.parse('2026-09-22T20:59:59.999Z')), 'ACTIVE');
  assert.equal(subscriptionState(tenant, Date.parse('2026-09-22T21:00:00Z')), 'EXPIRED');
  const persisted = JSON.parse(fs.readFileSync(process.env.DATABASE_PATH!, 'utf8'));
  assert.equal(persisted.tenantConfigurations.a.settings.receiptFooter, 'Renewed');
  assert.equal(persisted.tenantConfigurations.b.sequences.TEST.lastNumber, 1);
  assert.equal(tenantContext.getStore(), undefined);
  console.log(`Production tenant readiness: ${checks} HTTP checks PASS; concurrent sequences, persistence and expiry boundaries PASS`);
} finally { await new Promise<void>(resolve => server.close(() => resolve())); }
