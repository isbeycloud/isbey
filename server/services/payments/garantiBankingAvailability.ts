// Hosted Sanal POS checkout is separate from a bank-account/statement connector.
export const isGarantiBankingApp = (slug: unknown) => typeof slug === 'string' && slug.trim().toLowerCase() === 'garanti-bbva';
export const garantiBankingUnavailableMessage = 'Garanti BBVA hesap bağlantısı henüz yapılandırılmadı. Banka ürünü ve yetkili API erişimi tanımlanmadan bağlantı veya aktarım yapılamaz. Sanal POS ayrı bir bağlantıdır.';

export class GarantiBankingUnavailableError extends Error {
  readonly code = 'GARANTI_BANKING_NOT_CONFIGURED';
  constructor() { super(garantiBankingUnavailableMessage); }
}
