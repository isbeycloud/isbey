import { storage } from '../db/storage';
import type { DespatchSection } from '../../src/data/hizliBilisimNavigation';
import type { IncomingTransferResult } from '../../src/types/invoiceTransfer';
import { HizliConnectService } from './hizliConnectService';
import { invalidateTenantToken } from './hizliTenantCredentialRegistry';
import { fetchHizliDirectory, HizliDirectoryConfigurationError, providerRowsForSection, readHizliDirectorySettings } from './hizliDocumentDirectory';
import { archiveProviderDespatch, DespatchImportError, despatchListEligible, despatchTransferState, readDespatchForTransfer } from './despatchArchiveService';
import type { TransferActor } from './invoiceTransferOperations';

function productionSettings(tenantId: string) {
  try {
    const settings = readHizliDirectorySettings(tenantId);
    if (settings.environment !== 'PRODUCTION' || settings.integrationEnabled === false) {
      throw new DespatchImportError('Yalnızca etkin canlı bağlantıdan gelen irsaliyeler ERP’ye aktarılabilir.');
    }
    return settings;
  } catch (error) {
    if (error instanceof HizliDirectoryConfigurationError) throw new DespatchImportError(error.message);
    throw error;
  }
}

export async function prepareDespatchTransfer(tenantId: string, section: DespatchSection, startDate: string, endDate: string) {
  const settings = productionSettings(tenantId);
  try {
    const { token, rows } = await fetchHizliDirectory(settings, section, startDate, endDate);
    return { section, settings, token, rows: providerRowsForSection(section, rows) };
  } catch (error) {
    if (error instanceof HizliDirectoryConfigurationError) throw new DespatchImportError(error.message);
    throw error;
  }
}

export async function transferDespatchItem(tenantId: string, actor: TransferActor, uuid: string,
  context: Awaited<ReturnType<typeof prepareDespatchTransfer>>, verify: () => void): Promise<IncomingTransferResult> {
  const { section, settings, token, rows } = context;
  const matches = rows.filter(entry => entry.row.uuid === uuid);
  if (matches.length !== 1 || !despatchListEligible(section, matches[0].row)) {
    throw new DespatchImportError('İrsaliye seçili entegratör listesinde tekil ve uygun durumda doğrulanamadı.');
  }
  const [{ row }] = matches;
  const currentState = despatchTransferState(storage.getState(), tenantId, section, row);
  if (currentState.state === 'done') return { id: uuid, outcome: 'done', waybillNo: row.number, message: 'İrsaliye ve özgün XML zaten ERP’de.' };
  if (currentState.state === 'review') throw new DespatchImportError(currentState.issue!);
  const file = await HizliConnectService.getDocumentFile(section === 'incoming-despatch' ? 3 : 4, uuid, 'XML', false, token, false);
  if (file.error === 401) invalidateTenantToken(tenantId, false);
  if (!file.success || !file.content) throw new Error('İrsaliye XML’i entegratörden alınamadı.');
  const doc = readDespatchForTransfer(file.content, section, row, settings.senderIdentifier);
  const result = await storage.runTransactionForTenant(tenantId, draft => {
    verify();
    const current = productionSettings(tenantId);
    if (current.id !== settings.id || current.senderIdentifier !== settings.senderIdentifier || current.updatedAt !== settings.updatedAt) {
      throw new DespatchImportError('Firma bağlantısı değişti. İrsaliyeyi yeniden sorgulayın.');
    }
    const imported = archiveProviderDespatch(draft, tenantId, actor.id, section, row, doc, file.content);
    if (imported.outcome === 'imported') storage.addAuditLog({ userId: actor.id, username: actor.name,
      tenantId, companyId: tenantId, action: 'IMPORT', module: 'IRSALIYE', documentNo: imported.waybill.waybillNo,
      details: `Hızlı Bilişim e-İrsaliye ERP aktarımı (ETTN: ${uuid}).`, ipAddress: '' });
    return imported;
  });
  return { id: uuid, outcome: result.outcome, waybillNo: result.waybill.waybillNo,
    message: result.outcome === 'imported' ? 'İrsaliye özgün XML ile ERP’ye kaydedildi.' : 'İrsaliye ve özgün XML zaten ERP’de.' };
}
