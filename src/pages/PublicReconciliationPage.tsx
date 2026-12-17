import { BrandLogo } from '../components/common/BrandLogo';
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { api } from '../services/api';

/**
 * KARŞI TARAF (public) MUTABAKAT SAYFASI — 2026-12-18
 * ==================================================
 * e-Mutabakat bildirim e-postasındaki `<origin>/mutabakat/<token>` bağlantısıyla
 * açılır. Oturum GEREKMEZ; yalnız 192-bit rastgele token bilen erişir.
 * Beyanı görür; onaylar (CONFIRM) veya itiraz eder (DISPUTE). Karar tek yönlü.
 */
const fmt = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const STATUS_LABELS: Record<string, string> = {
  SENT: 'Onayınız bekleniyor',
  CONFIRMED: 'Onaylandı',
  DISPUTED: 'İtiraz edildi',
};

export const PublicReconciliationPage: React.FC<{ token: string }> = ({ token }) => {
  const [statement, setStatement] = useState<any | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await api.getReconciliationPublic(token);
      setStatement(res.statement);
    } catch (err: any) {
      setError(err.message || 'Mutabakat beyanı bulunamadı veya bağlantı geçersiz.');
    } finally { setLoading(false); }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  const respond = async (decision: 'CONFIRM' | 'DISPUTE') => {
    if (saving) return;
    setSaving(true); setError(null);
    try {
      const res = await api.respondReconciliationPublic(token, { decision, ...(name.trim() ? { name: name.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
      setResult(res.message || (decision === 'CONFIRM' ? 'Mutabakat onaylandı.' : 'Mutabakata itiraz edildi.'));
      await load();
    } catch (err: any) {
      setError(err.message || 'Yanıt kaydedilemedi.');
    } finally { setSaving(false); }
  };

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg-surface-secondary)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '20px', color: 'var(--text-main)', fontFamily: 'system-ui' }}>
      <div style={{ width: '100%', maxWidth: '620px', background: 'var(--bg-surface)', borderRadius: 'var(--radius-lg, 10px)', border: '1px solid var(--border-color)', padding: '32px', boxShadow: 'var(--shadow-xl)' }}>
        <div style={{ textAlign: 'center', marginBottom: '24px' }}>
          <BrandLogo width={260} style={{ marginBottom: 12 }} />
          <p style={{ margin: '4px 0 0', fontSize: 'var(--fs-base, 13px)', color: 'var(--text-muted)' }}>
            Cari Mutabakat Beyanı — Onay Portalı
          </p>
        </div>

        {error && (
          <div role="alert" style={{ background: 'var(--danger-bg)', border: '1px solid var(--danger-border)', borderRadius: 'var(--radius-md, 8px)', padding: '16px', color: 'var(--danger-text)', fontSize: 'var(--fs-base, 13px)', textAlign: 'center', marginBottom: '16px' }}>
            <AlertTriangle size={24} style={{ margin: '0 auto 6px' }} />
            <div>{error}</div>
          </div>
        )}
        {loading && !statement && <p role="status">Beyan açılıyor…</p>}

        {statement && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={{ background: 'var(--bg-surface-secondary)', padding: '18px', borderRadius: 'var(--radius-md, 8px)', border: '1px solid var(--border-color)' }}>
              <h3 style={{ margin: '0 0 6px', fontSize: 'var(--fs-lg, 16px)', fontWeight: 700 }}>{statement.customerTitle}</h3>
              <div style={{ fontSize: 'var(--fs-base, 13px)', color: 'var(--text-muted)' }}>Dönem: {statement.from} – {statement.to}</div>
              <div style={{ marginTop: '8px', fontWeight: 700 }}>{STATUS_LABELS[statement.status] || statement.status}</div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead><tr><th>Para Birimi</th><th>Borç</th><th>Alacak</th><th>Bakiye</th></tr></thead>
                <tbody>
                  {(statement.balances || []).map((b: any) => (
                    <tr key={b.currency}>
                      <td>{b.currency}</td>
                      <td style={{ textAlign: 'right' }}>{fmt(b.debit)}</td>
                      <td style={{ textAlign: 'right' }}>{fmt(b.credit)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>{fmt(b.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {statement.message && <p style={{ fontSize: 'var(--fs-base, 13px)' }}><b>Mesaj:</b> {statement.message}</p>}
              {statement.notes && <p style={{ fontSize: 'var(--fs-base, 13px)' }}><b>Not:</b> {statement.notes}</p>}
            </div>

            {result && <div role="status" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--success-bg, #ecfdf5)', color: 'var(--success-text, #065f46)' }}>{result}</div>}

            {statement.status === 'SENT' && (
              <div style={{ display: 'grid', gap: '10px', borderTop: '1px solid var(--border-color)', paddingTop: '16px' }}>
                <input type="text" className="form-input" maxLength={120} placeholder="Ad Soyad (opsiyonel)" aria-label="Yanıtlayan adı" value={name} onChange={e => setName(e.target.value)} />
                <textarea className="form-input" maxLength={500} rows={2} placeholder="Not (opsiyonel)" aria-label="Yanıt notu" value={note} onChange={e => setNote(e.target.value)} />
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" className="btn btn-success" disabled={saving} onClick={() => void respond('CONFIRM')} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                    <CheckCircle2 size={16} /> Onayla
                  </button>
                  <button type="button" className="btn btn-danger" disabled={saving} onClick={() => void respond('DISPUTE')} style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                    <XCircle size={16} /> İtiraz Et
                  </button>
                </div>
              </div>
            )}
            {statement.respondedAt && (
              <p style={{ fontSize: 'var(--fs-base, 13px)', color: 'var(--text-muted)' }}>
                Yanıt: {new Date(statement.respondedAt).toLocaleString('tr-TR')}{statement.responseNote ? ` — ${statement.responseNote}` : ''}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
