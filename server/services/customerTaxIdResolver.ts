import { findCustomerInGibRegistries, GibUserListError } from './gibUserList';
import { HizliBilisimClient } from './hizliBilisim/hizliBilisimClient';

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
}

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

  return { taxpayer, source, complete, errors };
}
