import { randomUUID } from 'node:crypto';
import type { DatabaseState, Invoice } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';
import { parseUblDocument } from './ubl/ublParser';
import { XmlValidatorService } from './ubl/xmlValidatorService';
import { canMatchInvoiceCustomer, canMatchInvoiceProduct, invoiceTaxIdentifiers } from '../../src/utils/invoiceCardMatching';
import type { InvoiceCardMatches, InvoiceMatchingReview } from '../../src/types/invoiceTransfer';
import type { Customer, Product } from '../db/schema';
import { matchOutgoingProductIdentifiers, OUTGOING_IMPORT_NOTE, type createOutgoingMatchingRobot } from './outgoingMatchingRobot';

export const normalizeEttn = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase().replace(/^urn:uuid:/, '') : '';
export const validEttn = (value: string) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(value);
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const numberKey = (value: unknown) => text(value).toUpperCase();

export function outgoingRow(value: unknown) {
  const d = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const uuid = normalizeEttn(d.UUID ?? d.uuid ?? d.DocumentUUID ?? d.documentUUID);
  const number = text(d.DocumentId ?? d.documentId ?? d.InvoiceNumber);
  const date = text(d.DocumentDate ?? d.documentDate ?? d.IssueDate ?? d.issueDate);
  const receiver = text(d.TargetTitle ?? d.ReceiverTitle ?? d.receiverTitle);
  const status = text(d.StatusDescription ?? d.statusDescription ?? d.StatusExp ?? d.EnvelopeExp ?? d.Status);
  const envelope = d.EnvelopeStatus ?? d.envelopeStatus;
  const envelopeStatus = String(envelope ?? '').trim();
  const statusText = [status, d.StatusExp, d.EnvelopeExp, d.Status].map(text).join(' ').toLocaleLowerCase('tr-TR');
  const blocked = !!d.CancelDate || [d.IsCancelled, d.IsCanceled, d.IsDraft, d.IsRejected].some(v => v === true || v === 1 || v === 'true' || v === '1') || /iptal|\bred\b|redd|başarısız|hata|taslak|cancel|reject|fail|error|draft/.test(statusText);
  // BAŞARI zarfı: 1300 (GİB'e iletildi) VE 14000 (imzalama tamamlandı —
  // canlı ölçüm docs/51: Status 12 + EnvelopeStatus 14000). Yalnız 1300
  // kabul etmek tamamlanmış belgeleri "aktarılamaz" gösteriyordu.
  const transferable = validEttn(uuid) && !!number && ['1300', '14000'].includes(envelopeStatus) && !blocked;
  return { uuid, number, date, receiver, status, envelopeStatus, transferable, blocked, localReference: text(d.LocalReferenceId) };
}

export function outgoingErpState(db: DatabaseState, tenantId: string, uuid: string, number: string, localReference = '') {
  return outgoingErpRecord(db, tenantId, uuid, number, localReference).state;
}

export function outgoingErpRecord(db: DatabaseState, tenantId: string, uuid: string, number: string, localReference = '') {
  const sameNumber = (value: unknown) => !!number && numberKey(value) === numberKey(number);
  const sameUuid = (value: unknown) => validEttn(uuid) && normalizeEttn(value) === uuid;
  const invoices = db.invoices.filter(inv => isOwnedBy(inv, tenantId) && (inv.type === 'SALES' || inv.type === 'RETAIL_POS'));
  const electronic = (db.electronicDocuments || []).filter(d => d.tenantId === tenantId && d.documentDirection === 'OUTGOING' && (sameUuid(d.uuid) || sameNumber(d.documentNumber)));
  const byUuid = invoices.find(inv => sameUuid(inv.eInvoiceUUID));
  const linked = invoices.find(inv => electronic.some(d => sameUuid(d.uuid) && d.internalDocumentId === inv.id));
  const local = localReference && invoices.find(inv => inv.id === localReference || numberKey(inv.invoiceNo) === numberKey(localReference));
  const byNumber = invoices.find(inv => sameNumber(inv.invoiceNo) || (!!number && (inv.notes || '').includes(`[e-Connect GİB No: ${number} |`)));
  const existing = byUuid || linked || (byNumber && !byNumber.eInvoiceUUID ? byNumber : undefined);
  if (existing && !existing.isDeleted && existing.status !== 'CANCELLED') return { state: 'EXISTS', invoiceId: existing.id } as const;
  if (existing || byNumber || local || electronic.some(d => !!d.internalDocumentId) || db.currentTransactions.some(t => isOwnedBy(t, tenantId) && sameNumber(t.documentNo) && t.documentType === 'SALES_INVOICE')) return { state: 'CONFLICT' } as const;
  return { state: 'MISSING' } as const;
}

export class OutgoingImportError extends Error {}
const fail = (message: string): never => { throw new OutgoingImportError(message); };
const cents = (value: number) => Math.round(value * 100);

export function readOutgoingInvoice(xml: string, row: ReturnType<typeof outgoingRow>, sender: string, appType: number) {
  if (!xml.trim() || !XmlValidatorService.validateIncomingXml(xml).safe) fail('Faturanın XML dosyası doğrulanamadı. ERP kaydı oluşturulmadı.');
  const doc = parseUblDocument(xml);
  if (doc.kind !== 'INVOICE' || doc.errors.length || normalizeEttn(doc.uuid) !== row.uuid || numberKey(doc.documentNo) !== numberKey(row.number) || doc.supplier.taxNumber !== sender) fail('XML; seçilen belge, ETTN veya firma bilgileriyle eşleşmedi.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(doc.issueDate) || !Number.isFinite(Date.parse(doc.issueDate))) fail('Fatura tarihi okunamadı.');
  if (doc.typeCode !== 'SATIS' || doc.currency !== 'TRY' || !['TEMELFATURA', 'TICARIFATURA'].includes(doc.profile || '') || appType !== 2) fail('Bu aktarım TL cinsinden standart giden e-Faturaları destekler. Belgeyi ERP’ye elle işleyin.');
  const payable = doc.monetaryTotals?.payableAmount;
  const net = doc.lines.reduce((sum, line) => sum + line.lineTotal, 0);
  const vat = doc.lines.reduce((sum, line) => sum + line.vatAmount, 0);
  // 2026-12-30: Tevkifatlı belgede ödenecek = net + KDV − tevkifat. Tevkifat
  // belgeden okunur; tutar bu düşümle eşleşiyorsa belge aktarılabilir.
  const withheld = doc.taxBreakdown?.withholdingTotal
    ?? doc.lines.reduce((sum, line) => sum + (line.withholdingAmount ?? 0), 0);
  // 2026-12-30: ÖTV (0071) belgede ödenen tutara DAHİLDİR ve satır/kayıt
  // modelinde taşınır; ÖTV DIŞI tanımlanamayan vergilerde aktarım durur.
  const isOtv = (t: NonNullable<typeof doc.taxBreakdown>['otherTaxes'][number]) =>
    t.code === '0071' || /özel tüketim|\bötv\b/i.test(t.name);
  const otvTaxes = (doc.taxBreakdown?.otherTaxes ?? []).filter(isOtv);
  const unsupportedTaxes = (doc.taxBreakdown?.otherTaxes ?? []).filter(t => !isOtv(t));
  const otv = otvTaxes.reduce((sum, t) => sum + t.amount, 0);
  if (typeof payable !== 'number' || !Number.isFinite(payable) || payable <= 0 || cents(payable) !== cents(net + vat + otv - withheld) ||
      unsupportedTaxes.length || doc.taxBreakdown?.unclassifiedTaxTotal ||
      !doc.lines.length || doc.lines.some(l => !l.name || ![l.quantity, l.unitPrice, l.lineTotal, l.vatAmount, l.vatRate].every(Number.isFinite) || l.quantity <= 0 || Math.min(l.unitPrice, l.lineTotal, l.vatAmount, l.vatRate) < 0)) fail('Belge tutarları standart satış kaydıyla uyuşmuyor. Otomatik aktarım yapılmadı.');
  return { doc, payable: payable!, net: cents(net) / 100, vat: cents(vat) / 100, withheld: cents(withheld) / 100, otv: cents(otv) / 100 };
}

export function inspectOutgoingMatches(db: DatabaseState, tenantId: string, doc: ReturnType<typeof readOutgoingInvoice>['doc'],
  access: { matchCustomer?: boolean; matchProduct?: boolean }, matches?: InvoiceCardMatches,
  robot?: ReturnType<typeof createOutgoingMatchingRobot>) {
  const matching: InvoiceMatchingReview = { lines: [] };
  const robotMatches: InvoiceCardMatches = {};
  const identifier = doc.customer.taxNumber;
  const customers = db.customers.filter(card => isOwnedBy(card, tenantId));
  const exact = customers.filter(card => invoiceTaxIdentifiers(card).includes(identifier));
  const requestedCustomer = matches?.customerId ? customers.find(card => card.id === matches.customerId) : undefined;
  const standardCustomer = matches?.customerId
    ? (access.matchCustomer && requestedCustomer && canMatchInvoiceCustomer(requestedCustomer, identifier) && (!exact.length || exact.includes(requestedCustomer)) ? requestedCustomer : undefined)
    : (exact.length === 1 && canMatchInvoiceCustomer(exact[0], identifier) ? exact[0] : undefined);
  const rememberedCustomer = robot && access.matchCustomer && !matches?.customerId && !exact.length ? robot.customer(identifier) : undefined;
  const suggestedCustomer = rememberedCustomer?.card && customers.find(card =>
    card.id === rememberedCustomer.card?.id && canMatchInvoiceCustomer(card, identifier));
  const customer = standardCustomer || suggestedCustomer;
  if (suggestedCustomer) robotMatches.customerId = suggestedCustomer.id;
  if (!customer || matches?.customerId || (robot && access.matchCustomer)) matching.party = {
    title: doc.customer.title, taxNumber: identifier,
    issue: customer ? '' : rememberedCustomer?.issue || (matches?.customerId ? 'Seçilen cari kartı bu alıcıya uygun değil.'
      : 'Alıcı için tek bir uygun cari kartı bulunamadı.'),
    matchedLabel: customer && `${customer.code} · ${customer.title}`,
    matchedBy: customer ? matches?.customerId ? 'manual' : rememberedCustomer?.reason || 'tax-id' : undefined,
  };

  const choices = new Map(matches?.lines?.map(line => [line.lineNo, line.productId]));
  const lineNumbers = new Set(doc.lines.map(line => line.lineNo));
  if (lineNumbers.size !== doc.lines.length || [...choices.keys()].some(lineNo => !lineNumbers.has(lineNo))) {
    fail('Belge satır numaraları değişti veya tekil değil. Önizlemeyi yenileyin.');
  }
  const products = db.products.filter(card => isOwnedBy(card, tenantId));
  const productMatches = new Map<string, Product>();
  const newLines: NonNullable<InvoiceCardMatches['lines']> = [];
  for (const line of doc.lines) {
    const requested = choices.get(line.lineNo);
    const code = line.sellerProductCode || line.barcode || line.manufacturerProductCode;
    const direct = requested ? undefined : matchOutgoingProductIdentifiers(products, line);
    const inferred = robot && access.matchProduct && direct && !direct.card && !direct.issue ? robot.product(line, identifier) : undefined;
    const suggestedProduct = inferred?.card && products.find(card =>
      card.id === inferred.card?.id && canMatchInvoiceProduct(card, line.unitName));
    const product = requested && access.matchProduct
      ? products.find(card => card.id === requested && canMatchInvoiceProduct(card, line.unitName))
      : direct?.card || suggestedProduct;
    if (product) productMatches.set(line.lineNo, product);
    if (suggestedProduct) newLines.push({ lineNo: line.lineNo, productId: suggestedProduct.id });
    if (!product || requested || (robot && access.matchProduct)) matching.lines.push({
      lineNo: line.lineNo, name: line.name, code, unit: line.unitName,
      issue: product ? '' : requested ? 'Seçilen stok kartı aktif, varyantsız ve aynı birimde olmalı.'
        : direct?.issue || inferred?.issue || 'Güvenilir otomatik stok eşleşmesi bulunamadı.',
      matchedLabel: product && `${product.code} · ${product.name}`,
      matchedBy: product ? requested ? 'manual' : direct?.reason || inferred?.reason : undefined,
    });
  }
  if (newLines.length + choices.size > 500) fail('Belgedeki manuel ve robot eşleşmeleri 500 satır sınırını aşıyor.');
  if (newLines.length) robotMatches.lines = newLines;
  return { customer, productMatches, matching, robotMatches, ready: !!customer && productMatches.size === doc.lines.length };
}

export function insertOutgoingInvoice(db: DatabaseState, tenantId: string, userId: string, row: ReturnType<typeof outgoingRow>, parsed: ReturnType<typeof readOutgoingInvoice>,
    links?: { customer: Customer; productMatches: Map<string, Product> }) {
  const state = outgoingErpState(db, tenantId, row.uuid, row.number, row.localReference);
  if (state === 'EXISTS') return 'EXISTS' as const;
  if (state === 'CONFLICT') fail('Bu ETTN veya belge numarasıyla ilişkili eski bir kayıt var. Çift kayıt oluşmaması için aktarım durduruldu.');
  const { doc, payable, net, vat, withheld, otv } = parsed;
  const identifier = doc.customer.taxNumber;
  const matches = /^\d{10,11}$/.test(identifier) ? db.customers.filter(c => isOwnedBy(c, tenantId) && c.active !== false && !c.deletedAt && c.taxNumber?.replace(/\D/g, '') === identifier) : [];
  if (!links && (matches.length !== 1 || (matches[0].currency || 'TRY') !== 'TRY')) fail('Alıcının VKN/TCKN bilgisiyle eşleşen tek bir aktif TL cari kartı bulunmalı. Cari kartı kontrol edip tekrar aktarın.');
  const customer = links?.customer ?? matches[0];
  const id = randomUUID(), now = new Date().toISOString();
  const invoice: Invoice = {
    id, tenantId, companyId: tenantId, invoiceNo: doc.documentNo, type: 'SALES', status: 'ACTIVE',
    customerId: customer.id, customerCode: customer.code, customerTitle: doc.customer.title || customer.title,
    date: doc.issueDate, maturityDate: doc.issueDate, subTotal: net, totalVat: vat, grandTotal: payable,
    ...(withheld > 0 ? { totalWithholding: withheld, payableVat: Math.round((vat - withheld) * 100) / 100 } : {}),
    totalDiscount: doc.lines.reduce((sum, l) => sum + (l.discountAmount ?? 0), 0),
    paidAmount: 0, paymentStatus: 'UNPAID', paymentType: 'OPEN_ACCOUNT', currency: 'TRY', exchangeRate: 1,
    warehouseId: '', notes: OUTGOING_IMPORT_NOTE,
    invoiceProfile: doc.profile as Invoice['invoiceProfile'], invoiceCategory: 'SATIS', recipientTaxNumber: identifier,
    eInvoiceUUID: row.uuid, eInvoiceStatus: 'SENT',
    // 2026-12-30: Zarf kodu belgede okunan değerdir (1300/14000) — sabit 1300
    // yazılmaz; satıcıya ulaşmış belge yanlış kodla gösterilmez.
    gibStatusCode: Number(row.envelopeStatus) || 1300, gibStatusDescription: row.status,
    userId, isDeleted: false, createdAt: now, updatedAt: now,
    items: doc.lines.map(l => ({ id: randomUUID(), invoiceId: id, productId: links?.productMatches.get(l.lineNo)?.id || '',
      productCode: links?.productMatches.get(l.lineNo)?.code || l.sellerProductCode || '', productName: l.name,
      quantity: l.quantity, unit: l.unitName, unitPrice: l.unitPrice, discount1: l.discountRate ?? 0, discount2: 0, discountAmount: l.discountAmount ?? 0,
      vatRate: l.vatRate, vatAmount: l.vatAmount, vatIncluded: false, lineTotal: l.lineTotal, lineGrandTotal: l.grossLineTotal,
      // 2026-12-30: Satır vergi kodları belgeden taşınır (oran 0-1).
      ...(l.vatExemptionReasonCode ? { exemptionReasonCode: l.vatExemptionReasonCode } : {}),
      ...(l.withholdingCode ? { withholdingCode: l.withholdingCode } : {}),
      ...(l.withholdingRate !== undefined ? { withholdingRate: l.withholdingRate / 100, withholdingAmount: l.withholdingAmount ?? 0 } : {}),
      // 2026-12-30: Satır ÖTV'si belgeden taşınır (oran yoksa tutar/matrah).
      ...(() => {
        const lineOtv = (l.otherTaxes || []).find(t => t.code === '0071' || /özel tüketim|\bötv\b/i.test(t.name));
        if (!lineOtv) return {};
        const rate = lineOtv.rate !== undefined ? lineOtv.rate
          : l.lineTotal > 0 ? Math.round((lineOtv.amount / l.lineTotal) * 100 * 1e6) / 1e6 : undefined;
        return {
          otvAmount: lineOtv.amount,
          ...(rate !== undefined ? { otvRate: rate } : {}),
        };
      })(),
      ...(l.lotNumbers?.length ? { lotNo: l.lotNumbers[0] } : {}),
      ...(l.serialNumbers?.length ? { serialNumbers: l.serialNumbers } : {}),
      ...(l.expiryDate ? { expiryDate: l.expiryDate } : {}),
      ...(l.productionDate ? { productionDate: l.productionDate } : {}),
    })),
  };
  db.invoices.push(invoice);
  db.currentTransactions.push({ id: randomUUID(), tenantId, companyId: tenantId, customerId: customer.id, customerCode: customer.code, customerTitle: customer.title,
    documentNo: doc.documentNo, documentType: 'SALES_INVOICE', date: doc.issueDate, maturityDate: doc.issueDate, debit: payable, credit: 0, balance: 0,
    relatedInvoiceId: id, description: 'Hızlı Bilişim giden fatura aktarımı', userId, createdAt: now });
  return 'IMPORTED' as const;
}
