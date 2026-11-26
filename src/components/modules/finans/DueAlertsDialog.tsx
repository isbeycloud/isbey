import { useEffect, useId, useState } from 'react';
import { Modal } from '../../common/Modal';
import { api } from '../../../services/api';
import type { DueAlert, DueAlertDirection, DueAlertKind, DueAlertResponse, DueAlertState } from '../../../types/dueAlerts';
import './DueAlertsDialog.css';

const states = { overdue: 'Vadesi geçmiş', today: 'Bugün', upcoming: 'Önümüzdeki 7 gün' };
const directions = { collection: 'Tahsilat', payment: 'Ödeme' };
const kinds = { invoice: 'Fatura', check: 'Çek', promissory: 'Senet' };
const dateFormat = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeZone: 'UTC' });

export function DueAlertsDialog({ close, openSource, refreshKey }: {
  close: () => void;
  openSource: (row: DueAlert) => void;
  refreshKey: number;
}) {
  const filterId = useId();
  const [state, setState] = useState<DueAlertState | ''>('');
  const [direction, setDirection] = useState<DueAlertDirection | ''>('');
  const [kind, setKind] = useState<DueAlertKind | ''>('');
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<DueAlertResponse>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let current = true;
    api.getDueAlerts({ state: state || undefined, direction: direction || undefined, kind: kind || undefined, page })
      .then(data => { if (current) { setResult(data); setError(false); } })
      .catch(() => { if (current) { setResult(undefined); setError(true); } });
    return () => { current = false; };
  }, [state, direction, kind, page, retry, refreshKey]);

  return <Modal isOpen onClose={close} title="Ödeme ve tahsilat uyarıları" size="large">
    <div className="due-alerts-filters">
      <div><label htmlFor={`${filterId}-state`}>Vade</label><select id={`${filterId}-state`} className="form-select" value={state} onChange={e => { setResult(undefined); setPage(1); setState(e.target.value as typeof state); }}>
        <option value="">Tümü</option>
        {Object.entries(states).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></div>
      <div><label htmlFor={`${filterId}-direction`}>İşlem</label><select id={`${filterId}-direction`} className="form-select" value={direction} onChange={e => { setResult(undefined); setPage(1); setDirection(e.target.value as typeof direction); }}>
        <option value="">Tümü</option>
        {Object.entries(directions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></div>
      <div><label htmlFor={`${filterId}-kind`}>Belge</label><select id={`${filterId}-kind`} className="form-select" value={kind} onChange={e => { setResult(undefined); setPage(1); setKind(e.target.value as typeof kind); }}>
        <option value="">Tümü</option>
        {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></div>
    </div>
    {error ? <div role="alert">Vade uyarıları alınamadı. <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setError(false); setRetry(retry + 1); }}>Tekrar dene</button></div>
      : !result ? <p role="status">Uyarılar yükleniyor…</p>
      : !result.rows.length ? <p role="status">Bu filtrelere uyan açık vade yok.</p>
      : <div className="due-alerts-table">
        <table className="data-table">
          <thead><tr><th scope="col">Durum</th><th scope="col">Belge ve cari</th><th scope="col">Vade</th><th scope="col">Açık tutar</th></tr></thead>
          <tbody>{result.rows.map(row => <tr key={`${row.kind}-${row.id}`}>
            <td><span data-due-state={row.state}>{states[row.state]}</span></td>
            <td><button type="button" className="due-alerts-link" onClick={() => openSource(row)} title="Belge listesini aç">{row.documentNo}</button>
              <small>{directions[row.direction]} · {kinds[row.kind]} · {row.customerTitle}</small></td>
            <td>{dateFormat.format(new Date(row.dueDate))}</td>
            <td>{row.amount.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {row.currency}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    {result?.rows.some(row => row.kind === 'invoice') && <p className="due-alerts-note">Açık fatura tutarları, faturaya işlenen ödemelere göre hesaplanır.</p>}
    {result && (page > 1 || result.total > 20) && <div className="due-alerts-pagination">
      <button className="btn btn-secondary btn-sm" type="button" disabled={page === 1} onClick={() => { setResult(undefined); setPage(page - 1); }}>Önceki</button>
      <span>Sayfa {page}</span>
      <button className="btn btn-secondary btn-sm" type="button" disabled={page * 20 >= result.total} onClick={() => { setResult(undefined); setPage(page + 1); }}>Sonraki</button>
    </div>}
  </Modal>;
}
