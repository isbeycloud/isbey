import type { AuditLog, DatabaseState, ExternalCustomer, Tenant, TenantEinvoiceSettings } from '../../db/schema';
import type { CompanyHizliIntegration } from '../../../src/types';
import { normalizeTaxIdentifier } from '../../../src/utils/taxIdentifiers';
import { storage } from '../../db/storage';
import { encryptSecret } from '../../security/credentialVault';
import { verifyTenantWsConnection } from '../hizliTenantCredentialRegistry';
import { validateProviderMatch } from '../../security/providerMatching';
import { HizliBilisimClient, isHizliAlias } from './hizliBilisimClient';
import { uzaktanHavuza } from './hizliBilisimSyncService';

type AliasLookup = Awaited<ReturnType<typeof HizliBilisimClient.readPortfolioAliases>>;
type SyncActor = Pick<AuditLog, 'userId' | 'username' | 'ipAddress'>;
const isHizli = (provider?: string) => ['HIZLI_TEKNOLOJI', 'HIZLI'].includes(provider || '');

export class HizliCompanyMatchError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

function linkedCustomer(db: DatabaseState, tenantId: string) {
  const tenant = db.tenants.find(row => row.id === tenantId && !row.isArchived);
  if (!tenant?.externalCustomerId) return undefined;
  return db.externalCustomers?.find(row => row.isbeyCompanyId === tenantId && row.externalId === tenant.externalCustomerId);
}

export function linkHizliPortfolioCustomer(external: ExternalCustomer, tenant: Tenant) {
  const status = external.isbeyUserId ? 'USER_CREATED' : external.status === 'IMPORTED' ? 'IMPORTED' : 'MATCHED';
  if (external.isbeyCompanyId === tenant.id && external.isbeyCompanyCode === tenant.companyCode && external.status === status &&
      tenant.externalCustomerId === external.externalId && tenant.externalProvider === 'HIZLI_BILISIM') return false;
  const now = new Date().toISOString();
  external.isbeyCompanyId = tenant.id;
  external.isbeyCompanyCode = tenant.companyCode;
  external.status = status;
  external.syncedAt = now;
  tenant.externalProvider = 'HIZLI_BILISIM';
  tenant.externalCustomerId = external.externalId;
  tenant.syncedAt = now;
  return true;
}

function companyMatchCandidate(db: DatabaseState, companyId: string) {
  const company = db.tenants.find(row => row.id === companyId && !row.isArchived);
  if (!company) throw new HizliCompanyMatchError('Firma bulunamadı.', 404);
  const identifier = normalizeTaxIdentifier(company.taxNumber);
  if (!identifier) {
    throw new HizliCompanyMatchError('Eşleştirme için firma kartına 10 haneli VKN veya 11 haneli TCKN girin.', 400);
  }
  const settings = db.tenantEinvoiceSettings?.find(row => row.tenantId === companyId);
  if (settings && !isHizli(settings.providerId)) throw new Error('Firmanın kayıtlı entegratörünü Ayarlar bölümünden kontrol edin.');
  if (settings?.senderIdentifier?.trim() && normalizeTaxIdentifier(settings.senderIdentifier) !== identifier) {
    throw new Error('e-Dönüşüm ayarlarındaki VKN/TCKN firma kartıyla uyuşmuyor. Firma ayarlarını kontrol edin.');
  }
  const candidates = (db.externalCustomers || []).filter(row => normalizeTaxIdentifier(row.taxNumber) === identifier);
  if (candidates.length > 1) throw new Error('Bu VKN/TCKN için havuzda birden fazla kayıt var. Müşteri Havuzu kayıtlarını kontrol edin.');
  const environment = settings?.environment ?? HizliBilisimClient.portfolioEnvironment() ?? 'TEST';
  return { identifier, environment, customer: candidates[0] };
}

export async function matchAndSyncCompanyHizliPortfolio(companyId: string, actor: SyncActor, expectedCustomerId?: string, verifiedDealerId?: string) {
  const db = storage.getState();
  const { identifier, environment, customer } = companyMatchCandidate(db, companyId);
  if (expectedCustomerId && customer?.id !== expectedCustomerId) {
    throw new HizliCompanyMatchError('Seçilen müşteri ile firmanın VKN/TCKN bilgisi eşleşmiyor.', 409);
  }
  let imported: ExternalCustomer | undefined;
  let aliases: AliasLookup;
  if (customer) {
    ({ aliases } = await readHizliPortfolioSettings(db, customer.id, companyId, verifiedDealerId));
  } else {
    const result = await HizliBilisimClient.readPortfolioCustomer(identifier, environment);
    if (result.state === 'environment') throw new HizliCompanyMatchError('Firma ortamı ile Hızlı Bilişim sorgu ortamı uyuşmuyor. Bağlantı ayarlarını kontrol edin.', 409);
    if (result.state !== 'read') throw new HizliCompanyMatchError('Hızlı Bilişim müşteri kaydı doğrulanamadı. Bağlantı ayarlarını kontrol edip yeniden deneyin.', 502);
    if (!result.customer) throw new HizliCompanyMatchError('Bu VKN/TCKN ile Hızlı Bilişim’de müşteri bulunamadı.', 404);
    imported = uzaktanHavuza(result.customer);
    aliases = { state: 'read', gb: result.customer.gbEtiket, pk: result.customer.pkEtiket };
  }

  return storage.runTransaction(draft => {
    const current = companyMatchCandidate(draft, companyId);
    if (current.identifier !== identifier || current.environment !== environment || (customer && current.customer?.id !== customer.id)
      || (imported && current.customer && current.customer.externalId !== imported.externalId)) {
      throw new Error('Firma veya havuz kaydı değişti. İşlemi yeniden deneyin.');
    }
    const selected = current.customer || imported;
    if (!selected) throw new Error('Havuz kaydı değişti. İşlemi yeniden deneyin.');
    if (!current.customer) (draft.externalCustomers ??= []).push(selected);
    const { external, tenant } = validateProviderMatch(draft, selected.id, companyId, verifiedDealerId);
    const setup = applyHizliPortfolioSettings(draft, external.id, companyId, { identifier, environment, aliases });
    const matched = linkHizliPortfolioCustomer(external, tenant);
    if (setup.changed || matched) storage.addAuditLog({ ...actor, companyId, action: 'EINVOICE_SETTINGS_UPDATED', module: 'SETTINGS',
      details: matched ? 'Firma, VKN/TCKN üzerinden Hızlı Bilişim havuz kaydıyla eşleştirildi.' : 'Hızlı Bilişim havuz bilgileri firma ayarlarına işlendi.' });
    return { changed: setup.changed || matched, matched, hizliIntegration: getCompanyHizliIntegration(draft, companyId), message: matched ? `Firma Hızlı Bilişim kaydıyla eşleştirildi. ${setup.message}` : setup.message };
  });
}

export async function readNewHizliPortfolioSettings(taxNumber: string, environment = HizliBilisimClient.portfolioEnvironment() ?? 'TEST') {
  const identifier = normalizeTaxIdentifier(taxNumber);
  const aliases: AliasLookup = identifier ? await HizliBilisimClient.readPortfolioAliases(identifier, environment) : { state: 'unavailable' };
  return { identifier, environment, aliases };
}

export async function readHizliPortfolioSettings(db: DatabaseState, customerId: string, tenantId: string, verifiedDealerId?: string) {
  const { external } = validateProviderMatch(db, customerId, tenantId, verifiedDealerId);
  const settings = db.tenantEinvoiceSettings?.find(row => row.tenantId === tenantId);
  const identifier = normalizeTaxIdentifier(external.taxNumber);
  const environment = settings?.environment ?? HizliBilisimClient.portfolioEnvironment() ?? 'TEST';
  const mayImport = !settings || (isHizli(settings.providerId) && (!settings.senderIdentifier?.trim() || normalizeTaxIdentifier(settings.senderIdentifier) === identifier));
  const aliases: AliasLookup = mayImport ? await HizliBilisimClient.readPortfolioAliases(identifier, environment) : { state: 'unavailable' };
  return { identifier, environment, aliases };
}

export function applyHizliPortfolioSettings(db: DatabaseState, customerId: string, tenantId: string,
  source: Awaited<ReturnType<typeof readHizliPortfolioSettings>>) {
  const { external, tenant } = validateProviderMatch(db, customerId, tenantId);
  if (source.identifier !== normalizeTaxIdentifier(external.taxNumber)) throw new Error('Eşleştirilen müşteri değişti. İşlemi yeniden deneyin.');
  const records = db.tenantEinvoiceSettings ??= [];
  const existing = records.find(row => row.tenantId === tenantId);
  if (existing && !isHizli(existing.providerId)) return { changed: false, message: 'Firmanın kayıtlı entegratörünü Ayarlar bölümünden kontrol edin.' };
  if (existing?.senderIdentifier?.trim() && normalizeTaxIdentifier(existing.senderIdentifier) !== source.identifier) {
    return { changed: false, message: 'Firma ayarlarındaki VKN/TCKN, eşleşen müşteriden farklı. Firma ayarlarını kontrol edin.' };
  }

  const now = new Date().toISOString();
  const settings: TenantEinvoiceSettings = existing || {
    id: `set-${tenantId}`, tenantId, providerId: 'HIZLI_TEKNOLOJI', environment: source.environment, status: 'ACTIVE',
    senderIdentifier: source.identifier, senderTitle: external.title || tenant.name, createdAt: now, updatedAt: now,
  };
  if (!existing) records.push(settings);
  let changed = !existing;
  if (settings.senderIdentifier !== source.identifier) { settings.senderIdentifier = source.identifier; changed = true; }
  if (!settings.username?.trim() && !settings.encryptedPassword) { settings.username = source.identifier; changed = true; }
  if (!settings.senderTitle) { settings.senderTitle = external.title || tenant.name; changed = true; }

  let labels = 0;
  const sameEnvironment = settings.environment === source.environment;
  if (sameEnvironment && source.aliases.state === 'read') {
    const gb = isHizliAlias(source.aliases.gb) ? source.aliases.gb.trim() : undefined;
    const pk = isHizliAlias(source.aliases.pk) ? source.aliases.pk.trim() : undefined;
    const swapped = gb && pk && gb !== pk && settings.senderAliasGB === pk && settings.senderAliasPK === gb;
    if (gb && (!settings.senderAliasGB?.trim() || swapped)) { settings.senderAliasGB = gb; labels++; }
    if (pk && (!settings.senderAliasPK?.trim() || swapped)) { settings.senderAliasPK = pk; labels++; }
  }
  changed ||= labels > 0;
  if (changed) settings.updatedAt = now;
  const lookupStatus = labels ? 'Sağlayıcıdan doğrulanan etiketler kaydedildi.'
    : !sameEnvironment || source.aliases.state === 'environment' ? 'Firma ortamı ile sağlayıcı sorgu ortamını kontrol edin.'
    : source.aliases.state === 'unavailable' ? 'Hızlı Bilişim etiketleri şu anda sorgulanamadı.'
    : settings.senderAliasGB && settings.senderAliasPK ? 'Kayıtlı etiketler korundu.'
    : 'Sağlayıcı eksik alanlar için tekil bir GB veya PK etiketi döndürmedi.';
  const credentials = settings.username?.trim() && settings.encryptedPassword ? '' : ' Firma web servis bağlantısını portal şifresiyle tamamlayın.';
  return { changed, message: `${lookupStatus}${credentials}` };
}

export function hizliConnectionSummary(db: DatabaseState, tenantId: string, settings?: TenantEinvoiceSettings) {
  const tenant = db.tenants.find(row => row.id === tenantId && !row.isArchived);
  const identifier = normalizeTaxIdentifier(tenant?.taxNumber);
  const customer = linkedCustomer(db, tenantId);
  return {
    poolMatched: !!customer && customer.provider === 'HIZLI_BILISIM' && !!identifier && normalizeTaxIdentifier(customer.taxNumber) === identifier,
    apiKeySource: settings && isHizli(settings.providerId) && settings.apiKeyEncrypted ? 'company' as const
      : process.env.HIZLI_BILISIM_API_KEY?.trim() ? 'server' as const : 'missing' as const,
    secretKeyConfigured: !!process.env.HIZLI_BILISIM_SECRET_KEY?.trim(),
    webServiceConfigured: !!(settings && isHizli(settings.providerId) && settings.username?.trim() && settings.encryptedPassword),
  };
}

export function getCompanyHizliIntegration(db: DatabaseState, companyId: string): CompanyHizliIntegration {
  const settings = db.tenantEinvoiceSettings?.find(row => row.tenantId === companyId && isHizli(row.providerId));
  const { poolMatched, apiKeySource, webServiceConfigured } = hizliConnectionSummary(db, companyId, settings);
  return {
    companyId, poolMatched, apiKeySource, webServiceConfigured,
    externalCustomerId: poolMatched ? linkedCustomer(db, companyId)?.externalId : undefined,
    secretKeyConfigured: !!process.env.HIZLI_BILISIM_SECRET_KEY?.trim(),
    productionAllowed: process.env.HIZLI_BILISIM_ALLOW_PROD === 'true',
    webServiceUsername: settings?.username,
    environment: settings?.environment, senderAliasGB: settings?.senderAliasGB, senderAliasPK: settings?.senderAliasPK,
    defaultInvoiceProfile: settings?.defaultInvoiceProfile,
  };
}


export async function configureHizliWsConnection(companyId: string, body: unknown, actor: SyncActor) {
  if (!body || typeof body !== 'object') throw new HizliCompanyMatchError('Bağlantı bilgileri gerekli.', 400);
  const { username, password, environment } = body as Record<string, unknown>;
  if (typeof username !== 'string' || !username.trim() || username.length > 128 || /[\u0000-\u001f\u007f]/.test(username)
      || typeof password !== 'string' || !password.trim() || password.length > 512 ||
      (environment !== 'TEST' && environment !== 'PRODUCTION')) {
    throw new HizliCompanyMatchError('Web servis kullanıcı adı, şifre ve bağlantı ortamını kontrol edin.', 400);
  }
  if (environment === 'PRODUCTION' && process.env.HIZLI_BILISIM_ALLOW_PROD !== 'true') {
    throw new HizliCompanyMatchError('Hızlı Bilişim canlı ortamı sunucuda kapalı.', 403);
  }

  const db = storage.getState();
  const { identifier } = companyMatchCandidate(db, companyId);
  const customer = linkedCustomer(db, companyId);
  if (customer) validateProviderMatch(db, customer.id, companyId);
  const existing = db.tenantEinvoiceSettings?.find(row => row.tenantId === companyId);
  if (!existing && !customer) throw new HizliCompanyMatchError('Önce firmanın Hızlı Bilişim havuz eşleşmesini yapın.', 409);
  if (existing?.status && existing.status !== 'ACTIVE') {
    throw new HizliCompanyMatchError('Önce firmanın e-Dönüşüm bağlantısını etkinleştirin.', 409);
  }

  const existingSnapshot = JSON.stringify(existing);
  const updatedAt = new Date().toISOString();
  const proposal: TenantEinvoiceSettings = {
    id: `set-${companyId}`, tenantId: companyId, providerId: 'HIZLI_TEKNOLOJI', status: 'ACTIVE', createdAt: updatedAt,
    ...existing, username: username.trim(), encryptedPassword: encryptSecret(password), senderIdentifier: identifier, environment, updatedAt,
  };
  let activateVerifiedSession: () => void;
  try {
    activateVerifiedSession = await verifyTenantWsConnection(proposal);
  } catch (error) {
    throw new HizliCompanyMatchError((error as Error).message || 'Hızlı Bilişim bağlantısı doğrulanamadı.', 422);
  }

  if (environment !== existing?.environment || !existing?.senderAliasGB || !existing?.senderAliasPK) {
    const { aliases } = await readNewHizliPortfolioSettings(identifier, environment);
    if (environment !== existing?.environment) {
      proposal.senderAliasGB = undefined;
      proposal.senderAliasPK = undefined;
    }
    if (aliases.state === 'read') {
      proposal.senderAliasGB ||= isHizliAlias(aliases.gb) ? aliases.gb.trim() : undefined;
      proposal.senderAliasPK ||= isHizliAlias(aliases.pk) ? aliases.pk.trim() : undefined;
    }
  }

  const hizliIntegration = await storage.runTransaction(draft => {
    const current = companyMatchCandidate(draft, companyId);
    const currentSettings = draft.tenantEinvoiceSettings?.find(row => row.tenantId === companyId);
    const currentCustomer = linkedCustomer(draft, companyId);
    if (current.identifier !== identifier || currentCustomer?.id !== customer?.id || JSON.stringify(currentSettings) !== existingSnapshot) {
      throw new HizliCompanyMatchError('Firma bağlantı ayarları değişti. Yenileyip tekrar deneyin.', 409);
    }
    if (currentCustomer) validateProviderMatch(draft, currentCustomer.id, companyId);
    if (currentSettings) Object.assign(currentSettings, proposal);
    else (draft.tenantEinvoiceSettings ??= []).push(proposal);
    storage.addAuditLog({ ...actor, companyId, action: 'EINVOICE_SETTINGS_UPDATED', module: 'SETTINGS',
      details: 'Firma Hızlı Bilişim web servis bağlantısı doğrulandı ve kaydedildi.' });
    return getCompanyHizliIntegration(draft, companyId);
  });
  const saved = storage.getState().tenantEinvoiceSettings?.find(row => row.tenantId === companyId);
  if (saved?.encryptedPassword === proposal.encryptedPassword && saved.updatedAt === proposal.updatedAt) activateVerifiedSession();
  return { hizliIntegration, message: 'Hızlı Bilişim portal hesabı doğrulandı ve firma bağlantısı kaydedildi.' };
}
