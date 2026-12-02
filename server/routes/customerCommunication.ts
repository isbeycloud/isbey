import { Router } from 'express';
import { storage } from '../db/storage';
import { PERMISSIONS, requirePermission } from '../middleware/authGuards';
import { communicationReady, CommunicationError, generateCommunicationDraft, validateCommunicationInput } from '../services/customerCommunication';
import { whatsappCustomerRouter } from './whatsapp';

// Inherits authenticated, tenant-resolved /api/customers. AI drafting is read-only;
// optional WhatsApp routes add explicit, permission-checked sends and a private sidecar.
export const customerCommunicationRouter = Router({ mergeParams: true });
const requests = new Map<string, { count: number; reset: number; pending: boolean }>();
customerCommunicationRouter.use(requirePermission(PERMISSIONS.CUSTOMERS_VIEW));
customerCommunicationRouter.use((req, res, next) => {
  if (!req.tenantId || !req.user) return res.status(403).json({ success: false, message: 'Firma seçimi zorunludur.' });
  const customer = storage.getState().customers.find(c => c.id === req.params.customerId && c.tenantId === req.tenantId);
  if (!customer) return res.status(404).json({ success: false, message: 'Cari kart bulunamadı.' });
  res.locals.customer = customer;
  next();
});
customerCommunicationRouter.use('/whatsapp', whatsappCustomerRouter);
customerCommunicationRouter.get('/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ready = communicationReady();
  res.json({ success: true, ready, message: ready ? 'Mesaj taslağı hazırlamaya hazır.' : 'Yapay zekâ bağlantısı henüz kurulmadı. Firma yöneticinizle iletişime geçin.' });
});
customerCommunicationRouter.post('/draft', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  let limit: { count: number; reset: number; pending: boolean } | undefined;
  let acquired = false;
  try {
    const input = validateCommunicationInput(req.body);
    if (!communicationReady()) throw new CommunicationError(503, 'AI_NOT_CONFIGURED', 'Yapay zekâ bağlantısı henüz kurulmadı. Firma yöneticinizle iletişime geçin.');
    const now = Date.now();
    for (const [key, row] of requests) if (row.reset <= now && !row.pending) requests.delete(key);
    const key = `${req.tenantId}:${req.user!.id}`;
    limit = requests.get(key);
    if (limit?.pending || (limit && limit.count >= 5)) throw new CommunicationError(429, 'AI_RATE_LIMIT', 'Çok sık taslak istendi. Biraz bekleyip tekrar deneyin.');
    if (!limit) { limit = { count: 0, reset: now + 60000, pending: false }; requests.set(key, limit); }
    limit.count++; limit.pending = true;
    acquired = true;
    const companyName = storage.getState().tenants.find(t => t.id === req.tenantId)?.name || '';
    const body = await generateCommunicationDraft(input, res.locals.customer, companyName);
    res.json({ success: true, body });
  } catch (error) {
    if (error instanceof CommunicationError) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    res.status(500).json({ success: false, message: 'Mesaj taslağı hazırlanamadı. Tekrar deneyin.' });
  } finally { if (acquired && limit) limit.pending = false; }
});
