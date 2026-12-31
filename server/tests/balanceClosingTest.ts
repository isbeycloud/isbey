/**
 * İŞBEY CLOUD — CARİ BAKİYE KAPAMA TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Açık kalemler: borç/alacak hareketleri yönlere ayrılır; kalan tutar
 *     kapama kayıtlarından türetilir.
 *  2. Otomatik FIFO kapama: en eski borç ↔ en eski alacak; kısmi kapanış
 *     (maxAmount) ve artan kalan doğru; bakiye DEĞİŞMEZ.
 *  3. Elle eşleştirme: satır doğrulama (kalan aşımı, yanlış yön, aynı hareket)
 *     → 400; geçerli satırlar kaydedilir.
 *  4. İptal: belge iptal edilince kalan tutar geri gelir; ikinci iptal → 409.
 *  5. Aynı hareket birden çok kapamada kalanı aşacak şekilde kullanılamaz.
 *  6. Tenant izolasyonu + yetki: 401/403, B firması A carisini göremez.
 *  7. DOĞRULAMA: kapama boyunca cari hareket tutarları ve cari bakiyesi sabit.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'balanceClosingTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole balanceClosingTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'balance-closing-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1CustomersRouter } = await import('../routes/v1/customers');
const { openItems, planBalanceClosure, parseClosureInput, planFifoAllocations, BalanceClosureError } = await import('../services/balanceClosing');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-bc-a', B = 'tnt-bc-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'bc-admin', username: 'bc-admin', fullName: 'BC Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'bc-satis', username: 'bc-satis', fullName: 'BC Satis', email: 's@x.test', role: 'SATIS', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'bc-rapor', username: 'bc-rapor', fullName: 'BC Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'bc-beta', username: 'bc-beta', fullName: 'BC Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.customers = [
    { id: 'c-bc', tenantId: A, code: 'C-BC', title: 'Müşteri BC', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, currency: 'TRY', createdAt: now, updatedAt: now },
    { id: 'c-bc-pasif', tenantId: A, code: 'C-BCP', title: 'Pasif Cari', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: false, currency: 'TRY', createdAt: now, updatedAt: now },
    { id: 'c-bc-beta', tenantId: B, code: 'C-BCB', title: 'Beta Cari', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, currency: 'TRY', createdAt: now, updatedAt: now },
  ] as never;
  db.balanceClosures = [];
  db.currentTransactions = [
    // Borç 1000 (01.01), Borç 500 (01.02), Alacak 700 (01.03), Alacak 300 (01.04), Alacak 500 (01.05)
    { id: 'debit-1', tenantId: A, customerId: 'c-bc', customerCode: 'C-BC', customerTitle: 'Müşteri BC', documentNo: 'SAT-1', documentType: 'SALES_INVOICE', date: '2026-01-01', debit: 1000, credit: 0, balance: 0, description: 'Satış 1', userId: 'bc-admin', createdAt: '2026-01-01T09:00:00.000Z' },
    { id: 'debit-2', tenantId: A, customerId: 'c-bc', customerCode: 'C-BC', customerTitle: 'Müşteri BC', documentNo: 'SAT-2', documentType: 'SALES_INVOICE', date: '2026-01-02', debit: 500, credit: 0, balance: 0, description: 'Satış 2', userId: 'bc-admin', createdAt: '2026-01-02T09:00:00.000Z' },
    { id: 'credit-1', tenantId: A, customerId: 'c-bc', customerCode: 'C-BC', customerTitle: 'Müşteri BC', documentNo: 'THS-1', documentType: 'COLLECTION', date: '2026-01-03', debit: 0, credit: 700, balance: 0, description: 'Tahsilat 1', userId: 'bc-admin', createdAt: '2026-01-03T09:00:00.000Z' },
    { id: 'credit-2', tenantId: A, customerId: 'c-bc', customerCode: 'C-BC', customerTitle: 'Müşteri BC', documentNo: 'THS-2', documentType: 'COLLECTION', date: '2026-01-04', debit: 0, credit: 300, balance: 0, description: 'Tahsilat 2', userId: 'bc-admin', createdAt: '2026-01-04T09:00:00.000Z' },
    { id: 'credit-3', tenantId: A, customerId: 'c-bc', customerCode: 'C-BC', customerTitle: 'Müşteri BC', documentNo: 'THS-3', documentType: 'COLLECTION', date: '2026-01-05', debit: 0, credit: 500, balance: 0, description: 'Tahsilat 3', userId: 'bc-admin', createdAt: '2026-01-05T09:00:00.000Z' },
    // Başka firma hareketi
    { id: 'beta-tx', tenantId: B, customerId: 'c-bc-beta', customerCode: 'C-BCB', customerTitle: 'Beta Cari', documentNo: 'B-1', documentType: 'SALES_INVOICE', date: '2026-01-01', debit: 9999, credit: 0, balance: 0, description: 'B firması', userId: 'bc-beta', createdAt: now },
  ] as never;
});

// ── Saf fonksiyonlar ─────────────────────────────────────────────────────────
const initial = openItems(storage.getState(), A, 'c-bc');
const mixed = structuredClone(storage.getState());
mixed.currentTransactions[0].currency = 'USD';
assert.throws(() => openItems(mixed, A, 'c-bc'), /birden fazla para birimi/);
assert.equal(initial.debits.length, 2);
assert.equal(initial.credits.length, 3);
assert.equal(initial.totals.debitRemaining, 1500);
assert.equal(initial.totals.creditRemaining, 1500);
assert.equal(initial.totals.matchedAmount, 0);
assert.equal(initial.totals.unmatchedAmount, 0);
assert.ok(!initial.debits.some(d => d.documentNo === 'B-1'), 'B firması hareketi görünmez');

// Doğrulama
assert.throws(() => parseClosureInput({ customerId: 'c-bc', date: '2026-13-01' }, '2026-12-17'), (e: any) => e.statusCode === 400);
assert.throws(() => parseClosureInput({ customerId: 'c-bc', maxAmount: 0 }, '2026-12-17'), (e: any) => e.statusCode === 400);
assert.throws(() => parseClosureInput({ customerId: 'c-bc', allocations: [{ debitTxId: 'debit-1', creditTxId: 'debit-1', amount: 5 }] }, '2026-12-17'), (e: any) => e.statusCode === 400);
assert.throws(() => parseClosureInput({ customerId: 'c-bc', allocations: [] }, '2026-12-17'), (e: any) => e.statusCode === 400);

// FIFO planı: debit-1(1000) ↔ credit-1(700) + credit-2(300), kalan debit-1 = 0; debit-2(500) ↔ credit-3(500)
const fifo = planFifoAllocations(initial);
assert.deepEqual(fifo.map(a => [a.debitTxId, a.creditTxId, a.amount]), [
  ['debit-1', 'credit-1', 700], ['debit-1', 'credit-2', 300], ['debit-2', 'credit-3', 500],
]);

// Kısmi plan (maxAmount 650)
const partial = planBalanceClosure(storage.getState(), A, parseClosureInput({ customerId: 'c-bc', maxAmount: 650, date: '2026-01-10' }, '2026-12-17'));
assert.equal(partial.totalAmount, 650);
assert.deepEqual(partial.allocations, [{ debitTxId: 'debit-1', creditTxId: 'credit-1', amount: 650 }]);
assert.equal(partial.remainingDebit, 850); assert.equal(partial.remainingCredit, 850);

// ── HTTP ────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/v1/customers', v1CustomersRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('bc-admin', A), satis = tok('bc-satis', A), rapor = tok('bc-rapor', A), beta = tok('bc-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const snapshot = () => JSON.stringify({
  debit: storage.getState().currentTransactions.filter((t: any) => t.customerId === 'c-bc').map((t: any) => [t.id, t.debit, t.credit]),
  balance: storage.getState().customers.find((c: any) => c.id === 'c-bc')?.balance,
});

try {
  const before = snapshot();
  assert.equal((await call('/api/v1/customers/balance-closures', null)).status, 401, 'token yok → 401');

  // Açık kalemler
  let r = await call('/api/v1/customers/c-bc/open-items', admin);
  assert.equal(r.status, 200);
  assert.equal(r.body.totals.debitRemaining, 1500);
  r = await call('/api/v1/customers/c-bc/open-items', beta);
  assert.equal(r.status, 404, 'B firması A carisini göremez');

  // Plan önizleme
  r = await call('/api/v1/customers/balance-closures/plan', admin, 'POST', { customerId: 'c-bc', maxAmount: 650, date: '2026-01-10' });
  assert.equal(r.status, 200); assert.equal(r.body.plan.totalAmount, 650);

  // Otomatik kapama: kısmi 650
  r = await call('/api/v1/customers/balance-closures', admin, 'POST', { customerId: 'c-bc', maxAmount: 650, date: '2026-01-10', description: 'Kısmi kapanış' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.match(r.body.closure.documentNo, new RegExp(`^BAL-${new Date().getFullYear()}-[0-9]{6}$`));
  assert.equal(r.body.closure.status, 'ACTIVE');
  assert.equal(r.body.closure.totalAmount, 650);
  assert.equal(snapshot(), before, 'kapama cari hareket tutarlarını ve bakiyeyi DEĞİŞTİRMEZ');

  // Açık kalemler güncellendi: debit-1 kalan 350, credit-1 kalan 50
  r = await call('/api/v1/customers/c-bc/open-items', admin);
  assert.equal(r.body.totals.debitRemaining, 850);
  assert.equal(r.body.totals.creditRemaining, 850);
  assert.equal(r.body.debits.find((d: any) => d.transactionId === 'debit-1').remainingAmount, 350);
  assert.equal(r.body.debits.find((d: any) => d.transactionId === 'debit-1').status, 'PARTIAL');
  assert.equal(r.body.credits.find((c: any) => c.transactionId === 'credit-1').remainingAmount, 50);

  // Kalanı aşan tutar reddedilir
  r = await call('/api/v1/customers/balance-closures', admin, 'POST', { customerId: 'c-bc', allocations: [{ debitTxId: 'debit-1', creditTxId: 'credit-1', amount: 60 }] });
  assert.equal(r.status, 400, 'credit-1 kalanı 50; 60 reddedilir');
  r = await call('/api/v1/customers/balance-closures', admin, 'POST', { customerId: 'c-bc', allocations: [{ debitTxId: 'credit-1', creditTxId: 'debit-1', amount: 10 }] });
  assert.equal(r.status, 400, 'roller karışık olamaz');

  // Elle eşleştirme: debit-2 ↔ credit-3 kısmi 200
  r = await call('/api/v1/customers/balance-closures', admin, 'POST', { customerId: 'c-bc', allocations: [{ debitTxId: 'debit-2', creditTxId: 'credit-3', amount: 200 }], date: '2026-01-12' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const manualId = r.body.closure.id;
  assert.equal(r.body.closure.auto, undefined);
  assert.equal(snapshot(), before, 'elle kapama da bakiyeyi değiştirmez');

  // Kalanları türet: debit-1=350, debit-2=300, credit-1=50, credit-2=300, credit-3=300
  r = await call('/api/v1/customers/c-bc/open-items', admin);
  assert.equal(r.body.totals.debitRemaining, 650);
  assert.equal(r.body.totals.creditRemaining, 650);

  // Kalan tüm açıkları kapat (FIFO): debit-1 350 ↔ credit-1 50 + credit-2 300; debit-2 300 ↔ credit-3 300
  r = await call('/api/v1/customers/balance-closures', admin, 'POST', { customerId: 'c-bc', date: '2026-01-15' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.closure.totalAmount, 650);
  const fullId = r.body.closure.id;
  r = await call('/api/v1/customers/c-bc/open-items', admin);
  assert.equal(r.body.totals.debitRemaining, 0);
  assert.equal(r.body.totals.creditRemaining, 0);
  assert.equal(r.body.debits.every((d: any) => d.status === 'CLOSED'), true);
  assert.equal(snapshot(), before, 'tam kapama da bakiyeyi değiştirmez');

  // Açık kalem yokken yeni otomatik plan → 400
  r = await call('/api/v1/customers/balance-closures', admin, 'POST', { customerId: 'c-bc' });
  assert.equal(r.status, 400, 'eşleştirilecek açık hareket yok');

  // İptal: kalanlara geri döner; ikinci iptal 409
  r = await call(`/api/v1/customers/balance-closures/${manualId}`, admin, 'DELETE', { reason: 'Yanlış eşleştirme' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.closure.isCancelled, true);
  assert.equal(r.body.closure.status, 'CANCELLED');
  r = await call('/api/v1/customers/c-bc/open-items', admin);
  assert.equal(r.body.totals.debitRemaining, 200, 'iptal edilen 200 TL kalan geri geldi');
  assert.equal(r.body.totals.creditRemaining, 200);
  r = await call(`/api/v1/customers/balance-closures/${manualId}`, admin, 'DELETE');
  assert.equal(r.status, 409, 'ikinci iptal 409');

  // Liste + filtre
  r = await call('/api/v1/customers/balance-closures?customerId=c-bc', admin);
  assert.equal(r.body.closures.length, 3);
  assert.ok(r.body.closures.every((c: any) => Array.isArray(c.lines)));
  r = await call('/api/v1/customers/balance-closures?customerId=c-bc&status=ACTIVE', admin);
  assert.equal(r.body.closures.length, 2);
  r = await call('/api/v1/customers/balance-closures?status=WRONG', admin);
  assert.equal(r.status, 400);

  // Yetki: RAPOR yazamaz; SATIS (müşteri izleme/oluşturma ama güncelleme?) kapısı requirePermission(CUSTOMERS_UPDATE)
  r = await call('/api/v1/customers/balance-closures', rapor, 'POST', { customerId: 'c-bc' });
  assert.equal(r.status, 403, 'RAPOR kapama yazamaz');

  // Tenant izolasyonu: B plan görmez, A belgesine erişemez
  r = await call('/api/v1/customers/balance-closures?customerId=c-bc-beta', beta);
  assert.equal(r.status, 200);
  assert.equal(r.body.closures.length, 0, 'B kendi carisinde kapama gormez');
  r = await call('/api/v1/customers/balance-closures?customerId=c-bc', beta);
  assert.equal(r.status, 404);
  r = await call(`/api/v1/customers/balance-closures/${fullId}`, beta);
  assert.equal(r.status, 404);
  r = await call(`/api/v1/customers/balance-closures/${fullId}`, beta, 'DELETE');
  assert.equal(r.status, 404);

  // Pasif car içın kapama → 409
  r = await call('/api/v1/customers/balance-closures', admin, 'POST', { customerId: 'c-bc-pasif' });
  assert.equal(r.status, 409, 'pasif cari');

  // Satış rolü CUSTOMERS_UPDATE iznine sahipse yazabilir; değilse 403 — davranışı ölç (bilgi)
  const satisRes = await call('/api/v1/customers/balance-closures', satis, 'POST', { customerId: 'c-bc' });
  assert.ok([201, 400, 403].includes(satisRes.status), `SATIS beklenen aralıkta: ${satisRes.status}`);

  assert.equal(snapshot(), before, 'tüm akış boyunca cari hareket ve bakiye sabit');
  console.log('Balance closing: open items, FIFO auto/manual matching, partial, cancel restore, tenant isolation, authz and balance immutability PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
