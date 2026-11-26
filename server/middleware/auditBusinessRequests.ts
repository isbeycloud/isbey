import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { requestAuditContext } from '../db/auditContext';
import { getTransferQueue } from '../services/transferQueue';

const modules: Record<string, string> = {
  invoices: 'INVOICE', customers: 'CUSTOMER', products: 'PRODUCTS', cash: 'CASH', banks: 'BANK',
  checks: 'CHECKS', expenses: 'EXPENSE', waybills: 'IRSALIYE', orders: 'ORDER', quotes: 'QUOTE',
  collections: 'COLLECTION', 'financial-transactions': 'FINANCE', 'e-documents': 'E_DOCUMENT',
  import: 'IMPORT', users: 'USER', 'user-scopes': 'USER_SCOPE', 'user-accounts': 'USER',
};
const actions: Record<string, string> = { POST: 'CREATE', PUT: 'UPDATE', PATCH: 'UPDATE', DELETE: 'DELETE' };

export function auditBusinessRequests(req: Request, res: Response, next: NextFunction) {
  const resource = req.path.replace(/^\/(?:v1\/)?/, '').split('/')[0];
  const module = Object.hasOwn(modules, resource) ? modules[resource] : undefined;
  const action = actions[req.method];
  if (!module || !action || !req.user?.id || !req.tenantId) return next();

  const context = { recorded: false };
  const tenant = req.tenantId;
  const user = { id: req.user.id, name: req.user.fullName || req.user.username || req.user.id };
  const json = res.json.bind(res);
  let explicitlyFailed = false;
  res.json = (payload: unknown) => {
    explicitlyFailed = Boolean(payload && typeof payload === 'object' && 'success' in payload && payload.success === false);
    return json(payload);
  };
  res.once('finish', () => {
    if (context.recorded || explicitlyFailed || res.statusCode < 200 || res.statusCode >= 300 || !req.route) return;
    const pattern = typeof req.route.path === 'string' ? req.route.path : '';
    if (resource === 'customers' && pattern === '/tax-id-lookup') return;
    try {
      getTransferQueue().recordOperation(tenant, { id: randomUUID(), userId: user.id, userName: user.name, action, module,
        summary: `${req.method} /${resource}${pattern === '/' ? '' : pattern} · HTTP ${res.statusCode}`, time: new Date().toISOString() });
    } catch {
      console.warn('[BUSINESS_AUDIT] İşlem kayıt deposuna yazılamadı.');
    }
  });
  requestAuditContext.run(context, next);
}
