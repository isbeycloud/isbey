import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, AlertTriangle, Hash, Boxes } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';

/**
 * SERİ / LOT RAPORU (2026-12-16 — Logo Cloud uyarlaması)
 * Stokta bekleyen lot bakiyeleri (giriş − çıkış) ve seri numaraları; son
 * kullanma tarihi geçen / 30 gün içinde dolacak lotlar işaretlenir.
 * Veri hareketlerdeki seri/lot izlerinden türetilir (salt okunur).
 */

const fmt = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { maximumFractionDigits: 4 });
const th: React.CSSProperties = { padding: '10px 14px', textAlign: 'left', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 14px', borderBottom: '1px solid var(--border-light)', fontSize: 'var(--fs-base, 13px)' };
const num: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: 'var(--radius-sm, 6px)', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: 'var(--fs-sm, 12px)' };
const card: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: 'var(--radius-lg, 10px)', border: '1px solid var(--border-color)', overflow: 'hidden' };

export const SerialLotReportTab: React.FC = () => {
  const { refreshKey, activeTenantId } = useApp();
  const [view, setView] = useState<'lot' | 'serial'>('lot');
  const [search, setSearch] = useState('');
  const [expiry, setExpiry] = useState<'ALL' | 'EXPIRED' | 'SOON'>('ALL');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<{ today: string; lotRows: any[]; serialRows: any[]; totals: any } | null>(null);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    void tick;
    setLoading(true); setError('');
    try {
      const res = await api.getSerialLotReport({ search: search || undefined, expiry: view === 'lot' ? expiry : undefined });
      setData({ today: res.today, lotRows: res.lotRows, serialRows: res.serialRows, totals: res.totals });
    } catch (e) { setError((e as Error).message || 'Seri/lot raporu yüklenemedi.'); }
    finally { setLoading(false); }
  }, [search, expiry, view, tick]);

  useEffect(() => { void load(); }, [load, refreshKey, activeTenantId]);

  return (
    <div data-testid="serial-lot-report" style={{ display: 'grid', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button type="button" className={`btn btn-sm ${view === 'lot' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={view === 'lot'} onClick={() => setView('lot')}><Boxes size={14} /> Lot Bakiyeleri</button>
          <button type="button" className={`btn btn-sm ${view === 'serial' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={view === 'serial'} onClick={() => setView('serial')}><Hash size={14} /> Stoktaki Seri Numaraları</button>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <input type="search" aria-label="Seri/lot ara" placeholder="Ürün, lot veya seri ara…" value={search} onChange={e => setSearch(e.target.value)} style={{ ...inp, minWidth: '200px' }} />
          {view === 'lot' && (
            <select aria-label="Son kullanma filtresi" value={expiry} onChange={e => setExpiry(e.target.value as 'ALL' | 'EXPIRED' | 'SOON')} style={inp}>
              <option value="ALL">Tüm lotlar</option>
              <option value="EXPIRED">Son kullanma tarihi geçmiş</option>
              <option value="SOON">30 gün içinde dolacak</option>
            </select>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
        </div>
      </div>

      {error && <div role="alert" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)' }}>{error}</div>}
      {loading && !data && <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)' }}>Yükleniyor…</div>}

      {data && view === 'lot' && (
        <div style={card}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
              <th style={th}>Kod</th><th style={th}>Ürün</th><th style={th}>Lot No</th>
              <th style={{ ...th, textAlign: 'right' }}>Giriş</th><th style={{ ...th, textAlign: 'right' }}>Çıkış</th><th style={{ ...th, textAlign: 'right' }}>Kalan Bakiye</th>
              <th style={th}>Son Kullanma</th><th style={th}>Üretim Tarihi</th><th style={th}>Son Hareket</th>
            </tr></thead>
            <tbody>
              {data.lotRows.map((r: any, i: number) => (
                <tr key={`${r.productId}-${r.lotNo}-${i}`}>
                  <td style={{ ...td, fontFamily: 'monospace', fontWeight: 700, color: 'var(--info)' }}>{r.productCode}</td>
                  <td style={td}>{r.productName}{r.variantName ? ` (${r.variantName})` : ''}</td>
                  <td style={{ ...td, fontWeight: 700 }}>{r.lotNo}</td>
                  <td style={num}>{fmt(r.inQuantity)}</td><td style={num}>{fmt(r.outQuantity)}</td>
                  <td style={{ ...num, fontWeight: 700, color: r.balance > 0 ? 'var(--success-text)' : 'var(--text-muted)' }}>{fmt(r.balance)}</td>
                  <td style={td}>{r.expiryDate || '—'}{r.expired && <span style={{ marginLeft: '6px', color: 'var(--danger-text)', fontWeight: 700 }}>SÜRESİ GEÇTİ</span>}{r.expiringSoon && <span style={{ marginLeft: '6px', color: 'var(--warning-text)', fontWeight: 700 }}>YAKLAŞIYOR</span>}</td>
                  <td style={td}>{r.productionDate || '—'}</td>
                  <td style={td}>{r.lastDate || '—'}</td>
                </tr>
              ))}
              {data.lotRows.length === 0 && <tr><td colSpan={9} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '26px' }}>Bu filtrede lot kaydı yok. Lot takipli ürünlerin giriş/çıkışlarında lot numarası girildiğinde burada listelenir.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {data && view === 'serial' && (
        <div style={card}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
              <th style={th}>Kod</th><th style={th}>Ürün</th><th style={th}>Seri No</th><th style={th}>Lot No</th><th style={th}>Son Kullanma</th><th style={th}>Giriş Tarihi</th><th style={th}>Belge</th>
            </tr></thead>
            <tbody>
              {data.serialRows.map((r: any, i: number) => (
                <tr key={`${r.productId}-${r.serial}-${i}`}>
                  <td style={{ ...td, fontFamily: 'monospace', fontWeight: 700, color: 'var(--info)' }}>{r.productCode}</td>
                  <td style={td}>{r.productName}{r.variantName ? ` (${r.variantName})` : ''}</td>
                  <td style={{ ...td, fontWeight: 700, fontFamily: 'monospace' }}>{r.serial}</td>
                  <td style={td}>{r.lotNo || '—'}</td>
                  <td style={td}>{r.expiryDate || '—'}{r.expired && <span style={{ marginLeft: '6px', color: 'var(--danger-text)', fontWeight: 700 }}>SÜRESİ GEÇTİ</span>}</td>
                  <td style={td}>{r.inDate || '—'}</td>
                  <td style={td}>{r.documentNo || '—'}</td>
                </tr>
              ))}
              {data.serialRows.length === 0 && <tr><td colSpan={7} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '26px' }}>Stokta seri numaralı birim yok. Seri takipli ürünlerin girişlerinde seri numarası girildiğinde burada listelenir.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {data && (
        <p role="note" style={{ margin: 0, fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)', display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
          <span>{data.totals.lotCount} lot · kalan {fmt(data.totals.lotBalance)} birim</span>
          <span>{data.totals.serialInStock} seri numarası stokta</span>
          {data.totals.expiredLots > 0 && <span style={{ color: 'var(--danger-text)', fontWeight: 700 }}><AlertTriangle size={12} style={{ verticalAlign: '-2px' }} /> {data.totals.expiredLots} lotun süresi geçmiş</span>}
          {data.totals.expiringSoonLots > 0 && <span style={{ color: 'var(--warning-text)', fontWeight: 700 }}>{data.totals.expiringSoonLots} lot 30 gün içinde dolacak</span>}
          <span>Bugün: {data.today}</span>
        </p>
      )}
    </div>
  );
};
