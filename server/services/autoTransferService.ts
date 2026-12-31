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

/**
 * 2026-12-31 (Codex bulgusu): Kilit ÖNCE TEKİL (boolean) idi — bir firmanın
 * manuel koşusu diğer firmanın periyodik koşusunu engelliyordu. Artık kilit
 * tenant bazlıdır: aynı firmada üst üste koşu engellenir, firmalar bağımsız.
 */
const runningTenants = new Set<string>();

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
  if (runningTenants.has(tenantId)) {
    return { ok: false, skipped: true, reason: 'Otomatik aktarım bu firma için zaten çalışıyor.', imported: 0, summary: '' };
  }
  runningTenants.add(tenantId);
  try {
    await IncomingInvoiceService.syncIncomingInvoices(tenantId, { preset: 'LAST_7' }, { userId: actor.id, username: actor.name });
    const records = (storage.getState().incomingInvoices || [])
      .filter(row => row.tenantId === tenantId && isIncomingInvoice(row) && ['RECEIVED', 'ACCEPTED'].includes(row.status))
      .sort((a, b) => (a.issueDate || '').localeCompare(b.issueDate || ''));
    let imported = 0;
    let review = 0;
    const problems: string[] = [];
    // 2026-12-31 (Codex bulgusu): Önce ilk 20 belge taranıyordu; ilk 20
    // eşleştirme bekliyorsa arkadaki hazır belgeler hiç işlenmiyordu. Artık
    // belgeler ÖNCE sınıflandırılır: hazır olanlar öncelikli işlenir (üst sınır
    // yine 20), bekleyenler sayılır ve özet/panelde görünür kalır.
    const readyQueue: Array<{ record: IncomingInvoice; revision: string }> = [];
    for (const record of records) {
      let preview: ReturnType<typeof inspectIncomingTransfer>;
      try {
        preview = inspectIncomingTransfer(tenantId, record, cards);
      } catch {
        review++;
        if (problems.length < 3) problems.push(`${record.invoiceNo || record.uuid}: Belge içeriği açılamadı.`);
        continue;
      }
      if (preview.state === 'ready' && preview.transfer && preview.revision) {
        readyQueue.push({ record, revision: preview.revision });
      } else if (preview.state === 'review') {
        review++;
        if (problems.length < 3) problems.push(`${record.invoiceNo || record.uuid}: ${preview.issue}`);
      }
    }
    for (const { record, revision } of readyQueue.slice(0, 20)) {
      const result = await transferIncomingItem(tenantId, actor,
        { id: record.id, revision }, cards);
      if (result.outcome === 'imported') imported++;
      else if (result.outcome === 'review') {
        review++;
        if (problems.length < 3) problems.push(`${record.invoiceNo || record.uuid}: ${result.message}`);
      }
    }
    // 2026-12-31 (Codex bulgusu): Üst sınıra takılan HAZIR belgeler "eşleştirme
    // bekliyor" DEĞİLDİR — sonraki aktarımı beklerler. Yanlış sınıflandırmak
    // kullanıcıyı eşleştirme yapmaya yönlendirirdi; ayrı sayılır ve öyle yazılır.
    const deferredReady = Math.max(0, readyQueue.length - 20);
    const panel = getAutoTransferPanel(tenantId, cards);
    const summary = `Otomatik aktarım: ${imported} belge içe aktarıldı`
      + (review ? `, ${review} belge eşleştirme bekliyor` : '')
      + (deferredReady ? `, ${deferredReady} hazır belge sonraki aktarımı bekliyor` : '')
      + `. Bekleyen: ${panel.counts.waiting + panel.counts.ready} belge · Sorunlu: ${panel.counts.problems} belge.`;
    const now = new Date().toISOString();
    storage.update(db => {
      const target = (db.tenantEinvoiceSettings || []).find(s => s.tenantId === tenantId);
      if (target) {
        target.autoTransferLastRunAt = now;
        target.autoTransferLastSummary = summary;
        target.updatedAt = now;
      }
      // 2026-12-31 (Codex bulgusu): Bildirim YALNIZ hareket/sorun varken
      // yazılıyordu; sessiz koşu kullanıcıya "çalıştı mı?" sorusunu bırakıyordu.
      // Artık TAMAMLANAN her koşu (anahtar açık) bildirim yazar.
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
    }, true);
    storage.addAuditLog({
      userId: actor.id, username: actor.name, companyId: tenantId,
      action: 'AUTO_TRANSFER_RUN', module: 'E_INVOICE',
      details: summary, ipAddress: '127.0.0.1',
    });
    return { ok: true, imported, review, summary };
  } finally {
    runningTenants.delete(tenantId);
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
