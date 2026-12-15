/** Input must already be scoped to the current user's accessible warehouses. */
export function defaultWarehouseId(warehouses: readonly { id: string; isDefault?: boolean; status?: string }[], preferred?: string): string {
  const available = warehouses.filter(row => row.status !== 'PASSIVE');
  return available.find(row => row.id === preferred)?.id
    || available.find(row => row.isDefault)?.id
    || (available.length === 1 ? available[0].id : '');
}
