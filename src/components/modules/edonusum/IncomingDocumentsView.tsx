import React, { useState, useEffect, useMemo, useCallback } from 'react';
import type {
  IncomingInvoice, IncomingDespatch, IngestionPlan, Product, StatusCounts, OperationalStatus,
  SyncSummary, SyncDocumentOutcome, DateRangePreset,
} from '../../../types';
import { api } from '../../../services/api';
import { useToast } from '../../../context/ToastContext';
import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { allowsElectronicService } from '../../../data/serviceAccess';
import { invoiceDateWindows, recentInvoiceDates, todayInTurkey } from '../../../utils/invoiceDateRanges';
import { OperationsAssistant } from '../ai/OperationsAssistant';
import { IncomingMatchModal } from './IncomingMatchModal';
import { IncomingDocumentDetail } from './IncomingDocumentDetail';
import { DataGrid } from '../../common/DataGrid';
import type { Column } from '../../common/DataGrid';
import {
  RefreshCw, DownloadCloud, AlertTriangle, CheckCircle2, XCircle, Truck, FileText, Eye, Filter,
} from 'lucide-react';

/**
 * GELEN ELEKTRONİK BELGELER — e-Fatura (alış) ve e-İrsaliye
 * ═══════════════════════════════════════════════════════════════════════════
 * 2026-09-28 eklendi. 2026-09-29: operasyon durumu, süzgeçler ve detay ekranı.
 *
 * ⚠️ EN ÖNEMLİ KURAL — SENKRON STOK/CARİ DEĞİŞTİRMEZ:
 *   "Entegratörden Çek" düğmesi belgeleri yalnızca İNDİRİR ve çözümler. Stok ve
 *   cari kayıtları SADECE kullanıcı eşleştirme ekranını onayladığında hareket
 *   eder. Bu ekran bunu kullanıcıya açıkça yazar; aksi hâlde "senkron ettim,
 *   stok işlendi" gibi yanlış bir zihinsel model oluşur.
 *
 * ⚠️ İRSALİYE ≠ FATURA: İki sekme ayrı tutulur çünkü sonuçları farklıdır.
 *   Fatura onayı → stok girişi + tedarikçi BORCU.
 *   İrsaliye onayı → yalnız stok girişi; BORÇ OLUŞMAZ (borç faturayla doğar).
 *
 * ⚠️ DURUM KAYITTAN DEĞİL SUNUCUDAN: Sekme rozetleri ve satır durumu sunucunun
 *   TÜRETTİĞİ `operationalStatus` / `statusCounts` alanlarından gelir. Yerel
 *   sayım (`faturalar.filter(...)`) yalnız O SAYFANIN kayıtlarını gördüğü için
 *   40 belge varken "3 bekliyor" gibi yanlış bir iş yükü gösterirdi.
 *
 * NOT: İçeriği okunamayan belgeler listede görünür ama onaylanamaz. Sessizce
 * gizlenmezler — kullanıcı belgenin alındığını ama okunamadığını bilmelidir.
 */

type Sekme = 'INVOICE' | 'DESPATCH';

/**
 * Sunucudan gelen sayfalama bilgisi — iki sekme de aynı sözleşmeyi kullanır
 * (`page / limit / total / totalPages`). 2026-09-28: e-İrsaliye ucu da
 * sayfalanır hâle geldi; önceden tüm liste tek yanıtta dönüyordu.
 */
interface Sayfalama {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

const BOS_SAYFALAMA: Sayfalama = { total: 0, page: 1, limit: 25, totalPages: 1 };

/** Sıfır sayaç — sunucudan henüz yanıt gelmediğinde rozetler "—" göstermez. */
const BOS_SAYAC: StatusCounts = {
  NEW: 0, PENDING_MATCH: 0, READY: 0, INGESTED: 0, ERROR: 0, pendingOperation: 0,
};

/** Sayfa boyutu — sunucudaki üst sınır (100) ile uyumlu. */
const SAYFA_BOYUTU = 25;

/**
 * OPERASYON DURUMU ROZETİ — kullanıcıya "bu belgeyle ne yapacağım" sorusunun
 * yanıtı. Ham durum etiketlerinden (`Onay Bekliyor` vb.) farklıdır: ham durum
 * "sistem ne yaptı"yı, operasyon durumu "ben ne yapacağım"ı anlatır.
 */
function operasyonRozeti(durum: OperationalStatus | undefined) {
  const harita: Record<OperationalStatus, { sinif: string; etiket: string }> = {
    NEW: { sinif: 'badge badge-info', etiket: 'Yeni' },
    PENDING_MATCH: { sinif: 'badge badge-warning', etiket: 'Eşleştirme Bekliyor' },
    READY: { sinif: 'badge badge-primary', etiket: 'Hazır' },
    INGESTED: { sinif: 'badge badge-success', etiket: 'İçeri Alındı' },
    ERROR: { sinif: 'badge badge-danger', etiket: 'Hata' },
  };
  if (!durum) return <span className="badge badge-secondary">—</span>;
  const h = harita[durum] || { sinif: 'badge', etiket: durum };
  return <span className={h.sinif}>{h.etiket}</span>;
}

/** Onaylanabilir mi — sunucu tarafındaki koşulların aynısı. */
function onaylanabilir(durum: string): boolean {
  return durum === 'RECEIVED' || durum === 'ACCEPTED';
}

/** Süzgeç çubuğundaki operasyon durumu seçenekleri. */
const DURUM_SECENEKLERI: Array<{ id: OperationalStatus | 'ALL'; etiket: string }> = [
  { id: 'ALL', etiket: 'Tümü' },
  { id: 'NEW', etiket: 'Yeni' },
  { id: 'PENDING_MATCH', etiket: 'Eşleştirme Bekliyor' },
  { id: 'READY', etiket: 'Hazır' },
  { id: 'INGESTED', etiket: 'İçeri Alındı' },
  { id: 'ERROR', etiket: 'Hata' },
];

type AralikSecimi = DateRangePreset | 'LAST_90' | 'LAST_180' | 'LAST_365';
const ARALIK_SECENEKLERI: Array<{ id: AralikSecimi; etiket: string }> = [
  { id: 'TODAY', etiket: 'Bugün' },
  { id: 'LAST_7', etiket: 'Son 7 Gün' },
  { id: 'LAST_30', etiket: 'Son 30 Gün' },
  { id: 'LAST_90', etiket: 'Son 90 Gün' },
  { id: 'LAST_180', etiket: 'Son 180 Gün' },
  { id: 'LAST_365', etiket: 'Son 365 Gün' },
  { id: 'CUSTOM', etiket: 'Özel Tarih' },
];

/**
 * SENKRON SONUÇ ROZETİ.
 *
 * ⚠️ Renk tek başına anlam taşımaz: "mükerrer" iyi bir sonuçtur (belge zaten
 * vardı, ikinci kez yazılmadı) ama kırmızı gösterilirse kullanıcı hata sanıp
 * aynı belgeyi tekrar tekrar çekmeye çalışır. Bu yüzden hem renk hem metin
 * birlikte verilir.
 */
function senkronRozeti(outcome: SyncDocumentOutcome) {
  const harita: Record<SyncDocumentOutcome, { sinif: string; etiket: string }> = {
    NEW: { sinif: 'badge badge-success', etiket: 'Yeni' },
    UPDATED: { sinif: 'badge badge-success', etiket: 'Güncellendi' },
    DUPLICATE: { sinif: 'badge badge-secondary', etiket: 'Zaten Mevcut' },
    ERROR: { sinif: 'badge badge-danger', etiket: 'Hatalı' },
    SKIPPED: { sinif: 'badge badge-warning', etiket: 'Ertelendi' },
  };
  const h = harita[outcome];
  return <span className={h.sinif}>{h.etiket}</span>;
}

export const IncomingDocumentsView: React.FC = () => {
  const { activeTenant } = useAuth();
  return <TenantIncomingDocumentsView key={activeTenant?.id} />;
};

const TenantIncomingDocumentsView: React.FC = () => {
  const { user, canAccessModule, activeTenant } = useAuth();
  const despatchAllowed = allowsElectronicService(user?.serviceModuleIds, 'EIRSALIYE');
  const { showToast } = useToast();
  const { incomingPreset, refreshKey } = useApp();

  const [sekme, setSekme] = useState<Sekme>(despatchAllowed && incomingPreset?.tur === 'DESPATCH' ? 'DESPATCH' : 'INVOICE');
  const [faturalar, setFaturalar] = useState<IncomingInvoice[]>([]);
  const [irsaliyeler, setIrsaliyeler] = useState<IncomingDespatch[]>([]);
  const [yukleniyor, setYukleniyor] = useState(true);
  const [senkronEdiliyor, setSenkronEdiliyor] = useState(false);

  /**
   * SENKRON TARİH ARALIĞI (2026-09-29).
   *
   * ⚠️ NEDEN VARSAYILAN "Son 30 Gün": Hızlı Bilişim'in gelen kutusu ucu
   * sayfalamasız çalışır — aralık verilmezse hesabın TÜM geçmişi tek yanıtta
   * dönebilir. Aralık, tek başına kullanılabilir tek hacim denetimidir.
   */
  const [aralikOnAyar, setAralikOnAyar] = useState<AralikSecimi>('LAST_30');
  const [ozelBaslangic, setOzelBaslangic] = useState('');
  const [ozelBitis, setOzelBitis] = useState('');

  /**
   * Son senkronun belge bazlı sonucu. `null` iken panel gizlidir; kullanıcı
   * çekim sonucunu gördükten sonra kapatabilir.
   */
  const [syncSonucu, setSyncSonucu] = useState<SyncSummary | null>(null);
  const [syncError, setSyncError] = useState('');
  const [syncProgress, setSyncProgress] = useState('');
  const syncSession = React.useRef<AbortController | undefined>(undefined);
  useEffect(() => () => syncSession.current?.abort(), []);

  const [sayfa, setSayfa] = useState(1);
  const [sayfalama, setSayfalama] = useState<Sayfalama>(BOS_SAYFALAMA);
  const [sayaclar, setSayaclar] = useState<StatusCounts>(BOS_SAYAC);

  /**
   * SÜZGEÇLER — sunucudan süzülür, tarayıcıda değil.
   *
   * ⚠️ NEDEN: Liste sayfalanmıştır; yerel süzme yalnız o anki 25 kaydı görür ve
   * "aradığım belge yok" yanılgısı doğar. Kullanıcı 3. sayfadaki belgeyi ararken
   * 1. sayfada süzme yapmak ona belgeyi bulamayacağını söyler.
   */
  const [durumSuzgeci, setDurumSuzgeci] = useState<OperationalStatus | 'ALL'>('ALL');
  const [baslangic, setBaslangic] = useState('');
  const [bitis, setBitis] = useState('');
  const [vkn, setVkn] = useState('');
  const [belgeNo, setBelgeNo] = useState('');
  const [ettn, setEttn] = useState(incomingPreset?.ettn ?? '');
  const [suzgecAcik, setSuzgecAcik] = useState(!!incomingPreset?.ettn);

  /** Eşleştirme ekranı için: hangi belge, hangi plan. */
  const [plan, setPlan] = useState<IngestionPlan | null>(null);
  const [planHedefi, setPlanHedefi] = useState<
    { tur: 'INVOICE'; kayit: IncomingInvoice } | { tur: 'DESPATCH'; kayit: IncomingDespatch } | null
  >(null);
  const [planYukleniyor, setPlanYukleniyor] = useState(false);

  /**
   * 2026-10-03 — DÖVİZ KURU.
   *
   * Belge TRY dışıysa kur sunucudan GERÇEK TCMB'den çekilir. `rate === null`
   * ise kur yoktur ve "içeri al" KAPALI kalır: varsayılan bir kur kullanmak
   * (ör. 1 USD = 1 TL) sessiz bir muhasebe hatası olurdu (md.1 uydurma yasağı).
   */
  const [kur, setKur] = useState<{
    yukleniyor: boolean;
    rate: number | null;
    currency?: string;
    rateDate?: string;
    source?: string;
    payableInTry?: number;
    cashRegister?: { id: string; name: string; code: string; currency: string; exists: boolean };
    hata?: string;
  }>({ yukleniyor: false, rate: null });

  /** Detay ekranı — hangi belge. `null` ise modal kapalıdır. */
  const [detayHedefi, setDetayHedefi] = useState<
    { tur: 'INVOICE'; kayit: IncomingInvoice } | { tur: 'DESPATCH'; kayit: IncomingDespatch } | null
  >(null);

  /** Yeni kart açılacak ürünler + ürün seçimi — satır numarasına göre. */
  const [urunSecimi, setUrunSecimi] = useState<Record<string, string>>({});
  /** 2026-12-22: SERİ / LOT — satır bazında kullanıcı düzeltmeleri (lot/seri/SKT/üretim). */
  const [lotSecimi, setLotSecimi] = useState<Record<string, { lotNo?: string; serialNumbers?: string; expiryDate?: string; productionDate?: string }>>({});
  const [saticiSecimi, setSaticiSecimi] = useState<string>('');
  const [yeniSatici, setYeniSatici] = useState(false);

  const [islemde, setIslemde] = useState(false);

  /** Eşleştirme ekranı için seçilebilecek kartlar. Yalnız modal açılınca çekilir. */
  const [urunler, setUrunler] = useState<Product[]>([]);
  const [cariler, setCariler] = useState<{ id: string; title: string; code: string }[]>([]);

  const suzgecGovdesi = useCallback(() => {
    const p: Record<string, string> = { page: String(sayfa), limit: String(SAYFA_BOYUTU) };
    if (durumSuzgeci !== 'ALL') p.status = durumSuzgeci;
    if (baslangic) p.startDate = baslangic;
    if (bitis) p.endDate = bitis;
    if (vkn.trim()) p.supplierTaxNumber = vkn.trim();
    if (belgeNo.trim()) p.documentNo = belgeNo.trim();
    if (ettn.trim()) p.ettn = ettn.trim();
    return p;
  }, [sayfa, durumSuzgeci, baslangic, bitis, vkn, belgeNo, ettn]);

  const yukle = useCallback(async () => {
    setYukleniyor(true);
    try {
      const parametreler = suzgecGovdesi();
      if (sekme === 'INVOICE') {
        const res = await api.getIncomingDocuments(parametreler as any);
        if (res.success) {
          setFaturalar(res.data || []);
          if (res.pagination) setSayfalama(res.pagination);
          // Sayaçlar SÜZGEÇSİZ gelir (sunucu belgeler). Böylece kullanıcı
          // "Hazır" süzgecindeyken de diğer kovalarda ne kadar iş olduğunu görür.
          if (res.statusCounts) setSayaclar(res.statusCounts);
        }
      } else {
        const res = await api.getIncomingDespatches(parametreler as any);
        if (res.success) {
          setIrsaliyeler(res.data || []);
          if (res.pagination) setSayfalama(res.pagination);
          if (res.statusCounts) setSayaclar(res.statusCounts);
        }
      }
    } catch (err: any) {
      showToast(err.message || 'Gelen belgeler yüklenemedi.', 'error');
    } finally {
      setYukleniyor(false);
    }
  }, [sekme, suzgecGovdesi, showToast]);

  useEffect(() => {
    yukle();
  }, [yukle, refreshKey]);

  /**
   * PANODAN GELEN ÖN SÜZGEÇ.
   *
   * Pano kartı "3 fatura eşleştirme bekliyor" der; tıklandığında liste TAM O
   * kovada açılmalıdır. `nonce` bağımlılığı önemlidir: kullanıcı süzgeci elle
   * değiştirip aynı karta tekrar basarsa süzgeç yeniden uygulanır.
   *
   * ⚠️ Tüketildikten sonra TEMİZLENMEZ: temizlemek için context'e yazma
   * yetkisi gerekirdi ve pano kartına iki kez basmak arasında yarış durumu
   * doğardı. Bunun yerine `nonce` tekilliği kullanılır.
   */
  useEffect(() => {
    if (!incomingPreset) return;
    setSekme(incomingPreset.tur === 'DESPATCH' && !despatchAllowed ? 'INVOICE' : incomingPreset.tur);
    setDurumSuzgeci(incomingPreset.durum);
    if (incomingPreset.ettn) {
      setBaslangic(''); setBitis(''); setVkn(''); setBelgeNo('');
      setSuzgecAcik(true);
    }
    setEttn(incomingPreset.ettn ?? '');
    setSayfa(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingPreset?.nonce]);

  /** Sekme değişimi: sayfa 1'e dönülür ki devralınan sayfa numarası boşa düşmesin. */
  const sekmeDegistir = (yeni: Sekme) => {
    if (yeni === 'DESPATCH' && !despatchAllowed) return;
    if (yeni === sekme) return;
    setSekme(yeni);
    setSayfa(1);
    setSayfalama(BOS_SAYFALAMA);
    setSayaclar(BOS_SAYAC);
  };

  /** Süzgeç değişince ilk sayfaya dönülür — yoksa boş sayfa görünürdü. */
  const suzgecDegistir = <T,>(ayarla: (v: T) => void) => (v: T) => {
    ayarla(v);
    setSayfa(1);
  };

  const suzgecleriTemizle = () => {
    setDurumSuzgeci('ALL');
    setBaslangic(''); setBitis(''); setVkn(''); setBelgeNo(''); setEttn('');
    setSayfa(1);
  };

  const suzgecVarMi = durumSuzgeci !== 'ALL' || !!baslangic || !!bitis || !!vkn.trim() || !!belgeNo.trim() || !!ettn.trim();

  /** Entegratörün tarih sınırına uyan dilimleri sırayla çeker ve sonuçlarını birleştirir. */
  const senkronizeEt = async () => {
    if (syncSession.current) return;
    const controller = new AbortController();
    syncSession.current = controller;
    setSenkronEdiliyor(true);
    setSyncSonucu(null);
    setSyncError('');
    let completed: SyncSummary | undefined;
    let currentWindow = '';
    try {
      const dates = aralikOnAyar === 'CUSTOM' ? { startDate: ozelBaslangic, endDate: ozelBitis }
        : recentInvoiceDates(aralikOnAyar === 'TODAY' ? 1 : Number(aralikOnAyar.slice(5)));
      if (dates.endDate > todayInTurkey()) throw new Error('Bitiş tarihi bugünden ileri olamaz.');
      const windows = invoiceDateWindows(dates.startDate, dates.endDate);
      const sync = sekme === 'INVOICE' ? api.syncIncomingDocuments : api.syncIncomingDespatches;
      for (const [index, window] of windows.entries()) {
        if (controller.signal.aborted) return;
        currentWindow = `${window.startDate} – ${window.endDate}`;
        setSyncProgress(`Dönem ${index + 1}/${windows.length} çekiliyor…`);
        const res = await sync({ preset: 'CUSTOM', ...window }, controller.signal);
        if (!res.success || !res.result) throw new Error(res.message || 'Çekim sonucu alınamadı.');
        const result = res.result;
        if (!completed) completed = result;
        else {
          completed = {
            ...completed,
            dateRange: { startDate: completed.dateRange.startDate, endDate: result.dateRange.endDate },
            foundCount: completed.foundCount + result.foundCount,
            newCount: completed.newCount + result.newCount,
            updatedCount: completed.updatedCount + result.updatedCount,
            duplicateCount: completed.duplicateCount + result.duplicateCount,
            errorCount: completed.errorCount + result.errorCount,
            skippedCount: completed.skippedCount + result.skippedCount,
            syncedCount: completed.syncedCount + result.syncedCount,
            unreadableCount: completed.unreadableCount + result.unreadableCount,
            documents: [...completed.documents, ...result.documents],
            truncated: completed.truncated || result.truncated,
            rangeAdjustment: completed.rangeAdjustment || result.rangeAdjustment,
          };
        }
      }
      if (completed) showToast('Seçilen dönem sorgulandı.', completed.errorCount || completed.truncated ? 'warning' : 'success');
    } catch (err: any) {
      if (!controller.signal.aborted) {
        const message = err.message || 'Senkronizasyon başarısız.';
        setSyncError(currentWindow ? `${currentWindow} getirilemedi. ${message}` : message);
        showToast(message, 'error');
      }
    } finally {
      syncSession.current = undefined;
      if (!controller.signal.aborted) {
        setSyncSonucu(completed ?? null);
        setSyncProgress('');
        setSenkronEdiliyor(false);
        if (completed) {
          if (sayfa !== 1) setSayfa(1);
          else await yukle();
        }
      }
    }
  };

  /**
   * "Tekrar Dene" için belgenin tarihi.
   *
   * ⚠️ Tarih yalnız O SAYFADAKİ kayıtlardan bulunabilir. Belge sayfada yoksa
   * (ör. kullanıcı süzgeç değiştirdi) boş döner; `tekrarDene` bu durumda
   * bugünü kullanır ve yine de çalışır — düğme sessizce ölü kalmaz.
   */
  const belgeTarihi = (uuid: string): string => {
    const fatura = faturalar.find(f => f.uuid === uuid);
    if (fatura) return fatura.issueDate;
    const irsaliye = irsaliyeler.find(i => i.uuid === uuid);
    return irsaliye?.issueDate || '';
  };

  /**
   * Okunamayan bir belgeyi yeniden çeker.
   *
   * ⚠️ NEDEN AYRI DÜĞME: Belgenin XML'i entegratörde henüz hazır olmayabilir.
   * Kullanıcı "belge geldi ama okunamadı" durumunda beklemek zorunda kalmamalı;
   * aynı aralığı elle yeniden çekmesi gerekirse hangi aralığı seçeceğini
   * bilemezdi. Bu düğme o belgenin bulunduğu aralığı yeniden çeker ve sunucu
   * yalnız UNREADABLE kaydı tazeler (mükerrer kayıt OLUŞMAZ).
   */
  const tekrarDene = async (issueDate: string) => {
    setSenkronEdiliyor(true);
    try {
      // Belgenin kendi tarihi civarını çekmek, tüm aralığı yeniden indirmekten
      // hem hızlı hem naziktir. ±1 gün toleransı saat dilimi/gecikme içindir.
      const gun = (d: Date) => d.toISOString().slice(0, 10);
      const temel = new Date(`${issueDate || gun(new Date())}T00:00:00.000Z`);
      const bas = Number.isNaN(temel.getTime()) ? new Date() : temel;
      const aralik = {
        preset: 'CUSTOM' as const,
        startDate: gun(new Date(bas.getTime() - 86400000)),
        endDate: gun(new Date(bas.getTime() + 86400000)),
      };
      const res = sekme === 'INVOICE'
        ? await api.syncIncomingDocuments(aralik)
        : await api.syncIncomingDespatches(aralik);
      if (res.success) {
        setSyncSonucu(res.result);
        const duzelen = res.result?.updatedCount || 0;
        showToast(
          duzelen > 0
            ? `${duzelen} belgenin içeriği alındı; artık okunabilir.`
            : 'Belge hâlâ okunamıyor; içerik entegratörde hazır olmayabilir. Bir süre sonra tekrar deneyin.',
          duzelen > 0 ? 'success' : 'warning'
        );
        await yukle();
      }
    } catch (err: any) {
      showToast(err.message || 'Tekrar deneme başarısız.', 'error');
    } finally {
      setSenkronEdiliyor(false);
    }
  };

  /** Onay ekranını açar. Plan sunucudan gelir; bu ekran YAZMAZ. */
  const planAc = async (
    hedef: { tur: 'INVOICE'; kayit: IncomingInvoice } | { tur: 'DESPATCH'; kayit: IncomingDespatch }
  ) => {
    setPlanYukleniyor(true);
    setPlanHedefi(hedef);
    setUrunSecimi({});
    setYeniSatici(false);
    setSaticiSecimi('');
    setLotSecimi({});
    try {
      const res = hedef.tur === 'INVOICE'
        ? await api.getIncomingDocumentPlan(hedef.kayit.id)
        : await api.getIncomingDespatchPlan(hedef.kayit.id);

      if (!res.success || !res.plan) {
        showToast('Eşleştirme planı alınamadı.', 'error');
        setPlanHedefi(null);
        return;
      }
      setPlan(res.plan);

      // ── Döviz kuru (2026-10-03) ──────────────────────────────────────
      // Yalnız TRY dışı faturada çekilir; TL belgede ağ çağrısı YAPILMAZ.
      // Kur alınamazsa kullanıcı görebilsin diye hata taşınır ve onay kapanır.
      const doviz = res.plan.currencyConversion;
      if (doviz?.isForeign && hedef.tur === 'INVOICE') {
        setKur({ yukleniyor: true, rate: null });
        try {
          const k = await api.getIncomingExchangeRate(hedef.kayit.id);
          setKur({
            yukleniyor: false,
            rate: k.success && k.rate ? k.rate : null,
            currency: k.currency || doviz.documentCurrency,
            rateDate: k.rateDate,
            source: k.source,
            payableInTry: k.payableInTry,
            cashRegister: k.cashRegister || doviz.cashRegister,
            ...(k.success ? {} : { hata: k.message || 'TCMB kuru alınamadı.' }),
          });
        } catch (err: any) {
          setKur({
            yukleniyor: false, rate: null,
            currency: doviz.documentCurrency,
            cashRegister: doviz.cashRegister,
            hata: err?.message || 'TCMB kuru alınamadı.',
          });
        }
      } else {
        setKur({ yukleniyor: false, rate: null });
      }

      // "Yeni" → "Eşleştirme Bekliyor" geçişinin TEK kanıtı budur. Malî etkisi
      // yoktur; işaret yazılamazsa kullanıcıyı hata ile boğmayız (plan zaten
      // açıldı) ama liste bir sonraki tazelemede eski durumu gösterir.
      try {
        if (hedef.tur === 'INVOICE') await api.markIncomingDocumentReviewed(hedef.kayit.id);
        else await api.markIncomingDespatchReviewed(hedef.kayit.id);
      } catch {
        /* işaret yazılamadı — akışı ENGELLEMEZ */
      }

      // Öneri varsa varsayılan seçim o olur; kullanıcı yalnız istisnayı düzeltir.
      setSaticiSecimi(res.plan.party.customer?.id || '');
      const varsayilan: Record<string, string> = {};
      for (const l of res.plan.lines) {
        if (l.product) varsayilan[l.line.lineNo] = l.product.id;
      }
      setUrunSecimi(varsayilan);

      // Seçim kutuları için kart listeleri (yalnız gerektiğinde çekilir).
      if (urunler.length === 0) {
        const p = await api.getProducts();
        if (p.success) setUrunler(p.products || []);
      }
      if (cariler.length === 0) {
        const c = await api.getCustomers({ type: 'SUPPLIER' });
        if (c.success) setCariler((c.customers || []).map(x => ({ id: x.id, title: x.title, code: x.code })));
      }
    } catch (err: any) {
      showToast(err.message || 'Eşleştirme planı alınamadı.', 'error');
      setPlanHedefi(null);
    } finally {
      setPlanYukleniyor(false);
    }
  };

  const planKapat = () => {
    setPlan(null);
    setPlanHedefi(null);
    setLotSecimi({});
    setKur({ yukleniyor: false, rate: null });
    // Plan ekranı açılırken belge "incelendi" olarak işaretlendi; liste
    // tazelenmezse kullanıcı az önce açtığı belgeyi hâlâ "Yeni" görür ve
    // işaretin tutmadığını sanır.
    void yukle();
  };

  /** Onay ekranındaki kararları sunucunun beklediği gövdeye çevirir. */
  const kararlariTopla = () => {
    if (!plan) return {};
    const lines = plan.lines.map(l => {
      const secilen = urunSecimi[l.line.lineNo];
      const ls = lotSecimi[l.line.lineNo];
      // 2026-12-22: SERİ / LOT düzeltmeleri yalnız DOLU alanlar için gönderilir;
      // boş alanlar belgedeki otomatik değeri korur.
      const lotExtra: Record<string, unknown> = {};
      if (ls?.lotNo?.trim()) lotExtra.lotNo = ls.lotNo.trim();
      if (ls?.serialNumbers?.trim()) lotExtra.serialNumbers = ls.serialNumbers.split(/[,\n;]+/).map(v => v.trim()).filter(Boolean);
      if (ls?.expiryDate?.trim()) lotExtra.expiryDate = ls.expiryDate.trim();
      if (ls?.productionDate?.trim()) lotExtra.productionDate = ls.productionDate.trim();
      return secilen
        ? { lineNo: l.line.lineNo, productId: secilen, ...lotExtra }
        : { lineNo: l.line.lineNo, createProduct: true, ...lotExtra };
    });
    const govde: any = { lines };
    if (yeniSatici) govde.createSupplier = true;
    else if (saticiSecimi) govde.supplierId = saticiSecimi;

    // 2026-10-03: Dövizli belgede GERÇEK kur sunucuya taşınır. Sunucu da kuru
    // doğrular; kur yoksa işlemi durdurur — düğme gizlemek güvence değildir.
    const doviz = plan.currencyConversion;
    if (doviz?.isForeign) {
      if (!kur.rate) {
        throw new Error('Dövizli belge için geçerli kur yok; içeri alınamaz.');
      }
      govde.currencyConversion = {
        documentCurrency: doviz.documentCurrency,
        exchangeRate: kur.rate,
        ...(kur.rateDate ? { rateDate: kur.rateDate } : {}),
        ...(kur.source ? { rateSource: kur.source } : {}),
      };
    }
    return govde;
  };

  /**
   * ONAY — stok/cari YALNIZ burada hareket eder.
   *
   * İki akışın etkisi FARKLIDIR ve mesaj bunu yansıtır:
   *   fatura   → alış faturası + stok girişi + tedarikçi borcu
   *   irsaliye → yalnız stok girişi (cari borç OLUŞMAZ)
   */
  const onayla = async (splitCashPayments?: { cashRegisterId: string; amount: number }[]) => {
    if (!planHedefi || !plan) return;
    if (plan.blockedReason) {
      showToast(`Belge içeri aktarılamaz: ${plan.blockedReason}`, 'error');
      return;
    }
    setIslemde(true);
    try {
      const govde = kararlariTopla();
      if (planHedefi.tur === 'INVOICE') {
        const res = await api.convertIncomingDocument(planHedefi.kayit.id, { ...govde, splitCashPayments });
        if (res.success) {
          showToast(splitCashPayments ? `${res.invoice?.invoiceNo || 'Alış faturası'} kaydedildi; iki kasa ödemesi işlendi.` : `Alış faturası oluşturuldu: ${res.invoice?.invoiceNo || ''}. Stok girişi ve tedarikçi borcu işlendi.`, 'success');
        }
      } else {
        const res = await api.approveIncomingDespatch(planHedefi.kayit.id, govde);
        if (res.success) {
          showToast(res.message || 'İrsaliye onaylandı; stok girişi yapıldı, cari borç oluşmadı.', 'success');
        }
      }
      planKapat();
    } catch (err: any) {
      showToast(err.message || 'Belge içeri aktarılamadı.', 'error');
    } finally {
      setIslemde(false);
    }
  };

  const irsaliyeReddet = async (kayit: IncomingDespatch) => {
    const sebep = window.prompt('Red sebebi:', '');
    if (sebep === null) return;
    try {
      const res = await api.rejectIncomingDespatch(kayit.id, sebep || 'Belirtilmedi');
      if (res.success) {
        showToast(res.message, 'success');
        await yukle();
      }
    } catch (err: any) {
      showToast(err.message || 'İrsaliye reddedilemedi.', 'error');
    }
  };

  const tutar = (n: number | undefined) =>
    n === undefined || n === null ? '—' : n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₺';

  // ── Fatura sütunları ──────────────────────────────────────────────────────
  const faturaKolonlari: Column<IncomingInvoice>[] = [
    {
      key: 'invoiceNo', title: 'Fatura No', width: '140px',
      render: f => <span style={{ fontWeight: 700, color: 'var(--primary)' }}>{f.invoiceNo || '—'}</span>,
    },
    {
      key: 'supplierTitle', title: 'Tedarikçi',
      render: f => (
        <div>
          <div style={{ fontWeight: 600 }}>{f.supplierTitle || '—'}</div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>VKN: {f.supplierTaxNumber || '—'}</div>
        </div>
      ),
    },
    { key: 'issueDate', title: 'Belge Tarihi', width: '110px' },
    {
      key: 'items', title: 'Kalem', width: '75px', align: 'right',
      render: f => <span>{(f.items || []).length}</span>,
    },
    {
      key: 'grandTotal', title: 'Tutar', width: '120px', numeric: true,
      render: f => <span style={{ fontWeight: 600 }}>{tutar(f.grandTotal)}</span>,
    },
    {
      key: 'status', title: 'Operasyon Durumu', width: '160px',
      render: f => (
        <div>
          {operasyonRozeti(f.operationalStatus)}
          {/* Okunamama nedeni kullanıcıdan GİZLENMEZ. */}
          {f.status === 'UNREADABLE' && f.parseErrors?.[0] && (
            <div style={{ fontSize: '10px', color: 'var(--danger)', marginTop: '3px', whiteSpace: 'normal', maxWidth: '180px' }}>
              {f.parseErrors[0]}
            </div>
          )}
          {f.status === 'CONVERTED_TO_PURCHASE' && f.convertedPurchaseInvoiceId && (
            <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '3px' }}>
              {f.convertedPurchaseInvoiceId}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'actions', title: 'İşlemler', sortable: false, width: '210px',
      render: f => (
        <div style={{ display: 'flex', gap: '4px' }}>
          <button
            className="btn btn-secondary btn-sm"
            title="Belgeyi incele (Belge / Kalemler / Görsel / XML)"
            onClick={e => { e.stopPropagation(); setDetayHedefi({ tur: 'INVOICE', kayit: f }); }}
          >
            <Eye size={13} />
          </button>
          {onaylanabilir(f.status) ? (
            <button className="btn btn-primary btn-sm" onClick={e => { e.stopPropagation(); void planAc({ tur: 'INVOICE', kayit: f }); }}>
              <DownloadCloud size={13} />
              <span>İçeri Al</span>
            </button>
          ) : f.status === 'CONVERTED_TO_PURCHASE' ? (
            <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '3px' }}>
              <CheckCircle2 size={12} color="#10b981" /> Alış faturası oluştu
            </span>
          ) : f.status === 'UNREADABLE' ? (
            // ⚠️ "Okunamadı" bir hüküm değildir: belgenin XML'i entegratörde
            // henüz hazır olmayabilir. Tekrar Dene, YALNIZ bu kaydın tarih
            // aralığını yeniden çeker; mükerrer kayıt oluşturmaz.
            <button
              className="btn btn-secondary btn-sm"
              title="Belgenin içeriğini yeniden çekmeyi dene"
              onClick={e => { e.stopPropagation(); void tekrarDene(f.issueDate); }}
              disabled={senkronEdiliyor}
            >
              <RefreshCw size={12} />
              <span>Tekrar Dene</span>
            </button>
          ) : null}
        </div>
      ),
    },
  ];

  // ── İrsaliye sütunları ────────────────────────────────────────────────────
  const irsaliyeKolonlari: Column<IncomingDespatch>[] = [
    {
      key: 'despatchNo', title: 'İrsaliye No', width: '140px',
      render: d => <span style={{ fontWeight: 700, color: 'var(--primary)' }}>{d.despatchNo || '—'}</span>,
    },
    {
      key: 'supplierTitle', title: 'Tedarikçi',
      render: d => (
        <div>
          <div style={{ fontWeight: 600 }}>{d.supplierTitle || '—'}</div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>VKN: {d.supplierTaxNumber || '—'}</div>
        </div>
      ),
    },
    { key: 'issueDate', title: 'Belge Tarihi', width: '110px' },
    {
      key: 'items', title: 'Kalem', width: '75px', align: 'right',
      render: d => <span>{(d.items || []).length}</span>,
    },
    {
      key: 'miktar', title: 'Toplam Miktar', width: '120px', numeric: true,
      // ⚠️ Tutar GÖSTERİLMEZ: irsaliyede fiyat yoktur. Tutar kolonu koysaydık
      // ya boş kalırdı ya da yanlışlıkla 0,00 ₺ yazılırdı — ikisi de yanıltıcı.
      render: d => <span>{(d.items || []).reduce((s, i) => s + (i.quantity || 0), 0)}</span>,
    },
    {
      key: 'status', title: 'Operasyon Durumu', width: '160px',
      render: d => (
        <div>
          {operasyonRozeti(d.operationalStatus)}
          {d.status === 'APPROVED' && d.convertedMovementRef && (
            <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '3px' }}>{d.convertedMovementRef}</div>
          )}
          {d.status === 'UNREADABLE' && d.parseErrors?.[0] && (
            <div style={{ fontSize: '10px', color: 'var(--danger)', marginTop: '3px', whiteSpace: 'normal', maxWidth: '180px' }}>
              {d.parseErrors[0]}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'actions', title: 'İşlemler', sortable: false, width: '230px',
      render: d => (
        <div style={{ display: 'flex', gap: '4px' }}>
          <button
            className="btn btn-secondary btn-sm"
            title="Belgeyi incele (Belge / Kalemler / Görsel / XML)"
            onClick={e => { e.stopPropagation(); setDetayHedefi({ tur: 'DESPATCH', kayit: d }); }}
          >
            <Eye size={13} />
          </button>
          {onaylanabilir(d.status) ? (
            <>
              <button className="btn btn-primary btn-sm" onClick={e => { e.stopPropagation(); void planAc({ tur: 'DESPATCH', kayit: d }); }}>
                <Truck size={13} />
                <span>Mal Girişi</span>
              </button>
              <button className="btn btn-secondary btn-sm" title="Reddet" onClick={e => { e.stopPropagation(); void irsaliyeReddet(d); }}>
                <XCircle size={13} />
              </button>
            </>
          ) : d.status === 'APPROVED' ? (
            <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '3px' }}>
              <CheckCircle2 size={12} color="#10b981" /> Stok girildi
            </span>
          ) : d.status === 'UNREADABLE' ? (
            // Bkz. fatura kolonundaki not — "okunamadı" kalıcı bir hüküm değildir.
            <button
              className="btn btn-secondary btn-sm"
              title="İrsaliyenin içeriğini yeniden çekmeyi dene"
              onClick={() => tekrarDene(d.issueDate)}
              disabled={senkronEdiliyor}
            >
              <RefreshCw size={12} />
              <span>Tekrar Dene</span>
            </button>
          ) : null}
        </div>
      ),
    },
  ];

  /**
   * ⚠️ Sayfa yerel diziler (`faturalar`/`irsaliyeler`) yalnız O SAYFANIN
   * kayıtlarını tutar. "kayıt" rozeti ve sekme sayacı `sayfalama.total`
   * kullanır; aksi hâlde 40 belge varken "25 kayıt" yazardı.
   */
  const toplamKayit = sayfalama.total;
  const sonSayfa = Math.max(1, sayfalama.totalPages || 1);

  /**
   * Sekme sayaçları — sunucudan gelen `statusCounts`.
   * ⚠️ Sekmenin kendi toplamı `statusCounts` toplamıdır: iki sekme tek uçtan
   * beslendiği için sayaçlar da sekme başına ayrı gelir.
   */
  const bekleyen = sayaclar.pendingOperation;
  const okunamayan = sayaclar.ERROR;
  const iceriAlinan = sayaclar.INGESTED;

  return (
    <div className="view-content-container">
      {/* ── Başlık ve eylemler ─────────────────────────────────────────── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            className={`btn ${sekme === 'INVOICE' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => sekmeDegistir('INVOICE')}
            disabled={senkronEdiliyor}
          >
            <FileText size={14} />
            <span>Gelen e-Faturalar ({sekme === 'INVOICE' ? sayaclar.NEW + sayaclar.PENDING_MATCH + sayaclar.READY + sayaclar.INGESTED + sayaclar.ERROR : faturalar.length})</span>
          </button>
          {despatchAllowed && <button
            className={`btn ${sekme === 'DESPATCH' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => sekmeDegistir('DESPATCH')}
            disabled={senkronEdiliyor}
          >
            <Truck size={14} />
            <span>Gelen e-İrsaliyeler ({sekme === 'DESPATCH' ? sayaclar.NEW + sayaclar.PENDING_MATCH + sayaclar.READY + sayaclar.INGESTED + sayaclar.ERROR : irsaliyeler.length})</span>
          </button>}
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {sekme === 'INVOICE' && <OperationsAssistant transferShortcut />}
          <button
            className={`btn ${suzgecVarMi ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setSuzgecAcik(a => !a)}
          >
            <Filter size={15} />
            <span>Süzgeç{suzgecVarMi ? ' •' : ''}</span>
          </button>
          <button className="btn btn-secondary" onClick={yukle} disabled={yukleniyor}>
            <RefreshCw size={15} />
            <span>Yenile</span>
          </button>
          <button className="btn btn-primary" onClick={senkronizeEt} disabled={senkronEdiliyor}>
            <DownloadCloud size={15} />
            <span>{senkronEdiliyor ? 'Entegratörden çekiliyor...' : 'Entegratörden Çek'}</span>
          </button>
        </div>
      </div>

      {/* ── Senkron tarih aralığı ────────────────────────────────────────── */}
      <div
        style={{
          display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
          padding: '10px 12px', background: 'var(--bg-surface-secondary)',
          border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md, 8px)',
        }}
      >
        <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Çekilecek dönem:</span>
        {ARALIK_SECENEKLERI.map(s => (
          <button
            key={s.id}
            className={`btn ${aralikOnAyar === s.id ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => setAralikOnAyar(s.id)}
            disabled={senkronEdiliyor}
          >
            <span>{s.etiket}</span>
          </button>
        ))}
        {aralikOnAyar === 'CUSTOM' && (
          <>
            <input
              type="date" className="form-control" style={{ width: 'auto' }}
              aria-label="Çekilecek dönem başlangıcı"
              value={ozelBaslangic} onChange={e => setOzelBaslangic(e.target.value)}
              disabled={senkronEdiliyor}
            />
            <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>—</span>
            <input
              type="date" className="form-control" style={{ width: 'auto' }}
              aria-label="Çekilecek dönem bitişi"
              value={ozelBitis} onChange={e => setOzelBitis(e.target.value)}
              disabled={senkronEdiliyor}
            />
          </>
        )}
        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
          En fazla 366 gün. Uzun dönemler 90 günlük dilimlerle sorgulanır.
        </span>
      </div>
      {syncProgress && <p role="status">{syncProgress}</p>}
      {syncError && <p role="alert" style={{ color: 'var(--danger)' }}>{syncError}</p>}

      {/* ── SON SENKRONUN SONUCU ───────────────────────────────────────────
          "Kaç belge bulundu / kaçı yeni / kaçı mükerrer / kaçı hatalı" —
          kullanıcının "çekim gerçekten çalıştı mı" sorusunun yanıtı.
          Belge bazlı liste, bir belge neden alınamadıysa AÇIKÇA söyler. */}
      {syncSonucu && (
        <div
          style={{
            padding: '12px', background: 'var(--bg-surface-secondary)',
            border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md, 8px)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <b style={{ fontSize: '13px', color: 'var(--text-main)' }}>
              Son çekim sonucu — {syncSonucu.dateRange.startDate} → {syncSonucu.dateRange.endDate}
            </b>
            <button className="btn btn-secondary btn-sm" onClick={() => setSyncSonucu(null)}>
              <XCircle size={13} />
              <span>Kapat</span>
            </button>
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '8px', fontSize: '12px' }}>
            <span><b>{syncSonucu.foundCount}</b> bulundu</span>
            <span style={{ color: 'var(--success-text)' }}><b>{syncSonucu.newCount}</b> yeni</span>
            <span style={{ color: 'var(--text-muted)' }}><b>{syncSonucu.duplicateCount}</b> zaten mevcut</span>
            {syncSonucu.updatedCount > 0 && (
              <span style={{ color: 'var(--success-text)' }}><b>{syncSonucu.updatedCount}</b> güncellendi</span>
            )}
            <span style={{ color: syncSonucu.errorCount ? 'var(--danger)' : 'var(--text-muted)' }}>
              <b>{syncSonucu.errorCount}</b> hatalı
            </span>
            {syncSonucu.skippedCount > 0 && (
              <span style={{ color: 'var(--warning)' }}><b>{syncSonucu.skippedCount}</b> ertelendi</span>
            )}
          </div>

          {syncSonucu.rangeAdjustment && (
            <div style={{ marginTop: '8px', fontSize: '12px', color: 'var(--warning)' }}>
              <AlertTriangle size={12} style={{ verticalAlign: '-2px' }} /> {syncSonucu.rangeAdjustment}
            </div>
          )}

          {syncSonucu.truncated && (
            <div style={{ marginTop: '6px', fontSize: '12px', color: 'var(--warning)' }}>
              Her dilimde en fazla 100 belge indirilir. Kalan belgeler için aynı dönemi tekrar çekin.
            </div>
          )}

          {syncSonucu.documents.some(d => d.outcome === 'ERROR') && (
            <div style={{ marginTop: '10px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-main)', marginBottom: '4px' }}>
                İçeriği alınamayan belgeler
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {syncSonucu.documents.filter(d => d.outcome === 'ERROR').map(d => (
                  <div
                    key={d.uuid}
                    style={{
                      fontSize: '11px', color: 'var(--text-muted)', display: 'flex',
                      gap: '8px', flexWrap: 'wrap', alignItems: 'center',
                    }}
                  >
                    {senkronRozeti(d.outcome)}
                    <span>Belge No: <b style={{ color: 'var(--text-main)' }}>{d.documentNo || '—'}</b></span>
                    <span>ETTN: {d.uuid}</span>
                    <span>{d.message}</span>
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => tekrarDene(belgeTarihi(d.uuid))}
                      disabled={senkronEdiliyor}
                    >
                      <RefreshCw size={11} />
                      <span>Tekrar Dene</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ marginTop: '8px', fontSize: '11px', color: 'var(--text-muted)' }}>
            Bu çekim YALNIZ gelen belge havuzunu doldurdu. Stok, cari ve alış faturası DEĞİŞMEDİ;
            onlar yalnız siz onayladığınızda oluşur.
          </div>
        </div>
      )}

      {/* ── Akış açıklaması — "senkron stok işlemez" bilgisi ───────────── */}
      <div
        style={{
          display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '10px 12px',
          background: 'var(--bg-surface-secondary)', border: '1px solid var(--border-color)',
          borderRadius: 'var(--radius-md, 8px)', fontSize: '12px', color: 'var(--text-muted)',
        }}
      >
        <AlertTriangle size={14} color="var(--warning)" style={{ marginTop: '2px', flexShrink: 0 }} />
        <div>
          <b style={{ color: 'var(--text-main)' }}>Entegratörden çekmek stok ve cariyi değiştirmez.</b>{' '}
          Belgeler yalnızca indirilir ve okunur. {sekme === 'INVOICE'
            ? 'Alış faturası, stok girişi ve tedarikçi borcu SADECE "İçeri Al" ile onayladığınızda oluşur.'
            : 'Stok girişi SADECE "Mal Girişi" ile onayladığınızda oluşur. İrsaliye CARİ BORÇ DOĞURMAZ; borç, satıcının fatura kesmesiyle doğar.'}
        </div>
      </div>

      {/* ── Operasyon durumu süzgeci (renkli sekmeler) ─────────────────── */}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
        {DURUM_SECENEKLERI.map(s => {
          const adet = s.id === 'ALL'
            ? sayaclar.NEW + sayaclar.PENDING_MATCH + sayaclar.READY + sayaclar.INGESTED + sayaclar.ERROR
            : sayaclar[s.id];
          return (
            <button
              key={s.id}
              className={`btn ${durumSuzgeci === s.id ? 'btn-primary' : 'btn-secondary'} btn-sm`}
              onClick={() => suzgecDegistir(setDurumSuzgeci)(s.id)}
            >
              <span>{s.etiket} ({adet})</span>
            </button>
          );
        })}
        {suzgecVarMi && (
          <button className="btn btn-secondary btn-sm" onClick={suzgecleriTemizle}>Süzgeci Temizle</button>
        )}
      </div>

      {/* ── Ayrıntılı süzgeçler ────────────────────────────────────────── */}
      {suzgecAcik && (
        <div style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '8px',
          padding: '12px', background: 'var(--bg-surface-secondary)',
          border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md, 8px)',
        }}>
          <label style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            Başlangıç Tarihi
            <input type="date" className="form-control" value={baslangic}
              onChange={e => suzgecDegistir(setBaslangic)(e.target.value)} />
          </label>
          <label style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            Bitiş Tarihi
            <input type="date" className="form-control" value={bitis}
              onChange={e => suzgecDegistir(setBitis)(e.target.value)} />
          </label>
          <label style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            Tedarikçi VKN / TCKN
            <input type="text" className="form-control" value={vkn} placeholder="1234567890"
              onChange={e => suzgecDegistir(setVkn)(e.target.value)} />
          </label>
          <label style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            {sekme === 'INVOICE' ? 'Fatura No' : 'İrsaliye No'}
            <input type="text" className="form-control" value={belgeNo} placeholder="GIB2026000000001"
              onChange={e => suzgecDegistir(setBelgeNo)(e.target.value)} />
          </label>
          <label style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            ETTN
            <input type="text" className="form-control" value={ettn} placeholder="UUID..."
              onChange={e => suzgecDegistir(setEttn)(e.target.value)} />
          </label>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button className="btn btn-secondary btn-sm" onClick={suzgecleriTemizle}>Temizle</button>
          </div>
        </div>
      )}

      {/* ── Sayaçlar ───────────────────────────────────────────────────── */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <span className="badge badge-warning">{bekleyen} operasyon bekliyor</span>
        <span className="badge badge-secondary">{toplamKayit} kayıt</span>
        {iceriAlinan > 0 && <span className="badge badge-success">{iceriAlinan} içeri alındı</span>}
        {okunamayan > 0 && <span className="badge badge-danger">{okunamayan} hatalı</span>}
      </div>

      {/* ── Tablo ──────────────────────────────────────────────────────── */}
      {sekme === 'INVOICE' ? (
        <DataGrid
          columns={faturaKolonlari}
          data={faturalar}
          loading={yukleniyor}
          pageSize={SAYFA_BOYUTU}
          searchPlaceholder="Fatura no, tedarikçi, VKN veya ETTN ile ara..."
          emptyMessage={suzgecVarMi
            ? 'Bu süzgeçlerle eşleşen belge yok.'
            : "Gelen e-Fatura yok. 'Entegratörden Çek' ile gelen kutunuzu kontrol edin."}
          onRowClick={f => setDetayHedefi({ tur: 'INVOICE', kayit: f })}
        />
      ) : (
        <DataGrid
          columns={irsaliyeKolonlari}
          data={irsaliyeler}
          loading={yukleniyor}
          pageSize={SAYFA_BOYUTU}
          searchPlaceholder="İrsaliye no, tedarikçi, VKN veya ETTN ile ara..."
          emptyMessage={suzgecVarMi
            ? 'Bu süzgeçlerle eşleşen belge yok.'
            : "Gelen e-İrsaliye yok. 'Entegratörden Çek' ile gelen kutunuzu kontrol edin."}
          onRowClick={d => setDetayHedefi({ tur: 'DESPATCH', kayit: d })}
        />
      )}

      {/* ── Sunucu sayfalaması ─────────────────────────────────────────────
          DataGrid kendi içinde sayfalar; sunucudan yalnız BİR sayfa geldiği
          için dıştaki bu denetim gerçek sayfayı seçer. pageSize yukarıda
          SAYFA_BOYUTU'na eşitlendi; aksi hâlde 25 kayıt gelir ama 15'i
          görünür ve "kayıtlar kayboldu" izlenimi doğardı. */}
      {!yukleniyor && toplamKayit > 0 && (
        <div
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            gap: '10px', flexWrap: 'wrap', fontSize: '12px', color: 'var(--text-muted)',
          }}
        >
          <span>
            Sayfa {sayfalama.page} / {sonSayfa} — toplam {toplamKayit} kayıt
          </span>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => setSayfa(s => Math.max(1, s - 1))}
              disabled={sayfa <= 1}
            >
              Önceki
            </button>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => setSayfa(s => Math.min(sonSayfa, s + 1))}
              disabled={sayfa >= sonSayfa}
            >
              Sonraki
            </button>
          </div>
        </div>
      )}

      {/* ── Detay ekranı (Belge / Kalemler / Görsel / XML) ─────────────── */}
      <IncomingDocumentDetail
        isOpen={detayHedefi !== null}
        tur={detayHedefi?.tur || 'INVOICE'}
        kayit={detayHedefi?.kayit || null}
        onClose={() => setDetayHedefi(null)}
      />

      {/* ── Eşleştirme / onay ekranı ───────────────────────────────────── */}
      <IncomingMatchModal
        key={`${user?.id || ''}:${activeTenant?.id || ''}:${planHedefi?.kayit.id || ''}`}
        isOpen={plan !== null || planYukleniyor}
        loading={planYukleniyor}
        tur={planHedefi?.tur || 'INVOICE'}
        plan={plan}
        urunler={urunler}
        cariler={cariler}
        urunSecimi={urunSecimi}
        setUrunSecimi={setUrunSecimi}
        lotSecimi={lotSecimi}
        setLotSecimi={setLotSecimi}
        saticiSecimi={saticiSecimi}
        setSaticiSecimi={setSaticiSecimi}
        yeniSatici={yeniSatici}
        setYeniSatici={setYeniSatici}
        islemde={islemde}
        kur={kur}
        canSplitCash={canAccessModule('kasa') && !!user?.permissionCodes?.some(code => ['*', 'cash.*', 'cash.create'].includes(code))}
        onClose={planKapat}
        onConfirm={onayla}
      />
    </div>
  );
};
