/**
 * İŞBEY CLOUD — REÇETE / ÜRÜN AĞACI (BOM) (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Logo Cloud "Hızlı Üretim" eklentisinin en küçük karşılığı: bir mamulün
 * (ürünün) hangi bileşenlerden kaç adet içerdiğini tanımlar ve verilen üretim
 * miktarı için gereken hammadde ihtiyacını **patlatır** (explode).
 *
 * TASARIM
 * -------
 * - YALNIZ HESAPLAYICI: stok düşmez, hareket yazmaz, muhasebe fişi üretmez.
 *   Kayıtlar opsiyonel `productRecipes` koleksiyonunda tutulur.
 * - TÜM fonksiyonlar SAF (storage'a yazmaz, ağa çıkmaz).
 * - Çok seviyeli reçete desteklenir: bileşen de bir mamulse (kendi reçetesi
 *   varsa) alt bileşenlere inilir. Döngü (A→B→A) AÇIK hatayla reddedilir.
 * - Miktar: bileşen başına `quantity` (pozitif) × üst seviyedeki çarpan.
 *   Sonuç 4 ondalıkla yuvarlanır.
 * - OPSİYONEL `scrapRate` (% fire): ihtiyaç = miktar × (1 + fire/100).
 */

import type { DatabaseState, Product, ProductRecipe, ProductRecipeLine } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';

export class RecipeError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message); }
}

const round4 = (n: number) => Math.round((Number(n) || 0) * 10000) / 10000;
const MAX_DEPTH = 12;

export interface RecipeInput {
  productId?: unknown;
  lines?: unknown;
  active?: unknown;
  notes?: unknown;
}

/** Girdi doğrulama (saf). Aynı bileşen iki satırda olamaz; miktar > 0. */
export function validateRecipeInput(value: RecipeInput, products: Product[], tenantId: string): {
  ok: boolean; message?: string;
  normalized?: { productId: string; lines: Array<{ componentId: string; quantity: number; scrapRate?: number; note?: string }>; active: boolean; notes?: string };
} {
  const productId = typeof value?.productId === 'string' ? value.productId.trim() : '';
  if (!productId) return { ok: false, message: 'Reçete ürünü seçilmelidir.' };
  const product = products.find(p => p.id === productId && isOwnedBy(p, tenantId));
  if (!product) return { ok: false, message: 'Reçete ürünü bu firmada bulunamadı.' };
  if (!Array.isArray(value?.lines) || value.lines.length === 0) return { ok: false, message: 'En az bir bileşen satırı girin.' };
  if (value.lines.length > 200) return { ok: false, message: 'En fazla 200 bileşen satırı girilebilir.' };
  const seen = new Set<string>();
  const lines: Array<{ componentId: string; quantity: number; scrapRate?: number; note?: string }> = [];
  for (const raw of value.lines) {
    const l = (raw || {}) as Record<string, unknown>;
    const componentId = typeof l.componentId === 'string' ? l.componentId.trim() : '';
    if (!componentId) return { ok: false, message: 'Bileşen ürünü seçilmelidir.' };
    if (componentId === productId) return { ok: false, message: 'Bir ürün kendi bileşeni olamaz.' };
    const component = products.find(p => p.id === componentId && isOwnedBy(p, tenantId));
    if (!component) return { ok: false, message: `Bileşen ürün bu firmada bulunamadı: ${componentId}` };
    if (seen.has(componentId)) return { ok: false, message: `Aynı bileşen iki satırda olamaz: ${component.name}` };
    seen.add(componentId);
    const quantity = Number(l.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) return { ok: false, message: `${component.name}: bileşen miktarı 0'dan büyük olmalıdır.` };
    const scrapRate = l.scrapRate === undefined || l.scrapRate === null || l.scrapRate === '' ? undefined : Number(l.scrapRate);
    if (scrapRate !== undefined && (!Number.isFinite(scrapRate) || scrapRate < 0 || scrapRate > 100)) {
      return { ok: false, message: `${component.name}: fire oranı 0-100 arasında olmalıdır.` };
    }
    const note = typeof l.note === 'string' ? l.note.trim().slice(0, 200) : '';
    lines.push({ componentId, quantity: round4(quantity), ...(scrapRate !== undefined ? { scrapRate } : {}), ...(note ? { note } : {}) });
  }
  const active = value?.active !== false;
  const notes = typeof value?.notes === 'string' ? value.notes.trim().slice(0, 500) : '';
  return { ok: true, normalized: { productId, lines, active, ...(notes ? { notes } : {}) } };
}

export function ownedRecipes(db: Pick<DatabaseState, 'productRecipes'>, tenantId: string): ProductRecipe[] {
  return (db.productRecipes || []).filter(r => isOwnedBy(r, tenantId));
}

/** Ürünün aktif reçetesi (yoksa undefined). */
export function recipeForProduct(db: Pick<DatabaseState, 'productRecipes'>, tenantId: string, productId: string): ProductRecipe | undefined {
  return ownedRecipes(db, tenantId).find(r => r.productId === productId && r.active !== false);
}

export interface ExplodedLine {
  componentId: string;
  componentCode: string;
  componentName: string;
  unit: string;
  /** Bu bileşenden toplam ihtiyaç (üst çarpanlar dahil). */
  quantity: number;
  /** Hammadde mi (kendi reçetesi yok) yoksa ara mamul mü? */
  leaf: boolean;
  /** Hangi üst ürün üzerinden geldi (yol). */
  path: string[];
  scrapRate?: number;
}

export interface ExplodeResult {
  productId: string;
  quantity: number;
  lines: ExplodedLine[];
  /** Ara mamul özeti: componentId → ara miktar (üretilecek yarı mamul). */
  intermediates: Array<{ productId: string; code: string; name: string; unit: string; quantity: number }>;
  /** Reçetesi olmayan kök ürün uyarısı (hata değil, boş sonuç). */
  warning?: string;
}

/**
 * Üretim miktarı `quantity` için gereken bileşen ihtiyacını patlatır.
 * Döngü varsa RecipeError(400, 'RECIPE_CYCLE') atar. Reçetesi olmayan
 * bileşen "hammadde" (leaf) sayılır. Aynı bileşen birden çok yoldan gelirse
 * TOPLANIR.
 */
export function explodeRecipe(
  db: Pick<DatabaseState, 'productRecipes' | 'products'>,
  tenantId: string,
  productId: string,
  quantity: number,
): ExplodeResult {
  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty <= 0) throw new RecipeError(400, 'INVALID_QUANTITY', 'Üretim miktarı 0’dan büyük olmalıdır.');
  const products = new Map((db.products || []).filter(p => isOwnedBy(p, tenantId)).map(p => [p.id, p]));
  const root = products.get(productId);
  if (!root) throw new RecipeError(404, 'PRODUCT_NOT_FOUND', 'Ürün bulunamadı.');
  const recipes = new Map(ownedRecipes(db, tenantId).filter(r => r.active !== false).map(r => [r.productId, r]));

  const totals = new Map<string, { qty: number; leaf: boolean; path: string[]; scrapRate?: number }>();
  const intermediates = new Map<string, number>();
  let foundAny = false;

  const walk = (pid: string, multiplier: number, path: string[]) => {
    const recipe = recipes.get(pid);
    if (!recipe) return;
    foundAny = true;
    if (path.length > MAX_DEPTH) throw new RecipeError(400, 'RECIPE_TOO_DEEP', 'Reçete derinliği sınırı aşıldı.');
    for (const line of recipe.lines as ProductRecipeLine[]) {
      if (path.includes(line.componentId)) {
        const names = [...path, line.componentId].map(id => products.get(id)?.name || id).join(' → ');
        throw new RecipeError(400, 'RECIPE_CYCLE', `Reçetede döngü var: ${names}`);
      }
      const scrap = line.scrapRate ? 1 + line.scrapRate / 100 : 1;
      const need = round4(line.quantity * multiplier * scrap);
      const childRecipe = recipes.get(line.componentId);
      if (childRecipe) {
        // Ara mamul: hem ara toplam olarak kaydedilir hem de altına inilir.
        intermediates.set(line.componentId, round4((intermediates.get(line.componentId) || 0) + need));
        walk(line.componentId, need, [...path, line.componentId]);
      } else {
        const prev = totals.get(line.componentId);
        totals.set(line.componentId, {
          qty: round4((prev?.qty || 0) + need), leaf: true,
          path: prev?.path || [...path, line.componentId],
          scrapRate: prev?.scrapRate ?? (line.scrapRate || undefined),
        });
      }
    }
  };
  walk(productId, qty, [productId]);

  const lines: ExplodedLine[] = [...totals.entries()].map(([cid, v]) => {
    const p = products.get(cid);
    return {
      componentId: cid, componentCode: p?.code || '', componentName: p?.name || cid, unit: p?.unit || '',
      quantity: v.qty, leaf: v.leaf, path: v.path.map(id => products.get(id)?.name || id),
      ...(v.scrapRate ? { scrapRate: v.scrapRate } : {}),
    };
  }).sort((a, b) => a.componentCode.localeCompare(b.componentCode, 'tr'));

  const intermediateRows = [...intermediates.entries()].map(([pid, q]) => {
    const p = products.get(pid);
    return { productId: pid, code: p?.code || '', name: p?.name || pid, unit: p?.unit || '', quantity: q };
  }).sort((a, b) => a.code.localeCompare(b.code, 'tr'));

  return {
    productId, quantity: qty, lines,
    intermediates: intermediateRows,
    ...(foundAny ? {} : { warning: 'Bu ürün için aktif reçete tanımlı değil.' }),
  };
}

/** Ürünün reçetesi var ama bileşen ağacında döngü var mı? (doğrulama için) */
export function wouldCreateCycle(db: Pick<DatabaseState, 'productRecipes'>, tenantId: string, productId: string, componentIds: string[]): boolean {
  // productId → componentIds kenarını ekleyince component → ... → productId yolu var mı?
  const graph = new Map<string, string[]>();
  for (const r of ownedRecipes(db, tenantId)) graph.set(r.productId, (r.lines || []).map(l => l.componentId));
  graph.set(productId, componentIds);
  const stack = [...componentIds];
  const seen = new Set<string>();
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === productId) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const next of graph.get(cur) || []) stack.push(next);
  }
  return false;
}
