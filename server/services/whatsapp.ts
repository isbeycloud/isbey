import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { communicationPhone } from '../../src/utils/customerCommunicationLinks';
import { readWhatsAppStore, updateWhatsAppStore, type WhatsAppRecord } from './whatsappStore';
import type { WhatsAppSendResult } from '../../src/types/whatsapp';

export class WhatsAppError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
export function whatsappConfig() {
  const env = process.env;
  const tenantId = env.WHATSAPP_TENANT_ID?.trim() || '', phoneId = env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '';
  const token = env.WHATSAPP_ACCESS_TOKEN?.trim() || '', version = env.WHATSAPP_API_VERSION?.trim() || '';
  const appSecret = env.WHATSAPP_APP_SECRET?.trim() || '', verifyToken = env.WHATSAPP_VERIFY_TOKEN?.trim() || '';
  return { tenantId, phoneId, token, version, appSecret, verifyToken,
    ready: Boolean(tenantId && /^\d{5,30}$/.test(phoneId) && token && /^v\d{2,3}\.0$/.test(version) && appSecret && verifyToken),
    binding: createHash('sha256').update(JSON.stringify([tenantId, phoneId, token, version])).digest('hex') };
}
export function requireWhatsAppConfig(tenantId: string) {
  const config = whatsappConfig();
  if (!config.ready || config.tenantId !== tenantId) throw new WhatsAppError(503, 'WHATSAPP_NOT_CONFIGURED', 'Bu firma için WhatsApp Business bağlantısı kurulmadı.');
  return config;
}

// Kimlik doğrulama şablonu cari yazışmalarından ayrıdır. Kodu mesaj geçmişine yazmayız.
export async function sendLoginWhatsApp(tenantId: string, number: string | undefined, code: string): Promise<boolean> {
  const phone = communicationPhone(number);
  const name = process.env.WHATSAPP_LOGIN_TEMPLATE?.trim();
  const language = process.env.WHATSAPP_LOGIN_LANGUAGE?.trim() || 'tr';
  if (!phone || !name) return false;
  const config = requireWhatsAppConfig(tenantId);
  const parameters = [{ type: 'text', text: code }];
  const response = await fetch(`https://graph.facebook.com/${config.version}/${config.phoneId}/messages`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to: phone, type: 'template',
      template: { name, language: { code: language }, components: [
        { type: 'body', parameters },
        { type: 'button', sub_type: 'url', index: '0', parameters },
      ] },
    }),
  });
  return response.ok && Boolean((await response.json() as { messages?: { id?: string }[] }).messages?.[0]?.id);
}
export function equalSecret(left: string, right: string) {
  const a = Buffer.from(left), b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function verifyWhatsAppSignature(raw: Buffer, signature: string) {
  const config = whatsappConfig();
  return config.ready && /^sha256=[a-f0-9]{64}$/.test(signature) && equalSecret(signature, `sha256=${createHmac('sha256', config.appSecret).update(raw).digest('hex')}`);
}
export function whatsappConversation(tenantId: string, phone: string) {
  const config = requireWhatsAppConfig(tenantId);
  const data = readWhatsAppStore();
  const records = data.records.filter(row => row.tenantId === tenantId && row.phoneId === config.phoneId && row.phone === phone).sort((a, b) => a.timestamp - b.timestamp);
  const latestIncoming = records.filter(row => row.direction === 'IN').at(-1)?.timestamp || 0;
  return { connection: data.connections.find(c => c.binding === config.binding), records, windowOpen: latestIncoming > Date.now() - 86400000 && latestIncoming <= Date.now() + 300000 };
}
function applyDelivery(record: WhatsAppRecord, incoming: NonNullable<WhatsAppRecord['delivery']>) {
  const rank = { sent: 1, delivered: 2, read: 3, failed: 0 };
  if (incoming === 'failed' ? !['delivered', 'read'].includes(record.delivery || '') : rank[incoming] >= rank[record.delivery || 'failed']) record.delivery = incoming;
}
export async function checkWhatsAppConnection(tenantId: string) {
  const config = requireWhatsAppConfig(tenantId);
  try {
    const response = await fetch(`https://graph.facebook.com/${config.version}/${config.phoneId}?fields=id,display_phone_number,verified_name`, { headers: { Authorization: `Bearer ${config.token}` }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error('Provider rejected connection');
    const body = await response.json() as { id?: string; display_phone_number?: string };
    if (body.id !== config.phoneId || typeof body.display_phone_number !== 'string') throw Error('Phone mismatch');
    updateWhatsAppStore(data => { data.connections = data.connections.filter(c => c.binding !== config.binding); data.connections.push({ binding: config.binding, checkedAt: Date.now(), displayPhone: body.display_phone_number!.slice(0, 50) }); });
    return { displayPhone: body.display_phone_number };
  } catch {
    throw new WhatsAppError(502, 'WHATSAPP_CONNECTION_FAILED', 'WhatsApp numarası doğrulanamadı. Hesap erişimini ve bağlantı ayarlarını kontrol edin.');
  }
}
export function receiveWhatsAppWebhook(payload: unknown) {
  const config = whatsappConfig();
  if (!config.ready) throw new WhatsAppError(503, 'WHATSAPP_NOT_CONFIGURED', 'WhatsApp bağlantısı kurulmadı.');
  const body = payload as { object?: string; entry?: Array<{ changes?: Array<{ field?: string; value?: { metadata?: { phone_number_id?: string }; messages?: Array<{ id?: string; from?: string; timestamp?: string; type?: string; text?: { body?: string } }>; statuses?: Array<{ id?: string; status?: string }> } }> }> };
  if (!body || body.object !== 'whatsapp_business_account' || !Array.isArray(body.entry)) throw new WhatsAppError(400, 'WHATSAPP_INVALID_EVENT', 'Geçersiz bildirim.');
  updateWhatsAppStore(data => {
    for (const entry of body.entry!) for (const change of entry.changes || []) {
      const value = change.value;
      if (change.field !== 'messages' || value?.metadata?.phone_number_id !== config.phoneId) continue;
      for (const message of value.messages || []) {
        const phone = communicationPhone(message.from), timestamp = Number(message.timestamp) * 1000;
        if (!phone || typeof message.id !== 'string' || message.id.length > 300 || !Number.isFinite(timestamp) || timestamp < Date.now() - 30 * 86400000 || timestamp > Date.now() + 300000) continue;
        if (data.records.some(row => row.tenantId === config.tenantId && row.phoneId === config.phoneId && row.id === message.id && row.direction === 'IN')) continue;
        data.records.push({ id: message.id, tenantId: config.tenantId, phoneId: config.phoneId, phone, timestamp, direction: 'IN', text: message.type === 'text' && typeof message.text?.body === 'string' ? message.text.body.slice(0, 4096) : '[Metin dışı WhatsApp mesajı]' });
      }
      for (const status of value.statuses || []) {
        if (!['sent', 'delivered', 'read', 'failed'].includes(status.status || '')) continue;
        const record = data.records.find(row => row.tenantId === config.tenantId && row.phoneId === config.phoneId && row.direction === 'OUT' && row.providerId === status.id);
        const delivery = status.status as NonNullable<WhatsAppRecord['delivery']>;
        if (record) applyDelivery(record, delivery);
        else if (typeof status.id === 'string' && status.id.length > 0 && status.id.length <= 300 && !data.receipts.some(row => row.tenantId === config.tenantId && row.phoneId === config.phoneId && row.id === status.id && row.delivery === delivery)) {
          data.receipts.push({ tenantId: config.tenantId, phoneId: config.phoneId, id: status.id, delivery, timestamp: Date.now() });
          data.receipts = data.receipts.slice(-5000);
        }
      }
    }
  });
}
export async function sendWhatsAppText(tenantId: string, userId: string, customerId: string, phone: string, input: unknown): Promise<WhatsAppSendResult> {
  const config = requireWhatsAppConfig(tenantId);
  const value = input as { body?: unknown; requestId?: unknown };
  if (!value || typeof value.body !== 'string' || !value.body.trim() || value.body.length > 4096 || typeof value.requestId !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value.requestId)) throw new WhatsAppError(400, 'WHATSAPP_INVALID_MESSAGE', 'Mesaj 1–4096 karakter olmalı; geçerli bir gönderim kimliği gerekir.');
  if (!phone) throw new WhatsAppError(400, 'WHATSAPP_PHONE_REQUIRED', 'Müşterinin geçerli telefon numarası kayıtlı değil.');
  const text = value.body.trim(), requestId = value.requestId;
  const fingerprint = createHash('sha256').update(JSON.stringify([tenantId, config.phoneId, userId, customerId, phone, text])).digest('hex');
  const reservation = updateWhatsAppStore(data => {
    const prior = data.records.find(row => row.tenantId === tenantId && row.phoneId === config.phoneId && row.requestId === requestId);
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new WhatsAppError(409, 'WHATSAPP_REQUEST_CONFLICT', 'Gönderim kimliği başka bir mesajda kullanılmış.');
      return { record: prior, fresh: false };
    }
    const duplicate = data.records.find(row => row.fingerprint === fingerprint && row.timestamp > Date.now() - 300000 && row.state !== 'FAILED');
    if (duplicate) return { record: duplicate, fresh: false };
    if (!data.connections.some(c => c.binding === config.binding)) throw new WhatsAppError(409, 'WHATSAPP_NOT_VERIFIED', 'Önce WhatsApp bağlantısını kontrol edin.');
    const incoming = data.records.filter(row => row.tenantId === tenantId && row.phoneId === config.phoneId && row.phone === phone && row.direction === 'IN').sort((a, b) => b.timestamp - a.timestamp)[0];
    if (!incoming || incoming.timestamp <= Date.now() - 86400000) throw new WhatsAppError(409, 'WHATSAPP_WINDOW_CLOSED', '24 saatlik yanıt süresi açık değil. Yeni görüşme için Meta onaylı mesaj şablonu gerekir.');
    if (data.records.filter(row => row.tenantId === tenantId && row.userId === userId && row.direction === 'OUT' && row.timestamp > Date.now() - 60000).length >= 10) throw new WhatsAppError(429, 'WHATSAPP_RATE_LIMIT', 'Çok sık mesaj istendi. Biraz bekleyin.');
    const record: WhatsAppRecord = { id: requestId, requestId, fingerprint, tenantId, phoneId: config.phoneId, phone, customerId, userId, text, direction: 'OUT', timestamp: Date.now(), state: 'PENDING' };
    data.records.push(record); return { record, fresh: true };
  });
  if (reservation.fresh) {
    let state: WhatsAppRecord['state'] = 'UNKNOWN', providerId: string | undefined;
    try {
      const response = await fetch(`https://graph.facebook.com/${config.version}/${config.phoneId}/messages`, { method: 'POST', headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000), body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: phone, type: 'text', text: { preview_url: false, body: text } }) });
      if (response.ok) {
        const result = await response.json() as { messages?: Array<{ id?: string }> };
        providerId = result.messages?.[0]?.id;
        if (typeof providerId === 'string' && providerId.length > 0 && providerId.length <= 300) state = 'ACCEPTED';
      } else if (response.status >= 400 && response.status < 500) state = 'FAILED';
    } catch { /* Ambiguous transport outcome must never be retried automatically. */ }
    updateWhatsAppStore(data => {
      const record = data.records.find(row => row.tenantId === tenantId && row.phoneId === config.phoneId && row.requestId === requestId)!;
      record.state = state;
      if (state === 'ACCEPTED') {
        record.providerId = providerId;
        for (const receipt of data.receipts) if (receipt.tenantId === tenantId && receipt.phoneId === config.phoneId && receipt.id === providerId) applyDelivery(record, receipt.delivery);
        data.receipts = data.receipts.filter(receipt => !(receipt.tenantId === tenantId && receipt.phoneId === config.phoneId && receipt.id === providerId));
      }
    });
    reservation.record.state = state;
  }
  const state = reservation.record.state!;
  return { success: true, requestId: reservation.record.requestId!, state, message: state === 'ACCEPTED' ? 'Meta mesajı kabul etti. Teslim durumu ayrıca bildirilir.' : state === 'FAILED' ? 'Meta mesajı reddetti. Bağlantıyı kontrol edip yeniden deneyebilirsiniz.' : 'Gönderim sonucu henüz doğrulanamadı. Mükerrer mesaj oluşmaması için otomatik tekrar yapılmadı.' };
}
