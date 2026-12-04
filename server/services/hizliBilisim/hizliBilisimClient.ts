import axios from 'axios';
import { storage } from '../../db/storage';

export const isHizliAlias = (value: unknown): value is string =>
  typeof value === 'string' && /^urn:mail:[a-z0-9._%+@-]+$/i.test(value.trim()) && value.length <= 254;

function uniqueAlias(values: unknown[]): string | undefined {
  const aliases = [...new Set(values.filter(isHizliAlias).map(value => value.trim()))];
  return aliases.length === 1 ? aliases[0] : undefined;
}

export interface RemoteHizliCustomer {
  externalId: string;
  companyName: string;
  title: string;
  taxNumber: string;
  taxOffice: string;
  contactName: string;
  phone: string;
  email: string;
  address?: string;
  city?: string;
  district?: string;
  registeredAt?: string;
  isActive?: boolean;
  customerType?: string;
  dealerName?: string;
  pkEtiket?: string;
  gbEtiket?: string;
  sozlesmeDurumu?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// HIZLI BİLİŞİM RESMİ REST API ENTEGRASYON CLIENT'I
// Flow: UtilEncrypt (SecretKey) -> Login (ApiKey) -> Bearer Token (JWT 1 Gün)
// Token süresi: satıcı teyidi 2026-09-09 (docs/21) — 24 saat, yenileme = tekrar Login
// ─────────────────────────────────────────────────────────────────────────────

export class HizliBilisimClient {
  private static cachedToken: string | null = null;
  private static tokenExpiresAt: number = 0;

  // ───────────────────────────────────────────────────────────────────────────
  // KALDIRILDI (2026-09-12): `KNOWN_CUSTOMER_VKNS` sabit VKN listesi.
  //
  // Neden kaldırıldı: `fetchRemoteCustomers()` bu 14 gerçek mükellef VKN'ini
  // döngüye sokup sonucu "N adet müşteri Hızlı Bilişim resmi API üzerinden
  // CANLI çekildi" diye raporluyordu. Oysa liste koddan geliyordu — API'de
  // "tüm mükellefleri listele" uç noktası YOK (satıcı Swagger'ı, 2026-09-12
  // doğrulaması: eConnect'te MusteriGetir/MukellefBilgisiSorgulama var, liste
  // ucu yok). Bu, CLAUDE.md'deki "API response'u uydurma / simüle etme"
  // yasağının ihlaliydi. Sabit liste ayrıca gerçek müşteri VKN'lerini kaynak
  // koda gömüyordu (PII + bakım yükü).
  //
  // Yerine ne geldi: tek mükellef sorgusu (`fetchCustomerByVkn`) gerçek API
  // çağrısı olarak korunuyor. Toplu liste gerektiğinde VKN'ler ÇAĞIRANDAN
  // parametre olarak alınır — uydurma bir "hepsini getir" yoktur.
  // ───────────────────────────────────────────────────────────────────────────

  public static getConfig() {
    // FAZ 17: Credential'lar sadece .env'den okunur — hardcode fallback kaldırıldı
    const apiUrl = process.env.HIZLI_BILISIM_API_URL?.trim().replace(/\/+$/, '');
    const apiKey = process.env.HIZLI_BILISIM_API_KEY;
    const secretKey = process.env.HIZLI_BILISIM_SECRET_KEY;
    const wsUsername = process.env.HIZLI_BILISIM_WS_USERNAME;
    const wsPassword = process.env.HIZLI_BILISIM_WS_PASSWORD;

    if (!apiUrl || !apiKey || !secretKey || !wsUsername || !wsPassword) {
      throw new Error(
        '[HızlıBilişim] Eksik yapılandırma: HIZLI_BILISIM_API_URL, HIZLI_BILISIM_API_KEY, ' +
        'HIZLI_BILISIM_SECRET_KEY, HIZLI_BILISIM_WS_USERNAME, HIZLI_BILISIM_WS_PASSWORD ' +
        'ortam değişkenleri .env dosyasında tanımlı olmalıdır.'
      );
    }

    return {
      apiUrl,
      apiKey,
      secretKey,
      wsUsername,
      wsPassword,
      timeout: Number(process.env.HIZLI_BILISIM_TIMEOUT) || 30000,
      isTestMode: process.env.HIZLI_BILISIM_IS_TEST_MODE === 'true',
    };
  }

  /**
   * 1. Hızlı Bilişim UtilEncrypt + Login ile Bearer Token Alımı
   */
  public static async getAuthToken(): Promise<{
    token: string | null;
    customerInfo?: any;
    error?: string;
  }> {
    const now = Date.now();
    if (this.cachedToken && this.tokenExpiresAt > now) {
      return { token: this.cachedToken };
    }

    const config = this.getConfig();

    try {
      // Adım 1: UtilEncrypt
      const encResponse = await axios.post(
        `${config.apiUrl}/HizliApi/RestApi/UtilEncrypt`,
        {
          secretKey: config.secretKey,
          username: config.wsUsername,
          password: config.wsPassword,
        },
        {
          headers: { 'Content-Type': 'application/json' },
          timeout: config.timeout,
        }
      );

      const encData = encResponse.data;
      // FAZ 25.3 #8 (docs/16 H.2): UtilEncrypt yanıtı hashed kimlik bilgileri içerir —
      // tam yanıtı log'lamak canlı credential sızıntısıdır.
      // 2026-09-12: başarı durumu console.log ile de yazılmaz (CLAUDE.md: console.log yasak).
      // Bilgi zaten dönüş değerinde taşınıyor; çağıran log'lamak isterse console.warn kullanır.

      if (!encData?.username || !encData?.password) {
        return {
          token: null,
          error: encData?.Message || 'UtilEncrypt kimlik şifreleme başarısız oldu.',
        };
      }

      // Adım 2: Login
      const loginResponse = await axios.post(
        `${config.apiUrl}/HizliApi/RestApi/Login`,
        {
          apiKey: config.apiKey,
          username: encData.username,
          password: encData.password,
        },
        {
          headers: { 'Content-Type': 'application/json' },
          timeout: config.timeout,
        }
      );

      const rawLoginData = loginResponse.data;
      const loginData = Array.isArray(rawLoginData) ? rawLoginData[0] : rawLoginData;

      if (!loginData?.IsSucceeded || !loginData?.Token) {
        return {
          token: null,
          error: loginData?.Message || 'Hızlı Bilişim web servis oturumu açılamadı.',
        };
      }

      this.cachedToken = loginData.Token;
      // Satıcı teyidi (docs/21): token 1 gün geçerli. Cache, tam TTL'e yakın tutulur;
      // süresi bitmeden küçük bir tampon bırakılır (yenileme = tekrar Login, UtilEncrypt tekrar edilmez).
      this.tokenExpiresAt = now + 20 * 60 * 60 * 1000;

      return {
        token: loginData.Token,
        customerInfo: loginData,
      };
    } catch (err: any) {
      return {
        token: null,
        error: `Hızlı Bilişim Kimlik Doğrulama Hatası: ${err.response?.data?.Message || err.message}`,
      };
    }
  }

  /**
   * 1b. Özel firma/mükellef kullanıcı adı ve şifresi ile UtilEncrypt + Login çalıştırma
   */
  public static async authenticateWithCredentials(wsUsername: string, wsPassword: string): Promise<{
    success: boolean;
    token: string | null;
    expiresAt?: string;
    customerInfo?: any;
    error?: string;
  }> {
    const config = this.getConfig();
    try {
      // 1. UtilEncrypt
      const encResponse = await axios.post(
        `${config.apiUrl}/HizliApi/RestApi/UtilEncrypt`,
        {
          secretKey: config.secretKey,
          username: wsUsername,
          password: wsPassword,
        },
        {
          headers: { 'Content-Type': 'application/json' },
          timeout: config.timeout,
        }
      );

      const encData = encResponse.data;
      if (!encData?.username || !encData?.password) {
        return {
          success: false,
          token: null,
          error: encData?.Message || 'UtilEncrypt kimlik şifreleme başarısız oldu.',
        };
      }

      // 2. Login
      const loginResponse = await axios.post(
        `${config.apiUrl}/HizliApi/RestApi/Login`,
        {
          apiKey: config.apiKey,
          username: encData.username,
          password: encData.password,
        },
        {
          headers: { 'Content-Type': 'application/json' },
          timeout: config.timeout,
        }
      );

      const rawLoginData = loginResponse.data;
      const loginData = Array.isArray(rawLoginData) ? rawLoginData[0] : rawLoginData;

      if (!loginData?.IsSucceeded || !loginData?.Token) {
        return {
          success: false,
          token: null,
          error: loginData?.Message || 'Hızlı Bilişim web servis oturumu açılamadı (Kullanıcı adı veya şifre hatalı).',
        };
      }

      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      return {
        success: true,
        token: loginData.Token,
        expiresAt,
        customerInfo: loginData,
      };
    } catch (err: any) {
      return {
        success: false,
        token: null,
        error: `Hızlı Bilişim Bağlantı Hatası: ${err.response?.data?.Message || err.message}`,
      };
    }
  }

  /**
   * 2. Bağlantı Testi (Test Connection)
   *
   * 2026-09-12 uydurma temizliği: Önceki sürüm auth başarılı olduğu anda
   * `customerServiceAvailable: true` döndürüyor ve `totalRemoteCount` olarak
   * SABİT VKN listesinin uzunluğunu veriyordu. İkisi de ölçüm değildi:
   * mükellef sorgu servisinin çalıştığı hiç denenmemiş, "toplam uzak kayıt"
   * ise API'den değil koddan geliyordu. Artık yalnız gerçekten ölçülen şey
   * raporlanır: sunucuya erişim + kimlik doğrulama. Mükellef servisinin
   * durumu AYRICA ölçülmelidir (bkz. probeCustomerService) — varsayılmaz.
   */
  public static async testConnection(): Promise<{
    success: boolean;
    serverReachable: boolean;
    authSuccess: boolean;
    customerServiceAvailable: boolean | null;
    message: string;
    latencyMs: number;
    customerInfo?: any;
  }> {
    const start = Date.now();
    const auth = await this.getAuthToken();
    const latencyMs = Date.now() - start;

    if (!auth.token) {
      return {
        success: false,
        serverReachable: false,
        authSuccess: false,
        customerServiceAvailable: null,
        message: auth.error || 'Bağlantı kurulamadı.',
        latencyMs,
      };
    }

    const firma = [auth.customerInfo?.MusteriAdi, auth.customerInfo?.VknTckn]
      .filter(Boolean)
      .join(' ');
    return {
      success: true,
      serverReachable: true,
      authSuccess: true,
      // Ölçülmedi: test yalnız erişim + kimlik doğrulamayı kapsar.
      customerServiceAvailable: null,
      message: `Hızlı Bilişim API bağlantısı kuruldu${firma ? `. Mükellef: ${firma}` : ''}.`,
      latencyMs,
      customerInfo: auth.customerInfo,
    };
  }

  /**
   * 2b. Mükellef sorgu servisinin gerçekten çalışıp çalışmadığını ÖLÇER.
   *
   * Varsayım yerine tek gerçek sorgu yapılır: verilen VKN/TCKN için
   * `fetchCustomerByVkn` çağrılır ve dönen sonuç raporlanır. Kayıt bulunamazsa
   * bu bir servis arızası DEĞİLDİR (mükellef gerçekten yok olabilir) — bu
   * yüzden `reachable: true, found: false` döner; yalnız ağ/auth hatası
   * `reachable: false` üretir.
   */
  public static async probeCustomerService(vknTckn: string): Promise<{
    reachable: boolean;
    found: boolean;
    message: string;
  }> {
    const auth = await this.getAuthToken();
    if (!auth.token) {
      return { reachable: false, found: false, message: auth.error || 'Oturum açılamadı.' };
    }
    try {
      const customer = await this.fetchCustomerByVkn(vknTckn);
      return {
        reachable: true,
        found: !!customer,
        message: customer
          ? `Mükellef sorgusu çalışıyor (${vknTckn}).`
          : `Mükellef sorgusu çalışıyor ancak ${vknTckn} için kayıt dönmedi.`,
      };
    } catch (err: any) {
      return { reachable: false, found: false, message: `Mükellef sorgusu başarısız: ${err.message}` };
    }
  }

  /**
   * 3. Tekil Müşteri Bilgisini Canlı API'den Çek (MusteriGetir + MukellefBilgisi)
   *
   * 2026-10-01: Gövde `musteriGetirCagri`'ya taşındı. Bu sarmalayıcı, taşıma
   * hatasını YUTAR ve `null` döndürür (mevcut çağıranların beklediği davranış).
   * Hata SINIFINI bilmek isteyen çağıran `sorgulaMukellef` kullanmalıdır —
   * "bulunamadı" ile "yetki hatası" ayırt edilemezse operatör yanlış yönlenir.
   */
  public static async fetchCustomerByVkn(vknTckn: string): Promise<RemoteHizliCustomer | null> {
    try {
      return await this.musteriGetirCagri(vknTckn);
    } catch (err: any) {
      console.warn(`[HizliBilisim] VKN (${vknTckn}) sorgu uyarısı:`, err.message);
      return null;
    }
  }

  public static portfolioEnvironment(): 'TEST' | 'PRODUCTION' | undefined {
    const url = process.env.HIZLI_BILISIM_API_URL?.trim().replace(/\/+$/, '').toLowerCase();
    if (url === 'https://econnecttest.hizliteknoloji.com.tr') return 'TEST';
    if (url === 'https://econnect.hizliteknoloji.com.tr' && process.env.HIZLI_BILISIM_ALLOW_PROD === 'true'
      && process.env.HIZLI_BILISIM_IS_TEST_MODE !== 'true') return 'PRODUCTION';
  }

  /**
   * KALAN KONTÖR SORGUSU (2026-12-04) — sağlayıcının KENDİ sayacı.
   *
   * ÖLÇÜLEN SÖZLEŞME (salt-okuma sondası):
   *   GET /HizliApi/RestApi/KalanKontorSorgula?vkn_tckn=<vkn>&birimTuru=FaturaAdedi
   *   → 200 { kalanKontor: "2088,00", sonucVerisi: { toplamFaturaAdedi,
   *           toplamAlanBoyutu, harcananGelenFaturaMiktari,
   *           harcananGidenFaturaMiktari, harcananEArsivFaturaMiktari,
   *           harcananAlanMiktari }, IsSucceeded, Message }
   *
   *   • `birimTuru` YALNIZ `FaturaAdedi` kabul ediyor; diğer değerler 400
   *     ("The request is invalid.") → e-Arşiv/e-İrsaliye için AYRI bakiye YOK.
   *   • `kalanKontor` STRING ve Türkçe ondalık ("2088,00").
   *
   * Bu metot YALNIZ OKUR. Kontör tüketmez, hareket oluşturmaz.
   */
  public static async kalanKontorSorgula(vknTckn: string, birimTuru = 'FaturaAdedi'): Promise<{
    success: boolean;
    data?: any;
    message?: string;
    hataSinifi?: 'YAPILANDIRMA' | 'KIMLIK' | 'YETKI' | 'HIZ_SINIRI' | 'SUNUCU' | 'ZAMAN_ASIMI' | 'AG' | 'BILINMEYEN';
  }> {
    const auth = await this.getAuthToken();
    if (!auth.token) {
      return { success: false, message: auth.error || 'Hızlı Bilişim API oturumu açılamadı.', hataSinifi: 'KIMLIK' };
    }
    const config = this.getConfig();
    try {
      const res = await axios.get(
        `${config.apiUrl}/HizliApi/RestApi/KalanKontorSorgula?vkn_tckn=${encodeURIComponent(vknTckn)}&birimTuru=${encodeURIComponent(birimTuru)}`,
        { headers: { Authorization: `Bearer ${auth.token}` }, timeout: config.timeout },
      );
      return { success: true, data: res.data };
    } catch (err: any) {
      const sinif = this.hataSiniflandir(err);
      console.warn(`[HizliBilisim] KalanKontorSorgula hatası (${vknTckn}) [${sinif}]:`, err?.response?.data?.Message || err?.message);
      return {
        success: false,
        message: `Kalan kontör sorgulanamadı: ${err?.response?.data?.Message || err?.message}`,
        hataSinifi: sinif,
      };
    }
  }

  /**
   * KONTÖR HAREKETLERİ (2026-12-04) — platform hesabının hareket listesi.
   *
   * ÖLÇÜLEN SÖZLEŞME:
   *   GET /HizliApi/RestApi/KontorHareketleri
   *   → 200 { krediRaporList: [...10 kayıt], TotalCount: 202, IsSucceeded, Message }
   *     Kayıt alanları: KontorId, VknTckn, BirimTuru, IslemTuru, OdemeTuru,
   *     BirimMiktari, Fiyat, SatinAlmaTarihi, TaksitSayisi,
   *     KullanimBaslangicTarihi, KullanimBitisTarihi, Aciklama
   *
   *   ⚠️ SAYFALAMA YOK: 13 farklı parametre adı denendi (page/pageSize,
   *   sayfa/sayfaBoyutu, PageIndex/PageSize, offset, start, limit, take,
   *   size, count…) — hepsi YOK SAYILDI, her zaman aynı ilk 10 kayıt döndü.
   *   Tarih filtresi parametreleri de yok sayıldı. Bu yüzden `TotalCount` 202
   *   olsa da yalnız ilk 10 kayıt alınabilir; bu SINIR çağırana bildirilir
   *   (`totalCount` + `pageSize`).
   *
   * Bu metot YALNIZ OKUR.
   */
  public static async kontorHareketleri(): Promise<{
    success: boolean;
    data?: any;
    message?: string;
    hataSinifi?: 'YAPILANDIRMA' | 'KIMLIK' | 'YETKI' | 'HIZ_SINIRI' | 'SUNUCU' | 'ZAMAN_ASIMI' | 'AG' | 'BILINMEYEN';
  }> {
    const auth = await this.getAuthToken();
    if (!auth.token) {
      return { success: false, message: auth.error || 'Hızlı Bilişim API oturumu açılamadı.', hataSinifi: 'KIMLIK' };
    }
    const config = this.getConfig();
    try {
      const res = await axios.get(`${config.apiUrl}/HizliApi/RestApi/KontorHareketleri`, {
        headers: { Authorization: `Bearer ${auth.token}` }, timeout: config.timeout,
      });
      return { success: true, data: res.data };
    } catch (err: any) {
      const sinif = this.hataSiniflandir(err);
      console.warn(`[HizliBilisim] KontorHareketleri hatası [${sinif}]:`, err?.response?.data?.Message || err?.message);
      return {
        success: false,
        message: `Kontör hareketleri alınamadı: ${err?.response?.data?.Message || err?.message}`,
        hataSinifi: sinif,
      };
    }
  }

  public static async readPortfolioCustomer(vknTckn: string, environment: 'TEST' | 'PRODUCTION') {
    if (!process.env.HIZLI_BILISIM_API_URL?.trim()) return { state: 'unavailable' as const };
    if (this.portfolioEnvironment() !== environment) {
      return { state: 'environment' as const };
    }
    try {
      const customer = await this.musteriGetirCagri(vknTckn, true);
      return { state: 'read' as const, customer };
    } catch {
      return { state: 'unavailable' as const };
    }
  }

  public static async readPortfolioAliases(vknTckn: string, environment: 'TEST' | 'PRODUCTION') {
    const result = await this.readPortfolioCustomer(vknTckn, environment);
    if (result.state !== 'read') return { state: result.state };
    return { state: 'read' as const, gb: result.customer?.gbEtiket, pk: result.customer?.pkEtiket };
  }

  /**
   * 3b. Sınıflandırılmış tekil mükellef sorgusu (2026-10-01).
   *
   * NEDEN: `fetchCustomerByVkn` her hatayı `null`'a indiriyordu; çağıran
   * "mükellef yok" ile "oturum açılamadı / yetki yok / sunucu hatası"nı ayırt
   * edemiyordu. Operatör "bulunamadı" görüp VKN'yi yanlış sanabilirdi.
   *
   * Yalnız TAŞIMA/kimlik hataları sınıflandırılır; "kayıt yok" ayrı bir
   * durumdur (`BULUNAMADI`). API'nin söylemediği bir sonuç UYDURULMAZ.
   */
  public static async sorgulaMukellef(vknTckn: string): Promise<{
    durum: 'BULUNDU' | 'BULUNAMADI' | 'HATA';
    musteri: RemoteHizliCustomer | null;
    hataSinifi?: 'YAPILANDIRMA' | 'KIMLIK' | 'YETKI' | 'HIZ_SINIRI' | 'SUNUCU' | 'ZAMAN_ASIMI' | 'AG' | 'BILINMEYEN';
    hataMesaji?: string;
  }> {
    try {
      const musteri = await this.musteriGetirCagri(vknTckn);
      return musteri ? { durum: 'BULUNDU', musteri } : { durum: 'BULUNAMADI', musteri: null };
    } catch (err: any) {
      const sinif = this.hataSiniflandir(err);
      console.warn(`[HizliBilisim] Mükellef sorgu hatası (${vknTckn}) [${sinif}]:`, err?.message);
      return { durum: 'HATA', musteri: null, hataSinifi: sinif, hataMesaji: err?.message };
    }
  }

  /**
   * 3c. YALNIZ MÜKELLEF PROFİLİ (2026-12-04) — cari VKN sorgusu için.
   *
   * NEDEN AYRI: `sorgulaMukellef` önce **portföy** ucunu (`MusteriGetir`)
   * çağırıyor. O uç, platformun MÜŞTERİ KAYDINI döndürür: şube telefonu,
   * e-posta, yetkili kişi, PK/GB alias'ları, sözleşme ve "bayi mi" bilgisi.
   * Bu kayıt PLATFORM kimliğiyle okunur; sorgu oturumdaki firmaya göre
   * filtrelenmez. Cari formunda (yeni müşteri tanımı) buna GEREK YOKTUR ve
   * gereksiz yere iş ilişkisi verisi taşır.
   *
   * Bu metot YALNIZ `MukellefBilgisiSorgulama` ucunu kullanır: VKN/TCKN'ye
   * bağlı, kamuya açık mükellef profili (ünvan, vergi dairesi, adres, il,
   * ilçe). İletişim/alias/sözleşme alanları KASITLI olarak boş bırakılır.
   */
  public static async sorgulaMukellefProfili(vknTckn: string): Promise<{
    durum: 'BULUNDU' | 'BULUNAMADI' | 'HATA';
    musteri: RemoteHizliCustomer | null;
    hataSinifi?: 'YAPILANDIRMA' | 'KIMLIK' | 'YETKI' | 'HIZ_SINIRI' | 'SUNUCU' | 'ZAMAN_ASIMI' | 'AG' | 'BILINMEYEN';
    hataMesaji?: string;
  }> {
    try {
      const musteri = await this.mukellefProfiliCagri(vknTckn);
      return musteri ? { durum: 'BULUNDU', musteri } : { durum: 'BULUNAMADI', musteri: null };
    } catch (err: any) {
      const sinif = this.hataSiniflandir(err);
      console.warn(`[HizliBilisim] Mükellef profili sorgu hatası (${vknTckn}) [${sinif}]:`, err?.message);
      return { durum: 'HATA', musteri: null, hataSinifi: sinif, hataMesaji: err?.message };
    }
  }

  /**
   * `MukellefBilgisiSorgulama` — portföy ucuna HİÇ dokunmaz.
   * Taşıma hatasında FIRLATIR; "kayıt yok" durumunda `null` döner.
   */
  private static async mukellefProfiliCagri(vknTckn: string): Promise<RemoteHizliCustomer | null> {
    const auth = await this.getAuthToken();
    if (!auth.token) {
      const hata: any = new Error(auth.error || 'Hızlı Bilişim API oturumu açılamadı.');
      hata.isAuth = true;
      throw hata;
    }

    const config = this.getConfig();
    const headers = {
      Authorization: `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
    };

    const isTckn = vknTckn.length === 11;
    const mbPayload = isTckn ? { Tckn: vknTckn } : { Vkn: vknTckn };

    const mbRes = await axios.post(
      `${config.apiUrl}/HizliApi/RestApi/MukellefBilgisiSorgulama`,
      { ...mbPayload, VknTckn: vknTckn },
      { headers, timeout: config.timeout },
    );

    const muk = mbRes.data?.mukellef;
    if (!muk || !(muk.unvan || muk.kimlikUnvani || muk.ad)) return null;

    const unvan = muk.unvan || muk.kimlikUnvani || `${muk.ad || ''} ${muk.soyad || ''}`.trim();
    const adresInfo = muk.adresBilgileri?.[0] || {};
    const address = `${adresInfo.mahalleSemt || ''} ${adresInfo.caddeSokak || ''} ${adresInfo.disKapiNo || ''}`.trim();

    // Portföy alanları (telefon/e-posta/yetkili/alias/sözleşme) BİLEREK yok:
    // bu kayıt yalnız mükellef profili olduğunu sözleşmeyle garanti eder.
    return {
      externalId: `HB-PROFIL-${vknTckn}`,
      companyName: unvan,
      title: unvan,
      taxNumber: vknTckn,
      taxOffice: muk.vergiDairesiAdi || '',
      contactName: '',
      phone: '',
      email: '',
      address,
      city: adresInfo.ilAdi || '',
      district: adresInfo.ilceAdi || '',
      isActive: undefined,
      customerType: isTckn ? 'Şahıs Firması' : 'Tüzel Şirket',
    };
  }

  /**
   * Taşıma hatalarını operatörün anlayacağı sınıfa çevirir.
   * Kimlik/parola DÖNDÜRÜLMEZ — yalnız sınıf adı.
   */
  public static hataSiniflandir(err: any): 'YAPILANDIRMA' | 'KIMLIK' | 'YETKI' | 'HIZ_SINIRI' | 'SUNUCU' | 'ZAMAN_ASIMI' | 'AG' | 'BILINMEYEN' {
    const msg = String(err?.message || '');
    if (msg.includes('Eksik yapılandırma')) return 'YAPILANDIRMA';
    // Oturum açılamadı → kimlik/parola ya da SecretKey sorunu (token alınamadı).
    if (err?.isAuth) return 'KIMLIK';
    const status = err?.response?.status;
    if (status === 401 || status === 403) return 'YETKI';
    if (status === 429) return 'HIZ_SINIRI';
    if (typeof status === 'number' && status >= 500) return 'SUNUCU';
    if (err?.code === 'ECONNABORTED' || msg.toLowerCase().includes('timeout')) return 'ZAMAN_ASIMI';
    if (err?.code === 'ENOTFOUND' || err?.code === 'ECONNREFUSED' || err?.code === 'EAI_AGAIN') return 'AG';
    // UtilEncrypt/Login başarısızlığı burada 'KIMLIK' olarak işaretlenir.
    if (msg.includes('kimlik') || msg.includes('Login') || msg.includes('UtilEncrypt')) return 'KIMLIK';
    return 'BILINMEYEN';
  }

  /**
   * Ham çağrı: başarılıysa müşteri, bulunamazsa `null`, taşıma hatasında FIRLATIR.
   */
  private static async musteriGetirCagri(vknTckn: string, exactCustomer = false): Promise<RemoteHizliCustomer | null> {
    const auth = await this.getAuthToken();
    if (!auth.token) {
      const hata: any = new Error(auth.error || 'Hızlı Bilişim API oturumu açılamadı.');
      hata.isAuth = true;
      throw hata;
    }

    const config = this.getConfig();
    const headers = {
      Authorization: `Bearer ${auth.token}`,
      'Content-Type': 'application/json',
    };

    {
      // 1. MusteriGetir API çağrısı
      const mgRes = await axios.get(
        `${config.apiUrl}/HizliApi/RestApi/MusteriGetir?vergikimlikno=${vknTckn}`,
        { headers, timeout: config.timeout }
      );

      const m = mgRes.data?.musteri;
      if (m && (m.unvan || m.vknTckn)) {
        const sube = m.subeListesi?.[0] || {};
        const contact = `${m.kaydedenAd || ''} ${m.kaydedenSoyad || ''}`.trim() || m.yetkiliKisi || m.unvan || 'Yetkili';

        const identityVerified = String(m.vknTckn ?? '').trim() === vknTckn;
        if (exactCustomer && !identityVerified) throw new Error('Sağlayıcı müşteri kimliği doğrulanamadı.');
        const branches: any[] = Array.isArray(m.subeListesi) ? m.subeListesi : [];
        const aliases: any[] = Array.isArray(m.etiketListesi) ? m.etiketListesi : [];
        const pkEtiket = identityVerified ? uniqueAlias([...branches.map(branch => branch?.efaturaPkEtiket),
          ...aliases.filter(row => String(row?.etiketTuru) === '1').map(row => row.etiket)]) : undefined;
        const gbEtiket = identityVerified ? uniqueAlias([...branches.map(branch => branch?.efaturaGbEtiket),
          ...aliases.filter(row => String(row?.etiketTuru) === '0').map(row => row.etiket)]) : undefined;

        const address = sube.caddeAdi || sube.adres || `${sube.mahalle || ''} ${sube.cadde || ''}`.trim();
        // 2026-09-12: Şehir/il için sabit 'ADANA' fallback'i kaldırıldı — API veri
        // döndürmediyse uydurma il yazmak yanlış adres bilgisi üretir. Boş bırakılır.
        const city = sube.sehirAdi || m.vergiDairesiIl || '';
        const district = sube.ilceAdi || '';
        const email = sube.eposta || m.kurumsalEposta || '';
        const phone = sube.telefon || m.kaydedenTel || '';

        // `isActive`: m.AktifPasif alanı yoksa `?? true` ile "aktif" varsaymak
        // (önceki davranış) API'nin söylemediği bir durumu uyduruyordu. Alan
        // yoksa undefined kalır — "bilinmiyor" demektir.
        // `dealerName` / `sozlesmeDurumu`: her mükellefe sabit bayi adı ve
        // "İmzalandı" sözleşme durumu yazan hardcode kaldırıldı; API bu alanları
        // sağlamıyorsa boş bırakılır.
        return {
          externalId: `HB-${vknTckn}`,
          companyName: m.unvan || `Firma (${vknTckn})`,
          title: m.unvan || `Firma (${vknTckn})`,
          taxNumber: vknTckn,
          taxOffice: m.vergiDairesi || '',
          contactName: contact,
          phone: phone,
          email: email,
          address: address,
          city: city,
          district: district,
          // Sözleşme başlangıcı yoksa `new Date()` yazmak kayıt tarihini
          // "şimdi" gibi gösterirdi — bilinmiyorsa alan boş bırakılır.
          registeredAt: m.sozlesmeListesi?.[0]?.sozlesmeBaslangicTarihi
            ? new Date(m.sozlesmeListesi[0].sozlesmeBaslangicTarihi.replace(/(\d{2})-(\d{2})-(\d{4})/, '$3-$2-$1')).toISOString()
            : undefined,
          isActive: typeof m.AktifPasif === 'boolean' ? m.AktifPasif : undefined,
          customerType: m.BayiMi ? 'Bayi' : 'Müşteri',
          pkEtiket,
          gbEtiket,
        };
      }

      // A registry entry alone cannot establish an e-Connect customer relationship.
      if (exactCustomer) return null;

      // 2. Mükellef Bilgisi Sorgulama Fallback (VKN veya TCKN)
      const isTckn = vknTckn.length === 11;
      const mbPayload = isTckn
        ? { Tckn: vknTckn }
        : { Vkn: vknTckn };

      const mbRes = await axios.post(
        `${config.apiUrl}/HizliApi/RestApi/MukellefBilgisiSorgulama`,
        { ...mbPayload, VknTckn: vknTckn },
        { headers, timeout: config.timeout }
      );

      const muk = mbRes.data?.mukellef;
      if (muk && (muk.unvan || muk.kimlikUnvani || muk.ad)) {
        const unvan = muk.unvan || muk.kimlikUnvani || `${muk.ad} ${muk.soyad}`.trim();
        const adresInfo = muk.adresBilgileri?.[0] || {};
        const address = `${adresInfo.mahalleSemt || ''} ${adresInfo.caddeSokak || ''} ${adresInfo.disKapiNo || ''}`.trim();

        // `faalTerkDurumu === '1'` alanı "faaliyet terk durumu"dur; '1' değeri
        // terk EDİLMİŞ anlamına gelir, aktif değil. Önceki kod bunu `isActive`
        // olarak true'ya çeviriyordu — anlam tersine dönmüştü. Alanın kesin
        // kodlaması doğrulanmadığı için artık yorum yapılmaz: bilinmiyorsa boş.
        return {
          externalId: `HB-${vknTckn}`,
          companyName: unvan,
          title: unvan,
          taxNumber: vknTckn,
          taxOffice: muk.vergiDairesiAdi || '',
          contactName: `${muk.ad || ''} ${muk.soyad || ''}`.trim() || unvan,
          phone: '',
          email: '',
          address: address,
          city: adresInfo.ilAdi || '',
          district: adresInfo.ilceAdi || '',
          registeredAt: muk.iseBaslamaTarihi
            ? `${muk.iseBaslamaTarihi.slice(0,4)}-${muk.iseBaslamaTarihi.slice(4,6)}-${muk.iseBaslamaTarihi.slice(6,8)}T00:00:00.000Z`
            : undefined,
          isActive: undefined,
          customerType: isTckn ? 'Şahıs Firması' : 'Tüzel Şirket',
        };
      }
    }
    // Taşıma hatası YUTULMAZ: sınıflandırmayı `sorgulaMukellef` yapar.
    // (Eski davranış — burada `null` dönmek — "yetki hatası"nı "kayıt yok"
    // gibi gösteriyordu; 2026-10-01'de ayrıştırıldı.)

    return null;
  }

  /**
   * 4. Müşteri Listesi (VERİLEN VKN'ler için, gerçek API çağrısıyla)
   *
   * 2026-09-12: Bu metod eskiden parametresizdi ve SABİT `KNOWN_CUSTOMER_VKNS`
   * listesini döngüye sokuyordu; sonucu "N adet müşteri ... canlı çekildi" diye
   * raporluyordu. Liste kaynak koddan geldiği için bu bir uydurmaydı.
   *
   * Hızlı Bilişim eConnect API'sinde "tüm mükellefleri listele" uç noktası YOK
   * (MusteriGetir / MukellefBilgisiSorgulama tekil VKN sorgular; liste ucu
   * Swagger'da mevcut değil — 2026-09-12 doğrulaması). Bu yüzden toplu çekim
   * ancak çağıranın verdiği VKN listesiyle yapılabilir. VKN verilmezse
   * uydurma bir liste üretilmez; açık hata döner.
   */
  public static async fetchRemoteCustomers(vknTcknList: string[] = []): Promise<{
    success: boolean;
    customers: RemoteHizliCustomer[];
    message: string;
    source: 'API' | 'NONE';
  }> {
    const auth = await this.getAuthToken();
    if (!auth.token) {
      return {
        success: false,
        customers: [],
        message: auth.error || 'Hızlı Bilişim API oturumu açılamadı.',
        source: 'NONE',
      };
    }

    if (!Array.isArray(vknTcknList) || vknTcknList.length === 0) {
      return {
        success: false,
        customers: [],
        message:
          'Toplu müşteri çekimi için sorgulanacak VKN/TCKN listesi gerekir. ' +
          'Hızlı Bilişim yalnız VKN/TCKN ile tekil sorgu destekler.',
        source: 'NONE',
      };
    }

    const fetchedCustomers: RemoteHizliCustomer[] = [];
    const failed: string[] = [];

    for (const vkn of vknTcknList) {
      try {
        const customer = await this.fetchCustomerByVkn(vkn);
        if (customer) fetchedCustomers.push(customer);
        else failed.push(vkn);
      } catch (err: any) {
        failed.push(vkn);
        console.warn(`[HizliBilisim] Müşteri getirme hatası (${vkn}):`, err.message);
      }
    }

    if (fetchedCustomers.length === 0) {
      return {
        success: false,
        customers: [],
        message: `${vknTcknList.length} VKN sorgulandı, hiçbiri için kayıt dönmedi.`,
        source: 'NONE',
      };
    }

    return {
      success: true,
      customers: fetchedCustomers,
      message:
        `${vknTcknList.length} VKN sorgulandı: ${fetchedCustomers.length} kayıt alındı` +
        (failed.length ? `, ${failed.length} kayıt dönmedi.` : '.'),
      source: 'API',
    };
  }
}
