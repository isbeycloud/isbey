import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseState, Invoice, InvoiceItem, Order, User, Warehouse, Waybill, WaybillItem } from '../db/schema';
import { storage } from '../db/storage';
import { assertOwnedWarehouse, isOwnedBy, stockMovementOwnedFields } from '../security/tenantOwnership';
import { preserveOpeningStock, selectStockVariant, stockAtWarehouse } from './warehouseStock';
import { roundStockQuantity, validQuantity } from '../../src/utils/quantityUnits';
import { allocateInvoiceNumber, resolveInvoiceChoices } from './invoicePreferences';
import { assertZeroTotalAllowed } from './zeroPriceGate';

export class OrderFulfillmentError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message); }
}

type Actor = { id: string; username: string; ipAddress?: string; role?: User['role']; roleSlugs?: string[] };
type TradeLine = Pick<InvoiceItem, 'productId' | 'variantId' | 'quantity' | 'unit' | 'unitPrice' | 'discount1' | 'discount2' | 'vatRate' | 'priceListId' | 'sourceOrderLine'>;
const money = (value: number) => Math.round(value * 100) / 100;
const documentId = (prefix: string) => prefix + randomUUID();
const activeInvoice = (row: Invoice) => !row.isDeleted && row.status !== 'CANCELLED';

export function findOrder(db: DatabaseState, id: string, tenantId: string) {
  const order = db.orders.find(row => row.id === id && isOwnedBy(row, tenantId));
  if (!order) throw new OrderFulfillmentError('Sipariş bulunamadı.', 404);
  return order;
}

export function orderWarehouse(db: DatabaseState, tenantId: string, requested: unknown, fallback?: string) {
  if (requested != null && typeof requested !== 'string') throw new OrderFulfillmentError('Geçerli bir depo seçin.');
  const owned = db.warehouses.filter(w => isOwnedBy(w, tenantId));
  return assertOwnedWarehouse(db.warehouses, (typeof requested === 'string' && requested.trim()) || fallback || (owned.length === 1 ? owned[0].id : undefined), tenantId);
}

function postInventory(db: DatabaseState, tenantId: string, warehouse: Warehouse, actor: Actor, sales: boolean, document: { id: string; number: string; type: 'WAYBILL' | 'INVOICE'; date: string; at: string }, line: TradeLine) {
  const product = db.products.find(p => p.id === line.productId && !p.deletedAt && isOwnedBy(p, tenantId));
  if (!product) throw new OrderFulfillmentError('Belgeye ait ürün kartı bulunamadı.');
  const variant = selectStockVariant(product, line.variantId);
  if (!validQuantity(line.quantity, line.unit || product.unit, true)) throw new OrderFulfillmentError(`Geçersiz stok miktarı: ${product.name}.`);
  const price = line.unitPrice;
  const discount1 = line.discount1 ?? 0, discount2 = line.discount2 ?? 0, vatRate = line.vatRate;
  if (!Number.isFinite(price) || price < 0 || [discount1, discount2, vatRate].some(rate => !Number.isFinite(rate) || rate < 0 || rate > 100)) {
    throw new OrderFulfillmentError(`Birim fiyat veya oran geçersiz: ${product.name}.`);
  }
  const gross = line.quantity * price;
  const net = money(gross * (1 - discount1 / 100) * (1 - discount2 / 100));
  const vatAmount = money(net * vatRate / 100);
  const total = money(net + vatAmount);
  if (![net, vatAmount, total].every(Number.isFinite)) throw new OrderFulfillmentError('Belge tutarı geçersiz.');
  preserveOpeningStock(db, tenantId, product, actor.id, product.warehouseId || warehouse.id);
  if (sales) {
    const available = roundStockQuantity(stockAtWarehouse(db, tenantId, product, warehouse.id, variant?.id));
    if (available < line.quantity) throw new OrderFulfillmentError(`Seçilen depoda yetersiz stok: ${product.name}. Mevcut: ${available}.`);
  }
  const item = {
    id: randomUUID(), productId: product.id, productCode: product.code,
    productName: variant ? `${product.name} (${variant.name})` : product.name,
    variantId: variant?.id, variantName: variant?.name, sourceOrderLine: line.sourceOrderLine,
    priceListId: line.priceListId, quantity: line.quantity, unit: line.unit || product.unit || 'Adet', unitPrice: price,
    discount1, discount2, vatRate, vatAmount, discountAmount: money(gross - net), lineTotal: net, lineGrandTotal: total,
  };
  db.stockMovements.push({
    id: documentId('sm-'), ...stockMovementOwnedFields(tenantId, warehouse),
    productId: product.id, productCode: item.productCode, productName: item.productName, variantId: item.variantId, variantName: item.variantName,
    documentNo: document.number, documentId: document.id, documentType: document.type,
    movementType: document.type === 'WAYBILL' ? (sales ? 'WAYBILL_OUT' : 'WAYBILL_IN') : (sales ? 'SALE' : 'PURCHASE'),
    quantity: item.quantity, direction: sales ? 'OUT' : 'IN', unitPrice: price,
    totalAmount: document.type === 'WAYBILL' ? net : total, date: document.date, userId: actor.id, createdAt: document.at,
  });
  return item;
}

function createOrderInvoice(db: DatabaseState, input: {
  tenantId: string; actor: Actor; warehouse: Warehouse; customerId: string; sales: boolean;
  lines: TradeLine[]; source: Pick<Invoice, 'sourceQuoteId' | 'sourceQuoteNo' | 'sourceOrderId' | 'sourceOrderNo'>;
  notes: string; zeroTotalReason?: string;
}) {
  const { tenantId, actor, warehouse, sales, source, notes } = input;
  const customer = db.customers.find(c => c.id === input.customerId && !c.deletedAt && isOwnedBy(c, tenantId));
  if (!customer) throw new OrderFulfillmentError('Cari kart bulunamadı.');
  if (!input.lines.length) throw new OrderFulfillmentError('Faturalanacak ürün bulunamadı.');
  const type = sales ? 'SALES' : 'PURCHASE';
  const { series, design } = resolveInvoiceChoices(db, tenantId, type, {}, actor.id);
  const invoiceNo = allocateInvoiceNumber(db, tenantId, series, () => storage.nextSequenceInTransaction(db, sales ? 'SALES_INVOICE' : 'PURCHASE_INVOICE'));
  const id = documentId('inv-'), at = new Date().toISOString(), date = at.slice(0, 10);
  const items = input.lines.map(line => ({
    ...postInventory(db, tenantId, warehouse, actor, sales, { id, number: invoiceNo, type: 'INVOICE', date, at }, line),
    invoiceId: id, vatIncluded: false,
  }));
  const subTotal = money(items.reduce((sum, it) => sum + it.lineTotal, 0));
  const totalVat = money(items.reduce((sum, it) => sum + it.vatAmount, 0));
  const totalDiscount = money(items.reduce((sum, it) => sum + it.discountAmount, 0));
  const grandTotal = money(subTotal + totalVat);
  assertZeroTotalAllowed(type, grandTotal, items.map(it => ({ ...it, productSalePrice: db.products.find(p => p.id === it.productId)?.salePrice ?? 0 })),
    input.zeroTotalReason, { role: actor.role, roleSlugs: actor.roleSlugs });
  const maturityDate = new Date(Date.parse(at) + (customer.maturityDays ?? 30) * 86_400_000).toISOString().slice(0, 10);
  const invoice: Invoice = {
    id, tenantId, companyId: tenantId, invoiceNo, type, status: 'ACTIVE', customerId: customer.id, customerCode: customer.code,
    customerTitle: customer.title, date, maturityDate, warehouseId: warehouse.id, items, subTotal, totalVat, totalDiscount, grandTotal,
    invoiceSeriesId: series?.id, invoiceDesignId: design?.id, paidAmount: 0, paymentStatus: 'UNPAID', paymentType: 'OPEN_ACCOUNT',
    notes, ...source, userId: actor.id, isDeleted: false, createdAt: at, updatedAt: at,
  };
  db.invoices.unshift(invoice);
  db.currentTransactions.push({
    id: documentId('ctx-'), tenantId, companyId: tenantId, customerId: customer.id, customerCode: customer.code, customerTitle: customer.title,
    documentNo: invoiceNo, documentType: sales ? 'SALES_INVOICE' : 'PURCHASE_INVOICE', date, maturityDate,
    debit: sales ? grandTotal : 0, credit: sales ? 0 : grandTotal, balance: 0, description: notes,
    relatedInvoiceId: id, userId: actor.id, createdAt: at,
  });
  storage.addAuditLog({ userId: actor.id, username: actor.username, companyId: tenantId, action: 'CREATE', module: 'FATURA',
    documentNo: invoiceNo, ipAddress: actor.ipAddress || '', details: notes });
  return invoice;
}

export function isWaybillInvoiced(db: DatabaseState, tenantId: string, waybill: Waybill) {
  if (!waybill.invoiceId) return waybill.status === 'INVOICED';
  const invoice = db.invoices.find(row => row.id === waybill.invoiceId && isOwnedBy(row, tenantId));
  return !invoice || activeInvoice(invoice);
}

export function orderFulfillment(db: DatabaseState, tenantId: string, order: Order) {
  const waybills = db.waybills.filter(w => w.sourceOrderId === order.id && isOwnedBy(w, tenantId) && w.status !== 'CANCELLED');
  const direct = db.invoices.filter(i => i.sourceOrderId === order.id && !i.sourceWaybillId && isOwnedBy(i, tenantId));
  const pendingWaybills = waybills.filter(w => !isWaybillInvoiced(db, tenantId, w));
  const archivedFulfillment = (order.status === 'SHIPPED' || order.status === 'COMPLETED') && !waybills.length && !direct.length;
  const lines = order.items.map((item, line) => {
    const ordered = item.orderedQuantity ?? item.quantity;
    if (ordered === undefined || !validQuantity(ordered, item.unit, true)) {
      throw new OrderFulfillmentError(`Sipariş sevk miktarı tanımlı değil: ${item.productName}.`);
    }
    const shipped = archivedFulfillment ? ordered : Math.min(ordered, Math.max(0, item.shippedQuantity ?? 0, ordered - (item.remainingQuantity ?? ordered)));
    return { line, label: item.productName, unit: item.unit, ordered, shipped, billed: 0, remaining: 0 };
  });

  // Older waybills only carry product/variant references. Allocate those rows in
  // their original order and respect the quantities recorded on the old order.
  function waybillQuantities(documents: Waybill[]) {
    const counts = lines.map(() => 0);
    for (const { items } of documents) {
      for (const item of items) {
        if (item.sourceOrderLine !== undefined && lines[item.sourceOrderLine]) {
          counts[item.sourceOrderLine] = roundStockQuantity(counts[item.sourceOrderLine] + item.quantity);
          continue;
        }
        let unassigned = item.quantity;
        for (const { line, ordered } of lines) {
          const orderItem = order.items[line];
          if (orderItem.productId !== item.productId || orderItem.variantId !== item.variantId) continue;
          const quantity = Math.min(Math.max(0, ordered - counts[line]), unassigned);
          counts[line] = roundStockQuantity(counts[line] + quantity);
          unassigned = roundStockQuantity(unassigned - quantity);
          if (unassigned <= 0) break;
        }
      }
    }
    return counts;
  }

  const shipments = waybillQuantities(waybills);
  const billedShipments = waybillQuantities(waybills.filter(w => !pendingWaybills.includes(w)));
  const directCounts = lines.map(() => 0);
  for (const inv of direct.filter(activeInvoice)) {
    for (const item of inv.items) {
      if (item.sourceOrderLine !== undefined && lines[item.sourceOrderLine]) {
        directCounts[item.sourceOrderLine] = roundStockQuantity(directCounts[item.sourceOrderLine] + item.quantity);
      }
    }
  }
  // Legacy invoices without line links represent a completed order.
  const legacyBilled = direct.some(inv => activeInvoice(inv) && inv.items.length && inv.items.every(item => item.sourceOrderLine === undefined));
  const legacyShipped = order.status === 'SHIPPED' && waybills.length > 0 && waybills.every(w => w.items.every(item => item.sourceOrderLine === undefined));
  for (const line of lines) {
    line.shipped = legacyShipped ? line.ordered : Math.min(line.ordered, Math.max(line.shipped, shipments[line.line]));
    line.billed = legacyBilled ? line.ordered : Math.min(line.ordered, roundStockQuantity(billedShipments[line.line] + directCounts[line.line]));
    line.remaining = legacyBilled ? 0 : Math.max(0, roundStockQuantity(line.ordered - line.shipped - directCounts[line.line]));
  }
  const status = order.status === 'PENDING' || order.status === 'CANCELLED' || archivedFulfillment ? order.status
    : lines.length && lines.every(row => row.billed >= row.ordered) ? 'COMPLETED'
    : lines.length && lines.every(row => row.remaining === 0) ? 'SHIPPED'
    : lines.some(row => row.shipped > 0) ? 'PARTIALLY_SHIPPED'
    : order.status === 'PREPARING' ? 'PREPARING' : 'CONFIRMED';
  const revision = createHash('sha256').update(JSON.stringify([order.updatedAt, status, lines, waybills.map(w => [w.id, w.invoiceId, w.status]), direct.map(i => [i.id, activeInvoice(i)])])).digest('hex');
  return {
    id: order.id, orderNo: order.orderNo, warehouseId: order.warehouseId, status, revision, lines,
    waybills: waybills.map(w => ({ id: w.id, number: w.waybillNo, billed: !pendingWaybills.includes(w), invoiceNo: w.invoiceNo })),
    invoices: direct.filter(activeInvoice).map(i => ({ id: i.id, number: i.invoiceNo })),
  };
}

type FulfillmentInput = {
  warehouseId?: unknown; lines?: unknown; shipQuantities?: unknown; expectedRevision?: unknown;
  shipmentDate?: string; carrierTitle?: string; driverName?: string; plateNumber?: string; zeroTotalReason?: string;
};

export function fulfillOrder(db: DatabaseState, tenantId: string, id: string, actor: Actor, action: 'SHIP' | 'INVOICE', input: FulfillmentInput) {
  const order = findOrder(db, id, tenantId);
  if (order.status === 'PENDING') throw new OrderFulfillmentError('Önce siparişi onaylayın.', 409);
  if (order.status === 'CANCELLED') throw new OrderFulfillmentError('İptal edilmiş sipariş işlenemez.', 409);
  const current = orderFulfillment(db, tenantId, order);
  if (input.lines !== undefined && typeof input.expectedRevision !== 'string') {
    throw new OrderFulfillmentError('Kısmi işlem için güncel sipariş miktarlarını yükleyin.');
  }
  if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) {
    throw new OrderFulfillmentError('Sipariş miktarları değişti. Güncel miktarları açıp tekrar deneyin.', 409);
  }
  const quantities = new Map<number, number>();
  function select(line: unknown, quantity: unknown) {
    if (typeof line !== 'number' || !Number.isSafeInteger(line) || !current.lines[line] || quantities.has(line)
      || typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity < 0) {
      throw new OrderFulfillmentError('Geçerli ve farklı sipariş satırları seçin.');
    }
    quantities.set(line, quantity);
  }
  if (input.lines !== undefined) {
    if (!Array.isArray(input.lines) || input.lines.length > current.lines.length) throw new OrderFulfillmentError('Geçerli sipariş satırları seçin.');
    for (const row of input.lines) select(row?.line, row?.quantity);
  } else if (input.shipQuantities !== undefined) {
    if (!input.shipQuantities || typeof input.shipQuantities !== 'object' || Array.isArray(input.shipQuantities)) throw new OrderFulfillmentError('Sevk miktarları geçersiz.');
    for (const [key, quantity] of Object.entries(input.shipQuantities)) {
      const matching = order.items.map((item, line) => ({ item, line })).filter(({ item }) => (item.id || item.productId) === key);
      select(matching.length === 1 ? matching[0].line : undefined, quantity);
    }
  } else {
    for (const row of current.lines) quantities.set(row.line, row.remaining);
  }

  const lines = [...quantities].filter(([, quantity]) => quantity > 0).map(([line, quantity]) => {
    const row = current.lines[line];
    if (!validQuantity(quantity, row.unit, true)) throw new OrderFulfillmentError(`Geçersiz miktar: ${row.label}.`);
    if (quantity > row.remaining) throw new OrderFulfillmentError(`Miktar kalanı aşıyor: ${row.label}. Kalan: ${row.remaining}.`, 409);
    return { ...order.items[line], quantity, sourceOrderLine: line };
  });
  if (!lines.length) throw new OrderFulfillmentError('İşlem yapılacak kalan ürün bulunamadı.', 409);
  const warehouse = orderWarehouse(db, tenantId, input.warehouseId, order.warehouseId);
  const sales = order.type === 'SALES_ORDER';
  const now = new Date().toISOString();
  const source = { sourceOrderId: order.id, sourceOrderNo: order.orderNo, sourceQuoteId: order.sourceQuoteId, sourceQuoteNo: order.sourceQuoteNo };
  let invoice: Invoice | undefined;
  let waybill: Waybill | undefined;
  if (action === 'INVOICE') {
    invoice = createOrderInvoice(db, { tenantId, actor, warehouse, customerId: order.customerId, sales, lines, source,
      notes: `${order.orderNo} numaralı siparişten faturalandırıldı.`, zeroTotalReason: input.zeroTotalReason });
  } else {
    const customer = db.customers.find(c => c.id === order.customerId && !c.deletedAt && isOwnedBy(c, tenantId));
    if (!customer) throw new OrderFulfillmentError('Cari kart bulunamadı.');
    const waybillNo = storage.nextSequenceInTransaction(db, 'WAYBILL');
    const id = documentId('wb-'), date = now.slice(0, 10), shipmentDate = input.shipmentDate || date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(shipmentDate) || !Number.isFinite(Date.parse(shipmentDate))) throw new OrderFulfillmentError('Geçerli bir sevk tarihi girin.');
    const items: WaybillItem[] = lines.map(line => {
      const { vatAmount: _vatAmount, discountAmount: _discountAmount, ...item } = postInventory(db, tenantId, warehouse, actor, sales, { id, number: waybillNo, type: 'WAYBILL', date: shipmentDate, at: now }, line);
      const orderLine = order.items[line.sourceOrderLine];
      const before = current.lines[line.sourceOrderLine];
      orderLine.shippedQuantity = roundStockQuantity(before.shipped + line.quantity);
      orderLine.remainingQuantity = roundStockQuantity(before.ordered - orderLine.shippedQuantity);
      return item;
    });
    waybill = { id, tenantId, waybillNo, type: sales ? 'SALES_DESPATCH' : 'PURCHASE_DESPATCH', customerId: customer.id, customerCode: customer.code,
      customerTitle: customer.title, date, shipmentDate, warehouseId: warehouse.id, status: 'PENDING', items, ...source, userId: actor.id,
      notes: `${order.orderNo} numaralı siparişten oluşturuldu.`, carrierTitle: input.carrierTitle, driverName: input.driverName, plateNumber: input.plateNumber,
      createdAt: now, updatedAt: now };
    db.waybills.unshift(waybill);
    storage.addAuditLog({ userId: actor.id, username: actor.username, companyId: tenantId, action: 'CREATE', module: 'IRSALIYE',
      documentNo: waybillNo, ipAddress: actor.ipAddress || '', details: waybill.notes! });
  }
  order.status = orderFulfillment(db, tenantId, order).status;
  order.updatedAt = now;
  return { order, waybill, invoice };
}
