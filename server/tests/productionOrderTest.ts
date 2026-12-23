/**
 * İŞBEY CLOUD — ÜRETİM EMRİ (D4, 2026-12-23)
 * ===========================================================================
 * Ölçülen değişmezler:
 *  1. `planProduction` (salt okunur): reçete patlatılır; fire dâhil ihtiyaç,
 *     sarf, fire, maliyet; eksik stok `shortages` ile bildirilir; HİÇBİR ŞEY
 *     YAZILMAZ.
 *  2. `POST /api/v1/production-orders` PLANLI emir açar; stok hareketi YOK.
 *  3. `POST .../:id/complete` TEK transaction: her bileşen için PRODUCTION_OUT
 *     (sarf) + PRODUCTION_SCRAP (fire) çıkışı, mamul için PRODUCTION_IN girişi;
 *     depo stoğu tam düşer/artar (hareket toplamı = sarf+fire).
 *  4. Mamul birim maliyeti (= tüketilen hammadde maliyeti / üretilen miktar)
 *     mamul kartına `purchasePrice` olarak yazılır.
 *  5. Yetersiz stokta tamamlama REDDEDİLİR (400 INSUFFICIENT_STOCK), hiçbir
 *     hareket yazılmaz (yarı yolda kalmak yok).
 *  6. Tamamlanmış emir ikinci kez tamamlanamaz (409) ve İPTAL EDİLEMEZ (409);
 *     PLANLI emir iptal edilir (stok hareketi yok).
 *  7. Tenant izolasyonu: B firması A emr/ürün/depo/reçetesini göremez; B
 *     üretim yapamaz; A emrini B tamamlayamaz.
 *  8. Yetki: RAPOR (products.update yok) oluşturamaz/tamamlayamaz → 403;
 *     oturumsuz → 401.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'productionOrderTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/productionOrderTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'production-order-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { planProduction, stockAtWarehouse, completeProductionOrder } = await import('../services/productionOrder');
const { v1ProductionOrdersRouter } = await import('../routes/v1/productionOrders');
const { v1RecipesRouter } = await import('../routes/v1/recipes');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-prod-a', B = 'tnt-prod-b';
const now = new Date().toISOString();
const prod = (id: string, tenantId: string, code: string, name: string, opts: any = {}) => ({
  id, tenantId, code, name, unit: opts.unit || 'Adet', purchasePrice: opts.purchasePrice ?? 0, salePrice: opts.salePrice ?? 0,
  vatRate: 20, currentStock: 0, stock: 0, criticalStock: 0, warehouseId: opts.warehouseId || 'wh-pa', active: true,
  ...(opts.trackLot ? { trackLot: true } : {}), ...(opts.trackSerial ? { trackSerial: true } : {}),
  createdAt: now, updatedAt: now,
});
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'po-admin', username: 'po-admin', fullName: 'PO Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'po-rapor', username: 'po-rapor', fullName: 'PO Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'po-beta', username: 'po-beta', fullName: 'PO Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [
    { id: 'wh-pa', tenantId: A, code: 'WPA', name: 'Üretim Deposu A', isDefault: true, active: true } as never,
    { id: 'wh-pa2', tenantId: A, code: 'WPA2', name: 'İkinci Depo A', isDefault: false, active: true } as never,
    { id: 'wh-pb', tenantId: B, code: 'WPB', name: 'Depo B', isDefault: true, active: true } as never,
  ];
  // Ürünler: mamul (koltuk) ← hammadde (kumaş 2 adet + fire %10, iskelet 1 adet, boya 0.5 kg).
  db.products = [
    prod('p-mamul', A, 'MAMUL-1', 'Koltuk', { purchasePrice: 0, salePrice: 5000, warehouseId: 'wh-pa' }),
    prod('p-kumas', A, 'HM-KUMAS', 'Kumaş', { purchasePrice: 100, warehouseId: 'wh-pa' }),
    prod('p-iskelet', A, 'HM-ISK', 'İskelet', { purchasePrice: 500, warehouseId: 'wh-pa' }),
    prod('p-boya', A, 'HM-BOYA', 'Boya', { unit: 'Kg', purchasePrice: 200, warehouseId: 'wh-pa' }),
    prod('p-teslim', A, 'MAMUL-2', 'Teslim Edilmiş Ürün', { purchasePrice: 0, warehouseId: 'wh-pa' }),
    prod('p-b', B, 'B-URUN', 'B Ürünü', { purchasePrice: 50, warehouseId: 'wh-pb' }),
  ] as never;
  db.productRecipes = [{
    id: 'rcp-koltuk', tenantId: A, productId: 'p-mamul', active: true,
    lines: [
      { componentId: 'p-kumas', quantity: 2, scrapRate: 10 }, // fire %10
      { componentId: 'p-iskelet', quantity: 1 },
      { componentId: 'p-boya', quantity: 0.5 },
    ],
    createdAt: now, updatedAt: now,
  }] as never;
  db.stockMovements = [] as never;
  db.productionOrders = [] as never;
  db.sequences = {};
});

// Hammadde girişleri (depoya): kumaş 100, iskelet 50, boya 20.
storage.update(db => {
  db.stockMovements.push(
    { id: 'm1', tenantId: A, productId: 'p-kumas', productCode: 'HM-KUMAS', productName: 'Kumaş', warehouseId: 'wh-pa', warehouseName: 'Üretim Deposu A', documentNo: 'AC-1', documentType: 'OPENING', movementType: 'OPENING', quantity: 100, direction: 'IN', unitPrice: 100, totalAmount: 10000, date: now.slice(0, 10), userId: 'po-admin', createdAt: now },
    { id: 'm2', tenantId: A, productId: 'p-iskelet', productCode: 'HM-ISK', productName: 'İskelet', warehouseId: 'wh-pa', warehouseName: 'Üretim Deposu A', documentNo: 'AC-2', documentType: 'OPENING', movementType: 'OPENING', quantity: 50, direction: 'IN', unitPrice: 500, totalAmount: 25000, date: now.slice(0, 10), userId: 'po-admin', createdAt: now },
    { id: 'm3', tenantId: A, productId: 'p-boya', productCode: 'HM-BOYA', productName: 'Boya', warehouseId: 'wh-pa', warehouseName: 'Üretim Deposu A', documentNo: 'AC-3', documentType: 'OPENING', movementType: 'OPENING', quantity: 20, direction: 'IN', unitPrice: 200, totalAmount: 4000, date: now.slice(0, 10), userId: 'po-admin', createdAt: now },
  );
});
storage.save();

const app = express();
app.use(express.json());
app.use('/api/v1/production-orders', v1ProductionOrdersRouter);
app.use('/api/v1/recipes', v1RecipesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', r));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('po-admin', A), rapor = tok('po-rapor', A), beta = tok('po-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};
const movements = () => storage.getState().stockMovements.filter(m => m.tenantId === A);

try {
  // 1. Plan (salt okunur): 10 koltuk → kumaş 2×10×1.10=22 (fire 2), iskelet 10, boya 5.
  const beforeCount = storage.getState().stockMovements.length;
  const plan = planProduction(storage.getState(), A, 'p-mamul', 10, 'wh-pa');
  assert.equal(storage.getState().stockMovements.length, beforeCount, 'plan yazmaz');
  const kumas = plan.components.find(c => c.productId === 'p-kumas')!;
  assert.equal(kumas.requiredQuantity, 22, 'kumaş fire dahil 22');
  assert.equal(kumas.consumedQuantity, 20, 'sarf 20');
  assert.equal(kumas.scrapQuantity, 2, 'fire 2');
  assert.equal(kumas.totalCost, 2200, 'kumaş maliyeti 22×100');
  const isk = plan.components.find(c => c.productId === 'p-iskelet')!;
  assert.equal(isk.requiredQuantity, 10); assert.equal(isk.scrapQuantity, 0);
  const boya = plan.components.find(c => c.productId === 'p-boya')!;
  assert.equal(boya.requiredQuantity, 5); assert.equal(boya.unit, 'Kg');
  // Toplam maliyet = 2200 + 5000 + 1000 = 8200 → birim 820
  assert.equal(plan.totalCost, 8200); assert.equal(plan.unitCost, 820);
  assert.equal(plan.shortages.length, 0, 'yeterli stok');

  // Eksik stok planı: 100 koltuk → kumaş 220 ihtiyaç, mevcut 100 → shortage
  const big = planProduction(storage.getState(), A, 'p-mamul', 100, 'wh-pa');
  assert.ok(big.shortages.some(s => s.productId === 'p-kumas' && s.available === 100), 'eksik stok bildirilir');
  // Ek fire (%10) planı: kumaş fire 20×0.1=2 ek → toplam fire 4
  const extra = planProduction(storage.getState(), A, 'p-mamul', 10, 'wh-pa', 10);
  const kumasExtra = extra.components.find(c => c.productId === 'p-kumas')!;
  assert.equal(kumasExtra.scrapQuantity, 4, 'ek fire 2+2');
  assert.equal(kumasExtra.requiredQuantity, 24);

  // 2. Emir oluşturma (PLANNED) — stok hareketi YOK
  const create = await call('/api/v1/production-orders', admin, 'POST', { productId: 'p-mamul', quantity: 10, warehouseId: 'wh-pa' });
  assert.equal(create.status, 201, JSON.stringify(create.body));
  const order = create.body.order;
  const locked = structuredClone(storage.getState());
  locked.accountingPeriodLocks = [{ id: 'test-lock', tenantId: A, period: order.date.slice(0, 7), lockedAt: new Date().toISOString(), lockedBy: 'admin' }];
  const beforeLocked = locked.stockMovements.length;
  assert.throws(() => completeProductionOrder(locked, A, 'admin', 'Admin', order.id), { code: 'PERIOD_LOCKED' });
  assert.equal(locked.stockMovements.length, beforeLocked);
  assert.equal(order.status, 'PLANNED');
  assert.match(order.orderNo, /^URE-\d{4}-\d{6}$/);
  assert.equal(movements().length, 3, 'emir açmak stok hareketi üretmez');

  // 3. Tamamlama → hareketler + stok
  const complete = await call(`/api/v1/production-orders/${order.id}/complete`, admin, 'POST', {});
  assert.equal(complete.status, 200, JSON.stringify(complete.body));
  assert.equal(complete.body.order.status, 'COMPLETED');
  const ms = movements();
  // Kumaş: OUT 20 (sarf) + OUT 2 (fire), giriş 100 → 78
  assert.equal(stockAtWarehouse(storage.getState().stockMovements, A, 'p-kumas', 'wh-pa'), 78, 'kumaş 100-22=78');
  assert.equal(stockAtWarehouse(storage.getState().stockMovements, A, 'p-iskelet', 'wh-pa'), 40, 'iskelet 50-10=40');
  assert.equal(stockAtWarehouse(storage.getState().stockMovements, A, 'p-boya', 'wh-pa'), 15, 'boya 20-5=15');
  assert.equal(stockAtWarehouse(storage.getState().stockMovements, A, 'p-mamul', 'wh-pa'), 10, 'mamul 10 giriş');
  const kumasMoves = ms.filter(m => m.productId === 'p-kumas' && m.documentId === order.id);
  assert.equal(kumasMoves.length, 2, 'kumaş sarf + fire hareketi');
  assert.ok(kumasMoves.every(m => m.direction === 'OUT'), 'kumaş çıkış');
  assert.ok(kumasMoves.some(m => m.movementType === 'PRODUCTION_OUT' && m.quantity === 20));
  assert.ok(kumasMoves.some(m => m.movementType === 'PRODUCTION_SCRAP' && m.quantity === 2));
  const mamulMove = ms.find(m => m.productId === 'p-mamul' && m.movementType === 'PRODUCTION_IN')!;
  assert.equal(mamulMove.quantity, 10); assert.equal(mamulMove.direction, 'IN');
  // 4. Mamul birim maliyeti
  assert.equal(storage.getState().products.find(p => p.id === 'p-mamul')!.purchasePrice, 820, 'mamul purchasePrice = 820');

  // 6. Tamamlanmış emir ikinci kez tamamlanamaz / iptal edilemez
  assert.equal((await call(`/api/v1/production-orders/${order.id}/complete`, admin, 'POST', {})).status, 409, 'ikinci tamamlama 409');
  assert.equal((await call(`/api/v1/production-orders/${order.id}/cancel`, admin, 'POST', {})).status, 409, 'tamamlanmış iptal 409');
  const moveCountAfter = movements().length;

  // PLANLI emir iptali
  const c2 = await call('/api/v1/production-orders', admin, 'POST', { productId: 'p-mamul', quantity: 1, warehouseId: 'wh-pa' });
  const cancel = await call(`/api/v1/production-orders/${c2.body.order.id}/cancel`, admin, 'POST', { reason: 'deneme' });
  assert.equal(cancel.status, 200); assert.equal(cancel.body.order.status, 'CANCELLED');
  assert.equal(movements().length, moveCountAfter, 'iptal stok hareketi yazmaz');

  // 5. Yetersiz stokta tamamlama REDDEDİLİR, hareket yazılmaz (100 koltuk → kumaş 220>78)
  const bigOrder = await call('/api/v1/production-orders', admin, 'POST', { productId: 'p-mamul', quantity: 100, warehouseId: 'wh-pa' });
  assert.equal(bigOrder.status, 201, 'plan aşaması eksik stoğa rağmen AÇILIR (uyarı plan önizlemesinde)');
  const beforeFail = movements().length;
  const fail = await call(`/api/v1/production-orders/${bigOrder.body.order.id}/complete`, admin, 'POST', {});
  assert.equal(fail.status, 400, JSON.stringify(fail.body));
  assert.equal(fail.body.code, 'INSUFFICIENT_STOCK');
  assert.equal(movements().length, beforeFail, 'başarısız tamamlama hiç hareket yazmaz');
  assert.equal(storage.getState().productionOrders!.find(o => o.id === bigOrder.body.order.id)!.status, 'PLANNED', 'emir PLANNED kalır');

  // 7. Tenant izolasyonu
  assert.equal((await call(`/api/v1/production-orders/${order.id}`, beta)).status, 404, 'B, A emrini görmez');
  assert.equal((await call(`/api/v1/production-orders/${order.id}/complete`, beta, 'POST', {})).status, 404, 'B, A emrini tamamlayamaz');
  assert.equal((await call('/api/v1/production-orders', beta, 'POST', { productId: 'p-mamul', quantity: 1, warehouseId: 'wh-pb' })).status, 404, 'B, A ürününü üretemez');
  assert.equal((await call('/api/v1/production-orders', admin, 'POST', { productId: 'p-mamul', quantity: 1, warehouseId: 'wh-pb' })).status, 403, 'A, B deposunda üretim yapamaz');

  // 8. Yetki
  assert.equal((await call('/api/v1/production-orders', null)).status, 401, 'oturumsuz 401');
  assert.equal((await call('/api/v1/production-orders', rapor, 'POST', { productId: 'p-mamul', quantity: 1, warehouseId: 'wh-pa' })).status, 403, 'RAPOR üretim emri açamaz');
  const listRapor = await call('/api/v1/production-orders', rapor);
  assert.equal(listRapor.status, 200, 'RAPOR okuyabilir');

  console.info('Production order: plan (scrap/cost), PLANNED→COMPLETED stock moves, cost reflection, insufficient-stock guard, idempotency/cancel, tenant + RBAC PASS.');
} finally {
  await new Promise<void>(r => server.close(() => r()));
}
