import { storage } from '../db/storage';
import type { DatabaseState } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';
import { getDueAlerts, type DueAlertAccess } from './dueAlerts';
import type { DueAlert } from '../../src/types/dueAlerts';
import { enqueueMail, attemptDelivery } from './emailOutboxService';
import { istanbulToday } from './debtTracking';

/**
 * VADE HATIRLATMA E-POSTALARI (2026-12-31)
 * ============================================================================
 * Açık satış faturası/çek/senet vadeleri için cariye hatırlatma e-postası.
 * Kurallar:
 *  - Yalnız tahsilat yönü (collection) hatırlatılır; ödeme vadeleri müşteriye
 *    gönderilmez.
 *  - Cari e-postası belge kaydındaki `customerId`den GÜVENLİ çözülür; e-posta
 *    yoksa mail UYDURULMAZ, kayıt "e-posta yok" olarak raporlanır.
 *  - Mükerrer koruma: aynı belge + aynı vade için `dedupeKey` ile tek kayıt;
 *    ikinci koşu yeniden kuyruğa YAZMAZ.
 *  - Gönderim gerçek durumu posta kuyruğunda saklanır (SENT/QUEUED/FAILED);
 *    SMTP yoksa mail QUEUED kalır, "gönderildi" DENMEZ.
 */

export function dueReminderKey(tenantId: string, alert: Pick<DueAlert, 'kind' | 'id' | 'dueDate'>): string {
  return `due:${tenantId}:${alert.kind}:${alert.id}:${alert.dueDate}`;
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function dueReminderMail(alert: DueAlert, companyTitle: string) {
  const kindLabel = alert.kind === 'invoice' ? 'faturanız' : alert.kind === 'check' ? 'çekiniz' : 'senediniz';
  const stateText = alert.state === 'overdue'
    ? `${alert.dueDate} vadeli`
    : alert.state === 'today'
      ? 'bugün vadeli'
      : `${alert.dueDate} vadeli`;
  const subject = `Ödeme hatırlatma: ${alert.documentNo} (${stateText})`;
  const amountText = `${alert.amount.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${alert.currency === 'TRY' ? 'TL' : alert.currency}`;
  const text = [
    `Sayın ${alert.customerTitle},`,
    '',
    `${companyTitle} tarafından düzenlenen ${alert.documentNo} numaralı ${kindLabel} için açık tutar: ${amountText}.`,
    `Vade durumu: ${stateText}.`,
    '',
    'Ödemenizi gerçekleştirmeniz rica olunur. Bilgi için bizimle iletişime geçebilirsiniz.',
    '',
    companyTitle,
  ].join('\n');
  const html = `<html lang="tr"><body style="font-family:Arial,sans-serif;color:#202b3d">`
    + `<p>Sayın ${escapeHtml(alert.customerTitle)},</p>`
    + `<p>${escapeHtml(companyTitle)} tarafından düzenlenen <strong>${escapeHtml(alert.documentNo)}</strong> numaralı ${kindLabel} için açık tutar: <strong>${escapeHtml(amountText)}</strong>.</p>`
    + `<p>Vade durumu: ${escapeHtml(stateText)}.</p>`
    + `<p>Ödemenizi gerçekleştirmeniz rica olunur.</p>`
    + `<p>${escapeHtml(companyTitle)}</p></body></html>`;
  return { subject, text, html };
}

function resolveCustomerEmail(db: DatabaseState, tenantId: string, alert: DueAlert): { email?: string; reason?: string } {
  if (!alert.customerId) return { reason: 'Belge üzerinde cari kaydı yok; e-posta çözümlenemedi.' };
  const customer = (db.customers || []).find(c => c.id === alert.customerId && isOwnedBy(c, tenantId) && !c.deletedAt);
  if (!customer) return { reason: 'Cari kaydı bulunamadı veya bu firmaya ait değil.' };
  const email = (customer.email || '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { reason: `${customer.title} için geçerli bir cari e-postası tanımlı değil.` };
  return { email };
}

export interface DueReminderSendResult {
  ok: boolean;
  queued: boolean;
  status?: string;
  email?: string;
  reason?: string;
}

/** Tek vade için hatırlatma kuyruğa yazar ve göndermeyi dener (mükerrer korumalı). */
export async function sendDueReminderForAlert(
  tenantId: string,
  alert: DueAlert,
  actor?: { id: string; name: string },
): Promise<DueReminderSendResult> {
  if (alert.direction !== 'collection') {
    return { ok: false, queued: false, reason: 'Hatırlatma yalnız tahsilat vadeleri için gönderilir.' };
  }
  const key = dueReminderKey(tenantId, alert);
  const db = storage.getState();
  const resolved = resolveCustomerEmail(db, tenantId, alert);
  if (!resolved.email) return { ok: false, queued: false, reason: resolved.reason };

  let queuedItem: ReturnType<typeof enqueueMail> | null = null;
  let duplicate = false;
  await storage.runTransaction(draft => {
    const existing = (draft.emailOutbox || []).find(m => m.dedupeKey === key);
    if (existing) {
      duplicate = true;
      queuedItem = existing;
      return;
    }
    const companyTitle = (draft.tenants || []).find(t => t.id === tenantId)?.title
      || (draft.company as any)?.title || 'Firmanız';
    const mail = dueReminderMail(alert, companyTitle);
    queuedItem = enqueueMail(draft, {
      to: resolved.email!,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      tenantId,
      kind: 'DUE_REMINDER',
      dedupeKey: key,
    });
  });
  if (duplicate) {
    return { ok: false, queued: false, status: queuedItem?.status, email: resolved.email, reason: 'Bu belge ve vade için hatırlatma zaten kuyrukta/gönderildi; ikinci kez yazılmadı.' };
  }
  const delivered = queuedItem ? await attemptDelivery(queuedItem.id) : null;
  const status = delivered?.status || queuedItem?.status;
  if (actor && status) {
    storage.addAuditLog({
      userId: actor.id, username: actor.name, companyId: tenantId,
      action: 'UPDATE', module: 'DUE_REMINDER',
      documentNo: alert.documentNo,
      details: `Vade hatırlatma e-postası ${resolved.email} adresine kuyruğa yazıldı (durum: ${status}).`,
      ipAddress: '127.0.0.1',
    });
  }
  return {
    ok: status === 'SENT',
    queued: true,
    status,
    email: resolved.email,
    reason: status === 'SENT' ? undefined : 'Hatırlatma kuyruğa yazıldı; gönderim sonucu posta kuyruğunda izlenir.',
  };
}

export interface DueReminderRunResult {
  ok: boolean;
  tenantId?: string;
  queued: number;
  alreadySent: number;
  noEmail: number;
  details: string[];
}

const SYSTEM_ACCESS: DueAlertAccess = { collection: true, payment: false, check: true, promissory: true };

/** Bir firmanın açık tahsilat vadeleri için hatırlatmaları kuyruğa yazar. */
export async function runDueRemindersForTenant(
  tenantId: string,
  actor = { id: 'sistem-vade-hatirlatma', name: 'Vade Hatırlatma' },
  now = new Date(),
  access: DueAlertAccess = SYSTEM_ACCESS,
): Promise<DueReminderRunResult> {
  const result: DueReminderRunResult = { ok: true, tenantId, queued: 0, alreadySent: 0, noEmail: 0, details: [] };
  const db = storage.getState();
  const alerts: DueAlert[] = [];
  getDueAlerts(db, tenantId, access, {
    offset: 0, limit: 0,
    direction: 'collection',
    onAlert: alert => { if (alert.direction === 'collection') alerts.push(alert); },
  }, now);
  for (const alert of alerts) {
    const send = await sendDueReminderForAlert(tenantId, alert, actor);
    if (send.queued) result.queued++;
    else if (send.reason?.includes('zaten')) result.alreadySent++;
    else {
      result.noEmail++;
      if (result.details.length < 5) result.details.push(`${alert.documentNo}: ${send.reason || 'gönderilemedi'}`);
    }
  }
  void istanbulToday(now);
  return result;
}

/** Periyodik gönderim yalnız açıkça etkinleştirilen aktif firmalarda çalışır. */
export async function runDueRemindersAll(): Promise<DueReminderRunResult[]> {
  const enabled = new Set((process.env.DUE_REMINDER_TENANT_IDS || '').split(',').map(id => id.trim()).filter(Boolean));
  if (!enabled.size) return [];
  const tenantIds = storage.getState().tenants
    .filter(t => enabled.has(t.id) && t.status === 'ACTIVE' && !t.isArchived)
    .map(t => t.id);
  const results: DueReminderRunResult[] = [];
  for (const tenantId of tenantIds) {
    try { results.push(await runDueRemindersForTenant(tenantId)); }
    catch (error) {
      console.warn(`[DUE-REMINDER] ${tenantId} koşusu hata verdi:`, error instanceof Error ? error.message : error);
    }
  }
  return results;
}

export function startDueReminderWorker(): void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    runDueRemindersAll()
      .catch(error => console.warn('[DUE-REMINDER] Periyodik koşu hatası:', error instanceof Error ? error.message : error))
      .finally(() => { running = false; });
  };
  const t1 = setTimeout(tick, 60000);
  const t2 = setInterval(tick, 6 * 60 * 60 * 1000);
  t1.unref(); t2.unref();
}
