import { monitorEventLoopDelay } from 'node:perf_hooks';
import { storage } from '../db/storage';
import { companyIdentity, canEnterCompany, isPlatformUser } from '../security/memberships';
import { subscriptionState } from '../security/erpSubscription';
import { userAccounts } from './userAccounts';
import { menuAllowsPath } from '../../src/data/erpMenus';
import { serviceAllowsPath } from '../../src/data/serviceAccess';
import { claimItem, getTransferQueue, TransferQueueError } from './transferQueue';
import { transferIncomingItem } from './invoiceTransferOperations';
import { prepareOutgoingTransfer, transferOutgoingItem } from './outgoingTransferOperations';
import { OutgoingImportError } from './outgoingInvoiceImport';
import { warehouseContext } from '../security/warehouseAccess';
import type { TransferJob } from '../../src/types/transferJob';

type Identity = Pick<ReturnType<typeof companyIdentity>, 'allowedMenuIds' | 'serviceMenuIds' | 'permissionCodes'>;
function allowed(user: Identity, permission: string, path: string) {
  return menuAllowsPath(user.allowedMenuIds, path) && serviceAllowsPath(user.serviceMenuIds, path)
    && user.permissionCodes.some(code => code === '*' || code === permission || code === permission.split('.')[0] + '.*');
}
export function canQueueTransfer(user: Identity, direction: TransferJob['direction']) {
  const path = direction === 'incoming' ? '/api/v1/e-documents/incoming/bulk-transfer' : '/api/e-services/invoice-history/bulk-import';
  return allowed(user, 'einvoice.view', path) && (direction === 'incoming' || allowed(user, 'einvoice.view', '/api/e-services/invoice-history'))
    && allowed(user, 'invoices.create', '/api/v1/invoices');
}

function currentIdentity(tenantId: string, actor: string, direction: TransferJob['direction']) {
  const db = storage.getState();
  const user = userAccounts.effectiveUsers().find(row => row.id === actor);
  const tenant = db.tenants.find(row => row.id === tenantId);
  if (!user || !tenant || !canEnterCompany(db, user, tenantId)
    || (!isPlatformUser(user) && subscriptionState(tenant) !== 'ACTIVE')) {
    throw new TransferQueueError(403, 'Firma üyeliği veya aboneliği değişti. Belge işlenmedi.');
  }
  const identity = companyIdentity(db, user, tenantId);
  if (!canQueueTransfer(identity, direction)) throw new TransferQueueError(403, 'Aktarım yetkisi değişti. Belge işlenmedi.');
  return identity;
}

let running = false;
let lag = 0;
let deferUntil = 0;
let lastWorkerError = 0;
let started = false;
let providerWindow: { key: string; until: number; data: Awaited<ReturnType<typeof prepareOutgoingTransfer>> } | undefined;
export function transferQueueHealth() {
  return { delayed: Date.now() < deferUntil, eventLoopMs: lag, workerError: Date.now() - lastWorkerError < 30000 };
}

async function processNext() {
  const queue = getTransferQueue();
  const claim = queue.claim();
  if (!claim) return;
  const item = claimItem(claim);
  const verify = () => {
    if (!queue.heartbeat(claim)) throw new TransferQueueError(409, 'İş başka bir sunucu oturumunda devam ediyor.');
    currentIdentity(claim.tenant, claim.actor, claim.direction);
  };
  const heartbeat = setInterval(() => {
    try { queue.heartbeat(claim); } catch { lastWorkerError = Date.now(); }
  }, 15000);
  try {
    const user = currentIdentity(claim.tenant, claim.actor, claim.direction);
    const actor = { id: claim.actor, name: claim.name };
    if ('revision' in item) {
      const result = await warehouseContext.run({ tenantId: claim.tenant, userId: actor.id,
        platform: user.roleSlugs.includes('platform_admin'), ids: user.allowedWarehouseIds },
      () => transferIncomingItem(claim.tenant, actor, item, {
        supplier: allowed(user, 'customers.create', '/api/v1/customers'),
        product: allowed(user, 'products.create', '/api/v1/products'),
      }, verify));
      queue.finish(claim, result);
    } else {
      const key = JSON.stringify([claim.id, item.startDate, item.endDate]);
      if (providerWindow?.key !== key || providerWindow.until < Date.now()) {
        const data = await prepareOutgoingTransfer(claim.tenant, item.startDate, item.endDate);
        providerWindow = { key, until: Date.now() + 30000, data };
      }
      queue.finish(claim, await transferOutgoingItem(claim.tenant, actor, item.id, providerWindow.data, verify));
    }
  } catch (error) {
    const expected = error instanceof OutgoingImportError || error instanceof TransferQueueError
      || (error instanceof Error && 'code' in error && error.code === 'WAREHOUSE_ACCESS_DENIED');
    if (!expected) providerWindow = undefined;
    queue.finish(claim, { id: item.id, outcome: 'review', message: expected ? error.message
      : 'Otomatik denemeler tamamlanamadı. Belgeyi yeniden önizleyip kontrol edin.' }, !expected);
  } finally { clearInterval(heartbeat); }
}

export function startTransferWorker() {
  if (started) return;
  started = true;
  const delay = monitorEventLoopDelay({ resolution: 25 });
  delay.enable();
  setInterval(() => {
    lag = Math.round(delay.percentile(95) / 1e6);
    const peak = delay.max / 1e6;
    delay.reset();
    if (lag > 150 || peak > 500) deferUntil = Date.now() + 2500;
    if (running || Date.now() < deferUntil) return;
    running = true;
    void processNext().catch(error => {
      lastWorkerError = Date.now();
      console.error('[TRANSFER_QUEUE] Kuyruk turu tamamlanamadı:', error instanceof Error ? error.name : 'Error');
    }).finally(() => { running = false; });
  }, 1000).unref();
}
