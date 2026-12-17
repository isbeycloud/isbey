/**
 * İŞBEY CLOUD — TEMİNAT MEKTUBU (2026-12-16) — Logo Cloud uyarlaması
 * ======================================================================
 * Logo Cloud'daki "Alınan / Verilen Teminat Mektupları Listesi" karşılığı.
 * Alınan (müşteriden/kefilden gelen) ve verilen (bizim bankadan aldığımız)
 * teminat mektuplarının kaydı, durumu ve iade tarihi takibi.
 *
 * TASARIM
 * -------
 * - TÜM fonksiyonlar SAF: storage'a yazmaz, ağa çıkmaz.
 * - bakiye/limit OTOMATİK DEĞİŞMEZ: teminat mektubu cari bakiye, kasa/banka
 *   bakiyesi veya muhasebe kaydı DOĞURMAZ (takip kaydıdır). Bu yüzden mevcut
 *   muhasebe/stok/KDV mantığına dokunulmaz.
 * - DURUMLAR: `ACTIVE` (yürürlükte), `RETURNED` (iade edildi), `CASHED`
 *   (nakde çevrildi/paraya çevrildi), `CANCELLED` (iptal). Geçersiz geçiş yok.
 * - Süre: `expiryDate` (bitiş) geçmişse `EXPIRED` uyarısı (takip amaçlı).
 */

import type { DatabaseState, LetterOfGuarantee, LetterOfGuaranteeStatus } from '../db/schema';

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const norm = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export const LETTER_TYPES = ['TEMINAT_MEKTUBU', 'BANKA_TEMINAT_MEKTUBU', 'BANKA_TEMINATI', 'KEFALET_SENEDI'] as const;
export type LetterType = (typeof LETTER_TYPES)[number];

export const STATUS_LABELS: Record<LetterOfGuaranteeStatus, string> = {
  ACTIVE: 'Yürürlükte', RETURNED: 'İade Edildi', CASHED: 'Nakde Çevrildi', CANCELLED: 'İptal',
};

export interface LetterValidation {
  ok: boolean;
  message?: string;
  normalized?: Omit<LetterOfGuarantee, 'id' | 'tenantId' | 'userId' | 'createdAt' | 'updatedAt'>;
}

export interface LetterInput {
  direction: unknown;
  type: unknown;
  amount: unknown;
  currency?: unknown;
  issueDate?: unknown;
  expiryDate?: unknown;
  bankName?: unknown;
  branchName?: unknown;
  customerId?: unknown;
  customerTitle?: unknown;
  relatedInvoiceNo?: unknown;
  notes?: unknown;
  status?: unknown;
}

/** Teminat mektubu girdisini doğrular ve normalize eder. */
export function validateLetterInput(input: LetterInput, today: string): LetterValidation {
  if (input.direction !== 'RECEIVED' && input.direction !== 'ISSUED') {
    return { ok: false, message: 'Teminat yönü RECEIVED (alınan) veya ISSUED (verilen) olmalıdır.' };
  }
  if (typeof input.type !== 'string' || !(LETTER_TYPES as readonly string[]).includes(input.type)) {
    return { ok: false, message: `Geçersiz teminat türü. Geçerli: ${LETTER_TYPES.join(', ')}.` };
  }
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > Number.MAX_SAFE_INTEGER) {
    return { ok: false, message: 'Tutar 0’dan büyük geçerli bir sayı olmalıdır.' };
  }
  const currency = norm(input.currency).toUpperCase() || 'TRY';
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, message: 'Para birimi 3 harfli kod olmalıdır (TRY, USD, EUR…).' };
  const issueDate = norm(input.issueDate) || today;
  if (!isRealDate(issueDate)) return { ok: false, message: 'Düzenleme tarihi YYYY-AA-GG biçiminde geçerli bir tarih olmalıdır.' };
  const expiryDate = norm(input.expiryDate);
  if (!expiryDate || !isRealDate(expiryDate)) return { ok: false, message: 'Bitiş tarihi zorunlu ve geçerli bir tarih olmalıdır.' };
  if (expiryDate < issueDate) return { ok: false, message: 'Bitiş tarihi düzenleme tarihinden önce olamaz.' };
  const status = input.status === undefined || input.status === '' ? 'ACTIVE' : input.status;
  if (!['ACTIVE', 'RETURNED', 'CASHED', 'CANCELLED'].includes(String(status))) {
    return { ok: false, message: 'Geçersiz durum. Geçerli: ACTIVE, RETURNED, CASHED, CANCELLED.' };
  }
  const direction = input.direction === 'RECEIVED' ? 'RECEIVED' : 'ISSUED';
  return {
    ok: true,
    normalized: {
      direction, type: input.type as LetterType, amount: round2(amount), currency,
      issueDate, expiryDate, bankName: norm(input.bankName).slice(0, 120) || undefined,
      branchName: norm(input.branchName).slice(0, 120) || undefined,
      customerId: norm(input.customerId) || undefined, customerTitle: norm(input.customerTitle).slice(0, 200) || undefined,
      relatedInvoiceNo: norm(input.relatedInvoiceNo).slice(0, 60) || undefined, notes: norm(input.notes).slice(0, 500) || undefined,
      status: status as LetterOfGuaranteeStatus,
    },
  };
}

export function isRealDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Yürürlükteki (ACTIVE) mektubun süresi geçmiş mi? (takip uyarısı) */
export function isExpired(letter: Pick<LetterOfGuarantee, 'status' | 'expiryDate'>, today: string): boolean {
  return letter.status === 'ACTIVE' && letter.expiryDate < today;
}

/** Geçerli durum geçişi mi? (ACTIVE → diğerleri; sonuç durumlarından geri dönüş YOK) */
export function canTransitionStatus(from: LetterOfGuaranteeStatus, to: LetterOfGuaranteeStatus): boolean {
  if (from === to) return false;
  return from === 'ACTIVE';
}

export interface LetterSummaryRow extends LetterOfGuarantee {
  expired: boolean;
}

export interface LettersSummary {
  today: string;
  letters: LetterSummaryRow[];
  totals: { count: number; receivedAmount: number; issuedAmount: number; expiredCount: number; currencyCount: number };
  byCurrency: Array<{ currency: string; receivedAmount: number; issuedAmount: number; count: number }>;
}

/** Tenant kapsamlı teminat listesi + özet (saf: storage'a yazmaz). */
export function summarizeLetters(
  db: Pick<DatabaseState, 'lettersOfGuarantee'>,
  tenantId: string,
  filter: { direction?: 'RECEIVED' | 'ISSUED'; status?: LetterOfGuaranteeStatus; today?: string } = {},
): LettersSummary {
  const today = filter.today || new Date().toISOString().slice(0, 10);
  const owned = (r: LetterOfGuarantee) => (r.tenantId ? r.tenantId === tenantId : tenantId === 'tnt-isbey');
  const list = (db.lettersOfGuarantee || []).filter(owned)
    .filter(l => !filter.direction || l.direction === filter.direction)
    .filter(l => !filter.status || l.status === filter.status)
    .map(l => ({ ...l, expired: isExpired(l, today) }))
    .sort((a, b) => String(b.issueDate).localeCompare(String(a.issueDate)));
  const currencies = new Map<string, { currency: string; receivedAmount: number; issuedAmount: number; count: number }>();
  let received = 0, issued = 0, expiredCount = 0;
  for (const l of list) {
    const c = currencies.get(l.currency) || { currency: l.currency, receivedAmount: 0, issuedAmount: 0, count: 0 };
    if (l.status === 'ACTIVE') {
      if (l.direction === 'RECEIVED') { received += l.amount; c.receivedAmount = round2(c.receivedAmount + l.amount); }
      else { issued += l.amount; c.issuedAmount = round2(c.issuedAmount + l.amount); }
    }
    c.count += 1; currencies.set(l.currency, c);
    if (l.expired) expiredCount += 1;
  }
  return {
    today, letters: list,
    totals: { count: list.length, receivedAmount: round2(received), issuedAmount: round2(issued), expiredCount, currencyCount: currencies.size },
    byCurrency: [...currencies.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
  };
}
