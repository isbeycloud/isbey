/**
 * İŞBEY CLOUD — DIŞ MALİ MÜŞAVİR KAPSAMI TESTİ (2026-12-30)
 * ============================================================================
 * Ölçülenler:
 *  1. Tek dış müşavir hesabı, bağlı olduğu A+B firmalarını görür; bağlı
 *     olmadığı C firmasına geçiş ve rapor 403.
 *  2. Dış müşavir salt okunur: yazma uçları sunucu kimlik katmanında
 *     EXTERNAL_ACCOUNTANT_READONLY ile durur (etkin MUHASEBE rolü yetmez).
 *  3. Evrak talebi tek izinli yazmadır ve yalnız bağlı firmada çalışır;
 *     servis katmanı da yetkisiz firmada 403 verir (savunma derinliği).
 *  4. Normal (güçlü) accountant rolü yazmaya devam eder (regresyon yok).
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
process.env.DATABASE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-extacc-')), 'test.json');
const { storage } = await import('../db/storage');
const { authRouter, generateToken } = await import('../routes/auth');
const accountantRouter = (await import('../routes/v1/accountant')).default;
const { AccountantService } = await import('../services/ai/accountantService');
const { requireAuth, requirePermission, PERMISSIONS } = await import('../middleware/authGuards');
const { migrateMemberships, membershipFor } = await import('../security/memberships');
const { moduleGate } = await import('../middleware/moduleGate');
const { ROLE_DEFINITIONS, ROLE_PERMISSIONS } = await import('../security/roles');

storage.update(db => {
  const template = db.tenants[0];
  db.tenants = ['a', 'b', 'c'].map(id => ({ ...template, id, name: id, taxNumber: '1234567890', erpSubscription: { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' }, status: 'ACTIVE', isArchived: false, maxUsers: 50 }));
  const now = new Date().toISOString();
  db.users = [
    { id: 'admin', username: 'admin', fullName: 'Admin', email: 'admin@example.test', role: 'SUPER_ADMIN', active: true, companyId: 'a', allowedCompanyIds: ['a'], passwordHash: bcrypt.hashSync('TestPassword123!', 4), createdAt: now },
    { id: 'ext', username: 'ext', fullName: 'Dış Müşavir', email: 'ext@example.test', role: 'MUHASEBE', active: true, companyId: 'a', allowedCompanyIds: ['a', 'b'], passwordHash: bcrypt.hashSync('TestPassword123!', 4), createdAt: now },
    { id: 'acc-a', username: 'acc-a', fullName: 'Firma Muhasebecisi', email: 'acc@example.test', role: 'MUHASEBE', active: true, companyId: 'a', allowedCompanyIds: ['a'], passwordHash: bcrypt.hashSync('TestPassword123!', 4), createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  // Dış müşavir: A+B üyeliklerinde yalnız external_accountant rolü.
  for (const tenantId of ['a', 'b']) {
    const m = membershipFor(db, 'ext', tenantId)!;
    m.roleSlug = 'external_accountant';
    m.roleIds = ['role-external-accountant'];
    m.status = 'active';
  }
  const accM = membershipFor(db, 'acc-a', 'a')!;
  accM.roleSlug = 'accountant';
  accM.roleIds = ['role-accountant'];
  // Rol seed'i taze DB'de yoksa ekle (ürün ağacı reconcile'ı ayrıca ölçülür).
  if (!db.roles!.some(r => r.slug === 'external_accountant')) {
    const def = ROLE_DEFINITIONS.external_accountant;
    db.roles!.push({ id: def.id, name: def.name, description: def.description, slug: 'external_accountant', tenantId: null, isSystem: true, permissions: [...ROLE_PERMISSIONS.external_accountant], createdAt: now, updatedAt: now } as never);
  }
  db.documentRequests = [];
});

const token = (user: string, tenant: string) => generateToken(storage.getState().users.find(u => u.id === user)!, tenant);
const extA = token('ext', 'a'), extB = token('ext', 'b'), accA = token('acc-a', 'a');
const app = express(); app.use(express.json());
app.use('/auth', authRouter);
app.use('/api/v1/accountant', accountantRouter);
app.get('/identity', requireAuth, (req, res) => res.json(req.user));
app.post('/write', requireAuth, requirePermission(PERMISSIONS.INVOICES_CREATE), (_req, res) => res.json({ success: true }));
app.post('/accounting', requireAuth, moduleGate('muhasebe'), (_req, res) => res.json({ success: true }));
const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
let checks = 0;
async function call(url: string, bearer: string, method = 'GET', body?: unknown, status = 200) {
  const response = await fetch(base + url, { method, headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await response.json().catch(() => ({}));
  assert.equal(response.status, status, `${method} ${url}: ${JSON.stringify(json)}`); checks++;
  return json;
}

try {
  // 1) Kimlik: tek hesap, iki firma; rol slug'ı dış müşavir.
  const idA = await call('/identity', extA);
  assert.ok(idA.roleSlugs.includes('external_accountant'), 'dış müşavir slug görünmeli');
  assert.ok(!idA.permissionCodes.includes('invoices.create'), 'dış müşavire yazma izni verilmez');
  assert.equal(idA.companyId, 'a');
  const idB = await call('/identity', extB);
  assert.equal(idB.companyId, 'b', 'aynı hesap B firmasında da çalışır');

  // Firma geçişi yalnız bağlı firmalara.
  const switched = await call('/auth/switch-company', extA, 'POST', { targetTenantId: 'b' });
  assert.ok(switched.token, 'bağlı B firmasına geçiş token üretmeli');
  await call('/auth/switch-company', extA, 'POST', { targetTenantId: 'c' }, 403);

  // 2) Salt okunur: genel yazma + muhasebe yazma kapısı 403 (kodlu).
  const w = await call('/write', extA, 'POST', {}, 403);
  assert.equal(w.code, 'EXTERNAL_ACCOUNTANT_READONLY');
  const accWrite = await call('/accounting', extA, 'POST', {}, 403);
  assert.equal(accWrite.code, 'EXTERNAL_ACCOUNTANT_READONLY', 'etkin MUHASEBE rolü yazma açmamalı');

  // Güçlü firma muhasebecisi yazmaya devam eder (regresyon yok).
  await call('/write', accA, 'POST', {});
  await call('/accounting', accA, 'POST', {});

  // 3) Portföy: yalnız bağlı A+B.
  const clients = await call('/api/v1/accountant/clients', extA);
  assert.deepEqual(clients.clients.map((c: any) => c.tenantId).sort(), ['a', 'b']);
  // Aylık rapor bağlı firmada açık, bağlı olmayanda kapalı.
  await call('/api/v1/accountant/clients/b/monthly-report?period=2026-12', extB);
  await call('/api/v1/accountant/clients/c/monthly-report?period=2026-12', extA, 'GET', undefined, 403);

  // 4) Evrak talebi: izinli tek yazma; yalnız aktif firmada.
  const created = await call('/api/v1/accountant/requests', extA, 'POST', {
    documentType: 'BANK_STATEMENT', period: '2026-12', description: 'Aralık banka ekstresi', dueDate: '2027-01-15',
  }, 201);
  assert.equal(created.request.tenantId, 'a');
  assert.equal(created.request.accountantUserId, 'ext');
  const listed = await call('/api/v1/accountant/requests', extA);
  assert.equal(listed.requests.length, 1);

  // Servis katmanı savunması: bağlı olmayan firmaya talep reddedilir.
  await assert.rejects(
    () => AccountantService.createDocumentRequest({
      tenantId: 'c', accountantUserId: 'ext', accountantName: 'Dış Müşavir', companyName: 'C',
      documentType: 'BANK_STATEMENT' as never, period: '2026-12', description: 'Yetkisiz talep', dueDate: '2027-01-15',
    }),
    (err: any) => err?.statusCode === 403,
    'servis yetkisiz firmada evrak talebini reddetmeli',
  );
  assert.equal(storage.getState().documentRequests!.length, 1, 'reddedilen talep yazılmamalı');

  console.log(`External accountant scope: own-firm only, read-only gate, portfolio, document request, service defense (${checks} HTTP checks) PASS.`);
} finally { await new Promise<void>(resolve => server.close(() => resolve())); }
