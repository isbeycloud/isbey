import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { TrendingUp, Package, RefreshCw, AlertTriangle, Coins } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';

/**
 * MALİYET & KÂRLILIK PANELİ (2026-12-16 — Logo Cloud uyarlaması)
 * "Maliyet Hesaplama (FIFO/LIFO/Ortalama)" ve "Satılan Malın Maliyeti ve
 * Kârlılık / Fatura Bazında Maliyet ve Kârlılık" raporlarının ekranı.
 * Maliyetler stok HAREKETLERİNDEN türetilir; kart `purchasePrice`'a yazılmaz.
 */

type Method = 'FIFO' | 'LIFO' | 'AVG_COST' | 'LAST_PRICE';

const fmt = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n: number) => `${(Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}%`;

const METHODS: Array<{ id: Method; label: string; hint: string }> = [
  { id: 'AVG_COST', label: 'Hareketli Ortalama', hint: 'Her girişte ortalama yeniden hesaplanır' },
  { id: 'FIFO', label: 'FIFO', hint: 'İlk giren ilk çıkar' },
  { id: 'LIFO', label: 'LIFO', hint: 'Son giren ilk çıkar' },
  { id: 'LAST_PRICE', label: 'Son Alış Fiyatı', hint: 'Kalan stok son alış birim maliyetiyle değerlenir' },
];

const card: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: 'var(--radius-lg, 10px)', border: '1px solid var(--border-color)', overflow: 'hidden' };
const th: React.CSSProperties = { padding: '10px 14px', textAlign: 'left', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 14px', borderBottom: '1px solid var(--border-light)', fontSize: 'var(--fs-base, 13px)' };
const num: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: 'var(--radius-sm, 6px)', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: 'var(--fs-sm, 12px)' };

export const CostingReportsPanel: React.FC = () => {
  const { refreshKey, activeTenantId } = useApp();
  const [tab, setTab] = useState<'valuation' | 'profitability'>('valuation');
  const [method, setMethod] = useState<Method>('AVG_COST');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [valuation, setValuation] = useState<any>(null);
  const [profit, setProfit] = useState<any>(null);
  const [profitView, setProfitView] = useState<'product' | 'invoice' | 'line'>('product');
  const [cogs, setCogs] = useState<any>(null);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    void tick;
    setLoading(true); setError('');
    try {
      if (tab === 'valuation') {
        const res = await api.getCostingValuation(method);
        setValuation(res);
      } else {
        const res = await api.getCostingProfitability({ method, from: from || undefined, to: to || undefined });
        setProfit(res);
        const c = await api.getCostingCogs({ method, from: from || undefined, to: to || undefined });
        setCogs(c);
      }
    } catch (e) {
      setError((e as Error).message || 'Maliyet raporu yüklenemedi.');
    } finally { setLoading(false); }
  }, [tab, method, from, to, tick]);

  useEffect(() => { void load(); }, [load, refreshKey, activeTenantId]);

  const exportCsv = () => {
    const rows: string[] = [];
    if (tab === 'valuation' && valuation) {
      rows.push('Kod;Ad;Varyant;Birim;Miktar;Birim Maliyet;Stok Değeri;Kart Alış Fiyatı;Kart Değeri;Fark');
      valuation.rows.forEach((r: any) => rows.push([r.code, r.name, r.variantName || '', r.unit, r.onHand, r.unitCost, r.inventoryValue, r.cardPurchasePrice, r.cardValue, r.difference].join(';')));
      rows.push(['TOPLAM', '', '', '', valuation.totals.onHand, '', valuation.totals.inventoryValue, '', valuation.totals.cardValue, valuation.totals.difference].join(';'));
    } else if (tab === 'profitability' && profit) {
      if (profitView === 'invoice') {
        rows.push('Fatura No;Tarih;Cari;Gelir;Maliyet;Brüt Kâr;Marj %');
        profit.byInvoice.forEach((r: any) => rows.push([r.invoiceNo, r.date, r.customerTitle, r.revenue, r.cost, r.grossProfit, r.marginPercent].join(';')));
      } else {
        rows.push('Kod;Ürün;Birim;Satış Miktarı;Gelir;Maliyet;Brüt Kâr;Marj %');
        profit.byProduct.forEach((r: any) => rows.push([r.code, r.name, r.unit, r.quantitySold, r.revenue, r.cost, r.grossProfit, r.marginPercent].join(';')));
      }
      rows.push(['TOPLAM', '', '', profit.totals.quantitySold, profit.totals.revenue, profit.totals.cost, profit.totals.grossProfit, profit.totals.marginPercent].join(';'));
    }
    const blob = new Blob(['﻿' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `maliyet-${tab}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  const methodHint = useMemo(() => METHODS.find(m => m.id === method)?.hint || '', [method]);

  return (
    <div data-testid="costing-reports" style={{ display: 'grid', gap: '16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <nav aria-label="Maliyet raporu sekmeleri" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className={`btn ${tab === 'valuation' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={tab === 'valuation'} onClick={() => setTab('valuation')}><Package size={14} /> Stok Değerleme</button>
          <button type="button" className={`btn ${tab === 'profitability' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={tab === 'profitability'} onClick={() => setTab('profitability')}><TrendingUp size={14} /> SMM & Kârlılık</button>
        </nav>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
            Maliyet Yöntemi
            <select aria-label="Maliyet yöntemi" value={method} onChange={e => setMethod(e.target.value as Method)} style={inp}>
              {METHODS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </label>
          {tab === 'profitability' && (
            <>
              <input aria-label="Başlangıç tarihi" type="date" value={from} onChange={e => setFrom(e.target.value)} style={inp} />
              <input aria-label="Bitiş tarihi" type="date" value={to} onChange={e => setTo(e.target.value)} style={inp} />
            </>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={exportCsv}><Coins size={13} /> CSV</button>
        </div>
      </div>
      <p role="note" style={{ margin: 0, fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)' }}>
        <b>{METHODS.find(m => m.id === method)?.label}:</b> {methodHint}. Maliyetler stok hareketlerinden türetilir; ürün kartındaki alış fiyatı değiştirilmez.
      </p>

      {error && <div role="alert" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)', display: 'flex', gap: '8px', alignItems: 'center' }}><AlertTriangle size={15} /> {error}</div>}
      {loading && <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)' }}>Maliyet raporu hesaplanıyor…</div>}

      {!loading && tab === 'valuation' && valuation && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px' }}>
            <Kpi label="Toplam Miktar" value={fmt(valuation.totals.onHand)} />
            <Kpi label="Stok Maliyet Değeri" value={`${fmt(valuation.totals.inventoryValue)} ₺`} />
            <Kpi label="Kart Alış Değeri" value={`${fmt(valuation.totals.cardValue)} ₺`} />
            <Kpi label="Fark (Maliyet − Kart)" value={`${fmt(valuation.totals.difference)} ₺`} tone={Math.abs(valuation.totals.difference) > 0.005 ? 'warn' : undefined} />
          </div>
          <div style={card}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                <th style={th}>Kod</th><th style={th}>Ürün</th><th style={th}>Birim</th>
                <th style={{ ...th, textAlign: 'right' }}>Miktar</th><th style={{ ...th, textAlign: 'right' }}>Birim Maliyet ({valuation.method})</th>
                <th style={{ ...th, textAlign: 'right' }}>Stok Değeri</th><th style={{ ...th, textAlign: 'right' }}>Kart Alış</th>
                <th style={{ ...th, textAlign: 'right' }}>Fark</th>
              </tr></thead>
              <tbody>
                {(valuation.rows || []).map((r: any) => (
                  <tr key={`${r.productId}::${r.variantId || ''}`}>
                    <td style={{ ...td, fontFamily: 'monospace', fontWeight: 700, color: 'var(--info)' }}>{r.code}</td>
                    <td style={td}>{r.name}{r.variantName ? ` (${r.variantName})` : ''}{r.negativeStock && <span title="Negatif stok: katman yetmedi, son bilinen maliyet kullanıldı" style={{ marginLeft: '6px', color: 'var(--warning)' }}>⚠</span>}</td>
                    <td style={td}>{r.unit}</td>
                    <td style={num}>{fmt(r.onHand)}</td>
                    <td style={num}>{fmt(r.unitCost)}</td>
                    <td style={{ ...num, fontWeight: 700 }}>{fmt(r.inventoryValue)}</td>
                    <td style={num}>{fmt(r.cardValue)}</td>
                    <td style={{ ...num, fontWeight: 700, color: Math.abs(r.difference) > 0.005 ? 'var(--warning-text)' : 'var(--text-muted)' }}>{fmt(r.difference)}</td>
                  </tr>
                ))}
                {(!valuation.rows || valuation.rows.length === 0) && <tr><td colSpan={8} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '28px' }}>Stok hareketi olan ürün yok.</td></tr>}
              </tbody>
              <tfoot><tr style={{ background: 'var(--bg-surface-secondary)', fontWeight: 700 }}>
                <td style={{ ...td, fontWeight: 700 }} colSpan={3}>Genel Toplam</td>
                <td style={num}>{fmt(valuation.totals.onHand)}</td><td style={num}></td>
                <td style={num}>{fmt(valuation.totals.inventoryValue)}</td><td style={num}>{fmt(valuation.totals.cardValue)}</td><td style={num}>{fmt(valuation.totals.difference)}</td>
              </tr></tfoot>
            </table>
          </div>
        </>
      )}

      {!loading && tab === 'profitability' && profit && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px' }}>
            <Kpi label="Satış Geliri (KDV hariç)" value={`${fmt(profit.totals.revenue)} ₺`} />
            <Kpi label="Satılan Malın Maliyeti" value={`${fmt(profit.totals.cost)} ₺`} />
            <Kpi label="Brüt Kâr" value={`${fmt(profit.totals.grossProfit)} ₺`} tone={profit.totals.grossProfit >= 0 ? 'ok' : 'warn'} />
            <Kpi label="Brüt Marj" value={pct(profit.totals.marginPercent)} />
            <Kpi label="Fatura / Satış Miktarı" value={`${profit.totals.invoiceCount} fatura · ${fmt(profit.totals.quantitySold)} adet`} />
          </div>
          {cogs && (cogs.fallbackCount > 0) && <p role="note" style={{ margin: 0, fontSize: 'var(--fs-sm, 12px)', color: 'var(--warning-text)' }}><AlertTriangle size={13} style={{ verticalAlign: '-2px' }} /> {cogs.fallbackCount} satışta maliyet katmanı yetmedi (negatif stok); son bilinen maliyet kullanıldı.</p>}
          <nav aria-label="Kârlılık görünümü" style={{ display: 'flex', gap: '6px' }}>
            <button type="button" className={`btn btn-sm ${profitView === 'product' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={profitView === 'product'} onClick={() => setProfitView('product')}>Ürün Bazında</button>
            <button type="button" className={`btn btn-sm ${profitView === 'invoice' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={profitView === 'invoice'} onClick={() => setProfitView('invoice')}>Fatura Bazında</button>
            <button type="button" className={`btn btn-sm ${profitView === 'line' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={profitView === 'line'} onClick={() => setProfitView('line')}>Satır Bazında</button>
          </nav>
          <div style={card}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              {profitView === 'product' && (<>
                <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                  <th style={th}>Kod</th><th style={th}>Ürün</th><th style={th}>Birim</th><th style={{ ...th, textAlign: 'right' }}>Satış Miktarı</th>
                  <th style={{ ...th, textAlign: 'right' }}>Gelir</th><th style={{ ...th, textAlign: 'right' }}>Maliyet (SMM)</th><th style={{ ...th, textAlign: 'right' }}>Brüt Kâr</th><th style={{ ...th, textAlign: 'right' }}>Marj</th>
                </tr></thead>
                <tbody>{(profit.byProduct || []).map((r: any) => (
                  <tr key={`${r.productId}::${r.name}`}>
                    <td style={{ ...td, fontFamily: 'monospace', fontWeight: 700, color: 'var(--info)' }}>{r.code}</td><td style={td}>{r.name}</td><td style={td}>{r.unit}</td>
                    <td style={num}>{fmt(r.quantitySold)}</td><td style={num}>{fmt(r.revenue)}</td><td style={num}>{fmt(r.cost)}</td>
                    <td style={{ ...num, fontWeight: 700, color: r.grossProfit >= 0 ? 'var(--success-text)' : 'var(--danger-text)' }}>{fmt(r.grossProfit)}</td>
                    <td style={{ ...num, fontWeight: 700 }}>{pct(r.marginPercent)}</td>
                  </tr>
                ))}{(!profit.byProduct || profit.byProduct.length === 0) && <tr><td colSpan={8} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '28px' }}>Bu dönemde satış yok.</td></tr>}</tbody>
              </>)}
              {profitView === 'invoice' && (<>
                <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                  <th style={th}>Fatura No</th><th style={th}>Tarih</th><th style={th}>Cari</th><th style={{ ...th, textAlign: 'right' }}>Gelir</th>
                  <th style={{ ...th, textAlign: 'right' }}>Maliyet (SMM)</th><th style={{ ...th, textAlign: 'right' }}>Brüt Kâr</th><th style={{ ...th, textAlign: 'right' }}>Marj</th>
                </tr></thead>
                <tbody>{(profit.byInvoice || []).map((r: any) => (
                  <tr key={r.invoiceId}>
                    <td style={{ ...td, fontWeight: 700 }}>{r.invoiceNo}</td><td style={td}>{r.date}</td><td style={td}>{r.customerTitle}</td>
                    <td style={num}>{fmt(r.revenue)}</td><td style={num}>{fmt(r.cost)}</td>
                    <td style={{ ...num, fontWeight: 700, color: r.grossProfit >= 0 ? 'var(--success-text)' : 'var(--danger-text)' }}>{fmt(r.grossProfit)}</td>
                    <td style={{ ...num, fontWeight: 700 }}>{pct(r.marginPercent)}</td>
                  </tr>
                ))}{(!profit.byInvoice || profit.byInvoice.length === 0) && <tr><td colSpan={7} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '28px' }}>Bu dönemde satış faturası yok.</td></tr>}</tbody>
              </>)}
              {profitView === 'line' && (<>
                <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                  <th style={th}>Fatura</th><th style={th}>Tarih</th><th style={th}>Cari</th><th style={th}>Ürün</th><th style={{ ...th, textAlign: 'right' }}>Miktar</th>
                  <th style={{ ...th, textAlign: 'right' }}>Gelir</th><th style={{ ...th, textAlign: 'right' }}>Birim Maliyet</th><th style={{ ...th, textAlign: 'right' }}>Maliyet</th><th style={{ ...th, textAlign: 'right' }}>Brüt Kâr</th>
                </tr></thead>
                <tbody>{(profit.lines || []).map((r: any, i: number) => (
                  <tr key={`${r.invoiceId}-${i}`}>
                    <td style={{ ...td, fontWeight: 700 }}>{r.invoiceNo}</td><td style={td}>{r.date}</td><td style={td}>{r.customerTitle}</td>
                    <td style={td}>{r.productCode ? `${r.productCode} · ` : ''}{r.productName}{r.costMissing && <span title="Maliyet bilgisi yok (stok hareketi/hareket fiyatı bulunamadı)" style={{ marginLeft: '6px', color: 'var(--warning)' }}>⚠</span>}</td>
                    <td style={num}>{fmt(r.quantity)}</td><td style={num}>{fmt(r.revenue)}</td><td style={num}>{fmt(r.unitCost)}</td><td style={num}>{fmt(r.cost)}</td>
                    <td style={{ ...num, fontWeight: 700, color: r.grossProfit >= 0 ? 'var(--success-text)' : 'var(--danger-text)' }}>{fmt(r.grossProfit)}</td>
                  </tr>
                ))}{(!profit.lines || profit.lines.length === 0) && <tr><td colSpan={9} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '28px' }}>Bu dönemde satış satırı yok.</td></tr>}</tbody>
              </>)}
            </table>
          </div>
        </>
      )}
    </div>
  );
};

const Kpi: React.FC<{ label: string; value: string; tone?: 'ok' | 'warn' }> = ({ label, value, tone }) => (
  <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md, 8px)', padding: '12px 14px' }}>
    <div style={{ fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)', marginBottom: '4px' }}>{label}</div>
    <div style={{ fontSize: 'var(--fs-lg, 17px)', fontWeight: 800, color: tone === 'warn' ? 'var(--warning-text)' : tone === 'ok' ? 'var(--success-text)' : 'var(--text-main)' }}>{value}</div>
  </div>
);
