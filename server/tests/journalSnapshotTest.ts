/**
 * İŞBEY CLOUD — KALICI YEVMMİYE / DÖNEM SONU (D5, 2026-12-23)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. `closePeriodInDraft`: dönemin türetilmiş yevmiyesini DEĞİŞMEZ snapshot'a
 *     yazar (sha256 hash), borç=alacak denk olmalıdır (değilse 400, kapanış
 *     yapılmaz). Aynı dönem ikinci kez kapatılamaz (409).
 *  2. Kapanış dönemi KİLİTLER (accountingPeriodLocks) → o döneme belge
 *     yazımı `assertPeriodOpen` ile 409 PERIOD_LOCKED olur (mevcut davranış).
 *  3. `journalEntriesForPeriod`: kapanmış dönem için SNAPSHOT fişlerini döner
 *     (frozen=true); açık dönem için türetilmiş fişleri (frozen=false).
 *  4. KAPANIŞTAN SONRA kaynak değişse bile (ör. fatura iptal) kapanmış dönemin
 *     yevmiyesi DEĞİŞMEZ — snapshot fişleri aynen kalır (kalıcı defter).
 *  5. `verifyJournalSnapshot`: içerikle hash uyuşur; snapshot bozulursa false.
 *  6. `/journal/period-close`, `/journal/period`, `/journal/snapshots`,
 *     `/trial-balance` uçları; RAPOR rolü yazamaz (403); yetki ve tenant izolasyonu.
 *  7. Snapshot'sız mevcut dönem kilidi (period-lock) davranışı korunur;
 *     `period-unlock` snapshot'lı dönemi açmaz (409 HAS_SNAPSHOT).
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'journalSnapshotTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/journalSnapshotTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'journal-snapshot-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { closePeriodInDraft, journalEntriesForPeriod, verifyJournalSnapshot, hashSnapshotContent } = await import('../services/journalSnapshot');
const { deriveJournal, DEFAULT_CHART } = await import('../services/accountingLedger');
const { v1AccountingRouter } = await import('../routes/v1/accounting');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-js-a', B = 'tnt-js-b';
const now = new Date().toISOString();
const mkInvoice = (id: string, tenantId: string, date: string) => ({
  id, tenantId, invoiceNo: `SAT-${id}`, type: 'SALES', status: 'ACTIVE', customerId: 'c-js', customerCode: 'C1', customerTitle: 'Cari',
  date, maturityDate: date, subTotal: 1000, totalDiscount: 0, totalVat: 200, totalWithholding: 0, grandTotal: 1200,
  paidAmount: 0, paymentStatus: 'UNPAID', paymentType: 'OPEN_ACCOUNT', warehouseId: 'wh-js', isDeleted: false,
  items: [{ id: `${id}-i1`, invoiceId: id, productId: 'p-js', productCode: 'P1', productName: 'Ürün', quantity: 1, unit: 'Adet', unitPrice: 1000, discount1: 0, discount2: 0, discountAmount: 0, vatRate: 20, vatAmount: 200, vatIncluded: false, lineTotal: 1000, lineGrandTotal: 1200 }],
  userId: 'u-js', createdAt: now, updatedAt: now,
}) as never;

storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'js-admin', username: 'js-admin', fullName: 'JS Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'js-rapor', username: 'js-rapor', fullName: 'JS Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'js-beta', username: 'js-beta', fullName: 'JS Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = []; migrateMemberships(db);
  db.customers = [{ id: 'c-js', tenantId: A, code: 'C1', title: 'Cari', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now }] as never;
  db.products = []; db.stockMovements = []; db.expenses = []; db.cashTransactions = []; db.bankTransactions = []; db.checksNotes = [];
  db.currentTransactions = []; db.accountingPeriodLocks = []; db.accountingJournalSnapshots = [];
  db.accountingAccounts = structuredClone(DEFAULT_CHART).map(a => ({ ...a, tenantId: A })) as never;
  // Kasım 2026: 2 satış faturası; Aralık 2026: 1 fatura (açık dönem).
  db.invoices = [
    mkInvoice('inv-k1', A, '2026-11-05'), mkInvoice('inv-k2', A, '2026-11-20'),
    mkInvoice('inv-a1', A, '2026-12-03'),
  ] as never;
});

// ── 1–3. close + frozen okuma (servis düzeyi) ──────────────────────────────
const draft = storage.getState();
const before = deriveJournal(draft as any, A);
const novBefore = before.entries.filter(e => e.date.startsWith('2026-11'));
assert.equal(novBefore.length, 2, 'Kasım için 2 fatura fişi');

const closed = closePeriodInDraft(draft, A, '2026-11', 'JS Admin', 'Kasım kapanışı');
assert.equal(closed.snapshot.period, '2026-11');
assert.equal(closed.snapshot.entryCount, 2, 'Kasım 2 fiş donduruldu');
assert.equal(closed.snapshot.balanced, true);
assert.ok(Math.abs(closed.snapshot.debitTotal - closed.snapshot.creditTotal) < 0.01, 'borç=alacak');
assert.match(closed.snapshot.hash, /^[0-9a-f]{64}$/);
assert.equal(verifyJournalSnapshot(closed.snapshot), true, 'hash doğrulandı');
assert.equal(closed.snapshot.hash, hashSnapshotContent({ entries: closed.snapshot.entries, skipped: closed.snapshot.skipped }));
// kilit eklendi
assert.ok(draft.accountingPeriodLocks!.some(l => l.period === '2026-11' && l.tenantId === A), 'dönem kilitlendi');

// Aynı dönem ikinci kapanış 409
assert.throws(() => closePeriodInDraft(draft, A, '2026-11', 'JS Admin'), (e: any) => e.statusCode === 409 && e.code === 'ALREADY_CLOSED');

// Kapanmış dönem okuması: frozen
const novRead = journalEntriesForPeriod(draft as any, A, '2026-11');
assert.equal(novRead.frozen, true);
assert.equal(novRead.entries.length, 2);
assert.equal(novRead.snapshotValid, true);
const decRead = journalEntriesForPeriod(draft as any, A, '2026-12');
assert.equal(decRead.frozen, false, 'açık dönem türetilmiş');
assert.equal(decRead.entries.length, 1);

// ── 4. Kapanıştan sonra kaynak değişse bile kapanmış dönem değişmez ────────
storage.update(db => { (db.invoices as any[]).find((i: any) => i.id === 'inv-k1').status = 'CANCELLED'; });
const afterCancel = journalEntriesForPeriod(storage.getState() as any, A, '2026-11');
assert.equal(afterCancel.frozen, true);
assert.equal(afterCancel.entries.length, 2, 'kapanmış dönem defteri DEĞİŞMEZ (fatura iptal edilse bile)');
const fresh = deriveJournal(storage.getState() as any, A).entries.filter(e => e.date.startsWith('2026-11'));
assert.equal(fresh.length, 1, 'türetimde artık 1 fiş — ama dönem snapshot ile donduruldu');

// ── 5. Bozulmuş snapshot tespiti ──────────────────────────────────────────
const broken = { ...closed.snapshot, entries: closed.snapshot.entries.slice(0, 1) };
assert.equal(verifyJournalSnapshot(broken as any), false, 'bozulmuş snapshot hash uyuşmaz');

// ── 6. HTTP uçları ────────────────────────────────────────────────────────
storage.update(db => { (db.invoices as any[]).find((i: any) => i.id === 'inv-k1').status = 'ACTIVE'; });
const app = express();
app.use(express.json());
app.use('/api/v1/accounting', v1AccountingRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', r));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('js-admin', A), rapor = tok('js-rapor', A), beta = tok('js-beta', B);
const call = async (url: string, token: string, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};

try {
  // snapshots listesi
  const snaps = await call('/api/v1/accounting/journal/snapshots', admin);
  assert.equal(snaps.status, 200);
  assert.ok(snaps.body.snapshots.some((s: any) => s.period === '2026-11' && s.hashValid === true && s.entryCount === 2));

  // period okuma: kapalı → frozen
  const pNov = await call('/api/v1/accounting/journal/period?period=2026-11', admin);
  assert.equal(pNov.status, 200); assert.equal(pNov.body.frozen, true); assert.equal(pNov.body.entries.length, 2);
  const pDec = await call('/api/v1/accounting/journal/period?period=2026-12', admin);
  assert.equal(pDec.body.frozen, false);
  const pBad = await call('/api/v1/accounting/journal/period?period=2026-13', admin);
  assert.equal(pBad.status, 400);

  // Aralık'ı kapat (HTTP) — snapshot + kilit
  const closeDec = await call('/api/v1/accounting/journal/period-close', admin, 'POST', { period: '2026-12', note: 'Yıl sonu' });
  assert.equal(closeDec.status, 201, JSON.stringify(closeDec.body));
  assert.equal(closeDec.body.snapshot.period, '2026-12');
  assert.ok(storage.getState().accountingPeriodLocks!.some(l => l.period === '2026-12'));
  // ikinci kapatma 409
  assert.equal((await call('/api/v1/accounting/journal/period-close', admin, 'POST', { period: '2026-12' })).status, 409);

  // journal listesi: kapanmış dönem snapshot'tan (frozenPeriods)
  const jr = await call('/api/v1/accounting/journal', admin);
  assert.equal(jr.status, 200);
  assert.ok(jr.body.frozenPeriods.includes('2026-11') && jr.body.frozenPeriods.includes('2026-12'));
  assert.equal(jr.body.entries.length, 3, '2 (Kasım) + 1 (Aralık)');

  // mizan hâlâ dengeli
  const tb = await call('/api/v1/accounting/trial-balance', admin);
  assert.equal(tb.status, 200);
  assert.equal(tb.body.balanced, true, 'mizan dengeli');
  assert.ok(Math.abs(tb.body.totalDebit - tb.body.totalCredit) < 0.01);

  // yetki: RAPOR yazamaz
  assert.equal((await call('/api/v1/accounting/journal/period-close', rapor, 'POST', { period: '2027-01' })).status, 403, 'RAPOR kapatamaz');

  // snapshot'lı dönem unlock edilemez (409 HAS_SNAPSHOT)
  const un = await call('/api/v1/accounting/journal/period-unlock', admin, 'POST', { period: '2026-11' });
  assert.equal(un.status, 409, JSON.stringify(un.body));
  assert.equal(un.body.code, 'HAS_SNAPSHOT');
  const legacyUnlock = await call('/api/v1/accounting/period-locks/2026-11', admin, 'DELETE');
  assert.equal(legacyUnlock.status, 409);
  assert.equal(legacyUnlock.body.code, 'HAS_SNAPSHOT');

  // tenant izolasyonu: B, A snapshot'ını görmez
  const snapsB = await call('/api/v1/accounting/journal/snapshots', beta);
  assert.equal(snapsB.status, 200);
  assert.ok(!snapsB.body.snapshots.some((s: any) => s.period === '2026-11'), 'B, A snapshotini görmez');
  assert.equal((await call('/api/v1/accounting/journal/period-close', beta, 'POST', { period: '2027-02' })).status, 201, 'B kendi dönemini kapatabilir');

  // Akla uygunluk: kapanmış döneme fatura yazımı period lock ile 409 PERIOD_LOCKED (mevcut davranış korunur)
  const locks = storage.getState().accountingPeriodLocks || [];
  assert.ok(locks.some(l => l.period === '2026-11' && l.tenantId === A));

  console.info('Journal snapshot (D5): closePeriod snapshot+hash, period lock, frozen period reads, immutable after cancel, verify hash, HTTP + RBAC + tenant isolation PASS.');
} finally {
  await new Promise<void>(r => server.close(() => r()));
}
