import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Link2, X, AlertTriangle } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';
import type { Customer } from '../../../types';
import type { BalanceClosurePlan, OpenItemsReport, BalanceClosureAllocationInput } from '../../../types/balanceClosing';

/**
 * CARİ BAKİYE KAPAMA PANELİ (2026-12-17 — Logo Cloud uyarlaması)
 * Borç ve alacak hareketlerini eşleştirip kapama belgesi üretir. Cari
 * hareket tutarları ve cari bakiyesi DEĞİŞMEZ; kapama iptal edilince açık
 * kalan tutar geri gelir.
 */

const fmt = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: '12px' };
const th: React.CSSProperties = { padding: '8px 10px', textAlign: 'left', fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '8px 10px', borderBottom: '1px solid var(--border-light)', fontSize: '12px' };
const num: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };

type ManualRow = { debitTxId: string; creditTxId: string; amount: string };

export const BalanceClosingPanel: React.FC<{ customer: Customer }> = ({ customer }) => {
  const { showToast } = useToast();
  const { refreshKey, activeTenantId, triggerRefresh } = useApp();
  const [open, setOpen] = useState<OpenItemsReport | null>(null);
  const [closures, setClosures] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  const [mode, setMode] = useState<'AUTO' | 'MANUAL'>('AUTO');
  const [manualRows, setManualRows] = useState<ManualRow[]>([]);
  const [plan, setPlan] = useState<BalanceClosurePlan | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    void tick;
    setLoading(true); setError('');
    try {
      const [oi, cl] = await Promise.all([api.getOpenItems(customer.id), api.getBalanceClosures({ customerId: customer.id })]);
      setOpen(oi);
      setClosures(cl.closures || []);
    } catch (e) { setError((e as Error).message || 'Açık kalemler yüklenemedi.'); }
    finally { setLoading(false); }
  }, [customer.id, tick]);

  useEffect(() => { void load(); }, [load, refreshKey, activeTenantId]);

  const openDebits = (open?.debits || []).filter(d => d.remainingAmount > 0.005);
  const openCredits = (open?.credits || []).filter(c => c.remainingAmount > 0.005);

  const buildAllocations = (): BalanceClosureAllocationInput[] | undefined => {
    if (mode === 'AUTO') return undefined;
    return manualRows.map(r => ({ debitTxId: r.debitTxId, creditTxId: r.creditTxId, amount: Number(r.amount) }));
  };

  const preview = async () => {
    setError('');
    try {
      const body: any = { customerId: customer.id, date: date || undefined, description: description || undefined };
      if (mode === 'AUTO' && maxAmount.trim() !== '') body.maxAmount = Number(maxAmount);
      if (mode === 'MANUAL') body.allocations = buildAllocations();
      const res = await api.planBalanceClosure(body);
      setPlan(res.plan);
    } catch (e) { setPlan(null); setError((e as Error).message || 'Kapama planı hazırlanamadı.'); }
  };

  const confirm = async () => {
    if (!plan) return;
    setSaving(true); setError('');
    try {
      const body: any = { customerId: customer.id, date: date || undefined, description: description || undefined };
      if (mode === 'AUTO') {
        if (maxAmount.trim() !== '') body.maxAmount = Number(maxAmount);
      } else {
        body.allocations = buildAllocations();
      }
      const res = await api.createBalanceClosure(body);
      showToast(res.message || 'Kapama belgesi oluşturuldu.', 'success');
      setPlan(null); setDescription(''); setMaxAmount(''); setManualRows([]);
      setTick(t => t + 1); triggerRefresh();
    } catch (e) { setError((e as Error).message || 'Kapama belgesi kaydedilemedi.'); }
    finally { setSaving(false); }
  };

  const cancelClosure = async (closure: any) => {
    const reason = window.prompt('İptal gerekçesi (isteğe bağlı):', '');
    if (reason === null) return;
    try {
      const res = await api.cancelBalanceClosure(closure.id, reason || undefined);
      showToast(res.message || 'Kapama belgesi iptal edildi.', 'success');
      setTick(t => t + 1); triggerRefresh();
    } catch (e) { showToast((e as Error).message || 'İptal edilemedi.', 'error'); }
  };

  const addManualRow = () => {
    setManualRows(rows => [...rows, { debitTxId: openDebits[0]?.transactionId || '', creditTxId: openCredits[0]?.transactionId || '', amount: '' }]);
  };

  const remainingOf = (txId: string) => {
    const row = [...(open?.debits || []), ...(open?.credits || [])].find(r => r.transactionId === txId);
    if (!row) return 0;
    const usedByManual = manualRows.reduce((s, r) => s + ((r.debitTxId === txId || r.creditTxId === txId) ? (Number(r.amount) || 0) : 0), 0);
    return Math.max(0, row.remainingAmount - usedByManual);
  };

  return (
    <div data-testid="balance-closing" style={{ display: 'grid', gap: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <h4 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}><Link2 size={15} /> Cari Bakiye Kapama (Borç / Alacak Eşleştirme)</h4>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
      </div>
      <p role="note" style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
        Kapama bir eşleştirme kaydıdır; cari hareket tutarlarını ve güncel bakiyeyi değiştirmez. Kapatılan tutar kalan açık kalemlerden düşülür, iptal edilirse geri gelir.
      </p>
      {error && <div role="alert" style={{ padding: '8px 12px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)', fontSize: '12px' }}><AlertTriangle size={13} style={{ verticalAlign: '-2px' }} /> {error}</div>}
      {loading && !open && <div role="status" style={{ color: 'var(--text-muted)', fontSize: '12px' }}>Açık kalemler yükleniyor…</div>}

      {open && (
        <>
          <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', fontSize: '12px', color: 'var(--text-muted)' }}>
            <span>Açık Borç: <b style={{ color: 'var(--info-text)' }}>{fmt(open.totals.debitRemaining)} {open.currency}</b></span>
            <span>Açık Alacak: <b style={{ color: 'var(--success-text)' }}>{fmt(open.totals.creditRemaining)} {open.currency}</b></span>
            <span>Eşleşen: <b>{fmt(open.totals.matchedAmount)} {open.currency}</b></span>
            <span>Aktif kapama belgesi: <b>{open.activeClosures}</b></span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'auto' }}>
              <div style={{ padding: '6px 10px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>Açık Borç Hareketleri ({openDebits.length})</div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><th style={th}>Tarih</th><th style={th}>Belge</th><th style={{ ...th, textAlign: 'right' }}>Kalan</th></tr></thead>
                <tbody>
                  {openDebits.map(d => <tr key={d.transactionId}><td style={td}>{d.date}</td><td style={td}>{d.documentNo}{d.status === 'PARTIAL' && <span style={{ color: 'var(--warning-text)' }}> (kısmi)</span>}</td><td style={num}>{fmt(d.remainingAmount)}</td></tr>)}
                  {openDebits.length === 0 && <tr><td colSpan={3} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)' }}>Açık borç hareketi yok.</td></tr>}
                </tbody>
              </table>
            </div>
            <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'auto' }}>
              <div style={{ padding: '6px 10px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>Açık Alacak Hareketleri ({openCredits.length})</div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><th style={th}>Tarih</th><th style={th}>Belge</th><th style={{ ...th, textAlign: 'right' }}>Kalan</th></tr></thead>
                <tbody>
                  {openCredits.map(c => <tr key={c.transactionId}><td style={td}>{c.date}</td><td style={td}>{c.documentNo}{c.status === 'PARTIAL' && <span style={{ color: 'var(--warning-text)' }}> (kısmi)</span>}</td><td style={num}>{fmt(c.remainingAmount)}</td></tr>)}
                  {openCredits.length === 0 && <tr><td colSpan={3} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)' }}>Açık alacak hareketi yok.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '10px', display: 'grid', gap: '8px' }}>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              <label style={{ fontSize: '12px' }}>Yöntem
                <select aria-label="Kapama yöntemi" value={mode} onChange={e => { setMode(e.target.value as 'AUTO' | 'MANUAL'); setPlan(null); }} style={{ ...inp, marginLeft: '6px' }}>
                  <option value="AUTO">Otomatik (FIFO)</option><option value="MANUAL">Elle eşleştirme</option>
                </select>
              </label>
              <label style={{ fontSize: '12px' }}>Tarih <input aria-label="Kapama tarihi" type="date" value={date} onChange={e => setDate(e.target.value)} style={inp} /></label>
              {mode === 'AUTO' && <label style={{ fontSize: '12px' }}>Üst Sınır (isteğe bağlı) <input aria-label="Üst sınır" type="number" min="0" step="any" value={maxAmount} onChange={e => setMaxAmount(e.target.value)} style={{ ...inp, width: '110px' }} /></label>}
              <label style={{ fontSize: '12px', flex: '1 1 200px' }}>Açıklama <input aria-label="Kapama açıklaması" value={description} onChange={e => setDescription(e.target.value)} style={{ ...inp, width: '100%' }} /></label>
            </div>

            {mode === 'MANUAL' && (
              <div style={{ display: 'grid', gap: '6px' }}>
                {manualRows.map((row, i) => (
                  <div key={i} style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <select aria-label={`${i + 1}. satır borç hareketi`} value={row.debitTxId} onChange={e => setManualRows(rows => rows.map((r, j) => j === i ? { ...r, debitTxId: e.target.value } : r))} style={{ ...inp, maxWidth: '210px' }}>
                      <option value="">Borç hareketi…</option>
                      {openDebits.map(d => <option key={d.transactionId} value={d.transactionId}>{d.date} · {d.documentNo} · kalan {fmt(remainingOf(d.transactionId))}</option>)}
                    </select>
                    <select aria-label={`${i + 1}. satır alacak hareketi`} value={row.creditTxId} onChange={e => setManualRows(rows => rows.map((r, j) => j === i ? { ...r, creditTxId: e.target.value } : r))} style={{ ...inp, maxWidth: '210px' }}>
                      <option value="">Alacak hareketi…</option>
                      {openCredits.map(c => <option key={c.transactionId} value={c.transactionId}>{c.date} · {c.documentNo} · kalan {fmt(remainingOf(c.transactionId))}</option>)}
                    </select>
                    <input aria-label={`${i + 1}. satır tutar`} type="number" min="0" step="any" placeholder="Tutar" value={row.amount} onChange={e => setManualRows(rows => rows.map((r, j) => j === i ? { ...r, amount: e.target.value } : r))} style={{ ...inp, width: '110px' }} />
                    <button type="button" className="btn btn-secondary btn-sm" aria-label={`${i + 1}. satırı kaldır`} onClick={() => setManualRows(rows => rows.filter((_, j) => j !== i))}><X size={13} /></button>
                  </div>
                ))}
                <div><button type="button" className="btn btn-secondary btn-sm" onClick={addManualRow} disabled={!openDebits.length || !openCredits.length}>+ Eşleştirme Satırı Ekle</button></div>
              </div>
            )}

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={preview} disabled={loading}>Planı Önizle</button>
              <button type="button" className="btn btn-primary btn-sm" onClick={confirm} disabled={!plan || saving || plan.totalAmount <= 0}>{saving ? 'Kaydediliyor…' : 'Kapama Belgesi Oluştur'}</button>
            </div>

            {plan && (
              <div role="status" style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Plan: <b>{plan.allocations.length}</b> eşleştirme · toplam <b>{fmt(plan.totalAmount)} {plan.currency}</b> · kalan borç {fmt(plan.remainingDebit)} · kalan alacak {fmt(plan.remainingCredit)}
              </div>
            )}
          </div>

          <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'auto' }}>
            <div style={{ padding: '6px 10px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>Kapama Belgeleri ({closures.length})</div>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Belge No</th><th style={th}>Tarih</th><th style={th}>Açıklama</th><th style={{ ...th, textAlign: 'right' }}>Tutar</th><th style={th}>Durum</th><th style={th}>İşlem</th></tr></thead>
              <tbody>
                {closures.map(c => (
                  <tr key={c.id}>
                    <td style={{ ...td, fontWeight: 700 }}>{c.documentNo}</td>
                    <td style={td}>{c.date}</td>
                    <td style={td}>{c.description || '—'}</td>
                    <td style={num}>{fmt(c.totalAmount)} {c.currency}</td>
                    <td style={td}>{c.isCancelled ? <span style={{ color: 'var(--danger-text)' }}>İptal</span> : 'Aktif'}</td>
                    <td style={td}>{!c.isCancelled && <button type="button" className="btn btn-secondary btn-sm" onClick={() => cancelClosure(c)}>İptal Et</button>}</td>
                  </tr>
                ))}
                {closures.length === 0 && <tr><td colSpan={6} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)' }}>Henüz kapama belgesi yok.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
