/**
 * İŞBEY CLOUD — ÖDEME EMRİ FİŞİ / ÖDEME PLANI API (2026-12-17 — Logo Cloud uyarlaması)
 * ==========================================================================
 * Fiş oluşturmak (PLANNED) bakiye DEĞİŞTİRMEZ. Uygulamak (POST /:id/apply)
 * kasa/banka + cari hareketi üretir ve bakiyeyi günceller (tek seferlik).
 * İptal yalnız uygulanmamış fişte mümkündür.
 *
 * YETKİ: okuma cash.view/bank.view/reports.view; yazma cash.create.
 * TENANT: resolveRequestTenantId(req) (token'dan); gövdedeki tenantId okunmaz.
 */

import { Router, type Request, type Response } from 'express';
import { storage } from '../../db/storage';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import {
  parsePaymentOrderSlip, recordPaymentOrderSlip, listPaymentOrderSlips, findSlip,
  applyPaymentOrderSlip, cancelPaymentOrderSlip, slipInvoiceRefs, PaymentOrderSlipError,
} from '../../services/paymentOrderSlip';

export const v1PaymentOrderSlipsRouter = Router();
v1PaymentOrderSlipsRouter.use(requireAuth, resolveTenant);

const readPermission = requirePermission(PERMISSIONS.CASH_VIEW, PERMISSIONS.BANK_VIEW, PERMISSIONS.REPORTS_VIEW);
const writePermission = requirePermission(PERMISSIONS.CASH_CREATE);
const today = () => new Date().toISOString().slice(0, 10);
const paramId = (v: unknown): string => Array.isArray(v) ? String(v[0] ?? '') : String(v ?? '');

function decorate(slip: any, db: any, tenantId: string) {
  return { ...slip, invoiceRefs: slipInvoiceRefs(db, tenantId, slip) };
}

/** GET /api/v1/payment-order-slips?direction=&status=&customerId= */
v1PaymentOrderSlipsRouter.get('/', readPermission, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const { direction, status, customerId } = req.query as Record<string, string>;
  if (direction !== undefined && direction !== '' && direction !== 'PAYMENT' && direction !== 'COLLECTION') {
    return res.status(400).json({ success: false, message: 'direction PAYMENT veya COLLECTION olmalıdır.' });
  }
  if (status !== undefined && status !== '' && !['DRAFT', 'PLANNED', 'APPLIED', 'CANCELLED', 'ALL'].includes(status)) {
    return res.status(400).json({ success: false, message: 'Geçersiz durum filtresi.' });
  }
  const db = storage.getState();
  const slips = listPaymentOrderSlips(db, tenantId, {
    direction: direction as 'PAYMENT' | 'COLLECTION' | undefined,
    status: (status || 'ALL') as any, customerId: customerId || undefined,
  }).map(s => decorate(s, db, tenantId));
  res.json({ success: true, slips });
});

/** GET /api/v1/payment-order-slips/:id */
v1PaymentOrderSlipsRouter.get('/:id', readPermission, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const slip = findSlip(db, tenantId, paramId(req.params.id));
  if (!slip) return res.status(404).json({ success: false, message: 'Ödeme emri fişi bulunamadı.' });
  res.json({ success: true, slip: decorate(slip, db, tenantId) });
});

/** POST /api/v1/payment-order-slips — fiş/plan oluştur (bakiye değişmez). */
v1PaymentOrderSlipsRouter.post('/', writePermission, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  let input;
  try { input = parsePaymentOrderSlip(req.body, today()); }
  catch (err: any) { return res.status(err?.statusCode || 400).json({ success: false, code: err?.code, message: err?.message || 'Geçersiz fiş girdisi.' }); }
  try {
    const slip = await storage.runTransaction(draft => {
      const created = recordPaymentOrderSlip(draft, tenantId, user.id, input, d => storage.nextSequenceInTransaction(d, 'PAYMENT_ORDER'));
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'CREATE', module: 'CASH', documentNo: created.documentNo, ipAddress: req.ip || '127.0.0.1',
        details: `${created.direction === 'PAYMENT' ? 'Ödeme' : 'Tahsilat'} emri fişi: ${created.customerTitle} · ${created.totalAmount} ${created.currency}` });
      return created;
    });
    res.status(201).json({ success: true, slip: decorate(slip, storage.getState(), tenantId), message: `${slip.documentNo} numaralı ödeme emri fişi oluşturuldu.` });
  } catch (err: any) {
    res.status(err instanceof PaymentOrderSlipError ? err.statusCode : 400).json({ success: false, code: (err as any)?.code, message: err?.message || 'Fiş kaydedilemedi.' });
  }
});

/** POST /api/v1/payment-order-slips/:id/apply — fişi uygula (kasa/banka + cari). */
v1PaymentOrderSlipsRouter.post('/:id/apply', writePermission, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  try {
    const result = await storage.runTransaction(draft => {
      const applied = applyPaymentOrderSlip(draft, tenantId, user.id, paramId(req.params.id), req.body || {}, today());
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'UPDATE', module: 'CASH', documentNo: applied.slip.documentNo, ipAddress: req.ip || '127.0.0.1',
        details: `${applied.slip.direction === 'PAYMENT' ? 'Ödeme' : 'Tahsilat'} emri uygulandı: ${applied.slip.customerTitle} · ${applied.slip.totalAmount} ${applied.slip.currency}` });
      return applied;
    });
    res.json({ success: true, slip: decorate(result.slip, storage.getState(), tenantId), message: 'Ödeme emri fişi uygulandı.' });
  } catch (err: any) {
    res.status(err instanceof PaymentOrderSlipError ? err.statusCode : 400).json({ success: false, code: (err as any)?.code, message: err?.message || 'Fiş uygulanamadı.' });
  }
});

/** DELETE /api/v1/payment-order-slips/:id — uygulanmamış fişi iptal et. */
v1PaymentOrderSlipsRouter.delete('/:id', writePermission, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  try {
    const updated = await storage.runTransaction(draft => {
      const cancelled = cancelPaymentOrderSlip(draft, tenantId, user.id, paramId(req.params.id), typeof req.body?.reason === 'string' ? req.body.reason : undefined);
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'CANCEL', module: 'CASH', documentNo: cancelled.documentNo, ipAddress: req.ip || '127.0.0.1',
        details: `Ödeme emri fişi iptal edildi: ${cancelled.customerTitle}${cancelled.cancelReason ? ` — ${cancelled.cancelReason}` : ''}` });
      return cancelled;
    });
    res.json({ success: true, slip: decorate(updated, storage.getState(), tenantId), message: 'Ödeme emri fişi iptal edildi.' });
  } catch (err: any) {
    res.status(err instanceof PaymentOrderSlipError ? err.statusCode : 400).json({ success: false, code: (err as any)?.code, message: err?.message || 'Fiş iptal edilemedi.' });
  }
});
