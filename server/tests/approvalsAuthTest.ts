/**
 * İŞBEY CLOUD — ONAY MERKEZİ YETKİ TESTİ (2026-12-17 — güvenlik sıkılaştırma)
 * ============================================================================
 * Eski hâl: `/api/v1/approvals` uçlarında yalnız defaultDeny (oturum) vardı.
 * Herhangi bir oturumlu kullanıcı onay talebi açıp kendi talebine APPROVE
 * verebiliyordu. Artık yazma uçları `cash.create` izni ister.
 *
 * Ölçülen değişmezler:
 *  1. Token yok → 401.
 *  2. RAPOR rolü (cash.create yok) yazamaz → 403; okuyabilir.
 *  3. cash.create olan kullanıcı talep oluşturur ve karar verir (200).
 *  4. Tenant izolasyonu: B firması A talebini göremez.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'approvalsAuthTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole approvalsAuthTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'approvals-auth-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { default: v1ApprovalsRouter } = await import('../routes/v1/approvals');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-app-a', B = 'tnt-app-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'ap-admin', username: 'ap-admin', fullName: 'AP Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'ap-kasa', username: 'ap-kasa', fullName: 'AP Kasa', email: 'k@x.test', role: 'KASA', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'ap-rapor', username: 'ap-rapor', fullName: 'AP Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'ap-beta', username: 'ap-beta', fullName: 'AP Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.approvalRequests = [];
  db.approvalRules = [];
});

// Üretimde `defaultDeny` (securityGate.ts) '/' altındaki tüm /api/* isteklerini
// requireAuth'a sokar. Testte bu sarmalayıcıyı aynen uygularız.
const { requireAuth } = await import('../middleware/authGuards');
const app = express();
app.use(express.json());
app.use('/api/v1/approvals', requireAuth, v1ApprovalsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('ap-admin', A), kasa = tok('ap-kasa', A), rapor = tok('ap-rapor', A), beta = tok('ap-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

const sample = { entityType: 'EXPENSE', documentNo: 'GID-1', title: 'Test onay', amount: 1000, currency: 'TRY' };

try {
  assert.equal((await call('/api/v1/approvals/requests', null)).status, 401, 'token yok 401');

  // RAPOR (cash.create yok) yazamaz
  let r = await call('/api/v1/approvals/requests', rapor, 'POST', sample);
  assert.equal(r.status, 403, 'RAPOR talep açamaz');
  r = await call('/api/v1/approvals/requests/any-id/decision', rapor, 'POST', { decision: 'APPROVE' });
  assert.equal(r.status, 403, 'RAPOR karar veremez');
  // RAPOR okuyabilir (defaultDeny + route read açık)
  r = await call('/api/v1/approvals/requests', rapor);
  assert.equal(r.status, 200, 'RAPOR okuyabilir');

  // KASA (cash.create var) talep açar + karar verir
  r = await call('/api/v1/approvals/requests', kasa, 'POST', sample);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const reqId = r.body.request.id;
  r = await call(`/api/v1/approvals/requests/${reqId}/decision`, kasa, 'POST', { decision: 'APPROVE' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.request.status, 'APPROVED');

  // Admin de yazabilir (SUPER_ADMIN)
  r = await call('/api/v1/approvals/requests', admin, 'POST', { ...sample, documentNo: 'GID-2' });
  assert.equal(r.status, 201);

  // Tenant izolasyonu: B, A taleplerini göremez
  r = await call('/api/v1/approvals/requests', beta);
  assert.equal(r.body.requests.length, 0, 'B, A taleplerini görmez');

  // Geçersiz karar 400
  r = await call('/api/v1/approvals/requests', kasa, 'POST', sample);
  const id2 = r.body.request.id;
  r = await call(`/api/v1/approvals/requests/${id2}/decision`, kasa, 'POST', { decision: 'MAYBE' });
  assert.equal(r.status, 400);

  console.log('Approvals auth: 401 no token, 403 RAPOR write (create/decision), 200 read, cash.create write works, admin write, tenant isolation, invalid decision 400 PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
