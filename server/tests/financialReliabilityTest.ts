import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const folder = mkdtempSync(join(tmpdir(), 'isbey-finance-reliability-'));
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.DATABASE_PATH = join(folder, 'database.json');
const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { cashRouter } = await import('../routes/cash');
const { banksRouter } = await import('../routes/banks');
const { invoicesRouter } = await import('../routes/invoices');
const { dashboardRouter } = await import('../routes/dashboard');
const { financialOperationStatusRouter } = await import('../routes/financialOperationStatus');

storage.update(db => {
  db.tenants.push({ ...db.tenants[0], id: 'financial-other-tenant', status: 'ACTIVE' });
  db.customers[0].tenantId = 'tnt-isbey';
});
const tenant = 'tnt-isbey';
const admin = storage.getState().users.find(user => user.role === 'SUPER_ADMIN')!;
const token = generateToken(admin, tenant);
const other = generateToken(admin, 'financial-other-tenant');
const customer = storage.getState().customers[0];
const app = express();
app.use(express.json());
app.use('/api/cash', cashRouter);
app.use('/api/banks', banksRouter);
app.use('/api/invoices', invoicesRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/financial-operation-status', financialOperationStatusRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
async function call(path: string, expected: number, body?: object, key?: string, auth = token) {
  const response = await fetch(origin + path, { headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json',
    ...(key && { 'Idempotency-Key': key }) }, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body) });
  const result = await response.json();
  assert.equal(response.status, expected, JSON.stringify(result));
  return result;
}
try {
  await storage.runTransaction(() => undefined);
  const dashboard = await call('/dashboard/summary', 200);
  const cashCount = storage.getState().cashTransactions.length;
  const bankCount = storage.getState().bankTransactions.length;
  const invoiceCount = storage.getState().invoices.length;
  const operations = [
    { path: '/cash/transaction', kind: 'cash', field: 'transaction', body: { cashRegisterId: 'cash-1', customerId: customer.id, amount: 17, type: 'COLLECTION', description: 'Test kasa' } },
    { path: '/banks/transaction', kind: 'bank', field: 'transaction', body: { bankAccountId: 'bnk-1', customerId: customer.id, amount: 19, type: 'HAVALE_EFT_IN', description: 'Test banka' } },
    { path: '/invoices', kind: 'invoice', field: 'invoice', body: { customerId: customer.id, type: 'PURCHASE', paymentType: 'OPEN_ACCOUNT', warehouseId: 'wh-1', items: [{ productId: 'prd-1', quantity: 1, unitPrice: 19, vatRate: 20 }] } },
  ];
  for (const op of operations) {
    const key = randomUUID();
    const [first, second] = await Promise.all([call(op.path, 200, op.body, key), call(op.path, 200, op.body, key)]);
    assert.equal(first[op.field].id, second[op.field].id);
    const status = await call(`/financial-operation-status/${key}`, 200);
    assert.equal(status.kind, op.kind);
    assert.equal(status.resource.id, first[op.field].id);
    await call(`/financial-operation-status/${key}`, 404, undefined, undefined, other);
    await call(op.path, 409, { ...op.body, amount: 99 }, key);
  }
  assert.equal(storage.getState().cashTransactions.length, cashCount + 1);
  assert.equal(storage.getState().bankTransactions.length, bankCount + 1);
  assert.equal(storage.getState().invoices.length, invoiceCount + 1);
  assert.equal(Object.keys(JSON.parse(readFileSync(process.env.DATABASE_PATH!, 'utf-8')).financialWriteReceipts).length, 3);
  const after = await call('/dashboard/summary', 200);
  assert.notEqual(after.data.kpis.totalCash, dashboard.data.kpis.totalCash);
  const accounts = await call('/cash', 200);
  assert.equal(after.data.kpis.totalCash, accounts.cashRegisters.reduce((sum, row) => sum + row.balance, 0));
  const cashPage = await call('/cash/transactions?page=1&limit=1&search=Test%20kasa', 200);
  assert.equal(cashPage.pagination.total, 1);
  assert.equal(cashPage.totals.amount, 17);
  assert.equal((await call('/banks/transactions?page=1&limit=1', 200)).transactions.length, 1);
  const full = structuredClone(JSON.parse(readFileSync(process.env.DATABASE_PATH!, 'utf-8')));
  storage.recalculateBalances(full);
  const current = storage.getState();
  assert.deepEqual(full.customers.map(row => row.balance), current.customers.map(row => row.balance));
  assert.deepEqual(full.products.map(row => row.currentStock), current.products.map(row => row.currentStock));
  assert.deepEqual(full.cashRegisters.map(row => row.balance), current.cashRegisters.map(row => row.balance));
  assert.deepEqual(full.bankAccounts.map(row => row.balance), current.bankAccounts.map(row => row.balance));
  console.log('Finance reliability: concurrent retries, durable receipts, tenant isolation, pagination, dashboard and full balance reconciliation passed.');
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  rmSync(folder, { recursive: true, force: true });
}
