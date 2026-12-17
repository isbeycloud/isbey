/**
 * İŞBEY CLOUD — EK RAPORLAR TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Stok Envanteri: hareketlerden net miktar (giriş−çıkış), varyant kırılımı,
 *     depo/kritik/arama filtresi, salt okunur (stok değişmez).
 *  2. Tahsilat Analizi: kasa + banka + çek tahsilatları; kanal/para/cari/ay
 *     kırılımı; kısmi çek tahsilinin çift sayılmaması; dönem filtresi.
 *  3. Çek-Senet Durum: tür/yön/durum/vade/gecikme; kısmi tahsil kalanı;
 *     vadesi geçen sayısı; durum dağılımı.
 *  4. Tenant izolasyonu: B firması A verisini görmez; geçersiz tarih → 400;
 *     auth yok → 401; RAPOR rolü okuyabilir (salt okunur).
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'extraReportsTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole extraReportsTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'extra-reports-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1ReportsRouter } = await import('../routes/v1/reports');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-er-a', B = 'tnt-er-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'er-admin', username: 'er-admin', fullName: 'ER Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'er-rapor', username: 'er-rapor', fullName: 'ER Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'er-beta', username: 'er-beta', fullName: 'ER Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [{ id: 'wh-er', tenantId: A, code: 'WH1', name: 'Ana Depo', address: '', active: true } as never];
  db.products = [
    { id: 'p-er-1', tenantId: A, code: 'P1', name: 'Ürün Bir', unit: 'ADET', barcode: '1', purchasePrice: 100, salePrice: 150, vatRate: 20, currentStock: 0, criticalStock: 5, active: true, warehouseId: 'wh-er', createdAt: now, updatedAt: now,
      variants: [{ id: 'v-1', name: 'Kırmızı', barcode: '11', currentStock: 0, purchasePrice: 100, salePrice: 150, active: true }] } as never,
    { id: 'p-er-2', tenantId: A, code: 'P2', name: 'Ürün İki', unit: 'ADET', barcode: '2', purchasePrice: 50, salePrice: 80, vatRate: 20, currentStock: 10, criticalStock: 3, active: true, warehouseId: 'wh-er', createdAt: now, updatedAt: now } as never,
    { id: 'p-er-b', tenantId: B, code: 'PB', name: 'B Ürün', unit: 'ADET', barcode: '3', purchasePrice: 10, salePrice: 20, vatRate: 20, currentStock: 99, criticalStock: 1, active: true, warehouseId: 'wh-er', createdAt: now, updatedAt: now } as never,
  ];
  db.stockMovements = [
    { id: 'sm-1', tenantId: A, productId: 'p-er-1', variantId: 'v-1', productCode: 'P1', productName: 'Ürün Bir', warehouseId: 'wh-er', documentNo: 'A1', documentType: 'INVOICE', movementType: 'PURCHASE', quantity: 20, direction: 'IN', unitPrice: 100, totalAmount: 2000, date: '2026-01-10', userId: 'er-admin', createdAt: now },
    { id: 'sm-2', tenantId: A, productId: 'p-er-1', variantId: 'v-1', productCode: 'P1', productName: 'Ürün Bir', warehouseId: 'wh-er', documentNo: 'S1', documentType: 'INVOICE', movementType: 'SALE', quantity: 5, direction: 'OUT', unitPrice: 150, totalAmount: 750, date: '2026-01-15', userId: 'er-admin', createdAt: now },
    { id: 'sm-b', tenantId: B, productId: 'p-er-b', productCode: 'PB', productName: 'B Ürün', warehouseId: 'wh-er', documentNo: 'B1', documentType: 'INVOICE', movementType: 'PURCHASE', quantity: 99, direction: 'IN', unitPrice: 10, totalAmount: 990, date: '2026-01-10', userId: 'er-beta', createdAt: now },
  ] as never;
  db.customers = [
    { id: 'c-er-1', tenantId: A, code: 'C1', title: 'Müşteri Bir', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, currency: 'TRY', createdAt: now, updatedAt: now },
    { id: 'c-er-b', tenantId: B, code: 'CB', title: 'B Müşteri', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, currency: 'TRY', createdAt: now, updatedAt: now },
  ] as never;
  db.cashRegisters = [{ id: 'cash-er', tenantId: A, name: 'TL Kasa', code: 'K1', isDefault: true, balance: 1000, currency: 'TRY', active: true } as never];
  db.bankAccounts = [{ id: 'bank-er', tenantId: A, bankName: 'X Bank', accountName: 'TL', accountNo: '1', branchName: 'M', iban: 'TR0', currency: 'TRY', balance: 5000, isDefault: true, active: true } as never];
  db.cashTransactions = [
    { id: 'ct-1', tenantId: A, cashRegisterId: 'cash-er', cashRegisterName: 'TL Kasa', documentNo: 'K-1', type: 'COLLECTION', direction: 'IN', amount: 500, date: '2026-01-12', customerId: 'c-er-1', customerTitle: 'Müşteri Bir', description: 'Nakit tahsilat', userId: 'er-admin', createdAt: now },
    { id: 'ct-2', tenantId: A, cashRegisterId: 'cash-er', cashRegisterName: 'TL Kasa', documentNo: 'K-2', type: 'PAYMENT', direction: 'OUT', amount: 200, date: '2026-01-13', description: 'Ödeme', userId: 'er-admin', createdAt: now },
    { id: 'ct-b', tenantId: B, cashRegisterId: 'cash-er', cashRegisterName: 'TL Kasa', documentNo: 'KB', type: 'COLLECTION', direction: 'IN', amount: 999, date: '2026-01-12', customerId: 'c-er-b', customerTitle: 'B Müşteri', description: 'B', userId: 'er-beta', createdAt: now },
  ] as never;
  db.bankTransactions = [
    { id: 'bt-1', tenantId: A, bankAccountId: 'bank-er', bankAccountName: 'X Bank TL', documentNo: 'B-1', type: 'HAVALE_EFT_IN', direction: 'IN', amount: 1200, date: '2026-01-14', customerId: 'c-er-1', customerTitle: 'Müşteri Bir', description: 'Havale', userId: 'er-admin', createdAt: now },
    { id: 'bt-2', tenantId: A, bankAccountId: 'bank-er', bankAccountName: 'X Bank TL', documentNo: 'B-2', type: 'HAVALE_EFT_OUT', direction: 'OUT', amount: 300, date: '2026-01-16', description: 'Ödeme', userId: 'er-admin', createdAt: now },
  ] as never;
  db.checksNotes = [
    { id: 'chk-er-1', tenantId: A, type: 'INCOMING_CHECK', documentNo: 'CEK1', bankName: 'X Bank', branchName: 'M', accountNo: '1', checkNumber: '001', drawer: 'Keşideci', amount: 1000, issueDate: '2025-12-01', maturityDate: '2026-01-10', customerId: 'c-er-1', customerTitle: 'Müşteri Bir', status: 'COLLECTED', statusChangeDate: '2026-01-10', userId: 'er-admin', createdAt: now },
    { id: 'chk-er-2', tenantId: A, type: 'INCOMING_PROMISSORY', documentNo: 'SEN1', drawer: 'Keşideci 2', amount: 500, issueDate: '2025-12-01', maturityDate: '2026-02-10', customerId: 'c-er-1', customerTitle: 'Müşteri Bir', status: 'IN_PORTFOLIO', collectedAmount: 200, partialPayments: [{ id: 'pp-1', date: '2026-01-20', amount: 200, documentNo: 'SEN1', createdAt: now }], userId: 'er-admin', createdAt: now },
    { id: 'chk-er-3', tenantId: A, type: 'OUTGOING_CHECK', documentNo: 'CEK2', bankName: 'Y Bank', drawer: 'Biz', amount: 300, issueDate: '2025-12-01', maturityDate: '2026-01-05', customerId: 'c-er-1', customerTitle: 'Müşteri Bir', status: 'IN_PORTFOLIO', userId: 'er-admin', createdAt: now },
    { id: 'chk-er-b', tenantId: B, type: 'INCOMING_CHECK', documentNo: 'CEKB', drawer: 'B', amount: 777, issueDate: '2025-12-01', maturityDate: '2026-01-10', customerId: 'c-er-b', customerTitle: 'B Müşteri', status: 'IN_PORTFOLIO', userId: 'er-beta', createdAt: now },
  ] as never;
});

const balancesBefore = JSON.stringify({
  stocks: storage.getState().products.map((p: any) => [p.id, p.currentStock, (p.variants || []).map((v: any) => v.currentStock)]),
  cash: storage.getState().cashRegisters.map((c: any) => c.balance),
  bank: storage.getState().bankAccounts.map((b: any) => b.balance),
});

const app = express();
app.use(express.json());
app.use('/api/v1/reports', v1ReportsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('er-admin', A), rapor = tok('er-rapor', A), beta = tok('er-beta', B);
const call = async (url: string, token: string | null) => {
  const r = await fetch(origin + url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

try {
  assert.equal((await call('/api/v1/reports/inventory', null)).status, 401, 'token yok → 401');
  assert.equal((await call('/api/v1/reports/inventory?from=2026-13-99', admin)).status, 400, 'geçersiz tarih 400');
  assert.equal((await call('/api/v1/reports/inventory?from=2026-02-01&to=2026-01-01', admin)).status, 400, 'ters aralık 400');

  // ── Stok Envanteri ──
  // p-er-1 varyantlı: v-1 giriş 20, çıkış 5 → 15. p-er-2 hareket yok → kart stoğu 10.
  let r = await call('/api/v1/reports/inventory', admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.rows.length, 2, 'A ürünleri 2 satır (B görünmez)');
  const p1 = r.body.rows.find((x: any) => x.productId === 'p-er-1');
  assert.equal(p1.currentStock, 15); assert.equal(p1.inQty, 20); assert.equal(p1.outQty, 5); assert.equal(p1.variantName, 'Kırmızı');
  const p2 = r.body.rows.find((x: any) => x.productId === 'p-er-2');
  assert.equal(p2.currentStock, 10, 'hareketsiz ürün kart stoğu');
  assert.equal(r.body.totals.totalQuantity, 25);
  // dönem filtresi: 2026-01-12 sonrası yalnız çıkış (5) → net -5
  r = await call('/api/v1/reports/inventory?from=2026-01-12', admin);
  const p1f = r.body.rows.find((x: any) => x.productId === 'p-er-1');
  assert.equal(p1f.currentStock, -5, 'dönem içi net: 0 giriş - 5 çıkış');
  assert.equal(p1f.outQty, 5);
  // kritik filtresi: p-er-1 (15 > 5 değil); p-er-2 10>3; tümü kritik değil
  r = await call('/api/v1/reports/inventory?onlyCritical=1', admin);
  assert.equal(r.body.rows.length, 0, 'kritik stok yok');
  // arama
  r = await call('/api/v1/reports/inventory?search=İki', admin);
  assert.equal(r.body.rows.length, 1); assert.equal(r.body.rows[0].productId, 'p-er-2');

  // ── Tahsilat Analizi ──
  // Kasa 500 + banka 1200 + çek tamamlanan 1000 (2026-01-10) + kısmi senet 200 (2026-01-20) = 2900 (tek para TRY)
  r = await call('/api/v1/reports/collection-analysis', admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.totals.count, 4, JSON.stringify(r.body.lines.map((l: any) => l.id))); // kasa + banka + tamamlanan çek + kısmi senet tahsilatı (B'nin ct-b'si süzülür)
  assert.equal(r.body.byCurrency[0].currency, 'TRY');
  assert.equal(r.body.byCurrency[0].total, 2900);
  const kinds = Object.fromEntries(r.body.byKind.map((k: any) => [k.kind, k.total]));
  assert.equal(kinds.CASH, 500); assert.equal(kinds.BANK, 1200); assert.equal(kinds.CHECK, 1200);
  assert.equal(r.body.byCustomer[0].total, 2900, 'çek/senet müşterisi ilk sırada');
  // dönem filtresi: Ocak 2026 → 4 kayıt; 2026-01-13..2026-01-15 → banka 1200 + çek 1000 (10 Ocak dışı!) → 1200
  r = await call('/api/v1/reports/collection-analysis?from=2026-01-13&to=2026-01-15', admin);
  assert.equal(r.body.totals.count, 1, JSON.stringify(r.body.lines.map((l: any) => l.id)));
  assert.equal(r.body.byCurrency[0].total, 1200);
  // B tenant sıfır görür
  r = await call('/api/v1/reports/collection-analysis', beta);
  assert.equal(r.body.totals.count, 0, 'B tahsilat görmez');

  // ── Çek-Senet Durum ──
  r = await call('/api/v1/reports/checks-status', admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.rows.length, 3, 'B çeki görünmez');
  assert.equal(r.body.totals.count, 3);
  assert.equal(r.body.totals.amount, 1800);
  assert.equal(r.body.totals.collectedAmount, 1200, '1000 tamamlanan + 200 kısmi');
  assert.equal(r.body.totals.remainingAmount, 600);
  assert.equal(r.body.totals.partialCount, 1);
  const semi = r.body.rows.find((x: any) => x.id === 'chk-er-2');
  assert.equal(semi.remainingAmount, 300); assert.equal(semi.partialCount, 1);
  // vadesi geçen (bugün 2026-12-17): SEN1 (2026-02-10) ve CEK2 (2026-01-05) portföyde → 2 gecikmiş
  assert.equal(r.body.totals.overdueCount, 2, JSON.stringify(r.body.rows.map((x: any) => [x.id, x.overdueDays])));
  r = await call('/api/v1/reports/checks-status?overdue=1', admin);
  assert.equal(r.body.rows.length, 2);
  r = await call('/api/v1/reports/checks-status?kind=PROMISSORY', admin);
  assert.equal(r.body.rows.length, 1); assert.equal(r.body.rows[0].id, 'chk-er-2');
  r = await call('/api/v1/reports/checks-status?direction=OUTGOING', admin);
  assert.equal(r.body.rows.length, 1); assert.equal(r.body.rows[0].id, 'chk-er-3');
  r = await call('/api/v1/reports/checks-status?status=COLLECTED', admin);
  assert.equal(r.body.rows.length, 1); assert.equal(r.body.rows[0].id, 'chk-er-1');
  r = await call('/api/v1/reports/checks-status', beta);
  assert.equal(r.body.rows.length, 1); assert.equal(r.body.rows[0].id, 'chk-er-b');

  // RAPOR rolü okuyabilir (salt okunur uçlar)
  assert.equal((await call('/api/v1/reports/inventory', rapor)).status, 200);
  assert.equal((await call('/api/v1/reports/collection-analysis', rapor)).status, 200);
  assert.equal((await call('/api/v1/reports/checks-status', rapor)).status, 200);

  // Salt okunur: hiçbir bakiye değişmedi
  assert.equal(JSON.stringify({
    stocks: storage.getState().products.map((p: any) => [p.id, p.currentStock, (p.variants || []).map((v: any) => v.currentStock)]),
    cash: storage.getState().cashRegisters.map((c: any) => c.balance),
    bank: storage.getState().bankAccounts.map((b: any) => b.balance),
  }), balancesBefore, 'rapor uçları bakiye DEĞİŞTİRMEZ');

  console.log('Extra reports: inventory (variant/net/period/filters), collection analysis (cash+bank+check, partial no-double), checks status (overdue/partial/kind/direction) + tenant isolation + authz + read-only PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
