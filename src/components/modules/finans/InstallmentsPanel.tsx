import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, CalendarClock, X } from 'lucide-react';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useToast } from '../../../context/ToastContext';

/**
 * ÖDEME / TAHSİLAT TAKSİT PLANLARI (2026-12-16 — Logo Cloud uyarlaması)
 * Logo'daki "Taksitlendirme Bilgileri" + "Ödemesi ve Tahsilatı Yapılacak
 * Taksitler" ekranının karşılığı. Plan oluşturmak bakiye değiştirmez; her
 * taksit ödemesi kasa/banka + cari hareketi üretir.
 */

type Direction = 'RECEIVABLE' | 'PAYABLE';
const fmt = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const STATE_LABELS: Record<string, string> = { PAID: 'Ödenmiş', PARTIAL: 'Kısmen Ödenmiş', OPEN: 'Bekliyor', OVERDUE: 'Vadesi Geçmiş', CANCELLED: 'İptal' };
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: '12px' };
const th: React.CSSProperties = { padding: '10px 12px', textAlign: 'left', fontSize: '12px', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '10px 12px', borderBottom: '1px solid var(--border-light)', fontSize: '13px' };
const num: React.CSSProperties = { ...td, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const card: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: '10px', border: '1px solid var(--border-color)', overflow: 'auto' };

const emptyForm = () => ({ direction: 'RECEIVABLE' as Direction, totalAmount: '', currency: 'TRY', firstDueDate: new Date().toISOString().slice(0, 10), installmentCount: '3', intervalMonths: '1', customerId: '', note: '' });

export const InstallmentsPanel: React.FC = () => {
  const { showToast } = useToast();
  const { refreshKey, activeTenantId, triggerRefresh } = useApp();
  const [view, setView] = useState<'upcoming' | 'plans'>('upcoming');
  const [upcoming, setUpcoming] = useState<any>(null);
  const [plans, setPlans] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [cashRegisters, setCashRegisters] = useState<any[]>([]);
  const [bankAccounts, setBankAccounts] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);
  const [openPlanId, setOpenPlanId] = useState<string | null>(null);
  const [payForm, setPayForm] = useState<Record<string, { amount: string; accountId: string; kind: 'cash' | 'bank' }>>({});

  const load = useCallback(async () => {
    void tick;
    setLoading(true); setError('');
    try {
      const [up, pl] = await Promise.all([api.getUpcomingInstallments(), api.getInstallments()]);
      setUpcoming(up); setPlans(pl.plans || []);
    } catch (e) { setError((e as Error).message || 'Taksit planları yüklenemedi.'); }
    finally { setLoading(false); }
  }, [tick]);

  useEffect(() => { void load(); }, [load, refreshKey, activeTenantId]);

  useEffect(() => {
    if (!showForm) return;
    let alive = true;
    api.getCustomers().then(r => { if (alive) setCustomers(r.customers || []); }).catch(() => undefined);
    api.getCashRegisters().then(r => { if (alive) setCashRegisters(r.cashRegisters || []); }).catch(() => undefined);
    api.getBankAccounts().then(r => { if (alive) setBankAccounts(r.bankAccounts || []); }).catch(() => undefined);
    return () => { alive = false; };
  }, [showForm]);

  // Ödeme formu için hesap listelerini de yükle
  useEffect(() => {
    let alive = true;
    api.getCashRegisters().then(r => { if (alive) setCashRegisters(r.cashRegisters || []); }).catch(() => undefined);
    api.getBankAccounts().then(r => { if (alive) setBankAccounts(r.bankAccounts || []); }).catch(() => undefined);
    return () => { alive = false; };
  }, [refreshKey, activeTenantId]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setSaving(true);
    try {
      await api.createInstallmentPlan({
        direction: form.direction, totalAmount: Number(form.totalAmount), currency: form.currency,
        firstDueDate: form.firstDueDate, installmentCount: Number(form.installmentCount), intervalMonths: Number(form.intervalMonths) || 1,
        customerId: form.customerId || undefined, note: form.note || undefined,
      });
      showToast('Taksit planı oluşturuldu.', 'success');
      setShowForm(false); setForm(emptyForm()); setTick(t => t + 1); triggerRefresh();
    } catch (err) { showToast((err as Error).message, 'error'); } finally { setSaving(false); }
  };

  const pay = async (plan: any, inst: any) => {
    const key = `${plan.id}:${inst.no}`;
    const f = payForm[key];
    if (!f?.amount || Number(f.amount) <= 0) { showToast('Ödeme tutarı girin.', 'warning'); return; }
    if (!f.accountId) { showToast('Kasa veya banka seçin.', 'warning'); return; }
    setSaving(true);
    try {
      const res = await api.payInstallment(plan.id, inst.no, {
        amount: Number(f.amount), cashRegisterId: f.kind === 'cash' ? f.accountId : undefined, bankAccountId: f.kind === 'bank' ? f.accountId : undefined,
      });
      showToast('Taksit ödemesi işlendi.', 'success');
      // Planı listede güncelle
      setPlans(prev => prev.map(p => p.id === res.plan.id ? res.plan : p));
      setTick(t => t + 1); triggerRefresh();
    } catch (err) { showToast((err as Error).message, 'error'); } finally { setSaving(false); }
  };

  const cancel = async (plan: any) => {
    try { await api.cancelInstallmentPlan(plan.id); showToast('Plan iptal edildi.', 'success'); setTick(t => t + 1); }
    catch (err) { showToast((err as Error).message, 'error'); }
  };

  return (
    <div data-testid="installments" style={{ display: 'grid', gap: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button type="button" className={`btn btn-sm ${view === 'upcoming' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={view === 'upcoming'} onClick={() => setView('upcoming')}><CalendarClock size={14} /> Ödemesi/Tahsilatı Yapılacaklar</button>
          <button type="button" className={`btn btn-sm ${view === 'plans' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={view === 'plans'} onClick={() => setView('plans')}>Taksit Planları</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTick(t => t + 1)} disabled={loading}><RefreshCw size={13} /> Yenile</button>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowForm(true)}><Plus size={14} /> Taksit Planı Oluştur</button>
      </div>

      {error && <div role="alert" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)' }}>{error}</div>}

      {view === 'upcoming' && upcoming && (
        <>
          {upcoming.totals?.length > 0 && (
            <p style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
              {upcoming.totals.map((t: any) => <span key={`${t.currency}-${t.direction}`} style={{ marginRight: '14px' }}>{t.direction === 'RECEIVABLE' ? 'Tahsil edilecek' : 'Ödenecek'}: <b>{fmt(t.remaining)} {t.currency}</b> ({t.count} taksit)</span>)}
            </p>
          )}
          <div style={card}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                <th style={th}>Plan No</th><th style={th}>Tür</th><th style={th}>Cari</th><th style={th}>Taksit</th>
                <th style={{ ...th, textAlign: 'right' }}>Taksit Tutarı</th><th style={{ ...th, textAlign: 'right' }}>Ödenen</th><th style={{ ...th, textAlign: 'right' }}>Kalan</th>
                <th style={th}>Vade</th><th style={th}>Durum</th>
              </tr></thead>
              <tbody>
                {(upcoming.rows || []).map((r: any) => (
                  <tr key={`${r.planId}-${r.installmentNo}`}>
                    <td style={{ ...td, fontWeight: 700 }}>{r.planNo}</td>
                    <td style={td}>{r.direction === 'RECEIVABLE' ? 'Tahsilat' : 'Ödeme'}</td>
                    <td style={td}>{r.customerTitle || '—'}</td>
                    <td style={td}>{r.installmentNo}</td>
                    <td style={num}>{fmt(r.amount)}</td>
                    <td style={num}>{fmt(r.paidAmount)}</td>
                    <td style={{ ...num, fontWeight: 700, color: r.remaining > 0 ? 'var(--warning-text)' : 'var(--text-muted)' }}>{fmt(r.remaining)} {r.currency}</td>
                    <td style={td}>{r.dueDate}{r.state === 'OVERDUE' && <span style={{ marginLeft: '6px', color: 'var(--danger-text)', fontWeight: 700 }}>GECİKMİŞ</span>}</td>
                    <td style={td}>{STATE_LABELS[r.state] || r.state}</td>
                  </tr>
                ))}
                {(!upcoming.rows || upcoming.rows.length === 0) && <tr><td colSpan={9} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '26px' }}>Ödenmesi/tahsil edilmesi gereken taksit yok.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}

      {view === 'plans' && (
        <div style={{ display: 'grid', gap: '12px' }}>
          {plans.length === 0 && !loading && <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)' }}>Taksit planı yok.</div>}
          {plans.map((plan: any) => (
            <div key={plan.id} style={card}>
              <div style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', borderBottom: '1px solid var(--border-light)' }}>
                <div>
                  <b>{plan.documentNo}</b> · {plan.direction === 'RECEIVABLE' ? 'Tahsilat' : 'Ödeme'} · {fmt(plan.totalAmount)} {plan.currency} · {plan.installmentCount} taksit
                  {plan.customerTitle && <span style={{ color: 'var(--text-muted)' }}> · {plan.customerTitle}</span>}
                  {plan.isCancelled && <span style={{ marginLeft: '8px', color: 'var(--danger-text)', fontWeight: 700 }}>İPTAL</span>}
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpenPlanId(openPlanId === plan.id ? null : plan.id)}>{openPlanId === plan.id ? 'Kapat' : 'Detay'}</button>
                  {!plan.isCancelled && plan.summary.paidAmount === 0 && <button type="button" className="btn btn-secondary btn-sm" onClick={() => cancel(plan)}>İptal Et</button>}
                </div>
              </div>
              {openPlanId === plan.id && (
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                    <th style={th}>No</th><th style={{ ...th, textAlign: 'right' }}>Tutar</th><th style={{ ...th, textAlign: 'right' }}>Ödenen</th>
                    <th style={{ ...th, textAlign: 'right' }}>Kalan</th><th style={th}>Vade</th><th style={th}>Durum</th><th style={th}>Ödeme</th>
                  </tr></thead>
                  <tbody>
                    {(plan.installments || []).map((inst: any) => {
                      const key = `${plan.id}:${inst.no}`;
                      const f = payForm[key] || { amount: '', accountId: '', kind: 'cash' as const };
                      const canPay = !plan.isCancelled && (inst.remaining > 0);
                      return (
                        <tr key={inst.no}>
                          <td style={td}>{inst.no}</td>
                          <td style={num}>{fmt(inst.amount)}</td>
                          <td style={num}>{fmt(inst.paidAmount || 0)}</td>
                          <td style={{ ...num, fontWeight: 700 }}>{fmt(inst.remaining ?? inst.amount)}</td>
                          <td style={td}>{inst.dueDate}</td>
                          <td style={td}>{STATE_LABELS[inst.state] || inst.state}</td>
                          <td style={{ ...td, whiteSpace: 'nowrap' }}>
                            {canPay && (
                              <span style={{ display: 'inline-flex', gap: '4px', alignItems: 'center' }}>
                                <input type="number" min="0" step="any" aria-label={`Taksit ${inst.no} tutarı`} placeholder={fmt(inst.remaining ?? inst.amount)} value={f.amount}
                                  onChange={e => setPayForm(s => ({ ...s, [key]: { ...f, amount: e.target.value } }))} style={{ ...inp, width: '100px' }} />
                                <select aria-label={`Taksit ${inst.no} hesabı`} value={f.accountId}
                                  onChange={e => {
                                    const v = e.target.value;
                                    setPayForm(s => ({ ...s, [key]: { ...f, accountId: v, kind: cashRegisters.some((c: any) => c.id === v) ? 'cash' : 'bank' } }));
                                  }} style={inp}>
                                  <option value="">Hesap seç…</option>
                                  {cashRegisters.map((c: any) => <option key={c.id} value={c.id}>{c.name} (Kasa)</option>)}
                                  {bankAccounts.map((b: any) => <option key={b.id} value={b.id}>{b.bankName} — {b.accountName} (Banka)</option>)}
                                </select>
                                <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => pay(plan, inst)}>Öde</button>
                              </span>
                            )}
                            {inst.state !== 'PAID' && ` ` }
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          ))}
        </div>
      )}

      {showForm && (
        <div className="modal-overlay" onClick={() => setShowForm(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div role="dialog" aria-modal="true" aria-label="Taksit Planı Oluştur" onClick={e => e.stopPropagation()} style={{ background: 'var(--bg-surface)', borderRadius: '12px', padding: '18px', width: 'min(620px, 95vw)', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '16px' }}>Taksit Planı Oluştur</h3>
              <button type="button" aria-label="Kapat" onClick={() => setShowForm(false)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}><X size={18} /></button>
            </div>
            <form onSubmit={save} style={{ display: 'grid', gap: '10px', gridTemplateColumns: '1fr 1fr' }}>
              <label>Yön<select aria-label="Yön" value={form.direction} onChange={e => setForm({ ...form, direction: e.target.value as Direction })} style={{ ...inp, width: '100%' }}><option value="RECEIVABLE">Tahsilat (müşteriden)</option><option value="PAYABLE">Ödeme (tedarikçiye)</option></select></label>
              <label>Toplam Tutar<input aria-label="Plan toplamı" type="number" min="0" step="any" required value={form.totalAmount} onChange={e => setForm({ ...form, totalAmount: e.target.value })} style={{ ...inp, width: '100%' }} /></label>
              <label>Para Birimi<select aria-label="Para birimi" value={form.currency} onChange={e => setForm({ ...form, currency: e.target.value })} style={{ ...inp, width: '100%' }}><option>TRY</option><option>USD</option><option>EUR</option></select></label>
              <label>Taksit Sayısı<input aria-label="Taksit sayısı" type="number" min="1" max="60" required value={form.installmentCount} onChange={e => setForm({ ...form, installmentCount: e.target.value })} style={{ ...inp, width: '100%' }} /></label>
              <label>İlk Vade<input aria-label="İlk vade tarihi" type="date" required value={form.firstDueDate} onChange={e => setForm({ ...form, firstDueDate: e.target.value })} style={{ ...inp, width: '100%' }} /></label>
              <label>Aralık (ay)<input aria-label="Aralık (ay)" type="number" min="1" max="12" value={form.intervalMonths} onChange={e => setForm({ ...form, intervalMonths: e.target.value })} style={{ ...inp, width: '100%' }} /></label>
              <label style={{ gridColumn: '1 / -1' }}>Cari (isteğe bağlı)<select aria-label="Cari" value={form.customerId} onChange={e => setForm({ ...form, customerId: e.target.value })} style={{ ...inp, width: '100%' }}>
                <option value="">(Genel)</option>
                {customers.filter((c: any) => form.direction === 'RECEIVABLE' ? (c.type === 'CUSTOMER' || c.type === 'BOTH') : (c.type === 'SUPPLIER' || c.type === 'BOTH')).map((c: any) => <option key={c.id} value={c.id}>{c.title} ({c.code})</option>)}
              </select></label>
              <label style={{ gridColumn: '1 / -1' }}>Not<input aria-label="Plan notu" value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} style={{ ...inp, width: '100%' }} /></label>
              <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>Vazgeç</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Kaydediliyor…' : 'Planı Oluştur'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
