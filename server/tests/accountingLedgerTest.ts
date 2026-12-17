/**
 * İŞBEY CLOUD — MUHASEBE ÇEKİRDEĞİ TESTİ (2026-12-16 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Satış faturası → 120 BD / 600 AL + 391 AL; alış → 153 BD + 191 BD / 320 AL; iadeler ters.
 *  2. Tevkifatlı alış: 360.01 AL tevkifat kadar; alış iadesi 320 BD / 153 AL + 191 AL.
 *  3. Gider: 770 BD + 191 BD / ödeme hesabı AL (kasa/banka tedarikçi).
 *  4. Kasa/banka hareketi, çek/senet, cari fiş — her biri çift kayıtlı fiş üretir.
 *  5. ÇİFT SAYIM YOK: giderin kasa karşılığı (aynı documentNo EXPENSE) ikinci fiş üretmez.
 *  6. Her fiş borç = alacak; mizan denk (totalDebit = totalCredit, borç bakiye = alacak bakiye).
 *  7. Bilanço: Aktif = Pasif + Özkaynak (fark 0).
 *  8. Gelir tablosu: net satış = brüt − iade; net kâr = brüt kâr − faaliyet giderleri.
 *  9. Kur farkı: tahsilatta kur kazancı 602 AL, kur zararı 656 BD; ödemede tersi. Fiş dengeli.
 * 10. Tek yazım: aynı kaynaktan iki kez fiş yok; iptal fatura fiş üretmez.
 * 11. Tenant izolasyonu: A'nın fişleri B'de görünmez.
 * 12. Yansıtma şablonu değişikliği hesap eşlemesini değiştirir.
 * 13. HTTP: auth yok → 401; RAPOR rolü yazamaz → 403; muhasebe rolleri okur; tenant izole.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'accountingLedgerTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole accountingLedgerTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'accounting-data');

const { storage } = await import('../db/storage');
const { deriveJournal, trialBalance, generalLedger, incomeStatement, balanceSheet, realizedFxDifference, DEFAULT_CHART } = await import('../services/accountingLedger');
const { v1AccountingRouter } = await import('../routes/v1/accounting');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-acc-a', B = 'tnt-acc-b';
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, status: 'ACTIVE', isArchived: false, selectedServicePlanIds: undefined, erpSubscription: { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' } }));
  db.users = [
    { id: 'acc-admin', username: 'acc-admin', fullName: 'Acc Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: new Date().toISOString() },
    { id: 'acc-muh', username: 'acc-muh', fullName: 'Muhasebeci', email: 'm@x.test', role: 'MUHASEBE', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: new Date().toISOString() },
    { id: 'acc-rapor', username: 'acc-rapor', fullName: 'Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: new Date().toISOString() },
    { id: 'acc-b-admin', username: 'acc-b-admin', fullName: 'B Admin', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: new Date().toISOString() },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.customers = [
    { id: 'c-mus', tenantId: A, code: 'MUS1', title: 'Müşteri A', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
    { id: 'c-ted', tenantId: A, code: 'TED1', title: 'Tedarikçi A', type: 'SUPPLIER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
    { id: 'c-b', tenantId: B, code: 'B1', title: 'B Müşterisi', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
  ] as never;
  db.invoices = [];
  db.expenses = [];
  db.cashTransactions = [];
  db.bankTransactions = [];
  db.checksNotes = [];
  db.currentTransactions = [];
  db.accountingTemplates = [];
  db.accountingAccounts = [];
  db.fxDifferenceNotes = [];
  db.cashRegisters = [{ id: 'kasa-a', tenantId: A, name: 'Merkez Kasa', code: 'K1', isDefault: true, balance: 0, currency: 'TRY', active: true } as never];
  db.bankAccounts = [{ id: 'banka-a', tenantId: A, name: 'Banka A', bankName: 'X Bank', accountName: 'TL', accountNo: '1', branchName: 'M', iban: 'TR00', currency: 'TRY', balance: 0, isDefault: true, active: true } as never];
});

const inv = (o: Record<string, unknown>) => ({
  id: 'i-' + Math.random().toString(36).slice(2, 8), tenantId: A, invoiceNo: 'F-1', type: 'SALES', status: 'ACTIVE', customerId: 'c-mus', customerCode: 'MUS1', customerTitle: 'Müşteri A',
  date: '2026-12-01', maturityDate: '2026-12-31', subTotal: 100, totalDiscount: 0, totalVat: 20, grandTotal: 120, paidAmount: 0, paymentStatus: 'UNPAID',
  items: [], userId: 'acc-admin', isDeleted: false, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', ...o,
}) as never;

// ── 1. Temel fişler ─────────────────────────────────────────────────────────
const sales = inv({ id: 'inv-sale', invoiceNo: 'SAT-1', type: 'SALES', subTotal: 100, totalVat: 20, grandTotal: 120 });
const purchase = inv({ id: 'inv-purch', invoiceNo: 'ALI-1', type: 'PURCHASE', customerId: 'c-ted', customerCode: 'TED1', customerTitle: 'Tedarikçi A', subTotal: 200, totalVat: 40, grandTotal: 240 });
const purchaseWithholding = inv({ id: 'inv-pw', invoiceNo: 'ALI-2', type: 'PURCHASE', customerId: 'c-ted', customerCode: 'TED1', customerTitle: 'Tedarikçi A', subTotal: 100, totalVat: 20, totalWithholding: 10, grandTotal: 110 });
const salesReturn = inv({ id: 'inv-sret', invoiceNo: 'IADE-1', type: 'PURCHASE', invoiceCategory: 'IADE', subTotal: 50, totalVat: 10, grandTotal: 60 });
const purchaseReturn = inv({ id: 'inv-pret', invoiceNo: 'IADE-2', type: 'SALES', invoiceCategory: 'IADE', customerId: 'c-ted', customerCode: 'TED1', customerTitle: 'Tedarikçi A', subTotal: 40, totalVat: 8, grandTotal: 48 });
const cancelled = inv({ id: 'inv-cancel', invoiceNo: 'IPTAL-1', status: 'CANCELLED', isDeleted: true });
const proforma = inv({ id: 'inv-pro', invoiceNo: 'PRO-1', type: 'PROFORMA' });
const fxSale = inv({ id: 'inv-fx', invoiceNo: 'SAT-USD', currency: 'USD', exchangeRate: 34, subTotal: 100, totalVat: 20, grandTotal: 120 });

const expCash = { id: 'exp-1', tenantId: A, documentNo: 'GID-1', expenseCategoryId: 'ec', expenseCategoryName: 'Kira', title: 'Ofis kirası', amount: 1000, vatRate: 20, vatAmount: 200, totalAmount: 1200, date: '2026-12-02', paymentMethod: 'CASH', cashRegisterId: 'kasa-a', userId: 'acc-admin', createdAt: '2026-12-02T09:00:00Z' } as never;
const expBank = { id: 'exp-2', tenantId: A, documentNo: 'GID-2', expenseCategoryId: 'ec', expenseCategoryName: 'Elektrik', title: 'Elektrik', amount: 500, vatRate: 20, vatAmount: 100, totalAmount: 600, date: '2026-12-03', paymentMethod: 'BANK', bankAccountId: 'banka-a', userId: 'acc-admin', createdAt: '2026-12-03T09:00:00Z' } as never;
// Giderin kendisiyle aynı documentNo'lu EXPENSE kasa hareketi → İKİNCİ fiş üretmemeli (çift sayım).
const expCashMirror = { id: 'cx-exp-1', tenantId: A, cashRegisterId: 'kasa-a', documentNo: 'GID-1', type: 'EXPENSE', direction: 'OUT', amount: 1200, date: '2026-12-02', description: 'Gider: Ofis kirası (GID-1)', userId: 'acc-admin', createdAt: '2026-12-02T09:00:00Z' } as never;
const cashCollection = { id: 'cx-col-1', tenantId: A, cashRegisterId: 'kasa-a', documentNo: 'THS-1', type: 'COLLECTION', direction: 'IN', amount: 500, date: '2026-12-04', customerId: 'c-mus', description: 'Tahsilat', userId: 'acc-admin', createdAt: '2026-12-04T09:00:00Z' } as never;
const bankPayment = { id: 'bx-pay-1', tenantId: A, bankAccountId: 'banka-a', documentNo: 'ODM-1', type: 'HAVALE_EFT_OUT', direction: 'OUT', amount: 300, date: '2026-12-05', customerId: 'c-ted', description: 'Tedarikçi ödemesi', userId: 'acc-admin', createdAt: '2026-12-05T09:00:00Z' } as never;
const cashToBank = { id: 'cx-tb-1', tenantId: A, cashRegisterId: 'kasa-a', documentNo: 'VRM-1', type: 'TRANSFER_TO_BANK', direction: 'OUT', amount: 100, date: '2026-12-06', description: 'Kasadan bankaya', userId: 'acc-admin', createdAt: '2026-12-06T09:00:00Z' } as never;
const bankFromCash = { id: 'bx-fc-1', tenantId: A, bankAccountId: 'banka-a', documentNo: 'VRM-1', type: 'TRANSFER_FROM_CASH', direction: 'IN', amount: 100, date: '2026-12-06', description: 'Kasadan bankaya', userId: 'acc-admin', createdAt: '2026-12-06T09:00:00Z' } as never;
const checkIn = { id: 'chk-1', tenantId: A, type: 'INCOMING_CHECK', documentNo: 'CEK-1', drawer: 'Müşteri A', amount: 400, issueDate: '2026-12-07', maturityDate: '2026-12-30', customerId: 'c-mus', customerTitle: 'Müşteri A', status: 'IN_PORTFOLIO', userId: 'acc-admin', createdAt: '2026-12-07T09:00:00Z' } as never;
const checkInCollected = { id: 'chk-2', tenantId: A, type: 'INCOMING_PROMISSORY', documentNo: 'SEN-1', drawer: 'Müşteri A', amount: 250, issueDate: '2026-12-01', maturityDate: '2026-12-20', statusChangeDate: '2026-12-08', customerId: 'c-mus', customerTitle: 'Müşteri A', status: 'COLLECTED', collectedBankAccountId: 'banka-a', userId: 'acc-admin', createdAt: '2026-12-01T09:00:00Z' } as never;
const checkOut = { id: 'chk-3', tenantId: A, type: 'OUTGOING_CHECK', documentNo: 'CEK-2', drawer: 'Biz', amount: 150, issueDate: '2026-12-08', maturityDate: '2027-01-08', customerId: 'c-ted', customerTitle: 'Tedarikçi A', status: 'IN_PORTFOLIO', userId: 'acc-admin', createdAt: '2026-12-08T09:00:00Z' } as never;
const debitVoucher = { id: 'av-1', tenantId: A, customerId: 'c-mus', customerCode: 'MUS1', customerTitle: 'Müşteri A', documentNo: 'BD-1', documentType: 'DEBIT_VOUCHER', date: '2026-12-09', debit: 75, credit: 0, balance: 0, description: 'Borç dekontu', userId: 'acc-admin', createdAt: '2026-12-09T09:00:00Z' } as never;
const salesCurTx = { id: 'ctx-sale', tenantId: A, customerId: 'c-mus', customerCode: 'MUS1', customerTitle: 'Müşteri A', documentNo: 'SAT-1', documentType: 'SALES_INVOICE', date: '2026-12-01', debit: 120, credit: 0, balance: 0, description: 'satış', userId: 'acc-admin', createdAt: '2026-12-01T09:00:00Z' } as never;
// B firması gürültüsü — A'da görünmemeli.
const foreignInvoice = inv({ id: 'inv-b', tenantId: B, invoiceNo: 'B-SAT', customerId: 'c-b', subTotal: 999, totalVat: 0, grandTotal: 999 });

storage.update(db => {
  db.invoices = [sales, purchase, purchaseWithholding, salesReturn, purchaseReturn, cancelled, proforma, fxSale, foreignInvoice] as never;
  db.expenses = [expCash, expBank] as never;
  db.cashTransactions = [expCashMirror, cashCollection, cashToBank] as never;
  db.bankTransactions = [bankPayment, bankFromCash] as never;
  db.checksNotes = [checkIn, checkInCollected, checkOut] as never;
  db.currentTransactions = [debitVoucher, salesCurTx] as never;
});

const result = deriveJournal(storage.getState(), A);
const entries = result.entries;
const byKey = new Map(entries.map(e => [e.sourceKey, e]));

// ── 2. Fiş içerikleri ───────────────────────────────────────────────────────
const sale = byKey.get('INV:inv-sale');
assert.ok(sale, 'satış faturası fişi yok');
assert.deepEqual(sale.lines.map(l => [l.accountCode, l.debit, l.credit]), [['120.01', 120, 0], ['600.01', 0, 100], ['391.01', 0, 20]]);
const purch = byKey.get('INV:inv-purch');
assert.deepEqual(purch!.lines.map(l => [l.accountCode, l.debit, l.credit]), [['153.01', 200, 0], ['191.01', 40, 0], ['320.01', 0, 240]]);
const pw = byKey.get('INV:inv-pw');
assert.deepEqual(pw!.lines.map(l => [l.accountCode, l.debit, l.credit]), [['153.01', 100, 0], ['191.01', 20, 0], ['320.01', 0, 110], ['360.01', 0, 10]]);
const sret = byKey.get('INV:inv-sret');
assert.deepEqual(sret!.lines.map(l => [l.accountCode, l.debit, l.credit]), [['610.01', 50, 0], ['391.01', 10, 0], ['120.01', 0, 60]]);
assert.equal(sret!.source, 'SALES_RETURN');
const pret = byKey.get('INV:inv-pret');
assert.deepEqual(pret!.lines.map(l => [l.accountCode, l.debit, l.credit]), [['320.01', 48, 0], ['153.01', 0, 40], ['191.01', 0, 8]]);
assert.equal(pret!.source, 'PURCHASE_RETURN');
assert.equal(byKey.has('INV:inv-cancel'), false, 'iptal fatura fiş üretmemeli');
assert.equal(byKey.has('INV:inv-pro'), false, 'proforma fiş üretmemeli');
assert.ok(result.skipped.some(s => s.documentNo === 'IPTAL-1'), 'iptal fatura atlananlarda görünmeli');

const exp1 = byKey.get('EXP:exp-1')!;
assert.deepEqual(exp1.lines.map(l => [l.accountCode, l.debit, l.credit]), [['770.01', 1000, 0], ['191.01', 200, 0], ['100.01', 0, 1200]]);
const exp2 = byKey.get('EXP:exp-2')!;
assert.deepEqual(exp2.lines.map(l => [l.accountCode, l.debit, l.credit]), [['770.01', 500, 0], ['191.01', 100, 0], ['102.01', 0, 600]]);
assert.equal(byKey.has('CASH:cx-exp-1'), false, 'giderin kasa karşılığı ikinci fiş üretmemeli (çift sayım)');

const col = byKey.get('CASH:cx-col-1')!;
assert.deepEqual(col.lines.map(l => [l.accountCode, l.debit, l.credit]), [['100.01', 500, 0], ['120.01', 0, 500]]);
const bp = byKey.get('BANK:bx-pay-1')!;
assert.deepEqual(bp.lines.map(l => [l.accountCode, l.debit, l.credit]), [['320.01', 300, 0], ['102.01', 0, 300]]);
assert.equal(byKey.get('CASH:cx-tb-1')!.source, 'CASH_BANK_TRANSFER');
assert.equal(byKey.get('BANK:bx-fc-1')!.source, 'CASH_BANK_TRANSFER');

const chk1 = byKey.get('CHK:chk-1')!;
assert.deepEqual(chk1.lines.map(l => [l.accountCode, l.debit, l.credit]), [['131.01', 400, 0], ['120.01', 0, 400]]);
const chk2 = byKey.get('CHK:chk-2:CLOSED')!;
assert.deepEqual(chk2.lines.map(l => [l.accountCode, l.debit, l.credit]), [['102.01', 250, 0], ['121.01', 0, 250]]);
const chk3 = byKey.get('CHK:chk-3')!;
assert.deepEqual(chk3.lines.map(l => [l.accountCode, l.debit, l.credit]), [['320.01', 150, 0], ['331.01', 0, 150]]);
const vch = byKey.get('VCH:av-1')!;
assert.deepEqual(vch.lines.map(l => [l.accountCode, l.debit, l.credit]), [['120.01', 75, 0], ['649.01', 0, 75]]);
assert.equal(entries.some(e => e.sourceKey === 'VCH:ctx-sale'), false, 'fatura cari hareketi ayrıca fişlenmemeli (çift sayım)');

// ── 3. Her fiş dengeli; mizan denk ──────────────────────────────────────────
for (const e of entries) {
  const d = Math.round(e.lines.reduce((s, l) => s + l.debit, 0) * 100) / 100;
  const c = Math.round(e.lines.reduce((s, l) => s + l.credit, 0) * 100) / 100;
  assert.equal(d, c, `${e.sourceKey} dengesiz: ${d} ≠ ${c}`);
  assert.ok(e.lines.length >= 2);
}
const tb = trialBalance(entries, DEFAULT_CHART);
assert.equal(tb.balanced, true, `mizan denk değil: ${tb.totalDebit} ≠ ${tb.totalCredit}`);
assert.equal(tb.totalDebit, tb.totalCredit);
assert.equal(tb.totalBalanceDebit, tb.totalBalanceCredit);

// ── 4. Gelir tablosu ve bilanço ─────────────────────────────────────────────
const inc = incomeStatement(entries);
// Satış geliri 100 (SAT-1) + 100 (SAT-USD), iade 50 → net 150
assert.equal(inc.revenue, 200, `gelir: ${inc.revenue}`);
assert.equal(inc.returnsAndDiscounts, 50);
assert.equal(inc.netRevenue, 150);
assert.equal(inc.netProfit, 150 - inc.operatingExpenses - inc.financialExpenses);
const bs = balanceSheet(entries, DEFAULT_CHART);
assert.equal(bs.balanced, true, `bilanço denk değil (fark ${bs.difference})`);
assert.equal(bs.difference, 0);
assert.equal(bs.assets.total, bs.liabilities.total);

// ── 5. Kebir ────────────────────────────────────────────────────────────────
const ledger120 = generalLedger(entries, '120.01', DEFAULT_CHART);
// 120.01: +120 (SAT-1) −60 (IADE-1) −500 (tahsilat) −400 (alınan çek) +75 (borç dekontu) +120 (SAT-USD)
assert.equal(ledger120.closingDebit - ledger120.closingCredit, 120 - 60 - 500 - 400 + 75 + 120);
assert.equal(ledger120.movements.length, 6);

// ── 6. Tarih aralığı ────────────────────────────────────────────────────────
const dec2 = trialBalance(entries, DEFAULT_CHART, '2026-12-02', '2026-12-02');
assert.deepEqual(dec2.rows.map(r => r.accountCode).sort(), ['100.01', '191.01', '770.01']);
const inc2 = incomeStatement(entries, '2026-12-02', '2026-12-02');
assert.equal(inc2.revenue, 0);

// ── 7. Kur farkı ────────────────────────────────────────────────────────────
const fxGain = realizedFxDifference({ originalAmount: 1000, invoiceRate: 34, paymentRate: 35, isCollection: true }, { tenantId: A, documentNo: 'KF-1', date: '2026-12-10', sourceKey: 'FX:1' });
assert.equal(fxGain.difference, 1000);
assert.equal(fxGain.direction, 'GAIN');
assert.deepEqual(fxGain.journal.lines.map(l => [l.accountCode, l.debit, l.credit]), [['100.01', 35000, 0], ['120.01', 0, 34000], ['602.01', 0, 1000]]);
const fxA = (j: typeof fxGain.journal) => Math.round(j.lines.reduce((s, l) => s + l.debit, 0) * 100) === Math.round(j.lines.reduce((s, l) => s + l.credit, 0) * 100);
assert.ok(fxA(fxGain.journal));
const fxLoss = realizedFxDifference({ originalAmount: 1000, invoiceRate: 34, paymentRate: 33, isCollection: true }, { tenantId: A, documentNo: 'KF-2', date: '2026-12-10', sourceKey: 'FX:2' });
assert.equal(fxLoss.direction, 'LOSS');
assert.equal(fxLoss.difference, -1000);
assert.deepEqual(fxLoss.journal.lines.map(l => [l.accountCode, l.debit, l.credit]), [['100.01', 33000, 0], ['120.01', 0, 34000], ['656.01', 1000, 0]]);
assert.ok(fxA(fxLoss.journal));
// Ödeme: kur yükselirse (34→35) fazla ödeme → zarar (656 BD)
const fxPayLoss = realizedFxDifference({ originalAmount: 500, invoiceRate: 34, paymentRate: 35, isCollection: false }, { tenantId: A, documentNo: 'KF-3', date: '2026-12-10', sourceKey: 'FX:3' });
assert.equal(fxPayLoss.direction, 'LOSS');
assert.deepEqual(fxPayLoss.journal.lines.map(l => [l.accountCode, l.debit, l.credit]), [['320.01', 17000, 0], ['100.01', 0, 17500], ['656.01', 500, 0]]);
// Kısmi tahsilat: 1000 USD'nin 400'ü
const fxPartial = realizedFxDifference({ originalAmount: 1000, invoiceRate: 34, paymentRate: 35, isCollection: true, settledAmount: 400 }, { tenantId: A, documentNo: 'KF-4', date: '2026-12-10', sourceKey: 'FX:4' });
assert.equal(fxPartial.settledAmount, 400);
assert.equal(fxPartial.difference, 400);
assert.equal(fxPartial.bookAmount, 13600);
assert.equal(fxPartial.actualAmount, 14000);
assert.ok(fxA(fxPartial.journal));
// Kur aynı → fark yok, 2 satır
const fxNone = realizedFxDifference({ originalAmount: 100, invoiceRate: 34, paymentRate: 34, isCollection: true }, { tenantId: A, documentNo: 'KF-5', date: '2026-12-10', sourceKey: 'FX:5' });
assert.equal(fxNone.direction, 'NONE');
assert.equal(fxNone.journal.lines.length, 2);

// ── 8. Tenant izolasyonu (saf fonksiyon) ────────────────────────────────────
const bResult = deriveJournal(storage.getState(), B);
assert.ok(bResult.entries.every(e => e.tenantId === B));
assert.equal(bResult.entries.length, 1, 'B firması yalnız kendi faturasını görmeli');
assert.equal(bResult.entries[0].documentNo, 'B-SAT');

// ── 9. Yansıtma şablonu değişikliği ─────────────────────────────────────────
storage.update(db => { db.accountingTemplates = [{ source: 'SALES_INVOICE', credit: '601.01', tenantId: A } as never]; });
const res2 = deriveJournal(storage.getState(), A);
const sale2 = res2.entries.find(e => e.sourceKey === 'INV:inv-sale')!;
assert.ok(sale2.lines.some(l => l.accountCode === '601.01' && l.credit === 100), 'şablon değişikliği satış gelir hesabını 601.01 yapmalı');
assert.ok(!sale2.lines.some(l => l.accountCode === '600.01'));
const bRes2 = deriveJournal(storage.getState(), B);
assert.equal(bRes2.entries.length, 1);
assert.ok(bRes2.entries[0].lines.some(l => l.accountCode === '600.01'), 'A firmasının şablonu B firmasını etkilememeli'); // B'nin faturası 600.01'de kalır
storage.update(db => { db.accountingTemplates = []; });

// ── 10. Tek yazım (idempotency): aynı kaynaktan ikinci kez fiş yok ─────────
const keys = result.entries.map(e => e.sourceKey);
assert.equal(keys.length, new Set(keys).size, 'sourceKey tekrarı olmamalı');

// ── 11. HTTP katmanı ────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/v1/accounting', v1AccountingRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/accounting`;
const tok = (userId: string, tenantId: string) => jwt.sign({ userId, tenantId }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const muhTok = tok('acc-muh', A), raporTok = tok('acc-rapor', A), bTok = tok('acc-b-admin', B);

try {
  // 401 — token yok
  assert.equal((await fetch(`${base}/trial-balance`)).status, 401);

  // Muhasebe rolü okur
  let r = await fetch(`${base}/trial-balance`, { headers: { Authorization: `Bearer ${muhTok}` } });
  assert.equal(r.status, 200);
  let j = await r.json();
  assert.equal(j.balanced, true);

  // Tenant izolasyonu: B admin A'nın değil, kendi verisini görür
  r = await fetch(`${base}/trial-balance`, { headers: { Authorization: `Bearer ${bTok}` } });
  j = await r.json();
  assert.equal(j.success, true);
  assert.equal(j.rows.length, 2, 'B firması yalnız kendi faturasının hesaplarını görmeli');

  // Rapor (izleyici) yazamaz
  r = await fetch(`${base}/accounts`, { method: 'POST', headers: { Authorization: `Bearer ${raporTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: '199.01', name: 'Deneme', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' }) });
  assert.equal(r.status, 403, 'RAPOR rolü hesap ekleyememeli');

  // Muhasebeci hesap ekler; kod tekrarı 409
  r = await fetch(`${base}/accounts`, { method: 'POST', headers: { Authorization: `Bearer ${muhTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: '199.01', name: 'Diğer Dönen Varlıklar', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' }) });
  assert.equal(r.status, 201);
  r = await fetch(`${base}/accounts`, { method: 'POST', headers: { Authorization: `Bearer ${muhTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: '199.01', name: 'Tekrar', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' }) });
  assert.equal(r.status, 409);
  r = await fetch(`${base}/accounts`, { headers: { Authorization: `Bearer ${muhTok}` } });
  j = await r.json();
  assert.equal(j.accounts.length, DEFAULT_CHART.length + 1);

  // Geçersiz hesap kodu → 400
  r = await fetch(`${base}/accounts`, { method: 'POST', headers: { Authorization: `Bearer ${muhTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'abc', name: 'X', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' }) });
  assert.equal(r.status, 400);

  // Şablon PUT: geçersiz hesap kodu reddedilir, geçerli kabul
  r = await fetch(`${base}/templates/SALES_INVOICE`, { method: 'PUT', headers: { Authorization: `Bearer ${muhTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ credit: '999.99' }) });
  assert.equal(r.status, 400);
  r = await fetch(`${base}/templates/SALES_INVOICE`, { method: 'PUT', headers: { Authorization: `Bearer ${muhTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ credit: '601.01' }) });
  assert.equal(r.status, 200);
  r = await fetch(`${base}/templates`, { headers: { Authorization: `Bearer ${muhTok}` } });
  j = await r.json();
  assert.equal(j.templates.find((t: { source: string }) => t.source === 'SALES_INVOICE').credit, '601.01');
  assert.equal(j.templates.find((t: { source: string }) => t.source === 'SALES_INVOICE').isCustom, true);
  r = await fetch(`${base}/templates/SALES_INVOICE`, { method: 'DELETE', headers: { Authorization: `Bearer ${muhTok}` } });
  assert.equal(r.status, 200);
  r = await fetch(`${base}/templates`, { headers: { Authorization: `Bearer ${muhTok}` } });
  j = await r.json();
  assert.equal(j.templates.find((t: { source: string }) => t.source === 'SALES_INVOICE').credit, '600.01');

  // Journal + summary + income-statement + balance-sheet + ledger
  r = await fetch(`${base}/journal?from=2026-12-01&to=2026-12-31`, { headers: { Authorization: `Bearer ${muhTok}` } });
  j = await r.json();
  assert.equal(j.success, true);
  assert.ok(Array.isArray(j.entries) && Array.isArray(j.skipped) && Array.isArray(j.accounts));
  assert.equal((await fetch(`${base}/journal?from=2026-13-99`, { headers: { Authorization: `Bearer ${muhTok}` } })).status, 400);
  assert.equal((await fetch(`${base}/journal?from=2026-12-31&to=2026-12-01`, { headers: { Authorization: `Bearer ${muhTok}` } })).status, 400);

  r = await fetch(`${base}/summary`, { headers: { Authorization: `Bearer ${muhTok}` } });
  j = await r.json();
  assert.equal(j.success, true);
  assert.equal(j.trialBalance.balanced, true);
  assert.equal(j.balanceSheet.balanced, true);
  assert.ok(j.entryCount > 0);

  r = await fetch(`${base}/ledger?code=120.01`, { headers: { Authorization: `Bearer ${muhTok}` } });
  j = await r.json();
  assert.equal(j.success, true);
  assert.equal(j.ledger.accountCode, '120.01');
  assert.equal((await fetch(`${base}/ledger`, { headers: { Authorization: `Bearer ${muhTok}` } })).status, 400);

  // Kur farkı dekontu HTTP
  r = await fetch(`${base}/fx-notes`, { method: 'POST', headers: { Authorization: `Bearer ${muhTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'CREDIT', date: '2026-12-10', currency: 'USD', originalAmount: 1000, invoiceRate: 34, paymentRate: 35, invoiceId: 'inv-fx' }) });
  assert.equal(r.status, 201);
  const fxNote = (await r.json()).note;
  assert.equal(fxNote.difference, 1000);
  assert.equal(fxNote.direction, 'GAIN');
  assert.equal(fxNote.invoiceNo, 'SAT-USD');
  assert.match(fxNote.documentNo, /^FXN-\d{4}-\d+$/);
  r = await fetch(`${base}/fx-notes/${fxNote.id}/journal`, { headers: { Authorization: `Bearer ${muhTok}` } });
  j = await r.json();
  assert.equal(j.success, true);
  assert.equal(j.entry.lines.length, 3);
  const dSum = Math.round(j.entry.lines.reduce((s: number, l: { debit: number }) => s + l.debit, 0) * 100);
  const cSum = Math.round(j.entry.lines.reduce((s: number, l: { credit: number }) => s + l.credit, 0) * 100);
  assert.equal(dSum, cSum, 'kur farkı fişi dengeli olmalı');
  r = await fetch(`${base}/fx-notes`, { headers: { Authorization: `Bearer ${muhTok}` } });
  j = await r.json();
  assert.equal(j.notes.length, 1);
  // B firması A'nın dekontunu göremez
  r = await fetch(`${base}/fx-notes`, { headers: { Authorization: `Bearer ${bTok}` } });
  assert.equal((await r.json()).notes.length, 0);
  r = await fetch(`${base}/fx-notes/${fxNote.id}/journal`, { headers: { Authorization: `Bearer ${bTok}` } });
  assert.equal(r.status, 404);
  // Geçersiz kur farkı girdileri
  r = await fetch(`${base}/fx-notes`, { method: 'POST', headers: { Authorization: `Bearer ${muhTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'CREDIT', date: '2026-12-10', currency: 'TRY', originalAmount: 100, invoiceRate: 1, paymentRate: 1 }) });
  assert.equal(r.status, 400);
  r = await fetch(`${base}/fx-notes`, { method: 'POST', headers: { Authorization: `Bearer ${muhTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'DEBIT', date: '2026-12-10', currency: 'EUR', originalAmount: 100, invoiceRate: 34, paymentRate: 35, settledAmount: 500 }) });
  assert.equal(r.status, 400);
  // RAPOR rolü kur farkı dekontu kesemez
  r = await fetch(`${base}/fx-notes`, { method: 'POST', headers: { Authorization: `Bearer ${raporTok}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'CREDIT', date: '2026-12-10', currency: 'USD', originalAmount: 100, invoiceRate: 34, paymentRate: 35 }) });
  assert.equal(r.status, 403);

  console.log('Accounting ledger: derivation, trial balance, income statement, balance sheet, ledger, FX difference, templates, tenant isolation and HTTP authz PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
