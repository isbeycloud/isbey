import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, Plus, Trash2, Calculator, Save, X } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';

/**
 * REÇETE / ÜRÜN AĞACI (BOM) (2026-12-17 — Logo Cloud "Hızlı Üretim" uyarlaması)
 * Bir mamulün bileşenlerini tanımlar (bileşen, miktar, fire %) ve verilen
 * üretim miktarı için hammadde ihtiyacını patlatır. YALNIZ HESAPLAYICIdır:
 * stok düşmez, hareket/muhasebe kaydı üretmez.
 */

const fmt = (n: number) => (Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString('tr-TR', { maximumFractionDigits: 4 });
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: '12px' };
const th: React.CSSProperties = { padding: '10px 12px', textAlign: 'left', fontSize: '12px', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 12px', borderBottom: '1px solid var(--border-light)', fontSize: '13px' };
const num: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const card: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: '10px', border: '1px solid var(--border-color)', overflow: 'auto' };

interface LineDraft { componentId: string; quantity: number | string; scrapRate?: number | string; note?: string }

export const RecipeTab: React.FC = () => {
  const { showToast } = useToast();
  const { refreshKey, activeTenantId } = useApp();
  const [products, setProducts] = useState<any[]>([]);
  const [recipes, setRecipes] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [productId, setProductId] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [explodeQty, setExplodeQty] = useState<number | string>(1);
  const [exploded, setExploded] = useState<any | null>(null);
  const [exploding, setExploding] = useState(false);
  // 2026-12-23 (D4): ÜRETİM EMRİ — plan, emir listesi, tamamla/iptal.
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [prodQty, setProdQty] = useState<number | string>(1);
  const [extraScrap, setExtraScrap] = useState<number | string>('');
  const [prodPlan, setProdPlan] = useState<any | null>(null);
  const [prodBusy, setProdBusy] = useState(false);
  const [prodError, setProdError] = useState('');

  const load = useCallback(async () => {
    void tick;
    setLoading(true); setError('');
    try {
      const [p, r, meta, o] = await Promise.all([
        api.getProducts(), api.getRecipes(),
        api.getProductMeta().catch(() => ({ success: false as const, groups: [], warehouses: [] as any[] })),
        api.getProductionOrders().catch(() => ({ success: false as const, orders: [] as any[] })),
      ]);
      setProducts((p.products || []).filter((x: any) => x.active !== false));
      setRecipes(r.recipes || []);
      setWarehouses(meta.success ? (meta.warehouses || []) : []);
      setWarehouseId(current => current || (meta.success ? ((meta.warehouses || [])[0]?.id || '') : ''));
      setOrders(o.success ? (o.orders || []) : []);
    } catch (e) { setError((e as Error).message || 'Reçeteler yüklenemedi.'); }
    finally { setLoading(false); }
  }, [tick]);

  useEffect(() => { void load(); }, [load, refreshKey, activeTenantId]);

  const productMap = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);
  const recipeFor = useCallback((pid: string) => recipes.find(r => r.productId === pid), [recipes]);

  const selectProduct = async (pid: string) => {
    setProductId(pid);
    setExploded(null);
    if (!pid) { setLines([]); return; }
    try {
      const res = await api.getRecipe(pid);
      setLines((res.recipe?.lines || []).map((l: any) => ({ componentId: l.componentId, quantity: l.quantity, scrapRate: l.scrapRate ?? '' })));
    } catch { setLines([]); }
  };

  const addLine = () => setLines(prev => [...prev, { componentId: '', quantity: 1, scrapRate: '' }]);
  const updateLine = (i: number, patch: Partial<LineDraft>) => setLines(prev => prev.map((l, idx) => idx === i ? { ...l, ...patch } : l));
  const removeLine = (i: number) => setLines(prev => prev.filter((_, idx) => idx !== i));

  const save = async () => {
    if (!productId) { showToast('Önce bir mamul (ürün) seçin.', 'warning'); return; }
    const cleaned = lines
      .filter(l => l.componentId)
      .map(l => ({ componentId: l.componentId, quantity: Number(l.quantity), ...(l.scrapRate !== '' && l.scrapRate !== undefined ? { scrapRate: Number(l.scrapRate) } : {}) }));
    if (!cleaned.length) { showToast('En az bir bileşen ekleyin.', 'warning'); return; }
    setSaving(true);
    try {
      const res = await api.saveRecipe(productId, { lines: cleaned });
      showToast(res.message || 'Reçete kaydedildi.', 'success');
      setTick(t => t + 1);
    } catch (e) { showToast((e as Error).message || 'Reçete kaydedilemedi.', 'error'); }
    finally { setSaving(false); }
  };

  const removeRecipe = async (pid: string) => {
    try {
      const res = await api.deleteRecipe(pid);
      showToast(res.message || 'Reçete silindi.', 'success');
      if (pid === productId) { setLines([]); setExploded(null); }
      setTick(t => t + 1);
    } catch (e) { showToast((e as Error).message || 'Reçete silinemedi.', 'error'); }
  };

  const runExplode = async () => {
    if (!productId) return;
    const q = Number(explodeQty);
    if (!(q > 0)) { showToast('Üretim miktarı 0’dan büyük olmalı.', 'warning'); return; }
    setExploding(true);
    try {
      const res = await api.explodeRecipe(productId, q);
      setExploded(res);
    } catch (e) { showToast((e as Error).message || 'Patlatma yapılamadı.', 'error'); setExploded(null); }
    finally { setExploding(false); }
  };

  // 2026-12-23 (D4): ÜRETİM EMRİ işlemleri.
  const loadOrders = async () => {
    try {
      const o = await api.getProductionOrders();
      if (o.success) setOrders(o.orders || []);
    } catch { /* liste tazelenemedi; mevcut görünüm kalır */ }
  };

  const productionProduct = productMap.get(productId);

  const runPreview = async () => {
    setProdError(''); setProdPlan(null);
    if (!productId) { setProdError('Önce bir mamul (ürün) seçin.'); return; }
    if (!warehouseId) { setProdError('Üretim deposu seçin.'); return; }
    const q = Number(prodQty);
    if (!(q > 0)) { setProdError('Üretim miktarı 0’dan büyük olmalı.'); return; }
    setProdBusy(true);
    try {
      const res = await api.previewProductionOrder({ productId, quantity: q, warehouseId, ...(extraScrap !== '' ? { extraScrapPct: Number(extraScrap) } : {}) });
      setProdPlan(res.plan);
    } catch (e) { setProdError((e as Error).message || 'Üretim planı hesaplanamadı.'); }
    finally { setProdBusy(false); }
  };

  const createOrder = async () => {
    setProdError('');
    if (!productId) { setProdError('Önce bir mamul (ürün) seçin.'); return; }
    if (!warehouseId) { setProdError('Üretim deposu seçin.'); return; }
    const q = Number(prodQty);
    if (!(q > 0)) { setProdError('Üretim miktarı 0’dan büyük olmalı.'); return; }
    setProdBusy(true);
    try {
      const res = await api.createProductionOrder({ productId, quantity: q, warehouseId, ...(extraScrap !== '' ? { extraScrapPct: Number(extraScrap) } : {}) });
      showToast(res.message || 'Üretim emri oluşturuldu (planlandı).', 'success');
      await loadOrders();
    } catch (e) { setProdError((e as Error).message || 'Üretim emri oluşturulamadı.'); }
    finally { setProdBusy(false); }
  };

  const completeOrder = async (order: any) => {
    if (!window.confirm(`${order.orderNo}: hammadde çıkışı ve ${order.quantity} ${order.unit} ${order.productName} girişi işlenecek. Onaylıyor musunuz?`)) return;
    setProdError('');
    setProdBusy(true);
    try {
      const res = await api.completeProductionOrder(order.id);
      showToast(res.message || 'Üretim emri tamamlandı.', 'success');
      await loadOrders();
      setTick(t => t + 1);
    } catch (e) { setProdError((e as Error).message || 'Üretim emri tamamlanamadı.'); }
    finally { setProdBusy(false); }
  };

  const cancelOrder = async (order: any) => {
    if (!window.confirm(`${order.orderNo} planlı üretim emri iptal edilsin mi? (Stok hareketi oluşmamıştır.)`)) return;
    setProdError('');
    setProdBusy(true);
    try {
      const res = await api.cancelProductionOrder(order.id);
      showToast(res.message || 'Üretim emri iptal edildi.', 'success');
      await loadOrders();
    } catch (e) { setProdError((e as Error).message || 'Üretim emri iptal edilemedi.'); }
    finally { setProdBusy(false); }
  };

  const componentCandidates = products.filter(p => p.id !== productId);

  return (
    <div data-testid="recipe-tab" style={{ display: 'grid', gap: '12px' }}>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
          Mamul (ürün)
          <select className="form-select" aria-label="Reçete ürünü" style={{ ...inp, minWidth: '240px' }} value={productId} onChange={e => void selectProduct(e.target.value)}>
            <option value="">— Ürün seçin —</option>
            {products.map(p => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
        {productId && <>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void save()} disabled={saving}><Save size={13} /> Reçeteyi Kaydet</button>
          {recipeFor(productId) && <button type="button" className="btn btn-secondary btn-sm" onClick={() => void removeRecipe(productId)}><Trash2 size={13} /> Reçeteyi Sil</button>}
        </>}
      </div>

      {error && <div role="alert" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)' }}>{error}</div>}

      {productId && (
        <div style={card}>
          <div style={{ padding: '8px 12px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>
            Bileşenler — {productMap.get(productId)?.name || ''}
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
              <th style={th}>Bileşen</th><th style={{ ...th, textAlign: 'right' }}>Miktar</th><th style={{ ...th, textAlign: 'right' }}>Fire %</th><th style={{ ...th, width: '40px' }}></th>
            </tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td style={td}>
                    <select className="form-select" aria-label={`Bileşen ${i + 1}`} style={{ ...inp, width: '100%' }} value={l.componentId} onChange={e => updateLine(i, { componentId: e.target.value })}>
                      <option value="">— Bileşen seçin —</option>
                      {componentCandidates.map(p => <option key={p.id} value={p.id}>{p.code} · {p.name} ({p.unit})</option>)}
                    </select>
                  </td>
                  <td style={num}><input type="number" min={0} step="any" className="form-input" aria-label={`Bileşen ${i + 1} miktarı`} style={{ ...inp, width: '90px', textAlign: 'right' }} value={l.quantity} onChange={e => updateLine(i, { quantity: e.target.value })} /></td>
                  <td style={num}><input type="number" min={0} max={100} step="any" className="form-input" aria-label={`Bileşen ${i + 1} fire oranı`} style={{ ...inp, width: '80px', textAlign: 'right' }} value={l.scrapRate ?? ''} onChange={e => updateLine(i, { scrapRate: e.target.value })} /></td>
                  <td style={{ ...td, textAlign: 'center' }}><button type="button" className="btn btn-secondary btn-sm" aria-label={`Bileşen ${i + 1} satırını kaldır`} onClick={() => removeLine(i)}><X size={13} /></button></td>
                </tr>
              ))}
              {lines.length === 0 && <tr><td colSpan={4} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '20px' }}>Bu ürün için reçete yok. Bileşen ekleyip kaydedin.</td></tr>}
            </tbody>
          </table>
          <div style={{ padding: '8px 12px' }}><button type="button" className="btn btn-secondary btn-sm" onClick={addLine}><Plus size={13} /> Bileşen Ekle</button></div>
        </div>
      )}

      {productId && (
        <div style={card}>
          <div style={{ padding: '8px 12px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <Calculator size={14} /> Üretim İhtiyacı (patlatma)
            <input type="number" min={0} step="any" className="form-input" aria-label="Üretim miktarı" style={{ ...inp, width: '100px' }} value={explodeQty} onChange={e => setExplodeQty(e.target.value)} />
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void runExplode()} disabled={exploding}>{exploding ? 'Hesaplanıyor…' : 'Hesapla'}</button>
          </div>
          {exploded && (
            <div style={{ padding: '10px 12px' }}>
              {exploded.warning && <div role="status" style={{ color: 'var(--warning-text)', marginBottom: '8px' }}>{exploded.warning}</div>}
              {exploded.intermediates?.length > 0 && (
                <div style={{ marginBottom: '10px' }}>
                  <div style={{ fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>Ara mamuller</div>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <tbody>{exploded.intermediates.map((it: any) => (
                      <tr key={it.productId}><td style={td}>{it.code} · {it.name}</td><td style={{ ...num, fontWeight: 700 }}>{fmt(it.quantity)} {it.unit}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              <div style={{ fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>Hammadde / bileşen ihtiyacı</div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}><th style={th}>Kod</th><th style={th}>Bileşen</th><th style={{ ...th, textAlign: 'right' }}>İhtiyaç</th><th style={th}>Birim</th><th style={th}>Yol</th></tr></thead>
                <tbody>
                  {exploded.lines.map((l: any) => (
                    <tr key={l.componentId}>
                      <td style={{ ...td, fontFamily: 'monospace' }}>{l.componentCode}</td>
                      <td style={td}>{l.componentName}</td>
                      <td style={{ ...num, fontWeight: 700 }}>{fmt(l.quantity)}</td>
                      <td style={td}>{l.unit}</td>
                      <td style={{ ...td, color: 'var(--text-muted)', fontSize: '11px' }}>{(l.path || []).join(' → ')}</td>
                    </tr>
                  ))}
                  {exploded.lines.length === 0 && <tr><td colSpan={5} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '16px' }}>Bileşen ihtiyacı yok (reçete tanımlı değil).</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {recipes.length > 0 && (
        <div style={card}>
          <div style={{ padding: '8px 12px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>Tanımlı Reçeteler ({recipes.length})</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}><th style={th}>Kod</th><th style={th}>Mamul</th><th style={{ ...th, textAlign: 'right' }}>Bileşen</th><th style={th}>İşlem</th></tr></thead>
            <tbody>
              {recipes.map((r: any) => (
                <tr key={r.id}>
                  <td style={{ ...td, fontFamily: 'monospace' }}>{r.productCode}</td>
                  <td style={td}>{r.productName}</td>
                  <td style={num}>{r.lineCount}</td>
                  <td style={{ ...td, display: 'flex', gap: '6px' }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void selectProduct(r.productId)}>Düzenle</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void removeRecipe(r.productId)}><Trash2 size={13} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 2026-12-23 (D4): ÜRETİM EMRİ — reçeteden hammadde çıkışı + fire + mamul girişi */}
      <div style={card} data-testid="production-order-panel">
        <div style={{ padding: '8px 12px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>
          Üretim Emri — hammadde çıkışı + fire + mamul girişi
        </div>
        <div style={{ padding: '10px 12px', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Depo
            <select className="form-select" aria-label="Üretim deposu" style={{ ...inp, minWidth: '170px', marginLeft: '6px' }} value={warehouseId} onChange={e => setWarehouseId(e.target.value)}>
              <option value="">— Depo seçin —</option>
              {warehouses.map((w: any) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </label>
          <label style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Miktar
            <input type="number" min={0} step="any" className="form-input" aria-label="Üretim emri miktarı" style={{ ...inp, width: '90px', marginLeft: '6px' }} value={prodQty} onChange={e => setProdQty(e.target.value)} />
          </label>
          <label style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Ek fire %
            <input type="number" min={0} max={100} step="any" className="form-input" aria-label="Ek fire oranı" style={{ ...inp, width: '80px', marginLeft: '6px' }} value={extraScrap} onChange={e => setExtraScrap(e.target.value)} />
          </label>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void runPreview()} disabled={prodBusy || !productId}>Plan Önizle</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void createOrder()} disabled={prodBusy || !productId}>Üretim Emri Aç</button>
        </div>
        {!productId && <div style={{ padding: '0 12px 10px', fontSize: '12px', color: 'var(--text-muted)' }}>Mamul seçildiğinde üretim emri bu mamulün reçetesiyle açılır.</div>}
        {prodError && <div role="alert" style={{ margin: '0 12px 10px', padding: '8px 12px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)', display: 'flex', gap: '8px', alignItems: 'center' }}><span style={{ flex: 1 }}>{prodError}</span><button type="button" className="btn btn-secondary btn-sm" onClick={() => setProdError('')}>Kapat</button></div>}
        {prodPlan && (
          <div style={{ padding: '10px 12px', borderTop: '1px solid var(--border-color)' }}>
            <div style={{ fontWeight: 700, marginBottom: '6px' }}>Plan: {prodPlan.quantity} {prodPlan.unit} {prodPlan.productName} — tahmini birim maliyet {fmt(prodPlan.unitCost)} ₺</div>
            {prodPlan.shortages?.length > 0 && (
              <div role="status" style={{ color: 'var(--warning-text)', marginBottom: '8px' }}>
                Eksik stok: {prodPlan.shortages.map((s: any) => `${s.productName} (gerekli ${fmt(s.need)}, mevcut ${fmt(s.available)} ${s.unit})`).join(' · ')}
              </div>
            )}
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}><th style={th}>Bileşen</th><th style={{ ...th, textAlign: 'right' }}>Gerekli</th><th style={{ ...th, textAlign: 'right' }}>Sarf</th><th style={{ ...th, textAlign: 'right' }}>Fire</th><th style={{ ...th, textAlign: 'right' }}>Maliyet</th></tr></thead>
              <tbody>{prodPlan.components.map((c: any) => (
                <tr key={c.productId}><td style={td}>{c.productCode} · {c.productName}</td><td style={num}>{fmt(c.requiredQuantity)} {c.unit}</td><td style={num}>{fmt(c.consumedQuantity)}</td><td style={num}>{fmt(c.scrapQuantity)}</td><td style={num}>{fmt(c.totalCost)} ₺</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {orders.length > 0 && (
          <div style={{ padding: '0 12px 12px' }}>
            <div style={{ fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>Üretim Emirleri ({orders.length})</div>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}><th style={th}>No</th><th style={th}>Mamul</th><th style={{ ...th, textAlign: 'right' }}>Miktar</th><th style={th}>Durum</th><th style={th}>Birim Maliyet</th><th style={th}>İşlem</th></tr></thead>
              <tbody>{orders.map((o: any) => (
                <tr key={o.id}>
                  <td style={{ ...td, fontFamily: 'monospace' }}>{o.orderNo}</td>
                  <td style={td}>{o.productName}</td>
                  <td style={num}>{fmt(o.quantity)} {o.unit}</td>
                  <td style={td}>{o.status === 'COMPLETED' ? 'Tamamlandı' : o.status === 'CANCELLED' ? 'İptal' : 'Planlandı'}</td>
                  <td style={num}>{o.unitCost != null ? `${fmt(o.unitCost)} ₺` : '—'}</td>
                  <td style={{ ...td, display: 'flex', gap: '6px' }}>
                    {o.status === 'PLANNED' && <>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => void completeOrder(o)} disabled={prodBusy}>Tamamla</button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => void cancelOrder(o)} disabled={prodBusy}>İptal</button>
                    </>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
