/**
 * İŞBEY CLOUD — MALZEME FİŞLERİ + EKSİDEN SATIŞ TESTİ (2026-12-30)
 * ============================================================================
 * Ölçülenler:
 *  1. Fiş türü → hareket türü/yön eşlemesi: AMBAR (25, IN, ADJUSTMENT_IN),
 *     ÜRETİMDEN GİRİŞ (13, IN, PRODUCTION_IN), SAYIM FAZLASI (50, IN),
 *     SAYIM EKSİĞİ (51, OUT, ADJUSTMENT_OUT). Fişsiz eski çağrı imza ile sürer.
 *  2. Geçersiz fiş türü açık hata (400 sınıfı mesaj), stok değişmez.
 *  3. Ürün kartı tiki (`allowNegativeStockSale`) v1 createProduct ile yazılır;
 *     tik yoksa alan kayıtta YOKTUR (eklemeli sözleşme).
 *  4. Eksiden satış (v1 çekirdeği): bayraksız + onaysız → kodlu
 *     INSUFFICIENT_STOCK (409) ve HİÇBİR yazma yok; `acceptNegativeStock: true`
 *     ile belge oluşur, stok eksiye düşer, fatura `negativeStockAccepted`
 *     izini taşır. Ürün tiki işaretliyse onaysız da geçer.
 *  5. Seri takipli üründe eksiden satış KABULÜ seri kuralını BYPASS ETMEZ:
 *     serisiz satış yine seri hatasıyla durur (kod INSUFFICIENT_STOCK değildir).
 *  6. Legacy HTTP: tek birim iki satırda satılamaz, işlem geri alınır.
 * Yalnızca yerel HTTP sunucusuna bağlanır.
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import path from 'node:path';
import fs from 'node:fs';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'stockSlipNegativeSaleTest.ts.json') {
  throw new Error('Test yalnız izole stockSlipNegativeSaleTest.ts.json üzerinde çalışır.');
}
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'stock-slip-negative-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { StockService, normalizeStockSlipType } = await import('../services/stockService');
const { DocumentConversionService } = await import('../services/documentConversionService');

const T = 'tnt-slip-neg';
const WH = 'wh-slip-neg';
const now = new Date().toISOString();

storage.update(db => {
  db.tenants = [{ ...db.tenants[0], id: T, status: 'ACTIVE', isArchived: false }];
  db.users = [{ ...db.users[0], id: 'slip-admin', role: 'SUPER_ADMIN', active: true, companyId: T }];
  db.warehouses = [{ id: WH, tenantId: T, name: 'Fiş Deposu', code: 'SLIP-WH', isDefault: true } as any];
  db.customers = [{
    ...db.customers[0], id: 'slip-customer', tenantId: T, code: 'SLIP-C1', title: 'Fiş Cari',
    balance: 0, totalDebit: 0, totalCredit: 0,
  }];
  db.products = [{
    ...db.products[0], id: 'slip-product', tenantId: T, code: 'SLIP-1', name: 'Fiş Ürünü',
    unit: 'Adet', purchasePrice: 10, salePrice: 100, vatRate: 20, currentStock: 2, criticalStock: 0,
    warehouseId: WH, active: true,
  }];
  db.stockMovements = [{
    id: 'sm-slip-opening', tenantId: T, productId: 'slip-product', productCode: 'SLIP-1',
    productName: 'Fiş Ürünü', warehouseId: WH, documentNo: 'ACILIS', documentType: 'OPENING',
    movementType: 'OPENING', quantity: 2, direction: 'IN', unitPrice: 10, totalAmount: 20,
    currency: 'TRY', date: '2026-12-01', userId: 'slip-admin', createdBy: 'Sistem',
    createdAt: '2026-12-01T00:00:00.000Z',
  } as any];
  db.invoices = [];
  db.accountTransactions = [];
  db.currentTransactions = [];
});

const stockOf = (id: string) => storage.getState().products.find(p => p.id === id)!.currentStock;
const movementCount = () => (storage.getState().stockMovements || []).filter(m => m.tenantId === T).length;
const invoiceCount = () => (storage.getState().invoices || []).filter(i => i.tenantId === T).length;

async function expectReject(fn: () => Promise<unknown>): Promise<any> {
  try { await fn(); } catch (err: any) { return err; }
  throw new Error('Beklenen hata oluşmadı.');
}

// ── 1) Fiş eşlemesi ──────────────────────────────────────────────────────────
assert.deepEqual(
  (({ code, direction, movementType, erpNo }) => ({ code, direction, movementType, erpNo }))(normalizeStockSlipType('AMBAR')!),
  { code: 'AMBAR', direction: 'IN', movementType: 'ADJUSTMENT_IN', erpNo: '25' },
);
assert.equal(normalizeStockSlipType('URETIMDEN_GIRIS')!.movementType, 'PRODUCTION_IN');
assert.equal(normalizeStockSlipType('SAYIM_FAZLASI')!.movementType, 'ADJUSTMENT_IN');
assert.equal(normalizeStockSlipType('SAYIM_EKSIGI')!.direction, 'OUT');
assert.equal(normalizeStockSlipType('SAYIM_EKSIGI')!.movementType, 'ADJUSTMENT_OUT');
assert.equal(normalizeStockSlipType(undefined), undefined, 'fişsiz çağrı eski davranış');
assert.throws(() => normalizeStockSlipType('YOK_BOYLE'), /geçersiz stok fişi/i);

// ── 2) Fişler uygulanır; geçersiz fiş stok değiştirmez ──────────────────────
let before = stockOf('slip-product');
let res = await storage.runTransaction(() => StockService.adjustStock({
  tenantId: T, productId: 'slip-product', warehouseId: WH, quantity: 3, reason: 'Ambar girişi',
  slipType: 'AMBAR', userId: 'slip-admin',
}));
assert.equal(res.movement.movementType, 'ADJUSTMENT_IN');
assert.equal(res.movement.slipType, 'AMBAR');
assert.equal(stockOf('slip-product'), before + 3);

res = await storage.runTransaction(() => StockService.adjustStock({
  tenantId: T, productId: 'slip-product', warehouseId: WH, quantity: 1, reason: 'Üretim girişi',
  slipType: 'URETIMDEN_GIRIS', userId: 'slip-admin',
}));
assert.equal(res.movement.movementType, 'PRODUCTION_IN');
assert.equal(res.movement.slipLabel, 'Üretimden Giriş Fişi');

const stokOnce = stockOf('slip-product');
const errFis = await expectReject(() => storage.runTransaction(() => StockService.adjustStock({
  tenantId: T, productId: 'slip-product', warehouseId: WH, quantity: 1, reason: 'Bozuk fiş',
  slipType: 'YOK_BOYLE', userId: 'slip-admin',
})));
assert.ok(/geçersiz stok fişi/i.test(errFis.message), 'geçersiz fiş açıkça reddedilmeli');
assert.equal(stockOf('slip-product'), stokOnce, 'reddedilen fiş stok değiştirmemeli');

// SAYIM EKSİĞİ çıkışı: yön fişten gelir (quantity işaretsiz gönderilse bile).
res = await storage.runTransaction(() => StockService.adjustStock({
  tenantId: T, productId: 'slip-product', warehouseId: WH, quantity: 1, reason: 'Sayım eksiği',
  slipType: 'SAYIM_EKSIGI', userId: 'slip-admin',
}));
assert.equal(res.movement.movementType, 'ADJUSTMENT_OUT');
assert.equal(res.movement.direction, 'OUT');
assert.equal(stockOf('slip-product'), stokOnce - 1);

// ── 3) Ürün tiki: yazılır / verilmezse yok ────────────────────────────────────
const tikli = await storage.runTransaction(() => StockService.createProduct({
  tenantId: T, code: 'SLIP-TIK', name: 'Tikli Ürün', warehouseId: WH,
  purchasePrice: 5, salePrice: 50, vatRate: 20, criticalStock: 0, initialStock: 1,
  allowNegativeStockSale: true, userId: 'slip-admin',
}));
assert.equal(tikli.allowNegativeStockSale, true, 'tikli ürün bayrağı taşımalı');

const tiksiz = await storage.runTransaction(() => StockService.createProduct({
  tenantId: T, code: 'SLIP-PLAIN', name: 'Tiksiz Ürün', warehouseId: WH,
  purchasePrice: 5, salePrice: 50, vatRate: 20, criticalStock: 0, initialStock: 1,
  userId: 'slip-admin',
}));
assert.equal('allowNegativeStockSale' in tiksiz, false, 'tik verilmezse alan eklenmez (eklemeli sözleşme)');

// ── 4) Eksiden satış kapısı (v1 çekirdeği) ────────────────────────────────────
const saleParams = (id: string) => ({
  tenantId: T, type: 'SALES' as const, customerId: 'slip-customer', warehouseId: WH,
  items: [{ productId: id, quantity: 99, unitPrice: 100, vatRate: 20 }],
  userId: 'slip-admin', username: 'Test',
});

// 4a) Bayraksız + onaysız → kodlu 409, hiçbir yazma yok
let invBefore = invoiceCount();
let movBefore = movementCount();
const singleUnit = { ...saleParams(tiksiz.id).items[0], quantity: 1 };
const splitError = await expectReject(() => DocumentConversionService.createInvoice({
  ...saleParams(tiksiz.id), items: [singleUnit, { ...singleUnit }],
}));
assert.equal(splitError.code, 'INSUFFICIENT_STOCK', 'iki satır aynı tek birimi kullanamaz');
assert.equal(stockOf(tiksiz.id), 1);
assert.equal(invoiceCount(), invBefore);
assert.equal(movementCount(), movBefore);
const errStok = await expectReject(() => DocumentConversionService.createInvoice(saleParams('slip-product')));
assert.equal(errStok.code, 'INSUFFICIENT_STOCK', 'yetersiz stok kodlu olmalı (modal uyarısı bu kodla tetiklenir)');
assert.equal(errStok.statusCode, 409);
assert.equal(invoiceCount(), invBefore, 'fatura yazılmamalı');
assert.equal(movementCount(), movBefore, 'stok hareketi yazılmamalı');

// 4b) Kabul ile → belge oluşur, stok eksiye düşer, iz kaydı yazılır
const stokPesin = stockOf('slip-product');
const inv = await DocumentConversionService.createInvoice({ ...saleParams('slip-product'), acceptNegativeStock: true });
assert.ok(inv.invoiceNo, 'kabul sonrası fatura oluşmalı');
assert.equal(stockOf('slip-product'), stokPesin - 99, 'stok eksiye düşmeli');
assert.equal((inv as any).negativeStockAccepted, true, 'faturada eksiden satış izi olmalı');

// 4c) Ürün tiki işaretliyse kabul bayrağı olmadan da geçer
const inv2 = await DocumentConversionService.createInvoice(saleParams(tikli.id));
assert.ok(inv2.invoiceNo, 'tikli üründe satış onaysız geçmeli');
assert.equal((inv2 as any).negativeStockAccepted, true);

// ── 5) Seri kuralı kabul bayrağıyla bypass EDİLMEZ ───────────────────────────
const serili = await storage.runTransaction(() => StockService.createProduct({
  tenantId: T, code: 'SLIP-SERI', name: 'Serili Ürün', warehouseId: WH,
  purchasePrice: 5, salePrice: 50, vatRate: 20, criticalStock: 0, initialStock: 2,
  trackSerial: true, userId: 'slip-admin',
}));
invBefore = invoiceCount();
const errSeri = await expectReject(() => DocumentConversionService.createInvoice({
  ...saleParams(serili.id), acceptNegativeStock: true,
}));
assert.notEqual(errSeri.code, 'INSUFFICIENT_STOCK', 'hata stok kodu olmamalı; seri kuralı önce devreye girer');
assert.ok(/seri/i.test(errSeri.message || ''), `hata seri kuralından gelmeli, gelen: ${errSeri.message}`);
assert.equal(invoiceCount(), invBefore, 'serisiz satış faturası yazılmamalı');

// 6) Legacy POST /api/invoices: ilk satırın çıkışı ikinci satırda görülmeli.
// Seed'den gelen VKN'yi yalnız bu senaryoda temizle, dış mükellefiyet sorgusu yapılmasın.
storage.update(db => {
  db.customers.find(c => c.tenantId === T && c.id === 'slip-customer')!.taxNumber = '';
});
const { invoicesRouter } = await import('../routes/invoices');
const app = express();
app.use(express.json());
app.use('/api/invoices', invoicesRouter);
const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const token = jwt.sign({ userId: 'slip-admin', tenantId: T }, process.env.JWT_SECRET!, { expiresIn: '5m' });
  const before = { invoices: invoiceCount(), movements: movementCount() };
  assert.equal(stockOf(tiksiz.id), 1);
  const res = await fetch(`http://127.0.0.1:${address.port}/api/invoices`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'SALES', customerId: 'slip-customer', warehouseId: WH, date: now.slice(0, 10),
      items: [singleUnit, { ...singleUnit }],
    }),
  });
  const body = await res.json() as { code: string; message: string };
  assert.equal(res.status, 409, body.message);
  assert.equal(body.code, 'INSUFFICIENT_STOCK');
  assert.match(body.message, /Mevcut: 0\b/, 'ikinci satır ilk çıkıştan sonra sıfır stok görmeli');
  assert.equal(invoiceCount(), before.invoices);
  assert.equal(movementCount(), before.movements);
  assert.equal(stockOf(tiksiz.id), 1);
  console.log('PASS: Legacy faturada aynı ürünün ikinci satırı yetersiz stokla reddedilir, fatura ve stok hareketi kaydedilmez.');
} finally {
  server.close();
}

console.log('Stock slips + negative sale: slip mapping/direction, invalid-slip rejection, product flag additive, coded 409 gate, accept-once flow, product-tick flow, serial rule not bypassed PASS.');
