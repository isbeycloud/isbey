/**
 * İŞBEY CLOUD — REÇETE / ÜRÜN AĞACI (BOM) TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Girdi doğrulama: ürün zorunlu, en az bir bileşen, miktar > 0, aynı
 *     bileşen iki kez olamaz, ürün kendi bileşeni olamaz, yabancı ürün reddi.
 *  2. Patlatma (explode): bileşen ihtiyacı = miktar × üretim miktarı; fire
 *     oranı varsa × (1 + fire/100). Aynı bileşen iki yoldan gelirse TOPLANIR.
 *  3. Çok seviyeli: mamul → yarı mamul → hammadde; ara mamul `intermediates`.
 *  4. DÖNGÜ (A→B→A) hem PUT'ta (wouldCreateCycle) hem patlatmada reddedilir.
 *  5. Reçetesiz ürün: hata değil, boş satır + warning.
 *  6. HTTP: auth 401; RAPOR `products.view` ile okur, yazamaz (404/403);
 *     tenant izolasyonu (B, A'nın reçetesini göremez/patlatamaz).
 *  7. YALNIZ HESAPLAYICI: reçete kaydetmek/patlatmak stok hareketi, ürün
 *     stoğu, fatura veya muhasebe kaydı ÜRETMEZ.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'recipeTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole recipeTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'recipe-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { validateRecipeInput, explodeRecipe, wouldCreateCycle } = await import('../services/recipe');
const { v1RecipesRouter } = await import('../routes/v1/recipes');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-rcp-a', B = 'tnt-rcp-b';
const now = new Date().toISOString();

storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'rcp-admin', username: 'rcp-admin', fullName: 'RCP Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'rcp-rapor', username: 'rcp-rapor', fullName: 'RCP Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'rcp-beta', username: 'rcp-beta', fullName: 'RCP Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.products = [
    { id: 'p-mamul', tenantId: A, code: 'MAM', name: 'Masa', unit: 'Adet', barcode: '1', purchasePrice: 0, salePrice: 1000, vatRate: 20, currentStock: 5, criticalStock: 1, warehouseId: 'wh-a', active: true, createdAt: now, updatedAt: now } as never,
    { id: 'p-yari', tenantId: A, code: 'YAR', name: 'Masa Tablası', unit: 'Adet', barcode: '2', purchasePrice: 0, salePrice: 0, vatRate: 20, currentStock: 5, criticalStock: 1, warehouseId: 'wh-a', active: true, createdAt: now, updatedAt: now } as never,
    { id: 'p-ahsap', tenantId: A, code: 'AHS', name: 'Ahşap', unit: 'M2', barcode: '3', purchasePrice: 10, salePrice: 0, vatRate: 20, currentStock: 5, criticalStock: 1, warehouseId: 'wh-a', active: true, createdAt: now, updatedAt: now } as never,
    { id: 'p-vida', tenantId: A, code: 'VID', name: 'Vida', unit: 'Adet', barcode: '4', purchasePrice: 1, salePrice: 0, vatRate: 20, currentStock: 5, criticalStock: 1, warehouseId: 'wh-a', active: true, createdAt: now, updatedAt: now } as never,
    { id: 'p-rcpsiz', tenantId: A, code: 'RCP', name: 'Reçetesiz', unit: 'Adet', barcode: '5', purchasePrice: 1, salePrice: 10, vatRate: 20, currentStock: 1, criticalStock: 1, warehouseId: 'wh-a', active: true, createdAt: now, updatedAt: now } as never,
    { id: 'p-b', tenantId: B, code: 'PB', name: 'B Ürünü', unit: 'Adet', barcode: '6', purchasePrice: 1, salePrice: 10, vatRate: 20, currentStock: 1, criticalStock: 1, warehouseId: 'wh-b', active: true, createdAt: now, updatedAt: now } as never,
  ];
  db.productRecipes = [];
  db.stockMovements = [];
  db.invoices = [];
});

// ── 1. Saf doğrulama ────────────────────────────────────────────────────────
const prods = storage.getState().products;
assert.equal(validateRecipeInput({ productId: 'p-mamul', lines: [] }, prods, A).ok, false, 'boş satır red');
assert.equal(validateRecipeInput({ productId: 'p-mamul', lines: [{ componentId: 'p-ahsap', quantity: 0 }] }, prods, A).ok, false, 'miktar 0 red');
assert.equal(validateRecipeInput({ productId: 'p-mamul', lines: [{ componentId: 'p-mamul', quantity: 1 }] }, prods, A).ok, false, 'kendi bileşeni red');
assert.equal(validateRecipeInput({ productId: 'p-mamul', lines: [{ componentId: 'p-ahsap', quantity: 1 }, { componentId: 'p-ahsap', quantity: 2 }] }, prods, A).ok, false, 'aynı bileşen iki kez red');
assert.equal(validateRecipeInput({ productId: 'p-mamul', lines: [{ componentId: 'p-b', quantity: 1 }] }, prods, A).ok, false, 'yabancı firma bileşeni red');
assert.equal(validateRecipeInput({ productId: 'p-mamul', lines: [{ componentId: 'p-ahsap', quantity: 2, scrapRate: 150 }] }, prods, A).ok, false, 'fire > 100 red');
const okV = validateRecipeInput({ productId: 'p-mamul', lines: [{ componentId: 'p-ahsap', quantity: 2 }] }, prods, A);
assert.equal(okV.ok, true);
assert.equal(okV.normalized!.lines[0].quantity, 2);

// ── 2-3-4-5. Patlatma senaryoları (saf) ─────────────────────────────────────
const dbWithRecipes = (recipes: unknown[]) => ({ products: storage.getState().products, productRecipes: recipes }) as never;
const recipe = (productId: string, lines: Array<[string, number, number?]>, tenantId = A) => ({
  id: `r-${productId}`, tenantId, productId, active: true,
  lines: lines.map(([componentId, quantity, scrapRate]) => ({ componentId, quantity, ...(scrapRate ? { scrapRate } : {}) })),
  createdAt: now, updatedAt: now,
});
// Masa = 1×Masa Tablası + 4×Vida ; Masa Tablası = 0.5 M2 Ahşap (fire %10) + 2 Vida (ara mamul üzerinden gelen Vida = 1×2)
const two = dbWithRecipes([
  recipe('p-mamul', [['p-yari', 1], ['p-vida', 4]]),
  recipe('p-yari', [['p-ahsap', 0.5, 10], ['p-vida', 2]]),
]);
let ex = explodeRecipe(two, A, 'p-mamul', 10);
// Vida: doğrudan 4×10=40 + ara mamulden 2×10=20 → 60 (TOPLANIR)
const vida = ex.lines.find(l => l.componentId === 'p-vida')!;
assert.equal(vida.quantity, 60, 'aynı bileşen iki yoldan toplanır');
const ahsap = ex.lines.find(l => l.componentId === 'p-ahsap')!;
assert.equal(ahsap.quantity, 5.5, '0.5 × 10 × 1.10 (fire %10) = 5.5');
assert.equal(ex.intermediates.length, 1, 'bir ara mamul');
assert.equal(ex.intermediates[0].productId, 'p-yari');
assert.equal(ex.intermediates[0].quantity, 10);
assert.equal(ex.lines.every(l => l.leaf), true);

// döngü: A→B→A
const cyc = dbWithRecipes([recipe('p-mamul', [['p-yari', 1]]), recipe('p-yari', [['p-mamul', 1]])]);
assert.equal(wouldCreateCycle(cyc, A, 'p-yari', ['p-mamul']), true, 'döngü önceden yakalanır');
assert.throws(() => explodeRecipe(cyc, A, 'p-mamul', 1), /döngü/i, 'patlatma döngüde reddedilir');
assert.equal(wouldCreateCycle(two, A, 'p-mamul', ['p-yari', 'p-vida']), false, 'döngüsüz grafik');

// reçetesiz ürün
ex = explodeRecipe(two, A, 'p-rcpsiz', 3);
assert.equal(ex.lines.length, 0);
assert.ok(ex.warning, 'reçetesiz uyarısı');
assert.throws(() => explodeRecipe(two, A, 'p-mamul', 0), /miktar/i);
assert.throws(() => explodeRecipe(two, A, 'p-yok', 1), /bulunamadı/i);

// tenant izolasyonu (saf): B, A'nın ürününü/reçetesini göremez → ürün bulunamaz
assert.throws(() => explodeRecipe(two, B, 'p-mamul', 1), /Ürün bulunamadı/i, 'B, A ürününü patlatamaz');

// ── 6-7. HTTP: CRUD + authz + izolasyon + yalnız hesaplayıcı ────────────────
const app = express();
app.use(express.json());
app.use('/api/v1/recipes', v1RecipesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('rcp-admin', A), rapor = tok('rcp-rapor', A), beta = tok('rcp-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};
try {
  const snapshot = () => JSON.stringify({ sm: storage.getState().stockMovements.length, inv: storage.getState().invoices.length,
    stock: storage.getState().products.map(p => [p.id, p.currentStock]) });
  const before = snapshot();

  let r = await call('/api/v1/recipes', null);
  assert.equal(r.status, 401, 'token yok → 401');

  r = await call('/api/v1/recipes/p-mamul', admin, 'PUT', {
    lines: [{ componentId: 'p-yari', quantity: 1 }, { componentId: 'p-vida', quantity: 4 }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call('/api/v1/recipes/p-yari', admin, 'PUT', { lines: [{ componentId: 'p-ahsap', quantity: 0.5, scrapRate: 10 }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  r = await call('/api/v1/recipes', admin);
  assert.equal(r.status, 200); assert.equal(r.body.recipes.length, 2);
  r = await call('/api/v1/recipes/p-mamul', admin);
  assert.equal(r.status, 200); assert.equal(r.body.recipe.lines.length, 2);
  assert.ok(r.body.recipe.lines[0].componentName, 'bileşen adı döner');

  r = await call('/api/v1/recipes/p-mamul/explode?quantity=10', admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.lines.find((l: any) => l.componentId === 'p-vida').quantity, 40);
  assert.equal(r.body.lines.find((l: any) => l.componentId === 'p-ahsap').quantity, 5.5);
  r = await call('/api/v1/recipes/p-mamul/explode?quantity=-1', admin);
  assert.equal(r.status, 400, 'geçersiz miktar 400');

  // Döngü PUT'ta reddedilir
  r = await call('/api/v1/recipes/p-yari', admin, 'PUT', { lines: [{ componentId: 'p-mamul', quantity: 1 }] });
  assert.equal(r.status, 400, 'döngü 400');

  // RAPOR okur, yazamaz
  r = await call('/api/v1/recipes/p-mamul', rapor);
  assert.equal(r.status, 200, 'RAPOR okur (products.view)');
  r = await call('/api/v1/recipes/p-mamul', rapor, 'PUT', { lines: [{ componentId: 'p-vida', quantity: 1 }] });
  assert.equal(r.status, 403, 'RAPOR yazamaz');

  // Tenant izolasyonu: B, A'nın reçetesini göremez
  r = await call('/api/v1/recipes', beta);
  assert.equal(r.body.recipes.length, 0, 'B listesi boş');
  r = await call('/api/v1/recipes/p-mamul', beta);
  assert.equal(r.status, 404, 'B, A ürününü göremez');
  r = await call('/api/v1/recipes/p-mamul/explode?quantity=1', beta);
  assert.equal(r.status, 404, 'B patlatamaz');

  // Silme
  r = await call('/api/v1/recipes/p-yari', admin, 'DELETE');
  assert.equal(r.status, 200);
  r = await call('/api/v1/recipes/p-yari', admin, 'DELETE');
  assert.equal(r.status, 404, 'ikinci silme 404');

  // YALNIZ HESAPLAYICI: reçete + patlatma hiçbir stok/fatura kaydı üretmedi
  assert.equal(snapshot(), before, 'stok hareketi/fatura/ürün stoğu DEĞİŞMEDİ');

  console.log('Recipe (BOM): validation, multi-level explode with scrap and aggregation, cycle guard, no-recipe warning, HTTP CRUD authz, tenant isolation, calculator-only PASS.');
} finally {
  await new Promise<void>(r => server.close(() => r()));
}
