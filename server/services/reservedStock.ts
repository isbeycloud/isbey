/**
 * İŞBEY CLOUD — REZERVE STOK HESABI (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Logo Cloud'daki "Rezerve Stok" / "Kullanılabilir Stok" ayrımının karşılığı.
 * Açık SATIŞ siparişlerinin (SALES_ORDER) henüz sevk edilmemiş kalan miktarı
 * ürün/varyant/depo bazında REZERVE sayılır. Kullanılabilir stok =
 * mevcut stok − rezerve. Sipariş iptal/teslim edilince rezerve kendiliğinden
 * düşer (saklanmaz, türetilir).
 *
 * - Tüm fonksiyonlar saf çalışır (storage'a yazmaz); mevcut stok mantığına
 *   DOKUNMAZ, yalnız okur.
 * - Sipariş kalemlerindeki kalan miktar `shippedQuantity`/`remainingQuantity`
 *   alanlarından türetilir; sevk edilen (irsaliye/fatura) miktar düşülür.
 */

import type { DatabaseState } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';

const roundQty = (n: number) => Math.round((Number(n) || 0) * 1000) / 1000;

export interface ReservationKey {
  productId: string;
  variantId?: string;
  warehouseId: string;
}

export interface ReservationMapResult {
  /** `productId|variantId|warehouseId` → rezerve miktar */
  byKey: Map<string, number>;
  /** Sipariş başına rezerve toplamı (bilgi). */
  orders: Array<{ orderId: string; orderNo: string; warehouseId: string; totalReserved: number; lineCount: number }>;
}

export function reservationKey(k: ReservationKey): string {
  return `${k.productId}|${k.variantId || ''}|${k.warehouseId || ''}`;
}

/** Açık satış siparişlerinden rezerve miktarları türetir (saf). */
export function computeReservations(db: Pick<DatabaseState, 'orders'> & Partial<Pick<DatabaseState, 'waybills' | 'invoices'>>, tenantId: string): ReservationMapResult {
  const byKey = new Map<string, number>();
  const orders: ReservationMapResult['orders'] = [];

  for (const order of db.orders || []) {
    if (order.type !== 'SALES_ORDER') continue;
    if (!isOwnedBy(order as { tenantId?: string; companyId?: string }, tenantId)) continue;
    if (order.status === 'CANCELLED' || order.status === 'COMPLETED') continue;

    // Kalan miktar: sevk miktarı düşülmüş; belge yoksa sipariş kalemindeki
    // remainingQuantity (varsa) yoksa orderedQuantity/quantity kullanılır.
    let totalReserved = 0;
    let lineCount = 0;
    for (const item of order.items || []) {
      const ordered = Number(item.orderedQuantity ?? item.quantity ?? 0) || 0;
      const shipped = Math.max(0, Number(item.shippedQuantity ?? 0) || 0);
      const remaining = item.remainingQuantity !== undefined
        ? Math.max(0, Number(item.remainingQuantity) || 0)
        : Math.max(0, ordered - shipped);
      const qty = roundQty(Math.min(ordered, remaining));
      if (qty <= 0) continue;
      const key = reservationKey({ productId: item.productId, variantId: item.variantId, warehouseId: order.warehouseId });
      byKey.set(key, roundQty((byKey.get(key) || 0) + qty));
      totalReserved = roundQty(totalReserved + qty);
      lineCount += 1;
    }
    if (totalReserved > 0) {
      orders.push({ orderId: order.id, orderNo: order.orderNo, warehouseId: order.warehouseId, totalReserved, lineCount });
    }
  }
  return { byKey, orders };
}

export interface StockAvailabilityRow {
  productId: string;
  variantId?: string;
  warehouseId: string;
  onHand: number;
  reserved: number;
  available: number;
  negativeAvailable: boolean;
}

/** Hareketlerden mevcut miktarı hesaplar (belirtilen anahtarlar için). */
function onHandFor(db: Pick<DatabaseState, 'stockMovements'>, tenantId: string, key: ReservationKey): number {
  let qty = 0;
  for (const m of db.stockMovements || []) {
    if (!isOwnedBy(m as { tenantId?: string; companyId?: string }, tenantId)) continue;
    if (m.productId !== key.productId || (m.variantId || '') !== (key.variantId || '') || m.warehouseId !== key.warehouseId) continue;
    qty += (m.direction === 'IN' ? 1 : -1) * (Number(m.quantity) || 0);
  }
  return roundQty(qty);
}

/**
 * Rezerve + kullanılabilir stok özeti. Hareketi olmayan ürün/varyant için
 * `product.currentStock` / varyant `currentStock` mevcut kabul edilir.
 */
export function reservedStockSummary(
  db: Pick<DatabaseState, 'orders' | 'waybills' | 'invoices' | 'products' | 'stockMovements'>,
  tenantId: string,
  filter: { productId?: string; warehouseId?: string } = {},
) {
  const reservations = computeReservations(db, tenantId);
  const products = (db.products || []).filter(p => isOwnedBy(p as { tenantId?: string; companyId?: string }, tenantId) && !p.deletedAt);
  const movements = (db.stockMovements || []).filter(m => isOwnedBy(m as { tenantId?: string; companyId?: string }, tenantId));
  const rows: StockAvailabilityRow[] = [];

  const pushRow = (productId: string, variantId: string | undefined, warehouseId: string, fallbackOnHand: number) => {
    const key = { productId, variantId, warehouseId };
    const hasMovement = movements.some(m => m.productId === productId && (m.variantId || '') === (variantId || '') && m.warehouseId === warehouseId);
    const onHand = hasMovement ? onHandFor(db, tenantId, key) : roundQty(fallbackOnHand);
    const reserved = roundQty(reservations.byKey.get(reservationKey(key)) || 0);
    const available = roundQty(onHand - reserved);
    rows.push({ productId, variantId, warehouseId, onHand, reserved, available, negativeAvailable: available < 0 });
  };

  for (const p of products) {
    if (filter.productId && p.id !== filter.productId) continue;
    if (filter.warehouseId && p.warehouseId !== filter.warehouseId) continue;
    const hasVariants = (p.variants || []).length > 0;
    if (hasVariants) {
      for (const v of p.variants || []) {
        pushRow(p.id, v.id, p.warehouseId || '', v.currentStock || 0);
      }
    } else {
      pushRow(p.id, undefined, p.warehouseId || '', p.currentStock || 0);
    }
  }
  const totals = {
    onHand: roundQty(rows.reduce((s, r) => s + r.onHand, 0)),
    reserved: roundQty(rows.reduce((s, r) => s + r.reserved, 0)),
    available: roundQty(rows.reduce((s, r) => s + r.available, 0)),
    negativeAvailableCount: rows.filter(r => r.negativeAvailable).length,
  };
  return { rows, totals, orders: reservations.orders };
}

/** Tek bir ürün+varyant+depo için rezerve miktarı (hızlı sorgu). */
export function reservedFor(db: Pick<DatabaseState, 'orders'>, tenantId: string, productId: string, variantId: string | undefined, warehouseId: string): number {
  const { byKey } = computeReservations(db, tenantId);
  return roundQty(byKey.get(reservationKey({ productId, variantId, warehouseId })) || 0);
}
