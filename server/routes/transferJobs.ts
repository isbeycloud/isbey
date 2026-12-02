import { Router } from 'express';
import { requireAuth, resolveTenant } from '../middleware/authGuards';
import { getTransferQueue, TransferQueueError } from '../services/transferQueue';
import { canQueueTransfer, invoiceCardAccess, transferQueueHealth } from '../services/transferQueueWorker';
import { historyDates, prepareOutgoingTransfer, previewOutgoingInvoice } from '../services/outgoingTransferOperations';
import { normalizeEttn, OutgoingImportError, validEttn } from '../services/outgoingInvoiceImport';
import { createOutgoingMatchingRobot } from '../services/outgoingMatchingRobot';
import { storage } from '../db/storage';
import { inspectIncomingTransfer } from '../services/incomingBulkTransfer';
import { allowsElectronicService } from '../../src/data/serviceAccess';
import type { IncomingTransferPreview, InvoiceCardMatches } from '../../src/types/invoiceTransfer';
import type { TransferItem } from '../../src/types/transferJob';
import { TRANSFER_SELECTION_LIMIT, transferDirections } from '../../src/types/transferJob';

export const transferJobsRouter = Router();
transferJobsRouter.use(requireAuth, resolveTenant, (_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});

const revisionToken = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const requestToken = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const cardId = (value: unknown): value is string => typeof value === 'string' && /^[\w:-]{1,120}$/.test(value);

function cardMatches(value: unknown): InvoiceCardMatches | undefined | null {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { customerId, lines } = value as Record<string, unknown>;
  if (customerId !== undefined && !cardId(customerId)) return null;
  if (lines !== undefined && (!Array.isArray(lines) || lines.length > 500 || lines.some(row => !row ||
      typeof row.lineNo !== 'string' || !row.lineNo.trim() || row.lineNo.length > 80 || !cardId(row.productId)) ||
      new Set(lines.map(row => row.lineNo)).size !== lines.length)) return null;
  return { customerId: customerId as string | undefined, lines: (lines as InvoiceCardMatches['lines'])?.map(({ lineNo, productId }) => ({ lineNo, productId })) };
}

transferJobsRouter.post('/invoice-preview', async (req, res) => {
  const { direction, documents, startDate, endDate, tenantId, robot } = req.body || {};
  if (!req.tenantId || tenantId !== req.tenantId) return res.status(409).json({ success: false, message: 'Aktif firma değişti. Önizlemeyi yenileyin.' });
  if ((direction !== 'incoming' && direction !== 'outgoing') || !Array.isArray(documents) || !documents.length ||
      documents.length > TRANSFER_SELECTION_LIMIT || (direction === 'outgoing' && !historyDates(startDate, endDate)) ||
      (robot !== undefined && (typeof robot !== 'boolean' || (robot && direction !== 'outgoing')))) {
    return res.status(400).json({ success: false, message: 'Geçerli belgeleri ve sorgu tarihlerini seçin.' });
  }
  if (!canQueueTransfer(req.user, direction) || !allowsElectronicService(req.user.serviceModuleIds, 'EFATURA')) {
    return res.status(403).json({ success: false, message: 'Fatura aktarım yetkiniz yok.' });
  }
  const access = invoiceCardAccess(req.user);
  const selected = new Map<string, InvoiceCardMatches | undefined>();
  for (const entry of documents) {
    const id = direction === 'outgoing' ? normalizeEttn(entry?.id) : entry?.id;
    const matches = cardMatches(entry?.matches);
    if (!(direction === 'outgoing' ? validEttn(id) : typeof id === 'string' && /^[\w-]{1,100}$/.test(id)) || matches === null || selected.has(id)) {
      return res.status(400).json({ success: false, message: 'Belge veya cari ve ürün seçimi geçersiz.' });
    }
    if ((matches?.customerId && !access.matchCustomer) || (matches?.lines?.length && !access.matchProduct)) {
      return res.status(403).json({ success: false, message: 'Seçilen cari veya stok kartına erişim yetkiniz yok.' });
    }
    selected.set(id, matches);
  }
  const data: IncomingTransferPreview[] = [];
  try {
    if (direction === 'incoming') {
      for (const record of storage.getState().incomingInvoices || []) {
        if (record.tenantId !== tenantId || record.documentKind === 'DESPATCH' || !selected.has(record.id)) continue;
        const { transfer, ...preview } = inspectIncomingTransfer(tenantId, record, access, selected.get(record.id));
        data.push(preview);
      }
    } else {
      const context = await prepareOutgoingTransfer(tenantId, startDate, endDate);
      const matcher = robot && (access.matchCustomer || access.matchProduct) ? createOutgoingMatchingRobot(storage.getState(), tenantId) : undefined;
      const entries = [...selected];
      const concurrentFiles = 4;
      for (let offset = 0; offset < entries.length && !res.destroyed; offset += concurrentFiles) {
        const group = entries.slice(offset, offset + concurrentFiles);
        const previews = await Promise.all(group.map(([id, matches]) => previewOutgoingInvoice(tenantId, id, context, access, matches, matcher)));
        data.push(...previews);
      }
      if (res.destroyed) return;
    }
    return res.json({ success: true, data });
  } catch (error) {
    return res.status(error instanceof OutgoingImportError ? 409 : 502).json({ success: false,
      message: error instanceof OutgoingImportError ? error.message : 'Fatura önizlemesi alınamadı.' });
  }
});
transferJobsRouter.get('/', (req, res) => {
  const directions = transferDirections.filter(direction => canQueueTransfer(req.user, direction));
  if (!directions.length) return res.status(403).json({ success: false, message: 'İş kuyruğuna erişim yetkiniz yok.' });
  const { requestId } = req.query;
  if (requestId !== undefined && !requestToken(requestId)) {
    return res.status(400).json({ success: false, message: 'Aktarım işlem kimliği geçersiz.' });
  }
  try {
    if (requestToken(requestId)) {
      const job = getTransferQueue().find(req.tenantId!, req.user.id, requestId.toLowerCase());
      return res.json({ success: true, job: job && directions.includes(job.direction) ? job : null });
    }
    const jobs = getTransferQueue().list(req.tenantId!, req.user.id).filter(job => directions.includes(job.direction));
    res.json({ success: true, jobs, health: transferQueueHealth() });
  } catch {
    res.status(503).json({ success: false, message: 'İş kuyruğu şu anda okunamıyor. Tekrar deneyin.' });
  }
});
transferJobsRouter.post('/', (req, res) => {
  const { direction, tenantId, requestId, items } = req.body || {};
  if (tenantId !== req.tenantId) return res.status(409).json({ success: false, message: 'Aktif firma değişti. Önizlemeyi yenileyin.' });
  if (!transferDirections.includes(direction) || !requestToken(requestId) ||
    !Array.isArray(items) || items.length < 1 || items.length > TRANSFER_SELECTION_LIMIT) {
    return res.status(400).json({ success: false, message: `Önizlemeden en fazla ${TRANSFER_SELECTION_LIMIT} belge seçin.` });
  }
  if (!canQueueTransfer(req.user, direction)) return res.status(403).json({ success: false, message: 'Toplu aktarım yetkiniz yok.' });
  const normalized: TransferItem[] = [];
  const access = invoiceCardAccess(req.user);
  for (const item of items) {
    const matches = cardMatches(item?.matches);
    if (matches === null || (matches && (direction.endsWith('-despatch') || !revisionToken(item?.revision)))) {
      return res.status(400).json({ success: false, message: 'Cari ve ürün eşleşmelerini yeniden doğrulayın.' });
    }
    if ((matches?.customerId && !access.matchCustomer) || (matches?.lines?.length && !access.matchProduct)) {
      return res.status(403).json({ success: false, message: 'Seçilen cari veya stok kartına erişim yetkiniz yok.' });
    }
    if (direction === 'incoming' && typeof item?.id === 'string' && item.id.length > 0 && item.id.length <= 100
      && revisionToken(item.revision)) {
      normalized.push({ id: item.id, revision: item.revision, ...(matches ? { matches } : {}) });
    } else if (direction !== 'incoming' && validEttn(normalizeEttn(item?.id)) && historyDates(item?.startDate, item?.endDate) &&
        (item.revision === undefined || (direction === 'outgoing' && revisionToken(item.revision)))) {
      normalized.push({ id: normalizeEttn(item.id), startDate: item.startDate, endDate: item.endDate,
        ...(item.revision ? { revision: item.revision } : {}), ...(matches ? { matches } : {}) });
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
