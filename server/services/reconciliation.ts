/**
 * İŞBEY CLOUD — CARİ MUTABAKAT BEYANI / e-MUTABAKAT (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Logo Cloud'daki "Online Mutabakat / e-Mutabakat" eklentisinin karşılığı:
 * bir cari için tarih aralığındaki bakiyeyi (cari hareketlerden, para birimi
 * bazında) dondurup bir MUTABAKAT BEYANI kaydı üretir; beyan carinin onayına
 * (CONFIRMED) ya da itirazına (DISPUTED) kadar takip edilir.
 *
 * TASARIM
 * -------
 * - YALNIZ KAYIT/TAKİP: cari bakiye, cari hareket veya muhasebe DEĞİŞMEZ.
 *   Beyandaki tutarlar OLUŞTURULDUĞU ANDAKİ anlık görüntüdür (snapshot).
 * - TÜM fonksiyonlar SAF (storage'a yazmaz, ağa çıkmaz).
 * - Para birimleri AYRI tutulur (TL/USD toplanmaz — customerCurrency kuralı).
 * - Durum geçişleri geri dönüşsüzdür: DRAFT → SENT → CONFIRMED | DISPUTED;
 *   CANCELLED yalnız CONFIRMED/DISPUTED değilse yapılabilir.
 * - Onay bağlantısı: falanca harf/dijit bir `publicToken` üretilir; karşı taraf
 *   bu token ile beyanı görüp onaylar/itiraz eder (uçlar ayrı dosyada).
 */

import crypto from 'node:crypto';
import type { Customer, CurrentTransaction, DatabaseState, ReconciliationStatement } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';
import { customerCurrencyTotals, transactionCurrency } from './customerCurrency';

export class ReconciliationError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message); }
}

export const RECON_STATUSES = ['DRAFT', 'SENT', 'CONFIRMED', 'DISPUTED', 'CANCELLED'] as const;

export function isRealDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export interface ReconciliationBalanceRow { currency: string; debit: number; credit: number; balance: number }

export interface ReconciliationSnapshot {
  customerId: string;
  customerTitle: string;
  from: string;
  to: string;
  rows: Array<{ id: string; date: string; documentNo: string; description: string; currency: string; debit: number; credit: number }>;
  balances: ReconciliationBalanceRow[];
  movementCount: number;
}

/**
 * Tarih aralığındaki cari hareketleri ve para birimi bazında bakiyeyi döndürür.
 * Kiracı izolasyonu: yalnız bu firmanın carisinin ve bu firmaya ait hareketler.
 * `from`/`to` dahil; aralık ters olamaz.
 */
export function buildReconciliationSnapshot(
  db: Pick<DatabaseState, 'currentTransactions' | 'invoices'>,
  tenantId: string,
  customer: Customer,
  from: string,
  to: string,
): ReconciliationSnapshot {
  if (!isRealDate(from) || !isRealDate(to)) throw new ReconciliationError(400, 'INVALID_DATE', 'Başlangıç ve bitiş tarihi YYYY-AA-GG biçiminde geçerli olmalıdır.');
  if (from > to) throw new ReconciliationError(400, 'INVALID_RANGE', 'Başlangıç tarihi bitiş tarihinden sonra olamaz.');
  if (customer.tenantId && customer.tenantId !== tenantId) throw new ReconciliationError(404, 'NOT_FOUND', 'Cari kart bulunamadı.');
  const rows = (db.currentTransactions || [])
    .filter(t => t.customerId === customer.id && isOwnedBy(t as { tenantId?: string; companyId?: string }, tenantId))
    .filter(t => { const d = String(t.date || '').slice(0, 10); return d >= from && d <= to; })
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || a.id.localeCompare(b.id));
  const withCurrency = rows.map(t => ({ row: t, currency: transactionCurrency(db as DatabaseState, customer, t as CurrentTransaction) }));
  const balances = customerCurrencyTotals(db as DatabaseState, customer, rows as CurrentTransaction[])
    .map(b => ({ currency: b.currency, debit: round2(b.totalDebit), credit: round2(b.totalCredit), balance: round2(b.balance) }));
  return {
    customerId: customer.id, customerTitle: customer.title, from, to,
    rows: withCurrency.map(({ row, currency }) => ({
      id: row.id, date: String(row.date || '').slice(0, 10), documentNo: row.documentNo || '',
      description: row.description || '', currency,
      debit: round2(Number(row.debit ?? row.debt ?? 0) || 0), credit: round2(Number(row.credit ?? 0) || 0),
    })),
    balances: balances.sort((a, b) => a.currency.localeCompare(b.currency)),
    movementCount: rows.length,
  };
}

export function publicToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

/** Durum geçişi kuralı. Yalnız izin verilen geçişlere `true`. */
export function canTransitionReconciliation(from: ReconciliationStatement['status'], to: ReconciliationStatement['status']): boolean {
  if (from === to) return false;
  switch (from) {
    case 'DRAFT': return to === 'SENT' || to === 'CANCELLED';
    case 'SENT': return to === 'CONFIRMED' || to === 'DISPUTED' || to === 'CANCELLED';
    case 'CONFIRMED':
    case 'DISPUTED': return to === 'CANCELLED';
    case 'CANCELLED': return false;
    default: return false;
  }
}

export interface ReconciliationInput { customerId?: unknown; from?: unknown; to?: unknown; notes?: unknown; message?: unknown }

/** Girdi doğrulama (saf). */
export function validateReconciliationInput(value: ReconciliationInput): { ok: boolean; message?: string; normalized?: { customerId: string; from: string; to: string; notes?: string; message?: string } } {
  const customerId = typeof value?.customerId === 'string' ? value.customerId.trim() : '';
  if (!customerId) return { ok: false, message: 'Cari seçilmelidir.' };
  const from = typeof value?.from === 'string' ? value.from.trim() : '';
  const to = typeof value?.to === 'string' ? value.to.trim() : '';
  if (!isRealDate(from) || !isRealDate(to)) return { ok: false, message: 'Başlangıç ve bitiş tarihi YYYY-AA-GG biçiminde geçerli olmalıdır.' };
  if (from > to) return { ok: false, message: 'Başlangıç tarihi bitiş tarihinden sonra olamaz.' };
  const notes = typeof value?.notes === 'string' ? value.notes.trim().slice(0, 500) : '';
  const message = typeof value?.message === 'string' ? value.message.trim().slice(0, 1000) : '';
  return { ok: true, normalized: { customerId, from, to, ...(notes ? { notes } : {}), ...(message ? { message } : {}) } };
}

export interface ReconciliationSummary { total: number; byStatus: Record<string, number>; confirmedAmountByCurrency: ReconciliationBalanceRow[] }

/** Firmanın beyanları: durum sayıları + onaylanmış beyanların para birimi bazında toplam bakiyesi. */
export function summarizeReconciliations(db: Pick<DatabaseState, 'reconciliationStatements'>, tenantId: string): ReconciliationSummary {
  const list = (db.reconciliationStatements || []).filter(s => (s.tenantId || '') === tenantId);
  const byStatus: Record<string, number> = {};
  for (const s of list) byStatus[s.status] = (byStatus[s.status] || 0) + 1;
  const totals = new Map<string, ReconciliationBalanceRow>();
  for (const s of list.filter(x => x.status === 'CONFIRMED')) {
    for (const b of s.balances || []) {
      const cur = totals.get(b.currency) || { currency: b.currency, debit: 0, credit: 0, balance: 0 };
      cur.debit = round2(cur.debit + b.debit); cur.credit = round2(cur.credit + b.credit); cur.balance = round2(cur.balance + b.balance);
      totals.set(b.currency, cur);
    }
  }
  return { total: list.length, byStatus, confirmedAmountByCurrency: [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency)) };
}

/** Token ile eşleşen beyanı bul (yalnız SENT durumundakiler onaylanabilir). */
export function findByToken(db: Pick<DatabaseState, 'reconciliationStatements'>, token: string): ReconciliationStatement | undefined {
  if (!token || typeof token !== 'string') return undefined;
  return (db.reconciliationStatements || []).find(s => s.publicToken === token);
}

/** Basit e-posta biçim denetimi (gönderim öncesi; boş/geçersiz adres kuyruğa girmez). */
export function isEmailAddress(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  return v.length > 3 && v.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v);
}

/**
 * 2026-12-18: Bilgilendirme e-postası için SUSTURULMUŞ, KAÇIŞLI, düz metin gövde.
 * E-posta yalnız KİMLİK DOĞRULANAMAYAN public token bağlantısını taşır; alıcıya
 * başka kimsenin erişemeyeceği yeni bir bilgi verilmez.
 */
export function reconciliationEmailText(input: { customerTitle: string; from: string; to: string; link: string }): string {
  return [
    `Sayın ${input.customerTitle},`,
    '',
    `Firmamız, ${input.from} – ${input.to} dönemine ait cari hesap mutabakat beyanını onayınıza sunmuştur.`,
    '',
    'Beyanı incelemek ve onaylamak veya itiraz etmek için aşağıdaki bağlantıyı kullanabilirsiniz:',
    input.link,
    '',
    'Bu bağlantı yalnız bu beyan içindir; bağlantıyı üçüncü kişilerle paylaşmayınız.',
    'Bu yazıyı dikkate almıyorsanız görmezden gelebilirsiniz.',
    '',
    'İŞBEY CLOUD',
  ].join('\n');
}

/**
 * Karşı tarafın açacağı SPA bağlantısı: `<origin>/mutabakat/<token>`.
 * Yalnız HTTPS origin kabul edilir; yapılandırma yok/geçersizse bilinen
 * genel adrese düşülür (SMTP credential'ı gibi bu bir secret değildir).
 */
export function reconciliationPublicUrl(
  token: string,
  configured = process.env.PUBLIC_APP_URL || process.env.APP_PUBLIC_URL || 'https://isbey.com.tr',
): string {
  const suffix = `/mutabakat/${encodeURIComponent(token)}`;
  try {
    const url = new URL(String(configured));
    if (url.protocol === 'https:' && !url.username && !url.password) return `${url.origin}${suffix}`;
  } catch { /* aşağıdaki varsayılan */ }
  return `https://isbey.com.tr${suffix}`;
}
