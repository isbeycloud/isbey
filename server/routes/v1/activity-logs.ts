import { Router } from 'express';
import { storage } from '../../db/storage';
import { requireAuth, requireRole, resolveTenant } from '../../middleware/authGuards';
import { getTransferQueue } from '../../services/transferQueue';
import type { AuditStreamEntry } from '../../../src/types/auditStream';
import { transferDirectionLabel } from '../../../src/types/transferJob';

const router = Router();
router.use(requireAuth, resolveTenant, requireRole('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN'));

router.get('/', (req, res) => {
  const { user, action, module, from, to, page } = req.query;
  const filters = [user, action, module, from, to, page];
  const validDate = (date: unknown) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
  const pageNumber = Number(page ?? '1');
  if (filters.some(value => value !== undefined && (typeof value !== 'string' || value.length > 120))
    || (from !== undefined && !validDate(from)) || (to !== undefined && !validDate(to))
    || (typeof from === 'string' && typeof to === 'string' && from > to)
    || !Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > 100000) {
    return res.status(400).json({ success: false, message: 'Geçerli kullanıcı ve tarih filtreleri girin.' });
  }
  const tenant = req.tenantId!;
  const start = typeof from === 'string' ? Date.parse(from + 'T00:00:00+03:00') : -Infinity;
  const end = typeof to === 'string' ? Date.parse(to + 'T00:00:00+03:00') + 86400000 : Infinity;
  const db = storage.getState();
  const names = new Map(db.users.map(row => [row.id, row.fullName || row.username]));
  const entries: AuditStreamEntry[] = [
    ...db.auditLogs.filter(log => (log.tenantId || log.companyId) === tenant).map(log => ({
      id: log.id, userId: log.userId, userName: log.userName || names.get(log.userId) || log.username || log.userId,
      action: log.action, module: log.module, document: log.documentNo, summary: log.details, time: log.timestamp,
    })),
    ...(db.activityLogs || []).filter(log => log.tenantId === tenant || (!log.tenantId && tenant === 'tnt-isbey')).map(log => ({
      id: log.id, userId: log.userId, userName: log.userName || log.userId,
      action: log.actionType, module: log.entityType, document: log.entityId, summary: log.title, time: log.createdAt,
    })),
  ];
  let queueUnavailable = false;
  try {
    const queue = getTransferQueue();
    for (const job of queue.audit(tenant)) {
      const title = transferDirectionLabel[job.direction];
      const common = { userId: job.actor, userName: job.name || job.actor, module: 'TRANSFER_QUEUE', document: job.id };
      entries.push({ ...common, id: job.id + '-queued', action: 'QUEUED', time: new Date(job.created).toISOString(), summary: `${title} · ${job.total} belge sıraya alındı.` });
      if (job.processed === job.total) entries.push({ ...common, id: job.id + '-completed', action: 'COMPLETED',
        time: new Date(job.updated).toISOString(), summary: `${title} · ${job.total} belge sonuçlandı, ${job.review} inceleme gerekiyor.` });
    }
  } catch { queueUnavailable = true; }
  const who = String(user || '').trim().toLocaleLowerCase('tr');
  const filtered = entries.filter(row => {
    const time = Date.parse(row.time);
    return time >= start && time < end && (!user || (row.userId + ' ' + row.userName).toLocaleLowerCase('tr').includes(who))
      && (!action || row.action === action) && (!module || row.module === module);
  });
  const offset = (pageNumber - 1) * 40;
  const operationOffset = Math.max(0, offset - filtered.length);
  let count = filtered.length;
  let fromAll = offset;
  let kinds: { action: string; module: string }[] = [];
  if (!queueUnavailable) {
    try {
      const queue = getTransferQueue();
      kinds = queue.operationKinds(tenant);
      const operations = queue.operations(tenant, {
        user: who, action: String(action || ''), module: String(module || ''),
        from: Number.isFinite(start) ? new Date(start).toISOString() : undefined,
        to: Number.isFinite(end) ? new Date(end).toISOString() : undefined,
      }, operationOffset, offset - operationOffset + 40);
      count += operations.count;
      filtered.push(...operations.rows);
      fromAll -= Math.min(operationOffset, operations.count);
    } catch { queueUnavailable = true; }
  }
  const choices = {
    actions: [...new Set([...entries, ...kinds].map(row => row.action))].sort(),
    modules: [...new Set([...entries, ...kinds].map(row => row.module))].sort(),
  };
  filtered.sort((a, b) => b.time.localeCompare(a.time) || b.id.localeCompare(a.id));
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ success: true, count, rows: filtered.slice(fromAll, fromAll + 40), choices, queueUnavailable });
});

export default router;
