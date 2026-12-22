/**
 * İŞBEY CLOUD — CARİ SİLME / PASİFE ALMA + STOK KATEGORİ TOHUMLAMA (2026-12-22)
 * ==========================================================================
 * Ölçülen değişmezler:
 *  A. CARİ SİLME KURALI (kullanıcı: "cari hesap işlem yoksa direkt silinsin,
 *     işlem varsa devre dışı bırak"):
 *     1. Cari hareketi YOKSA DELETE → kart doğrudan silinir (`deletedAt` yazılır,
 *        ana listede görünmez, 404 döner).
 *     2. Cari hareketi VARSA DELETE → kart SİLİNMEZ, devre dışı bırakılır
 *        (`active=false`, `status='PASSIVE'`, `deletedAt` YOK); geçmiş korunur.
 *     3. Kural HEM legacy `/api/customers/:id` HEM `/api/v1/customers/:id` için aynı.
 *     4. Legacy liste silinmiş (`deletedAt`) kartları göstermez.
 *     5. Tenant izolasyonu: B firması A'nın carisini silemez (404).
 *     6. Yetki: customers.delete izni olmayan rol 403 alır.
 *  B. STOK KATEGORİ TOHUMLAMA (kullanıcı: "stok ilk kayıt esnasında kategori
 *     seçilemiyor"):
 *     7. İki ayrı firma için `GET /api/v1/product-categories` çağrıldığında HER
 *        firma kendi varsayılan kategorilerini görür (eskiden ikinci firma boş
 *        liste alıyordu — global ad çakışması).
 *     8. İlk ürün oluşturma sırasında kategori listesi DOLUDUR ve `categoryId`
 *        ile ürün kaydedilebilir.
 *     9. Başka firmanın kategorisi ürüne yazılamaz (400) — IDOR.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'customerDeleteAndCategorySeedTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole customerDeleteAndCategorySeedTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'customer-delete-seed-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { customersRouter } = await import('../routes/customers');
const { v1CustomersRouter } = await import('../routes/v1/customers');
const { v1ProductCategoriesRouter } = await import('../routes/v1/productTaxonomy');
const { productsRouter } = await import('../routes/products');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-cds-a', B = 'tnt-cds-b';
const now = new Date().toISOString();

storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'cds-admin', username: 'cds-admin', fullName: 'CDS Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'cds-beta', username: 'cds-beta', fullName: 'CDS Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
    { id: 'cds-rapor', username: 'cds-rapor', fullName: 'CDS Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [
    { id: 'wh-cds-a', tenantId: A, code: 'WA', name: 'Depo A', isDefault: true, active: true } as never,
    { id: 'wh-cds-b', tenantId: B, code: 'WB', name: 'Depo B', isDefault: true, active: true } as never,
  ];
  db.customers = [] as never;
  db.currentTransactions = [] as never;
  db.accountTransactions = [] as never;
  db.productCategories = [] as never;
  db.units = [] as never;
  db.products = [] as never;
  db.productGroups = [{ id: 'grp-cds', tenantId: A, name: 'Genel', code: 'GEN' }] as never;
  db.sequences = {};
});

const app = express();
app.use(express.json());
app.use('/api/customers', customersRouter);
app.use('/api/v1/customers', v1CustomersRouter);
app.use('/api/v1/product-categories', v1ProductCategoriesRouter);
app.use('/api/products', productsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', r));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('cds-admin', A), beta = tok('cds-beta', B), rapor = tok('cds-rapor', A);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};

try {
  // ── A. CARİ SİLME ─────────────────────────────────────────────────────────
  // 1) Hareketi olmayan cari → direkt silinir
  const createEmpty = await call('/api/customers', admin, 'POST', { title: 'Boş Cari A.Ş.', phone: '05550001122', type: 'CUSTOMER' });
  assert.equal(createEmpty.status, 200, JSON.stringify(createEmpty.body));
  const emptyId = createEmpty.body.customer.id;

  const delEmpty = await call(`/api/customers/${emptyId}`, admin, 'DELETE');
  assert.equal(delEmpty.status, 200, JSON.stringify(delEmpty.body));
  assert.equal(delEmpty.body.mode, 'DELETED', 'hareketi olmayan cari doğrudan silinir');
  const emptyAfter = storage.getState().customers.find(c => c.id === emptyId);
  assert.ok(emptyAfter?.deletedAt, 'deletedAt yazıldı');
  assert.equal((await call(`/api/customers/${emptyId}`, admin)).status, 404, 'silinen cari ana GET te 404');
  const listedA = await call('/api/customers?type=ALL', admin);
  assert.ok(!listedA.body.customers.some((c: any) => c.id === emptyId), 'silinen cari ana listede görünmez');

  // 2) Hareketi olan cari → devre dışı bırakılır, SİLİNMEZ
  const createUsed = await call('/api/customers', admin, 'POST', { title: 'Hareketli Cari A.Ş.', phone: '05550001133', type: 'CUSTOMER' });
  const usedId = createUsed.body.customer.id;
  storage.update(db => {
    db.currentTransactions.push({ id: 'ctx-cds-1', tenantId: A, companyId: A, customerId: usedId, customerCode: 'X', customerTitle: 'Hareketli Cari A.Ş.', documentNo: 'SAT-1', documentType: 'SALES_INVOICE', date: '2026-12-01', dueDate: '2026-12-31', debit: 500, credit: 0, balance: 500, description: 'test', userId: 'cds-admin', createdAt: now } as never);
  });
  const delUsed = await call('/api/customers/' + usedId, admin, 'DELETE');
  assert.equal(delUsed.status, 200, JSON.stringify(delUsed.body));
  assert.equal(delUsed.body.mode, 'DEACTIVATED', 'hareketi olan cari devre dışı bırakılır');
  const usedAfter = storage.getState().customers.find(c => c.id === usedId)!;
  assert.equal(usedAfter.deletedAt, undefined, 'hareketli cari SİLİNMEZ (deletedAt yok)');
  assert.equal(usedAfter.active, false, 'devre dışı');
  assert.equal(usedAfter.status, 'PASSIVE', 'pasif statüsü');
  assert.equal(usedAfter.balance, 500, 'bakiye/geçmiş korunur');
  assert.equal((await call(`/api/customers/${usedId}`, admin)).status, 200, 'pasif cari ana GET te arşiv olarak durur');

  // 3) v1 ucu da AYNI kural
  const v1Empty = await call('/api/v1/customers', admin, 'POST', { title: 'v1 Boş Cari', phone: '05550001144', type: 'CUSTOMER' });
  assert.ok(v1Empty.status === 200 || v1Empty.status === 201, JSON.stringify(v1Empty.body));
  const v1EmptyId = v1Empty.body.customer.id;
  const v1DelEmpty = await call(`/api/v1/customers/${v1EmptyId}`, admin, 'DELETE');
  assert.equal(v1DelEmpty.body.mode, 'DELETED');
  assert.ok(storage.getState().customers.find(c => c.id === v1EmptyId)?.deletedAt);

  const v1Used = await call('/api/v1/customers', admin, 'POST', { title: 'v1 Hareketli Cari', phone: '05550001155', type: 'CUSTOMER' });
  const v1UsedId = v1Used.body.customer.id;
  storage.update(db => {
    db.accountTransactions.push({ id: 'actx-cds-1', tenantId: A, customerId: v1UsedId, transactionType: 'INVOICE', documentType: 'SALES_INVOICE', date: '2026-12-01', description: 'test', debit: 100, credit: 0, createdAt: now } as never);
  });
  const v1DelUsed = await call(`/api/v1/customers/${v1UsedId}`, admin, 'DELETE');
  assert.equal(v1DelUsed.body.mode, 'DEACTIVATED');
  assert.equal(storage.getState().customers.find(c => c.id === v1UsedId)?.deletedAt, undefined);
  assert.equal(storage.getState().customers.find(c => c.id === v1UsedId)?.active, false);

  // 4) Tenant izolasyonu: B firması A carisini silemez
  const bTry = await call(`/api/customers/${usedId}`, beta, 'DELETE');
  assert.equal(bTry.status, 404, 'B, A carisini silemez (404)');

  // 5) Yetki: RAPOR rolü (customers.delete yok) 403
  const rTry = await call(`/api/customers/${usedId}`, rapor, 'DELETE');
  assert.equal(rTry.status, 403, 'customers.delete izni olmayan rol 403');

  // ── B. STOK KATEGORİ TOHUMLAMA ───────────────────────────────────────────
  // 7) Her firma kendi varsayılan kategorilerini görür
  const catsA = await call('/api/v1/product-categories', admin);
  assert.equal(catsA.status, 200, JSON.stringify(catsA.body));
  assert.ok(catsA.body.categories.length >= 4, `A firması varsayılan kategorileri görür (${catsA.body.categories.length})`);
  assert.ok(catsA.body.categories.every((c: any) => c.tenantId === A), 'A kategorileri A firmasına ait');
  const catsB = await call('/api/v1/product-categories', beta);
  assert.equal(catsB.status, 200);
  assert.ok(catsB.body.categories.length >= 4, `B firması da kendi varsayılan kategorilerini görür (${catsB.body.categories.length})`);
  assert.ok(catsB.body.categories.every((c: any) => c.tenantId === B), 'B kategorileri B firmasına ait');
  assert.ok(!catsB.body.categories.some((c: any) => c.id === catsA.body.categories[0].id), 'iki firmanın kategori kimlikleri çakışmaz');

  // 8) İlk ürün oluşturma sırasında kategori listesi DOLU ve kategori seçilebilir
  const catAId = catsA.body.categories[0].id;
  const prod = await call('/api/products', admin, 'POST', {
    name: 'İlk Kategorili Ürün', code: 'KAT-1', salePrice: 100, purchasePrice: 60, vatRate: 20,
    groupId: 'grp-cds', categoryId: catAId, warehouseId: 'wh-cds-a', initialStock: 0,
  });
  assert.equal(prod.status, 200, JSON.stringify(prod.body));
  assert.equal(prod.body.product.categoryId, catAId, 'ilk kayıtta kategori seçildi ve yazıldı');

  // 9) Başka firmanın kategorisi yazılamaz (IDOR)
  const catBId = catsB.body.categories[0].id;
  const prodBad = await call('/api/products', admin, 'POST', {
    name: 'Yabancı Kategorili', code: 'KAT-2', salePrice: 100, purchasePrice: 60, vatRate: 20,
    groupId: 'grp-cds', categoryId: catBId, warehouseId: 'wh-cds-a', initialStock: 0,
  });
  assert.equal(prodBad.status, 400, 'başka firmanın kategorisi reddedilir');

  console.info('Customer delete rule (no movement → delete, has movement → deactivate), legacy+v1, tenant/authz; category seed per tenant, first-product category, IDOR PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
