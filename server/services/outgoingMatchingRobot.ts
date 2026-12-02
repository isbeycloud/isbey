import type { Customer, DatabaseState, Product } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';
import { canMatchInvoiceCustomer, canMatchInvoiceProduct, invoiceUnitKey } from '../../src/utils/invoiceCardMatching';
import type { InvoiceMatchReason } from '../../src/types/invoiceTransfer';
import type { ParsedUblLine } from '../../src/types';

export const OUTGOING_IMPORT_NOTE = 'Hızlı Bilişim’den ERP’ye aktarıldı. Stok veya tahsilat kaydı oluşturulmadı.';

type Match<T> = { card?: T; reason?: InvoiceMatchReason; issue?: string };
const codeKey = (value?: string | null) => value?.trim().toUpperCase() || '';
const nameKey = (name: string, unit: string) =>
  JSON.stringify([name.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR'), invoiceUnitKey(unit)]);
const historyKey = (identifier: string, name: string, unit: string) => `${identifier}:${nameKey(name, unit)}`;

function remember(index: Map<string, Set<string>>, key: string, id: string) {
  const values = index.get(key) || new Set<string>();
  values.add(id);
  index.set(key, values);
}

export function matchOutgoingProductIdentifiers(products: Product[], line: ParsedUblLine): Match<Product> {
  const identifiers = new Set([line.sellerProductCode, line.barcode, line.manufacturerProductCode].map(codeKey).filter(Boolean));
  if (!identifiers.size) return {};
  const candidates = products.filter(card => identifiers.has(codeKey(card.code)) || identifiers.has(codeKey(card.barcode)));
  if (!candidates.length) return {};
  if (candidates.length > 1) return { issue: 'Belgedeki kod veya barkod birden fazla stok kartına uyuyor.' };
  return canMatchInvoiceProduct(candidates[0], line.unitName) ? { card: candidates[0], reason: 'product-code' }
    : { issue: 'Kodu eşleşen stok kartı bu satırın birimine veya kart koşullarına uymuyor.' };
}

export function createOutgoingMatchingRobot(db: DatabaseState, tenantId: string) {
  const customers = new Map(db.customers.filter(card => isOwnedBy(card, tenantId)).map(card => [card.id, card]));
  const products = new Map(db.products.filter(card => isOwnedBy(card, tenantId)).map(card => [card.id, card]));
  const currentNames = new Map<string, Set<string>>();
  const customerHistory = new Map<string, Set<string>>();
  const productHistory = new Map<string, Set<string>>();

  for (const card of products.values()) {
    if (card.name && card.unit && canMatchInvoiceProduct(card, card.unit)) remember(currentNames, nameKey(card.name, card.unit), card.id);
  }
  // These rows already link verified source lines to ERP cards at transfer approval.
  for (const invoice of db.invoices) {
    if (!isOwnedBy(invoice, tenantId) || invoice.type !== 'SALES' || invoice.status === 'CANCELLED' || invoice.isDeleted ||
        !invoice.eInvoiceUUID || invoice.notes !== OUTGOING_IMPORT_NOTE) continue;
    const identifier = invoice.recipientTaxNumber;
    if (!identifier) continue;
    if (invoice.customerId) remember(customerHistory, identifier, invoice.customerId);
    for (const item of invoice.items || []) {
      if (item.productId && item.productName && item.unit) remember(productHistory, historyKey(identifier, item.productName, item.unit), item.productId);
    }
  }
  return {
    customer(identifier: string): Match<Customer> {
      const ids = customerHistory.get(identifier);
      if (!ids) return {};
      if (ids.size > 1) return { issue: 'Bu VKN/TCKN geçmişte birden fazla cari kartla eşleştirilmiş.' };
      const card = customers.get([...ids][0]);
      return card && canMatchInvoiceCustomer(card, identifier) ? { card, reason: 'history' }
        : { issue: 'Önceden eşleştirilen cari kart artık bu alıcıya uygun değil.' };
    },
    product(line: ParsedUblLine, identifier: string): Match<Product> {
      const key = nameKey(line.name, line.unitName);
      const approved = productHistory.get(historyKey(identifier, line.name, line.unitName));
      const ids = approved || currentNames.get(key);
      if (!ids) return {};
      if (ids.size > 1) return { issue: approved
        ? 'Bu ürün ve birim geçmişte birden fazla stok kartıyla eşleştirilmiş.'
        : 'Aynı ürün adı ve birimde birden fazla aktif stok kartı var.' };
      const card = products.get([...ids][0]);
      return card && canMatchInvoiceProduct(card, line.unitName) ? { card, reason: approved ? 'history' : 'name-unit' }
        : { issue: 'Önceden eşleştirilen stok kartı artık bu satıra uygun değil.' };
    },
  };
}
