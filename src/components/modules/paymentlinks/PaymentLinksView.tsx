import { useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { api } from '../../../services/api';

export function PaymentLinksView() {
  const { activeTenant, user } = useAuth();
  return <PaymentLinkHistory key={JSON.stringify([activeTenant?.id, user?.id])} />;
}

type LinkHistory = Awaited<ReturnType<typeof api.getPaymentLinks>>['paymentLinks'];

function PaymentLinkHistory() {
  const [links, setLinks] = useState<LinkHistory>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    api.getPaymentLinks().then(result => { if (active) { setLinks(result.paymentLinks); setError(false); } })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [retry]);

  return <div className="view-content-container">
    <h1>Müşteri Ödeme Linkleri</h1>
    <p className="alert alert-info" role="status">Banka bağlantısı hazır olana kadar ödeme linkleri kapalı. Kayda alınan tahsilatları Nakit / POS ekranından takip edebilirsiniz.</p>
    <h2>Önceki link kayıtları</h2>
    {error ? <p role="alert">Link kayıtları alınamadı. <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
      setError(false); setRetry(value => value + 1);
    }}>Tekrar dene</button></p> : !links ? <p role="status">Yükleniyor…</p> : !links.length ? <p>Önceki link kaydı yok.</p> :
      <div style={{ overflowX: 'auto' }}><table className="data-table">
        <thead><tr><th scope="col">Cari</th><th scope="col">Tutar</th><th scope="col">Oluşturma tarihi</th></tr></thead>
        <tbody>{links.map(link => <tr key={link.id}>
          <td>{link.customerTitle}</td><td>{link.amount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} {link.currency}</td>
          <td>{new Date(link.createdAt).toLocaleDateString('tr-TR')}</td>
        </tr>)}</tbody>
      </table></div>}
  </div>;
}
