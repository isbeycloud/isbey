import { useEffect, useRef, useState } from 'react';
import './EServicePanels.css';
import { useAuth } from '../../../context/AuthContext';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';
import { invoiceDateWindows, recentInvoiceDates, type InvoiceDateRange } from '../../../utils/invoiceDateRanges';
import { TransferQueuePanel } from '../ai/TransferQueuePanel';
import type { TransferJob } from '../../../types/transferJob';

export interface HistoryDocument { uuid: string; number: string; date: string; receiver: string; status: string; transferable: boolean; erpState: 'EXISTS' | 'MISSING' | 'CONFLICT' }
export function InvoiceHistory() {
  const { activeTenant } = useAuth();
  return <TenantInvoiceHistory key={activeTenant?.id} />;
}

function TenantInvoiceHistory() {
  const { activeTenant, canAccessModule, user } = useAuth();
  const { triggerRefresh } = useApp();
  const { showToast } = useToast();
  const canImport = canAccessModule('faturalar') && !!user?.permissionCodes?.some(code => ['*', 'invoices.*', 'invoices.create'].includes(code));
  const [dates, setDates] = useState(() => recentInvoiceDates(30));
  const { startDate, endDate } = dates;
  const sourceWindows = useRef(new Map<string, InvoiceDateRange>());
  const request = useRef<AbortController | undefined>(undefined);
  const requestId = useRef<string | undefined>(undefined);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState<string[]>([]);
  const [job, setJob] = useState<TransferJob>();
  const [page, setPage] = useState(0);
  const [importing, setImporting] = useState(false);
  const importLock = useRef(false);
  const [failed, setFailed] = useState<string>();
  const [documents, setDocuments] = useState<HistoryDocument[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [queried, setQueried] = useState(false);
  useEffect(() => () => request.current?.abort(), []);
  const pageSize = 20;
  const visible = documents.slice(page * pageSize, (page + 1) * pageSize);
  const eligible = (document: HistoryDocument) => document.transferable && document.erpState === 'MISSING';
  const ready = visible.filter(eligible).map(document => document.uuid);
  const controlsLocked = busy || importing || confirming.length > 0;
  const updateDates = (next: InvoiceDateRange) => {
    setDates(next); setDocuments([]); setSelected([]); setQueried(false); setError('');
  };

  const load = async () => {
    if (busy || importLock.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError(''); setSelected([]); setFailed(undefined); setDocuments([]); setQueried(false); setPage(0);
    try {
      const rows = new Map<string, HistoryDocument>();
      const windows = new Map<string, InvoiceDateRange>();
      for (const window of invoiceDateWindows(startDate, endDate)) {
        const result = await api.getCompanyInvoiceHistory(window.startDate, window.endDate, controller.signal);
        for (const document of result.documents) {
          const key = document.uuid || document.number;
          if (rows.has(key)) rows.set(key, { ...document, transferable: false, erpState: 'CONFLICT' });
          else {
            rows.set(key, document);
            windows.set(document.uuid, window);
          }
        }
      }
      if (controller.signal.aborted) return;
      sourceWindows.current = windows;
      setDocuments([...rows.values()].sort((a, b) => (b.date || '').localeCompare(a.date || '')));
      setQueried(true);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const begin = (ids: string[]) => {
    requestId.current = undefined;
    setError('');
    setConfirming(ids);
  };

  const submit = async () => {
    if (importLock.current || !canImport || !activeTenant || !confirming.length) return;
    importLock.current = true; setImporting(true); setError('');
    const single = confirming.length === 1 ? confirming[0] : undefined;
    try {
      const items = confirming.map(id => {
        const window = sourceWindows.current.get(id);
        if (!window) throw new Error('Sorgu bilgisi değişti. Faturaları yeniden getirin.');
        return { id, ...window };
      });
      if (single) {
        const { startDate, endDate } = items[0];
        const result = await api.importOutgoingInvoice({ startDate, endDate, uuid: single, tenantId: activeTenant.id });
        setDocuments(current => current.map(d => d.uuid === single ? { ...d, erpState: 'EXISTS' } : d));
        setSelected(current => current.filter(id => id !== single));
        setFailed(undefined);
        showToast(result.outcome === 'IMPORTED' ? 'Fatura ERP’ye aktarıldı.' : 'Fatura zaten ERP’de kayıtlı.', 'success');
        if (result.outcome === 'IMPORTED') triggerRefresh();
      } else {
        requestId.current ??= crypto.randomUUID();
        const result = await api.queueInvoiceTransfer({ direction: 'outgoing', items, requestId: requestId.current, tenantId: activeTenant.id });
        setJob(result.job);
        setSelected([]);
      }
      setConfirming([]);
    } catch (e) {
      setError((e as Error).message);
      if (single) { setFailed(single); setConfirming([]); }
    } finally { importLock.current = false; setImporting(false); }
  };

  return <section className="e-service-panel" style={{ padding: 20, background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: 12 }}>
    <h2>Entegratördeki Giden Faturalar</h2><p>{activeTenant?.name} · Hızlı Bilişim üzerinden gönderilen belgeleri sorgulayın.</p>
    <form style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 12 }} onSubmit={e => { e.preventDefault(); void load(); }}>
      <label>Başlangıç<input className="form-input" required type="date" value={startDate} max={endDate} disabled={controlsLocked} onChange={e => updateDates({ startDate: e.target.value, endDate })} /></label>
      <label>Bitiş<input className="form-input" required type="date" value={endDate} min={startDate} max={recentInvoiceDates(1).endDate} disabled={controlsLocked} onChange={e => updateDates({ startDate, endDate: e.target.value })} /></label>
      {[90, 180, 365].map(days => <button key={days} type="button" className="btn btn-secondary btn-sm" disabled={controlsLocked} onClick={() => updateDates(recentInvoiceDates(days))}>Son {days} gün</button>)}
      <button className="btn btn-primary" disabled={controlsLocked}>{busy ? 'Sorgulanıyor…' : 'Faturaları getir'}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {queried && !documents.length && <p>Bu tarih aralığında fatura bulunamadı.</p>}
    {canImport && documents.length > 0 && <div className="edonusum-import-actions">
      <button type="button" className="btn btn-secondary btn-sm" disabled={controlsLocked || !ready.length}
        onClick={() => setSelected(selected.length === ready.length ? [] : ready)}>
        {selected.length > 0 && selected.length === ready.length ? 'Seçimi temizle' : 'Bu sayfadaki uygun faturaları seç'}
      </button>
      <button type="button" className="btn btn-primary btn-sm" disabled={controlsLocked || !selected.length}
        onClick={() => begin(selected)}>Seçilenleri aktar ({selected.length})</button>
    </div>}
    {confirming.length > 0 && <div className="card-panel" style={{ padding: 14, marginTop: 12 }}>
      <p><strong>{confirming.length} fatura</strong> ERP satış ve cari alacak kaydı olarak işlenecek. Daha önce alınan ödemeler varsa cari hesabı kontrol edin.</p>
      <button type="button" className="btn btn-primary btn-sm" disabled={importing} onClick={() => void submit()}>
        {importing ? 'Aktarılıyor…' : 'Aktarımı Onayla'}
      </button>{' '}
      <button type="button" className="btn btn-secondary btn-sm" disabled={importing} onClick={() => setConfirming([])}>Vazgeç</button>
    </div>}
    {job && <TransferQueuePanel key={job.id} initial={job} refresh={completed => {
      const done = new Set(completed.filter(entry => entry.direction === 'outgoing').flatMap(entry =>
        entry.results.filter(result => result.outcome === 'imported' || result.outcome === 'done').map(result => result.id)));
      if (!done.size) return;
      setDocuments(current => current.map(d => done.has(d.uuid) ? { ...d, erpState: 'EXISTS' } : d));
      setSelected(current => current.filter(id => !done.has(id)));
      triggerRefresh();
    }} />}
    {documents.length > 0 && <div style={{ overflowX: 'auto', marginTop: 16 }}><table className="data-table" style={{ width: '100%' }}>
      <thead><tr>{canImport && <th>Seçim</th>}<th>Fatura No / ETTN</th><th>Tarih</th><th>Alıcı</th><th>Entegratör Durumu</th><th>ERP Durumu</th></tr></thead>
      <tbody>{visible.map((d, i) => <tr key={`${d.uuid}-${i}`}>
        {canImport && <td>{eligible(d) && <input type="checkbox" aria-label={`${d.number || d.uuid} seç`} disabled={controlsLocked} checked={selected.includes(d.uuid)}
          onChange={event => setSelected(current => event.target.checked ? [...current, d.uuid] : current.filter(id => id !== d.uuid))} />}</td>}
        <td>{d.number || '—'}<small style={{ display: 'block' }}>{d.uuid}</small></td><td>{d.date || '—'}</td><td>{d.receiver || '—'}</td><td>{d.status || 'Bilinmiyor'}</td><td>
        {d.erpState === 'EXISTS' ? 'ERP’de Kayıtlı' : d.erpState === 'CONFLICT' ? 'Kayıt kontrolü gerekli' : d.transferable && canImport ? <button type="button" className="btn btn-secondary btn-sm" disabled={controlsLocked} onClick={() => begin([d.uuid])}>{failed === d.uuid ? 'Tekrar Aktar' : 'ERP’ye Aktar'}</button> : d.transferable ? 'ERP’de Yok' : 'Aktarıma uygun değil'}
      </td></tr>)}</tbody>
    </table></div>}
    {documents.length > pageSize && <div className="edonusum-import-actions">
      <button type="button" className="btn btn-secondary btn-sm" disabled={controlsLocked || page === 0} onClick={() => { setPage(page - 1); setSelected([]); }}>Önceki</button>
      <span>{page + 1} / {Math.ceil(documents.length / pageSize)} · {documents.length} fatura</span>
      <button type="button" className="btn btn-secondary btn-sm" disabled={controlsLocked || (page + 1) * pageSize >= documents.length} onClick={() => { setPage(page + 1); setSelected([]); }}>Sonraki</button>
    </div>}
  </section>;
}
