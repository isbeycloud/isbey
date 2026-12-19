/**
 * İŞBEY CLOUD — CARİ FİYAT TİPİ + PARA BİRİMİ + GÜNLÜK KUR ÇEVİRİMİ TESTİ (2026-12-19)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Cari kartı: legacy POST/PUT ve v1 POST/PUT `defaultPriceBasis` (fiyat tipi)
 *     ve `currency` (para birimi) alanlarını kabul eder; geçersiz değer 400;
 *     alan verilmezse eski davranış (alan eklenmez / v1 currency varsayılan TRY).
 *  2. Günlük kur ucu `GET /api/exchange-rates/daily`: oturumsuz 401; geçerli
 *     döviz → sağlayıcıdan gelen kur; geçersiz döviz → 400; sağlayıcı hata →
 *     success:false, rate:null (kur UYDURULMAZ).
 *  3. price-quote: dövizli fiyat (USD 100 tanımlı satış) TRY belgeye GÜNLÜK KURLA
 *     çevrilir (40 → 4000). `sourceRates` doğrudan verilirse sağlayıcıya çıkılmaz.
 *     Çapraz döviz: EUR fiyat USD belgeye (45/40 → 112.5).
 *  4. Sağlayıcı kur veremezse 422 RATE_UNAVAILABLE (uydurma kur yok).
 * Ağa ÇIKMAZ (TCMB sağlayıcı fonksiyonu testte taklit).
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'customerPriceCurrencyTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole customerPriceCurrencyTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'customer-price-currency-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { customersRouter } = await import('../routes/customers');
const { v1CustomersRouter } = await import('../routes/v1/customers');
const { productsRouter } = await import('../routes/products');
const { exchangeRatesRouter } = await import('../routes/exchangeRates');
const { HizliConnectService } = await import('../services/hizliConnectService');
const { resetExchangeRateCache, getDailyRate } = await import('../services/exchangeRates');
const { resolveProductPrice } = await import('../services/productPricing');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-cpc-a', B = 'tnt-cpc-b';
const now = new Date().toISOString();

storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'cpc-admin', username: 'cpc-admin', fullName: 'Cpc Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'cpc-beta', username: 'cpc-beta', fullName: 'Cpc Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [{ id: 'wh-cpc', tenantId: A, code: 'WC', name: 'Depo CPC', address: '', active: true, isDefault: true } as never];
  db.customers = [];
});

const app = express();
app.use(express.json());
app.use('/api/customers', customersRouter);
app.use('/api/v1/customers', v1CustomersRouter);
app.use('/api/products', productsRouter);
app.use('/api/exchange-rates', exchangeRatesRouter);
app.use('/api/v1/exchange-rates', exchangeRatesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('cpc-admin', A), beta = tok('cpc-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};

// Sahte TCMB sağlayıcısı (ağa çıkmaz). USD=40, EUR=45.
const realTcmb = HizliConnectService.tcmbKurGetirGuvenli;
let providerDown = false;
let providerCalls = 0;
(HizliConnectService as any).tcmbKurGetirGuvenli = async (cur: string, type: 'SatisKur' | 'AlisKur') => {
  providerCalls++;
  if (providerDown) return { success: false, rate: null, currency: cur, message: 'TCMB kuru alınamadı (test).' };
  const rate = cur === 'USD' ? 40 : cur === 'EUR' ? 45 : cur === 'GBP' ? 50 : null;
  if (rate == null) return { success: false, rate: null, currency: cur, message: 'desteklenmeyen döviz' };
  return { success: true, rate, currency: cur, ...(type === 'AlisKur' ? {} : { rateDate: '2026-12-19' }) };
};

try {
  // ── 1. Cari kartı: fiyat tipi + para birimi ────────────────────────────────
  let r = await call('/api/customers', admin, 'POST', { title: 'Cari Fiyat', phone: '0555 000 00 00', type: 'CUSTOMER', defaultPriceBasis: 'LAST_SALE', currency: 'usd' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.customer.defaultPriceBasis, 'LAST_SALE');
  assert.equal(r.body.customer.currency, 'USD', 'küçük harf büyütülür');
  const custId = r.body.customer.id;

  r = await call('/api/customers', admin, 'POST', { title: 'Cari Bozuk', phone: '0555 000 00 01', defaultPriceBasis: 'YOK_BOYLE' });
  assert.equal(r.status, 400, 'geçersiz fiyat tipi 400');
  r = await call('/api/customers', admin, 'POST', { title: 'Cari Bozuk2', phone: '0555 000 00 02', currency: 'BTC' });
  assert.equal(r.status, 400, 'geçersiz para birimi 400');

  r = await call(`/api/customers/${custId}`, admin, 'PUT', { defaultPriceBasis: 'DEFINED_SALE', currency: 'EUR' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.customer.defaultPriceBasis, 'DEFINED_SALE');
  assert.equal(r.body.customer.currency, 'EUR');
  r = await call(`/api/customers/${custId}`, admin, 'PUT', { defaultPriceBasis: 'x' });
  assert.equal(r.status, 400);
  r = await call(`/api/customers/${custId}`, admin, 'PUT', { defaultPriceBasis: '', currency: '' });
  assert.equal(r.status, 200);
  assert.equal(r.body.customer.defaultPriceBasis, undefined, 'boş = temizle');

  // v1 POST/PUT
  r = await call('/api/v1/customers', admin, 'POST', { title: 'Cari v1', defaultPriceBasis: 'LAST_PURCHASE', currency: 'USD' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.customer.defaultPriceBasis, 'LAST_PURCHASE');
  assert.equal(r.body.customer.currency, 'USD');
  const v1Id = r.body.customer.id;
  r = await call('/api/v1/customers', admin, 'POST', { title: 'Cari v1 bozuk', defaultPriceBasis: 'NOPE' });
  assert.equal(r.status, 400);
  r = await call(`/api/v1/customers/${v1Id}`, admin, 'PUT', { defaultPriceBasis: 'AVERAGE', currency: 'GBP' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.customer.defaultPriceBasis, 'AVERAGE');
  assert.equal(r.body.customer.currency, 'GBP');
  r = await call(`/api/v1/customers/${v1Id}`, beta, 'PUT', { defaultPriceBasis: 'FIFO' });
  assert.equal(r.status, 404, 'başka firma güncelleyemez');

  // ── 2. Günlük kur ucu ─────────────────────────────────────────────────────
  r = await call('/api/exchange-rates/daily?currency=USD', null);
  assert.equal(r.status, 401, 'oturumsuz 401');
  resetExchangeRateCache();
  let callsBefore = providerCalls;
  r = await call('/api/exchange-rates/daily?currency=USD', admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.success, true);
  assert.equal(r.body.rate, 40);
  assert.equal(r.body.source, 'TCMB');
  // İkinci çağrı önbellekten (sağlayıcıya tekrar çıkılmaz)
  r = await call('/api/exchange-rates/daily?currency=usd', admin);
  assert.equal(r.body.rate, 40);
  assert.equal(providerCalls, callsBefore + 1, 'gün içi önbellek sağlayıcıya ikinci kez çıkmaz');
  r = await call('/api/exchange-rates/daily?currency=JPY', admin);
  assert.equal(r.status, 400, 'desteklenmeyen döviz 400');
  assert.equal((await call('/api/exchange-rates/daily?currency=USD&type=foo', admin)).status, 400);
  resetExchangeRateCache();
  const wrongCurrency = await getDailyRate({ tcmbKurGetirGuvenli: async () => ({ success: true, currency: 'EUR', rate: 45 }) }, 'USD');
  assert.equal(wrongCurrency.rate, null);
  const failure = await getDailyRate({ tcmbKurGetirGuvenli: async () => { throw new Error('private-provider-detail'); } }, 'USD');
  assert.ok(!JSON.stringify(failure).includes('private-provider-detail'));
  callsBefore = providerCalls;
  const concurrent = await Promise.all(Array.from({ length: 6 }, () => getDailyRate(HizliConnectService, 'USD')));
  assert.ok(concurrent.every(row => row.rate === 40));
  assert.equal(providerCalls, callsBefore + 1);

  // Sağlayıcı hata: success:false + rate:null (uydurma kur yok) — önbellek dışı GBP
  providerDown = true;
  resetExchangeRateCache();
  r = await call('/api/exchange-rates/daily?currency=GBP', admin);
  assert.equal(r.status, 200);
  assert.equal(r.body.success, false);
  assert.equal(r.body.rate, null, 'sağlayıcı yokken kur dönmez');
  providerDown = false;

  // ── 3. price-quote günlük kur çevirimi ────────────────────────────────────
  storage.update(db => {
    db.products.push({ id: 'p-usd', tenantId: A, code: 'PUSD', name: 'USD Ürün', unit: 'Adet', purchasePrice: 0, salePrice: 0, vatRate: 20, currency: 'USD', currentStock: 10, criticalStock: 1, active: true, warehouseId: 'wh-cpc', createdAt: now, updatedAt: now,
      priceDefinitions: [{ id: 'd-usd', kind: 'SALE', amount: 100, currency: 'USD', validFrom: '2026-01-01' }] } as never);
    db.products.push({ id: 'p-eur', tenantId: A, code: 'PEUR', name: 'EUR Ürün', unit: 'Adet', purchasePrice: 0, salePrice: 0, vatRate: 20, currency: 'EUR', currentStock: 10, criticalStock: 1, active: true, warehouseId: 'wh-cpc', createdAt: now, updatedAt: now,
      priceDefinitions: [{ id: 'd-eur', kind: 'SALE', amount: 100, currency: 'EUR', validFrom: '2026-01-01' }] } as never);
  });
  resetExchangeRateCache();
  // USD tanımlı fiyat, TRY belge → günlük kur (40) ile 4000 TL
  r = await call('/api/products/p-usd/price-quote', admin, 'POST', { basis: 'DEFINED_SALE', currency: 'TRY', date: '2026-12-19', exchangeRate: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.unitPrice, 4000, 'USD 100 × 40 = 4000 TL');
  assert.equal(r.body.origin.currency, 'USD');
  assert.equal(r.body.origin.amount, 100);

  // sourceRates doğrudan verilirse sağlayıcıya çıkmaz
  callsBefore = providerCalls;
  r = await call('/api/products/p-usd/price-quote', admin, 'POST', { basis: 'DEFINED_SALE', currency: 'TRY', date: '2026-12-19', exchangeRate: 1, sourceRates: { USD: 41 } });
  assert.equal(r.status, 200);
  assert.equal(r.body.unitPrice, 4100);
  assert.equal(providerCalls, callsBefore, 'sourceRates verilince sağlayıcı çağrılmaz');

  // Çapraz döviz: EUR fiyat → USD belge (45/40)
  resetExchangeRateCache();
  r = await call('/api/products/p-eur/price-quote', admin, 'POST', { basis: 'DEFINED_SALE', currency: 'USD', date: '2026-12-19', exchangeRate: 40 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.unitPrice, 112.5, 'EUR 100 × 45 / 40 = 112.5 USD');

  // Aynı para birimi → kur gerekmez
  r = await call('/api/products/p-usd/price-quote', admin, 'POST', { basis: 'DEFINED_SALE', currency: 'USD', date: '2026-12-19', exchangeRate: 1 });
  assert.equal(r.status, 200);
  assert.equal(r.body.unitPrice, 100);

  const input = { basis: 'AUTO', currency: 'TRY', date: '2026-12-19', exchangeRate: 1 };
  const endpoint = '/api/products/p-usd/price-quote';
  assert.equal((await call(endpoint, admin, 'POST', input)).body.unitPrice, 4000);
  assert.equal((await call(endpoint, admin, 'POST', { ...input, sourceRates: { USD: -1 } })).status, 400);
  assert.equal((await call(endpoint, admin, 'POST', { ...input, basis: 'LAST_SALE', customerId: 'nonexistent' })).status, 404);
  storage.update(db => {
    for (const currency of ['USD', 'EUR']) db.invoices.push({
      id: 'avg-' + currency, tenantId: A, warehouseId: 'wh-cpc', customerId: v1Id, type: 'SALES',
      status: 'APPROVED', currency, date: '2026-12-10', createdAt: now,
      items: [{ productId: 'p-usd', quantity: 1, unitPrice: 100, vatRate: 20, vatIncluded: false }],
    } as never);
  });
  resetExchangeRateCache();
  const average = await call(endpoint, admin, 'POST', { ...input, basis: 'AVERAGE' });
  assert.equal(average.status, 200, JSON.stringify(average.body));
  assert.equal(average.body.unitPrice, 4250, 'iki farklı kaynak kuruyla ortalama');
  const custom = await call(endpoint, admin, 'POST', { ...input, basis: 'AVERAGE', sourceRates: { USD: 42 } });
  assert.equal(custom.body.unitPrice, 4350, 'ikinci kur alınırken ilk kur korunur');

  // ── 4. Sağlayıcı kur veremezse 422 RATE_UNAVAILABLE ───────────────────────
  providerDown = true;
  resetExchangeRateCache();
  r = await call('/api/products/p-usd/price-quote', admin, 'POST', { basis: 'DEFINED_SALE', currency: 'TRY', date: '2026-12-19', exchangeRate: 1 });
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(r.body.code, 'RATE_UNAVAILABLE');
  assert.equal(r.body.currency, 'USD');
  providerDown = false;

  // ── 5. Saf çevrim: sourceRates ile USD → TRY (40) ve TRY → USD (40) ────────
  const copy = structuredClone(storage.getState());
  const pUsd = copy.products.find(p => p.id === 'p-usd')!;
  assert.equal(resolveProductPrice(copy, A, pUsd, { basis: 'DEFINED_SALE', currency: 'TRY', date: '2026-12-19', exchangeRate: 1, sourceRates: { USD: 40 } }).unitPrice, 4000);
  const pTry = { ...pUsd, currency: 'TRY', priceDefinitions: [{ id: 'd-try', kind: 'SALE' as const, amount: 400, currency: 'TRY' as const, validFrom: '2026-01-01' }] };
  assert.equal(resolveProductPrice(copy, A, pTry, { basis: 'DEFINED_SALE', currency: 'USD', date: '2026-12-19', exchangeRate: 40 }).unitPrice, 10);
  assert.throws(() => resolveProductPrice(copy, A, pUsd, { basis: 'DEFINED_SALE', currency: 'TRY', date: '2026-12-19', exchangeRate: 1 }), (e: any) => e.code === 'RATE_REQUIRED' && e.currency === 'USD');

  console.log('Customer price currency: defaultPriceBasis+currency (legacy+v1, 400 invalid, tenant), daily TCMB rate endpoint (auth/cache/no-fake), price-quote daily conversion USD→TRY + cross EUR→USD, 422 RATE_UNAVAILABLE, pure conversion PASS.');
} finally {
  (HizliConnectService as any).tcmbKurGetirGuvenli = realTcmb;
  await new Promise<void>(r => server.close(() => r()));
}
