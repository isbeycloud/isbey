/**
 * İŞBEY CLOUD — AÇIK İRSALİYE RAPORU TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Yalnız PENDING irsaliyeler listelenir (INVOICED/CANCELLED hariç).
 *  2. Tutar: satır `lineGrandTotal` varsa o; yoksa lineTotal + KDV.
 *  3. type filtresi (SALES_DESPATCH / PURCHASE_DESPATCH), cari filtresi, arama,
 *     tarih aralığı; geçersiz tür/tarih → 400.
 *  4. Cari bazlı özet + toplamlar.
 *  5. Tenant izolasyonu: B firması A irsaliyesini görmez.
 *  6. Yetki: token yok 401; RAPOR okuyabilir (salt okunur).
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'openWaybillsReportTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole openWaybillsReportTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'open-waybills-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1ReportsRouter } = await import('../routes/v1/reports');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-ow-a', B = 'tnt-ow-b';
const now = new Date().toISOString();
const line = (qty: number, price: number, vat: number, grand?: number) => ({ productId: 'p', productCode: 'P', productName: 'Ürün', quantity: qty, unit: 'ADET', unitPrice: price, vatRate: vat, lineTotal: qty * price, ...(grand !== undefined ? { lineGrandTotal: grand } : {}) });
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'ow-admin', username: 'ow-admin', fullName: 'OW Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'ow-rapor', username: 'ow-rapor', fullName: 'OW Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'ow-beta', username: 'ow-beta', fullName: 'OW Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  const base = { customerCode: 'C', customerTitle: 'Cari', warehouseId: 'wh', userId: 'ow-admin', createdAt: now, updatedAt: now };
  db.waybills = [
    // Satış 1: lineGrandTotal VAR → 1200 (lineTotal 1000 değil)
    { ...base, id: 'w1', tenantId: A, waybillNo: 'IRS-1', type: 'SALES_DESPATCH', status: 'PENDING', customerId: 'c-1', customerTitle: 'Müşteri Bir', date: '2026-12-01', shipmentDate: '2026-12-01', carrierTitle: 'Kargo A', plateNumber: '34 ABC', items: [line(10, 100, 20, 1200)] } as never,
    // Satış 2: lineGrandTotal YOK → lineTotal 500 + %20 = 600
    { ...base, id: 'w2', tenantId: A, waybillNo: 'IRS-2', type: 'SALES_DESPATCH', status: 'PENDING', customerId: 'c-1', customerTitle: 'Müşteri Bir', date: '2026-12-05', shipmentDate: '2026-12-05', items: [line(5, 100, 20)] } as never,
    // Alış 1: 300
    { ...base, id: 'w3', tenantId: A, waybillNo: 'IRSA-1', type: 'PURCHASE_DESPATCH', status: 'PENDING', customerId: 'c-2', customerTitle: 'Tedarikçi İki', date: '2026-12-03', shipmentDate: '2026-12-03', items: [line(3, 100, 0, 300)] } as never,
    // Faturalanmış (PENDING değil) → listede YOK
    { ...base, id: 'w4', tenantId: A, waybillNo: 'IRS-4', type: 'SALES_DESPATCH', status: 'INVOICED', customerId: 'c-1', customerTitle: 'Müşteri Bir', date: '2026-12-02', shipmentDate: '2026-12-02', items: [line(1, 999, 20, 9999)] } as never,
    // İptal → YOK
    { ...base, id: 'w5', tenantId: A, waybillNo: 'IRS-5', type: 'SALES_DESPATCH', status: 'CANCELLED', customerId: 'c-1', customerTitle: 'Müşteri Bir', date: '2026-12-02', shipmentDate: '2026-12-02', items: [line(1, 555, 20, 5555)] } as never,
    // B firması (tenant izolasyonu)
    { ...base, id: 'wb', tenantId: B, waybillNo: 'IRS-B', type: 'SALES_DESPATCH', status: 'PENDING', customerId: 'c-b', customerTitle: 'Beta Cari', date: '2026-12-01', shipmentDate: '2026-12-01', items: [line(1, 777, 0, 777)] } as never,
  ];
});

const app = express();
app.use(express.json());
app.use('/api/v1/reports', v1ReportsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('ow-admin', A), rapor = tok('ow-rapor', A), beta = tok('ow-beta', B);
const call = async (url: string, token: string | null) => {
  const r = await fetch(origin + url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

try {
  assert.equal((await call('/api/v1/reports/open-waybills', null)).status, 401, 'token yok → 401');
  let r = await call('/api/v1/reports/open-waybills', admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.rows.length, 3, 'yalnız 3 PENDING (A)');
  assert.equal(r.body.totals.count, 3);
  assert.equal(r.body.totals.salesCount, 2);
  assert.equal(r.body.totals.purchaseCount, 1);
  assert.equal(r.body.totals.amount, 1200 + 600 + 300, 'tutar: lineGrandTotal öncelikli + KDV hesaplı');
  assert.equal(r.body.totals.quantity, 10 + 5 + 3);
  assert.equal(r.body.totals.customerCount, 2);
  const w1 = r.body.rows.find((x: any) => x.id === 'w1');
  assert.equal(w1.amount, 1200, 'lineGrandTotal kullanıldı (1200, 1000 değil)');
  const w2 = r.body.rows.find((x: any) => x.id === 'w2');
  assert.equal(w2.amount, 600, 'lineGrandTotal yok → lineTotal + %20 KDV');

  // type filtresi
  r = await call('/api/v1/reports/open-waybills?type=SALES_DESPATCH', rapor);
  assert.equal(r.body.rows.length, 2); assert.equal(r.body.totals.amount, 1800);
  r = await call('/api/v1/reports/open-waybills?type=PURCHASE_DESPATCH', admin);
  assert.equal(r.body.rows.length, 1); assert.equal(r.body.totals.amount, 300);
  r = await call('/api/v1/reports/open-waybills?type=WRONG', admin);
  assert.equal(r.status, 400);

  // cari filtresi + arama + tarih
  r = await call('/api/v1/reports/open-waybills?customerId=c-1', admin);
  assert.equal(r.body.rows.length, 2);
  r = await call('/api/v1/reports/open-waybills?search=kargo', admin);
  assert.equal(r.body.rows.length, 1); assert.equal(r.body.rows[0].id, 'w1');
  r = await call('/api/v1/reports/open-waybills?from=2026-12-02&to=2026-12-04', admin);
  assert.equal(r.body.rows.length, 1); assert.equal(r.body.rows[0].id, 'w3');
  r = await call('/api/v1/reports/open-waybills?from=2026-13-99', admin);
  assert.equal(r.status, 400, 'geçersiz tarih 400');

  // cari özet
  r = await call('/api/v1/reports/open-waybills', admin);
  const c1 = r.body.byCustomer.find((x: any) => x.customerId === 'c-1');
  assert.equal(c1.count, 2); assert.equal(c1.amount, 1800);

  // tenant izolasyonu
  r = await call('/api/v1/reports/open-waybills', beta);
  assert.equal(r.body.rows.length, 1); assert.equal(r.body.rows[0].id, 'wb');
  assert.equal(r.body.totals.amount, 777);

  console.log('Open waybills report: PENDING-only, lineGrandTotal precedence + VAT fallback, type/customer/search/date filters, invalid 400, byCustomer, tenant isolation, authz PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
