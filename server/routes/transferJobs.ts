import { Router } from 'express';
import { requireAuth, resolveTenant } from '../middleware/authGuards';
import { getTransferQueue, TransferQueueError } from '../services/transferQueue';
import { canQueueTransfer, transferQueueHealth } from '../services/transferQueueWorker';
import { historyDates } from '../services/outgoingTransferOperations';
import { normalizeEttn, validEttn } from '../services/outgoingInvoiceImport';
import type { TransferItem } from '../../src/types/transferJob';

export const transferJobsRouter = Router();
transferJobsRouter.use(requireAuth, resolveTenant, (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});
transferJobsRouter.get('/', (req, res) => {
  const directions = (['incoming', 'outgoing'] as const).filter(direction => canQueueTransfer(req.user, direction));
  if (!directions.length) return res.status(403).json({ success: false, message: 'İş kuyruğuna erişim yetkiniz yok.' });
  try {
    const jobs = getTransferQueue().list(req.tenantId!, req.user.id).filter(job => directions.includes(job.direction));
    res.json({ success: true, jobs, health: transferQueueHealth() });
  } catch {
    res.status(503).json({ success: false, message: 'İş kuyruğu şu anda okunamıyor. Tekrar deneyin.' });
  }
});
transferJobsRouter.post('/', (req, res) => {
  const { direction, tenantId, requestId, items } = req.body || {};
  if (tenantId !== req.tenantId) return res.status(409).json({ success: false, message: 'Aktif firma değişti. Önizlemeyi yenileyin.' });
  if ((direction !== 'incoming' && direction !== 'outgoing') || typeof requestId !== 'string'
    || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)
    || !Array.isArray(items) || items.length < 1 || items.length > 20) {
    return res.status(400).json({ success: false, message: 'Önizlemeden en fazla 20 belge seçin.' });
  }
  if (!canQueueTransfer(req.user, direction)) return res.status(403).json({ success: false, message: 'Toplu aktarım yetkiniz yok.' });
  const normalized: TransferItem[] = [];
  for (const item of items) {
    if (direction === 'incoming' && typeof item?.id === 'string' && item.id.length > 0 && item.id.length <= 100
      && typeof item.revision === 'string' && /^[a-f0-9]{64}$/.test(item.revision)) {
      normalized.push({ id: item.id, revision: item.revision });
    } else if (direction === 'outgoing' && validEttn(normalizeEttn(item?.id)) && historyDates(item?.startDate, item?.endDate)) {
      normalized.push({ id: normalizeEttn(item.id), startDate: item.startDate, endDate: item.endDate });
    } else return res.status(400).json({ success: false, message: 'Belge seçimini veya tarih aralığını kontrol edin.' });
  }
  if (new Set(normalized.map(item => item.id)).size !== normalized.length) {
    return res.status(400).json({ success: false, message: 'Aynı belge birden fazla seçilemez.' });
  }
  try {
    const job = getTransferQueue().enqueue(req.tenantId!, req.user.id, req.user.fullName || req.user.username, {
      direction, requestId: requestId.toLowerCase(), items: normalized,
    });
    res.status(202).json({ success: true, job });
  } catch (error) {
    res.status(error instanceof TransferQueueError ? error.status : 503).json({ success: false, message: error instanceof TransferQueueError
      ? error.message : 'Kuyruk kaydı doğrulanamadı. Aynı seçimi yeniden deneyin.' });
  }
});
