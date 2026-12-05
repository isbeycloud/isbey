import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../../services/api';
import { validateCustomerTaxId } from '../../utils/customerRegistration';

/**
 * CARİ VKN/TCKN ALANI (2026-12-03)
 * =================================
 * VKN/TCKN'den dış kaynaktan ÜNVAN, VERGİ DAİRESİ, ADRES, İL, İLÇE getirir.
 *
 * KAYNAK: GİB listesi yalnız ünvan verir; adres alanları Hızlı Bilişim müşteri
 * kaydından gelir (`customerTaxIdResolver`). Hiçbir alan UYDURULMAZ.
 *
 * DAVRANIŞ (2026-12-04):
 *  - Ünvan, VERGİ DAİRESİ, İL, İLÇE → boşsa forma YAZILIR.
 *  - SOKAK ADRESİ → DOĞRUDAN YAZILMAZ; "Adres önerisi" olarak gösterilir,
 *    kullanıcı "Adresi aktar" derse uygulanır (yalnız boşsa).
 *  - Kullanıcının elle girdiği HİÇBİR alan ezilmez.
 *  - Ünvan uyuşmazlığı UYARI verir, kaydı ENGELLEMEZ.
 *  - Dış servis düşse bile cari kart açılabilir (kullanıcı elle doldurur).
 */

export interface TaxProfile {
  identifier: string;
  title?: string;
  taxOffice?: string;
  address?: string;
  city?: string;
  district?: string;
}

interface CustomerTaxIdFieldProps {
  value: string;
  onChange: (value: string) => void;
  /** Eski imza korunur: yalnız ünvan. Yeni çağıranlar `onProfile` kullanmalı. */
  onMatch: (title: string) => void;
  /**
   * Getirilen profil — SOKAK ADRESİ HARİÇ (vergi dairesi, il, ilçe).
   * Sokak adresi `onAddressAccepted` ile, yalnız kullanıcı kabul ederse gelir.
   */
  onProfile?: (profile: Omit<TaxProfile, 'address'>) => void;
  /** Kullanıcı "Adresi aktar" derse öneri sokak adresi. */
  onAddressAccepted?: (address: string) => void;
  /** Kullanıcının formda yazdığı ünvan (uyuşmazlık uyarısı için). */
  currentTitle?: string;
  error: string;
  disabled?: boolean;
}

type Feedback = {
  kind: 'pending' | 'found' | 'partial' | 'missing' | 'invalid' | 'error';
  message: string;
  value: string;
};

export function CustomerTaxIdField({
  value, onChange, onMatch, onProfile, onAddressAccepted, currentTitle, error, disabled,
}: CustomerTaxIdFieldProps) {
  const id = useId();
  const request = useRef<AbortController | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  /** Getirilen resmî ünvan; kullanıcı farklı yazarsa uyarı gösterilir. */
  const [officialTitle, setOfficialTitle] = useState('');
  /** Sokak adresi ÖNERİSİ — kullanıcı onaylamadan forma yazılmaz. */
  const [suggestedAddress, setSuggestedAddress] = useState('');
  /**
   * 2026-12-05 — ÜCRET ONAYI.
   * Mükellef sorgusu ÜCRETLİ (sağlayıcı: her Türmob sorgusu için 1 kontör).
   * Kullanıcı ilk kez sorgularken bunu BİLMELİ; "yine de sorgula" demeden
   * sağlayıcıya çıkılmaz. Önbellekte kayıt varsa ücret DOĞMAZ ve onay
   * istenmez.
   */
  const [onayBekliyor, setOnayBekliyor] = useState(false);
  /** Sunucunun ürettiği tek kullanımlık onay belirteci. */
  const [bekleyenBelirtec, setBekleyenBelirtec] = useState<string | null>(null);
  const [billingNotu, setBillingNotu] = useState<string | null>(null);
  /** Kaynak + sorgulanma zamanı (kullanıcıya gösterilir). */
  const [kaynakNotu, setKaynakNotu] = useState<string | null>(null);
  const lookup = feedback?.value === value ? feedback : null;
  const message = lookup?.message || error;
  const invalid = lookup?.kind === 'invalid' || Boolean(error && !lookup);
  const needsAttention = invalid || lookup?.kind === 'error';

  useEffect(() => () => request.current?.abort(), [value]);

  // Ünvan uyuşmazlığı: resmî ünvan biliniyorsa ve kullanıcı farklı yazdıysa.
  const trimmedTitle = (currentTitle || '').trim();
  const titleMismatch = Boolean(officialTitle && trimmedTitle &&
    trimmedTitle.toLocaleLowerCase('tr-TR') !== officialTitle.toLocaleLowerCase('tr-TR'));

  /**
   * ÜCRETLİ SORGU AKIŞI (2026-12-05, sunucu tarafı onay):
   *
   *  1. ÖNCE ÖNBELLEK SORULUR (`/consent`). Sunucu "önbellekte var" derse
   *     ÜCRET DOĞMAZ → onay İSTENMEZ, doğrudan sorgu yapılır.
   *  2. Önbellekte yoksa sunucu TEK KULLANIMLIK onay belirteci üretir; onay
   *     kullanıcıya gösterilir.
   *  3. Kullanıcı onaylarsa belirteç sorguyla birlikte gönderilir. Belirteç
   *     olmadan sunucu ücretli sorguyu REDDEDER (402).
   */
  function sorguBaslat() {
    const taxId = validateCustomerTaxId(value);
    if (taxId.error || !taxId.value) {
      setFeedback({ kind: 'invalid', message: taxId.error || 'VKN veya TCKN giriniz.', value });
      return;
    }
    void (async () => {
      setFeedback({ kind: 'pending', message: '', value });
      try {
        const onay = await api.requestTaxLookupConsent(taxId.value);
        if (!onay.required) {
          // Önbellekte var: onay YOK, ücret YOK.
          await handleLookup(false, undefined);
          return;
        }
        setBekleyenBelirtec(onay.consentToken || null);
        setOnayBekliyor(true);
        setFeedback(null);
      } catch (err) {
        setFeedback({
          kind: 'error',
          message: err instanceof Error ? err.message : 'Sorgu hazırlanamadı.',
          value,
        });
      }
    })();
  }

  async function handleLookup(forceRefresh: boolean, consentToken?: string | null) {
    const taxId = validateCustomerTaxId(value);
    if (taxId.error || !taxId.value) {
      setFeedback({ kind: 'invalid', message: taxId.error || 'VKN veya TCKN giriniz.', value });
      return;
    }

    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setOnayBekliyor(false);
    setBekleyenBelirtec(null);
    setFeedback({ kind: 'pending', message: '', value });
    try {
      const { taxpayer, source, billing, cache } = await api.lookupCustomerTaxId(taxId.value, controller.signal, forceRefresh, consentToken || undefined);
      if (controller.signal.aborted) return;
      // ÜCRET BİLDİRİMİ: önbellekten mi geldi, sağlayıcıya mı çıkıldı?
      // 2026-12-05 (kullanıcı kararı): KESİN tüketim yanıtı yoksa "yaklaşık N
      // kontör harcandı" DENMEZ. Tarife bildirilir.
      setBillingNotu(
        billing?.fromCache
          ? 'Önbellekten geldi — kontör harcanmadı.'
          : billing?.calledProvider
            ? 'Ücretli sorgu yapıldı; sağlayıcı tarifesi 1 kontör.'
            : null,
      );
      // KAYNAK ve ZAMAN: bilgi nereden, ne zaman geldi?
      if (cache?.fetchedAt) {
        const kaynakAdi = cache.source === 'GIB_LIST' ? 'GİB listesi' : cache.source === 'HIZLI' ? 'Hızlı Bilişim' : 'kaynak yok';
        const zaman = new Date(cache.fetchedAt).toLocaleString('tr-TR');
        setKaynakNotu(`Kaynak: ${kaynakAdi} · Sorgulanma: ${zaman}`);
      } else {
        setKaynakNotu(null);
      }
      if (!taxpayer) {
        const list = source === 'HIZLI' ? 'e-Fatura listesinde' : 'e-Fatura ve e-İrsaliye listelerinde';
        setFeedback({ kind: 'missing', message: `Numara GİB ${list} bulunamadı. Bilgileri elle girin.`, value });
        return;
      }
      setOfficialTitle(taxpayer.title || '');
      setSuggestedAddress(taxpayer.address || '');
      onMatch(taxpayer.title || '');
      // ⚠️ SOKAK ADRESİ DOĞRUDAN YAZILMAZ (2026-12-04 kullanıcı kararı):
      // yalnız ÖNERİ olarak gösterilir; kullanıcı "Adresi aktar" derse uygulanır.
      // Vergi dairesi / il / ilçe ise boşsa otomatik doldurulur.
      const { address: _oneri, ...otomatik } = taxpayer;
      onProfile?.(otomatik);
      // Eksik alan varsa kullanıcıya AÇIKÇA söyle — sessizce boş bırakma.
      const eksik = [
        !taxpayer.title && 'ünvan',
        !taxpayer.taxOffice && 'vergi dairesi',
        !taxpayer.city && 'il',
      ].filter(Boolean) as string[];
      const adresNotu = taxpayer.address
        ? ' Sokak adresi öneri olarak aşağıda; isterseniz aktarın.'
        : ' Sokak adresi kaynakta yok, elle girin.';
      setFeedback({
        kind: eksik.length ? 'partial' : 'found',
        message: (eksik.length
          ? `Kayıt bulundu ancak şu alanlar kaynakta yok: ${eksik.join(', ')}. Elle tamamlayın.`
          : 'Kayıt bulundu; ünvan, vergi dairesi ve il/ilçe forma aktarıldı.') + adresNotu,
        value,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'GİB sorgusu tamamlanamadı.',
        value,
      });
    }
  }

  return (
    <div className="form-group">
      <label className="form-label" htmlFor={id}>VKN / TCKN</label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          className="form-input"
          placeholder="10 veya 11 haneli numara"
          value={value}
          aria-invalid={invalid || undefined}
          aria-describedby={message ? `${id}-feedback` : undefined}
          style={{ flex: '1 1 8.5rem', minWidth: 0 }}
          onChange={e => {
            request.current?.abort();
            setFeedback(null);
            setOfficialTitle('');
            setSuggestedAddress('');
            setOnayBekliyor(false);
            setBekleyenBelirtec(null);
            setBillingNotu(null);
            setKaynakNotu(null);
            onChange(e.target.value);
          }}
        />
        <button
          type="button"
          className="btn btn-secondary"
          disabled={disabled || !value.trim() || lookup?.kind === 'pending'}
          onClick={sorguBaslat}
        >
          {lookup?.kind === 'pending' ? 'Sorgulanıyor…' : 'Sorgula'}
        </button>
      </div>
      {/* ── 2026-12-05: ÜCRETLİ SORGU ONAYI ──────────────────────────────
          Mükellef sorgusu ÜCRETLİDİR (sağlayıcı her Türmob sorgusu için
          1 kontör düşer). Sağlayıcıya çıkmadan önce kullanıcı bunu görür. */}
      {onayBekliyor && lookup?.kind !== 'pending' && (
        <div role="alertdialog" aria-label="Ücretli sorgu onayı"
          style={{ marginTop: '6px', padding: '8px 10px', borderRadius: '6px',
            background: 'var(--bg-surface-secondary)', border: '1px solid var(--warning-solid, #d97706)' }}>
          <p style={{ margin: 0, fontSize: '12px', lineHeight: 1.5 }}>
            <strong>Bu sorgu ücretlidir.</strong> Hızlı Bilişim her mükellef (VKN/TCKN)
            sorgusu için <strong>1 kontör</strong> düşer. Daha önce sorgulanmış bir numara
            önbellekten gelir ve <strong>ücret doğurmaz</strong>.
          </p>
          <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
            <button type="button" className="btn btn-primary btn-sm"
              onClick={() => void handleLookup(false, bekleyenBelirtec)}>
              Sorgula (1 kontör)
            </button>
            <button type="button" className="btn btn-secondary btn-sm"
              onClick={() => setOnayBekliyor(false)}>
              Vazgeç
            </button>
          </div>
        </div>
      )}
      {billingNotu && (
        <small role="status" style={{ color: 'var(--text-muted)', display: 'block', marginTop: '4px' }}>
          {billingNotu}
        </small>
      )}
      {kaynakNotu && (
        <small role="status" style={{ color: 'var(--text-muted)', display: 'block', fontSize: '11px' }}>
          {kaynakNotu}
        </small>
      )}
      {message && (
        <small
          id={`${id}-feedback`}
          role={needsAttention ? 'alert' : 'status'}
          style={{ color: needsAttention ? 'var(--danger-text)' : 'var(--text-muted)' }}
        >
          {message}
        </small>
      )}
      {suggestedAddress && (
        <div role="group" aria-label="Adres önerisi"
          style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center',
            marginTop: '4px', padding: '6px 8px', borderRadius: '6px',
            background: 'var(--bg-surface-secondary)', border: '1px solid var(--border-color)' }}>
          <span style={{ fontSize: '12px', flex: '1 1 14rem' }}>
            <strong>Adres önerisi:</strong> {suggestedAddress}
          </span>
          <button type="button" className="btn btn-secondary btn-sm"
            onClick={() => { onAddressAccepted?.(suggestedAddress); setSuggestedAddress(''); }}>
            Adresi aktar
          </button>
          <button type="button" className="btn btn-secondary btn-sm"
            onClick={() => setSuggestedAddress('')}>
            Yoksay
          </button>
        </div>
      )}
      {titleMismatch && (
        <small role="alert" style={{ color: 'var(--warning-text, #8a6100)' }}>
          GİB kaydındaki ünvan: <strong>{officialTitle}</strong>. Girdiğiniz ünvan farklı —
          kayıt engellenmez, ancak faturada resmî ünvan kullanılmalıdır.
        </small>
      )}
    </div>
  );
}
