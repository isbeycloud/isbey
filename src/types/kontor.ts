/**
 * KONTÖR BAKİYE VE HAREKET TİPLERİ (2026-12-04)
 * =============================================
 * ÜÇ BAKİYE AYRI TUTULUR ve arayüzde TEK SAYIYA indirgenmez:
 *
 *   uygulamaIci  → firmanın KULLANABİLECEĞİ kontör (ANA BAKİYE)
 *   bayiTahsisi  → platformun bayi portföyünde tanımladığı kontör
 *   saglayici    → Hızlı Bilişim'in KENDİ sayacı (yalnız yetkili roller)
 *
 * `null` = BİLİNMİYOR. 0 ile karıştırılmaz; arayüz "—" gösterir.
 */

export interface KontorSaglayiciSayaclari {
  toplamFaturaAdedi: number | null;
  toplamAlanBoyutu: number | null;
  harcananGelenFaturaMiktari: number | null;
  harcananGidenFaturaMiktari: number | null;
  harcananEArsivFaturaMiktari: number | null;
  harcananAlanMiktari: number | null;
}

export interface KontorOzet {
  success: boolean;
  tenantId: string;
  tenantName: string;
  /** ANA BAKİYE — firmanın kullanabileceği kontör. */
  uygulamaIci: {
    label: string;
    aciklama: string;
    balance: number | null;
    reserved: number | null;
    available: number | null;
    walletExists: boolean;
    bilinmiyor: boolean;
  };
  dusukBakiye: {
    active: boolean;
    threshold: number;
    message: string | null;
  };
  /** Bayi portföyünde tanımlı kontör — yalnız yöneticiye dolu döner. */
  bayiTahsisi: {
    label: string;
    aciklama: string;
    visible: boolean;
    credits: {
      total: number | null;
      used: number | null;
      remaining: number | null;
      warningLimit: number | null;
    } | null;
  };
  /** Sağlayıcı bakiyesi — yalnız platform yetkilisine. */
  saglayici: {
    visible: boolean;
    label?: string;
    aciklama?: string;
    environment?: 'PRODUCTION' | 'TEST';
    accountTaxNumber?: string | null;
    remaining?: number | null;
    counters?: KontorSaglayiciSayaclari | null;
    lastSuccessAt?: string | null;
    lastAttemptAt?: string | null;
    lastError?: string | null;
    guncellenemedi?: boolean;
  };
}

export interface KontorHareketSatiri {
  /** 'UYGULAMA' = firmanın defteri · 'SAGLAYICI' = Hızlı Bilişim hareketi. */
  kaynak: 'UYGULAMA' | 'SAGLAYICI';
  id: string;
  tarih: string | null;
  tenantId: string | null;
  /** Firma adı (uygulama) veya VKN (sağlayıcı). */
  firma: string | null;
  islemTuru: string | number;
  islemTuruEtiketi: string;
  belgeNo: string | number | null;
  miktar: number;
  yon: 'IN' | 'OUT' | 'EKLENDI' | 'KULLANILDI' | 'UNKNOWN';
  kaynakAdi: string;
  /** İşlem sonrası bakiye — BİLİNMİYORSA `null` (uydurma yok). */
  bakiyeSonrasi: number | null;
  aciklama: string;
  yapan: string;
}

export interface KontorUzlastirmaRaporu {
  silinmisTestFirmasiKontoru: {
    arananTenantId: string;
    tenantVarMi: boolean;
    cuzdanVarMi: boolean;
    defterKayitlari: unknown[];
    eInvoiceCredits: number | null;
    sonuc: 'KANIT_YOK' | 'KAYIT_VAR';
    not: string;
  };
  saglayiciFarki: {
    remaining: number | null;
    lastSuccessAt: string | null;
    ikiKontorlukDusum: unknown[];
    toplamHareket: number;
    saglayiciTotalCount: number | null;
    sonuc: 'DUSUM_BULUNDU' | 'DUSUM_YOK' | 'VERI_YOK';
    not: string;
  };
}
