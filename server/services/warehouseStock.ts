import { randomUUID } from 'node:crypto';
import type { DatabaseState, Product } from '../db/schema';
import { assertOwnedWarehouse, filterOwned, isOwnedBy, stockMovementOwnedFields } from '../security/tenantOwnership';
import { allowedWarehouseIds } from '../security/warehouseAccess';

const signedQuantity = (movement: DatabaseState['stockMovements'][number]) =>
  (movement.direction === 'IN' ? 1 : -1) * movement.quantity;

export function hasStockOutsideScope(db: DatabaseState, tenantId: string, productId: string) {
  const allowed = allowedWarehouseIds(tenantId);
  return allowed !== null && (db.stockMovements || []).some(m =>
    m.productId === productId && isOwnedBy(m, tenantId) && !allowed.includes(m.warehouseId));
}

export function selectStockVariant(product: Product, variantId: unknown) {
  if (!product.variants?.length && !variantId) return undefined;
  const variant = product.variants?.find(v => v.id === variantId && v.active !== false);
  if (!variant) throw new Error('Stok işlemi için geçerli bir varyant seçin.');
  return variant;
}

export function stockAtWarehouse(db: DatabaseState, tenantId: string, product: Product, warehouseId: string, variantId?: string) {
  const rows = (db.stockMovements || []).filter(m => m.productId === product.id && isOwnedBy(m, tenantId));
  if (!rows.length && product.warehouseId === warehouseId) {
    return variantId ? product.variants?.find(v => v.id === variantId)?.currentStock || 0 : product.currentStock || 0;
  }
  return rows.filter(m => m.warehouseId === warehouseId && (!variantId || m.variantId === variantId))
    .reduce((sum, m) => sum + signedQuantity(m), 0);
}

// Cards with a pre-ledger balance need an opening movement before their first ledger write.
export function preserveOpeningStock(db: DatabaseState, tenantId: string, product: Product, userId: string, assignedWarehouseId = product.warehouseId) {
  if ((!product.currentStock && !product.variants?.some(v => v.currentStock))
    || db.stockMovements.some(m => m.productId === product.id && isOwnedBy(m, tenantId))) return;
  const warehouse = assertOwnedWarehouse(db.warehouses, assignedWarehouseId, tenantId);
  const entries = product.variants?.length ? product.variants : [{ id: undefined, name: undefined, currentStock: product.currentStock }];
  const now = new Date().toISOString();
  for (const entry of entries) {
    if (!entry.currentStock) continue;
    const quantity = Math.abs(entry.currentStock);
    db.stockMovements.push({
      id: randomUUID(), ...stockMovementOwnedFields(tenantId, warehouse), productId: product.id,
      productCode: product.code, productName: product.name, variantId: entry.id, variantName: entry.name,
      documentNo: `ACILIS-${product.code}`, documentType: 'OPENING', movementType: 'OPENING',
      direction: entry.currentStock > 0 ? 'IN' : 'OUT', quantity, unitPrice: product.purchasePrice,
      totalAmount: quantity * product.purchasePrice, date: now.slice(0, 10), userId, createdAt: now,
    });
  }
}

export function productsInWarehouses(db: DatabaseState, tenantId: string, selection?: string | string[]) {
  const products = filterOwned(db.products, tenantId);
  const allowed = allowedWarehouseIds(tenantId);
  if (allowed === null && !selection) return products;
  const selected = Array.isArray(selection) ? new Set(selection) : selection ? new Set([selection]) : undefined;
  const names = new Map(filterOwned(db.warehouses, tenantId).filter(w =>
    (!selected || selected.has(w.id)) && (allowed === null || allowed.includes(w.id))).map(w => [w.id, w.name]));
  const stocked = new Map<string, { quantity: number; variants: Map<string, number> }>();
  const hasLedger = new Set<string>();
  const outsideScope = new Set<string>();
  for (const movement of db.stockMovements || []) {
    if (!isOwnedBy(movement, tenantId)) continue;
    hasLedger.add(movement.productId);
    if (allowed !== null && !allowed.includes(movement.warehouseId)) outsideScope.add(movement.productId);
    if (!names.has(movement.warehouseId)) continue;
    const stock = stocked.get(movement.productId) || { quantity: 0, variants: new Map<string, number>() };
    const quantity = signedQuantity(movement);
    stock.quantity += quantity;
    if (movement.variantId) stock.variants.set(movement.variantId, (stock.variants.get(movement.variantId) || 0) + quantity);
    stocked.set(movement.productId, stock);
  }
  return products.flatMap(product => {
    const homeVisible = names.has(product.warehouseId || '');
    const stock = stocked.get(product.id);
    if (!homeVisible && !stock) return [];
    const hasMovements = hasLedger.has(product.id);
    const currentStock = hasMovements ? stock?.quantity ?? 0 : product.currentStock;
    return [{ ...product, warehouseId: homeVisible ? product.warehouseId : undefined,
      warehouseName: homeVisible ? names.get(product.warehouseId!) : undefined,
      partialVariantStock: !!product.variants?.length && outsideScope.has(product.id),
      currentStock,
      ...(product.stock !== undefined ? { stock: currentStock } : {}),
      variants: product.variants?.map(v => ({ ...v, currentStock: hasMovements ? stock?.variants.get(v.id) ?? 0 : v.currentStock })),
    }];
  });
}
