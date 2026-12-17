/**
 * İŞBEY CLOUD — DÖNEM KİLİDİ TESTİ (2026-12-17 — eklemeli)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Kilit yokken fatura/gider eskisi gibi yazılır (geriye dönük uyum).
 *  2. POST /api/v1/accounting/period-locks ile ay kilitlenir (201); aynı ay
 *     ikinci kez kilitlenemez (400); geçersiz dönem (2026-13, 2026-1) 400.
 *  3. Kilitli aya FATURA yazılamaz — legacy `/api/invoices` ve v1 (motor)
 *     yolları 409 PERIOD_LOCKED döner; hiçbir belge/stok/cari hareketi yazılmaz.
 *  4. Kilitli aya GİDER yazılamaz — 409 PERIOD_LOCKED.
 *  5. Kilit yalnız o ayı etkiler: başka ay açık kalır.
 *  6. DELETE /period-locks/:period kilidi açar; sonra yazım yeniden mümkün.
 *  7. Tenant izolasyonu: B'nin kilidi A'yı etkilemez; A, B'nin kilidini açamaz.
 *  8. Yetki: RAPOR rolü kilitleyemez (403); oturumsuz 401.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'periodLockTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole periodLockTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'period-lock-data');

const { storage } = await import('../db/storage');
// e-Dönüşüm sağlayıcısı testte YEREL taklit (ağa çıkılmaz; gerçek gönderim yok).
const { ProviderFactory } = await import('../services/providers/providerFactory');
const { TaxpayerService } = await import('../services/taxpayerService');
const oldFactory = ProviderFactory.getProviderForTenant;
const oldCheck = TaxpayerService.checkTaxpayer;
ProviderFactory.getProviderForTenant = (() => ({ provider: { providerId: 'TEST' }, settings: {} })) as typeof oldFactory;
TaxpayerService.checkTaxpayer = (async () => ({ identifier: '0000000000', isEInvoiceUser: false })) as typeof oldCheck;
const { v1AccountingRouter } = await import('../routes/v1/accounting');
const { invoicesRouter } = await import('../routes/invoices');
const { v1InvoicesRouter } = await import('../routes/v1/invoices');
const { default: expensesRouter } = await import('../routes/expenses');
const { migrateMemberships } = await import('../security/memberships');
const periodLock = await import('../services/periodLock');

const A = 'tnt-pl-a', B = 'tnt-pl-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false, selectedServicePlanIds: undefined,
    erpSubscription: { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' } } as never));
  db.users = [
    { id: 'pl-admin', username: 'pl-admin', fullName: 'PL Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'pl-rapor', username: 'pl-rapor', fullName: 'PL Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'pl-beta', username: 'pl-beta', fullName: 'PL Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [{ id: 'wh-pl', tenantId: A, code: 'PL', name: 'Depo PL', address: '', active: true, isDefault: true } as never];
  db.customers = [
    { id: 'c-pl', tenantId: A, code: 'CPL', title: 'Cari PL', type: 'CUSTOMER', taxNumber: '0000000000', phone: '0555', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
    { id: 'c-pl-b', tenantId: B, code: 'CPB', title: 'Cari B', type: 'CUSTOMER', phone: '0555', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
  ];
  db.products = [
    { id: 'p-pl', tenantId: A, code: 'PPL', name: 'Ürün PL', unit: 'Adet', barcode: '1', purchasePrice: 50, salePrice: 100, vatRate: 20, currentStock: 100, criticalStock: 1, active: true, warehouseId: 'wh-pl', createdAt: now, updatedAt: now } as never,
  ];
  db.stockMovements = [{ id: 'sm-pl-0', tenantId: A, productId: 'p-pl', productCode: 'PPL', productName: 'Ürün PL', warehouseId: 'wh-pl', documentNo: 'DEV', documentType: 'ADJUSTMENT', movementType: 'COUNT_ADJUSTMENT', quantity: 100, direction: 'IN', unitPrice: 50, totalAmount: 5000, date: '2026-01-01', userId: 'pl-admin', createdAt: now } as never];
  db.invoices = []; db.currentTransactions = []; db.accountTransactions = [];
  db.expenses = [];
  db.expenseCategories = [{ id: 'ec-pl', tenantId: A, name: 'Kira', isActive: true } as never, { id: 'ec-pl-b', tenantId: B, name: 'Kira', isActive: true } as never];
  db.cashRegisters = [
    { id: 'kasa-pl', tenantId: A, name: 'Kasa A', code: 'K1', isDefault: true, balance: 100000, currency: 'TRY', active: true, openingBalance: 100000 } as never,
    { id: 'kasa-pl-b', tenantId: B, name: 'Kasa B', code: 'K2', isDefault: true, balance: 100000, currency: 'TRY', active: true, openingBalance: 100000 } as never,
  ];
  db.accountingPeriodLocks = [];
  db.accountingTemplates = []; db.accountingAccounts = []; db.fxDifferenceNotes = []; db.fixedAssets = [];
});

const app = express();
app.use(express.json());
app.use('/api/v1/accounting', v1AccountingRouter);
app.use('/api/invoices', invoicesRouter);
app.use('/api/v1/invoices', v1InvoicesRouter);
app.use('/api/expenses', expensesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('pl-admin', A), rapor = tok('pl-rapor', A), beta = tok('pl-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};
const invoiceBody = (date: string, extra: Record<string, unknown> = {}) => ({
  type: 'SALES', customerId: 'c-pl', date, warehouseId: 'wh-pl',
  items: [{ productId: 'p-pl', productCode: 'PPL', productName: 'Ürün PL', quantity: 1, unit: 'Adet', unitPrice: 100, vatRate: 20 }],
  ...extra,
});
const expenseBody = (date: string, extra: Record<string, unknown> = {}) => ({
  expenseCategoryId: 'ec-pl', title: 'Ofis kirası', amount: 100, vatRate: 20, date, paymentMethod: 'CASH', cashRegisterId: 'kasa-pl', ...extra,
});
const ledgerCounts = () => ({
  invoices: storage.getState().invoices.length,
  expenses: storage.getState().expenses.length,
  movements: storage.getState().stockMovements.length,
  ctx: storage.getState().currentTransactions.length,
});

// ── Saf fonksiyon birimleri ─────────────────────────────────────────────────
assert.equal(periodLock.isRealPeriod('2026-11'), true);
assert.equal(periodLock.isRealPeriod('2026-13'), false, 'ay 13 olamaz');
assert.equal(periodLock.isRealPeriod('2026-1'), false);
assert.equal(periodLock.periodOf('2026-11-15'), '2026-11', 'gün → ay');
assert.equal(periodLock.periodOf('2026-11'), '2026-11');
assert.equal(periodLock.periodOf('x'), undefined);

try {
  // 1) Kilit yokken yazım çalışır
  let r = await call('/api/invoices', admin, 'POST', invoiceBody('2026-11-10'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call('/api/expenses', admin, 'POST', expenseBody('2026-11-11'));
  assert.equal(r.status, 200, JSON.stringify(r.body));

  // 2) Yetki + doğrulama
  r = await call('/api/v1/accounting/period-locks');
  assert.equal(r.status, 401, 'oturumsuz 401');
  r = await call('/api/v1/accounting/period-locks', rapor, 'POST', { period: '2026-11' });
  assert.equal(r.status, 403, 'RAPOR kilitleyemez');
  for (const bad of ['2026-13', '2026-1', '', 'Kasım']) {
    r = await call('/api/v1/accounting/period-locks', admin, 'POST', { period: bad });
    assert.equal(r.status, 400, `geçersiz dönem "${bad}" 400`);
  }
  r = await call('/api/v1/accounting/period-locks', admin, 'POST', { period: '2026-11', note: 'Kasım kapanışı' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.lock.period, '2026-11');
  assert.equal(r.body.lock.note, 'Kasım kapanışı');
  r = await call('/api/v1/accounting/period-locks', admin, 'POST', { period: '2026-11' });
  assert.equal(r.status, 400, 'aynı dönem ikinci kez kilitlenemez');
  // RAPOR rolü muhasebe modülüne (moduleGate) giremez — okuma da 403.
  r = await call('/api/v1/accounting/period-locks', rapor);
  assert.equal(r.status, 403, 'RAPOR muhasebe modülüne giremez');

  // 3) Kilitli aya fatura YAZILAMAZ — legacy ve v1 (motor) yolları
  const before = ledgerCounts();
  r = await call('/api/invoices', admin, 'POST', invoiceBody('2026-11-20'));
  assert.equal(r.status, 409, 'legacy fatura 409'); assert.equal(r.body.code, 'PERIOD_LOCKED');
  r = await call('/api/v1/invoices', admin, 'POST', invoiceBody('2026-11-21'));
  assert.equal(r.status, 409, 'v1 fatura 409'); assert.equal(r.body.code, 'PERIOD_LOCKED');
  assert.deepEqual(ledgerCounts(), before, 'reddedilen fatura hiçbir şey yazmaz');
  // 4) Kilitli aya gider YAZILAMAZ
  r = await call('/api/expenses', admin, 'POST', expenseBody('2026-11-22'));
  assert.equal(r.status, 409, 'gider 409'); assert.equal(r.body.code, 'PERIOD_LOCKED');
  assert.deepEqual(ledgerCounts(), before, 'reddedilen gider hiçbir şey yazmaz');
  // 5) Başka ay açık
  r = await call('/api/invoices', admin, 'POST', invoiceBody('2026-12-01'));
  assert.equal(r.status, 200, 'kilitli olmayan ay açık');
  r = await call('/api/expenses', admin, 'POST', expenseBody('2026-12-02'));
  assert.equal(r.status, 200, 'kilitli olmayan aya gider yazılır');

  // 7) Tenant izolasyonu: B kilidi A'yı etkilemez; A, B'nin kilidini açamaz
  r = await call('/api/v1/accounting/period-locks', beta, 'POST', { period: '2026-12' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  r = await call('/api/invoices', admin, 'POST', invoiceBody('2026-12-03'));
  assert.equal(r.status, 200, 'B nin 2026-12 kilidi A yı etkilemez');
  r = await call('/api/v1/accounting/period-locks/2026-12', admin, 'DELETE');
  assert.equal(r.status, 404, 'A, B nin kilidini açamaz (kendi firmasında kilit yok)');
  r = await call('/api/invoices', admin, 'POST', invoiceBody('2026-11-23'));
  assert.equal(r.status, 409, 'A nın 2026-11 kilidi hâlâ geçerli');

  // 6) Kilit açma
  r = await call('/api/v1/accounting/period-locks/2026-11', rapor, 'DELETE');
  assert.equal(r.status, 403, 'RAPOR kilit açamaz');
  r = await call('/api/v1/accounting/period-locks/2026-11', admin, 'DELETE');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call('/api/invoices', admin, 'POST', invoiceBody('2026-11-24'));
  assert.equal(r.status, 200, 'kilit açıldıktan sonra yazım yeniden mümkün');

  console.log('Period lock: create/list/delete, invalid period 400, duplicate 400, locked-month invoice (legacy+v1) and expense 409 without writes, other months open, tenant isolation, RAPOR 403 PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
  ProviderFactory.getProviderForTenant = oldFactory;
  TaxpayerService.checkTaxpayer = oldCheck;
}
