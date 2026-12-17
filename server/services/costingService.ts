/**
 * İŞBEY CLOUD — STOK MALİYET KATMANI (2026-12-16) — Logo Cloud uyarlaması
 * ==========================================================================
 * "Maliyet Hesaplama" (FIFO / LIFO / Hareketli Ağırlıklı Ortalama) ve
 * "Satılan Malın Maliyeti / Kârlılık" raporlarının SAF motoru.
 *
 * NEDEN AYRI BİR MODÜL: mevcut `Product.purchasePrice` ALIŞ FATURASINDAN
 * GÜNCELLENMEZ (elle girilen tek alan). `routes/reports.ts` `costingMethod`
 * parametresini kabul eder ama her yöntem aynı `purchasePrice`'ı döndürür.
 * Bu modül, maliyeti HAREKETLERDEN türetir; `purchasePrice`'a YAZMAZ ve
 * hiçbir operasyonel kaydı DEĞİŞTİRMEZ (salt okunur türetim).
 *
 * YÖNTEMLER
 * ---------
 *  - FIFO  : ilk giren ilk çıkar (katman kuyruğu; en eski katmandan tüketir).
 *  - LIFO  : son giren ilk çıkar (katman yığını; en yeni katmandan tüketir).
 *  - AVG   : hareketli ağırlıklı ortalama (her GİRİŞTE ortalama yeniden
 *            hesaplanır: (mevcut değer + giriş tutarı) / (mevcut miktar + giriş)).
 *  - LAST  : son alış fiyatı (son girişin birim maliyeti).
 *
 * GİRİŞ / ÇIKIŞ TANIMI
 * --------------------
 *  - GİRİŞ (maliyet oluşturur): PURCHASE, OPENING, PURCHASE_RETURN, WAYBILL_IN,
 *    ADJUSTMENT_IN, COUNT_ADJUSTMENT (IN), ve `direction === 'IN'` olan diğerleri.
 *  - ÇIKIŞ (maliyet tüketir, SMM): SALE, SALE_RETURN, WAYBILL_OUT,
 *    ADJUSTMENT_OUT, COUNT_ADJUSTMENT (OUT), TRANSFER_OUT.
 *  - TRANSFER_IN/OUT: maliyeti TÜKETMEZ (depo değişir, mülkiyet değişmez) —
 *    katmanlar depo bağımsız ürün bazlı tutulur, transfer çifti yok sayılır.
 *  - Negatif stok: çıkış katmanları aştığında kalan kısım "son bilinen
 *    birim maliyet" ile değerlenir ve `negativeStock` bayrağı kalkar; maliyet
 *    SESSİZCE 0 yazılmaz (kayıt `fallbackUsed` ile işaretlenir).
 *
 * TÜM FONKSİYONLAR SAF: storage'a yazmaz, ağa çıkmaz. Girdi olarak DB
 * durumunu (veya hareket listesini) alır, çıktı döndürür.
 */

import type { DatabaseState, Invoice, Product, StockMovement } from '../db/schema';

export type CostingMethod = 'FIFO' | 'LIFO' | 'AVG_COST' | 'LAST_PRICE';

export const COSTING_METHOD_LABELS: Record<CostingMethod, string> = {
  FIFO: 'FIFO (İlk Giren İlk Çıkar)',
  LIFO: 'LIFO (Son Giren İlk Çıkar)',
  AVG_COST: 'Hareketli Ağırlıklı Ortalama',
  LAST_PRICE: 'Son Alış Fiyatı',
};

export function normalizeCostingMethod(value: unknown, fallback: CostingMethod = 'AVG_COST'): CostingMethod {
  const v = String(value || '').toUpperCase();
  if (v === 'FIFO' || v === 'LIFO' || v === 'AVG_COST' || v === 'LAST_PRICE') return v;
  if (v === 'AVG' || v === 'WEIGHTED_AVERAGE' || v === 'MOVING_AVERAGE') return 'AVG_COST';
  if (v === 'LAST' || v === 'LAST_COST') return 'LAST_PRICE';
  return fallback;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const round4 = (n: number) => Math.round((Number(n) || 0) * 10000) / 10000;

/** Hareket maliyet tüketir mi? (SMM doğuran yön) */
export function movementConsumesCost(m: StockMovement): boolean {
  if (m.movementType === 'TRANSFER_IN' || m.movementType === 'TRANSFER_OUT') return false;
  return m.direction === 'OUT';
}

/** Hareket maliyet oluşturur mu? (giriş) */
export function movementAddsCost(m: StockMovement): boolean {
  if (m.movementType === 'TRANSFER_IN' || m.movementType === 'TRANSFER_OUT') return false;
  return m.direction === 'IN';
}

function isOwned(r: { tenantId?: string; companyId?: string }, tenantId: string): boolean {
  const t = r.tenantId || r.companyId;
  return t ? t === tenantId : tenantId === 'tnt-isbey';
}

/** Maliyet sırası: tarih → createdAt → id (kararlı, deterministik). */
export function movementSortKey(m: StockMovement): [string, string, string] {
  return [String(m.date || '').slice(0, 10), String(m.createdAt || ''), String(m.id || '')];
}

function compareMovements(a: StockMovement, b: StockMovement): number {
  const [da, ca, ia] = movementSortKey(a);
  const [db, cb, ib] = movementSortKey(b);
  return da < db ? -1 : da > db ? 1 : ca < cb ? -1 : ca > cb ? 1 : ia < ib ? -1 : ia > ib ? 1 : 0;
}

/** Ürün+varyant maliyet anahtarı. */
export function costKey(productId: string, variantId?: string): string {
  return variantId ? `${productId}::${variantId}` : productId;
}

// ─── Katman motoru (FIFO / LIFO / AVG) ─────────────────────────────────────

export interface CostLayer {
  date: string;
  documentNo: string;
  quantity: number;
  remaining: number;
  unitCost: number;
}

export interface ConsumedCost {
  movementId: string;
  documentNo: string;
  documentType: string;
  movementType: string;
  date: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
  /** Katman yetmedi, son bilinen birim maliyet kullanıldı (negatif stok). */
  fallbackUsed?: boolean;
}

export interface ProductCostState {
  productId: string;
  variantId?: string;
  method: CostingMethod;
  /** Açık katmanlar (FIFO/LIFO için sıralı; AVG'de tek özet katman). */
  layers: CostLayer[];
  onHand: number;
  /** Kalan stoğun maliyet değeri. */
  inventoryValue: number;
  /** Son bilinen birim maliyet (negatif stokta fallback). */
  lastUnitCost: number;
  /** Dönemde tüketilen toplam maliyet (SMM). */
  cogs: number;
  consumed: ConsumedCost[];
  negativeStock: boolean;
}

export interface InventoryCostingResult {
  method: CostingMethod;
  products: Map<string, ProductCostState>;
  /** Anahtar: costKey(productId, variantId). */
  consumedByMovement: Map<string, ConsumedCost>;
}

/**
 * Hareketlerden ürün bazlı maliyet katmanlarını yürütür.
 * Tüm çıkışların SMM'sini hareket id'sine göre döndürür.
 */
export function runInventoryCosting(
  movements: StockMovement[],
  method: CostingMethod,
): InventoryCostingResult {
  const sorted = [...(movements || [])].sort(compareMovements);
  const products = new Map<string, ProductCostState>();
  const consumedByMovement = new Map<string, ConsumedCost>();

  for (const m of sorted) {
    const key = costKey(m.productId, m.variantId);
    let state = products.get(key);
    if (!state) {
      state = { productId: m.productId, variantId: m.variantId, method, layers: [], onHand: 0, inventoryValue: 0, lastUnitCost: 0, cogs: 0, consumed: [], negativeStock: false };
      products.set(key, state);
    }
    const qty = Math.abs(Number(m.quantity) || 0);
    const unitPrice = Math.max(0, Number(m.unitPrice) || 0);
    if (qty <= 0) continue;

    if (movementAddsCost(m)) {
      const cost = unitPrice;
      if (cost > 0) state.lastUnitCost = cost;
      if (method === 'LAST_PRICE') {
        // Son alış fiyatı: mevcut stok, EN SON girişin birim maliyetiyle değerlenir
        // (Logo "Son Alış Fiyatı" yöntemi). Çıkışlar da bu fiyattan tüketilir.
        state.onHand = round4(state.onHand + qty);
        state.inventoryValue = round2(state.onHand * cost);
        state.layers = state.onHand > 0 ? [{ date: m.date, documentNo: m.documentNo || '', quantity: state.onHand, remaining: state.onHand, unitCost: cost }] : [];
      } else if (method === 'AVG_COST') {
        const prevQty = state.onHand;
        const prevVal = state.inventoryValue;
        const newQty = prevQty + qty;
        const newVal = prevVal + qty * cost;
        state.onHand = newQty;
        state.inventoryValue = round2(newVal);
        state.layers = newQty > 0 ? [{ date: m.date, documentNo: m.documentNo || '', quantity: newQty, remaining: newQty, unitCost: round4(newVal / newQty) }] : [];
      } else {
        state.layers.push({ date: m.date, documentNo: m.documentNo || '', quantity: qty, remaining: qty, unitCost: cost });
        state.onHand = round4(state.onHand + qty);
        state.inventoryValue = round2(state.inventoryValue + qty * cost);
      }
      continue;
    }

    if (!movementConsumesCost(m)) continue;

    // ÇIKIŞ: katmanları tüket
    let remainingToConsume = qty;
    let totalCost = 0;
    let fallbackUsed = false;
    if (method === 'AVG_COST' || method === 'LAST_PRICE') {
      const unitCost = state.onHand > 0 ? state.inventoryValue / state.onHand : state.lastUnitCost;
      if (state.onHand < qty) { fallbackUsed = true; state.negativeStock = true; }
      const take = Math.min(qty, state.onHand);
      const takeCost = take * unitCost;
      const rest = qty - take;
      const restCost = rest * (state.lastUnitCost || unitCost);
      totalCost = takeCost + restCost;
      state.onHand = round4(state.onHand - take);
      state.inventoryValue = round2(Math.max(0, state.inventoryValue - takeCost));
      state.layers = state.onHand > 0 ? [{ date: m.date, documentNo: m.documentNo || '', quantity: state.onHand, remaining: state.onHand, unitCost: round4(state.onHand > 0 ? state.inventoryValue / state.onHand : 0) }] : [];
      if (state.onHand <= 0) state.inventoryValue = 0;
      remainingToConsume = 0;
    } else {
      // FIFO: baştan; LIFO: sondan
      while (remainingToConsume > 0) {
        const idx = method === 'FIFO' ? state.layers.findIndex(l => l.remaining > 0) : findLastIndex(state.layers, l => l.remaining > 0);
        if (idx === -1) break;
        const layer = state.layers[idx];
        const take = Math.min(remainingToConsume, layer.remaining);
        totalCost += take * layer.unitCost;
        layer.remaining = round4(layer.remaining - take);
        remainingToConsume = round4(remainingToConsume - take);
      }
      state.layers = state.layers.filter(l => l.remaining > 0);
      if (remainingToConsume > 0.0001) {
        // Katman yetmedi (negatif stok): son bilinen maliyetle değerle
        fallbackUsed = true;
        state.negativeStock = true;
        totalCost += remainingToConsume * state.lastUnitCost;
        remainingToConsume = 0;
      }
      state.onHand = round4(state.layers.reduce((s, l) => s + l.remaining, 0));
      state.inventoryValue = round2(state.layers.reduce((s, l) => s + l.remaining * l.unitCost, 0));
    }
    if (state.onHand < -0.0001) state.negativeStock = true;

    const unitCost = qty > 0 ? totalCost / qty : 0;
    const consumed: ConsumedCost = {
      movementId: m.id, documentNo: m.documentNo || '', documentType: m.documentType || '', movementType: m.movementType,
      date: m.date, quantity: qty, unitCost: round4(unitCost), totalCost: round2(totalCost), fallbackUsed: fallbackUsed || undefined,
    };
    state.consumed.push(consumed);
    state.cogs = round2(state.cogs + consumed.totalCost);
    consumedByMovement.set(m.id, consumed);
  }

  return { method, products, consumedByMovement };
}

function findLastIndex<T>(arr: T[], pred: (v: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) if (pred(arr[i])) return i;
  return -1;
}

// ─── Dönem filtresi ──────────────────────────────────────────────────────────

export interface CostingPeriod { from?: string; to?: string }

const inPeriod = (date: string | undefined, period: CostingPeriod): boolean => {
  const d = String(date || '').slice(0, 10);
  if (period.from && d < period.from) return false;
  if (period.to && d > period.to) return false;
  return true;
};

// ─── Stok Değerleme (yönteme göre) ───────────────────────────────────────────

export interface StockValuationRow {
  productId: string;
  variantId?: string;
  code: string;
  name: string;
  variantName?: string;
  unit: string;
  warehouseId?: string;
  onHand: number;
  /** Yönteme göre birim maliyet (kalan katmanların ağırlıklı ort.). */
  unitCost: number;
  /** Kalan stoğun maliyet değeri (FIFO/LIFO'da katman toplamı). */
  inventoryValue: number;
  /** Karşılaştırma için karttaki `purchasePrice`. */
  cardPurchasePrice: number;
  /** Kart fiyatıyla değer. */
  cardValue: number;
  /** Kart fiyatından sapma (inventoryValue − cardValue). */
  difference: number;
  negativeStock: boolean;
}

export interface StockValuation {
  method: CostingMethod;
  rows: StockValuationRow[];
  totals: { onHand: number; inventoryValue: number; cardValue: number; difference: number };
}

export function valueStock(db: Pick<DatabaseState, 'stockMovements' | 'products'>, tenantId: string, method: CostingMethod): StockValuation {
  const movements = (db.stockMovements || []).filter(m => isOwned(m, tenantId));
  const result = runInventoryCosting(movements, method);
  const products = new Map<string, Product>((db.products || []).filter(p => isOwned(p, tenantId)).map(p => [p.id, p]));
  const rows: StockValuationRow[] = [];

  for (const state of result.products.values()) {
    const product = products.get(state.productId);
    if (!product) continue;
    const variant = state.variantId ? product.variants?.find(v => v.id === state.variantId) : undefined;
    const onHand = round4(state.onHand);
    if (Math.abs(onHand) < 0.0001 && Math.abs(state.inventoryValue) < 0.005) continue;
    const unitCost = method === 'LAST_PRICE' ? state.lastUnitCost : (onHand > 0 ? state.inventoryValue / onHand : state.lastUnitCost);
    const inventoryValue = method === 'LAST_PRICE' ? round2(onHand * state.lastUnitCost) : round2(state.inventoryValue);
    const cardPrice = variant?.purchasePrice !== undefined ? variant.purchasePrice : Number(product.purchasePrice) || 0;
    const cardValue = round2(onHand * cardPrice);
    rows.push({
      productId: product.id, variantId: state.variantId, code: product.code, name: product.name, variantName: variant?.name,
      unit: product.unit, warehouseId: product.warehouseId, onHand, unitCost: round4(unitCost), inventoryValue,
      cardPurchasePrice: round4(cardPrice), cardValue, difference: round2(inventoryValue - cardValue), negativeStock: state.negativeStock,
    });
  }
  rows.sort((a, b) => a.code.localeCompare(b.code, 'tr'));
  const totals = rows.reduce((acc, r) => ({
    onHand: round4(acc.onHand + r.onHand), inventoryValue: round2(acc.inventoryValue + r.inventoryValue),
    cardValue: round2(acc.cardValue + r.cardValue), difference: round2(acc.difference + r.difference),
  }), { onHand: 0, inventoryValue: 0, cardValue: 0, difference: 0 });
  return { method, rows, totals };
}

// ─── Satılan Malın Maliyeti ve Kârlılık ─────────────────────────────────────

export interface ProfitabilityLine {
  invoiceId: string;
  invoiceNo: string;
  date: string;
  customerTitle: string;
  productId: string;
  variantId?: string;
  productCode: string;
  productName: string;
  unit: string;
  quantity: number;
  revenue: number;
  unitCost: number;
  cost: number;
  grossProfit: number;
  marginPercent: number;
  /** Maliyeti katmanda bulunamadı (stok hareketi yok) → maliyet 0/tahmini. */
  costMissing?: boolean;
}

export interface ProductProfitability {
  productId: string;
  code: string;
  name: string;
  unit: string;
  quantitySold: number;
  revenue: number;
  cost: number;
  grossProfit: number;
  marginPercent: number;
}

export interface InvoiceProfitability {
  invoiceId: string;
  invoiceNo: string;
  date: string;
  customerTitle: string;
  revenue: number;
  cost: number;
  grossProfit: number;
  marginPercent: number;
  lineCount: number;
}

export interface ProfitabilityReport {
  method: CostingMethod;
  from?: string;
  to?: string;
  totals: { revenue: number; cost: number; grossProfit: number; marginPercent: number; quantitySold: number; invoiceCount: number };
  byProduct: ProductProfitability[];
  byInvoice: InvoiceProfitability[];
  lines: ProfitabilityLine[];
}

/**
 * Satış faturalarından SMM ve kârlılık türetir.
 *
 * Maliyet eşlemesi (iki yol):
 *  1. Fatura doğrudan stok hareketi doğurduysa (`documentType === 'INVOICE'` ve
 *     `documentNo === invoice.invoiceNo`) → o çıkışın tüketim maliyeti.
 *  2. Fatura bir İRSALİYEDEN dönüştüyse (sourceWaybillId) → fatura yeni
 *     hareket DOĞURMAZ; maliyet irsaliyenin WAYBILL_OUT hareketinden gelir
 *     (`documentId === sourceWaybillId` veya `documentNo === waybillNo`).
 * Eşleşme yalnız ürün+varyant+yönetici sırasıyla yapılır; mükerrer tüketim
 * engellenir (her hareketin maliyeti BİR satıra atanır).
 */
export function profitabilityReport(
  db: Pick<DatabaseState, 'stockMovements' | 'products' | 'invoices' | 'waybills'>,
  tenantId: string,
  method: CostingMethod,
  period: CostingPeriod = {},
): ProfitabilityReport {
  const movements = (db.stockMovements || []).filter(m => isOwned(m, tenantId));
  // Dönemden ÖNCEKİ tüm hareketler de katmanları besler; dönem filtresi yalnız raporlamada.
  const costing = runInventoryCosting(period.to ? movements.filter(m => String(m.date || '').slice(0, 10) <= period.to!) : movements, method);
  const products = new Map<string, Product>((db.products || []).filter(p => isOwned(p, tenantId)).map(p => [p.id, p]));
  const waybillsById = new Map((db.waybills || []).map(w => [w.id, w]));

  const salesInvoices = (db.invoices || []).filter(inv =>
    isOwned(inv, tenantId) && !inv.isDeleted && inv.status !== 'CANCELLED'
    && (inv.type === 'SALES' || inv.type === 'RETAIL_POS')
    && inv.invoiceCategory !== 'IADE' && inPeriod(inv.date, period));

  // Tüketilen hareketleri satırlara atamak için havuz: productKey → ConsumedCost[]
  const pool = new Map<string, ConsumedCost[]>();
  for (const c of costing.consumedByMovement.values()) {
    // movement → productKey için hareketin ürününü bul
    const mv = movements.find(m => m.id === c.movementId);
    if (!mv) continue;
    const key = costKey(mv.productId, mv.variantId);
    const arr = pool.get(key) || [];
    arr.push(c); pool.set(key, arr);
  }
  // Aynı hareket iki kez atanmasın: consumed flag map
  const usedMovementIds = new Set<string>();

  const takeCostForSale = (productId: string, variantId: string | undefined, qty: number, invoice: Invoice): { cost: number; unitCost: number; missing: boolean } => {
    const key = costKey(productId, variantId);
    // 1) Faturaya bağlı çıkış hareketleri (INVOICE)
    const direct = movements.filter(m => m.productId === productId && (m.variantId || undefined) === (variantId || undefined)
      && m.direction === 'OUT' && m.documentType === 'INVOICE' && m.documentNo === invoice.invoiceNo
      && !usedMovementIds.has(m.id));
    let candidates = direct;
    if (!candidates.length) {
      // 2) İrsaliyeden dönüşen fatura: kaynak irsaliyenin WAYBILL_OUT hareketleri
      const wbId = (invoice as { sourceWaybillId?: string }).sourceWaybillId;
      const wb = wbId ? waybillsById.get(wbId) : undefined;
      const wbNo = wb?.waybillNo;
      const wbMovements = movements.filter(m => m.productId === productId && (m.variantId || undefined) === (variantId || undefined)
        && m.direction === 'OUT' && m.movementType === 'WAYBILL_OUT'
        && ((wbId && m.documentId === wbId) || (wbNo && m.documentNo === wbNo))
        && !usedMovementIds.has(m.id));
      candidates = wbMovements;
    }
    if (candidates.length) {
      // Aynı belgede ürün+varyant için birden çok satır olabilir (kısmi sevk) → sırayla tüket
      let remaining = qty;
      let cost = 0;
      for (const mv of candidates) {
        if (remaining <= 0) break;
        const c = costing.consumedByMovement.get(mv.id);
        if (!c) continue;
        const take = Math.min(remaining, c.quantity);
        const unit = c.quantity > 0 ? c.totalCost / c.quantity : c.unitCost;
        cost += take * unit;
        remaining = round4(remaining - take);
        if (take >= c.quantity - 0.0001) usedMovementIds.add(mv.id);
      }
      if (remaining > 0.0001) {
        // kalan kısım için son tüketim birim maliyeti (ya da havuzdan genel ortalama)
        const fallbackUnit = costing.products.get(key)?.lastUnitCost || 0;
        cost += remaining * fallbackUnit;
      }
      cost = round2(cost);
      return { cost, unitCost: qty > 0 ? round4(cost / qty) : 0, missing: false };
    }
    // 3) Hareket bulunamadı (eski/aktarılmış fatura, stok takipsiz hizmet satırı…)
    const state = costing.products.get(key);
    const avgUnit = state && state.onHand > 0 ? state.inventoryValue / state.onHand : (state?.lastUnitCost || 0);
    const product = products.get(productId);
    const fallbackPrice = avgUnit > 0 ? avgUnit : (product ? Number(product.purchasePrice) || 0 : 0);
    const cost = round2(qty * fallbackPrice);
    return { cost, unitCost: round4(fallbackPrice), missing: fallbackPrice === 0 };
  };

  const lines: ProfitabilityLine[] = [];
  const byInvoiceMap = new Map<string, InvoiceProfitability>();
  for (const inv of salesInvoices) {
    const items = Array.isArray(inv.items) ? inv.items : [];
    for (const it of items) {
      const qty = Math.abs(Number(it.quantity) || 0);
      const product = products.get(it.productId);
      const revenue = round2(Number(it.lineTotal ?? (qty * (Number(it.unitPrice) || 0))) || 0);
      const { cost, unitCost, missing } = takeCostForSale(it.productId, (it as { variantId?: string }).variantId, qty, inv);
      const gross = round2(revenue - cost);
      lines.push({
        invoiceId: inv.id, invoiceNo: inv.invoiceNo, date: inv.date, customerTitle: inv.customerTitle || '',
        productId: it.productId, variantId: (it as { variantId?: string }).variantId,
        productCode: it.productCode || product?.code || '', productName: it.productName || product?.name || '',
        unit: it.unit || product?.unit || 'Adet', quantity: qty, revenue, unitCost, cost, grossProfit: gross,
        marginPercent: revenue > 0 ? Math.round((gross / revenue) * 1000) / 10 : 0, costMissing: missing || undefined,
      });
    }
    // items boşsa başlık toplamından satır (maliyet bilinmez)
    if (items.length === 0 && (inv.grandTotal || 0) > 0) {
      const revenue = round2(Number(inv.subTotal ?? inv.grandTotal) || 0);
      lines.push({
        invoiceId: inv.id, invoiceNo: inv.invoiceNo, date: inv.date, customerTitle: inv.customerTitle || '', productId: '',
        productCode: '', productName: '(kalem bilgisi yok)', unit: '', quantity: 0, revenue, unitCost: 0, cost: 0, grossProfit: revenue, marginPercent: 100, costMissing: true,
      });
    }
  }

  for (const l of lines) {
    const inv = byInvoiceMap.get(l.invoiceId) || { invoiceId: l.invoiceId, invoiceNo: l.invoiceNo, date: l.date, customerTitle: l.customerTitle, revenue: 0, cost: 0, grossProfit: 0, marginPercent: 0, lineCount: 0 };
    inv.revenue = round2(inv.revenue + l.revenue); inv.cost = round2(inv.cost + l.cost); inv.grossProfit = round2(inv.grossProfit + l.grossProfit); inv.lineCount += 1;
    inv.marginPercent = inv.revenue > 0 ? Math.round((inv.grossProfit / inv.revenue) * 1000) / 10 : 0;
    byInvoiceMap.set(l.invoiceId, inv);
  }

  const byProductMap = new Map<string, ProductProfitability>();
  for (const l of lines) {
    const key = costKey(l.productId, l.variantId);
    const row = byProductMap.get(key) || { productId: l.productId, code: l.productCode, name: l.variantId && l.productName ? `${l.productName} (${l.variantId})` : l.productName, unit: l.unit, quantitySold: 0, revenue: 0, cost: 0, grossProfit: 0, marginPercent: 0 };
    row.quantitySold = round4(row.quantitySold + l.quantity); row.revenue = round2(row.revenue + l.revenue); row.cost = round2(row.cost + l.cost); row.grossProfit = round2(row.grossProfit + l.grossProfit);
    row.marginPercent = row.revenue > 0 ? Math.round((row.grossProfit / row.revenue) * 1000) / 10 : 0;
    byProductMap.set(key, row);
  }

  const byProduct = [...byProductMap.values()].sort((a, b) => b.revenue - a.revenue || a.code.localeCompare(b.code, 'tr'));
  const byInvoice = [...byInvoiceMap.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.invoiceNo.localeCompare(b.invoiceNo)));
  const totals = byProduct.reduce<ProfitabilityReport['totals']>((acc, r) => ({
    revenue: round2(acc.revenue + r.revenue), cost: round2(acc.cost + r.cost), grossProfit: round2(acc.grossProfit + r.grossProfit),
    quantitySold: round4(acc.quantitySold + r.quantitySold), invoiceCount: acc.invoiceCount, marginPercent: 0,
  }), { revenue: 0, cost: 0, grossProfit: 0, quantitySold: 0, invoiceCount: byInvoice.length, marginPercent: 0 });
  totals.marginPercent = totals.revenue > 0 ? Math.round((totals.grossProfit / totals.revenue) * 1000) / 10 : 0;

  return { method, from: period.from, to: period.to, totals, byProduct, byInvoice, lines };
}

/** SMM özeti (muhasebe 621 hesabına karşılık salt okunur rapor). */
export function cogsSummary(db: Pick<DatabaseState, 'stockMovements'>, tenantId: string, method: CostingMethod, period: CostingPeriod = {}): { method: CostingMethod; cogs: number; movementCount: number; fallbackCount: number } {
  const movements = (db.stockMovements || []).filter(m => isOwned(m, tenantId) && (!period.to || String(m.date || '').slice(0, 10) <= period.to!));
  const result = runInventoryCosting(movements, method);
  let cogs = 0, count = 0, fallback = 0;
  for (const c of result.consumedByMovement.values()) {
    if (!inPeriod(c.date, period)) continue;
    // Yalnız SATIŞ çıkışları SMM'dir (iade/adj. ayrı)
    if (!['SALE', 'RETAIL_POS'].includes(String(c.movementType))) continue;
    cogs += c.totalCost; count += 1; if (c.fallbackUsed) fallback += 1;
  }
  return { method, cogs: round2(cogs), movementCount: count, fallbackCount: fallback };
}
