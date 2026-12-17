/**
 * İŞBEY CLOUD — ÖDEME / TAHSİLAT TAKSİT PLANI (2026-12-16) — Logo Cloud uyarlaması
 * ==========================================================================
 * Logo Cloud'daki "Taksitlendirme Bilgileri" + "Ödemesi ve Tahsilatı
 * Yapılacak Taksitler" ekranının karşılığı. Bir borç/alacak tutarı (fatura,
 * gider veya el yazısı tutar) taksit planına bölünür; her taksit ayrı tahsil
 * / ödeme ile kapanır.
 *
 * TASARIM
 * -------
 * - TÜM fonksiyonlar SAF: storage'a yazmaz, ağa çıkmaz. Plan üretimi ve
 *   durum türetimi burada; kalıcılık (kasa/banka + cari hareketi) route'ta.
 * - Tek yazım: ödeme kaydı `installment-payments` içinden ayrıca tutulur.
 *   Aynı taksite ikinci kez ödeme aynı `paymentId`/`documentId` ile engellenir
 *   (aynı belge no ile ikinci kez işlenmez; burada idempotentlik belgedeki
 *   `payments` kaydına dayanır).
 * - TAKSİT DURUMU TÜRETİLİR (saklanmaz): paidAmount >= amount → PAID;
 *   > 0 → PARTIAL; vade geçmiş + ödenmemiş → OVERDUE.
 * - PLAN DURUMU: CANCELLED ise türetilen tüm taksitler CANCELLED gösterilir
 *   (yapılan ödemeler silinmez, geri alınamaz — geçmiş kayıt korunur).
 */

import type { DatabaseState, InstallmentPlan, Installment } from '../db/schema';

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function isRealDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const nd = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(nd.getUTCFullYear(), nd.getUTCMonth() + 1, 0)).getUTCDate();
  nd.setUTCDate(Math.min(d, lastDay));
  return nd.toISOString().slice(0, 10);
}

export type InstallmentState = 'PAID' | 'PARTIAL' | 'OPEN' | 'OVERDUE' | 'CANCELLED';

export function installmentState(plan: Pick<InstallmentPlan, 'isCancelled'>, inst: Installment, today: string): InstallmentState {
  if (plan.isCancelled) return 'CANCELLED';
  const remaining = round2((inst.amount || 0) - (inst.paidAmount || 0));
  if (remaining <= 0.005) return 'PAID';
  if ((inst.paidAmount || 0) > 0) return 'PARTIAL';
  if (inst.dueDate < today) return 'OVERDUE';
  return 'OPEN';
}

export interface PlanValidation {
  ok: boolean;
  message?: string;
  normalized?: {
    direction: 'RECEIVABLE' | 'PAYABLE';
    currency: string;
    totalAmount: number;
    firstDueDate: string;
    installmentCount: number;
    intervalDays?: number;
    intervalMonths?: number;
    customerId?: string;
    customerTitle?: string;
    documentId?: string;
    documentType?: string;
    note?: string;
  };
}

/** Taksit planı girdisini doğrular (saf). */
export function validatePlanInput(input: Record<string, unknown>, _today: string): PlanValidation {
  if (input.direction !== 'RECEIVABLE' && input.direction !== 'PAYABLE') {
    return { ok: false, message: 'Yön RECEIVABLE (tahsilat) veya PAYABLE (ödeme) olmalıdır.' };
  }
  const totalAmount = Number(input.totalAmount);
  if (!Number.isFinite(totalAmount) || totalAmount <= 0 || totalAmount > Number.MAX_SAFE_INTEGER) {
    return { ok: false, message: 'Plan toplamı 0’dan büyük geçerli bir sayı olmalıdır.' };
  }
  const currency = typeof input.currency === 'string' && input.currency.trim() ? input.currency.trim().toUpperCase() : 'TRY';
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, message: 'Para birimi 3 harfli kod olmalıdır (TRY, USD, EUR…).' };
  const firstDueDate = typeof input.firstDueDate === 'string' ? input.firstDueDate.trim() : '';
  if (!firstDueDate || !isRealDate(firstDueDate)) return { ok: false, message: 'İlk taksit vade tarihi YYYY-AA-GG biçiminde geçerli bir tarih olmalıdır.' };
  const count = Number(input.installmentCount);
  if (!Number.isInteger(count) || count < 1 || count > 60) return { ok: false, message: 'Taksit sayısı 1 ile 60 arasında tam sayı olmalıdır.' };
  const intervalDays = input.intervalDays !== undefined ? Number(input.intervalDays) : undefined;
  const intervalMonths = input.intervalMonths !== undefined ? Number(input.intervalMonths) : undefined;
  if (intervalDays !== undefined && (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 366)) {
    return { ok: false, message: 'Taksit aralığı (gün) 1 ile 366 arasında olmalıdır.' };
  }
  if (intervalMonths !== undefined && (!Number.isInteger(intervalMonths) || intervalMonths < 1 || intervalMonths > 12)) {
    return { ok: false, message: 'Taksit aralığı (ay) 1 ile 12 arasında olmalıdır.' };
  }
  return {
    ok: true,
    normalized: {
      direction: input.direction, currency, totalAmount: round2(totalAmount), firstDueDate,
      installmentCount: count, intervalDays, intervalMonths,
      customerId: typeof input.customerId === 'string' && input.customerId.trim() ? input.customerId.trim() : undefined,
      customerTitle: typeof input.customerTitle === 'string' && input.customerTitle.trim() ? input.customerTitle.trim().slice(0, 200) : undefined,
      documentId: typeof input.documentId === 'string' && input.documentId.trim() ? input.documentId.trim() : undefined,
      documentType: typeof input.documentType === 'string' && input.documentType.trim() ? input.documentType.trim() : undefined,
      note: typeof input.note === 'string' ? input.note.trim().slice(0, 500) || undefined : undefined,
    },
  };
}

/** Taksit takvimini üretir (eşit bölünme; son taksit bakiye farkını alır). */
export function buildInstallments(
  totalAmount: number,
  count: number,
  firstDueDate: string,
  opts: { intervalDays?: number; intervalMonths?: number } = {},
): Installment[] {
  if (count <= 0) return [];
  const total = round2(totalAmount);
  const base = Math.floor((total / count) * 100) / 100;
  const out: Installment[] = [];
  let sent = 0;
  for (let i = 1; i <= count; i++) {
    const amount = i < count ? base : round2(total - sent);
    sent += amount;
    const dueDate = i === 1 ? firstDueDate
      : opts.intervalMonths ? addMonths(firstDueDate, opts.intervalMonths * (i - 1))
      : addDays(firstDueDate, (opts.intervalDays ?? 30) * (i - 1));
    out.push({ no: i, amount, dueDate, paidAmount: 0 });
  }
  return out;
}

/** Bir taksitin kalan bakiyesi. */
export function installmentRemaining(inst: Pick<Installment, 'amount' | 'paidAmount'>): number {
  return round2(Math.max(0, (inst.amount || 0) - (inst.paidAmount || 0)));
}

/** Planın türetilmiş özeti. */
export function planSummary(plan: InstallmentPlan, today: string) {
  const paid = round2(plan.installments.reduce((s, i) => s + (i.paidAmount || 0), 0));
  const remaining = round2((plan.totalAmount || 0) - paid);
  const states = plan.installments.map(i => installmentState(plan, i, today));
  return {
    installmentStates: states,
    paidAmount: paid,
    remaining,
    paidCount: states.filter(s => s === 'PAID').length,
    openCount: states.filter(s => s === 'OPEN' || s === 'PARTIAL' || s === 'OVERDUE').length,
    overdueCount: states.filter(s => s === 'OVERDUE' || s === 'PARTIAL').length,
  };
}

export interface UpcomingInstallmentRow {
  planId: string;
  planNo: string;
  direction: 'RECEIVABLE' | 'PAYABLE';
  customerId?: string;
  customerTitle?: string;
  currency: string;
  installmentNo: number;
  amount: number;
  paidAmount: number;
  remaining: number;
  dueDate: string;
  state: InstallmentState;
  daysToDue: number;
}

export interface UpcomingInstallments {
  today: string;
  rows: UpcomingInstallmentRow[];
  totals: Array<{ currency: string; direction: string; remaining: number; count: number }>;
}

/** "Ödemesi ve Tahsilatı Yapılacak Taksitler" listesi (saf). */
export function upcomingInstallments(
  db: Pick<DatabaseState, 'installmentPlans'>,
  tenantId: string,
  filter: { from?: string; to?: string; direction?: 'RECEIVABLE' | 'PAYABLE' | 'ALL'; today?: string; includePaid?: boolean } = {},
): UpcomingInstallments {
  const today = filter.today || new Date().toISOString().slice(0, 10);
  const rows: UpcomingInstallmentRow[] = [];
  for (const plan of db.installmentPlans || []) {
    if (plan.tenantId !== tenantId) continue;
    if (plan.isCancelled) continue;
    if (filter.direction && filter.direction !== 'ALL' && plan.direction !== filter.direction) continue;
    for (const inst of plan.installments || []) {
      const state = installmentState(plan, inst, today);
      if (!filter.includePaid && state === 'PAID') continue;
      if (filter.from && inst.dueDate < filter.from) continue;
      if (filter.to && inst.dueDate > filter.to) continue;
      rows.push({
        planId: plan.id, planNo: plan.documentNo, direction: plan.direction,
        customerId: plan.customerId, customerTitle: plan.customerTitle, currency: plan.currency,
        installmentNo: inst.no, amount: inst.amount, paidAmount: inst.paidAmount || 0,
        remaining: installmentRemaining(inst), dueDate: inst.dueDate, state,
        daysToDue: Math.round((new Date(`${inst.dueDate}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000),
      });
    }
  }
  rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.planNo.localeCompare(b.planNo));
  const totalsMap = new Map<string, { currency: string; direction: string; remaining: number; count: number }>();
  for (const r of rows) {
    if (r.state === 'PAID') continue;
    const key = `${r.currency}:${r.direction}`;
    const cur = totalsMap.get(key) || { currency: r.currency, direction: r.direction, remaining: 0, count: 0 };
    cur.remaining = round2(cur.remaining + r.remaining); cur.count += 1;
    totalsMap.set(key, cur);
  }
  return { today, rows, totals: [...totalsMap.values()].sort((a, b) => a.currency.localeCompare(b.currency)) };
}

/** Ödeme/tahsilat tutarı taksite uygulanabilir mi? (kalanı aşamama kuralı) */
export function validateInstallmentPayment(
  plan: InstallmentPlan,
  installmentNo: number,
  amount: number,
): { ok: boolean; message?: string; installment?: Installment; remaining?: number } {
  if (plan.isCancelled) return { ok: false, message: 'İptal edilmiş plana ödeme yapılamaz.' };
  const inst = plan.installments.find(i => i.no === installmentNo);
  if (!inst) return { ok: false, message: 'Taksit bulunamadı.' };
  const remaining = installmentRemaining(inst);
  if (remaining <= 0) return { ok: false, message: 'Bu taksit tamamen ödendi.' };
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, message: 'Ödeme tutarı 0’dan büyük olmalıdır.' };
  if (round2(amount) > remaining) return { ok: false, message: `Ödeme tutarı taksit bakiyesini aşıyor (kalan: ${remaining} ${plan.currency}).` };
  return { ok: true, installment: inst, remaining };
}
