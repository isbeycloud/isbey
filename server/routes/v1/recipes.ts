/**
 * İŞBEY CLOUD — REÇETE / ÜRÜN AĞACI (BOM) API (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Logo Cloud "Hızlı Üretim" eklentisinin en küçük karşılığı: mamul → bileşen
 * tanımı ve üretim miktarı için hammadde ihtiyacı patlatma (explode).
 * YALNIZ HESAPLAYICI: stok düşmez, hareket yazılmaz, muhasebe fişi üretilmez.
 *
 * YETKİ: okuma `products.view`; yazma `products.update`.
 * TENANT: `resolveRequestTenantId(req)` (token'dan); gövdedeki tenantId okunmaz.
 *   GET    /api/v1/recipes                      (liste: ürün + satır sayısı)
 *   GET    /api/v1/recipes/:productId           (ürünün reçetesi)
 *   PUT    /api/v1/recipes/:productId           (oluştur / değiştir)
 *   DELETE /api/v1/recipes/:productId           (sil)
 *   GET    /api/v1/recipes/:productId/explode?quantity=N  (ihtiyaç patlatma)
 */
import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { storage } from '../../db/storage';
import type { ProductRecipe } from '../../db/schema';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import {
  validateRecipeInput, explodeRecipe, ownedRecipes, wouldCreateCycle, RecipeError,
} from '../../services/recipe';

export const v1RecipesRouter = Router();
v1RecipesRouter.use(requireAuth, resolveTenant);

const read = requirePermission(PERMISSIONS.PRODUCTS_VIEW);
const write = requirePermission(PERMISSIONS.PRODUCTS_UPDATE);
const paramId = (req: Request) => (Array.isArray(req.params.productId) ? req.params.productId[0] : String(req.params.productId || ''));

v1RecipesRouter.get('/', read, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const recipes = ownedRecipes(db, tenantId).map(r => {
    const p = (db.products || []).find(x => x.id === r.productId);
    return { ...r, productCode: p?.code || '', productName: p?.name || '', lineCount: r.lines?.length || 0 };
  });
  res.json({ success: true, recipes });
});

v1RecipesRouter.get('/:productId', read, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const productId = paramId(req);
  const db = storage.getState();
  const product = (db.products || []).find(p => p.id === productId && (p.tenantId || '') === tenantId);
  if (!product) return res.status(404).json({ success: false, message: 'Ürün bulunamadı.' });
  const recipe = ownedRecipes(db, tenantId).find(r => r.productId === productId) || null;
  if (!recipe) return res.json({ success: true, productId, recipe: null });
  const detail = recipe.lines.map(l => {
    const c = (db.products || []).find(p => p.id === l.componentId);
    return { ...l, componentCode: c?.code || '', componentName: c?.name || l.componentId, unit: c?.unit || '' };
  });
  res.json({ success: true, productId, recipe: { ...recipe, lines: detail } });
});

v1RecipesRouter.put('/:productId', write, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const productId = paramId(req);
  const db = storage.getState();
  if (!(db.products || []).some(p => p.id === productId && (p.tenantId || '') === tenantId)) {
    return res.status(404).json({ success: false, message: 'Ürün bulunamadı.' });
  }
  const v = validateRecipeInput({ ...(req.body || {}), productId }, db.products || [], tenantId);
  if (!v.ok || !v.normalized) return res.status(400).json({ success: false, message: v.message || 'Geçersiz reçete.' });
  // Döngü koruması: bu kenarlar eklenince product → ... → product yolu oluşur mu?
  if (wouldCreateCycle(db, tenantId, productId, v.normalized.lines.map(l => l.componentId))) {
    return res.status(400).json({ success: false, message: 'Reçete döngü oluşturur (ürün kendi alt bileşeninin bileşeni olamaz).' });
  }
  try {
    const saved = await storage.runTransaction(draft => {
      const now = new Date().toISOString();
      const list = draft.productRecipes || [];
      const existing = list.find(r => r.productId === productId && (r.tenantId || '') === tenantId);
      const row: ProductRecipe = {
        id: existing?.id || `rcp-${randomUUID()}`, tenantId, productId,
        lines: v.normalized!.lines, active: v.normalized!.active,
        ...(v.normalized!.notes ? { notes: v.normalized!.notes } : {}),
        userId: user.id, createdAt: existing?.createdAt || now, updatedAt: now,
      };
      draft.productRecipes = existing ? list.map(r => r.id === existing.id ? row : r) : [...list, row];
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: existing ? 'UPDATE' : 'CREATE', module: 'STOCK', documentNo: row.id, ipAddress: req.ip || '127.0.0.1',
        details: `Reçete kaydedildi: ${v.normalized!.lines.length} bileşen` });
      return row;
    });
    res.json({ success: true, recipe: saved, message: 'Reçete kaydedildi.' });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err?.message || 'Reçete kaydedilemedi.' });
  }
});

v1RecipesRouter.delete('/:productId', write, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const productId = paramId(req);
  try {
    await storage.runTransaction(draft => {
      const list = draft.productRecipes || [];
      const existing = list.find(r => r.productId === productId && (r.tenantId || '') === tenantId);
      if (!existing) throw new RecipeError(404, 'NOT_FOUND', 'Bu ürün için reçete yok.');
      draft.productRecipes = list.filter(r => r.id !== existing.id);
    });
    res.json({ success: true, message: 'Reçete silindi.' });
  } catch (err: any) {
    res.status(err instanceof RecipeError ? err.statusCode : 400).json({ success: false, message: err?.message || 'Silinemedi.' });
  }
});

v1RecipesRouter.get('/:productId/explode', read, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const productId = paramId(req);
  const q = req.query as Record<string, string>;
  const quantity = Number(q.quantity ?? 1);
  try {
    const result = explodeRecipe(storage.getState(), tenantId, productId, quantity);
    res.json({ success: true, ...result });
  } catch (err: any) {
    res.status(err instanceof RecipeError ? err.statusCode : 400).json({ success: false, code: err?.code, message: err?.message || 'Patlatma yapılamadı.' });
  }
});
