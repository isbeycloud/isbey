import type { DatabaseState } from '../db/schema';
import { normalizeTaxIdentifier } from '../../src/utils/taxIdentifiers';

export function validateProviderMatch(db: DatabaseState, customerId: string, tenantId: string, verifiedDealerId?: string) {
  const external = db.externalCustomers?.find(c => c.id === customerId);
  const tenant = db.tenants.find(t => t.id === tenantId && !t.isArchived);
  if (!external || !tenant) throw new Error('Müşteri veya firma bulunamadı.');
  const identifier = normalizeTaxIdentifier(external.taxNumber);
  if (!identifier || identifier !== normalizeTaxIdentifier(tenant.taxNumber)) throw new Error('VKN/TCKN biçimi geçersiz veya müşteri ile firma vergi numarası uyuşmuyor.');
  if (!external.externalId || external.provider !== 'HIZLI_BILISIM') throw new Error('Sağlayıcı müşteri kimliği geçersiz.');
  if (external.isbeyCompanyId && external.isbeyCompanyId !== tenantId) throw new Error('Müşteri başka bir firmaya bağlı.');
  // Registration used a lookup ID derived from the VKN. Dealer imports can supply a different portal ID.
  const lookupId = `HB-${identifier}`;
  if (verifiedDealerId && external.externalId !== verifiedDealerId && external.externalId !== lookupId) {
    throw new Error('Sağlayıcı müşteri kimliği havuz kaydıyla uyuşmuyor.');
  }
  const providerIds = new Set([external.externalId, lookupId, verifiedDealerId].filter(Boolean));
  const hasOtherProvider = tenant.externalProvider && tenant.externalProvider !== 'HIZLI_BILISIM';
  const hasOtherLink = tenant.externalCustomerId && tenant.externalCustomerId !== external.externalId && tenant.externalCustomerId !== lookupId;
  if (hasOtherProvider || hasOtherLink) throw new Error('Firma başka bir sağlayıcı müşterisine bağlı.');
  if (db.tenants.some(t => t.id !== tenantId && (providerIds.has(t.externalCustomerId) ||
    (!t.isArchived && normalizeTaxIdentifier(t.taxNumber) === identifier)))) throw new Error('Başka firmada aynı VKN/TCKN veya sağlayıcı bağlantısı mevcut.');
  if ((db.externalCustomers || []).some(c => c.id !== customerId && (c.isbeyCompanyId === tenantId ||
    providerIds.has(c.externalId) || normalizeTaxIdentifier(c.taxNumber) === identifier))) throw new Error('Sağlayıcı müşteri kayıtlarında mükerrer veya çakışan eşleştirme mevcut.');
  return { external, tenant };
}
