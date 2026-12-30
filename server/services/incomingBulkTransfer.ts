import { createHash } from 'node:crypto';
import { storage } from '../db/storage';
import type { Customer, DatabaseState, IncomingInvoice, Product } from '../db/schema';
import { isOwnedBy, writableWarehouses } from '../security/tenantOwnership';
import { IncomingInvoiceService } from './incomingInvoiceService';
import { discountPercentForLine, draftSupplierFromDocument } from './ubl/incomingDocumentMapper';
import { DocumentStorageService } from './documentStorageService';
import { childrenOf, parseUblTree, textOf } from './ubl/ublTree';
import { isForeignCurrency, normalizeCurrency } from './currencyCashRegister';
import type { InvoiceCardMatches, InvoiceMatchingReview } from '../../src/types/invoiceTransfer';
import { canMatchInvoiceCustomer, canMatchInvoiceProduct, invoiceTaxIdentifiers } from '../../src/utils/invoiceCardMatching';

export const TRANSFER_BATCH_SIZE = 20;
const cents = (amount: number) => Math.round(amount * 100);
const key = (value: string | undefined) => (value || '').trim().normalize('NFKD')
  .replace(/\p{M}/gu, '').toUpperCase().replace(/\s+/g, ' ');
const sameDocument = (value: string | undefined, uuid: string) =>
  !!value && !!uuid && key(value).replace(/^URN:UUID:/, '') === key(uuid).replace(/^URN:UUID:/, '');
const hash = (...values: string[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const activeCard = (card: { active?: boolean; deletedAt?: string }) => card.active !== false && !card.deletedAt;

export function readIncomingXmlRate(tenantId: string, record: IncomingInvoice, currency: string) {
  if (!isForeignCurrency(currency) || !record.xmlStoragePath) return undefined;
  const xml = DocumentStorageService.readXml(tenantId, record.xmlStoragePath);
  if (!xml) return undefined;
  const root = parseUblTree(xml).root;
  const rates = childrenOf(root, 'PricingExchangeRate').filter(rate =>
    normalizeCurrency(textOf(rate, 'SourceCurrencyCode')) === currency &&
    !!textOf(rate, 'TargetCurrencyCode') && normalizeCurrency(textOf(rate, 'TargetCurrencyCode')) === 'TRY');
  if (rates.length !== 1) return undefined;
  const rate = textOf(rates[0], 'CalculationRate') ?? '';
  const exchangeRate = Number(rate);
  if (!/^\d+(\.\d+)?$/.test(rate) || !Number.isFinite(exchangeRate) || exchangeRate <= 0) return undefined;
  const date = textOf(rates[0], 'Date');
  return { documentCurrency: currency, exchangeRate, rateDate: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined,
    rateSource: 'Fatura XML' };
}

export type IncomingCardAccess = { supplier: boolean; product: boolean; matchCustomer?: boolean; matchProduct?: boolean };

export function inspectIncomingTransfer(tenantId: string, record: IncomingInvoice, cards: IncomingCardAccess = { supplier: false, product: false }, matches?: InvoiceCardMatches) {
  const info = { id: record.id, number: record.invoiceNo, date: record.issueDate,
    supplier: record.supplierTitle, currency: record.currency, declared: record.declaredPayable ?? null,
    exchangeRate: null as number | null, declaredTry: null as number | null };
  const matching: InvoiceMatchingReview = { lines: [] };
  const stop = (state: 'review' | 'done', issue: string, suggestion: string) =>
    ({ ...info, state, issue, suggestion, matching, transfer: null, revision: null, computed: null, newSupplier: null, newProducts: [] });
  if (record.status === 'CONVERTED_TO_PURCHASE') return stop('done', 'Alışa işlendi', '');
  if (!['RECEIVED', 'ACCEPTED'].includes(record.status)) {
    return stop('review', 'Belge durumu aktarımı engelliyor', 'Gelen belgelerde kaynak durumu ve belge içeriğini kontrol edin.');
  }
  const db = storage.getState();
  const duplicate = db.invoices.some(inv => isOwnedBy(inv, tenantId) && inv.type === 'PURCHASE' &&
    (sameDocument(inv.eInvoiceUUID, record.uuid) || key(inv.invoiceNo) === key(record.invoiceNo) ||
      (record.uuid && (inv.notes || '').toLowerCase().includes(record.uuid.toLowerCase()))));
  if (duplicate) return stop('review', 'İlişkili alış faturası var', 'ETTN ve fatura numarasını mevcut alış kaydıyla karşılaştırın.');
  let plan;
  try { plan = IncomingInvoiceService.getIngestionPlan(record.id, tenantId); }
  catch { return stop('review', 'XML açılamadı', 'Belgenin XML içeriğini yeniden senkronize edin.'); }
  const { document: doc, totals } = plan;
  info.supplier = doc.supplier.title || info.supplier;
  info.declared = totals.declaredPayable ?? null;
  if (!sameDocument(doc.uuid, record.uuid) || key(doc.documentNo) !== key(record.invoiceNo) ||
      !doc.supplier.taxNumber || doc.errors.length || plan.blockedReason) {
    return stop('review', 'Kaynak belge doğrulanamadı', 'ETTN, fatura numarası ve XML ayrıştırma uyarılarını inceleyin.');
  }
  const tenant = db.tenants.find(company => company.id === tenantId);
  if (!tenant?.taxNumber || doc.customer.taxNumber !== tenant.taxNumber.replace(/\D/g, '')) {
    return stop('review', 'Alıcı kimliği eşleşmiyor', 'XML alıcı kimliği ile aktif firmanın VKN/TCKN kaydını karşılaştırın.');
  }
  // 2026-12-30: Toptan ret kaldırıldı. Bilinen tipler (SATIS/IADE/TEVKIFAT/
  // TEVKIFATIADE/ISTISNA dahil) kodlarıyla birlikte aktarılabilir; ÖTV gibi
  // KDV dışı vergiler belgenin kendi ödenecek tutarına dahil yazılır (onay
  // motoru maliyete ekler). Bilinmeyen tip ve sınıflandırılamayan vergi
  // yine inceleme ister — uydurma hesap yapılmaz.
  const bilinenTipler = ['SATIS', 'IADE', 'TEVKIFAT', 'TEVKIFATIADE', 'ISTISNA'];
  const belgeTipi = doc.typeCode || 'SATIS';
  if (!bilinenTipler.includes(belgeTipi) || doc.taxBreakdown?.unclassifiedTaxTotal) {
    return stop('review', 'Özel belge türü veya vergi', 'İstisna, iade, tevkifat ve özel vergi kalemlerini belge detayında kontrol edin.');
  }
  const documentCurrency = normalizeCurrency(doc.currency);
  info.currency = documentCurrency;
  let currencyConversion;
  if (documentCurrency !== 'TRY') {
    try { currencyConversion = readIncomingXmlRate(tenantId, record, documentCurrency); }
    catch { return stop('review', 'XML kuru okunamadı', 'Belge detayında kaynağı inceleyin.'); }
    if (!currencyConversion) return stop('review', 'Doğrulanabilir XML kuru yok', 'Belgede kaynak para biriminden TL’ye tek bir fiyat kuru bulunmalı.');
    info.exchangeRate = currencyConversion.exchangeRate;
  }
  const rate = currencyConversion?.exchangeRate ?? 1;
  const taxNumber = doc.supplier.taxNumber;
  if (!/^\d{10,11}$/.test(taxNumber)) return stop('review', 'Tedarikçi kimliği geçersiz', 'Belgedeki tedarikçi VKN/TCKN bilgisini kontrol edin.');
  const customers = db.customers.filter(c => isOwnedBy(c, tenantId));
  const candidates = customers.filter(c => invoiceTaxIdentifiers(c).includes(taxNumber));
  const manualSupplier = matches?.customerId ? customers.find(c => c.id === matches.customerId) : undefined;
  const supplier = matches?.customerId
    ? (cards.matchCustomer && manualSupplier && canMatchInvoiceCustomer(manualSupplier, taxNumber) && (!candidates.length || candidates.includes(manualSupplier)) ? manualSupplier : undefined)
    : (candidates.length === 1 && canMatchInvoiceCustomer(candidates[0], taxNumber) ? candidates[0] : undefined);
  const canCreateSupplier = !candidates.length && !!(cards.supplier && doc.supplier.title?.trim());
  const supplierIssue = supplier ? '' : matches?.customerId ? 'Seçilen cari kartı bu tedarikçiye uygun değil.' : candidates.length
    ? 'Tedarikçi kimliği veya cari kartı çakışıyor' : 'Tedarikçi cari kartı eşleşmiyor';
  if (!supplier || matches?.customerId) matching.party = { title: info.supplier, taxNumber, issue: supplierIssue,
    canCreate: canCreateSupplier, matchedLabel: supplier && `${supplier.code} · ${supplier.title}` };
  const supplierId = supplier?.id || 'cust-ubl-' + hash(tenantId, doc.supplier.taxNumber).slice(0, 24);
  if (db.customers.some(c => c.id === supplierId && (!supplier || c !== supplier))) {
    return stop('review', 'Tedarikçi kimliği çakışıyor', 'Mevcut cari kartını inceleyin.');
  }
  const supplierDraft = !supplier && canCreateSupplier && !matches?.customerId ? draftSupplierFromDocument(doc, tenant) : null;
  const warehouses = writableWarehouses(db.warehouses, tenantId);
  let computed = 0;
  const lines: { lineNo: string; productId: string }[] = [];
  const newProducts = new Map<string, Pick<Product, 'id' | 'code' | 'name' | 'unit' | 'purchasePrice' | 'vatRate'>>();
  const products = db.products.filter(p => isOwnedBy(p, tenantId));
  const choices = new Map(matches?.lines?.map(line => [line.lineNo, line.productId]));
  if ([...choices.keys()].some(lineNo => !plan.lines.some(entry => entry.line.lineNo === lineNo))) {
    return stop('review', 'Seçilen kalem bulunamadı', 'Eşleşmeleri güncel belge üzerinden tekrar kontrol edin.');
  }
  let productIssue = '';
  for (const entry of plan.lines) {
    const { line, product } = entry;
    const discount = discountPercentForLine(line) ?? 0;
    const marketCode = line.sellerProductCode || line.barcode;
    const sourceCode = marketCode || line.buyerProductCode || line.manufacturerProductCode;
    const choice = choices.get(line.lineNo);
    const describe = (issue: string, canCreate = false, matchedLabel?: string) => matching.lines.push({ lineNo: line.lineNo, name: line.name,
      code: sourceCode, unit: line.unitName, issue, canCreate, matchedLabel });
    // Historic code-less imports already used the supplier, Turkish name and unit tuple.
    const legacyKey = (value: string) => value.trim().toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');
    const productHash = sourceCode ? hash(doc.supplier.taxNumber, key(line.name), key(line.unitName), key(sourceCode))
      : hash(doc.supplier.taxNumber, legacyKey(line.name), legacyKey(line.unitName));
    const generatedCode = 'UBL-' + productHash.slice(0, 20).toUpperCase();
    const generated = products.filter(p => p.code === generatedCode);
    const matched = product && products.find(p => p.id === product.id);
    const stock = choice ? products.find(p => p.id === choice && canMatchInvoiceProduct(p, line.unitName)) : generated[0] || matched;
    if (choice && (!cards.matchProduct || !stock)) {
      describe('Seçilen stok kartı aktif, varyantsız ve aynı birimde olmalı.');
      productIssue ||= 'Seçilen ürün kartı uygun değil';
      continue;
    }
    if (!choice && (generated.length > 1 || (stock && (!activeCard(stock) || stock.variants?.length || key(stock.unit) !== key(line.unitName))) ||
        (generated[0] && key(generated[0].name) !== key(line.name)) ||
        (!generated.length && stock && (entry.confidence !== 'HIGH' || (entry.matchedBy === 'SELLER_CODE' && key(stock.name) !== key(line.name)))) ||
        (marketCode && entry.matchedBy !== 'SAVED_MAPPING' &&
          products.filter(p => activeCard(p) &&
            [p.code, p.barcode].some(code => key(code) === key(marketCode))).length > 1))) {
      describe('Otomatik stok eşleşmesi güvenilir değil.');
      productIssue ||= 'Ürün eşleşmesi kontrolü';
      continue;
    }
    if (![line.quantity, line.unitPrice, line.vatRate, discount].every(Number.isFinite) ||
        line.quantity <= 0 || line.unitPrice < 0 || line.vatRate < 0 || discount > 100) {
      return stop('review', 'Geçersiz kalem tutarı', 'Miktar, birim fiyat ve iskonto değerlerini inceleyin.');
    }
    const unitPrice = currencyConversion ? Math.round(line.unitPrice * rate * 1e6) / 1e6 : line.unitPrice;
    const raw = line.quantity * unitPrice;
    const net = raw - raw * (discount / 100);
    // 2026-12-30: ÖTV satır tutarı belgeyle birebir (kur varsa çevrilir);
    // motor ÖTV'yi KDV matrahına eklediği için hesap motorla aynı sırada:
    // matrah = net + ÖTV, KDV = matrah × oran, tevkifat KDV üzerinden.
    const otvDoc = (line.otherTaxes || []).find(t => t.code === '0071' || /özel tüketim|ötv/i.test(t.name));
    const otvAmount = otvDoc
      ? (currencyConversion ? Math.round(otvDoc.amount * rate * 100) / 100 : otvDoc.amount)
      : 0;
    const vatBase = net + otvAmount;
    // 2026-12-30: Tevkifat ödenecek tutardan düşülür — belgede kodu olan
    // satırda pay = net KDV × (belgedeki tevkifat yüzdesi). Yüzde belgeden
    // gelir; belgeyle eşleşmezse tutar farkı kapısı aşağıda durdurur.
    const lineVat = vatBase * line.vatRate / 100;
    const lineWithholding = line.withholdingRate !== undefined
      ? lineVat * (line.withholdingRate / 100)
      : 0;
    computed += vatBase + lineVat - lineWithholding;
    if (stock) {
      if (choice) describe('', false, `${stock.code} · ${stock.name}`);
      lines.push({ lineNo: line.lineNo, productId: stock.id });
      continue;
    }
    if (!cards.product || !key(line.name) || !key(line.unitName) ||
        products.some(p => key(p.barcode) === generatedCode || (marketCode && [p.code, p.barcode].some(code => key(code) === key(marketCode))))) {
      describe('Uygun stok kartı bulunamadı.');
      productIssue ||= 'Yeni ürün kartı gerekiyor';
      continue;
    }
    const id = 'prod-ubl-' + hash(tenantId, generatedCode).slice(0, 24);
    if (db.products.some(p => p.id === id)) return stop('review', 'Ürün kimliği çakışıyor', 'Mevcut stok kartını inceleyin.');
    if (!newProducts.has(id)) newProducts.set(id, { id, code: generatedCode, name: line.name,
      unit: line.unitName, purchasePrice: unitPrice, vatRate: line.vatRate });
    describe('Otomatik stok eşleşmesi bulunamadı.', true);
    lines.push({ lineNo: line.lineNo, productId: id });
  }
  if (!supplier && !supplierDraft) return stop('review', supplierIssue, 'Tedarikçi cari kartını eşleştirin.');
  if (productIssue) return stop('review', productIssue, 'Ürün kartlarını eşleştirin ve tekrar doğrulayın.');
  if (warehouses.length !== 1) return stop('review', 'Hedef depo belirsiz', 'Belge detayından hedef depoyu seçin.');
  if (!lines.length || new Set(lines.map(l => l.lineNo)).size !== lines.length ||
      info.declared === null || info.declared <= 0 || !Number.isSafeInteger(cents(info.declared * rate)) ||
      !Number.isSafeInteger(cents(computed)) || cents(computed) <= 0) {
    return stop('review', 'Toplam doğrulanamadı', 'XML satırlarını ve ödenecek toplamı kontrol edin.');
  }
  info.declaredTry = cents(info.declared * rate) / 100;
  const difference = cents(computed) - cents(info.declaredTry);
  if (Math.abs(difference) > 10) {
    return { ...stop('review', 'Tutar farkı 0,10 TL’yi aşıyor', 'İskonto, KDV ve satır toplamlarını karşılaştırın.'),
      computed: cents(computed) / 100 };
  }
  const decisions = { supplierId, warehouseId: warehouses[0].id, lines, currencyConversion,
    expectedGrandTotalCents: cents(computed), skipCurrencyCashRegister: true, learnProductMappings: false };
  const productDrafts = [...newProducts.values()];
  const transfer = { decisions, supplierDraft, productDrafts };
  const revision = createHash('sha256').update(JSON.stringify([tenantId, record.id, record.uuid,
    record.updatedAt, decisions, info.declared, doc.supplier, doc.lines])).digest('hex');
  return { ...info, state: 'ready' as const, issue: difference ? 'Yuvarlama farkı' : 'Aktarıma hazır',
    suggestion: difference ? 'Fark 0,10 TL sınırında. Kayıt hesaplanan tutarla oluşur.' : '',
    computed: cents(computed) / 100, transfer, revision, matching,
    newSupplier: supplierDraft?.title ?? null, newProducts: productDrafts.map(({ code, name }) => ({ code, name })) };
}

export function createIncomingTransferCards(draft: DatabaseState, tenantId: string,
    transfer: NonNullable<ReturnType<typeof inspectIncomingTransfer>['transfer']>, userId: string, username: string) {
  const now = new Date().toISOString();
  const entry = (module: string, code: string) => storage.addAuditLog({ tenantId, companyId: tenantId, userId,
    username, action: 'CREATE', module, documentNo: code, details: 'Toplu gelen e-Fatura aktarımında oluşturuldu.', ipAddress: '' });
  if (transfer.supplierDraft) {
    const code = storage.nextSequenceInTransaction(draft, 'CUSTOMER_SUPPLIER');
    if (draft.customers.some(c => isOwnedBy(c, tenantId) && c.code === code)) throw new Error('Tedarikçi kodu çakıştı.');
    const supplier = { ...transfer.supplierDraft, id: transfer.decisions.supplierId, tenantId, code, currency: 'TRY',
      createdAt: now, updatedAt: now } as Customer;
    draft.customers.push(supplier);
    entry('CUSTOMER', code);
  }
  for (const product of transfer.productDrafts) {
    draft.products.push({ ...product, tenantId, barcode: product.code, warehouseId: transfer.decisions.warehouseId,
      salePrice: 0, currentStock: 0, stock: 0, criticalStock: 0, active: true, createdAt: now, updatedAt: now } as Product);
    entry('PRODUCT', product.code);
  }
}
