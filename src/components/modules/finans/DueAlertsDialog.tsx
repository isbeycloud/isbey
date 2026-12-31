import { useEffect, useId, useState } from 'react';
import { Modal } from '../../common/Modal';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';
import type { Invoice } from '../../../types';
import type { DueAlert, DueAlertFilters, DueAlertResponse } from '../../../types/dueAlerts';
import './DueAlertsDialog.css';

const states = { overdue: 'Vadesi geçmiş', today: 'Bugün', upcoming: 'Önümüzdeki 7 gün', soon: 'Bugün ve önümüzdeki 7 gün' };
const directions = { collection: 'Tahsilat', payment: 'Ödeme' };
const kinds = { invoice: 'Fatura', check: 'Çek', promissory: 'Senet', instrument: 'Çek ve senet' };
const dateFormat = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeZone: 'UTC' });

export function DueAlertsDialog({ close, openSource, refreshKey, initialFilters = {} }: {
  close: () => void;
  openSource?: (row: DueAlert) => void;
  refreshKey: number;
  initialFilters?: DueAlertFilters;
}) {
  const { openPrintModal } = useApp();
  const { showToast } = useToast();
  const filterId = useId();
  const [state, setState] = useState<NonNullable<DueAlertFilters['state']> | ''>(initialFilters.state ?? '');
  const [direction, setDirection] = useState<NonNullable<DueAlertFilters['direction']> | ''>(initialFilters.direction ?? '');
  const [kind, setKind] = useState<NonNullable<DueAlertFilters['kind']> | ''>(initialFilters.kind ?? '');
  const [document, setDocument] = useState<DueAlert>();
  const [invoice, setInvoice] = useState<Invoice>();
  const [documentError, setDocumentError] = useState(false);
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<DueAlertResponse>();
  const [error, setError] = useState(false);
  const [remindBusy, setRemindBusy] = useState<string | null>(null);
  const [runBusy, setRunBusy] = useState(false);

  const sendReminder = async (alert: DueAlert) => {
    if (remindBusy) return;
    setRemindBusy(alert.id);
    try {
      const res = await api.sendDueReminder({ id: alert.id, kind: alert.kind });
      showToast(res.message, res.success ? 'success' : 'warning');
    } catch (err: any) {
      showToast(err.message || 'Hatırlatma gönderilemedi.', 'error');
    } finally {
      setRemindBusy(null);
    }
  };

  const runAllReminders = async () => {
    if (runBusy) return;
    setRunBusy(true);
    try {
      const res = await api.runDueReminders();
      showToast(res.message, 'success');
    } catch (err: any) {
      showToast(err.message || 'Vade hatırlatmaları çalıştırılamadı.', 'error');
    } finally {
      setRunBusy(false);
    }
  };
  useEffect(() => {
    const controller = new AbortController();
    api.getDueAlerts({ state: state || undefined, direction: direction || undefined, kind: kind || undefined, customerId: initialFilters.customerId, page }, controller.signal)
      .then(data => { if (!controller.signal.aborted) { setResult(data); setError(false); } })
      .catch(() => { if (!controller.signal.aborted) { setResult(undefined); setError(true); } });
    return () => controller.abort();
  }, [state, direction, kind, initialFilters.customerId, page, retry, refreshKey]);

  useEffect(() => {
    if (document?.kind !== 'invoice') return;
    const controller = new AbortController();
    api.getInvoice(document.id, controller.signal)
      .then(result => { if (!controller.signal.aborted) setInvoice(result.invoice); })
      .catch(() => { if (!controller.signal.aborted) setDocumentError(true); });
    return () => controller.abort();
  }, [document]);

  if (document) return <Modal isOpen onClose={close} title={`${kinds[document.kind]} · ${document.documentNo}`} size="large"
    footer={<><button className="btn btn-secondary" type="button" onClick={() => { setDocument(undefined); setInvoice(undefined); setDocumentError(false); }}>Vade listesine dön</button>
      {document.direction === 'collection' && <button type="button" className="btn btn-primary" disabled={remindBusy === document.id} onClick={() => void sendReminder(document)}>{remindBusy === document.id ? 'Gönderiliyor…' : 'Hatırlatma E-postası Gönder'}</button>}
      {invoice && <button className="btn btn-primary" type="button" onClick={() => openPrintModal('A4_INVOICE', invoice.invoiceNo, invoice)}>Faturayı önizle</button>}</>}>
    <p><strong>{document.customerTitle}</strong> · {directions[document.direction]}</p>
    <p>{states[document.state]} · {dateFormat.format(new Date(document.dueDate))}</p>
    <p>Açık tutar <strong>{document.amount.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {document.currency}</strong></p>
    {document.kind === 'invoice' && !invoice && <p role="status">{documentError ? 'Faturanın ayrıntıları alınamadı.' : 'Fatura ayrıntıları yükleniyor…'}</p>}
    {invoice && <div className="due-alerts-table"><table className="data-table">
      <thead><tr><th scope="col">Ürün / hizmet</th><th scope="col">Miktar</th><th scope="col">Tutar</th></tr></thead>
      <tbody>{(invoice.items ?? []).map((item, index) => <tr key={index}><td>{item.productName}</td><td>{item.quantity} {item.unit}</td><td>{(item.lineGrandTotal ?? item.lineTotal).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {document.currency}</td></tr>)}</tbody>
    </table></div>}
  </Modal>;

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
    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px' }}>
      <button type="button" className="btn btn-secondary btn-sm" disabled={runBusy} onClick={() => void runAllReminders()}>{runBusy ? 'Çalışıyor…' : 'Açık Tahsilat Vadelerine Hatırlatma Gönder'}</button>
      <span role="status" style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Cari e-postasına belge+vade başına tek hatırlatma gider.</span>
    </div>
    {error ? <div role="alert">Vade uyarıları alınamadı. <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setError(false); setRetry(retry + 1); }}>Tekrar dene</button></div>
      : !result ? <p role="status">Uyarılar yükleniyor…</p>
      : !result.rows.length ? <p role="status">Bu filtrelere uyan açık vade yok.</p>
      : <div className="due-alerts-table">
        <table className="data-table">
          <thead><tr><th scope="col">Durum</th><th scope="col">Belge ve cari</th><th scope="col">Vade</th><th scope="col">Açık tutar</th></tr></thead>
          <tbody>{result.rows.map(row => <tr key={`${row.kind}-${row.id}`}>
            <td><span data-due-state={row.state}>{states[row.state]}</span></td>
            <td><button type="button" className="due-alerts-link" onClick={() => openSource ? openSource(row) : setDocument(row)}>{row.documentNo}</button>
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
