import { Router, Request, Response } from 'express';
import { storage } from '../../db/storage';
import { rateLimit } from '../../middleware/productionSecurity';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { TenantEinvoiceSettings } from '../../db/schema';
import { ProviderFactory } from '../../services/providers/providerFactory';
import { invalidateTenant } from '../../services/hizliTenantCredentialRegistry';
import { encryptSecret } from '../../security/credentialVault';
import { configureHizliWsConnection, getCompanyHizliIntegration, HizliCompanyMatchError, hizliConnectionSummary, matchAndSyncCompanyHizliPortfolio } from '../../services/hizliBilisim/hizliPortfolioSettings';

export const v1EinvoiceSettingsRouter = Router();

v1EinvoiceSettingsRouter.use(requireAuth, resolveTenant);

v1EinvoiceSettingsRouter.get('/settings/hizli-connection', requirePermission(PERMISSIONS.COMPANY_UPDATE), (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ success: true, hizliIntegration: getCompanyHizliIntegration(storage.getState(), req.tenantId!) });
});

v1EinvoiceSettingsRouter.post('/settings/hizli-connection', requirePermission(PERMISSIONS.COMPANY_UPDATE),
  rateLimit({ name: 'tenant-hizli-ws', windowMs: 60_000, max: 12 }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await configureHizliWsConnection(req.tenantId!, req.body,
        { userId: req.user.id, username: req.user.username, ipAddress: req.ip || '' });
      return res.json({ success: true, ...result });
    } catch (error) {
      const status = error instanceof HizliCompanyMatchError ? error.status : 409;
      return res.status(status).json({ success: false, message: error instanceof Error ? error.message : 'Firma bağlantısı güncellenemedi.' });
    }
  });

/**
 * GET /api/v1/e-invoice/settings
 * Şirketin e-Dönüşüm entegrasyon ayarlarını döner (Hassas şifreler maskeli)
 */
v1EinvoiceSettingsRouter.get('/settings', requirePermission(PERMISSIONS.COMPANY_VIEW), (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const db = storage.getState();
  const company = db.tenants.find(tenant => tenant.id === tenantId);
  const settings = (db.tenantEinvoiceSettings || []).find(s => s.tenantId === tenantId);
  const hizliConnection = hizliConnectionSummary(db, tenantId, settings);

  if (!settings) {
    // 2026-09-12 (fail-closed): Kiracının kayıtlı ayarı YOKSA burada artık
    // Entegratör alanı UYDURULMAZ (eskiden burada test sağlayıcısı yazılıydı).
    // Önceki hâlde arayüz bu nesneyi "kayıtlı ayar" sanıp test sağlayıcısını
    // seçili gösteriyor, ardından /test-connection "bağlantı başarılı"
    // dönüyordu — hiç entegratör yapılandırılmamışken.
    // Doğru cevap: yapılandırma yoktur (`configured: false`, boş providerId).
    const defaultSettings: TenantEinvoiceSettings = {
      id: `set-${tenantId}`,
      tenantId,
      providerId: '',
      environment: 'TEST',
      senderIdentifier: company?.taxNumber || '',
      senderTitle: company?.name || '',
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    return res.json({ success: true, configured: false, settings: defaultSettings, hizliConnection });
  }

  // Güvenlik: Hassas şifreleri maskele
  const maskedSettings = {
    ...settings,
    encryptedPassword: settings.encryptedPassword ? '************' : undefined,
    apiKeyEncrypted: settings.apiKeyEncrypted ? '************' : undefined,
    apiSecretEncrypted: settings.apiSecretEncrypted ? '************' : undefined,
  };

  res.json({ success: true, configured: true, settings: maskedSettings, hizliConnection });
});

/**
 * POST /settings/auto-transfer — Otomatik fatura aktarımı anahtarı (aktif/pasif).
 * Entegrasyon ayarının geri kalanına dokunmaz; yalnız anahtarı değiştirir ve
 * denetim kaydına yazar. Kayıtlı ayar yoksa 400 (uydurma ayar açılmaz).
 */
v1EinvoiceSettingsRouter.post('/settings/auto-transfer', requirePermission(PERMISSIONS.COMPANY_UPDATE), (req, res) => {
  const tenantId = req.tenantId!;
  const enabled = req.body?.enabled;
  if (typeof enabled !== 'boolean') {
    return res.status(400).json({ success: false, message: 'enabled alanı true/false olmalıdır.' });
  }
  const db = storage.getState();
  const settings = (db.tenantEinvoiceSettings || []).find(s => s.tenantId === tenantId);
  if (!settings) {
    return res.status(400).json({ success: false, message: 'Önce e-Dönüşüm entegrasyon ayarını kaydedin; ardından otomatik aktarımı açabilirsiniz.' });
  }
  const now = new Date().toISOString();
  storage.update(draft => {
    const target = (draft.tenantEinvoiceSettings || []).find(s => s.tenantId === tenantId)!;
    target.autoTransferEnabled = enabled;
    target.updatedAt = now;
  }, true);
  storage.addAuditLog({
    userId: req.user.id, username: req.user.fullName || req.user.username, companyId: tenantId,
    action: enabled ? 'AUTO_TRANSFER_ENABLED' : 'AUTO_TRANSFER_DISABLED', module: 'SETTINGS',
    ipAddress: req.ip || '127.0.0.1',
    details: `Otomatik fatura aktarımı ${enabled ? 'AÇILDI' : 'KAPATILDI'}.`,
  });
  return res.json({ success: true, enabled, message: enabled ? 'Otomatik fatura aktarımı açıldı.' : 'Otomatik fatura aktarımı kapatıldı.' });
});

v1EinvoiceSettingsRouter.post('/settings/portfolio-sync', requirePermission(PERMISSIONS.COMPANY_UPDATE), async (req, res) => {
  try {
    // 2026-12-02: Codex burada `syncLinkedHizliPortfolio` çağırıyordu ama o fonksiyon
    // HİÇBİR YERDE TANIMLI DEĞİLDİ (yarım iş). Aynı işi yapan MEVCUT fonksiyon
    // `matchAndSyncCompanyHizliPortfolio` kullanılır; yeni fonksiyon uydurulmadı.
    const result = await matchAndSyncCompanyHizliPortfolio(req.tenantId!, { userId: req.user.id, username: req.user.username, ipAddress: req.ip || '' });
    if (!result) return res.status(404).json({ success: false, message: 'Bu firmanın Hızlı Bilişim havuz eşleşmesi bulunamadı.' });
    return res.json({ success: true, ...result });
  } catch (error: any) {
    // 2026-12-02: Test sözleşmesi — havuz eşleşmesi YOKSA 404, çakışma/doğrulama
    // hatası ise 409. `HizliCompanyMatchError` durum kodunu KENDİ taşır; körü körüne
    // 409 dönmek "eşleşme yok" durumunu 409'a çeviriyordu (ölçüldü: 409 ≠ 404).
    const durum = error instanceof HizliCompanyMatchError ? error.status : 502;
    return res.status(durum).json({ success: false, message: error.message });
  }
});

/**
 * PUT /api/v1/e-invoice/settings
 * Şirket e-Dönüşüm entegrasyon ayarlarını günceller
 */
v1EinvoiceSettingsRouter.put('/settings', requirePermission(PERMISSIONS.COMPANY_UPDATE), (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const user = req.user!;
  const db = storage.getState();
  const company = db.tenants.find(tenant => tenant.id === tenantId);

  const {
    providerId,
    environment,
    username,
    password,
    apiKey,
    apiSecret,
    senderIdentifier,
    senderTitle,
    senderAliasGB,
    senderAliasPK,
    defaultInvoiceProfile,
    defaultDespatchProfile,
    autoSendToGib,
    defaultInvoicePrefix,
    autoTransferEnabled,
  } = req.body;
  if (autoTransferEnabled !== undefined && typeof autoTransferEnabled !== 'boolean') {
    return res.status(400).json({ success: false, message: 'Otomatik aktarım alanı true/false olmalıdır.' });
  }

  const requestedPrefix = defaultInvoicePrefix === undefined ? undefined : String(defaultInvoicePrefix).trim().toUpperCase();
  if (requestedPrefix !== undefined && !/^[A-Z][A-Z0-9]{2}$/.test(requestedPrefix)) {
    return res.status(400).json({ success: false, message: 'Fatura serisi harfle başlayan üç büyük harf/rakam olmalıdır.' });
  }

  if (!db.tenantEinvoiceSettings) db.tenantEinvoiceSettings = [];
  let settings = db.tenantEinvoiceSettings.find(s => s.tenantId === tenantId);

  // 2026-09-12 (fail-closed): Entegratör AÇIKÇA seçilmelidir. `providerId`
  // varsayılanı test sağlayıcısıydı; alanı hiç göndermeyen bir istemci, farkında
  // olmadan kiracıyı ona bağlıyor ve "bağlantı başarılı" görüyordu. Artık kayıtlı ve
  // tanınan bir entegratör yoksa ayar KAYDEDİLMEZ (400).
  const requestedProvider = String(providerId ?? settings?.providerId ?? '').trim().toUpperCase();
  if (!requestedProvider) {
    return res.status(400).json({
      success: false,
      message: 'Entegratör (providerId) seçilmelidir. Kayıtlı entegratörler: ' +
        ProviderFactory.getAllProviders().map(p => p.id).join(', ') + '.',
    });
  }
  if (!ProviderFactory.getAllProviders().some(p => p.id.toUpperCase() === requestedProvider)) {
    return res.status(400).json({
      success: false,
      message: `Tanınmayan entegratör: '${providerId}'. Kayıtlı entegratörler: ` +
        ProviderFactory.getAllProviders().map(p => p.id).join(', ') + '.',
    });
  }

  // 2026-09-12: Ortam (environment) artık doğrulanır ve AÇIKÇA yazılır.
  // Önceden alan hiç gönderilmediğinde sessizce 'TEST' kabul ediliyor, denetim
  // kaydı ise HAM gövdedeki değeri (çoğu zaman `undefined`) yazıyordu — yani
  // "hangi ortama kaydedildi" sorusunun cevabı denetim izinde yoktu.
  // Güvenli varsayılan yine TEST'tir (CLAUDE.md md.1: canlı kullanım onay
  // fazından önce açılmaz); ancak artık görünmez değildir ve tanınmayan bir
  // değer sessizce kabul edilmez.
  const rawEnvironment = String(environment ?? settings?.environment ?? 'TEST').trim().toUpperCase();
  if (rawEnvironment !== 'TEST' && rawEnvironment !== 'PRODUCTION') {
    return res.status(400).json({
      success: false,
      message: `Geçersiz ortam: '${environment}'. Yalnızca TEST veya PRODUCTION olabilir.`,
    });
  }
  // 2026-09-13 (KRİTİK — production kaçağı): Bu ayar TÜM e-Dönüşüm yığınını
  // yönlendirir. ProviderFactory `settings.environment`'ı okuyup isTest türetir
  // (hizliTeknolojiProvider) ve hizli-defter.ts base URL'i buradan seçilir.
  // Önceden bu uç, `environment='PRODUCTION'` isteğini hiçbir kilit olmadan
  // kaydediyordu; yani kiracı kendi ayarını canlıya çevirip e-Belge/e-Defter
  // çağrılarını econnect.hizliteknoloji.com.tr'ye yöneltebiliyordu. efatura.ts
  // tarafındaki fail-closed kilit (HIZLI_BILISIM_ALLOW_PROD) burada YOKTU —
  // CLAUDE.md md.1 "canlı kullanım QA onay fazından önce açılmaz" ihlaliydi.
  if (rawEnvironment === 'PRODUCTION' && process.env.HIZLI_BILISIM_ALLOW_PROD !== 'true') {
    return res.status(403).json({
      success: false,
      message: 'CANLI (production) e-Dönüşüm ortamı QA onay fazı öncesi kapalıdır. Ortam TEST olarak kalmalıdır.',
    });
  }
  const requestedEnvironment = rawEnvironment as 'TEST' | 'PRODUCTION';

  if (['HIZLI_TEKNOLOJI', 'HIZLI'].includes(requestedProvider) &&
      [apiKey, apiSecret].some(value => value !== undefined && value !== '' && value !== '************')) {
    return res.status(400).json({ success: false,
      message: 'Hızlı Bilişim API ve SecretKey anahtarları tüm firmalar için sunucudan kullanılır. Yalnız firma portal giriş bilgilerini kaydedin.' });
  }

  const now = new Date().toISOString();

  if (!settings) {
    settings = {
      id: `set-${tenantId}`,
      tenantId,
      providerId: requestedProvider,
      environment: requestedEnvironment,
      senderIdentifier: senderIdentifier || company?.taxNumber || '',
      senderTitle: senderTitle || company?.name,
      senderAliasGB,
      senderAliasPK,
      defaultInvoiceProfile: defaultInvoiceProfile || 'TEMELFATURA',
      defaultDespatchProfile: defaultDespatchProfile || 'TEMELIRSALIYE',
      autoSendToGib: autoSendToGib || false,
      autoTransferEnabled: autoTransferEnabled === true,
      integrationEnabled: true,
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    };
    db.tenantEinvoiceSettings.push(settings);
  } else {
    settings.providerId = requestedProvider;
    settings.environment = requestedEnvironment;
    if (senderIdentifier) settings.senderIdentifier = senderIdentifier;
    if (senderTitle) settings.senderTitle = senderTitle;
    if (senderAliasGB) settings.senderAliasGB = senderAliasGB;
    if (senderAliasPK) settings.senderAliasPK = senderAliasPK;
    if (defaultInvoiceProfile) settings.defaultInvoiceProfile = defaultInvoiceProfile;
    if (defaultDespatchProfile) settings.defaultDespatchProfile = defaultDespatchProfile;
    if (autoSendToGib !== undefined) settings.autoSendToGib = autoSendToGib;
    if (autoTransferEnabled !== undefined) settings.autoTransferEnabled = autoTransferEnabled;
    settings.updatedAt = now;
  }

  // Şifre güncellenmişse sakla.
  if (requestedPrefix !== undefined) settings.defaultInvoicePrefix = requestedPrefix;
  // 2026-09-14 (kimlik bilgisi sertleştirmesi): Burada eskiden
  // `Buffer.from(x).toString('base64')` yazılıyordu. base64 bir KODLAMADIR,
  // şifreleme değildir — `data/database.json` ele geçtiğinde firma WS şifreleri
  // tek satırla düz metne dönüyordu. Hızlı Bilişim duyurusunun güvenlik notu
  // ("...password bilgileri localde, uygulama dosyalarında... saklanmamalıdır")
  // gereği artık AES-256-GCM ile şifrelenir (server/security/credentialVault.ts).
  // Alan adları geriye dönük uyum için korundu; okuma tarafı hem yeni hem eski
  // biçimi çözer (bkz. decryptSecret).
  if (username) settings.username = username;
  if (password && password !== '************') {
    settings.encryptedPassword = encryptSecret(password);
  }
  if (apiKey && apiKey !== '************') {
    settings.apiKeyEncrypted = encryptSecret(apiKey);
  }
  if (apiSecret && apiSecret !== '************') {
    settings.apiSecretEncrypted = encryptSecret(apiSecret);
  }

  // Bey360 (docs/21): WS kimliği değiştiyse firma bazlı UtilEncrypt/token cache'i temizle —
  // sonraki gönderim yeni kimlikle yeniden şifrelenir + Login olur (satıcı kuralı: kimlik
  // değişmedikçe UtilEncrypt 1 kez yeterli; değiştiyse tekrar edilir).
  invalidateTenant(tenantId);

  storage.addAuditLog({
    userId: user.id,
    username: user.fullName || user.username,
    companyId: tenantId,
    action: 'EINVOICE_SETTINGS_UPDATED',
    module: 'SETTINGS',
    ipAddress: req.ip || '127.0.0.1',
    details: `e-Dönüşüm entegrasyon ayarları güncellendi (Provider: ${requestedProvider}, Ortam: ${requestedEnvironment}).`,
  });

  storage.save();

  const masked = {
    ...settings,
    encryptedPassword: settings.encryptedPassword ? '************' : undefined,
    apiKeyEncrypted: settings.apiKeyEncrypted ? '************' : undefined,
    apiSecretEncrypted: settings.apiSecretEncrypted ? '************' : undefined,
  };

  res.json({ success: true, message: 'e-Dönüşüm ayarları başarıyla kaydedildi.', settings: masked });
});

/**
 * POST /api/v1/e-invoice/test-connection
 * Seçilen provider ile canlı veya test bağlantı denemesi yapar
 */
v1EinvoiceSettingsRouter.post('/test-connection', requirePermission(PERMISSIONS.COMPANY_VIEW), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;

  // 2026-09-12: `getProviderForTenant` artık fail-closed (yapılandırma yoksa
  // hata fırlatır). Önceki kodda bu çağrı try BLOĞUNUN DIŞINDAYDI; dolayısıyla
  // yapılandırma hatası 500 üretirdi. Artık ayarsızlık açık bir 400 cevabıdır
  // — ve hiçbir koşulda "bağlantı başarılı" DENMEZ (test sağlayıcısına
  // sessiz düşüş yok: fabrika artık fail-closed).
  let provider;
  let settings;
  try {
    ({ provider, settings } = ProviderFactory.getProviderForTenant(tenantId));
  } catch (err: any) {
    return res.status(400).json({
      success: false,
      configured: false,
      // (yukarıdaki catch zaten yalnızca yapılandırma hatası için ayrılmıştır)
      message: err?.message || 'e-Dönüşüm entegratörü yapılandırılmamış.',
    });
  }

  try {
    const result = await provider.testConnection(settings);
    res.json({
      success: result.success,
      provider: provider.name,
      environment: settings.environment,
      message: result.message,
      durationMs: result.durationMs,
    });
  } catch (err: any) {
    res.status(400).json({ success: false, message: `Bağlantı testi başarısız: ${err.message}` });
  }
});

/**
 * GET /api/v1/e-invoice/providers
 * Sistemde kayıtlı provider listesini döner
 */
v1EinvoiceSettingsRouter.get('/providers', (req: Request, res: Response) => {
  const providers = ProviderFactory.getAllProviders();
  res.json({ success: true, providers });
});
