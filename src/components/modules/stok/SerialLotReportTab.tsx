import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, AlertTriangle, Hash, Boxes, ArrowLeftRight, ClipboardList, CalendarClock } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';

/**
 * SERİ / LOT RAPORU (2026-12-16 — Logo Cloud uyarlaması; 2026-12-17 genişletildi)
 * Stokta bekleyen lot bakiyeleri (giriş − çıkış) ve seri numaraları; son
 * kullanma tarihi geçen / 30 gün içinde dolacak lotlar işaretlenir.
 * Veri hareketlerdeki seri/lot izlerinden türetilir (salt okunur).
 *
 * 2026-12-17 — Logo Cloud ek raporları (aynı ekranın sekmeleri):
 *  - Hareket Dökümü: "Lot / Seri Hareketleri Dökümü" (yön, tarih aralığı, arama)
 *  - Miktar Özeti: "Seri/Lot No Miktar Özeti" (ürün başına lot/seri toplamı)
 *  - SKT Dökümü: "Son Kullanım Tarihleri Dökümü (gün artırımı)" (bantlar + lotlar)
 */

const fmt = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { maximumFractionDigits: 4 });
const th: React.CSSProperties = { padding: '10px 14px', textAlign: 'left', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 14px', borderBottom: '1px solid var(--border-light)', fontSize: 'var(--fs-base, 13px)' };
const num: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: 'var(--radius-sm, 6px)', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: 'var(--fs-sm, 12px)' };
const card: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: 'var(--radius-lg, 10px)', border: '1px solid var(--border-color)', overflow: 'hidden' };
const empty: React.CSSProperties = { ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '26px' };

type View = 'lot' | 'serial' | 'movements' | 'summary' | 'expiry';
const TRACKING_LABEL: Record<string, string> = { SERIAL: 'Seri No', LOT: 'Lot No', BOTH: 'Seri + Lot' };
const DOC_TYPE_LABEL: Record<string, string> = {
  INVOICE: 'Fatura', WAYBILL: 'İrsaliye', TRANSFER: 'Transfer', ADJUSTMENT: 'Düzeltme', OPENING: 'Açılış',
};

export const SerialLotReportTab: React.FC = () => {
  const { refreshKey, activeTenantId } = useApp();
  const [view, setView] = useState<View>('lot');
  const [search, setSearch] = useState('');
  const [expiry, setExpiry] = useState<'ALL' | 'EXPIRED' | 'SOON'>('ALL');
  const [direction, setDirection] = useState<'ALL' | 'IN' | 'OUT'>('ALL');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [withinDays, setWithinDays] = useState(30);
  const [stepDays, setStepDays] = useState(30);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<{ today: string; lotRows: any[]; serialRows: any[]; totals: any } | null>(null);
  const [mvData, setMvData] = useState<{ rows: any[]; totals: { count: number; inQuantity: number; outQuantity: number } } | null>(null);
  const [sumData, setSumData] = useState<{ today: string; rows: any[] } | null>(null);
  const [expData, setExpData] = useState<{ today: string; withinDays: number; batches: any[]; rows: any[]; totals: { lotCount: number; lotBalance: number } } | null>(null);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    void tick;
    setLoading(true); setError('');
    try {
      if (view === 'lot' || view === 'serial') {
        const res = await api.getSerialLotReport({ search: search || undefined, expiry: view === 'lot' ? expiry : undefined });
        setData({ today: res.today, lotRows: res.lotRows, serialRows: res.serialRows, totals: res.totals });
      } else if (view === 'movements') {
        const res = await api.getSerialLotMovements({
          search: search || undefined, direction,
          from: from || undefined, to: to || undefined,
        });
        setMvData({ rows: res.rows, totals: res.totals });
      } else if (view === 'summary') {
        const res = await api.getSerialLotQuantitySummary({ search: search || undefined });
        setSumData({ today: res.today, rows: res.rows });
      } else {
        const res = await api.getSerialLotExpirySchedule({
          withinDays, stepDays, search: search || undefined,
        });
        setExpData({ today: res.today, withinDays: res.withinDays, batches: res.batches, rows: res.rows, totals: res.totals });
      }
    } catch (e) { setError((e as Error).message || 'Seri/lot raporu yüklenemedi.'); }
    finally { setLoading(false); }
  }, [search, expiry, view, direction, from, to, withinDays, stepDays, tick]);

  useEffect(() => { void load(); }, [load, refreshKey, activeTenantId]);

  return (
    <div data-testid="serial-lot-report" style={{ display: 'grid', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          <button type="button" className={`btn btn-sm ${view === 'lot' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={view === 'lot'} onClick={() => setView('lot')}><Boxes size={14} /> Lot Bakiyeleri</button>
          <button type="button" className={`btn btn-sm ${view === 'serial' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={view === 'serial'} onClick={() => setView('serial')}><Hash size={14} /> Stoktaki Seri Numaraları</button>
          <button type="button" className={`btn btn-sm ${view === 'movements' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={view === 'movements'} onClick={() => setView('movements')}><ArrowLeftRight size={14} /> Hareket Dökümü</button>
          <button type="button" className={`btn btn-sm ${view === 'summary' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={view === 'summary'} onClick={() => setView('summary')}><ClipboardList size={14} /> Miktar Özeti</button>
          <button type="button" className={`btn btn-sm ${view === 'expiry' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={view === 'expiry'} onClick={() => setView('expiry')}><CalendarClock size={14} /> SKT Dökümü</button>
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
          {view === 'movements' && (
            <>
              <select aria-label="Hareket yönü" value={direction} onChange={e => setDirection(e.target.value as 'ALL' | 'IN' | 'OUT')} style={inp}>
                <option value="ALL">Tüm hareketler</option>
                <option value="IN">Girişler</option>
                <option value="OUT">Çıkışlar</option>
              </select>
              <input type="date" aria-label="Başlangıç tarihi" value={from} onChange={e => setFrom(e.target.value)} style={inp} />
              <input type="date" aria-label="Bitiş tarihi" value={to} onChange={e => setTo(e.target.value)} style={inp} />
            </>
          )}
          {view === 'expiry' && (
            <>
              <label style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                Gün aralığı
                <input type="number" min={1} aria-label="Gün aralığı" value={withinDays} onChange={e => setWithinDays(Math.max(1, Number(e.target.value) || 1))} style={{ ...inp, width: '70px' }} />
              </label>
              <label style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                Bant
                <input type="number" min={1} aria-label="Bant günü" value={stepDays} onChange={e => setStepDays(Math.max(1, Number(e.target.value) || 1))} style={{ ...inp, width: '70px' }} />
              </label>
            </>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
        </div>
      </div>

      {error && <div role="alert" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)' }}>{error}</div>}
      {loading && !data && !mvData && !sumData && !expData && <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)' }}>Yükleniyor…</div>}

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
              {data.lotRows.length === 0 && <tr><td colSpan={9} style={empty}>Bu filtrede lot kaydı yok. Lot takipli ürünlerin giriş/çıkışlarında lot numarası girildiğinde burada listelenir.</td></tr>}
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
              {data.serialRows.length === 0 && <tr><td colSpan={7} style={empty}>Stokta seri numaralı birim yok. Seri takipli ürünlerin girişlerinde seri numarası girildiğinde burada listelenir.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {mvData && view === 'movements' && (
        <div style={card}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
              <th style={th}>Tarih</th><th style={th}>Belge</th><th style={th}>Tür</th><th style={th}>Kod</th><th style={th}>Ürün</th>
              <th style={th}>Yön</th><th style={th}>Lot No</th><th style={th}>Seri No</th><th style={{ ...th, textAlign: 'right' }}>Miktar</th><th style={th}>Son Kullanma</th>
            </tr></thead>
            <tbody>
              {mvData.rows.map((r: any) => (
                <tr key={r.movementId}>
                  <td style={td}>{r.date}</td>
                  <td style={{ ...td, fontFamily: 'monospace' }}>{r.documentNo}</td>
                  <td style={td}>{DOC_TYPE_LABEL[r.documentType] || r.documentType}</td>
                  <td style={{ ...td, fontFamily: 'monospace', fontWeight: 700, color: 'var(--info)' }}>{r.productCode}</td>
                  <td style={td}>{r.productName}{r.variantName ? ` (${r.variantName})` : ''}</td>
                  <td style={{ ...td, fontWeight: 700, color: r.direction === 'IN' ? 'var(--success-text)' : 'var(--danger-text)' }}>{r.direction === 'IN' ? 'GİRİŞ' : 'ÇIKIŞ'}</td>
                  <td style={{ ...td, fontWeight: 700 }}>{r.lotNo || '—'}</td>
                  <td style={{ ...td, fontFamily: 'monospace' }}>{r.serialNumbers?.length ? r.serialNumbers.join(', ') : '—'}</td>
                  <td style={{ ...num, fontWeight: 700 }}>{fmt(r.quantity)}</td>
                  <td style={td}>{r.expiryDate || '—'}</td>
                </tr>
              ))}
              {mvData.rows.length === 0 && <tr><td colSpan={10} style={empty}>Bu filtrede seri/lot hareketi yok. Seri/lot takipli ürünlerin fatura, irsaliye, düzeltme veya transfer hareketleri burada listelenir.</td></tr>}
            </tbody>
          </table>
          <p role="note" style={{ margin: 0, padding: '8px 14px', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)' }}>
            {mvData.totals.count} hareket · giriş {fmt(mvData.totals.inQuantity)} · çıkış {fmt(mvData.totals.outQuantity)}
          </p>
        </div>
      )}

      {sumData && view === 'summary' && (
        <div style={card}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
              <th style={th}>Kod</th><th style={th}>Ürün</th><th style={th}>Takip</th>
              <th style={{ ...th, textAlign: 'right' }}>Lot Sayısı</th><th style={{ ...th, textAlign: 'right' }}>Kalan Lot Bakiyesi</th>
              <th style={{ ...th, textAlign: 'right' }}>Stoktaki Seri</th><th style={{ ...th, textAlign: 'right' }}>Süresi Geçmiş</th><th style={{ ...th, textAlign: 'right' }}>Yaklaşan (30 gün)</th>
            </tr></thead>
            <tbody>
              {sumData.rows.map((r: any) => (
                <tr key={r.productId}>
                  <td style={{ ...td, fontFamily: 'monospace', fontWeight: 700, color: 'var(--info)' }}>{r.productCode}</td>
                  <td style={td}>{r.productName}</td>
                  <td style={td}>{TRACKING_LABEL[r.tracking] || r.tracking}</td>
                  <td style={num}>{r.lotCount}</td>
                  <td style={{ ...num, fontWeight: 700 }}>{fmt(r.lotBalance)}</td>
                  <td style={num}>{r.serialInStock}</td>
                  <td style={{ ...num, color: r.expiredLots ? 'var(--danger-text)' : undefined, fontWeight: r.expiredLots ? 700 : undefined }}>{r.expiredLots}</td>
                  <td style={{ ...num, color: r.expiringSoonLots ? 'var(--warning-text)' : undefined, fontWeight: r.expiringSoonLots ? 700 : undefined }}>{r.expiringSoonLots}</td>
                </tr>
              ))}
              {sumData.rows.length === 0 && <tr><td colSpan={8} style={empty}>Seri/lot takibi açık ürün yok. Ürün kartında "Seri Numarası Takibi" veya "Lot Numarası Takibi" seçili ürünler burada listelenir.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {expData && view === 'expiry' && (
        <>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {expData.batches.map((b: any, i: number) => (
              <div key={i} style={{ ...card, padding: '10px 14px', minWidth: '150px' }}>
                <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{b.label}</div>
                <div style={{ fontSize: '16px', fontWeight: 700 }}>{b.lotCount} lot · {fmt(b.lotBalance)} birim</div>
              </div>
            ))}
            {expData.batches.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: '12px' }}>Bu aralıkta SKT'si dolacak lot yok.</div>}
          </div>
          <div style={card}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                <th style={th}>Kod</th><th style={th}>Ürün</th><th style={th}>Lot No</th><th style={th}>Son Kullanma</th>
                <th style={th}>Üretim Tarihi</th><th style={{ ...th, textAlign: 'right' }}>Kalan Bakiye</th>
              </tr></thead>
              <tbody>
                {expData.rows.map((r: any, i: number) => (
                  <tr key={`${r.productId}-${r.lotNo}-${i}`}>
                    <td style={{ ...td, fontFamily: 'monospace', fontWeight: 700, color: 'var(--info)' }}>{r.productCode}</td>
                    <td style={td}>{r.productName}{r.variantName ? ` (${r.variantName})` : ''}</td>
                    <td style={{ ...td, fontWeight: 700 }}>{r.lotNo}</td>
                    <td style={td}>{r.expiryDate}{r.expired && <span style={{ marginLeft: '6px', color: 'var(--danger-text)', fontWeight: 700 }}>SÜRESİ GEÇTİ</span>}{r.expiringSoon && <span style={{ marginLeft: '6px', color: 'var(--warning-text)', fontWeight: 700 }}>YAKLAŞIYOR</span>}</td>
                    <td style={td}>{r.productionDate || '—'}</td>
                    <td style={{ ...num, fontWeight: 700 }}>{fmt(r.balance)}</td>
                  </tr>
                ))}
                {expData.rows.length === 0 && <tr><td colSpan={6} style={empty}>Bu aralıkta son kullanım tarihi dolacak lot yok.</td></tr>}
              </tbody>
            </table>
            <p role="note" style={{ margin: 0, padding: '8px 14px', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)' }}>
              {expData.totals.lotCount} lot · kalan {fmt(expData.totals.lotBalance)} birim · {expData.withinDays} gün içinde · Bugün: {expData.today}
            </p>
          </div>
        </>
      )}

      {data && (view === 'lot' || view === 'serial') && (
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
