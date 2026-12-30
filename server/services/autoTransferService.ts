import { storage } from '../db/storage';
import type { IncomingInvoice } from '../db/schema';
import { IncomingInvoiceService } from './incomingInvoiceService';
import { inspectIncomingTransfer, type IncomingCardAccess } from './incomingBulkTransfer';
import { transferIncomingItem } from './invoiceTransferOperations';

/**
 * OTOMATİK FATURA AKTARIMI + KONTROL PANELİ (2026-12-30)
 * ============================================================================
 * Firma ayarı `autoTransferEnabled` AÇIKSA periyodik görev:
 *   1. Gelen faturaları eşitler (son 7 gün),
 *   2. Aktarıma HAZIR belgeleri otomatik içe aktarır (eşleştirme kartları
 *      otomatik açılabilir — toplu aktarımın kendi kapıları aynen geçerli),
 *   3. Sonucu özetleyip firma bildirimine yazar.
 * Eşleştirme bekleyen / sorunlu belgeler ASLA zorla aktarılmaz; panelde
 * kullanıcıya listelenir. Anahtar kapalıysa bu modül ağa hiç çıkmaz.
 */

export interface AutoTransferPanelRow {
  id: string;
  number: string;
  date: string;
  supplier: string;
  amount: number | null;
  currency: string;
  issue?: string;
  purchaseNo?: string;
}

export interface AutoTransferPanel {
  enabled: boolean;
  lastRunAt: string | null;
  lastSummary: string | null;
  counts: { imported: number; problems: number; waiting: number; ready: number; total: number };
  imported: AutoTransferPanelRow[];
  problems: AutoTransferPanelRow[];
  waiting: AutoTransferPanelRow[];
  ready: AutoTransferPanelRow[];
}

export interface AutoTransferRunResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  imported: number;
  review?: number;
  summary: string;
}

const LIST_CAP = 50;
const isIncomingInvoice = (row: IncomingInvoice) => row.documentKind !== 'DESPATCH';
const rowOf = (row: IncomingInvoice, extra?: Partial<AutoTransferPanelRow>): AutoTransferPanelRow => ({
  id: row.id,
  number: row.invoiceNo || row.uuid,
  date: row.issueDate || '',
  supplier: row.supplierTitle || row.supplierTaxNumber || '—',
  amount: row.declaredPayable ?? row.grandTotal ?? null,
  currency: row.currency || 'TRY',
  ...extra,
});

export function autoTransferSettings(tenantId: string) {
  const settings = (storage.getState().tenantEinvoiceSettings || []).find(s => s.tenantId === tenantId);
  return {
    settings,
    enabled: settings?.autoTransferEnabled === true,
    lastRunAt: settings?.autoTransferLastRunAt ?? null,
    lastSummary: settings?.autoTransferLastSummary ?? null,
  };
}

/** Panel (sayfa/pencere): belgeleri aktarılan / sorunlu / eşleştirme bekleyen / hazır olarak sınıflar. */
export function getAutoTransferPanel(tenantId: string, cards: IncomingCardAccess): AutoTransferPanel {
  const db = storage.getState();
  const records = (db.incomingInvoices || [])
    .filter(row => row.tenantId === tenantId && isIncomingInvoice(row))
    .sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || '') || a.id.localeCompare(b.id));
  const panel: AutoTransferPanel = {
    ...autoTransferSettings(tenantId),
    counts: { imported: 0, problems: 0, waiting: 0, ready: 0, total: records.length },
    imported: [], problems: [], waiting: [], ready: [],
  };
  const push = (bucket: 'imported' | 'problems' | 'waiting' | 'ready', row: AutoTransferPanelRow) => {
    panel.counts[bucket]++;
    if (panel[bucket].length < LIST_CAP) panel[bucket].push(row);
  };
  for (const record of records) {
    if (record.status === 'CONVERTED_TO_PURCHASE') {
      const purchase = record.convertedPurchaseInvoiceId
        ? db.invoices.find(i => i.id === record.convertedPurchaseInvoiceId)
        : undefined;
      push('imported', rowOf(record, purchase ? { purchaseNo: purchase.invoiceNo } : {}));
      continue;
    }
    if (record.status === 'UNREADABLE' || record.status === 'REJECTED') {
      push('problems', rowOf(record, {
        issue: record.status === 'UNREADABLE'
          ? (record.parseErrors?.[0] || 'Belge XML’i okunamadı; yeniden eşitleyin.')
          : (record.rejectionReason || 'Belge reddedildi.'),
      }));
      continue;
    }
    let preview: ReturnType<typeof inspectIncomingTransfer>;
    try {
      preview = inspectIncomingTransfer(tenantId, record, cards);
    } catch {
      push('problems', rowOf(record, { issue: 'Belge içeriği açılamadı; yeniden eşitleyin.' }));
      continue;
    }
    if (preview.state === 'done') {
      push('imported', rowOf(record));
    } else if (preview.state === 'ready') {
      push('ready', rowOf(record, { amount: preview.computed ?? preview.declared }));
    } else {
      push('waiting', rowOf(record, {
        amount: preview.computed ?? preview.declared,
        issue: preview.issue || 'Eşleştirme bekleniyor.',
      }));
    }
  }
  return panel;
}

/** Bildirim çanı için hafif özet: durum alanlarından sayar, XML açmaz (hızlı). */
export function autoTransferBellSummary(db: ReturnType<typeof storage.getState>, tenantId: string) {
  const settings = (db.tenantEinvoiceSettings || []).find(s => s.tenantId === tenantId);
  const records = (db.incomingInvoices || []).filter(row => row.tenantId === tenantId && isIncomingInvoice(row));
  const problems = records.filter(r => r.status === 'UNREADABLE' || r.status === 'REJECTED').length;
  const waiting = records.filter(r => r.status === 'RECEIVED' || r.status === 'ACCEPTED').length;
  return {
    enabled: settings?.autoTransferEnabled === true,
    waiting,
    problems,
    lastSummary: settings?.autoTransferLastSummary ?? null,
    lastRunAt: settings?.autoTransferLastRunAt ?? null,
  };
}

let running = false;

/**
 * Tek firma için otomatik aktarım koşusu. Anahtar kapalıysa ağa ÇIKMAZ.
 * Kart erişimi: sistem aktörü — toplu aktarımın kendi kapıları (eşleştirme,
 * tutar) aynen uygulanır; hazır olmayan belge aktarılmaz, listede kalır.
 */
export async function runAutoTransferForTenant(
  tenantId: string,
  actor: { id: string; name: string },
  cards: IncomingCardAccess = { supplier: true, product: true, matchCustomer: true, matchProduct: true },
): Promise<AutoTransferRunResult> {
  const { settings, enabled } = autoTransferSettings(tenantId);
  if (!enabled || !settings) {
    return { ok: false, skipped: true, reason: 'Otomatik aktarım bu firma için kapalı.', imported: 0, summary: '' };
  }
  if (running) {
    return { ok: false, skipped: true, reason: 'Otomatik aktarım zaten çalışıyor.', imported: 0, summary: '' };
  }
  running = true;
  try {
    await IncomingInvoiceService.syncIncomingInvoices(tenantId, { preset: 'LAST_7' }, { userId: actor.id, username: actor.name });
    const records = (storage.getState().incomingInvoices || [])
      .filter(row => row.tenantId === tenantId && isIncomingInvoice(row) && ['RECEIVED', 'ACCEPTED'].includes(row.status))
      .sort((a, b) => (a.issueDate || '').localeCompare(b.issueDate || ''));
    let imported = 0;
    let review = 0;
    const problems: string[] = [];
    for (const record of records.slice(0, 20)) {
      const preview = inspectIncomingTransfer(tenantId, record, cards);
      if (preview.state !== 'ready' || !preview.transfer || !preview.revision) {
        if (preview.state === 'review') {
          review++;
          if (problems.length < 3) problems.push(`${record.invoiceNo || record.uuid}: ${preview.issue}`);
        }
        continue;
      }
      const result = await transferIncomingItem(tenantId, actor,
        { id: record.id, revision: preview.revision }, cards);
      if (result.outcome === 'imported') imported++;
      else if (result.outcome === 'review') {
        review++;
        if (problems.length < 3) problems.push(`${record.invoiceNo || record.uuid}: ${result.message}`);
      }
    }
    const panel = getAutoTransferPanel(tenantId, cards);
    const summary = `Otomatik aktarım: ${imported} belge içe aktarıldı`
      + (review ? `, ${review} belge eşleştirme bekliyor` : '')
      + `. Bekleyen: ${panel.counts.waiting + panel.counts.ready} belge · Sorunlu: ${panel.counts.problems} belge.`;
    const now = new Date().toISOString();
    storage.update(db => {
      const target = (db.tenantEinvoiceSettings || []).find(s => s.tenantId === tenantId);
      if (target) {
        target.autoTransferLastRunAt = now;
        target.autoTransferLastSummary = summary;
        target.updatedAt = now;
      }
      if (imported > 0 || review > 0 || panel.counts.problems > 0) {
        if (!db.notifications) db.notifications = [];
        db.notifications.unshift({
          id: `notif-auto-${Date.now()}`,
          tenantId,
          type: 'SYSTEM_INFO',
          severity: review > 0 || panel.counts.problems > 0 ? 'WARNING' : 'SUCCESS',
          title: 'Otomatik fatura aktarımı tamamlandı',
          message: summary + (problems.length ? ` Örnek sorunlar: ${problems.join(' · ')}` : ''),
          isRead: false,
          createdAt: now,
        });
      }
    }, true);
    storage.addAuditLog({
      userId: actor.id, username: actor.name, companyId: tenantId,
      action: 'AUTO_TRANSFER_RUN', module: 'E_INVOICE',
      details: summary, ipAddress: '127.0.0.1',
    });
    return { ok: true, imported, review, summary };
  } finally {
    running = false;
  }
}

/** Periyodik görev: anahtarı açık tüm firmaları tek tek koşar; biri bozulursa diğerleri sürer. */
export async function runAutoTransferAll(): Promise<void> {
  const tenantIds = [...new Set(
    (storage.getState().tenantEinvoiceSettings || [])
      .filter(s => s.autoTransferEnabled === true && s.status === 'ACTIVE')
      .map(s => s.tenantId),
  )];
  for (const tenantId of tenantIds) {
    try {
      await runAutoTransferForTenant(tenantId, { id: 'sistem-otomatik-aktarim', name: 'Otomatik Aktarım' });
    } catch (error) {
      console.warn(`[AUTO-TRANSFER] ${tenantId} koşusu hata verdi:`, error instanceof Error ? error.message : error);
    }
  }
}
