import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const directory = mkdtempSync(join(tmpdir(), 'isbey-operation-ledger-test-'));
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.DATABASE_PATH = join(directory, 'db.json');
process.env.HIZLI_BILISIM_ALLOW_PROD = 'false';
const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { invoicesRouter } = await import('../routes/invoices');
const { v1InvoicesRouter } = await import('../routes/v1/invoices');
const { default: fieldCollectionsRouter } = await import('../routes/v1/field-collections');
const { default: quotesRouter } = await import('../routes/quotes');
const { v1OrdersRouter } = await import('../routes/v1/orders');
const { default: waybillsRouter } = await import('../routes/waybills');
const { default: documentAiRouter } = await import('../routes/v1/document-ai');

const owner = 'tnt-isbey';
const foreign = 'tnt-fixture-external';
const now = '2026-11-20T10:00:00Z';
const docNo = 'SAME-100001';
const variantId = 'var-blue';
storage.update(db => {
  const template = db.tenants.find(tenant => tenant.id === owner)!;
  db.tenants = [{ ...template, id: owner, isArchived: false, status: 'ACTIVE' },
    { ...template, id: foreign, name: 'Firma B', isArchived: false, status: 'ACTIVE' }];
  db.users = [{ ...db.users[0], id: 'actor', role: 'SUPER_ADMIN', fullName: 'Test yöneticisi', companyId: owner, active: true }];
  db.customers = [owner, foreign].map((tenantId, i) => ({ ...db.customers[0], id: 'customer-' + i,
    tenantId, companyId: tenantId, title: 'Cari ' + i, currency: 'TRY', deletedAt: undefined }));
  const cashTemplate = db.cashRegisters[0];
  db.cashRegisters = [foreign, owner].map((tenantId, i) => ({ ...cashTemplate, id: 'cash-' + i,
    tenantId, isDefault: true, currency: 'TRY', active: true, status: 'ACTIVE', openingBalance: 10, balance: 10 }));
  const bankTemplate = db.bankAccounts[0];
  db.bankAccounts = [foreign, owner].map((tenantId, i) => ({ ...bankTemplate, id: 'bank-' + i,
    tenantId, companyId: tenantId, isDefault: true, currency: 'TRY', active: true, status: 'ACTIVE', openingBalance: 20, balance: 20 }));
  const warehouse = db.warehouses[0];
  db.warehouses = [{ ...warehouse, id: 'wh-a-main', tenantId: owner, status: 'ACTIVE' },
    { ...warehouse, id: 'wh-a-empty', tenantId: owner, status: 'ACTIVE' },
    { ...warehouse, id: 'wh-b-main', tenantId: foreign, status: 'ACTIVE' }];
  const product = db.products[0];
  db.products = [
    { ...product, id: 'product-owner', tenantId: owner, companyId: owner, warehouseId: 'wh-a-main', currentStock: 4, unit: 'KGM', active: true, deletedAt: undefined,
      variants: [{ id: variantId, name: 'Mavi', attributes: [], currentStock: 4, active: true }] },
    { ...product, id: 'product-foreign', tenantId: foreign, companyId: foreign, warehouseId: 'wh-b-main', currentStock: 2, variants: [], deletedAt: undefined },
  ];
  const sales = db.invoices[0];
  db.invoices = [owner, foreign].map((tenantId, i) => ({ ...sales, id: 'invoice-' + i, invoiceNo: docNo, tenantId,
    companyId: tenantId, customerId: 'customer-' + i, type: 'SALES', status: 'ACTIVE', isDeleted: false,
    eInvoiceStatus: undefined, eInvoiceUUID: undefined, cashRegisterId: 'cash-' + (1 - i), bankAccountId: 'bank-' + (1 - i) }));
  db.stockMovements = [
    { id: 'opening', tenantId: owner, productId: 'product-owner', variantId, productCode: 'P1', productName: 'P1', warehouseId: 'wh-a-main',
      documentNo: 'opening', documentType: 'OPENING', movementType: 'OPENING', quantity: 4, direction: 'IN', unitPrice: 8, totalAmount: 32, date: now.slice(0, 10), userId: 'actor', createdAt: now },
    ...[owner, foreign].map((tenantId, i) => ({
      id: 'stock-' + i, tenantId, productId: i === 0 ? 'product-owner' : 'product-foreign', variantId: i === 0 ? variantId : undefined,
      productCode: 'P', productName: 'P', warehouseId: i === 0 ? 'wh-a-main' : 'wh-b-main', documentNo: docNo,
      documentId: i === 0 ? undefined : 'invoice-' + i, documentType: 'INVOICE' as const, movementType: 'SALE' as const,
      quantity: 2, direction: 'OUT' as const, unitPrice: 8, totalAmount: 16, date: now.slice(0, 10), userId: 'actor', createdAt: now,
    })),
  ];
  const current = db.currentTransactions[0];
  db.currentTransactions = [owner, foreign].map((tenantId, i) => ({ ...current, id: 'current-' + i, tenantId,
    companyId: tenantId, customerId: 'customer-' + i, documentNo: docNo, documentType: 'SALES_INVOICE',
    relatedInvoiceId: 'invoice-' + i, debit: 16, credit: 0 }));
  db.cashTransactions = [owner, foreign].map((tenantId, i) => ({ id: 'cash-movement-' + i, tenantId,
    cashRegisterId: 'cash-' + (1 - i), documentNo: docNo, relatedDocumentId: 'invoice-' + i, customerId: 'customer-' + i,
    type: 'COLLECTION', direction: 'IN', amount: 16, date: now.slice(0, 10), description: 'Fatura', userId: 'actor', createdAt: now }));
  db.bankTransactions = [owner, foreign].map((tenantId, i) => ({ id: 'bank-movement-' + i, tenantId,
    bankAccountId: 'bank-' + (1 - i), documentNo: docNo, customerId: 'customer-' + i,
    type: 'HAVALE_EFT_IN', direction: 'IN', amount: 16, date: now.slice(0, 10), description: 'Fatura', userId: 'actor', createdAt: now }));
  db.quotes = [];
  db.fieldCollections = [];
  db.fieldCollectionReceipts = [];
});

const token = generateToken(storage.getState().users[0], owner);
const app = express();
app.use(express.json());
app.use('/invoices', invoicesRouter);
app.use('/invoices-v1', v1InvoicesRouter);
app.use('/field', fieldCollectionsRouter);
app.use('/quotes', quotesRouter);
app.use('/orders-v1', v1OrdersRouter);
app.use('/waybills', waybillsRouter);
app.use('/document-ai', documentAiRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
async function call(path: string, method: string, status: number, data?: unknown) {
  const response = await fetch(base + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data) });
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  return result;
}

try {
  await call('/invoices/invoice-0', 'DELETE', 200);
  const after = storage.getState();
  assert.equal(after.invoices.find(row => row.id === 'invoice-0')?.status, 'CANCELLED');
  assert.equal(after.invoices.find(row => row.id === 'invoice-1')?.status, 'ACTIVE');
  assert.equal(after.stockMovements.some(row => row.id === 'stock-0'), false);
  assert.equal(after.currentTransactions.some(row => row.id === 'current-0'), false);
  assert.equal(after.cashTransactions.some(row => row.id === 'cash-movement-0'), false);
  assert.equal(after.bankTransactions.some(row => row.id === 'bank-movement-0'), false);
  assert.ok(after.stockMovements.some(row => row.id === 'stock-1'));
  assert.ok(after.currentTransactions.some(row => row.id === 'current-1'));
  assert.ok(after.cashTransactions.some(row => row.id === 'cash-movement-1'));
  assert.ok(after.bankTransactions.some(row => row.id === 'bank-movement-1'));
  assert.equal(after.bankAccounts.find(row => row.id === 'bank-1')?.balance, 20);
  assert.equal(after.cashRegisters.find(row => row.id === 'cash-1')?.balance, 10);

  const collection = { customerId: 'customer-0', currency: 'TRY', amount: 100000, paymentMethod: 'BANK_TRANSFER',
    clientTransactionId: 'bank-job', userId: 'claimed-actor', userName: 'Claimed', tenantId: foreign };
  await call('/field', 'POST', 400, { ...collection, targetBankAccountId: 'bank-0' });
  const created = (await call('/field', 'POST', 201, collection)).collection;
  assert.equal(created.userId, 'actor');
  assert.equal(created.status, 'PENDING_APPROVAL');
  assert.equal(created.targetBankAccountId, 'bank-1');
  assert.equal(storage.getState().bankTransactions.some(row => row.relatedDocumentId === created.id), false);
  assert.equal((await call('/field', 'POST', 201, collection)).collection.id, created.id);
  const approved = (await call('/field/' + created.id + '/approve', 'POST', 200, { approvedBy: 'Claimed' })).collection;
  assert.equal(approved.approvedBy, 'Test yöneticisi');
  assert.equal(storage.getState().bankAccounts.find(row => row.id === 'bank-1')?.balance, 100020);
  assert.equal(storage.getState().customers.find(row => row.id === 'customer-0')?.balance, -100000);
  await call('/field/' + created.id + '/approve', 'POST', 400, {});
  await call('/field/' + created.id + '/cancel', 'POST', 200, { reason: 'Fixture' });
  assert.equal(storage.getState().bankAccounts.find(row => row.id === 'bank-1')?.balance, 20);
  assert.equal(storage.getState().customers.find(row => row.id === 'customer-0')?.balance, 0);
  assert.deepEqual(storage.getState().bankTransactions.filter(row => row.relatedDocumentId === created.id).map(row => row.direction), ['IN', 'OUT']);
  await call('/field/' + created.id + '/cancel', 'POST', 400, {});

  const cash = (await call('/field', 'POST', 201, { ...collection, clientTransactionId: 'cash-job', paymentMethod: 'CASH',
    amount: 125, latitude: 900, longitude: 2 })).collection;
  assert.equal(cash.latitude, undefined);
  assert.equal(cash.targetCashRegisterId, 'cash-1');
  assert.equal(storage.getState().cashRegisters.find(row => row.id === 'cash-1')?.balance, 135);
  await call('/field/' + cash.id + '/cancel', 'POST', 200, {});
  assert.equal(storage.getState().cashRegisters.find(row => row.id === 'cash-1')?.balance, 10);

  const items = [2, 1.5].map(quantity => ({ productId: 'product-owner', variantId, quantity, unitPrice: 50 }));
  const quote = (await call('/quotes', 'POST', 200, { customerId: 'customer-0', type: 'SALES_QUOTE', items })).quote;
  const convertPath = '/quotes/' + quote.id + '/convert-to-invoice';
  await call(convertPath, 'POST', 400, { warehouseId: 'wh-a-empty' });
  const invoice = (await call(convertPath, 'POST', 200, { warehouseId: 'wh-a-main' })).data.invoice;
  assert.ok(invoice.items.every((item: { variantId: string }) => item.variantId === variantId));
  assert.equal(storage.getState().products.find(row => row.id === 'product-owner')?.variants?.[0].currentStock, 0.5);
  const next = (await call('/quotes', 'POST', 200, { customerId: 'customer-0', type: 'SALES_QUOTE',
    items: [0.3, 0.3].map(quantity => ({ productId: 'product-owner', variantId, quantity, unitPrice: 50 })) })).quote;
  await call('/quotes/' + next.id + '/convert-to-invoice', 'POST', 400, { warehouseId: 'wh-a-main' });
  assert.equal(storage.getState().products.find(row => row.id === 'product-owner')?.variants?.[0].currentStock, 0.5);

  const orderQuote = (await call('/quotes', 'POST', 200, { customerId: 'customer-0', type: 'SALES_QUOTE',
    items: [0.3, 0.2].map(quantity => ({ productId: 'product-owner', variantId, quantity, unitPrice: 80, discount1: 10 })) })).quote;
  const { order } = (await call('/quotes/' + orderQuote.id + '/convert-to-order', 'POST', 200, { warehouseId: 'wh-a-main' })).data;
  assert.equal(order.status, 'PENDING');
  assert.ok(order.items.every((row: { variantId: string }) => row.variantId === variantId));
  const legacyOrder = '/quotes/orders/' + order.id;
  const v1Order = '/orders-v1/' + order.id;
  const snapshot = () => JSON.stringify(storage.getState());
  const beforeApproval = snapshot();
  await call(legacyOrder + '/convert-to-waybill', 'POST', 409, {});
  await call(v1Order + '/convert-to-invoice', 'POST', 409, {});
  assert.equal(snapshot(), beforeApproval);
  await call(legacyOrder + '/approve', 'POST', 200, {});
  const preview = async () => (await call(legacyOrder + '/fulfillment', 'GET', 200)).fulfillment;
  const original = await preview();
  const shipment = { expectedRevision: original.revision, lines: [{ line: 0, quantity: 0.125 }], warehouseId: 'wh-a-main' };
  await call(legacyOrder + '/convert-to-waybill', 'POST', 409, { ...shipment, lines: [{ line: 0, quantity: 0.301 }] });
  await call(legacyOrder + '/convert-to-waybill', 'POST', 400, { ...shipment, lines: [{ line: 0, quantity: 0.1255 }] });
  const { waybill } = await call(v1Order + '/convert-to-waybill', 'POST', 200, shipment);
  assert.deepEqual(waybill.items.map((row: any) => [row.sourceOrderLine, row.quantity, row.variantId]), [[0, 0.125, variantId]]);
  assert.equal(waybill.items[0].lineTotal, 9);
  await call(legacyOrder + '/convert-to-waybill', 'POST', 409, shipment);
  const partial = await preview();
  assert.deepEqual(partial.lines.map((row: any) => [row.shipped, row.billed, row.remaining]), [[0.125, 0, 0.175], [0, 0, 0.2]]);
  const directlyBilled = (await call(legacyOrder + '/convert-to-invoice', 'POST', 200, { expectedRevision: partial.revision })).invoice;
  assert.equal(directlyBilled.grandTotal, 32.4);
  assert.deepEqual(directlyBilled.items.map((row: any) => [row.sourceOrderLine, row.quantity]), [[0, 0.175], [1, 0.2]]);
  const stockAfter = storage.getState().stockMovements.length;
  const waybillInvoice = (await call('/waybills/' + waybill.id + '/convert-to-invoice', 'POST', 200, {})).data.invoice;
  await call('/waybills/' + waybill.id + '/convert-to-invoice', 'POST', 400, {});
  assert.equal(waybillInvoice.grandTotal, 10.8);
  assert.equal(waybillInvoice.items[0].variantId, variantId);
  assert.equal(storage.getState().stockMovements.length, stockAfter);
  assert.equal((await preview()).status, 'COMPLETED');
  await call(v1Order + '/convert-to-waybill', 'POST', 409, {});
  assert.equal(storage.getState().products.find(row => row.id === 'product-owner')?.variants?.[0].currentStock, 0);
  assert.equal(storage.getState().currentTransactions.filter(row => [directlyBilled.id, waybillInvoice.id].includes(row.relatedInvoiceId)).length, 2);
  await call('/invoices/' + directlyBilled.id, 'DELETE', 200);
  assert.deepEqual((await preview()).lines.map((row: any) => row.remaining), [0.175, 0.2]);
  const cancelledFromShipment = storage.getState().stockMovements.length;
  await call('/invoices-v1/' + waybillInvoice.id + '/cancel', 'POST', 200, { reason: 'İrsaliyeden kesilen test faturası' });
  assert.equal(storage.getState().stockMovements.length, cancelledFromShipment, 'İrsaliye faturası iptali stoğu değiştirmemeli.');
  assert.equal((await preview()).waybills[0].billed, false);
  assert.ok(!storage.getState().currentTransactions.some(row => row.relatedInvoiceId === waybillInvoice.id));
  const pending = await preview();
  const additionalInvoice = (await call(v1Order + '/convert-to-invoice', 'POST', 200, { expectedRevision: pending.revision,
    lines: [{ line: 0, quantity: 0.1 }] })).invoice;
  await call('/invoices-v1/' + additionalInvoice.id + '/cancel', 'POST', 200, { reason: 'Siparişten kesilen test faturası' });
  assert.equal(storage.getState().products.find(row => row.id === 'product-owner')?.variants?.[0].currentStock, 0.375);
  assert.deepEqual((await preview()).lines.map((row: any) => row.remaining), [0.175, 0.2]);
  const purchaseOrder = (await call('/quotes/orders', 'POST', 200, { customerId: 'customer-0', type: 'PURCHASE_ORDER',
    warehouseId: 'wh-a-main', items: [{ productId: 'product-owner', variantId, quantity: 0.1, unitPrice: 10 }] })).order;
  await call('/orders-v1/' + purchaseOrder.id + '/approve', 'POST', 200, {});
  const purchaseWaybill = (await call('/quotes/orders/' + purchaseOrder.id + '/convert-to-waybill', 'POST', 200, {})).waybill;
  assert.equal(purchaseWaybill.type, 'PURCHASE_DESPATCH');
  assert.equal(storage.getState().stockMovements.find(row => row.documentId === purchaseWaybill.id)?.direction, 'IN');

  const counts = [storage.getState().invoices.length, storage.getState().documentAIJobs?.length];
  await call('/document-ai/upload', 'POST', 503, { fileName: 'invoice.pdf' });
  await call('/document-ai/jobs/historic/create-invoice', 'POST', 503, { confirmedData: { grandTotal: 120 } });
  assert.deepEqual([storage.getState().invoices.length, storage.getState().documentAIJobs?.length], counts);
  console.log('Operation ledger: company-scoped invoice cancellation, field approval and reversal, warehouse variants and OCR write lock passed.');
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  rmSync(directory, { recursive: true, force: true });
}
