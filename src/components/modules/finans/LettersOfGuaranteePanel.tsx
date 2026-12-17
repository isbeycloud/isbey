import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, ShieldCheck, AlertTriangle, X } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';

/**
 * TEMİNAT MEKTUPLARI PANELİ (2026-12-16 — Logo Cloud uyarlaması)
 * Alınan / verilen teminat mektuplarının takibi: kayıt, durum geçişi
 * (iade / nakde çevirme / iptal), süre uyarısı. Cari/kasa/muhasebe bakiyesi
 * DEĞİŞTİRMEZ — takip kaydıdır.
 */

type Direction = 'RECEIVED' | 'ISSUED';
type Status = 'ACTIVE' | 'RETURNED' | 'CASHED' | 'CANCELLED';

const STATUS_LABELS: Record<Status, string> = { ACTIVE: 'Yürürlükte', RETURNED: 'İade Edildi', CASHED: 'Nakde Çevrildi', CANCELLED: 'İptal' };
const TYPE_LABELS: Record<string, string> = { TEMINAT_MEKTUBU: 'Teminat Mektubu', BANKA_TEMINAT_MEKTUBU: 'Banka Teminat Mektubu', BANKA_TEMINATI: 'Banka Teminatı', KEFALET_SENEDI: 'Kefalet Senedi' };
const fmt = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: '12px' };
const th: React.CSSProperties = { padding: '10px 12px', textAlign: 'left', fontSize: '12px', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 12px', borderBottom: '1px solid var(--border-light)', fontSize: '13px' };
const num: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };

const emptyForm = () => ({
  direction: 'RECEIVED' as Direction, type: 'TEMINAT_MEKTUBU', amount: '', currency: 'TRY',
  issueDate: new Date().toISOString().slice(0, 10), expiryDate: '', bankName: '', branchName: '',
  relatedInvoiceNo: '', notes: '',
});

export const LettersOfGuaranteePanel: React.FC = () => {
  const { showToast } = useToast();
  const { refreshKey, activeTenantId, triggerRefresh } = useApp();
  const [data, setData] = useState<{ letters: any[]; totals: any; byCurrency: any[]; today: string } | null>(null);
  const [direction, setDirection] = useState<'ALL' | Direction>('ALL');
  const [status, setStatus] = useState<'ALL' | Status>('ALL');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    void tick;
    setLoading(true); setError('');
    try {
      const res = await api.getLettersOfGuarantee({ direction: direction === 'ALL' ? undefined : direction, status: status === 'ALL' ? undefined : status });
      setData({ letters: res.letters || [], totals: res.totals, byCurrency: res.byCurrency || [], today: res.today });
    } catch (e) { setError((e as Error).message || 'Teminat mektupları yüklenemedi.'); }
    finally { setLoading(false); }
  }, [direction, status, tick]);

  useEffect(() => { void load(); }, [load, refreshKey, activeTenantId]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setSaving(true);
    try {
      await api.createLetterOfGuarantee({
        direction: form.direction, type: form.type, amount: Number(form.amount), currency: form.currency,
        issueDate: form.issueDate, expiryDate: form.expiryDate, bankName: form.bankName || undefined,
        branchName: form.branchName || undefined, relatedInvoiceNo: form.relatedInvoiceNo || undefined, notes: form.notes || undefined,
      });
      showToast('Teminat mektubu kaydedildi.', 'success');
      setShowForm(false); setForm(emptyForm()); setTick(t => t + 1); triggerRefresh();
    } catch (err) { showToast((err as Error).message, 'error'); } finally { setSaving(false); }
  };

  const changeStatus = async (row: any, target: Status) => {
    try {
      await api.updateLetterOfGuaranteeStatus(row.id, target);
      showToast(`Durum: ${STATUS_LABELS[target]}.`, 'success'); setTick(t => t + 1);
    } catch (err) { showToast((err as Error).message, 'error'); }
  };

  const remove = async (row: any) => {
    try { await api.deleteLetterOfGuarantee(row.id); showToast('Kayıt silindi.', 'success'); setTick(t => t + 1); }
    catch (err) { showToast((err as Error).message, 'error'); }
  };

  return (
    <div data-testid="letters-of-guarantee" style={{ display: 'grid', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <select aria-label="Yön filtresi" value={direction} onChange={e => setDirection(e.target.value as 'ALL' | Direction)} style={inp}>
            <option value="ALL">Alınan + Verilen</option><option value="RECEIVED">Alınan</option><option value="ISSUED">Verilen</option>
          </select>
          <select aria-label="Durum filtresi" value={status} onChange={e => setStatus(e.target.value as 'ALL' | Status)} style={inp}>
            <option value="ALL">Tüm durumlar</option>{(Object.keys(STATUS_LABELS) as Status[]).map(k => <option key={k} value={k}>{STATUS_LABELS[k]}</option>)}
          </select>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowForm(true)}><Plus size={14} /> Teminat Mektubu Ekle</button>
      </div>

      {error && <div role="alert" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)' }}>{error}</div>}

      {data && (
        <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', fontSize: '12px', color: 'var(--text-muted)' }}>
          <span><b>{data.totals.count}</b> kayıt</span>
          {data.byCurrency.map((c: any) => (
            <span key={c.currency}>Alınan <b>{fmt(c.receivedAmount)} {c.currency}</b> · Verilen <b>{fmt(c.issuedAmount)} {c.currency}</b></span>
          ))}
          {data.totals.expiredCount > 0 && <span style={{ color: 'var(--warning-text)', fontWeight: 700 }}><AlertTriangle size={12} style={{ verticalAlign: '-2px' }} /> {data.totals.expiredCount} süresi geçmiş yürürlükteki mektup</span>}
        </div>
      )}

      {data && (
        <div style={{ background: 'var(--bg-surface)', borderRadius: '10px', border: '1px solid var(--border-color)', overflow: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
              <th style={th}>Yön</th><th style={th}>Tür</th><th style={th}>Banka</th><th style={th}>Cari / İlgili</th>
              <th style={{ ...th, textAlign: 'right' }}>Tutar</th><th style={th}>Düzenleme</th><th style={th}>Bitiş</th><th style={th}>Durum</th><th style={th}>İşlem</th>
            </tr></thead>
            <tbody>
              {data.letters.map((l: any) => (
                <tr key={l.id}>
                  <td style={td}>{l.direction === 'RECEIVED' ? 'Alınan' : 'Verilen'}</td>
                  <td style={td}>{TYPE_LABELS[l.type] || l.type}</td>
                  <td style={td}>{l.bankName || '—'}{l.branchName ? ` / ${l.branchName}` : ''}</td>
                  <td style={td}>{l.customerTitle || l.relatedInvoiceNo || '—'}</td>
                  <td style={{ ...num, fontWeight: 700 }}>{fmt(l.amount)} {l.currency}</td>
                  <td style={td}>{l.issueDate}</td>
                  <td style={td}>{l.expiryDate}{l.expired && <span style={{ marginLeft: '6px', color: 'var(--warning-text)', fontWeight: 700 }}>SÜRESİ GEÇTİ</span>}</td>
                  <td style={td}>{STATUS_LABELS[l.status as Status] || l.status}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    {l.status === 'ACTIVE' && <>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => changeStatus(l, 'RETURNED')}>İade Edildi</button>
                      <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: '4px' }} onClick={() => changeStatus(l, 'CASHED')}>Nakde Çevrildi</button>
                      <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: '4px' }} onClick={() => changeStatus(l, 'CANCELLED')}>İptal</button>
                    </>}
                    {l.status !== 'ACTIVE' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => remove(l)}>Sil</button>}
                  </td>
                </tr>
              ))}
              {data.letters.length === 0 && !loading && <tr><td colSpan={9} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '26px' }}>Bu filtrede teminat mektubu kaydı yok.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {showForm && (
        <div className="modal-overlay" onClick={() => setShowForm(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div role="dialog" aria-modal="true" aria-label="Teminat Mektubu Ekle" onClick={e => e.stopPropagation()} style={{ background: 'var(--bg-surface)', borderRadius: '12px', padding: '18px', width: 'min(620px, 95vw)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '16px', display: 'flex', alignItems: 'center', gap: '6px' }}><ShieldCheck size={17} /> Teminat Mektubu Ekle</h3>
              <button type="button" aria-label="Kapat" onClick={() => setShowForm(false)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}><X size={18} /></button>
            </div>
            <form onSubmit={save} style={{ display: 'grid', gap: '10px', gridTemplateColumns: '1fr 1fr' }}>
              <label>Yön<select aria-label="Yön" value={form.direction} onChange={e => setForm({ ...form, direction: e.target.value as Direction })} style={{ ...inp, width: '100%' }}><option value="RECEIVED">Alınan</option><option value="ISSUED">Verilen</option></select></label>
              <label>Tür<select aria-label="Tür" value={form.type} onChange={e => setForm({ ...form, type: e.target.value })} style={{ ...inp, width: '100%' }}>{Object.entries(TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label>Tutar<input aria-label="Tutar" type="number" min="0" step="any" required value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} style={{ ...inp, width: '100%' }} /></label>
              <label>Para Birimi<select aria-label="Para birimi" value={form.currency} onChange={e => setForm({ ...form, currency: e.target.value })} style={{ ...inp, width: '100%' }}><option>TRY</option><option>USD</option><option>EUR</option><option>GBP</option></select></label>
              <label>Düzenleme Tarihi<input aria-label="Düzenleme tarihi" type="date" required value={form.issueDate} onChange={e => setForm({ ...form, issueDate: e.target.value })} style={{ ...inp, width: '100%' }} /></label>
              <label>Bitiş Tarihi<input aria-label="Bitiş tarihi" type="date" required value={form.expiryDate} onChange={e => setForm({ ...form, expiryDate: e.target.value })} style={{ ...inp, width: '100%' }} /></label>
              <label>Banka<input aria-label="Banka" value={form.bankName} onChange={e => setForm({ ...form, bankName: e.target.value })} style={{ ...inp, width: '100%' }} /></label>
              <label>Şube<input aria-label="Şube" value={form.branchName} onChange={e => setForm({ ...form, branchName: e.target.value })} style={{ ...inp, width: '100%' }} /></label>
              <label>İlgili Fatura No<input aria-label="İlgili fatura no" value={form.relatedInvoiceNo} onChange={e => setForm({ ...form, relatedInvoiceNo: e.target.value })} style={{ ...inp, width: '100%' }} /></label>
              <label>Not<input aria-label="Not" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} style={{ ...inp, width: '100%' }} /></label>
              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>Vazgeç</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Kaydediliyor…' : 'Kaydet'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
