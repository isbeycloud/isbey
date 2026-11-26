import { Router, raw } from 'express';
import { PERMISSIONS, requirePermission, requireRole } from '../middleware/authGuards';
import { rateLimit } from '../middleware/productionSecurity';
import { communicationPhone } from '../../src/utils/customerCommunicationLinks';
import { checkWhatsAppConnection, equalSecret, receiveWhatsAppWebhook, sendWhatsAppText, verifyWhatsAppSignature, whatsappConfig, whatsappConversation, WhatsAppError } from '../services/whatsapp';
import type { Response } from 'express';

const fail = (error: unknown, res: Response) => res.status(error instanceof WhatsAppError ? error.status : 503).json({ success: false, code: error instanceof WhatsAppError ? error.code : 'WHATSAPP_UNAVAILABLE', message: error instanceof WhatsAppError ? error.message : 'WhatsApp işlemi tamamlanamadı. Lütfen tekrar deneyin.' });
export const whatsappCustomerRouter = Router({ mergeParams: true });
whatsappCustomerRouter.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
whatsappCustomerRouter.get('/', (req, res) => {
  try {
    const config = whatsappConfig(), configured = config.ready && config.tenantId === req.tenantId;
    const canManage = ['SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN'].includes(req.user.role);
    const permissions: string[] = req.userPermissions || [];
    const canSend = req.userRole === 'platform_admin' || permissions.some(p => ['*', 'customers.*', PERMISSIONS.CUSTOMERS_UPDATE].includes(p));
    const phone = communicationPhone(res.locals.customer.mobilePhone || res.locals.customer.phone);
    const conversation = configured ? whatsappConversation(req.tenantId!, phone) : null;
    res.json({ success: true, configured, verified: Boolean(conversation?.connection), canManage, canSend, windowOpen: Boolean(phone && conversation?.windowOpen), displayPhone: conversation?.connection?.displayPhone, checkedAt: conversation?.connection?.checkedAt,
      message: !configured ? 'Bu firma için WhatsApp Business bağlantısı kurulmadı.' : !conversation?.connection ? 'Bağlantı ayarları var. Numaranın erişimini kontrol edin.' : !phone ? 'Müşterinin geçerli telefon numarası kayıtlı değil.' : !conversation.windowOpen ? '24 saatlik yanıt süresi açık değil. Yeni görüşme için Meta onaylı mesaj şablonu gerekir.' : 'WhatsApp üzerinden yanıt gönderebilirsiniz.',
      messages: (conversation?.records || []).slice(-20).map(row => ({ id: row.id, direction: row.direction, text: row.text, timestamp: row.timestamp, state: row.state, delivery: row.delivery })) });
  } catch (error) { fail(error, res); }
});
whatsappCustomerRouter.post('/check', requireRole('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN'), rateLimit({ name: 'whatsapp-check', windowMs: 60000, max: 10 }), async (req, res) => {
  try { res.json({ success: true, ...await checkWhatsAppConnection(req.tenantId!) }); } catch (error) { fail(error, res); }
});
whatsappCustomerRouter.post('/send', requirePermission(PERMISSIONS.CUSTOMERS_UPDATE), async (req, res) => {
  try {
    const phone = communicationPhone(res.locals.customer.mobilePhone || res.locals.customer.phone);
    const result = await sendWhatsAppText(req.tenantId!, req.user.id, String(req.params.customerId), phone, req.body);
    res.status(['PENDING', 'UNKNOWN'].includes(result.state) ? 202 : 200).json(result);
  } catch (error) { fail(error, res); }
});

// Raw-body parser must run before the application-wide JSON parser.
export const whatsappRawBody = raw({ type: 'application/json', limit: '1mb' });
export const whatsappWebhookRouter = Router();
whatsappWebhookRouter.use(rateLimit({ name: 'whatsapp-webhook', windowMs: 60000, max: 240 }), (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
whatsappWebhookRouter.get('/', (req, res) => {
  const config = whatsappConfig();
  if (!config.ready) return res.sendStatus(503);
  const token = req.query['hub.verify_token'], challenge = req.query['hub.challenge'];
  if (req.query['hub.mode'] !== 'subscribe' || typeof token !== 'string' || token.length > 1000 || !equalSecret(token, config.verifyToken) || typeof challenge !== 'string' || !/^\d{1,200}$/.test(challenge)) return res.sendStatus(403);
  res.type('text/plain').send(challenge);
});
whatsappWebhookRouter.post('/', (req, res) => {
  if (!Buffer.isBuffer(req.body) || !verifyWhatsAppSignature(req.body, String(req.headers['x-hub-signature-256'] || ''))) return res.sendStatus(403);
  let payload: unknown;
  try { payload = JSON.parse(req.body.toString('utf8')); } catch { return res.sendStatus(400); }
  try { receiveWhatsAppWebhook(payload); res.sendStatus(200); } catch (error) { fail(error, res); }
});
