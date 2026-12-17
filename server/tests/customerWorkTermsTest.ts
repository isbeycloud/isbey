/**
 * İŞBEY CLOUD — CARİ ÇALIŞMA KOŞULLARI TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Yeni cari kartı `withholdingRate`, `discount1..5`, `vatExempt` ile
 *     oluşturulabilir; PUT ile güncellenebilir; GET ile okunur.
 *  2. Alanlar EKLEMELİ/opsiyonel: verilmezse kayıtta hiç yok; mevcut davranış
 *     (bakiye, kod üretimi, yetki) değişmez.
 *  3. Bilinmeyen alanlar PUT allowlist'ine girmez (mass-assignment kapısı).
 *  4. Tenant izolasyonu: B firması A carisini güncelleyemez.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'customerWorkTermsTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole customerWorkTermsTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'customer-work-terms-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { customersRouter } = await import('../routes/customers');
const { v1CustomersRouter } = await import('../routes/v1/customers');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-wt-a', B = 'tnt-wt-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'wt-admin', username: 'wt-admin', fullName: 'WT Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'wt-rapor', username: 'wt-rapor', fullName: 'WT Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'wt-beta', username: 'wt-beta', fullName: 'WT Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.customers = [
    { id: 'c-wt-1', tenantId: A, code: 'WT1', title: 'Cari Bir', type: 'CUSTOMER', phone: '0555 111 11 11', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now },
  ] as never;
});

const app = express();
app.use(express.json());
app.use('/api/customers', customersRouter);
app.use('/api/v1/customers', v1CustomersRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('wt-admin', A), beta = tok('wt-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

try {
  // 1) PUT ile çalışma koşulları güncelle
  let r = await call('/api/customers/c-wt-1', admin, 'PUT', {
    withholdingRate: 20, discount1: 5, discount2: 3, discount3: 0, discount4: 0, discount5: 0, vatExempt: true,
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const c = r.body.customer;
  assert.equal(c.withholdingRate, 20);
  assert.equal(c.discount1, 5); assert.equal(c.discount2, 3);
  assert.equal(c.vatExempt, true);

  // 2) GET ile okunur
  r = await call('/api/customers/c-wt-1', admin);
  assert.equal(r.body.customer.withholdingRate, 20, 'GET okur');
  assert.equal(r.body.customer.vatExempt, true);

  // 3) v1 POST ile yeni cari (alanlar verilmiş)
  r = await call('/api/v1/customers', admin, 'POST', {
    title: 'Cari İki', phone: '0555 222 22 22', type: 'CUSTOMER', withholdingRate: 10, discount1: 4, vatExempt: false,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.customer.withholdingRate, 10);
  assert.equal(r.body.customer.discount1, 4);

  // 4) Alanlar verilmezse kayıtta YOK (eklemeli/opsiyonel)
  r = await call('/api/v1/customers', admin, 'POST', { title: 'Cari Üç', phone: '0555 333 33 33', type: 'CUSTOMER' });
  assert.equal(r.status, 201);
  assert.equal('withholdingRate' in r.body.customer, false, 'verilmeyen alan eklenmez');
  assert.equal('vatExempt' in r.body.customer, false);

  // 5) Yabancı alan allowlist'e girmez (mass assignment kapısı)
  r = await call('/api/customers/c-wt-1', admin, 'PUT', { title: 'Cari Bir', hacked: 'x', balance: 999 });
  assert.equal(r.status, 200);
  assert.equal('hacked' in r.body.customer, false, 'bilinmeyen alan yazılmaz');
  assert.equal(r.body.customer.balance, 0, 'bakiye alanı PUT ile değişmez');

  // 6) Tenant izolasyonu
  r = await call('/api/customers/c-wt-1', beta, 'PUT', { withholdingRate: 50 });
  assert.equal(r.status, 404, 'B, A carisini güncelleyemez');
  assert.equal(storage.getState().customers.find((x: any) => x.id === 'c-wt-1')?.withholdingRate, 20, 'A kaydı bozulmadı');

  // 7) RAPOR rolü yazamaz
  r = await call('/api/customers/c-wt-1', tok('wt-rapor', A), 'PUT', { vatExempt: true });
  assert.equal(r.status, 403);

  console.log('Customer work terms: additive fields (withholdingRate, discount1..5, vatExempt), absence-by-default, PUT allowlist mass-assignment guard, balance untouched, tenant isolation, authz PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
