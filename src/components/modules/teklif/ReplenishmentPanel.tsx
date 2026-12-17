import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, AlertTriangle, PackageSearch, CheckCircle2, X } from 'lucide-react';
import { api } from '../../../services/api';
import { useToast } from '../../../context/ToastContext';
import { useApp } from '../../../context/AppContext';

/**
 * OTOMATİK TEDARİK ÖNERİSİ (2026-12-16 — Logo Cloud uyarlaması)
 * Kritik stok seviyesine inen ürünler için TEK TIKLA satınalma siparişi
 * taslağı: önerilen miktar, tahmini birim fiyat, son alış tedarikçisi.
 * Tedarikçisi bilinmeyen öneriler siparişe DÖNÜŞMEZ (açık uyarı).
 */

const fmt = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { maximumFractionDigits: 3 });

const card: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: '10px', border: '1px solid var(--border-color)', overflow: 'hidden' };
const th: React.CSSProperties = { padding: '10px 12px', textAlign: 'left', fontSize: '12px', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 12px', borderBottom: '1px solid var(--border-light)', fontSize: '13px' };
const numTd: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };

interface Props { isOpen: boolean; onClose: () => void; warehouseId?: string; }

export const ReplenishmentPanel: React.FC<Props> = ({ isOpen, onClose, warehouseId }) => {
  const { showToast } = useToast();
  const { triggerRefresh } = useApp();
  const [data, setData] = useState<{ items: any[]; totals: any; groups: any[]; today: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [created, setCreated] = useState<any[] | null>(null);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    if (!isOpen) return;
    void tick;
    setLoading(true); setError('');
    try {
      const res = await api.getReplenishmentSuggestions(warehouseId ? { warehouseId } : undefined);
      setData({ items: res.items || [], totals: res.totals, groups: res.groups || [], today: res.today });
      setSelected(Object.fromEntries((res.items || []).map((i: any) => [i.productId, true])));
    } catch (e) { setError((e as Error).message || 'Tedarik önerisi yüklenemedi.'); }
    finally { setLoading(false); }
  }, [isOpen, warehouseId, tick]);

  useEffect(() => { void load(); }, [load]);

  if (!isOpen) return null;

  const chosenIds = Object.keys(selected).filter(id => selected[id]);
  const chosenItems = (data?.items || []).filter((i: any) => selected[i.productId]);
  const estimated = chosenItems.reduce((s: number, i: any) => s + (Number(i.estimatedTotal) || 0), 0);
  const groupsChosen = (data?.groups || []).filter((g: any) => g.items.some((i: any) => selected[i.productId]));
  const unassignedChosen = chosenItems.filter((i: any) => !i.supplierId);

  const submit = async () => {
    if (!chosenIds.length) { showToast('Sipariş için en az bir kalem seçin.', 'warning'); return; }
    if (groupsChosen.length === 0) { showToast('Seçilen kalemlerin hiçbirinin tedarikçisi bilinmiyor. Önce tedarikçi kartı/alış faturası gerekli.', 'warning'); return; }
    setSaving(true);
    try {
      const res = await api.autoReplenishOrders({ productIds: chosenIds, warehouseId: warehouseId || undefined, groupBySupplier: true });
      setCreated(res.orders || []);
      showToast(res.message || 'Taslak satınalma siparişi oluşturuldu.', 'success');
      triggerRefresh();
      setTick(t => t + 1);
    } catch (e) { showToast((e as Error).message, 'error'); }
    finally { setSaving(false); }
  };

  return (
    <div className="modal-overlay" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
      <div role="dialog" aria-modal="true" aria-label="Otomatik Tedarik Önerisi" onClick={e => e.stopPropagation()}
        style={{ background: 'var(--bg-surface)', borderRadius: '12px', width: 'min(1080px, 96vw)', maxHeight: '90vh', overflowY: 'auto', padding: '18px', border: '1px solid var(--border-color)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
          <h3 style={{ margin: 0, fontSize: '16px', display: 'flex', alignItems: 'center', gap: '8px' }}><PackageSearch size={18} /> Otomatik Tedarik Önerisi</h3>
          <button type="button" aria-label="Kapat" onClick={onClose} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}><X size={18} /></button>
        </div>
        <p style={{ margin: '0 0 10px', fontSize: '12px', color: 'var(--text-muted)' }}>
          Kritik stok seviyesindeki ürünler için önerilen sipariş miktarı = hedef stok − mevcut stok. Tedarikçi, ürünün <b>son alış faturasındaki</b> tedarikçidir; seçili kalemler için her tedarikçiye ayrı <b>taslak satınalma siparişi</b> açılır.
        </p>
        {error && <div role="alert" style={{ padding: '8px 12px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)', marginBottom: '8px' }}>{error}</div>}
        {loading && !data && <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)' }}>Öneriler hesaplanıyor…</div>}

        {data && data.items.length === 0 && (
          <div style={{ padding: '26px', textAlign: 'center', color: 'var(--text-muted)' }}>Kritik stok seviyesinde ürün yok — sipariş önerisi bulunmuyor.</div>
        )}

        {data && data.items.length > 0 && (
          <>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '8px' }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                {data.items.length} ürün · tahmini toplam {fmt(data.totals.estimatedTotal)} ₺ · tedarikçisi bilinmeyen {data.totals.withoutSupplier}
              </span>
            </div>
            <div style={card}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                  <th style={th}></th><th style={th}>Kod</th><th style={th}>Ürün</th><th style={{ ...th, textAlign: 'right' }}>Mevcut</th>
                  <th style={{ ...th, textAlign: 'right' }}>Kritik</th><th style={{ ...th, textAlign: 'right' }}>Önerilen Sipariş</th>
                  <th style={{ ...th, textAlign: 'right' }}>Tahmini Birim Fiyat</th><th style={{ ...th, textAlign: 'right' }}>Tahmini Toplam</th><th style={th}>Tedarikçi</th>
                </tr></thead>
                <tbody>
                  {data.items.map((it: any) => (
                    <tr key={it.productId}>
                      <td style={td}><input type="checkbox" aria-label={`${it.name} seç`} checked={!!selected[it.productId]} onChange={e => setSelected(s => ({ ...s, [it.productId]: e.target.checked }))} /></td>
                      <td style={{ ...td, fontFamily: 'monospace', fontWeight: 700, color: 'var(--info)' }}>{it.code}</td>
                      <td style={td}>{it.name}</td>
                      <td style={{ ...numTd, color: it.currentStock <= 0 ? 'var(--danger-text)' : 'inherit', fontWeight: 700 }}>{num(it.currentStock)} {it.unit}</td>
                      <td style={numTd}>{num(it.criticalStock)}</td>
                      <td style={{ ...numTd, fontWeight: 700, color: 'var(--primary)' }}>{num(it.suggestedQuantity)}</td>
                      <td style={numTd}>{fmt(it.estimatedUnitPrice)}</td>
                      <td style={{ ...numTd, fontWeight: 700 }}>{fmt(it.estimatedTotal)}</td>
                      <td style={td}>{it.supplierTitle || <span style={{ color: 'var(--warning-text)', fontWeight: 700 }}><AlertTriangle size={12} style={{ verticalAlign: '-2px' }} /> tedarikçi yok</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {unassignedChosen.length > 0 && (
              <p role="note" style={{ margin: '8px 0 0', fontSize: '12px', color: 'var(--warning-text)' }}>
                <AlertTriangle size={13} style={{ verticalAlign: '-2px' }} /> Seçilen {unassignedChosen.length} kalemin tedarikçisi bilinmiyor — bunlar için sipariş açılmaz (son alış faturası olmayan ürünlere tedarikçi kartından alış yapın veya siparişi elle oluşturun).
              </p>
            )}
            {groupsChosen.length > 0 && (
              <p style={{ margin: '8px 0 0', fontSize: '12px', color: 'var(--text-muted)' }}>
                {groupsChosen.length} tedarikçi için {groupsChosen.length} ayrı taslak satınalma siparişi açılacak:
                {' '}{groupsChosen.map((g: any) => `${g.supplierTitle} (${g.items.filter((i: any) => selected[i.productId]).length} kalem)`).join(', ')}.
              </p>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '12px', alignItems: 'center' }}>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)', marginRight: 'auto' }}>Seçili {chosenIds.length} kalem · tahmini {fmt(estimated)} ₺</span>
              <button type="button" className="btn btn-secondary" onClick={onClose}>Kapat</button>
              <button type="button" className="btn btn-primary" onClick={submit} disabled={saving || chosenIds.length === 0}>
                {saving ? 'Oluşturuluyor…' : `Taslak Sipariş Oluştur (${groupsChosen.length})`}
              </button>
            </div>
          </>
        )}

        {created && created.length > 0 && (
          <div style={{ marginTop: '14px', padding: '10px 12px', borderRadius: '8px', background: 'var(--success-bg, #ecfdf5)', color: 'var(--success-text, #047857)', fontSize: '13px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, marginBottom: '4px' }}><CheckCircle2 size={15} /> Oluşturulan taslak siparişler</div>
            {created.map((o: any) => <div key={o.id}>{o.orderNo} — {o.customerTitle} ({o.items?.length || 0} kalem, {fmt(o.grandTotal)} ₺)</div>)}
          </div>
        )}
      </div>
    </div>
  );
};
