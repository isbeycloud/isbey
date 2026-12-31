/**
 * İŞBEY CLOUD — FAZ 25.3 / Bey360: FİRMA BAZLI WS KİMLİK + TOKEN REGISTRY
 * ========================================================================
 * Satıcı onaylı mimari (docs/21 — Hızlı Teknoloji Q&A, 2026-09-09):
 *   - ApiKey: ERP/iş ortağı seviyesinde TEK (env → HIZLI_BILISIM_API_KEY)
 *   - SecretKey: yalnızca UtilEncrypt; WS kimliği değişmedikçe 1 KEZ çağrılır
 *   - WS kullanıcı adı/şifre: FİRMA (mükellef) bazlı
 *   - JWT token: FİRMA bazlı, 24 saat TTL; yenileme = tekrar Login
 *   - Canlıya geçiş: yalnızca base URL değişir (econnecttest → econnect)
 *
 * Bu registry, hizliConnectService.ts'teki TEK GLOBAL tokenStore'un
 * multi-tenant güvenlik açığını kapatır: her belge gönderimi artık
 * KENDİ firmasının token'ıyla imzalanır (tenant izolasyonu).
 *
 * Kimlik çözümleme önceliği (fail-closed):
 *   1. TenantEinvoiceSettings.username + encryptedPassword (firma bazlı, DB)
 *   2. env HIZLI_BILISIM_WS_USERNAME/PASSWORD (yalnızca kendi firmamız için)
 *   3. Hiçbiri yoksa HATA — sahte token/hash ÜRETİLMEZ (CLAUDE.md kuralı)
 *
 * Cache iki katmanlı:
 *   - tenantCredCache : UtilEncrypt çıktısı (hashed creds) — WS kimliği
 *     değişmedikçe yeniden ŞİFRELEME yapılmaz (satıcı: "1 kez yeterli")
 *   - tenantTokenCache: Login çıktısı — 24h TTL, 20h'de proaktif yenileme
 *
 * GÜVENLİK: Bu dosya plaintext şifreleri YALNIZCA bellekte tutar;
 * log'a hash/parmak izi dışında hiçbir kimlik bilgisi YAZILMAZ.
 */

import crypto from 'crypto';
import { normalizeTaxIdentifier } from '../../src/utils/taxIdentifiers';
import type { TenantEinvoiceSettings } from '../db/schema';
import { HizliConnectService, tokenStore } from './hizliConnectService';
import { decryptSecret } from '../security/credentialVault';

// ─── Tipler ──────────────────────────────────────────────────────────────────

export interface TenantWsCredentials {
  apiKey: string;
  secretKey: string;
  username: string;
  password: string;
  /** Kimlik kaynağı: tenant ayarları (firma bazlı) veya env (kendi firmamız) */
  source: 'tenant-settings' | 'env-default-firm';
}

export class HizliWsCredentialError extends Error {
  constructor(readonly code: 'HIZLI_WS_CREDENTIALS_REQUIRED' | 'HIZLI_WS_CREDENTIALS_REJECTED', message: string) {
    super(message);
  }
}

interface TenantCredEntry {
  hashedUsername: string;
  hashedPassword: string;
  /** credential parmak izi — WS kimliği değişirse UtilEncrypt yeniden çağrılır */
  credFingerprint: string;
  isTestMode: boolean;
}

interface TenantTokenEntry {
  token: string;
  expireDate: string; // ISO
  isTestMode: boolean;
  senderIdentifier?: string;
}

// ─── Cache'ler (in-memory; sunucu yeniden başlayınca yeniden Login olur) ─────

const tenantCredCache = new Map<string, TenantCredEntry>();
const tenantTokenCache = new Map<string, TenantTokenEntry>();

/** Token'ı proaktif yenileme tamponu (24h TTL'in 4 saat öncesi) */
const TOKEN_REFRESH_BUFFER_MS = 4 * 60 * 60 * 1000;

function cacheKey(tenantId: string, isTest: boolean): string {
  return `${tenantId}:${isTest ? 'test' : 'prod'}`;
}

/** WS kimliği değişip değişmediğini anlayan parmak izi (log'lanmaz) */
function credFingerprint(creds: TenantWsCredentials, isTest: boolean): string {
  return crypto
    .createHash('sha256')
    .update(`${creds.secretKey}|${creds.username}|${creds.password}|${isTest}`)
    .digest('hex');
}

// ─── Kimlik çözümleme (fail-closed) ─────────────────────────────────────────

/**
 * Kimlik bilgisi alanını çözer.
 *
 * 2026-09-14 (kimlik bilgisi sertleştirmesi): Önceden burada yalnız base64
 * çözen `decodeB64` vardı. Artık `credentialVault.decryptSecret` kullanılır:
 * yeni kayıtlar AES-256-GCM ile şifrelidir (`enc:v1:` etiketli), eski
 * kayıtlar (etiketsiz base64 VEYA düz metin) olduğu gibi okunabilir.
 * Ayrıntı ve geçiş planı: server/security/credentialVault.ts
 */
function decodeB64(value: string | undefined): string {
  // `encryptedPassword` / `apiKeyEncrypted` alanları eklendiklerinden beri
  // base64 yazılıyordu — ipucu AÇIKÇA 'base64'. 'auto' sezgisi kullanılmaz:
  // tamamen base64 alfabesinden oluşan ve uzunluğu 4'ün katı olan bir kayıt
  // (örn. eski bir düz metin şifre) yanlışlıkla çözülüp bozulabilirdi.
  return decryptSecret(value, 'base64');
}

/**
 * Firmanın WS kimliğini çözümler:
 *   1) TenantEinvoiceSettings (firma bazlı — satıcı modeli)
 *   2) env (yalnızca kendi firmamız — geriye dönük uyum)
 * Bulamazsa HATA fırlatır — sahte kimlik ÜRETİLMEZ.
 */
function encryptFailure(message: string | undefined, isTest: boolean) {
  if (/secret\s*key/i.test(message || '')) {
    const environment = isTest ? 'Test' : 'Canlı';
    return `Hızlı Bilişim, ${environment} ortamında sunucunun SecretKey anahtarını kabul etmedi. Platform yöneticisi sunucu entegrasyon anahtarını ve firma ortamını kontrol etmeli.`;
  }
  return 'Hızlı Bilişim kimlik şifreleme adımı tamamlanamadı. Daha sonra tekrar deneyin.';
}

export function resolveTenantWsCredentials(settings: TenantEinvoiceSettings): TenantWsCredentials {
  const tenantUser = (settings.username || '').trim();
  const tenantPass = decodeB64(settings.encryptedPassword);

  if (tenantUser && tenantPass) {
    // Shared platform keys; only WS username/password belong to an individual company.
    const apiKey = process.env.HIZLI_BILISIM_API_KEY?.trim() || '';
    const secretKey = process.env.HIZLI_BILISIM_SECRET_KEY?.trim() || '';
    if (!apiKey) {
      throw new Error('Ortak Hızlı Bilişim API anahtarı sunucuda tanımlanmamış. Platform yöneticinize bildirin.');
    }
    if (!secretKey) {
      throw new Error(`[${settings.tenantId}] HIZLI_BILISIM_SECRET_KEY tanımsız — UtilEncrypt yapılamaz.`);
    }
    return { apiKey, secretKey, username: tenantUser, password: tenantPass, source: 'tenant-settings' };
  }

  // Fallback: env credential'ları (yalnızca KENDİ firmamız için geçerlidir)
  const envUser = process.env.HIZLI_BILISIM_WS_USERNAME || '';
  const envPass = process.env.HIZLI_BILISIM_WS_PASSWORD || '';
  const envApiKey = process.env.HIZLI_BILISIM_API_KEY?.trim() || '';
  const envSecret = process.env.HIZLI_BILISIM_SECRET_KEY?.trim() || '';

  if (envUser && envPass && envApiKey && envSecret) {
    const ownerVkn = (process.env.HIZLI_BILISIM_VKN || '').trim();
    if (!/^\d{10,11}$/.test(ownerVkn) || settings.senderIdentifier?.trim() !== ownerVkn) {
      throw new HizliWsCredentialError('HIZLI_WS_CREDENTIALS_REQUIRED', 'Ortak web servis hesabı bu firmaya ait değil. Firma bazlı bağlantı tanımlayın.');
    }
    return { apiKey: envApiKey, secretKey: envSecret, username: envUser, password: envPass, source: 'env-default-firm' };
  }

  throw new HizliWsCredentialError('HIZLI_WS_CREDENTIALS_REQUIRED', 'Firmanın Hızlı Bilişim portal bağlantısını tamamlayın.');
}

/**
 * Verifies the proposed tenant credentials without modifying the active session.
 * The caller activates the verified session after persisting the new settings.
 */
export async function verifyTenantWsConnection(settings: TenantEinvoiceSettings) {
  const isTest = settings.environment !== 'PRODUCTION';
  HizliConnectService.getBaseUrl(isTest);
  const credentials = resolveTenantWsCredentials(settings);
  const enc = await HizliConnectService.utilEncrypt(credentials.secretKey, credentials.username, credentials.password, isTest);
  if (!enc.success || !enc.hashedUsername || !enc.hashedPassword) {
    throw new Error(encryptFailure(enc.message, isTest));
  }
  const login = await HizliConnectService.login(credentials.apiKey, enc.hashedUsername, enc.hashedPassword, isTest);
  if (!login.success || !login.token) {
    if (login.rejection === 'credentials') {
      throw new Error('Hızlı Bilişim portal hesabını reddetti. Kullanıcı adını, portal şifresini ve bağlantı ortamını kontrol edin.');
    }
    if (login.rejection === 'integration-key') {
      throw new Error('Hızlı Bilişim entegrasyon anahtarını kabul etmedi. Platform yöneticinize bildirin.');
    }
    throw new Error('Hızlı Bilişim giriş servisi bağlantıyı doğrulayamadı. Daha sonra tekrar deneyin.');
  }
  const senderIdentifier = normalizeTaxIdentifier(login.vkn);
  if (!senderIdentifier || senderIdentifier !== normalizeTaxIdentifier(settings.senderIdentifier)) {
    throw new Error('Doğrulanan Hızlı Bilişim hesabının VKN/TCKN bilgisi seçili firmayla eşleşmiyor.');
  }

  const verifiedCredentials = { hashedUsername: enc.hashedUsername, hashedPassword: enc.hashedPassword,
    credFingerprint: credFingerprint(credentials, isTest), isTestMode: isTest };
  const verifiedToken = { token: login.token, expireDate: login.expireDate || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    isTestMode: isTest, senderIdentifier };
  return () => {
    invalidateTenant(settings.tenantId);
    const key = cacheKey(settings.tenantId, isTest);
    tenantCredCache.set(key, verifiedCredentials);
    tenantTokenCache.set(key, verifiedToken);
  };
}

// ─── Ana giriş: firma bazlı token garantisi ─────────────────────────────────

/**
 * ensureTenantToken: Verilen firma için GEÇERLİ bir Bearer token döndürür.
 *
 * Akış (satıcı modeli, docs/21):
 *   1) token cache'te geçerli token varsa döndür (0 API çağrısı)
 *   2) WS kimliğini çöz (firma ayarları → env fallback)
 *   3) hashed creds cache + parmak izi eşleşiyorsa UtilEncrypt ATLANIR
 *      (satıcı: WS kimliği değişmedikçe UtilEncrypt 1 kez yeterli)
 *   4) Login → token cache'e yazılır (24h TTL)
 *
 * env kaynağından login'de global tokenStore da senkronize edilir
 * (efatura.ts gibi mevcut kendi-firmamız akışları bozulmaz).
 */
export async function ensureTenantToken(
  settings: TenantEinvoiceSettings,
  isTest: boolean,
  options?: { verifySender?: boolean; syncGlobal?: boolean },
): Promise<{ token: string; source: TenantWsCredentials['source'] }> {
  HizliConnectService.getBaseUrl(isTest); // Enforce the live lock even when a token is cached.
  const key = cacheKey(settings.tenantId, isTest);
  const expectedSender = normalizeTaxIdentifier(settings.senderIdentifier);

  // 1) Geçerli token var mı?
  const cached = tenantTokenCache.get(key);
  if (
    cached &&
    cached.isTestMode === isTest &&
    (!options?.verifySender || (expectedSender && cached.senderIdentifier === expectedSender)) &&
    cached.expireDate &&
    new Date(cached.expireDate).getTime() - TOKEN_REFRESH_BUFFER_MS > Date.now()
  ) {
    return { token: cached.token, source: tenantCredCache.get(key) ? 'tenant-settings' : 'env-default-firm' };
  }

  // 2) Kimlik çözümle (fail-closed — hata fırlatabilir)
  const creds = resolveTenantWsCredentials(settings);
  const fingerprint = credFingerprint(creds, isTest);

  // 3) UtilEncrypt — yalnızca gerekliyse (satıcı kuralı)
  let hashedCreds = tenantCredCache.get(key);
  if (!hashedCreds || hashedCreds.credFingerprint !== fingerprint || hashedCreds.isTestMode !== isTest) {
    const enc = await HizliConnectService.utilEncrypt(creds.secretKey, creds.username, creds.password, isTest);
    if (!enc.success || !enc.hashedUsername || !enc.hashedPassword) {
      throw new Error(encryptFailure(enc.message, isTest));
    }
    hashedCreds = {
      hashedUsername: enc.hashedUsername,
      hashedPassword: enc.hashedPassword,
      credFingerprint: fingerprint,
      isTestMode: isTest,
    };
    tenantCredCache.set(key, hashedCreds);
  }

  // 4) Login → token
  const login = await HizliConnectService.login(creds.apiKey, hashedCreds.hashedUsername, hashedCreds.hashedPassword, isTest);
  if (!login.success || !login.token) {
    // Başarısız login'de bayat token cache'te KALMAZ (tekrar denemede temiz akış)
    tenantTokenCache.delete(key);
    if (login.rejection === 'credentials' && creds.source === 'tenant-settings') {
      throw new HizliWsCredentialError('HIZLI_WS_CREDENTIALS_REJECTED', 'Hızlı Bilişim kayıtlı portal hesabını reddetti. Firma bağlantısını yeniden doğrulayın.');
    }
    throw new Error(`[${settings.tenantId}] Hızlı Teknoloji Login başarısız: ${login.message}`);
  }
  const senderIdentifier = normalizeTaxIdentifier(login.vkn);
  if (options?.verifySender && (!senderIdentifier || senderIdentifier !== expectedSender)) {
    tenantTokenCache.delete(key);
    if (creds.source === 'tenant-settings' && senderIdentifier && expectedSender) {
      throw new HizliWsCredentialError('HIZLI_WS_CREDENTIALS_REJECTED', 'Kayıtlı Hızlı Bilişim portal hesabı seçili firmayla eşleşmiyor.');
    }
    throw new Error('Web servis hesabı seçili firmanın VKN/TCKN bilgisiyle eşleşmiyor.');
  }

  tenantTokenCache.set(key, {
    token: login.token,
    expireDate: login.expireDate || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    isTestMode: isTest,
    senderIdentifier,
  });

  // Kendi firmamız (env kaynağı) için global tokenStore'u da senkronize et —
  // böylece efatura.ts / hizliTeknolojiProvider.testConnection gibi mevcut
  // akışlar aynı token'ı görür (davranış uyumu).
  if (creds.source === 'env-default-firm' && options?.syncGlobal !== false) {
    tokenStore.token = login.token;
    tokenStore.expireDate = tenantTokenCache.get(key)!.expireDate;
    tokenStore.hashedUsername = hashedCreds.hashedUsername;
    tokenStore.hashedPassword = hashedCreds.hashedPassword;
    tokenStore.isTestMode = isTest;
    tokenStore.lastInitAt = new Date().toISOString();
  }

  return { token: login.token, source: creds.source };
}

/**
 * invalidateTenantToken: YALNIZ token cache'ini temizler, credential cache'ine
 * dokunmaz. 401 (token süresi dolmuş/iptal edilmiş) alındığında çağrılır:
 * bir sonraki `ensureTenantToken` UtilEncrypt'e GİRMEZ, doğrudan Login ile
 * taze token alır (satıcı kuralı: WS kimliği değişmediyse UtilEncrypt 1 kez).
 *
 * Neden gerekli: TOKEN_REFRESH_BUFFER_MS (4 saat) nedeniyle token 20. saatte
 * proaktif yenilenir; ancak token bu süreden ÖNCE sunucu tarafında iptal
 * edilirse (şifre değişikliği, oturum düşmesi) 20 saate kadar her çağrı 401
 * döner ve asla yeniden Login yapılmazdı.
 */
export function invalidateTenantToken(tenantId: string, isTest: boolean, rejectedToken?: string): void {
  const key = cacheKey(tenantId, isTest);
  if (rejectedToken === undefined || tenantTokenCache.get(key)?.token === rejectedToken) tenantTokenCache.delete(key);
}

/**
 * invalidateTenant: Firma ayarları değiştiğinde cache'i temizler.
 * e-invoice-settings PUT ve test-connection çağırır.
 */
export function invalidateTenant(tenantId: string): void {
  tenantCredCache.delete(cacheKey(tenantId, true));
  tenantCredCache.delete(cacheKey(tenantId, false));
  tenantTokenCache.delete(cacheKey(tenantId, true));
  tenantTokenCache.delete(cacheKey(tenantId, false));
}

/** Test/diagnostik: cache durumu özeti (kimlik bilgisi İÇERMEZ) */
export function tenantRegistryStats(): {
  credEntries: number;
  tokenEntries: number;
  tenantsWithValidToken: number;
} {
  const now = Date.now();
  let valid = 0;
  for (const t of tenantTokenCache.values()) {
    if (new Date(t.expireDate).getTime() > now) valid++;
  }
  return { credEntries: tenantCredCache.size, tokenEntries: tenantTokenCache.size, tenantsWithValidToken: valid };
}

/** Test desteği: bir kiracı için doğrudan token cache kaydı oluşturur */
export function setTenantTokenForTest(tenantId: string, isTest: boolean, token: string, expireDate?: string, senderIdentifier?: string): void {
  tenantTokenCache.set(cacheKey(tenantId, isTest), {
    token,
    expireDate: expireDate || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    isTestMode: isTest,
    ...(senderIdentifier ? { senderIdentifier } : {}),
  });
}
