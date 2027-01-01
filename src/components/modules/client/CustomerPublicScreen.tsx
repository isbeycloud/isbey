import { useEffect, useState } from 'react';
import { api } from '../../../services/api';

/** Paylaşılan müşteri ekranı (2026-12-31, E7): imzalı bağlantıyla açılan salt-okunur sayfa. */
const money = (v: number, currency: string) =>
  `${(Number(v) || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency === 'TRY' ? '₺' : currency}`;

export function CustomerPublicScreen({ token }: { token: string }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    api.getPublicCustomerScreen(token)
      .then(result => { if (!cancelled) setData(result); })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Bağlantı geçersiz veya süresi dolmuş.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [token]);

  return <main style={{ maxWidth: '900px', margin: '0 auto', padding: '24px 16px', fontFamily: 'system-ui, sans-serif' }}>
    <h1 style={{ fontSize: '20px', marginBottom: '4px' }}>İŞBEY CLOUD · Müşteri Ekranınız</h1>
    {loading && <p role="status">Yükleniyor…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && data && <>
      <p><strong>{data.customer?.title}</strong>{data.customer?.taxNumber ? ` · VKN/TCKN ${data.customer.taxNumber}` : ''}</p>
      <p>
        {(data.balances || []).map((row: any) => <span key={row.currency} style={{ marginRight: '12px' }}>Bakiye: <strong>{money(row.balance, row.currency)}</strong></span>)}
        <span>Açık tahsilat: <strong>{money(data.openItems?.receivable || 0, 'TRY')}</strong></span>
        <span> · Açık ödeme: <strong>{money(data.openItems?.payable || 0, 'TRY')}</strong></span>
      </p>
      {!!data.invoices?.length && <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr><th style={{ textAlign: 'left', padding: '8px' }}>Belge</th><th style={{ textAlign: 'left', padding: '8px' }}>Tarih</th><th style={{ textAlign: 'left', padding: '8px' }}>Tutar</th><th style={{ textAlign: 'left', padding: '8px' }}>Durum</th></tr></thead>
        <tbody>{data.invoices.map((i: any) => <tr key={i.id}>
          <td style={{ padding: '8px' }}>{i.invoiceNo}</td><td style={{ padding: '8px' }}>{i.date || '—'}</td>
          <td style={{ padding: '8px' }}>{money(i.grandTotal, i.currency)}</td><td style={{ padding: '8px' }}>{i.paymentStatus || i.status || '—'}</td>
        </tr>)}</tbody>
      </table>}
      {!data.invoices?.length && <p role="status">Belge kaydınız bulunmuyor.</p>}
    </>}
  </main>;
}
