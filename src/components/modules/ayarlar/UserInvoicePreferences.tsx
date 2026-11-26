import { useEffect, useState } from 'react';
import { InvoicePreferenceSelects } from '../../common/InvoicePreferenceSelects';
import { useToast } from '../../../context/ToastContext';
import { api } from '../../../services/api';
import type { InvoiceDirection, InvoiceFormOptions, InvoicePreferenceSelection } from '../../../types';

export function UserInvoicePreferences({ userId }: { userId: string }) {
  const { showToast } = useToast();
  const [type, setType] = useState<InvoiceDirection>('SALES');
  const [options, setOptions] = useState<InvoiceFormOptions>();
  const [selection, setSelection] = useState<InvoicePreferenceSelection>({ invoiceSeriesId: '', invoiceDesignId: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    api.getInvoicePreferences(type, userId).then(result => {
      if (!active) return;
      setOptions(result);
      setSelection(result.preferences);
    }).catch(err => { if (active) setError(err.message || 'Fatura tercihleri yüklenemedi.'); });
    return () => { active = false; };
  }, [type, userId]);

  async function save() {
    setSaving(true);
    try {
      const result = await api.saveInvoicePreferences(type, selection, userId);
      showToast(result.message, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Fatura tercihleri kaydedilemedi.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card-panel" aria-label="Kullanıcının fatura tercihleri" style={{ padding: '16px', marginBottom: '12px' }}>
      <h4 style={{ marginTop: 0, marginBottom: '12px' }}>Kullanıcının Fatura Tercihleri</h4>
      <div className="form-grid-3">
        <label className="form-group">
          <span className="form-label">Fatura Türü</span>
          <select className="form-select" disabled={saving} value={type} onChange={e => {
            setOptions(undefined);
            setError('');
            setType(e.target.value as InvoiceDirection);
          }}>
            <option value="SALES">Satış</option>
            <option value="PURCHASE">Alış</option>
          </select>
        </label>
        {options && <InvoicePreferenceSelects options={options} selection={selection} onChange={setSelection} seriesPlaceholder="Firma varsayılanı" />}
      </div>
      {error && <p role="alert">{error}</p>}
      {!options && !error && <p role="status">Fatura tercihleri yükleniyor…</p>}
      {options && <button type="button" className="btn btn-secondary btn-sm" onClick={save} disabled={saving}>Fatura Tercihlerini Kaydet</button>}
    </section>
  );
}
