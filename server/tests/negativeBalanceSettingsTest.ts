import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Router } from 'express';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'negativeBalanceSettingsTest.ts.json') {
  throw new Error('Bu test izole bir veritabanı gerektirir.');
}
process.env.ISBEY_DATA_DIR = path.dirname(process.env.DATABASE_PATH!);
const { initialDatabaseState } = await import('../db/seed');
const fixture = structuredClone(initialDatabaseState);
const tenantA = 'negative-balance-a';
const tenantB = 'negative-balance-b';
fixture.tenants = [tenantA, tenantB].map(id => ({ ...fixture.tenants[0], id, status: 'ACTIVE' }));
fixture.cashRegisters = [tenantA, tenantB].map(tenantId => ({ ...fixture.cashRegisters[0], id: `cash-${tenantId}`, tenantId, balance: 20, openingBalance: 20 }));
fixture.bankAccounts = [tenantA, tenantB].map(tenantId => ({ ...fixture.bankAccounts[0], id: `bank-${tenantId}`, tenantId, balance: 0, openingBalance: 0 }));
fixture.cashTransactions = [];
fixture.bankTransactions = [];
fixture.employees = [{ ...fixture.employees[0], tenantId: tenantA }];
fixture.employeeTransactions = [];
fs.writeFileSync(process.env.DATABASE_PATH!, JSON.stringify(fixture));

const { storage } = await import('../db/storage');
const { tenantContext } = await import('../db/tenantConfiguration');
const { settingsRouter } = await import('../routes/settings');
const { banksRouter } = await import('../routes/banks');
const { cashRouter } = await import('../routes/cash');
const { employeesRouter } = await import('../routes/employees');

async function call(router: Router, routePath: string, method: 'get' | 'post' | 'put', tenantId: string, body?: unknown, key?: string, role = 'COMPANY_ADMIN') {
  const layer = router.stack.find(({ route }) => route?.path === routePath && route.methods[method]);
  assert.ok(layer?.route);
  const req = { body, params: { id: fixture.employees[0].id }, tenantId,
    ip: '127.0.0.1', user: { id: 'finance-test', username: 'finance-test', role },
    userPermissions: role === 'COMPANY_ADMIN' || role === 'SUPER_ADMIN' ? ['*'] : [],
    userRole: role === 'SUPER_ADMIN' ? 'platform_admin' : role === 'COMPANY_ADMIN' ? 'company_admin' : '', get: () => key };
  const res = {
    statusCode: 200,
    data: undefined as any,
    status(code: number) { this.statusCode = code; return this; },
    json(data: unknown) { this.data = data; return this; },
  };
  await tenantContext.run(tenantId, async () => {
    const stack = layer.route.stack;
    let pending: Promise<unknown>;
    const execute = (index: number) => stack[index].handle(req, res, () => { pending = execute(index + 1); });
    await execute(0);
    await pending;
  });
  return res;
}

const cash = (tenantId: string, amount: number, type = 'PAYMENT', key?: string) => call(cashRouter, '/transaction', 'post', tenantId, {
  cashRegisterId: `cash-${tenantId}`, type, amount,
}, key);
const bank = (tenantId: string, amount: number) => call(banksRouter, '/transaction', 'post', tenantId, {
  bankAccountId: `bank-${tenantId}`, type: 'HAVALE_EFT_OUT', amount,
});
const getSettings = (tenant: string) => call(settingsRouter, '/', 'get', tenant);
const updateSettings = (tenant: string, body: unknown, role?: string) => call(settingsRouter, '/system', 'put', tenant, body, undefined, role);
const balance = (kind: 'cash' | 'bank', tenant: string) => {
  const db = storage.getState();
  const accounts = kind === 'cash' ? db.cashRegisters : db.bankAccounts;
  return accounts.find(row => row.id === `${kind}-${tenant}`)?.balance;
};

const key = randomUUID();
assert.equal((await cash(tenantA, 70, 'PAYMENT', key)).statusCode, 400);
assert.equal((await bank(tenantA, 40)).statusCode, 400);
assert.equal((await updateSettings(tenantA, { allowNegativeCashBalance: 'true' })).statusCode, 400);
assert.equal((await updateSettings(tenantA, { allowNegativeCashBalance: true }, 'SATIS')).statusCode, 403);
assert.equal((await updateSettings(tenantA, { allowNegativeCashBalance: true })).statusCode, 200);
assert.equal((await getSettings(tenantA)).data.settings.allowNegativeCashBalance, true);
assert.notEqual((await getSettings(tenantB)).data.settings.allowNegativeCashBalance, true);

assert.equal((await cash(tenantA, 70, 'PAYMENT', key)).statusCode, 200);
assert.equal(balance('cash', tenantA), -50);
assert.equal((await cash(tenantB, 70)).statusCode, 400);
assert.equal(balance('cash', tenantB), 20);
assert.equal((await bank(tenantA, 40)).statusCode, 400);

assert.equal((await updateSettings(tenantA, { allowNegativeBankBalance: true })).statusCode, 200);
assert.equal((await bank(tenantA, 40)).statusCode, 200);
assert.equal(balance('bank', tenantA), -40);
assert.equal((await bank(tenantB, 40)).statusCode, 400);

const accounts = { cashRegisterId: `cash-${tenantA}`, bankAccountId: `bank-${tenantA}` };
assert.equal((await call(cashRouter, '/transfer-to-bank', 'post', tenantA, { ...accounts, amount: 10 })).statusCode, 200);
assert.equal(balance('cash', tenantA), -60);
assert.equal(balance('bank', tenantA), -30);
assert.equal((await call(banksRouter, '/transfer-to-cash', 'post', tenantA, { ...accounts, amount: 5 })).statusCode, 200);
assert.equal(balance('cash', tenantA), -55);
assert.equal(balance('bank', tenantA), -35);
assert.equal((await call(employeesRouter, '/:id/pay', 'post', tenantB, { cashRegisterId: `cash-${tenantB}`, type: 'SALARY', amount: 10 })).statusCode, 400);
assert.equal(balance('cash', tenantB), 20);
assert.equal((await call(employeesRouter, '/:id/pay', 'post', tenantA, { cashRegisterId: accounts.cashRegisterId, type: 'SALARY', amount: 10 })).statusCode, 200);
assert.equal(balance('cash', tenantA), -65);

assert.equal((await updateSettings(tenantA, { allowNegativeCashBalance: false })).statusCode, 200);
assert.equal((await cash(tenantA, 70, 'PAYMENT', key)).statusCode, 200, 'Kaydedilmiş işlem tekrar yazılmaz.');
assert.equal(balance('cash', tenantA), -65);
assert.equal((await cash(tenantA, 1)).statusCode, 400);
assert.equal((await cash(tenantA, 5, 'INCOME')).statusCode, 200);
assert.equal(balance('cash', tenantA), -60);

const persisted = JSON.parse(fs.readFileSync(process.env.DATABASE_PATH!, 'utf8'));
assert.equal(persisted.tenantConfigurations[tenantA].settings.allowNegativeCashBalance, false);
assert.equal(persisted.tenantConfigurations[tenantA].settings.allowNegativeBankBalance, true);
assert.equal(persisted.cashRegisters.find(row => row.id === accounts.cashRegisterId).balance, -60);
assert.equal(persisted.bankAccounts.find(row => row.id === accounts.bankAccountId).balance, -35);
console.log('Eksi bakiye tercihleri: PASS (firma izolasyonu, kasa/banka ödemesi, virman, personel, açılış, tekrar ve kalıcılık).');
