import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import './ActivityAuditStreamView.css';

const actions: Record<string, string> = {
  CREATE: 'Oluşturma', UPDATE: 'Güncelleme', DELETE: 'Silme', LOGIN: 'Giriş', APPROVE: 'Onaylama',
  REJECT: 'Reddetme', IMPORT: 'Aktarım', UPLOAD: 'Yükleme', SHARE: 'Paylaşım', QUEUED: 'Kuyruğa alındı', COMPLETED: 'Tamamlandı',
};
const modules: Record<string, string> = {
  INVOICE: 'Fatura', FATURA: 'Fatura', CASH: 'Kasa', BANK: 'Banka', CUSTOMER: 'Cari', PRODUCTS: 'Stok',
  CHECKS: 'Çek ve senet', SUPPORT: 'Destek', TRANSFER_QUEUE: 'Toplu aktarım', PLATFORM_NOTICE: 'Firma bildirimi', AUTH: 'Oturum',
};
const time = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Europe/Istanbul' });
const blank = { user: '', action: '', module: '', from: '', to: '' };

function ActivityStream() {
  const [draft, setDraft] = useState(blank);
  const [filters, setFilters] = useState(blank);
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.getActivityLogs>>>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    api.getActivityLogs({ ...filters, page })
      .then(value => { if (active) setResult(value); })
      .catch(error => {
        if (active) { setError(error instanceof Error ? error.message : 'İşlem kayıtları alınamadı.'); setResult(undefined); }
      }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filters, page, revision]);
  const apply = () => { setFilters({ ...draft }); setPage(1); };
  return <section className="audit-stream">
    <header className="audit-stream-header">
      <div><h1>Kullanıcı İzleme</h1><p>Aktif firmadaki işlem kayıtları</p></div>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRevision(value => value + 1)} disabled={loading}><RefreshCw size={15} /> Yenile</button>
    </header>
    <form className="audit-stream-filters" onSubmit={event => { event.preventDefault(); apply(); }}>
      <label htmlFor="audit-user">Kullanıcı</label>
      <input className="form-input" id="audit-user" placeholder="Ad veya kullanıcı kimliği" value={draft.user} maxLength={120} onChange={e => setDraft({ ...draft, user: e.target.value })} />
      <label htmlFor="audit-action">İşlem</label>
      <select id="audit-action" className="form-select" value={draft.action} onChange={e => setDraft({ ...draft, action: e.target.value })}>
        <option value="">Tümü</option>{result?.choices.actions.map(action => <option key={action} value={action}>{actions[action] || action}</option>)}
      </select>
      <label htmlFor="audit-module">Modül</label>
      <select id="audit-module" className="form-select" value={draft.module} onChange={e => setDraft({ ...draft, module: e.target.value })}>
        <option value="">Tümü</option>{result?.choices.modules.map(module => <option key={module} value={module}>{modules[module] || module}</option>)}
      </select>
      <label htmlFor="audit-from">Başlangıç</label>
      <input id="audit-from" className="form-input" type="date" max={draft.to || undefined} value={draft.from} onChange={e => setDraft({ ...draft, from: e.target.value })} />
      <label htmlFor="audit-to">Bitiş</label>
      <input id="audit-to" className="form-input" type="date" min={draft.from || undefined} value={draft.to} onChange={e => setDraft({ ...draft, to: e.target.value })} />
      <div><button className="btn btn-primary" type="submit">Filtrele</button>
        <button className="btn btn-ghost" type="button" onClick={() => { setDraft(blank); setFilters(blank); setPage(1); }}>Temizle</button></div>
    </form>
    {error && <p role="alert">{error}</p>}
    {result?.queueUnavailable && <p role="status">Kuyruk kayıtları şu anda alınamıyor.</p>}
    {loading ? <p role="status">Kayıtlar yükleniyor…</p> : result && (result.rows.length === 0 ? <p>Filtreye uyan kayıt bulunamadı.</p> :
      <div className="audit-stream-table"><table className="data-table">
        <thead><tr><th scope="col">Zaman</th><th scope="col">Kullanıcı</th><th scope="col">İşlem</th><th scope="col">Modül</th><th scope="col">Detay</th></tr></thead>
        <tbody>{result.rows.map(row => <tr key={row.id}>
          <td>{time.format(new Date(row.time))}</td><td>{row.userName}</td><td>{actions[row.action] || row.action}</td><td>{modules[row.module] || row.module}</td>
          <td>{row.summary}{row.document && <small title={row.document}>{row.document}</small>}</td>
        </tr>)}</tbody>
      </table></div>)}
    {result && (result.count > 40 || page > 1) && <div className="audit-stream-pages">
      <button className="btn btn-secondary btn-sm" type="button" disabled={loading || page === 1} onClick={() => setPage(page - 1)}>Önceki</button>
      <span>{page} / {Math.max(1, Math.ceil(result.count / 40))}</span>
      <button className="btn btn-secondary btn-sm" type="button" disabled={loading || page * 40 >= result.count} onClick={() => setPage(page + 1)}>Sonraki</button>
    </div>}
  </section>;
}

export function ActivityAuditStreamView() {
  const { activeTenantId } = useApp();
  return <ActivityStream key={activeTenantId} />;
}
export default ActivityAuditStreamView;
