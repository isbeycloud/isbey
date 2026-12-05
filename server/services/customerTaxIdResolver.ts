import { findCustomerInGibRegistries, GibUserListError } from './gibUserList';
import { HizliBilisimClient } from './hizliBilisim/hizliBilisimClient';
import { persistentTaxProfileCache } from './taxProfileCacheStore';

/**
 * CARİ VKN/TCKN ÇÖZÜMLEYİCİ (2026-12-03)
 * =======================================
 * Amaç: cari kart kaydedilirken VKN/TCKN'den ÜNVAN, VERGİ DAİRESİ, ADRES, İL
 * ve İLÇE bilgisini dış kaynaktan getirmek.
 *
 * NEDEN İKİ KAYNAK:
 *  - GİB e-Fatura/e-İrsaliye listesi YALNIZ `title` verir (bkz. `gibUserList`).
 *  - Adres/vergi dairesi/il/ilçe yalnız Hızlı Bilişim müşteri kaydında
 *    (`RemoteHizliCustomer`) bulunur.
 * Bu yüzden önce GİB (hızlı, resmî unvan), sonra Hızlı Bilişim denenir.
 *
 * DAVRANIŞ SÖZLEŞMESİ:
 *  - Hiçbir alan UYDURULMAZ. Kaynak boş dönerse alan boş kalır.
 *  - Hata durumunda THROW EDİLMEZ; `kaynaklar` içinde sınıfıyla raporlanır.
 *    Çağıran (route) bunu 200 + `complete: false` olarak döndürür, böylece
 *    dış servis kesintisi cari kart açmayı ENGELLEMEZ.
 *  - Tenant sınırı: bu servis DB'ye YAZMAZ, yalnız okur; tenant verisi
 *    döndürmez. Kimlik bilgisi (token/parola) yanıta konmaz.
 *  - 2026-12-04 — KAPSAM DÜZELTMESİ: "DB'ye yazmıyor" tenant izolasyonu
 *    KANITI DEĞİLDİR. Hızlı Bilişim çağrısı PLATFORM kimliğiyle gider;
 *    `sorgulaMukellef` portföy ucunu (`MusteriGetir`) kullandığı için
 *    yanıta şube telefonu/e-postası, yetkili kişi, PK/GB alias'ları ve
 *    sözleşme bilgisi sızabiliyordu — bunlar müşteriye ÖZEL iş ilişkisi
 *    verisidir. Cari sorgusu artık yalnız `sorgulaMukellefProfili`
 *    (`MukellefBilgisiSorgulama`) kullanır: VKN'ye bağlı kamuya açık
 *    mükellef profili. Kanıt: `customerTaxLookupScopeTest.ts`.
 */

export interface CustomerTaxProfile {
  identifier: string;
  /** Resmî ünvan (GİB listenin verdiği ya da Hızlı Bilişim'deki ad). */
  title?: string;
  taxOffice?: string;
  address?: string;
  city?: string;
  district?: string;
}

export interface CustomerTaxLookupResult {
  taxpayer: CustomerTaxProfile | null;
  /** Hangi kaynaktan geldi. */
  source: 'GIB_LIST' | 'HIZLI' | 'NONE';
  /**
   * Ünvan ve en az bir adres bileşeni geldiyse true. Çağıran taraf
   * `false` gördüğünde kullanıcıya "elle tamamlayın" uyarısı göstermelidir.
   */
  complete: boolean;
  /** Kaynak bazlı hata sınıfları — kimlik bilgisi İÇERMEZ. */
  errors: Array<{ source: string; kind: string }>;
  /**
   * 2026-12-05 — ÜCRETLENDİRME.
   * Mükellef sorgusu ÜCRETLİDİR: sağlayıcının kendi hareket kaydı
   * "Her Türmob mükellef sorgusu için 1 adet kontör düşümü yapılmıştır."
   * diyor. Bu yüzden çağıran, sorgunun ücret doğurup doğurmadığını BİLMELİDİR.
   */
  billing: {
    /** Bu çağrı sağlayıcıya çıktı mı? */
    calledProvider: boolean;
    /** Önbellekten mi döndü? (true ise kontör HARCANMADI) */
    fromCache: boolean;
    /** Tahmini ücret (kontör). Yalnız `calledProvider && !fromCache` ise > 0. */
    estimatedCredits: number;
    /** İnsan okur açıklama. */
    note: string;
    /** Önbellek yaşı (saat) — yalnız `fromCache` ise dolu. */
    cacheAgeHours?: number;
  };
  /**
   * 2026-12-05 — KAYNAK VE SORGU ZAMANI.
   * Kullanıcı "bu bilgi nereden, ne zaman geldi" görebilmeli.
   * `fetchedAt` null ise kayıt bulunamadı (önbelleğe yazılmadı).
   */
  cache: {
    source: 'GIB_LIST' | 'HIZLI' | 'NONE';
    /** Sağlayıcıdan/GİB'den bu kaydın alındığı an (ISO). */
    fetchedAt: string | null;
  };
}

/** Boş/anlamsız değerleri eler; `undefined` döner. */
function temizle(deger: unknown): string | undefined {
  const s = typeof deger === 'string' ? deger.trim() : '';
  return s.length ? s : undefined;
}

/**
 * Test edilebilirlik için kaynaklar enjekte edilebilir. Üretimde varsayılan
 * gerçek istemcilerdir; testler ağa ÇIKMADAN davranışı ölçer.
 */
export interface CustomerTaxResolverDeps {
  gibLookup?: (identifier: string) => Promise<{ taxpayer: { identifier: string; title: string } | null }>;
  hizliLookup?: (identifier: string) => Promise<{
    durum: 'BULUNDU' | 'BULUNAMADI' | 'HATA';
    musteri: { title?: string; companyName?: string; taxOffice?: string; address?: string; city?: string; district?: string } | null;
    hataSinifi?: string;
  }>;
  GibErrorClass?: new (...args: any[]) => Error;
  /**
   * 2026-12-05 — ÖNBELLEK.
   * Mükellef sorgusu ÜCRETLİ (1 kontör/sorgu). Aynı VKN'yi tekrar tekrar
   * sorgulamak kontör yakar. Bu yüzden başarılı sonuç önbelleğe alınır.
   * `deps.cache` verilmezse KALICI önbellek (`taxProfileCacheStore`) kullanılır.
   */
  cache?: TaxProfileCache;
  /** Önbelleği atla (operatör "yine de sorgula" derse). */
  forceRefresh?: boolean;
  /** Test için saat. */
  now?: () => number;
  /**
   * 2026-12-05 — EŞZAMANLI İSTEK BİRLEŞTİRME (single-flight).
   * Aynı VKN için eşzamanlı iki istek geldiğinde İKİ AYRI ücretli sorgu
   * yapılmamalıdır. `deps.inflight` verilmezse süreç geneli harita kullanılır.
   */
  inflight?: Map<string, Promise<CustomerTaxLookupResult>>;
}

/** Önbellek girişi. `key` = VKN/TCKN. */
export interface TaxProfileCacheEntry {
  profile: CustomerTaxProfile;
  source: CustomerTaxLookupResult['source'];
  fetchedAt: number;
}

export interface TaxProfileCache {
  get(key: string): TaxProfileCacheEntry | undefined;
  set(key: string, entry: TaxProfileCacheEntry): void;
  /** Testler için: kaç kez sağlayıcıya çıkıldı. */
  stats?(): { providerCalls: number; cacheHits: number };
}

/** Varsayılan önbellek ömrü: 30 GÜN. Mükellefiyet nadiren değişir. */
export const TAX_PROFILE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Süreç içi varsayılan önbellek. Üretimde kayıtlar süreç yeniden başlayınca
 * kaybolur; kalıcı olması isteniyorsa `db.taxpayerCache` tabanlı bir uygulama
 * enjekte edilmelidir (bkz. `taxpayerService`). Varsayılan burada bilinçli
 * olarak basit tutuldu: yanlış/eski veri riski YOK, yalnız tekrar sorgu azalır.
 */
export function createMemoryTaxProfileCache(saat: () => number = Date.now): TaxProfileCache {
  const store = new Map<string, TaxProfileCacheEntry>();
  let providerCalls = 0, cacheHits = 0;
  return {
    get(key) {
      const e = store.get(key);
      if (!e) return undefined;
      // ⚠️ TTL, ENJEKTE EDİLEN saatle ölçülür. Sabit `Date.now()` kullanmak
      // testte sahte saati yok sayar ve süre dolmasını ölçülemez kılar.
      if (saat() - e.fetchedAt > TAX_PROFILE_CACHE_TTL_MS) { store.delete(key); return undefined; }
      cacheHits++;
      return e;
    },
    set(key, entry) { store.set(key, entry); },
    stats: () => ({ providerCalls, cacheHits }),
  };
}

/**
 * Süreç geneli varsayılan önbellek: KALICI (diske yazılır).
 * Sunucu yeniden başladığında boşalmaz → gereksiz ÜCRETLİ sorgu doğmaz.
 * Testler `deps.cache` ile kendi izole önbelleğini verir.
 *
 * NOT: `taxProfileCacheStore` bu dosyadan YALNIZ `import type` yapar (çalışma
 * zamanında silinir) → döngüsel bağımlılık YOK.
 */
const varsayilanOnbellek: TaxProfileCache = persistentTaxProfileCache();

/** Süreç geneli single-flight haritası (aynı VKN'ye eşzamanlı istekler). */
const varsayilanInflight = new Map<string, Promise<CustomerTaxLookupResult>>();

/**
 * VKN/TCKN için cari profil bilgisi getirir.
 * ASLA throw etmez; başarısızlığı `errors` içinde döndürür.
 */
export async function resolveCustomerTaxProfile(
  identifier: string,
  deps: CustomerTaxResolverDeps = {},
): Promise<CustomerTaxLookupResult> {
  const gibLookup = deps.gibLookup ?? ((id: string) => findCustomerInGibRegistries(id));
  // Portföy ucu DEĞİL, mükellef profili ucu (bkz. yukarıdaki kapsam notu).
  const hizliLookup = deps.hizliLookup ?? ((id: string) => HizliBilisimClient.sorgulaMukellefProfili(id));
  const GibHata = deps.GibErrorClass ?? GibUserListError;
  const simdi = deps.now ?? Date.now;

  // ── 0. ÖNBELLEK: mükellef sorgusu ÜCRETLİ (1 kontör/sorgu) ─────────────
  // Sağlayıcı hareketi: "Her Türmob mükellef sorgusu için 1 adet kontör
  // düşümü yapılmıştır." Aynı VKN'yi tekrar sorgulamak kontör yakar.
  // Önbellekte taze kayıt varsa SAĞLAYICIYA HİÇ ÇIKILMAZ.
  const anahtar = identifier.trim();
  const onbellek = deps.cache ?? varsayilanOnbellek;

  if (!deps.forceRefresh) {
    const kayitli = onbellek.get(anahtar);
    if (kayitli) return onbellektenSonuc(kayitli, simdi());

    // ── 0b. EŞZAMANLI İSTEK BİRLEŞTİRME (single-flight) ─────────────────
    // Aynı VKN için eşzamanlı iki istek geldiğinde İKİ AYRI ücretli sorgu
    // yapılmamalıdır. İlk istek sağlayıcıya çıkar; diğerleri ONUN sonucunu
    // bekler. Bu, süreç İÇİ bir korumadır; süreçler ARASI mükerrer sorgu
    // için ayrıca `saglayiciSorguKilidi` kullanılır (route katmanı).
    const harita = deps.inflight ?? varsayilanInflight;
    const bekleyen = harita.get(anahtar);
    if (bekleyen) {
      const sonuc = await bekleyen;
      // Paylaşılan sonucu döndürürken bunun ikinci istek olduğunu bildir.
      return {
        ...sonuc,
        billing: {
          ...sonuc.billing,
          fromCache: true,
          estimatedCredits: 0,
          note: 'Aynı numara için süren sorguya katıldı; ek ücretli çağrı YAPILMADI.',
        },
      };
    }

    const is = sorgulaVeOnbellekle(anahtar, { gibLookup, hizliLookup, GibHata, onbellek, simdi });
    harita.set(anahtar, is);
    try {
      return await is;
    } finally {
      harita.delete(anahtar);
    }
  }

  // `forceRefresh`: önbellek ve birleştirme ATLANIR — bilinçli ücretli sorgu.
  return sorgulaVeOnbellekle(anahtar, { gibLookup, hizliLookup, GibHata, onbellek, simdi });
}

/** Önbellekten dönen sonucu sözleşmeye çevirir. */
function onbellektenSonuc(kayitli: TaxProfileCacheEntry, simdiMs: number): CustomerTaxLookupResult {
  return {
    taxpayer: kayitli.profile,
    source: kayitli.source,
    complete: Boolean(kayitli.profile.title && (kayitli.profile.address || kayitli.profile.city)),
    errors: [],
    billing: {
      calledProvider: false,
      fromCache: true,
      estimatedCredits: 0,
      note: 'Kayıt önbellekten geldi; sağlayıcıya çıkılmadı, kontör harcanmadı.',
      cacheAgeHours: Math.max(0, Math.round((simdiMs - kayitli.fetchedAt) / 3_600_000)),
    },
    cache: { source: kayitli.source, fetchedAt: new Date(kayitli.fetchedAt).toISOString() },
  };
}

/** Sağlayıcıya çıkan gerçek sorgu (önbellek/birleştirme dışında). */
async function sorgulaVeOnbellekle(
  identifier: string,
  ctx: {
    gibLookup: (id: string) => Promise<{ taxpayer: { identifier: string; title: string } | null }>;
    hizliLookup: (id: string) => Promise<{ durum: 'BULUNDU' | 'BULUNAMADI' | 'HATA'; musteri: any; hataSinifi?: string }>;
    GibHata: new (...args: any[]) => Error;
    onbellek: TaxProfileCache;
    simdi: () => number;
  },
): Promise<CustomerTaxLookupResult> {
  const { gibLookup, hizliLookup, GibHata, onbellek, simdi } = ctx;
  const anahtar = identifier.trim();
  const errors: CustomerTaxLookupResult['errors'] = [];
  let profile: CustomerTaxProfile = { identifier };

  // ── 1. GİB listesi: resmî ünvan ────────────────────────────────────────
  try {
    const gib = await gibLookup(identifier);
    if (gib.taxpayer?.title) profile.title = temizle(gib.taxpayer.title);
  } catch (error) {
    errors.push({
      source: 'GIB_LIST',
      kind: error instanceof GibHata ? 'SERVIS' : 'BEKLENMEYEN',
    });
  }

  // ── 2. Hızlı Bilişim: adres, vergi dairesi, il/ilçe ────────────────────
  // Ünvan GİB'den gelmediyse buradan da tamamlanır.
  try {
    const hizli = await hizliLookup(identifier);
    if (hizli.durum === 'BULUNDU' && hizli.musteri) {
      const m = hizli.musteri;
      profile = {
        identifier,
        title: profile.title ?? temizle(m.title) ?? temizle(m.companyName),
        taxOffice: temizle(m.taxOffice),
        address: temizle(m.address),
        city: temizle(m.city),
        district: temizle(m.district),
      };
    } else if (hizli.durum === 'HATA') {
      // Hızlı Bilişim'in kendi sınıflandırması (KIMLIK/YETKI/AG/...).
      errors.push({ source: 'HIZLI', kind: hizli.hataSinifi ?? 'BILINMEYEN' });
    }
  } catch {
    errors.push({ source: 'HIZLI', kind: 'BEKLENMEYEN' });
  }

  const taxpayer = profile.title || profile.address || profile.taxOffice ? profile : null;
  const complete = Boolean(profile.title && (profile.address || profile.city));
  const source: CustomerTaxLookupResult['source'] =
    !taxpayer ? 'NONE' : errors.some(e => e.source === 'HIZLI') && !profile.address ? 'GIB_LIST' : 'HIZLI';

  // `hizliLookup` bu noktaya gelindiğinde HER ZAMAN çağrılmıştır (adres/vergi
  // dairesi yalnız oradan gelir). Dolayısıyla ücret doğmuş olabilir.
  const hizliCagrildi = true;

  // Yalnız ANLAMLI sonuç önbelleğe alınır: boş yanıtı 30 gün önbelleğe almak,
  // sonradan kaydolan mükellefi "yok" göstermeye yol açardı.
  if (taxpayer && !errors.some(e => e.source === 'HIZLI')) {
    onbellek.set(anahtar, { profile: taxpayer, source, fetchedAt: simdi() });
  }

  return {
    taxpayer, source, complete, errors,
    billing: {
      calledProvider: hizliCagrildi,
      fromCache: false,
      // Ücret YALNIZ sağlayıcı sonucu döndüyse/denendiyse doğar; hata olsa bile
      // sağlayıcı sayabilir. Bu yüzden çağrı denendiğinde 1 kontör varsayılır.
      estimatedCredits: hizliCagrildi ? 1 : 0,
      // 2026-12-05 (kullanıcı kararı): KESİN tüketim yanıtı YOK. Sağlayıcı
      // "kaç kontör düştü" bilgisini bu yanıtta vermiyor. Bu yüzden "yaklaşık
      // 1 kontör harcandı" DEMEYİZ; tarifeyi bildiririz.
      note: hizliCagrildi
        ? 'Ücretli sorgu yapıldı; sağlayıcı tarifesi 1 kontör.'
        : 'Sağlayıcıya çıkılmadı; ücret doğmadı.',
    },
    cache: {
      source,
      fetchedAt: taxpayer ? new Date(simdi()).toISOString() : null,
    },
  };
}
