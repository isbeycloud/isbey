/**
 * SİSTEM TARAMASI — GÜVENLİK & BÜTÜNLÜK REGRESYONU (2027-01-02)
 * ============================================================================
 * Tüm-sistem taramasında bulunan kesin bulguların regresyonu:
 *  1. Legacy kasa/banka uçlarında rol/izin kapısı yoktu (yalnız oturum).
 *  2. Period kilidi yalnız fatura/giderdeydi; kasa/banka/personel/çek/cari fişi/
 *     FinancialTransactionService kilitli döneme yazabiliyordu.
 *  3. FinancialTransactionService transaction'sız canlı state'e yazıyordu
 *     (kısmi yazım riski) + save() tarafı.
 *  4. /api/form-designs ve bayi uçlarında modül/rol kapısı + firma kapsamı yoktu;
 *     createdBy `x-user-id` başlığından alınıyordu.
 *  5. /api/sync/batch OFFLINE_SALE için kayıt yazmadan SYNCED üretiyordu.
 *  6. İstek logları imzalı-belirteç URL'lerini (müşteri ekranı vb.) saklıyordu.
 *  7. bank.view/bank.create katalogda yoktu (rol ekranında seçilemez).
 * Ağa ÇIKMAZ. İZOLASYON: NODE_ENV=test + DATABASE_PATH=<tmp>/systemScanSecurityIntegrityTest.ts.json
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';

const configuredPath = process.env.DATABASE_PATH || '';
if (process.env.NODE_ENV !== 'test' || path.basename(configuredPath) !== 'systemScanSecurityIntegrityTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/systemScanSecurityIntegrityTest.ts.json ile çalıştırılabilir.');
}
if (!process.env.ISBEY_DATA_DIR) {
  process.env.ISBEY_DATA_DIR = path.join(path.dirname(configuredPath), 'system-scan-data');
}
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.HIZLI_BILISIM_ALLOW_PROD = 'false';
process.env.HIZLI_BILISIM_IS_TEST_MODE = 'true';

const { storage } = await import('../db/storage');
const { migrateMemberships } = await import('../security/memberships');
const { cashRouter } = await import('../routes/cash');
const { banksRouter } = await import('../routes/banks');
const { employeesRouter } = await import('../routes/employees');
const { checksRouter } = await import('../routes/checks');
const { customersRouter } = await import('../routes/customers');
const { formDesignsRouter } = await import('../routes/form-designs');
const { syncRouter } = await import('../routes/sync');
const dealerLegacyRouter = (await import('../routes/v1/dealer')).default;
const { dealersRouter } = await import('../routes/v1/dealers');
const { FinancialTransactionService } = await import('../services/financialTransactionService');
const { MonitoringService, sanitizeRequestUrl } = await import('../services/monitoringService');

const A = 'tnt-scan-a';
const B = 'tnt-scan-b';
const now = new Date().toISOString();
const sub = { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' };

storage.update((db: any) => {
  const tpl = db.tenants[0];
  db.tenants = [A, B].map((id) => ({ ...tpl, id, name: id, status: 'ACTIVE', isArchived: false, selectedServicePlanIds: undefined, erpSubscription: sub }));
  db.users = [
    { id: 'scan-admin', username: 'scan-admin', fullName: 'Platform Admin', email: 'sa@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'scan-firm', username: 'scan-firm', fullName: 'Firma Admin', email: 'sf@x.test', role: 'COMPANY_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'scan-firm-b', username: 'scan-firm-b', fullName: 'Firma B Admin', email: 'sfb@x.test', role: 'COMPANY_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
    { id: 'scan-view', username: 'scan-view', fullName: 'İzleyici', email: 'sv@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
  ];
  db.tenantUsers = [];
  migrateMemberships(db);
  db.cashRegisters = [{ id: 'cash-scan-a', tenantId: A, name: 'Tarama Kasası', code: 'K-T1', balance: 1000, openingBalance: 1000, currency: 'TRY', active: true, createdAt: now }];
  db.bankAccounts = [{ id: 'bank-scan-a', tenantId: A, bankName: 'Tarama Bank', accountName: 'TL Hesap', balance: 1000, openingBalance: 1000, currency: 'TRY', active: true, createdAt: now }];
  db.customers = [{ id: 'cust-scan-a', tenantId: A, code: 'CAR-T1', title: 'Tarama Cari', type: 'CUSTOMER', taxNumber: '1111111111', phone: '0555', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now }];
  db.employees = [{ id: 'emp-scan', tenantId: A, code: 'PER-T1', fullName: 'Tarama Personel', phone: '0555', salary: 1000, totalPaid: 0, balance: 0, active: true, createdAt: now }];
  db.employeeTransactions = [];
  db.cashTransactions = []; db.bankTransactions = []; db.currentTransactions = []; db.accountTransactions = [];
  db.checksNotes = [{ id: 'chk-scan', tenantId: A, customerId: 'cust-scan-a', customerTitle: 'Tarama Cari', type: 'INCOMING_CHECK', documentNo: 'CEK-T1', amount: 500, collectedAmount: 0, status: 'IN_PORTFOLIO', issueDate: '2026-10-01', maturityDate: '2026-12-20', drawer: 'Tarama Cari', createdAt: now }];
  db.accountingPeriodLocks = [{ id: 'lock-scan', tenantId: A, period: '2026-11', note: 'tarama kilidi', lockedBy: 'scan-admin', lockedAt: now }];
  db.formDesigns = [
    { id: 'fd-shared', name: 'Paylaşılan Standart', documentType: 'INVOICE_SALES', version: 1, isDefault: true, isBuiltIn: true, paperSize: 'A4', orientation: 'portrait', marginTop: 10, marginBottom: 10, marginLeft: 15, marginRight: 15, sections: [], createdAt: now, updatedAt: now, createdBy: 'system' },
    { id: 'fd-a', tenantId: A, name: 'A Tasarımı', documentType: 'INVOICE_SALES', version: 1, isDefault: false, isBuiltIn: false, paperSize: 'A4', orientation: 'portrait', marginTop: 10, marginBottom: 10, marginLeft: 15, marginRight: 15, sections: [], createdAt: now, updatedAt: now, createdBy: 'scan-firm' },
    { id: 'fd-b', tenantId: B, name: 'B Tasarımı', documentType: 'INVOICE_SALES', version: 1, isDefault: false, isBuiltIn: false, paperSize: 'A4', orientation: 'portrait', marginTop: 10, marginBottom: 10, marginLeft: 15, marginRight: 15, sections: [], createdAt: now, updatedAt: now, createdBy: 'scan-firm-b' },
  ];
}, true);

const app = express();
app.use(express.json());
app.use('/api/cash', cashRouter);
app.use('/api/banks', banksRouter);
app.use('/api/employees', employeesRouter);
app.use('/api/checks', checksRouter);
app.use('/api/customers', customersRouter);
app.use('/api/form-designs', formDesignsRouter);
app.use('/api/sync', syncRouter);
app.use('/api/v1/dealer', dealerLegacyRouter);
app.use('/api/v1/dealers', dealersRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((r) => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const ADMIN = tok('scan-admin', A), FIRM = tok('scan-firm', A), FIRMB = tok('scan-firm-b', B), VIEW = tok('scan-view', A);
async function call(url: string, token: string, method = 'GET', body?: unknown) {
  const r = await fetch(base + url, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
}
const cashBal = () => storage.getState().cashRegisters.find((c: any) => c.id === 'cash-scan-a')!.balance;
const bankBal = () => storage.getState().bankAccounts.find((c: any) => c.id === 'bank-scan-a')!.balance;

try {
  // ── 1. Kasa: izin kapısı + dönem kilidi ────────────────────────────────────
  let r = await call('/api/cash/transaction', VIEW, 'POST', { cashRegisterId: 'cash-scan-a', type: 'COLLECTION', amount: 10, date: '2026-12-10' });
  assert.equal(r.status, 403, 'izleyici kasa hareketi yazamaz');
  r = await call('/api/cash/transactions', VIEW);
  assert.equal(r.status, 200, 'izleyici (cash.view) okuyabilir');
  const cb0 = cashBal();
  r = await call('/api/cash/transaction', FIRM, 'POST', { cashRegisterId: 'cash-scan-a', type: 'COLLECTION', amount: 10, date: '2026-11-10' });
  assert.equal(r.status, 409, 'kilitli döneme kasa hareketi 409'); assert.equal(r.body.code, 'PERIOD_LOCKED');
  assert.equal(cashBal(), cb0, 'reddedilen kasa hareketi bakiyeyi değiştirmez');
  r = await call('/api/cash/transaction', FIRM, 'POST', { cashRegisterId: 'cash-scan-a', type: 'COLLECTION', amount: 10, date: '2026-12-10' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(cashBal(), cb0 + 10);

  // ── 2. Banka: izin kapısı + dönem kilidi ───────────────────────────────────
  r = await call('/api/banks/transaction', VIEW, 'POST', { bankAccountId: 'bank-scan-a', type: 'HAVALE_EFT_IN', amount: 10, date: '2026-12-10' });
  assert.equal(r.status, 403, 'izleyici banka hareketi yazamaz');
  const bb0 = bankBal();
  r = await call('/api/banks/transaction', FIRM, 'POST', { bankAccountId: 'bank-scan-a', type: 'HAVALE_EFT_IN', amount: 10, date: '2026-11-10' });
  assert.equal(r.status, 409, 'kilitli döneme banka hareketi 409'); assert.equal(r.body.code, 'PERIOD_LOCKED');
  assert.equal(bankBal(), bb0);
  r = await call('/api/banks/transaction', FIRM, 'POST', { bankAccountId: 'bank-scan-a', type: 'HAVALE_EFT_IN', amount: 10, date: '2026-12-10' });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  // ── 3. Personel ödemesi: dönem kilidi ──────────────────────────────────────
  r = await call('/api/employees/emp-scan/pay', FIRM, 'POST', { type: 'SALARY', amount: 5, date: '2026-11-10', cashRegisterId: 'cash-scan-a' });
  assert.equal(r.status, 409, 'kilitli döneme maaş ödemesi 409'); assert.equal(r.body.code, 'PERIOD_LOCKED');
  r = await call('/api/employees/emp-scan/pay', FIRM, 'POST', { type: 'SALARY', amount: 5, date: '2026-12-10', cashRegisterId: 'cash-scan-a' });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  // ── 4. Çek/senet: oluşturma + kısmi tahsilat dönem kilidi ────────────────
  r = await call('/api/checks', FIRM, 'POST', { type: 'INCOMING_CHECK', drawer: 'T', amount: 100, maturityDate: '2026-12-31', customerId: 'cust-scan-a', issueDate: '2026-11-05' });
  assert.equal(r.status, 409, 'kilitli döneme çek girişi 409'); assert.equal(r.body.code, 'PERIOD_LOCKED');
  r = await call('/api/checks', FIRM, 'POST', { type: 'INCOMING_CHECK', drawer: 'T', amount: 100, maturityDate: '2026-12-31', customerId: 'cust-scan-a', issueDate: '2026-12-05' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call('/api/checks/chk-scan/partial', FIRM, 'POST', { amount: 50, cashRegisterId: 'cash-scan-a', date: '2026-11-15' });
  assert.equal(r.status, 409, 'kilitli döneme kısmi tahsilat 409');
  r = await call('/api/checks/chk-scan/partial', FIRM, 'POST', { amount: 50, cashRegisterId: 'cash-scan-a', date: '2026-12-15' });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  // ── 5. Cari fişi: dönem kilidi ─────────────────────────────────────────────
  const voucher = (date: string) => ({ customerId: 'cust-scan-a', type: 'DEBIT_VOUCHER', side: 'DEBIT', date, amount: 25, description: 'tarama fişi' });
  r = await call('/api/customers/vouchers', FIRM, 'POST', voucher('2026-11-10'));
  assert.equal(r.status, 409, 'kilitli döneme cari fişi 409');
  r = await call('/api/customers/vouchers', FIRM, 'POST', voucher('2026-12-10'));
  assert.equal(r.status, 201, JSON.stringify(r.body));

  // ── 6. FinancialTransactionService: kilit + atomiklik + iptal kapısı ───────
  await assert.rejects(
    FinancialTransactionService.createCollection({ tenantId: A, customerId: 'cust-scan-a', amount: 25, targetType: 'CASH', targetId: 'cash-scan-a', date: '2026-11-10', userId: 'scan-firm' }),
    (e: any) => e?.code === 'PERIOD_LOCKED',
  );
  const accBefore = storage.getState().accountTransactions.length;
  await assert.rejects(
    FinancialTransactionService.createCollection({ tenantId: A, customerId: 'yok-cari', amount: 25, targetType: 'CASH', targetId: 'cash-scan-a', date: '2026-12-10', userId: 'scan-firm' }),
  );
  assert.equal(storage.getState().accountTransactions.length, accBefore, 'başarısız tahsilat kısmi kayıt bırakmaz (atomik)');
  const created = await FinancialTransactionService.createCollection({ tenantId: A, customerId: 'cust-scan-a', amount: 25, targetType: 'CASH', targetId: 'cash-scan-a', date: '2026-12-05', userId: 'scan-firm' });
  assert.equal(storage.getState().accountTransactions.length, accBefore + 1);
  storage.update((db: any) => { db.accountingPeriodLocks.push({ id: 'lock-scan-dec', tenantId: A, period: '2026-12', lockedBy: 'scan-admin', lockedAt: now }); }, true);
  await assert.rejects(
    FinancialTransactionService.cancelAccountTransaction(created.accountTx.id, A, 'test', 'scan-firm'),
    (e: any) => e?.code === 'PERIOD_LOCKED',
  );
  storage.update((db: any) => { db.accountingPeriodLocks = db.accountingPeriodLocks.filter((l: any) => l.period !== '2026-12'); }, true);
  const cancelled = await FinancialTransactionService.cancelAccountTransaction(created.accountTx.id, A, 'test', 'scan-firm');
  assert.equal((cancelled as any).isCancelled, true, 'açık dönemde iptal çalışır');

  // ── 7. Form tasarımları: modül/izin/firma kapsamı ─────────────────────────
  r = await call('/api/form-designs', VIEW);
  assert.equal(r.status, 403, 'izleyici form ucu modül kapısından geçemez');
  r = await call('/api/form-designs', FIRMB);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const bIds = (r.body.formDesigns as any[]).map((d) => d.id);
  assert.ok(bIds.includes('fd-b') && bIds.includes('fd-shared') && !bIds.includes('fd-a'), `B listesi yalnız kendi + paylaşılanları görür: ${bIds.join(',')}`);
  r = await call('/api/form-designs/fd-a', FIRMB);
  assert.equal(r.status, 404, 'B, A tasarımı okuyamaz');
  r = await call('/api/form-designs/fd-shared', FIRM, 'PUT', { name: 'Ele Geçirildi' });
  assert.equal(r.status, 403, 'firma kullanıcısı yerleşik/paylaşılan tasarımı değiştiremez');
  r = await call('/api/form-designs/fd-a', FIRM, 'PUT', { name: 'A Yeni', tenantId: B, isBuiltIn: true, createdBy: 'attacker', version: 99 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const fdA = storage.getState().formDesigns.find((d: any) => d.id === 'fd-a') as any;
  assert.equal(fdA.tenantId, A, 'PUT tenantId devralamaz'); assert.equal(fdA.isBuiltIn, false); assert.equal(fdA.createdBy, 'scan-firm');
  r = await call('/api/form-designs', FIRM, 'POST', { name: 'Sızıntı Denemesi', documentType: 'INVOICE_SALES', tenantId: B, isBuiltIn: true, sections: [] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.formDesign.tenantId, A); assert.equal(r.body.formDesign.isBuiltIn, false);
  assert.equal(r.body.formDesign.createdBy, 'scan-firm', 'createdBy başlıktan değil oturumdan');
  r = await call('/api/form-designs/fd-shared/default', FIRM, 'POST');
  assert.equal(r.status, 403, 'firma paylaşılan tasarımın varsayılan durumunu değiştiremez');
  const sharedBefore = storage.getState().formDesigns.find(d => d.id === 'fd-shared')?.isDefault;
  r = await call('/api/form-designs/fd-a/default', FIRM, 'POST');
  assert.equal(r.status, 200);
  assert.equal(storage.getState().formDesigns.find(d => d.id === 'fd-shared')?.isDefault, sharedBefore);
  for (const [token, expected] of [[FIRM, 'fd-a'], [FIRMB, 'fd-shared']]) {
    const list = await call('/api/form-designs', token);
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.formDesigns.filter((d: any) => d.isDefault).map((d: any) => d.id), [expected]);
    const detail = await call('/api/form-designs/fd-shared', token);
    assert.equal(detail.body.formDesign.isDefault, expected === 'fd-shared');
  }
  r = await call('/api/form-designs/fd-shared', ADMIN, 'PUT', { name: 'Platform Düzenlemesi' });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  // ── 8. Bayi uçları: platform rolü kapısı ───────────────────────────────────
  r = await call('/api/v1/dealer/partners', FIRM);
  assert.equal(r.status, 403, 'firma kullanıcısı bayi listesi göremez');
  r = await call('/api/v1/dealers/dashboard', FIRM);
  assert.equal(r.status, 403, 'firma kullanıcısı bayi paneline giremez');
  r = await call('/api/v1/dealer/partners', ADMIN);
  assert.equal(r.status, 200, JSON.stringify(r.body));

  // ── 9. Sync: sahte SYNCED yok, numara tüketimi yok ────────────────────────
  const seqBefore = (storage.getState() as any).sequences?.SALES_INVOICE?.lastNumber ?? -1;
  r = await call('/api/sync/batch', FIRM, 'POST', { actions: [{ type: 'OFFLINE_SALE', localId: 'loc-1' }] });
  assert.equal(r.status, 503, 'çevrimdışı senkron dürüstçe 503'); assert.equal(r.body.code, 'OFFLINE_SYNC_UNAVAILABLE');
  const seqAfter = (storage.getState() as any).sequences?.SALES_INVOICE?.lastNumber ?? -1;
  assert.equal(seqAfter, seqBefore, 'sync numara tüketmez');
  r = await call('/api/sync/batch', VIEW, 'POST', { actions: [] });
  assert.equal(r.status, 403, 'izleyici sync ucuna yazamaz (izin kapısı)');

  // ── 10. Log temizliği: imzalı belirteçler kayda girmez ────────────────────
  const secretToken = 'GIZLI-BELIRTEC-12345';
  assert.ok(!sanitizeRequestUrl(`/api/v1/public/customer-screen/${secretToken}?x=1`).includes(secretToken));
  assert.ok(!sanitizeRequestUrl(`/api/v1/documents/public-share/${secretToken}`).includes(secretToken));
  assert.equal(sanitizeRequestUrl('/api/invoices?foo=bar'), '/api/invoices');
  MonitoringService.recordRequest('GET', `/api/v1/public/customer-screen/${secretToken}`, 500, 5, A);
  const logs = MonitoringService.getStructuredLogs({ search: secretToken, limit: 50 });
  assert.equal(logs.length, 0, 'belirteç log kaydına girmemeli');

  // Karşılıksız statüsü kasa hareketi yazmasa da işlem tarihinde yevmiye üretir.
  const { deriveJournal } = await import('../services/accountingLedger');
  const period = new Date().toISOString().slice(0, 7);
  storage.update((db: any) => {
    db.checksNotes.push({ ...db.checksNotes.find((c: any) => c.id === 'chk-scan'),
      id: 'chk-bounce', documentNo: 'CEK-BOUNCE', collectedAmount: 0, status: 'IN_PORTFOLIO' });
    db.accountingPeriodLocks.push({ id: 'bounce-lock', tenantId: A, period, lockedBy: 'scan-admin', lockedAt: now });
  }, true);
  const checkState = () => storage.getState().checksNotes.find(c => c.id === 'chk-bounce');
  const journal = () => deriveJournal(storage.getState(), A).entries.filter(e => e.documentNo === 'CEK-BOUNCE');
  const before = { ...checkState() };
  const beforeEntries = journal();
  const bounce = () => call('/api/checks/chk-bounce/status', FIRM, 'PATCH', { status: 'BOUNCED' });
  r = await bounce();
  assert.equal(r.status, 409, 'Kilitli ayda karşılıksız çek fişi oluşmamalı');
  assert.equal(r.body.code, 'PERIOD_LOCKED');
  assert.deepEqual(checkState(), before);
  assert.deepEqual(journal(), beforeEntries);
  storage.update((db: any) => {
    db.accountingPeriodLocks = db.accountingPeriodLocks.filter((l: any) => l.period !== period);
  }, true);
  r = await bounce();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(checkState()?.status, 'BOUNCED');
  assert.equal(journal().length, 1);
  assert.equal(journal()[0].date, checkState()?.statusChangeDate);
  assert.ok(journal()[0].sourceKey.endsWith(':BOUNCED'));

  console.log('System scan security/integrity: izin kapıları, dönem kilidi (kasa/banka/personel/çek/cari fişi/FTS+iptal), form firma kapsamı, bayi platform kapısı, sync dürüstlüğü, log temizliği PASS.');
} finally {
  server.close();
}
