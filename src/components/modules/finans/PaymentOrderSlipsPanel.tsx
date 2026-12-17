import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, X, ReceiptText, AlertTriangle } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';
import { normalizeCurrency } from '../../../utils/financeCurrency';
import { priceCurrencies } from '../../../types/productPricing';

/**
 * ÖDEME EMRİ FİŞİ / ÖDEME PLANI PANELİ (2026-12-17 — Logo Cloud uyarlaması)
 * Logo Cloud'daki "Ödeme Emri Fişleri" ekranının karşılığı. Fiş oluşturmak
 * bakiye değiştirmez; "Uygula" kasa/banka + cari hareketi üretir (tek sefer).
 */

type Direction = 'PAYMENT' | 'COLLECTION';
const STATUS_LABELS: Record<string, string> = { DRAFT: 'Taslak', PLANNED: 'Planlandı', APPLIED: 'Uygulandı', CANCELLED: 'İptal' };
const fmt = (n: number) => (Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: '12px' };
const th: React.CSSProperties = { padding: '10px 12px', textAlign: 'left', fontSize: '12px', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 12px', borderBottom: '1px solid var(--border-light)', fontSize: '13px' };
const numCell: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const card: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: '10px', border: '1px solid var(--border-color)', overflow: 'auto' };

type ItemRow = { description: string; amount: string; dueDate: string; invoiceNo: string };
const emptyForm = () => ({ direction: 'PAYMENT' as Direction, customerId: '', currency: 'TRY', plannedDate: new Date().toISOString().slice(0, 10), description: '', items: [{ description: '', amount: '', dueDate: '', invoiceNo: '' }] as ItemRow[] });

export const PaymentOrderSlipsPanel: React.FC = () => {
  const { showToast } = useToast();
  const { refreshKey, activeTenantId, triggerRefresh } = useApp();
  const [slips, setSlips] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [cashRegisters, setCashRegisters] = useState<any[]>([]);
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);
  const [directionFilter, setDirectionFilter] = useState<'ALL' | Direction>('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);
  const [applyFor, setApplyFor] = useState<any | null>(null);
  const [applyAccount, setApplyAccount] = useState('');
  const [applyDate, setApplyDate] = useState(new Date().toISOString().slice(0, 10));

  const load = useCallback(async () => {
    void tick;
    setLoading(true); setError('');
    try {
      const res = await api.getPaymentOrderSlips({ direction: directionFilter === 'ALL' ? undefined : directionFilter, status: statusFilter === 'ALL' ? undefined : statusFilter });
      setSlips(res.slips || []);
    } catch (e) { setError((e as Error).message || 'Ödeme emri fişleri yüklenemedi.'); }
    finally { setLoading(false); }
  }, [directionFilter, statusFilter, tick]);

  useEffect(() => { void load(); }, [load, refreshKey, activeTenantId]);

  useEffect(() => {
    let alive = true;
    api.getCustomers().then(r => { if (alive) setCustomers(r.customers || []); }).catch(() => undefined);
    api.getCashRegisters().then(r => { if (alive) setCashRegisters(r.cashRegisters || []); }).catch(() => undefined);
    api.getBankAccounts().then(r => { if (alive) setBankAccounts(r.bankAccounts || []); }).catch(() => undefined);
    return () => { alive = false; };
  }, [refreshKey, activeTenantId]);

  const eligibleCustomers = customers.filter(c => form.direction === 'PAYMENT' ? (c.type === 'SUPPLIER' || c.type === 'BOTH') : (c.type === 'CUSTOMER' || c.type === 'BOTH'));
  const total = form.items.reduce((s, it) => s + (Number(it.amount) || 0), 0);

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setSaving(true);
    try {
      const res = await api.createPaymentOrderSlip({
        direction: form.direction, customerId: form.customerId, currency: form.currency, plannedDate: form.plannedDate,
        description: form.description || undefined,
        items: form.items.map(it => ({ description: it.description, amount: Number(it.amount), dueDate: it.dueDate || undefined, invoiceNo: it.invoiceNo || undefined })),
      });
      showToast(res.message || 'Ödeme emri fişi oluşturuldu.', 'success');
      setShowForm(false); setForm(emptyForm()); setTick(t => t + 1); triggerRefresh();
    } catch (err) { showToast((err as Error).message, 'error'); } finally { setSaving(false); }
  };

  const apply = async () => {
    if (!applyFor || !applyAccount) { showToast('Kasa veya banka hesabı seçin.', 'warning'); return; }
    const isCash = cashRegisters.some((c: any) => c.id === applyAccount);
    setSaving(true);
    try {
      await api.applyPaymentOrderSlip(applyFor.id, { [isCash ? 'cashRegisterId' : 'bankAccountId']: applyAccount, date: applyDate });
      showToast('Ödeme emri fişi uygulandı.', 'success');
      setApplyFor(null); setApplyAccount(''); setTick(t => t + 1); triggerRefresh();
    } catch (err) { showToast((err as Error).message, 'error'); } finally { setSaving(false); }
  };

  const cancel = async (slip: any) => {
    const reason = window.prompt('İptal gerekçesi (isteğe bağlı):', '');
    if (reason === null) return;
    try {
      const res = await api.cancelPaymentOrderSlip(slip.id, reason || undefined);
      showToast(res.message || 'Fiş iptal edildi.', 'success');
      setTick(t => t + 1);
    } catch (err) { showToast((err as Error).message, 'error'); }
  };

  return (
    <div data-testid="payment-order-slips" style={{ display: 'grid', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <h4 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '6px' }}><ReceiptText size={15} /> Ödeme Emri Fişleri</h4>
          <select aria-label="Yön filtresi" value={directionFilter} onChange={e => setDirectionFilter(e.target.value as any)} style={inp}>
            <option value="ALL">Ödeme + Tahsilat</option><option value="PAYMENT">Ödeme Emri</option><option value="COLLECTION">Tahsilat Emri</option>
          </select>
          <select aria-label="Durum filtresi" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} style={inp}>
            <option value="ALL">Tüm durumlar</option>{Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowForm(true)}><Plus size={14} /> Ödeme Emri Fişi Oluştur</button>
      </div>

      <p role="note" style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
        Fiş oluşturmak bakiyeyi değiştirmez. "Uygula" tek kasa/banka hareketi ve cari hareketi üretir; aynı fiş ikinci kez uygulanamaz.
      </p>
      {error && <div role="alert" style={{ padding: '8px 12px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)', fontSize: '12px' }}><AlertTriangle size={13} style={{ verticalAlign: '-2px' }} /> {error}</div>}

      <div style={card}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
            <th style={th}>Belge No</th><th style={th}>Yön</th><th style={th}>Cari</th><th style={th}>Plan Tarihi</th>
            <th style={{ ...th, textAlign: 'right' }}>Kalem</th><th style={{ ...th, textAlign: 'right' }}>Tutar</th><th style={th}>Durum</th><th style={th}>İşlem</th>
          </tr></thead>
          <tbody>
            {slips.map((s: any) => (
              <tr key={s.id}>
                <td style={{ ...td, fontWeight: 700 }}>{s.documentNo}</td>
                <td style={td}>{s.direction === 'PAYMENT' ? 'Ödeme' : 'Tahsilat'}</td>
                <td style={td}>{s.customerTitle}</td>
                <td style={td}>{s.plannedDate}</td>
                <td style={numCell}>{(s.items || []).length}</td>
                <td style={{ ...numCell, fontWeight: 700 }}>{fmt(s.totalAmount)} {s.currency}</td>
                <td style={td}>{STATUS_LABELS[s.status] || s.status}</td>
                <td style={td}>
                  {s.status === 'PLANNED' && <>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => { setApplyFor(s); setApplyAccount(''); }}>Uygula</button>
                    <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: '4px' }} onClick={() => cancel(s)}>İptal</button>
                  </>}
                </td>
              </tr>
            ))}
            {slips.length === 0 && !loading && <tr><td colSpan={8} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>Bu filtrede ödeme emri fişi yok.</td></tr>}
          </tbody>
        </table>
      </div>

      {showForm && (
        <div className="modal-overlay" onClick={() => setShowForm(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div role="dialog" aria-modal="true" aria-label="Ödeme Emri Fişi Oluştur" onClick={e => e.stopPropagation()} style={{ background: 'var(--bg-surface)', borderRadius: '12px', padding: '18px', width: 'min(760px, 96vw)', maxHeight: '90vh', overflow: 'auto', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '16px' }}>Ödeme Emri Fişi Oluştur</h3>
              <button type="button" aria-label="Kapat" onClick={() => setShowForm(false)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}><X size={18} /></button>
            </div>
            <form onSubmit={save} style={{ display: 'grid', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                <label style={{ fontSize: '12px' }}>Yön
                  <select aria-label="Fiş yönü" value={form.direction} onChange={e => setForm({ ...form, direction: e.target.value as Direction, customerId: '' })} style={{ ...inp, width: '100%' }}>
                    <option value="PAYMENT">Ödeme (tedarikçiye)</option><option value="COLLECTION">Tahsilat (müşteriden)</option>
                  </select>
                </label>
                <label style={{ fontSize: '12px' }}>Cari
                  <select aria-label="Cari" required value={form.customerId} onChange={e => setForm({ ...form, customerId: e.target.value })} style={{ ...inp, width: '100%' }}>
                    <option value="">Cari seçin…</option>
                    {eligibleCustomers.map((c: any) => <option key={c.id} value={c.id}>{c.title} ({c.code})</option>)}
                  </select>
                </label>
                <label style={{ fontSize: '12px' }}>Plan Tarihi
                  <input aria-label="Plan tarihi" type="date" required value={form.plannedDate} onChange={e => setForm({ ...form, plannedDate: e.target.value })} style={{ ...inp, width: '100%' }} />
                </label>
              </div>
              <label style={{ fontSize: '12px' }}>Para birimi
                <select value={form.currency} onChange={e => setForm({ ...form, currency: e.target.value })} style={{ ...inp, width: '100%' }}>
                  {priceCurrencies.map(code => <option key={code} value={code}>{code}</option>)}
                </select>
              </label>
              <label style={{ fontSize: '12px' }}>Açıklama
                <input aria-label="Fiş açıklaması" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} style={{ ...inp, width: '100%' }} />
              </label>
              <div style={{ fontWeight: 700, fontSize: '12px' }}>Kalemler</div>
              {form.items.map((it, i) => (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr auto', gap: '6px', alignItems: 'center' }}>
                  <input aria-label={`${i + 1}. kalem açıklaması`} placeholder="Açıklama" required value={it.description} onChange={e => setForm({ ...form, items: form.items.map((r, j) => j === i ? { ...r, description: e.target.value } : r) })} style={inp} />
                  <input aria-label={`${i + 1}. kalem tutarı`} type="number" min="0" step="any" placeholder="Tutar" required value={it.amount} onChange={e => setForm({ ...form, items: form.items.map((r, j) => j === i ? { ...r, amount: e.target.value } : r) })} style={inp} />
                  <input aria-label={`${i + 1}. kalem vadesi`} type="date" value={it.dueDate} onChange={e => setForm({ ...form, items: form.items.map((r, j) => j === i ? { ...r, dueDate: e.target.value } : r) })} style={inp} />
                  <input aria-label={`${i + 1}. kalem fatura no`} placeholder="Fatura no" value={it.invoiceNo} onChange={e => setForm({ ...form, items: form.items.map((r, j) => j === i ? { ...r, invoiceNo: e.target.value } : r) })} style={inp} />
                  <button type="button" className="btn btn-secondary btn-sm" aria-label={`${i + 1}. kalemi kaldır`} disabled={form.items.length === 1} onClick={() => setForm({ ...form, items: form.items.filter((_, j) => j !== i) })}><X size={13} /></button>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setForm({ ...form, items: [...form.items, { description: '', amount: '', dueDate: '', invoiceNo: '' }] })}><Plus size={13} /> Kalem Ekle</button>
                <div style={{ fontWeight: 700 }}>Toplam: {fmt(total)} {form.currency}</div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>Vazgeç</button>
                <button type="submit" className="btn btn-primary" disabled={saving || !form.customerId || total <= 0}>{saving ? 'Kaydediliyor…' : 'Fişi Oluştur'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {applyFor && (
        <div className="modal-overlay" onClick={() => setApplyFor(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div role="dialog" aria-modal="true" aria-label="Ödeme Emri Fişini Uygula" onClick={e => e.stopPropagation()} style={{ background: 'var(--bg-surface)', borderRadius: '12px', padding: '18px', width: 'min(480px, 95vw)', border: '1px solid var(--border-color)', display: 'grid', gap: '10px' }}>
            <h3 style={{ margin: 0, fontSize: '16px' }}>Fişi Uygula: {applyFor.documentNo}</h3>
            <p style={{ margin: 0, fontSize: '13px' }}>{applyFor.customerTitle} · <strong>{fmt(applyFor.totalAmount)} {applyFor.currency}</strong></p>
            <label style={{ fontSize: '12px' }}>Hesap
              <select aria-label="Kasa veya banka hesabı" value={applyAccount} onChange={e => setApplyAccount(e.target.value)} style={{ ...inp, width: '100%' }}>
                <option value="">Hesap seçin…</option>
                {cashRegisters.filter(c => normalizeCurrency(c.currency) === applyFor.currency).map(c => <option key={c.id} value={c.id}>{c.name} (Kasa)</option>)}
                {bankAccounts.filter(b => normalizeCurrency(b.currency) === applyFor.currency).map(b => <option key={b.id} value={b.id}>{b.bankName} — {b.accountName} (Banka)</option>)}
              </select>
            </label>
            <label style={{ fontSize: '12px' }}>İşlem Tarihi
              <input aria-label="İşlem tarihi" type="date" value={applyDate} onChange={e => setApplyDate(e.target.value)} style={{ ...inp, width: '100%' }} />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setApplyFor(null)}>Vazgeç</button>
              <button type="button" className="btn btn-primary" disabled={saving || !applyAccount} onClick={apply}>{saving ? 'Uygulanıyor…' : 'Uygula'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
