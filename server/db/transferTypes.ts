/**
 * VERİ AKTARIMI — KALICI ŞEMA TİPLERİ (2026-12-05)
 * ================================================
 * `schema.ts` içinden `import()` ile referans verilir; döngüsel bağımlılık
 * olmaması için tipler AYRI dosyada tutulur (schema → transferTypes tek yön).
 *
 * NOT: Bu kayıtlar MALİ KAYIT DEĞİLDİR. Cari/stok/fatura defterine yazılmaz;
 * yalnız aktarım işinin durumunu, onayını ve satır sonuçlarını tutar.
 */

export type TransferImportKind = 'CUSTOMERS' | 'PRODUCTS' | 'INVOICES' | 'MONEY' | 'BANK_STATEMENT';

export type TransferImportStatus = 'PREVIEWED' | 'APPLYING' | 'APPLIED' | 'PARTIAL' | 'FAILED' | 'CANCELLED';

export interface TransferImportRowRecord {
  /** Satır idempotency anahtarı. */
  key: string;
  line: number;
  status: 'PENDING' | 'WRITTEN' | 'SKIPPED' | 'FAILED';
  message?: string;
}

export interface TransferImportJobRecord {
  id: string;
  tenantId: string;
  kind: TransferImportKind;
  /** Kaynak dosyanın SHA-256'sı (içerik). */
  fileHash: string;
  fileName?: string;
  source?: string;
  /** Devir tarihi (ISO gün) — zorunlu. */
  transferDate: string;
  /** Kolon eşlemesi sürümü. */
  mappingVersion: number;
  /** Önizleme revizyonu (plan hash'i) — onayla birlikte saklanır. */
  revision: string;
  approvedBy?: string;
  approvedAt?: string;
  status: TransferImportStatus;
  rows: TransferImportRowRecord[];
  counts: { planned: number; written: number; skipped: number; failed: number };
  createdAt: string;
  updatedAt: string;
}
