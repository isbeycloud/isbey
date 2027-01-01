import { Router } from 'express';
import { storage } from '../../db/storage';
import { createCustomerScreenToken, getCustomerScreenData } from '../../services/customerScreen';
import { AIDataService } from '../../services/ai/aiDataService';
// FAZ 25.2-C: tenantId yalnızca token'dan çözümlenir (query/body/header kaynağı yasak)
import { resolveRequestTenantId } from '../../security/policies';

const router = Router();

/**
 * GET /api/v1/client/dashboard
 * Firma Sahibi / Müşteri Portalı Dashboard Özeti
 */
router.get('/dashboard', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const financial = AIDataService.getTenantFinancialSummary(tenantId);
  const db = storage.getState();

  const missingDocs = (db.documentRequests || []).filter(
    r => (r.tenantId === tenantId || (!r.tenantId && tenantId === 'tnt-isbey')) && r.status === 'PENDING'
  );
  const pendingApprovals = (db.approvalRequests || []).filter(
    a => (a.tenantId === tenantId || (!a.tenantId && tenantId === 'tnt-isbey')) && a.status === 'PENDING'
  );
  const activeTasks = (db.workspaceTasks || []).filter(
    t => (t.tenantId === tenantId || (!t.tenantId && tenantId === 'tnt-isbey')) && t.status !== 'COMPLETED'
  );

  return res.json({
    success: true,
    data: {
      todaySales: financial.todaySales,
      totalSales: financial.totalSales,
      totalReceivables: financial.totalReceivables,
      totalPayables: financial.totalPayables,
      totalCash: financial.totalCash,
      totalBank: financial.totalBank,
      totalLiquid: financial.netLiquidAssets,
      missingDocumentsCount: missingDocs.length,
      pendingApprovalsCount: pendingApprovals.length,
      activeTasksCount: activeTasks.length,
    },
  });
});

/**
 * GET /api/v1/client/customer-screen?customerId=...
 * 2026-12-31 (E7): Seçili cariye özel salt-okunur özet — bakiye, açık kalemler,
 * son faturalar ve hareketler. Yalnız aktif firmanın kendi carisi; başka
 * firmanın carisi 404 döner (varlık sızıntısı yok).
 */
router.get('/customer-screen', (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const customerId = String(req.query.customerId || '');
    if (!customerId || customerId.length > 128) {
      return res.status(400).json({ success: false, message: 'Geçerli bir cari (customerId) seçin.' });
    }
    const data = getCustomerScreenData(tenantId, customerId);
    if (!data) return res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Cari bulunamadı.' });
    return res.json({ success: true, ...data });
  } catch (err: any) {
    const status = err?.name === 'TenantResolutionError' ? 401 : 500;
    return res.status(status).json({ success: false, message: err?.message || 'Müşteri ekranı alınamadı.' });
  }
});

/**
 * POST /api/v1/client/customer-screen/link
 * Cari için süreli, imzalı, salt-okunur paylaşım bağlantısı üretir.
 */
router.post('/customer-screen/link', (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const customerId = String(req.body?.customerId || '');
    if (!customerId || customerId.length > 128) {
      return res.status(400).json({ success: false, message: 'Geçerli bir cari (customerId) seçin.' });
    }
    if (!getCustomerScreenData(tenantId, customerId)) {
      return res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Cari bulunamadı.' });
    }
    const secret = process.env.JWT_SECRET || '';
    if (!secret) return res.status(500).json({ success: false, message: 'Sunucu yapılandırması eksik.' });
    const rawDays = Number(req.body?.expiresInDays);
    const days = Number.isInteger(rawDays) && rawDays >= 1 ? Math.min(rawDays, 90) : 30;
    const token = createCustomerScreenToken(tenantId, customerId, secret, days);
    return res.json({ success: true, token, path: `/customer-screen/${token}`, expiresInDays: days });
  } catch (err: any) {
    const status = err?.name === 'TenantResolutionError' ? 401 : 500;
    return res.status(status).json({ success: false, message: err?.message || 'Paylaşım bağlantısı oluşturulamadı.' });
  }
});

export default router;
