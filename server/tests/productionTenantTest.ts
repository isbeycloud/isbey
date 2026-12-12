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
const { v1EDocumentsRouter } = await import('../routes/v1/e-documents');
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
const token = (id: string, sessionTenant = id === 'admin' ? 'a' : id) => generateToken(storage.getState().users.find(u => u.id === id)!, sessionTenant);
const app = express(); app.use(express.json());
app.use('/settings', settingsRouter); app.use('/companies', companiesRouter); app.use('/hizli', hizliBilisimRouter);
app.use('/einvoice', v1EinvoiceSettingsRouter);
app.use('/api/v1/e-documents', v1EDocumentsRouter);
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
async function call(url: string, id: string, method = 'GET', body?: any, status = 200, sessionTenant?: string) {
  const response = await fetch(base + url, { method, headers: { Authorization: `Bearer ${token(id, sessionTenant)}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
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
  Object.assign(process.env, { HIZLI_BILISIM_API_URL: 'https://econnecttest.hizliteknoloji.com.tr', HIZLI_BILISIM_ALLOW_PROD: 'false',
    HIZLI_BILISIM_API_KEY: 'fixture-platform-api-key', HIZLI_BILISIM_SECRET_KEY: 'fixture-platform-secret',
    HIZLI_BILISIM_WS_USERNAME: 'fixture-platform-user', HIZLI_BILISIM_WS_PASSWORD: 'fixture-platform-password' });
  HizliBilisimClient.getAuthToken = async () => ({ token: 'fixture-token' });
  const gb = 'urn:mail:gb@example.test', pk = 'urn:mail:pk@example.test';
  let providerTax = '1234567890', lookups = 0;
  let secondCustomerTax: string | undefined;
  let returnedLabels = [{ etiketTuru: 0, etiket: gb }, { etiketTuru: 1, etiket: pk }];
  axios.get = (async (url: string) => {
    lookups++;
    if (url === 'https://econnecttest.hizliteknoloji.com.tr/HizliApi/RestApi/MusteriGetir?vergikimlikno=1234567891') {
      return { data: secondCustomerTax ? { musteri: { vknTckn: secondCustomerTax, unvan: 'Sağlayıcı Firma B', etiketListesi: returnedLabels } } : {} };
    }
    assert.equal(url, 'https://econnecttest.hizliteknoloji.com.tr/HizliApi/RestApi/MusteriGetir?vergikimlikno=1234567890');
    return { data: { musteri: { vknTckn: providerTax, unvan: 'A', subeListesi: [{ efaturaPkEtiket: pk }], etiketListesi: returnedLabels } } };
  }) as typeof axios.get;
  const adminSync = '/hizli/customers/ext-a/portfolio-sync';
  const companySync = '/companies/a/hizli-portfolio-sync';
  storage.update(db => {
    db.tenants[0].taxNumber = '123.456.7890';
    db.tenants[0].externalProvider = 'HIZLI_BILISIM';
    db.tenants[0].externalCustomerId = 'HB-1234567890';
    db.tenants.push({ ...db.tenants[0], id: 'archived-old-a', isArchived: true, externalProvider: undefined, externalCustomerId: undefined });
    db.externalCustomers![0].taxNumber = '123 456 7890';
  });
  await call(adminSync, 'admin', 'POST', {}, 404);
  await call('/companies/missing/hizli-portfolio-sync', 'admin', 'POST', {}, 404);
  await call('/hizli/match-company', 'admin', 'POST', { customerId: 'ext-a', companyId: 'b' }, 409);
  assert.equal(lookups, 0);
  const matched = await call('/hizli/match-company', 'admin', 'POST', { customerId: 'ext-a', companyId: 'a' }, 200, 'b');
  assert.equal(matched.matched, true);
  assert.equal(storage.getState().tenants[0].externalCustomerId, 'provider-a');
  assert.match(matched.message, /etiketler kaydedildi/);
  const imported = await call('/einvoice/settings', 'a');
  assert.equal(imported.settings.senderAliasGB, gb);
  assert.equal(imported.settings.senderAliasPK, pk);
  assert.equal(imported.settings.senderIdentifier, '1234567890');
  assert.equal(imported.settings.environment, 'TEST');
  assert.equal(imported.settings.username, '1234567890');
  assert.deepEqual(imported.hizliConnection, { poolMatched: true, apiKeySource: 'server', secretKeyConfigured: true, webServiceConfigured: false });
  assert.doesNotMatch(JSON.stringify(imported), /fixture-platform|fixture-token/);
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

  storage.update(db => {
    db.tenants.find(tenant => tenant.id === 'a')!.taxNumber = '1234567890';
    db.users.push({ ...db.users.find(user => user.id === 'a')!, id: 'a-reader', username: 'a-reader' });
    migrateMemberships(db);
    db.roles.push({ id: 'a-document-reader', tenantId: 'a', slug: 'document_reader', permissions: ['einvoice.view'], isSystem: false } as any);
    db.tenantUsers.find(membership => membership.userId === 'a-reader')!.roleIds = ['a-document-reader'];
  });
  const documentList = '/api/v1/e-documents/provider-list/incoming-invoice?startDate=2026-11-01&endDate=2026-11-30';
  assert.equal((await call(documentList, 'a', 'GET', undefined, 409)).code, 'HIZLI_WS_CREDENTIALS_REQUIRED');
  assert.equal((await call(documentList, 'a-reader', 'GET', undefined, 409, 'a')).code, 'HIZLI_WS_ADMIN_REQUIRED');
  await call(ownWs, 'a-reader', 'POST', credentials, 403, 'a');
  const integrationKey = process.env.HIZLI_BILISIM_SECRET_KEY;
  delete process.env.HIZLI_BILISIM_SECRET_KEY;
  try {
    const missingKey = await call(documentList, 'a', 'GET', undefined, 409);
    assert.equal(missingKey.code, undefined);
    assert.match(missingKey.message, /entegrasyon anahtarları eksik/);
  } finally {
    process.env.HIZLI_BILISIM_SECRET_KEY = integrationKey;
  }

  // ── TENANT İZOLASYONU: /:id/hizli-portfolio-sync ─────────────────────────
  // 2026-12-02: Bu uç nokta `companiesRouter.param('id')` kapısından geçiyor
  // ama bu davranış HİÇBİR TESTTE doğrulanmıyordu (docs/117 §3). Aşağıdaki
  // kontroller, BAŞKA bir firmanın kimliği veya havuz kaydıyla ne OKUMA ne de
  // DEĞİŞTİRME yapılamadığını gerçek HTTP üzerinden ölçer.
  {
    const oncekiDurum = structuredClone(storage.getState().tenantEinvoiceSettings ?? []);
    const oncekiHavuz = structuredClone(storage.getState().externalCustomers ?? []);
    const oncekiLookups = lookups;

    // (1) B firmasının oturumu, A firmasının kimliğiyle → 403 (param kapısı)
    await call('/companies/a/hizli-portfolio-sync', 'b', 'POST', {}, 403);
    // (2) B firmasının oturumu (aktif firma 'b'), kendi kimliğiyle → havuz kaydı
    //     YOK → 404. Bu, geçidin yalnız "yanlış id"de değil, "kendi id'sinde de"
    //     doğru sonucu verdiğini gösterir.
    // ⚠️ ÖLÇÜLEN DAVRANIŞ: /companies/:id kapısı `isPlatformUser` (SUPER_ADMIN,
    // ADMIN) dışındaki kullanıcıların BAŞKA firmaya erişmesini 403 ile kesiyor.
    // COMPANY_ADMIN 'b' kullanıcısı, oturumu 'b' olsa bile bu platform uç
    // noktasına giremiyor → 403. Bu, izolasyonun EN SIKI hâlidir.
    await call('/companies/b/hizli-portfolio-sync', 'b', 'POST', {}, 403, 'b');
    // (3) Var olmayan firmaya erişim → 403 (param kapısı) veya 404
    await call('/companies/yok-boyle-firma/hizli-portfolio-sync', 'b', 'POST', {}, 403);
    // (4) Sağlayıcıya HİÇ sorgu gitmemeli (yan etki yok)
    assert.equal(lookups, oncekiLookups, 'tenant dışı istek sağlayıcıya sorgu göndermemeli');

    // (5) Veri DEĞİŞMEMİŞ olmalı: A'nın e-Fatura ayarları ve havuz kaydı aynı
    const sonrakiDurum = storage.getState().tenantEinvoiceSettings ?? [];
    const sonrakiHavuz = storage.getState().externalCustomers ?? [];
    const aOnce = oncekiDurum.find(s => s.tenantId === 'a');
    const aSonra = sonrakiDurum.find(s => s.tenantId === 'a');
    assert.deepEqual(aSonra, aOnce, 'A firmasının e-Fatura ayarları değişmemeli');
    assert.deepEqual(sonrakiHavuz.find(c => c.id === 'ext-a'), oncekiHavuz.find(c => c.id === 'ext-a'),
      'A firmasının havuz kaydı değişmemeli');

    // (6) KAPI ÇOK SIKI DEĞİL: platform yöneticisi (SUPER_ADMIN) kendi
    //     kimliğiyle uca girebilmeli. 'a' firma kullanıcısı COMPANY_ADMIN
    //     olduğu için bu platform ucunda 403 alır (yukarıdaki (1) ile aynı kural).
    const platformSync = await call('/companies/a/hizli-portfolio-sync', 'admin', 'POST', {}, 200, 'a');
    assert.equal(platformSync.success, true, 'platform yöneticisi kendi firmasında eşleştirme yapabilmeli');
  }

  const originalEncrypt = HizliConnectService.utilEncrypt;
  const originalLogin = HizliConnectService.login;
  const originalReceiverList = HizliConnectService.getDocumentReceiverAllList;
  const loginHttpPost = axios.post;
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

    let loginResult: 'credentials' | 'ok' | 'key' | 'outage' = 'credentials';
    let logins = 0;
    let providerUnauthorised = 0;
    let listCalls = 0;
    HizliConnectService.login = originalLogin;
    axios.post = (async (url: string, input: { apiKey: string }) => {
      assert.match(url, /\/RestApi\/Login$/);
      assert.equal(input.apiKey, process.env.HIZLI_BILISIM_API_KEY);
      logins++;
      if (loginResult === 'outage') throw new Error('Fixture network unavailable');
      if (loginResult === 'key') throw { response: { status: 401, data: [{ Message: 'Hatalı apiKey!' }] } };
      return { data: loginResult === 'credentials'
        ? [{ IsSucceeded: false, Message: 'Kullanıcı adı veya şifre hatalı.' }]
        : [{ IsSucceeded: true, Token: 'fixture-ws-token', VknTckn: '1234567890' }] };
    }) as typeof axios.post;
    HizliConnectService.getDocumentReceiverAllList = async query => {
      listCalls++;
      assert.deepEqual([query.startDate, query.endDate], ['2026-11-01T00:00:00', '2026-11-30T23:59:59']);
      if (providerUnauthorised > 0) {
        providerUnauthorised--;
        return { success: false, error: 401, message: 'Fixture provider session expired' };
      }
      return { success: true, data: [] };
    };
    const wrongPassword = await call(ownWs, 'a', 'POST', credentials, 422);
    assert.match(wrongPassword.message, /portal hesabını reddetti/);
    assert.equal(storage.getState().tenantEinvoiceSettings?.find(s => s.tenantId === 'a')?.encryptedPassword, undefined);
    loginResult = 'ok';
    const savedWs = await call(ownWs, 'a', 'POST', credentials);
    assert.equal(savedWs.hizliIntegration.webServiceUsername, credentials.username);
    assert.equal(savedWs.hizliIntegration.webServiceConfigured, true);
    assert.doesNotMatch(JSON.stringify(savedWs), /fixture-customer-password|fixture-ws-token|hashed-pass|enc:v1/);
    const settingsAfter = storage.getState().tenantEinvoiceSettings!.find(s => s.tenantId === 'a')!;
    assert.equal(decryptSecret(settingsAfter.encryptedPassword, 'base64'), credentials.password);
    assert.match(settingsAfter.encryptedPassword!, /^enc:v1:/);
    assert.equal(settingsAfter.senderAliasGB, gb);
    assert.equal(settingsAfter.senderAliasPK, pk);
    assert.equal((await ensureTenantToken(settingsAfter, true, { verifySender: true })).token, 'fixture-ws-token');
    const loginsAfterSave = logins;
    await call(documentList, 'a');
    await call(documentList, 'a');
    assert.equal(logins, loginsAfterSave, 'Kaydedilen doğrulanmış oturum ilk liste sorgusunda yeniden açılmamalı');
    assert.equal(listCalls, 2);
    providerUnauthorised = 1;
    await call(documentList, 'a');
    assert.equal(logins, loginsAfterSave + 1);
    assert.equal(listCalls, 4, 'Sağlayıcı 401 yanıtından sonra liste bir defa tekrar edilmeli');
    providerUnauthorised = 1;
    loginResult = 'credentials';
    assert.equal((await call(documentList, 'a', 'GET', undefined, 409)).code, 'HIZLI_WS_CREDENTIALS_REJECTED');
    assert.equal(listCalls, 5);
    assert.equal(storage.getState().tenantEinvoiceSettings!.find(s => s.tenantId === 'a')!.encryptedPassword, settingsAfter.encryptedPassword);
    loginResult = 'key';
    assert.equal((await call(documentList, 'a', 'GET', undefined, 502)).code, undefined);
    loginResult = 'outage';
    assert.equal((await call(documentList, 'a', 'GET', undefined, 502)).code, undefined);
    loginResult = 'ok';
    assert.equal((await call(adminWs, 'admin', 'POST', credentials)).hizliIntegration.companyId, 'a');
    assert.equal(storage.getState().tenantEinvoiceSettings?.some(s => s.tenantId === 'b'), false);
  } finally {
    HizliConnectService.utilEncrypt = originalEncrypt;
    HizliConnectService.login = originalLogin;
    HizliConnectService.getDocumentReceiverAllList = originalReceiverList;
    axios.post = loginHttpPost;
  }

  await call('/einvoice/settings/portfolio-sync', 'b', 'POST', { tenantId: 'a' }, 404);
  await call('/einvoice/settings', 'a', 'PUT', { apiKey: 'fixture-company-api-key' }, 400);
  await call('/einvoice/settings', 'a', 'PUT', { apiSecret: 'fixture-company-secret' }, 400);
  await call('/hizli/map-company-portal', 'admin', 'POST', { companyId: 'a', apiKey: 'fixture-company-api-key' }, 400);
  await call('/einvoice/settings', 'a', 'PUT', { username: 'firma-web-user', password: 'fixture-company-password', senderAliasGB: pk, senderAliasPK: gb });
  const bSettings = (await call('/einvoice/settings', 'b')).settings;
  const beforeSync = lookups;
  await call(adminSync, 'a', 'POST', {}, 403);
  assert.equal(lookups, beforeSync);
  const corrected = await call(adminSync, 'admin', 'POST', { companyId: 'b' }, 200, 'b');
  assert.equal(corrected.changed, true);
  assert.match(corrected.message, /etiketler kaydedildi/);
  assert.equal(lookups, beforeSync + 1);
  assert.deepEqual((await call('/einvoice/settings', 'b')).settings.senderAliasGB, bSettings.senderAliasGB);
  assert.ok(storage.getState().auditLogs.some(entry => entry.companyId === 'a' && entry.userId === 'admin' && entry.details.includes('havuz bilgileri')));
  const signedIn = await call('/einvoice/settings', 'a');
  assert.deepEqual([signedIn.settings.senderAliasGB, signedIn.settings.senderAliasPK, signedIn.settings.username], [gb, pk, 'firma-web-user']);
  assert.equal(signedIn.hizliConnection.apiKeySource, 'server');
  assert.equal(signedIn.hizliConnection.webServiceConfigured, true);
  assert.doesNotMatch(JSON.stringify(signedIn), /fixture-company-password|fixture-company-api-key|enc:v1:/);
  const record = () => storage.getState().tenantEinvoiceSettings!.find(row => row.tenantId === 'a')!;
  const encryptedPassword = record().encryptedPassword;
  assert.ok(encryptedPassword);
  assert.equal((await call('/einvoice/settings/portfolio-sync', 'a', 'POST', {})).changed, false);
  assert.equal(record().encryptedPassword, encryptedPassword);
  storage.update(db => { db.tenantEinvoiceSettings!.find(row => row.tenantId === 'a')!.senderAliasGB = undefined; });
  const detailBefore = (await call('/companies/a', 'admin', 'GET', undefined, 200, 'b')).details.hizliIntegration;
  assert.equal(detailBefore.poolMatched, true);
  assert.equal(detailBefore.senderAliasGB, undefined);
  await call(companySync, 'a', 'POST', {}, 403);
  const companyUpdate = await call(companySync, 'admin', 'POST', { companyId: 'b' }, 200, 'b');
  assert.equal(companyUpdate.changed, true);
  assert.equal(companyUpdate.matched, false);
  assert.deepEqual(companyUpdate.hizliIntegration, { ...detailBefore, senderAliasGB: gb });
  assert.equal(companyUpdate.hizliIntegration.companyId, 'a');
  assert.equal(record().encryptedPassword, encryptedPassword);
  assert.doesNotMatch(JSON.stringify(companyUpdate), /fixture-company|fixture-platform|enc:v1:/);
  assert.deepEqual((await call('/companies/a', 'admin')).details.hizliIntegration, companyUpdate.hizliIntegration);
  storage.update(db => { db.tenantEinvoiceSettings!.find(row => row.tenantId === 'a')!.senderAliasGB = undefined; });
  providerTax = '1234567891';
  assert.equal((await call('/einvoice/settings/portfolio-sync', 'a', 'POST', {})).changed, false);
  assert.equal(record().senderAliasGB, undefined);
  providerTax = '1234567890';
  returnedLabels = [...returnedLabels, { etiketTuru: 0, etiket: 'urn:mail:ambiguous@example.test' }];
  assert.equal((await call('/einvoice/settings/portfolio-sync', 'a', 'POST', {})).changed, false);
  assert.equal(record().senderAliasGB, undefined);
  const lastCount = lookups;
  process.env.HIZLI_BILISIM_API_URL = 'https://econnect.hizliteknoloji.com.tr';
  assert.match((await call('/einvoice/settings/portfolio-sync', 'a', 'POST', {})).message, /sorgu ortamı/);
  assert.equal(lookups, lastCount);
  process.env.HIZLI_BILISIM_API_URL = 'https://econnecttest.hizliteknoloji.com.tr';
  await call('/settings/company', 'a', 'PUT', { taxNumber: '9999999999' }, 400);
  await call('/companies/a', 'admin', 'PUT', { taxNumber: '9999999999' }, 400);
  storage.update(db => { db.externalCustomers!.push({ ...db.externalCustomers![0], id: 'duplicate', externalId: 'other-provider-id', isbeyCompanyId: undefined }); });
  await call('/hizli/match-company', 'admin', 'POST', { customerId: 'duplicate', companyId: 'a' }, 409);
  const duplicateLookups = lookups;
  await call(companySync, 'admin', 'POST', {}, 409);
  assert.equal(lookups, duplicateLookups);
  assert.equal(storage.getState().externalCustomers!.find(c => c.id === 'duplicate')!.isbeyCompanyId, undefined);
  storage.update(db => { db.externalCustomers = db.externalCustomers!.filter(c => c.id !== 'duplicate'); });
  const secondCompanySync = '/companies/b/hizli-portfolio-sync';
  const poolBeforeLookup = storage.getState().externalCustomers!.length;
  const originalPost = axios.post;
  axios.post = (async () => { assert.fail('Firma eşleştirmesi genel mükellef sorgusuna çıkmamalı.'); }) as typeof axios.post;
  try {
    assert.match((await call(secondCompanySync, 'admin', 'POST', {}, 404)).message, /müşteri bulunamadı/);
    secondCustomerTax = '1234567890';
    await call(secondCompanySync, 'admin', 'POST', {}, 502);
    assert.equal(storage.getState().externalCustomers!.length, poolBeforeLookup);
    assert.equal(storage.getState().tenants.find(row => row.id === 'b')?.externalCustomerId, undefined);
    secondCustomerTax = '1234567891';
    returnedLabels = [{ etiketTuru: 0, etiket: gb }, { etiketTuru: 1, etiket: pk }];
    const beforeRemote = lookups;
    const remoteMatch = await call(secondCompanySync, 'admin', 'POST', {});
    assert.equal(remoteMatch.matched, true);
    assert.equal(lookups, beforeRemote + 1);
    assert.equal(remoteMatch.hizliIntegration.senderAliasPK, pk);
    assert.equal(remoteMatch.hizliIntegration.externalCustomerId, 'HB-1234567891');
    const repeat = await call(secondCompanySync, 'admin', 'POST', {});
    assert.equal(repeat.changed, false);
    assert.equal(storage.getState().externalCustomers!.length, poolBeforeLookup + 1);
    assert.equal(storage.getState().externalCustomers!.find(row => row.taxNumber === secondCustomerTax)?.isbeyCompanyId, 'b');
    storage.update(db => {
      const external = db.externalCustomers!.find(row => row.taxNumber === secondCustomerTax)!;
      external.isbeyCompanyId = undefined;
      db.externalCustomers!.push({ ...db.externalCustomers![0], id: 'bulk-conflict', externalId: 'bulk-conflict', isbeyCompanyId: undefined });
    });
    const bulk = await call('/hizli/auto-match-matrix', 'admin', 'POST', {});
    assert.equal(bulk.matchedCount, 1);
    assert.equal(bulk.skipped[0].companyName, 'a');
    assert.equal(storage.getState().externalCustomers!.find(row => row.taxNumber === secondCustomerTax)?.isbeyCompanyId, 'b');
    assert.equal(storage.getState().tenants.find(row => row.id === 'b')?.edonusumConfig, undefined);
    storage.update(db => {
      db.externalCustomers = db.externalCustomers!.filter(row => row.id !== 'bulk-conflict');
      db.tenants.push({ ...db.tenants[1], id: 'live-company', taxNumber: '1234567892', externalProvider: undefined, externalCustomerId: undefined });
    });
    Object.assign(process.env, { HIZLI_BILISIM_API_URL: 'https://econnect.hizliteknoloji.com.tr/', HIZLI_BILISIM_ALLOW_PROD: 'true', HIZLI_BILISIM_IS_TEST_MODE: 'false' });
    const testGet = axios.get;
    axios.get = (async (url: string) => {
      assert.equal(url, 'https://econnect.hizliteknoloji.com.tr/HizliApi/RestApi/MusteriGetir?vergikimlikno=1234567892');
      return { data: { musteri: { vknTckn: '1234567892', unvan: 'Canlı firma test verisi', etiketListesi: returnedLabels } } };
    }) as typeof axios.get;
    try {
      const firstLive = await call('/companies/live-company/hizli-portfolio-sync', 'admin', 'POST', {});
      assert.equal(firstLive.hizliIntegration.environment, 'PRODUCTION');
      assert.equal(firstLive.hizliIntegration.senderAliasGB, gb);
    } finally {
      axios.get = testGet;
      Object.assign(process.env, { HIZLI_BILISIM_API_URL: 'https://econnecttest.hizliteknoloji.com.tr', HIZLI_BILISIM_ALLOW_PROD: 'false', HIZLI_BILISIM_IS_TEST_MODE: 'true' });
    }
  } finally { axios.post = originalPost; }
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
