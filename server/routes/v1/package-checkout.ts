import { Router } from 'express';
import { requireAuth, requireRole, resolveTenant } from '../../middleware/authGuards';
import { storage } from '../../db/storage';
import { garantiPreparationStatus } from '../../services/payments/garantiPreparation';
import { bankTestConfig, checkoutOffer, createTestOrder, packageOrderIdPattern, publicOrder, signedTestApproval, verifyTestOrder } from '../../services/payments/garantiCheckout';
import { packageCheckoutDocuments, packageSeller } from '../../services/payments/packageCheckoutDocuments';
import { paymentPreparationMessage } from '../../services/payments/checkoutSafety';

export const packageCheckoutRouter = Router();
packageCheckoutRouter.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

const activeInquiries = new Set<string>();
async function reconcileTestOrder(id: string, config: NonNullable<ReturnType<typeof bankTestConfig>>) {
  const order = storage.getState().garantiPackageOrders?.find(row => row.id === id);
  if (order?.status !== 'VERIFYING' || activeInquiries.has(id)) return;
  activeInquiries.add(id);
  try {
    if (await verifyTestOrder(order, config)) {
      await storage.runTransaction(db => {
        const current = db.garantiPackageOrders?.find(row => row.id === id);
        if (current?.status === 'VERIFYING' && current.bankAuthCode === order.bankAuthCode) current.status = 'TEST_VERIFIED';
      });
    }
  } catch { /* A timeout or a bank error leaves the order available for reconciliation. */ }
  finally { activeInquiries.delete(id); }
}

packageCheckoutRouter.get('/documents', (_req, res) => {
  res.json({ documents: packageCheckoutDocuments(packageSeller()) });
});

packageCheckoutRouter.post('/garanti/callback', async (req, res) => {
  const config = bankTestConfig();
  if (!config || !req.is('application/x-www-form-urlencoded')) return res.redirect(303, '/odeme-sonucu');
  const body = req.body;
  const id = body?.oid;
  if (typeof id !== 'string' || !packageOrderIdPattern.test(id)) return res.redirect(303, '/odeme-sonucu');
  const order = storage.getState().garantiPackageOrders?.find(row => row.id === id);
  if (!order) return res.redirect(303, '/odeme-sonucu');
  const authCode = signedTestApproval(order, body, config);
  if (authCode && order.status !== 'TEST_VERIFIED') {
    try {
      if (order.status === 'PENDING') await storage.runTransaction(db => {
        const current = db.garantiPackageOrders?.find(row => row.id === id);
        if (current?.status === 'PENDING') {
          current.bankAuthCode = authCode;
          current.status = 'VERIFYING';
        }
      });
      await reconcileTestOrder(id, config);
    } catch { return res.status(503).send('Ödeme sonucu kaydedilemedi.'); }
  }
  return res.redirect(303, '/odeme-sonucu?siparis=' + id);
});

packageCheckoutRouter.use(requireAuth, resolveTenant, requireRole('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN'));

function checkoutStatus() {
  const preparation = garantiPreparationStatus();
  if (!bankTestConfig()) return preparation;
  return { ...preparation, stage: 'BANK_TEST' as const, checkoutAvailable: true, message: 'Garanti BBVA test ödemesi kullanılabilir.' };
}

packageCheckoutRouter.get('/status', (_req, res) => {
  const { provider, model, stage, checkoutAvailable, message } = checkoutStatus();
  res.json({ success: true, provider, model, stage, checkoutAvailable, message });
});
packageCheckoutRouter.get('/admin/readiness', requireRole('SUPER_ADMIN', 'ADMIN'), (_req, res) => {
  res.json({ success: true, ...checkoutStatus() });
});
packageCheckoutRouter.post('/preview', (req, res) => {
  try { res.json({ success: true, preview: checkoutOffer(storage.getState(), req.tenantId!, req.user.id, req.body) }); }
  catch (error) { res.status(400).json({ success: false, message: error instanceof Error ? error.message : 'Paket önizlemesi alınamadı.' }); }
});
packageCheckoutRouter.post('/start', (req, res) => {
  const config = bankTestConfig();
  if (!config) return res.status(503).json({ success: false, code: 'PAYMENT_NOT_AVAILABLE', message: paymentPreparationMessage });
  try {
    let handoff: ReturnType<typeof createTestOrder>;
    storage.update(db => {
      handoff = createTestOrder(db, req.body, { tenantId: req.tenantId!, userId: req.user.id, email: req.user.email || '', ip: req.ip || '' }, config);
    }, true);
    return res.json({ success: true, ...handoff! });
  } catch (error) {
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : 'Ödeme sayfası açılamadı.' });
  }
});

packageCheckoutRouter.get('/orders/:id', (req, res) => {
  const order = storage.getState().garantiPackageOrders?.find(row => row.id === req.params.id && row.tenantId === req.tenantId && row.userId === req.user.id);
  if (!order) return res.status(404).json({ success: false, message: 'Ödeme kaydı bulunamadı. Siparişi verdiğiniz firma ve kullanıcı ile giriş yapın.' });
  return res.json({ success: true, order: publicOrder(order) });
});

packageCheckoutRouter.post('/orders/:id/reconcile', async (req, res) => {
  const config = bankTestConfig();
  const order = storage.getState().garantiPackageOrders?.find(row => row.id === req.params.id && row.tenantId === req.tenantId && row.userId === req.user.id);
  if (!order) return res.status(404).json({ success: false, message: 'Ödeme kaydı bulunamadı.' });
  if (config) await reconcileTestOrder(order.id, config);
  const current = storage.getState().garantiPackageOrders?.find(row => row.id === order.id) ?? order;
  return res.json({ success: true, order: publicOrder(current) });
});
