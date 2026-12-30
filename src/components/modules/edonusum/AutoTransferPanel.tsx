import { useEffect, useState } from 'react';
import { Play, RefreshCw } from 'lucide-react';
import { api } from '../../../services/api';
import type { AutoTransferPanel as AutoTransferPanelData, AutoTransferPanelRow } from '../../../types/invoiceTransfer';
import { Modal } from '../../common/Modal';

const money = (row: AutoTransferPanelRow) => row.amount == null
  ? '—'
  : `${row.amount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ${row.currency === 'TRY' ? '₺' : row.currency}`;

const fmtDate = (value: string) => /^\d{4}-\d{2}-\d{2}/.test(value)
  ? value.slice(0, 10).split('-').reverse().join('.')
  : value || '—';

function PanelList({ title, rows, empty, badge }: {
  title: string; rows: AutoTransferPanelRow[]; empty: string; badge: string;
}) {
  return <section aria-label={title}>
    <h3 style={{ margin: '14px 0 6px' }}>{title} <span className={`badge badge-${badge}`}>{rows.length}</span></h3>
    {rows.length === 0
      ? <p role="status" style={{ color: 'var(--text-muted)' }}>{empty}</p>
      : <div className="e-service-table-wrap"><table className="e-service-table">
          <thead><tr><th scope="col">Belge</th><th scope="col">Tarih</th><th scope="col">Karşı taraf</th><th scope="col">Tutar</th><th scope="col">Durum</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.id}>
            <td><strong>{row.number}</strong>{row.purchaseNo && <small className="provider-ettn">Alış: {row.purchaseNo}</small>}</td>
            <td>{fmtDate(row.date)}</td>
            <td>{row.supplier}</td>
            <td>{money(row)}</td>
            <td>{row.issue || '—'}</td>
          </tr>)}</tbody>
        </table></div>}
  </section>;
}

/**
 * Otomatik aktarım kontrol paneli penceresi (2026-12-30).
 * Aktarılan / sorun veren / eşleştirme bekleyen / hazır belgeler + anahtar.
 */
export function AutoTransferPanel({ open, onClose, onChanged }: {
  open: boolean; onClose: () => void; onChanged?: () => void;
}) {
  const [panel, setPanel] = useState<AutoTransferPanelData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const load = async (signal?: AbortSignal) => {
    try {
      const result = await api.getAutoTransferPanel(signal);
      if (!signal?.aborted) {
        setPanel(result.panel);
        setError('');
      }
    } catch (reason) {
      if (!signal?.aborted) setError(reason instanceof Error ? reason.message : 'Kontrol paneli yüklenemedi.');
    }
  };

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setPanel(null);
    setNotice('');
    void load(controller.signal);
    return () => controller.abort();
  }, [open]);

  const toggle = async () => {
    if (!panel || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.setAutoTransfer(!panel.enabled);
      setNotice(result.message);
      await load();
      onChanged?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Anahtar güncellenemedi.');
    } finally {
      setBusy(false);
    }
  };

  const runNow = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api.runAutoTransferNow();
      setNotice(result.skipped ? result.summary || 'Otomatik aktarım kapalı; önce anahtarı açın.' : result.summary);
      if (result.panel) setPanel(result.panel);
      else await load();
      onChanged?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Otomatik aktarım koşusu tamamlanamadı.');
    } finally {
      setBusy(false);
    }
  };

  return <Modal isOpen={open} onClose={onClose} title="Otomatik aktarım kontrol paneli" size="large"
    footer={<>
      <button type="button" className="btn btn-secondary" onClick={() => void load()} disabled={busy}>
        <RefreshCw size={14} /> Yenile
      </button>
      <button type="button" className="btn btn-primary" onClick={() => void runNow()} disabled={busy || !panel?.enabled}>
        <Play size={14} /> {busy ? 'Çalışıyor…' : 'Şimdi çalıştır'}
      </button>
    </>}>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!panel && !error && <p role="status">Kontrol paneli yükleniyor…</p>}
    {panel && <>
      <div className="e-service-toolbar" role="group" aria-label="Otomatik aktarım anahtarı">
        <button type="button" role="switch" aria-checked={panel.enabled} aria-label="Otomatik fatura aktarımı"
          className={`btn btn-sm ${panel.enabled ? 'btn-primary' : 'btn-secondary'}`} disabled={busy} onClick={() => void toggle()}>
          Otomatik aktarım: {panel.enabled ? 'Aktif' : 'Pasif'}
        </button>
        <span aria-live="polite" style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
          {panel.enabled
            ? 'Açıkken sistem 15 dakikada bir gelen faturaları eşitler ve hazır belgeleri içe aktarır.'
            : 'Kapalıyken otomatik aktarım çalışmaz; belgeler yalnız elle aktarılır.'}
        </span>
      </div>
      {panel.lastSummary && <p role="status">Son koşu: {panel.lastSummary}{panel.lastRunAt ? ` (${fmtDate(panel.lastRunAt)} ${panel.lastRunAt.slice(11, 16)})` : ''}</p>}
      <PanelList title="Aktarılanlar" rows={panel.imported} badge="success" empty="Henüz aktarılan belge yok." />
      <PanelList title="Sorun verenler" rows={panel.problems} badge="danger" empty="Sorunlu belge yok." />
      <PanelList title="Eşleştirme bekleyenler" rows={panel.waiting} badge="warning" empty="Eşleştirme bekleyen belge yok." />
      <PanelList title="Aktarıma hazır" rows={panel.ready} badge="info" empty="Hazır belge yok; bir sonraki otomatik koşuda aktarılır." />
    </>}
  </Modal>;
}
