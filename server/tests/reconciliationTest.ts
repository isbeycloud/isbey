/**
 * İŞBEY CLOUD — CARİ MUTABAKAT BEYANI / e-MUTABAKAT TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Girdi doğrulama: cari zorunlu, tarih gerçek + aralık sıralı, yabancı cari 404.
 *  2. Snapshot: tarih aralığındaki cari hareketler; para birimi bazında borç/
 *     alacak/bakiye AYRI (TL/USD toplanmaz); ters aralık 400.
 *  3. Beyan oluşturma DRAFT; cari bakiye/hareket DEĞİŞMEZ (takip kaydı).
 *  4. Durum geçişleri: DRAFT → SENT → CONFIRMED|DISPUTED → CANCELLED; geri dönüş yok.
 *  5. Public token: YALNIZ SENT (ve sonrası) durumdaki beyan görünür; DRAFT 404.
 *     Token bilmeyen / yanlış token 404. Onay ve itiraz yalnız bir kez.
 *  6. Tenant izolasyonu: B firması A'nın beyanını listesinde/detayında görmez;
 *     B, A'nın beyanını gönderemez/iptal edemez (404).
 *  7. Yetki: oturumsuz 401; RAPOR (customers.update yok) yazamaz 403.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'reconciliationTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole reconciliationTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'recon-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { buildReconciliationSnapshot, canTransitionReconciliation, validateReconciliationInput, summarizeReconciliations } = await import('../services/reconciliation');
const { v1ReconciliationRouter, v1ReconciliationPublicRouter } = await import('../routes/v1/reconciliation');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-rec-a', B = 'tnt-rec-b';
const now = new Date().toISOString();
const tx = (o: Record<string, unknown>) => ({
  id: 'tx-' + Math.random().toString(36).slice(2, 8), tenantId: A, customerId: 'c-a', customerCode: 'CA', customerTitle: 'Cari A',
  documentNo: 'SAT-1', documentType: 'SALES_INVOICE', date: '2026-11-10', debit: 0, credit: 0, balance: 0, description: 'x', createdAt: now, ...o,
}) as never;

storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'rec-admin', username: 'rec-admin', fullName: 'Rec Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'rec-rapor', username: 'rec-rapor', fullName: 'Rec Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'rec-beta', username: 'rec-beta', fullName: 'Rec Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.customers = [
    { id: 'c-a', tenantId: A, code: 'CA', title: 'Cari A', type: 'CUSTOMER', currency: 'TRY', phone: '1', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
    { id: 'c-b', tenantId: B, code: 'CB', title: 'Cari B', type: 'CUSTOMER', currency: 'TRY', phone: '1', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
  ];
  db.invoices = [];
  db.currentTransactions = [
    tx({ id: 'tx-1', date: '2026-11-05', debit: 1000, currency: 'TRY', documentNo: 'SAT-1' }),
    tx({ id: 'tx-2', date: '2026-11-10', credit: 400, currency: 'TRY', documentNo: 'THS-1' }),
    tx({ id: 'tx-3', date: '2026-11-20', debit: 200, currency: 'USD', documentNo: 'SAT-USD' }),
    tx({ id: 'tx-4', date: '2026-10-01', debit: 999, currency: 'TRY', documentNo: 'ESKI' }),        // aralık dışı
    tx({ id: 'tx-5', date: '2026-11-15', debit: 555, currency: 'TRY', tenantId: B, customerId: 'c-a' }), // başka firma (sızıntı testi)
  ];
  db.reconciliationStatements = [];
});

// ── 1. Saf doğrulama + geçiş kuralları ────────────────────────────────────
assert.equal(validateReconciliationInput({ customerId: '', from: '2026-11-01', to: '2026-11-30' }).ok, false);
assert.equal(validateReconciliationInput({ customerId: 'c-a', from: '2026-11-30', to: '2026-11-01' }).ok, false, 'ters aralık red');
assert.equal(validateReconciliationInput({ customerId: 'c-a', from: '2026-13-01', to: '2026-11-30' }).ok, false, 'geçersiz tarih red');
assert.equal(validateReconciliationInput({ customerId: 'c-a', from: '2026-11-01', to: '2026-11-30' }).ok, true);
assert.equal(canTransitionReconciliation('DRAFT', 'SENT'), true);
assert.equal(canTransitionReconciliation('DRAFT', 'CONFIRMED'), false, 'DRAFT doğrudan onaylanamaz');
assert.equal(canTransitionReconciliation('SENT', 'CONFIRMED'), true);
assert.equal(canTransitionReconciliation('SENT', 'DISPUTED'), true);
assert.equal(canTransitionReconciliation('CONFIRMED', 'SENT'), false, 'geri dönüş yok');
assert.equal(canTransitionReconciliation('CANCELLED', 'SENT'), false);

// ── 2. Snapshot (saf) ──────────────────────────────────────────────────────
const snap = buildReconciliationSnapshot(storage.getState(), A, storage.getState().customers.find(c => c.id === 'c-a')!, '2026-11-01', '2026-11-30');
assert.equal(snap.movementCount, 3, 'yalnız aralıktaki A hareketleri (B kiracısı ve Ekim hariç)');
assert.deepEqual(snap.balances.map(b => [b.currency, b.debit, b.credit, b.balance]), [['TRY', 1000, 400, 600], ['USD', 200, 0, 200]], 'para birimleri AYRI');
assert.throws(() => buildReconciliationSnapshot(storage.getState(), A, storage.getState().customers.find(c => c.id === 'c-a')!, '2026-11-30', '2026-11-01'), /sonra olamaz/i);

// ── HTTP ───────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/v1/reconciliation', v1ReconciliationRouter);
app.use('/api/v1/reconciliation-public', v1ReconciliationPublicRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('rec-admin', A), rapor = tok('rec-rapor', A), beta = tok('rec-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};
try {
  let r = await call('/api/v1/reconciliation', null);
  assert.equal(r.status, 401, 'oturumsuz 401');

  // Yabancı cari 404
  r = await call('/api/v1/reconciliation', admin, 'POST', { customerId: 'c-b', from: '2026-11-01', to: '2026-11-30' });
  assert.equal(r.status, 404, 'başka firmanın carisi 404');

  // RAPOR yazamaz
  r = await call('/api/v1/reconciliation', rapor, 'POST', { customerId: 'c-a', from: '2026-11-01', to: '2026-11-30' });
  assert.equal(r.status, 403, 'RAPOR beyan oluşturamaz');
  r = await call('/api/v1/reconciliation', rapor);
  assert.equal(r.status, 200, 'RAPOR okuyabilir');

  // Oluştur → DRAFT; bakiye DEĞİŞMEZ
  // (storage bakiyeleri yazımda hareketlerden yeniden hesaplar → önce bir kez
  //  açıkça hesaplayıp sabitle, sonra beyanın bakiyeyi değiştirmediğini ölç.)
  storage.recalculateBalances(storage.getState());
  const balBefore = (() => { const c = storage.getState().customers.find(x => x.id === 'c-a')!; return [c.balance, c.totalDebit, c.totalCredit]; })();
  const txBefore = JSON.stringify(storage.getState().currentTransactions);
  r = await call('/api/v1/reconciliation', admin, 'POST', { customerId: 'c-a', from: '2026-11-01', to: '2026-11-30', message: 'Kasım mutabakatı' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const st = r.body.statement;
  assert.equal(st.status, 'DRAFT');
  assert.equal(st.movementCount, 3);
  assert.deepEqual(st.balances, snap.balances);
  const balAfter = (() => { const c = storage.getState().customers.find(x => x.id === 'c-a')!; return [c.balance, c.totalDebit, c.totalCredit]; })();
  assert.deepEqual(balAfter, balBefore, 'cari bakiye DEĞİŞMEZ');
  assert.equal(JSON.stringify(storage.getState().currentTransactions), txBefore, 'cari hareketler DEĞİŞMEZ');

  // DRAFT public'te GÖRÜNMEZ
  r = await call(`/api/v1/reconciliation-public/${st.publicToken}`, null);
  assert.equal(r.status, 404, 'DRAFT beyan public görünmez');

  // DRAFT → SENT
  r = await call(`/api/v1/reconciliation/${st.id}/send`, admin, 'POST', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.statement.status, 'SENT');
  assert.ok(r.body.publicPath.includes(st.publicToken));
  // ikinci kez gönderilemez
  r = await call(`/api/v1/reconciliation/${st.id}/send`, admin, 'POST', {});
  assert.equal(r.status, 409, 'SENT iken tekrar gönderim 409');

  // Public görünür
  r = await call(`/api/v1/reconciliation-public/${st.publicToken}`, null);
  assert.equal(r.status, 200);
  assert.equal(r.body.statement.status, 'SENT');
  assert.equal(r.body.statement.customerTitle, 'Cari A');
  assert.equal(r.body.statement.publicToken, undefined, 'public yanıt token TAŞIMAZ');
  // yanlış token 404
  r = await call('/api/v1/reconciliation-public/yanlis-token', null);
  assert.equal(r.status, 404);

  // Karşı taraf onaylar → CONFIRMED; ikinci yanıt 409
  r = await call(`/api/v1/reconciliation-public/${st.publicToken}/respond`, null, 'POST', { decision: 'CONFIRM', name: 'Ali Veli', note: 'uygun' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.status, 'CONFIRMED');
  r = await call(`/api/v1/reconciliation-public/${st.publicToken}/respond`, null, 'POST', { decision: 'DISPUTE' });
  assert.equal(r.status, 409, 'onaylanmış beyana ikinci yanıt 409');
  r = await call(`/api/v1/reconciliation-public/${st.publicToken}/respond`, null, 'POST', { decision: 'WRONG' });
  assert.equal(r.status, 400, 'geçersiz karar 400');

  // Tenant izolasyonu: B listesinde yok; gönderemez/iptal edemez
  r = await call('/api/v1/reconciliation', beta);
  assert.equal(r.body.statements.length, 0, 'B, A beyanlarını görmez');
  r = await call(`/api/v1/reconciliation/${st.id}`, beta);
  assert.equal(r.status, 404);
  r = await call(`/api/v1/reconciliation/${st.id}/cancel`, beta, 'POST', {});
  assert.equal(r.status, 404);

  // CONFIRMED → CANCELLED (izinli), sonra başka geçiş yok
  r = await call(`/api/v1/reconciliation/${st.id}/cancel`, admin, 'POST', {});
  assert.equal(r.status, 200);
  assert.equal(r.body.statement.status, 'CANCELLED');
  r = await call(`/api/v1/reconciliation/${st.id}/send`, admin, 'POST', {});
  assert.equal(r.status, 409, 'CANCELLED gönderilemez');
  r = await call(`/api/v1/reconciliation-public/${st.publicToken}`, null);
  assert.equal(r.status, 404, 'CANCELLED public görünmez');

  // Özet: durum sayıları
  const sum = summarizeReconciliations(storage.getState(), A);
  assert.equal(sum.total, 1);
  assert.equal(sum.byStatus.CANCELLED, 1);

  console.log('Reconciliation (e-Mutabakat): validation, letter-scoped currency snapshot, no balance change, status transitions, public token lifecycle, tenant isolation, authz PASS.');
} finally {
  await new Promise<void>(r => server.close(() => r()));
}
