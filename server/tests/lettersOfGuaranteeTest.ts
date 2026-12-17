/**
 * İŞBEY CLOUD — TEMİNAT MEKTUBU TESTİ (2026-12-16 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Doğrulama: yön/tür/tutar/bitiş tarihi zorunlu; bitiş < düzenleme → 400;
 *     para birimi 3 harf; geçersiz durum → 400.
 *  2. Durum geçişleri: ACTIVE → RETURNED/CASHED/CANCELLED; kapalı durumdan
 *     geri dönüş YOK (409); kendine geçiş YOK.
 *  3. Silme: yalnız kapanmış kayıt silinir; ACTIVE silme → 409.
 *  4. Özet: alınan/verilen toplamları yalnız ACTIVE'lerden; süre dolmuş
 *     ACTIVE → expired işareti ve expiredCount.
 *  5. Tenant izolasyonu + yetki: auth yok 401; yazma cash.create ister.
 *  6. DOĞRULAMA: teminat kaydı cari/kasa/banka BAKİYESİNİ değiştirmez.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'lettersOfGuaranteeTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole lettersOfGuaranteeTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'letters-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1LettersOfGuaranteeRouter } = await import('../routes/v1/lettersOfGuarantee');
const { validateLetterInput, summarizeLetters } = await import('../services/letterOfGuarantee');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-lg-a', B = 'tnt-lg-b';

// ── Saf doğrulama ────────────────────────────────────────────────────────────
const v = (o: Record<string, unknown>) => validateLetterInput(o as never, '2026-12-01');
assert.equal(v({ direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: 1000, issueDate: '2026-01-01', expiryDate: '2027-01-01' }).ok, true);
assert.equal(v({ direction: 'X', type: 'TEMINAT_MEKTUBU', amount: 1000, expiryDate: '2027-01-01' }).ok, false);
assert.equal(v({ direction: 'RECEIVED', type: 'YOK', amount: 1000, expiryDate: '2027-01-01' }).ok, false);
assert.equal(v({ direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: 0, expiryDate: '2027-01-01' }).ok, false);
assert.equal(v({ direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: -5, expiryDate: '2027-01-01' }).ok, false);
assert.equal(v({ direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: 100, expiryDate: '2025-01-01' }).ok, false, 'bitiş < düzenleme reddi');
assert.equal(v({ direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: 100, expiryDate: '2026-13-45' }).ok, false, 'gerçek olmayan tarih reddi');
assert.equal(v({ direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: 100, expiryDate: '2027-01-01', currency: 'TL' }).ok, false, '3 harf olmayan para birimi reddi');
assert.equal(v({ direction: 'ISSUED', type: 'BANKA_TEMINATI', amount: 100, expiryDate: '2027-01-01', currency: 'usd' }).normalized?.currency, 'USD', 'para birimi büyütülür');
assert.equal(v({ direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: 100, expiryDate: '2027-01-01' }).normalized?.status, 'ACTIVE');

const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'lg-admin', username: 'lg-admin', fullName: 'LG Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'lg-rapor', username: 'lg-rapor', fullName: 'LG Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'lg-beta', username: 'lg-beta', fullName: 'LG Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.lettersOfGuarantee = [];
  db.customers = [{ id: 'c-lg', tenantId: A, code: 'C1', title: 'Müşteri LG', type: 'CUSTOMER', balance: 1111, totalDebit: 1111, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never];
  db.currentTransactions = [{ id: 'ctx-lg-1', tenantId: A, customerId: 'c-lg', customerCode: 'C1', customerTitle: 'Müşteri LG', documentNo: 'ACC-1', documentType: 'DEBIT_VOUCHER', date: '2026-01-01', debit: 1111, credit: 0, balance: 1111, description: 'açılış', userId: 'lg-admin', createdAt: now } as never];
  db.cashRegisters = [{ id: 'cash-lg', tenantId: A, name: 'Kasa', code: 'K1', isDefault: true, balance: 5000, currency: 'TRY', active: true } as never];
  db.bankAccounts = [{ id: 'bank-lg', tenantId: A, bankName: 'X', accountName: 'TL', accountNo: '1', branchName: 'M', iban: 'TR00', currency: 'TRY', balance: 9000, isDefault: true, active: true } as never];
});

// ── HTTP ────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/v1/letters-of-guarantee', v1LettersOfGuaranteeRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('lg-admin', A), rapor = tok('lg-rapor', A), beta = tok('lg-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

const balancesBefore = () => {
  const db = storage.getState();
  return JSON.stringify({ c: db.customers.map(x => x.balance), k: db.cashRegisters.map(x => x.balance), b: db.bankAccounts.map(x => x.balance) });
};

try {
  assert.equal((await call('/api/v1/letters-of-guarantee', null)).status, 401, 'token yok → 401');

  // Alınan teminat
  let r = await call('/api/v1/letters-of-guarantee', admin, 'POST', { direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: 250000, currency: 'TRY', issueDate: '2026-11-01', expiryDate: '2027-11-01', bankName: 'Garanti BBVA', customerId: 'c-lg' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const l1 = r.body.letter;
  assert.equal(l1.status, 'ACTIVE'); assert.equal(l1.customerTitle, 'Müşteri LG', 'cari adı karttan okunur');
  assert.equal(balancesBefore(), JSON.stringify({ c: [1111], k: [5000], b: [9000] }), 'teminat bakiyeleri DEĞİŞTİRMEZ');

  // Verilen teminat
  r = await call('/api/v1/letters-of-guarantee', admin, 'POST', { direction: 'ISSUED', type: 'BANKA_TEMINAT_MEKTUBU', amount: 100000, currency: 'USD', issueDate: '2026-11-15', expiryDate: '2027-05-15', bankName: 'İş Bankası' });
  assert.equal(r.status, 201);
  const l2 = r.body.letter;
  assert.equal(l2.currency, 'USD');

  // Süresi geçmiş yürürlükteki mektup (bitiş 2026-11-30, mevcut test tarihi için expiry'ye göre hesaplanır)
  r = await call('/api/v1/letters-of-guarantee', admin, 'POST', { direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: 5000, issueDate: '2025-01-01', expiryDate: '2026-01-31', bankName: 'Eski Banka' });
  assert.equal(r.status, 201);
  assert.equal(r.body.letter.status, 'ACTIVE');

  // Geçersiz kayıtlar
  r = await call('/api/v1/letters-of-guarantee', admin, 'POST', { direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: -5, expiryDate: '2027-01-01' });
  assert.equal(r.status, 400);
  r = await call('/api/v1/letters-of-guarantee', admin, 'POST', { direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: 100, issueDate: '2026-06-01', expiryDate: '2026-01-01' });
  assert.equal(r.status, 400, 'bitiş < düzenleme → 400');
  r = await call('/api/v1/letters-of-guarantee', admin, 'POST', { direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: 100, expiryDate: '2027-01-01', customerId: 'yok' });
  assert.equal(r.status, 404, 'olmayan cari → 404');

  // RAPOR rolü yazamaz (yalnız okur)
  r = await call('/api/v1/letters-of-guarantee', rapor, 'POST', { direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: 100, expiryDate: '2027-01-01' });
  assert.equal(r.status, 403, 'RAPOR yazamaz');

  // Liste + özet
  r = await call('/api/v1/letters-of-guarantee', admin);
  assert.equal(r.status, 200);
  assert.equal(r.body.letters.length, 3);
  assert.equal(r.body.totals.receivedAmount, 255000, 'alınan toplam (yalnız ACTIVE)');
  assert.equal(r.body.totals.issuedAmount, 100000);
  assert.equal(r.body.totals.expiredCount, 1, 'süresi geçmiş yürürlükteki mektup sayısı');
  // yön filtresi
  r = await call('/api/v1/letters-of-guarantee?direction=ISSUED', admin);
  assert.equal(r.body.letters.length, 1);
  assert.equal(r.body.letters[0].id, l2.id);
  // geçersiz filtre → 400
  r = await call('/api/v1/letters-of-guarantee?direction=WRONG', admin);
  assert.equal(r.status, 400);

  // Durum geçişi
  r = await call(`/api/v1/letters-of-guarantee/${l1.id}/status`, admin, 'PATCH', { status: 'RETURNED' });
  assert.equal(r.status, 200);
  assert.equal(r.body.letter.status, 'RETURNED');
  assert.equal(r.body.letter.statusChangeDate.length > 0, true);
  // geri dönüş yok (409)
  r = await call(`/api/v1/letters-of-guarantee/${l1.id}/status`, admin, 'PATCH', { status: 'ACTIVE' });
  assert.equal(r.status, 409);
  r = await call(`/api/v1/letters-of-guarantee/${l1.id}/status`, admin, 'PATCH', { status: 'RETURNED' });
  assert.equal(r.status, 409, 'aynı duruma geçiş yok');
  r = await call(`/api/v1/letters-of-guarantee/${l2.id}/status`, admin, 'PATCH', { status: 'HACK' });
  assert.equal(r.status, 400);

  // Özet artık RETURNED'ı dışlar
  r = await call('/api/v1/letters-of-guarantee?direction=RECEIVED', admin);
  assert.equal(r.body.totals.receivedAmount, 5000, 'iade edilen alınan toplamdan düşer (yalnız ACTIVE)');
  assert.equal(r.body.letters.length, 2);

  // Silme: ACTIVE silinmez → 409; RETURNED silinir
  r = await call(`/api/v1/letters-of-guarantee/${l2.id}`, admin, 'DELETE');
  assert.equal(r.status, 409, 'yürürlükteki silinemez');
  r = await call(`/api/v1/letters-of-guarantee/${l1.id}`, admin, 'DELETE');
  assert.equal(r.status, 200);
  r = await call('/api/v1/letters-of-guarantee', admin);
  assert.equal(r.body.letters.length, 2, 'silinen listede yok');

  // Tenant izolasyonu
  r = await call('/api/v1/letters-of-guarantee', beta);
  assert.equal(r.body.letters.length, 0, 'B, A mektuplarını göremez');
  r = await call(`/api/v1/letters-of-guarantee/${l2.id}/status`, beta, 'PATCH', { status: 'CANCELLED' });
  assert.equal(r.status, 404, 'B, A mektubunu değiştiremez');
  r = await call('/api/v1/letters-of-guarantee', beta, 'POST', { direction: 'RECEIVED', type: 'TEMINAT_MEKTUBU', amount: 900, expiryDate: '2027-01-01' });
  assert.equal(r.status, 201);
  r = await call('/api/v1/letters-of-guarantee', admin);
  assert.ok(!r.body.letters.some((x: { amount: number }) => x.amount === 900), 'A, B mektubunu görmez');

  // Bakiyeler hâlâ değişmedi
  assert.equal(balancesBefore(), JSON.stringify({ c: [1111], k: [5000], b: [9000] }), 'tüm akış boyunca bakiyeler değişmedi');

  // Saf özet
  const sum = summarizeLetters(storage.getState(), A, { today: '2026-12-01' });
  assert.ok(sum.totals.count >= 2);
  console.log('Letters of guarantee: validation, status transitions, delete guard, totals (ACTIVE only), expired flag, tenant isolation, authz and balance-neutrality PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
