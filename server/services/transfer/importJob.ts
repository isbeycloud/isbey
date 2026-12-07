/**
 * AKTARIM İŞİ — IDEMPOTENCY, ONAY VE DENETİM (2026-12-05)
 * ======================================================
 * Her aktarım bir "iş" (job) olarak izlenir. Amaç:
 *
 *  • AYNI DOSYA İKİ KEZ → İKİNCİ KAYIT YOK. Anahtar: dosya SHA-256 + firma +
 *    aktarım türü + devir tarihi.
 *  • ÖNİZLEME → UYGULAMA arasında veri değişirse ESKİ ONAY GEÇERSİZ.
 *    `revision` (plan özeti hash'i) onayla birlikte saklanır; uygulamada
 *    yeniden hesaplanan revizyon farklıysa 409.
 *  • SATIR BAZINDA idempotency: her satırın `key`'i bir kez yazılır.
 *  • YARIM KALAN İŞ: hangi satırların yazıldığı görünür; devam güvenli.
 *  • DENETİM: dosya hash'i, eşleme sürümü, kullanıcı onayı, sonuç sayıları.
 *
 * BU MODÜL YAZMAZ — yalnız iş kaydını ve kurallarını yönetir. Mali yazma
 * mevcut servislerle (`storage.runTransaction`, `recordCustomerVoucher`,
 * `planMigration.write`) yapılır.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseState } from '../../db/schema';
import type {
  TransferImportJobRecord, TransferImportKind, TransferImportRowRecord, TransferImportStatus,
} from '../../db/transferTypes';
import { storage } from '../../db/storage';

// Tip tek kaynaktan: `db/transferTypes.ts`. Burada YENİDEN TANIMLANMAZ.
export type ImportKind = TransferImportKind;
export type JobStatus = TransferImportStatus;
export type ImportJobRow = TransferImportRowRecord;
export type ImportJob = TransferImportJobRecord;

// ── Dosya kimliği ──────────────────────────────────────────────────────────

export function fileHashOf(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * Aynı dosyanın aynı firmada aynı türde tekrar aktarılmasını engelleyen
 * anahtar. Devir tarihi de girer: aynı dosyanın FARKLI bir devir tarihiyle
 * aktarılması AYRI iştir (kullanıcı bilinçli yapabilir).
 */
export function jobDedupKey(input: { tenantId: string; kind: ImportKind; fileHash: string; transferDate: string }): string {
  return `${input.tenantId}:${input.kind}:${input.fileHash}:${input.transferDate}`;
}

export function findExistingJob(db: DatabaseState, input: { tenantId: string; kind: ImportKind; fileHash: string; transferDate: string }): ImportJob | undefined {
  const key = jobDedupKey(input);
  return (db.transferImportJobs || []).find(j => jobDedupKey(j) === key && (j.status === 'APPLIED' || j.status === 'PARTIAL' || j.status === 'APPLYING'));
}

// ── İş oluşturma / onay ────────────────────────────────────────────────────

export interface CreateJobInput {
  tenantId: string;
  kind: ImportKind;
  fileHash: string;
  fileName?: string;
  source?: string;
  transferDate: string;
  mappingVersion: number;
  revision: string;
  rows: Array<{ key: string; line: number }>;
}

/**
 * Önizleme sonucunu iş kaydı olarak saklar. **Mali kayıt YAZMAZ.**
 * Aynı dosya daha önce BAŞARIYLA uygulanmışsa yeni iş AÇILMAZ; mevcut iş
 * döner (`alreadyApplied: true`) — bu, çift kaydın ilk kapısıdır.
 */
export async function createPreviewJob(input: CreateJobInput, userId: string): Promise<{ job: ImportJob; alreadyApplied: boolean }> {
  return storage.runTransaction(draft => {
    const mevcut = findExistingJob(draft, input);
    if (mevcut) return { job: mevcut, alreadyApplied: true };

    const now = new Date().toISOString();
    const job: ImportJob = {
      id: `imp-${randomUUID()}`,
      tenantId: input.tenantId,
      kind: input.kind,
      fileHash: input.fileHash,
      fileName: input.fileName,
      source: input.source,
      transferDate: input.transferDate,
      mappingVersion: input.mappingVersion,
      revision: input.revision,
      status: 'PREVIEWED',
      rows: input.rows.map(r => ({ key: r.key, line: r.line, status: 'PENDING' as const })),
      counts: { planned: input.rows.length, written: 0, skipped: 0, failed: 0 },
      createdAt: now,
      updatedAt: now,
    };
    draft.transferImportJobs ||= [];
    draft.transferImportJobs.push(job);
    void userId;
    return { job, alreadyApplied: false };
  });
}

export type ApproveResult =
  | { ok: true; job: ImportJob }
  | { ok: false; code: 'NOT_FOUND' | 'REVISION_STALE' | 'NOT_PREVIEWED' | 'ALREADY_APPLIED'; message: string; job?: ImportJob };

/**
 * Önizlemeyi onaylar. `revision` ÖNİZLEMEDEKİ değerle AYNI olmalıdır;
 * farklıysa onay GEÇERSİZ (veri değişmiş → yeniden hesapla).
 */
export async function approveJob(input: {
  tenantId: string; jobId: string; revision: string; userId: string;
}, recomputedRevision: string): Promise<ApproveResult> {
  return storage.runTransaction(draft => {
    const job = (draft.transferImportJobs || []).find(j => j.id === input.jobId && j.tenantId === input.tenantId);
    if (!job) return { ok: false as const, code: 'NOT_FOUND' as const, message: 'Aktarım işi bulunamadı.' };
    const existing = findExistingJob(draft, job);
    if (existing && existing.id !== job.id) {
      return { ok: false as const, code: 'ALREADY_APPLIED' as const, message: 'Bu dosya için aktarım zaten başladı.', job: existing };
    }
    if (job.status === 'APPLIED' || job.status === 'PARTIAL') {
      return { ok: false as const, code: 'ALREADY_APPLIED' as const, message: 'Bu iş zaten uygulanmış.', job };
    }
    if (job.status !== 'PREVIEWED') {
      return { ok: false as const, code: 'NOT_PREVIEWED' as const, message: `İş durumu onaya uygun değil: ${job.status}`, job };
    }
    // İKİ KONTROL: onaydaki revizyon hem işteki hem YENİDEN HESAPLANAN ile aynı olmalı.
    if (job.revision !== input.revision || recomputedRevision !== input.revision) {
      return {
        ok: false as const, code: 'REVISION_STALE' as const,
        message: 'Önizleme eski: veri veya eşleme değişti. Yeniden önizleyip onaylayın.', job,
      };
    }
    job.approvedBy = input.userId;
    job.approvedAt = new Date().toISOString();
    job.status = 'APPLYING';
    job.updatedAt = job.approvedAt;
    return { ok: true as const, job };
  });
}

/**
 * Satır sonucunu yazar. Aynı `key` ikinci kez WRITTEN yapılamaz
 * (satır bazında idempotency).
 */
export async function markRow(input: {
  tenantId: string; jobId: string; key: string; status: 'WRITTEN' | 'SKIPPED' | 'FAILED'; message?: string;
}): Promise<{ duplicate: boolean }> {
  return storage.runTransaction(draft => {
    const job = (draft.transferImportJobs || []).find(j => j.id === input.jobId && j.tenantId === input.tenantId);
    if (!job) return { duplicate: false };
    const row = job.rows.find(r => r.key === input.key);
    if (!row) return { duplicate: false };
    if (row.status === 'WRITTEN') return { duplicate: true };
    row.status = input.status;
    row.message = input.message;
    job.updatedAt = new Date().toISOString();
    job.counts = {
      planned: job.rows.length,
      written: job.rows.filter(r => r.status === 'WRITTEN').length,
      skipped: job.rows.filter(r => r.status === 'SKIPPED').length,
      failed: job.rows.filter(r => r.status === 'FAILED').length,
    };
    return { duplicate: false };
  });
}

/**
 * İşi kapatır. Bazı satırlar yazıldı bazıları yazılmadıysa `PARTIAL`.
 * Yarıda kalan iş `APPLYING` olarak kalır ve devam ettirilebilir.
 */
export async function finishJob(input: { tenantId: string; jobId: string; failed?: string }): Promise<ImportJob | null> {
  return storage.runTransaction(draft => {
    const job = (draft.transferImportJobs || []).find(j => j.id === input.jobId && j.tenantId === input.tenantId);
    if (!job) return null;
    const written = job.rows.filter(r => r.status === 'WRITTEN').length;
    const failed = job.rows.filter(r => r.status === 'FAILED').length;
    const pending = job.rows.filter(r => r.status === 'PENDING').length;
    job.status = failed > 0 || (written > 0 && pending > 0) ? 'PARTIAL' : pending > 0 ? 'APPLYING' : 'APPLIED';
    if (input.failed && written === 0) job.status = 'FAILED';
    job.counts = {
      planned: job.rows.length,
      written,
      skipped: job.rows.filter(r => r.status === 'SKIPPED').length,
      failed,
    };
    job.updatedAt = new Date().toISOString();
    return job;
  });
}

/** Henüz yazılmamış satırlar — yarıda kalan işi güvenle sürdürmek için. */
export function pendingRows(job: ImportJob): ImportJobRow[] {
  return job.rows.filter(r => r.status === 'PENDING');
}

// ── Denetim ────────────────────────────────────────────────────────────────

export function auditEntry(job: ImportJob): {
  jobId: string; fileHash: string; mappingVersion: number; revision: string;
  approvedBy?: string; approvedAt?: string; status: JobStatus; counts: ImportJob['counts'];
} {
  return {
    jobId: job.id,
    fileHash: job.fileHash,
    mappingVersion: job.mappingVersion,
    revision: job.revision,
    approvedBy: job.approvedBy,
    approvedAt: job.approvedAt,
    status: job.status,
    counts: job.counts,
  };
}
