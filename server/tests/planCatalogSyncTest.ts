/**
 * İŞBEY CLOUD — PLAN KATALOĞU EŞİTLEME (D1, 2026-12-23)
 * ===========================================================================
 * Kullanıcı kararı: "Planları eşitle, `subscriptionPlans` ana kaynak olsun."
 *
 * Ölçülen değişmezler:
 *  1. `derivePlanCatalog`: subscriptionPlans → PlanCatalogItem; alan eşlemesi
 *     (slug→code, yearlyPrice→annualPrice, maxCompanies→maxBranches/maxWarehouses,
 *     activeModules→includedServices, isPopular) ve displayOrder sırası.
 *  2. `syncPlanCatalogInDraft`: subscriptionPlans DOLUYSA `db.plans` tamamen
 *     türetilmiş katalogla DEĞİŞİR (eski farklı `plans` kopyası gider → tek
 *     doğru fiyat/limit). subscriptionPlans BOŞSA dokunmaz (eski DB korunur).
 *  3. `GET /api/admin/services/plans` kanonik katalogu döndürür (fiyatlar
 *     subscriptionPlans fiyatlarıdır — plans'taki eski 950 TL değil).
 *  4. `POST /api/admin/services/plans` (SUPER_ADMIN) hem `subscriptionPlans`i
 *     hem `plans` görünümünü güncelle; iki koleksiyon AYRIŞMAZ.
 *  5. `upsertSubscriptionPlanFromCatalog`: yeni kod → SubscriptionPlan açar
 *     (slug büyük harf, varsayılanlar); mevcut → günceller; id'ye göre de bulur.
 *  6. Şirket açılışı (`derivePlanCatalog(draft.subscriptionPlans)`) kanonik
 *     kaynaktan servisleri alır (companies.ts aynı fonksiyonu kullanır).
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import bcrypt from 'bcryptjs';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'planCatalogSyncTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/planCatalogSyncTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'plan-catalog-sync-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { derivePlanCatalog, syncPlanCatalogInDraft, upsertSubscriptionPlanFromCatalog } = await import('../services/planCatalogSync');
const { servicesRouter } = await import('../routes/services');
const { generateToken } = await import('../routes/auth');

// ── 1. Saf türetme ───────────────────────────────────────────────────────────
const src = [
  { id: 'p-pro', slug: 'PRO', name: 'Pro', description: 'Pro paket', monthlyPrice: 2450, yearlyPrice: 24500,
    currency: 'TRY', trialDays: 14, status: 'ACTIVE', displayOrder: 2, maxUsers: 10, maxCompanies: 3,
    maxProducts: 1000, maxCustomers: 500, maxInvoicesPerMonth: 5000, includedCredits: 0, storageLimitMb: 5120,
    activeModules: ['CARI', 'STOK'], createdAt: 'x', updatedAt: 'x' },
  { id: 'p-starter', slug: 'STARTER', name: 'Starter', description: 'Başlangıç', monthlyPrice: 390, yearlyPrice: 3744,
    currency: 'TRY', trialDays: 14, status: 'ACTIVE', displayOrder: 1, maxUsers: 2, maxCompanies: 1,
    maxProducts: 500, maxCustomers: 250, maxInvoicesPerMonth: 100, includedCredits: 100, storageLimitMb: 1024,
    activeModules: ['CARI', 'FATURA'], isPopular: true, createdAt: 'x', updatedAt: 'x' },
] as any;
const derived = derivePlanCatalog(src);
assert.equal(derived.length, 2);
assert.deepEqual(derived.map(d => d.code), ['STARTER', 'PRO'], 'displayOrder sıralaması');
assert.equal(derived[0].id, 'p-starter');
assert.equal(derived[0].monthlyPrice, 390, 'kanonik fiyat (eski 950 değil)');
assert.equal(derived[0].annualPrice, 3744, 'yearlyPrice → annualPrice');
assert.equal(derived[0].maxUsers, 2);
assert.equal(derived[0].maxBranches, 1, 'maxCompanies → maxBranches');
assert.equal(derived[0].maxWarehouses, 1, 'maxCompanies → maxWarehouses');
assert.equal(derived[0].maxInvoicesPerMonth, 100);
assert.equal(derived[0].storageLimitMb, 1024);
assert.deepEqual(derived[0].includedServices, ['CARI', 'FATURA'], 'activeModules → includedServices');
assert.equal(derived[0].isPopular, true);
assert.equal(derived[1].isPopular, undefined);

// ── 2. syncPlanCatalogInDraft ────────────────────────────────────────────────
const draft: any = {
  subscriptionPlans: src,
  plans: [{ id: 'old-starter', code: 'STARTER', name: 'Eski', monthlyPrice: 950, includedServices: ['ESKI'] }],
};
assert.equal(syncPlanCatalogInDraft(draft), true);
assert.equal(draft.plans.length, 2, 'plans kanonikten TÜRETİLDİ (eski tek kayıt gitti)');
assert.equal(draft.plans[0].monthlyPrice, 390, 'eski 950 TL kopyası kalmadı');
assert.deepEqual(draft.plans[0].includedServices, ['CARI', 'FATURA']);

const empty: any = { subscriptionPlans: [], plans: [{ id: 'x', code: 'STARTER', monthlyPrice: 1 }] };
assert.equal(syncPlanCatalogInDraft(empty), false, 'kanonik boşsa dokunulmaz');
assert.equal(empty.plans[0].monthlyPrice, 1, 'eski DB korunur');

// ── 5. upsertSubscriptionPlanFromCatalog ────────────────────────────────────
const up: any = { subscriptionPlans: structuredClone(src) };
const updated = upsertSubscriptionPlanFromCatalog(up, { id: 'p-pro', name: 'Pro Yeni', monthlyPrice: 2600, includedServices: ['CARI'] });
assert.equal(updated.name, 'Pro Yeni'); assert.equal(updated.monthlyPrice, 2600);
assert.deepEqual(updated.activeModules, ['CARI']);
const created = upsertSubscriptionPlanFromCatalog(up, { code: 'kurumsal', name: 'Kurumsal', monthlyPrice: 6900, maxUsers: 50 });
assert.equal(created.slug, 'KURUMSAL', 'slug büyük harf');
assert.equal(created.status, 'ACTIVE');
assert.equal(created.currency, 'TRY');
assert.equal(up.subscriptionPlans.length, 3, 'yeni kanonik plan açıldı');

// ── 3–4. HTTP uçları ─────────────────────────────────────────────────────────
const T = 'tnt-plan-sync';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [{ ...db.tenants[0], id: T, name: 'Plan Sync', status: 'ACTIVE' }] as never;
  db.users = [
    { id: 'ps-admin', username: 'ps-admin', fullName: 'PS Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: T, allowedCompanyIds: [T], passwordHash: bcrypt.hashSync('TestPassword123!', 4), createdAt: now },
    { id: 'ps-muh', username: 'ps-muh', fullName: 'PS Muhasebe', email: 'm@x.test', role: 'MUHASEBE', active: true, companyId: T, allowedCompanyIds: [T], passwordHash: bcrypt.hashSync('TestPassword123!', 4), createdAt: now },
  ] as never;
  db.tenantUsers = [];
  db.subscriptionPlans = structuredClone(src) as never;
  db.plans = [{ id: 'stale', code: 'STARTER', name: 'Eski', description: '', monthlyPrice: 950, annualPrice: 9500, maxUsers: 2, maxBranches: 1, maxWarehouses: 1, maxInvoicesPerMonth: 500, storageLimitMb: 1024, includedServices: ['ESKI'] }] as never;
});

const tokenAdmin = generateToken(storage.getState().users[0] as any, T);
const tokenMuh = generateToken(storage.getState().users[1] as any, T);
const app = express();
app.use(express.json());
app.use('/api/admin/services', servicesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const call = async (method: string, url: string, token: string, body?: unknown) => {
  const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};

try {
  const get = await call('GET', '/api/admin/services/plans', tokenAdmin);
  assert.equal(get.status, 200);
  assert.equal(get.body.plans.length, 2, 'GET plans kanonikten türetildi (eski stale kayıt değil)');
  assert.equal(get.body.plans.find((p: any) => p.code === 'STARTER').monthlyPrice, 390, 'GET plans kanonik 390 TL döndürür');
  assert.deepEqual(get.body.plans.find((p: any) => p.code === 'STARTER').includedServices, ['CARI', 'FATURA']);

  const post = await call('POST', '/api/admin/services/plans', tokenAdmin, { id: 'p-starter', code: 'STARTER', name: 'Starter Yeni', monthlyPrice: 420, includedServices: ['CARI', 'STOK', 'FATURA'] });
  assert.equal(post.status, 200, JSON.stringify(post.body));
  const canonical = storage.getState().subscriptionPlans!.find(p => p.id === 'p-starter')!;
  assert.equal(canonical.monthlyPrice, 420, 'POST kanonik subscriptionPlans güncelledi');
  assert.deepEqual(canonical.activeModules, ['CARI', 'STOK', 'FATURA']);
  const mirror = storage.getState().plans!.find(p => p.id === 'p-starter')!;
  assert.equal(mirror.monthlyPrice, 420, 'POST sonrası plans görünümü eşitlendi');
  assert.deepEqual(mirror.includedServices, ['CARI', 'STOK', 'FATURA']);

  const postNew = await call('POST', '/api/admin/services/plans', tokenAdmin, { code: 'KURUMSAL', name: 'Kurumsal', monthlyPrice: 6900, maxUsers: 50, includedServices: ['CARI', 'BANKA'] });
  assert.equal(postNew.status, 200, JSON.stringify(postNew.body));
  assert.ok(storage.getState().subscriptionPlans!.some(p => p.slug === 'KURUMSAL' && p.monthlyPrice === 6900), 'yeni plan kanonik koleksiyonda açıldı');
  assert.ok(storage.getState().plans!.some(p => p.code === 'KURUMSAL' && p.monthlyPrice === 6900), 'yeni plan görünümde de var');

  const forbidden = await call('POST', '/api/admin/services/plans', tokenMuh, { code: 'X', name: 'X' });
  assert.equal(forbidden.status, 403, 'MUHASEBE plan yazamaz');

  // 6. Şirket açılışı aynı türetmeyi kullanır (kod referansı kanıtı)
  const companiesSrc = fs.readFileSync(path.resolve('server/routes/companies.ts'), 'utf8');
  assert.match(companiesSrc, /derivePlanCatalog\(draft\.subscriptionPlans\)/, 'companies.ts kanonik kaynaktan türetiyor');

  console.info('Plan catalog sync: derive, syncPlanCatalogInDraft, GET/POST admin plans canonical, RBAC PASS.');
} finally {
  await new Promise<void>(r => server.close(() => r()));
}
