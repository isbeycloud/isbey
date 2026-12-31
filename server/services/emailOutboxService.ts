import { randomUUID } from 'node:crypto';
import { storage } from '../db/storage';
import type { DatabaseState, EmailOutboxItem } from '../db/schema';
import { membershipFor } from '../security/memberships';
import { decryptSecret, encryptSecret, isEncrypted } from '../security/credentialVault';
import { readSmtpConfig, sendMail, type MailMessage, type MailResult } from './mailService';
import { userAccounts } from './userAccounts';
import { isOwnedBy } from '../security/tenantOwnership';

export interface QueueMailInput extends MailMessage {
  tenantId?: string;
  recipientUserId?: string;
  kind: EmailOutboxItem['kind'];
  /** 2026-12-31: Mükerrer koruma anahtarı (vade hatırlatma). */
  dedupeKey?: string;
}

const retryMinutes = [1, 5, 15, 60];
const registrationMaxAge = 72 * 60 * 60 * 1000;
const sending = new Map<string, Promise<EmailOutboxItem | null>>();

// 2026-12-01: `REGISTRATION_VERIFICATION` BİLİNÇLİ OLARAK LİSTEDE DEĞİL.
// O e-posta ŞİFRE İÇERMEZ; yalnız 6 haneli doğrulama kodu taşır. Yine de
// şifreli saklanır (aşağıda `encryptSecret` tüm gövdeler için çalışıyor) —
// buradaki liste yalnız "kimlik bilgisi içeren posta" politikasını belirler.
const containsCredentials = (item: EmailOutboxItem) => item.kind === 'REGISTRATION_PASSWORD' || item.kind === 'ACCOUNT_SETUP';

export function enqueueMail(db: DatabaseState, input: QueueMailInput): EmailOutboxItem {
  const item: EmailOutboxItem = {
    ...input,
    id: randomUUID(),
    to: input.to.trim().toLowerCase(),
    status: 'QUEUED',
    attempts: 0,
    createdAt: new Date().toISOString(),
  };
  if (containsCredentials(item)) {
    try {
      item.text = encryptSecret(item.text) || '';
      item.html = encryptSecret(item.html);
    } catch {
      item.text = '';
      item.html = undefined;
      item.status = 'FAILED';
      item.lastError = 'Kayıt e-postası için güvenli kuyruk kullanılamadı.';
    }
  }
  (db.emailOutbox ||= []).unshift(item);
  if (db.emailOutbox.length > 2000) db.emailOutbox = db.emailOutbox.filter((mail, index) => index < 2000 || mail.status === 'QUEUED');
  return item;
}

export async function queueAndSendMail(input: QueueMailInput): Promise<EmailOutboxItem> {
  const item = await storage.runTransaction(db => enqueueMail(db, input));
  return (await attemptDelivery(item.id)) || item;
}

function registrationMailIsCurrent(item: EmailOutboxItem) {
  if (!item.tenantId || !(Date.now() - Date.parse(item.createdAt) < registrationMaxAge)) return false;
  const db = storage.getState();
  const account = item.recipientUserId
    ? db.users.find(u => u.id === item.recipientUserId)
    : db.users.find(u => u.email?.toLowerCase() === item.to && u.companyId === item.tenantId);
  if (!account?.active) return false;
  const user = userAccounts.effectiveProfile(account);
  if (user.email?.toLowerCase() !== item.to) return false;
  const member = membershipFor(db, user.id, item.tenantId);
  return member?.status === 'active' && !member.deletedAt
    && (!user.passwordChangedAt || Date.parse(user.passwordChangedAt) <= Date.parse(item.createdAt));
}

async function sendQueuedMail(item: EmailOutboxItem): Promise<MailResult> {
  if (item.kind === 'RECONCILIATION') {
    const db = storage.getState();
    const statement = db.reconciliationStatements?.find(s => s.tenantId === item.tenantId && s.emailMessageId === item.id);
    const customer = statement && db.customers.find(c => c.id === statement.customerId && isOwnedBy(c, statement.tenantId) && !c.deletedAt);
    if (!statement || statement.status !== 'SENT' || customer?.email?.trim().toLowerCase() !== item.to) {
      return { success: false, message: 'Beyan artık yanıt beklemiyor veya cari e-posta adresi değişti.' };
    }
  }
  if (!containsCredentials(item)) return sendMail(item);
  if (!credentialMailIsCurrent(item)) {
    return { success: false, message: 'Şifre e-postasının süresi doldu veya giriş bilgileri değişti.' };
  }
  try {
    return sendMail({ ...item, text: decryptSecret(item.text, 'plaintext'),
      html: item.html ? decryptSecret(item.html, 'plaintext') : undefined });
  } catch {
    return { success: false, message: 'Kayıt e-postasının güvenli içeriği açılamadı.' };
  }
}

function credentialMailIsCurrent(item: EmailOutboxItem) {
  if (item.kind === 'REGISTRATION_PASSWORD') return registrationMailIsCurrent(item);
  const db = storage.getState();
  const account = db.users.find(user => user.id === item.recipientUserId && user.companyId === item.tenantId);
  return !!account && userAccounts.hasCurrentInitialSetup(db, account, item.to);
}

async function deliver(id: string) {
  const item = storage.getState().emailOutbox?.find(m => m.id === id);
  if (!item || item.status !== 'QUEUED' || (item.nextAttemptAt && Date.parse(item.nextAttemptAt) > Date.now())) return item || null;
  const result = await sendQueuedMail(item);

  return storage.runTransaction(db => {
    const target = db.emailOutbox?.find(m => m.id === id);
    if (!target) return null;
    if (!result.configurationMissing) target.attempts = (target.attempts || 0) + 1;
    target.lastError = result.message;
    target.nextAttemptAt = undefined;
    if (result.success) {
      target.status = 'SENT';
      target.sentAt = new Date().toISOString();
    } else if (result.configurationMissing) {
      target.status = 'QUEUED';
    } else if (result.retryable && target.attempts <= retryMinutes.length) {
      target.nextAttemptAt = new Date(Date.now() + retryMinutes[target.attempts - 1] * 60_000).toISOString();
    } else {
      target.status = 'FAILED';
    }
    if (target.kind === 'RECONCILIATION') {
      const statement = db.reconciliationStatements?.find(s => s.tenantId === target.tenantId && s.emailMessageId === id);
      if (statement) {
        statement.emailStatus = target.status;
        statement.emailLastError = target.lastError;
        statement.emailSentAt = target.sentAt;
      }
    }
    if (target.status !== 'QUEUED' && (containsCredentials(target) || target.kind === 'RECONCILIATION')) {
      target.text = '';
      target.html = undefined;
    }
    return { ...target };
  });
}

export async function attemptDelivery(id: string): Promise<EmailOutboxItem | null> {
  const existing = sending.get(id);
  if (existing) return existing;
  const result = deliver(id);
  sending.set(id, result);
  try { return await result; }
  finally { sending.delete(id); }
}

export async function retryQueuedMails(limit = 10): Promise<{ sent: number; failed: number; remaining: number }> {
  const configured = !!readSmtpConfig();
  const now = Date.now();
  const queued = (storage.getState().emailOutbox || []).filter(m => m.status === 'QUEUED'
    && (!m.nextAttemptAt || Date.parse(m.nextAttemptAt) <= now)
    && (configured || (containsCredentials(m) && !credentialMailIsCurrent(m))))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, limit);
  let sent = 0;
  let failed = 0;
  for (const item of queued) {
    const after = await attemptDelivery(item.id);
    if (after?.status === 'SENT') sent++;
    else if (after?.status === 'FAILED') failed++;
  }
  const remaining = (storage.getState().emailOutbox || []).filter(m => m.status === 'QUEUED').length;
  return { sent, failed, remaining };
}

export function startEmailOutboxWorker() {
  let running = false;
  let migratedBodies = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      if (!migratedBodies) {
        const legacyBodies = (storage.getState().emailOutbox || []).filter(m => m.kind === 'REGISTRATION_PASSWORD'
          && ((m.text && !isEncrypted(m.text)) || (m.html && !isEncrypted(m.html))));
        if (legacyBodies.length) await storage.runTransaction(db => {
          for (const item of db.emailOutbox || []) {
            if (item.kind !== 'REGISTRATION_PASSWORD') continue;
            if (item.status !== 'QUEUED') {
              item.text = '';
              item.html = undefined;
            } else {
              if (item.text && !isEncrypted(item.text)) item.text = encryptSecret(item.text) || '';
              if (item.html && !isEncrypted(item.html)) item.html = encryptSecret(item.html);
            }
          }
        });
        migratedBodies = true;
      }
      const { sent, failed } = await retryQueuedMails();
      if (sent || failed) console.info(`[MAIL] Kuyruk sonucu: ${sent} kabul edildi, ${failed} kapanan kayıt.`);
    } catch {
      console.warn('[MAIL] E-posta kuyruğu işlenemedi.');
    } finally {
      running = false;
    }
  }, 60_000);
  timer.unref();
}
