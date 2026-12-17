/**
 * İŞBEY CLOUD — OTOMATİK TEDARİK ÖNERİSİ (2026-12-16) — Logo Cloud uyarlaması
 * ============================================================================
 * "Otomatik veri girişi" pratiği: KRİTİK STOK seviyesine inen ürünler için
 * TEK TIKLA satınalma siparişi taslağı üretme.
 *
 * TASARIM
 * -------
 * - SAF fonksiyonlar: storage'a yazmaz, ağa çıkmaz. Öneri `suggestReplenishment`
 *   ile hesaplanır; sipariş oluşturma çağıran route'ta (mevcut sipariş kuralları
 *   ve doğrulamasıyla) yapılır.
 * - Öneri kuralı: `currentStock <= criticalStock` olan aktif ürünler.
 *   Önerilen miktar = hedef stok − mevcut stok; hedef = maximumStock > criticalStock
 *   ise maximumStock, değilse criticalStock × 2. Yuvarlama: tam sayı birimde
 *   yukarı yuvarlanır; ondalıklı birimde 3 hane.
 * - Tedarikçi tahmini (opsiyonel): ürünün SON ALIŞ faturasındaki cari (customer.type
 *   SUPPLIER/BOTH). Son alış yoksa ürünün `preferredSupplierId` alanı (varsa) —
 *   yoksa tedarikçi boş kalır; otomatik seçim YAPILMAZ (yanlış tedarikçiye
 *   sipariş açmak veri hatasıdır; açık uyarı döner).
 * - Fiyat tahmini: son alış faturasındaki birim fiyat; yoksa `product.purchasePrice`.
 * - Son kullanılan tedarikçiye göre GRUPLAMA (opsiyonel `groupBySupplier`):
 *   her tedarikçi için ayrı sipariş taslağı önerilir.
 */

import type { Customer, DatabaseState, Invoice, Product } from '../db/schema';

export interface ReplenishmentSuggestion {
  productId: string;
  variantId?: string;
  code: string;
  name: string;
  unit: string;
  currentStock: number;
  criticalStock: number;
  maximumStock?: number;
  /** Hedef stok (maximumStock veya criticalStock × 2). */
  targetStock: number;
  suggestedQuantity: number;
  /** Son alış birim fiyatı (yoksa purchasePrice). */
  estimatedUnitPrice: number;
  estimatedTotal: number;
  /** Son alış faturasındaki tedarikçi (yoksa undefined). */
  supplierId?: string;
  supplierTitle?: string;
  supplierSource: 'LAST_PURCHASE' | 'NONE';
  lastPurchaseDate?: string;
  /** Kritik seviyenin ne kadar altında (criticalStock − currentStock). */
  shortage: number;
}

export interface ReplenishmentReport {
  today: string;
  items: ReplenishmentSuggestion[];
  totals: { productCount: number; estimatedTotal: number; withoutSupplier: number };
  /** Tedarikçiye göre gruplanmış öneriler (yalnız tedarikçisi bilinenler). */
  groups: Array<{ supplierId: string; supplierTitle: string; items: ReplenishmentSuggestion[]; estimatedTotal: number }>;
}

export interface ReplenishmentOptions {
  /** Rapor tarihi (YYYY-AA-GG); varsayılan bugün. */
  today?: string;
  /** Yalnız bu depodaki ürünler (opsiyonel; sahiplik çağıranda doğrulanır). */
  warehouseId?: string;
  /** Kritik seviyede olmayan ama minimum altına inenler eklensin mi? (varsayılan false) */
  includeZeroStockOnly?: boolean;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n: number) => Math.round((Number(n) || 0) * 1000) / 1000;
const isOwnedBy = (r: { tenantId?: string; companyId?: string }, tenantId: string) => {
  const t = r.tenantId || r.companyId;
  return t ? t === tenantId : tenantId === 'tnt-isbey';
};

/** Bir ürün için önerilen sipariş miktarı (hedef − mevcut). */
export function suggestedQuantity(product: Pick<Product, 'currentStock' | 'criticalStock' | 'maximumStock' | 'unit'>): number {
  const current = Number(product.currentStock) || 0;
  const critical = Number(product.criticalStock) || 0;
  const max = Number(product.maximumStock) || 0;
  const target = max > critical ? max : critical * 2;
  const raw = target - current;
  if (raw <= 0) return 0;
  // Tam sayı birim → yukarı yuvarlama; ondalıklı birim → 3 hane
  const unit = String(product.unit || '').toLocaleLowerCase('tr-TR');
  const fractional = /kg|litre|metre|gram|ton|m2|m3/.test(unit);
  return fractional ? round3(raw) : Math.ceil(raw);
}

/** Son alış faturasını (bu tenant'ta, bu ürün için, iptal olmayan) bulur. */
function lastPurchaseFor(db: Pick<DatabaseState, 'invoices' | 'customers'>, tenantId: string, productId: string): { invoice: Invoice; unitPrice: number; supplier?: Customer } | undefined {
  const customers = new Map((db.customers || []).map(c => [c.id, c]));
  const purchases = (db.invoices || [])
    .filter(inv => isOwnedBy(inv, tenantId) && !inv.isDeleted && inv.status !== 'CANCELLED'
      && inv.type === 'PURCHASE' && inv.invoiceCategory !== 'IADE'
      && Array.isArray(inv.items) && inv.items.some(it => it.productId === productId))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const inv = purchases[0];
  if (!inv) return undefined;
  const item = inv.items.find(it => it.productId === productId)!;
  const supplier = customers.get(inv.customerId);
  return { invoice: inv, unitPrice: Number(item.unitPrice) || 0, supplier: supplier && (supplier.type === 'SUPPLIER' || supplier.type === 'BOTH') ? supplier : undefined };
}

/** Kritik stoktaki ürünler için tedarik önerisi üretir. */
export function suggestReplenishment(
  db: Pick<DatabaseState, 'products' | 'invoices' | 'customers' | 'warehouses'>,
  tenantId: string,
  options: ReplenishmentOptions = {},
): ReplenishmentReport {
  const today = options.today || new Date().toISOString().slice(0, 10);
  const items: ReplenishmentSuggestion[] = [];

  for (const product of db.products || []) {
    if (!isOwnedBy(product, tenantId) || product.deletedAt || product.active === false) continue;
    if (product.trackStock === false) continue;
    if (options.warehouseId && product.warehouseId !== options.warehouseId) continue;
    const current = Number(product.currentStock) || 0;
    const critical = Number(product.criticalStock) || 0;
    if (current > critical) continue;
    if (options.includeZeroStockOnly && current > 0) continue;
    const qty = suggestedQuantity(product);
    if (qty <= 0) continue;

    const last = lastPurchaseFor(db, tenantId, product.id);
    const unitPrice = last && last.unitPrice > 0 ? last.unitPrice : (Number(product.purchasePrice) || 0);
    const supplierId = last?.supplier?.id || (product as { preferredSupplierId?: string }).preferredSupplierId || undefined;
    const supplierTitle = last?.supplier?.title || (db.customers || []).find(c => c.id === supplierId)?.title || undefined;

    items.push({
      productId: product.id, code: product.code, name: product.name, unit: product.unit,
      currentStock: current, criticalStock: critical, maximumStock: product.maximumStock,
      targetStock: Number(product.maximumStock) > critical ? Number(product.maximumStock) : critical * 2,
      suggestedQuantity: qty, estimatedUnitPrice: round2(unitPrice), estimatedTotal: round2(qty * unitPrice),
      supplierId: supplierId || undefined, supplierTitle,
      supplierSource: last?.supplier ? 'LAST_PURCHASE' : 'NONE',
      lastPurchaseDate: last?.invoice.date, shortage: round3(Math.max(0, critical - current)),
    });
  }

  items.sort((a, b) => (b.shortage - a.shortage) || a.code.localeCompare(b.code, 'tr'));
  const groupsMap = new Map<string, { supplierId: string; supplierTitle: string; items: ReplenishmentSuggestion[]; estimatedTotal: number }>();
  for (const it of items) {
    if (!it.supplierId) continue;
    const g = groupsMap.get(it.supplierId) || { supplierId: it.supplierId, supplierTitle: it.supplierTitle || it.supplierId, items: [], estimatedTotal: 0 };
    g.items.push(it); g.estimatedTotal = round2(g.estimatedTotal + it.estimatedTotal);
    groupsMap.set(it.supplierId, g);
  }
  return {
    today, items,
    totals: {
      productCount: items.length,
      estimatedTotal: round2(items.reduce((s, i) => s + i.estimatedTotal, 0)),
      withoutSupplier: items.filter(i => !i.supplierId).length,
    },
    groups: [...groupsMap.values()].sort((a, b) => b.estimatedTotal - a.estimatedTotal),
  };
}
