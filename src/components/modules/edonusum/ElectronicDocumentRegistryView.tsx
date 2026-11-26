import { useEffect, useState } from 'react';
import { Eye, RefreshCw, Search } from 'lucide-react';
import { electronicDocumentSections, type ElectronicDocumentSection, type HizliProviderDocumentRow } from '../../../data/hizliBilisimNavigation';
import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { api } from '../../../services/api';
import { recentInvoiceDates } from '../../../utils/invoiceDateRanges';
import { InvoiceHistory } from './InvoiceHistory';
import { ProviderInvoiceViewer } from './ProviderInvoiceViewer';
import './EServicePanels.css';

const statusLabels: Record<string, string> = {
  DRAFT: 'Taslak', QUEUED: 'Kuyrukta', SENDING: 'Gönderiliyor', SENT: 'Gönderildi',
  DELIVERED: 'Teslim edildi', ACCEPTED: 'Kabul edildi', REJECTED: 'Reddedildi',
  CANCELLED: 'İptal edildi', ERROR: 'Hata', FAILED: 'Başarısız', RECEIVED: 'Alındı', REGISTERED: 'ERP kaydı',
};

export function ElectronicDocumentRegistryView({ section }: { section: ElectronicDocumentSection }) {
  const { activeTenant, refreshKey, triggerRefresh, openIncomingDocuments } = useApp();
  const { canAccessModule } = useAuth();
  const item = electronicDocumentSections[section];
  const tenantId = activeTenant?.id;
  const [result, setResult] = useState<{ tenantId?: string; documents: HizliProviderDocumentRow[]; environment: 'PRODUCTION' | 'TEST' }>();
  const [page, setPage] = useState(1);
  const [dates, setDates] = useState(() => recentInvoiceDates(30));
  const [requestedDates, setRequestedDates] = useState(dates);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ tenantId?: string; row: HizliProviderDocumentRow }>();
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.getHizliProviderDocuments(section, requestedDates, controller.signal)
      .then(response => { if (!controller.signal.aborted) setResult({ ...response, tenantId }); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message || 'Belgeler yüklenemedi.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [tenantId, section, requestedDates, refreshKey]);

  const current = result?.tenantId === tenantId ? result : undefined;
  const query = search.trim().toLocaleLowerCase('tr-TR');
  const rows = current?.documents.filter(row => [row.number, row.uuid, row.counterparty]
    .some(field => field.toLocaleLowerCase('tr-TR').includes(query))) ?? [];
  const pageSize = 25;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pages);
  return (
    <div className="view-content-container e-service-panel">
      <h1>{item.label}</h1>
      {section === 'outgoing-invoice' && (
        <details>
          <summary className="btn btn-secondary">Entegratördeki Giden Faturalar · ERP’ye Aktar</summary>
          <InvoiceHistory />
        </details>
      )}
      {(section === 'incoming-invoice' || section === 'incoming-despatch') && canAccessModule('gelen-belgeler') && (
        <div>
          <button type="button" className="btn btn-secondary" onClick={() => openIncomingDocuments({
            tur: section === 'incoming-invoice' ? 'INVOICE' : 'DESPATCH',
          })}>ERP Gelen Kutusu</button>
        </div>
      )}
      <p>Kaynak Hızlı Bilişim entegratörü{current?.environment === 'TEST' ? ' · Test ortamı' : ''}</p>
      <form className="e-service-toolbar" onSubmit={event => {
        event.preventDefault();
        setPage(1);
        setRequestedDates({ ...dates });
      }}>
        <label>Başlangıç tarihi
          <input type="date" className="form-input" required max={dates.endDate} value={dates.startDate}
            onChange={event => setDates({ ...dates, startDate: event.target.value })} />
        </label>
        <label>Bitiş tarihi
          <input type="date" className="form-input" required min={dates.startDate} value={dates.endDate}
            onChange={event => setDates({ ...dates, endDate: event.target.value })} />
        </label>
        <button type="submit" className="btn btn-secondary"><Search size={16} /> Entegratörden Sorgula</button>
        <button type="button" className="btn btn-secondary" onClick={triggerRefresh}><RefreshCw size={16} /> Yenile</button>
      </form>
      <div className="e-service-toolbar">
        <input className="form-input" aria-label="Belge ara" placeholder="Belge numarası, ETTN veya cari"
          value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
      </div>
      {error ? <p role="alert">{error}</p> : loading ? <p role="status">Belgeler Hızlı Bilişim’den alınıyor…</p> : !rows.length
        ? <p role="status">{query ? 'Aramaya uygun belge bulunamadı.' : 'Seçili tarihlerde entegratörden bu türde belge dönmedi.'}</p>
        : (
          <>
            <div className="e-service-table-wrap">
              <table className="e-service-table">
                <thead><tr><th>Belge numarası</th><th>Tarih</th><th>{item.direction === 'OUTGOING' ? 'Alıcı' : 'Gönderici'}</th><th>Durum</th><th>ETTN</th>{item.type === 'INVOICE' && <th>İşlemler</th>}</tr></thead>
                <tbody>
                  {rows.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((row, index) => <tr key={`${row.uuid || row.number}-${index}`}>
                    <td>{row.number || '—'}</td><td>{row.date?.slice(0, 10) || '—'}</td><td>{row.counterparty || '—'}</td>
                    <td>{Object.hasOwn(statusLabels, row.status) ? statusLabels[row.status] : row.status || '—'}</td><td>{row.uuid || '—'}</td>
                    {item.type === 'INVOICE' && <td><button type="button" className="btn btn-secondary btn-sm" disabled={!row.uuid}
                      onClick={() => setPreview({ tenantId, row })}><Eye size={14} /> Görüntüle</button></td>}
                  </tr>)}
                </tbody>
              </table>
            </div>
            <div className="e-service-toolbar">
              <button type="button" className="btn btn-secondary" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Önceki</button>
              <span>{currentPage} / {pages} · {rows.length} belge</span>
              <button type="button" className="btn btn-secondary" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>Sonraki</button>
            </div>
          </>
        )}
      {preview && preview.tenantId === tenantId && <ProviderInvoiceViewer key={`${tenantId}:${preview.row.uuid}`} section={section} row={preview.row} onClose={() => setPreview(undefined)} />}
    </div>
  );
}
