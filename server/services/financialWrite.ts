import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { storage } from '../db/storage';
import type { DatabaseState, Invoice, CashTransaction, BankTransaction, CurrentTransaction } from '../db/schema';
import { menuAllowsPath } from '../../src/data/erpMenus';
import { serviceAllowsPath } from '../../src/data/serviceAccess';

type Records = { invoice: Invoice; cash: CashTransaction; bank: BankTransaction; 'customer-voucher': CurrentTransaction };
export type FinancialWriteKind = keyof Records;
const paths = { invoice: '/api/invoices', cash: '/api/cash/transaction', bank: '/api/banks/transaction', 'customer-voucher': '/api/customers/vouchers' };
const keyPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export interface FinancialWriteReceipt {
  kind: FinancialWriteKind;
  resourceId: string;
  digest: string;
  committedAt: string;
}

class FinancialWriteError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message); }
}

function scopedKey(req: Request, key: unknown) {
  if (typeof key !== 'string' || !keyPattern.test(key)) throw new FinancialWriteError(400, 'INVALID_RETRY_KEY', 'Geçerli bir işlem anahtarı gerekli.');
  return createHash('sha256').update(JSON.stringify([req.tenantId, req.user.id, key.toLowerCase()])).digest('hex');
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, entry]) => [key, canonical(entry)]));
  }
  return value;
}

function getResource<K extends FinancialWriteKind>(db: DatabaseState, receipt: FinancialWriteReceipt): Records[K] {
  const rows = { invoice: db.invoices, cash: db.cashTransactions, bank: db.bankTransactions, 'customer-voucher': db.currentTransactions }[receipt.kind];
  const row = rows.find(record => record.id === receipt.resourceId);
  if (!row) throw new FinancialWriteError(410, 'ALREADY_COMMITTED', 'İşlem daha önce kaydedilmiş. Kayıt şu anda görüntülenemiyor.');
  return row as Records[K];
}

export function getFinancialWrite(req: Request, key: unknown) {
  const db = storage.getState();
  const receipt = db.financialWriteReceipts?.[scopedKey(req, key)];
  const canRead = (path: string) => menuAllowsPath(req.user.allowedMenuIds, path) && serviceAllowsPath(req.user.serviceMenuIds, path);
  const retail = receipt?.kind === 'invoice' && canRead('/api/v1/pos/sales')
    && db.invoices.some(invoice => invoice.id === receipt.resourceId && invoice.type === 'RETAIL_POS');
  const cannotReadVoucher = receipt?.kind === 'customer-voucher' && req.user.role !== 'SUPER_ADMIN' && req.userRole !== 'platform_admin' &&
    !req.userPermissions?.some(code => ['*', 'customers.*', 'customers.view'].includes(code));
  if (!receipt || cannotReadVoucher || (!retail && !canRead(paths[receipt.kind]))) {
    throw new FinancialWriteError(404, 'NO_COMMITTED_WRITE', 'Bu anahtarla kaydedilmiş bir işlem bulunamadı.');
  }
  return { kind: receipt.kind, committedAt: receipt.committedAt, resource: getResource(db, receipt) };
}

export async function runFinancialWrite<K extends FinancialWriteKind>(req: Request, kind: K,
  write: (draft: DatabaseState) => Records[K] | Promise<Records[K]>): Promise<Records[K]> {
  const suppliedKey = req.get('Idempotency-Key');
  if (suppliedKey === undefined) return storage.runTransaction(write);
  const key = scopedKey(req, suppliedKey);
  const digest = createHash('sha256').update(JSON.stringify(canonical(req.body ?? {}))).digest('hex');
  const replay = (db: DatabaseState) => {
    const receipt = db.financialWriteReceipts?.[key];
    if (!receipt) return;
    if (receipt.kind !== kind || receipt.digest !== digest) {
      throw new FinancialWriteError(409, 'RETRY_PAYLOAD_CHANGED', 'Bu işlem anahtarı başka bir kayıt için kullanılmış.');
    }
    return getResource<K>(db, receipt);
  };
  const existing = replay(storage.getState());
  if (existing) return existing;
  return storage.runTransaction(async db => {
    const alreadyCommitted = replay(db);
    if (alreadyCommitted) return alreadyCommitted;
    const resource = await write(db);
    (db.financialWriteReceipts ??= {})[key] = { kind, resourceId: resource.id, digest, committedAt: new Date().toISOString() };
    return resource;
  });
}
