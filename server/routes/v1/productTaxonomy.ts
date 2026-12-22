/**
 * İŞBEY CLOUD — ÜRÜN SINIFLANDIRMA API (2026-12-16) — Logo Cloud uyarlaması
 * ==========================================================================
 * Logo Cloud'daki "Stok Kartı Kategori Listesi" karşılığı: ürün kategorisi
 * (hiyerarşik: parentId) ve ürün grubu için TAM CRUD.
 *
 * Önceki durum: `ProductCategory` koleksiyonu ve `GET /api/v1/categories`
 * vardı ama hiçbir yazma ucu / ekranı yoktu; `ProductGroup` yalnız seçim
 * listesiydi (CRUD yok). Bu router iki koleksiyona da ekle/düzenle/pasifleştir
 * uçları verir.
 *
 * YETKİ: okuma `products.view`; yazma `products.create`/`products.update`.
 * TENANT: sahiplik `resolveRequestTenantId(req)` (token'dan); gövdedeki tenantId okunmaz.
 * SILME YOK: pasifleştirme (`status: 'PASSIVE'` / `active:false`) — ürün
 * referansları korunur; kategorisi/grubu olan kayıt silinmez.
 */

import { Router, type Request, type Response } from 'express';
import { storage } from '../../db/storage';
import type { ProductCategory, ProductGroup } from '../../db/schema';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import { isOwnedBy } from '../../security/tenantOwnership';
// 2026-12-22: İLK KAYITTA KATEGORİ SEÇİLEBİLSİN — firma kategorileri yoksa
// varsayılanlar üretilir (stok ürün ekleme ekranı bu uçtan besleniyor).
import { StockService } from '../../services/stockService';

export const v1ProductCategoriesRouter = Router();
export const v1ProductGroupsRouter = Router();

for (const r of [v1ProductCategoriesRouter, v1ProductGroupsRouter]) r.use(requireAuth, resolveTenant);

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const codeOk = (v: string) => /^[A-Z0-9ÇĞİÖŞÜ_-]{1,30}$/.test(v);
const upper = (v: string) => v.toLocaleUpperCase('tr-TR');

// ─── Kategoriler ─────────────────────────────────────────────────────────────

function allCategories(): ProductCategory[] {
  return storage.getState().productCategories || [];
}

/**
 * 2026-12-22 — Kategori kimliği bu firmaya ait mi?
 * Ürün oluşturma/güncellemede gövdeden gelen `categoryId` BAŞKA firmanın
 * kategorisi olamaz (IDOR); bilinmeyen/boş kimlik sessizce atılmaz, açık hata.
 */
export function assertOwnedCategoryId(db: import('../../db/schema').DatabaseState, rawCategoryId: unknown, tenantId: string): string | undefined {
  if (rawCategoryId === undefined || rawCategoryId === null) return undefined;
  if (typeof rawCategoryId !== 'string') throw Object.assign(new Error('Kategori kimliği geçersiz.'), { statusCode: 400 });
  const id = rawCategoryId.trim();
  if (!id) return undefined;
  const found = (db.productCategories || []).find(c => c.id === id && isOwnedBy(c, tenantId));
  if (!found) throw Object.assign(new Error('Seçilen kategori bulunamadı.'), { statusCode: 400 });
  return found.id;
}

/** Bir kategorinin alt-soy ağacındaki tüm id'ler (döngü koruması). */
function descendantIds(list: ProductCategory[], rootId: string): Set<string> {
  const out = new Set<string>();
  const visit = (id: string) => {
    for (const c of list) {
      if (c.parentId === id && !out.has(c.id) && c.id !== rootId) { out.add(c.id); visit(c.id); }
    }
  };
  visit(rootId);
  return out;
}

v1ProductCategoriesRouter.get('/', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  // 2026-12-22: Firma hiç kategori tanımlamadıysa varsayılanlar oluşturulur;
  // aksi hâlde ürün oluşturma ekranındaki kategori listesi boş açılıyor ve
  // "ilk kayıtta kategori seçilemiyor" durumu doğuyordu.
  StockService.seedStockMetadata(tenantId);
  const db = storage.getState();
  const list = allCategories().filter(c => isOwnedBy(c, tenantId));
  const usage = new Map<string, number>();
  for (const p of db.products || []) {
    if (!isOwnedBy(p, tenantId) || !p.categoryId) continue;
    usage.set(p.categoryId, (usage.get(p.categoryId) || 0) + 1);
  }
  res.json({
    success: true,
    categories: list
      .map(c => ({ ...c, productCount: usage.get(c.id) || 0 }))
      .sort((a, b) => a.name.localeCompare(b.name, 'tr')),
  });
});

v1ProductCategoriesRouter.post('/', requirePermission(PERMISSIONS.PRODUCTS_CREATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const name = clean(req.body?.name, 120);
  const code = upper(clean(req.body?.code, 30) || name.replace(/\s+/g, '-').slice(0, 12));
  const parentId = clean(req.body?.parentId, 80) || null;
  if (!name) return res.status(400).json({ success: false, message: 'Kategori adı zorunludur.' });
  if (!codeOk(code)) return res.status(400).json({ success: false, message: 'Kategori kodu 1-30 karakter (harf, rakam, -, _) olmalıdır.' });
  try {
    const row = await storage.runTransaction(draft => {
      const tenantCats = (draft.productCategories || []).filter(c => isOwnedBy(c, tenantId));
      if (tenantCats.some(c => c.name.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'))) {
        throw Object.assign(new Error('Bu adda bir kategori zaten var.'), { statusCode: 409 });
      }
      if (tenantCats.some(c => (c.code || '').toLocaleUpperCase('tr-TR') === code)) {
        throw Object.assign(new Error('Bu kodda bir kategori zaten var.'), { statusCode: 409 });
      }
      if (parentId) {
        if (!tenantCats.some(c => c.id === parentId)) throw Object.assign(new Error('Üst kategori bulunamadı.'), { statusCode: 404 });
      }
      const created: ProductCategory & { tenantId?: string } = {
        id: `cat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, tenantId, parentId, name, code,
        status: req.body?.status === 'PASSIVE' ? 'PASSIVE' : 'ACTIVE', createdAt: new Date().toISOString(),
      };
      draft.productCategories = [...(draft.productCategories || []), created];
      return created;
    });
    res.status(201).json({ success: true, category: row });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});

v1ProductCategoriesRouter.put('/:id', requirePermission(PERMISSIONS.PRODUCTS_UPDATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  try {
    const row = await storage.runTransaction(draft => {
      const cats = draft.productCategories || [];
      const target = cats.find(c => c.id === req.params.id && isOwnedBy(c, tenantId));
      if (!target) throw Object.assign(new Error('Kategori bulunamadı.'), { statusCode: 404 });
      const tenantCats = cats.filter(c => isOwnedBy(c, tenantId));
      if (req.body?.name !== undefined) {
        const name = clean(req.body.name, 120);
        if (!name) throw Object.assign(new Error('Kategori adı boş olamaz.'), { statusCode: 400 });
        if (tenantCats.some(c => c.id !== target.id && c.name.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'))) {
          throw Object.assign(new Error('Bu adda bir kategori zaten var.'), { statusCode: 409 });
        }
        target.name = name;
      }
      if (req.body?.code !== undefined) {
        const code = upper(clean(req.body.code, 30));
        if (!codeOk(code)) throw Object.assign(new Error('Kategori kodu geçersiz.'), { statusCode: 400 });
        if (tenantCats.some(c => c.id !== target.id && (c.code || '').toLocaleUpperCase('tr-TR') === code)) {
          throw Object.assign(new Error('Bu kodda bir kategori zaten var.'), { statusCode: 409 });
        }
        target.code = code;
      }
      if (req.body?.status !== undefined) {
        if (!['ACTIVE', 'PASSIVE'].includes(req.body.status)) throw Object.assign(new Error('Durum ACTIVE veya PASSIVE olmalıdır.'), { statusCode: 400 });
        target.status = req.body.status;
      }
      if (req.body?.parentId !== undefined) {
        const parentId = clean(req.body.parentId, 80) || null;
        if (parentId === target.id) throw Object.assign(new Error('Kategori kendi üst kategorisi olamaz.'), { statusCode: 400 });
        if (parentId) {
          if (!tenantCats.some(c => c.id === parentId)) throw Object.assign(new Error('Üst kategori bulunamadı.'), { statusCode: 404 });
          if (descendantIds(tenantCats, target.id).has(parentId)) throw Object.assign(new Error('Kategori kendi alt kategorisinin altına taşınamaz.'), { statusCode: 400 });
        }
        target.parentId = parentId;
      }
      return target;
    });
    res.json({ success: true, category: row });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});

// ─── Ürün Grupları ───────────────────────────────────────────────────────────

function allGroups(): ProductGroup[] {
  return storage.getState().productGroups || [];
}

v1ProductGroupsRouter.get('/', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const list = allGroups().filter(g => isOwnedBy(g, tenantId));
  const usage = new Map<string, number>();
  for (const p of db.products || []) {
    if (!isOwnedBy(p, tenantId) || !p.groupId) continue;
    usage.set(p.groupId, (usage.get(p.groupId) || 0) + 1);
  }
  res.json({ success: true, groups: list.map(g => ({ ...g, productCount: usage.get(g.id) || 0 })).sort((a, b) => a.name.localeCompare(b.name, 'tr')) });
});

v1ProductGroupsRouter.post('/', requirePermission(PERMISSIONS.PRODUCTS_CREATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const name = clean(req.body?.name, 120);
  const code = upper(clean(req.body?.code, 30) || name.replace(/\s+/g, '-').slice(0, 12));
  if (!name) return res.status(400).json({ success: false, message: 'Grup adı zorunludur.' });
  if (!codeOk(code)) return res.status(400).json({ success: false, message: 'Grup kodu 1-30 karakter (harf, rakam, -, _) olmalıdır.' });
  try {
    const row = await storage.runTransaction(draft => {
      const tenantGroups = (draft.productGroups || []).filter(g => isOwnedBy(g, tenantId));
      if (tenantGroups.some(g => g.name.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'))) throw Object.assign(new Error('Bu adda bir ürün grubu zaten var.'), { statusCode: 409 });
      if (tenantGroups.some(g => (g.code || '').toLocaleUpperCase('tr-TR') === code)) throw Object.assign(new Error('Bu kodda bir ürün grubu zaten var.'), { statusCode: 409 });
      const created: ProductGroup & { tenantId?: string } = { id: `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, tenantId, name, code };
      draft.productGroups = [...(draft.productGroups || []), created];
      return created;
    });
    res.status(201).json({ success: true, group: row });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});

v1ProductGroupsRouter.put('/:id', requirePermission(PERMISSIONS.PRODUCTS_UPDATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  try {
    const row = await storage.runTransaction(draft => {
      const groups = draft.productGroups || [];
      const target = groups.find(g => g.id === req.params.id && isOwnedBy(g, tenantId));
      if (!target) throw Object.assign(new Error('Ürün grubu bulunamadı.'), { statusCode: 404 });
      const tenantGroups = groups.filter(g => isOwnedBy(g, tenantId));
      if (req.body?.name !== undefined) {
        const name = clean(req.body.name, 120);
        if (!name) throw Object.assign(new Error('Grup adı boş olamaz.'), { statusCode: 400 });
        if (tenantGroups.some(g => g.id !== target.id && g.name.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'))) throw Object.assign(new Error('Bu adda bir ürün grubu zaten var.'), { statusCode: 409 });
        target.name = name;
        // Ürünlerdeki görünen ad da tutarlı kalsın (mevcut davranış: groupName kopyası)
        for (const p of draft.products || []) if (p.groupId === target.id && isOwnedBy(p, tenantId)) p.groupName = name;
      }
      if (req.body?.code !== undefined) {
        const code = upper(clean(req.body.code, 30));
        if (!codeOk(code)) throw Object.assign(new Error('Grup kodu geçersiz.'), { statusCode: 400 });
        if (tenantGroups.some(g => g.id !== target.id && (g.code || '').toLocaleUpperCase('tr-TR') === code)) throw Object.assign(new Error('Bu kodda bir ürün grubu zaten var.'), { statusCode: 409 });
        target.code = code;
      }
      return target;
    });
    res.json({ success: true, group: row });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});

// ─── Markalar (2026-12-20) ───────────────────────────────────────────────────
// Ürün kartındaki `brand` serbest metin alanından TÜRETİLMİŞ marka listesi.
// Ayrı koleksiyon AÇILMADI: marka ürünün kendi alanında kalır (tek gerçek
// kaynak). Bu uçlar listeyi toplar ve toplu yeniden adlandırma yapar; mevcut
// ürünlerin `brand` değerleri dışında hiçbir alan değişmez.
export const v1ProductBrandsRouter = Router();
v1ProductBrandsRouter.use(requireAuth, resolveTenant);

v1ProductBrandsRouter.get('/', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const usage = new Map<string, number>();
  for (const p of db.products || []) {
    if (!isOwnedBy(p, tenantId) || p.deletedAt) continue;
    const brand = (p.brand || '').trim();
    if (!brand) continue;
    usage.set(brand, (usage.get(brand) || 0) + 1);
  }
  const brands = [...usage.entries()]
    .map(([name, productCount]) => ({ name, productCount }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  res.json({ success: true, brands });
});

v1ProductBrandsRouter.put('/', requirePermission(PERMISSIONS.PRODUCTS_UPDATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const from = clean(req.body?.from, 120);
  const to = clean(req.body?.to, 120);
  if (!from) return res.status(400).json({ success: false, message: 'Eski marka adı zorunludur.' });
  if (!to) return res.status(400).json({ success: false, message: 'Yeni marka adı boş olamaz.' });
  try {
    const updated = await storage.runTransaction(draft => {
      let count = 0;
      for (const p of draft.products || []) {
        if (!isOwnedBy(p, tenantId) || p.deletedAt) continue;
        if ((p.brand || '').trim() === from) { p.brand = to; count += 1; }
      }
      return count;
    });
    if (!updated) return res.status(404).json({ success: false, message: 'Bu adda marka bulunamadı.' });
    res.json({ success: true, updated, message: `Marka adı güncellendi (${updated} ürün).` });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});
