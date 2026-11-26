import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseState, TenantUser } from '../db/schema';

type WarehouseActor = {
  tenantId: string;
  userId: string;
  platform: boolean;
  ids: string[] | null;
};

export const warehouseContext = new AsyncLocalStorage<WarehouseActor>();

export function allowedWarehouseIds(tenantId: string): string[] | null {
  const actor = warehouseContext.getStore();
  return actor?.tenantId === tenantId ? actor.ids : null;
}

export function inWarehouseScope(tenantId: string, warehouseId: string | undefined) {
  const ids = allowedWarehouseIds(tenantId);
  return ids === null || (!!warehouseId && ids.includes(warehouseId));
}

export function currentWarehouseIds(membership?: TenantUser): string[] | null {
  return membership?.status === 'active' && !membership.deletedAt ? membership.allowedWarehouseIds ?? null : [];
}

// Check changed records against the membership at commit, including reversed or removed movements.
export function verifyWarehouseChanges(before: DatabaseState, after: DatabaseState) {
  const actor = warehouseContext.getStore();
  if (!actor || actor.platform) return;
  const membership = before.tenantUsers?.find(m => m.tenantId === actor.tenantId && m.userId === actor.userId);
  const ids = currentWarehouseIds(membership);
  if (ids === null) return;
  const allowed = new Set(ids);
  const denied = () => Object.assign(new Error('Bu depoda işlem yapma yetkiniz yok.'), { code: 'WAREHOUSE_ACCESS_DENIED', statusCode: 403 });
  const check = (oldRows: { id: string; warehouseId?: string }[], newRows: { id: string; warehouseId?: string }[]) => {
    const locked = (rows: typeof oldRows) => rows.filter(row => !allowed.has(row.warehouseId ?? ''));
    if (JSON.stringify(locked(oldRows)) !== JSON.stringify(locked(newRows))) {
      throw denied();
    }
  };
  check(before.stockMovements || [], after.stockMovements || []);
  check(before.stockCounts || [], after.stockCounts || []);
  const cardWarehouses = new Map(before.products.map(p => [p.id, p.warehouseId]));
  for (const { id, warehouseId } of after.products) {
    const previous = cardWarehouses.get(id);
    if (cardWarehouses.has(id) && previous === warehouseId) continue;
    if (!allowed.has(warehouseId ?? '') || (previous && !allowed.has(previous))) throw denied();
  }
}
