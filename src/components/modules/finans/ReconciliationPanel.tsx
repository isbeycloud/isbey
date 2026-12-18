import React, { useEffect, useState } from 'react';
import { Plus, RefreshCw, Send, XCircle, Copy } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';

/**
 * CARİ MUTABAKAT BEYANLARI / e-MUTABAKAT PANELİ (2026-12-17 — Logo Cloud uyarlaması)
 * Logo Cloud "Online Mutabakat" eklentisi: bir cari için tarih aralığındaki
 * bakiyeyi dondurup beyan üretir; beyan gönderilince karşı taraf public
 * bağlantıyla onaylar veya itiraz eder. CARİ BAKİYE DEĞİŞMEZ — takip kaydıdır.
 */

type Status = 'DRAFT' | 'SENT' | 'CONFIRMED' | 'DISPUTED' | 'CANCELLED';
const STATUS_LABELS: Record<Status, string> = { DRAFT: 'Taslak', SENT: 'Gönderildi', CONFIRMED: 'Onaylandı', DISPUTED: 'İtirazlı', CANCELLED: 'İptal' };
const STATUS_COLOR: Record<Status, string> = { DRAFT: 'var(--text-muted)', SENT: 'var(--info)', CONFIRMED: 'var(--success-text)', DISPUTED: 'var(--warning-text)', CANCELLED: 'var(--danger-text)' };
const fmt = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: '12px' };
const th: React.CSSProperties = { padding: '10px 12px', textAlign: 'left', fontSize: '12px', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 12px', borderBottom: '1px solid var(--border-light)', fontSize: '13px' };
const num: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const card: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: '10px', border: '1px solid var(--border-color)', overflow: 'auto' };

const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10); };
const today = () => new Date().toISOString().slice(0, 10);

export const ReconciliationPanel: React.FC = () => {
  const { showToast } = useToast();
  const { refreshKey, activeTenantId, triggerRefresh } = useApp();
  const [data, setData] = useState<{ statements: any[]; summary: any } | null>(null);
  const [customers, setCustomers] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ customerId: '', from: monthStart(), to: today(), message: '' });

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const load = async () => {
      try {
        const res = await api.getReconciliationStatements();
        if (!active) return;
        const statements = res.statements || [];
        setData({ statements, summary: res.summary });
        if (statements.some(s => s.status === 'SENT' && s.emailStatus === 'QUEUED')) {
          timer = window.setTimeout(load, 30_000);
        }
      } catch (e) {
        if (active) setError((e as Error).message || 'Mutabakat beyanları yüklenemedi.');
      } finally { if (active) setLoading(false); }
    };
    setData(null); setLoading(true); setError('');
    void load();
    return () => { active = false; window.clearTimeout(timer); };
  }, [tick, refreshKey, activeTenantId]);

  useEffect(() => {
    if (!showForm) return;
    api.getCustomers().then(res => setCustomers((res as any).customers || [])).catch(() => setCustomers([]));
  }, [showForm]);

  const create = async () => {
    if (!form.customerId) { showToast('Cari seçin.', 'warning'); return; }
    setSaving(true);
    try {
      const res = await api.createReconciliationStatement({ customerId: form.customerId, from: form.from, to: form.to, ...(form.message ? { message: form.message } : {}) });
      showToast(res.message || 'Beyan oluşturuldu.', 'success');
      setShowForm(false); setForm({ customerId: '', from: monthStart(), to: today(), message: '' });
      setTick(t => t + 1); triggerRefresh();
    } catch (e) { showToast((e as Error).message || 'Beyan oluşturulamadı.', 'error'); }
    finally { setSaving(false); }
  };

  const send = async (id: string) => {
    try {
      const res = await api.sendReconciliationStatement(id);
      showToast(res.message || 'Beyan yanıt bekliyor.', res.statement?.emailStatus === 'SENT' ? 'success' : 'warning');
      if (res.statement?.publicToken) {
        const url = `${window.location.origin}/mutabakat/${res.statement.publicToken}`;
        try { await navigator.clipboard.writeText(url); showToast('Karşı taraf bağlantısı panoya kopyalandı.', 'success'); } catch { /* pano yoksa sessiz */ }
      }
      setTick(t => t + 1); triggerRefresh();
    } catch (e) { showToast((e as Error).message || 'Gönderilemedi.', 'error'); }
  };

  const cancel = async (id: string) => {
    try {
      const res = await api.cancelReconciliationStatement(id);
      showToast(res.message || 'İptal edildi.', 'success');
      setTick(t => t + 1); triggerRefresh();
    } catch (e) { showToast((e as Error).message || 'İptal edilemedi.', 'error'); }
  };

  return (
    <div data-testid="reconciliation-panel" style={{ display: 'grid', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <span style={{ fontWeight: 700 }}>Cari Mutabakat Beyanları (e-Mutabakat)</span>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowForm(s => !s)}><Plus size={13} /> Yeni Beyan</button>
        </div>
      </div>
      {error && <div role="alert" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)' }}>{error}</div>}

      {showForm && (
        <div style={{ ...card, padding: '12px', display: 'grid', gap: '10px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
            <label style={{ fontSize: '12px', display: 'grid', gap: '4px' }}>Cari
              <select className="form-select" aria-label="Mutabakat carisi" value={form.customerId} onChange={e => setForm(f => ({ ...f, customerId: e.target.value }))}>
                <option value="">— Cari seçin —</option>
                {customers.map(c => <option key={c.id} value={c.id}>{c.code} · {c.title}</option>)}
              </select>
            </label>
            <label style={{ fontSize: '12px', display: 'grid', gap: '4px' }}>Başlangıç
              <input type="date" aria-label="Mutabakat başlangıç" style={inp} value={form.from} onChange={e => setForm(f => ({ ...f, from: e.target.value }))} />
            </label>
            <label style={{ fontSize: '12px', display: 'grid', gap: '4px' }}>Bitiş
              <input type="date" aria-label="Mutabakat bitiş" style={inp} value={form.to} onChange={e => setForm(f => ({ ...f, to: e.target.value }))} />
            </label>
          </div>
          <label style={{ fontSize: '12px', display: 'grid', gap: '4px' }}>Karşı tarafa mesaj (opsiyonel)
            <input type="text" className="form-input" aria-label="Mutabakat mesajı" value={form.message} onChange={e => setForm(f => ({ ...f, message: e.target.value }))} />
          </label>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void create()} disabled={saving}>Beyanı Oluştur</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowForm(false)}>Vazgeç</button>
          </div>
        </div>
      )}

      {data && data.statements.length > 0 && (
        <div style={card}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
              <th style={th}>Cari</th><th style={th}>Dönem</th><th style={th}>Bakiye</th><th style={th}>Hareket</th><th style={th}>Durum</th><th style={th}>İşlem</th>
            </tr></thead>
            <tbody>
              {data.statements.map((s: any) => (
                <tr key={s.id}>
                  <td style={td}>{s.customerTitle}</td>
                  <td style={td}>{s.from} – {s.to}</td>
                  <td style={num}>{((s.balances || []) as any[]).map(b => `${fmt(b.balance)} ${b.currency}`).join(' · ') || '—'}</td>
                  <td style={num}>{s.movementCount}</td>
                  <td style={{ ...td, fontWeight: 700, color: STATUS_COLOR[s.status as Status] || undefined }}>
                    {STATUS_LABELS[s.status as Status] || s.status}
                    {s.emailStatus && (
                      <div style={{ fontWeight: 400, fontSize: '11px', color: s.emailStatus === 'SENT' ? 'var(--success-text)' : s.emailStatus === 'FAILED' ? 'var(--danger-text)' : 'var(--warning-text)' }} title={s.emailLastError || ''}>
                        {s.emailStatus === 'SENT' ? `E-posta: gönderildi (${s.emailTo || ''})` : s.emailStatus === 'QUEUED' ? `E-posta: kuyrukta (${s.emailTo || ''})` : 'E-posta: gönderilemedi'}
                      </div>
                    )}
                  </td>
                  <td style={{ ...td, display: 'flex', gap: '6px' }}>
                    {s.status === 'DRAFT' && <button type="button" className="btn btn-primary btn-sm" onClick={() => void send(s.id)}><Send size={12} /> Gönder</button>}
                    {['DRAFT', 'SENT', 'CONFIRMED', 'DISPUTED'].includes(s.status) && <button type="button" className="btn btn-secondary btn-sm" onClick={() => void cancel(s.id)}><XCircle size={12} /> İptal</button>}
                    {s.status === 'SENT' && <button type="button" className="btn btn-secondary btn-sm" title="Karşı taraf bağlantısını kopyala" onClick={() => { void navigator.clipboard?.writeText(`${window.location.origin}/mutabakat/${s.publicToken}`).then(() => showToast('Bağlantı kopyalandı.', 'success'), () => showToast('Kopyalanamadı.', 'warning')); }}><Copy size={12} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.statements.length === 0 && !loading && (
        <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>Henüz mutabakat beyanı yok. "Yeni Beyan" ile başlayın.</div>
      )}
    </div>
  );
};
