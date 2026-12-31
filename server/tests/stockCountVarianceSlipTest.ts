/**
 * İŞBEY CLOUD — SAYIM FARKI FİŞİ TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Tamamlanmış sayımdan fark fişi: fazla → GİRİŞ, eksik → ÇIKIŞ; sıfır fark
 *     satırına hareket YAZILMAZ.
 *  2. Aynı sayım için ikinci fiş 409; tamamlanmamış sayım 409; fark yoksa 400.
 *  3. applyMovements=true: hareketler hemen yazılır, stok bakiyesi fark kadar
 *     değişir. false: hareket yazılmaz; /apply sonradan tek seferde uygular.
 *  4. /apply ikinci kez 409 (tek seferlik).
 *  5. Tenant izolasyonu + yetki: 401/403; B firması A sayımını/fişini görmez.
 *  6. Mevcut sayım kaydı ve stok hareketi DEĞİŞMEZ (yalnız eklenir).
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'stockCountVarianceSlipTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole stockCountVarianceSlipTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'stock-count-variance-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1StockCountsRouter } = await import('../routes/v1/stockCounts');
const { buildVarianceLines } = await import('../services/stockCountVarianceSlip');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-sv-a', B = 'tnt-sv-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'sv-admin', username: 'sv-admin', fullName: 'SV Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'sv-rapor', username: 'sv-rapor', fullName: 'SV Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'sv-beta', username: 'sv-beta', fullName: 'SV Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [{ id: 'wh-sv', tenantId: A, name: 'Ana Depo', code: 'W1', active: true } as never];
  db.products = [
    { id: 'p-sv-1', tenantId: A, code: 'P1', name: 'Ürün Bir', unit: 'ADET', barcode: '1', purchasePrice: 100, salePrice: 150, vatRate: 20, currentStock: 0, criticalStock: 5, active: true, warehouseId: 'wh-sv', createdAt: now, updatedAt: now,
      variants: [{ id: 'v-sv-1', name: 'Kırmızı', barcode: '11', currentStock: 0, purchasePrice: 100, salePrice: 150, active: true }] } as never,
    { id: 'p-sv-2', tenantId: A, code: 'P2', name: 'Ürün İki', unit: 'ADET', barcode: '2', purchasePrice: 50, salePrice: 80, vatRate: 20, currentStock: 0, criticalStock: 3, active: true, warehouseId: 'wh-sv', createdAt: now, updatedAt: now } as never,
    { id: 'p-sv-3', tenantId: A, code: 'P3', name: 'Ürün Üç', unit: 'ADET', barcode: '3', purchasePrice: 10, salePrice: 20, vatRate: 20, currentStock: 0, criticalStock: 1, active: true, warehouseId: 'wh-sv', createdAt: now, updatedAt: now } as never,
  ];
  db.stockMovements = [];
  db.stockCounts = [
    { id: 'sc-sv-1', tenantId: A, warehouseId: 'wh-sv', warehouseName: 'Ana Depo', countNumber: 'SAY-2026-00001', status: 'COMPLETED', countedBy: 'SV Admin', createdAt: now, completedAt: now,
      items: [
        { productId: 'p-sv-1', variantId: 'v-sv-1', variantName: 'Kırmızı', productCode: 'P1', productName: 'Ürün Bir', barcode: '11', systemQuantity: 10, countedQuantity: 14, variance: 4, unit: 'ADET' },
        { productId: 'p-sv-2', productCode: 'P2', productName: 'Ürün İki', barcode: '2', systemQuantity: 8, countedQuantity: 5, variance: -3, unit: 'ADET' },
        { productId: 'p-sv-3', productCode: 'P3', productName: 'Ürün Üç', barcode: '3', systemQuantity: 2, countedQuantity: 2, variance: 0, unit: 'ADET' },
      ] } as never,
    { id: 'sc-sv-draft', tenantId: A, warehouseId: 'wh-sv', warehouseName: 'Ana Depo', countNumber: 'SAY-2026-00002', status: 'IN_PROGRESS', countedBy: 'SV Admin', createdAt: now, items: [{ productId: 'p-sv-1', productCode: 'P1', productName: 'Ürün Bir', barcode: '1', systemQuantity: 1, countedQuantity: 3, variance: 2, unit: 'ADET' }] } as never,
    { id: 'sc-sv-zero', tenantId: A, warehouseId: 'wh-sv', warehouseName: 'Ana Depo', countNumber: 'SAY-2026-00003', status: 'COMPLETED', countedBy: 'SV Admin', createdAt: now, completedAt: now,
      items: [{ productId: 'p-sv-3', productCode: 'P3', productName: 'Ürün Üç', barcode: '3', systemQuantity: 2, countedQuantity: 2, variance: 0, unit: 'ADET' }] } as never,
    { id: 'sc-sv-b', tenantId: B, warehouseId: 'wh-sv', warehouseName: 'Ana Depo', countNumber: 'SAY-B-1', status: 'COMPLETED', countedBy: 'Beta', createdAt: now, completedAt: now,
      items: [{ productId: 'p-sv-3', productCode: 'P3', productName: 'Ürün Üç', barcode: '3', systemQuantity: 0, countedQuantity: 1, variance: 1, unit: 'ADET' }] } as never,
  ];
  db.stockCountVarianceSlips = [];
});

// ── Saf: fark satırları ─────────────────────────────────────────────────────
const count = storage.getState().stockCounts.find((c: any) => c.id === 'sc-sv-1')!;
const lines = buildVarianceLines(storage.getState(), A, count as any);
assert.equal(lines.length, 2, 'sıfır fark satırı atlanır');
assert.deepEqual(lines.map(l => [l.productId, l.direction, l.quantity]), [['p-sv-1', 'IN', 4], ['p-sv-2', 'OUT', 3]]);
assert.equal(lines[0].unitPrice, 100, 'varyant alış fiyatı kullanılır');
assert.equal(lines[1].unitPrice, 50);

const app = express();
app.use(express.json());
app.use('/api/v1/stock-counts', v1StockCountsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('sv-admin', A), rapor = tok('sv-rapor', A), beta = tok('sv-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

try {
  assert.equal((await call('/api/v1/stock-counts/variance-slips', null)).status, 401);
  assert.equal((await call('/api/v1/stock-counts/variance-slips', rapor, 'POST', { stockCountId: 'sc-sv-1' })).status, 403, 'RAPOR yazamaz');

  // Geçersiz: draft sayım 409, fark yok 400, olmayan 404
  let r = await call('/api/v1/stock-counts/variance-slips', admin, 'POST', { stockCountId: 'sc-sv-draft' });
  assert.equal(r.status, 409);
  r = await call('/api/v1/stock-counts/variance-slips', admin, 'POST', { stockCountId: 'sc-sv-zero' });
  assert.equal(r.status, 400);
  r = await call('/api/v1/stock-counts/variance-slips', admin, 'POST', { stockCountId: 'yok' });
  assert.equal(r.status, 404);

  // applyMovements=true: hareketler hemen yazılır
  const movementsBefore = storage.getState().stockMovements.length;
  const countSnapshot = JSON.stringify(storage.getState().stockCounts.find((c: any) => c.id === 'sc-sv-1'));
  r = await call('/api/v1/stock-counts/variance-slips', admin, 'POST', { stockCountId: 'sc-sv-1', applyMovements: true, notes: 'Aylık sayım' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const slip = r.body.slip;
  assert.match(slip.documentNo, new RegExp(`^COU-${new Date().getFullYear()}-[0-9]{6}$`));
  assert.equal(slip.movementsApplied, true); assert.equal(slip.movementsWritten, 2);
  assert.equal(slip.totalIn, 4); assert.equal(slip.totalOut, 3);
  assert.equal(storage.getState().stockMovements.length, movementsBefore + 2);
  const mvIn = storage.getState().stockMovements.find((m: any) => m.productId === 'p-sv-1' && m.documentNo === slip.documentNo);
  const mvOut = storage.getState().stockMovements.find((m: any) => m.productId === 'p-sv-2' && m.documentNo === slip.documentNo);
  assert.equal(mvIn.direction, 'IN'); assert.equal(mvIn.quantity, 4); assert.equal(mvIn.variantId, 'v-sv-1'); assert.equal(mvIn.movementType, 'COUNT_ADJUSTMENT');
  assert.equal(mvOut.direction, 'OUT'); assert.equal(mvOut.quantity, 3);
  assert.equal(storage.getState().stockMovements.some((m: any) => m.productId === 'p-sv-3'), false, 'sıfır fark hareketi yok');

  // Aynı sayım için ikinci fiş 409
  r = await call('/api/v1/stock-counts/variance-slips', admin, 'POST', { stockCountId: 'sc-sv-1' });
  assert.equal(r.status, 409, 'mükerrer fark fişi yok');

  // B sayımını A göremez; fiş üretemez
  r = await call('/api/v1/stock-counts/variance-slips', admin, 'POST', { stockCountId: 'sc-sv-b' });
  assert.equal(r.status, 404, 'B sayımı A tenant için yok');
  r = await call('/api/v1/stock-counts/variance-slips', beta);
  assert.equal(r.body.slips.length, 0, 'B, A fark fişlerini görmez');

  // applyMovements=false: yalnız fiş; sonradan /apply
  storage.update(db => {
    db.stockCounts.push({ id: 'sc-sv-4', tenantId: A, warehouseId: 'wh-sv', warehouseName: 'Ana Depo', countNumber: 'SAY-2026-00004', status: 'COMPLETED', countedBy: 'SV Admin', createdAt: now, completedAt: now,
      items: [{ productId: 'p-sv-3', productCode: 'P3', productName: 'Ürün Üç', barcode: '3', systemQuantity: 5, countedQuantity: 9, variance: 4, unit: 'ADET' }] } as never);
  });
  const m0 = storage.getState().stockMovements.length;
  r = await call('/api/v1/stock-counts/variance-slips', admin, 'POST', { stockCountId: 'sc-sv-4', applyMovements: false });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const slip4 = r.body.slip;
  assert.equal(slip4.movementsApplied, false); assert.equal(storage.getState().stockMovements.length, m0, 'yalnız fiş: hareket yazılmadı');
  r = await call(`/api/v1/stock-counts/variance-slips/${slip4.id}/apply`, admin, 'POST');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.movementsWritten, 1);
  assert.equal(storage.getState().stockMovements.length, m0 + 1);
  const mv4 = storage.getState().stockMovements.find((m: any) => m.documentNo === slip4.documentNo);
  assert.equal(mv4.direction, 'IN'); assert.equal(mv4.quantity, 4);
  // İkinci /apply 409
  r = await call(`/api/v1/stock-counts/variance-slips/${slip4.id}/apply`, admin, 'POST');
  assert.equal(r.status, 409);

  // Liste + tekil
  r = await call('/api/v1/stock-counts/variance-slips', admin);
  assert.equal(r.body.slips.length, 2);
  r = await call(`/api/v1/stock-counts/variance-slips/${slip.id}`, admin);
  assert.equal(r.body.slip.lines.length, 2);
  r = await call(`/api/v1/stock-counts/variance-slips/${slip.id}`, beta);
  assert.equal(r.status, 404, 'B, A fişini göremez');

  // Sayım kaydı değişmedi (yalnız ekleme)
  assert.equal(JSON.stringify(storage.getState().stockCounts.find((c: any) => c.id === 'sc-sv-1')), countSnapshot, 'sayım kaydı değişmez');

  console.log('Stock count variance slip: lines (in/out, zero skip), one-per-count 409, draft 409, no-variance 400, immediate or deferred apply, double-apply 409, tenant isolation, authz, count immutability PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
