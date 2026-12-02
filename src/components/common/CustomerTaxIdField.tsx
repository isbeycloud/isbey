import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../../services/api';
import { validateCustomerTaxId } from '../../utils/customerRegistration';

interface CustomerTaxIdFieldProps {
  value: string;
  onChange: (value: string) => void;
  onMatch: (title: string) => void;
  error: string;
  disabled?: boolean;
}

type Feedback = { kind: 'pending' | 'found' | 'missing' | 'invalid' | 'error'; message: string; value: string };

export function CustomerTaxIdField({ value, onChange, onMatch, error, disabled }: CustomerTaxIdFieldProps) {
  const id = useId();
  const request = useRef<AbortController | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const lookup = feedback?.value === value ? feedback : null;
  const message = lookup?.message || error;
  const invalid = lookup?.kind === 'invalid' || Boolean(error && !lookup);
  const needsAttention = invalid || lookup?.kind === 'error';

  useEffect(() => () => request.current?.abort(), [value]);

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
        setFeedback({ kind: 'missing', message: `Numara GİB ${list} bulunamadı.`, value });
        return;
      }
      onMatch(taxpayer.title);
      setFeedback({ kind: 'found', message: 'GİB kaydı eşleşti. Ünvan forma aktarıldı.', value });
    } catch (err) {
      if (controller.signal.aborted) return;
      setFeedback({ kind: 'error', message: err instanceof Error ? err.message : 'GİB sorgusu tamamlanamadı.', value });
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
            onChange(e.target.value);
          }}
        />
        <button type="button" className="btn btn-secondary" disabled={disabled || !value.trim() || lookup?.kind === 'pending'} onClick={handleLookup}>
          {lookup?.kind === 'pending' ? 'Sorgulanıyor…' : 'Sorgula'}
        </button>
      </div>
      {message && (
        <small id={`${id}-feedback`} role={needsAttention ? 'alert' : 'status'} style={{ color: needsAttention ? 'var(--danger-text)' : 'var(--text-muted)' }}>
          {message}
        </small>
      )}
    </div>
  );
}
