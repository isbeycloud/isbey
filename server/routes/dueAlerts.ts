import { Router } from 'express';
import { storage } from '../db/storage';
import { requireAuth, resolveTenant } from '../middleware/authGuards';
import { dueAlertAccess, getDueAlerts } from '../services/dueAlerts';
import type { DueAlertFilters } from '../../src/types/dueAlerts';

export const dueAlertsRouter = Router();
dueAlertsRouter.get('/', requireAuth, resolveTenant, (req, res) => {
  const db = storage.getState();
  const access = dueAlertAccess(db, req.tenantId!, req.user);
  if (!access) {
    return res.status(403).json({ success: false, message: 'Vade uyarılarına erişim yetkiniz yok.' });
  }
  const { state, direction, kind, page, summary, customerId } = req.query;
  const pageNumber = page === undefined ? 1 : Number(page);
  if ((state !== undefined && (typeof state !== 'string' || !['overdue', 'today', 'upcoming', 'soon'].includes(state)))
    || (direction !== undefined && (typeof direction !== 'string' || !['collection', 'payment'].includes(direction)))
    || (kind !== undefined && (typeof kind !== 'string' || !['invoice', 'check', 'promissory', 'instrument'].includes(kind)))
    || (customerId !== undefined && (typeof customerId !== 'string' || !customerId.trim() || customerId.length > 128))
    || !Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > 1000000) {
    return res.status(400).json({ success: false, message: 'Geçerli vade uyarısı filtreleri seçin.' });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(getDueAlerts(db, req.tenantId!, access, {
    state: state as DueAlertFilters['state'],
    direction: direction as DueAlertFilters['direction'],
    kind: kind as DueAlertFilters['kind'],
    customerId: typeof customerId === 'string' ? customerId.trim() : undefined,
    offset: (pageNumber - 1) * 20,
    limit: summary === '1' ? 0 : 20,
  }));
});
