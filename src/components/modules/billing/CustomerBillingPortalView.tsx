import { useEffect, useState } from 'react';
import { Coins, CreditCard, Crown, Receipt, ShieldCheck, X } from 'lucide-react';
import { api } from '../../../services/api';
import { useToast } from '../../../context/ToastContext';
import { useAuth } from '../../../context/AuthContext';
import { useApp } from '../../../context/AppContext';
import type { Payment, SubscriptionPlan, UsageRecord } from '../../../types';
import type { PackageCheckoutPreview } from '../../../types/packageCheckout';
import { PackageCheckoutDetails } from '../../../pages/PackageCheckoutPages';

const tabs = [
  { id: 'overview', label: 'Abonelik Durumu', icon: ShieldCheck },
  { id: 'plans', label: 'Paket Değiştir / Yükselt', icon: Crown },
  { id: 'credits', label: 'Kontör Cüzdanı', icon: Coins },
  { id: 'history', label: 'Ödeme Geçmişi', icon: Receipt },
] as const;
const usageLabels: Record<UsageRecord['metric'], string> = {
  users: 'Kullanıcı', companies: 'Firma', customers: 'Cari hesap', products: 'Ürün',
  invoices: 'Fatura', storage_mb: 'Depolama (MB)', einvoices: 'e-Fatura', earchives: 'e-Arşiv', edespatches: 'e-İrsaliye',
};
const paymentLabels: Record<string, string> = {
  successful: 'Başarılı', SUCCESS: 'Başarılı', failed: 'Başarısız', pending: 'Bekliyor', refunded: 'İade edildi', cancelled: 'İptal',
};
const paymentDate = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul' });

export function CustomerBillingPortalView() {
  const { showToast } = useToast();
  const { activeTenant } = useAuth();
  const { setActiveView } = useApp();
  const tenantId = activeTenant?.id;
  const [tab, setTab] = useState<(typeof tabs)[number]['id']>('overview');
  const [creditBalance, setCreditBalance] = useState<number | null>(null);
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [usages, setUsages] = useState<UsageRecord[]>([]);
  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('yearly');
  const [loadedTenantId, setLoadedTenantId] = useState<string>();
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [preview, setPreview] = useState<PackageCheckoutPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  useEffect(() => {
    let current = true;
    setPreview(null);
    setLoadedTenantId(undefined);
    if (!tenantId) return;
    void Promise.all([
      api.getBillingPortalSummary().catch(() => null),
      api.getCurrentSubscription().catch(() => null),
      api.getPaymentHistory().catch(() => null),
      api.getSubscriptionPlans().catch(() => null),
    ]).then(([billing, subscription, history, catalog]) => {
      if (!current) return;
      setCreditBalance(billing?.data.creditBalance ?? null);
      setUsages(subscription?.usage ?? []);
      setPayments(history?.payments ?? null);
      setPlans(catalog?.plans.filter(p => p.status === 'ACTIVE') ?? []);
      setLoadedTenantId(tenantId);
    });
    return () => { current = false; };
  }, [tenantId]);

  const licenseEnd = activeTenant?.erpSubscription?.endDate || activeTenant?.license?.endDate || activeTenant?.expiresAt;
  const endOfTerm = licenseEnd ? Date.parse(licenseEnd.length === 10 ? licenseEnd + 'T23:59:59.999+03:00' : licenseEnd) : NaN;
  const daysRemaining = Number.isFinite(endOfTerm) ? Math.max(0, Math.ceil((endOfTerm - Date.now()) / 86_400_000)) : null;
  const currentPlan = activeTenant?.selectedServicePlanIds
    ? plans.filter(p => activeTenant.selectedServicePlanIds?.includes(p.id)).map(p => p.name).join(' + ')
    : activeTenant?.plan;
  const creditLabel = creditBalance === null ? 'Bakiye bilgisi yok' : `${creditBalance.toLocaleString('tr-TR')} kontör`;

  async function previewPlan(planId: string) {
    setPreviewBusy(true);
    try {
      const result = await api.previewPackageCheckout({ planId, billingCycle: cycle });
      if (result.preview.checkoutAvailable) {
        window.location.assign('/paket-odeme?' + new URLSearchParams({ paket: planId, donem: cycle }));
      } else {
        setPreview(result.preview);
      }
    } catch (e) {
      showToast((e as Error).message || 'Paket önizlemesi alınamadı.', 'error');
    } finally { setPreviewBusy(false); }
  }

  return <div className="view-content-container" style={{ overflowY: 'auto', padding: 24 }}>
    <h2><CreditCard size={19} /> Abonelik, Paketler ve Kontör</h2>
    <nav aria-label="Faturalama bölümleri" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 20 }}>
      {tabs.map(({ id, label, icon: Icon }) => <button key={id} className={`btn ${tab === id ? 'btn-primary' : 'btn-secondary'}`}
        aria-pressed={tab === id} onClick={() => setTab(id)}><Icon size={16} /> {label}</button>)}
    </nav>
    {!tenantId || loadedTenantId !== tenantId ? <p role="status">Faturalama bilgileri yükleniyor…</p> : <>
      {tab === 'overview' && <section className="card-panel" style={{ padding: 20 }}>
        <dl>
          <dt>Lisans paketi</dt><dd>{currentPlan || 'Paket bilgisi yok'}</dd>
          <dt>Kalan süre</dt><dd>{daysRemaining === null ? 'Süre bilgisi yok' : `${daysRemaining} gün · ${paymentDate.format(endOfTerm)}`}</dd>
          <dt>e-Belge kontör bakiyesi</dt><dd>{creditLabel}</dd>
        </dl>
        <h3>Paket Kaynak Kullanımı</h3>
        {usages.length ? <ul>{usages.map(row => <li key={row.metric}>{usageLabels[row.metric]} · {row.currentValue.toLocaleString('tr-TR')} / {row.limitValue.toLocaleString('tr-TR')}</li>)}</ul>
          : <p>Kullanım bilgisi bulunamadı.</p>}
      </section>}
      {tab === 'plans' && <section>
        <p>Üyelik ve yenileme işlemleri için paket talebi oluşturabilirsiniz.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
          <button className="btn btn-primary" onClick={() => setActiveView('hizmetler')}>Hizmetler ve Paketler</button>
          <button className="btn btn-secondary" aria-pressed={cycle === 'monthly'} onClick={() => setCycle('monthly')}>Aylık Faturalama</button>
          <button className="btn btn-secondary" aria-pressed={cycle === 'yearly'} onClick={() => setCycle('yearly')}>Yıllık Tarife</button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 16 }}>
          {plans.map(plan => {
            const price = cycle === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
            return <article className="card-panel" key={plan.id} style={{ padding: 20 }}>
              <h3>{plan.name}</h3>
              <p><strong>{price.toLocaleString('tr-TR', { style: 'currency', currency: plan.currency })}</strong> / {cycle === 'yearly' ? 'yıl' : 'ay'}</p>
              {!!plan.features?.length && <ul>{plan.features.map(f => <li key={f}>{f}</li>)}</ul>}
              <button className="btn btn-secondary" disabled={previewBusy || plan.currency !== 'TRY' || price <= 0}
                onClick={() => void previewPlan(plan.id)}>Paket Önizlemesi</button>
            </article>;
          })}
        </div>
        {!plans.length && <p>Satışa açık paket bulunamadı.</p>}
      </section>}
      {tab === 'credits' && <section className="card-panel" style={{ padding: 20 }}>
        <h3>e-Belge Kontör Cüzdanı</h3><p>{creditLabel}</p><p>Online kontör alımı şu anda kapalı.</p>
      </section>}
      {tab === 'history' && <section className="card-panel" style={{ padding: 20, overflowX: 'auto' }}>
        <h3>Ödeme Geçmişi</h3>
        {payments?.length ? <table className="data-table">
          <thead><tr><th>Tarih</th><th>Açıklama</th><th>Tutar</th><th>Durum</th></tr></thead>
          <tbody>{payments.map(p => {
            const date = Date.parse(p.paidAt || p.createdAt);
            return <tr key={p.id}>
              <td>{Number.isFinite(date) ? paymentDate.format(date) : '—'}</td>
              <td>{p.description || '—'}</td>
              <td>{(p.totalAmount ?? p.amount).toLocaleString('tr-TR', { style: 'currency', currency: p.currency })}</td>
              <td>{p.paymentProvider === 'MOCK' ? 'Deneme kaydı' : paymentLabels[p.status] || p.status}</td>
            </tr>;
          })}</tbody>
        </table> : <p>{payments ? 'Henüz ödeme kaydı bulunmuyor.' : 'Ödeme geçmişi alınamadı.'}</p>}
      </section>}
    </>}
    {preview && loadedTenantId === tenantId && <div className="modal-overlay" onClick={() => setPreview(null)}>
      <div className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="package-checkout-title" style={{ width: 'min(520px, calc(100vw - 32px))' }} onClick={e => e.stopPropagation()}>
        <div className="modal-header"><h2 id="package-checkout-title">Paket Satın Alma Önizlemesi</h2><button type="button" aria-label="Önizlemeyi kapat" onClick={() => setPreview(null)}><X size={20} /></button></div>
        <div className="modal-body" style={{ padding: 20, maxHeight: '75vh', overflowY: 'auto' }}><PackageCheckoutDetails preview={preview} /></div>
      </div>
    </div>}
  </div>;
}
