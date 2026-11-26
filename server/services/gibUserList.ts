import { createHmac } from 'node:crypto';
import { HizliConnectService } from './hizliConnectService';
import { ensureTenantToken, invalidateTenantToken } from './hizliTenantCredentialRegistry';
import type { TenantEinvoiceSettings } from '../db/schema';

export class GibUserListError extends Error {
  constructor(public readonly status: 502 | 503, message: string) {
    super(message);
  }
}

export async function findGibUser(identifier: string) {
  const address = process.env.GIB_USER_LIST_URL?.trim();
  const accessKey = process.env.GIB_USER_LIST_ACCESS_KEY?.trim();
  const secretKey = process.env.GIB_USER_LIST_SECRET_KEY;
  const base = address ? URL.parse(address) : null;
  if (!base || !['http:', 'https:'].includes(base.protocol) || base.username || base.password ||
      Boolean(accessKey) !== Boolean(secretKey)) {
    throw new GibUserListError(503, 'GİB liste servisi bağlantısı henüz yapılandırılmadı.');
  }

  // e-Fatura kaydı yoksa aynı numarayı e-İrsaliye listesinde ara.
  const signal = AbortSignal.timeout(8000);
  try {
    for (const list of ['einvoice', 'edespatch']) {
      const url = new URL(`/api/v1/${list}/${encodeURIComponent(identifier)}`, base);
      const headers = new Headers({ Accept: 'application/json' });
      if (accessKey && secretKey) {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const signature = createHmac('sha256', secretKey).update(`GET\n${url.pathname}${url.search}\n${timestamp}`).digest('hex');
        headers.set('X-Access-Key', accessKey);
        headers.set('X-Timestamp', timestamp);
        headers.set('X-Signature', signature);
      }

      const response = await fetch(url, { headers, signal, redirect: 'error' });
      if (!response.ok) {
        await response.body?.cancel();
        // Başarılı senkronizasyonu henüz olmayan servis de 404 döndürebilir.
        const lastSync = response.headers.get('X-Last-Sync-At');
        if (response.status === 404 && lastSync && Number.isFinite(Date.parse(lastSync))) continue;
        throw new Error('GİB liste servisi geçerli bir sorgu yanıtı vermedi.');
      }

      const user = await response.json() as { identifier?: unknown; title?: unknown } | null;
      if (user?.identifier !== identifier || typeof user.title !== 'string' || !user.title.trim()) {
        throw new Error('GİB liste servisi yanıtındaki mükellef bilgisi geçersiz.');
      }
      return { identifier, title: user.title.trim() };
    }
    return null;
  } catch {
    throw new GibUserListError(502, 'GİB liste servisi şu anda sorgulanamıyor. Lütfen daha sonra tekrar deneyin.');
  }
}

// The application's account is used only to query the public GİB registry.
// Its token is isolated from company document requests and never returned.
export async function findCustomerInGibRegistries(identifier: string) {
  try {
    return { taxpayer: await findGibUser(identifier), source: 'GIB_LIST' as const };
  } catch (error) {
    if (!(error instanceof GibUserListError)) throw error;
    const senderIdentifier = process.env.HIZLI_BILISIM_VKN?.trim() || '';
    const isTest = process.env.HIZLI_BILISIM_IS_TEST_MODE !== 'false';
    if (isTest || process.env.HIZLI_BILISIM_ALLOW_PROD !== 'true' || !/^\d{10,11}$/.test(senderIdentifier) ||
        !process.env.HIZLI_BILISIM_API_KEY || !process.env.HIZLI_BILISIM_SECRET_KEY ||
        !process.env.HIZLI_BILISIM_WS_USERNAME || !process.env.HIZLI_BILISIM_WS_PASSWORD) throw error;

    const now = new Date().toISOString();
    const settings: TenantEinvoiceSettings = {
      id: 'gib-public-registry', tenantId: 'gib-public-registry', providerId: 'HIZLI_TEKNOLOJI',
      senderIdentifier, environment: 'PRODUCTION', status: 'ACTIVE', createdAt: now, updatedAt: now,
    };
    try {
      const { token } = await ensureTenantToken(settings, false, { verifySender: true, syncGlobal: false });
      const result = await HizliConnectService.checkGibUser(identifier, token, false);
      if (Number(result.error) === 401) invalidateTenantToken(settings.tenantId, false);
      if (!result.success) throw new Error('GİB sorgusu başarısız.');
      return {
        source: 'HIZLI' as const,
        taxpayer: result.isEInvoiceUser && result.title.trim() ? { identifier, title: result.title.trim() } : null,
      };
    } catch {
      throw new GibUserListError(502, 'GİB e-Fatura kaydı Hızlı Bilişim üzerinden sorgulanamadı. Lütfen tekrar deneyin.');
    }
  }
}
