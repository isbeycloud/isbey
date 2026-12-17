/**
 * İŞBEY CLOUD — CARİ BAKİYE KAPAMA (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Borç ve alacak cari hareketlerini eşleştirip "KAPAMA BELGESİ" üretir.
 *
 * KURAL: Kapama bir EŞLEŞTİRME kaydıdır; cari hareketlerin borç/alacak
 * tutarlarını DEĞİŞTİRMEZ ve cari bakiyeyi DEĞİŞTİRMEZ. Kalan (açık) tutar
 * her okumada kapama kayıtlarından TÜRETİLİR; kapama iptal edilince kalan
 * tutar kendiliğinden geri gelir.
 *
 * - Tüm fonksiyonlar saf çalışır (storage'a yazmaz, ağa çıkmaz).
 * - Otomatik eşleştirme FIFO'dur (en eski borç ↔ en eski alacak).
 * - Tenant sahipliği açık `tenantId`/`companyId` alanından okunur
 *   (`security/tenantOwnership.ts`).
 */

import type { BalanceClosure, BalanceClosureAllocation, CurrentTransaction, Customer, DatabaseState } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';
import { transactionCurrency } from './customerCurrency';
import { normalizeCurrency } from '../../src/utils/financeCurrency';

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const cents = (n: number) => Math.round((Number(n) || 0) * 100);

export class BalanceClosureError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

export function isRealDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Hareketin net borç/alacak yönü. Pozitif = borç, negatif = alacak. */
export function transactionSignedAmount(tx: Pick<CurrentTransaction, 'debit' | 'debt' | 'credit'>): number {
  const debit = Number(tx.debit ?? tx.debt ?? 0) || 0;
  const credit = Number(tx.credit ?? 0) || 0;
  return round2(debit - credit);
}

function sortByDateThenId(a: CurrentTransaction, b: CurrentTransaction): number {
  return String(a.date || '').localeCompare(String(b.date || '')) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || a.id.localeCompare(b.id);
}

export interface OpenItemRow {
  transactionId: string;
  documentNo: string;
  documentType: string;
  date: string;
  maturityDate?: string;
  description: string;
  side: 'DEBIT' | 'CREDIT';
  originalAmount: number;
  allocatedAmount: number;
  remainingAmount: number;
  status: 'OPEN' | 'PARTIAL' | 'CLOSED';
}

export interface OpenItemsReport {
  customerId: string;
  customerCode: string;
  customerTitle: string;
  currency: string;
  debits: OpenItemRow[];
  credits: OpenItemRow[];
  totals: {
    debitOriginal: number; debitAllocated: number; debitRemaining: number;
    creditOriginal: number; creditAllocated: number; creditRemaining: number;
    matchedAmount: number; unmatchedAmount: number;
  };
  activeClosures: number;
}

function ownedTransactions(db: DatabaseState, tenantId: string, customerId: string): CurrentTransaction[] {
  return (db.currentTransactions || [])
    .filter(t => t.customerId === customerId && isOwnedBy(t as { tenantId?: string; companyId?: string }, tenantId))
    .slice()
    .sort(sortByDateThenId);
}

function activeClosures(db: DatabaseState, tenantId: string, customerId?: string): BalanceClosure[] {
  return (db.balanceClosures || []).filter(c => c.tenantId === tenantId && !c.isCancelled && (!customerId || c.customerId === customerId));
}

/** Bir cari için açık (kapatılmamış) borç/alacak kalemlerini türetir. */
export function openItems(db: DatabaseState, tenantId: string, customerId: string): OpenItemsReport {
  const customer = (db.customers || []).find(c => c.id === customerId && isOwnedBy(c as { tenantId?: string; companyId?: string }, tenantId)) as Customer | undefined;
  if (!customer) throw new BalanceClosureError(404, 'Cari hesap bulunamadı.');

  const txs = ownedTransactions(db, tenantId, customerId);
  const currencies = new Set(txs.map(tx => transactionCurrency(db, customer, tx)));
  if (currencies.size > 1) {
    throw new BalanceClosureError(409, 'Bu caride birden fazla para birimi var. Farklı para birimlerindeki hareketler birlikte kapatılamaz.');
  }
  const allocated = new Map<string, number>();
  for (const closure of activeClosures(db, tenantId, customerId)) {
    for (const line of closure.allocations || []) {
      allocated.set(line.debitTxId, round2((allocated.get(line.debitTxId) || 0) + line.amount));
      allocated.set(line.creditTxId, round2((allocated.get(line.creditTxId) || 0) + line.amount));
    }
  }

  const debits: OpenItemRow[] = [];
  const credits: OpenItemRow[] = [];
  for (const tx of txs) {
    const signed = transactionSignedAmount(tx);
    if (Math.abs(signed) < 0.005) continue;
    const original = round2(Math.abs(signed));
    const used = Math.min(original, round2(allocated.get(tx.id) || 0));
    const remaining = round2(Math.max(0, original - used));
    const row: OpenItemRow = {
      transactionId: tx.id,
      documentNo: tx.documentNo || '',
      documentType: tx.documentType || tx.transactionType || '',
      date: tx.date,
      maturityDate: tx.maturityDate || tx.dueDate,
      description: tx.description || '',
      side: signed > 0 ? 'DEBIT' : 'CREDIT',
      originalAmount: original,
      allocatedAmount: used,
      remainingAmount: remaining,
      status: remaining <= 0.005 ? 'CLOSED' : used > 0.005 ? 'PARTIAL' : 'OPEN',
    };
    if (signed > 0) debits.push(row); else credits.push(row);
  }

  const sum = (rows: OpenItemRow[], key: keyof OpenItemRow) => round2(rows.reduce((s, r) => s + (Number(r[key]) || 0), 0));
  const debitOriginal = sum(debits, 'originalAmount'), debitAllocated = sum(debits, 'allocatedAmount'), debitRemaining = sum(debits, 'remainingAmount');
  const creditOriginal = sum(credits, 'originalAmount'), creditAllocated = sum(credits, 'allocatedAmount'), creditRemaining = sum(credits, 'remainingAmount');

  return {
    customerId: customer.id,
    customerCode: customer.code,
    customerTitle: customer.title,
    currency: currencies.values().next().value ?? normalizeCurrency(customer.currency),
    debits,
    credits,
    totals: {
      debitOriginal, debitAllocated, debitRemaining,
      creditOriginal, creditAllocated, creditRemaining,
      matchedAmount: round2(Math.min(debitAllocated, creditAllocated)),
      unmatchedAmount: round2(Math.abs(debitRemaining - creditRemaining)),
    },
    activeClosures: activeClosures(db, tenantId, customerId).length,
  };
}

export interface ClosureAllocationInput {
  debitTxId: string;
  creditTxId: string;
  amount: number;
}

export interface ClosureInput {
  customerId: string;
  date?: string;
  description?: string;
  /** Otomatik eşleştirmede toplam üst sınır (isteğe bağlı). */
  maxAmount?: number;
  /** Elle eşleştirme satırları. Boşsa FIFO otomatik plan üretilir. */
  allocations?: ClosureAllocationInput[];
}

export interface ParsedClosureInput {
  customerId: string;
  date: string;
  description?: string;
  maxAmount?: number;
  allocations?: ClosureAllocationInput[];
}

export function parseClosureInput(value: unknown, today: string): ParsedClosureInput {
  const input = (value || {}) as Partial<ClosureInput>;
  if (typeof input.customerId !== 'string' || !input.customerId.trim() || input.customerId.length > 120) {
    throw new BalanceClosureError(400, 'Geçerli bir cari hesap seçin.');
  }
  const date = input.date === undefined || input.date === '' ? today : input.date;
  if (!isRealDate(date)) throw new BalanceClosureError(400, 'Kapama tarihi YYYY-AA-GG biçiminde geçerli bir tarih olmalıdır.');
  let maxAmount: number | undefined;
  if (input.maxAmount !== undefined && input.maxAmount !== null && String(input.maxAmount) !== '') {
    const n = Number(input.maxAmount);
    if (!Number.isFinite(n) || n <= 0 || !Number.isSafeInteger(cents(n))) {
      throw new BalanceClosureError(400, 'Üst sınır en fazla iki ondalık basamaklı pozitif bir tutar olmalıdır.');
    }
    maxAmount = round2(n);
  }
  const description = typeof input.description === 'string' && input.description.trim() ? input.description.trim().slice(0, 500) : undefined;
  let allocations: ClosureAllocationInput[] | undefined;
  if (input.allocations !== undefined) {
    if (!Array.isArray(input.allocations) || input.allocations.length === 0 || input.allocations.length > 200) {
      throw new BalanceClosureError(400, 'Elle eşleştirme en az bir, en fazla 200 satır olmalıdır.');
    }
    allocations = input.allocations.map((raw, index) => {
      const row = (raw || {}) as Partial<ClosureAllocationInput>;
      const amount = Number(row.amount);
      if (typeof row.debitTxId !== 'string' || !row.debitTxId || typeof row.creditTxId !== 'string' || !row.creditTxId) {
        throw new BalanceClosureError(400, `${index + 1}. satırda borç ve alacak hareketi seçilmelidir.`);
      }
      if (row.debitTxId === row.creditTxId) throw new BalanceClosureError(400, `${index + 1}. satırda aynı hareket eşleştirilemez.`);
      if (!Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(cents(amount))) {
        throw new BalanceClosureError(400, `${index + 1}. satırda tutar en fazla iki ondalık basamaklı pozitif bir sayı olmalıdır.`);
      }
      return { debitTxId: row.debitTxId, creditTxId: row.creditTxId, amount: round2(amount) };
    });
  }
  return { customerId: input.customerId.trim(), date, description, maxAmount, allocations };
}

/** FIFO otomatik eşleştirme planı üretir (en eski borç ↔ en eski alacak). */
export function planFifoAllocations(report: Pick<OpenItemsReport, 'debits' | 'credits'>, maxAmount?: number): ClosureAllocationInput[] {
  const debits = report.debits.filter(d => d.remainingAmount > 0.005).map(d => ({ id: d.transactionId, left: cents(d.remainingAmount) }));
  const credits = report.credits.filter(c => c.remainingAmount > 0.005).map(c => ({ id: c.transactionId, left: cents(c.remainingAmount) }));
  let cap = maxAmount === undefined ? Number.MAX_SAFE_INTEGER : cents(maxAmount);
  const out: ClosureAllocationInput[] = [];
  let di = 0, ci = 0;
  while (di < debits.length && ci < credits.length && cap > 0) {
    const take = Math.min(debits[di].left, credits[ci].left, cap);
    if (take > 0) {
      out.push({ debitTxId: debits[di].id, creditTxId: credits[ci].id, amount: take / 100 });
      debits[di].left -= take; credits[ci].left -= take; cap -= take;
    }
    if (debits[di].left === 0) di++;
    if (ci < credits.length && credits[ci].left === 0) ci++;
  }
  return out;
}

function validateManualAllocations(report: OpenItemsReport, allocations: ClosureAllocationInput[]): ClosureAllocationInput[] {
  const debitRemaining = new Map(report.debits.map(d => [d.transactionId, cents(d.remainingAmount)]));
  const creditRemaining = new Map(report.credits.map(c => [c.transactionId, cents(c.remainingAmount)]));
  return allocations.map((row, index) => {
    if (!debitRemaining.has(row.debitTxId)) throw new BalanceClosureError(400, `${index + 1}. satırdaki hareket bu carinin açık borç hareketi değil.`);
    if (!creditRemaining.has(row.creditTxId)) throw new BalanceClosureError(400, `${index + 1}. satırdaki hareket bu carinin açık alacak hareketi değil.`);
    const amount = cents(row.amount);
    if (amount > (debitRemaining.get(row.debitTxId) || 0)) throw new BalanceClosureError(400, `${index + 1}. satır borç hareketinin kalanını aşıyor.`);
    if (amount > (creditRemaining.get(row.creditTxId) || 0)) throw new BalanceClosureError(400, `${index + 1}. satır alacak hareketinin kalanını aşıyor.`);
    debitRemaining.set(row.debitTxId, (debitRemaining.get(row.debitTxId) || 0) - amount);
    creditRemaining.set(row.creditTxId, (creditRemaining.get(row.creditTxId) || 0) - amount);
    return { debitTxId: row.debitTxId, creditTxId: row.creditTxId, amount: amount / 100 };
  });
}

export interface ClosurePlan {
  customerId: string;
  customerCode: string;
  customerTitle: string;
  currency: string;
  date: string;
  totalAmount: number;
  allocations: ClosureAllocationInput[];
  remainingDebit: number;
  remainingCredit: number;
  auto: boolean;
}

/** Kayıt yazmadan önce eşleştirme planını hazırlar/doğrular. */
export function planBalanceClosure(db: DatabaseState, tenantId: string, input: ParsedClosureInput): ClosurePlan {
  const report = openItems(db, tenantId, input.customerId);
  let allocations: ClosureAllocationInput[];
  let auto = false;
  if (input.allocations) {
    allocations = validateManualAllocations(report, input.allocations);
  } else {
    auto = true;
    allocations = planFifoAllocations(report, input.maxAmount).map(a => ({ debitTxId: a.debitTxId, creditTxId: a.creditTxId, amount: a.amount }));
    if (!allocations.length) {
      throw new BalanceClosureError(400, 'Eşleştirilebilecek açık borç ve alacak hareketi bulunamadı.');
    }
  }
  const totalAmount = round2(allocations.reduce((s, a) => s + a.amount, 0));
  const matchedDebit = round2(allocations.reduce((s, a) => s + a.amount, 0));
  return {
    customerId: report.customerId, customerCode: report.customerCode, customerTitle: report.customerTitle,
    currency: report.currency, date: input.date, totalAmount, allocations, auto,
    remainingDebit: round2(Math.max(0, report.totals.debitRemaining - matchedDebit)),
    remainingCredit: round2(Math.max(0, report.totals.creditRemaining - totalAmount)),
  };
}

/** Kapama belgesini üretir (cari hareketlere ve bakiyeye DOKUNMAZ). */
export function recordBalanceClosure(
  db: DatabaseState, tenantId: string, userId: string, input: ParsedClosureInput,
  nextDocumentNo: (draft: DatabaseState) => string,
): BalanceClosure {
  const customer = (db.customers || []).find(c => c.id === input.customerId && isOwnedBy(c as { tenantId?: string; companyId?: string }, tenantId) && !c.deletedAt);
  if (!customer) throw new BalanceClosureError(404, 'Cari hesap bulunamadı.');
  if (customer.active === false || customer.status === 'PASSIVE') throw new BalanceClosureError(409, 'Kapama yalnızca aktif cari hesaplara kaydedilebilir.');
  const plan = planBalanceClosure(db, tenantId, input);
  const documentNo = nextDocumentNo(db);
  const now = new Date().toISOString();
  const allocations: BalanceClosureAllocation[] = plan.allocations.map((a, i) => ({
    id: `bca-${now.replace(/\D/g, '')}-${i + 1}-${Math.random().toString(36).slice(2, 7)}`,
    debitTxId: a.debitTxId, creditTxId: a.creditTxId, amount: a.amount,
  }));
  const closure: BalanceClosure = {
    id: `bcl-${now.replace(/\D/g, '')}-${Math.random().toString(36).slice(2, 8)}`,
    tenantId, companyId: tenantId, documentNo,
    customerId: customer.id, customerCode: customer.code, customerTitle: customer.title,
    date: input.date, currency: plan.currency, totalAmount: plan.totalAmount,
    allocations, description: input.description, status: 'ACTIVE', isCancelled: false,
    userId, createdAt: now, updatedAt: now,
  };
  db.balanceClosures = [...(db.balanceClosures || []), closure];
  return closure;
}

export function cancelBalanceClosure(db: DatabaseState, tenantId: string, closureId: string, reason: string | undefined, userId: string): BalanceClosure {
  const closure = (db.balanceClosures || []).find(c => c.id === closureId && c.tenantId === tenantId);
  if (!closure) throw new BalanceClosureError(404, 'Kapama belgesi bulunamadı.');
  if (closure.isCancelled) throw new BalanceClosureError(409, 'Kapama belgesi zaten iptal edilmiş.');
  const now = new Date().toISOString();
  const updated: BalanceClosure = {
    ...closure,
    status: 'CANCELLED', isCancelled: true,
    cancelReason: typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 300) : undefined,
    cancelledAt: now, cancelledBy: userId, updatedAt: now,
  };
  db.balanceClosures = (db.balanceClosures || []).map(c => c.id === closure.id ? updated : c);
  return updated;
}

export function listBalanceClosures(db: DatabaseState, tenantId: string, filter: { customerId?: string; status?: 'ACTIVE' | 'CANCELLED' | 'ALL' } = {}): BalanceClosure[] {
  return (db.balanceClosures || [])
    .filter(c => c.tenantId === tenantId
      && (!filter.customerId || c.customerId === filter.customerId)
      && (!filter.status || filter.status === 'ALL' || (filter.status === 'CANCELLED' ? !!c.isCancelled : !c.isCancelled)))
    .slice()
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

/** Kapama belgesinin eşleştirdiği hareket özetlerini çözer (rapor/UI için). */
export function closureLines(db: DatabaseState, tenantId: string, closure: BalanceClosure) {
  const byId = new Map(ownedTransactions(db, tenantId, closure.customerId).map(t => [t.id, t]));
  return (closure.allocations || []).map((line, index) => {
    const debit = byId.get(line.debitTxId);
    const credit = byId.get(line.creditTxId);
    return {
      no: index + 1,
      amount: line.amount,
      debitTxId: line.debitTxId, debitDocumentNo: debit?.documentNo || '', debitDate: debit?.date || '', debitDescription: debit?.description || '',
      creditTxId: line.creditTxId, creditDocumentNo: credit?.documentNo || '', creditDate: credit?.date || '', creditDescription: credit?.description || '',
    };
  });
}
