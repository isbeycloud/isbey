import { Router } from 'express';
import { storage } from '../db/storage';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../middleware/authGuards';
import { runDueRemindersForTenant, sendDueReminderForAlert } from '../services/dueReminderService';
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

const actorOf = (req: any) => ({ id: req.user?.id || 'bilinmeyen', name: req.user?.username || req.user?.name || req.user?.id || 'bilinmeyen' });

function findAlert(req: any, id: string, kind: string) {
  const db = storage.getState();
  const access = dueAlertAccess(db, req.tenantId!, req.user);
  if (!access) return { error: 403 as const, message: 'Vade uyarılarına erişim yetkiniz yok.' };
  let found: any;
  getDueAlerts(db, req.tenantId!, access, { offset: 0, limit: 0, onAlert: a => { if (a.id === id && a.kind === kind) found = a; } });
  return found ? { alert: found } : { error: 404 as const, message: 'Belge açık vade listesinde bulunamadı.' };
}

// POST /api/due-alerts/remind - Tek belge için vade hatırlatma e-postası kuyruğa yazar
dueAlertsRouter.post('/remind', requireAuth, resolveTenant, requirePermission(PERMISSIONS.INVOICES_SEND), async (req, res) => {
  const { id, kind } = req.body || {};
  if (typeof id !== 'string' || !id.trim() || id.length > 128 || !['invoice', 'check', 'promissory'].includes(kind)) {
    return res.status(400).json({ success: false, message: 'Geçerli bir belge (id, kind: invoice|check|promissory) seçin.' });
  }
  const found = findAlert(req, id.trim(), kind);
  if ('error' in found) return res.status(found.error).json({ success: false, message: found.message });
  const result = await sendDueReminderForAlert(req.tenantId!, found.alert, actorOf(req));
  const status = result.ok || result.queued ? 200 : result.reason?.includes('zaten') ? 409 : 422;
  return res.status(status).json({
    success: result.ok || result.queued,
    message: result.ok ? 'Hatırlatma e-postası gönderildi.' : result.reason || 'Hatırlatma e-postası kuyruğa yazıldı.',
    ...result,
  });
});

// POST /api/due-alerts/reminders/run - Firmadaki tüm açık tahsilat vadeleri için çalıştırır
dueAlertsRouter.post('/reminders/run', requireAuth, resolveTenant, requirePermission(PERMISSIONS.INVOICES_SEND), async (req, res) => {
  const access = dueAlertAccess(storage.getState(), req.tenantId!, req.user);
  if (!access) return res.status(403).json({ success: false, message: 'Vade uyarılarına erişim yetkiniz yok.' });
  const result = await runDueRemindersForTenant(req.tenantId!, actorOf(req), new Date(), access);
  return res.json({
    success: true,
    message: `${result.queued} hatırlatma kuyruğa yazıldı, ${result.alreadySent} zaten gönderilmişti, ${result.noEmail} belgede e-posta yok.` + (result.details.length ? ` ${result.details.join(' · ')}` : ''),
    result,
  });
});
