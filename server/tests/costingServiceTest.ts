/**
 * İŞBEY CLOUD — MALİYET KATMANI TESTİ (2026-12-16 — Logo Cloud uyarlaması)
 * ==========================================================================
 * Ölçülen değişmezler:
 *  1. FIFO: ilk giren katmandan tüketir (10@100 + 10@120 al, 15 sat → 10*100 + 5*120 = 1600).
 *  2. LIFO: son giren katmandan tüketir (aynı veri → 10*120 + 5*100 = 1700).
 *  3. AVG_COST: hareketli ağırlıklı ortalama (ort. 110 → 15 sat = 1650).
 *  4. LAST_PRICE son alış birim maliyetini döndürür (120 → 15 sat = 1800) — valuation'da
 *     avg mantığıyla; LAST katman dalı valuation unitCost=inventory/onHand.
 *  5. TRANSFER_IN/OUT maliyet tüketmez/oluşturmaz (maliyet kaçmaz).
 *  6. Negatif stok: katman yetmezse son bilinen maliyetle değerlenir, fallbackUsed ve
 *     negativeStock işaretlenir; maliyet SESSİZCE 0 olmaz.
 *  7. valueStock: FIFO/LIFO/AVG belirgin farklı değerleme; kart purchasePrice'a DOKUNMAZ.
 *  8. profitabilityReport: satış faturası → SMM, brüt kâr, marj; byProduct/byInvoice toplamları
 *     satır toplamına eşit.
 *  9. İrsaliyeden dönüşen fatura: kaynak irsaliyenin WAYBILL_OUT hareketinden maliyet bulunur.
 * 10. Tenant izolasyonu: B firması A'nın hareketlerini görmez.
 * 11. HTTP: auth yok → 401; RAPOR rolü okur (reports.view); geçersiz tarih → 400.
 * 12. Mevcut /api/reports/profit-loss DEĞİŞMEDİ (purchasePrice tabanlı).
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'costingServiceTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole costingServiceTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'costing-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { runInventoryCosting, valueStock, profitabilityReport, cogsSummary, normalizeCostingMethod, movementAddsCost, movementConsumesCost, costKey } = await import('../services/costingService');
const { v1ReportsRouter } = await import('../routes/v1/reports');
const { reportsRouter } = await import('../routes/reports');

// ── Yardımcı: hareket ───────────────────────────────────────────────────────
let seq = 0;
function mv(o: Record<string, unknown>) {
  seq += 1;
  return {
    id: `mv-${seq}`, tenantId: 't-alpha', productId: 'p-1', productCode: 'P1', productName: 'Ürün 1', warehouseId: 'wh-1',
    documentNo: `DOC-${seq}`, documentType: 'INVOICE', movementType: 'PURCHASE', quantity: 1, direction: 'IN',
    unitPrice: 0, totalAmount: 0, date: '2026-01-01', userId: 'u-1',
    createdAt: `2026-01-01T00:00:${String(seq).padStart(2, '0')}.000Z`, ...o,
  } as never;
}
const purchase = (qty: number, price: number, date: string, extra: Record<string, unknown> = {}) =>
  mv({ movementType: 'PURCHASE', direction: 'IN', quantity: qty, unitPrice: price, totalAmount: qty * price, date, ...extra });
const sale = (qty: number, date: string, extra: Record<string, unknown> = {}) =>
  mv({ movementType: 'SALE', direction: 'OUT', quantity: qty, unitPrice: 200, totalAmount: qty * 200, date, ...extra });

// ── 1-4. FIFO / LIFO / AVG / LAST katman doğruluğu ─────────────────────────
const scenario = [
  purchase(10, 100, '2026-01-01', { id: 'in-1' }),
  purchase(10, 120, '2026-01-05', { id: 'in-2' }),
  sale(15, '2026-01-10', { id: 'out-1' }),
];
const fifo = runInventoryCosting(scenario as never, 'FIFO');
assert.deepEqual(
  [fifo.consumedByMovement.get('out-1')!.totalCost, fifo.consumedByMovement.get('out-1')!.unitCost],
  [1600, 106.6667], 'FIFO: 10*100 + 5*120 = 1600');
assert.equal(fifo.products.get('p-1')!.onHand, 5);
assert.equal(fifo.products.get('p-1')!.inventoryValue, 600, 'FIFO kalan: 5@120');

const lifo = runInventoryCosting(scenario as never, 'LIFO');
assert.equal(lifo.consumedByMovement.get('out-1')!.totalCost, 1700, 'LIFO: 10*120 + 5*100 = 1700');
assert.equal(lifo.products.get('p-1')!.inventoryValue, 500, 'LIFO kalan: 5@100');

const avg = runInventoryCosting(scenario as never, 'AVG_COST');
assert.equal(avg.consumedByMovement.get('out-1')!.totalCost, 1650, 'AVG: ortalama 110 * 15 = 1650');
assert.equal(avg.products.get('p-1')!.onHand, 5);
assert.equal(avg.products.get('p-1')!.inventoryValue, 550, 'AVG kalan: 5*110');

// LAST_PRICE: son alış fiyatı — son giriş 120 → çıkış 15 adet 120'den = 1800; kalan 5 adet 120'den = 600
const last = runInventoryCosting(scenario as never, 'LAST_PRICE');
assert.equal(last.consumedByMovement.get('out-1')!.totalCost, 1800, 'LAST_PRICE: son alış 120 * 15 = 1800');
assert.equal(last.products.get('p-1')!.onHand, 5);
assert.equal(last.products.get('p-1')!.inventoryValue, 600, 'LAST_PRICE kalan: 5@120');
assert.equal(movementAddsCost(purchase(1, 1, '2026-01-01') as never), true);
assert.equal(movementConsumesCost(sale(1, '2026-01-01') as never), true);
const transferIn = mv({ movementType: 'TRANSFER_IN', direction: 'IN', quantity: 5, unitPrice: 999, date: '2026-01-02' });
const transferOut = mv({ movementType: 'TRANSFER_OUT', direction: 'OUT', quantity: 5, unitPrice: 0, date: '2026-01-02' });
assert.equal(movementAddsCost(transferIn as never), false);
assert.equal(movementConsumesCost(transferOut as never), false);

// ── 5. TRANSFER maliyeti tüketmez/oluşturmaz ────────────────────────────────
const withTransfer = [...scenario,
  mv({ id: 'tr-out', movementType: 'TRANSFER_OUT', direction: 'OUT', quantity: 3, unitPrice: 0, date: '2026-01-11' }),
  mv({ id: 'tr-in', movementType: 'TRANSFER_IN', direction: 'IN', quantity: 3, unitPrice: 999, date: '2026-01-11' }),
];
const fifoTr = runInventoryCosting(withTransfer as never, 'FIFO');
assert.equal(fifoTr.consumedByMovement.has('tr-out'), false, 'TRANSFER_OUT maliyet tüketmemeli');
assert.equal(fifoTr.products.get('p-1')!.onHand, 5, 'Transfer stoğu/maliyeti değiştirmemeli');
assert.equal(fifoTr.products.get('p-1')!.inventoryValue, 600, 'Transfer sonrası değer aynı kalmalı (999 fiyatı yok sayılır)');

// ── 6. Negatif stok: fallback + negativeStock ───────────────────────────────
const negScenario = [
  purchase(5, 100, '2026-01-01'),
  sale(8, '2026-01-02', { id: 'out-neg' }),
];
const neg = runInventoryCosting(negScenario as never, 'FIFO');
const negConsumed = neg.consumedByMovement.get('out-neg')!;
assert.equal(negConsumed.fallbackUsed, true, 'Katman yetmeyince fallback işaretlenmeli');
assert.equal(negConsumed.totalCost, 800, '5*100 + 3*100 (son bilinen) = 800 — sessizce 0 değil');
assert.equal(neg.products.get('p-1')!.negativeStock, true);
assert.equal(neg.products.get('p-1')!.onHand, 0);

// ── 7. valueStock: yöntemler farklı değerleme verir; kart purchasePrice DEĞİŞMEZ ──
const TENANT = 't-alpha';
storage.update(db => {
  db.tenants = [
    { ...db.tenants[0], id: TENANT, name: 'Alfa', status: 'ACTIVE' },
    { ...db.tenants[0], id: 't-beta', name: 'Beta', status: 'ACTIVE' },
  ];
  db.products = [
    { id: 'p-1', tenantId: TENANT, code: 'P1', name: 'Ürün 1', unit: 'Adet', unitId: 'unit-1', purchasePrice: 100, salePrice: 200, vatRate: 20, currentStock: 5, criticalStock: 2, warehouseId: 'wh-1', active: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' } as never,
    { id: 'p-beta', tenantId: 't-beta', code: 'PB', name: 'Beta Ürün', unit: 'Adet', purchasePrice: 50, salePrice: 90, vatRate: 20, currentStock: 3, criticalStock: 1, warehouseId: 'wh-b', active: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' } as never,
  ];
  db.stockMovements = [
    purchase(10, 100, '2026-01-01', { id: 'in-1', tenantId: TENANT }),
    purchase(10, 120, '2026-01-05', { id: 'in-2', tenantId: TENANT }),
    sale(15, '2026-01-10', { id: 'out-1', tenantId: TENANT, documentNo: 'SAT-1' }),
    mv({ id: 'b-in', tenantId: 't-beta', productId: 'p-beta', productCode: 'PB', productName: 'Beta Ürün', movementType: 'PURCHASE', direction: 'IN', quantity: 3, unitPrice: 50, date: '2026-01-01' }),
    mv({ id: 'b-in-sub', tenantId: 't-beta', productId: 'p-beta', productCode: 'PB', productName: 'Beta Ürün', movementType: 'PURCHASE', direction: 'IN', quantity: 100, unitPrice: 1, date: '2026-01-01' }),
  ] as never;
});
const dbSnapshotBefore = JSON.stringify(storage.getState().products);
const vFifo = valueStock(storage.getState(), TENANT, 'FIFO');
const vLifo = valueStock(storage.getState(), TENANT, 'LIFO');
const vAvg = valueStock(storage.getState(), TENANT, 'AVG_COST');
assert.equal(vFifo.rows.length, 1);
assert.equal(vFifo.rows[0].inventoryValue, 600, 'FIFO değer 600');
assert.equal(vLifo.rows[0].inventoryValue, 500, 'LIFO değer 500');
assert.equal(vAvg.rows[0].inventoryValue, 550, 'AVG değer 550');
const vLast = valueStock(storage.getState(), TENANT, 'LAST_PRICE');
assert.equal(vLast.rows[0].inventoryValue, 600, 'LAST_PRICE değer: kalan 5 * son alış 120 = 600');
assert.equal(vLast.rows[0].unitCost, 120);
assert.equal(vFifo.rows[0].cardValue, 500, 'kart değeri: 5 * purchasePrice 100');
assert.equal(vFifo.rows[0].difference, 100, 'FIFO kart farkı: 600 − 500');
assert.equal(JSON.stringify(storage.getState().products), dbSnapshotBefore, 'valueStock kartı/purchasePrice DEĞİŞTİRMEMELİ');
const vBeta = valueStock(storage.getState(), 't-beta', 'FIFO');
assert.deepEqual(vBeta.rows.map(r => r.productId), ['p-beta'], 'Beta yalnız kendi ürününü görür (tenant izolasyonu)');
assert.equal(valueStock(storage.getState(), 't-empty', 'FIFO').rows.length, 0);

// ── 8-9. profitabilityReport: SMM, brüt kâr, marj, irsaliyeden dönüşen fatura ──
storage.update(db => {
  db.invoices = [
    {
      id: 'inv-1', tenantId: TENANT, invoiceNo: 'SAT-1', type: 'SALES', status: 'ACTIVE', invoiceCategory: 'SATIS',
      customerId: 'c-1', customerCode: 'C1', customerTitle: 'Müşteri 1', date: '2026-01-10', maturityDate: '2026-01-10',
      subTotal: 3000, totalDiscount: 0, totalVat: 600, grandTotal: 3600, paidAmount: 0, paymentStatus: 'UNPAID', warehouseId: 'wh-1',
      currency: 'TRY', exchangeRate: 1, isDeleted: false, userId: 'u-1', createdAt: '2026-01-10T00:00:00.000Z', updatedAt: '2026-01-10T00:00:00.000Z',
      items: [{ id: 'it-1', invoiceId: 'inv-1', productId: 'p-1', productCode: 'P1', productName: 'Ürün 1', quantity: 15, unit: 'Adet', unitPrice: 200, discount1: 0, discount2: 0, discountAmount: 0, vatRate: 20, vatAmount: 600, vatIncluded: false, lineTotal: 3000, lineGrandTotal: 3600 }],
    },
    // İrsaliyeden dönüşen satış faturası: kendi INVOICE hareketi YOK; WAYBILL_OUT hareketinden maliyet bulunmalı
    {
      id: 'inv-2', tenantId: TENANT, invoiceNo: 'SAT-2', type: 'SALES', status: 'ACTIVE', invoiceCategory: 'SATIS',
      customerId: 'c-1', customerCode: 'C1', customerTitle: 'Müşteri 1', date: '2026-01-20', maturityDate: '2026-01-20',
      subTotal: 400, totalDiscount: 0, totalVat: 80, grandTotal: 480, paidAmount: 0, paymentStatus: 'UNPAID', warehouseId: 'wh-1',
      sourceWaybillId: 'wb-1', currency: 'TRY', exchangeRate: 1, isDeleted: false, userId: 'u-1', createdAt: '2026-01-20T00:00:00.000Z', updatedAt: '2026-01-20T00:00:00.000Z',
      items: [{ id: 'it-2', invoiceId: 'inv-2', productId: 'p-2', productCode: 'P2', productName: 'Ürün 2', quantity: 2, unit: 'Adet', unitPrice: 200, discount1: 0, discount2: 0, discountAmount: 0, vatRate: 20, vatAmount: 80, vatIncluded: false, lineTotal: 400, lineGrandTotal: 480 }],
    },
    // İptal fatura kapsam dışı
    { id: 'inv-x', tenantId: TENANT, invoiceNo: 'SAT-X', type: 'SALES', status: 'CANCELLED', customerTitle: 'İptal', date: '2026-01-12', subTotal: 9999, totalVat: 0, grandTotal: 9999, isDeleted: true, items: [] },
    // Başka firma
    { id: 'inv-b', tenantId: 't-beta', invoiceNo: 'B-SAT', type: 'SALES', status: 'ACTIVE', customerTitle: 'Beta', date: '2026-01-10', subTotal: 7777, totalVat: 0, grandTotal: 7777, isDeleted: false, items: [] },
  ] as never;
  db.waybills = [{ id: 'wb-1', tenantId: TENANT, waybillNo: 'IRS-1', type: 'SALES_DESPATCH', customerId: 'c-1', customerCode: 'C1', customerTitle: 'Müşteri 1', date: '2026-01-18', shipmentDate: '2026-01-18', warehouseId: 'wh-1', status: 'INVOICED', items: [], userId: 'u-1', createdAt: '2026-01-18T00:00:00.000Z', updatedAt: '2026-01-18T00:00:00.000Z' }] as never;
  db.stockMovements.push(
    mv({ id: 'p2-in', tenantId: TENANT, productId: 'p-2', productCode: 'P2', productName: 'Ürün 2', movementType: 'PURCHASE', direction: 'IN', quantity: 10, unitPrice: 150, totalAmount: 1500, date: '2026-01-15' }),
    mv({ id: 'p2-wb-out', tenantId: TENANT, productId: 'p-2', productCode: 'P2', productName: 'Ürün 2', documentNo: 'IRS-1', documentId: 'wb-1', documentType: 'WAYBILL', movementType: 'WAYBILL_OUT', direction: 'OUT', quantity: 2, unitPrice: 200, totalAmount: 400, date: '2026-01-18' }),
  );
});
const prof = profitabilityReport(storage.getState(), TENANT, 'FIFO', { from: '2026-01-01', to: '2026-01-31' });
assert.equal(prof.totals.invoiceCount, 2, 'iptal ve başka firma dahil değil');
// inv-1: 15 satış → FIFO maliyet 1600, gelir 3000, brüt 1400
const l1 = prof.lines.find(l => l.invoiceNo === 'SAT-1')!;
assert.equal(l1.cost, 1600);
assert.equal(l1.revenue, 3000);
assert.equal(l1.grossProfit, 1400);
assert.equal(l1.marginPercent, 46.7);
// inv-2: irsaliyeden → 2 * 150 = 300, gelir 400, brüt 100
const l2 = prof.lines.find(l => l.invoiceNo === 'SAT-2')!;
assert.equal(l2.cost, 300, 'İrsaliyeden dönüşen fatura WAYBILL_OUT maliyetini almalı');
assert.equal(l2.grossProfit, 100);
assert.equal(prof.totals.revenue, 3400);
assert.equal(prof.totals.cost, 1900);
assert.equal(prof.totals.grossProfit, 1500);
assert.equal(prof.byInvoice.length, 2);
assert.equal(prof.byInvoice.reduce((s, r) => s + r.revenue, 0), prof.totals.revenue, 'byInvoice toplamı = genel toplam');
assert.equal(prof.byProduct.reduce((s, r) => s + r.cost, 0), prof.totals.cost, 'byProduct toplamı = genel toplam');
assert.ok(!prof.lines.some(l => l.invoiceNo === 'SAT-X' || l.invoiceNo === 'B-SAT'), 'iptal/yabancı fatura yok');
// Tarih aralığı dışı
const profOut = profitabilityReport(storage.getState(), TENANT, 'FIFO', { from: '2026-02-01', to: '2026-02-28' });
assert.equal(profOut.totals.invoiceCount, 0);
assert.equal(profOut.totals.revenue, 0);
// LIFO aynı satışta farklı maliyet (1700)
const profLifo = profitabilityReport(storage.getState(), TENANT, 'LIFO', { from: '2026-01-01', to: '2026-01-31' });
assert.equal(profLifo.lines.find(l => l.invoiceNo === 'SAT-1')!.cost, 1700);

// cogsSummary: yalnız SALE çıkışları (WAYBILL_OUT sayılmaz — SMM faturayla oluşur)
const cogs = cogsSummary(storage.getState(), TENANT, 'FIFO', { from: '2026-01-01', to: '2026-01-31' });
assert.equal(cogs.cogs, 1600, 'SMM: yalnız SALE (15 adet FIFO 1600); WAYBILL_OUT hariç');
assert.equal(cogs.movementCount, 1);

// normalizeCostingMethod
assert.equal(normalizeCostingMethod('fifo'), 'FIFO');
assert.equal(normalizeCostingMethod('AVG'), 'AVG_COST');
assert.equal(normalizeCostingMethod('garbage', 'LIFO'), 'LIFO');
assert.equal(costKey('p', 'v'), 'p::v');
assert.equal(costKey('p'), 'p');

// ── 12. Mevcut /api/reports/profit-loss DEĞİŞMEDİ (purchasePrice tabanlı) ────
const app = express();
app.use(express.json());
app.use('/api/v1/reports', v1ReportsRouter);
app.use('/api/reports', reportsRouter);
// v1ReportsRouter `requireAuth` ile kullanıcı bekler: storage'daki role göre değil token'a göre.
// JWT kullanıcı id'si mevcut değilse requireAuth 401 döner — bu yüzden gerçek kullanıcı ekle.
const userA = {
  id: 'cost-admin', username: 'cost-admin', fullName: 'Cost Admin', email: 'c@x.test', role: 'SUPER_ADMIN', active: true,
  companyId: TENANT, allowedCompanyIds: [TENANT], passwordHash: 'x', createdAt: new Date().toISOString(),
};
const userRapor = { ...userA, id: 'cost-rapor', username: 'cost-rapor', role: 'RAPOR', companyId: TENANT, allowedCompanyIds: [TENANT] };
const userBeta = { ...userA, id: 'cost-beta', username: 'cost-beta', companyId: 't-beta', allowedCompanyIds: ['t-beta'] };
storage.update(db => { db.users = [userA, userRapor, userBeta] as never; db.tenantUsers = []; });
// memberships: SUPER_ADMIN platform_admin; RAPOR için üyelik şart (canEnterCompany)
const { migrateMemberships } = await import('../security/memberships');
storage.update(db => { db.tenantUsers = []; migrateMemberships(db); });
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (u: { id: string }, tenantId: string) => jwt.sign({ userId: u.id, tenantId }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const adminTok = tok(userA, TENANT), raporTok = tok(userRapor, TENANT), betaTok = tok(userBeta, 't-beta');

try {
  // 401 — token yok
  assert.equal((await fetch(`${origin}/api/v1/reports/costing/valuation`)).status, 401);
  // Admin FIFO değerleme
  let r = await fetch(`${origin}/api/v1/reports/costing/valuation?method=FIFO`, { headers: { Authorization: `Bearer ${adminTok}` } });
  assert.equal(r.status, 200);
  let j = await r.json();
  assert.equal(j.method, 'FIFO');
  assert.equal(j.rows.length, 1);
  assert.equal(j.rows[0].inventoryValue, 600);
  // RAPOR rolü okur (reports.view)
  r = await fetch(`${origin}/api/v1/reports/costing/profitability?method=FIFO&from=2026-01-01&to=2026-01-31`, { headers: { Authorization: `Bearer ${raporTok}` } });
  assert.equal(r.status, 200);
  j = await r.json();
  assert.equal(j.totals.revenue, 3400);
  // Geçersiz tarih → 400
  r = await fetch(`${origin}/api/v1/reports/costing/profitability?from=2026-13-99`, { headers: { Authorization: `Bearer ${adminTok}` } });
  assert.equal(r.status, 400);
  r = await fetch(`${origin}/api/v1/reports/costing/profitability?from=2026-01-31&to=2026-01-01`, { headers: { Authorization: `Bearer ${adminTok}` } });
  assert.equal(r.status, 400);
  // Beta firması A'nın değerlemesini göremez
  r = await fetch(`${origin}/api/v1/reports/costing/valuation?method=FIFO`, { headers: { Authorization: `Bearer ${betaTok}` } });
  assert.equal(r.status, 200);
  j = await r.json();
  assert.ok(j.rows.every((row: { productId: string }) => row.productId !== 'p-1'), 'Beta A ürününü göremez');
  // methods & cogs
  r = await fetch(`${origin}/api/v1/reports/costing/methods`, { headers: { Authorization: `Bearer ${adminTok}` } });
  j = await r.json();
  assert.deepEqual(j.methods.map((m: { id: string }) => m.id), ['FIFO', 'LIFO', 'AVG_COST', 'LAST_PRICE']);
  r = await fetch(`${origin}/api/v1/reports/costing/cogs?method=FIFO&from=2026-01-01&to=2026-01-31`, { headers: { Authorization: `Bearer ${adminTok}` } });
  j = await r.json();
  assert.equal(j.cogs, 1600);
  // Eski profit-loss hâlâ çalışır ve purchasePrice tabanlıdır (60*5 gibi): yanıt şekli değişmedi
  r = await fetch(`${origin}/api/reports/profit-loss`, { headers: { Authorization: `Bearer ${adminTok}` } });
  assert.equal(r.status, 200);
  j = await r.json();
  assert.equal(j.success, true);
  assert.equal(j.data.totalSalesRevenue, 3400, 'eski profit-loss aynı satış hasılatını görür');
  assert.equal(j.data.costingMethod, 'AVG_COST');

  console.log('Costing service: FIFO/LIFO/AVG layers, transfer neutrality, negative-stock fallback, valuation, profitability (incl. waybill-origin invoice), tenant isolation and HTTP authz PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
