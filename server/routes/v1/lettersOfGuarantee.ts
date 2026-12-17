/**
 * İŞBEY CLOUD — TEMİNAT MEKTUPLARI API (2026-12-16) — Logo Cloud uyarlaması
 * ========================================================================
 * Logo Cloud'daki "Alınan / Verilen Teminat Mektupları Listesi" karşılığı.
 * Kayıt takip amaçlıdır: cari bakiye, kasa/banka bakiyesi veya muhasebe
 * kaydı DOĞURMAZ (bkz. services/letterOfGuarantee.ts).
 *
 * YETKİ: okuma `cash.view` / `bank.view` / `reports.view`; yazma `cash.create`.
 * TENANT: `resolveRequestTenantId(req)` (token'dan); gövdedeki tenantId okunmaz.
 */

import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { storage } from '../../db/storage';
import type { LetterOfGuarantee, LetterOfGuaranteeStatus } from '../../db/schema';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import { isOwnedBy } from '../../security/tenantOwnership';
import {
  validateLetterInput, canTransitionStatus, summarizeLetters, STATUS_LABELS, LETTER_TYPES,
} from '../../services/letterOfGuarantee';

export const v1LettersOfGuaranteeRouter = Router();
v1LettersOfGuaranteeRouter.use(requireAuth, resolveTenant);

const readPermission = requirePermission(PERMISSIONS.CASH_VIEW, PERMISSIONS.BANK_VIEW, PERMISSIONS.REPORTS_VIEW);
const writePermission = requirePermission(PERMISSIONS.CASH_CREATE);

const today = () => new Date().toISOString().slice(0, 10);

/** GET /api/v1/letters-of-guarantee?direction=&status= */
v1LettersOfGuaranteeRouter.get('/', readPermission, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const { direction, status } = req.query as Record<string, string>;
  if (direction !== undefined && direction !== '' && direction !== 'RECEIVED' && direction !== 'ISSUED') {
    return res.status(400).json({ success: false, message: 'direction RECEIVED veya ISSUED olmalıdır.' });
  }
  if (status !== undefined && status !== '' && !['ACTIVE', 'RETURNED', 'CASHED', 'CANCELLED'].includes(status)) {
    return res.status(400).json({ success: false, message: 'Geçersiz durum filtresi.' });
  }
  const summary = summarizeLetters(storage.getState(), tenantId, {
    direction: (direction || undefined) as 'RECEIVED' | 'ISSUED' | undefined,
    status: (status || undefined) as LetterOfGuaranteeStatus | undefined,
  });
  res.json({ success: true, ...summary, statusLabels: STATUS_LABELS, types: LETTER_TYPES });
});

/** POST /api/v1/letters-of-guarantee */
v1LettersOfGuaranteeRouter.post('/', writePermission, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const v = validateLetterInput(req.body || {}, today());
  if (!v.ok || !v.normalized) return res.status(400).json({ success: false, message: v.message });
  try {
    const created = await storage.runTransaction(draft => {
      // Müşteri/cari verilmişse bu firmaya ait olmalı (yabancı cari kabul edilmez).
      let customerTitle = v.normalized!.customerTitle;
      if (v.normalized!.customerId) {
        const c = (draft.customers || []).find(x => x.id === v.normalized!.customerId && isOwnedBy(x, tenantId) && !x.deletedAt);
        if (!c) throw Object.assign(new Error('Cari kart bulunamadı.'), { statusCode: 404 });
        customerTitle = c.title;
      }
      const now = new Date().toISOString();
      const row: LetterOfGuarantee = {
        id: `lgu-${randomUUID()}`, tenantId, ...v.normalized!, customerTitle,
        statusChangeDate: v.normalized!.status === 'ACTIVE' ? undefined : today(),
        userId: user.id, createdAt: now, updatedAt: now,
      };
      draft.lettersOfGuarantee = [...(draft.lettersOfGuarantee || []), row];
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'CREATE', module: 'CASH', documentNo: row.id, ipAddress: req.ip || '127.0.0.1',
        details: `${row.direction === 'RECEIVED' ? 'Alınan' : 'Verilen'} teminat mektubu kaydedildi: ${row.amount} ${row.currency} (${row.type})` });
      return row;
    });
    res.status(201).json({ success: true, letter: created });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});

/** PATCH /api/v1/letters-of-guarantee/:id/status — durum geçişi (ACTIVE → diğerleri) */
v1LettersOfGuaranteeRouter.patch('/:id/status', writePermission, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const target = req.body?.status as LetterOfGuaranteeStatus;
  if (!target || !['ACTIVE', 'RETURNED', 'CASHED', 'CANCELLED'].includes(target)) {
    return res.status(400).json({ success: false, message: 'Geçersiz hedef durum.' });
  }
  try {
    const updated = await storage.runTransaction(draft => {
      const row = (draft.lettersOfGuarantee || []).find(l => l.id === req.params.id && (l.tenantId ? l.tenantId === tenantId : tenantId === 'tnt-isbey'));
      if (!row) throw Object.assign(new Error('Teminat mektubu bulunamadı.'), { statusCode: 404 });
      if (!canTransitionStatus(row.status, target)) {
        throw Object.assign(new Error(row.status === target ? 'Kayıt zaten bu durumda.' : `'${STATUS_LABELS[row.status]}' durumundan '${STATUS_LABELS[target]}' durumuna geçilemez.`), { statusCode: 409 });
      }
      row.status = target;
      row.statusChangeDate = today();
      row.updatedAt = new Date().toISOString();
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'UPDATE', module: 'CASH', documentNo: row.id, ipAddress: req.ip || '127.0.0.1',
        details: `Teminat mektubu durumu ${STATUS_LABELS[target]} olarak güncellendi.` });
      return row;
    });
    res.json({ success: true, letter: updated });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});

/** DELETE /api/v1/letters-of-guarantee/:id — yalnız ACTIVE olmayan (kapanmış) kayıt silinebilir */
v1LettersOfGuaranteeRouter.delete('/:id', writePermission, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  try {
    await storage.runTransaction(draft => {
      const list = draft.lettersOfGuarantee || [];
      const row = list.find(l => l.id === req.params.id && (l.tenantId ? l.tenantId === tenantId : tenantId === 'tnt-isbey'));
      if (!row) throw Object.assign(new Error('Teminat mektubu bulunamadı.'), { statusCode: 404 });
      if (row.status === 'ACTIVE') throw Object.assign(new Error('Yürürlükteki teminat mektubu silinemez; önce iade/nakde çevirme/iptal durumuna geçirin.'), { statusCode: 409 });
      draft.lettersOfGuarantee = list.filter(l => l.id !== row.id);
    });
    res.json({ success: true, message: 'Teminat mektubu kaydı silindi.' });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});
