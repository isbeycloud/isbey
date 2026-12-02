import { useEffect, useState } from 'react';
import { api } from '../../../services/api';
import { useToast } from '../../../context/ToastContext';
import type { InvoiceDirection, InvoiceSeries } from '../../../types';

export function InvoiceSeriesSettings() {
  const { showToast } = useToast();
  const [series, setSeries] = useState<InvoiceSeries[]>();
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [prefix, setPrefix] = useState('');
  const [type, setType] = useState<InvoiceDirection | 'BOTH'>('SALES');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    api.getInvoiceSeries().then(result => { if (active) setSeries(result.invoiceSeries); })
      .catch(err => { if (active) setError(err.message || 'Fatura serileri yüklenemedi.'); });
    return () => { active = false; };
  }, []);

  async function addSeries(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const result = await api.createInvoiceSeries({ name, prefix, invoiceTypes: type === 'BOTH' ? [] : [type] });
      setName('');
      setPrefix('');
      setSeries(current => [...(current || []), result.invoiceSeries]);
      showToast(result.message, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Seri eklenemedi.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card-panel" style={{ padding: '20px' }} aria-label="Fatura serileri">
      <h3 style={{ fontSize: '15px', margin: '0 0 12px' }}>Fatura Serileri</h3>
      {error && <p role="alert">{error}</p>}
      {!series && !error && <p role="status">Fatura serileri yükleniyor…</p>}
      {series && (
        <>
          {series.length > 0 && <ul style={{ paddingInlineStart: '20px', marginBottom: '12px' }}>
            {series.map(row => <li key={row.id}>{row.name} ({row.prefix}){row.active === false ? ' · Pasif' : row.nextPreview ? ` · ${row.nextPreview}` : ''}</li>)}
          </ul>}
          <form onSubmit={addSeries}>
            <div className="form-grid-3">
              <label className="form-group"><span className="form-label">Seri Adı</span>
                <input className="form-input" value={name} onChange={e => setName(e.target.value)} required maxLength={120} />
              </label>
              <label className="form-group"><span className="form-label">Seri Ön Eki</span>
                <input className="form-input" value={prefix} onChange={e => setPrefix(e.target.value.toUpperCase())} required pattern="[A-Z0-9]+" maxLength={12} />
              </label>
              <label className="form-group"><span className="form-label">Fatura Türü</span>
                <select className="form-select" value={type} onChange={e => setType(e.target.value as InvoiceDirection | 'BOTH')}>
                  <option value="SALES">Satış</option><option value="PURCHASE">Alış</option><option value="BOTH">Alış ve Satış</option>
                </select>
              </label>
            </div>
            <button type="submit" className="btn btn-secondary btn-sm" disabled={saving}>Seri Ekle</button>
          </form>
        </>
      )}
    </section>
  );
}
