/**
 * İŞBEY CLOUD — FATURA SATIR HESABI (D3, 2026-12-23)
 * ============================================================================
 * Kullanıcı kararı: "5 kademe iskonto / ÖTV / tevkifatı mali testlerle
 * hesaplamaya DAHİL ET."
 *
 * Ölçülen değişmezler:
 *  1. GERİYE UYUM: tüm yeni alanlar boş (d3..d5=0, otvRate=0, vatExempt=false)
 *     iken `calculateInvoiceLine` sonucu eski `calculateInvoiceLineTax` ile
 *     BİREBİR aynı (KDV dahil/hariç, tevkifat, yuvarlama örnekleri).
 *  2. 5 KADEME İSKONTO: kademeler SIRAYLA uygulanır (kümülatif değil, üst üste):
 *     1000 × (1−10%) × (1−5%) = 855. Katsayı d1+d2 ile hesaplansaydı 850 olurdu.
 *  3. ÖTV: iskontolu matrah üzerine ÖTV eklenir, KDV (matrah + ÖTV) üzerinden
 *     hesaplanır. Örn. 1000, %20 ÖTV, %20 KDV → ÖTV 200, KDV 240, toplam 1440.
 *     KDV dâhil 1440 → ÖTV 200, KDV 240, net 1000 (geri ayrıştırma).
 *  4. TEVKİFAT: KDV × oran. %50 tevkifat → KDV 240 → tevkifat 120 → satır 1320.
 *  5. KDV MUAFİYETİ: vatExempt=true → KDV 0, tevkifat 0.
 *  6. UÇTAN UCA: `POST /api/invoices` (legacy) 5 kademe/ÖTV alanlarını alır,
 *     satır ve toplamlar doğru yazılır; ötvRate/otvAmount satırda saklanır;
 *     d3..d5 sıfırsa satırda GÖRÜNMEZ (alan yazılmaz).
 *  7. v1/DocumentConversionService: aynı motoru kullanır (5 kademe + ÖTV).
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import bcrypt from 'bcryptjs';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'invoiceLineMathTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/invoiceLineMathTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'invoice-line-math-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { calculateInvoiceLineTax } = await import('../../src/utils/invoiceTaxes');
const { calculateInvoiceLine } = await import('../../src/utils/invoiceLineMath');
const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { invoicesRouter } = await import('../routes/invoices');
const { migrateMemberships } = await import('../security/memberships');
const { DocumentConversionService } = await import('../services/documentConversionService');

// ── 1. Geriye uyum ─────────────────────────────────────────────────────────
const legacyCases: Array<[number, number, boolean, number]> = [
  [10.006, 20, true, 0],
  [100, 20, false, 0], [100, 20, true, 0], [100, 10, false, 0.5], [250.5, 1, false, 0],
  [0, 20, false, 0], [123.456, 20, true, 0.4], [999.99, 1, true, 0], [7777.77, 20, false, 0.6],
];
for (const [total, vat, inc, wh] of legacyCases) {
  const old = calculateInvoiceLineTax(total, vat, inc, wh);
  const neu = calculateInvoiceLine({ quantity: 1, unitPrice: total, vatRate: vat, vatIncluded: inc, withholdingRate: wh });
  assert.equal(neu.lineTotal, old.lineTotal, `net ${total}/${vat}/${inc}/${wh}`);
  assert.equal(neu.vatAmount, old.vatAmount, `kdv ${total}/${vat}/${inc}/${wh}`);
  assert.equal(neu.withholdingAmount, old.withholdingAmount, `tev ${total}/${vat}/${inc}/${wh}`);
  assert.equal(neu.lineGrandTotal, old.lineGrandTotal, `toplam ${total}/${vat}/${inc}/${wh}`);
  assert.equal(neu.otvAmount, 0, 'otvRate yok → 0');
}

// ── 2. 5 kademe iskonto ───────────────────────────────────────────────────
{
  // 1000, d1=%10, d2=%5 → 1000*0.9*0.95 = 855 (d1+d2=%15 olsa 850)
  const r = calculateInvoiceLine({ quantity: 1, unitPrice: 1000, discount1: 10, discount2: 5, vatRate: 0 });
  assert.equal(r.lineTotal, 855, 'kademeler çarpımsal');
  assert.equal(r.discountAmount, 145);
  // d3..d5 de kademeli: 1000*0.9*0.9*0.9*0.9*0.9 = 590.49
  const r2 = calculateInvoiceLine({ quantity: 1, unitPrice: 1000, discount1: 10, discount2: 10, discount3: 10, discount4: 10, discount5: 10, vatRate: 0 });
  assert.equal(r2.lineTotal, 590.49, 'beş kademe çarpımsal (1000×0.9^5)');
  assert.equal(r2.discountAmount, 409.51);
  // miktar × fiyat: 3 × 100 = 300, d1 %10 → 270
  const r3 = calculateInvoiceLine({ quantity: 3, unitPrice: 100, discount1: 10, vatRate: 20 });
  assert.equal(r3.lineTotal, 270); assert.equal(r3.vatAmount, 54); assert.equal(r3.lineGrandTotal, 324);
}

// ── 3. ÖTV ─────────────────────────────────────────────────────────────────
{
  // 1000, %20 ÖTV, %20 KDV → ÖTV 200, KDV (1000+200)*20% = 240, toplam 1440
  const r = calculateInvoiceLine({ quantity: 1, unitPrice: 1000, vatRate: 20, otvRate: 20 });
  assert.equal(r.lineTotal, 1000); assert.equal(r.otvAmount, 200); assert.equal(r.vatAmount, 240);
  assert.equal(r.lineGrandTotal, 1440);
  // iskonto sonra ÖTV: 1000, d1 %10 → 900; ÖTV 180; KDV (900+180)*20% = 216 → 1296
  const rd = calculateInvoiceLine({ quantity: 1, unitPrice: 1000, discount1: 10, vatRate: 20, otvRate: 20 });
  assert.equal(rd.lineTotal, 900); assert.equal(rd.otvAmount, 180); assert.equal(rd.vatAmount, 216); assert.equal(rd.lineGrandTotal, 1296);
  // KDV dâhil 1440 → ÖTV 200, KDV 240, net 1000
  const inc = calculateInvoiceLine({ quantity: 1, unitPrice: 1440, vatRate: 20, vatIncluded: true, otvRate: 20 });
  assert.equal(inc.lineTotal, 1000); assert.equal(inc.otvAmount, 200); assert.equal(inc.vatAmount, 240);
}

// ── 4. Tevkifat ────────────────────────────────────────────────────────────
{
  // KDV 240, %50 tevkifat → 120; satır = 1000+200+240−120 = 1320
  const r = calculateInvoiceLine({ quantity: 1, unitPrice: 1000, vatRate: 20, otvRate: 20, withholdingRate: 0.5 });
  assert.equal(r.withholdingAmount, 120); assert.equal(r.lineGrandTotal, 1320);
  // tevkifat ÖTV'siz: 1000 %20 KDV 200, %50 → 100; toplam 1100
  const r2 = calculateInvoiceLine({ quantity: 1, unitPrice: 1000, vatRate: 20, withholdingRate: 0.5 });
  assert.equal(r2.withholdingAmount, 100); assert.equal(r2.lineGrandTotal, 1100);
}

// ── 5. KDV muafiyeti ───────────────────────────────────────────────────────
{
  const r = calculateInvoiceLine({ quantity: 1, unitPrice: 1000, vatRate: 20, vatExempt: true, withholdingRate: 0.5 });
  assert.equal(r.vatAmount, 0); assert.equal(r.withholdingAmount, 0); assert.equal(r.lineGrandTotal, 1000);
  const rInc = calculateInvoiceLine({ quantity: 1, unitPrice: 1000, vatRate: 20, vatIncluded: true, vatExempt: true });
  assert.equal(rInc.vatAmount, 0); assert.equal(rInc.lineGrandTotal, 1000);
}

// ── 6. Uçtan uca: legacy POST /api/invoices ────────────────────────────────
const T = 'tnt-d3';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [{ ...db.tenants[0], id: T, name: 'D3', status: 'ACTIVE' }] as never;
  db.users = [{ id: 'd3-admin', username: 'd3-admin', fullName: 'D3 Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: T, allowedCompanyIds: [T], passwordHash: bcrypt.hashSync('TestPassword123!', 4), createdAt: now }] as never;
  db.tenantUsers = []; migrateMemberships(db);
  db.warehouses = [{ id: 'wh-d3', tenantId: T, code: 'D3', name: 'D3 Depo', isDefault: true, active: true } as never];
  db.customers = [{ id: 'c-d3', tenantId: T, code: 'C-D3', title: 'Cari D3', phone: '0555', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never];
  db.products = [
    { id: 'p-otv', tenantId: T, code: 'OTV-1', name: 'ÖTV Ürün', unit: 'Adet', purchasePrice: 100, salePrice: 1000, vatRate: 20, otvRate: 20, currentStock: 100, stock: 100, criticalStock: 0, warehouseId: 'wh-d3', active: true, createdAt: now, updatedAt: now } as never,
    { id: 'p-plain', tenantId: T, code: 'PL-1', name: 'Düz Ürün', unit: 'Adet', purchasePrice: 100, salePrice: 1000, vatRate: 20, currentStock: 100, stock: 100, criticalStock: 0, warehouseId: 'wh-d3', active: true, createdAt: now, updatedAt: now } as never,
  ];
  db.stockMovements = []; db.invoices = []; db.currentTransactions = []; db.accountTransactions = [];
});

const token = generateToken(storage.getState().users[0] as any, T);
const app = express();
app.use(express.json());
app.use('/api/invoices', invoicesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const call = async (method: string, url: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};

try {
  // 5 kademe iskonto + ÖTV: 1 adet p-otv (birim 1000), d1 %10 d2 %5 d3 %10 d4 %0 d5 %0
  // ham 1000 → 1000×0.9×0.95×0.9 = 769.50; ÖTV %20 → 153.90; KDV (769.5+153.9)*20% = 184.68; toplam 1108.08
  const r1 = await call('POST', '/api/invoices', {
    type: 'SALES', customerId: 'c-d3', warehouseId: 'wh-d3', date: now.slice(0, 10),
    items: [{ productId: 'p-otv', quantity: 1, unitPrice: 1000, vatRate: 20, discount1: 10, discount2: 5, discount3: 10, discount4: 0, discount5: 0 }],
  });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const inv = r1.body.invoice || r1.body;
  const item = inv.items[0];
  assert.equal(item.discount3, 10, 'd3 saklandı');
  assert.equal(item.discount4, undefined, 'sıfır kademe YAZILMAZ');
  assert.equal(item.lineTotal, 769.5, 'lineTotal 769.50');
  assert.equal(item.otvRate, 20, 'otvRate satırda');
  assert.equal(item.otvAmount, 153.9, 'otvAmount 153.90 (ürün otvRate)');
  assert.equal(item.vatAmount, 184.68, 'KDV ÖTV dahil matrahtan');
  assert.equal(item.lineGrandTotal, 1108.08, 'satır toplamı 1108.08');
  assert.equal(inv.grandTotal, 1108.08, 'fatura toplamı');
  const { fiscalInvoice } = await import('../../src/utils/fiscalInvoice');
  const tl = fiscalInvoice({ ...inv, fiscalCurrency: 'TRY', currency: 'USD', exchangeRate: 2 });
  assert.equal(tl.items[0].otvAmount, 307.8);
  assert.equal(tl.grandTotal, 2216.16);
  assert.equal(item.otvAmount, 153.9);

  // Düz ürün (otvRate yok): eski sonuç aynı; d3-d5 gönderilmezse alan yok
  const r2 = await call('POST', '/api/invoices', {
    type: 'SALES', customerId: 'c-d3', warehouseId: 'wh-d3', date: now.slice(0, 10),
    items: [{ productId: 'p-plain', quantity: 2, unitPrice: 100, vatRate: 20 }],
  });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  const inv2 = r2.body.invoice || r2.body;
  assert.equal(inv2.items[0].lineTotal, 200); assert.equal(inv2.items[0].vatAmount, 40); assert.equal(inv2.grandTotal, 240);
  assert.equal(inv2.items[0].otvRate, undefined, 'ÖTV yok → alan yok');
  assert.equal(inv2.items[0].discount3, undefined, 'd3 yok → alan yok');

  // ── 7. DocumentConversionService (v1 motoru) aynı hesabı kullanır ──────
  const direct = await DocumentConversionService.createInvoice({
    tenantId: T, type: 'SALES', customerId: 'c-d3', warehouseId: 'wh-d3', userId: 'd3-admin', username: 'D3 Admin',
    items: [{ productId: 'p-otv', quantity: 1, unitPrice: 1000, vatRate: 20, discount1: 10, discount2: 5, discount3: 10 } as any],
  });
  const di = direct.items[0];
  assert.equal(di.lineTotal, 769.5, 'v1 motoru da 5 kademe uygular');
  assert.equal((di as any).otvAmount, 153.9, 'v1 motoru da ÖTV uygular');
  assert.equal(di.vatAmount, 184.68);
  assert.equal(direct.grandTotal, 1108.08);

  console.info('Invoice line math (D3): backward compatibility, 5-level cumulative discount, ÖTV in VAT base (excl/incl), withholding, vatExempt, legacy+v1 end-to-end PASS.');
} finally {
  await new Promise<void>(r => server.close(() => r()));
}
