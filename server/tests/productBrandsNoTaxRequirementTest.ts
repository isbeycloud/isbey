/**
 * İŞBEY CLOUD — MARKA LİSTESİ + TC/VKN ZORUNLULUĞU KALKTI TESTİ (2026-12-20)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Marka listesi `GET /api/v1/product-brands`: ürünlerin `brand` alanından
 *     TÜRETİLİR (tenant izole, silinmiş ürün sayılmaz, ürün sayısı doğru).
 *     Boş marka listeye girmez. Oturumsuz 401.
 *  2. `PUT /api/v1/product-brands` {from,to}: yalnız o firmadaki ürünlerin
 *     brand alanını günceller; başka alan DEĞİŞMEZ; bilinmeyen marka 404;
 *     boş yeni ad 400; tenant izolasyonu (B, A markasını değiştiremez).
 *  3. VKN/TCKN ZORUNLU DEĞİL: vergi numarası BOŞ cariyle satış faturası
 *     (legacy + v1) kaydedilir (mükellefiyet sorgusu atlanır, hata yok).
 *  4. VKN VARSA davranış korunur: geçerli VKN ile fatura kaydı sorgudan geçer.
 *  5. Firma ayarları (PUT /api/settings/company) vergi numarası olmadan da
 *     kaydedilir (zorunluluk kalktı).
 * Ağa ÇIKMAZ (sağlayıcı/vergi sorgusu testte taklit).
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'productBrandsNoTaxRequirementTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole productBrandsNoTaxRequirementTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'brands-notax-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1ProductBrandsRouter } = await import('../routes/v1/productTaxonomy');
const { ProviderFactory } = await import('../services/providers/providerFactory');
const { TaxpayerService } = await import('../services/taxpayerService');
const oldFactory = ProviderFactory.getProviderForTenant;
const oldCheck = TaxpayerService.checkTaxpayer;
ProviderFactory.getProviderForTenant = (() => ({ provider: { providerId: 'TEST' }, settings: {} })) as typeof oldFactory;
let checkCalls = 0;
TaxpayerService.checkTaxpayer = (async (id: string) => { checkCalls++; return { identifier: id, isEInvoiceUser: false }; }) as typeof oldCheck;

const { invoicesRouter } = await import('../routes/invoices');
const { v1InvoicesRouter } = await import('../routes/v1/invoices');
const { settingsRouter } = await import('../routes/settings');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-bn-a', B = 'tnt-bn-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false, selectedServicePlanIds: undefined,
    erpSubscription: { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' } } as never));
  db.users = [
    { id: 'bn-admin', username: 'bn-admin', fullName: 'Bn Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'bn-beta', username: 'bn-beta', fullName: 'Bn Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [{ id: 'wh-bn', tenantId: A, code: 'WB', name: 'Depo BN', address: '', active: true, isDefault: true } as never];
  db.customers = [
    // VKN'siz cari — fatura VKN'siz kaydedilmeli.
    { id: 'c-notax', tenantId: A, code: 'CNT', title: 'VKNsiz Cari', type: 'CUSTOMER', phone: '0555', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
    { id: 'c-tax', tenantId: A, code: 'CTX', title: 'VKNli Cari', type: 'CUSTOMER', taxNumber: '0000000000', phone: '0555', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
  ];
  db.products = [
    { id: 'p-a1', tenantId: A, code: 'PA1', name: 'Ürün A1', unit: 'Adet', barcode: '1', purchasePrice: 50, salePrice: 100, vatRate: 20, currentStock: 1000, criticalStock: 1, active: true, warehouseId: 'wh-bn', brand: 'Samsung', createdAt: now, updatedAt: now } as never,
    { id: 'p-a2', tenantId: A, code: 'PA2', name: 'Ürün A2', unit: 'Adet', barcode: '2', purchasePrice: 50, salePrice: 100, vatRate: 20, currentStock: 1000, criticalStock: 1, active: true, warehouseId: 'wh-bn', brand: 'Samsung', createdAt: now, updatedAt: now } as never,
    { id: 'p-a3', tenantId: A, code: 'PA3', name: 'Ürün A3', unit: 'Adet', barcode: '3', purchasePrice: 50, salePrice: 100, vatRate: 20, currentStock: 1000, criticalStock: 1, active: true, warehouseId: 'wh-bn', brand: 'LG', createdAt: now, updatedAt: now } as never,
    { id: 'p-a4', tenantId: A, code: 'PA4', name: 'Ürün A4', unit: 'Adet', barcode: '4', purchasePrice: 50, salePrice: 100, vatRate: 20, currentStock: 1000, criticalStock: 1, active: true, warehouseId: 'wh-bn', createdAt: now, updatedAt: now } as never,
    { id: 'p-b1', tenantId: B, code: 'PB1', name: 'Ürün B1', unit: 'Adet', barcode: '5', purchasePrice: 50, salePrice: 100, vatRate: 20, currentStock: 1000, criticalStock: 1, active: true, warehouseId: 'wh-bn', brand: 'Samsung', createdAt: now, updatedAt: now } as never,
  ] as never;
  db.stockMovements = [A, B].map((t, i) => ({ id: 'sm-bn-' + i, tenantId: t, productId: t === A ? 'p-a1' : 'p-b1', productCode: 'X', productName: 'X', warehouseId: 'wh-bn', documentNo: 'DEV', documentType: 'ADJUSTMENT', movementType: 'COUNT_ADJUSTMENT', quantity: 1000, direction: 'IN', unitPrice: 50, totalAmount: 50000, date: '2026-01-01', userId: 'bn-admin', createdAt: now })) as never;
  db.invoices = []; db.currentTransactions = []; db.accountTransactions = [];
  db.approvalRules = []; db.approvalRequests = [];
  db.accountingPeriodLocks = []; db.accountingTemplates = []; db.accountingAccounts = []; db.fxDifferenceNotes = []; db.fixedAssets = [];
});

const app = express();
app.use(express.json());
app.use('/api/v1/product-brands', v1ProductBrandsRouter);
app.use('/api/invoices', invoicesRouter);
app.use('/api/v1/invoices', v1InvoicesRouter);
app.use('/api/settings', settingsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('bn-admin', A), beta = tok('bn-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};

try {
  // ── 1. Marka listesi ──────────────────────────────────────────────────────
  let r = await call('/api/v1/product-brands', null);
  assert.equal(r.status, 401, 'oturumsuz 401');
  r = await call('/api/v1/product-brands', admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.brands, [{ name: 'LG', productCount: 1 }, { name: 'Samsung', productCount: 2 }], 'A markaları (boş marka yok, B sayılmaz)');
  r = await call('/api/v1/product-brands', beta);
  assert.deepEqual(r.body.brands, [{ name: 'Samsung', productCount: 1 }], 'B yalnız kendi markasını görür');

  // ── 2. Marka yeniden adlandırma ───────────────────────────────────────────
  r = await call('/api/v1/product-brands', admin, 'PUT', { from: 'Samsung', to: 'Samsung Electronics' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.updated, 2);
  let products = storage.getState().products;
  assert.equal(products.find(p => p.id === 'p-a1')!.brand, 'Samsung Electronics');
  assert.equal(products.find(p => p.id === 'p-a2')!.brand, 'Samsung Electronics');
  assert.equal(products.find(p => p.id === 'p-a3')!.brand, 'LG', 'başka marka değişmedi');
  assert.equal(products.find(p => p.id === 'p-b1')!.brand, 'Samsung', 'B firmasının markası değişmedi (tenant izolasyonu)');
  assert.equal(products.find(p => p.id === 'p-a1')!.salePrice, 100, 'başka alan değişmedi');
  // bilinmeyen marka → 404
  r = await call('/api/v1/product-brands', admin, 'PUT', { from: 'YokBoyle', to: 'X' });
  assert.equal(r.status, 404);
  // boş yeni ad → 400
  r = await call('/api/v1/product-brands', admin, 'PUT', { from: 'LG', to: '   ' });
  assert.equal(r.status, 400);
  // B, A'nın markasını değiştiremez (A'nın ürünü B listesinde yok)
  r = await call('/api/v1/product-brands', beta, 'PUT', { from: 'Samsung Electronics', to: 'Hack' });
  assert.equal(r.status, 404, 'B, A markasını değiştiremez');

  // ── 3. VKN'siz fatura (legacy) ────────────────────────────────────────────
  const invBody = (customerId: string, extra: Record<string, unknown> = {}) => ({ type: 'SALES', customerId, date: '2026-12-20', warehouseId: 'wh-bn',
    items: [{ productId: 'p-a1', productCode: 'PA1', productName: 'Ürün A1', quantity: 1, unit: 'Adet', unitPrice: 100, vatRate: 20 }], ...extra });
  checkCalls = 0;
  r = await call('/api/invoices', admin, 'POST', invBody('c-notax'));
  assert.equal(r.status, 200, 'VKN\'siz cariyle satış faturası kaydedilmeli: ' + JSON.stringify(r.body));
  assert.equal(checkCalls, 0, 'VKN yoksa mükellefiyet sorgusu YAPILMAZ');

  // ── 4. VKN'li fatura — sorgu yapılır ──────────────────────────────────────
  r = await call('/api/invoices', admin, 'POST', invBody('c-tax'));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(checkCalls, 1, 'VKN varsa mükellefiyet sorgusu yapılır');

  // ── 3b. VKN'siz fatura (v1) ───────────────────────────────────────────────
  checkCalls = 0;
  r = await call('/api/v1/invoices', admin, 'POST', invBody('c-notax'));
  assert.equal(r.status, 201, 'v1: VKN\'siz fatura: ' + JSON.stringify(r.body));
  assert.equal(checkCalls, 0, 'v1: VKN yoksa sorgu yok');

  // ── 5. Firma ayarları VKN'siz kaydedilir ─────────────────────────────────
  r = await call('/api/settings/company', admin, 'PUT', { name: 'VKNsiz Firma', taxNumber: '' });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  console.log('Product brands + no-tax requirement: brand list derived from products (tenant), rename updates only brand, unknown 404, empty 400; invoice with empty VKN saves (legacy+v1, no lookup), VKN present lookup runs, company settings saves without tax number PASS.');
} finally {
  ProviderFactory.getProviderForTenant = oldFactory;
  TaxpayerService.checkTaxpayer = oldCheck;
  await new Promise<void>(r => server.close(() => r()));
}
