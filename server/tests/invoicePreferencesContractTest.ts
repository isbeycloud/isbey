import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Router } from 'express';
import { quantityInBaseUnit, quantitySubunit, validQuantity } from '../../src/utils/quantityUnits';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'invoicePreferencesContractTest.ts.json') {
  throw new Error('Bu test izole bir veritabanı gerektirir.');
}
process.env.ISBEY_DATA_DIR = path.dirname(process.env.DATABASE_PATH!);
const { initialDatabaseState } = await import('../db/seed');
const fixture = structuredClone(initialDatabaseState);
const firstTenant = fixture.tenants[0];
const tenantId = firstTenant.id;
const otherTenant = 'invoice-preferences-other-firm';
const user = fixture.users.find(row => row.role === 'SUPER_ADMIN')!;
const colleague = { ...user, id: 'invoice-colleague', role: 'SATIS' as const, active: true };
const now = new Date().toISOString();
fixture.tenants = [firstTenant, { ...firstTenant, id: otherTenant, name: 'Diğer firma' }];
fixture.users.push(colleague);
fixture.tenantUsers = [{ id: 'invoice-colleague-membership', userId: colleague.id, tenantId, status: 'active', roleSlug: 'employee', createdAt: now } as NonNullable<typeof fixture.tenantUsers>[number]];
const customer = { ...fixture.customers[0], tenantId, id: 'invoice-pref-customer' };
fixture.customers = [customer];
const warehouse = { ...fixture.warehouses[0], tenantId, id: 'wh-invoice-preferences', isDefault: true };
fixture.warehouses = [warehouse];
fixture.products = ['KGM', 'MTR'].map(unit => ({ ...fixture.products[0], tenantId, id: `product-${unit}`, unit, warehouseId: warehouse.id, currentStock: 0, variants: [] }));
fixture.stockMovements = [];
fixture.invoices = [];
fixture.invoiceSeries = [
  { id: 'series-a', tenantId, name: 'Alış A', prefix: 'ALA', invoiceTypes: ['PURCHASE'], isDefault: true, active: true, lastNumber: 0, length: 6 },
  { id: 'series-b', tenantId, name: 'Alış B', prefix: 'ALB', invoiceTypes: ['PURCHASE'], active: true, lastNumber: 0, length: 6 },
  { id: 'sales-only', tenantId, name: 'Satış', prefix: 'SPE', invoiceTypes: ['SALES'], active: true, lastNumber: 0, length: 6 },
  { id: 'other-series', tenantId: otherTenant, name: 'Diğer seri', prefix: 'DIG', invoiceTypes: ['PURCHASE'], active: true, lastNumber: 0, length: 6 },
] as typeof fixture.invoiceSeries;
fixture.invoiceDesigns = [
  { id: 'design-a', tenantId, name: 'Şablon A', theme: 'MINIMAL', accentColor: '#abcdef', isDefault: true, createdAt: now, updatedAt: now },
  { id: 'design-b', tenantId, name: 'Şablon B', theme: 'OFFICIAL', accentColor: '#123456', isDefault: false, createdAt: now, updatedAt: now },
  { id: 'other-design', tenantId: otherTenant, name: 'Diğer şablon', theme: 'MINIMAL', isDefault: false, createdAt: now, updatedAt: now },
];
fs.writeFileSync(process.env.DATABASE_PATH!, JSON.stringify(fixture));

const { storage } = await import('../db/storage');
const { tenantContext } = await import('../db/tenantConfiguration');
const { invoicesRouter } = await import('../routes/invoices');
const { v1InvoicesRouter } = await import('../routes/v1/invoices');
const { v1InvoiceSeriesRouter } = await import('../routes/v1/invoiceSeries');
const { invoicePreferencesRouter } = await import('../routes/v1/invoicePreferences');
const { UblInvoiceBuilder } = await import('../services/ubl/ublInvoiceBuilder');
const { renderOutgoingDraftHtml } = await import('../services/draftPdfService');

async function call(router: Router, method: 'get' | 'put' | 'post', options: { body?: unknown; actor?: typeof user; company?: string; target?: string; type?: string } = {}) {
  const { body, actor = user, company = tenantId, target, type = 'PURCHASE' } = options;
  const route = router.stack.find(layer => layer.route?.path === (target ? '/:userId' : '/') && layer.route.methods[method])?.route;
  assert.ok(route);
  const req = { body, user: actor, tenantId: company, userPermissions: ['invoices.create'], params: { userId: target }, query: { type }, get: () => undefined };
  const res = { statusCode: 200, data: undefined as any,
    status(code: number) { this.statusCode = code; return this; },
    json(data: unknown) { this.data = data; return this; } };
  await tenantContext.run(company, async () => {
    let pending: Promise<unknown>;
    const run = (index: number) => route.stack[index].handle(req, res, () => { pending = run(index + 1); });
    await run(0);
    await pending;
  });
  return res;
}

const preference = { type: 'PURCHASE', invoiceSeriesId: 'series-b', invoiceDesignId: 'design-b' };
const save = (body: unknown, target?: string, actor = user) => call(invoicePreferencesRouter, 'put', { body, target, actor });
const get = (actor = user, company = tenantId, type = 'PURCHASE') => call(invoicePreferencesRouter, 'get', { actor, company, type });
const blank = { invoiceDesignId: '', invoiceSeriesId: '' };

const seriesCreate = await call(v1InvoiceSeriesRouter, 'post', { body: { name: 'Yeni Seri', prefix: 'YSR', invoiceTypes: ['SALES'] } });
assert.equal(seriesCreate.statusCode, 200);
assert.notEqual(seriesCreate.data.invoiceSeries.id, 'sales-only');
assert.equal((await save({ ...preference, invoiceSeriesId: 'other-series' })).statusCode, 400);
assert.equal((await save({ ...preference, invoiceDesignId: 'other-design' })).statusCode, 400);
assert.equal((await save({ ...preference, invoiceSeriesId: 'sales-only' })).statusCode, 400);
assert.equal((await save(preference)).statusCode, 200);
assert.deepEqual((await get(user, otherTenant)).data.preferences, blank);
assert.deepEqual((await get(user, tenantId, 'SALES')).data.preferences, blank);
assert.deepEqual((await get(colleague)).data.preferences, blank);
assert.equal((await save(preference, 'foreign-user')).statusCode, 404);
assert.equal((await save(preference, user.id, colleague)).statusCode, 403);
assert.equal((await save({ ...preference, invoiceSeriesId: 'series-a', invoiceDesignId: 'design-a' }, colleague.id)).statusCode, 200);
assert.equal((await get(colleague)).data.preferences.invoiceSeriesId, 'series-a');
assert.equal((await get()).data.preferences.invoiceSeriesId, 'series-b');

const grams = quantitySubunit('kilo')!;
const centimeters = quantitySubunit('Metre')!;
const weight = quantityInBaseUnit('250', grams.factor);
const length = quantityInBaseUnit('75', centimeters.factor);
assert.equal(weight, 0.25);
assert.equal(length, 0.75);
assert.equal(validQuantity(quantityInBaseUnit('1', grams.factor), 'KGM'), true);
assert.equal(validQuantity(quantityInBaseUnit('0.5', grams.factor), 'KGM'), false);
assert.equal(UblInvoiceBuilder.mapUnitToUbl('cm'), 'CMT');
const body = { type: 'PURCHASE', warehouseId: warehouse.id, customerId: customer.id, items: [
  { productId: 'product-KGM', quantity: weight, unitPrice: 40, vatRate: 20 },
  { productId: 'product-MTR', quantity: length, unitPrice: 20, vatRate: 20 },
] };
for (const [index, router] of [invoicesRouter, v1InvoicesRouter].entries()) {
  const result = await call(router, 'post', { body });
  assert.equal(result.statusCode, index === 0 ? 200 : 201, JSON.stringify(result.data));
  assert.equal(result.data.invoice.invoiceNo, `ALB-${new Date().getFullYear()}-00000${index + 1}`);
  assert.equal(result.data.invoice.invoiceDesignId, 'design-b');
  assert.equal(result.data.invoice.grandTotal, 30);
  assert.deepEqual(result.data.invoice.items.map(item => item.quantity), [0.25, 0.75]);
  assert.match(renderOutgoingDraftHtml(result.data.invoice.id, tenantId).html, /#123456/);
}
assert.equal(storage.getState().products.find(row => row.id === 'product-KGM')?.currentStock, 0.5);
assert.equal(storage.getState().products.find(row => row.id === 'product-MTR')?.currentStock, 1.5);

const usedNumber = `ALA-${new Date().getFullYear()}-000001`;
storage.update(db => { db.invoices.push({ ...db.invoices[0], id: 'already-numbered', invoiceNo: usedNumber }); });
const manual = await call(invoicesRouter, 'post', { body: { ...body, invoiceSeriesId: 'series-a', invoiceDesignId: 'design-a' } });
assert.equal(manual.data.invoice.invoiceSeriesId, 'series-a');
assert.equal(manual.data.invoice.invoiceNo, `ALA-${new Date().getFullYear()}-000002`);
assert.equal(manual.data.invoice.invoiceDesignId, 'design-a');
assert.equal((await get()).data.preferences.invoiceSeriesId, 'series-b');
storage.update(db => { db.invoiceSeries!.find(row => row.id === 'series-b')!.active = false; });
assert.equal((await get()).data.preferences.invoiceSeriesId, '');
assert.equal((await save({ ...preference, invoiceSeriesId: '', invoiceDesignId: '' })).statusCode, 200);
assert.deepEqual((await get()).data.preferences, blank);

const persisted = JSON.parse(fs.readFileSync(process.env.DATABASE_PATH!, 'utf8'));
assert.equal(persisted.invoices[0].invoiceDesignId, 'design-b');
assert.equal(persisted.invoiceSeries.find(row => row.id === 'series-b').lastNumber, 2);
console.log('Fatura tercihleri ve miktar birimleri: PASS (firma/kullanıcı ayrımı, seri, şablon, stok, toplam ve kalıcılık).');
