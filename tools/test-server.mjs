import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const port = process.env.ISBEY_E2E_PORT || '4317';
fs.mkdirSync('.verify-tmp', { recursive: true });
/**
 * ⚠️ 2026-12-02 — DİZİN BİRİKMESİ.
 * Eski satır her koşumda YENİ bir `e2e-XXXX` dizini açıyordu. 500+ koşumdan
 * sonra `.verify-tmp` altında 500'den fazla dizin birikti; Windows bind
 * mount'ta `readdir` + `stat` yavaşladı ve E2E testi posta kutusunu ararken
 * `ERR_ABORTED`/zaman aşımı verdi. Artık dizin SABİT ve her açılışta
 * TEMİZLENİR. İzolasyon korunur (tek sunucu = tek dizin; testler sıralı).
 */
/**
 * ⚠️ 2026-12-02 — DİZİN BİRİKMESİ VE SİLİNEMEYEN DOSYALAR.
 * Eski satır her koşumda YENİ `e2e-XXXX` dizini açıyordu. Bu ortamda dosya
 * silme EPERM verdiği için 536 dizin birikti ve başlatma 22 saniyeye çıktı.
 * Artık SABİT bir dizin kullanılır ve içeriği açılışta sıfırlanır.
 * Silme başarısız olursa (EPERM) DB dosyası YENİDEN YAZILIR — içerik yine
 * temiz olur, yalnız dosya kimliği kalır.
 */
// ⚠️ 2026-12-04 — İKİ SUNUCU AYNI DİZİNİ PAYLAŞAMAZ.
// `13-user-accounts` "posta YAPILANDIRILMAMIŞ" durumunu ölçmek için
// `E2E_SMTP_KAPALI=1` ile AYRI bir sunucu (4319) ister (bkz. playwright.config).
// Eski hâlde dizin SABİTti: ikinci sunucu açılırken birincinin veritabanını
// SİLİYORDU. Artık dizin porta göre ayrılır; aynı port tekrar açılırsa
// (yeniden koşum) içerik yine sıfırlanır.
const directory = path.resolve('.verify-tmp', `e2e-aktif-${port}`);
fs.mkdirSync(directory, { recursive: true });
for (const n of fs.readdirSync(directory)) {
  try { fs.rmSync(path.join(directory, n), { recursive: true, force: true }); } catch { /* EPERM: aşağıda üzerine yazılır */ }
}
Object.assign(process.env, {
  NODE_ENV: 'test', HOST: '127.0.0.1', PORT: port, SERVE_STATIC: 'true',
  DATABASE_PATH: path.join(directory, 'database.json'), DOTENV_CONFIG_PATH: path.join(directory, 'no-env'),
  JWT_SECRET: crypto.randomBytes(48).toString('hex'), WEBHOOK_SECRET: crypto.randomBytes(32).toString('hex'),
  HIZLI_BILISIM_ALLOW_PROD: 'false', HIZLI_BILISIM_IS_TEST_MODE: 'true',
  HIZLI_BILISIM_API_KEY: '', HIZLI_BILISIM_WS_USERNAME: '', HIZLI_BILISIM_WS_PASSWORD: '',
  CORS_ALLOW_ORIGINS: `http://127.0.0.1:${port}`, LOCAL_DEV_ALLOW: 'false', TRUST_PROXY: '',
  PUBLIC_APP_URL: 'https://bey360.example.test', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '',
  // Derlenmiş arayüz dizini (Windows bind mount'ta `dist` silinemiyor → /tmp).
  ISBEY_DIST_DIR: process.env.ISBEY_DIST_DIR || '/tmp/dist-e2e',
  // NOT: Giriş hız sınırı KASITLI olarak burada YÜKSELTİLMEZ. Üretim varsayılanı
  // (15 dk / 20 deneme) aynen geçerli kalır; böylece `application.spec.ts` içindeki
  // "login rate limit cannot be bypassed with forged X-Forwarded-For" testi gerçek
  // sınırlayıcıyı sınayabilir. Koşudaki giriş sayısı bu bütçenin ALTINDA tutulur
  // (bkz. tests/01-xslt-studio.spec.ts: oturum bir kez açılır ve paylaşılır).
});
const { initialDatabaseState } = await import('../server/db/seed.ts');
const { adminStoredHash } = await import('../server/tests/fixtures/e2eCredentials.ts');
const { migrateMemberships } = await import('../server/security/memberships.ts');
const fixture = structuredClone(initialDatabaseState);
// Yalnız izole tarayıcı verisi. Demo kuralları her gideri kapsar.
// Burada hem normal masrafı hem KDV dahil eşik üstündeki onayı sınayabiliriz.
fixture.approvalRules = [{
  id: 'e2e-expense-approval', tenantId: 'tnt-isbey', documentType: 'EXPENSE',
  minAmount: 1000, maxAmount: 999999999, approverRole: 'MANAGER',
  approvalOrder: 1, isActive: true, createdAt: '2026-01-01T00:00:00Z',
}];
// Borç takip tarayıcı testleri için yalnız izole veritabanında açık net bakiyeler.
for (const [suffix, debit, credit] of [['receivable', 125, 0], ['payable', 0, 75]]) {
  const id = `debt-e2e-${suffix}`;
  fixture.customers.push({ ...structuredClone(fixture.customers[0]), id, tenantId: 'tnt-isbey',
    code: `TEST-${suffix}`, title: `Takip Test ${suffix}`, currency: 'TRY',
    balance: debit - credit, totalDebit: debit, totalCredit: credit, deletedAt: undefined, active: true });
  fixture.currentTransactions.push({ id: `tx-${id}`, tenantId: 'tnt-isbey', customerId: id,
    customerCode: `TEST-${suffix}`, customerTitle: `Takip Test ${suffix}`, documentNo: `TEST-${suffix}`,
    documentType: 'OPENING_BALANCE', date: '2026-01-01', debit, credit, balance: debit - credit,
    description: 'İzole takip test bakiyesi', userId: 'usr-admin', createdAt: '2026-01-01T00:00:00Z' });
}
// XSLT alış faturası görüntüleyicisi için yalnız izole E2E verisi.
fixture.invoices.push({ ...structuredClone(fixture.invoices[0]), id: 'inv-xslt-purchase',
  invoiceNo: 'ALS-XSLT-000001', type: 'PURCHASE', tenantId: 'tnt-isbey',
  eInvoiceStatus: 'DRAFT', eInvoiceUUID: undefined });
fixture.invoices.push({ ...structuredClone(fixture.invoices[0]), id: 'inv-xslt-recorded-customer',
  invoiceNo: 'SAT-XSLT-SNAPSHOT', customerId: null, customerTitle: 'Kayıtlı Belge Alıcısı',
  invoiceProfile: undefined, invoiceCategory: undefined,
  hizliModel: { invoiceheader: { ProfileID: 'TEMELFATURA', InvoiceTypeCode: 'SATIS', IssueTime: '13:33' },
    customer: { PartyName: 'Kayıtlı Belge Alıcısı', IdentificationID: '0000000000' } } });
fixture.users.find(user => user.username === 'admin').passwordHash = adminStoredHash;
migrateMemberships(fixture);
fs.writeFileSync(process.env.DATABASE_PATH, JSON.stringify(fixture));

/**
 * 2026-12-01 — E2E E-POSTA YAKALAMA (yalnız test).
 * ================================================
 * Üyelik kaydı artık 6 haneli doğrulama kodu e-postayla gönderiyor. Tarayıcı
 * testinin kodu okuyabilmesi için taşıyıcı yakalanır. GERÇEK E-POSTA GİTMEZ.
 *
 * NEDEN BURADA: `nodemailer` modülü, uygulama import edilmeden ÖNCE yamanır.
 * Uygulama `createTransport`'u import anında değil, ilk gönderimde çağırır;
 * yine de erken yamalamak yarışı önler.
 *
 * GÜVENLİK: Bu kod YALNIZ `NODE_ENV=test` altında ve yalnız E2E sunucusunda
 * çalışır. Üretim giriş noktası (`server.js` → `tools/start-production.mjs`)
 * bu dosyayı hiç yüklemez; `NODE_ENV=production` iken bu blok zaten çalışmaz.
 */
if (process.env.NODE_ENV === 'test') {
  const yakalanan = [];
  const kutu = path.join(directory, 'e2e-postalar.json');
  // 2026-12-04: `E2E_SMTP_KAPALI=1` ile SMTP doldurulmaz → sunucunun GERÇEK
  // mailReadiness yanıtı "yapılandırılmamış" olur. Aşağıdaki `Object.assign`
  // bu anahtar verildiğinde ATLANIR (üretim kodunda karşılığı yoktur).
  fs.writeFileSync(kutu, '[]');
  globalThis.__isbeyE2ePostalar = yakalanan;

  // ⚠️ 2026-12-01'DE ÖLÇÜLEN KUSUR: `nodemailer.createTransport` yamalamak
  // İŞE YARAMADI. `mailService` nodemailer'ı **ESM** olarak import ediyor;
  // CJS nesnesini yamamak o bağlamayı değiştirmiyor → transport gerçek SMTP'ye
  // bağlanmaya çalışıyor, `smtp.e2e.local` çözümlenemiyor ve kayıt ~6 saniye
  // sürüp "gönderilemedi" dönüyordu.
  //
  // DÜZELTME: taklit MODÜL düzeyinde değil, SERVİS düzeyinde yapılır —
  // `sendMail` fonksiyonu doğrudan değiştirilir ve gerçek taşıyıcı hiç kurulmaz.
  const mailService = await import('../server/services/mailService.ts');
  console.log('[E2E] mailService kancası kuruluyor; NODE_ENV=', process.env.NODE_ENV);
  const gercekSendMail = mailService.sendMail;
  mailService.__setTestSendMail(async (message) => {
    yakalanan.push({ to: String(message.to || ''), subject: String(message.subject || ''), text: String(message.text || ''), html: String(message.html || '') });
    fs.writeFileSync(kutu, JSON.stringify(yakalanan));
    return { success: true };
  });
  void gercekSendMail;
  console.log('[E2E] kanca kuruldu:', typeof mailService.__setTestSendMail);
  // SMTP yapılandırması DOLU olmalı ki `sendMail` gerçekten çağrılsın
  // (boşsa kuyruk QUEUED kalır ve test kodu okuyamaz).
  if (process.env.E2E_SMTP_KAPALI !== '1') {
    Object.assign(process.env, {
      SMTP_HOST: 'smtp.e2e.local', SMTP_PORT: '587', SMTP_USER: 'e2e', SMTP_PASS: 'e2e',
      SMTP_SECURE: 'false', MAIL_FROM: 'no-reply@isbey.test', MAIL_FROM_NAME: 'İŞBEY E2E',
    });
  } else {
    // Anahtar verildiğinde SMTP AÇIKÇA boşaltılır: .env'den sızabilecek
    // gerçek sunucu bilgisiyle "hazır" görünmesin.
    Object.assign(process.env, { SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', MAIL_FROM: '' });
  }
}

/**
 * 2026-12-01 — E2E MÜKELLEF TAKLİDİ (yalnız test).
 * Üyelik kaydı firma bilgisini Hızlı Bilişim'den çeker; E2E ortamında
 * kimlik bilgisi YOK ve gerçek sağlayıcıya ÇIKILMAZ. Tarayıcı akışını
 * ölçebilmek için mükellef sorgusu yerel olarak yanıtlanır.
 *
 * GÜVENLİK: Yalnız `NODE_ENV=test`. Üretim giriş noktası bu dosyayı yüklemez.
 */
if (process.env.NODE_ENV === 'test') {
  const { HizliBilisimClient } = await import('../server/services/hizliBilisim/hizliBilisimClient.ts');
  HizliBilisimClient.sorgulaMukellef = async (vknTckn) => ({
    durum: 'BULUNDU',
    musteri: {
      externalId: 'e2e-' + vknTckn,
      companyName: 'E2E Test Firma ' + vknTckn,
      title: 'E2E Test Firma ' + vknTckn,
      taxNumber: vknTckn,
      taxOffice: 'E2E Vergi Dairesi',
      city: 'İstanbul', district: 'Merkez',
      address: 'E2E Adres', phone: '02120000000',
    },
  });
}

await import('../server/index.ts');
