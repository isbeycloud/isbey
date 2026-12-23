/**
 * İŞBEY CLOUD — ÜRETİM EMRİ API (D4, 2026-12-23)
 * ============================================================================
 * Reçeteden üretim emri: plan → stok hareketleriyle tamamla (hammadde çıkışı +
 * fire + mamul girişi) veya iptal. Stok etkisi yalnız `/complete` çağrısında,
 * TEK transaction içinde.
 *
 * YETKİ: okuma `products.view`; oluşturma/tamamlama/iptal `products.update`.
 * TENANT: `resolveRequestTenantId(req)`; gövdedeki tenantId okunmaz.
 *   GET    /api/v1/production-orders                  (liste, ?status=)
 *   POST   /api/v1/production-orders/preview          (plan — salt okunur)
 *   POST   /api/v1/production-orders                  (PLANNED emir)
 *   GET    /api/v1/production-orders/:id              (detay)
 *   POST   /api/v1/production-orders/:id/complete     (stok hareketleri)
 *   POST   /api/v1/production-orders/:id/cancel       (PLANNED iptal)
 */
import { Router, type Request, type Response } from 'express';
import { storage } from '../../db/storage';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import { isOwnedBy } from '../../security/tenantOwnership';
import {
  planProduction, createProductionOrder, completeProductionOrder, cancelProductionOrder,
  ProductionError,
} from '../../services/productionOrder';

export const v1ProductionOrdersRouter = Router();
v1ProductionOrdersRouter.use(requireAuth, resolveTenant);

const read = requirePermission(PERMISSIONS.PRODUCTS_VIEW);
const write = requirePermission(PERMISSIONS.PRODUCTS_UPDATE);

function handleError(res: Response, err: any) {
  const status = err instanceof ProductionError ? err.statusCode : (err?.statusCode || 400);
  const code = err instanceof ProductionError ? err.code : err?.code;
  return res.status(status).json({ success: false, ...(code ? { code } : {}), message: err?.message || 'Üretim işlemi başarısız.' });
}

v1ProductionOrdersRouter.get('/', read, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const status = String(req.query.status || '').toUpperCase();
  let list = (storage.getState().productionOrders || []).filter(o => isOwnedBy(o, tenantId));
  if (status && ['PLANNED', 'COMPLETED', 'CANCELLED'].includes(status)) list = list.filter(o => o.status === status);
  list = list.slice().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  res.json({ success: true, orders: list });
});

v1ProductionOrdersRouter.post('/preview', read, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const b = req.body || {};
  try {
    const plan = planProduction(
      storage.getState(), tenantId,
      typeof b.productId === 'string' ? b.productId.trim() : '',
      Number(b.quantity), typeof b.warehouseId === 'string' ? b.warehouseId.trim() : '',
      Number(b.extraScrapPct) || 0,
    );
    res.json({ success: true, plan });
  } catch (err: any) { return handleError(res, err); }
});

v1ProductionOrdersRouter.post('/', write, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  try {
    const order = await storage.runTransaction(draft =>
      createProductionOrder(draft, tenantId, user.id, user.fullName || user.username, req.body || {}));
    storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
      action: 'PRODUCTION_ORDER_CREATED', module: 'STOCK', documentNo: order.orderNo, ipAddress: req.ip || '127.0.0.1',
      details: `Üretim emri: ${order.quantity} ${order.unit} ${order.productName} (${order.components.length} bileşen)` });
    res.status(201).json({ success: true, order, message: `Üretim emri ${order.orderNo} oluşturuldu (planlandı).` });
  } catch (err: any) { return handleError(res, err); }
});

v1ProductionOrdersRouter.get('/:id', read, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const order = (storage.getState().productionOrders || []).find(o => o.id === req.params.id && isOwnedBy(o, tenantId));
  if (!order) return res.status(404).json({ success: false, message: 'Üretim emri bulunamadı.' });
  res.json({ success: true, order });
});

v1ProductionOrdersRouter.post('/:id/complete', write, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  try {
    const result = await storage.runTransaction(draft =>
      completeProductionOrder(draft, tenantId, user.id, user.fullName || user.username, String(req.params.id)));
    storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
      action: 'PRODUCTION_ORDER_COMPLETED', module: 'STOCK', documentNo: result.order.orderNo, ipAddress: req.ip || '127.0.0.1',
      details: `${result.order.quantity} ${result.order.unit} ${result.order.productName} üretildi; ${result.movements.length} stok hareketi yazıldı, birim maliyet: ${result.order.unitCost}` });
    res.json({
      success: true, order: result.order, movements: result.movements,
      message: `${result.order.orderNo} tamamlandı: hammadde çıkışı ve ${result.order.quantity} ${result.order.unit} mamul girişi işlendi.`,
    });
  } catch (err: any) { return handleError(res, err); }
});

v1ProductionOrdersRouter.post('/:id/cancel', write, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  try {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : undefined;
    const order = await storage.runTransaction(draft =>
      cancelProductionOrder(draft, tenantId, user.fullName || user.username, String(req.params.id), reason));
    storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
      action: 'PRODUCTION_ORDER_CANCELLED', module: 'STOCK', documentNo: order.orderNo, ipAddress: req.ip || '127.0.0.1',
      details: `Planlı üretim emri iptal edildi${reason ? `: ${reason}` : ''}` });
    res.json({ success: true, order, message: `${order.orderNo} iptal edildi (stok hareketi oluşmadı).` });
  } catch (err: any) { return handleError(res, err); }
});
