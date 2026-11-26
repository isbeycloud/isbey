import { storage } from '../db/storage';
import { ensureTenantToken } from './hizliTenantCredentialRegistry';
import { HizliConnectService } from './hizliConnectService';
import { insertOutgoingInvoice, outgoingErpState, outgoingRow, OutgoingImportError, readOutgoingInvoice } from './outgoingInvoiceImport';
import type { TransferActor } from './invoiceTransferOperations';
import type { IncomingTransferResult } from '../../src/types/invoiceTransfer';

export function historyDates(startDate: unknown, endDate: unknown): startDate is string {
  const date = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
  return date(startDate) && date(endDate) && startDate <= endDate && Date.parse(endDate) - Date.parse(startDate) <= 92 * 86400000;
}

export function outgoingSettings(tenantId: string) {
  const db = storage.getState();
  const settings = db.tenantEinvoiceSettings?.find(s => s.tenantId === tenantId);
  if (!settings || !['HIZLI', 'HIZLI_TEKNOLOJI'].includes(settings.providerId) || !settings.integrationEnabled || settings.status !== 'ACTIVE') throw new OutgoingImportError('Seçili firmanın Hızlı Bilişim entegrasyonu aktif değil.');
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

export async function transferOutgoingItem(tenantId: string, actor: TransferActor, uuid: string,
  context: Awaited<ReturnType<typeof prepareOutgoingTransfer>>, verify = () => {}): Promise<IncomingTransferResult> {
  const { settings, token, history } = context;
  const matches = history.filter(row => row.uuid === uuid);
  if (matches.length !== 1 || !matches[0].transferable) throw new OutgoingImportError('Belge tekil ve başarılı durumda doğrulanamadı.');
  const row = matches[0];
  const state = outgoingErpState(storage.getState(), tenantId, uuid, row.number, row.localReference);
  if (state === 'EXISTS') return { id: uuid, outcome: 'done', invoiceNo: row.number, message: 'Belge zaten ERP’de.' };
  if (state === 'CONFLICT') throw new OutgoingImportError('ERP kaydıyla çakışma var.');
  const file = await HizliConnectService.getDocumentFile(2, uuid, 'XML', false, token, false);
  if (!file.success) throw new Error('Fatura XML’i alınamadı.');
  const parsed = readOutgoingInvoice(file.content, row, settings.senderIdentifier, 2);
  const outcome = await storage.runTransactionForTenant(tenantId, draft => {
    verify();
    const current = outgoingSettings(tenantId);
    if (current.id !== settings.id || current.senderIdentifier !== settings.senderIdentifier ||
        current.environment !== settings.environment || current.updatedAt !== settings.updatedAt) {
      throw new OutgoingImportError('Firma bağlantısı değişti. Belge listesini yeniden sorgulayın.');
    }
    const result = insertOutgoingInvoice(draft, tenantId, actor.id, row, parsed);
    if (result === 'IMPORTED') storage.addAuditLog({ userId: actor.id, username: actor.name,
      tenantId, companyId: tenantId, action: 'IMPORT', module: 'INVOICE', documentNo: row.number,
      details: `Giden e-belge toplu ERP aktarımı (ETTN: ${uuid}).`, ipAddress: '' });
    return result === 'IMPORTED' ? 'imported' : 'done';
  });
  return { id: uuid, outcome, invoiceNo: row.number, message: outcome === 'imported' ? 'ERP satış kaydı oluşturuldu.' : 'Belge zaten ERP’de.' };
}
