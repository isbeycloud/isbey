/**
 * İŞBEY CLOUD — ÜRETİM EMRİ (D4, 2026-12-23 — Logo Cloud "Hızlı Üretim" uyarlaması)
 * ============================================================================
 * Reçeteden GERÇEK stok hareketi doğurur:
 *   1. Planlama (`planProduction`): reçeteyi patlatır (ara mamuller dâhil);
 *      her hammadde için gereken (fire dâhil) miktar, fire, sarf ve maliyet
 *      hesaplanır. SALT-OKUNUR — hiç yazmaz.
 *   2. Tamamlama (`completeProduction`): TEK TRANSACTION'da
 *      - Her bileşen için mamul deposundan ÇIKIŞ (PRODUCTION_OUT); fire
 *        satırı ayrıca (PRODUCTION_SCRAP) iz bırakır (toplam çıkış = fire +
 *        sarf; stok bakiyesinden fire + sarf düşer).
 *      - Mamul için depoya GİRİŞ (PRODUCTION_IN).
 *      - Mamulün `purchasePrice`'ı = toplam hammadde maliyeti / üretilen
 *        miktar (birim maliyet doğru kalsın; maliyet muhasebesi bozulmasın).
 *      - Emir COMPLETED.
 *   3. İptal (`cancelProduction`): yalnız PLANNED iptal edilebilir (stok
 *      hareketi oluşmadığı için geri alma gerekmez). COMPLETED emir iptal
 *      EDİLMEZ — düzeltme stok fişiyle yapılır (yanlış geri yazma riski yok).
 *
 * KURALLAR:
 *  - Bileşen veya mamul bu firmaya ait olmalı (isOwnedBy).
 *  - Depo sahiplik kapısından geçer (`assertOwnedWarehouse`).
 *  - Stok yetersizse AÇIK hata (eksik miktarı yaz — sessiz negatif stok yok).
 *  - Fire oranı reçete satırındaki `scrapRate` (% 0-100).
 *  - Kullanıcının `scrapOverride`: planlanan firenin yerine geçer (emir bazında
 *    ekstra fire yüzdesi; 0-100).
 */
import type {
  DatabaseState, Product, ProductionOrder, ProductionOrderComponent, StockMovement,
} from '../db/schema';
import { isOwnedBy, assertOwnedWarehouse, stockMovementOwnedFields } from '../security/tenantOwnership';
import { explodeRecipe, RecipeError } from './recipe';
import { assertPeriodNotClosed } from './journalSnapshot';

const round4 = (n: number) => Math.round((Number(n) || 0) * 10000) / 10000;
const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export class ProductionError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message); }
}

export interface ProductionPlanComponent extends ProductionOrderComponent {
  /** Reçete satırındaki fire yüzdesi (yarı mamul dâhil yol boyunca varsa ilki). */
  scrapRate?: number;
}

export interface ProductionPlan {
  productId: string;
  productCode: string;
  productName: string;
  unit: string;
  quantity: number;
  components: ProductionPlanComponent[];
  totalCost: number;
  unitCost: number;
}

/**
 * Üretim planı — SALT OKUNUR. Yetersiz stok KONTROLÜ burada yalnız uyarıdır
 * (`shortages`); tamamlama aşamasında zorunlu hata olur.
 */
export function planProduction(
  db: Pick<DatabaseState, 'products' | 'productRecipes' | 'stockMovements' | 'warehouses'>,
  tenantId: string,
  productId: string,
  quantity: number,
  warehouseId: string,
  extraScrapPct = 0,
): ProductionPlan & { shortages: Array<{ productId: string; productName: string; need: number; available: number; unit: string }> } {
  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty <= 0) throw new ProductionError(400, 'INVALID_QUANTITY', 'Üretim miktarı 0’dan büyük olmalıdır.');
  const scrapPct = Number(extraScrapPct) || 0;
  if (!Number.isFinite(scrapPct) || scrapPct < 0 || scrapPct > 100) throw new ProductionError(400, 'INVALID_SCRAP', 'Ek fire oranı 0-100 arasında olmalıdır.');
  const wh = assertOwnedWarehouse(db.warehouses || [], warehouseId, tenantId);
  const product = (db.products || []).find(p => p.id === productId && isOwnedBy(p, tenantId));
  if (!product) throw new ProductionError(404, 'PRODUCT_NOT_FOUND', 'Üretilecek ürün bulunamadı.');

  const exploded = explodeRecipe(db, tenantId, productId, qty);
  if (!exploded.lines.length) {
    throw new ProductionError(400, 'NO_RECIPE', exploded.warning || 'Bu ürün için aktif reçete tanımlı değil.');
  }

  const components: ProductionPlanComponent[] = [];
  for (const line of exploded.lines) {
    const comp = (db.products || []).find(p => p.id === line.componentId && isOwnedBy(p, tenantId));
    if (!comp) throw new ProductionError(404, 'COMPONENT_NOT_FOUND', `Bileşen ürün bulunamadı: ${line.componentName}`);
    const recipeScrapPct = line.scrapRate || 0;
    // `explodeRecipe` fireyi (1 + scrapRate/100) ile çarpmıştı → `quantity`
    // FIRE DÂHİL ihtiyaçtır. Sarf = fire hariç; fire = fark.
    const required = round4(line.quantity);
    const consumed = round4(required / (1 + recipeScrapPct / 100));
    const scrapFromRecipe = round4(required - consumed);
    const extraScrap = round4(consumed * (scrapPct / 100));
    const scrap = round4(scrapFromRecipe + extraScrap);
    const finalRequired = round4(consumed + scrap);
    const unitCost = Number(comp.purchasePrice) || 0;
    components.push({
      productId: comp.id,
      productCode: comp.code,
      productName: comp.name,
      unit: comp.unit || '',
      requiredQuantity: finalRequired,
      consumedQuantity: consumed,
      scrapQuantity: scrap,
      unitCost,
      totalCost: round2(finalRequired * unitCost),
      ...(recipeScrapPct ? { scrapRate: recipeScrapPct } : {}),
    });
  }

  // Depo bazlı mevcut stok → eksik uyarısı (satır son satır).
  const shortages: Array<{ productId: string; productName: string; need: number; available: number; unit: string }> = [];
  for (const c of components) {
    const available = round4(stockAtWarehouse(db.stockMovements || [], tenantId, c.productId, wh.id));
    if (available + 1e-9 < c.requiredQuantity) {
      shortages.push({ productId: c.productId, productName: c.productName, need: c.requiredQuantity, available, unit: c.unit });
    }
  }

  const totalCost = round2(components.reduce((s, c) => s + c.totalCost, 0));
  const unitCost = round2(totalCost / qty);
  return {
    productId: product.id, productCode: product.code, productName: product.name, unit: product.unit || '',
    quantity: qty, components, totalCost, unitCost, shortages,
  };
}

/** Depodaki net stok (hareketlerden) — tek kaynak. */
export function stockAtWarehouse(movements: StockMovement[], tenantId: string, productId: string, warehouseId: string): number {
  let net = 0;
  for (const m of movements) {
    if (m.productId !== productId || m.warehouseId !== warehouseId) continue;
    if (!(m.tenantId === tenantId || (m as { companyId?: string }).companyId === tenantId)) continue;
    net += m.direction === 'IN' ? Number(m.quantity) || 0 : -(Number(m.quantity) || 0);
  }
  return round4(net);
}

/** Yeni üretim emri oluşturma girdisi. */
export interface CreateProductionInput {
  productId?: unknown;
  quantity?: unknown;
  warehouseId?: unknown;
  date?: unknown;
  notes?: unknown;
  /** Ek fire yüzdesi (0-100) — planlanan firenin üstüne. */
  extraScrapPct?: unknown;
}

/**
 * Üretim emrini PLANNED olarak oluşturur (stok hareketi YOK). Planı
 * dondurur (bileşenler/maliyet o anki hâliyle kaydedilir).
 */
export function createProductionOrder(
  draft: DatabaseState,
  tenantId: string,
  userId: string,
  username: string,
  input: CreateProductionInput,
): ProductionOrder {
  const productId = typeof input.productId === 'string' ? input.productId.trim() : '';
  const warehouseId = typeof input.warehouseId === 'string' ? input.warehouseId.trim() : '';
  const quantity = Number(input.quantity);
  const extraScrapPct = input.extraScrapPct === undefined || input.extraScrapPct === null || input.extraScrapPct === '' ? 0 : Number(input.extraScrapPct);
  if (!productId) throw new ProductionError(400, 'PRODUCT_REQUIRED', 'Üretilecek ürün seçilmelidir.');
  if (!warehouseId) throw new ProductionError(400, 'WAREHOUSE_REQUIRED', 'Üretim depo seçmelidir.');
  if (!(draft.products || []).some(p => p.id === productId && isOwnedBy(p, tenantId))) {
    throw new ProductionError(404, 'PRODUCT_NOT_FOUND', 'Üretilecek ürün bu firmada bulunamadı.');
  }
  const plan = planProduction(draft, tenantId, productId, quantity, warehouseId, extraScrapPct);
  const wh = assertOwnedWarehouse(draft.warehouses || [], warehouseId, tenantId);
  const now = new Date().toISOString();

  // Emir numarası: firma içi artan (ÜRE-2026-000001).
  if (!draft.sequences) draft.sequences = {};
  const yr = new Date().getFullYear();
  if (!draft.sequences.PRODUCTION_ORDER) draft.sequences.PRODUCTION_ORDER = { prefix: 'URE', year: yr, lastNumber: 0, length: 6 };
  const seq = draft.sequences.PRODUCTION_ORDER;
  if (seq.year !== yr) { seq.year = yr; seq.lastNumber = 0; }
  seq.lastNumber += 1;
  const orderNo = `${seq.prefix || 'URE'}-${yr}-${String(seq.lastNumber).padStart(seq.length || 6, '0')}`;

  const order: ProductionOrder = {
    id: `prodord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    tenantId,
    orderNo,
    productId: plan.productId,
    productCode: plan.productCode,
    productName: plan.productName,
    unit: plan.unit,
    quantity: plan.quantity,
    warehouseId: wh.id,
    warehouseName: wh.name,
    status: 'PLANNED',
    components: plan.components.map(c => ({
      productId: c.productId, productCode: c.productCode, productName: c.productName, unit: c.unit,
      requiredQuantity: c.requiredQuantity, consumedQuantity: c.consumedQuantity, scrapQuantity: c.scrapQuantity,
      unitCost: c.unitCost, totalCost: c.totalCost,
    })),
    totalCost: plan.totalCost,
    unitCost: plan.unitCost,
    date: typeof input.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.date.trim()) ? input.date.trim() : now.slice(0, 10),
    ...(typeof input.notes === 'string' && input.notes.trim() ? { notes: input.notes.trim().slice(0, 500) } : {}),
    userId,
    createdBy: username,
    createdAt: now,
    updatedAt: now,
  };
  if (!draft.productionOrders) draft.productionOrders = [];
  draft.productionOrders.push(order);
  return order;
}

/**
 * PLANLI emri tamamlar: hammadde ÇIKIŞI (fire + sarf), mamul GİRİŞİ, maliyet
 * yansıtma. TEK TRANSACTION içinde çağrılmalı (route `runTransaction` yapar).
 * Döner: güncellenmiş emir + oluşan hareketler.
 */
export function completeProductionOrder(
  draft: DatabaseState,
  tenantId: string,
  userId: string,
  username: string,
  orderId: string,
): { order: ProductionOrder; movements: StockMovement[] } {
  const order = (draft.productionOrders || []).find(o => o.id === orderId && isOwnedBy(o, tenantId));
  if (!order) throw new ProductionError(404, 'NOT_FOUND', 'Üretim emri bulunamadı.');
  if (order.status !== 'PLANNED') {
    throw new ProductionError(409, 'INVALID_STATE', `Bu üretim emri zaten ${order.status === 'COMPLETED' ? 'tamamlanmış' : 'iptal edilmiş'}.`);
  }
  assertPeriodNotClosed(draft, tenantId, order.date);
  const wh = assertOwnedWarehouse(draft.warehouses || [], order.warehouseId, tenantId);
  const product = (draft.products || []).find(p => p.id === order.productId && isOwnedBy(p, tenantId));
  if (!product) throw new ProductionError(404, 'PRODUCT_NOT_FOUND', 'Üretilecek ürün bulunamadı.');
  if (!draft.stockMovements) draft.stockMovements = [];
  const now = new Date().toISOString();
  const movements: StockMovement[] = [];

  // 1) Hammadde çıkışı — önce TÜM yeterlilik kontrolü (yarı yolda kalmak yok).
  for (const c of order.components) {
    const comp = (draft.products || []).find(p => p.id === c.productId && isOwnedBy(p, tenantId));
    if (!comp) throw new ProductionError(404, 'COMPONENT_NOT_FOUND', `Bileşen ürün bulunamadı: ${c.productName}`);
    const available = stockAtWarehouse(draft.stockMovements, tenantId, c.productId, wh.id);
    if (available + 1e-9 < c.requiredQuantity) {
      throw new ProductionError(400, 'INSUFFICIENT_STOCK',
        `${c.productName}: depoda yetersiz stok. Gerekli: ${c.requiredQuantity} ${c.unit}, mevcut: ${available} ${c.unit}.`);
    }
  }
  // 2) Hareketler — hammadde çıkışı (sarf) + fire + mamul girişi.
  const base = stockMovementOwnedFields(tenantId, wh);
  const common = { warehouseId: wh.id, warehouseName: wh.name, documentNo: order.orderNo, documentType: 'ADJUSTMENT' as const, documentId: order.id, date: order.date, userId, createdBy: username, createdAt: now };
  for (const c of order.components) {
    const comp = draft.products.find(p => p.id === c.productId && isOwnedBy(p, tenantId))!;
    // Sarf çıkışı
    if (c.consumedQuantity > 0) {
      movements.push({
        id: `sm-ure-out-${order.id}-${c.productId}`,
        ...base,
        ...common,
        productId: comp.id, productCode: comp.code, productName: comp.name,
        movementType: 'PRODUCTION_OUT', quantity: c.consumedQuantity, direction: 'OUT',
        unitPrice: Number(comp.purchasePrice) || 0, totalAmount: round2(c.consumedQuantity * (Number(comp.purchasePrice) || 0)),
        currency: 'TRY', notes: `Üretim emri ${order.orderNo}: ${order.quantity} ${order.unit} ${order.productName} için sarf`,
      });
    }
    // Fire çıkışı (yalnız fire varsa)
    if (c.scrapQuantity > 0) {
      movements.push({
        id: `sm-ure-scrap-${order.id}-${c.productId}`,
        ...base,
        ...common,
        productId: comp.id, productCode: comp.code, productName: comp.name,
        movementType: 'PRODUCTION_SCRAP', quantity: c.scrapQuantity, direction: 'OUT',
        unitPrice: Number(comp.purchasePrice) || 0, totalAmount: round2(c.scrapQuantity * (Number(comp.purchasePrice) || 0)),
        currency: 'TRY', notes: `Üretim emri ${order.orderNo}: fire`,
      });
    }
  }
  // Mamul girişi
  movements.push({
    id: `sm-ure-in-${order.id}`,
    ...base,
    ...common,
    productId: product.id, productCode: product.code, productName: product.name,
    movementType: 'PRODUCTION_IN', quantity: order.quantity, direction: 'IN',
    unitPrice: order.unitCost || 0, totalAmount: round2((order.unitCost || 0) * order.quantity),
    currency: 'TRY', notes: `Üretim emri ${order.orderNo}: mamul girişi`,
  });
  draft.stockMovements.push(...movements);

  // 3) Mamul birim maliyeti — yalnız eskisinden BÜYÜKSE ya da sıfırsa?
  //    Kural: üretim maliyeti TÜMÜYLE yansıtılır (gerçek maliyet bu).
  //    purchasePrice = üretim birim maliyeti (0 değilse).
  if (Number(order.unitCost) > 0) product.purchasePrice = order.unitCost;
  product.updatedAt = now;

  order.status = 'COMPLETED';
  order.completedAt = now;
  order.completedBy = username;
  order.updatedAt = now;
  return { order, movements };
}

/** PLANLI emri iptal eder (stok hareketi oluşmadı — geri alma yok). */
export function cancelProductionOrder(
  draft: DatabaseState,
  tenantId: string,
  username: string,
  orderId: string,
  reason?: string,
): ProductionOrder {
  const order = (draft.productionOrders || []).find(o => o.id === orderId && isOwnedBy(o, tenantId));
  if (!order) throw new ProductionError(404, 'NOT_FOUND', 'Üretim emri bulunamadı.');
  if (order.status !== 'PLANNED') {
    throw new ProductionError(409, 'INVALID_STATE', 'Yalnız planlı üretim emri iptal edilebilir; tamamlanmış emir stok fişiyle düzeltilir.');
  }
  const now = new Date().toISOString();
  order.status = 'CANCELLED';
  order.cancelledAt = now;
  if (reason) order.cancelReason = reason.slice(0, 300);
  order.updatedAt = now;
  void username;
  return order;
}

export { RecipeError };
