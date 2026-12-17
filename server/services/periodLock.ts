/**
 * İŞBEY CLOUD — DÖNEM KİLİDİ (2026-12-17) — Logo Cloud uyarlaması
 * ======================================================================
 * Muhasebe dönemi (ay) kilitlendiğinde o döneme ait belge YAZILAMAZ:
 * fatura (legacy + v1) ve gider kaydı reddedilir (409 PERIOD_LOCKED).
 * Amaç: kapanmış dönemin yevmiye defteri sonradan değişmesin.
 *
 * TASARIM
 * -------
 * - YALNIZ EKLEMELİ: `accountingPeriodLocks?: PeriodLock[]` opsiyonel
 *   koleksiyon; eski DB'lerde yoktur → kilit YOK → mevcut davranış birebir.
 * - TÜM fonksiyonlar SAF (storage'a yazmaz); erişim çağıran route'larda.
 * - Dönem biçimi: 'YYYY-MM' (geçerli takvim ayı). Belge ayı `date.slice(0,7)`.
 * - Kilit ID'siz dönem eşleşmesiyle uygulanır; aynı dönem ikinci kez
 *   KİLİTLENEMEZ (409).
 */

import type { DatabaseState, PeriodLock } from '../db/schema';

export class PeriodLockError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message); }
}

const PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isRealPeriod(value: unknown): boolean {
  return typeof value === 'string' && PERIOD_RE.test(value);
}

/** 'YYYY-MM-DD' veya 'YYYY-MM' → 'YYYY-MM' (geçersizse undefined). */
export function periodOf(dateOrPeriod: unknown): string | undefined {
  if (typeof dateOrPeriod !== 'string') return undefined;
  const s = dateOrPeriod.trim();
  if (isRealPeriod(s)) return s;
  const month = s.slice(0, 7);
  if (/^\d{4}-\d{2}-\d{2}/.test(s) && isRealPeriod(month)) return month;
  return undefined;
}

function owned(r: { tenantId?: string }, tenantId: string): boolean {
  return (r.tenantId || '') === tenantId || (!r.tenantId && tenantId === 'tnt-isbey');
}

/** Dönem bu firmada kilitli mi? */
export function findPeriodLock(db: Pick<DatabaseState, 'accountingPeriodLocks'>, tenantId: string, dateOrPeriod: unknown): PeriodLock | undefined {
  const period = periodOf(dateOrPeriod);
  if (!period) return undefined;
  return (db.accountingPeriodLocks || []).find(l => owned(l, tenantId) && l.period === period);
}

/**
 * Kilitli dönemde belge yazımını engeller — çağıran route işlemin başında çağırır.
 * Kilit yoksa no-op.
 */
export function assertPeriodOpen(db: Pick<DatabaseState, 'accountingPeriodLocks'>, tenantId: string, dateOrPeriod: unknown): void {
  const lock = findPeriodLock(db, tenantId, dateOrPeriod);
  if (lock) {
    throw new PeriodLockError(409, 'PERIOD_LOCKED', `${lock.period} dönemi kilitli; bu döneme belge kaydedilemez. Kilit notu: ${lock.note || '—'}`);
  }
}

export interface PeriodLockInput { period?: unknown; note?: unknown }

/** Girdi doğrulama (saf): dönem 'YYYY-MM', not ≤ 300 karakter. */
export function validatePeriodLockInput(value: PeriodLockInput, existing: Pick<DatabaseState, 'accountingPeriodLocks'>, tenantId: string):
  { ok: boolean; message?: string; normalized?: { period: string; note?: string } } {
  const period = typeof value?.period === 'string' ? value.period.trim() : '';
  if (!isRealPeriod(period)) return { ok: false, message: 'Dönem YYYY-AA biçiminde olmalıdır (ör. 2026-11).' };
  if (findPeriodLock(existing, tenantId, period)) return { ok: false, message: `${period} dönemi zaten kilitli.` };
  const note = typeof value?.note === 'string' ? value.note.trim().slice(0, 300) : '';
  return { ok: true, normalized: { period, ...(note ? { note } : {}) } };
}

/** Firmanın kilitleri (en yeni dönem önce). Salt okunur türetim. */
export function listPeriodLocks(db: Pick<DatabaseState, 'accountingPeriodLocks'>, tenantId: string): PeriodLock[] {
  return (db.accountingPeriodLocks || []).filter(l => owned(l, tenantId)).sort((a, b) => b.period.localeCompare(a.period));
}
