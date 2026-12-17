import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, AlertTriangle, FileDiff } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';

/**
 * SAYIM FARKI FİŞLERİ (2026-12-17 — Logo Cloud uyarlaması)
 * Tamamlanmış stok sayımlarından fark fişi üretir: fazla → GİRİŞ, eksik →
 * ÇIKIŞ düzeltme hareketi. "Yalnız fiş" seçilirse hareketler sonradan
 * "Hareketleri Uygula" ile tek seferde yazılır. Aynı sayım için ikinci fiş yok.
 */

const fmt = (n: number) => (Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString('tr-TR', { maximumFractionDigits: 3 });
const fmt2 = (n: number) => (Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: '12px' };
const th: React.CSSProperties = { padding: '10px 12px', textAlign: 'left', fontSize: '12px', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 12px', borderBottom: '1px solid var(--border-light)', fontSize: '13px' };
const num: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const card: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: '10px', border: '1px solid var(--border-color)', overflow: 'auto' };

export const CountVarianceSlipsTab: React.FC = () => {
  const { showToast } = useToast();
  const { refreshKey, activeTenantId, triggerRefresh } = useApp();
  const [counts, setCounts] = useState<any[]>([]);
  const [slips, setSlips] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [countId, setCountId] = useState('');
  const [applyNow, setApplyNow] = useState(true);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async () => {
    void tick;
    setLoading(true); setError('');
    try {
      const [c, s] = await Promise.all([api.getStockCounts(), api.getStockCountVarianceSlips()]);
      setCounts((c.stockCounts || []).filter((x: any) => x.status === 'COMPLETED'));
      setSlips(s.slips || []);
    } catch (e) { setError((e as Error).message || 'Sayım farkı fişleri yüklenemedi.'); }
    finally { setLoading(false); }
  }, [tick]);

  useEffect(() => { void load(); }, [load, refreshKey, activeTenantId]);

  const slipByCount = new Map(slips.map((s: any) => [s.stockCountId, s]));
  const eligible = counts.filter((c: any) => !slipByCount.has(c.id));

  const create = async () => {
    if (!countId) { showToast('Bir sayım seçin.', 'warning'); return; }
    setSaving(true);
    try {
      const res = await api.createStockCountVarianceSlip({ stockCountId: countId, applyMovements: applyNow, notes: notes || undefined });
      showToast(res.message || 'Fark fişi oluşturuldu.', 'success');
      setCountId(''); setNotes(''); setTick(t => t + 1); triggerRefresh();
    } catch (e) { showToast((e as Error).message || 'Fark fişi oluşturulamadı.', 'error'); }
    finally { setSaving(false); }
  };

  const applyMovements = async (slip: any) => {
    try {
      const res = await api.applyStockCountVarianceSlip(slip.id);
      showToast(res.message || 'Hareketler uygulandı.', 'success');
      setTick(t => t + 1); triggerRefresh();
    } catch (e) { showToast((e as Error).message || 'Hareketler uygulanamadı.', 'error'); }
  };

  return (
    <div data-testid="count-variance-slips" style={{ display: 'grid', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <h4 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}><FileDiff size={15} /> Sayım Farkı Fişleri</h4>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
      </div>
      <p role="note" style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
        Tamamlanmış sayımdan fark fişi üretir: fazla satır stoğa GİRİŞ, eksik satır ÇIKIŞ düzeltme hareketi yazar. Aynı sayım için ikinci fiş üretilmez.
      </p>
      {error && <div role="alert" style={{ padding: '8px 12px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)', fontSize: '12px' }}><AlertTriangle size={13} style={{ verticalAlign: '-2px' }} /> {error}</div>}

      <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', padding: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
        <label style={{ fontSize: '12px' }}>Sayım
          <select aria-label="Sayım fişi" value={countId} onChange={e => setCountId(e.target.value)} style={{ ...inp, marginLeft: '4px', maxWidth: '340px' }}>
            <option value="">Tamamlanmış sayım seçin…</option>
            {eligible.map((c: any) => <option key={c.id} value={c.id}>{c.countNumber} · {c.warehouseName} · {c.completedAt?.slice(0, 10) || c.createdAt?.slice(0, 10)}</option>)}
          </select>
        </label>
        <label style={{ fontSize: '12px', display: 'flex', gap: '4px', alignItems: 'center' }}>
          <input type="checkbox" checked={applyNow} onChange={e => setApplyNow(e.target.checked)} /> Stok hareketlerini hemen uygula
        </label>
        <label style={{ fontSize: '12px', flex: '1 1 180px' }}>Not
          <input aria-label="Fark fişi notu" value={notes} onChange={e => setNotes(e.target.value)} style={{ ...inp, width: '100%' }} />
        </label>
        <button type="button" className="btn btn-primary btn-sm" disabled={saving || !countId} onClick={create}>{saving ? 'Üretiliyor…' : 'Fark Fişi Üret'}</button>
      </div>
      {eligible.length === 0 && counts.length > 0 && <p role="status" style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>Tüm tamamlanmış sayımlar için fark fişi üretilmiş.</p>}

      <div style={card}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
            <th style={th}>Fiş No</th><th style={th}>Sayım</th><th style={th}>Depo</th>
            <th style={{ ...th, textAlign: 'right' }}>+ Giriş</th><th style={{ ...th, textAlign: 'right' }}>− Çıkış</th>
            <th style={{ ...th, textAlign: 'right' }}>Değer</th><th style={th}>Hareket</th><th style={th}>İşlem</th>
          </tr></thead>
          <tbody>
            {slips.map((s: any) => (
              <React.Fragment key={s.id}>
                <tr>
                  <td style={{ ...td, fontWeight: 700 }}>{s.documentNo}</td>
                  <td style={td}>{s.countNumber}</td>
                  <td style={td}>{s.warehouseName}</td>
                  <td style={{ ...num, color: 'var(--success-text)' }}>+{fmt(s.totalIn)}</td>
                  <td style={{ ...num, color: 'var(--danger-text)' }}>−{fmt(s.totalOut)}</td>
                  <td style={num}>{fmt2(s.totalValue)} ₺</td>
                  <td style={td}>{s.movementsApplied ? `${s.movementsWritten} hareket uygulandı` : 'Bekliyor'}</td>
                  <td style={td}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setExpanded(expanded === s.id ? null : s.id)}>{expanded === s.id ? 'Kapat' : `Satırlar (${s.lines.length})`}</button>
                    {!s.movementsApplied && <button type="button" className="btn btn-primary btn-sm" style={{ marginLeft: '4px' }} onClick={() => applyMovements(s)}>Hareketleri Uygula</button>}
                  </td>
                </tr>
                {expanded === s.id && (
                  <tr><td colSpan={8} style={{ padding: 0, background: 'var(--bg-surface-secondary)' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead><tr><th style={th}>Ürün</th><th style={th}>Varyant</th><th style={{ ...th, textAlign: 'right' }}>Sistem</th><th style={{ ...th, textAlign: 'right' }}>Sayılan</th><th style={{ ...th, textAlign: 'right' }}>Fark</th><th style={th}>Yön</th></tr></thead>
                      <tbody>{s.lines.map((l: any, i: number) => (
                        <tr key={i}>
                          <td style={td}>{l.productCode} · {l.productName}</td><td style={td}>{l.variantName || '—'}</td>
                          <td style={num}>{fmt(l.systemQuantity)}</td><td style={num}>{fmt(l.countedQuantity)}</td>
                          <td style={{ ...num, fontWeight: 700, color: l.variance > 0 ? 'var(--success-text)' : 'var(--danger-text)' }}>{l.variance > 0 ? '+' : ''}{fmt(l.variance)}</td>
                          <td style={td}>{l.direction === 'IN' ? 'Giriş' : 'Çıkış'}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </td></tr>
                )}
              </React.Fragment>
            ))}
            {slips.length === 0 && !loading && <tr><td colSpan={8} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>Henüz sayım farkı fişi yok.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
};
