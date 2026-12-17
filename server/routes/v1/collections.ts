import { Router, Request, Response } from 'express';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { FinancialTransactionService } from '../../services/financialTransactionService';
import { assertDocumentApproved } from '../../services/approvalFlow';
import { storage } from '../../db/storage';

export const v1CollectionsRouter = Router();

v1CollectionsRouter.use(requireAuth, resolveTenant);

/**
 * POST /api/v1/collections
 * Cari Tahsilat (Cari Alacak + Kasa/Banka Giriş)
 */
v1CollectionsRouter.post('/', requirePermission(PERMISSIONS.COLLECTIONS_CREATE), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const user = req.user!;

  try {
    // 2026-12-18: ONAY KAPISI — COLLECTION (cari tahsilat). Kural yoksa
    // hiçbir şey istemez; kural eşleşip APPROVED talep yoksa aşağıdaki
    // catch 409 + code APPROVAL_REQUIRED döndürür, hiçbir kayıt yazılmaz.
    const amount = Number(req.body?.amount);
    assertDocumentApproved(storage.getState(), tenantId, 'COLLECTION', Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0,
      { approvalRequestId: typeof req.body?.approvalRequestId === 'string' ? req.body.approvalRequestId : undefined,
        documentNo: typeof req.body?.documentNo === 'string' && req.body.documentNo.trim() ? req.body.documentNo.trim() : undefined });
    const result = await FinancialTransactionService.createCollection({
      tenantId,
      ...req.body,
      userId: user.id,
      username: user.fullName || user.username,
    });
    res.status(201).json({ success: true, ...result });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, code: err?.code, message: err.message });
  }
});
