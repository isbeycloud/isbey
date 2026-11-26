import { Router, type Request, type Response } from 'express';
import { storage } from '../../db/storage';
import { PERMISSIONS, requirePermission } from '../../middleware/authGuards';
import { activeMembership, membershipFor } from '../../security/memberships';
import { designsForInvoice, invoiceSeriesPreview, resolveInvoiceChoices, seriesForInvoice } from '../../services/invoicePreferences';

export const invoicePreferencesRouter = Router();

function targetUserId(req: Request, res: Response) {
  const userId = req.params.userId;
  if (userId === undefined || userId === req.user.id) return req.user.id;
  const db = storage.getState();
  if (typeof userId === 'string' && activeMembership(membershipFor(db, userId, req.tenantId!)) &&
      db.users.some(user => user.id === userId && user.active)) return userId;
  res.status(404).json({ success: false, message: 'Kullanıcı bu firmada bulunamadı.' });
}

function readPreferences(req: Request, res: Response) {
  const userId = targetUserId(req, res);
  if (!userId) return;
  const type = req.query.type;
  if (type !== 'SALES' && type !== 'PURCHASE') return res.status(400).json({ success: false, message: 'Geçerli bir fatura türü seçin.' });
  const db = storage.getState();
  const tenantId = req.tenantId!;
  const { series, design } = resolveInvoiceChoices(db, tenantId, type, {}, userId);
  const invoiceSeries = seriesForInvoice(db, tenantId, type).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  return res.json({ success: true, invoiceSeries: invoiceSeries.map(s => ({ ...s, nextPreview: invoiceSeriesPreview(s) })),
    invoiceDesigns: designsForInvoice(db, tenantId).map(({ id, name, isDefault }) => ({ id, name, isDefault })),
    preferences: { invoiceSeriesId: series?.id || '', invoiceDesignId: design?.id || '' } });
}

async function savePreferences(req: Request, res: Response) {
  const userId = targetUserId(req, res);
  if (!userId) return;
  const { type, invoiceSeriesId, invoiceDesignId } = req.body || {};
  if (type !== 'SALES' && type !== 'PURCHASE') return res.status(400).json({ success: false, message: 'Geçerli bir fatura türü seçin.' });
  const tenantId = req.tenantId!;
  try {
    await storage.runTransaction(draft => {
      if (userId !== req.user.id && !activeMembership(membershipFor(draft, userId, tenantId))) throw new Error('Kullanıcı bu firmada bulunamadı.');
      const { series, design } = resolveInvoiceChoices(draft, tenantId, type, { invoiceSeriesId, invoiceDesignId }, userId);
      const rows = draft.userInvoicePreferences ??= [];
      const index = rows.findIndex(row => row.tenantId === tenantId && row.userId === userId && row.type === type);
      if (index >= 0) rows.splice(index, 1);
      if (series || design) rows.push({ tenantId, userId, type, invoiceSeriesId: series?.id, invoiceDesignId: design?.id });
      storage.addAuditLog({ userId: req.user.id, username: req.user.username, companyId: tenantId,
        action: 'SETTINGS_CHANGE', module: 'INVOICE', ipAddress: req.ip || '127.0.0.1',
        details: `${userId} kullanıcısının ${type === 'SALES' ? 'satış' : 'alış'} faturası tercihleri güncellendi.` });
    });
    return res.json({ success: true, message: 'Kullanıcının fatura tercihleri kaydedildi.' });
  } catch (err) {
    return res.status(400).json({ success: false, message: err instanceof Error ? err.message : 'Fatura tercihleri kaydedilemedi.' });
  }
}

invoicePreferencesRouter.get('/', requirePermission(PERMISSIONS.INVOICES_CREATE), readPreferences);
invoicePreferencesRouter.put('/', requirePermission(PERMISSIONS.INVOICES_CREATE), savePreferences);
invoicePreferencesRouter.get('/:userId', requirePermission(PERMISSIONS.USERS_UPDATE), readPreferences);
invoicePreferencesRouter.put('/:userId', requirePermission(PERMISSIONS.USERS_UPDATE), savePreferences);
