import { storage } from '../db/storage';
import type { TenantEinvoiceSettings } from '../db/schema';
import { electronicDocumentSections, type ElectronicDocumentSection, type HizliProviderDocumentList, type HizliProviderDocumentRow } from '../../src/data/hizliBilisimNavigation';
import { ensureTenantToken, invalidateTenantToken, resolveTenantWsCredentials } from './hizliTenantCredentialRegistry';
import { HizliConnectService } from './hizliConnectService';
import { normalizeEttn, outgoingErpRecord, outgoingRow, validEttn } from './outgoingInvoiceImport';
import { isOwnedBy } from '../security/tenantOwnership';
import { textOf, findFirst, parseUblTree } from './ubl/ublTree';
import { prepareDocumentVisual, DocumentVisualError } from './documentVisualService';
import { despatchTransferState } from './despatchArchiveService';
import { DocumentStorageService } from './documentStorageService';
import { hizliConnectionSummary } from './hizliBilisim/hizliPortfolioSettings';
import { normalizeTaxIdentifier } from '../../src/utils/taxIdentifiers';

export class HizliDirectoryConfigurationError extends Error {
  constructor(message: string, readonly code?: 'HIZLI_WS_CREDENTIALS_REQUIRED') { super(message); }
}

export function readHizliDirectorySettings(tenantId: string): TenantEinvoiceSettings {
  const db = storage.getState();
  const tenant = db.tenants.find(row => row.id === tenantId && !row.isArchived);
  const identifier = normalizeTaxIdentifier(tenant?.taxNumber);
  if (!identifier) {
    throw new HizliDirectoryConfigurationError('Entegratör listesi için firma VKN/TCKN bilgisini kaydedin.');
  }
  const ownSettings = db.tenantEinvoiceSettings?.find(row => row.tenantId === tenantId);
  const webServiceOwner = process.env.HIZLI_BILISIM_TENANT_ID?.trim() || 'tnt-isbey';
  const ownsSharedAccount = tenantId === webServiceOwner && process.env.HIZLI_BILISIM_VKN?.trim() === identifier;
  const hasSharedCredentials = ownsSharedAccount && !!(process.env.HIZLI_BILISIM_WS_USERNAME && process.env.HIZLI_BILISIM_WS_PASSWORD &&
    process.env.HIZLI_BILISIM_API_KEY?.trim() && process.env.HIZLI_BILISIM_SECRET_KEY?.trim());
  const requestPortalCredentials = () => {
    if (ownSettings?.environment === 'PRODUCTION' && process.env.HIZLI_BILISIM_ALLOW_PROD !== 'true') {
      return new HizliDirectoryConfigurationError('Hızlı Bilişim canlı ortamı sunucuda kapalı. Platform yöneticinize bildirin.');
    }
    const connection = hizliConnectionSummary(db, tenantId, ownSettings);
    if (!connection.secretKeyConfigured || connection.apiKeySource === 'missing') {
      return new HizliDirectoryConfigurationError('Hızlı Bilişim sunucu entegrasyon anahtarları eksik. Platform yöneticinize bildirin.');
    }
    return new HizliDirectoryConfigurationError('Firmanın Hızlı Bilişim portal bağlantısını tamamlayın.', 'HIZLI_WS_CREDENTIALS_REQUIRED');
  };
  if (ownSettings) {
    if (!['HIZLI', 'HIZLI_TEKNOLOJI'].includes(ownSettings.providerId) || ownSettings.status !== 'ACTIVE' ||
        ownSettings.senderIdentifier?.trim() !== identifier) {
      throw new HizliDirectoryConfigurationError('Seçili firmaya ait Hızlı Bilişim bağlantısını firma ayarlarından doğrulayın.');
    }
    if (!hasSharedCredentials && (!ownSettings.username?.trim() || !ownSettings.encryptedPassword)) {
      throw requestPortalCredentials();
    }
    return ownSettings;
  }
  if (!ownsSharedAccount) {
    if (hizliConnectionSummary(db, tenantId).poolMatched) throw requestPortalCredentials();
    throw new HizliDirectoryConfigurationError('Hızlı Bilişim Ayarları bölümünden seçili firmanın web servis bağlantısını kaydedin.');
  }
  const revision = tenant?.updatedAt || tenant?.createdAt || '';
  return {
    id: tenantId, tenantId, providerId: 'HIZLI_TEKNOLOJI', status: 'ACTIVE', integrationEnabled: true, senderIdentifier: identifier,
    environment: process.env.HIZLI_BILISIM_IS_TEST_MODE === 'false' ? 'PRODUCTION' : 'TEST',
    createdAt: revision, updatedAt: revision,
  };
}

const outgoingTypes = { 'outgoing-invoice': 2, 'outgoing-archive': 3, 'outgoing-despatch': 4 } as const;
const value = (input: unknown) => typeof input === 'string' ? input.trim() : typeof input === 'number' ? String(input) : '';
const decimal = (input: unknown) => {
  const text = value(input);
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) return undefined;
  const amount = Number(text);
  return Number.isFinite(amount) ? amount : undefined;
};

function declaredPayment(amount: number | undefined, currency: string): HizliProviderDocumentRow['payment'] {
  return amount !== undefined && Number.isFinite(amount) && /^[A-Z]{3}$/.test(currency) ? { amount, currency } : undefined;
}

export function providerRowsForSection(section: ElectronicDocumentSection, rows: unknown[]) {
  const { direction, service, type } = electronicDocumentSections[section];
  const selected: { raw: Record<string, unknown>; row: ReturnType<typeof outgoingRow> }[] = [];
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
    selected.push({ raw, row });
  }
  return selected;
}

export function selectProviderDocumentRows(section: ElectronicDocumentSection, rows: unknown[], transferFor?: (row: ReturnType<typeof outgoingRow>) => HizliProviderDocumentRow['transfer']): HizliProviderDocumentRow[] {
  const { direction, type } = electronicDocumentSections[section];
  return providerRowsForSection(section, rows).map(({ raw, row }) => {
    const targetIdentifier = direction === 'INCOMING'
      ? value(raw.SenderIdentifier ?? raw.supplierVkn ?? raw.senderVkn) || value(raw.TargetIdentifier)
      : value(raw.TargetIdentifier ?? raw.ReceiverIdentifier);
    const amount = type === 'INVOICE' ? decimal(raw.PayableAmount ?? raw.payableAmount) : undefined;
    const lineCount = type === 'INVOICE' ? decimal(raw.LineCountNumeric ?? raw.lineCountNumeric ?? raw.LineCount ?? raw.lineCount) : undefined;
    return {
      number: row.number, uuid: row.uuid, date: row.date,
      counterparty: direction === 'INCOMING' ? value(raw.SenderTitle ?? raw.supplierTitle) || row.receiver : row.receiver,
      counterpartyIdentifier: /^\d{10,11}$/.test(targetIdentifier) ? targetIdentifier : undefined,
      profile: value(raw.ProfileId ?? raw.ProfileID ?? raw.profileId) || undefined,
      status: row.status || value(raw.Status ?? raw.EnvelopeStatus),
      payment: declaredPayment(amount, value(raw.DocumentCurrencyCode ?? raw.documentCurrencyCode).toUpperCase()),
      lineCount: lineCount !== undefined && Number.isSafeInteger(lineCount) && lineCount >= 0 ? lineCount : undefined,
      ...(transferFor ? { transfer: transferFor(row) } : {}),
    };
  }).sort((a, b) => b.date.localeCompare(a.date) || a.number.localeCompare(b.number));
}

export async function fetchHizliDirectory(settings: TenantEinvoiceSettings, section: ElectronicDocumentSection, startDate: string, endDate: string,
  retryUnauthorized = false) {
  const tenantId = settings.tenantId;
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
  const session = () => ensureTenantToken(settings, isTest, { verifySender: true, syncGlobal: false });
  const first = `${startDate}T00:00:00`;
  const last = `${endDate}T23:59:59`;
  const received = electronicDocumentSections[section].direction === 'INCOMING';
  const load = (token: string) => received
    ? HizliConnectService.getDocumentReceiverAllList({ dateType: 'CreateDate', startDate: first, endDate: last }, token, isTest)
    : HizliConnectService.getDocumentList({ appType: outgoingTypes[section as keyof typeof outgoingTypes], dateType: 'IssueDate',
        startDate: first, endDate: last, isNew: false, isDraft: false }, token, isTest);
  let { token } = await session();
  let result = await load(token);
  if (Number(result.error) === 401) {
    invalidateTenantToken(tenantId, isTest, token);
    if (retryUnauthorized) {
      ({ token } = await session());
      result = await load(token);
      if (Number(result.error) === 401) invalidateTenantToken(tenantId, isTest, token);
    }
  }
  const rows = 'documents' in result ? result.documents : result.data?.documents ?? result.data;
  if (!result.success || !Array.isArray(rows)) throw new Error('Entegratör belge listesi alınamadı.');
  return { token, isTest, rows };
}

export async function listHizliProviderDocuments(tenantId: string, section: ElectronicDocumentSection, startDate: string, endDate: string, includeErp: boolean): Promise<HizliProviderDocumentList> {
  const settings = readHizliDirectorySettings(tenantId);
  const { isTest, rows } = await fetchHizliDirectory(settings, section, startDate, endDate, true);
  const despatch = section === 'incoming-despatch' || section === 'outgoing-despatch';
  // 2026-12-30: Giden faturada da kural irsaliyeyle aynı — yalnız AÇIKÇA
  // kapatılmış entegrasyon aktarımı kapatır. Bayrak hiç yazılmamış mevcut
  // firmalar (ekran görüntüsündeki durum) seçim yapamıyordu.
  const transferEnabled = includeErp && !isTest && (section === 'incoming-invoice' ||
    (section === 'outgoing-invoice' && settings.integrationEnabled !== false) || (despatch && settings.integrationEnabled !== false));
  if (!transferEnabled) return { documents: selectProviderDocumentRows(section, rows), environment: settings.environment, transferEnabled };
  const db = storage.getState();
  const incoming = new Map((section === 'incoming-invoice' ? db.incomingInvoices || [] : []).filter(record => record.tenantId === tenantId && record.documentKind !== 'DESPATCH')
    .map(record => [normalizeEttn(record.uuid), record]));
  const transferFor = (row: ReturnType<typeof outgoingRow>): HizliProviderDocumentRow['transfer'] => {
    if (section === 'incoming-despatch' || section === 'outgoing-despatch') return despatchTransferState(db, tenantId, section, row);
    if (!validEttn(row.uuid)) return { state: 'review', issue: 'Geçerli ETTN bulunamadı.' };
    if (section === 'incoming-invoice') {
      const record = incoming.get(row.uuid);
      if (!record) return { state: 'missing', issue: 'Önce gelen faturaları eşitleyin.' };
      const incomingId = record.id;
      if (record.status === 'CONVERTED_TO_PURCHASE') {
        const invoice = db.invoices.find(invoice => invoice.id === record.convertedPurchaseInvoiceId && isOwnedBy(invoice, tenantId) && invoice.type === 'PURCHASE' && !invoice.isDeleted && invoice.status !== 'CANCELLED');
        return invoice ? { state: 'done', incomingId, invoiceId: invoice.id } : { state: 'review', incomingId, issue: 'Bağlı alış faturası bulunamadı veya iptal edildi.' };
      }
      if (record.status === 'UNREADABLE') return { state: 'error', incomingId, issue: 'Fatura XML’i okunamadı.' };
      if (!['RECEIVED', 'ACCEPTED'].includes(record.status)) return { state: 'review', incomingId, issue: 'Fatura durumu aktarıma uygun değil.' };
      return { state: 'ready', incomingId };
    }
    const match = outgoingErpRecord(db, tenantId, row.uuid, row.number, row.localReference);
    if (match.state === 'EXISTS') return { state: 'done', invoiceId: match.invoiceId };
    if (match.state === 'CONFLICT') return { state: 'review', issue: 'Mevcut ERP kaydıyla çakışıyor.' };
    if (!row.transferable) return { state: 'review', issue: 'Entegratör durumu aktarıma uygun değil.' };
    return { state: 'ready' };
  };
  const documents = selectProviderDocumentRows(section, rows, transferFor);
  if (section === 'outgoing-invoice') {
    const sales = new Map(db.invoices.filter(invoice => isOwnedBy(invoice, tenantId) && !invoice.isDeleted &&
      (invoice.type === 'SALES' || invoice.type === 'RETAIL_POS')).map(invoice => [invoice.id, invoice]));
    for (const document of documents) {
      const invoiceId = document.transfer?.invoiceId;
      const invoice = invoiceId ? sales.get(invoiceId) : undefined;
      if (!invoice) continue;
      document.lineCount ??= invoice.items?.length;
      document.payment ??= declaredPayment(invoice.grandTotal, invoice.currency || 'TRY');
    }
  }
  return { documents, environment: settings.environment, transferEnabled };
}

export async function getHizliProviderDocumentVisual(tenantId: string, section: ElectronicDocumentSection, uuid: string) {
  const item = electronicDocumentSections[section];
  const despatch = item.type === 'DESPATCH';
  const incoming = item.direction === 'INCOMING';
  const ettn = normalizeEttn(uuid);
  const db = storage.getState();
  let archived: string | null = null;
  if (despatch) {
    const associated = db.waybills.some(w => isOwnedBy(w, tenantId) && w.status !== 'CANCELLED' &&
      w.type === (incoming ? 'PURCHASE_DESPATCH' : 'SALES_DESPATCH') && normalizeEttn(w.providerDespatch?.uuid) === ettn);
    if (associated) archived = DocumentStorageService.readOriginalDespatch(tenantId, uuid, incoming);
  } else if (incoming) {
    const record = db.incomingInvoices?.find(row => row.tenantId === tenantId && row.documentKind !== 'DESPATCH' && normalizeEttn(row.uuid) === ettn);
    if (record?.xmlStoragePath) archived = DocumentStorageService.readXml(tenantId, record.xmlStoragePath);
  } else {
    const record = db.invoices.find(row => row.tenantId === tenantId && (row.type === 'SALES' || row.type === 'RETAIL_POS') &&
      !row.isDeleted && normalizeEttn(row.eInvoiceUUID) === ettn);
    if (record) archived = DocumentStorageService.readOriginalInvoice(tenantId, uuid);
  }
  if (archived) {
    const visual = prepareDocumentVisual(archived, item.service, tenantId, incoming, true, false, true);
    const archiveMatches = visual.document?.uuid && normalizeEttn(visual.document.uuid) === ettn &&
      (despatch || (visual.documentProfile === 'EARSIVFATURA') === (item.service === 'EARSIV'));
    if (archiveMatches) return { ...visual, xmlSource: 'archive' as const };
  }
  const settings = readHizliDirectorySettings(tenantId);
  const isTest = settings.environment !== 'PRODUCTION';
  const appType = despatch ? (incoming ? 3 : 4) : item.service === 'EARSIV' ? 3 : incoming ? 1 : 2;
  const { token } = await ensureTenantToken(settings, isTest, { verifySender: true, syncGlobal: false });
  const result = await HizliConnectService.getDocumentFile(appType, uuid, 'XML', false, token, isTest);
  if (result.error === 401) invalidateTenantToken(tenantId, isTest);
  if (!result.success || !result.content) throw new DocumentVisualError('Belgenin XML dosyası entegratörden alınamadı.', 502);
  if (Buffer.byteLength(result.content, 'utf8') > 5 * 1024 * 1024) throw new DocumentVisualError('Belge XML dosyası görüntüleme sınırını aşıyor.', 413);
  const tree = parseUblTree(result.content);
  const party = findFirst(tree.root, despatch ? (incoming ? 'DeliveryCustomerParty' : 'DespatchSupplierParty')
    : incoming ? 'AccountingCustomerParty' : 'AccountingSupplierParty');
  const ownIdentifier = textOf(findFirst(party, 'PartyIdentification'), 'ID');
  const profile = textOf(tree.root, 'ProfileID');
  if (!tree.ok || tree.root?.name !== (despatch ? 'DespatchAdvice' : 'Invoice') || normalizeEttn(textOf(tree.root, 'UUID')) !== ettn ||
      ownIdentifier !== settings.senderIdentifier ||
      (!!profile && (despatch ? profile !== 'TEMELIRSALIYE' : (profile === 'EARSIVFATURA') !== (item.service === 'EARSIV')))) {
    throw new DocumentVisualError('Belge, seçili firma, yön veya belge türüyle eşleşmiyor.', 404);
  }
  return { ...prepareDocumentVisual(result.content, item.service, tenantId, incoming, true, false, true), xmlSource: 'provider' as const };
}
