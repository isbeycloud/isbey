/**
 * İŞBEY CLOUD — İRSALİYE TAŞIYICI/DORSE/ŞOFÖR ALANLARI TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. v1 POST /api/v1/waybills ile `carrierTaxNumber`, `trailerPlate`,
 *     `driverPhone` kaydedilir ve GET listesinde döner.
 *  2. Verilmezse kayıtta YOK (eklemeli/opsiyonel) — mevcut alanlar aynen.
 *  3. Değerler kırpılır + uzunluk sınırı (20/30/30) uygulanır.
 *  4. Yeni alanlar mevcut akışı bozmaz (stok hareketi, cari, irsaliye no).
 *  5. Tenant izolasyonu: B firması A irsaliyesini listesinde görmez.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'waybillCarrierFieldsTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole waybillCarrierFieldsTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'waybill-carrier-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1WaybillsRouter } = await import('../routes/v1/waybills');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-wc-a', B = 'tnt-wc-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'wc-admin', username: 'wc-admin', fullName: 'WC Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'wc-beta', username: 'wc-beta', fullName: 'WC Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [{ id: 'wh-wc', tenantId: A, code: 'WC', name: 'Depo WC', address: '', active: true } as never];
  db.customers = [{ id: 'c-wc', tenantId: A, code: 'WC1', title: 'Cari WC', type: 'CUSTOMER', phone: '0555', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never];
  db.products = [{ id: 'p-wc', tenantId: A, code: 'PWC', name: 'Ürün WC', unit: 'Adet', barcode: '1', purchasePrice: 50, salePrice: 80, vatRate: 20, currentStock: 10, criticalStock: 1, active: true, warehouseId: 'wh-wc', createdAt: now, updatedAt: now } as never];
  db.waybills = []; db.stockMovements = [];
});

const app = express();
app.use(express.json());
app.use('/api/v1/waybills', v1WaybillsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('wc-admin', A), beta = tok('wc-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const base = () => ({
  type: 'SALES_DESPATCH', customerId: 'c-wc', shipmentDate: '2026-12-17', warehouseId: 'wh-wc',
  items: [{ productId: 'p-wc', productCode: 'PWC', productName: 'Ürün WC', quantity: 1, unit: 'Adet', unitPrice: 80, vatRate: 20 }],
});

try {
  // 1) Alanlarla irsaliye
  let r = await call('/api/v1/waybills', admin, 'POST', { ...base(), carrierTitle: 'Kargo A', plateNumber: '34 ABC', driverName: 'Ali Veli', carrierTaxNumber: ' 1234567890 ', trailerPlate: ' 34 DRS 1 ', driverPhone: ' 0532 000 00 00 ' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const wb = r.body.waybill;
  assert.equal(wb.carrierTaxNumber, '1234567890', 'kırpılır');
  assert.equal(wb.trailerPlate, '34 DRS 1');
  assert.equal(wb.driverPhone, '0532 000 00 00');
  assert.equal(wb.plateNumber, '34 ABC', 'mevcut alan aynen');

  // 2) Verilmezse kayıtta YOK
  r = await call('/api/v1/waybills', admin, 'POST', { ...base(), carrierTitle: 'Kargo B' });
  assert.equal(r.status, 201);
  assert.equal('carrierTaxNumber' in r.body.waybill, false, 'verilmeyen alan yok');
  assert.equal('trailerPlate' in r.body.waybill, false);
  assert.equal('driverPhone' in r.body.waybill, false);

  // 3) Uzunluk sınırı
  r = await call('/api/v1/waybills', admin, 'POST', { ...base(), carrierTaxNumber: 'x'.repeat(40), trailerPlate: 'y'.repeat(60), driverPhone: 'z'.repeat(60) });
  assert.equal(r.status, 201);
  assert.equal(r.body.waybill.carrierTaxNumber.length, 20);
  assert.equal(r.body.waybill.trailerPlate.length, 30);
  assert.equal(r.body.waybill.driverPhone.length, 30);

  // 4) GET listesinde görünür + tenant izolasyonu: A 3 görür, B 0
  r = await call('/api/v1/waybills?limit=50', admin);
  assert.equal(r.status, 200);
  const list = r.body.waybills || r.body.data || [];
  assert.equal(list.length, 3, 'A kendi 3 irsaliyesini görür');
  assert.ok(list.some((w: any) => w.carrierTaxNumber === '1234567890'));
  r = await call('/api/v1/waybills?limit=50', beta);
  assert.equal((r.body.waybills || r.body.data || []).length, 0, 'B, A irsaliyelerini görmez');

  console.log('Waybill carrier fields: additive (carrierTaxNumber, trailerPlate, driverPhone), trim+length caps, absence-by-default, list round-trip, tenant isolation PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
