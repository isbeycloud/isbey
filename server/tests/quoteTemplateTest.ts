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

const T = 'tnt-qt';
const now = new Date().toISOString();

storage.update(db => {
  db.tenants = [{ ...db.tenants[0], id: T, name: 'Quote Template', status: 'ACTIVE' }];
  db.users = [{
    id: 'u-qt', username: 'qt', fullName: 'QT', email: 'qt@x.test', role: 'SUPER_ADMIN',
    active: true, companyId: T, allowedCompanyIds: [T],
    passwordHash: bcrypt.hashSync('TestPassword123!', 4), createdAt: now,
  }];
  db.customers = [{
    id: 'cus-qt', tenantId: T, code: 'CAR-001', title: 'Şablonlu Cari', type: 'ALICI',
    phone: '05550000000', balance: 0, totalDebit: 0, totalCredit: 0,
    active: true, createdAt: now, updatedAt: now,
  }] as any;
  db.products = [{
    id: 'prd-qt', tenantId: T, code: 'URN-001', name: 'Ürün', unit: 'ADET',
    active: true, currentStock: 50, criticalStock: 1, purchasePrice: 10, salePrice: 20,
    warehouseId: 'wh-qt',
  }] as any;
  db.warehouses = [{ id: 'wh-qt', tenantId: T, name: 'Depo', code: 'DEP-1', isDefault: true }] as any;
  db.currentTransactions = [];
  db.quotes = [];
  db.invoices = [];
  db.stockMovements = [];
});

const token = generateToken(storage.getState().users[0] as any, T);
const app = express();
app.use(express.json());
app.use('/api/customers', customersRouter);
app.use('/api/quotes', quotesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;

async function call(method: string, url: string, body?: unknown) {
  const r = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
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

  console.info('Quote template: validation, customer inheritance, override, invalid rejection, unchanged totals PASS.');
} finally {
  server.close();
}
