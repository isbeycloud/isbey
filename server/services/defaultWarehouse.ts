import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { hardenFileAccess } from './fileAccessControl';
import type { DatabaseState, Tenant } from '../db/schema';
import { isOwnedBy, ownedFields } from '../security/tenantOwnership';

/** Idempotent; keeps all warehouse ids and all stock/product references intact. */
export function ensureCentralWarehouse(state: DatabaseState, tenant: Pick<Tenant, 'id' | 'name' | 'address'>) {
  state.warehouses ||= [];
  const own = state.warehouses.filter(w => isOwnedBy(w, tenant.id));
  let center = own.find(w => w.name.trim().toLocaleLowerCase('tr-TR') === 'merkez depo' && w.status !== 'PASSIVE');
  if (!center) center = own.find(w => w.status !== 'PASSIVE' && (w.id === `wh-${tenant.id}-default` ||
    (w.code === 'DEP-01' && [tenant.name + ' Ana Merkez Depo', tenant.name + ' Ana Depo', tenant.name + ' Merkez Depo'].includes(w.name))));
  if (!center) {
    const base = `wh-${tenant.id}-default`;
    let id = base, suffix = 1;
    while (state.warehouses.some(w => w.id === id)) id = `${base}-${suffix++}`;
    let code = 'DEP-01', n = 1;
    while (own.some(w => w.code === code)) code = `DEP-${String(++n).padStart(2, '0')}`;
    center = { id, ...ownedFields(tenant.id), name: 'Merkez Depo', code, isDefault: true, status: 'ACTIVE', address: tenant.address || '' };
    state.warehouses.push(center);
  }
  center.name = 'Merkez Depo';
  center.isDefault = true;
  for (const row of own) if (row.id !== center.id) row.isDefault = false;
  return center;
}

export function ensureAllCentralWarehouses(state: DatabaseState) {
  for (const tenant of state.tenants || []) if (!tenant.isArchived) ensureCentralWarehouse(state, tenant);
}

/** Back up the on-disk database once, only when a real warehouse change is made. */
export function backfillCentralWarehouses(state: DatabaseState, databasePath: string) {
  const before=JSON.stringify(state.warehouses);
  ensureAllCentralWarehouses(state);
  if(before===JSON.stringify(state.warehouses) || !fs.existsSync(databasePath))return;
  const directory=path.join(path.dirname(databasePath),'backups','warehouse-defaults');
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const backup=path.join(directory,`${Date.now()}-${randomUUID()}.json`);
  fs.copyFileSync(databasePath,backup,fs.constants.COPYFILE_EXCL);
  hardenFileAccess(backup);
}
