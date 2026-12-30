import { createHash } from 'node:crypto';
import { storage } from '../db/storage';
import { ensureTenantToken } from './hizliTenantCredentialRegistry';
import { HizliConnectService } from './hizliConnectService';
import { insertOutgoingInvoice, inspectOutgoingMatches, outgoingErpState, outgoingRow, OutgoingImportError, readOutgoingInvoice } from './outgoingInvoiceImport';
import type { TransferActor } from './invoiceTransferOperations';
import type { IncomingTransferPreview, IncomingTransferResult, InvoiceCardMatches } from '../../src/types/invoiceTransfer';
import { DocumentStorageService } from './documentStorageService';
import type { createOutgoingMatchingRobot } from './outgoingMatchingRobot';

export function historyDates(startDate: unknown, endDate: unknown): startDate is string {
  const date = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
  return date(startDate) && date(endDate) && startDate <= endDate && Date.parse(endDate) - Date.parse(startDate) <= 92 * 86400000;
}

export function outgoingSettings(tenantId: string) {
  const db = storage.getState();
  const settings = db.tenantEinvoiceSettings?.find(s => s.tenantId === tenantId);
  // Yalnız açıkça kapatılmış entegrasyon reddedilir; bayrağı hiç yazılmamış
  // aktif bağlantı çalışır (görüntüleyicideki seçim kilidinin kök nedeni).
  if (!settings || !['HIZLI', 'HIZLI_TEKNOLOJI'].includes(settings.providerId) || settings.integrationEnabled === false || settings.status !== 'ACTIVE') throw new OutgoingImportError('Seçili firmanın Hızlı Bilişim entegrasyonu aktif değil.');
  const tenant = db.tenants.find(t => t.id === tenantId && !t.isArchived);
  if (!tenant || !/^\d{10,11}$/.test(tenant.taxNumber || '') || tenant.taxNumber !== settings.senderIdentifier) throw new OutgoingImportError('Firma VKN/TCKN bilgisi entegratör gönderici kimliğiyle eşleşmiyor.');
  return settings;
}

export async function outgoingList(appType: number, startDate: string, endDate: string, token: string, isTest: boolean) {
  const result = await HizliConnectService.getDocumentList({ appType, dateType: 'IssueDate', startDate: `${startDate}T00:00:00`, endDate: `${endDate}T23:59:59`, isNew: false, isDraft: false }, token, isTest);
  if (!result.success || !Array.isArray(result.documents)) throw new Error('Entegratör belge listesi alınamadı.');
  return result.documents.map(outgoingRow);
}

export async function prepareOutgoingTransfer(tenantId: string, startDate: string, endDate: string) {
  const settings = outgoingSettings(tenantId);
  if (settings.environment !== 'PRODUCTION') throw new OutgoingImportError('Test belgeleri ERP’ye aktarılamaz.');
  const { token } = await ensureTenantToken(settings, false);
  const history = await outgoingList(2, startDate, endDate, token, false);
  return { settings, token, history };
}

type OutgoingContext = Awaited<ReturnType<typeof prepareOutgoingTransfer>>;
type MatchAccess = { matchCustomer?: boolean; matchProduct?: boolean };

function outgoingSelection(uuid: string, context: OutgoingContext) {
  const matches = context.history.filter(row => row.uuid === uuid);
  if (matches.length !== 1 || !matches[0].transferable) throw new OutgoingImportError('Belge tekil ve başarılı durumda doğrulanamadı.');
  return matches[0];
}

async function loadOutgoingXml(row: ReturnType<typeof outgoingRow>, { token, settings }: OutgoingContext) {
  const file = await HizliConnectService.getDocumentFile(2, row.uuid, 'XML', false, token, false);
  if (!file.success) throw new Error('Fatura XML’i alınamadı.');
  return { xml: file.content, parsed: readOutgoingInvoice(file.content, row, settings.senderIdentifier, 2) };
}

function outgoingRevision(xml: string, check: ReturnType<typeof inspectOutgoingMatches>) {
  return createHash('sha256').update(xml).update(JSON.stringify([check.customer?.id, check.customer?.code,
    [...check.productMatches].map(([lineNo, product]) => [lineNo, product.id, product.code, product.unit])])).digest('hex');
}

export async function previewOutgoingInvoice(tenantId: string, uuid: string, context: OutgoingContext,
  access: MatchAccess, matches?: InvoiceCardMatches, robot?: ReturnType<typeof createOutgoingMatchingRobot>): Promise<IncomingTransferPreview> {
  const listed = context.history.find(row => row.uuid === uuid);
  const summary = { id: uuid, number: listed?.number || uuid, date: listed?.date || '', supplier: listed?.receiver || '',
    currency: 'TRY', declared: null, computed: null, suggestion: '' };
  try {
    const row = outgoingSelection(uuid, context);
    const db = storage.getState();
    const state = outgoingErpState(db, tenantId, uuid, row.number, row.localReference);
    if (state === 'EXISTS') return { ...summary, state: 'done', revision: null, issue: 'Belge zaten ERP’de.' };
    if (state === 'CONFLICT') throw new OutgoingImportError('ERP kaydıyla çakışma var.');
    const { xml, parsed } = await loadOutgoingXml(row, context);
    const check = inspectOutgoingMatches(storage.getState(), tenantId, parsed.doc, access, matches, robot);
    return { ...summary, supplier: parsed.doc.customer.title || summary.supplier, currency: parsed.doc.currency, declared: parsed.payable,
      computed: parsed.payable, state: check.ready ? 'ready' : 'review', revision: check.ready ? outgoingRevision(xml, check) : null,
      issue: check.ready ? 'Aktarıma hazır' : 'Cari veya ürün eşleşmesi gerekli', matching: check.matching,
      robotMatches: robot ? check.robotMatches : undefined };
  } catch (error) {
    return { ...summary, state: 'review', revision: null, issue: error instanceof OutgoingImportError ? error.message : 'Fatura XML’i alınamadı.' };
  }
}

export async function transferOutgoingItem(tenantId: string, actor: TransferActor, uuid: string,
  context: OutgoingContext, verify = () => {}, approved?: { revision: string; matches?: InvoiceCardMatches; access: MatchAccess }): Promise<IncomingTransferResult> {
  const { settings } = context;
  const row = outgoingSelection(uuid, context);
  const state = outgoingErpState(storage.getState(), tenantId, uuid, row.number, row.localReference);
  if (state === 'EXISTS') return { id: uuid, outcome: 'done', invoiceNo: row.number, message: 'Belge zaten ERP’de.' };
  if (state === 'CONFLICT') throw new OutgoingImportError('ERP kaydıyla çakışma var.');
  const { xml, parsed } = await loadOutgoingXml(row, context);
  const outcome = await storage.runTransactionForTenant(tenantId, draft => {
    verify();
    const current = outgoingSettings(tenantId);
    if (current.id !== settings.id || current.senderIdentifier !== settings.senderIdentifier ||
        current.environment !== settings.environment || current.updatedAt !== settings.updatedAt) {
      throw new OutgoingImportError('Firma bağlantısı değişti. Belge listesini yeniden sorgulayın.');
    }
    let links;
    if (approved) {
      const check = inspectOutgoingMatches(draft, tenantId, parsed.doc, approved.access, approved.matches);
      if (!check.ready || !check.customer || approved.revision !== outgoingRevision(xml, check)) {
        throw new OutgoingImportError('Belge veya eşleşme değişti. Önizlemeyi yenileyin.');
      }
      links = { customer: check.customer, productMatches: check.productMatches };
    }
    const result = insertOutgoingInvoice(draft, tenantId, actor.id, row, parsed, links);
    if (result === 'IMPORTED') DocumentStorageService.saveOriginalInvoice(tenantId, uuid, xml);
    if (result === 'IMPORTED') storage.addAuditLog({ userId: actor.id, username: actor.name,
      tenantId, companyId: tenantId, action: 'IMPORT', module: 'INVOICE', documentNo: row.number,
      details: `Giden e-belge toplu ERP aktarımı (ETTN: ${uuid}).`, ipAddress: '' });
    return result === 'IMPORTED' ? 'imported' : 'done';
  });
  return { id: uuid, outcome, invoiceNo: row.number, message: outcome === 'imported' ? 'ERP satış kaydı oluşturuldu.' : 'Belge zaten ERP’de.' };
}
