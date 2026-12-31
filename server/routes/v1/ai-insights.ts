import { Router } from 'express';
// FAZ 25.2-C: tenantId yalnızca token'dan çözümlenir (query/body/header kaynağı yasak)
import { resolveRequestTenantId } from '../../security/policies';
import { ForecastService } from '../../services/ai/forecastService';
import { AnomalyService } from '../../services/ai/anomalyService';

const router = Router();

/**
 * GET /api/v1/ai-insights/forecast/cashflow
 * 7 / 30 / 90 Günlük ve 12 Aylık Nakit Akış Projeksiyonu
 */
router.get('/forecast/cashflow', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const rawPeriod = req.query.period;
  const period = rawPeriod === undefined ? '30_DAYS'
    : rawPeriod === '7_DAYS' || rawPeriod === '30_DAYS' || rawPeriod === '90_DAYS' || rawPeriod === '12_MONTHS' ? rawPeriod : null;
  if (!period) return res.status(400).json({ success: false, message: 'Geçerli bir dönem seçin (7_DAYS, 30_DAYS, 90_DAYS, 12_MONTHS).' });

  const result = ForecastService.calculateCashFlowForecast(tenantId, period);
  return res.json({ success: true, forecast: result });
});

/**
 * GET /api/v1/ai-insights/forecast/stock
 * Stok tükenme süresi ve satın alma sipariş önerileri
 */
router.get('/forecast/stock', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const result = ForecastService.calculateStockForecast(tenantId);
  return res.json({ success: true, count: result.length, products: result });
});

/**
 * GET /api/v1/ai-insights/audit-desk
 * Muhasebe Kontrol Masası ve Anomali Taraması
 */
router.get('/audit-desk', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const issues = AnomalyService.detectAnomalies(tenantId);
  return res.json({ success: true, count: issues.length, issues });
});

export default router;
