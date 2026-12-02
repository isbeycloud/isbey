import { randomUUID } from 'node:crypto';
import type { DatabaseState, Waybill } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';
import type { DespatchSection, HizliProviderDocumentRow } from '../../src/data/hizliBilisimNavigation';
import { normalizeEttn, validEttn, type outgoingRow } from './outgoingInvoiceImport';
import { parseUblDocument } from './ubl/ublParser';
import { XmlValidatorService } from './ubl/xmlValidatorService';
import { DocumentStorageService } from './documentStorageService';
import { findFirst, parseUblTree } from './ubl/ublTree';
import { validQuantity } from '../../src/utils/quantityUnits';

type ListedDocument = ReturnType<typeof outgoingRow>;
type Transfer = NonNullable<HizliProviderDocumentRow['transfer']>;
const key = (text: string | undefined) => text?.trim().toUpperCase() || '';
const digits = (text: string | undefined) => text?.replace(/\D/g, '') || '';
const date = (value: string | undefined) => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

export class DespatchImportError extends Error {}

export function despatchListEligible(section: DespatchSection, row: ListedDocument) {
  return validEttn(row.uuid) && !!row.number && !row.blocked && (section === 'incoming-despatch' || row.transferable);
}

function localDespatch(db: DatabaseState, tenantId: string, section: DespatchSection, row: ListedDocument) {
  const incoming = section === 'incoming-despatch';
  const type = incoming ? 'PURCHASE_DESPATCH' : 'SALES_DESPATCH';
  const waybills = db.waybills.filter(waybill => waybill.type === type && isOwnedBy(waybill, tenantId));
  const entries = (db.electronicDocuments || []).filter(doc => doc.tenantId === tenantId && doc.documentType === 'DESPATCH'
    && doc.documentDirection === (incoming ? 'INCOMING' : 'OUTGOING') && normalizeEttn(doc.uuid) === row.uuid);
  const linked = waybills.filter(waybill => normalizeEttn(waybill.providerDespatch?.uuid) === row.uuid
    || entries.some(doc => doc.internalDocumentId === waybill.id));
  const conflict = waybills.some(waybill => !linked.includes(waybill) &&
    (key(waybill.waybillNo) === key(row.number) || (!!row.localReference && (waybill.id === row.localReference || key(waybill.waybillNo) === key(row.localReference)))));
  if (linked.length > 1 || conflict || entries.some(doc => doc.internalDocumentId && !linked.some(w => w.id === doc.internalDocumentId))
    || linked.some(w => w.status === 'CANCELLED' || (w.providerDespatch && normalizeEttn(w.providerDespatch.uuid) !== row.uuid))) {
    throw new DespatchImportError('ETTN veya belge numarası mevcut ERP kaydıyla çakışıyor. İrsaliyeyi inceleyin.');
  }
  return linked[0];
}

export function despatchTransferState(db: DatabaseState, tenantId: string, section: DespatchSection, row: ListedDocument): Transfer {
  if (!despatchListEligible(section, row)) return { state: 'review', issue: 'ETTN veya entegratör durumu aktarıma uygun değil.' };
  try {
    const waybill = localDespatch(db, tenantId, section, row);
    if (waybill?.providerDespatch) return { state: 'done', waybillId: waybill.id };
    return { state: 'ready', ...(waybill ? { issue: 'Mevcut kayda özgün XML bağlanacak.' } : {}) };
  } catch (e) {
    if (!(e instanceof DespatchImportError)) throw e;
    return { state: 'review', issue: e.message };
  }
}

export function readDespatchForTransfer(xml: string, section: DespatchSection, row: ListedDocument, companyIdNumber: string) {
  if (!xml || Buffer.byteLength(xml, 'utf8') > 5 * 1024 * 1024 || !XmlValidatorService.validateIncomingXml(xml).safe) {
    throw new DespatchImportError('İrsaliyenin XML dosyası güvenlik veya boyut denetiminden geçemedi.');
  }
  const doc = parseUblDocument(xml);
  const own = section === 'incoming-despatch' ? doc.customer : doc.supplier;
  if (doc.kind !== 'DESPATCH' || doc.errors.length || normalizeEttn(doc.uuid) !== row.uuid ||
    key(doc.documentNo) !== key(row.number) || own.taxNumber !== companyIdNumber ||
    (doc.profile && doc.profile !== 'TEMELIRSALIYE') || !date(doc.issueDate)) {
    throw new DespatchImportError('XML; seçilen irsaliye, ETTN, yön veya firma bilgileriyle eşleşmedi.');
  }
  if (!doc.lines.length || doc.lines.some(line => !line.name || !line.unitName || !validQuantity(line.quantity, line.unitName))) {
    throw new DespatchImportError('İrsaliyenin ürün satırları veya miktarları okunamadı.');
  }
  return doc;
}

export function archiveProviderDespatch(db: DatabaseState, tenantId: string, userId: string, section: DespatchSection,
  row: ListedDocument, doc: ReturnType<typeof readDespatchForTransfer>, xml: string) {
  const existing = localDespatch(db, tenantId, section, row);
  const incoming = section === 'incoming-despatch';
  let xmlStoragePath: string;
  try { xmlStoragePath = DocumentStorageService.saveOriginalDespatch(tenantId, row.uuid, incoming, xml); }
  catch { throw new DespatchImportError('Özgün XML arşive yazılamadı veya arşivdeki içerikle eşleşmedi. ERP kaydı değiştirilmedi.'); }
  const now = new Date().toISOString();
  if (incoming) {
    const inbox = db.incomingDespatches ||= [];
    const source = inbox.find(record => isOwnedBy(record, tenantId) && normalizeEttn(record.uuid) === row.uuid);
    if (!source || source.status === 'UNREADABLE') {
      const parsed = { status: 'RECEIVED' as const, parseErrors: undefined, parseWarnings: doc.warnings,
        despatchNo: doc.documentNo, supplierTaxNumber: doc.supplier.taxNumber, supplierTitle: doc.supplier.title,
        issueDate: doc.issueDate, xmlStoragePath, items: doc.lines.map(line => ({
          id: randomUUID(), incomingDespatchId: source?.uuid || row.uuid, name: line.name, quantity: line.quantity, unit: line.unitName,
          supplierProductCode: line.sellerProductCode, barcode: line.barcode,
        })), updatedAt: now };
      if (source) Object.assign(source, parsed);
      else inbox.unshift({ ...parsed, id: randomUUID(), tenantId, uuid: row.uuid, documentKind: 'DESPATCH', receivedAt: now, createdAt: now });
    }
  }
  if (existing) {
    if (existing.providerDespatch) return { waybill: existing, outcome: 'done' as const };
    existing.providerDespatch = { uuid: row.uuid };
    existing.updatedAt = now;
    return { waybill: existing, outcome: 'imported' as const };
  }
  const party = incoming ? doc.supplier : doc.customer;
  const identity = party.taxNumber;
  const match = /^\d{10,11}$/.test(identity) ? db.customers.filter(c => isOwnedBy(c, tenantId) && c.active !== false && !c.deletedAt
    && (digits(c.taxNumber) === identity || digits(c.nationalId) === identity)) : [];
  const customer = match.length === 1 ? match[0] : undefined;
  const shipped = findFirst(parseUblTree(xml).root, 'ActualDespatchDate')?.text;
  const waybill: Waybill = {
    id: randomUUID(), tenantId, type: incoming ? 'PURCHASE_DESPATCH' : 'SALES_DESPATCH', waybillNo: doc.documentNo,
    providerDespatch: { uuid: row.uuid, archiveOnly: true }, customerId: customer?.id || '', customerCode: customer?.code || '',
    customerTitle: party.title || customer?.title || identity || row.receiver, date: doc.issueDate, shipmentDate: date(shipped) ? shipped! : '',
    warehouseId: '', status: 'PENDING', userId, createdAt: now, updatedAt: now, notes: 'Hızlı Bilişim e-İrsaliye arşiv kaydı.',
    items: doc.lines.map(line => ({ id: randomUUID(), productId: '', productName: line.name, productCode: line.sellerProductCode || '',
      unit: line.unitName, quantity: line.quantity, unitPrice: 0, vatRate: 0, lineTotal: 0 })),
  };
  db.waybills.unshift(waybill);
  return { waybill, outcome: 'imported' as const };
}
