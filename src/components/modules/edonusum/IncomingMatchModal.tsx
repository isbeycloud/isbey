import { formatUnitLabel } from '../../../utils/unitDisplay';
import React, { useMemo, useRef, useState, useEffect } from 'react';
import type { CashRegister, IngestionPlan, Product } from '../../../types';
import { api } from '../../../services/api';
import { Modal } from '../../common/Modal';
import {
  AlertTriangle, CheckCircle2, HelpCircle, ArrowRight, PackagePlus, UserPlus,
  Search, ListChecks, Filter, Keyboard,
} from 'lucide-react';

/**
 * EŞLEŞTİRME / ONAY EKRANI (yarı otomatik)
 * ═══════════════════════════════════════════════════════════════════════════
 * 2026-09-28 eklendi. 2026-09-29: toplu eşleştirme + onay özeti.
 *
 * ⚠️ BU EKRAN HİÇBİR ŞEY YAZMAZ. Plan sunucudan salt-okunur gelir; stok/cari
 * hareketi yalnız `onConfirm` çağrısıyla, sunucuda, transaction içinde oluşur.
 *
 * ⚠️ KESİN OLMAYAN ÖNERİ GİZLENMEZ: VKN eşleşmediyse veya satır "yeni kart
 * gerekli" ise bu AÇIKÇA gösterilir. Sessizce varsayılan bir karta bağlamak,
 * yanlış cariye borç yazmanın en kolay yoludur.
 *
 * ⚠️ "TÜMÜNÜ SEÇ" YALNIZ YÜKSEK GÜVENLİ SATIRLARI KAPSAR: ada göre benzerlik
 * (`SUGGESTION`) toplu seçime DAHİL EDİLMEZ. 100 satırlık bir faturada ada
 * göre eşleşen 3 satırı otomatik bağlamak, yanlış stoğa mal girişi yapmanın
 * en sessiz yoludur; kullanıcı her birini kendi görmelidir.
 */

interface Props {
  isOpen: boolean;
  loading: boolean;
  tur: 'INVOICE' | 'DESPATCH';
  plan: IngestionPlan | null;
  urunler: Product[];
  cariler: { id: string; title: string; code: string }[];
  urunSecimi: Record<string, string>;
  setUrunSecimi: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  /**
   * 2026-12-22 — SERİ / LOT: Onay ekranında satıra göre lot/seri düzeltmeleri.
   * Belgedeki otomatik değerlerin üzerine yazılır; boş bırakılırsa belgedeki değer kullanılır.
   */
  lotSecimi?: Record<string, { lotNo?: string; serialNumbers?: string; expiryDate?: string; productionDate?: string }>;
  setLotSecimi?: React.Dispatch<React.SetStateAction<Record<string, { lotNo?: string; serialNumbers?: string; expiryDate?: string; productionDate?: string }>>>;
  saticiSecimi: string;
  setSaticiSecimi: (id: string) => void;
  yeniSatici: boolean;
  setYeniSatici: (v: boolean) => void;
  islemde: boolean;
  /**
   * 2026-10-03 — Döviz kuru durumu. Yalnız TRY dışı faturalarda doludur.
   * `rate:null` → kur YOK; onay düğmesi kapalı kalır (varsayılan kur yasak).
   */
  kur?: {
    yukleniyor: boolean;
    rate: number | null;
    currency?: string;
    rateDate?: string;
    source?: string;
    payableInTry?: number;
    cashRegister?: { id: string; name: string; code: string; currency: string; exists: boolean };
    hata?: string;
  };
  onClose: () => void;
  canSplitCash?: boolean;
  onConfirm: (payments?: { cashRegisterId: string; amount: number }[]) => void;
}

/** Eşleşme yöntemini kullanıcı diline çevirir. */
const ESLEME_ETIKETI: Record<string, string> = {
  SAVED_MAPPING: 'Daha önce eşleştirdiğiniz kalem (tedarikçiye özel)',
  SELLER_CODE: 'Satıcı ürün kodu eşleşti',
  BARCODE: 'Barkod eşleşti',
  BUYER_CODE: 'Alıcı ürün kodu eşleşti',
  MANUFACTURER_CODE: 'Üretici ürün kodu eşleşti',
  NAME: 'Ürün adı benzerliği (doğrulayın)',
};

/** Kısa rozet metni — asıl açıklama `title` içindedir. */
const ESLEME_ROZETI: Record<string, string> = {
  SAVED_MAPPING: 'Öğrenildi',
  SELLER_CODE: 'Satıcı kodu',
  BARCODE: 'Barkod',
  BUYER_CODE: 'Alıcı kodu',
  MANUFACTURER_CODE: 'Üretici kodu',
  NAME: 'Ada göre (zayıf)',
};

const tutar = (n: number | undefined) =>
  n === undefined || n === null ? '—' : n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₺';

const miktar = (n: number) =>
  (Math.round(n * 10000) / 10000).toLocaleString('tr-TR', { maximumFractionDigits: 4 });

export const IncomingMatchModal: React.FC<Props> = ({
  isOpen, loading, tur, plan, urunler, cariler,
  urunSecimi, setUrunSecimi, lotSecimi, setLotSecimi, saticiSecimi, setSaticiSecimi,
  yeniSatici, setYeniSatici, islemde, kur, canSplitCash, onClose, onConfirm,
}) => {
  const irsaliyeMi = tur === 'DESPATCH';

  /**
   * Döviz bloğu gösterilsin mi? Yalnız TRY dışı FATURADA (irsaliyede cari
   * borç oluşmaz; kur sorunu yoktur) ve plan döviz bilgisi taşıyorsa.
   */
  const doviz = plan?.currencyConversion;
  const dovizMi = !irsaliyeMi && !!doviz?.isForeign;

  /**
   * ⚠️ KUR YOKSA İÇERİ ALINAMAZ. Sunucu da aynı kapıyı kurar; buradaki
   * kapanış kullanıcıya NEDEN tıklayamadığını gösteren kolaylıktır, güvence
   * sunucudadır. Varsayılan kur (1.0) kullanmak 1 USD = 1 TL yazmak olurdu.
   */
  const kurYok = dovizMi && (!kur || (!kur.yukleniyor && !kur.rate));
  const [split, setSplit] = useState(false);
  const [cash, setCash] = useState<CashRegister[]>([]);
  const [cashError, setCashError] = useState('');
  const [cashLoading, setCashLoading] = useState(false);
  const [allocations, setAllocations] = useState([{ cashRegisterId: '', amount: '' }, { cashRegisterId: '', amount: '' }]);
  const cashCurrency = (value: string) => ({ TL: 'TRY', '₺': 'TRY', '$': 'USD', '€': 'EUR', '£': 'GBP' } as Record<string, string>)[value] || value;
  const eligibleCash = cash.filter(c => c.active !== false && ['TRY', doviz?.documentCurrency].includes(cashCurrency(c.currency)));
  const payments = allocations.map(row => ({ cashRegisterId: row.cashRegisterId, amount: Number(row.amount) }));
  const totalPaid = payments.reduce((total, row) => {
    const account = eligibleCash.find(c => c.id === row.cashRegisterId);
    return total + Math.round(row.amount * (account && cashCurrency(account.currency) !== 'TRY' ? kur?.rate || 0 : 1) * 100);
  }, 0) / 100;
  const splitValid = canSplitCash && dovizMi && !cashLoading && !cashError && payments[0].cashRegisterId !== payments[1].cashRegisterId &&
    payments.every((row, i) => eligibleCash.some(c => c.id === row.cashRegisterId) && /^\d+(?:\.\d{1,2})?$/.test(allocations[i].amount) && Number.isFinite(row.amount) && row.amount > 0) &&
    Number.isFinite(totalPaid) && totalPaid <= Math.round((doviz?.documentPayable || 0) * (kur?.rate || 0) * 100) / 100;

  useEffect(() => {
    if (!isOpen) { setSplit(false); setAllocations([{ cashRegisterId: '', amount: '' }, { cashRegisterId: '', amount: '' }]); }
  }, [isOpen]);
  useEffect(() => {
    if (!split || !isOpen || !canSplitCash) return;
    let cancelled = false;
    setCashLoading(true); setCashError(''); setCash([]);
    api.getCashRegisters().then(result => { if (!cancelled) setCash(result.cashRegisters); })
      .catch(() => { if (!cancelled) setCashError('Kasalar yüklenemedi. Seçeneği kapatıp yeniden açın.'); })
      .finally(() => { if (!cancelled) setCashLoading(false); });
    return () => { cancelled = true; };
  }, [split, isOpen, canSplitCash]);

  /** Toplu eşleştirme yardımcıları (100 satırlık fatura için). */
  const [yalnizEksik, setYalnizEksik] = useState(false);
  const [urunArama, setUrunArama] = useState('');
  const aramaRef = useRef<HTMLInputElement>(null);

  /** 2026-12-22: SERİ / LOT düzeltmesi — satır bazında günceller. */
  const updateLotField = (lineNo: string, field: 'lotNo' | 'serialNumbers' | 'expiryDate' | 'productionDate', value: string) => {
    setLotSecimi?.(prev => ({ ...prev, [lineNo]: { ...prev[lineNo], [field]: value } }));
  };

  // Modal her açıldığında yerel görünüm durumu sıfırlanır: önceki belgede
  // açtığınız "yalnız eşleşmeyenler" süzgeci yeni belgeye taşınırsa kullanıcı
  // satırların kaybolduğunu sanır.
  useEffect(() => {
    if (isOpen) { setYalnizEksik(false); setUrunArama(''); }
  }, [isOpen]);

  /**
   * Klavye kısayolu: `/` ürün aramaya odaklanır, `Escape` aramayı temizler.
   * 100 satırlık bir faturada fareyle gezinmek yerine arama ile kart bulmak
   * belirgin biçimde hızlıdır.
   */
  useEffect(() => {
    if (!isOpen) return;
    const h = (e: KeyboardEvent) => {
      const hedef = e.target as HTMLElement | null;
      const yaziliyor = hedef && ['INPUT', 'SELECT', 'TEXTAREA'].includes(hedef.tagName);
      if (e.key === '/' && !yaziliyor) { e.preventDefault(); aramaRef.current?.focus(); }
      if (e.key === 'Escape' && hedef === aramaRef.current) { setUrunArama(''); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [isOpen]);

  const baslik = irsaliyeMi ? 'Gelen e-İrsaliye — Mal Girişi Onayı' : 'Gelen e-Fatura — Alış Faturası Onayı';

  /** Arama terimine göre kart listesi. Boş terimde tümü döner. */
  const suzulmusUrunler = useMemo(() => {
    const q = urunArama.trim().toLocaleLowerCase('tr-TR');
    if (!q) return urunler;
    return urunler.filter(
      p =>
        (p.code || '').toLocaleLowerCase('tr-TR').includes(q) ||
        (p.name || '').toLocaleLowerCase('tr-TR').includes(q)
    );
  }, [urunler, urunArama]);

  /** Seçili kart, arama süzgecinde olmasa bile açılır listede KALMALIDIR. */
  const kartIdleri = useMemo(() => new Set(suzulmusUrunler.map(p => p.id)), [suzulmusUrunler]);
  const kartHaritasi = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of urunler) m.set(p.id, p);
    return m;
  }, [urunler]);

  /**
   * Sunucunun sayaçları. Arayüz kendi sayımını YAPMAZ — iki yerin ayrışması
   * "42/47 eşleşti" derken 3 satırın "kart yok" demesine yol açardı.
   */
  const ozet = plan?.matchSummary;
  const toplamSatir = ozet?.total ?? plan?.lines.length ?? 0;
  const eslesen = ozet?.matched ?? 0;
  const yuksek = ozet?.highConfidence ?? 0;
  const bekleyenEslesme = ozet?.pending ?? Math.max(0, toplamSatir - eslesen);

  /** Toplu seçim: yalnız YÜKSEK güvenli ve HENÜZ seçilmemiş satırlar. */
  const yuksekGuvenliSec = () => {
    if (!plan) return;
    setUrunSecimi(prev => {
      const yeni = { ...prev };
      for (const l of plan.lines) {
        if (l.confidence === 'HIGH' && l.product && !yeni[l.line.lineNo]) {
          yeni[l.line.lineNo] = l.product.id;
        }
      }
      return yeni;
    });
  };

  /** Seçimi tamamen temizler — her satır "yeni kart aç" durumuna döner. */
  const secimiTemizle = () => setUrunSecimi({});

  /** Görünür satırlar: "yalnız eşleşmeyenler" süzgeci. */
  const gorunurSatirlar = useMemo(() => {
    if (!plan) return [];
    if (!yalnizEksik) return plan.lines;
    return plan.lines.filter(l => !urunSecimi[l.line.lineNo]);
  }, [plan, yalnizEksik, urunSecimi]);

  /** Girilen karara göre stok girişi yapılacak toplam miktar (özet için). */
  const stokMiktari = useMemo(() => {
    if (!plan) return 0;
    return plan.lines.reduce((s, l) => s + (l.line.quantity || 0), 0);
  }, [plan]);

  /**
   * Kaç satır için YENİ kart açılacak? (Kullanıcı bir kart seçmediyse satır
   * belgedeki bilgilerle yeni kart olarak açılır — bu bilinçli bir sonuçtur ama
   * kaç satırı kapsadığı SESSİZ kalmamalıdır.)
   */
  const yeniKartSayisi = plan
    ? plan.lines.filter(l => !urunSecimi[l.line.lineNo]).length
    : 0;

  const iceriAlinacakTutar = plan?.totals.computedPayableTotal ?? plan?.totals.computedGrandTotal;

  const footer = plan ? (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center', width: '100%' }}>
      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
        {eslesen} / {toplamSatir} eşleşti
        {bekleyenEslesme > 0 ? ` — ${bekleyenEslesme} eşleşme bekliyor` : ''}
      </div>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button className="btn btn-secondary" onClick={onClose} disabled={islemde}>
          Vazgeç
        </button>
        <button
          className="btn btn-primary"
          onClick={() => onConfirm(split ? payments : undefined)}
          disabled={islemde || !!plan.blockedReason || kurYok || !!kur?.yukleniyor || (split && !splitValid)}
          title={
            plan.blockedReason
              ? `İçeri aktarılamaz: ${plan.blockedReason}`
              : kurYok
              ? 'Dövizli belge: TCMB kuru alınamadan içeri alınamaz.'
              : kur?.yukleniyor
              ? 'TCMB kuru sorgulanıyor...'
              : undefined
          }
        >
          {islemde
            ? 'İşleniyor...'
            : kur?.yukleniyor
            ? 'Kur sorgulanıyor...'
            : irsaliyeMi ? 'STOK GİRİŞİNİ ONAYLA' : 'ALIŞ FATURASI OLARAK İÇERİ AL'}
        </button>
      </div>
    </div>
  ) : undefined;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={baslik} size="full" footer={footer}>
      {loading || !plan ? (
        <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
          Belge içeriği çözümleniyor...
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* ── Engelliyse: neden içeri alınamıyor ─────────────────────── */}
          {dovizMi && canSplitCash && !plan.blockedReason && <fieldset className="card-panel" style={{ padding: 12 }} disabled={islemde}>
            <legend>Ödeme</legend>
            <label><input type="checkbox" checked={split} onChange={e => setSplit(e.target.checked)} /> İki kasadan ödeme kaydet</label>
            {split && <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
              <p style={{ margin: 0 }}>Bugün yapılan ödemeleri her kasanın kendi para biriminde girin. Ödenmeyen tutar cari borç olarak kalır.</p>
              {cashLoading && <p role="status">Kasalar yükleniyor…</p>}
              {cashError && <p role="alert">{cashError}</p>}
              {!cashLoading && !cashError && eligibleCash.length < 2 && <p role="status">İki aktif TL veya {doviz?.documentCurrency} kasası gerekir.</p>}
              {allocations.map((row, i) => <div key={i} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <label>{i + 1}. kasa<select className="form-input" value={row.cashRegisterId} onChange={e => setAllocations(old => old.map((item, j) => j === i ? { cashRegisterId: e.target.value, amount: '' } : item))}>
                  <option value="">Kasa seçin</option>{eligibleCash.filter(c => c.id !== allocations[1 - i].cashRegisterId).map(c => <option key={c.id} value={c.id}>{c.name} ({cashCurrency(c.currency)})</option>)}
                </select></label>
                <label>{i + 1}. ödeme tutarı<input className="form-input" type="number" min="0.01" step="0.01" inputMode="decimal" value={row.amount} onChange={e => setAllocations(old => old.map((item, j) => j === i ? { ...item, amount: e.target.value } : item))} /></label>
              </div>)}
              <strong>Ödemelerin TL karşılığı: {tutar(Number.isFinite(totalPaid) ? totalPaid : undefined)}</strong>
              {totalPaid > Math.round((doviz?.documentPayable || 0) * (kur?.rate || 0) * 100) / 100 && <p role="alert">Ödeme toplamı fatura tutarını aşamaz.</p>}
            </div>}
          </fieldset>}
          {plan.blockedReason && (
            <div style={{
              display: 'flex', gap: '8px', alignItems: 'flex-start', padding: '10px 12px',
              background: 'var(--danger-bg, rgba(220,38,38,0.08))',
              border: '1px solid var(--danger)', borderRadius: 'var(--radius-md, 8px)',
              fontSize: '13px', color: 'var(--danger)',
            }}>
              <AlertTriangle size={16} style={{ marginTop: '1px', flexShrink: 0 }} />
              <div>
                <b>Bu belge içeri aktarılamaz.</b>
                <div style={{ marginTop: '2px' }}>{plan.blockedReason}</div>
              </div>
            </div>
          )}

          {/* ── DÖVİZ DÖNÜŞÜMÜ (2026-10-03) ─────────────────────────────── */}
          {dovizMi && doviz && (
            <div style={{
              padding: '12px', background: 'var(--info-bg)',
              border: '1px solid var(--primary)', borderRadius: 'var(--radius-md, 8px)',
              fontSize: '13px',
            }}>
              <b style={{ color: 'var(--primary)' }}>
                Bu belge {doviz.documentCurrency} para biriminde düzenlenmiş
              </b>
              <div style={{ marginTop: '6px', color: 'var(--text-main)' }}>
                Alış faturası TL olarak kaydedilir. Belgedeki{' '}
                <b>{tutar(doviz.documentPayable).replace('₺', doviz.documentCurrency)}</b> tutar,
                aşağıdaki TCMB kuruyla TL'ye çevrilerek yazılacak.
              </div>

              {kur?.yukleniyor && (
                <div style={{ marginTop: '8px', color: 'var(--text-muted)' }}>
                  TCMB kuru sorgulanıyor...
                </div>
              )}

              {!kur?.yukleniyor && kur?.rate && (
                <div style={{
                  marginTop: '10px', display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px',
                }}>
                  <div>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                      Kur ({kur.rateDate || 'güncel'}{kur.source ? ` · ${kur.source}` : ' · TCMB'})
                    </div>
                    <div style={{ fontWeight: 700 }}>
                      1 {kur.currency || doviz.documentCurrency} = {kur.rate.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} ₺
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                      Faturaya yazılacak TL tutarı
                    </div>
                    <div style={{ fontWeight: 700, color: 'var(--primary)' }}>
                      {tutar(kur.payableInTry ?? doviz.documentPayable * kur.rate)}
                    </div>
                  </div>
                </div>
              )}

              {!kur?.yukleniyor && !kur?.rate && (
                <div style={{
                  marginTop: '8px', padding: '8px 10px',
                  background: 'var(--danger-bg, rgba(220,38,38,0.08))',
                  border: '1px solid var(--danger)', borderRadius: '6px',
                  color: 'var(--danger)',
                }}>
                  <b>TCMB kuru alınamadı; bu belge şu an içeri alınamaz.</b>
                  <div style={{ marginTop: '2px' }}>
                    {kur?.hata || 'Kur olmadan içeri alınırsa döviz tutarı TL gibi yazılır ve tedarikçi borcu yanlış oluşur.'}
                  </div>
                  <div style={{ marginTop: '2px', color: 'var(--text-muted)' }}>
                    Kur hizmeti düzelince onay ekranını yeniden açın.
                  </div>
                </div>
              )}

              {!split && doviz.cashRegister && (
                <div style={{ marginTop: '10px', paddingTop: '8px', borderTop: '1px solid var(--border-color)' }}>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                    Hedef döviz kasası
                  </div>
                  <div style={{ fontWeight: 600 }}>
                    {doviz.cashRegister.name} ({doviz.cashRegister.code})
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    {doviz.cashRegister.exists
                      ? `Bu ${doviz.documentCurrency} kasası faturaya bağlanır; ödeme hareketi oluşmaz.`
                      : `Bu para biriminde kasa henüz yok; içeri alırken "${doviz.cashRegister.name}" kasası otomatik açılacak.`}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── Belge künyesi ──────────────────────────────────────────── */}
          <div style={{
            display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px',
            padding: '12px', background: 'var(--bg-surface-secondary)',
            border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md, 8px)',
          }}>
            {[
              { etiket: irsaliyeMi ? 'İrsaliye No' : 'Fatura No', deger: plan.document.documentNo || '—' },
              { etiket: 'Belge Tarihi', deger: plan.document.issueDate || '—' },
              { etiket: 'ETTN', deger: plan.document.uuid || '—', kucuk: true },
              { etiket: 'Tedarikçi', deger: plan.document.supplier.title || '—' },
              { etiket: 'VKN', deger: plan.document.supplier.taxNumber || '—' },
              { etiket: 'Para Birimi', deger: plan.document.currency || 'TRY' },
            ].map(k => (
              <div key={k.etiket}>
                <div style={{ fontSize: '10px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                  {k.etiket}
                </div>
                <div style={{ fontSize: k.kucuk ? '11px' : '13px', fontWeight: 600, wordBreak: 'break-all' }}>
                  {k.deger}
                </div>
              </div>
            ))}
          </div>

          {/* ── Belgenin kendi uyarıları — SESSİZ KALMAZ ───────────────── */}
          {plan.document.warnings.length > 0 && (
            <div style={{
              padding: '10px 12px', background: 'var(--warning-bg)',
              border: '1px solid var(--warning)', borderRadius: 'var(--radius-md, 8px)', fontSize: '12px',
            }}>
              <b style={{ color: 'var(--warning)' }}>Belge uyarıları</b>
              <ul style={{ margin: '6px 0 0 16px', padding: 0, color: 'var(--text-main)' }}>
                {plan.document.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}

          {/* ── Tedarikçi eşleştirmesi ─────────────────────────────────── */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
              <h4 style={{ margin: 0, fontSize: '13px' }}>Tedarikçi Eşleştirmesi</h4>
              {plan.party.exact ? (
                <span className="badge badge-success" style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                  <CheckCircle2 size={11} /> VKN ile kesin eşleşti
                </span>
              ) : (
                <span className="badge badge-warning" style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                  <HelpCircle size={11} /> Doğrulanmalı
                </span>
              )}
            </div>

            {/* Önerinin NEDENİ — kullanıcı belirsizliği görebilsin. */}
            {plan.party.reason && (
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '8px' }}>
                {plan.party.reason}
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <select
                className="form-input"
                style={{ maxWidth: '380px' }}
                value={yeniSatici ? '' : saticiSecimi}
                disabled={yeniSatici}
                onChange={e => setSaticiSecimi(e.target.value)}
              >
                <option value="">— Mevcut cari seçin —</option>
                {cariler.map(c => (
                  <option key={c.id} value={c.id}>{c.code} · {c.title}</option>
                ))}
              </select>

              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={yeniSatici}
                  onChange={e => setYeniSatici(e.target.checked)}
                />
                <UserPlus size={13} />
                <span>Belgedeki bilgilerle yeni tedarikçi kartı aç</span>
              </label>
            </div>

            {/* İrsaliyede cari seçimi yalnız KAYIT amaçlıdır — borç yazılmaz. */}
            {irsaliyeMi && (
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '6px' }}>
                İrsaliyede tedarikçi seçimi yalnız stok hareketinin kaynağını belgeler; <b>cari borç yazılmaz</b>.
              </div>
            )}
          </div>

          {/* ── Kalem eşleştirmesi ─────────────────────────────────────── */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '6px' }}>
              <h4 style={{ margin: 0, fontSize: '13px' }}>
                Kalem Eşleştirmesi ({toplamSatir} satır)
              </h4>

              {/* ── Toplu eşleştirme araçları ────────────────────────────── */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span className="badge badge-secondary">
                  {eslesen} / {toplamSatir} eşleşti
                </span>
                {bekleyenEslesme > 0 && (
                  <span className="badge badge-warning">{bekleyenEslesme} eşleşme bekliyor</span>
                )}
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={yuksekGuvenliSec}
                  disabled={yuksek === 0}
                  title="Yalnız barkod/kod ile KESİN eşleşen satırlar seçilir; ada göre öneriler hariçtir."
                >
                  <ListChecks size={13} />
                  <span>Yüksek Güvenli {yuksek} Satırı Seç</span>
                </button>
                <button className="btn btn-secondary btn-sm" onClick={secimiTemizle}>
                  Seçimi Temizle
                </button>
                <button
                  className={`btn ${yalnizEksik ? 'btn-primary' : 'btn-secondary'} btn-sm`}
                  onClick={() => setYalnizEksik(v => !v)}
                >
                  <Filter size={13} />
                  <span>Yalnız Eşleşmeyenler</span>
                </button>
              </div>
            </div>

            {/* Hızlı ürün arama — 100 satırlık faturada kart bulmanın en hızlı yolu. */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center', flex: 1, maxWidth: '380px' }}>
                <Search size={14} style={{ position: 'absolute', left: '9px', color: 'var(--text-muted)' }} />
                <input
                  ref={aramaRef}
                  type="text"
                  className="form-input"
                  style={{ paddingLeft: '30px' }}
                  placeholder="Kart ara (kod veya ad) — tüm satır listelerini süzer"
                  value={urunArama}
                  onChange={e => setUrunArama(e.target.value)}
                />
              </div>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <Keyboard size={12} /> <b>/</b> ile aramaya atla
              </span>
            </div>

            {gorunurSatirlar.length === 0 ? (
              <div style={{
                padding: '18px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '12px',
                border: '1px dashed var(--border-color)', borderRadius: 'var(--radius-md, 8px)',
              }}>
                Eşleşmeyen satır kalmadı — tüm kalemler bir karta bağlı.
              </div>
            ) : (
              <div style={{ overflowX: 'auto', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md, 8px)', maxHeight: '460px', overflowY: 'auto' }}>
                <table className="data-table" style={{ width: '100%', fontSize: '12px' }}>
                  <thead>
                    <tr>
                      <th style={{ width: '40px' }}>#</th>
                      <th>Belgedeki Kalem</th>
                      <th style={{ width: '90px' }}>Miktar</th>
                      <th style={{ width: '70px' }}>Birim</th>
                      {/* Fiyat/KDV kolonları irsaliyede gösterilmez: belgede YOKTUR. */}
                      {!irsaliyeMi && <th style={{ width: '100px' }}>Birim Fiyat</th>}
                      {!irsaliyeMi && <th style={{ width: '70px' }}>KDV</th>}
                      <th style={{ width: '120px' }}>Eşleşme</th>
                      <th style={{ minWidth: '240px' }}>Stok Kartı</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gorunurSatirlar.map(l => {
                      const secilen = urunSecimi[l.line.lineNo] || '';
                      // Arama süzgeci seçili kartı GİZLEMEMELİ: kullanıcı aradığı
                      // kartı bulup seçtikten sonra arama kutusunu temizlemeyi
                      // unutursa seçiminin kaybolduğunu sanır.
                      const secilenKart = secilen ? kartHaritasi.get(secilen) : undefined;
                      const ekle = secilen && !kartIdleri.has(secilen) && secilenKart;
                      // 2026-12-22: Belgedeki lot/seri bilgisi + kullanıcı düzeltmesi.
                      const ls = lotSecimi?.[l.line.lineNo] || {};
                      const belgeLot = (l.line.lotNumbers || []).join(', ');
                      const belgeSeri = (l.line.serialNumbers || []).join(', ');
                      const takipli = !!secilenKart && (secilenKart.trackSerial === true || secilenKart.trackLot === true);
                      return (
                        <tr key={l.line.lineNo}>
                          <td>{l.line.lineNo}</td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{l.line.name || '—'}</div>
                            <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                              {l.line.sellerProductCode ? `Kod: ${l.line.sellerProductCode}` : 'Kod yok'}
                              {l.line.barcode ? ` · Barkod: ${l.line.barcode}` : ''}
                            </div>
                            {/* Belgedeki lot/seri bilgisi — varsa görünür. */}
                            {(belgeLot || belgeSeri || l.line.expiryDate || l.line.productionDate) && (
                              <div style={{ fontSize: '10px', color: 'var(--primary)', marginTop: '4px', lineHeight: 1.35 }}>
                                {belgeLot && <div><b>Lot:</b> {belgeLot}</div>}
                                {belgeSeri && <div><b>Seri:</b> {belgeSeri}</div>}
                                {l.line.expiryDate && <div><b>SKT:</b> {l.line.expiryDate}</div>}
                                {l.line.productionDate && <div><b>Üretim:</b> {l.line.productionDate}</div>}
                              </div>
                            )}
                          </td>
                          <td style={{ textAlign: 'right' }}>{l.line.quantity}</td>
                          <td>{formatUnitLabel(l.line.unitCode || l.line.unitName, "—")}</td>
                          {!irsaliyeMi && <td style={{ textAlign: 'right' }}>{tutar(l.line.unitPrice)}</td>}
                          {!irsaliyeMi && <td style={{ textAlign: 'right' }}>%{l.line.vatRate}</td>}
                          <td>
                            {secilen ? (
                              <span
                                className={`badge ${l.matchedBy === 'NAME' ? 'badge-warning' : 'badge-success'}`}
                                style={{ fontSize: '10px' }}
                                title={ESLEME_ETIKETI[l.matchedBy || ''] || 'Kullanıcı seçimi'}
                              >
                                {l.matchedBy ? (ESLEME_ROZETI[l.matchedBy] || 'Eşleşti') : 'Seçildi'}
                              </span>
                            ) : (
                              <span className="badge badge-danger" style={{ fontSize: '10px' }}>Kart yok</span>
                            )}
                          </td>
                          <td>
                            <select
                              className="form-input"
                              value={secilen}
                              onChange={e => setUrunSecimi(prev => ({ ...prev, [l.line.lineNo]: e.target.value }))}
                            >
                              <option value="">— Yeni stok kartı aç —</option>
                              {ekle && secilenKart && (
                                <option value={secilenKart.id}>{secilenKart.code} · {secilenKart.name}</option>
                              )}
                              {suzulmusUrunler.map(p => (
                                <option key={p.id} value={p.id}>{p.code} · {p.name}</option>
                              ))}
                            </select>
                            {!secilen && (
                              <div style={{ fontSize: '10px', color: 'var(--warning)', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                <PackagePlus size={11} />
                                <span>
                                  Bu satır için yeni kart açılacak
                                  {l.line.sellerProductCode ? `: ${l.line.sellerProductCode}` : ''}
                                </span>
                              </div>
                            )}
                            {l.matchedBy === 'NAME' && secilen && (
                              <div style={{ fontSize: '10px', color: 'var(--warning)', marginTop: '3px' }}>
                                Ada göre önerildi — farklı ürünse değiştirin.
                              </div>
                            )}
                            {l.matchedBy === 'SAVED_MAPPING' && secilen && (
                              <div style={{ fontSize: '10px', color: 'var(--text-muted)', marginTop: '3px' }}>
                                Bu tedarikçinin bu kalemini daha önce bağlamıştınız.
                              </div>
                            )}
                            {/* 2026-12-22: SERİ / LOT — takip bayraklı üründe alanları
                                belgeden doldurur, kullanıcı düzeltebilir (boş bırakılırsa
                                belgedeki değer veya doğrulama hatası geçerlidir). */}
                            {(takipli || belgeLot || belgeSeri) && setLotSecimi && (
                              <div style={{ marginTop: '6px', padding: '6px', borderRadius: '6px', background: 'var(--bg-surface-secondary)', border: '1px solid var(--border-color)', display: 'grid', gap: '4px' }}>
                                {takipli && (
                                  <div style={{ fontSize: '10px', color: 'var(--warning)', fontWeight: 600 }}>
                                    Bu stok kartı {secilenKart?.trackSerial ? 'seri' : ''}{secilenKart?.trackSerial && secilenKart?.trackLot ? ' + ' : ''}{secilenKart?.trackLot ? 'lot' : ''} takipli — bilgiler belgeden alınır, gerekirse düzeltin.
                                  </div>
                                )}
                                <input
                                  type="text"
                                  className="form-input"
                                  style={{ padding: '4px 6px', fontSize: '11px' }}
                                  placeholder={belgeLot ? `Lot: ${belgeLot}` : 'Lot No (belgede yoksa girin)'}
                                  aria-label={`Satır ${l.line.lineNo} lot numarası`}
                                  value={ls.lotNo ?? ''}
                                  onChange={e => updateLotField(l.line.lineNo, 'lotNo', e.target.value)}
                                />
                                <input
                                  type="text"
                                  className="form-input"
                                  style={{ padding: '4px 6px', fontSize: '11px' }}
                                  placeholder={belgeSeri ? `Seri: ${belgeSeri}` : 'Seri Numaraları (virgülle)'}
                                  aria-label={`Satır ${l.line.lineNo} seri numaraları`}
                                  value={ls.serialNumbers ?? ''}
                                  onChange={e => updateLotField(l.line.lineNo, 'serialNumbers', e.target.value)}
                                />
                                <div style={{ display: 'flex', gap: '4px' }}>
                                  <input
                                    type="text"
                                    className="form-input"
                                    style={{ padding: '4px 6px', fontSize: '11px', flex: 1 }}
                                    placeholder={`SKT${l.line.expiryDate ? ` (${l.line.expiryDate})` : ''}`}
                                    aria-label={`Satır ${l.line.lineNo} son kullanma tarihi`}
                                    value={ls.expiryDate ?? ''}
                                    onChange={e => updateLotField(l.line.lineNo, 'expiryDate', e.target.value)}
                                  />
                                  <input
                                    type="text"
                                    className="form-input"
                                    style={{ padding: '4px 6px', fontSize: '11px', flex: 1 }}
                                    placeholder={`Üretim${l.line.productionDate ? ` (${l.line.productionDate})` : ''}`}
                                    aria-label={`Satır ${l.line.lineNo} üretim tarihi`}
                                    value={ls.productionDate ?? ''}
                                    onChange={e => updateLotField(l.line.lineNo, 'productionDate', e.target.value)}
                                  />
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {yalnizEksik && (
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '6px' }}>
                {gorunurSatirlar.length} eşleşmeyen satır gösteriliyor; {toplamSatir - gorunurSatirlar.length} satır
                zaten bağlı. Süzgeci kapatmak için "Yalnız Eşleşmeyenler" düğmesine basın.
              </div>
            )}
          </div>

          {/* ── Toplamlar ──────────────────────────────────────────────── */}
          {irsaliyeMi ? (
            <div style={{
              padding: '10px 12px', background: 'var(--bg-surface-secondary)',
              border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md, 8px)', fontSize: '12px',
            }}>
              <b>Bu belgede tutar yoktur.</b>{' '}
              e-İrsaliye bir sevk belgesidir; birim fiyat ve KDV içermez. Stok girişi
              fiyatsız yapılır, maliyet satıcının faturasıyla oluşur.
            </div>
          ) : (
            <div style={{
              display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px',
              padding: '12px', background: 'var(--bg-surface-secondary)',
              border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md, 8px)', fontSize: '12px',
            }}>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '10px' }}>KDV HARİÇ (hesaplanan)</div>
                <div style={{ fontWeight: 700 }}>{tutar(plan.totals.computedSubTotal)}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '10px' }}>KDV (hesaplanan)</div>
                <div style={{ fontWeight: 700 }}>{tutar(plan.totals.computedVatTotal)}</div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)', fontSize: '10px' }}>GENEL TOPLAM (hesaplanan)</div>
                <div style={{ fontWeight: 700, color: 'var(--primary)' }}>{tutar(plan.totals.computedGrandTotal)}</div>
              </div>
              {plan.totals.declaredPayable !== undefined && (
                <div>
                  <div style={{ color: 'var(--text-muted)', fontSize: '10px' }}>BELGENİN BİLDİRDİĞİ</div>
                  <div style={{ fontWeight: 700 }}>{tutar(plan.totals.declaredPayable)}</div>
                </div>
              )}
            </div>
          )}

          {/* ── ONAY ÖZETİ — düğmeye basmadan ÖNCE ne olacağı ──────────────
              ⚠️ Bu blok SÖZLEŞMEDİR: kullanıcı düğmeye basmadan önce hangi
              cariye, hangi tutarın, kaç satır için yazılacağını görmelidir.
              100 satırlık bir faturada "içeri al"a basıp sonucu görmek, geri
              alınamayan bir stok/cari hareketi demektir. */}
          <div style={{
            display: 'flex', gap: '8px', alignItems: 'flex-start', padding: '10px 12px',
            background: 'var(--success-bg)', border: '1px solid var(--success)',
            borderRadius: 'var(--radius-md, 8px)', fontSize: '12px',
          }}>
            <ArrowRight size={15} color="var(--success)" style={{ marginTop: '2px', flexShrink: 0 }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' }}>
              <b>Onayladığınızda ne olacak:</b>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px' }}>
                <div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>TEDARİKÇİ</div>
                  <div style={{ fontWeight: 600 }}>
                    {yeniSatici
                      ? `YENİ KART: ${plan.document.supplier.title || '—'}`
                      : (saticiSecimi
                          ? (cariler.find(c => c.id === saticiSecimi)?.title || '—')
                          : 'SEÇİLMEDİ')}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>BELGE</div>
                  <div style={{ fontWeight: 600 }}>
                    {plan.document.documentNo || '—'} · {plan.document.issueDate || '—'}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>KALEM / EŞLEŞEN</div>
                  <div style={{ fontWeight: 600 }}>{toplamSatir} satır · {eslesen} eşleşmiş</div>
                </div>
                <div>
                  <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>STOK GİRİŞİ</div>
                  <div style={{ fontWeight: 600 }}>{toplamSatir} kalem · toplam {miktar(stokMiktari)} adet</div>
                </div>
                {!irsaliyeMi && (
                  <>
                    <div>
                      <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                        {dovizMi && doviz
                          ? `BELGE TUTARI (${doviz.documentCurrency})`
                          : 'BELGE TUTARI'}
                      </div>
                      <div style={{ fontWeight: 600 }}>
                        {dovizMi && doviz
                          ? `${doviz.documentPayable.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${doviz.documentCurrency}`
                          : tutar(iceriAlinacakTutar)}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>CARİ BORÇ (TL)</div>
                      {/*
                        ⚠️ Dövizli belgede cari borç TL'dir ve KUR GEREKTİRİR.
                        Kur yoksa "hesaplanacak" yazılır — tutarın yazılmış gibi
                        gösterilmesi, kullanıcıya olmayan bir sonucu vaat ederdi.
                      */}
                      {dovizMi ? (
                        kur?.rate ? (
                          <div style={{ fontWeight: 700, color: 'var(--primary)' }}>
                            {tutar(kur.payableInTry ?? doviz!.documentPayable * kur.rate)}
                          </div>
                        ) : (
                          <div style={{ fontWeight: 700, color: 'var(--warning)' }}>
                            {kur?.yukleniyor ? 'Kur bekleniyor…' : 'HESAPLANAMADI (kur yok)'}
                          </div>
                        )
                      ) : (
                        <div style={{ fontWeight: 700, color: 'var(--primary)' }}>{tutar(iceriAlinacakTutar)}</div>
                      )}
                    </div>
                  </>
                )}
                {irsaliyeMi && (
                  <div>
                    <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>CARİ BORÇ</div>
                    <div style={{ fontWeight: 700 }}>OLUŞMAZ</div>
                  </div>
                )}
              </div>

              <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                {irsaliyeMi
                  ? 'İrsaliye onayı yalnız stok girişi yapar; borç, satıcının keseceği faturayla doğar.'
                  : 'Bu işlem tek bir veritabanı işlemi içinde yapılır: herhangi bir adım başarısız olursa HİÇBİR kayıt oluşmaz.'}
              </div>

              {/* Kararsız satır varsa uyarı — "yeni kart aç" bilinçli bir karardır
                  ama kaç satırın yeni kart açacağı sessiz kalmamalıdır. */}
              {yeniKartSayisi > 0 && (
                <div style={{ fontSize: '11px', color: 'var(--warning)' }}>
                  <AlertTriangle size={13} aria-hidden="true" /> {yeniKartSayisi} satır bir karta bağlı değil; kaydedilirken bu satırlar için belgedeki
                  bilgilerle YENİ stok kartı açılacak. Kart açmak istemiyorsanız satırlara mevcut kart seçin.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
};
