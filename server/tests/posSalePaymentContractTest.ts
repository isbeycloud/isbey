import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import { cashDifferenceMinor } from '../../src/utils/cashChange';

process.env.NODE_ENV = 'test';
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-pos-sale-'));
Object.assign(process.env, {
  DATABASE_PATH: path.join(directory, 'database.json'), ISBEY_DATA_DIR: directory,
  DOTENV_CONFIG_PATH: path.join(directory, 'no-env'), JWT_SECRET: randomBytes(48).toString('hex'),
});

const { initialDatabaseState } = await import('../db/seed');
const fixture = structuredClone(initialDatabaseState);
const tenantId = fixture.tenants[0].id;
const user = fixture.users.find(row => row.role === 'SUPER_ADMIN')!;
const otherTenant = 'pos-other-tenant';
fixture.tenants.push({ ...fixture.tenants[0], id: otherTenant });
const warehouse = { ...fixture.warehouses[0], id: 'pos-warehouse', tenantId };
fixture.warehouses = [warehouse];
const customer = { ...fixture.customers[0], id: 'pos-customer', tenantId, type: 'CUSTOMER' as const, active: true };
fixture.customers = [customer];
fixture.products = ['KGM', 'MTR', 'C62'].map((unit, index) => ({
  ...fixture.products[0], id: 'pos-' + unit, tenantId, unit, variants: [], warehouseId: warehouse.id,
  currentStock: 10, openingStock: 10, salePrice: index ? 40 : 100,
}));
fixture.invoices = [];
fixture.cashTransactions = [];
fixture.bankTransactions = [];
fixture.currentTransactions = [];
fixture.stockMovements = [];
fixture.cashRegisters = [{ id: 'pos-cash', tenantId, name: 'Test kasa', code: 'TEST', isDefault: true, balance: 0, currency: '₺', active: true }];
fixture.bankAccounts = ['linked-bank', 'eft-bank', 'foreign-bank'].map(id => ({
  id, tenantId: id === 'foreign-bank' ? otherTenant : tenantId,
  bankName: id, accountName: id, accountNo: '', branchName: '', iban: '', currency: id === 'linked-bank' ? 'TL' : 'TRY', active: true,
  balance: 0, isDefault: id === 'linked-bank',
}));
fs.writeFileSync(process.env.DATABASE_PATH!, JSON.stringify(fixture));
const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { banksRouter } = await import('../routes/banks');
const { financialOperationStatusRouter } = await import('../routes/financialOperationStatus');
const { default: posRouter } = await import('../routes/v1/pos');
await storage.runTransaction(() => {});
const token = generateToken(user, tenantId);
const app = express();
app.use(express.json());
app.use('/api/v1/pos', posRouter);
app.use('/api/banks', banksRouter);
app.use('/api/financial-operation-status', financialOperationStatusRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}/api`;
const call = async (route: string, expected: number, body?: unknown, key?: string) => {
  const response = await fetch(base + route, { method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await response.json();
  assert.equal(response.status, expected, JSON.stringify(json));
  return json;
};

try {
  const catalog = await call('/v1/pos/catalog', 200);
  assert.deepEqual(catalog.products.map(item => item.unit), ['KGM', 'MTR', 'C62']);
  await call('/v1/pos/payment-accounts', 400, { name: 'Yabancı POS', bankAccountId: 'foreign-bank' });
  const { account } = await call('/v1/pos/payment-accounts', 201, { name: 'Mağaza POS', bankAccountId: 'linked-bank' });
  const accounts = await call('/v1/pos/payment-accounts', 200);
  assert.deepEqual(accounts.posAccounts, [account]);
  assert.ok(accounts.cashRegisters.some(cash => cash.id === 'pos-cash'));
  assert.ok(!accounts.bankAccounts.some(bank => bank.id === 'foreign-bank'));
  const sale = { type: 'RETAIL_POS', customerId: customer.id, warehouseId: warehouse.id, items: [
    { productId: 'pos-KGM', quantity: 0.25, unitPrice: 100, vatIncluded: true },
    { productId: 'pos-MTR', quantity: 0.75, unitPrice: 40, vatIncluded: true },
  ] };
  await call('/v1/pos/sales', 400, { ...sale, paymentType: 'CASH', cashRegisterId: 'pos-cash', tenderedAmount: 54.99 });
  await call('/v1/pos/sales', 400, { ...sale, paymentType: 'BANK_TRANSFER', bankAccountId: 'foreign-bank' });
  await call('/v1/pos/sales', 400, { ...sale, paymentType: 'CREDIT_CARD', posAccountId: 'unknown' });
  assert.equal(storage.getState().invoices.length, 0);
  const cash = await call('/v1/pos/sales', 200, { ...sale, paymentType: 'CASH', cashRegisterId: 'pos-cash', tenderedAmount: 60 });
  assert.equal(cash.invoice.paidAmount, 55);
  assert.equal(cashDifferenceMinor(55, 60), 500);
  assert.equal(cashDifferenceMinor(55, 54.99), -1);
  const receiptKey = randomUUID();
  const card = { ...sale, paymentType: 'CREDIT_CARD', posAccountId: account.id, paidAmount: 0.01 };
  const pos = await call('/v1/pos/sales', 200, card, receiptKey);
  assert.equal(pos.invoice.paidAmount, 55);
  assert.equal(pos.invoice.posAccountId, account.id);
  assert.equal((await call('/v1/pos/sales', 200, card, receiptKey)).invoice.id, pos.invoice.id);
  assert.equal((await call('/financial-operation-status/' + receiptKey, 200)).resource.id, pos.invoice.id);
  await call('/v1/pos/sales', 200, { ...sale, paymentType: 'BANK_TRANSFER', bankAccountId: 'eft-bank' });
  const state = storage.getState();
  assert.equal(state.invoices.length, 3);
  assert.deepEqual(state.cashTransactions.map(row => [row.cashRegisterId, row.amount]), [['pos-cash', 55]]);
  assert.deepEqual(state.bankTransactions.map(row => [row.bankAccountId, row.type, row.amount, row.posAccountId]),
    [['linked-bank', 'POS_COLLECTION', 55, account.id], ['eft-bank', 'HAVALE_EFT_IN', 55, undefined]]);
  const posLedger = await call(`/banks/transactions?posAccountId=${account.id}&page=1&limit=25`, 200);
  assert.deepEqual(posLedger.transactions.map(row => row.id), [state.bankTransactions.find(row => row.posAccountId === account.id)!.id]);
  assert.equal(posLedger.totals.amount, 55);
  const unknownPosLedger = await call('/banks/transactions?posAccountId=unknown', 200);
  assert.deepEqual(unknownPosLedger.transactions, []);
  assert.deepEqual(state.products.map(row => row.currentStock), [9.25, 7.75, 10]);

  const splitItem = { productId: 'pos-C62', quantity: 0.5, vatIncluded: true };
  const openSale = { ...sale, paymentType: 'OPEN_ACCOUNT' };
  await call('/v1/pos/sales', 400, { ...openSale, items: [{ ...splitItem, quantity: 0.0001, unitPrice: 45 }] });
  for (const invalidPrice of ['', 'abc', null, -1]) {
    await call('/v1/pos/sales', 400, { ...openSale, items: [{ ...splitItem, unitPrice: invalidPrice }] });
  }
  await call('/v1/pos/sales', 400, { ...openSale, items: [{ ...splitItem, unitPrice: 0 }] });
  assert.equal(storage.getState().invoices.length, 3);
  assert.equal(storage.getState().products.find(row => row.id === splitItem.productId)?.currentStock, 10);

  const editedSale = await call('/v1/pos/sales', 200, { ...openSale, items: [
    { ...splitItem, unitPrice: '45,50' },
    { ...sale.items[1], quantity: 0.125, unitPrice: 0 },
  ] });
  assert.equal(editedSale.invoice.grandTotal, 22.75);
  assert.deepEqual(editedSale.invoice.items.map(item => [item.quantity, item.unitPrice]), [[0.5, 45.5], [0.125, 0]]);
  const saved = storage.getState();
  assert.equal(saved.products.find(row => row.id === splitItem.productId)?.currentStock, 9.5);
  assert.equal(saved.stockMovements.find(row => row.documentNo === editedSale.invoice.invoiceNo && row.productId === splitItem.productId)?.quantity, 0.5);
  assert.equal(saved.products.find(row => row.id === splitItem.productId)?.salePrice, 40);
  storage.update(db => { db.bankAccounts.forEach(bank => { if (bank.tenantId === tenantId) bank.active = false; }); });
  const newPos = await call('/v1/pos/payment-accounts', 201, { name: 'Yeni Şube POS', bankName: 'Yeni TL Hesabı' });
  assert.equal(newPos.account.bankAccountId, newPos.bank.id);
  assert.deepEqual((await call('/v1/pos/payment-accounts', 200)).bankAccounts, [newPos.bank]);
  console.info('Hızlı satış: gram/cm, nakit/POS/EFT, para üstü, firma ayrımı ve mükerrer kayıt kontrolü PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
