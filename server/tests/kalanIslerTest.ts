/**
 * İŞBEY CLOUD — KALAN İŞLER TURU TESTİ (2026-12-18)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. e-Mutabakat e-posta: cari e-postası VARSA gönderim kuyruğa alınır ve
 *     beyana GERÇEK durum yazılır (SENT/QUEUED/FAILED — sahte "gönderildi" yok).
 *     SMTP eksikken `QUEUED` kalır; e-posta yoksa kuyruğa kayıt GİRMEZ.
 *     E-posta gövdesi public onay bağlantısını (/mutabakat/<token>) taşır.
 *  2. Onay kapısı uzantıları: PURCHASE_ORDER (manuel), kasa COLLECTION/PAYMENT
 *     ve banka COLLECTION/PAYMENT; kural eşleşip APPROVED talep yokken 409
 *     APPROVAL_REQUIRED ve HİÇBİR ŞEY yazılmaz. Kural yoksa eski davranış.
 *     Satış siparişi ve kasa/banka virmanı kapı dışıdır.
 *  3. Faz8 güvenlik: mesaj geçmişi başka firmanın konuşması için 404 (IDOR);
 *     görev/mesaj gönderimi gövdedeki kimliği DEĞİL oturumdaki kimliği yazar.
 * Ağa ÇIKMAZ (test SMTP kancası; gerçek SMTP'ye çıkılmaz).
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'kalanIslerTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole kalanIslerTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'kalan-isler-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const mailService = await import('../services/mailService');
const { attemptDelivery } = await import('../services/emailOutboxService');
const { v1CollectionsRouter } = await import('../routes/v1/collections');
const { reconciliationPublicUrl, reconciliationEmailText, isEmailAddress } = await import('../services/reconciliation');
const { v1ReconciliationRouter, v1ReconciliationPublicRouter } = await import('../routes/v1/reconciliation');
const { default: quotesRouter } = await import('../routes/quotes');
const { cashRouter } = await import('../routes/cash');
const { banksRouter } = await import('../routes/banks');
const { default: tasksRouter } = await import('../routes/v1/tasks');
const { default: messagesRouter } = await import('../routes/v1/messages');
const { migrateMemberships } = await import('../security/memberships');
const { requireAuth } = await import('../middleware/authGuards');

const A = 'tnt-ki-a', B = 'tnt-ki-b';
const now = new Date().toISOString();

storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false, selectedServicePlanIds: undefined,
    erpSubscription: { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' } } as never));
  db.users = [
    { id: 'ki-admin', username: 'ki-admin', fullName: 'Ki Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'ki-beta', username: 'ki-beta', fullName: 'Ki Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [
    { id: 'wh-a', tenantId: A, code: 'WHA', name: 'Depo A', address: '', active: true, isDefault: true } as never,
    { id: 'wh-b', tenantId: B, code: 'WHB', name: 'Depo B', address: '', active: true, isDefault: true } as never,
  ];
  db.customers = [
    { id: 'c-mail', tenantId: A, code: 'CM', title: 'Cari Mail', type: 'CUSTOMER', email: 'muhasebe@musteri.test', taxNumber: '0000000000', phone: '0555', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
    { id: 'c-nomail', tenantId: A, code: 'CN', title: 'Cari Mailsiz', type: 'CUSTOMER', taxNumber: '0000000000', phone: '0555', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
    { id: 'c-sup', tenantId: A, code: 'CS', title: 'Tedarikçi Ki', type: 'SUPPLIER', taxNumber: '0000000000', phone: '0555', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
    { id: 'c-mail-b', tenantId: B, code: 'CB', title: 'Cari B', type: 'CUSTOMER', email: 'b@musteri.test', taxNumber: '0000000000', phone: '0555', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
  ];
  db.products = [{ id: 'p-ki', tenantId: A, code: 'PKI', name: 'Ürün KI', unit: 'Adet', barcode: '1', purchasePrice: 50, salePrice: 100, vatRate: 20, currentStock: 100, criticalStock: 1, active: true, warehouseId: 'wh-a', createdAt: now, updatedAt: now } as never];
  db.invoices = []; db.expenses = []; db.orders = []; db.currentTransactions = []; db.stockMovements = []; db.accountTransactions = [];
  db.cashRegisters = [
    { id: 'kasa-a', tenantId: A, name: 'Kasa A', code: 'K1', isDefault: true, balance: 1000000, currency: 'TRY', active: true, openingBalance: 1000000 } as never,
    { id: 'kasa-a2', tenantId: A, name: 'Kasa A2', code: 'K2', isDefault: false, balance: 1000000, currency: 'TRY', active: true, openingBalance: 1000000 } as never,
  ];
  db.bankAccounts = [{ id: 'banka-a', tenantId: A, bankName: 'X Bank', accountName: 'TL', accountNo: '1', branchName: 'M', iban: 'TR00', currency: 'TRY', balance: 1000000, openingBalance: 1000000, isDefault: true, active: true } as never];
  db.cashTransactions = []; db.bankTransactions = [];
  db.reconciliationStatements = []; db.emailOutbox = [];
  db.approvalRules = []; db.approvalRequests = [];
  db.accountingPeriodLocks = []; db.accountingTemplates = []; db.accountingAccounts = []; db.fxDifferenceNotes = []; db.fixedAssets = [];
  db.workspaceTasks = []; db.topicConversations = []; db.topicMessages = [];
});

// ── 1. Saf yardımcılar ───────────────────────────────────────────────────────
assert.equal(isEmailAddress('a@b.co'), true);
assert.equal(isEmailAddress(''), false);
assert.equal(isEmailAddress('bozuk'), false);
assert.equal(reconciliationPublicUrl('tok123', 'https://isbey.com.tr'), 'https://isbey.com.tr/mutabakat/tok123');
assert.equal(reconciliationPublicUrl('tok123', 'http://insecure.test'), 'https://isbey.com.tr/mutabakat/tok123', 'HTTP origin kabul edilmez');
const mailText = reconciliationEmailText({ customerTitle: 'Cari X', from: '2026-11-01', to: '2026-11-30', link: 'https://isbey.com.tr/mutabakat/abc' });
assert.match(mailText, /https:\/\/isbey\.com\.tr\/mutabakat\/abc/);
assert.match(mailText, /2026-11-01 – 2026-11-30/);

// ── HTTP ────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/v1/reconciliation', v1ReconciliationRouter);
app.use('/api/v1/reconciliation-public', v1ReconciliationPublicRouter);
app.use('/api/v1/collections', v1CollectionsRouter);
app.use('/api/quotes', quotesRouter);
app.use('/api/cash', cashRouter);
app.use('/api/banks', banksRouter);
app.use('/api/v1/tasks', requireAuth, tasksRouter);
app.use('/api/v1/messages', requireAuth, messagesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('ki-admin', A), beta = tok('ki-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};

const sentMessages: any[] = [];
mailService.__setTestSendMail(async (m) => { sentMessages.push(m); return { success: true }; });

try {
  // ── 1. e-Mutabakat e-posta ────────────────────────────────────────────────
  // E-postasız cari → kuyruğa kayıt GİRMEZ.
  let r = await call('/api/v1/reconciliation', admin, 'POST', { customerId: 'c-nomail', from: '2026-11-01', to: '2026-11-30' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const stNoMail = r.body.statement;
  r = await call(`/api/v1/reconciliation/${stNoMail.id}/send`, admin, 'POST', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.statement.emailStatus, undefined, 'e-posta yoksa durum yazılmaz');
  assert.doesNotMatch(r.body.message, /gönderildi/i);
  assert.equal((storage.getState().emailOutbox || []).length, 0, 'e-posta yoksa kuyruğa kayıt girmez');

  // E-postalı cari → kuyruk + gerçek durum SENT (test kancası başarılı).
  r = await call('/api/v1/reconciliation', admin, 'POST', { customerId: 'c-mail', from: '2026-11-01', to: '2026-11-30' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const stMail = r.body.statement;
  r = await call(`/api/v1/reconciliation/${stMail.id}/send`, admin, 'POST', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.statement.emailStatus, 'SENT');
  assert.equal(r.body.statement.emailTo, 'muhasebe@musteri.test');
  assert.equal(r.body.statement.emailMessageId, storage.getState().emailOutbox[0].id);
  assert.equal(storage.getState().emailOutbox[0].kind, 'RECONCILIATION');
  assert.equal(storage.getState().emailOutbox[0].to, 'muhasebe@musteri.test');
  assert.equal(sentMessages.length, 1);
  assert.match(sentMessages[0].text, new RegExp(`/mutabakat/${stMail.publicToken}`));
  // Public onay sayfası bağlantısı çalışıyor (oturumsuz okuma).
  r = await call(`/api/v1/reconciliation-public/${stMail.publicToken}`, null);
  assert.equal(r.status, 200, 'public link çalışır');
  // E-posta gövdesinde token dışında cari bakiyesi gibi ek bilgi yok — yalnız bağlantı.
  assert.ok(!/borç|alacak|bakiye/i.test(sentMessages[0].text));

  // SMTP eksik (kanca kapalı, ortam boş) → QUEUED kalır, sahte SENT YOK.
  mailService.__setTestSendMail(null);
  const savedEnv = { host: process.env.SMTP_HOST, user: process.env.SMTP_USER, pass: process.env.SMTP_PASS };
  delete process.env.SMTP_HOST; delete process.env.SMTP_USER; delete process.env.SMTP_PASS;
  r = await call('/api/v1/reconciliation', admin, 'POST', { customerId: 'c-mail', from: '2026-10-01', to: '2026-10-31' });
  assert.equal(r.status, 201);
  const stQueued = r.body.statement;
  r = await call(`/api/v1/reconciliation/${stQueued.id}/send`, admin, 'POST', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.statement.emailStatus, 'QUEUED', 'SMTP yoksa QUEUED — sahte SENT yok');
  assert.match(r.body.message, /kuyrukta|gönderilemedi/i);
  assert.doesNotMatch(r.body.message, /gönderildi/i);
  const queuedId = r.body.statement.emailMessageId;
  const queuedStatement = async () => {
    const created = await call('/api/v1/reconciliation', admin, 'POST', { customerId: 'c-mail', from: '2026-09-01', to: '2026-09-30' });
    const sent = await call(`/api/v1/reconciliation/${created.body.statement.id}/send`, admin, 'POST', {});
    assert.equal(sent.body.statement.emailStatus, 'QUEUED');
    return sent.body.statement;
  };
  const cancelled = await queuedStatement();
  const changed = await queuedStatement();
  assert.equal((await call(`/api/v1/reconciliation/${cancelled.id}/cancel`, admin, 'POST', {})).status, 200);
  mailService.__setTestSendMail(async m => { sentMessages.push(m); return { success: true }; });
  await Promise.all([attemptDelivery(queuedId), attemptDelivery(queuedId)]);
  const afterRetry = (await call('/api/v1/reconciliation', admin)).body.statements.find((s: { id: string }) => s.id === stQueued.id);
  assert.equal(afterRetry.emailStatus, 'SENT');
  assert.ok(afterRetry.emailSentAt);
  assert.equal(afterRetry.emailLastError, undefined);
  assert.equal((await attemptDelivery(cancelled.emailMessageId))?.status, 'FAILED');
  storage.update(d => { d.customers.find(c => c.id === 'c-mail')!.email = 'changed@example.test'; });
  assert.equal((await attemptDelivery(changed.emailMessageId))?.status, 'FAILED');
  assert.equal(sentMessages.length, 2, 'geçersiz ve yinelenen teslimler posta göndermemeli');
  storage.update(d => { d.customers.find(c => c.id === 'c-mail')!.email = 'muhasebe@musteri.test'; });
  if (savedEnv.host !== undefined) process.env.SMTP_HOST = savedEnv.host;
  if (savedEnv.user !== undefined) process.env.SMTP_USER = savedEnv.user;
  if (savedEnv.pass !== undefined) process.env.SMTP_PASS = savedEnv.pass;

  // Tenant izolasyonu: B, A'nın beyanını gönderemez (404).
  r = await call(`/api/v1/reconciliation/${stMail.id}/send`, beta, 'POST', {});
  assert.equal(r.status, 404);

  // ── 2. Onay kapısı uzantıları ─────────────────────────────────────────────
  const ordersBefore = storage.getState().orders.length;
  const cashTxBefore = storage.getState().cashTransactions.length;
  const curTxBefore = storage.getState().currentTransactions.length;
  const bankTxBefore = storage.getState().bankTransactions.length;
  storage.update(d => {
    d.approvalRules = [
      { id: 'r-po', tenantId: A, documentType: 'PURCHASE_ORDER', minAmount: 1000, maxAmount: 100000, approverRole: 'MANAGER', approvalOrder: 1, isActive: true, createdAt: now } as never,
      { id: 'r-col', tenantId: A, documentType: 'COLLECTION', minAmount: 1000, maxAmount: 100000, approverRole: 'MANAGER', approvalOrder: 1, isActive: true, createdAt: now } as never,
      { id: 'r-pay', tenantId: A, documentType: 'PAYMENT', minAmount: 1000, maxAmount: 100000, approverRole: 'MANAGER', approvalOrder: 1, isActive: true, createdAt: now } as never,
    ];
  });
  const poBody = (extra: Record<string, unknown> = {}) => ({ type: 'PURCHASE_ORDER', customerId: 'c-sup', date: '2026-12-18', warehouseId: 'wh-a',
    items: [{ productId: 'p-ki', quantity: 20, unitPrice: 100, vatRate: 20 }], ...extra });
  // Kural eşleşir, APPROVED talep yok → 409 + hiçbir şey yazılmaz.
  r = await call('/api/quotes/orders', admin, 'POST', poBody());
  assert.equal(r.status, 409, JSON.stringify(r.body)); assert.equal(r.body.code, 'APPROVAL_REQUIRED');
  assert.equal(storage.getState().orders.length, ordersBefore, 'reddedilen satınalma siparişi yazılmaz');
  // Satış siparişi (SALES_ORDER) kapı dışı — kural olsa da yazılır.
  r = await call('/api/quotes/orders', admin, 'POST', { ...poBody(), type: 'SALES_ORDER', customerId: 'c-mail' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  // Kasa COLLECTION kuralı → 409, kasa bakiyesi ve cari hareket DEĞİŞMEZ.
  const kasaBefore = (storage.getState().cashRegisters.find(k => k.id === 'kasa-a') as any).balance;
  r = await call('/api/cash/transaction', admin, 'POST', { cashRegisterId: 'kasa-a', type: 'COLLECTION', amount: 5000, customerId: 'c-mail', date: '2026-12-18' });
  assert.equal(r.status, 409, JSON.stringify(r.body)); assert.equal(r.body.code, 'APPROVAL_REQUIRED');
  assert.equal((storage.getState().cashRegisters.find(k => k.id === 'kasa-a') as any).balance, kasaBefore, 'reddedilen tahsilat kasa bakiyesini değiştirmez');
  assert.equal(storage.getState().cashTransactions.length, cashTxBefore);
  assert.equal(storage.getState().currentTransactions.length, curTxBefore);
  // Kasa içi gider/çıkış (PAYMENT dışı) kapı dışı — çalışır. (type=EXPENSE)
  r = await call('/api/cash/transaction', admin, 'POST', { cashRegisterId: 'kasa-a', type: 'EXPENSE', amount: 100, date: '2026-12-18', description: 'kırtasiye' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  // Banka COLLECTION kuralı → 409; banka bakiyesi değişmez.
  const bankBefore = (storage.getState().bankAccounts.find(b => b.id === 'banka-a') as any).balance;
  for (const type of ['CHECK_PAYMENT', 'CHECK_COLLECTION', 'POS_COLLECTION', 'HAVALE_EFT_OUT']) {
    const blocked = await call('/api/banks/transaction', admin, 'POST', { bankAccountId: 'banka-a', type, amount: 5000, customerId: 'c-mail', date: '2026-12-18' });
    assert.equal(blocked.status, 409, type);
    assert.equal(blocked.body.code, 'APPROVAL_REQUIRED');
  }
  r = await call('/api/banks/transaction', admin, 'POST', { bankAccountId: 'banka-a', type: 'HAVALE_EFT_IN', amount: 5000, customerId: 'c-mail', date: '2026-12-18' });
  assert.equal(r.status, 409, JSON.stringify(r.body)); assert.equal(r.body.code, 'APPROVAL_REQUIRED');
  assert.equal((storage.getState().bankAccounts.find(b => b.id === 'banka-a') as any).balance, bankBefore);
  assert.equal(storage.getState().bankTransactions.length, bankTxBefore);
  const collection = { customerId: 'c-mail', amount: 5000, targetType: 'CASH', targetId: 'kasa-a', date: '2026-12-18' };
  assert.equal((await call('/api/v1/collections', admin, 'POST', collection)).status, 409);
  // APPROVED talep ile geçer (kasa COLLECTION).
  storage.update(d => {
    d.approvalRequests = [
      { id: 'req-col', tenantId: A, entityType: 'COLLECTION', entityId: 'e1', documentNo: 'D1', title: 't', requestedByUserId: 'u', requestedByName: 'U', amount: 5000, currency: 'TRY', status: 'APPROVED', requiredRole: 'MANAGER', createdAt: now } as never,
      { id: 'req-po', tenantId: A, entityType: 'PURCHASE_ORDER', entityId: 'e2', documentNo: 'D2', title: 't', requestedByUserId: 'u', requestedByName: 'U', amount: 2400, currency: 'TRY', status: 'APPROVED', requiredRole: 'MANAGER', createdAt: now } as never,
    ];
  });
  r = await call('/api/cash/transaction', admin, 'POST', { cashRegisterId: 'kasa-a', type: 'COLLECTION', amount: 5000, customerId: 'c-mail', date: '2026-12-18', approvalRequestId: 'req-col' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call('/api/quotes/orders', admin, 'POST', poBody({ approvalRequestId: 'req-po' }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await call('/api/v1/collections', admin, 'POST', collection)).status, 409, 'belgesiz tahsilat başka onaya bağlanmaz');
  assert.equal((await call('/api/v1/collections', admin, 'POST', { ...collection, amount: 5500, approvalRequestId: 'req-col' })).status, 409);
  assert.equal((await call('/api/v1/collections', admin, 'POST', { ...collection, amount: 'nan' })).status, 400);
  // PENDING talep geçmez.
  storage.update(d => { d.approvalRequests.push({ id: 'req-pend-po', tenantId: A, entityType: 'PURCHASE_ORDER', entityId: 'e3', documentNo: 'D3', title: 't', requestedByUserId: 'u', requestedByName: 'U', amount: 2400, currency: 'TRY', status: 'PENDING', requiredRole: 'MANAGER', createdAt: now } as never); });
  r = await call('/api/quotes/orders', admin, 'POST', poBody({ approvalRequestId: 'req-pend-po' }));
  assert.equal(r.status, 409, 'PENDING talep geçmez');
  // Kural temizlenince eski davranış geri gelir.
  storage.update(d => { d.approvalRules = []; });
  const check = await call('/api/banks/transaction', admin, 'POST', { bankAccountId: 'banka-a', type: 'CHECK_PAYMENT', amount: 1200, date: '2026-12-18' });
  assert.equal(check.status, 200);
  assert.equal(storage.getState().bankAccounts.find(b => b.id === 'banka-a')!.balance, bankBefore - 1200);
  assert.equal(storage.getState().bankTransactions.at(-1)?.direction, 'OUT');
  const receipt = await call('/api/v1/collections', admin, 'POST', { ...collection, tenantId: B, userId: 'ki-beta' });
  assert.equal(receipt.status, 201, JSON.stringify(receipt.body));
  assert.equal(receipt.body.cashTx.tenantId, A);
  assert.equal(receipt.body.cashTx.userId, 'ki-admin');
  r = await call('/api/quotes/orders', admin, 'POST', poBody());
  assert.equal(r.status, 200, 'kural yokken satınalma siparişi serbest');

  // ── 3. Faz8 güvenlik ──────────────────────────────────────────────────────
  // görev: gövdeden gelen createdBy yok sayılır, oturum kimliği yazılır.
  r = await call('/api/v1/tasks', admin, 'POST', { title: 'Test görev', description: 'x', assignedToUserId: 'usr-saha-1', assignedToName: 'Saha', createdByUserId: 'sahte', createdByName: 'Sahte' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.task.createdByUserId, 'ki-admin', 'gövdedeki kimlik yazılmaz');
  assert.equal(r.body.task.createdByName, 'Ki Admin');
  // mesaj: gövdeden sender yok sayılır; A konuşması B'ye 404.
  r = await call('/api/v1/messages/send', admin, 'POST', { topicTitle: 'KDV Kasım', content: 'Merhaba', senderId: 'sahte', senderName: 'Sahte', senderRole: 'ACCOUNTANT' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.message.senderId, 'ki-admin');
  assert.equal(r.body.message.senderName, 'Ki Admin');
  assert.equal(r.body.message.senderRole, 'CLIENT');
  const convId = r.body.conversation.id;
  r = await call(`/api/v1/messages/conversations/${convId}/messages`, admin);
  assert.equal(r.status, 200); assert.equal(r.body.messages.length, 1, 'A kendi mesajını görür');
  r = await call(`/api/v1/messages/conversations/${convId}/messages`, beta);
  assert.equal(r.status, 404, 'B, A konuşmasının mesajlarını göremez (IDOR kapandı)');
  assert.equal(r.body.messages, undefined, 'B mesaj listesi sızmaz');

  console.log('Kalan işler: e-Mutabakat mail outbox+gerçek durum, public link, onay kapısı PO/kasa/banka, faz8 IDOR+kimlik sabitleme PASS.');
} finally {
  mailService.__setTestSendMail(null);
  await new Promise<void>(r => server.close(() => r()));
}
