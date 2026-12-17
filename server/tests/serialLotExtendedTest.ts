/**
 * İŞBEY CLOUD — SERİ / LOT GENİŞLETME TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler (yeni yetenekler; eski davranış DEĞİŞMEZ):
 *  1. İrsaliye (v1 + legacy) takipli üründe seri/lot doğrular: çıkışta
 *     stokta olmayan seri RED, girişte mükerrer seri RED, lot zorunlu; geçerli
 *     değerler irsaliye kalemine VE stok hareketine yazılır.
 *  2. İrsaliyeden faturaya dönüşüm seri/lot alanlarını TAŞIR (çift doğrulama
 *     yapmaz — seri zaten stoktan düşmüş).
 *  3. Manuel stok düzeltme (`/api/products/adjust`) ve depo transferi
 *     (`/api/products/transfer`) takipli üründe seri/lot ister; takipsiz üründe
 *     eski davranış aynen (no-op).
 *  4. Fatura iptali ters hareketi seri/lot izini taşır → seri stoğa döner,
 *     lot bakiyesi geri gelir.
 *  5. Yeni okuma uçları: hareket dökümü, miktar özeti, SKT dökümü (gün artırımı)
 *     + seri üretimi (`produceSerialNumbers`) + SKT önerisi (`suggestExpiryDate`).
 *  6. Fiyat kaynağı: LAST_* + customerId yalnız o carinin faturalarına bakar;
 *     tanımlı fiyat (`DEFINED_*`) fiyat tanımından gelir; `/prices` yanıtı
 *     `priceDefinitions` listesini içerir.
 *  7. Tenant izolasyonu: B firması A'nın seri/lot raporunu/hareketini görmez.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'serialLotExtendedTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole serialLotExtendedTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'seriallot-ext-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const {
  produceSerialNumbers, suggestExpiryDate, validateSerialLotLine, deriveSerialLotLedger,
  lotBalanceMap,
} = await import('../services/serialLotService');
const { productsRouter } = await import('../routes/products');
const { v1ProductsRouter } = await import('../routes/v1/products');
const { v1WaybillsRouter } = await import('../routes/v1/waybills');
const legacyWaybillsRouter = (await import('../routes/waybills')).default;
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-slx-a', B = 'tnt-slx-b';
const now = new Date().toISOString();

// ── 1. Saf fonksiyonlar: seri üretimi + SKT önerisi ─────────────────────────
assert.deepEqual(produceSerialNumbers('SN-0001', 3), ['SN-0001', 'SN-0002', 'SN-0003'], 'sıfır dolgusu korunur');
assert.deepEqual(produceSerialNumbers('ABC', 2), ['ABC-1', 'ABC-2'], 'sayı yoksa -1,-2');
assert.deepEqual(produceSerialNumbers('', 5), [], 'boş başlangıç → boş');
assert.deepEqual(produceSerialNumbers('X9', 0), [], 'adet 0 → boş');
assert.equal(suggestExpiryDate({ productionDate: '2026-01-01', shelfLifeDays: 365 }), '2027-01-01', 'üretim + raf ömrü');
assert.equal(suggestExpiryDate({ today: '2026-03-01', shelfLifeDays: 30 }), '2026-03-31', 'üretim yoksa bugün + raf ömrü');
assert.equal(suggestExpiryDate({ productionDate: '2026-01-01', shelfLifeDays: 0 }), undefined, 'raf ömrü 0 → öneri yok');

// Lot bakiyesi yetersizse çıkış reddedilir (yeni 5. argüman)
const lotProd = { name: 'Lotlu', trackSerial: false, trackLot: true } as never;
const ledger0 = deriveSerialLotLedger([
  { id: 'm1', tenantId: A, productId: 'pl', productCode: 'PL', productName: 'Lotlu', warehouseId: 'w', documentNo: 'D1', documentType: 'INVOICE', movementType: 'PURCHASE', quantity: 10, direction: 'IN', unitPrice: 1, totalAmount: 10, date: '2026-01-01', userId: 'u', createdAt: '2026-01-01T00:00:00Z', lotNo: 'LOT-A' },
] as never, A);
const lotBal = lotBalanceMap(ledger0, 'pl');
let r = validateSerialLotLine(lotProd, { quantity: 4, lotNo: 'LOT-A' }, [], 'OUT', lotBal);
assert.equal(r.ok, true, 'lot bakiyesi yeterli → geçer');
r = validateSerialLotLine(lotProd, { quantity: 11, lotNo: 'LOT-A' }, [], 'OUT', lotBal);
assert.equal(r.ok, false); assert.equal(r.issues[0].code, 'LOT_NOT_IN_STOCK', 'lot bakiyesi yetersiz → red');
r = validateSerialLotLine(lotProd, { quantity: 1, lotNo: 'LOT-YOK' }, [], 'OUT', lotBal);
assert.equal(r.ok, false); assert.equal(r.issues[0].code, 'LOT_NOT_IN_STOCK', 'stokta olmayan lot → red');
r = validateSerialLotLine(lotProd, { quantity: 1, lotNo: 'LOT-YOK' }, [], 'IN', lotBal);
assert.equal(r.ok, true, 'girişte lot bakiyesi aranmaz');
// lotBalances verilmezse eski davranış korunur
r = validateSerialLotLine(lotProd, { quantity: 1, lotNo: 'LOT-YOK' }, [], 'OUT');
assert.equal(r.ok, true, 'lotBalances verilmezse eski davranış');

// ── 2. Fikstür ──────────────────────────────────────────────────────────────
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'slx-admin', username: 'slx-admin', fullName: 'SLX Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'slx-beta', username: 'slx-beta', fullName: 'SLX Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [
    { id: 'wh-x1', tenantId: A, code: 'X1', name: 'Depo X1', address: '', active: true, isDefault: true } as never,
    { id: 'wh-x2', tenantId: A, code: 'X2', name: 'Depo X2', address: '', active: true } as never,
  ];
  db.products = [
    { id: 'p-ser', tenantId: A, code: 'PSER', name: 'Seri Cihaz X', unit: 'Adet', barcode: '1', purchasePrice: 100, salePrice: 150, vatRate: 20, currentStock: 0, criticalStock: 1, active: true, warehouseId: 'wh-x1', trackSerial: true, createdAt: now, updatedAt: now } as never,
    { id: 'p-lot', tenantId: A, code: 'PLOT', name: 'Lotlu İlaç X', unit: 'Kutu', barcode: '2', purchasePrice: 50, salePrice: 80, vatRate: 10, currentStock: 0, criticalStock: 1, active: true, warehouseId: 'wh-x1', trackLot: true, shelfLifeDays: 30, createdAt: now, updatedAt: now } as never,
    { id: 'p-plain', tenantId: A, code: 'PPL', name: 'Takipsiz Ürün X', unit: 'Adet', barcode: '3', purchasePrice: 10, salePrice: 20, vatRate: 20, currentStock: 100, criticalStock: 1, active: true, warehouseId: 'wh-x1', createdAt: now, updatedAt: now } as never,
    { id: 'p-b', tenantId: B, code: 'PB', name: 'B Ürün', unit: 'Adet', barcode: '4', purchasePrice: 10, salePrice: 20, vatRate: 20, currentStock: 5, criticalStock: 1, active: true, warehouseId: 'wh-b', createdAt: now, updatedAt: now } as never,
  ];
  db.customers = [{ id: 'c-x1', tenantId: A, code: 'CX1', title: 'Cari X1', type: 'CUSTOMER', phone: '0555', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never];
  db.stockMovements = [];
  db.waybills = [];
  db.invoices = [];
  db.productPriceDefinitions = undefined as never;
});

const app = express();
app.use(express.json());
app.use('/api/products', productsRouter);
app.use('/api/v1/products', v1ProductsRouter);
app.use('/api/v1/waybills', v1WaybillsRouter);
app.use('/api/waybills', legacyWaybillsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('slx-admin', A), beta = tok('slx-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const res = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})) as any };
};
const movements = () => storage.getState().stockMovements.filter(m => m.tenantId === A);

try {
  // ── 3. Manuel giriş (adjust): takipli ürün seri/lot İSTER ─────────────────
  let res = await call('/api/products/adjust', admin, 'POST', { productId: 'p-ser', warehouseId: 'wh-x1', type: 'IN', quantity: 2, unitPrice: 100 });
  assert.equal(res.status, 400, 'seri takipli manuel giriş seri no olmadan reddedilir');
  assert.match(res.body.message, /seri numarası/i);

  res = await call('/api/products/adjust', admin, 'POST', { productId: 'p-ser', warehouseId: 'wh-x1', type: 'IN', quantity: 2, unitPrice: 100, serialNumbers: ['SX1', 'SX2'] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.movement.serialNumbers, ['SX1', 'SX2'], 'manuel giriş seri izi harekete yazıldı');
  assert.equal(storage.getState().products.find(p => p.id === 'p-ser')!.currentStock, 2);

  // Mükerrer seri girişi reddedilir
  res = await call('/api/products/adjust', admin, 'POST', { productId: 'p-ser', warehouseId: 'wh-x1', type: 'IN', quantity: 1, unitPrice: 100, serialNumbers: ['SX1'] });
  assert.equal(res.status, 400, 'stokta olan seri ikinci kez giremez');

  // Çıkış: stokta olmayan seri reddedilir; stokta olan geçer
  res = await call('/api/products/adjust', admin, 'POST', { productId: 'p-ser', warehouseId: 'wh-x1', type: 'OUT', quantity: 1, unitPrice: 100, serialNumbers: ['SX9'] });
  assert.equal(res.status, 400, 'stokta olmayan seri çıkışı reddedilir');
  res = await call('/api/products/adjust', admin, 'POST', { productId: 'p-ser', warehouseId: 'wh-x1', type: 'OUT', quantity: 1, unitPrice: 100, serialNumbers: ['SX2'] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(storage.getState().products.find(p => p.id === 'p-ser')!.currentStock, 1, 'SX2 çıktı, SX1 kaldı');

  // Lot takipli ürün: lot zorunlu; SKT verilmezse raf ömrü (30 gün) önerisi yazılır
  res = await call('/api/products/adjust', admin, 'POST', { productId: 'p-lot', warehouseId: 'wh-x1', type: 'IN', quantity: 10, unitPrice: 50 });
  assert.equal(res.status, 400, 'lot takipli manuel giriş lot no olmadan reddedilir');
  res = await call('/api/products/adjust', admin, 'POST', { productId: 'p-lot', warehouseId: 'wh-x1', type: 'IN', quantity: 10, unitPrice: 50, lotNo: 'LX-1' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.movement.lotNo, 'LX-1');
  assert.ok(res.body.movement.expiryDate, 'raf ömrü tanımlıysa SKT önerisi yazılır (shelfLifeDays=30)');

  // Lot çıkışı: bakiye yetersizse red
  res = await call('/api/products/adjust', admin, 'POST', { productId: 'p-lot', warehouseId: 'wh-x1', type: 'OUT', quantity: 11, unitPrice: 50, lotNo: 'LX-1' });
  assert.equal(res.status, 400, 'lot bakiyesi yetersiz çıkış reddedilir');
  res = await call('/api/products/adjust', admin, 'POST', { productId: 'p-lot', warehouseId: 'wh-x1', type: 'OUT', quantity: 3, unitPrice: 50, lotNo: 'LX-1' });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  // Takipsiz ürün: eski davranış AYNEN (seri/lot istenmez)
  res = await call('/api/products/adjust', admin, 'POST', { productId: 'p-plain', warehouseId: 'wh-x1', type: 'OUT', quantity: 5, unitPrice: 10 });
  assert.equal(res.status, 200, 'takipsiz üründe manuel çıkış seri/lot istemez');

  // ── 4. Transfer: takipli üründe seri/lot ister, iki harekete de yazar ────
  res = await call('/api/products/transfer', admin, 'POST', { productId: 'p-lot', fromWarehouseId: 'wh-x1', toWarehouseId: 'wh-x2', quantity: 2 });
  assert.equal(res.status, 400, 'lot takipli transfer lot no olmadan reddedilir');
  res = await call('/api/products/transfer', admin, 'POST', { productId: 'p-lot', fromWarehouseId: 'wh-x1', toWarehouseId: 'wh-x2', quantity: 2, lotNo: 'LX-1' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const transferMoves = movements().filter(m => m.documentType === 'TRANSFER' && m.productId === 'p-lot');
  assert.equal(transferMoves.length, 2, 'transfer 2 hareket (OUT+IN)');
  assert.ok(transferMoves.every(m => m.lotNo === 'LX-1'), 'iki harekete de lot izi yazıldı');

  // ── 5. İrsaliye (v1): seri/lot zorunlu + stok hareketine yazar ────────────
  res = await call('/api/v1/waybills', admin, 'POST', { type: 'SALES_DESPATCH', customerId: 'c-x1', warehouseId: 'wh-x1', items: [{ productId: 'p-ser', productCode: 'PSER', productName: 'Seri Cihaz X', quantity: 1, unitPrice: 150 }] });
  assert.equal(res.status, 400, 'seri takipli irsaliye satırı seri no olmadan reddedilir');
  assert.match(res.body.message, /seri numarası/i);

  res = await call('/api/v1/waybills', admin, 'POST', { type: 'SALES_DESPATCH', customerId: 'c-x1', warehouseId: 'wh-x1', items: [{ productId: 'p-ser', productCode: 'PSER', productName: 'Seri Cihaz X', quantity: 1, unitPrice: 150, serialNumbers: ['SX1'] }] });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const wb = res.body.waybill;
  assert.deepEqual(wb.items[0].serialNumbers, ['SX1'], 'irsaliye kaleminde seri no var');
  const wbMove = movements().find(m => m.documentType === 'WAYBILL' && m.productId === 'p-ser')!;
  assert.deepEqual(wbMove.serialNumbers, ['SX1'], 'irsaliye stok hareketine seri no yazıldı');
  assert.equal(storage.getState().products.find(p => p.id === 'p-ser')!.currentStock, 0, 'SX1 sevk edildi');

  // İrsaliyeden faturaya dönüşüm: seri/lot TAŞINIR, çift doğrulama YOK
  res = await call(`/api/v1/waybills/${wb.id}/convert-to-invoice`, admin, 'POST', {});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.invoice.items[0].serialNumbers, ['SX1'], 'irsaliyeden faturaya seri no taşındı');
  assert.equal(storage.getState().stockMovements.filter(m => m.productId === 'p-ser').length, 3, 'dönüşüm yeni stok hareketi ÜRETMEZ (3: 2 manuel + 1 irsaliye)');

  // ── 6. Fatura iptali: ters hareket seri izini taşır → seri stoğa döner ────
  // (İrsaliyeden dönüşen fatura bu yol dışında: orada stok zaten irsaliyede
  //  düşmüş, `linkedWaybill` → ters hareket üretilmez — mevcut tasarım.)
  // Yeni bir seri ekleyip normal fatura ile sat, sonra iptal et.
  res = await call('/api/products/adjust', admin, 'POST', { productId: 'p-ser', warehouseId: 'wh-x1', type: 'IN', quantity: 1, unitPrice: 100, serialNumbers: ['SX3'] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { DocumentConversionService } = await import('../services/documentConversionService');
  const directInv = await DocumentConversionService.createInvoice({
    tenantId: A, type: 'SALES', customerId: 'c-x1', warehouseId: 'wh-x1', userId: 'slx-admin', username: 'SLX Admin',
    items: [{ productId: 'p-ser', quantity: 1, unitPrice: 150, serialNumbers: ['SX3'] }],
  } as never);
  assert.deepEqual((directInv.items[0] as any).serialNumbers, ['SX3'], 'fatura satırında seri no var');
  await DocumentConversionService.cancelInvoice(directInv.id, A, 'test iptal', 'slx-admin', 'SLX Admin');
  const rev = storage.getState().stockMovements.find(m => m.documentNo === `IPT-${directInv.invoiceNo}`)!;
  assert.ok(rev, 'iptal ters hareketi yazıldı');
  assert.deepEqual(rev.serialNumbers, ['SX3'], 'ters hareket seri no taşır');
  const ledgerAfter = deriveSerialLotLedger(storage.getState().stockMovements, A);
  assert.ok((ledgerAfter.serialsByProduct.get('p-ser') || []).some(s => s.serial === 'SX3'), 'iptalden sonra seri stokta görünür');

  // ── 7. Yeni okuma uçları: hareket dökümü, miktar özeti, SKT dökümü ───────
  res = await call('/api/v1/products/serial-lot-movements?productId=p-lot&direction=IN', admin);
  assert.equal(res.status, 200);
  assert.ok(res.body.rows.length >= 1 && res.body.rows.every((x: any) => x.direction === 'IN'), 'hareket dökümü yön filtresi');
  res = await call('/api/v1/products/serial-lot-movements?direction=WRONG', admin);
  assert.equal(res.status, 400, 'geçersiz yön → 400');
  res = await call('/api/v1/products/serial-lot-movements?from=2026-12-31&to=2026-01-01', admin);
  assert.equal(res.status, 400, 'ters tarih aralığı → 400');
  res = await call('/api/v1/products/serial-lot-movements', beta);
  assert.equal(res.status, 200);
  assert.equal(res.body.rows.length, 0, 'B firması A hareketlerini görmez');

  res = await call('/api/v1/products/serial-lot-quantity-summary', admin);
  assert.equal(res.status, 200);
  const sumSer = res.body.rows.find((x: any) => x.productId === 'p-ser');
  const sumLot = res.body.rows.find((x: any) => x.productId === 'p-lot');
  assert.ok(sumSer && sumLot, 'takip bayrağı açık ürünler özette');
  assert.ok(!res.body.rows.some((x: any) => x.productId === 'p-plain'), 'takipsiz ürün özette yok');
  assert.equal(sumSer.tracking, 'SERIAL');
  assert.equal(sumLot.tracking, 'LOT');

  res = await call('/api/v1/products/serial-lot-expiry-schedule?withinDays=60&stepDays=30&today=2026-12-17', admin);
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.batches));
  res = await call('/api/v1/products/serial-lot-expiry-schedule?withinDays=-5', admin);
  assert.equal(res.status, 400, 'negatif withinDays → 400');

  // ── 8. Fiyat kaynakları: tanımlı fiyat + "bu müşteri" kapsamı ─────────────
  storage.update(db => {
    // Ürün kartında tanımlı satış fiyatı (tarihli/dövizli)
    const p = db.products.find(x => x.id === 'p-plain')!;
    p.priceDefinitions = [{ id: 'def-1', kind: 'SALE', amount: 25, currency: 'TRY', validFrom: '2026-01-01' }];
  });
  res = await call('/api/products/p-plain/price-quote', admin, 'POST', { basis: 'DEFINED_SALE', currency: 'TRY', date: '2026-12-17', exchangeRate: 1, purchase: false });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.unitPrice, 25, 'DEFINED_SALE → tanımlı satış fiyatı');
  assert.equal(res.body.origin.definitionId, 'def-1');

  // /prices yanıtı tanımlı fiyatları listeler (fiyat seçici için)
  res = await call('/api/products/p-plain/prices', admin);
  assert.equal(res.status, 200);
  assert.equal(res.body.priceDefinitions.length, 1, 'priceDefinitions seçiciye döner');
  assert.equal(res.body.priceDefinitions[0].amount, 25);

  // LAST_SALE + customerId: yalnız o carinin faturaları
  storage.update(db => {
    db.invoices.push(
      { id: 'fi-1', tenantId: A, invoiceNo: 'F1', type: 'SALES', date: '2026-02-01', createdAt: '2026-02-01T10:00:00Z', customerId: 'c-x1', customerTitle: 'Cari X1', warehouseId: 'wh-x1', items: [{ productId: 'p-plain', quantity: 1, unitPrice: 90, vatIncluded: false, vatRate: 20, unit: 'Adet' }] } as never,
      { id: 'fi-2', tenantId: A, invoiceNo: 'F2', type: 'SALES', date: '2026-03-01', createdAt: '2026-03-01T10:00:00Z', customerId: 'c-other', customerTitle: 'Diğer', warehouseId: 'wh-x1', items: [{ productId: 'p-plain', quantity: 1, unitPrice: 95, vatIncluded: false, vatRate: 20, unit: 'Adet' }] } as never,
    );
  });
  res = await call('/api/products/p-plain/price-quote', admin, 'POST', { basis: 'LAST_SALE', currency: 'TRY', date: '2026-12-17', exchangeRate: 1, customerId: 'c-x1' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.unitPrice, 90, 'bu müşterinin son satış fiyatı (95 değil)');
  res = await call('/api/products/p-plain/price-quote', admin, 'POST', { basis: 'LAST_SALE', currency: 'TRY', date: '2026-12-17', exchangeRate: 1 });
  assert.equal(res.body.unitPrice, 95, 'customerId yoksa tüm müşterilerin son satış fiyatı');

  console.log('Serial/lot extended: manual adjust+transfer serial/lot rules, waybill validation+carry, invoice cancel reverses serial, movement/summary/expiry reports, produce/suggest helpers, defined/last price scope PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
