/**
 * KONTÖR BAKİYE VE HAREKET SERVİSİ (2026-12-04)
 * =============================================
 * ÜÇ BAKİYE AYRI TUTULUR — tek bakiyeymiş gibi GÖSTERİLMEZ:
 *
 *   1. PROVIDER  → Hızlı Bilişim'in sayacı (`KalanKontorSorgula`).
 *                  Platform hesabının sağlayıcıdaki kalan kontörü.
 *                  Müşteriye ait DEĞİL; yalnız yetkili roller görür.
 *   2. DEALER    → platformun bayiye/müşteriye tanımladığı kontör
 *                  (`DealerCustomer.credits`). Platform içi tahsis.
 *   3. TENANT    → firmanın ERP'de kullanabileceği kontör (`CreditWallet`).
 *                  Kullanıcının gördüğü ANA BAKİYE budur.
 *
 * ÖLÇÜLEN SAĞLAYICI GERÇEKLERİ (2026-12-04, salt-okuma sondası):
 *   • `KalanKontorSorgula?vkn_tckn=…&birimTuru=FaturaAdedi` → 200
 *     `{ kalanKontor: "2088,00", sonucVerisi: {...}, IsSucceeded, Message }`
 *     `kalanKontor` STRING ve TÜRKÇE ondalık ("2088,00").
 *   • `birimTuru` ≠ `FaturaAdedi` → 400 "The request is invalid."
 *     → e-Arşiv / e-İrsaliye için AYRI bakiye ucu YOK.
 *   • `sonucVerisi` yalnız harcama sayaçlarını verir (gelen/giden/e-Arşiv/
 *     alan). TOPLAM YÜKLENEN bilgisi bu uçta YOK.
 *   • `KontorHareketleri` → 200 `{ krediRaporList: [...10 kayıt], TotalCount, }`
 *     Sayfalama parametreleri (13 ad denendi) YOK SAYILDI: her zaman 10 kayıt.
 *     Tarih filtresi de yok sayıldı → filtreleme YERELDE yapılır.
 *   • `IslemTuru`: 0 = yükleme, 1 = satın alma, 8 = mükellef sorgusu düşümü.
 *   • `GetCredits` → 404 (uç yok).
 *
 * KURALLAR:
 *   • Tahmin yok: sağlayıcı alan döndürmezse `null` (0 DEĞİL).
 *   • `Yenile` yalnız SORGULAR; hiçbir kontör hareketi oluşturmaz.
 *   • Hata durumunda son bilinen bakiye KORUNUR, `lastError` yazılır.
 *   • `balanceAfter` bilinmiyorsa `null` — geçmiş bakiye TÜRETİLMEZ.
 */
import { storage } from '../db/storage';
import {
  CreditWallet, DatabaseState, KontorLedgerEntry, KontorLedgerKind, KontorLedgerSource,
  ProviderBalanceCounters, ProviderBalanceSnapshot, ProviderCreditMovement,
  ProviderCreditMovementCache, PROVIDER_ISLEM_TURU,
} from '../db/schema';
import { HizliBilisimClient } from './hizliBilisim/hizliBilisimClient';

export interface ProviderBalanceRead {
  ok: boolean;
  environment: 'PRODUCTION' | 'TEST';
  remaining: number | null;
  counters: ProviderBalanceCounters | null;
  message: string;
  /** Sağlayıcı yanıtı başarılıydı ama beklenen alan yoktu. */
  missingFields?: string[];
}

/**
 * Sağlayıcı kontör sayısı biçimini çözer.
 * Ölçülen biçim: `"2088,00"` — binlik ayırıcı NOKTA, ondalık VİRGÜL.
 * Sayı gelirse olduğu gibi kabul edilir. Ayrıştırılamazsa `null` (0 DEĞİL).
 */
export function saglayiciKontorSayisi(deger: unknown): number | null {
  if (typeof deger === 'number') return Number.isFinite(deger) ? deger : null;
  if (typeof deger !== 'string') return null;
  const ham = deger.trim();
  if (!ham) return null;
  // "1.234,56" → 1234.56 ; "2088,00" → 2088 ; "2088" → 2088
  const normalize = /,\d{1,2}$/.test(ham)
    ? ham.replace(/\./g, '').replace(',', '.')
    : ham.replace(/,/g, '');
  const sayi = Number(normalize);
  return Number.isFinite(sayi) ? sayi : null;
}

function sayiOlarak(deger: unknown): number | null {
  return typeof deger === 'number' && Number.isFinite(deger) ? deger : null;
}

/** Sağlayıcı `sonucVerisi` bloğunu GÜVENLE eşler; olmayan alan `null`. */
export function sonucVerisiniEsle(ham: unknown): ProviderBalanceCounters | null {
  if (!ham || typeof ham !== 'object') return null;
  const s = ham as Record<string, unknown>;
  const say = (k: string) => (k in s ? sayiOlarak(s[k]) : null);
  return {
    toplamFaturaAdedi: say('toplamFaturaAdedi'),
    toplamAlanBoyutu: say('toplamAlanBoyutu'),
    harcananGelenFaturaMiktari: say('harcananGelenFaturaMiktari'),
    harcananGidenFaturaMiktari: say('harcananGidenFaturaMiktari'),
    harcananEArsivFaturaMiktari: say('harcananEArsivFaturaMiktari'),
    harcananAlanMiktari: say('harcananAlanMiktari'),
  };
}

/** Sağlayıcı hareketini sözleşme alanlarıyla eşler. Bilinmeyen alan UYDURULMAZ. */
export function hareketiEsle(ham: any): ProviderCreditMovement | null {
  if (!ham || typeof ham !== 'object') return null;
  const kontorId = Number(ham.KontorId);
  if (!Number.isFinite(kontorId)) return null;
  const metin = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return {
    kontorId,
    vknTckn: String(ham.VknTckn || ''),
    islemTuru: Number(ham.IslemTuru) || 0,
    odemeTuru: Number(ham.OdemeTuru) || 0,
    birimTuru: Number(ham.BirimTuru) || 0,
    birimMiktari: Number(ham.BirimMiktari) || 0,
    fiyat: Number(ham.Fiyat) || 0,
    // Tarihler ISO'ya çevrilir; ayrıştırılamazsa null (uydurma tarih yok).
    satinAlmaTarihi: saglayiciTarihi(metin(ham.SatinAlmaTarihi)),
    kullanimBaslangicTarihi: saglayiciTarihi(metin(ham.KullanimBaslangicTarihi)),
    kullanimBitisTarihi: saglayiciTarihi(metin(ham.KullanimBitisTarihi)),
    aciklama: typeof ham.Aciklama === 'string' ? ham.Aciklama : '',
  };
}

/**
 * Sağlayıcı tarihini ISO'ya çevirir. Ölçülen biçim `"4.12.2026 00:00:00"`.
 * Ayrıştırılamazsa `null` — uydurma tarih yazılmaz.
 */
export function saglayiciTarihi(deger: string | null): string | null {
  if (!deger) return null;
  const m = deger.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) {
    const d = new Date(deger);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const [, g, a, y, sa = '0', dk = '0', sn = '0'] = m;
  const d = new Date(Date.UTC(Number(y), Number(a) - 1, Number(g), Number(sa), Number(dk), Number(sn)));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Kontör kaydının ORTAMI — URL'den türetilir.
 * `portfolioEnvironment()` ÜRETİM için ayrıca `ALLOW_PROD` şartı arar; kontör
 * kaydı ise "hangi ortama bağlıyız" sorusuna cevap verir. Bu yüzden burada
 * URL'in kendisi esas alınır (yanlış ortama kayıt yazılmasın).
 */
export const KONTOR_ENV = (): 'PRODUCTION' | 'TEST' => {
  const url = (process.env.HIZLI_BILISIM_API_URL || '').trim().replace(/\/+$/, '').toLowerCase();
  return url === 'https://econnect.hizliteknoloji.com.tr' ? 'PRODUCTION' : 'TEST';
};

const snapshotId = (env: 'PRODUCTION' | 'TEST') => `provider-balance:${env}`;

/** Kayıtlı sağlayıcı bakiyesi (son BAŞARILI sorgunun sonucu). */
export function kayitliSaglayiciBakiyesi(env = KONTOR_ENV()): ProviderBalanceSnapshot | null {
  const db = storage.getState();
  return (db.providerBalances || []).find(b => b.id === snapshotId(env)) || null;
}

/**
 * Sağlayıcı bakiyesini SORAR ve kaydeder. **Hareket oluşturmaz.**
 * Hata hâlinde önceki `remaining` KORUNUR; yalnız `lastAttemptAt`/`lastError`
 * güncellenir. Böylece "Güncellenemedi" uyarısı gösterilirken son bilinen
 * bakiye kaybolmaz.
 */
export async function saglayiciBakiyesiniYenile(options: {
  deps?: { kalanKontor?: (vkn: string) => Promise<{ success: boolean; data?: any; message?: string }> };
  now?: () => Date;
} = {}): Promise<ProviderBalanceSnapshot> {
  const env = KONTOR_ENV();
  const accountVkn = (process.env.HIZLI_BILISIM_VKN || '').trim();
  const simdi = (options.now?.() || new Date()).toISOString();

  const mevcut = kayitliSaglayiciBakiyesi(env);
  const taban: ProviderBalanceSnapshot = mevcut || {
    id: snapshotId(env), scope: 'PLATFORM', environment: env,
    accountTaxNumber: accountVkn, remaining: null, counters: null,
    lastSuccessAt: null, lastAttemptAt: null, lastError: null, rawShape: null,
  };

  /**
   * ⚠️ ESKİ/GECİKMİŞ YANIT YENİYİ EZMEZ (2026-12-04).
   * Yenileme iki kez tetiklenip İLK istek SONRA dönerse, eski bakiye kaydı
   * geriye çekerdi. Kayıt yalnız `lastAttemptAt` İLERİ gidiyorsa yazılır;
   * daha eski zaman damgalı sonuç YOK SAYILIR (mevcut kayıt aynen döner).
   */
  if (taban.lastAttemptAt && simdi < taban.lastAttemptAt) {
    return taban;
  }

  if (!accountVkn) {
    const hatali: ProviderBalanceSnapshot = { ...taban, lastAttemptAt: simdi, lastError: 'Sağlayıcı hesabı VKN tanımlı değil (HIZLI_BILISIM_VKN).' };
    kaydet(hatali);
    return hatali;
  }

  let sonuc: { success: boolean; data?: any; message?: string };
  try {
    sonuc = options.deps?.kalanKontor
      ? await options.deps.kalanKontor(accountVkn)
      : await HizliBilisimClient.kalanKontorSorgula(accountVkn, 'FaturaAdedi');
  } catch (err: any) {
    const hatali: ProviderBalanceSnapshot = {
      ...taban, lastAttemptAt: simdi,
      lastError: `Sağlayıcı sorgusu başarısız: ${err?.message || 'bilinmeyen hata'}`,
    };
    kaydet(hatali);
    return hatali;
  }

  const govde = sonuc?.data;
  const saglayiciBasarili = sonuc?.success && govde && govde.IsSucceeded !== false;

  if (!saglayiciBasarili) {
    const hatali: ProviderBalanceSnapshot = {
      ...taban, lastAttemptAt: simdi,
      lastError: `Sağlayıcı yanıtı başarısız: ${sonuc?.message || govde?.Message || 'bilinmeyen hata'}`,
    };
    kaydet(hatali);
    return hatali;
  }

  const kalan = saglayiciKontorSayisi(govde.kalanKontor);
  const sayaclar = sonucVerisiniEsle(govde.sonucVerisi);
  const eksik: string[] = [];
  if (kalan === null) eksik.push('kalanKontor');
  if (!sayaclar) eksik.push('sonucVerisi');

  const yeni: ProviderBalanceSnapshot = {
    ...taban,
    accountTaxNumber: accountVkn,
    // Alan yoksa ÖNCEKİ DEĞER korunur (bilinmeyeni 0 yapmak yanlış olur).
    remaining: kalan === null ? taban.remaining : kalan,
    counters: sayaclar || taban.counters,
    lastSuccessAt: simdi,
    lastAttemptAt: simdi,
    lastError: eksik.length ? `Sağlayıcı yanıtında beklenen alan(lar) yok: ${eksik.join(', ')}` : null,
    rawShape: { kalanKontor: typeof govde.kalanKontor, sonucVerisi: !!sayaclar },
  };
  kaydet(yeni);
  return yeni;
}

function kaydet(snapshot: ProviderBalanceSnapshot): void {
  const db = storage.getState();
  const liste = db.providerBalances || (db.providerBalances = []);
  const i = liste.findIndex(b => b.id === snapshot.id);
  if (i >= 0) liste[i] = snapshot; else liste.push(snapshot);
  storage.save();
}

/**
 * Sağlayıcı kontör hareketlerini çeker ve ÖNBELLEĞE yazar.
 * Hareketler platform kapsamlıdır (tenant verisi DEĞİL); firma filtresi
 * sunum katmanında yapılır. **Hareket oluşturmaz.**
 */
export async function saglayiciHareketleriniYenile(options: {
  deps?: { hareketler?: () => Promise<{ success: boolean; data?: any; message?: string }> };
  now?: () => Date;
} = {}): Promise<ProviderCreditMovementCache> {
  const env = KONTOR_ENV();
  const accountVkn = (process.env.HIZLI_BILISIM_VKN || '').trim();
  const simdi = (options.now?.() || new Date()).toISOString();
  const db = storage.getState();
  const mevcut = (db.providerCreditMovements || []).find(m => m.id === 'provider-credit-movements');
  const taban: ProviderCreditMovementCache = mevcut || {
    id: 'provider-credit-movements', scope: 'PLATFORM', environment: env,
    accountTaxNumber: accountVkn, movements: [], providerTotalCount: null, pageSize: 10,
    lastSuccessAt: null, lastAttemptAt: null, lastError: null,
  };

  let sonuc: { success: boolean; data?: any; message?: string };
  try {
    sonuc = options.deps?.hareketler
      ? await options.deps.hareketler()
      : await HizliBilisimClient.kontorHareketleri();
  } catch (err: any) {
    const hatali: ProviderCreditMovementCache = {
      ...taban, lastAttemptAt: simdi,
      lastError: `Hareket sorgusu başarısız: ${err?.message || 'bilinmeyen hata'}`,
    };
    kaydetHareketler(hatali);
    return hatali;
  }

  const govde = sonuc?.data;
  if (!sonuc?.success || !govde || govde.IsSucceeded === false) {
    const hatali: ProviderCreditMovementCache = {
      ...taban, lastAttemptAt: simdi,
      lastError: `Hareket yanıtı başarısız: ${sonuc?.message || govde?.Message || 'bilinmeyen hata'}`,
    };
    kaydetHareketler(hatali);
    return hatali;
  }

  const ham = Array.isArray(govde.krediRaporList) ? govde.krediRaporList : null;
  if (!ham) {
    const hatali: ProviderCreditMovementCache = {
      ...taban, lastAttemptAt: simdi,
      lastError: 'Sağlayıcı yanıtında krediRaporList yok.',
    };
    kaydetHareketler(hatali);
    return hatali;
  }

  const hareketler = ham.map(hareketiEsle).filter((h: ProviderCreditMovement | null): h is ProviderCreditMovement => h !== null);
  const yeni: ProviderCreditMovementCache = {
    ...taban,
    accountTaxNumber: accountVkn,
    movements: hareketler.length ? hareketler : taban.movements,
    providerTotalCount: Number.isFinite(Number(govde.TotalCount)) ? Number(govde.TotalCount) : null,
    pageSize: hareketler.length || taban.pageSize,
    lastSuccessAt: simdi,
    lastAttemptAt: simdi,
    lastError: null,
  };
  kaydetHareketler(yeni);
  return yeni;
}

function kaydetHareketler(cache: ProviderCreditMovementCache): void {
  const db = storage.getState();
  const liste = db.providerCreditMovements || (db.providerCreditMovements = []);
  const i = liste.findIndex(m => m.id === cache.id);
  if (i >= 0) liste[i] = cache; else liste.push(cache);
  storage.save();
}

// ──────────────────────────────────────────────────────────────────────────
// UYGULAMA İÇİ KONTÖR DEFTERİ (tenant)
// ──────────────────────────────────────────────────────────────────────────

export interface KontorHareketiGirdisi {
  tenantId: string;
  kind: KontorLedgerKind;
  amount: number;
  source: KontorLedgerSource;
  referenceNo?: string;
  idempotencyKey?: string;
  description: string;
  performedBy: string;
  performedByRole?: string;
}

/**
 * Kontör defterine ATOMİK kayıt yazar.
 *
 * MÜKERRER KORUMASI: `idempotencyKey` aynıysa İKİNCİ kez yazılmaz; mevcut
 * kayıt döner (`duplicate: true`). Webhook/yeniden deneme aynı belgeyi iki
 * kez düşüremez.
 *
 * `balanceAfter`: cüzdan GERÇEKTEN güncellendiyse yazılır; dışarıdan
 * (sağlayıcı gibi) gelen ve bakiyesi bilinmeyen hareketlerde `null` kalır.
 */
export async function kontorDefterineYaz(girdi: KontorHareketiGirdisi): Promise<{
  entry: KontorLedgerEntry; duplicate: boolean;
}> {
  return storage.runTransaction((draft: DatabaseState) => {
    draft.kontorLedger ||= [];
    if (girdi.idempotencyKey) {
      const mevcut = draft.kontorLedger.find(
        e => e.tenantId === girdi.tenantId && e.idempotencyKey === girdi.idempotencyKey,
      );
      if (mevcut) return { entry: mevcut, duplicate: true };
    }

    const wallet = (draft.creditWallets || []).find(w => w.tenantId === girdi.tenantId);
    const balanceAfter = wallet && wallet.balance !== undefined ? wallet.balance : null;

    const entry: KontorLedgerEntry = {
      id: `klg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      tenantId: girdi.tenantId,
      kind: girdi.kind,
      amount: girdi.amount,
      balanceAfter,
      source: girdi.source,
      referenceNo: girdi.referenceNo,
      idempotencyKey: girdi.idempotencyKey,
      description: girdi.description,
      performedBy: girdi.performedBy,
      performedByRole: girdi.performedByRole,
      createdAt: new Date().toISOString(),
    };
    draft.kontorLedger.push(entry);
    return { entry, duplicate: false };
  });
}

/** Tenant'ın kullanılabilir kontörü (ana bakiye). Cüzdan yoksa 0 DEĞİL `null`. */
export function kullanilabilirKontor(db: DatabaseState, tenantId: string): {
  balance: number | null; reserved: number | null; available: number | null;
  lowThreshold: number | null; walletExists: boolean;
} {
  const wallet: CreditWallet | undefined = (db.creditWallets || []).find(w => w.tenantId === tenantId);
  if (!wallet) {
    return { balance: null, reserved: null, available: null, lowThreshold: null, walletExists: false };
  }
  const reserved = wallet.reservedBalance ?? 0;
  return {
    balance: wallet.balance,
    reserved,
    available: wallet.balance - reserved,
    lowThreshold: wallet.lowCreditThreshold ?? 20,
    walletExists: true,
  };
}

/** Ölçülen işlem türü kodunun etiketi. Bilinmeyen kod "bilinmiyor" der. */
export function islemTuruEtiketi(kod: number): { label: string; direction: 'IN' | 'OUT' | 'UNKNOWN' } {
  return PROVIDER_ISLEM_TURU[kod] || { label: `Bilinmeyen işlem türü (${kod})`, direction: 'UNKNOWN' };
}

/**
 * Açık kontör konularını UZLAŞTIRMA raporu.
 *
 * 1) "Silinmiş test firmasına ait 100 başlangıç kontörü"
 *    → yerel veride o firmaya ait cüzdan/defter kaydı var mı?
 * 2) "155 → 153 sağlayıcı bakiyesi farkı"
 *    → sağlayıcının KENDİ hareket listesinde 2 kontörlük bir düşüm var mı?
 *
 * Hiçbir kayıt SİLİNMEZ, hiçbir mali düzeltme YAPILMAZ. Yalnız kanıt toplanır.
 */
export function kontorUzlastirmaRaporu(db: DatabaseState): {
  silinmisTestFirmasiKontoru: {
    arananTenantId: string;
    tenantVarMi: boolean;
    cuzdanVarMi: boolean;
    defterKayitlari: KontorLedgerEntry[];
    eInvoiceCredits: number | null;
    sonuc: 'KANIT_YOK' | 'KAYIT_VAR';
    not: string;
  };
  saglayiciFarki: {
    remaining: number | null;
    lastSuccessAt: string | null;
    ikiKontorlukDusum: ProviderCreditMovement[];
    toplamHareket: number;
    saglayiciTotalCount: number | null;
    sonuc: 'DUSUM_BULUNDU' | 'DUSUM_YOK' | 'VERI_YOK';
    not: string;
  };
} {
  // ── 1. Silinmiş test firması ────────────────────────────────────────────
  // Pilot/test firmasının VKN'si `.env`deki HIZLI_BILISIM_VKN ile aynıdır;
  // tenant kimliği VKN üzerinden aranır (silinmişse bulunamaz).
  const testVkn = (process.env.HIZLI_BILISIM_VKN || '').trim();
  const testTenant = (db.tenants || []).find(t => t.taxNumber === testVkn);
  const cuzdan = testTenant ? (db.creditWallets || []).find(w => w.tenantId === testTenant.id) : undefined;
  const defter = testTenant ? (db.kontorLedger || []).filter(e => e.tenantId === testTenant.id) : [];
  const testSonuc = testTenant && (cuzdan || defter.length) ? 'KAYIT_VAR' : 'KANIT_YOK';

  // ── 2. 155 → 153 sağlayıcı farkı ────────────────────────────────────────
  const cache = (db.providerCreditMovements || []).find(m => m.id === 'provider-credit-movements');
  const hareketler = cache?.movements || [];
  // Mükellef sorgusu düşümü (IslemTuru=8) ve miktarı tam 2 olan kayıt.
  const ikiKontor = hareketler.filter(h => h.islemTuru === 8 && h.birimMiktari === 2);
  const snapshot = (db.providerBalances || []).find(b => b.id === `provider-balance:${KONTOR_ENV()}`);

  let saglayiciSonuc: 'DUSUM_BULUNDU' | 'DUSUM_YOK' | 'VERI_YOK';
  if (!cache?.lastSuccessAt) saglayiciSonuc = 'VERI_YOK';
  else if (ikiKontor.length) saglayiciSonuc = 'DUSUM_BULUNDU';
  else saglayiciSonuc = 'DUSUM_YOK';

  return {
    silinmisTestFirmasiKontoru: {
      arananTenantId: testTenant?.id || `VKN:${testVkn || 'tanımsız'}`,
      tenantVarMi: !!testTenant,
      cuzdanVarMi: !!cuzdan,
      defterKayitlari: defter,
      eInvoiceCredits: typeof testTenant?.eInvoiceCredits === 'number' ? testTenant.eInvoiceCredits : null,
      sonuc: testSonuc,
      not: testTenant
        ? 'Firma kaydı VAR. Cüzdan/defter kaydı yukarıda listelendi; silme veya mali düzeltme YAPILMADI.'
        : 'Firma kaydı YOK (silinmiş). Yerel veride bu firmaya ait cüzdan/defter kaydı da YOK; 100 kontör iddiası yerel veriyle DOĞRULANAMADI.',
    },
    saglayiciFarki: {
      remaining: snapshot?.remaining ?? null,
      lastSuccessAt: snapshot?.lastSuccessAt ?? null,
      ikiKontorlukDusum: ikiKontor,
      toplamHareket: hareketler.length,
      saglayiciTotalCount: cache?.providerTotalCount ?? null,
      sonuc: saglayiciSonuc,
      not: saglayiciSonuc === 'DUSUM_BULUNDU'
        ? `Sağlayıcı hareketlerinde ${ikiKontor.length} adet 2 kontörlük mükellef sorgusu düşümü VAR (tarih: ${ikiKontor.map(h => h.satinAlmaTarihi).join(', ')}).`
        : saglayiciSonuc === 'DUSUM_YOK'
          ? `Çekilen ${hareketler.length} harekette 2 kontörlük mükellef sorgusu düşümü YOK. Sağlayıcı yalnız son ${cache?.pageSize} kaydı döndürüyor (toplam ${cache?.providerTotalCount}); fark daha eski bir kayıtta olabilir — bu hâlde FARK AÇIK kalır.`
          : 'Sağlayıcı hareket verisi henüz çekilmedi; fark hakkında hüküm VERİLEMEZ.',
    },
  };
}
