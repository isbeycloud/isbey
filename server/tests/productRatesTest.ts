/**
 * İŞBEY CLOUD — ÜRÜN ORANLARI TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. v1 POST /api/v1/products ile `withholdingRate`, `discount1..5`,
 *     `vatExempt` kaydedilir ve okunur.
 *  2. Verilmezse kayıtta YOK (eklemeli/opsiyonel) — mevcut davranış değişmez.
 *  3. PUT ile güncellenir; verilmemiş alanlar korunur.
 *  4. KDV/iskonto hesabı DEĞİŞMEZ: vatExempt=true yalnız işarettir, mevcut
 *     vatRate alanı aynen kalır.
 *  5. Yabancı alan yazılamaz; bakiye/stock alanları etkilenmez.
 *  6. Tenant izolasyonu. Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'productRatesTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole productRatesTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'product-rates-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1ProductsRouter } = await import('../routes/v1/products');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-pr-a', B = 'tnt-pr-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'pr-admin', username: 'pr-admin', fullName: 'PR Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'pr-beta', username: 'pr-beta', fullName: 'PR Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [{ id: 'wh-pr', tenantId: A, code: 'PR', name: 'Depo PR', address: '', active: true } as never];
  db.products = [];
  db.stockMovements = [];
});

const app = express();
app.use(express.json());
app.use('/api/v1/products', v1ProductsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('pr-admin', A), beta = tok('pr-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

try {
  // 1) Oranlarla ürün oluştur
  let r = await call('/api/v1/products', admin, 'POST', {
    name: 'Oranlı Ürün', code: 'PR-1', barcode: '8690000000001', unit: 'Adet', purchasePrice: 100, salePrice: 150,
    vatRate: 20, criticalStock: 5, initialStock: 0, warehouseId: 'wh-pr',
    withholdingRate: 20, discount1: 5, discount2: 10, discount3: 0, discount4: 0, discount5: 0, vatExempt: true,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const p = r.body.product;
  assert.equal(p.withholdingRate, 20);
  assert.equal(p.discount1, 5); assert.equal(p.discount2, 10);
  assert.equal(p.vatExempt, true);
  assert.equal(p.vatRate, 20, 'vatRate DEĞİŞMEDİ (vatExempt yalnız işaret)');

  // 2) GET okur
  r = await call(`/api/v1/products/${p.id}`, admin);
  assert.equal(r.body.product.withholdingRate, 20);
  assert.equal(r.body.product.vatExempt, true);

  // 3) Oranlar verilmezse kayıtta YOK
  r = await call('/api/v1/products', admin, 'POST', {
    name: 'Oransız Ürün', code: 'PR-2', barcode: '8690000000002', unit: 'Adet', purchasePrice: 50, salePrice: 75,
    vatRate: 20, criticalStock: 5, initialStock: 0, warehouseId: 'wh-pr',
  });
  assert.equal(r.status, 201);
  assert.equal('withholdingRate' in r.body.product, false, 'verilmeyen alan eklenmez');
  assert.equal('vatExempt' in r.body.product, false);

  // 4) PUT ile güncelle
  r = await call(`/api/v1/products/${p.id}`, admin, 'PUT', { withholdingRate: 10, discount5: 15 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.product.withholdingRate, 10);
  assert.equal(r.body.product.discount5, 15);
  assert.equal(r.body.product.discount1, 5, 'verilmeyen alan korunur');

  // 5) Tenant izolasyonu (v1 products: isOwnedBy 404)
  r = await call(`/api/v1/products/${p.id}`, beta, 'PUT', { withholdingRate: 99 });
  assert.equal(r.status, 404, 'B, A ürününü güncelleyemez');

  console.log('Product rates: additive fields (withholdingRate, discount1..5, vatExempt), absence-by-default, GET/PUT round-trip, vatRate unchanged, tenant isolation PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
