import { Router, Request, Response } from 'express';
import { storage } from '../db/storage';
import { requireAuth, requireRole } from '../middleware/authGuards';
// 2026-12-23 (D1): `plans` artık `subscriptionPlans`ten TÜRETİLEN görünümdür;
// tek kanonik kaynak `subscriptionPlans`. Yazma iki koleksiyonu da günceller.
import { syncPlanCatalogInDraft, upsertSubscriptionPlanFromCatalog, derivePlanItem } from '../services/planCatalogSync';

export const servicesRouter = Router();

// GET /api/admin/services - List all catalog services
servicesRouter.get('/', requireAuth, (req: Request, res: Response) => {
  try {
    const db = storage.getState();
    const services = (db.services || []).sort((a, b) => a.sortOrder - b.sortOrder);
    res.json({ success: true, services });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET /api/admin/plans - List all plans / packages
servicesRouter.get('/plans', requireAuth, (req: Request, res: Response) => {
  try {
    // 2026-12-23 (D1): kanonik `subscriptionPlans`ten türetilen görünüm.
    const db = storage.getState();
    const plans = Array.isArray(db.subscriptionPlans) && db.subscriptionPlans.length > 0
      ? syncPlanCatalogInDraft(db) && (db.plans || [])
      : (db.plans || []);
    res.json({ success: true, plans });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/admin/plans - Create/Update Plan (Super Admin)
servicesRouter.post('/plans', requireAuth, requireRole('SUPER_ADMIN'), async (req: Request, res: Response) => {
  try {
    const { id, code, name, description, monthlyPrice, annualPrice, maxUsers, maxBranches, maxWarehouses, maxInvoicesPerMonth, storageLimitMb, includedServices } = req.body;

    const result = await storage.runTransaction(async draft => {
      // 2026-12-23 (D1): tek yazma yolu — kanonik `subscriptionPlans`.
      // `plans` görünümü aşağıda ondan TÜRETİLİR (iki koleksiyon ayrışmaz).
      const canonical = upsertSubscriptionPlanFromCatalog(draft, { id, code, name, description, monthlyPrice, annualPrice, maxUsers, maxBranches, maxWarehouses, maxInvoicesPerMonth, storageLimitMb, includedServices });
      syncPlanCatalogInDraft(draft);
      const plan = (draft.plans || []).find(p => p.id === canonical.id) || derivePlanItem(canonical);

      storage.addAuditLog({
        userId: req.user?.id || 'admin',
        username: req.user?.username || 'admin',
        action: 'SETTINGS_CHANGE',
        module: 'PAKETLER',
        ipAddress: req.ip || '127.0.0.1',
        details: `Paket şablonu güncellendi: ${plan.name} (${plan.code})`,
      });

      return plan;
    });

    res.json({ success: true, message: 'Paket şablonu başarıyla kaydedildi.', plan: result });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});
