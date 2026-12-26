import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import express from 'express';
import nodemailer from 'nodemailer';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.DATABASE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-entitlements-')), 'test.json');
process.env.ISBEY_DATA_DIR = path.dirname(process.env.DATABASE_PATH);
Object.assign(process.env, { SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', PUBLIC_APP_URL: 'https://isbey.com.tr' });
const { storage } = await import('../db/storage');
const { generateToken, authRouter } = await import('../routes/auth');
const { migrateMemberships, membershipFor } = await import('../security/memberships');
const { requireAuth } = await import('../middleware/authGuards');
const { defaultDeny } = await import('../middleware/securityGate');
const { dashboardRouter } = await import('../routes/dashboard');
const { createEServicesRouter } = await import('../routes/e-services');
const { hizliBilisimRouter } = await import('../routes/hizli-bilisim');
const { accountPasswordResetRouter, userAccountsRouter } = await import('../routes/userAccounts');
const { retryQueuedMails } = await import('../services/emailOutboxService');
const { decryptSecret } = await import('../security/credentialVault');
const { HizliBilisimSyncService } = await import('../services/hizliBilisim/hizliBilisimSyncService');
const { HizliDealerPortal } = await import('../services/hizliBilisim/hizliDealerPortal');
const { HizliBilisimClient } = await import('../services/hizliBilisim/hizliBilisimClient');
const { v1EDocumentsRouter } = await import('../routes/v1/e-documents');
const { serviceAllowsView } = await import('../../src/data/serviceAccess');
const actingPassword = 'Test-Platform-Password-123';
storage.update(db => {
  const template = db.tenants[0];
  db.tenants = ['a', 'b'].map(id => ({ ...template, id, taxNumber: id === 'a' ? '1111111111' : '2222222222', isArchived: false, status: 'TRIAL', selectedServicePlanIds: [], activeModules: [], erpSubscription: { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' } }));
  db.users = ['admin', 'a', 'b'].map(id => ({ id, username: id, fullName: id, email: `${id}@example.test`, active: true, role: id === 'admin' ? 'SUPER_ADMIN' : 'COMPANY_ADMIN', companyId: id === 'b' ? 'b' : 'a', allowedCompanyIds: [id === 'b' ? 'b' : 'a'], passwordHash: '', createdAt: new Date().toISOString() }));
  db.users[0].passwordHash = bcrypt.hashSync(actingPassword, 4);
  db.tenantUsers = []; migrateMemberships(db);
  const plan = db.subscriptionPlans![0];
  db.subscriptionPlans = [{ ...plan, id: 'cari', status: 'ACTIVE', activeModules: ['CARI'] }, { ...plan, id: 'stok', status: 'ACTIVE', activeModules: ['STOK'] }, { ...plan, id: 'efatura', status: 'ACTIVE', activeModules: ['EFATURA', 'EARSIV'] }, { ...plan, id: 'irsaliye', status: 'ACTIVE', activeModules: ['EIRSALIYE'] }, { ...plan, id: 'closed', status: 'PASSIVE', activeModules: ['*'] }];
  db.externalCustomers = [{ id: 'ext', provider: 'HIZLI_BILISIM', externalId: 'hb-test', companyName: 'Test Portfolio', title: 'Test Portfolio', taxNumber: '3333333333', contactName: 'İrem Öztürk', email: 'portfolio@example.test', status: 'NEW', active: true, services: [] } as any];
});
const tokens = Object.fromEntries(storage.getState().users.map(u => [u.id, generateToken(u, u.companyId)]));
const app = express(); app.use(express.json());
// 2026-12-01: `/api/auth/register` PUBLIC allowlist'ten ÇIKARILDI (doğrulama
// atlamasını kapatmak için). Bu testin konusu PAKET KAPSAMI olduğu için
// `defaultDeny` yalnız KAYIT DIŞINDAKİ yollara uygulanır: kayıt akışının
// kendisi aynen ölçülür, güvenlik kapısı testin konusu değildir.
// (Üretimde uç yalnız oturumlu kullanıcıya açıktır; bu kural
// `registrationEmailVerificationTest` K19'da ölçülür.)
app.use('/api', (req, res, next) => {
  if (req.method === 'POST' && req.path === '/auth/register') return next();
  return defaultDeny(req, res, next);
});
app.use('/api/auth', authRouter); app.use('/api/e-services', createEServicesRouter()); app.use('/api/admin/hizli-bilisim', hizliBilisimRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/account-password-reset', accountPasswordResetRouter);
app.use('/api/user-accounts', userAccountsRouter);
for (const resource of ['customers', 'products', 'banks', 'search', 'v1/customers', 'v1/products', 'edefter', 'v1/e-documents/incoming-despatches/list']) app.all(`/api/${resource}`, requireAuth, (_req, res) => res.json({ success: true }));
app.use('/api/v1/e-documents', v1EDocumentsRouter);
const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
let checks = 0;
async function call(url: string, user: string, method = 'GET', body?: unknown, status = 200) {
  const response = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[user]}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await response.json(); assert.equal(response.status, status, `${method} ${url}: ${JSON.stringify(json)}`); checks++; return json;
}
try {
  // 2026-12-01: `/api/auth/register` artık PUBLIC DEĞİL (doğrulama atlamasını
  // kapatmak için allowlist'ten çıkarıldı) ve kayıt JWT DÖNDÜRMEZ. Bu testin
  // konusu PAKET/KAPSAM olduğu için kayıt sonrası doğrulama kısa yoldan
  // tamamlanır ve oturum `/api/auth/login`'den alınır. Doğrulama akışının
  // kendisi `registrationEmailVerificationTest`'te ölçülür.
  const registered = await call('/api/auth/register', '', 'POST', { fullName: 'Test Üye', email: 'registration@example.test', companyName: 'Paket Seçim Firması', taxNumber: '5555555555', password: 'SecureTest123!' }, 201);
  assert.equal(registered.verificationRequired, true, 'kayıt doğrulama istemeli');
  assert.equal(registered.token, undefined, 'kayıt JWT döndürmemeli');
  storage.update(db => {
    const u = db.users.find(x => (x.email || '').toLowerCase() === 'registration@example.test');
    if (u) { u.emailVerified = true; u.emailVerifiedAt = new Date().toISOString(); }
  });
  const giris = await call('/api/auth/login', '', 'POST', { username: 'registration@example.test', password: 'SecureTest123!' });
  tokens.registered = giris.token;
  // 2026-12-01: kayıt yanıtı artık `user` DÖNDÜRMÜYOR (JWT de yok). Profil
  // bilgisi oturum açıldıktan sonra `/api/auth/me` ile okunur — gerçek
  // istemcinin izlediği yol da budur.
  const profil = await call('/api/auth/me', 'registered');
  const menuIds = profil.user?.serviceMenuIds ?? profil.serviceMenuIds;
  assert.deepEqual(menuIds, []);
  assert.equal(serviceAllowsView(menuIds, 'dashboard'), true);
  const newDashboard = await call('/api/dashboard/summary', 'registered');
  assert.equal(newDashboard.data.kpis.totalBank, 0);
  assert.deepEqual(newDashboard.data.criticalProducts, []);
  await call('/api/customers', 'registered', 'GET', undefined, 403);
  await call('/api/e-services/select-plans', 'registered', 'POST', { planIds: ['efatura'] });
  await call('/api/edefter', 'registered', 'GET', undefined, 403);
  await call('/api/v1/e-documents/incoming-despatches/list', 'registered', 'GET', undefined, 403);
  await call('/api/e-services/select-plans', 'registered', 'POST', { planIds: ['efatura', 'irsaliye'] });
  await call('/api/v1/e-documents/incoming-despatches/list', 'registered');
  await call('/api/e-services/select-plans', 'registered', 'POST', { planIds: ['stok'] });
  await call('/api/products', 'registered');
  await call('/api/customers', 'registered', 'GET', undefined, 403);
  await call('/api/customers', 'a', 'GET', undefined, 403);
  storage.update(db => {
    db.bankAccounts.push({ id: 'dashboard-restricted-bank', tenantId: 'a', bankName: 'Test', accountName: 'Test hesap',
      accountNo: '', branchName: '', iban: '', currency: 'TRY', openingBalance: 718, balance: 718, isDefault: true, active: true });
  });
  assert.equal((await call('/api/dashboard/summary', 'admin')).data.kpis.totalBank, 718);
  assert.equal((await call('/api/dashboard/summary', 'a')).data.kpis.totalBank, 0);
  for (const ids of [[], ['missing'], ['closed'], ['cari', 3]]) await call('/api/e-services/select-plans', 'a', 'POST', { planIds: ids }, 400);
  await call('/api/e-services/select-plans', 'a', 'POST', { planIds: ['cari', 'cari'] });
  assert.deepEqual(storage.getState().tenants[0].selectedServicePlanIds, ['cari']);
  const me = await call('/api/auth/me', 'a'); assert.deepEqual(me.user.serviceMenuIds, ['cari']);
  assert.equal(serviceAllowsView(me.user.serviceMenuIds, 'banka'), false);
  assert.equal(serviceAllowsView(me.user.serviceMenuIds, 'cari'), true);
  for (const method of ['GET', 'POST']) {
    await call('/api/customers', 'a', method, method === 'POST' ? {} : undefined);
    await call('/api/products', 'a', method, method === 'POST' ? {} : undefined, 403);
  }
  await call('/api/v1/products', 'a', 'GET', undefined, 403);
  await call('/api/customers', 'b', 'GET', undefined, 403);
  await call('/api/e-services/select-plans', 'a', 'POST', { planIds: ['cari', 'stok'], tenantId: 'b' });
  await call('/api/v1/products', 'a');
  assert.deepEqual(storage.getState().tenants[1].selectedServicePlanIds, []);
  await call('/api/search', 'a', 'GET', undefined, 403);
  storage.update(db => { membershipFor(db, 'a', 'a')!.allowedMenuIds = ['stok']; });
  await call('/api/customers', 'a', 'GET', undefined, 403); await call('/api/products', 'a');
  storage.update(db => {
    db.tenants[0].status = 'ACTIVE';
    db.tenants[0].commercialSubscription = undefined;
    if (db.tenants[0].license) db.tenants[0].license.isTrial = false;
  });
  await call('/api/e-services/select-plans', 'a', 'POST', { planIds: ['cari'] }, 400);
  assert.deepEqual(storage.getState().tenants[0].selectedServicePlanIds, ['cari', 'stok']);
  await call('/api/e-services/select-plans', 'admin', 'POST', { planIds: ['cari'] });
  await call('/api/banks', 'admin');
  let queries = 0;
  const original = HizliBilisimSyncService.sorgula;
  HizliBilisimSyncService.sorgula = async taxId => { queries++; return { success: false, durum: 'BULUNAMADI', message: `${taxId} bulunamadı.` }; };
  const before = JSON.stringify(storage.getState());
  const preview = '/api/admin/hizli-bilisim/customers/portfolio-preview';
  await call(preview, 'a', 'POST', { taxIds: ['3333333333'] }, 403);
  await call(preview, 'admin', 'POST', { taxIds: ['wrong'] }, 400); assert.equal(queries, 0);
  const r = await call(preview, 'admin', 'POST', { taxIds: ['3333333333', '3333333333', '44444444444'] });
  assert.equal(r.results.length, 2); assert.equal(queries, 2); assert.equal(JSON.stringify(storage.getState()), before);
  HizliBilisimSyncService.sorgula = original;
  const originalList = HizliDealerPortal.prototype.list;
  const originalAliases = HizliBilisimClient.readPortfolioAliases;
  const aliasRequests: string[] = [];
  HizliDealerPortal.prototype.list = async (_start, _length, _search, taxId = '6666666666') => {
    const row = { externalId: `dealer-${taxId}`, taxNumber: taxId, companyName: 'Provider Firma', city: '', dealerName: 'Bayi',
      isActive: taxId !== '5555555555', contactName: '', email: '', phone: '' };
    const customers = taxId === '7777777777' ? [] : taxId === '44444444444' ? [row, { ...row, externalId: 'dealer-duplicate' }] : [row];
    return { total: customers.length, filtered: customers.length, customers };
  };
  HizliBilisimClient.readPortfolioAliases = async (taxId, environment) => {
    assert.equal(environment, 'TEST');
    aliasRequests.push(taxId);
    return { state: 'read', gb: 'urn:mail:gb@example.test', pk: 'urn:mail:pk@example.test' };
  };
  const hizliTestEnv = ['HIZLI_BILISIM_API_URL', 'HIZLI_BILISIM_API_KEY', 'HIZLI_BILISIM_SECRET_KEY'] as const;
  const previousHizliEnv = hizliTestEnv.map(name => process.env[name]);
  Object.assign(process.env, { HIZLI_BILISIM_API_URL: '', HIZLI_BILISIM_API_KEY: 'test-key', HIZLI_BILISIM_SECRET_KEY: 'test-secret' });
  try {
    const listUrl = '/api/admin/hizli-bilisim/customers/dealer-portfolio';
    await call(listUrl, 'a', 'GET', undefined, 403);
    const dealerRows = await call(listUrl, 'admin'); assert.equal(dealerRows.total, 1);
    const importUrl = '/api/admin/hizli-bilisim/customers/dealer-import';
    await call(importUrl, 'a', 'POST', { taxIds: ['6666666666'] }, 403);
    await call(importUrl, 'admin', 'POST', { taxIds: ['invalid'] }, 400);
    const tenantCount = storage.getState().tenants.length;
    const imported = await call(importUrl, 'admin', 'POST', { taxIds: ['6666666666', '7777777777'], companyName: 'Untrusted name' });
    assert.deepEqual(imported.results.map((row: { success: boolean }) => row.success), [true, false]);
    assert.match(imported.results[0].message, /kayıtlı İŞBEY firması bulunamadı/);
    const importedCustomer = storage.getState().externalCustomers!.find(c => c.taxNumber === '6666666666')!;
    assert.equal(importedCustomer.companyName, 'Provider Firma');
    assert.equal(importedCustomer.isbeyCompanyId, undefined);
    assert.equal(storage.getState().tenants.length, tenantCount);

    storage.update(db => {
      const template = db.tenants.find(tenant => tenant.id === 'b')!;
      db.tenants.push({ ...template, id: 'dealer-company', taxNumber: '232.323.2323', selectedServicePlanIds: ['efatura', 'irsaliye'] },
        { ...template, id: 'dealer-retry', taxNumber: '6666666666' },
        { ...template, id: 'dealer-duplicate-a', taxNumber: '8888888888' }, { ...template, id: 'dealer-duplicate-b', taxNumber: '8888888888' },
        { ...template, id: 'dealer-legacy', taxNumber: '9999999999', externalCustomerId: 'HB-9999999999' },
        { ...template, id: 'dealer-claimed', taxNumber: '1414141414', externalCustomerId: 'dealer-9999999999' });
      db.externalCustomers!.push({ ...importedCustomer, id: 'dealer-legacy-row', taxNumber: '9999999999', externalId: 'HB-9999999999' });
      const manager = db.users.find(user => user.id === 'b')!;
      db.users.push({ ...manager, id: 'dealer-manager', username: 'dealer-manager', email: 'dealer-manager@example.test',
        companyId: 'dealer-company', allowedCompanyIds: ['dealer-company'] });
      migrateMemberships(db);
    });
    tokens['dealer-manager'] = generateToken(storage.getState().users.find(user => user.id === 'dealer-manager')!, 'dealer-company');
    const matched = await call(importUrl, 'admin', 'POST', { taxIds: ['2323232323', '6666666666', '8888888888', '44444444444', '5555555555', '9999999999'] });
    assert.match(matched.results[0].message, /eşleştirildi.*portal şifresiyle/);
    assert.match(matched.results[1].message, /zaten havuzda kayıtlı.*eşleştirildi/);
    assert.match(matched.results[2].message, /birden fazla İŞBEY firmasında/);
    assert.equal(matched.results[3].success, false);
    assert.match(matched.results[4].message, /kayıt pasif/);
    assert.match(matched.results[5].message, /eşleştirme tamamlanamadı/);
    assert.deepEqual(aliasRequests, ['2323232323', '6666666666']);
    const db = storage.getState();
    assert.equal(db.tenants.find(tenant => tenant.id === 'dealer-company')?.externalCustomerId, 'dealer-2323232323');
    assert.equal(db.externalCustomers?.find(customer => customer.taxNumber === '2323232323')?.isbeyCompanyId, 'dealer-company');
    assert.equal(db.externalCustomers?.filter(customer => customer.taxNumber === '6666666666').length, 1);
    assert.equal(db.externalCustomers?.find(customer => customer.taxNumber === '6666666666')?.isbeyCompanyId, 'dealer-retry');
    assert.equal(db.externalCustomers?.find(customer => customer.taxNumber === '8888888888')?.isbeyCompanyId, undefined);
    assert.equal(db.externalCustomers?.find(customer => customer.taxNumber === '5555555555')?.isbeyCompanyId, undefined);
    assert.equal(db.externalCustomers?.find(customer => customer.taxNumber === '9999999999')?.isbeyCompanyId, undefined);
    assert.equal(db.tenants.find(tenant => tenant.id === 'dealer-claimed')?.externalCustomerId, 'dealer-9999999999');
    const settings = db.tenantEinvoiceSettings!.find(row => row.tenantId === 'dealer-company')!;
    assert.equal(settings.providerId, 'HIZLI_TEKNOLOJI');
    assert.equal(settings.senderIdentifier, '2323232323');
    assert.equal(settings.username, '2323232323');
    assert.equal(settings.senderAliasGB, 'urn:mail:gb@example.test');
    assert.equal(settings.senderAliasPK, 'urn:mail:pk@example.test');
    assert.equal(settings.encryptedPassword, undefined);
    for (const section of ['incoming-invoice', 'outgoing-invoice', 'incoming-archive', 'outgoing-archive', 'incoming-despatch', 'outgoing-despatch']) {
      const list = await call(`/api/v1/e-documents/provider-list/${section}?startDate=2026-11-01&endDate=2026-11-30`, 'dealer-manager', 'GET', undefined, 409);
      assert.equal(list.code, 'HIZLI_WS_CREDENTIALS_REQUIRED');
    }

    storage.update(draft => {
      draft.tenants.find(tenant => tenant.id === 'dealer-claimed')!.externalCustomerId = undefined;
      const saved = draft.tenantEinvoiceSettings!.find(row => row.tenantId === 'dealer-company')!;
      saved.username = 'saved-customer-user';
      saved.encryptedPassword = 'saved-customer-password-fixture';
      saved.senderAliasGB = 'urn:mail:saved-gb@example.test';
    });
    const retry = await call(importUrl, 'admin', 'POST', { taxIds: ['2323232323', '9999999999'] });
    assert.match(retry.results[0].message, /Firma Hızlı Bilişim kaydıyla eşleşmiş/);
    assert.match(retry.results[1].message, /eşleştirildi/);
    const saved = storage.getState().tenantEinvoiceSettings!.find(row => row.tenantId === 'dealer-company')!;
    assert.equal(saved.username, 'saved-customer-user');
    assert.equal(saved.encryptedPassword, 'saved-customer-password-fixture');
    assert.equal(saved.senderAliasGB, 'urn:mail:saved-gb@example.test');
    assert.equal(storage.getState().externalCustomers!.find(customer => customer.id === 'dealer-legacy-row')?.isbeyCompanyId, 'dealer-legacy');
  } finally {
    HizliDealerPortal.prototype.list = originalList;
    HizliBilisimClient.readPortfolioAliases = originalAliases;
    hizliTestEnv.forEach((name, index) => {
      if (previousHizliEnv[index] === undefined) delete process.env[name];
      else process.env[name] = previousHizliEnv[index];
    });
  }
  const convert = '/api/admin/hizli-bilisim/create-company';
  await call(convert, 'admin', 'POST', { customerId: 'ext', planIds: ['missing'] }, 400);
  const delivered: { to: string; subject: string; text: string; html: string }[] = [];
  nodemailer.createTransport = (() => ({ sendMail: async (message: typeof delivered[number]) => {
    delivered.push(message);
    return { accepted: [message.to], rejected: [] };
  }, close: () => {} })) as unknown as typeof nodemailer.createTransport;
  Object.assign(process.env, { SMTP_HOST: 'local-fixture.invalid', SMTP_USER: 'mailer@example.test', SMTP_PASS: 'fixture' });
  await call(convert, 'admin', 'POST', { customerId: 'ext', planIds: ['stok'], customAdminFullName: 'İrem' }, 400);
  assert.equal(delivered.length, 0);
  const created = await call(convert, 'admin', 'POST', { customerId: 'ext', planIds: ['stok'], isTrial: true });
  assert.equal(created.hizliIntegration.companyId, created.company.id);
  assert.equal(created.hizliIntegration.poolMatched, true);
  assert.equal(created.hizliIntegration.webServiceUsername, created.company.taxNumber);
  assert.equal(created.hizliIntegration.webServiceConfigured, false);
  assert.deepEqual(created.company.selectedServicePlanIds, ['stok']); assert.equal('passwordHash' in created.user, false);
  assert.equal(created.user.username, 'portfolio', 'username derives from email local-part');
  assert.equal(created.mailStatus, 'SENT');
  assert.equal(created.activationLink, undefined);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].to, 'portfolio@example.test');
  assert.equal(delivered[0].subject, 'isbey.com.tr şifre oluşturma bağlantısı');
  assert.match(delivered[0].text, /Kullanıcı adınız: portfolio/);
  const setupLink = (body: string) => new URL(body.split('\n').find(line => line.includes('/reset-password#token='))!);
  const url = setupLink(delivered[0].text);
  assert.equal(url.origin, 'https://isbey.com.tr');
  assert.equal(url.search, '');
  const resetToken = new URLSearchParams(url.hash.slice(1)).get('token')!;
  const database = fs.readFileSync(process.env.DATABASE_PATH!, 'utf8');
  assert.ok(!database.includes(resetToken));
  assert.ok(!JSON.stringify(created).includes(resetToken));
  const accountPath = `/api/user-accounts/${created.user.id}`;
  const selectedCompany = `?companyId=${encodeURIComponent(created.company.id)}`;
  const sendPath = `${accountPath}/password-email${selectedCompany}`;
  const { linkedUser: accountBinding } = await call('/api/admin/hizli-bilisim/customers/ext', 'admin');
  assert.equal(accountBinding.id, created.user.id);
  assert.equal('passwordHash' in accountBinding, false);
  await call(accountPath, 'admin', 'GET', undefined, 404);
  await call(accountPath + selectedCompany, 'b', 'GET', undefined, 403);
  const { user: account } = await call(accountPath + selectedCompany, 'admin');
  assert.equal(account.email, 'portfolio@example.test');
  assert.equal(account.canSend, true);
  const resend = { requestId: randomUUID(), expectedRevision: account.revision, actingPassword };
  await call(sendPath, 'b', 'POST', resend, 403);
  await call(`${accountPath}/password-email?companyId=b`, 'admin', 'POST', resend, 404);
  await call(sendPath, 'admin', 'POST', { ...resend, to: 'alternate@example.test' }, 400);
  await call(sendPath, 'admin', 'POST', { ...resend, actingPassword: 'wrong' }, 401);
  assert.equal(delivered.length, 1);
  assert.equal((await call(sendPath, 'admin', 'POST', resend)).mail.status, 'SENT');
  assert.equal((await call(sendPath, 'admin', 'POST', resend)).mail.status, 'SENT');
  assert.equal(delivered.length, 2);
  assert.equal(delivered[1].to, account.email);
  const newToken = new URLSearchParams(setupLink(delivered[1].text).hash.slice(1)).get('token')!;
  assert.notEqual(newToken, resetToken);
  const setup = { token: newToken, newPassword: 'Örnek8!a', confirmPassword: 'Örnek8!a' };
  await call('/api/account-password-reset', '', 'POST', { token: newToken, newPassword: 'Örnek7!', confirmPassword: 'Örnek7!' }, 400);
  await call('/api/account-password-reset', '', 'POST', { ...setup, token: resetToken }, 400);
  await call('/api/account-password-reset', '', 'POST', setup);
  await call('/api/account-password-reset', '', 'POST', setup, 400);
  const loggedIn = await call('/api/auth/login', '', 'POST', { username: 'portfolio', password: setup.newPassword });
  assert.equal(loggedIn.user.id, created.user.id);
  const newUser = storage.getState().users.find(u => u.id === created.user.id)!;
  tokens.new = loggedIn.token;
  assert.equal(newUser.companyId, created.company.id);
  await call('/api/products', 'new'); await call('/api/customers', 'new', 'GET', undefined, 403);
  await call(convert, 'admin', 'POST', { customerId: 'ext', planIds: ['stok'] }, 400);
  assert.equal(delivered.length, 2);

  storage.update(db => {
    const source = db.externalCustomers!.find(customer => customer.id === 'ext')!;
    db.externalCustomers!.push({ ...source, id: 'ext-link', externalId: 'hb-link', taxNumber: '2222222222', email: 'linked@example.test',
      isbeyCompanyId: undefined, isbeyUserId: undefined, status: 'NEW' },
      { ...source, id: 'ext-bulk', externalId: 'hb-bulk', taxNumber: '4444444444', email: 'bulk@example.test',
        isbeyCompanyId: undefined, isbeyUserId: undefined, status: 'NEW' });
  });
  process.env.SMTP_HOST = '';
  await call('/api/admin/hizli-bilisim/match-company', 'admin', 'POST', { customerId: 'ext-link', companyId: 'b' });
  const createUser = '/api/admin/hizli-bilisim/create-user';
  const linked = await call(createUser, 'admin', 'POST', { customerId: 'ext-link' });
  assert.equal(linked.user.username, 'linked', 'username derives from the linked email local-part');
  assert.equal(linked.mailStatus, 'QUEUED');
  assert.equal(membershipFor(storage.getState(), linked.user.id, 'b')?.status, 'active');
  const queued = storage.getState().emailOutbox!.find(item => item.recipientUserId === linked.user.id)!;
  assert.equal(queued.status, 'QUEUED');
  assert.equal(queued.to, 'linked@example.test');
  assert.match(queued.text, /^enc:v1:/);
  const pendingLink = setupLink(decryptSecret(queued.text, 'plaintext'));
  const pendingToken = new URLSearchParams(pendingLink.hash.slice(1)).get('token')!;
  assert.ok(!fs.readFileSync(process.env.DATABASE_PATH!, 'utf8').includes(pendingToken));
  await call(createUser, 'admin', 'POST', { customerId: 'ext-link' }, 409);
  const bulk = await call('/api/admin/hizli-bilisim/bulk-convert', 'admin', 'POST', { customerIds: ['ext-bulk'], planIds: ['stok'] });
  assert.equal(bulk.mailQueuedCount, 1);
  assert.equal(storage.getState().externalCustomers!.find(customer => customer.id === 'ext-bulk')?.isbeyUsername, 'bulk', 'bulk conversion uses the email-derived username');
  storage.update(db => { db.passwordResetTokens!.find(reset => reset.userId === linked.user.id)!.expiresAt = '2000-01-01T00:00:00.000Z'; });
  await call('/api/account-password-reset', '', 'POST', { ...setup, token: pendingToken }, 400);
  await retryQueuedMails();
  assert.equal(storage.getState().emailOutbox!.find(item => item.id === queued.id)?.status, 'FAILED');
  assert.equal(storage.getState().emailOutbox!.find(item => item.id === queued.id)?.text, '');
  console.log(`Service entitlements: ${checks} HTTP checks PASS`);
} finally { server.close(); }
