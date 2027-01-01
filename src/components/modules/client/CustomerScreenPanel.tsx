import { useEffect, useState } from 'react';
import { api } from '../../../services/api';

/**
 * Müşteri ekranı (2026-12-31, E7): Seçili carinin salt-okunur özeti.
 * Cari kartı penceresinin içinde açılır; veri yalnız aktif firmanın
 * kendi carisinden gelir (sunucu tenant izolasyonu uygular).
 */
const money = (v: number, currency: string) =>
  `${(Number(v) || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency === 'TRY' ? '₺' : currency}`;

export function CustomerScreenPanel({ customerId, customerTitle }: { customerId: string; customerTitle: string }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sharePath, setSharePath] = useState('');
  const [shareBusy, setShareBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.getCustomerScreen(customerId, controller.signal)
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Müşteri ekranı alınamadı.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [customerId]);

  return <section aria-label={`Müşteri ekranı: ${customerTitle}`} style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '14px 16px', marginTop: '12px' }}>
    <h3 style={{ margin: '0 0 8px' }}>Müşteri Ekranı · {customerTitle}</h3>
    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '8px' }}>
      <button type="button" className="btn btn-secondary btn-sm" disabled={shareBusy}
        onClick={() => {
          setShareBusy(true);
          api.createCustomerScreenLink(customerId)
            .then(result => setSharePath(`${window.location.origin}${result.path}`))
            .catch(reason => setError(reason instanceof Error ? reason.message : 'Paylaşım bağlantısı oluşturulamadı.'))
            .finally(() => setShareBusy(false));
        }}>
        {shareBusy ? 'Oluşturuluyor…' : 'Paylaşılan Bağlantı Oluştur (30 gün)'}
      </button>
      {sharePath && <input type="text" readOnly aria-label="Paylaşılan müşteri ekranı bağlantısı" value={sharePath} style={{ flex: 1, minWidth: '220px' }} onFocus={event => event.currentTarget.select()} />}
    </div>
    {loading && <p role="status">Müşteri ekranı yükleniyor…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && data && <>
      <p>
        {(data.balances || []).map((row: any) => <span key={row.currency} style={{ marginRight: '12px' }}><strong>{money(row.balance, row.currency)}</strong></span>)}
        <span>· Açık tahsilat: <strong>{money(data.openItems?.receivable || 0, 'TRY')}</strong></span>
        <span> · Açık ödeme: <strong>{money(data.openItems?.payable || 0, 'TRY')}</strong></span>
      </p>
      {!!data.invoices?.length && <div className="due-alerts-table"><table className="data-table">
        <thead><tr><th scope="col">Belge</th><th scope="col">Tarih</th><th scope="col">Tutar</th><th scope="col">Durum</th></tr></thead>
        <tbody>{data.invoices.map((i: any) => <tr key={i.id}>
          <td>{i.invoiceNo}</td><td>{i.date || '—'}</td>
          <td>{money(i.grandTotal, i.currency)}</td>
          <td>{i.paymentStatus || i.status || '—'}</td>
        </tr>)}</tbody>
      </table></div>}
      {!data.invoices?.length && <p role="status">Bu cariyle belge kaydı yok.</p>}
      {!!data.movements?.length && <>
        <h4 style={{ margin: '12px 0 6px' }}>Son Hareketler</h4>
        <ul>
          {data.movements.map((m: any) => <li key={m.id}>{m.date || ''} · {m.description} · <strong>{money(m.amount, m.currency)}</strong></li>)}
        </ul>
      </>}
    </>}
  </section>;
}
