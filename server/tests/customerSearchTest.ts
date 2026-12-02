/** Cari aramasında null/eksik telefon regresyonu; gerçek router, izole test DB. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';
import type { Customer } from '../db/schema';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'customerSearchTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole customerSearchTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'customer-search-data');

const { storage } = await import('../db/storage');
const { customersRouter } = await import('../routes/customers');
const { financialOperationStatusRouter } = await import('../routes/financialOperationStatus');
const { v1CustomersRouter } = await import('../routes/v1/customers');
const { resolveTenant } = await import('../middleware/authGuards');
const tenantId = 'tnt-search-test';
storage.update(db => {
  db.tenants = [{ ...db.tenants[0], id: tenantId, status: 'ACTIVE', isArchived: false }];
  db.users = [{ ...db.users[0], id: 'search-admin', role: 'SUPER_ADMIN', active: true }];
  const template = db.customers[0];
  db.customers = [
    { id: 'null-phone', title: 'Alfa', code: 'CAR-001', taxNumber: '1111111111', phone: null, type: 'CUSTOMER' },
    { id: 'missing-phone', title: 'Beta', code: 'CAR-002', taxNumber: null, phone: undefined, type: 'SUPPLIER' },
    { id: 'empty-phone', title: 'Gama', code: 'CAR-003', taxNumber: '', phone: '', type: 'BOTH' },
    { id: 'with-phone', title: 'Delta', code: 'CAR-004', taxNumber: '4444444444', phone: '05551234567', type: 'CUSTOMER' },
    { id: 'other-tenant', title: 'Alfa', code: 'CAR-005', phone: null, tenantId: 'tnt-other', type: 'CUSTOMER' },
    { id: 'unowned', title: 'Alfa', code: 'CAR-006', phone: null, tenantId: undefined, type: 'CUSTOMER' },
  ].map(c => ({ ...template, tenantId, balance: 0, totalDebit: 0, totalCredit: 0, ...c })) as unknown as Customer[];
  db.invoices = [];
  db.currentTransactions = [];
});

const app = express();
app.use(express.json());
app.get('/unresolved-tenant', resolveTenant, (_req, res) => res.json({ success: true }));
app.use('/api/customers', customersRouter);
app.use('/api/v1/customers', v1CustomersRouter);
app.use('/api/financial-operation-status', financialOperationStatusRouter);
// Test hatasını HTTP yanıtına taşı; başarısız arama 500 olarak gözlemlenir.
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(500).json({ success: false, message: err.message });
});
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/customers`;
const token = jwt.sign({ userId: 'search-admin', tenantId }, process.env.JWT_SECRET, { expiresIn: '5m' });
const before = JSON.stringify(storage.getState().customers);

try {
  const cases: Array<[string, string[]]> = [
    ['?search=bulunmayan', []],
    ['?search=BETA', ['missing-phone']],
    ['?search=alfa', ['null-phone']],
    ['?search=CAR-003', ['empty-phone']],
    ['?search=1111111111', ['null-phone']],
    ['?search=1234567', ['with-phone']],
    ['?search=', ['null-phone', 'missing-phone', 'empty-phone', 'with-phone']],
    ['', ['null-phone', 'missing-phone', 'empty-phone', 'with-phone']],
    ['?type=SUPPLIER&search=car', ['missing-phone', 'empty-phone']],
  ];
  for (const [query, expected] of cases) {
    const response = await fetch(base + query, { headers: { Authorization: `Bearer ${token}` } });
    const body = await response.json();
    assert.equal(response.status, 200, `${query}: ${JSON.stringify(body)}`);
    assert.equal(body.success, true);
    assert.deepEqual(body.customers.map((c: Customer) => c.id), expected, query);
  }
  assert.equal((await fetch(base + '?search=alfa')).status, 401);
  assert.equal((await fetch(base.replace('/api/customers', '/unresolved-tenant'))).status, 403,
    'Firma seçimi yoksa global/demo tenant kullanılamaz.');
  assert.equal(JSON.stringify(storage.getState().customers), before, 'Arama cari verisini değiştirmemeli.');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  for (const id of ['other-tenant', 'unowned']) {
    assert.equal((await fetch(`${base}/${id}`, { headers })).status, 404);
    assert.equal((await fetch(`${base}/${id}/statement`, { headers })).status, 404);
    assert.equal((await fetch(`${base}/${id}`, { method: 'PUT', headers, body: JSON.stringify({ title: 'Forbidden' }) })).status, 404);
  }
  assert.equal(JSON.stringify(storage.getState().customers), before, 'Yetkisiz değişiklik cari verisini değiştirmemeli.');
  const original = structuredClone(storage.getState().customers.find(c => c.id === 'null-phone')!);
  const update = await fetch(`${base}/null-phone`, { method: 'PUT', headers, body: JSON.stringify({ title: 'Updated', tenantId: 'tnt-other', id: 'moved', balance: 999, totalDebit: 999 }) });
  assert.equal(update.status, 200);
  const updated = (await update.json()).customer;
  assert.equal(updated.title, 'Updated');
  assert.equal(updated.id, original.id);
  assert.equal(updated.tenantId, tenantId);
  assert.equal(updated.balance, original.balance);
  assert.equal(updated.totalDebit, original.totalDebit);
  storage.update(db => {
    db.currentTransactions = [
      { id: 'owned', tenantId, customerId: original.id, date: '2026-10-01', debit: 10, credit: 0 },
      { id: 'foreign', tenantId: 'tnt-other', customerId: original.id, date: '2026-10-01', debit: 100, credit: 0 },
      { id: 'no-owner', customerId: original.id, date: '2026-10-01', debit: 100, credit: 0 },
    ] as any;
  });
  const statement = await fetch(`${base}/${original.id}/statement`, { headers });
  assert.equal(statement.status, 200);
  assert.deepEqual((await statement.json()).statement.map((t: { id: string }) => t.id), ['owned']);

  storage.update(db => {
    db.currentTransactions = [];
    db.customers = db.customers.map(c => ({ ...c, active: true, status: 'ACTIVE', currency: c.id === 'with-phone' ? 'EUR' : 'TRY' }));
    db.accountTransactions = [{ id: 'legacy-opening', tenantId, customerId: 'missing-phone', transactionType: 'OPENING',
      documentType: 'OPENING', documentNo: 'DEVIR-TEST', debit: 7.25, credit: 0, date: '2026-01-01', description: 'Eski açılış', createdAt: '2026-01-01T08:00:00Z' }];
  });
  const financialSnapshots = () => {
    const db = storage.getState();
    return structuredClone([db.invoices, db.stockMovements, db.cashTransactions, db.bankTransactions]);
  };
  const otherLedgers = financialSnapshots();
  const opening = { customerId: original.id, type: 'OPENING_BALANCE', side: 'DEBIT', date: '2026-01-01', amount: 100.25, description: 'Açılış fişi testi' };
  const post = (body: unknown, key = crypto.randomUUID(), authorization = headers.Authorization) => fetch(`${base}/vouchers`, {
    method: 'POST', body: JSON.stringify(body), headers: { ...headers, Authorization: authorization, 'Idempotency-Key': key },
  });
  const openingKey = crypto.randomUUID();
  const pair = await Promise.all([post(opening, openingKey), post(opening, openingKey)]);
  for (const response of pair) assert.equal(response.status, 201);
  const [created, replay] = await Promise.all(pair.map(response => response.json()));
  assert.equal(created.transaction.id, replay.transaction.id);
  const recovery = await fetch(`${base.replace('/customers', '/financial-operation-status')}/${openingKey}`, { headers });
  assert.equal(recovery.status, 200);
  assert.equal((await recovery.json()).resource.id, created.transaction.id);
  assert.equal((await post({ ...opening, amount: 105 }, openingKey)).status, 409);
  assert.equal((await post({ ...opening, type: 'CARRY_FORWARD' })).status, 409);
  assert.equal((await post({ ...opening, type: 'CARRY_FORWARD', customerId: 'missing-phone' })).status, 409);
  assert.equal((await post({ ...opening, type: 'CARRY_FORWARD', customerId: 'empty-phone', side: 'CREDIT', amount: 50 })).status, 201);
  const transfer = { ...opening, type: 'TRANSFER', side: 'CREDIT', amount: 30.1, counterpartId: 'missing-phone', date: '2026-03-10' };
  assert.equal((await post(transfer, crypto.randomUUID(), '')).status, 401);
  for (const [candidate, status] of [
    [{ ...transfer, counterpartId: original.id }, 400],
    [{ ...transfer, counterpartId: 'other-tenant' }, 404],
    [{ ...transfer, customerId: 'other-tenant' }, 404],
    [{ ...transfer, counterpartId: 'with-phone' }, 409],
    [{ ...transfer, amount: 0.123 }, 400],
    [{ ...transfer, date: '2026-02-30' }, 400],
  ] as const) assert.equal((await post(candidate)).status, status, JSON.stringify(candidate));
  assert.equal(storage.getState().currentTransactions.length, 2, 'Başarısız fiş kısmi hareket yazmamalı.');
  const transferResponse = await post(transfer);
  assert.equal(transferResponse.status, 201);
  const { transaction: transferRow } = await transferResponse.json();
  const entries = storage.getState().currentTransactions.filter(row => row.documentNo === transferRow.documentNo);
  assert.deepEqual(entries.map(row => [row.customerId, row.debit, row.credit]), [[original.id, 0, 30.1], ['missing-phone', 30.1, 0]]);
  const getStatement = async (id: string) => (await fetch(`${base}/${id}/statement`, { headers })).json();
  const target = await getStatement('missing-phone');
  assert.deepEqual(target.statement.map((row: { documentType: string }) => row.documentType), ['OPENING_BALANCE', 'TRANSFER']);
  assert.equal(target.summary.currentBalance, 37.35, 'Eski açılış ve virman karşı kaydı bakiyeye bir kez yansımalı.');
  const adjustment = { ...opening, date: '2026-03-15', amount: 15.55 };
  assert.equal((await post({ ...adjustment, type: 'DEBIT_VOUCHER' })).status, 201);
  assert.equal((await post({ ...adjustment, type: 'CREDIT_VOUCHER', side: 'CREDIT', amount: 8.7 })).status, 201);
  const main = await getStatement(original.id);
  assert.deepEqual(main.statement.map((row: { documentType: string; runningBalance: number }) => [row.documentType, row.runningBalance]),
    [['OPENING_BALANCE', 100.25], ['TRANSFER', 70.15], ['DEBIT_VOUCHER', 85.7], ['CREDIT_VOUCHER', 77]]);
  assert.equal(main.summary.currentBalance, 77);
  assert.equal((await getStatement('empty-phone')).summary.currentBalance, -50);
  const legacyUrl = base.replace('/api/customers', '/api/v1/customers');
  const legacyStatement = await fetch(`${legacyUrl}/missing-phone/statement`, { headers });
  assert.equal(legacyStatement.status, 200);
  const legacy = (await legacyStatement.json()).data;
  assert.deepEqual(legacy.transactions.map((row: { documentNo: string }) => row.documentNo), ['DEVIR-TEST', transferRow.documentNo]);
  assert.equal(legacy.summary.openingBalance, 7.25);
  assert.deepEqual(financialSnapshots(), otherLedgers, 'Cari fiş kasa, banka, stok veya fatura hareketi oluşturmamalı.');
  console.warn('customerSearchTest: arama, ekstre izolasyonu, cari fişler, virman ve mükerrer kayıt koruması PASS.');
} finally {
  await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
}
