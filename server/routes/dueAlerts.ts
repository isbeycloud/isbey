import { Router } from 'express';
import { storage } from '../db/storage';
import { requireAuth, resolveTenant } from '../middleware/authGuards';
import { dueAlertAccess, getDueAlerts } from '../services/dueAlerts';
import type { DueAlertDirection, DueAlertKind, DueAlertState } from '../../src/types/dueAlerts';

export const dueAlertsRouter = Router();
dueAlertsRouter.get('/', requireAuth, resolveTenant, (req, res) => {
  const db = storage.getState();
  const access = dueAlertAccess(db, req.tenantId!, req.user);
  if (!access) {
    return res.status(403).json({ success: false, message: 'Vade uyarılarına erişim yetkiniz yok.' });
  }
  const { state, direction, kind, page, summary } = req.query;
  const pageNumber = page === undefined ? 1 : Number(page);
  if ((state !== undefined && !['overdue', 'today', 'upcoming'].includes(String(state)))
    || (direction !== undefined && !['collection', 'payment'].includes(String(direction)))
    || (kind !== undefined && !['invoice', 'check', 'promissory'].includes(String(kind)))
    || !Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > 1000000) {
    return res.status(400).json({ success: false, message: 'Geçerli vade uyarısı filtreleri seçin.' });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(getDueAlerts(db, req.tenantId!, access, {
    state: state as DueAlertState | undefined,
    direction: direction as DueAlertDirection | undefined,
    kind: kind as DueAlertKind | undefined,
    offset: (pageNumber - 1) * 20,
    limit: summary === '1' ? 0 : 20,
  }));
});
