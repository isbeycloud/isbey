/**
 * İŞBEY CLOUD — TEKLİF ŞABLONU (2026-12-21)
 * =========================================================================
 * Ölçülen değişmezler:
 *  1. Cari kartına `quoteTemplate` yazılabilir (POST/PUT /api/customers ve
 *     v1). Geçersiz değer → 400; boş → alan TEMİZLENİR (firma varsayılanı).
 *  2. Teklif (POST /api/quotes) `quoteTemplate` verilmezse cari kartındaki
 *     şablonu MİRAS ALIR; açıkça verilen geçerli şablon onu ezer.
 *  3. Geçersiz teklif şablonu → 400 (sessizce yutulmaz, kayıt yazılmaz).
 *  4. Bu alan YALNIZ ÇIKTI DÜZENİNİ seçer: tutar/KDV/stok/cari hesabı
 *     DEĞİŞMEZ (teklifte muhasebe hareketi zaten yoktur).
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
const DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-quote-template-'));
process.env.DATABASE_PATH = path.join(DB_DIR, 'quoteTemplateTest.json');

const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { customersRouter } = await import('../routes/customers');
const quotesModule = await import('../routes/quotes');
const quotesRouter = (quotesModule as any).default ?? (quotesModule as any).quotesRouter;
if (!quotesRouter) throw new Error('quotes router export bulunamadı');
const { v1QuotesRouter } = await import('../routes/v1/quotes');

const T = 'tnt-qt';
const TB = 'tnt-qt-b';
const now = new Date().toISOString();

storage.update(db => {
  const tenantBase = db.tenants[0];
  db.tenants = [
    { ...tenantBase, id: T, name: 'Quote Template', status: 'ACTIVE' },
    { ...tenantBase, id: TB, name: 'Quote Template B', status: 'ACTIVE' },
  ];
  db.users = [{
    id: 'u-qt', username: 'qt', fullName: 'QT', email: 'qt@x.test', role: 'SUPER_ADMIN',
    active: true, companyId: T, allowedCompanyIds: [T],
    passwordHash: bcrypt.hashSync('TestPassword123!', 4), createdAt: now,
  }, {
    id: 'u-qt-viewer', username: 'qt-viewer', fullName: 'QT Viewer', email: 'qt-viewer@x.test', role: 'RAPOR',
    active: true, companyId: T, allowedCompanyIds: [T],
    passwordHash: bcrypt.hashSync('TestPassword123!', 4), createdAt: now,
  }, {
    id: 'u-qt-other', username: 'qt-other', fullName: 'QT Other', email: 'qt-other@x.test', role: 'SUPER_ADMIN',
    active: true, companyId: TB, allowedCompanyIds: [TB],
    passwordHash: bcrypt.hashSync('TestPassword123!', 4), createdAt: now,
  }];
  db.tenantUsers = [{
    id: 'tu-qt-viewer', userId: 'u-qt-viewer', tenantId: T, roleSlug: 'viewer',
    isOwner: false, status: 'active', joinedAt: now, createdAt: now, updatedAt: now,
  }, {
    id: 'tu-qt-other', userId: 'u-qt-other', tenantId: TB, roleSlug: 'platform_admin',
    isOwner: true, status: 'active', joinedAt: now, createdAt: now, updatedAt: now,
  }] as any;
  db.customers = [{
    id: 'cus-qt', tenantId: T, code: 'CAR-001', title: 'Şablonlu Cari', type: 'ALICI',
    phone: '05550000000', balance: 0, totalDebit: 0, totalCredit: 0,
    active: true, createdAt: now, updatedAt: now,
  }] as any;
  db.products = [{
    id: 'prd-qt', tenantId: T, code: 'URN-001', name: 'Ürün', unit: 'ADET',
    active: true, currentStock: 50, criticalStock: 1, purchasePrice: 10, salePrice: 20,
    warehouseId: 'wh-qt', imageUrl: '/uploads/ornek-urun.png',
  }] as any;
  db.warehouses = [{ id: 'wh-qt', tenantId: T, name: 'Depo', code: 'DEP-1', isDefault: true }] as any;
  db.currentTransactions = [];
  db.quotes = [];
  db.invoices = [];
  db.stockMovements = [];
});

const token = generateToken(storage.getState().users[0] as any, T);
const viewerToken = generateToken(storage.getState().users.find(u => u.id === 'u-qt-viewer') as any, T);
const otherToken = generateToken(storage.getState().users.find(u => u.id === 'u-qt-other') as any, TB);
const app = express();
app.use(express.json());
app.use('/api/customers', customersRouter);
app.use('/api/quotes', quotesRouter);
app.use('/api/v1/quotes', v1QuotesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;

async function call(method: string, url: string, body?: unknown, authToken = token) {
  const r = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await r.text();
  return { status: r.status, body: (raw.startsWith('{') ? JSON.parse(raw) : raw) as any };
}

try {
  // 1. Geçersiz şablon → 400 (POST)
  const badCreate = await call('POST', '/api/customers', { title: 'X', phone: '05551112233', quoteTemplate: 'uydurma-tasarim' });
  assert.equal(badCreate.status, 400, 'geçersiz cari şablonu 400');
  assert.match(String(badCreate.body.message), /şablon/i);

  // 2. Geçerli şablon → kaydedilir
  const putOk = await call('PUT', '/api/customers/cus-qt', { quoteTemplate: 'corporate' });
  assert.equal(putOk.status, 200, 'geçerli cari şablonu kaydedilir');
  assert.equal(storage.getState().customers.find(c => c.id === 'cus-qt')!.quoteTemplate, 'corporate');

  // 3. Teklif, açıkça şablon VERİLMEZSE cari şablonunu MİRAS ALIR
  const item = { productId: 'prd-qt', productCode: 'URN-001', productName: 'Ürün', quantity: 2, unitPrice: 20, vatRate: 20 };
  const q1 = await call('POST', '/api/quotes', { customerId: 'cus-qt', items: [item] });
  assert.equal(q1.status, 200, 'teklif kaydedilir');
  assert.equal(q1.body.quote.quoteTemplate, 'corporate', 'teklif cari şablonunu miras alır');
  // Tutar hesabı değişmedi: 2*20 = 40 net, KDV %20 = 8, genel 48.
  assert.equal(q1.body.quote.grandTotal, 48, 'tutar hesabı DEĞİŞMEZ (40 + 8 KDV)');

  // 4. Açıkça verilen geçerli şablon cari şablonunu EZER
  const q2 = await call('POST', '/api/quotes', { customerId: 'cus-qt', items: [item], quoteTemplate: 'modern' });
  assert.equal(q2.status, 200);
  assert.equal(q2.body.quote.quoteTemplate, 'modern', 'açık seçim cari şablonunu ezer');

  // 5. Geçersiz teklif şablonu → 400 ve kayıt YAZILMAZ
  const countBefore = storage.getState().quotes.length;
  const q3 = await call('POST', '/api/quotes', { customerId: 'cus-qt', items: [item], quoteTemplate: 'olmayan' });
  assert.equal(q3.status, 400, 'geçersiz teklif şablonu 400');
  assert.equal(storage.getState().quotes.length, countBefore, 'geçersiz şablonla teklif YAZILMAZ');

  // 6. Cari şablonu boş → temizlenir
  const putEmpty = await call('PUT', '/api/customers/cus-qt', { quoteTemplate: '' });
  assert.equal(putEmpty.status, 200);
  assert.equal(storage.getState().customers.find(c => c.id === 'cus-qt')!.quoteTemplate, undefined, 'boş değer alanı temizler');

  // 7. 2026-12-26: Düzenle — PUT tutarları yeniden hesaplar, numarayı/durumu korur.
  // Açıkça boş şablon "Firma Varsayılanı" demektir; cari şablonu yeniden miras alınmaz.
  const q1Id = q1.body.quote.id as string;
  const q2Id = q2.body.quote.id as string;
  const q1No = q1.body.quote.quoteNo as string;
  const updatedItem = { ...item, id: q1.body.quote.items[0].id, quantity: 3, unitPrice: 25, discount1: 20 };
  const putQuote = await call('PUT', `/api/quotes/${q1Id}`, {
    customerId: 'cus-qt', date: '2026-12-26', validUntil: '2027-01-10',
    notes: 'Güncellenmiş teklif notu', quoteTemplate: '', items: [updatedItem],
  });
  assert.equal(putQuote.status, 200, `teklif güncellenir: ${JSON.stringify(putQuote.body)}`);
  assert.equal(putQuote.body.quote.quoteNo, q1No, 'güncelleme teklif numarasını korur');
  assert.equal(putQuote.body.quote.status, 'SENT', 'güncelleme teklif durumunu korur');
  assert.equal(putQuote.body.quote.notes, 'Güncellenmiş teklif notu');
  assert.equal(putQuote.body.quote.quoteTemplate, undefined, 'boş şablon güncellenince firma varsayılanına döner');
  // 3 × 25 = 75; %20 iskonto sonrası 60; KDV %20 = 12; genel 72.
  assert.equal(putQuote.body.quote.grandTotal, 72, 'PUT tutarları sunucuda yeniden hesaplar');

  // 8. Geçersiz şablonla PUT → 400 ve kayıt BİREBİR aynı kalır.
  const beforeInvalidPut = JSON.stringify(storage.getState().quotes.find(q => q.id === q1Id));
  const badPut = await call('PUT', `/api/quotes/${q1Id}`, { customerId: 'cus-qt', quoteTemplate: 'olmayan-tasarim', items: [item] });
  assert.equal(badPut.status, 400, 'geçersiz şablonla güncelleme 400');
  assert.equal(JSON.stringify(storage.getState().quotes.find(q => q.id === q1Id)), beforeInvalidPut, 'başarısız PUT kaydı değiştirmez');

  // 9. Dönüştürülmüş / iptal edilmiş kayıt düzenlenemez ve silinemez (409).
  storage.update(db => {
    const baseQuote = db.quotes.find(q => q.id === q1Id)!;
    db.quotes.push({ ...baseQuote, id: 'q-converted', quoteNo: 'TST-CONVERTED', status: 'CONVERTED', convertedInvoiceId: 'inv-x' } as any);
    db.quotes.push({ ...baseQuote, id: 'q-cancelled', quoteNo: 'TST-CANCELLED', status: 'CANCELLED' } as any);
  });
  for (const fixtureId of ['q-converted', 'q-cancelled']) {
    const putGuard = await call('PUT', `/api/quotes/${fixtureId}`, { customerId: 'cus-qt', items: [item] });
    assert.equal(putGuard.status, 409, `${fixtureId} PUT 409`);
  }
  const delConverted = await call('DELETE', '/api/quotes/q-converted');
  assert.equal(delConverted.status, 409, 'dönüştürülmüş teklif silinemez (409)');
  assert.ok(storage.getState().quotes.some(q => q.id === 'q-converted'), '409 silme kaydı korur');

  // 10. Yetki: salt-okunur (viewer) kullanıcı güncelleyemez/silemez (403).
  const viewerPut = await call('PUT', `/api/quotes/${q1Id}`, { customerId: 'cus-qt', items: [item] }, viewerToken);
  assert.equal(viewerPut.status, 403, 'viewer PUT 403');
  assert.equal(viewerPut.body.code, 'FORBIDDEN_PERMISSION');
  const viewerDelete = await call('DELETE', `/api/quotes/${q2Id}`, undefined, viewerToken);
  assert.equal(viewerDelete.status, 403, 'viewer DELETE 403');
  assert.equal(viewerDelete.body.code, 'FORBIDDEN_PERMISSION');

  // 11. Tenant izolasyonu: başka firmanın yöneticisi PUT/DELETE'de 404 alır, kayıt değişmez.
  const beforeCrossTenant = JSON.stringify(storage.getState().quotes.find(q => q.id === q1Id));
  const crossPut = await call('PUT', `/api/quotes/${q1Id}`, { customerId: 'cus-qt', items: [item] }, otherToken);
  assert.equal(crossPut.status, 404, 'başka tenant PUT 404');
  const crossDelete = await call('DELETE', `/api/quotes/${q1Id}`, undefined, otherToken);
  assert.equal(crossDelete.status, 404, 'başka tenant DELETE 404');
  assert.equal(JSON.stringify(storage.getState().quotes.find(q => q.id === q1Id)), beforeCrossTenant, 'çapraz tenant kayıtları değiştirmez');

  // 12. v1 paritesi: PUT aynı kurallarla günceller; geçersiz şablon 400; DELETE siler.
  const v1Item = { productId: 'prd-qt', productCode: 'URN-001', productName: 'Ürün', quantity: 1, unitPrice: 10, vatRate: 20 };
  const v1Put = await call('PUT', `/api/v1/quotes/${q1Id}`, { customerId: 'cus-qt', quoteTemplate: 'classic', items: [v1Item] });
  assert.equal(v1Put.status, 200, `v1 PUT: ${JSON.stringify(v1Put.body)}`);
  assert.equal(v1Put.body.quote.quoteTemplate, 'classic', 'v1 PUT şablonu günceller');
  assert.equal(v1Put.body.quote.grandTotal, 12, 'v1 PUT tutarı yeniden hesaplar (10 + %20 KDV)');

  const beforeInvalidV1Put = JSON.stringify(storage.getState().quotes.find(q => q.id === q1Id));
  const badV1Put = await call('PUT', `/api/v1/quotes/${q1Id}`, { customerId: 'cus-qt', quoteTemplate: 'olmayan', items: [v1Item] });
  assert.equal(badV1Put.status, 400, 'v1 geçersiz şablon PUT 400');
  assert.equal(JSON.stringify(storage.getState().quotes.find(q => q.id === q1Id)), beforeInvalidV1Put, 'başarısız v1 PUT kaydı değiştirmez');

  const v1CrossPut = await call('PUT', `/api/v1/quotes/${q1Id}`, { customerId: 'cus-qt', items: [v1Item] }, otherToken);
  assert.equal(v1CrossPut.status, 404, 'v1 başka tenant PUT 404');

  const v1Delete = await call('DELETE', `/api/v1/quotes/${q2Id}`);
  assert.equal(v1Delete.status, 200, `v1 DELETE: ${JSON.stringify(v1Delete.body)}`);
  assert.ok(!storage.getState().quotes.some(q => q.id === q2Id), 'v1 DELETE kaydı siler');

  // 12b. 2026-12-26: Baskı alanları — ödeme/teslim/dahil olmayanlar/hazırlayan + teklife özel logo.
  const printItem = { ...item, imageUrl: '/uploads/ornek-urun.png' };
  const qPrint = await call('POST', '/api/quotes', {
    customerId: 'cus-qt', items: [printItem], quoteTemplate: 'reference',
    paymentTerms: 'Nakit peşin.\nProje başlangıcında %60 tahsil edilir.',
    deliveryTerms: 'Malzeme teslimi sonrası 3-5 iş günü.',
    exclusions: 'Ürünlerin kargo bedelleri\nKazı işlemleri',
    preparedBy: 'Test Hazırlayan',
    quoteLogoDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
  });
  assert.equal(qPrint.status, 200, `baskı alanlarıyla teklif: ${JSON.stringify(qPrint.body)}`);
  assert.equal(qPrint.body.quote.quoteTemplate, 'reference', 'reference şablonu kabul');
  assert.equal(qPrint.body.quote.paymentTerms, 'Nakit peşin.\nProje başlangıcında %60 tahsil edilir.');
  assert.equal(qPrint.body.quote.deliveryTerms, 'Malzeme teslimi sonrası 3-5 iş günü.');
  assert.equal(qPrint.body.quote.exclusions, 'Ürünlerin kargo bedelleri\nKazı işlemleri');
  assert.equal(qPrint.body.quote.preparedBy, 'Test Hazırlayan');
  assert.ok(String(qPrint.body.quote.quoteLogoDataUrl).startsWith('data:image/png;'), 'özel logo saklanır');
  assert.equal(qPrint.body.quote.items[0].imageUrl, '/uploads/ornek-urun.png', 'kalem görseli anlık görüntüsü saklanır');

  // Geçersiz logo (data:image değil) → 400, kayıt yazılmaz.
  const beforeBadLogo = storage.getState().quotes.length;
  const badLogo = await call('POST', '/api/quotes', { customerId: 'cus-qt', items: [item], quoteLogoDataUrl: 'https://ornek.test/logo.png' });
  assert.equal(badLogo.status, 400, 'URL logo 400 (dataURL zorunlu)');
  assert.equal(storage.getState().quotes.length, beforeBadLogo, 'başarısız logo kaydı yazmaz');

  // PUT ile baskı alanları güncellenir; logo boş gönderilirse özel logo TEMİZLENİR (firma logosuna döner).
  const printId = qPrint.body.quote.id as string;
  const putPrint = await call('PUT', `/api/quotes/${printId}`, {
    customerId: 'cus-qt', items: [item], paymentTerms: 'Güncel ödeme koşulu', quoteLogoDataUrl: '',
  });
  assert.equal(putPrint.status, 200, `baskı PUT: ${JSON.stringify(putPrint.body)}`);
  assert.equal(putPrint.body.quote.paymentTerms, 'Güncel ödeme koşulu');
  assert.equal(putPrint.body.quote.quoteLogoDataUrl, undefined, 'boş logo özel logoyu temizler');
  assert.equal(putPrint.body.quote.exclusions, 'Ürünlerin kargo bedelleri\nKazı işlemleri', 'gönderilmeyen alan korunur');

  // void test start
  // 13. Legacy DELETE: dönüştürülmemiş teklif silinir; ikinci silme 404.
  const legacyDelete = await call('DELETE', `/api/quotes/${q1Id}`);
  assert.equal(legacyDelete.status, 200, `legacy DELETE: ${JSON.stringify(legacyDelete.body)}`);
  assert.ok(!storage.getState().quotes.some(q => q.id === q1Id), 'legacy DELETE kaydı siler');
  const legacyDeleteAgain = await call('DELETE', `/api/quotes/${q1Id}`);
  assert.equal(legacyDeleteAgain.status, 404, 'silinmiş teklif ikinci kez silinemez (404)');

  console.info('Quote template + PUT/DELETE (legacy & v1), 409 guards, 403 viewer, tenant isolation, print fields + special logo PASS.');
} finally {
  server.close();
}
