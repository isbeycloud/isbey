/**
 * İŞBEY CLOUD — TAKSİT PLANI + ÇEK KISMİ TAHSİL TESTİ (2026-12-16 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Plan üretimi: eşit bölünme + son taksit bakiyeyi alır (toplam birebir).
 *  2. Doğrulama: yön/toplam/tarih/sayı/aralık; geçersiz → 400.
 *  3. Ödeme: yalnız bir kasa/banka; bakiyeden fazla ödeme reddi (400);
 *     ödeme kasa/banka + cari hareketi üretir ve taksit paidAmount artar.
 *  4. Durum türetimi: PAID / PARTIAL / OVERDUE / CANCELLED.
 *  5. Upcoming listesi: ödenmemişler, tarih/direction filtreleri, totals.
 *  6. İptal: ödemesi yapılmış plan iptal EDİLEMEZ (409); iptal plana ödeme yapılamaz.
 *  7. Çek kısmi tahsil: amount sınır kontrolü; kalan 0'a inince COLLECTED/PAID;
 *     tam kapanış yalnız kalan bakiyeyi işler (çift tahsil yok).
 *  8. Tenant izolasyonu + yetki: 401/403; bakiye değişmezliği (plan oluşturma).
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'installmentsTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole installmentsTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'installments-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1InstallmentsRouter } = await import('../routes/v1/installments');
const { checksRouter } = await import('../routes/checks');
const { buildInstallments, validatePlanInput, installmentState, upcomingInstallments } = await import('../services/installments');
const { migrateMemberships } = await import('../security/memberships');

// ── Saf: takvim üretimi ──────────────────────────────────────────────────────
const cal1 = buildInstallments(1000, 3, '2026-01-15');
assert.deepEqual(cal1.map(i => i.amount), [333.33, 333.33, 333.34], 'eşit bölünme, son taksit farkı');
assert.equal(cal1.reduce((s, i) => s + i.amount, 0), 1000);
assert.deepEqual(cal1.map(i => i.dueDate), ['2026-01-15', '2026-02-14', '2026-03-16'], '30 gün aralıklı');
const cal2 = buildInstallments(100, 2, '2026-01-31', { intervalMonths: 1 });
assert.equal(cal2[1].dueDate, '2026-02-28', 'ay sonu kırpma (31 Oca → 28 Şub)');
assert.equal(cal2[1].amount, 50);
const cal3 = buildInstallments(100, 1, '2026-06-01');
assert.equal(cal3.length, 1); assert.equal(cal3[0].amount, 100);

// Doğrulama
assert.equal(validatePlanInput({ direction: 'RECEIVABLE', totalAmount: 100, firstDueDate: '2026-01-01', installmentCount: 2 }, '2026-01-01').ok, true);
assert.equal(validatePlanInput({ direction: 'X', totalAmount: 100, firstDueDate: '2026-01-01', installmentCount: 2 }, '2026-01-01').ok, false);
assert.equal(validatePlanInput({ direction: 'PAYABLE', totalAmount: 0, firstDueDate: '2026-01-01', installmentCount: 2 }, '2026-01-01').ok, false);
assert.equal(validatePlanInput({ direction: 'PAYABLE', totalAmount: 100, firstDueDate: '2026-13-01', installmentCount: 2 }, '2026-01-01').ok, false);
assert.equal(validatePlanInput({ direction: 'PAYABLE', totalAmount: 100, firstDueDate: '2026-01-01', installmentCount: 0 }, '2026-01-01').ok, false);
assert.equal(validatePlanInput({ direction: 'PAYABLE', totalAmount: 100, firstDueDate: '2026-01-01', installmentCount: 61 }, '2026-01-01').ok, false);
assert.equal(validatePlanInput({ direction: 'PAYABLE', totalAmount: 100, firstDueDate: '2026-01-01', installmentCount: 2, intervalDays: 0 }, '2026-01-01').ok, false);

const A = 'tnt-inst-a', B = 'tnt-inst-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'inst-admin', username: 'inst-admin', fullName: 'Inst Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'inst-rapor', username: 'inst-rapor', fullName: 'Inst Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'inst-beta', username: 'inst-beta', fullName: 'Inst Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [];
  db.customers = [
    { id: 'c-inst-m', tenantId: A, code: 'CM', title: 'Müşteri Inst', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now },
    { id: 'c-inst-t', tenantId: A, code: 'CT', title: 'Tedarikçi Inst', type: 'SUPPLIER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now },
  ] as never;
  db.cashRegisters = [{ id: 'cash-inst', tenantId: A, name: 'Kasa', code: 'K1', isDefault: true, balance: 100000, currency: 'TRY', active: true, openingBalance: 100000 } as never];
  db.bankAccounts = [{ id: 'bank-inst', tenantId: A, bankName: 'X Bank', accountName: 'TL', accountNo: '1', branchName: 'M', iban: 'TR00', currency: 'TRY', balance: 200000, isDefault: true, active: true, openingBalance: 200000 } as never];
  db.currentTransactions = [];
  db.cashTransactions = [];
  db.bankTransactions = [];
  db.installmentPlans = [];
  db.checksNotes = [{
    id: 'chk-inst-1', tenantId: A, type: 'INCOMING_CHECK', documentNo: 'CEK-T1', bankName: 'X', branchName: '', accountNo: '', checkNumber: '001',
    drawer: 'Müşteri Inst', amount: 1000, issueDate: '2026-01-01', maturityDate: '2026-02-01', customerId: 'c-inst-m', customerTitle: 'Müşteri Inst',
    status: 'IN_PORTFOLIO', userId: 'inst-admin', createdAt: now,
  } as never];
});

const app = express();
app.use(express.json());
app.use('/api/v1/installments', v1InstallmentsRouter);
app.use('/api/checks', checksRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('inst-admin', A), rapor = tok('inst-rapor', A), beta = tok('inst-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const balances = () => JSON.stringify({ k: storage.getState().cashRegisters.map(x => x.balance), b: storage.getState().bankAccounts.map(x => x.balance) });

try {
  assert.equal((await call('/api/v1/installments', null)).status, 401, 'token yok → 401');

  // Plan oluştur (tahsilat): 1000, 3 taksit, aylık
  let r = await call('/api/v1/installments', admin, 'POST', {
    direction: 'RECEIVABLE', totalAmount: 1000, currency: 'TRY', firstDueDate: '2026-01-10', installmentCount: 3, intervalMonths: 1, customerId: 'c-inst-m',
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const plan = r.body.plan;
  assert.equal(plan.installments.length, 3);
  assert.deepEqual(plan.installments.map((i: { amount: number }) => i.amount), [333.33, 333.33, 333.34]);
  assert.deepEqual(plan.installments.map((i: { dueDate: string }) => i.dueDate), ['2026-01-10', '2026-02-10', '2026-03-10']);
  assert.match(plan.documentNo, new RegExp(`^INS-${new Date().getFullYear()}-[0-9]{6}$`));
  assert.equal(balances(), JSON.stringify({ k: [100000], b: [200000] }), 'plan oluşturmak bakiye DEĞİŞTİRMEZ');

  // Geçersizler
  r = await call('/api/v1/installments', admin, 'POST', { direction: 'PAYABLE', totalAmount: 100, firstDueDate: '2026-01-01', installmentCount: 2, customerId: 'c-inst-m' });
  assert.equal(r.status, 400, 'müşteri kartı PAYABLE planın tedarikçisi olamaz');
  r = await call('/api/v1/installments', rapor, 'POST', { direction: 'RECEIVABLE', totalAmount: 100, firstDueDate: '2026-01-01', installmentCount: 2 });
  assert.equal(r.status, 403, 'RAPOR yazamaz');

  // Taksit ödemesi 1: kısmi 100 → PARTIAL; kasa +100; cari hareketi
  const cashBefore = storage.getState().cashRegisters[0].balance;
  r = await call(`/api/v1/installments/${plan.id}/payments/1`, admin, 'POST', { amount: 100, cashRegisterId: 'cash-inst', date: '2026-01-10' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  let inst1 = r.body.plan.installments.find((i: { no: number }) => i.no === 1);
  assert.equal(inst1.paidAmount, 100);
  assert.equal(inst1.state, 'PARTIAL');
  assert.equal(storage.getState().cashRegisters[0].balance, cashBefore + 100, 'kasa tahsilatla arttı');
  assert.equal((storage.getState().currentTransactions || []).length, 1, 'cari hareketi yazıldı');

  // Bakiyeden fazla ödeme reddi
  r = await call(`/api/v1/installments/${plan.id}/payments/1`, admin, 'POST', { amount: 300, cashRegisterId: 'cash-inst' });
  assert.equal(r.status, 400, 'kalan 233.33ü aşan ödeme reddedilir');
  // Tamamlayan ödeme: kalan 233.33
  r = await call(`/api/v1/installments/${plan.id}/payments/1`, admin, 'POST', { amount: 233.33, cashRegisterId: 'cash-inst', date: '2026-01-15' });
  assert.equal(r.status, 200);
  inst1 = r.body.plan.installments.find((i: { no: number }) => i.no === 1);
  assert.equal(inst1.state, 'PAID');
  // Durum hesabı takipte: paidAmount kısmı
  assert.equal(r.body.plan.summary.paidCount, 1);

  // 2. taksit: bankadan tahsilat maaş
  r = await call(`/api/v1/installments/${plan.id}/payments/2`, admin, 'POST', { amount: 333.33, bankAccountId: 'bank-inst', date: '2026-02-10' });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  // Upcoming listesi
  r = await call('/api/v1/installments/upcoming?from=2026-01-01&to=2026-12-31', admin);
  assert.equal(r.status, 200);
  assert.equal(r.body.rows.length, 1, 'yalnız 3. taksit açık (1 ve 2 ödendi); paid dahil değil');
  assert.equal(r.body.totals[0].remaining, 333.34);
  r = await call('/api/v1/installments/upcoming?direction=PAYABLE', admin);
  assert.equal(r.body.rows.length, 0);
  r = await call('/api/v1/installments/upcoming?from=2027-01-01', admin);
  assert.equal(r.body.rows.length, 0, 'tarih filtresi çalışır');
  r = await call('/api/v1/installments/upcoming?from=2026-13-01', admin);
  assert.equal(r.status, 400);

  // Ödemesi yapılmış plan iptal edilemez
  r = await call(`/api/v1/installments/${plan.id}`, admin, 'DELETE', { reason: 'test' });
  assert.equal(r.status, 409, 'ödeme yapılmış plan iptal edilemez');

  // Ödenmemiş plan iptali
  r = await call('/api/v1/installments', admin, 'POST', { direction: 'PAYABLE', totalAmount: 600, firstDueDate: '2026-03-01', installmentCount: 2, customerId: 'c-inst-t' });
  assert.equal(r.status, 201);
  const plan2 = r.body.plan;
  r = await call(`/api/v1/installments/${plan2.id}`, admin, 'DELETE', { reason: 'Yanlış açıldı' });
  assert.equal(r.status, 200);
  assert.equal(r.body.plan.isCancelled, true);
  // İptal plana ödeme yapılamaz
  r = await call(`/api/v1/installments/${plan2.id}/payments/1`, admin, 'POST', { amount: 100, cashRegisterId: 'cash-inst' });
  assert.equal(r.status, 400);

  // Tenant izolasyonu
  r = await call('/api/v1/installments', beta);
  assert.equal(r.body.plans.length, 0, 'B, A planlarını göremez');
  r = await call(`/api/v1/installments/${plan.id}`, beta);
  assert.equal(r.status, 404);
  r = await call(`/api/v1/installments/${plan.id}/payments/3`, beta, 'POST', { amount: 10, cashRegisterId: 'cash-inst' });
  assert.equal(r.status, 404, 'B, A planına ödeme yapamaz');

  // ── Çek kısmi tahsil ──────────────────────────────────────────────────────
  // CEK-T1: 1000 TL, IN_PORTFOLIO. 400 kısmî tahsil (banka) → PARTIAL durumu yok ama bakiye 600; tam kapatma yalnız 600 işler.
  const bankBefore = storage.getState().bankAccounts[0].balance;
  r = await call('/api/checks/chk-inst-1/partial', admin, 'POST', { amount: 400, bankAccountId: 'bank-inst', date: '2026-01-20' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.checkNote.status, 'IN_PORTFOLIO', 'kısmî tahsilde evrak PORTFÖYDE kalır');
  assert.equal(r.body.remaining, 600);
  assert.equal(storage.getState().bankAccounts[0].balance, bankBefore + 400);
  // kalanı aşan tutar reddi
  r = await call('/api/checks/chk-inst-1/partial', admin, 'POST', { amount: 700, bankAccountId: 'bank-inst' });
  assert.equal(r.status, 400);
  // Tam kapanış (PATCH status COLLECTED): yalnızca kalan 600 işlenir (çift tahsil yok)
  r = await call('/api/checks/chk-inst-1/status', admin, 'PATCH', { status: 'COLLECTED', bankAccountId: 'bank-inst' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.checkNote.status, 'COLLECTED');
  assert.equal(r.body.checkNote.collectedAmount, 1000);
  const chkTxs = (storage.getState().bankTransactions || []).filter(t => t.documentNo === 'CEK-T1');
  assert.equal(chkTxs.length, 2, 'kısmî 400 + bakiye 600 = 2 hareket');
  assert.equal(chkTxs.reduce((s, t) => s + t.amount, 0), 1000, 'toplam tahsil = evrak tutarı (çift yok)');
  // Kapanmış evraka kısmî tahsil yok
  r = await call('/api/checks/chk-inst-1/partial', admin, 'POST', { amount: 1, bankAccountId: 'bank-inst' });
  assert.equal(r.status, 400);

  // Saf durum testleri
  assert.equal(installmentState({ isCancelled: false } as never, { amount: 100, paidAmount: 100, dueDate: '2026-01-01' } as never, '2026-01-02'), 'PAID');
  assert.equal(installmentState({ isCancelled: false } as never, { amount: 100, paidAmount: 0, dueDate: '2026-01-01' } as never, '2026-01-02'), 'OVERDUE');
  assert.equal(installmentState({ isCancelled: true } as never, { amount: 100, paidAmount: 50, dueDate: '2026-01-01' } as never, '2026-01-02'), 'CANCELLED');
  const up = upcomingInstallments(storage.getState(), A, { today: '2026-01-02' });
  assert.ok(up.rows.length >= 1);

  console.log('Installments + check partial payments: plan math, payment guards, account moves, upcoming list, cancel rules, partial close (no double count), tenant isolation and HTTP authz PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
