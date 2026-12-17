import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Package, Wallet, FileText, AlertTriangle, Truck } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';

/**
 * EK RAPOR PANELİ (2026-12-17 — Logo Cloud uyarlaması)
 * Dört ek rapor: Stok Envanteri, Tahsilat Analizi, Çek-Senet Durum Listesi, Açık İrsaliyeler.
 * Tüm veriler salt okunur API'lerden gelir; tutar hesabı istemcide YAPILMAZ.
 */

type Tab = 'inventory' | 'collection' | 'checks' | 'openwaybills';
const fmt = (n: number) => (Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (n: number) => (Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString('tr-TR', { maximumFractionDigits: 3 });
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: '12px' };
const th: React.CSSProperties = { padding: '10px 12px', textAlign: 'left', fontSize: '12px', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 12px', borderBottom: '1px solid var(--border-light)', fontSize: '13px' };
const numCell: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const card: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: '10px', border: '1px solid var(--border-color)', overflow: 'auto' };
const kpi: React.CSSProperties = { background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '12px 14px' };
const kpiLabel: React.CSSProperties = { fontSize: '11px', color: 'var(--text-muted)', fontWeight: 700 };
const kpiValue: React.CSSProperties = { fontSize: '18px', fontWeight: 800, marginTop: '4px' };

const CHECK_STATUS: Record<string, string> = { IN_PORTFOLIO: 'Portföyde', COLLECTED: 'Tahsil Edildi', PAID: 'Ödendi', ENDORSED: 'Ciro Edildi', BOUNCED: 'Karşılıksız', CANCELLED: 'İptal' };
const CHECK_TYPE: Record<string, string> = { INCOMING_CHECK: 'Alınan Çek', OUTGOING_CHECK: 'Verilen Çek', INCOMING_PROMISSORY: 'Alınan Senet', OUTGOING_PROMISSORY: 'Verilen Senet' };
const KIND_LABEL: Record<string, string> = { CASH: 'Kasa', BANK: 'Banka', CHECK: 'Çek/Senet' };

export const InventoryCollectionChecksPanel: React.FC = () => {
  const { refreshKey, activeTenantId, openPrintModal } = useApp();
  const [tab, setTab] = useState<Tab>('inventory');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [onlyCritical, setOnlyCritical] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  const [inv, setInv] = useState<any>(null);
  const [col, setCol] = useState<any>(null);
  const [chk, setChk] = useState<any>(null);
  const [owb, setOwb] = useState<any>(null);
  const [owbType, setOwbType] = useState<'ALL' | 'SALES_DESPATCH' | 'PURCHASE_DESPATCH'>('ALL');
  const [checkStatus, setCheckStatus] = useState('ALL');
  const [checkKind, setCheckKind] = useState<'ALL' | 'CHECK' | 'PROMISSORY'>('ALL');
  const [checkDirection, setCheckDirection] = useState<'ALL' | 'INCOMING' | 'OUTGOING'>('ALL');
  const [overdueOnly, setOverdueOnly] = useState(false);

  const load = useCallback(async () => {
    void tick;
    setLoading(true); setError('');
    try {
      if (tab === 'inventory') {
        const res = await api.getInventoryReport({ from: from || undefined, to: to || undefined, search: search || undefined, onlyCritical: onlyCritical ? '1' : undefined });
        setInv(res);
      } else if (tab === 'collection') {
        const res = await api.getCollectionAnalysis({ from: from || undefined, to: to || undefined });
        setCol(res);
      } else if (tab === 'checks') {
        const res = await api.getChecksStatusReport({ from: from || undefined, to: to || undefined, search: search || undefined, status: checkStatus === 'ALL' ? undefined : checkStatus, kind: checkKind, direction: checkDirection, overdue: overdueOnly ? '1' : undefined });
        setChk(res);
      } else {
        const res = await api.getOpenWaybillsReport({ from: from || undefined, to: to || undefined, search: search || undefined, type: owbType === 'ALL' ? undefined : owbType });
        setOwb(res);
      }
    } catch (e) { setError((e as Error).message || 'Rapor yüklenemedi.'); }
    finally { setLoading(false); }
  }, [tab, from, to, search, onlyCritical, checkStatus, checkKind, checkDirection, overdueOnly, owbType, tick]);

  useEffect(() => { void load(); }, [load, refreshKey, activeTenantId]);

  const exportCsv = () => {
    const rows: string[] = [];
    if (tab === 'inventory' && inv) {
      rows.push('Kod;Ürün;Varyant;Birim;Depo;Giriş;Çıkış;Mevcut;Kritik;Alış Fiyatı');
      inv.rows.forEach((r: any) => rows.push([r.code, r.name, r.variantName || '', r.unit, r.warehouseName, r.inQty, r.outQty, r.currentStock, r.criticalStock, r.purchasePrice].join(';')));
    } else if (tab === 'collection' && col) {
      rows.push('Tarih;Kanal;Belge No;Hesap;Cari;Tutar;Para Birimi;Tür');
      col.lines.forEach((r: any) => rows.push([r.date, KIND_LABEL[r.kind] || r.kind, r.documentNo, r.accountName, r.customerTitle || '', r.amount, r.currency, r.type].join(';')));
    } else if (tab === 'checks' && chk) {
      rows.push('Belge No;Tür;Yön;Banka;Keşideci;Cari;Tutar;Tahsil;Kalan;Vade;Durum;Gecikme Gün');
      chk.rows.forEach((r: any) => rows.push([r.documentNo, CHECK_TYPE[r.type] || r.type, r.direction, r.bankName || '', r.drawer, r.customerTitle, r.amount, r.collectedAmount, r.remainingAmount, r.maturityDate, CHECK_STATUS[r.status] || r.status, r.overdueDays].join(';')));
    } else if (tab === 'openwaybills' && owb) {
      rows.push('İrsaliye No;Tür;Cari;Sevk Tarihi;Kalem;Miktar;Tutar;Taşıyıcı;Plaka');
      owb.rows.forEach((r: any) => rows.push([r.waybillNo, r.type === 'SALES_DESPATCH' ? 'Satış' : 'Alış', r.customerTitle, r.shipmentDate, r.itemCount, r.quantity, r.amount, r.carrierTitle || '', r.plateNumber || ''].join(';')));
    }
    const blob = new Blob(['﻿' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `rapor-${tab}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  const print = () => {
    if (tab === 'inventory' && inv) openPrintModal('REPORT', 'Stok Envanteri Raporu', { rows: inv.rows });
    else if (tab === 'collection' && col) openPrintModal('REPORT', 'Tahsilat Analizi Raporu', { rows: col.byCustomer });
    else if (tab === 'checks' && chk) openPrintModal('REPORT', 'Çek / Senet Durum Listesi', { rows: chk.rows });
    else if (tab === 'openwaybills' && owb) openPrintModal('REPORT', 'Açık İrsaliye Raporu', { rows: owb.rows });
  };

  return (
    <div data-testid="inventory-collection-checks" style={{ display: 'grid', gap: '14px' }}>
      <nav aria-label="Ek rapor sekmeleri" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <button type="button" className={`btn ${tab === 'inventory' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={tab === 'inventory'} onClick={() => setTab('inventory')}><Package size={14} /> Stok Envanteri</button>
        <button type="button" className={`btn ${tab === 'collection' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={tab === 'collection'} onClick={() => setTab('collection')}><Wallet size={14} /> Tahsilat Analizi</button>
        <button type="button" className={`btn ${tab === 'checks' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={tab === 'checks'} onClick={() => setTab('checks')}><FileText size={14} /> Çek-Senet Durum</button>
        <button type="button" className={`btn ${tab === 'openwaybills' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={tab === 'openwaybills'} onClick={() => setTab('openwaybills')}><Truck size={14} /> Açık İrsaliye</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={exportCsv}><span>CSV</span></button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={print}><span>Yazdır</span></button>
      </nav>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
        <label style={{ fontSize: '12px' }}>Başlangıç <input aria-label="Başlangıç tarihi" type="date" value={from} onChange={e => setFrom(e.target.value)} style={inp} /></label>
        <label style={{ fontSize: '12px' }}>Bitiş <input aria-label="Bitiş tarihi" type="date" value={to} onChange={e => setTo(e.target.value)} style={inp} /></label>
        {(tab === 'inventory' || tab === 'checks' || tab === 'openwaybills') && <label style={{ fontSize: '12px' }}>Ara <input aria-label="Arama" type="search" value={search} onChange={e => setSearch(e.target.value)} style={inp} /></label>}
        {tab === 'inventory' && <label style={{ fontSize: '12px', display: 'flex', gap: '4px', alignItems: 'center' }}><input type="checkbox" checked={onlyCritical} onChange={e => setOnlyCritical(e.target.checked)} /> Yalnız kritik stok</label>}
        {tab === 'openwaybills' && <select aria-label="İrsaliye türü" value={owbType} onChange={e => setOwbType(e.target.value as any)} style={inp}>
          <option value="ALL">Satış + Alış</option><option value="SALES_DESPATCH">Satış İrsaliyesi</option><option value="PURCHASE_DESPATCH">Alış İrsaliyesi</option>
        </select>}
        {tab === 'checks' && <>
          <select aria-label="Çek/senet türü" value={checkKind} onChange={e => setCheckKind(e.target.value as any)} style={inp}><option value="ALL">Çek + Senet</option><option value="CHECK">Çek</option><option value="PROMISSORY">Senet</option></select>
          <select aria-label="Yön" value={checkDirection} onChange={e => setCheckDirection(e.target.value as any)} style={inp}><option value="ALL">Alınan + Verilen</option><option value="INCOMING">Alınan</option><option value="OUTGOING">Verilen</option></select>
          <select aria-label="Durum" value={checkStatus} onChange={e => setCheckStatus(e.target.value)} style={inp}><option value="ALL">Tüm durumlar</option>{Object.entries(CHECK_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <label style={{ fontSize: '12px', display: 'flex', gap: '4px', alignItems: 'center' }}><input type="checkbox" checked={overdueOnly} onChange={e => setOverdueOnly(e.target.checked)} /> Yalnız vadesi geçen</label>
        </>}
      </div>

      {error && <div role="alert" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)', display: 'flex', gap: '8px', alignItems: 'center' }}><AlertTriangle size={15} /> {error}</div>}
      {loading && <div role="status" style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)' }}>Rapor hesaplanıyor…</div>}

      {!loading && tab === 'inventory' && inv && <>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
          <div style={kpi}><div style={kpiLabel}>SATIR</div><div style={kpiValue}>{num(inv.totals.rowCount)}</div></div>
          <div style={kpi}><div style={kpiLabel}>TOPLAM MİKTAR</div><div style={kpiValue}>{num(inv.totals.totalQuantity)}</div></div>
          <div style={kpi}><div style={kpiLabel}>DÖNEM GİRİŞİ</div><div style={kpiValue}>{num(inv.totals.totalIn)}</div></div>
          <div style={kpi}><div style={kpiLabel}>DÖNEM ÇIKIŞI</div><div style={kpiValue}>{num(inv.totals.totalOut)}</div></div>
          <div style={kpi}><div style={kpiLabel}>KRİTİK STOK</div><div style={{ ...kpiValue, color: inv.totals.criticalCount > 0 ? 'var(--danger-text)' : undefined }}>{num(inv.totals.criticalCount)}</div></div>
          <div style={kpi}><div style={kpiLabel}>STOK DEĞERİ</div><div style={kpiValue}>{fmt(inv.totals.stockValue)} ₺</div></div>
        </div>
        <div style={card}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
              <th style={th}>Kod</th><th style={th}>Ürün / Varyant</th><th style={th}>Birim</th><th style={th}>Depo</th>
              <th style={{ ...th, textAlign: 'right' }}>Giriş</th><th style={{ ...th, textAlign: 'right' }}>Çıkış</th><th style={{ ...th, textAlign: 'right' }}>Mevcut</th>
              <th style={{ ...th, textAlign: 'right' }}>Alış</th><th style={th}>Son Hareket</th>
            </tr></thead>
            <tbody>
              {inv.rows.map((r: any, i: number) => (
                <tr key={`${r.productId}-${r.variantId || ''}-${r.warehouseId}-${i}`}>
                  <td style={{ ...td, fontFamily: 'monospace', fontWeight: 700 }}>{r.code}</td>
                  <td style={td}>{r.name}{r.variantName ? ` (${r.variantName})` : ''}</td>
                  <td style={td}>{r.unit}</td>
                  <td style={td}>{r.warehouseName || '—'}</td>
                  <td style={numCell}>{num(r.inQty)}</td>
                  <td style={numCell}>{num(r.outQty)}</td>
                  <td style={{ ...numCell, fontWeight: 700, color: r.currentStock <= (r.criticalStock || 0) ? 'var(--danger-text)' : undefined }}>{num(r.currentStock)}</td>
                  <td style={numCell}>{fmt(r.purchasePrice)}</td>
                  <td style={td}>{r.lastMovementDate || '—'}</td>
                </tr>
              ))}
              {inv.rows.length === 0 && <tr><td colSpan={9} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>Bu filtrede stok kaydı yok.</td></tr>}
            </tbody>
          </table>
        </div>
      </>}

      {!loading && tab === 'collection' && col && <>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
          <div style={kpi}><div style={kpiLabel}>TAHSİLAT KAYDI</div><div style={kpiValue}>{num(col.totals.count)}</div></div>
          {col.totals.byCurrency.map((c: any) => <div key={c.currency} style={kpi}><div style={kpiLabel}>TOPLAM {c.currency}</div><div style={kpiValue}>{fmt(c.total)}</div></div>)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '12px' }}>
          <div style={card}><div style={{ padding: '8px 12px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>Kanala Göre</div>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={th}>Kanal</th><th style={th}>Para</th><th style={{ ...th, textAlign: 'right' }}>Adet</th><th style={{ ...th, textAlign: 'right' }}>Tutar</th></tr></thead>
              <tbody>{col.byKind.map((k: any) => <tr key={`${k.kind}-${k.currency}`}><td style={td}>{KIND_LABEL[k.kind] || k.kind}</td><td style={td}>{k.currency}</td><td style={numCell}>{k.count}</td><td style={numCell}>{fmt(k.total)}</td></tr>)}</tbody></table></div>
          <div style={card}><div style={{ padding: '8px 12px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>Aya Göre</div>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={th}>Ay</th><th style={th}>Para</th><th style={{ ...th, textAlign: 'right' }}>Adet</th><th style={{ ...th, textAlign: 'right' }}>Tutar</th></tr></thead>
              <tbody>{col.byMonth.map((m: any) => <tr key={`${m.month}-${m.currency}`}><td style={td}>{m.month}</td><td style={td}>{m.currency}</td><td style={numCell}>{m.count}</td><td style={numCell}>{fmt(m.total)}</td></tr>)}</tbody></table></div>
        </div>
        <div style={card}><div style={{ padding: '8px 12px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>Cariye Göre</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={th}>Cari</th><th style={th}>Para</th><th style={{ ...th, textAlign: 'right' }}>Adet</th><th style={{ ...th, textAlign: 'right' }}>Tutar</th></tr></thead>
            <tbody>{col.byCustomer.map((c: any) => Object.entries(c.byCurrency).map(([cur, amt]: any) => <tr key={`${c.customerId}-${cur}`}><td style={td}>{c.customerTitle}</td><td style={td}>{cur}</td><td style={numCell}>{c.count}</td><td style={numCell}>{fmt(amt)}</td></tr>))}</tbody></table></div>
        <div style={card}><div style={{ padding: '8px 12px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>Hareketler</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={th}>Tarih</th><th style={th}>Kanal</th><th style={th}>Belge No</th><th style={th}>Hesap</th><th style={th}>Cari</th><th style={{ ...th, textAlign: 'right' }}>Tutar</th></tr></thead>
            <tbody>{col.lines.slice(0, 300).map((l: any) => <tr key={l.id}><td style={td}>{l.date}</td><td style={td}>{KIND_LABEL[l.kind] || l.kind}</td><td style={td}>{l.documentNo}</td><td style={td}>{l.accountName}</td><td style={td}>{l.customerTitle || '—'}</td><td style={numCell}>{fmt(l.amount)} {l.currency}</td></tr>)}</tbody></table></div>
      </>}

      {!loading && tab === 'checks' && chk && <>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
          <div style={kpi}><div style={kpiLabel}>EVRAK</div><div style={kpiValue}>{num(chk.totals.count)}</div></div>
          <div style={kpi}><div style={kpiLabel}>TOPLAM TUTAR</div><div style={kpiValue}>{fmt(chk.totals.amount)} ₺</div></div>
          <div style={kpi}><div style={kpiLabel}>TAHSİL EDİLEN</div><div style={kpiValue}>{fmt(chk.totals.collectedAmount)} ₺</div></div>
          <div style={kpi}><div style={kpiLabel}>KALAN</div><div style={kpiValue}>{fmt(chk.totals.remainingAmount)} ₺</div></div>
          <div style={kpi}><div style={kpiLabel}>VADESİ GEÇEN</div><div style={{ ...kpiValue, color: chk.totals.overdueCount > 0 ? 'var(--danger-text)' : undefined }}>{num(chk.totals.overdueCount)}</div></div>
          <div style={kpi}><div style={kpiLabel}>KISMİ TAHSİLLİ</div><div style={kpiValue}>{num(chk.totals.partialCount)}</div></div>
        </div>
        <div style={card}><div style={{ padding: '8px 12px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>Duruma Göre</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={th}>Durum</th><th style={{ ...th, textAlign: 'right' }}>Adet</th><th style={{ ...th, textAlign: 'right' }}>Tutar</th><th style={{ ...th, textAlign: 'right' }}>Kalan</th></tr></thead>
            <tbody>{Object.entries(chk.byStatus).map(([s, v]: any) => <tr key={s}><td style={td}>{CHECK_STATUS[s] || s}</td><td style={numCell}>{v.count}</td><td style={numCell}>{fmt(v.amount)}</td><td style={numCell}>{fmt(v.remaining)}</td></tr>)}</tbody></table></div>
        <div style={card}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
              <th style={th}>Belge No</th><th style={th}>Tür</th><th style={th}>Banka</th><th style={th}>Keşideci</th><th style={th}>Cari</th>
              <th style={{ ...th, textAlign: 'right' }}>Tutar</th><th style={{ ...th, textAlign: 'right' }}>Tahsil</th><th style={{ ...th, textAlign: 'right' }}>Kalan</th>
              <th style={th}>Vade</th><th style={th}>Durum</th><th style={th}>Gecikme</th>
            </tr></thead>
            <tbody>
              {chk.rows.map((r: any) => (
                <tr key={r.id}>
                  <td style={{ ...td, fontWeight: 700 }}>{r.documentNo}</td>
                  <td style={td}>{CHECK_TYPE[r.type] || r.type}</td>
                  <td style={td}>{r.bankName || '—'}</td>
                  <td style={td}>{r.drawer}</td>
                  <td style={td}>{r.customerTitle}</td>
                  <td style={numCell}>{fmt(r.amount)}</td>
                  <td style={numCell}>{fmt(r.collectedAmount)}</td>
                  <td style={{ ...numCell, fontWeight: 700 }}>{fmt(r.remainingAmount)}</td>
                  <td style={td}>{r.maturityDate}</td>
                  <td style={td}>{CHECK_STATUS[r.status] || r.status}</td>
                  <td style={{ ...td, color: r.overdueDays > 0 ? 'var(--danger-text)' : undefined, fontWeight: r.overdueDays > 0 ? 700 : 400 }}>{r.overdueDays > 0 ? `${r.overdueDays} gün` : '—'}</td>
                </tr>
              ))}
              {chk.rows.length === 0 && <tr><td colSpan={11} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>Bu filtrede çek/senet kaydı yok.</td></tr>}
            </tbody>
          </table>
        </div>
      </>}

      {!loading && tab === 'openwaybills' && owb && <>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
          <div style={kpi}><div style={kpiLabel}>AÇIK İRSALİYE</div><div style={kpiValue}>{num(owb.totals.count)}</div></div>
          <div style={kpi}><div style={kpiLabel}>SATIŞ / ALIŞ</div><div style={kpiValue}>{num(owb.totals.salesCount)} / {num(owb.totals.purchaseCount)}</div></div>
          <div style={kpi}><div style={kpiLabel}>TOPLAM TUTAR</div><div style={kpiValue}>{fmt(owb.totals.amount)} ₺</div></div>
          <div style={kpi}><div style={kpiLabel}>TOPLAM MİKTAR</div><div style={kpiValue}>{num(owb.totals.quantity)}</div></div>
          <div style={kpi}><div style={kpiLabel}>CARİ SAYISI</div><div style={kpiValue}>{num(owb.totals.customerCount)}</div></div>
        </div>
        <div style={card}><div style={{ padding: '8px 12px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>Cariye Göre</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th style={th}>Cari</th><th style={{ ...th, textAlign: 'right' }}>Adet</th><th style={{ ...th, textAlign: 'right' }}>Tutar</th></tr></thead>
            <tbody>{owb.byCustomer.map((c: any) => <tr key={c.customerId}><td style={td}>{c.customerTitle}</td><td style={numCell}>{num(c.count)}</td><td style={numCell}>{fmt(c.amount)} ₺</td></tr>)}</tbody></table></div>
        <div style={card}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
              <th style={th}>İrsaliye No</th><th style={th}>Tür</th><th style={th}>Cari</th><th style={th}>Sevk Tarihi</th>
              <th style={{ ...th, textAlign: 'right' }}>Kalem</th><th style={{ ...th, textAlign: 'right' }}>Miktar</th><th style={{ ...th, textAlign: 'right' }}>Tutar</th>
              <th style={th}>Taşıyıcı / Plaka</th><th style={th}>Kaynak Sipariş</th>
            </tr></thead>
            <tbody>
              {owb.rows.map((r: any) => (
                <tr key={r.id}>
                  <td style={{ ...td, fontWeight: 700 }}>{r.waybillNo}</td>
                  <td style={td}>{r.type === 'SALES_DESPATCH' ? 'Satış' : 'Alış'}</td>
                  <td style={td}>{r.customerTitle}</td>
                  <td style={td}>{r.shipmentDate}</td>
                  <td style={numCell}>{num(r.itemCount)}</td>
                  <td style={numCell}>{num(r.quantity)}</td>
                  <td style={{ ...numCell, fontWeight: 700 }}>{fmt(r.amount)} ₺</td>
                  <td style={td}>{[r.carrierTitle, r.plateNumber].filter(Boolean).join(' · ') || '—'}</td>
                  <td style={td}>{r.sourceOrderNo || '—'}</td>
                </tr>
              ))}
              {owb.rows.length === 0 && <tr><td colSpan={9} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>Faturalanmamış irsaliye yok.</td></tr>}
            </tbody>
          </table>
        </div>
      </>}
    </div>
  );
};
