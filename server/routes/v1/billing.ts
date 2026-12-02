import { Router } from 'express';
import { BillingService } from '../../services/faz9/billingService';
import { CreditWalletService } from '../../services/faz9/creditWalletService';
import { storage } from '../../db/storage';
// FAZ 25.2-C: tenantId yalnızca token'dan çözümlenir (query/body/header kaynağı yasak)
import { resolveRequestTenantId } from '../../security/policies';
import { PERMISSIONS, requireAuth, requirePermission } from '../../middleware/authGuards';
import { sandboxPaymentOnly } from '../../services/payments/checkoutSafety';

const router = Router();
router.use(requireAuth);

/**
 * GET /api/v1/billing/portal
 * Aktif firmanın e-Belge kontör cüzdanı bakiyesi
 */
router.get('/portal', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const tenant = (db.tenants || []).find(t => t.id === tenantId);
  if (!tenant) return res.status(404).json({ success: false, message: 'Firma bulunamadı.' });
  const wallet = db.creditWallets?.find(w => w.tenantId === tenantId);

  return res.json({
    success: true,
    data: {
      creditBalance: wallet?.balance ?? null,
    },
  });
});

/**
 * POST /api/v1/billing/upgrade
 * Plan değiştirme / yükseltme
 */
router.post('/upgrade', requirePermission(PERMISSIONS.COMPANY_UPDATE), sandboxPaymentOnly, async (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const { planSlug, billingCycle = 'monthly', couponCode, paymentProvider = 'MOCK' } = req.body;

    if (!planSlug) return res.status(400).json({ success: false, message: 'Plan seçimi zorunludur.' });

    const result = await BillingService.upgradeOrChangePlan({
      tenantId,
      newPlanSlug: planSlug,
      billingCycle,
      couponCode,
      paymentProvider,
    });

    return res.json(result);
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/v1/billing/buy-credits
 * Kontör satın alma
 */
router.post('/buy-credits', requirePermission(PERMISSIONS.COMPANY_UPDATE), sandboxPaymentOnly, async (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const { quantity = 500, amount = 450, paymentProvider = 'MOCK' } = req.body;

    const result = await CreditWalletService.purchaseCredits({
      tenantId,
      quantity: Number(quantity),
      amount: Number(amount),
      paymentProvider,
    });

    return res.json(result);
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/v1/billing/cancel
 * Abonelik iptali
 */
router.post('/cancel', requirePermission(PERMISSIONS.COMPANY_UPDATE), async (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const { reason, cancelImmediately } = req.body;

    const sub = await BillingService.cancelSubscription(tenantId, reason, cancelImmediately);
    return res.json({ success: true, message: 'Abonelik iptal talebiniz kaydedildi.', subscription: sub });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

export default router;
