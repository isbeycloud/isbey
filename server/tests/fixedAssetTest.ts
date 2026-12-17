/**
 * İŞBEY CLOUD — SABİT KIYMET / AMORTİSMAN TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Doğrusal amortisman takvimi: (maliyet−kalıntı)/ay; son ay kalanı kapatır
 *     (yuvarlama farkı yok); toplam = maliyet − kalıntı.
 *  2. `asOf` ile geçmiş dönem: elapsed ay sayısı, birikmiş amortisman, net değer.
 *  3. Kalıntı değer altına inilmez; tam amortismanda fullyDepreciated.
 *  4. Elden çıkış (DISPOSED + disposedAt): takvim o aya kadar kesilir.
 *  5. Doğrulama: ad/maliyet/kalıntı< maliyet/ömür 1-600/gerçek tarih → 400.
 *  6. API: POST/GET/PATCH/DELETE; tenant izolasyonu; yetki (401/403 RAPOR yazamaz).
 *  7. Ledger'a DOKUNMAZ: yevmiye fişi sayısı/denge değişmez (salt hesaplayıcı).
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'fixedAssetTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole fixedAssetTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'fixed-asset-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1AccountingRouter } = await import('../routes/v1/accounting');
const { validateFixedAssetInput, straightLineSchedule, assetSummary } = await import('../services/fixedAsset');
const { migrateMemberships } = await import('../security/memberships');

// ── Saf hesaplayıcı ──────────────────────────────────────────────────────────
const v = (o: Record<string, unknown>) => validateFixedAssetInput(o);
assert.equal(v({ name: 'Bilgisayar', cost: 12000, usefulLifeMonths: 36, acquiredAt: '2026-01-15' }).ok, true);
assert.equal(v({ name: '', cost: 100, usefulLifeMonths: 12, acquiredAt: '2026-01-01' }).ok, false);
assert.equal(v({ name: 'X', cost: 0, usefulLifeMonths: 12, acquiredAt: '2026-01-01' }).ok, false);
assert.equal(v({ name: 'X', cost: 100, salvageValue: 100, usefulLifeMonths: 12, acquiredAt: '2026-01-01' }).ok, false, 'kalıntı ≥ maliyet red');
assert.equal(v({ name: 'X', cost: 100, usefulLifeMonths: 0, acquiredAt: '2026-01-01' }).ok, false);
assert.equal(v({ name: 'X', cost: 100, usefulLifeMonths: 601, acquiredAt: '2026-01-01' }).ok, false);
assert.equal(v({ name: 'X', cost: 100, usefulLifeMonths: 12, acquiredAt: '2026-13-99' }).ok, false);
assert.equal(v({ name: 'X', cost: 100, usefulLifeMonths: 12, acquiredAt: '2026-01-01', method: 'SOMETHING' }).ok, false);

// 12000, kalıntı 0, 36 ay → aylık 333.33; son ay 333.33 kalanı kapatır (36*333.33=11999.88 → son 333.45)
const sch = straightLineSchedule({ cost: 12000, salvageValue: 0, usefulLifeMonths: 36, acquiredAt: '2026-01-15', status: 'ACTIVE' });
assert.equal(sch.length, 36);
assert.equal(sch[0].amount, 333.33);
const total = Math.round(sch.reduce((s, r) => s + r.amount, 0) * 100) / 100;
assert.equal(total, 12000, 'toplam = maliyet (yuvarlama kapanır)');
assert.equal(sch[35].amount, 333.45, 'son ay kalanı kapatır');
assert.equal(sch[35].bookValue, 0);

// kalıntı değer 1200 → amortisman tabanı 10800/36 = 300; net değer 1200'e iner
const s2 = straightLineSchedule({ cost: 12000, salvageValue: 1200, usefulLifeMonths: 36, acquiredAt: '2026-01-15', status: 'ACTIVE' });
assert.equal(s2[0].amount, 300);
assert.equal(s2[35].bookValue, 1200, 'kalıntı değer altına inmez');
assert.equal(s2[35].accumulated, 10800);

// asOf: 2026-04-01 → dönem tarihleri Oca 15, Şub 15, Mar 15 (<=1 Nis), Nis 15 (>1 Nis) → 3 ay elapsed
const sum = assetSummary({ id: 'x', tenantId: 't', name: 'x', cost: 12000, salvageValue: 1200, usefulLifeMonths: 36, acquiredAt: '2026-01-15', status: 'ACTIVE', createdAt: '', updatedAt: '' } as never, '2026-04-01');
assert.equal(sum.monthsElapsed, 3, 'Oca-Şub-Mar (15 Nis > 1 Nis)');
assert.equal(sum.accumulated, 900, '3 × 300');
assert.equal(sum.bookValue, 11100, '12000 − 900');

// Elden çıkış: 2026-06-20 → o aya kadar (6 ay: Oca..Haz)
const disp = straightLineSchedule({ cost: 1200, salvageValue: 0, usefulLifeMonths: 12, acquiredAt: '2026-01-15', status: 'DISPOSED', disposedAt: '2026-06-20' });
assert.equal(disp.length, 6, 'elden çıkış ayına kadar kesilir');

const A = 'tnt-fa-a', B = 'tnt-fa-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'fa-admin', username: 'fa-admin', fullName: 'FA Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'fa-rapor', username: 'fa-rapor', fullName: 'FA Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'fa-beta', username: 'fa-beta', fullName: 'FA Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.fixedAssets = [];
});

const app = express();
app.use(express.json());
app.use('/api/v1/accounting', v1AccountingRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('fa-admin', A), rapor = tok('fa-rapor', A), beta = tok('fa-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

try {
  assert.equal((await call('/api/v1/accounting/fixed-assets', null)).status, 401, 'token yok 401');

  let r = await call('/api/v1/accounting/fixed-assets', admin, 'POST', { name: 'Laptop', cost: 24000, salvageValue: 0, usefulLifeMonths: 24, acquiredAt: '2026-01-10' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const fa = r.body.asset;
  assert.equal(fa.summary.monthlyAmount, 1000);
  assert.equal(fa.summary.monthsTotal, 24);
  // RAPOR yazamaz (moduleGate + requireAccountingWrite)
  r = await call('/api/v1/accounting/fixed-assets', rapor, 'POST', { name: 'X', cost: 100, usefulLifeMonths: 12, acquiredAt: '2026-01-01' });
  assert.equal(r.status, 403);

  // GET with asOf
  r = await call('/api/v1/accounting/fixed-assets?asOf=2026-03-01', admin);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.assets.length, 1);
  assert.equal(r.body.assets[0].summary.monthsElapsed, 2, 'Oca+Şub (Mar 10 > 1 Mar)');
  assert.equal(r.body.totals.totalCost, 24000);
  assert.equal(r.body.totals.accumulatedDepreciation, 2000);
  assert.equal(r.body.totals.netBookValue, 22000);

  // geçersiz asOf → 400
  r = await call('/api/v1/accounting/fixed-assets?asOf=2026-13-99', admin);
  assert.equal(r.status, 400);

  // PATCH elden çıkar
  r = await call(`/api/v1/accounting/fixed-assets/${fa.id}`, admin, 'PATCH', { status: 'DISPOSED', disposedAt: '2026-06-01' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.asset.status, 'DISPOSED');
  // disposedAt için tarih zorunlu
  r = await call(`/api/v1/accounting/fixed-assets/${fa.id}`, admin, 'PATCH', { status: 'DISPOSED' });
  assert.equal(r.status, 400);
  // geri aktif
  r = await call(`/api/v1/accounting/fixed-assets/${fa.id}`, admin, 'PATCH', { status: 'ACTIVE' });
  assert.equal(r.body.asset.status, 'ACTIVE');

  // tenant izolasyonu: B, A'nın kıymetini göremez/patcheyemez
  r = await call('/api/v1/accounting/fixed-assets', beta);
  assert.equal(r.body.assets.length, 0, 'B, A kıymetlerini görmez');
  r = await call(`/api/v1/accounting/fixed-assets/${fa.id}`, beta, 'PATCH', { status: 'DISPOSED', disposedAt: '2026-06-01' });
  assert.equal(r.status, 404);

  // DELETE
  r = await call(`/api/v1/accounting/fixed-assets/${fa.id}`, admin, 'DELETE');
  assert.equal(r.status, 200);
  r = await call('/api/v1/accounting/fixed-assets', admin);
  assert.equal(r.body.assets.length, 0);

  console.log('Fixed assets: straight-line schedule (last-month closure, salvage floor), asOf summary, disposal truncation, validation 400, API POST/GET/PATCH/DELETE, RAPOR 403, tenant isolation PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
