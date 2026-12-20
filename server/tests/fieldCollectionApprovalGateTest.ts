/**
 * İŞBEY CLOUD — SAHA TAHSİLATI ONAY KAPISI TESTİ (2026-12-20)
 * ============================================================================
 * docs/132 §3 İş B: "saha tahsilatı onay kapısı".
 * Ölçülen değişmezler:
 *  1. Kural YOKKEN eski davranış birebir: 100.000 TL altı saha tahsilatı
 *     otomatik CONFIRMED; 100.000 TL ve üstü PENDING_APPROVAL.
 *  2. COLLECTION kuralı eşleşiyorsa (tutar aralığında) SABİT EŞİK DEVRE DIŞI:
 *     küçük tutarlı tahsilat bile PENDING_APPROVAL olur ve /:id/approve ile
 *     onaylanmadan cari/kasaya YAZILMAZ.
 *  3. /:id/approve sonrası tahsilat CONFIRMED olur, cari ve kasa/banka hareketi
 *     yazılır (mevcut akış aynen).
 *  4. Tenant izolasyonu: başka firmanın kuralı bu firmayı etkilemez.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'fieldCollectionApprovalGateTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole fieldCollectionApprovalGateTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'fc-approval-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { default: fieldCollectionsRouter } = await import('../routes/v1/field-collections');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-fc-a', B = 'tnt-fc-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'fc-admin', username: 'fc-admin', fullName: 'Fc Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'fc-beta', username: 'fc-beta', fullName: 'Fc Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.customers = [
    { id: 'fc-cust', tenantId: A, code: 'FCC', title: 'Saha Cari', type: 'CUSTOMER', currency: 'TRY', phone: '0555', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
    { id: 'fc-cust-b', tenantId: B, code: 'FCB', title: 'Saha Cari B', type: 'CUSTOMER', currency: 'TRY', phone: '0555', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
  ];
  db.cashRegisters = [
    { id: 'fc-cash', tenantId: A, name: 'Kasa A', code: 'K1', isDefault: true, balance: 1000, currency: 'TRY', active: true, openingBalance: 1000 } as never,
    { id: 'fc-cash-b', tenantId: B, name: 'Kasa B', code: 'K2', isDefault: true, balance: 1000, currency: 'TRY', active: true, openingBalance: 1000 } as never,
  ];
  db.bankAccounts = [];
  db.fieldCollections = []; db.fieldCollectionReceipts = [];
  db.currentTransactions = []; db.cashTransactions = [];
  db.approvalRules = []; db.approvalRequests = [];
  db.accountingPeriodLocks = []; db.accountingTemplates = []; db.accountingAccounts = []; db.fxDifferenceNotes = []; db.fixedAssets = [];
});

const app = express();
app.use(express.json());
app.use('/api/v1/field-collections', fieldCollectionsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('fc-admin', A), beta = tok('fc-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};
const body = (amount: number, cid: string) => ({ customerId: 'fc-cust', amount, currency: 'TRY', paymentMethod: 'CASH', clientTransactionId: cid, targetCashRegisterId: 'fc-cash' });

try {
  // 1) Kural yokken küçük tutar otomatik onaylanır (eski davranış)
  let r = await call('/api/v1/field-collections', admin, 'POST', body(100, 'no-rule-small'));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.collection.status, 'CONFIRMED', 'kural yokken <100k otomatik onay');
  const balBeforePending = storage.getState().cashRegisters.find(k => k.id === 'fc-cash')!.balance;

  // 2) COLLECTION kuralı: 0-50.000 aralığı
  storage.update(d => { d.approvalRules = [{ id: 'fc-rule', tenantId: A, documentType: 'COLLECTION', minAmount: 0, maxAmount: 50000, approverRole: 'MANAGER', approvalOrder: 1, isActive: true, createdAt: now } as never]; });

  // Küçük tutarlı (500) tahsilat bile artık PENDING_APPROVAL ve kasa/cari değişmez
  const cashBefore = storage.getState().cashRegisters.find(k => k.id === 'fc-cash')!.balance;
  const custBefore = storage.getState().customers.find(c => c.id === 'fc-cust')!.balance;
  r = await call('/api/v1/field-collections', admin, 'POST', body(500, 'rule-small'));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.collection.status, 'PENDING_APPROVAL', 'COLLECTION kuralı eşleşince otomatik onay YOK');
  assert.equal(storage.getState().cashRegisters.find(k => k.id === 'fc-cash')!.balance, cashBefore, 'onaysız tahsilat kasayı değiştirmez');
  assert.equal(storage.getState().customers.find(c => c.id === 'fc-cust')!.balance, custBefore, 'onaysız tahsilat cariyi değiştirmez');
  const pendingId = r.body.collection.id;

  // 3) Onay sonrası CONFIRMED + kasa/cari yazılır
  r = await call(`/api/v1/field-collections/${pendingId}/approve`, admin, 'POST', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.collection.status, 'CONFIRMED');
  assert.equal(storage.getState().cashRegisters.find(k => k.id === 'fc-cash')!.balance, cashBefore + 500, 'onaydan sonra kasa +500');
  assert.equal(storage.getState().customers.find(c => c.id === 'fc-cust')!.balance, custBefore - 500, 'onaydan sonra cari -500 (alacak azalır)');

  // 4) Tenant izolasyonu: B'nin kuralı yok → B'nin küçük tahsilatı otomatik onaylanır
  r = await call('/api/v1/field-collections', beta, 'POST', { customerId: 'fc-cust-b', amount: 300, currency: 'TRY', paymentMethod: 'CASH', clientTransactionId: 'b-small', targetCashRegisterId: 'fc-cash-b' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.collection.status, 'CONFIRMED', 'B kuralı yok → otomatik onay');

  // 5) Kurallar silinince eski davranış döner
  storage.update(d => { d.approvalRules = []; });
  r = await call('/api/v1/field-collections', admin, 'POST', body(50, 'rule-removed'));
  assert.equal(r.status, 201);
  assert.equal(r.body.collection.status, 'CONFIRMED', 'kural silinince otomatik onay geri gelir');

  console.log('Field collection approval gate: no rule → legacy auto-approve (<100k), COLLECTION rule → PENDING_APPROVAL without cash/current-account write, approve → CONFIRMED + ledger write, tenant isolation, rule removal restores behavior PASS.');
} finally {
  await new Promise<void>(r => server.close(() => r()));
}
