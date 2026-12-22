/**
 * İŞBEY CLOUD — ÜRÜN SINIFLANDIRMA TESTİ (2026-12-16 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Kategori CRUD: ekle, aynı ad/kod → 409, alt kategori (parentId), hiyerarşi
 *     döngüsü reddi (kendi altına taşınamaz), pasifleştirme, ürün sayısı.
 *  2. Grup CRUD: ekle, aynı ad → 409, ad değişince ürünlerdeki groupName kopyası güncellenir.
 *  3. Tenant izolasyonu: B firması A'nın kategorisini göremez/düzenleyemez (404).
 *  4. Yetki: auth yok → 401; RAPOR rolü (products.view var, create yok) yazamaz → 403.
 *  5. Ürün oluşturma marka/model/SKU + trackSerial/trackLot kabul eder (legacy POST).
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'productTaxonomyTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole productTaxonomyTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'taxonomy-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1ProductCategoriesRouter, v1ProductGroupsRouter } = await import('../routes/v1/productTaxonomy');
const { productsRouter } = await import('../routes/products');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-tax-a', B = 'tnt-tax-b';
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'tax-admin', username: 'tax-admin', fullName: 'Tax Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: '2026-01-01' },
    { id: 'tax-rapor', username: 'tax-rapor', fullName: 'Tax Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: '2026-01-01' },
    { id: 'tax-beta', username: 'tax-beta', fullName: 'Tax Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: '2026-01-01' },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.productCategories = [];
  db.productGroups = [];
  db.products = [];
  db.warehouses = [{ id: 'wh-tax-a', tenantId: A, name: 'Merkez A', code: 'WHA', isDefault: true } as never, { id: 'wh-tax-b', tenantId: B, name: 'Merkez B', code: 'WHB', isDefault: true } as never];
  db.productBarcodes = [];
  db.stockMovements = [];
  db.sequences = {};
});

const app = express();
app.use(express.json());
app.use('/api/v1/product-categories', v1ProductCategoriesRouter);
app.use('/api/v1/product-groups', v1ProductGroupsRouter);
app.use('/api/products', productsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('tax-admin', A), rapor = tok('tax-rapor', A), beta = tok('tax-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, body: j };
};

try {
  // 4. Yetki
  assert.equal((await call('/api/v1/product-categories', null)).status, 401, 'token yok → 401');
  assert.equal((await call('/api/v1/product-categories', rapor, 'POST', { name: 'X' })).status, 403, 'RAPOR rolü yazamaz');

  // 1. Kategori CRUD
  let r = await call('/api/v1/product-categories', admin, 'POST', { name: 'Elektronik', code: 'ELK' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const catElk = r.body.category;
  assert.equal(catElk.code, 'ELK'); assert.equal(catElk.status, 'ACTIVE'); assert.equal(catElk.tenantId, A);
  r = await call('/api/v1/product-categories', admin, 'POST', { name: 'elektronik' });
  assert.equal(r.status, 409, 'aynı ad (Türkçe büyük/küçük harf) → 409');
  r = await call('/api/v1/product-categories', admin, 'POST', { name: 'Bilgisayar', code: 'elk' });
  assert.equal(r.status, 409, 'aynı kod → 409');
  r = await call('/api/v1/product-categories', admin, 'POST', { name: 'Bilgisayar', code: 'BIL', parentId: catElk.id });
  assert.equal(r.status, 201);
  const catPc = r.body.category;
  assert.equal(catPc.parentId, catElk.id);
  r = await call('/api/v1/product-categories', admin, 'POST', { name: 'Kök Dışı', parentId: 'yok-boyle-kategori' });
  assert.equal(r.status, 404, 'olmayan üst kategori → 404');
  r = await call('/api/v1/product-categories', admin, 'POST', { name: 'Yanlış Kod!', code: 'boşluk var' });
  assert.equal(r.status, 400, 'geçersiz kod → 400');
  // döngü: Elektronik'in üstünü kendi alt kategorisi (Bilgisayar) yapamaz
  r = await call(`/api/v1/product-categories/${catElk.id}`, admin, 'PUT', { parentId: catPc.id });
  assert.equal(r.status, 400, 'hiyerarşi döngüsü reddedilir');
  r = await call(`/api/v1/product-categories/${catElk.id}`, admin, 'PUT', { parentId: catElk.id });
  assert.equal(r.status, 400, 'kendi üstü olamaz');
  // ad güncelle + pasifleştir
  r = await call(`/api/v1/product-categories/${catPc.id}`, admin, 'PUT', { name: 'Dizüstü Bilgisayar' });
  assert.equal(r.status, 200); assert.equal(r.body.category.name, 'Dizüstü Bilgisayar');
  r = await call(`/api/v1/product-categories/${catPc.id}`, admin, 'PUT', { status: 'PASSIVE' });
  assert.equal(r.status, 200); assert.equal(r.body.category.status, 'PASSIVE');

  // 2. Grup CRUD + groupName kopyası
  r = await call('/api/v1/product-groups', admin, 'POST', { name: 'Bilgisayarlar', code: 'BILG' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const grp = r.body.group;
  r = await call('/api/v1/product-groups', admin, 'POST', { name: 'bilgisayarlar' });
  assert.equal(r.status, 409);

  // Ürün ekle (legacy POST): marka/model/SKU/trackSerial/trackLot + grup + kategori
  r = await call('/api/products', admin, 'POST', { name: 'Laptop X1', code: 'LX1', salePrice: 50000, purchasePrice: 40000, groupId: grp.id, categoryId: catPc.id, brand: 'Think', model: 'X1', sku: 'TH-X1', trackSerial: true, trackLot: true, warehouseId: 'wh-tax-a', vatRate: 20 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const prod = r.body.product;
  assert.equal(prod.brand, 'Think'); assert.equal(prod.model, 'X1'); assert.equal(prod.sku, 'TH-X1');
  assert.equal(prod.trackSerial, true); assert.equal(prod.trackLot, true);
  assert.equal(prod.categoryId, catPc.id);
  assert.equal(prod.groupId, grp.id);
  // Grup adı değişince ürün groupName kopyası güncellenir
  r = await call(`/api/v1/product-groups/${grp.id}`, admin, 'PUT', { name: 'Dizüstüler' });
  assert.equal(r.status, 200);
  assert.equal(storage.getState().products.find(p => p.id === prod.id)!.groupName, 'Dizüstüler');
  // Kategori listesinde ürün sayısı
  r = await call('/api/v1/product-categories', admin);
  assert.equal(r.status, 200);
  const listed = r.body.categories.find((c: { id: string }) => c.id === catPc.id);
  assert.equal(listed.productCount, 1, 'kategoride 1 ürün');
  assert.equal(listed.status, 'PASSIVE');

  // 3. Tenant izolasyonu
  r = await call('/api/v1/product-categories', beta);
  // 2026-12-22: Firma bazlı tohumlama — B kendi varsayılan kategorilerini görür
  // (ilk kayıtta kategori seçilebilsin), ama A'nın kategorilerini GÖRMEZ.
  assert.ok(r.body.categories.length > 0 && r.body.categories.every((c: any) => c.tenantId === B), 'B kendi kategorilerini görür');
  assert.ok(!r.body.categories.some((c: any) => c.id === catElk.id || c.id === catPc.id), 'B, A kategorilerini göremez');
  r = await call(`/api/v1/product-categories/${catElk.id}`, beta, 'PUT', { name: 'Hack' });
  assert.equal(r.status, 404, 'B, A kategorisini düzenleyemez');
  r = await call('/api/v1/product-groups', beta);
  assert.equal(r.body.groups.length, 0, 'B, A gruplarını göremez');
  r = await call('/api/v1/product-groups', beta, 'POST', { name: 'B Grubu' });
  assert.equal(r.status, 201);
  assert.ok(storage.getState().productGroups.some(g => g.name === 'B Grubu' && g.tenantId === B));
  r = await call('/api/v1/product-groups', admin);
  assert.ok(!r.body.groups.some((g: { name: string }) => g.name === 'B Grubu'), 'A, B grubunu görmez');

  console.log('Product taxonomy: category/group CRUD, hierarchy cycle guard, product counts, groupName sync, brand/model/SKU/track flags, tenant isolation and HTTP authz PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
