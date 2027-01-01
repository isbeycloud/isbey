import { Router } from 'express';
import { MarketplaceService } from '../../services/faz9/marketplaceService';
import { GenericMockConnector } from '../../services/faz9/integrationFramework';
import { fetchTrendyolOrders, importTrendyolOrderAsInvoice, validateTrendyolCredentials } from '../../services/faz9/trendyolOrders';
// FAZ 25.2-C: tenantId yalnızca token'dan çözümlenir (query/body/header kaynağı yasak)
import { resolveRequestTenantId } from '../../security/policies';
import { GarantiBankingUnavailableError, garantiBankingUnavailableMessage, isGarantiBankingApp } from '../../services/payments/garantiBankingAvailability';

const router = Router();

/**
 * GET /api/v1/marketplace/apps
 * Entegrasyon mağazası uygulamaları
 */
router.get('/apps', (req, res) => {
  const category = req.query.category as string;
  const apps = MarketplaceService.getApps(category);
  return res.json({ success: true, count: apps.length, apps });
});

/**
 * GET /api/v1/marketplace/connections
 * Tenant'ın kurulu bağlantıları
 */
router.get('/connections', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const connections = MarketplaceService.getTenantConnections(tenantId);
  return res.json({ success: true, count: connections.length, connections });
});

/**
 * POST /api/v1/marketplace/connect
 * Uygulama bağlama
 */
router.post('/connect', async (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const { appSlug, credentials } = req.body;
    if (!appSlug) return res.status(400).json({ success: false, message: 'Uygulama slug zorunludur.' });

    const conn = await MarketplaceService.connectApp({
      tenantId,
      appSlug,
      credentials,
    });

    return res.status(201).json({ success: true, message: 'Entegrasyon bağlantısı başarıyla kuruldu.', connection: conn });
  } catch (err: any) {
    if (err instanceof GarantiBankingUnavailableError) return res.status(503).json({ success: false, code: err.code, message: err.message });
    return res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/v1/marketplace/disconnect
 * Uygulama bağlantısını kesme
 */
router.post('/disconnect', async (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const { appSlug } = req.body;
    const result = await MarketplaceService.disconnectApp(tenantId, appSlug);
    return res.json(result);
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/v1/marketplace/test-connection
 * Bağlantı testi çalıştırma
 */
router.post('/test-connection', async (req, res) => {
  const { appSlug = 'garanti-bbva' } = req.body;
  // FAZ 25.2-C: tenantId body'den değil token'dan çözümlenir
  const tenantId = resolveRequestTenantId(req);
  if (isGarantiBankingApp(appSlug)) return res.status(503).json({ success: false, healthy: false,
    code: 'GARANTI_BANKING_NOT_CONFIGURED', message: garantiBankingUnavailableMessage });
  const connector = new GenericMockConnector(appSlug, tenantId);
  const result = await connector.testConnection();
  return res.json(result);
});

/**
 * POST /api/v1/marketplace/trendyol/orders
 * Trendyol siparişlerini SALT-OKUNUR listeler (fatura/stok yazmaz).
 * Kimlik bilgileri istek gövdesinden alınır, saklanmaz/loglanmaz.
 */
router.post('/trendyol/orders', async (req, res) => {
  // Tenant, mevcut v1 düzenindeki gibi JWT oturumundan çözümlenir (upstream requireAuth).
  resolveRequestTenantId(req);
  const check = validateTrendyolCredentials(req.body);
  if (!check.ok || !check.normalized) return res.status(400).json({ success: false, message: check.message || 'Trendyol kimlik bilgileri geçersiz.' });
  try {
    const result = await fetchTrendyolOrders(check.normalized, {
      page: Number(req.body?.page), size: Number(req.body?.size),
      status: req.body?.status ? String(req.body.status) : undefined,
    });
    return res.json({ success: true, count: result.orders.length, totalPages: result.totalPages, orders: result.orders });
  } catch (err: any) {
    const message = err?.response?.data?.message || err?.response?.data?.Message || err?.message || 'Trendyol siparişleri alınamadı.';
    return res.status(502).json({ success: false, message: `Trendyol siparişleri alınamadı: ${message}` });
  }
});

/**
 * POST /api/v1/marketplace/trendyol/orders/import
 * Seçili Trendyol siparişini satış faturasına çevirir (mevcut fatura motoru).
 * Kimlik bilgileri saklanmaz; cari önceden tanımlı olmalıdır.
 */
router.post('/trendyol/orders/import', async (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const check = validateTrendyolCredentials(req.body);
  if (!check.ok || !check.normalized) return res.status(400).json({ success: false, message: check.message || 'Trendyol kimlik bilgileri geçersiz.' });
  const orderNumber = String(req.body?.orderNumber || '').trim();
  const customerId = String(req.body?.customerId || '').trim();
  if (!orderNumber || !customerId) {
    return res.status(400).json({ success: false, message: 'orderNumber ve customerId zorunludur.' });
  }
  try {
    const invoice = await importTrendyolOrderAsInvoice({
      tenantId,
      actor: { id: req.user?.id || 'api', name: req.user?.username || req.user?.fullName || req.user?.id || 'api' },
      credentials: check.normalized,
      orderNumber,
      customerId,
      warehouseId: req.body?.warehouseId ? String(req.body.warehouseId) : undefined,
    });
    return res.status(201).json({ success: true, invoice });
  } catch (err: any) {
    const status = Number.isInteger(err?.status) ? err.status : 502;
    return res.status(status).json({ success: false, code: err?.code || null, message: err?.message || 'Sipariş faturaya çevrilemedi.' });
  }
});

export default router;
