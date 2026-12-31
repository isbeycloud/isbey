/**
 * İŞBEY CLOUD — ÖDEME EMRİ FİŞİ / ÖDEME PLANI TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Doğrulama: yön, cari, tarih, kalem (açıklama+tutar) → geçersiz 400.
 *  2. Cari tipi: ödeme emri yalnız tedarikçi/BOTH; tahsilat emri yalnız müşteri/BOTH.
 *  3. Fiş oluşturmak bakiye DEĞİŞTİRMEZ (kasa, banka, cari hareket sayısı).
 *  4. Uygulama: tek kasa/banka + cari hareketi; bakiye doğru yönde değişir.
 *  5. Çift uygulama 409; iptal edilmiş fiş uygulanamaz 409; uygulanmış iptal 409.
 *  6. Kasa/banka yetersizse 409 (negatif bakiye izni kapalıyken).
 *  7. Taksit planına bağlama (geçerli/iptal).
 *  8. Tenant izolasyonu + yetki: 401/403; B firması A fişini göremez/uygulayamaz.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'paymentOrderSlipTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole paymentOrderSlipTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'payment-order-slip-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { v1PaymentOrderSlipsRouter } = await import('../routes/v1/paymentOrderSlips');
const { parsePaymentOrderSlip, slipTotal } = await import('../services/paymentOrderSlip');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-po-a', B = 'tnt-po-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.users = [
    { id: 'po-admin', username: 'po-admin', fullName: 'PO Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'po-rapor', username: 'po-rapor', fullName: 'PO Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'po-beta', username: 'po-beta', fullName: 'PO Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.customers = [
    { id: 'c-po-sup', tenantId: A, code: 'SUP1', title: 'Tedarikçi Bir', type: 'SUPPLIER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, currency: 'TRY', createdAt: now, updatedAt: now },
    { id: 'c-po-cus', tenantId: A, code: 'CUS1', title: 'Müşteri Bir', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, currency: 'TRY', createdAt: now, updatedAt: now },
    { id: 'c-po-pasif', tenantId: A, code: 'PAS', title: 'Pasif Tedarikçi', type: 'SUPPLIER', balance: 0, totalDebit: 0, totalCredit: 0, active: false, currency: 'TRY', createdAt: now, updatedAt: now },
    { id: 'c-po-beta', tenantId: B, code: 'BS', title: 'Beta Tedarikçi', type: 'SUPPLIER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, currency: 'TRY', createdAt: now, updatedAt: now },
  ] as never;
  db.cashRegisters = [{ id: 'cash-po', tenantId: A, name: 'TL Kasa', code: 'K1', isDefault: true, balance: 10000, openingBalance: 10000, currency: 'TRY', active: true } as never];
  db.bankAccounts = [{ id: 'bank-po', tenantId: A, bankName: 'X Bank', accountName: 'TL', accountNo: '1', branchName: 'M', iban: 'TR0', currency: 'TRY', balance: 20000, openingBalance: 20000, isDefault: true, active: true } as never];
  db.currentTransactions = [];
  db.cashTransactions = [];
  db.bankTransactions = [];
  db.paymentOrderSlips = [];
  db.installmentPlans = [
    { id: 'plan-po-1', tenantId: A, documentNo: 'INS-1', direction: 'PAYABLE', currency: 'TRY', totalAmount: 1000, firstDueDate: '2026-01-10', installmentCount: 2, installments: [], customerId: 'c-po-sup', userId: 'po-admin', createdAt: now, updatedAt: now } as never,
    { id: 'plan-po-cancel', tenantId: A, documentNo: 'INS-2', direction: 'PAYABLE', currency: 'TRY', totalAmount: 500, firstDueDate: '2026-01-10', installmentCount: 1, installments: [], customerId: 'c-po-sup', isCancelled: true, userId: 'po-admin', createdAt: now, updatedAt: now } as never,
  ];
});

// ── Saf doğrulama ───────────────────────────────────────────────────────────
const ok = { direction: 'PAYMENT', customerId: 'c-po-sup', plannedDate: '2026-01-15', items: [{ description: 'Ocak alış', amount: 500 }, { description: 'Kargo', amount: 100 }] };
assert.equal(parsePaymentOrderSlip(ok, '2026-12-17').items.length, 2);
assert.equal(slipTotal(parsePaymentOrderSlip(ok, '2026-12-17').items), 600);
const bad = (o: any) => { let threw = false; try { parsePaymentOrderSlip(o, '2026-12-17'); } catch (e: any) { threw = e.statusCode === 400; } return threw; };
assert.equal(bad({ ...ok, direction: 'X' }), true);
assert.equal(bad({ ...ok, customerId: '' }), true);
assert.equal(bad({ ...ok, plannedDate: '2026-13-01' }), true);
assert.equal(bad({ ...ok, items: [] }), true);
assert.equal(bad({ ...ok, items: [{ description: '', amount: 10 }] }), true);
assert.equal(bad({ ...ok, items: [{ description: 'x', amount: 0 }] }), true);
assert.equal(bad({ ...ok, items: [{ description: 'x', amount: 1.234 }] }), true);
assert.equal(bad({ ...ok, items: [{ description: 'x', amount: 10, dueDate: '2026-13-01' }] }), true);
assert.equal(parsePaymentOrderSlip({ ...ok, plannedDate: undefined }, '2026-12-17').plannedDate, '2026-12-17', 'tarih boşsa bugün');

// ── HTTP ────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/v1/payment-order-slips', v1PaymentOrderSlipsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('po-admin', A), rapor = tok('po-rapor', A), beta = tok('po-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const snapshot = () => JSON.stringify({
  cash: storage.getState().cashRegisters.map((c: any) => c.balance),
  bank: storage.getState().bankAccounts.map((b: any) => b.balance),
  ctx: storage.getState().currentTransactions.length,
});
const before = snapshot();

try {
  assert.equal((await call('/api/v1/payment-order-slips', null)).status, 401, 'token yok → 401');

  // Fiş oluştur (ödeme emri, 600 TL) — bakiye değişmez
  let r = await call('/api/v1/payment-order-slips', admin, 'POST', { ...ok, items: [{ description: 'Ocak alış', amount: 500 }, { description: 'Kargo', amount: 100 }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const slip = r.body.slip;
  assert.match(slip.documentNo, new RegExp(`^PAY-${new Date().getFullYear()}-[0-9]{6}$`));
  assert.equal(slip.status, 'PLANNED'); assert.equal(slip.totalAmount, 600);
  assert.equal(snapshot(), before, 'fiş oluşturmak bakiyeyi değiştirmez');
  r = await call('/api/v1/payment-order-slips', admin, 'POST', { ...ok, currency: 'USD', installmentPlanId: 'plan-po-1' });
  assert.equal(r.status, 409, 'farklı dövizdeki taksit planına bağlanamaz');
  r = await call('/api/v1/payment-order-slips', admin, 'POST', { ...ok, currency: 'USD' });
  const foreignSlip = r.body.slip;
  for (const account of [{ cashRegisterId: 'cash-po' }, { bankAccountId: 'bank-po' }]) {
    r = await call(`/api/v1/payment-order-slips/${foreignSlip.id}/apply`, admin, 'POST', account);
    assert.equal(r.status, 409, 'USD fiş TRY hesabına uygulanamaz');
    assert.equal(snapshot(), before, 'hatalı kur işleminde bakiye değişmez');
  }

  // Yanlış cari tipi
  r = await call('/api/v1/payment-order-slips', admin, 'POST', { ...ok, customerId: 'c-po-cus' });
  assert.equal(r.status, 400, 'müşteri kartına ödeme emri düzenlenemez');
  r = await call('/api/v1/payment-order-slips', admin, 'POST', { ...ok, direction: 'COLLECTION', customerId: 'c-po-sup' });
  assert.equal(r.status, 400, 'tedarikçi kartına tahsilat emri düzenlenemez');
  // Olmayan cari / iptal plan / yanlış tenant
  r = await call('/api/v1/payment-order-slips', admin, 'POST', { ...ok, customerId: 'yok' });
  assert.equal(r.status, 404);
  r = await call('/api/v1/payment-order-slips', admin, 'POST', { ...ok, installmentPlanId: 'plan-po-cancel' });
  assert.equal(r.status, 409, 'iptal plana bağlanamaz');
  r = await call('/api/v1/payment-order-slips', admin, 'POST', { ...ok, installmentPlanId: 'plan-po-1' });
  assert.equal(r.status, 201, 'geçerli plana bağlanır'); assert.equal(r.body.slip.installmentPlanId, 'plan-po-1');

  // RAPOR yazamaz
  r = await call('/api/v1/payment-order-slips', rapor, 'POST', ok);
  assert.equal(r.status, 403);

  // Kasadan uygula: 600 çıkış, cari borç 600
  r = await call(`/api/v1/payment-order-slips/${slip.id}/apply`, admin, 'POST', { cashRegisterId: 'cash-po', date: '2026-01-15' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.slip.status, 'APPLIED');
  assert.equal(storage.getState().cashRegisters[0].balance, 9400, 'kasa 600 azaldı');
  assert.equal(storage.getState().currentTransactions.length, 1);
  const ctx = storage.getState().currentTransactions[0];
  assert.equal(ctx.debit, 600); assert.equal(ctx.credit, 0); assert.equal(ctx.documentType, 'PAYMENT');
  assert.equal(ctx.currency, 'TRY');
  assert.equal(storage.getState().bankAccounts[0].balance, 20000, 'banka değişmedi');

  // Çift uygulama 409; uygulanmış iptal 409
  r = await call(`/api/v1/payment-order-slips/${slip.id}/apply`, admin, 'POST', { bankAccountId: 'bank-po' });
  assert.equal(r.status, 409);
  r = await call(`/api/v1/payment-order-slips/${slip.id}`, admin, 'DELETE', { reason: 'x' });
  assert.equal(r.status, 409);

  // Tahsilat emri (müşteri) — bankadan giriş
  r = await call('/api/v1/payment-order-slips', admin, 'POST', { direction: 'COLLECTION', customerId: 'c-po-cus', plannedDate: '2026-02-01', items: [{ description: 'Şubat tahsilat', amount: 1500 }] });
  assert.equal(r.status, 201); const slip2 = r.body.slip;
  r = await call(`/api/v1/payment-order-slips/${slip2.id}/apply`, admin, 'POST', { bankAccountId: 'bank-po', date: '2026-02-01' });
  assert.equal(r.status, 200);
  assert.equal(storage.getState().bankAccounts[0].balance, 21500, 'banka 1500 arttı');
  const ctx2 = storage.getState().currentTransactions.find((t: any) => t.documentNo === slip2.documentNo);
  assert.equal(ctx2.credit, 1500, 'cari alacaklandı');

  // Hesap seçilmedi → 400
  r = await call('/api/v1/payment-order-slips', admin, 'POST', { ...ok, customerId: 'c-po-sup' });
  const slip3 = r.body.slip;
  r = await call(`/api/v1/payment-order-slips/${slip3.id}/apply`, admin, 'POST', {});
  assert.equal(r.status, 400);
  // Yetersiz bakiye → 409
  r = await call('/api/v1/payment-order-slips', admin, 'POST', { ...ok, customerId: 'c-po-sup', items: [{ description: 'Büyük ödeme', amount: 99999 }] });
  const slipBig = r.body.slip;
  r = await call(`/api/v1/payment-order-slips/${slipBig.id}/apply`, admin, 'POST', { cashRegisterId: 'cash-po' });
  assert.equal(r.status, 409, 'kasa yetersiz');
  assert.equal(storage.getState().cashRegisters[0].balance, 9400, 'başarısız uygulama bakiyeyi değiştirmez');

  // İptal (uygulanmamış) → sonrasında uygulanamaz
  r = await call(`/api/v1/payment-order-slips/${slip3.id}`, admin, 'DELETE', { reason: 'Vazgeçildi' });
  assert.equal(r.status, 200); assert.equal(r.body.slip.status, 'CANCELLED');
  r = await call(`/api/v1/payment-order-slips/${slip3.id}/apply`, admin, 'POST', { cashRegisterId: 'cash-po' });
  assert.equal(r.status, 409);
  r = await call(`/api/v1/payment-order-slips/${slip3.id}`, admin, 'DELETE');
  assert.equal(r.status, 409, 'ikinci iptal');

  // Pasif cariye uygulama → 409 (oluşturma aktif olmadığı için cari açılamaz; doğrudan test)
  r = await call('/api/v1/payment-order-slips', admin, 'POST', { ...ok, customerId: 'c-po-pasif' });
  assert.equal(r.status, 201);
  r = await call(`/api/v1/payment-order-slips/${r.body.slip.id}/apply`, admin, 'POST', { cashRegisterId: 'cash-po' });
  assert.equal(r.status, 409, 'pasif cariye uygulanamaz');

  // Liste + filtre
  r = await call('/api/v1/payment-order-slips', admin);
  assert.ok(r.body.slips.length >= 5);
  r = await call('/api/v1/payment-order-slips?status=APPLIED', admin);
  assert.equal(r.body.slips.length, 2);
  r = await call('/api/v1/payment-order-slips?direction=COLLECTION', admin);
  assert.ok(r.body.slips.every((s: any) => s.direction === 'COLLECTION'));
  r = await call('/api/v1/payment-order-slips?status=WRONG', admin);
  assert.equal(r.status, 400);

  // Tenant izolasyonu
  r = await call('/api/v1/payment-order-slips', beta);
  assert.equal(r.body.slips.length, 0, 'B, A fişlerini göremez');
  r = await call(`/api/v1/payment-order-slips/${slip2.id}`, beta);
  assert.equal(r.status, 404);
  r = await call(`/api/v1/payment-order-slips/${slip2.id}`, beta, 'DELETE');
  assert.equal(r.status, 404);
  r = await call('/api/v1/payment-order-slips', beta, 'POST', { ...ok, customerId: 'c-po-beta' });
  assert.equal(r.status, 201);
  assert.equal((await call('/api/v1/payment-order-slips', admin)).body.slips.some((s: any) => s.id === r.body.slip.id), false, 'A, B fişini görmez');

  // RAPOR okuyabilir
  assert.equal((await call('/api/v1/payment-order-slips', rapor)).status, 200);

  console.log('Payment order slips: validation, customer type guards, plan create (balance-neutral), single apply (cash/bank + current), double-apply/cancel guards, insufficient balance, plan link, tenant isolation, authz PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
