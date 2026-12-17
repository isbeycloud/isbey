import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, Tag, Boxes, Pencil, X } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';

/**
 * ÜRÜN SINIFLANDIRMA (2026-12-16 — Logo Cloud uyarlaması)
 * Logo'daki "Stok Kartı Kategori Listesi" ve ürün grubu yönetiminin karşılığı:
 * kategori (hiyerarşik) ve ürün grubu için ekle / düzenle / pasifleştir.
 */

const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: 'var(--radius-sm, 6px)', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: 'var(--fs-sm, 12px)' };
const th: React.CSSProperties = { padding: '10px 14px', textAlign: 'left', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)' };
const td: React.CSSProperties = { padding: '10px 14px', borderBottom: '1px solid var(--border-light)', fontSize: 'var(--fs-base, 13px)' };
const card: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: 'var(--radius-lg, 10px)', border: '1px solid var(--border-color)', overflow: 'hidden' };

export const ProductTaxonomyTab: React.FC = () => {
  const { refreshKey, activeTenantId, triggerRefresh } = useApp();
  const { showToast } = useToast();
  const [view, setView] = useState<'categories' | 'groups'>('categories');
  const [categories, setCategories] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [form, setForm] = useState({ name: '', code: '', parentId: '' });
  const [editId, setEditId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    void tick;
    setLoading(true); setError('');
    try {
      const [c, g] = await Promise.all([api.getProductCategories(), api.getProductGroupsApi()]);
      setCategories(c.categories || []); setGroups(g.groups || []);
    } catch (e) { setError((e as Error).message || 'Sınıflandırma listesi yüklenemedi.'); }
    finally { setLoading(false); }
  }, [tick]);

  useEffect(() => { void load(); }, [load, refreshKey, activeTenantId]);

  const resetForm = () => { setForm({ name: '', code: '', parentId: '' }); setEditId(null); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) { showToast('Ad zorunludur.', 'warning'); return; }
    setSaving(true);
    try {
      if (view === 'categories') {
        if (editId) await api.updateProductCategory(editId, { name: form.name, code: form.code || undefined, parentId: form.parentId || null });
        else await api.createProductCategory({ name: form.name, code: form.code || undefined, parentId: form.parentId || null });
      } else {
        if (editId) await api.updateProductGroup(editId, { name: form.name, code: form.code || undefined });
        else await api.createProductGroup({ name: form.name, code: form.code || undefined });
      }
      showToast(editId ? 'Kayıt güncellendi.' : 'Kayıt eklendi.', 'success');
      resetForm(); setTick(t => t + 1); triggerRefresh();
    } catch (err) { showToast((err as Error).message, 'error'); }
    finally { setSaving(false); }
  };

  const startEdit = (row: any) => {
    setEditId(row.id);
    setForm({ name: row.name, code: row.code || '', parentId: view === 'categories' ? (row.parentId || '') : '' });
  };

  const toggleStatus = async (row: any) => {
    try {
      await api.updateProductCategory(row.id, { status: row.status === 'ACTIVE' ? 'PASSIVE' : 'ACTIVE' });
      showToast(row.status === 'ACTIVE' ? 'Kategori pasifleştirildi.' : 'Kategori aktifleştirildi.', 'success');
      setTick(t => t + 1);
    } catch (err) { showToast((err as Error).message, 'error'); }
  };

  const rows = view === 'categories' ? categories : groups;
  const catName = (id: string | null | undefined) => (id ? categories.find(c => c.id === id)?.name || '—' : '—');

  return (
    <div data-testid="product-taxonomy" style={{ display: 'grid', gap: '12px' }}>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" className={`btn btn-sm ${view === 'categories' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={view === 'categories'} onClick={() => { setView('categories'); resetForm(); }}><Tag size={14} /> Kategoriler ({categories.length})</button>
        <button type="button" className={`btn btn-sm ${view === 'groups' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={view === 'groups'} onClick={() => { setView('groups'); resetForm(); }}><Boxes size={14} /> Ürün Grupları ({groups.length})</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
      </div>

      {error && <div role="alert" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)' }}>{error}</div>}

      <form onSubmit={submit} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', background: 'var(--bg-surface)', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
        <input aria-label={view === 'categories' ? 'Kategori adı' : 'Grup adı'} required placeholder={view === 'categories' ? 'Kategori adı (örn. Elektronik)' : 'Ürün grubu adı (örn. Bilgisayarlar)'} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} style={{ ...inp, minWidth: '220px' }} />
        <input aria-label="Kod" placeholder="Kod (isteğe bağlı)" value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} style={{ ...inp, width: '150px' }} />
        {view === 'categories' && (
          <select aria-label="Üst kategori" value={form.parentId} onChange={e => setForm({ ...form, parentId: e.target.value })} style={inp}>
            <option value="">Üst kategori yok (kök)</option>
            {categories.filter(c => c.id !== editId).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        <button type="submit" className="btn btn-primary btn-sm" disabled={saving}><Plus size={14} /> {editId ? 'Güncelle' : 'Ekle'}</button>
        {editId && <button type="button" className="btn btn-secondary btn-sm" onClick={resetForm}><X size={14} /> Vazgeç</button>}
      </form>

      {loading && !rows.length && <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)' }}>Yükleniyor…</div>}

      <div style={card}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
            <th style={th}>Ad</th><th style={th}>Kod</th>
            {view === 'categories' && <th style={th}>Üst Kategori</th>}
            {view === 'categories' && <th style={th}>Durum</th>}
            <th style={th}>Ürün Sayısı</th><th style={th}></th>
          </tr></thead>
          <tbody>
            {rows.map(r => {
              const passive = view === 'categories' && r.status === 'PASSIVE';
              return (
                <tr key={r.id} style={passive ? { opacity: 0.6 } : undefined}>
                  <td style={{ ...td, fontWeight: 700 }}>{r.name}</td>
                  <td style={{ ...td, fontFamily: 'monospace' }}>{r.code}</td>
                  {view === 'categories' && <td style={td}>{catName(r.parentId)}</td>}
                  {view === 'categories' && <td style={td}>{passive ? 'Pasif' : 'Aktif'}</td>}
                  <td style={td}>{r.productCount ?? 0} ürün</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => startEdit(r)}><Pencil size={12} /> Düzenle</button>
                    {view === 'categories' && (
                      <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: '4px' }} onClick={() => toggleStatus(r)}>{passive ? 'Aktifleştir' : 'Pasifleştir'}</button>
                    )}
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && !loading && <tr><td colSpan={6} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>{view === 'categories' ? 'Henüz kategori tanımlanmadı.' : 'Henüz ürün grubu tanımlanmadı.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
};
