import { storage } from '../db/storage';
import type { TenantEinvoiceSettings } from '../db/schema';
import { electronicDocumentSections, type ElectronicDocumentSection, type HizliProviderDocumentRow } from '../../src/data/hizliBilisimNavigation';
import { ensureTenantToken, invalidateTenantToken, resolveTenantWsCredentials } from './hizliTenantCredentialRegistry';
import { HizliConnectService } from './hizliConnectService';
import { outgoingRow } from './outgoingInvoiceImport';
import { textOf, findFirst, parseUblTree } from './ubl/ublTree';
import { prepareDocumentVisual, DocumentVisualError } from './documentVisualService';

export class HizliDirectoryConfigurationError extends Error {}

function readSettings(tenantId: string): TenantEinvoiceSettings {
  const db = storage.getState();
  const tenant = db.tenants.find(row => row.id === tenantId && !row.isArchived);
  const identifier = tenant?.taxNumber?.trim() || '';
  if (!/^\d{10,11}$/.test(identifier)) {
    throw new HizliDirectoryConfigurationError('Entegratör listesi için firma VKN/TCKN bilgisini kaydedin.');
  }
  const ownSettings = db.tenantEinvoiceSettings?.find(row => row.tenantId === tenantId);
  const webServiceOwner = process.env.HIZLI_BILISIM_TENANT_ID?.trim() || 'tnt-isbey';
  const ownsSharedAccount = tenantId === webServiceOwner && process.env.HIZLI_BILISIM_VKN?.trim() === identifier;
  if (ownSettings) {
    if (!['HIZLI', 'HIZLI_TEKNOLOJI'].includes(ownSettings.providerId) || ownSettings.status !== 'ACTIVE' ||
        ownSettings.senderIdentifier?.trim() !== identifier) {
      throw new HizliDirectoryConfigurationError('Seçili firmaya ait Hızlı Bilişim bağlantısını firma ayarlarından doğrulayın.');
    }
    if (!ownsSharedAccount && (!ownSettings.username?.trim() || !ownSettings.encryptedPassword)) {
      throw new HizliDirectoryConfigurationError('Hızlı Bilişim Ayarları bölümüne seçili firmanın web servis kullanıcı adı ve şifresini kaydedin.');
    }
    return ownSettings;
  }
  if (!ownsSharedAccount) {
    throw new HizliDirectoryConfigurationError('Hızlı Bilişim Ayarları bölümünden seçili firmanın web servis bağlantısını kaydedin.');
  }
  const now = new Date().toISOString();
  return {
    id: tenantId, tenantId, providerId: 'HIZLI_TEKNOLOJI', status: 'ACTIVE', senderIdentifier: identifier,
    environment: process.env.HIZLI_BILISIM_IS_TEST_MODE === 'false' ? 'PRODUCTION' : 'TEST',
    createdAt: now, updatedAt: now,
  };
}

const outgoingTypes = { 'outgoing-invoice': 2, 'outgoing-archive': 3, 'outgoing-despatch': 4 } as const;
const value = (input: unknown) => typeof input === 'string' ? input.trim() : typeof input === 'number' ? String(input) : '';

export function selectProviderDocumentRows(section: ElectronicDocumentSection, rows: unknown[]): HizliProviderDocumentRow[] {
  const { direction, service, type } = electronicDocumentSections[section];
  const selected: HizliProviderDocumentRow[] = [];
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const profile = value(raw.ProfileId ?? raw.ProfileID ?? raw.profileId).toUpperCase();
    const appType = Number(raw.AppType ?? raw.appType) || undefined;
    if (direction === 'INCOMING') {
      // GetDocumentReceiverAllList has its own type codes. Archive records,
      // when present in the inbox, are identified by their explicit profile.
      const kind = profile === 'EARSIVFATURA' ? 'EARSIV' :
        appType === 3 || (!appType && profile === 'TEMELIRSALIYE') ? 'EIRSALIYE' :
        appType === 1 || ['TEMELFATURA', 'TICARIFATURA', 'IHRACAT', 'KAMU', 'HAL'].includes(profile) ? 'EFATURA' : null;
      if (kind !== service) continue;
    } else {
      const expectedType = outgoingTypes[section as keyof typeof outgoingTypes];
      if (appType && appType !== expectedType) continue;
      if (profile && ((service === 'EARSIV') !== (profile === 'EARSIVFATURA') ||
          (type === 'DESPATCH') !== (profile === 'TEMELIRSALIYE'))) continue;
    }
    const row = outgoingRow(raw);
    if (!row.uuid && !row.number) continue;
    selected.push({
      number: row.number, uuid: row.uuid, date: row.date,
      counterparty: direction === 'INCOMING' ? value(raw.SenderTitle ?? raw.supplierTitle) || row.receiver : row.receiver,
      status: row.status || value(raw.Status ?? raw.EnvelopeStatus),
    });
  }
  return selected.sort((a, b) => b.date.localeCompare(a.date) || a.number.localeCompare(b.number));
}

export async function listHizliProviderDocuments(tenantId: string, section: ElectronicDocumentSection, startDate: string, endDate: string) {
  const settings = readSettings(tenantId);
  const isTest = settings.environment !== 'PRODUCTION';
  try {
    HizliConnectService.getBaseUrl(isTest);
    const credentials = resolveTenantWsCredentials(settings);
    if (credentials.source === 'env-default-firm' && tenantId !== (process.env.HIZLI_BILISIM_TENANT_ID?.trim() || 'tnt-isbey')) {
      throw new Error('Firma kimliği kullanılamıyor.');
    }
  } catch {
    throw new HizliDirectoryConfigurationError('Hızlı Bilişim bağlantı ayarlarını ve seçili ortamı kontrol edin.');
  }
  const { token } = await ensureTenantToken(settings, isTest, { verifySender: true, syncGlobal: false });
  const first = `${startDate}T00:00:00`;
  const last = `${endDate}T23:59:59`;
  const received = electronicDocumentSections[section].direction === 'INCOMING';
  const result = received
    ? await HizliConnectService.getDocumentReceiverAllList({ dateType: 'CreateDate', startDate: first, endDate: last }, token, isTest)
    : await HizliConnectService.getDocumentList({ appType: outgoingTypes[section as keyof typeof outgoingTypes], dateType: 'IssueDate',
        startDate: first, endDate: last, isNew: false, isDraft: false }, token, isTest);
  if ('error' in result && Number(result.error) === 401) invalidateTenantToken(tenantId, isTest);
  const rows = 'documents' in result ? result.documents : result.data?.documents ?? result.data;
  if (!result.success || !Array.isArray(rows)) throw new Error('Entegratör belge listesi alınamadı.');
  return { documents: selectProviderDocumentRows(section, rows), environment: settings.environment };
}

export async function getHizliProviderInvoiceVisual(tenantId: string, section: ElectronicDocumentSection, uuid: string) {
  const item = electronicDocumentSections[section];
  if (item.type !== 'INVOICE') throw new DocumentVisualError('Bu işlem fatura belgeleri içindir.', 400);
  const settings = readSettings(tenantId);
  const isTest = settings.environment !== 'PRODUCTION';
  const incoming = item.direction === 'INCOMING';
  const appType = item.service === 'EARSIV' ? 3 : incoming ? 1 : 2;
  const { token } = await ensureTenantToken(settings, isTest, { verifySender: true, syncGlobal: false });
  const result = await HizliConnectService.getDocumentFile(appType, uuid, 'XML', false, token, isTest);
  if (result.error === 401) invalidateTenantToken(tenantId, isTest);
  if (!result.success || !result.content) throw new DocumentVisualError('Faturanın XML dosyası entegratörden alınamadı.', 502);
  if (Buffer.byteLength(result.content, 'utf8') > 5 * 1024 * 1024) throw new DocumentVisualError('Fatura XML dosyası görüntüleme sınırını aşıyor.', 413);
  const tree = parseUblTree(result.content);
  const party = findFirst(tree.root, incoming ? 'AccountingCustomerParty' : 'AccountingSupplierParty');
  const ownIdentifier = textOf(findFirst(party, 'PartyIdentification'), 'ID');
  const profile = textOf(tree.root, 'ProfileID');
  if (!tree.ok || tree.root?.name !== 'Invoice' || textOf(tree.root, 'UUID')?.toLowerCase() !== uuid.toLowerCase() ||
      ownIdentifier !== settings.senderIdentifier || (!!profile && (profile === 'EARSIVFATURA') !== (item.service === 'EARSIV'))) {
    throw new DocumentVisualError('Belge, seçili firma, yön veya fatura türüyle eşleşmiyor.', 404);
  }
  return { ...prepareDocumentVisual(result.content, item.service, tenantId, incoming, true), xmlSource: 'provider' as const };
}
