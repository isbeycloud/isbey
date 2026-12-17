/**
 * İŞBEY CLOUD — ÖDEME EMRİ FİŞİ / ÖDEME PLANI (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Logo Cloud'daki "Ödeme Emri Fişleri" ekranının karşılığı. Bir cariye
 * (tedarikçiye ödeme / müşteriden tahsilat) yapılacak ödemeyi kalem kalem
 * planlar; onaylandığında tek kasa/banka hareketi + cari hareketi üretir.
 *
 * - Fiş oluşturmak (DRAFT/PLANNED) bakiye DEĞİŞTİRMEZ.
 * - Uygulamak (APPLY) gerçek mali kayıttır: kasa veya banka + cari hareketi
 *   aynı transaction'da yazılır; tekil uygulama (ikinci uygulama 409).
 * - İptal yalnız uygulanmamış fişte mümkündür; uygulanmış fiş iptal edilemez.
 * - Tüm fonksiyonlar saf çalışır (storage'a yazmaz); kalıcılık route'ta.
 */

import type { CurrentTransaction, DatabaseState, PaymentOrderItem, PaymentOrderSlip, PaymentOrderSlipStatus } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';
import { normalizeCurrency } from '../../src/utils/financeCurrency';

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export class PaymentOrderSlipError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message); }
}

export function isRealDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export interface PaymentOrderItemInput {
  description: string;
  amount: number;
  dueDate?: string;
  invoiceId?: string;
  invoiceNo?: string;
}

export interface PaymentOrderSlipInput {
  direction: 'PAYMENT' | 'COLLECTION';
  customerId: string;
  currency?: string;
  plannedDate: string;
  description?: string;
  items: PaymentOrderItemInput[];
  installmentPlanId?: string;
}

export interface ParsedPaymentOrderSlipInput {
  direction: 'PAYMENT' | 'COLLECTION';
  customerId: string;
  currency: string;
  plannedDate: string;
  description?: string;
  items: PaymentOrderItemInput[];
  installmentPlanId?: string;
}

/** Fiş girdisini doğrular, normalize eder. */
export function parsePaymentOrderSlip(value: unknown, today: string): ParsedPaymentOrderSlipInput {
  const input = (value || {}) as Partial<PaymentOrderSlipInput>;
  if (input.direction !== 'PAYMENT' && input.direction !== 'COLLECTION') {
    throw new PaymentOrderSlipError(400, 'INVALID_DIRECTION', 'Fiş yönü PAYMENT (ödeme) veya COLLECTION (tahsilat) olmalıdır.');
  }
  if (typeof input.customerId !== 'string' || !input.customerId.trim() || input.customerId.length > 120) {
    throw new PaymentOrderSlipError(400, 'INVALID_CUSTOMER', 'Geçerli bir cari hesap seçin.');
  }
  const currency = typeof input.currency === 'string' && input.currency.trim() ? input.currency.trim().toUpperCase() : 'TRY';
  if (!/^[A-Z]{3}$/.test(currency)) throw new PaymentOrderSlipError(400, 'INVALID_CURRENCY', 'Para birimi 3 harfli kod olmalıdır.');
  const plannedDate = input.plannedDate === undefined || input.plannedDate === '' ? today : input.plannedDate;
  if (!isRealDate(plannedDate)) throw new PaymentOrderSlipError(400, 'INVALID_DATE', 'Planlanan tarih YYYY-AA-GG biçiminde geçerli bir tarih olmalıdır.');
  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 100) {
    throw new PaymentOrderSlipError(400, 'INVALID_ITEMS', 'Fiş en az bir, en fazla 100 kalem içermelidir.');
  }
  const items: PaymentOrderItemInput[] = input.items.map((raw, index) => {
    const row = (raw || {}) as Partial<PaymentOrderItemInput>;
    const description = typeof row.description === 'string' ? row.description.trim().slice(0, 200) : '';
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(Math.round(amount * 100)) || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) {
      throw new PaymentOrderSlipError(400, 'INVALID_AMOUNT', `${index + 1}. kalemde tutar en fazla iki ondalık basamaklı pozitif bir sayı olmalıdır.`);
    }
    if (!description) throw new PaymentOrderSlipError(400, 'INVALID_DESCRIPTION', `${index + 1}. kalemde açıklama zorunludur.`);
    if (row.dueDate !== undefined && row.dueDate !== '' && !isRealDate(row.dueDate)) {
      throw new PaymentOrderSlipError(400, 'INVALID_DUE_DATE', `${index + 1}. kalemde vade tarihi geçerli değil.`);
    }
    return {
      description, amount: round2(amount),
      dueDate: row.dueDate && isRealDate(row.dueDate) ? row.dueDate : undefined,
      invoiceId: typeof row.invoiceId === 'string' && row.invoiceId.trim() ? row.invoiceId.trim().slice(0, 120) : undefined,
      invoiceNo: typeof row.invoiceNo === 'string' && row.invoiceNo.trim() ? row.invoiceNo.trim().slice(0, 80) : undefined,
    };
  });
  return {
    direction: input.direction, customerId: input.customerId.trim(), currency, plannedDate,
    description: typeof input.description === 'string' && input.description.trim() ? input.description.trim().slice(0, 500) : undefined,
    items, installmentPlanId: typeof input.installmentPlanId === 'string' && input.installmentPlanId.trim() ? input.installmentPlanId.trim().slice(0, 120) : undefined,
  };
}

export function slipTotal(items: Pick<PaymentOrderItem, 'amount'>[]): number {
  return round2(items.reduce((s, i) => s + (Number(i.amount) || 0), 0));
}

/** Fişi kaydeder (DRAFT/PLANNED). Bakiye DEĞİŞTİRMEZ. */
export function recordPaymentOrderSlip(
  db: DatabaseState, tenantId: string, userId: string, input: ParsedPaymentOrderSlipInput,
  nextDocumentNo: (draft: DatabaseState) => string,
): PaymentOrderSlip {
  const customer = (db.customers || []).find(c => c.id === input.customerId && isOwnedBy(c as { tenantId?: string; companyId?: string }, tenantId) && !c.deletedAt);
  if (!customer) throw new PaymentOrderSlipError(404, 'CUSTOMER_NOT_FOUND', 'Cari hesap bulunamadı.');
  if (input.direction === 'PAYMENT' && customer.type !== 'SUPPLIER' && customer.type !== 'BOTH') {
    throw new PaymentOrderSlipError(400, 'WRONG_CUSTOMER_TYPE', `'${customer.title}' bir tedarikçi değil (müşteri kartı); ödeme emri düzenlenemez.`);
  }
  if (input.direction === 'COLLECTION' && customer.type !== 'CUSTOMER' && customer.type !== 'BOTH') {
    throw new PaymentOrderSlipError(400, 'WRONG_CUSTOMER_TYPE', `'${customer.title}' bir müşteri değil (tedarikçi kartı); tahsilat emri düzenlenemez.`);
  }
  if (input.installmentPlanId) {
    const plan = (db.installmentPlans || []).find(p => p.id === input.installmentPlanId && p.tenantId === tenantId);
    if (!plan) throw new PaymentOrderSlipError(404, 'PLAN_NOT_FOUND', 'Bağlanacak taksit planı bulunamadı.');
    if (plan.isCancelled) throw new PaymentOrderSlipError(409, 'PLAN_CANCELLED', 'İptal edilmiş taksit planına bağlanamaz.');
    if ((plan.customerId && plan.customerId !== customer.id) || normalizeCurrency(plan.currency) !== input.currency
      || plan.direction !== (input.direction === 'PAYMENT' ? 'PAYABLE' : 'RECEIVABLE')) {
      throw new PaymentOrderSlipError(409, 'PLAN_MISMATCH', 'Taksit planının carisi, para birimi ve yönü fişle eşleşmelidir.');
    }
  }
  const items: PaymentOrderItem[] = input.items.map((it, i) => ({
    id: `poi-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
    description: it.description, amount: it.amount, dueDate: it.dueDate, invoiceId: it.invoiceId, invoiceNo: it.invoiceNo,
  }));
  const documentNo = nextDocumentNo(db);
  const now = new Date().toISOString();
  const slip: PaymentOrderSlip = {
    id: `pos-${now.replace(/\D/g, '')}-${Math.random().toString(36).slice(2, 8)}`,
    tenantId, companyId: tenantId, documentNo, direction: input.direction,
    customerId: customer.id, customerCode: customer.code, customerTitle: customer.title,
    currency: input.currency, totalAmount: slipTotal(items), plannedDate: input.plannedDate,
    status: 'PLANNED', items, installmentPlanId: input.installmentPlanId, description: input.description,
    userId, createdAt: now, updatedAt: now,
  };
  db.paymentOrderSlips = [...(db.paymentOrderSlips || []), slip];
  return slip;
}

export function findSlip(db: DatabaseState, tenantId: string, id: string): PaymentOrderSlip | undefined {
  return (db.paymentOrderSlips || []).find(s => s.id === id && s.tenantId === tenantId);
}

export function listPaymentOrderSlips(db: DatabaseState, tenantId: string, filter: { direction?: 'PAYMENT' | 'COLLECTION'; status?: PaymentOrderSlipStatus | 'ALL'; customerId?: string } = {}): PaymentOrderSlip[] {
  return (db.paymentOrderSlips || [])
    .filter(s => s.tenantId === tenantId
      && (!filter.direction || s.direction === filter.direction)
      && (!filter.status || filter.status === 'ALL' || s.status === filter.status)
      && (!filter.customerId || s.customerId === filter.customerId))
    .slice()
    .sort((a, b) => String(b.plannedDate).localeCompare(String(a.plannedDate)) || String(b.createdAt).localeCompare(String(a.createdAt)));
}

export interface ApplySlipInput {
  cashRegisterId?: string;
  bankAccountId?: string;
  date?: string;
  description?: string;
}

export interface ApplyResult {
  slip: PaymentOrderSlip;
  cashTxId?: string;
  bankTxId?: string;
  currentTxId?: string;
}

/**
 * Fişi uygular: TEK kasa/banka hareketi + TEK cari hareketi üretir; kasa/banka
 * bakiyesi güncellenir. Aynı fiş ikinci kez uygulanamaz (409).
 */
export function applyPaymentOrderSlip(db: DatabaseState, tenantId: string, userId: string, slipId: string, input: ApplySlipInput, today: string): ApplyResult {
  const slip = findSlip(db, tenantId, slipId);
  if (!slip) throw new PaymentOrderSlipError(404, 'SLIP_NOT_FOUND', 'Ödeme emri fişi bulunamadı.');
  if (slip.status === 'APPLIED') throw new PaymentOrderSlipError(409, 'ALREADY_APPLIED', 'Bu fiş zaten uygulanmış.');
  if (slip.status === 'CANCELLED') throw new PaymentOrderSlipError(409, 'SLIP_CANCELLED', 'İptal edilmiş fiş uygulanamaz.');
  const { cashRegisterId, bankAccountId, date, description } = input || {};
  if (Boolean(cashRegisterId) === Boolean(bankAccountId)) {
    throw new PaymentOrderSlipError(400, 'ACCOUNT_REQUIRED', 'Bir kasa veya banka hesabı seçin.');
  }
  const txDate = date === undefined || date === '' ? (today || slip.plannedDate) : date;
  if (!isRealDate(txDate)) throw new PaymentOrderSlipError(400, 'INVALID_DATE', 'İşlem tarihi geçerli değil.');

  const customer = (db.customers || []).find(c => c.id === slip.customerId && isOwnedBy(c as { tenantId?: string; companyId?: string }, tenantId) && !c.deletedAt);
  if (!customer) throw new PaymentOrderSlipError(404, 'CUSTOMER_NOT_FOUND', 'Cari hesap bulunamadı.');
  if (customer.active === false || customer.status === 'PASSIVE') throw new PaymentOrderSlipError(409, 'CUSTOMER_PASSIVE', 'Pasif cari hesaba fiş uygulanamaz.');

  const amount = slip.totalAmount;
  const requireCurrency = (currency?: string) => {
    if (normalizeCurrency(currency) !== slip.currency) {
      throw new PaymentOrderSlipError(409, 'CURRENCY_MISMATCH', 'Hesap ile fişin para birimi aynı olmalıdır.');
    }
  };
  const isPayment = slip.direction === 'PAYMENT'; // PAYMENT = kasadan/bankadan çıkış; COLLECTION = giriş
  const now = new Date().toISOString();
  const docNo = slip.documentNo;
  let cashTxId: string | undefined, bankTxId: string | undefined;

  if (cashRegisterId) {
    const cash = (db.cashRegisters || []).find(c => c.id === cashRegisterId && isOwnedBy(c as { tenantId?: string; companyId?: string }, tenantId));
    if (!cash || cash.active === false) throw new PaymentOrderSlipError(404, 'CASH_NOT_FOUND', 'Aktif kasa bulunamadı.');
    requireCurrency(cash.currency);
    if (isPayment && db.settings.allowNegativeCashBalance !== true && (cash.balance || 0) < amount) {
      throw new PaymentOrderSlipError(409, 'INSUFFICIENT_CASH', `Kasada yetersiz bakiye! Mevcut: ${(cash.balance || 0).toLocaleString('tr-TR')} ₺`);
    }
    cashTxId = `cx-pos-${Date.now()}`;
    db.cashTransactions.push({
      id: cashTxId, tenantId, companyId: tenantId, cashRegisterId: cash.id, cashRegisterName: cash.name, documentNo: docNo,
      type: isPayment ? 'PAYMENT' : 'COLLECTION', direction: isPayment ? 'OUT' : 'IN', amount, date: txDate,
      customerId: customer.id, customerTitle: customer.title, category: 'Ödeme Emri Fişi',
      description: description || slip.description || `${docNo} ödeme emri fişi`,
      userId, createdAt: now,
    } as never);
    cash.balance = round2((cash.balance || 0) + (isPayment ? -amount : amount));
  } else {
    const bank = (db.bankAccounts || []).find(b => b.id === bankAccountId && isOwnedBy(b as { tenantId?: string; companyId?: string }, tenantId));
    if (!bank || bank.active === false) throw new PaymentOrderSlipError(404, 'BANK_NOT_FOUND', 'Aktif banka hesabı bulunamadı.');
    requireCurrency(bank.currency);
    if (isPayment && db.settings.allowNegativeBankBalance !== true && (bank.balance || 0) < amount) {
      throw new PaymentOrderSlipError(409, 'INSUFFICIENT_BANK', `Bankada yetersiz bakiye! Mevcut: ${(bank.balance || 0).toLocaleString('tr-TR')} ₺`);
    }
    bankTxId = `bx-pos-${Date.now()}`;
    db.bankTransactions.push({
      id: bankTxId, tenantId, companyId: tenantId, bankAccountId: bank.id, bankAccountName: bank.accountName || bank.bankName, documentNo: docNo,
      type: isPayment ? 'HAVALE_EFT_OUT' : 'HAVALE_EFT_IN', direction: isPayment ? 'OUT' : 'IN', amount, date: txDate,
      customerId: customer.id, customerTitle: customer.title,
      description: description || slip.description || `${docNo} ödeme emri fişi`,
      userId, createdAt: now,
    } as never);
    bank.balance = round2((bank.balance || 0) + (isPayment ? -amount : amount));
  }

  const currentTxId = `ctx-pos-${Date.now()}`;
  const curTx: CurrentTransaction = {
    tenantId, companyId: tenantId, id: currentTxId, customerId: customer.id, customerCode: customer.code, customerTitle: customer.title,
    documentNo: docNo, documentType: isPayment ? 'PAYMENT' : 'COLLECTION', date: txDate, maturityDate: txDate,
    debit: isPayment ? amount : 0, credit: isPayment ? 0 : amount, balance: 0, currency: slip.currency,
    description: description || slip.description || `${docNo} ödeme emri fişi`,
    paymentMethod: cashRegisterId ? 'CASH' : 'BANK_TRANSFER', userId, createdAt: now,
  };
  db.currentTransactions.push(curTx);

  const updated: PaymentOrderSlip = {
    ...slip, status: 'APPLIED', appliedDate: txDate, appliedBy: userId,
    cashTxId, bankTxId, currentTxId, updatedAt: now,
  };
  db.paymentOrderSlips = (db.paymentOrderSlips || []).map(s => s.id === slip.id ? updated : s);
  return { slip: updated, cashTxId, bankTxId, currentTxId };
}

/** Uygulanmamış fişi iptal eder; uygulanmış fiş iptal edilemez (409). */
export function cancelPaymentOrderSlip(db: DatabaseState, tenantId: string, userId: string, slipId: string, reason?: string): PaymentOrderSlip {
  const slip = findSlip(db, tenantId, slipId);
  if (!slip) throw new PaymentOrderSlipError(404, 'SLIP_NOT_FOUND', 'Ödeme emri fişi bulunamadı.');
  if (slip.status === 'APPLIED') throw new PaymentOrderSlipError(409, 'ALREADY_APPLIED', 'Uygulanmış fiş iptal edilemez.');
  if (slip.status === 'CANCELLED') throw new PaymentOrderSlipError(409, 'SLIP_CANCELLED', 'Fiş zaten iptal edilmiş.');
  const now = new Date().toISOString();
  const updated: PaymentOrderSlip = {
    ...slip, status: 'CANCELLED', cancelReason: typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 300) : undefined,
    cancelledAt: now, cancelledBy: userId, updatedAt: now,
  };
  db.paymentOrderSlips = (db.paymentOrderSlips || []).map(s => s.id === slip.id ? updated : s);
  return updated;
}

/** Fişin kalemlerini fatura ile eşleştirir (bilgi amaçlı; salt okunur). */
export function slipInvoiceRefs(db: DatabaseState, tenantId: string, slip: PaymentOrderSlip) {
  return (slip.items || []).map(item => {
    const inv = item.invoiceId ? (db.invoices || []).find(i => i.id === item.invoiceId && isOwnedBy(i as { tenantId?: string; companyId?: string }, tenantId)) : undefined;
    return { itemId: item.id, description: item.description, amount: item.amount, invoiceNo: item.invoiceNo || inv?.invoiceNo, invoiceDate: inv?.date, invoiceGrandTotal: inv?.grandTotal };
  });
}
