/**
 * İŞBEY CLOUD — OTOMATİK TEDARİK ÖNERİSİ TESTİ (2026-12-16 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Öneri: currentStock <= criticalStock olan aktif ürünler; qty = hedef − mevcut
 *     (hedef = maximumStock > critical ise maximumStock, değilse critical × 2).
 *  2. Tahmini fiyat: son alış faturasındaki birim fiyat; yoksa purchasePrice.
 *  3. Tedarikçi: son alış faturasındaki tedarikçi (SUPPLIER/BOTH); yoksa NONE
 *     (otomatik atama YOK); müşteri tipi cari tedarikçi sayılmaz.
 *  4. Stok yeterliyse / pasifse / silinmişse öneri yok; trackStock=false hariç.
 *  5. HTTP GET /api/quotes/orders/replenishment: auth 401, izinle 200, tenant izole.
 *  6. HTTP POST /api/quotes/orders/auto-replenish: tedarikçi başına AYRI
 *     PURCHASE_ORDER taslağı; tedarikçisiz kalemler `unassigned`'a düşer, sipariş
 *     AÇILMAZ. groupBySupplier=false + supplierId yoksa 400; supplierId müşteri
 *     kartıysa 400. Sipariş mevcut kuralla (PENDING, orderNo) oluşur.
 *  7. Tenant izolasyonu: B firması A'nın önerilerini göremez/sipariş açamaz.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'autoReplenishmentTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole autoReplenishmentTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'replenish-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { suggestReplenishment, suggestedQuantity } = await import('../services/autoReplenishment');
const quotesRouter = (await import('../routes/quotes')).default;
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-rep-a', B = 'tnt-rep-b';

// ── 1. suggestedQuantity saf ─────────────────────────────────────────────────
assert.equal(suggestedQuantity({ currentStock: 2, criticalStock: 5, unit: 'Adet' } as never), 8, 'hedef = 5*2=10 → 10−2=8');
assert.equal(suggestedQuantity({ currentStock: 2, criticalStock: 5, maximumStock: 50, unit: 'Adet' } as never), 48, 'max>crit → 50−2=48');
assert.equal(suggestedQuantity({ currentStock: 5, criticalStock: 5, unit: 'Adet' } as never), 5, 'eşikte → 10−5=5');
assert.equal(suggestedQuantity({ currentStock: 12, criticalStock: 5, unit: 'Adet' } as never), 0, 'kritik üstü → 0');
assert.equal(suggestedQuantity({ currentStock: 1.2, criticalStock: 5, unit: 'Kg' } as never), 8.8, 'ondalıklı birim → 3 hane');

const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'rep-admin', username: 'rep-admin', fullName: 'Rep Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'rep-beta', username: 'rep-beta', fullName: 'Rep Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [{ id: 'wh-rep-a', tenantId: A, name: 'Merkez A', code: 'WHA', isDefault: true } as never, { id: 'wh-rep-b', tenantId: B, name: 'Merkez B', code: 'WHB', isDefault: true } as never];
  db.customers = [
    { id: 'sup-1', tenantId: A, code: 'S1', title: 'Tedarikçi Bir', type: 'SUPPLIER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now },
    { id: 'sup-2', tenantId: A, code: 'S2', title: 'Tedarikçi İki', type: 'BOTH', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now },
    { id: 'cust-1', tenantId: A, code: 'C1', title: 'Müşteri Bir', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now },
  ] as never;
  db.products = [
    // p1: kritik, son alış sup-1'den 100 TL → öneri var, tedarikçi sup-1
    { id: 'p1', tenantId: A, code: 'P1', name: 'Kritik Ürün', unit: 'Adet', purchasePrice: 80, salePrice: 150, vatRate: 20, currentStock: 2, criticalStock: 5, maximumStock: 20, warehouseId: 'wh-rep-a', active: true, trackStock: true, createdAt: now, updatedAt: now },
    // p2: kritik, hiç alış faturası yok → tedarikçi NONE, fiyat purchasePrice 30
    { id: 'p2', tenantId: A, code: 'P2', name: 'Tedariksiz Ürün', unit: 'Adet', purchasePrice: 30, salePrice: 60, vatRate: 20, currentStock: 0, criticalStock: 4, warehouseId: 'wh-rep-a', active: true, trackStock: true, createdAt: now, updatedAt: now },
    // p3: yeterli stok → öneri yok
    { id: 'p3', tenantId: A, code: 'P3', name: 'Bol Ürün', unit: 'Adet', purchasePrice: 10, salePrice: 20, vatRate: 20, currentStock: 50, criticalStock: 5, warehouseId: 'wh-rep-a', active: true, trackStock: true, createdAt: now, updatedAt: now },
    // p4: kritik ama pasif → öneri yok
    { id: 'p4', tenantId: A, code: 'P4', name: 'Pasif Ürün', unit: 'Adet', purchasePrice: 10, salePrice: 20, vatRate: 20, currentStock: 0, criticalStock: 5, warehouseId: 'wh-rep-a', active: false, trackStock: true, createdAt: now, updatedAt: now },
    // p5: kritik, son alış sup-2'den (BOTH) 50 TL
    { id: 'p5', tenantId: A, code: 'P5', name: 'İkinci Tedarikçi Ürünü', unit: 'Kg', purchasePrice: 40, salePrice: 70, vatRate: 10, currentStock: 1, criticalStock: 3, warehouseId: 'wh-rep-a', active: true, trackStock: true, createdAt: now, updatedAt: now },
    // B firması ürünü
    { id: 'p-beta', tenantId: B, code: 'PB', name: 'Beta Ürün', unit: 'Adet', purchasePrice: 5, salePrice: 9, vatRate: 20, currentStock: 0, criticalStock: 3, warehouseId: 'wh-rep-b', active: true, trackStock: true, createdAt: now, updatedAt: now },
  ] as never;
  db.invoices = [
    // p1 son alışı sup-1'den: 2026-05-01, 100 TL
    { id: 'inv-p1', tenantId: A, invoiceNo: 'ALI-R1', type: 'PURCHASE', status: 'ACTIVE', invoiceCategory: 'SATIS', customerId: 'sup-1', customerCode: 'S1', customerTitle: 'Tedarikçi Bir', date: '2026-05-01', maturityDate: '2026-05-01', subTotal: 1000, totalDiscount: 0, totalVat: 200, grandTotal: 1200, paidAmount: 0, paymentStatus: 'UNPAID', warehouseId: 'wh-rep-a', isDeleted: false, userId: 'rep-admin', createdAt: '2026-05-01T00:00:00Z', updatedAt: '2026-05-01T00:00:00Z', items: [{ id: 'it-1', invoiceId: 'inv-p1', productId: 'p1', productCode: 'P1', productName: 'Kritik Ürün', quantity: 10, unit: 'Adet', unitPrice: 100, discount1: 0, discount2: 0, discountAmount: 0, vatRate: 20, vatAmount: 200, vatIncluded: false, lineTotal: 1000, lineGrandTotal: 1200 }] } as never,
    // p5 son alışı sup-2'den: 2026-06-01, 50 TL; daha eski sup-1 alışı var → EN SON sup-2 olmalı
    { id: 'inv-p5-old', tenantId: A, invoiceNo: 'ALI-R2', type: 'PURCHASE', status: 'ACTIVE', customerId: 'sup-1', customerCode: 'S1', customerTitle: 'Tedarikçi Bir', date: '2026-04-01', subTotal: 200, totalDiscount: 0, totalVat: 40, grandTotal: 240, paidAmount: 0, paymentStatus: 'UNPAID', warehouseId: 'wh-rep-a', isDeleted: false, userId: 'rep-admin', createdAt: '2026-04-01T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z', items: [{ id: 'it-2', invoiceId: 'inv-p5-old', productId: 'p5', productCode: 'P5', productName: 'İkinci Tedarikçi Ürünü', quantity: 5, unit: 'Kg', unitPrice: 30, discount1: 0, discount2: 0, discountAmount: 0, vatRate: 10, vatAmount: 15, vatIncluded: false, lineTotal: 150, lineGrandTotal: 165 }] } as never,
    { id: 'inv-p5', tenantId: A, invoiceNo: 'ALI-R3', type: 'PURCHASE', status: 'ACTIVE', customerId: 'sup-2', customerCode: 'S2', customerTitle: 'Tedarikçi İki', date: '2026-06-01', subTotal: 500, totalDiscount: 0, totalVat: 50, grandTotal: 550, paidAmount: 0, paymentStatus: 'UNPAID', warehouseId: 'wh-rep-a', isDeleted: false, userId: 'rep-admin', createdAt: '2026-06-01T00:00:00Z', updatedAt: '2026-06-01T00:00:00Z', items: [{ id: 'it-3', invoiceId: 'inv-p5', productId: 'p5', productCode: 'P5', productName: 'İkinci Tedarikçi Ürünü', quantity: 10, unit: 'Kg', unitPrice: 50, discount1: 0, discount2: 0, discountAmount: 0, vatRate: 10, vatAmount: 50, vatIncluded: false, lineTotal: 500, lineGrandTotal: 550 }] } as never,
    // p2'ye ait İPTAL alış → tedarikçi kaynağı sayılmaz
    { id: 'inv-p2-cancel', tenantId: A, invoiceNo: 'ALI-R4', type: 'PURCHASE', status: 'CANCELLED', isDeleted: true, customerId: 'sup-1', customerCode: 'S1', customerTitle: 'Tedarikçi Bir', date: '2026-07-01', subTotal: 100, totalDiscount: 0, totalVat: 20, grandTotal: 120, paidAmount: 0, paymentStatus: 'UNPAID', warehouseId: 'wh-rep-a', userId: 'rep-admin', createdAt: '2026-07-01T00:00:00Z', updatedAt: '2026-07-01T00:00:00Z', items: [{ id: 'it-4', invoiceId: 'inv-p2-cancel', productId: 'p2', productCode: 'P2', productName: 'Tedariksiz Ürün', quantity: 1, unit: 'Adet', unitPrice: 25, discount1: 0, discount2: 0, discountAmount: 0, vatRate: 20, vatAmount: 5, vatIncluded: false, lineTotal: 25, lineGrandTotal: 30 }] } as never,
  ] as never;
  db.orders = [];
  db.sequences = {};
});

// ── 2. Öneri raporu (saf) ────────────────────────────────────────────────────
const rep = suggestReplenishment(storage.getState(), A, { today: '2026-07-10' });
const byId = new Map(rep.items.map(i => [i.productId, i]));
assert.deepEqual([...byId.keys()].sort(), ['p1', 'p2', 'p5'], 'yalnız kritik + aktif ürünler');
const s1 = byId.get('p1')!;
assert.equal(s1.currentStock, 2); assert.equal(s1.criticalStock, 5); assert.equal(s1.targetStock, 20);
assert.equal(s1.suggestedQuantity, 18, 'max 20 − mevcut 2 = 18');
assert.equal(s1.estimatedUnitPrice, 100, 'son alış birim fiyatı');
assert.equal(s1.estimatedTotal, 1800);
assert.equal(s1.supplierId, 'sup-1'); assert.equal(s1.supplierSource, 'LAST_PURCHASE');
assert.equal(s1.lastPurchaseDate, '2026-05-01');
const s2 = byId.get('p2')!;
assert.equal(s2.supplierId, undefined, 'yalnız iptal alış var → tedarikçi YOK (otomatik atama yok)');
assert.equal(s2.supplierSource, 'NONE');
assert.equal(s2.suggestedQuantity, 8, 'critical 4 × 2 = 8 (max yok)');
assert.equal(s2.estimatedUnitPrice, 30, 'alış yok → purchasePrice');
const s5 = byId.get('p5')!;
assert.equal(s5.supplierId, 'sup-2', 'EN SON alış sup-2');
assert.equal(s5.estimatedUnitPrice, 50, 'en son alış fiyatı (eski 30 değil)');
assert.equal(s5.suggestedQuantity, 5, 'crit 3×2=6 − 1 = 5');
assert.equal(rep.totals.productCount, 3);
assert.equal(rep.totals.withoutSupplier, 1);
assert.equal(rep.totals.estimatedTotal, 1800 + 240 + 250);
assert.deepEqual(rep.groups.map(g => g.supplierId).sort(), ['sup-1', 'sup-2'], 'tedarikçi grupları');
assert.equal(rep.groups.find(g => g.supplierId === 'sup-1')!.items.length, 1, 'sup-1 grubunda yalnız p1');
// depo filtresi
assert.equal(suggestReplenishment(storage.getState(), A, { warehouseId: 'wh-rep-b' }).items.length, 0, 'başka depo → öneri yok');
// tenant B
assert.deepEqual(suggestReplenishment(storage.getState(), B).items.map(i => i.productId), ['p-beta']);

// ── 5-7. HTTP ────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/quotes', quotesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('rep-admin', A), beta = tok('rep-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, body: j };
};
try {
  assert.equal((await call('/api/quotes/orders/replenishment', null)).status, 401, 'token yok → 401');
  let r = await call('/api/quotes/orders/replenishment', admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.items.length, 3);
  r = await call('/api/quotes/orders/replenishment', beta);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.items.map((i: { productId: string }) => i.productId), ['p-beta'], 'B yalnız kendi ürününü görür');

  // auto-replenish: tedarikçi başına ayrı sipariş; tedarikçisiz (p2) siparişe girmez
  r = await call('/api/quotes/orders/auto-replenish', admin, 'POST', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.orders.length, 2, 'sup-1 ve sup-2 için 2 ayrı taslak PURCHASE_ORDER');
  assert.ok(r.body.orders.every((o: { type: string; status: string }) => o.type === 'PURCHASE_ORDER' && o.status === 'PENDING'));
  assert.ok(r.body.orders.every((o: { orderNo: string }) => /^PUR-/.test(o.orderNo)), 'sipariş no serisi');
  const o1 = r.body.orders.find((o: { customerId: string }) => o.customerId === 'sup-1');
  const o2 = r.body.orders.find((o: { customerId: string }) => o.customerId === 'sup-2');
  assert.equal(o1.items.length, 1); assert.equal(o1.items[0].productId, 'p1'); assert.equal(o1.items[0].orderedQuantity, 18);
  assert.equal(o1.grandTotal, 1800 * 1.2, 'KDV %20 dahil 2160');
  assert.equal(o2.items.length, 1); assert.equal(o2.items[0].productId, 'p5'); assert.equal(o2.items[0].orderedQuantity, 5);
  assert.equal(o2.grandTotal, 250 * 1.1, 'KDV %10 dahil 275');
  assert.deepEqual(r.body.unassigned.map((i: { productId: string }) => i.productId), ['p2'], 'tedarikçisiz kalem siparişe girmedi, açık uyarı');
  assert.equal(storage.getState().orders.length, 2);
  // second run: remaining suggestions unchanged? (stok değişmedi → yine aynı öneri; siparişler EKLENİR)
  r = await call('/api/quotes/orders/auto-replenish', admin, 'POST', { productIds: ['p2'] });
  assert.equal(r.status, 200);
  assert.equal(r.body.orders.length, 0, 'p2 tedarikçisiz → sipariş açılmaz');
  assert.equal(r.body.unassigned.length, 1);
  // groupBySupplier=false + supplierId yok → 400
  r = await call('/api/quotes/orders/auto-replenish', admin, 'POST', { groupBySupplier: false, productIds: ['p1'] });
  assert.equal(r.status, 400);
  // supplierId müşteri kartıysa → 400
  r = await call('/api/quotes/orders/auto-replenish', admin, 'POST', { groupBySupplier: false, supplierId: 'cust-1', productIds: ['p1'] });
  assert.equal(r.status, 400);
  assert.match(r.body.message, /tedarikçi değil/i);
  // doğru tedarikçi ile tek sipariş → 200
  r = await call('/api/quotes/orders/auto-replenish', admin, 'POST', { groupBySupplier: false, supplierId: 'sup-1', productIds: ['p1'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.orders.length, 1);
  assert.equal(r.body.orders[0].items.length, 1);
  // tenant izolasyonu: B, A'nın ürünü için sipariş açamaz
  r = await call('/api/quotes/orders/auto-replenish', beta, 'POST', { productIds: ['p1'] });
  assert.equal(r.status, 200);
  assert.equal(r.body.orders.length, 0, 'B, A ürününü öneremez');
  console.log('Auto replenishment: suggestion math, last-purchase supplier/price, supplier grouping, unassigned guard, order creation, tenant isolation and HTTP authz PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
