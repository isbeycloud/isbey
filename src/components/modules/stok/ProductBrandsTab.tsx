import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Tag, Pencil, X } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';

/**
 * ÜRÜN MARKALARI (2026-12-20)
 * Stok kataloğunda Kategoriler'den AYRI sekme: ürün kartındaki `brand`
 * alanından türetilmiş marka listesi. Ayrı koleksiyon yoktur — marka ürünün
 * kendi alanında kalır (tek gerçek kaynak). Buradan yalnız marka adı topluca
 * yeniden adlandırılır (ürünlerin brand alanı güncellenir; başka alan değişmez).
 */

const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: 'var(--radius-sm, 6px)', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: 'var(--fs-sm, 12px)' };
const th: React.CSSProperties = { padding: '10px 14px', textAlign: 'left', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)' };
const td: React.CSSProperties = { padding: '10px 14px', borderBottom: '1px solid var(--border-light)', fontSize: 'var(--fs-base, 13px)' };
const card: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: 'var(--radius-lg, 10px)', border: '1px solid var(--border-color)', overflow: 'hidden' };

export const ProductBrandsTab: React.FC = () => {
  const { refreshKey, activeTenantId, triggerRefresh } = useApp();
  const { showToast } = useToast();
  const [brands, setBrands] = useState<Array<{ name: string; productCount: number }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [editFrom, setEditFrom] = useState<string | null>(null);
  const [editTo, setEditTo] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    void tick;
    setLoading(true); setError('');
    try {
      const res = await api.getProductBrands();
      setBrands(res.brands || []);
    } catch (e) { setError((e as Error).message || 'Marka listesi yüklenemedi.'); }
    finally { setLoading(false); }
  }, [tick]);

  useEffect(() => { void load(); }, [load, refreshKey, activeTenantId]);

  const startEdit = (name: string) => { setEditFrom(name); setEditTo(name); };

  const saveEdit = async () => {
    if (!editFrom || !editTo.trim() || saving) return;
    setSaving(true);
    try {
      const res = await api.renameProductBrand(editFrom, editTo.trim());
      showToast(res.message || 'Marka güncellendi.', 'success');
      setEditFrom(null); setEditTo('');
      setTick(t => t + 1); triggerRefresh();
    } catch (e) { showToast((e as Error).message || 'Marka güncellenemedi.', 'error'); }
    finally { setSaving(false); }
  };

  return (
    <div data-testid="product-brands" style={{ display: 'grid', gap: '12px' }}>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}><Tag size={14} /> Markalar ({brands.length})</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
        <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Marka, ürün kartının Marka alanından gelir. Buradan topluca yeniden adlandırabilirsiniz.</span>
      </div>

      {error && <div role="alert" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)' }}>{error}</div>}

      {editFrom !== null && (
        <form onSubmit={e => { e.preventDefault(); void saveEdit(); }} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', background: 'var(--bg-surface)', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Markayı yeniden adlandır:</span>
          <span style={{ fontWeight: 700 }}>{editFrom}</span>
          <span style={{ color: 'var(--text-muted)' }}>→</span>
          <input aria-label="Yeni marka adı" required value={editTo} onChange={e => setEditTo(e.target.value)} style={{ ...inp, minWidth: '200px' }} />
          <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>{saving ? 'Kaydediliyor…' : 'Güncelle'}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setEditFrom(null); setEditTo(''); }}><X size={14} /> Vazgeç</button>
        </form>
      )}

      {loading && !brands.length && <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)' }}>Yükleniyor…</div>}

      <div style={card}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
            <th style={th}>Marka</th><th style={th}>Ürün Sayısı</th><th style={th}></th>
          </tr></thead>
          <tbody>
            {brands.map(b => (
              <tr key={b.name}>
                <td style={{ ...td, fontWeight: 700 }}>{b.name}</td>
                <td style={td}>{b.productCount} ürün</td>
                <td style={{ ...td, whiteSpace: 'nowrap' }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => startEdit(b.name)}><Pencil size={12} /> Düzenle</button>
                </td>
              </tr>
            ))}
            {brands.length === 0 && !loading && <tr><td colSpan={3} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>Henüz marka tanımlanmadı. Ürün kartında Marka alanını doldurun.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
};
