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
  const lookup = feedback?.value === value ? feedback : null;
  const message = lookup?.message || error;
  const invalid = lookup?.kind === 'invalid' || Boolean(error && !lookup);
  const needsAttention = invalid || lookup?.kind === 'error';

  useEffect(() => () => request.current?.abort(), [value]);

  // Ünvan uyuşmazlığı: resmî ünvan biliniyorsa ve kullanıcı farklı yazdıysa.
  const trimmedTitle = (currentTitle || '').trim();
  const titleMismatch = Boolean(officialTitle && trimmedTitle &&
    trimmedTitle.toLocaleLowerCase('tr-TR') !== officialTitle.toLocaleLowerCase('tr-TR'));

  async function handleLookup() {
    const taxId = validateCustomerTaxId(value);
    if (taxId.error || !taxId.value) {
      setFeedback({ kind: 'invalid', message: taxId.error || 'VKN veya TCKN giriniz.', value });
      return;
    }

    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setFeedback({ kind: 'pending', message: '', value });
    try {
      const { taxpayer, source } = await api.lookupCustomerTaxId(taxId.value, controller.signal);
      if (controller.signal.aborted) return;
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
            onChange(e.target.value);
          }}
        />
        <button
          type="button"
          className="btn btn-secondary"
          disabled={disabled || !value.trim() || lookup?.kind === 'pending'}
          onClick={handleLookup}
        >
          {lookup?.kind === 'pending' ? 'Sorgulanıyor…' : 'Sorgula'}
        </button>
      </div>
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
