import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { CheckNote, Customer, Invoice } from '../db/schema';

const dir = mkdtempSync(join(tmpdir(), 'isbey-due-test-'));
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.DATABASE_PATH = join(dir, 'database.json');
const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { getDueAlerts } = await import('../services/dueAlerts');
const { istanbulToday } = await import('../services/debtTracking');
const { dueAlertsRouter } = await import('../routes/dueAlerts');
const { checksRouter } = await import('../routes/checks');

const invoice = (id: string, maturityDate: string, settings: Partial<Invoice> = {}) => ({
  id, invoiceNo: id, tenantId: 'a', customerId: 'customer-a', customerTitle: 'Firma A', type: 'SALES',
  maturityDate, grandTotal: 120.40, paidAmount: 20.10, paymentStatus: 'PARTIAL', currency: 'USD', ...settings,
} as Invoice);
const check = (id: string, maturityDate: string, settings: Partial<CheckNote> = {}) => ({
  id, documentNo: id, type: 'INCOMING_CHECK', customerId: 'customer-a', customerTitle: 'Firma A',
  status: 'IN_PORTFOLIO', amount: 75, maturityDate, ...settings,
} as CheckNote);
const customers = [{ id: 'customer-a', tenantId: 'a' }, { id: 'customer-b', tenantId: 'b' }] as Customer[];
const db = {
  customers,
  invoices: [
    invoice('sales', '2026-11-14'), invoice('purchase', '2026-11-15', { type: 'PURCHASE' }),
    invoice('cancelled', '2026-11-15', { status: 'CANCELLED' }), invoice('paid', '2026-11-15', { paymentStatus: 'PAID' }),
    invoice('draft', '2026-11-15', { status: 'DRAFT' }), invoice('foreign', '2026-11-15', { tenantId: 'b' }),
    invoice('invalid', '2026-10-34'), invoice('deleted', '2026-11-15', { isDeleted: true }),
  ],
  checksNotes: [
    check('incoming', '2026-11-15'), check('outgoing', '2026-11-22', { type: 'OUTGOING_PROMISSORY' }),
    check('later', '2026-11-23'), check('collected', '2026-11-15', { status: 'COLLECTED' }),
    check('endorsed', '2026-11-15', { status: 'ENDORSED' }), check('foreign-check', '2026-11-15', { customerId: 'customer-b' }),
    check('explicit-foreign', '2026-11-15', { tenantId: 'b' }),
  ],
};
const access = { collection: true, payment: true, check: true, promissory: true };
const instant = new Date('2026-11-14T21:00:00Z');
const all = getDueAlerts(db, 'a', access, { offset: 0, limit: 20 }, instant);
assert.deepEqual(all.counts, { overdue: 1, today: 2, upcoming: 1 });
assert.deepEqual(all.rows.map(row => row.id), ['sales', 'incoming', 'purchase', 'outgoing']);
assert.equal(all.rows[0].amount, 100.30);
assert.equal(all.rows[0].currency, 'USD');
assert.deepEqual(all.groups, {
  overdueCollections: { count: 1, amounts: { USD: 100.30 } },
  upcomingPayments: { count: 2, amounts: { USD: 100.30, TRY: 75 } },
  upcomingInstruments: { count: 2, amounts: { TRY: 150 } },
});
assert.deepEqual(getDueAlerts(db, 'a', access, { state: 'soon', kind: 'instrument', offset: 0, limit: 20 }, instant).rows.map(row => row.id), ['incoming', 'outgoing']);
const filtered = getDueAlerts(db, 'a', access, { direction: 'payment', kind: 'promissory', offset: 0, limit: 1 }, instant);
assert.deepEqual(filtered.rows.map(row => row.id), ['outgoing']);
assert.equal(filtered.total, 1);
assert.deepEqual(filtered.counts, all.counts);

storage.update(state => {
  const template = state.tenants[0];
  state.tenants = ['a', 'b'].map(id => ({ ...template, id, status: 'ACTIVE', isArchived: false }));
  state.users = [{ ...state.users[0], id: 'admin-test', role: 'SUPER_ADMIN', active: true, companyId: 'a' }];
  state.customers = customers;
  state.invoices = [invoice('current-a', istanbulToday()), invoice('current-b', istanbulToday(), { tenantId: 'b' })];
  state.checksNotes = [check('current-check-a', istanbulToday(), { type: 'OUTGOING_PROMISSORY' }), check('current-check-b', istanbulToday(), { customerId: 'customer-b' })];
  state.bankAccounts = [{ ...state.bankAccounts[0], id: 'bank-a', tenantId: 'a', currency: 'TRY', openingBalance: 1000 }];
});
const token = generateToken(storage.getState().users[0], 'a');
const app = express();
app.use(express.json());
app.use('/api/due-alerts', dueAlertsRouter);
app.use('/api/checks', checksRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
try {
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/due-alerts`;
  assert.equal((await fetch(url)).status, 401);
  const headers = { Authorization: `Bearer ${token}`, 'x-tenant-id': 'b' };
  const response = await fetch(`${url}?tenantId=b`, { headers });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).rows.map((row: any) => row.id), ['current-a', 'current-check-a']);
  const summary = await (await fetch(`${url}?summary=1`, { headers })).json();
  assert.equal(summary.counts.today, 2);
  assert.equal(summary.rows.length, 0);
  assert.equal((await fetch(`${url}?kind=invalid`, { headers })).status, 400);
  assert.deepEqual((await (await fetch(`${url}?customerId=customer-b`, { headers })).json()).rows, []);
  assert.equal((await (await fetch(`${url}?state=soon&kind=instrument&customerId=customer-a`, { headers })).json()).total, 1);
  const checkUrl = url.replace('due-alerts', 'checks');
  const settle = (id: string) => fetch(`${checkUrl}/${id}/status`, {
    method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'PAID', bankAccountId: 'bank-a' }),
  });
  assert.equal((await settle('current-check-b')).status, 400);
  assert.equal((await settle('current-check-a')).status, 200);
  assert.equal((await settle('current-check-a')).status, 400);
  const movement = storage.getState().bankTransactions.filter(row => row.relatedDocumentId === 'current-check-a');
  assert.equal(movement.length, 1);
  assert.equal(movement[0].type, 'CHECK_PAYMENT');
  assert.equal(movement[0].direction, 'OUT');
  assert.equal((await (await fetch(`${url}?summary=1`, { headers })).json()).counts.today, 1);
  console.log('Due alerts: dates, filters, partial payments, check ownership, authentication and tenant isolation passed.');
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  rmSync(dir, { recursive: true, force: true });
}
