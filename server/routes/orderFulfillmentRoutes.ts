import { type Router, type Request, type Response } from 'express';
import { storage } from '../db/storage';
import { PERMISSIONS, requirePermission } from '../middleware/authGuards';
import { menuAllowsPath } from '../../src/data/erpMenus';
import { serviceAllowsPath } from '../../src/data/serviceAccess';
import { findOrder, fulfillOrder, orderFulfillment, OrderFulfillmentError } from '../services/orderFulfillmentService';

function respondError(error: any, res: Response) {
  return res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
}

export function registerOrderFulfillmentRoutes(router: Router, prefix = '') {
  const order = `${prefix}/:id`;
  router.get(`${order}/fulfillment`, requirePermission(PERMISSIONS.QUOTES_VIEW), (req, res) => {
    try {
      const db = storage.getState(), tenantId = req.tenantId!;
      return res.json({ success: true, fulfillment: orderFulfillment(db, tenantId, findOrder(db, String(req.params.id), tenantId)) });
    } catch (error) { return respondError(error, res); }
  });

  router.post(`${order}/approve`, requirePermission(PERMISSIONS.QUOTES_UPDATE), async (req, res) => {
    try {
      const approved = await storage.runTransaction(db => {
        const tenantId = req.tenantId!;
        const row = findOrder(db, String(req.params.id), tenantId);
        if (row.status === 'CONFIRMED') return row;
        if (row.status !== 'PENDING') throw new OrderFulfillmentError('Yalnızca onay bekleyen sipariş onaylanabilir.', 409);
        if (!row.items.length) throw new OrderFulfillmentError('Siparişte en az bir ürün bulunmalıdır.');
        orderFulfillment(db, tenantId, row);
        row.status = 'CONFIRMED';
        row.updatedAt = new Date().toISOString();
        storage.addAuditLog({ userId: req.user!.id, username: req.user!.username, companyId: tenantId, action: 'ORDER_APPROVED',
          module: 'ORDERS', documentNo: row.orderNo, ipAddress: req.ip || '', details: `${row.orderNo} numaralı sipariş onaylandı.` });
        return row;
      });
      return res.json({ success: true, order: approved });
    } catch (error) { return respondError(error, res); }
  });

  const convert = (action: 'SHIP' | 'INVOICE') => async (req: Request, res: Response) => {
    const user = req.user!, tenantId = req.tenantId!;
    const target = action === 'SHIP' ? '/api/waybills' : '/api/invoices';
    if (!serviceAllowsPath(user.serviceMenuIds, target) || !menuAllowsPath(user.allowedMenuIds, target)) {
      return res.status(403).json({ success: false, message: 'Hedef belge modülüne erişim yetkiniz yok.' });
    }
    try {
      const result = await storage.runTransaction(db => fulfillOrder(db, tenantId, String(req.params.id),
        { id: user.id, username: user.username, ipAddress: req.ip, role: user.role, roleSlugs: user.roleSlugs }, action, req.body || {}));
      return res.json({ success: true, ...result, data: result });
    } catch (error) { return respondError(error, res); }
  };
  router.post(`${order}/convert-to-waybill`, requirePermission(PERMISSIONS.QUOTES_VIEW), requirePermission(PERMISSIONS.WAYBILLS_CREATE), convert('SHIP'));
  router.post(`${order}/convert-to-invoice`, requirePermission(PERMISSIONS.QUOTES_VIEW), requirePermission(PERMISSIONS.INVOICES_CREATE), convert('INVOICE'));
}
