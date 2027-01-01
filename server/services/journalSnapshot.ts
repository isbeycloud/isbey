/**
 * İŞBEY CLOUD — DÖNEM SONU: KALICI YEVMMİYE ANLIK GÖRÜNTÜSÜ (D5, 2026-12-23)
 * ============================================================================
 * Kullanıcı kararı (D5): "Kalıcı yevmiye ve dönem sonu altyapısını AŞAMALI
 * geliştir." Bu adım: dönem kapanışı = o dönemin yevmiye fişlerinin DEĞİŞMEZ
 * anlık görüntüsü + dönem kilidi + okuma tarafında snapshot'ın kullanılması.
 *
 * NEDEN: Mevcut `deriveJournal` yevmiyeyi HER OKUMADA operasyonel
 * kayıtlardan yeniden türetir. Dönem kapandıktan sonra bir fatura iptal
 * edilirse / kayıt değişirse kapanmış dönemin yevmiyesi de değişirdi. Kapanan
 * dönemin defteri artık DEĞİŞMEZ olmalı (yevmiye defteri, e-Defter beratın
 * mantığı).
 *
 * TASARIM:
 *  - `closePeriod`: dönemin türetilmiş fişlerini (`deriveJournal`) alır,
 *    dönem içindekileri kanonik kopyalar, sha256 hash hesaplar, snapshot
 *    yazar ve dönemi KİLİTLER (accountingPeriodLocks). Aynı dönem ikinci kez
 *    kapatılamaz (409).
 *  - `journalEntriesForPeriod`: KAPANMIŞ dönem için snapshot fişlerini döner;
 *    AÇIK dönem için türetilmiş fişleri döner. Böylece kapanmış dönemin
 *    defteri sonradan değişmez.
 *  - `verifySnapshotHash`: snapshot bütünlüğünü (hash) yeniden hesaplar.
 *  - Dönem kilidi hâlâ `assertPeriodOpen` ile belge yazımını engeller.
 *
 * SAFLIK: bu modül storage'a kendisi YAZMAZ — `draft` alan fonksiyonlar
 * çağıranın transaction'ı içinde çalışır (route katmanı sağlar).
 */
import { createHash } from 'node:crypto';
import type { AccountingJournalSnapshot, DatabaseState, PeriodLock } from '../db/schema';
import {
  deriveJournal, type JournalEntry, type SkippedRecord,
} from './accountingLedger';
import { assertPeriodOpen, findPeriodLock, isRealPeriod, PeriodLockError, periodOf } from './periodLock';

export class JournalSnapshotError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message); }
}

const owned = (r: { tenantId?: string }, tenantId: string) =>
  (r.tenantId || '') === tenantId || (!r.tenantId && tenantId === 'tnt-isbey');

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** Kanonik JSON (anahtar sırası sabit) — hash için deterministik. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`;
}

/** Snapshot içeriğinin (entries+skipped) sha256'sı. */
export function hashSnapshotContent(content: { entries: unknown[]; skipped: unknown[] }): string {
  return createHash('sha256').update(canonical({ entries: content.entries, skipped: content.skipped }), 'utf8').digest('hex');
}

// Önceki sürümler aynı atlanan belgeyi birden fazla kapanışa kopyalayabiliyordu.
// Eski görüntüleri değiştirmeden yalnızca rapordaki tekrarları kaldır.
export function mergeSkippedRecords(snapshots: AccountingJournalSnapshot[], live: SkippedRecord[]): SkippedRecord[] {
  const key = (sk: SkippedRecord) => JSON.stringify([sk.source, sk.documentNo, sk.reason]);
  const frozen = new Map<string, SkippedRecord>();
  for (const snapshot of snapshots) {
    if (!Array.isArray(snapshot.skipped)) continue;
    for (const sk of snapshot.skipped) {
      if (sk) frozen.set(key(sk), sk);
    }
  }
  return [...frozen.values(), ...live.filter(sk => !frozen.has(key(sk)))];
}

/** Dönem aralığındaki fişleri ve atlananları döner (salt okunur). */
export function entriesForPeriod(
  db: DatabaseState, tenantId: string, period: string,
): { entries: JournalEntry[]; skipped: SkippedRecord[] } {
  const all = deriveJournal(db, tenantId, sourceMonth => sourceMonth === period);
  const month = (d: string) => (d || '').slice(0, 7);
  return {
    entries: all.entries.filter(e => month(e.date) === period),
    skipped: all.skipped,
  };
}

/** Bu firmanın bu döneme ait snapshot'ı var mı? */
export function findJournalSnapshot(
  db: Pick<DatabaseState, 'accountingJournalSnapshots'>, tenantId: string, period: string,
): AccountingJournalSnapshot | undefined {
  return (db.accountingJournalSnapshots || []).find(s => owned(s, tenantId) && s.period === period);
}

/** Snapshot'ın hash'i kaydıyla uyuşuyor mu? */
export function verifyJournalSnapshot(snapshot: AccountingJournalSnapshot): boolean {
  return snapshot.hash === hashSnapshotContent({ entries: snapshot.entries, skipped: snapshot.skipped });
}

/**
 * Dönemi KAPATIR: türetilmiş dönem fişlerini değişmez snapshot'a yazar ve
 * dönemi kilitler (accountingPeriodLocks). `draft` bir transaction draft'ıdır.
 * Aynı dönem zaten kilitli/snapshot'lıysa 409 (veri kaybı/çift kapanış yok).
 */
export function closePeriodInDraft(
  draft: DatabaseState,
  tenantId: string,
  periodRaw: unknown,
  actorName: string,
  note?: string,
): { snapshot: AccountingJournalSnapshot; lock: PeriodLock } {
  const period = periodOf(periodRaw);
  if (!period || !isRealPeriod(period)) {
    throw new JournalSnapshotError(400, 'INVALID_PERIOD', 'Dönem YYYY-AA biçiminde olmalıdır (ör. 2026-11).');
  }
  if (findJournalSnapshot(draft, tenantId, period)) {
    throw new JournalSnapshotError(409, 'ALREADY_CLOSED', `${period} dönemi zaten kapatılmış.`);
  }
  if (findPeriodLock(draft, tenantId, period)) {
    throw new JournalSnapshotError(409, 'ALREADY_LOCKED', `${period} dönemi zaten kilitli (kapanış snapshot'ı yok; önce kilidi açın).`);
  }
  const { entries, skipped } = entriesForPeriod(draft, tenantId, period);
  const debitTotal = round2(entries.reduce((s, e) => s + e.lines.reduce((x, l) => x + (Number(l.debit) || 0), 0), 0));
  const creditTotal = round2(entries.reduce((s, e) => s + e.lines.reduce((x, l) => x + (Number(l.credit) || 0), 0), 0));
  const balanced = Math.abs(debitTotal - creditTotal) < 0.01;
  if (!balanced) {
    throw new JournalSnapshotError(400, 'UNBALANCED_JOURNAL', `Dönem yevmiyesi dengesiz (borç ${debitTotal} ≠ alacak ${creditTotal}); kapanış yapılmadı.`);
  }
  const copiedEntries = entries.map(e => ({
    id: e.id, sourceKey: e.sourceKey, source: String(e.source), documentNo: e.documentNo, documentId: e.documentId,
    date: e.date, description: e.description,
    lines: e.lines.map(l => ({
      id: l.id, accountCode: l.accountCode, accountName: l.accountName,
      debit: round2(l.debit), credit: round2(l.credit),
      ...(l.description ? { description: l.description } : {}),
      ...(l.ref ? { ref: l.ref } : {}),
    })),
    ...(e.createdBy ? { createdBy: e.createdBy } : {}),
    ...(e.approximate ? { approximate: true } : {}),
  }));
  const copiedSkipped = skipped.map(s => ({ source: s.source, documentNo: s.documentNo, reason: s.reason }));
  const hash = hashSnapshotContent({ entries: copiedEntries, skipped: copiedSkipped });
  const now = new Date().toISOString();
  const snapshot: AccountingJournalSnapshot = {
    id: `jsnap-${period}-${Date.now()}`,
    tenantId, period,
    entries: copiedEntries, skipped: copiedSkipped,
    entryCount: copiedEntries.length, debitTotal, creditTotal, balanced,
    hash, closedBy: actorName, closedAt: now,
  };
  if (!draft.accountingJournalSnapshots) draft.accountingJournalSnapshots = [];
  draft.accountingJournalSnapshots.push(snapshot);
  // Dönem kilidi (belge yazımını engeller).
  const lock: PeriodLock = {
    id: `plk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    tenantId, period, ...(note && note.trim() ? { note: note.trim().slice(0, 300) } : { note: 'Dönem kapanışı' }),
    lockedBy: actorName, lockedAt: now,
  };
  if (!draft.accountingPeriodLocks) draft.accountingPeriodLocks = [];
  draft.accountingPeriodLocks.push(lock);
  return { snapshot, lock };
}

/**
 * Kapanan dönemin kilidini AÇAR: snapshot KORUNUR (kalıcı yevmiye), ama
 * döneme yeniden belge yazılabilir. Snapshot silinmediği için okuma tarafı
 * yine snapshot'ı kullanır; "yeniden kapat" için ayrı akış gerekir (şimdilik
 * snapshot varsa kapanış engellenir — veri kaybı yok).
 */
export function unlockClosedPeriodInDraft(
  draft: DatabaseState, tenantId: string, period: string,
): void {
  if (!isRealPeriod(period)) throw new JournalSnapshotError(400, 'INVALID_PERIOD', 'Dönem YYYY-AA biçiminde olmalıdır.');
  const locks = draft.accountingPeriodLocks || [];
  const lock = locks.find(l => owned(l, tenantId) && l.period === period);
  if (!lock) throw new JournalSnapshotError(404, 'NOT_FOUND', `${period} dönemi kilitli değil.`);
  if (findJournalSnapshot(draft, tenantId, period)) {
    throw new JournalSnapshotError(409, 'HAS_SNAPSHOT', `${period} dönemi kapanış snapshot'ına sahip; kilit açılamaz.`);
  }
  draft.accountingPeriodLocks = locks.filter(l => l.id !== lock.id);
}

/**
 * Okuma tarafı: bir dönemin yevmiye fişlerini döner.
 *  - Dönem KAPANMIŞSA (snapshot var): snapshot'taki donmuş fişler döner
 *    (sonradan kayıt değişse bile defter aynı kalır).
 *  - AÇIKSA: türetilmiş fişler döner.
 */
export function journalEntriesForPeriod(
  db: DatabaseState, tenantId: string, period: string,
): { entries: JournalEntry[]; skipped: SkippedRecord[]; frozen: boolean; snapshotValid?: boolean } {
  const snap = findJournalSnapshot(db, tenantId, period);
  if (snap) {
    return {
      entries: snap.entries as unknown as JournalEntry[],
      skipped: snap.skipped as unknown as SkippedRecord[],
      frozen: true,
      snapshotValid: verifyJournalSnapshot(snap),
    };
  }
  const { entries, skipped } = entriesForPeriod(db, tenantId, period);
  return { entries, skipped, frozen: false };
}

/**
 * Yazma öncesi kapı: dönem kapalıysa (snapshot'lı) doğrudan yazmaya izin
 * vermez. `assertPeriodOpen` kilidi zaten engeller; bu ek kontrol kilidin
 * yanlışlıkla açılmasına rağmen snapshot'lı döneme yazımı engeller.
 */
export function assertPeriodNotClosed(db: DatabaseState, tenantId: string, dateOrPeriod: unknown): void {
  const period = periodOf(dateOrPeriod);
  if (!period) return;
  if (findJournalSnapshot(db, tenantId, period)) {
    throw new JournalSnapshotError(409, 'PERIOD_CLOSED', `${period} dönemi kapatılmış (yevmiye snapshot'ı donmuş); bu döneme belge yazılamaz.`);
  }
  assertPeriodOpen(db, tenantId, period);
}

export { PeriodLockError };
