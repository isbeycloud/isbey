/**
 * İŞBEY CLOUD — REZERVE STOK HESABI TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Açık SALES_ORDER kalemlerinin sevk edilmemiş kalanı rezervedir;
 *     `available = onHand − reserved`. İptal/teslim sipariş rezerve ETMEZ.
 *  2. Sevk edilen (shippedQuantity) miktar rezerveden düşer.
 *  3. PURCHASE_ORDER rezerve etmez. Tenant B siparişleri A'ya sızmaz.
 *  4. /products liste yanıtına `reservedStock`/`availableStock` eklenir;
 *     mevcut `currentStock` DEĞİŞMEZ. /products/stock-availability raporu.
 *  5. Yetki: 401; RAPOR okuyabilir. Salt okunur (stok/sipariş değişmez).
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'reservedStockTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole reservedStockTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'reserved-stock-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1ProductsRouter } = await import('../routes/v1/products');
const { computeReservations, reservedStockSummary, reservedFor } = await import('../services/reservedStock');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-rs-a', B = 'tnt-rs-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'rs-admin', username: 'rs-admin', fullName: 'RS Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'rs-rapor', username: 'rs-rapor', fullName: 'RS Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'rs-beta', username: 'rs-beta', fullName: 'RS Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [{ id: 'wh-rs', tenantId: A, name: 'Ana Depo', code: 'W1', active: true } as never];
  db.products = [
    { id: 'p-rs-1', tenantId: A, code: 'P1', name: 'Ürün Bir', unit: 'ADET', barcode: '1', purchasePrice: 100, salePrice: 150, vatRate: 20, currentStock: 50, criticalStock: 5, active: true, warehouseId: 'wh-rs', createdAt: now, updatedAt: now,
      variants: [{ id: 'v-rs-1', name: 'Kırmızı', barcode: '11', currentStock: 50, purchasePrice: 100, salePrice: 150, active: true }] } as never,
    { id: 'p-rs-2', tenantId: A, code: 'P2', name: 'Ürün İki', unit: 'ADET', barcode: '2', purchasePrice: 50, salePrice: 80, vatRate: 20, currentStock: 20, criticalStock: 3, active: true, warehouseId: 'wh-rs', createdAt: now, updatedAt: now } as never,
    { id: 'p-rs-b', tenantId: B, code: 'PB', name: 'B Ürün', unit: 'ADET', barcode: '9', purchasePrice: 10, salePrice: 20, vatRate: 20, currentStock: 600, criticalStock: 1, active: true, warehouseId: 'wh-rs', createdAt: now, updatedAt: now } as never,
  ];
  db.stockMovements = [
    { id: 'sm-rs-1', tenantId: A, productId: 'p-rs-1', variantId: 'v-rs-1', productCode: 'P1', productName: 'Ürün Bir', warehouseId: 'wh-rs', documentNo: 'A1', documentType: 'INVOICE', movementType: 'PURCHASE', quantity: 50, direction: 'IN', unitPrice: 100, totalAmount: 5000, date: '2026-01-05', userId: 'rs-admin', createdAt: now },
    { id: 'sm-rs-2', tenantId: A, productId: 'p-rs-2', productCode: 'P2', productName: 'Ürün İki', warehouseId: 'wh-rs', documentNo: 'A2', documentType: 'INVOICE', movementType: 'PURCHASE', quantity: 20, direction: 'IN', unitPrice: 50, totalAmount: 1000, date: '2026-01-05', userId: 'rs-admin', createdAt: now },
  ] as never;
  const baseOrder = { tenantId: A, customerId: 'c', customerCode: 'C', customerTitle: 'Müşteri', date: '2026-01-10', deliveryDate: '2026-01-20', subTotal: 0, totalDiscount: 0, totalVat: 0, grandTotal: 0, warehouseId: 'wh-rs', userId: 'rs-admin', createdAt: now, updatedAt: now };
  db.orders = [
    { ...baseOrder, id: 'o-rs-1', orderNo: 'SIP-1', type: 'SALES_ORDER', status: 'CONFIRMED',
      items: [{ productId: 'p-rs-1', variantId: 'v-rs-1', productCode: 'P1', productName: 'Ürün Bir', orderedQuantity: 30, shippedQuantity: 0, remainingQuantity: 30, unit: 'ADET', unitPrice: 150, discount1: 0, discount2: 0, vatRate: 20, vatAmount: 0, lineTotal: 0, lineGrandTotal: 0 }] } as never,
    { ...baseOrder, id: 'o-rs-2', orderNo: 'SIP-2', type: 'SALES_ORDER', status: 'PARTIALLY_SHIPPED',
      items: [
        { productId: 'p-rs-1', variantId: 'v-rs-1', productCode: 'P1', productName: 'Ürün Bir', orderedQuantity: 20, shippedQuantity: 12, remainingQuantity: 8, unit: 'ADET', unitPrice: 150, discount1: 0, discount2: 0, vatRate: 20, vatAmount: 0, lineTotal: 0, lineGrandTotal: 0 },
        { productId: 'p-rs-2', productCode: 'P2', productName: 'Ürün İki', orderedQuantity: 10, shippedQuantity: 4, remainingQuantity: 6, unit: 'ADET', unitPrice: 80, discount1: 0, discount2: 0, vatRate: 20, vatAmount: 0, lineTotal: 0, lineGrandTotal: 0 },
      ] } as never,
    // İptal/teslim rezerve etmez
    { ...baseOrder, id: 'o-rs-cancel', orderNo: 'SIP-3', type: 'SALES_ORDER', status: 'CANCELLED',
      items: [{ productId: 'p-rs-2', productCode: 'P2', productName: 'Ürün İki', orderedQuantity: 100, shippedQuantity: 0, remainingQuantity: 100, unit: 'ADET', unitPrice: 80, discount1: 0, discount2: 0, vatRate: 20, vatAmount: 0, lineTotal: 0, lineGrandTotal: 0 }] } as never,
    { ...baseOrder, id: 'o-rs-done', orderNo: 'SIP-4', type: 'SALES_ORDER', status: 'COMPLETED',
      items: [{ productId: 'p-rs-2', productCode: 'P2', productName: 'Ürün İki', orderedQuantity: 5, shippedQuantity: 5, remainingQuantity: 0, unit: 'ADET', unitPrice: 80, discount1: 0, discount2: 0, vatRate: 20, vatAmount: 0, lineTotal: 0, lineGrandTotal: 0 }] } as never,
    // Satın alma siparişi rezerve etmez
    { ...baseOrder, id: 'o-rs-po', orderNo: 'SIP-5', type: 'PURCHASE_ORDER', status: 'CONFIRMED',
      items: [{ productId: 'p-rs-1', variantId: 'v-rs-1', productCode: 'P1', productName: 'Ürün Bir', orderedQuantity: 99, shippedQuantity: 0, remainingQuantity: 99, unit: 'ADET', unitPrice: 100, discount1: 0, discount2: 0, vatRate: 20, vatAmount: 0, lineTotal: 0, lineGrandTotal: 0 }] } as never,
    // B firması siparişi
    { ...baseOrder, tenantId: B, id: 'o-rs-beta', orderNo: 'SIP-B', type: 'SALES_ORDER', status: 'CONFIRMED',
      items: [{ productId: 'p-rs-b', productCode: 'PB', productName: 'B Ürün', orderedQuantity: 500, shippedQuantity: 0, remainingQuantity: 500, unit: 'ADET', unitPrice: 20, discount1: 0, discount2: 0, vatRate: 20, vatAmount: 0, lineTotal: 0, lineGrandTotal: 0 }] } as never,
  ];
});

// ── Saf hesap ───────────────────────────────────────────────────────────────
const resA = computeReservations(storage.getState(), A);
assert.equal(resA.byKey.get('p-rs-1|v-rs-1|wh-rs'), 38, '30 + (20−12) = 38');
assert.equal(resA.byKey.get('p-rs-2||wh-rs'), 6, '(10−4) = 6');
assert.equal(resA.orders.length, 2, 'iptal/teslim/satın alma/beta rezerve etmez');
assert.equal(reservedFor(storage.getState(), A, 'p-rs-2', undefined, 'wh-rs'), 6);

const summary = reservedStockSummary(storage.getState(), A);
const variantRow = summary.rows.find(r => r.productId === 'p-rs-1' && r.variantId === 'v-rs-1')!;
assert.equal(variantRow.onHand, 50); assert.equal(variantRow.reserved, 38); assert.equal(variantRow.available, 12);
const p2Row = summary.rows.find(r => r.productId === 'p-rs-2')!;
assert.equal(p2Row.onHand, 20); assert.equal(p2Row.reserved, 6); assert.equal(p2Row.available, 14);
assert.equal(summary.totals.reserved, 44);

// ── HTTP ────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/v1/products', v1ProductsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('rs-admin', A), rapor = tok('rs-rapor', A), beta = tok('rs-beta', B);
const call = async (url: string, token: string | null) => {
  const r = await fetch(origin + url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const before = JSON.stringify({ orders: storage.getState().orders.length, moves: storage.getState().stockMovements.length });

try {
  assert.equal((await call('/api/v1/products/stock-availability', null)).status, 401);
  let r = await call('/api/v1/products/stock-availability', admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.rows.length, 2, 'varyantlı ürün varyant satırı + varyantsız ürün');
  assert.equal(r.body.totals.reserved, 44);
  r = await call('/api/v1/products/stock-availability?productId=p-rs-2', rapor);
  assert.equal(r.status, 200); assert.equal(r.body.rows.length, 1); assert.equal(r.body.rows[0].available, 14);
  // B tenant yalnız kendi ürününü (p-rs-b) ve kendi siparişini (500) görür; A'nın ürün/rezervesi sızmaz
  r = await call('/api/v1/products/stock-availability', beta);
  assert.equal(r.body.rows.length, 1, 'B, A ürünlerini görmez');
  assert.equal(r.body.rows[0].productId, 'p-rs-b');
  assert.equal(r.body.totals.reserved, 500, 'B yalnız kendi siparişini rezerve sayar');

  // Ürün listesinde ek alanlar (mevcut currentStock değişmez)
  r = await call('/api/v1/products?limit=50', admin);
  assert.equal(r.status, 200);
  // Bu router'da liste yanıtı `data` kullanır (mevcut sözleşme)
  const rows = r.body.data || r.body.products || [];
  const listed = rows.find((x: any) => x.id === 'p-rs-2');
  assert.ok(listed, 'liste satırı var');
  assert.equal(listed.reservedStock, 6);
  assert.equal(listed.availableStock, 14);
  assert.equal(listed.currentStock, 20, 'mevcut stok alanı değişmez');

  assert.equal(JSON.stringify({ orders: storage.getState().orders.length, moves: storage.getState().stockMovements.length }), before, 'salt okunur');

  console.log('Reserved stock: open sales-order remaining = reserved, shipped/partial/cancelled/completed/purchase/beta excluded, availability (onHand−reserved), product list additive fields, tenant isolation, authz, read-only PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
