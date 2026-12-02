import { useEffect, useState } from 'react';
import { api } from '../../../services/api';
import { useAuth } from '../../../context/AuthContext';
import type { ServicePlanRequest, SubscriptionPlan } from '../../../types';
import { CompanyPackageModal } from '../companies/CompanyPackageManager';
import { EServiceApplications } from '../edonusum/EServiceApplications';
import { TrialDecisionPanel } from './TrialDecisionPanel';

export function ServiceCatalogView({ onboarding = false }: { onboarding?: boolean }) {
  const { user, activeTenant, refreshProfile, trial } = useAuth();
  const tenantId = activeTenant?.id;
  // 2026-10-14: `activeTenant` ilk render'da henüz yüklenmemiş olabilir;
  // seçim state'i yalnız ilk değerle kurulurdu ve sonradan gelen tenant
  // planları kutulara YANSIMAZDI (yeni üye ekranında "bu kalıyor" hissi).
  const [selection, setSelection] = useState<string[]>([]);
  const activePlanKey = JSON.stringify(activeTenant?.selectedServicePlanIds || []);
  useEffect(() => {
    setSelection(JSON.parse(activePlanKey));
  }, [activeTenant?.id, activePlanKey]);
  const isPlatform = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
  const isTrial = activeTenant?.commercialSubscription
    ? activeTenant.commercialSubscription.billingMode === 'TRIAL'
    : activeTenant?.status === 'TRIAL' || activeTenant?.license?.isTrial === true;
  const canSelect = !!tenantId && (isPlatform || (isTrial && trial?.state === 'ACTIVE' && (user?.effectiveRoles || [user?.role]).includes('COMPANY_ADMIN')));
  const canOrder = (user?.effectiveRoles || [user?.role]).some(r => ['SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN', 'MUHASEBE'].includes(r || ''));
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [period, setPeriod] = useState<'MONTHLY' | 'YEARLY'>('MONTHLY');
  const [requestList, setRequestList] = useState<{ tenantId?: string; requests: ServicePlanRequest[] }>();
  const [review, setReview] = useState<ServicePlanRequest>();
  const requests = requestList?.tenantId === tenantId ? requestList?.requests || [] : [];
  const requested = new Set(requests.filter(r => r.tenantId === tenantId && r.status === 'REQUESTED').map(r => r.planId));
  const loadRequests = async () => {
    const result = await api.getServicePlanRequests();
    setRequestList({ tenantId, requests: result.requests });
  };
  useEffect(() => {
    let current = true;
    api.getSubscriptionPlans().then(r => { if (current) setPlans(r.plans.filter(p => p.status === 'ACTIVE')); })
      .catch(e => { if (current) setError(e.message); }).finally(() => { if (current) setLoading(false); });
    if (canOrder && !onboarding && tenantId) {
      api.getServicePlanRequests().then(r => { if (current) setRequestList({ tenantId, requests: r.requests }); })
        .catch(e => { if (current) setError(e.message); });
    }
    return () => { current = false; };
  }, [onboarding, canOrder, tenantId]);
  return <div className="view-content-container" style={{ overflowY: 'auto', padding: 24 }}>
    {/* 2026-10-16 (kayıt akışı): deneme kararı bu görünümde verilir (kilitliyken
        açık kalan uçlar). Karar paneli en üsttedir — kullanıcı önce kararını görür. */}
    {!onboarding && <TrialDecisionPanel />}
    <section className="e-service-panel">
      <h2>{onboarding ? 'Paketinizi seçin' : 'Hizmetler ve Paketler'}</h2>
      {!onboarding && !!activeTenant?.selectedServicePlanIds?.length && <p role="status">Aktif paketler: {plans.filter(p => activeTenant.selectedServicePlanIds?.includes(p.id)).map(p => p.name).join(', ') || 'Yükleniyor…'}</p>}
      <p>{activeTenant?.name} için {onboarding ? 'kullanacağınız hizmetleri seçin.' : 'ERP paketlerini ve e-dönüşüm hizmetlerini inceleyin.'}</p>
      <p>{onboarding ? 'Başlamak için kullanacağınız paketi seçin. 14 günlük denemeniz kayıt tarihinde başladı.'
        : canSelect ? 'Paket seçiminiz mevcut üyelik sürenizi değiştirmez. Ücretli üyelik için paket talebi oluşturabilirsiniz.'
        : 'Satın almak veya üyeliğinizi yenilemek için paket talebi oluşturun. Firma paketi talep onaylandığında değişir.'}</p>
      {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
      <label>{onboarding ? 'Deneme sonrası fiyatlar' : 'Faturalama dönemi'} <select className="form-select" value={period} onChange={e => setPeriod(e.target.value as typeof period)}><option value="MONTHLY">Aylık</option><option value="YEARLY">Yıllık</option></select></label>
      {loading && <p>Paketler yükleniyor…</p>}
      {!loading && !plans.length && <p>Henüz satışa açık ERP paketi bulunmuyor. Aşağıdan e-hizmet başvurusu oluşturabilirsiniz.</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 16, margin: '20px 0 28px' }}>
        {plans.map(p => <article key={p.id} style={{ border: '1px solid var(--border-color)', borderRadius: 12, padding: 20, background: 'var(--bg-surface)' }}>
          <h3 style={{ marginTop: 0 }}>{p.name}</h3><p>{p.description}</p>
          {activeTenant?.selectedServicePlanIds?.includes(p.id) && <p><strong>Aktif paket</strong></p>}
          {canSelect && <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 12 }}><input type="checkbox" disabled={busy} checked={selection.includes(p.id)} onChange={e => setSelection(ids => e.target.checked ? [...ids, p.id] : ids.filter(id => id !== p.id))} /> <span>{p.name} paketini seç</span></label>}
          <strong style={{ fontSize: 24 }}>{(period === 'MONTHLY' ? p.monthlyPrice : p.yearlyPrice).toLocaleString('tr-TR', { style: 'currency', currency: p.currency })}</strong><span> / {period === 'MONTHLY' ? 'ay' : 'yıl'}</span>
          <p>{p.maxUsers} kullanıcı · {p.maxCompanies} firma<br />Aylık {p.maxInvoicesPerMonth} fatura · {p.includedCredits} kontör</p>
          {!!p.features?.length && <ul>{p.features.map(f => <li key={f}>{f}</li>)}</ul>}
          {!onboarding && <button className="btn btn-primary" disabled={!canOrder || !tenantId || busy || requested.has(p.id)} onClick={async () => {
            setBusy(true); setError(''); setMessage('');
            try { await api.requestServicePlan(p.id, period); await loadRequests(); setMessage(`${p.name} paket talebiniz kaydedildi. Henüz ödeme alınmadı.`); }
            catch (e) { setError((e as Error).message); } finally { setBusy(false); }
          }}>{requested.has(p.id) ? 'Talep kaydedildi' : 'Paket talebi oluştur'}</button>}
        </article>)}
      </div>
      {canSelect && <button className="btn btn-primary" disabled={busy || !selection.length} onClick={async () => {
        setBusy(true); setError(''); setMessage('');
        try {
          const r = await api.selectServicePlans(selection);
          // 2026-10-14: Etkinleştirme sonrası profil YENİDEN yüklenir ve seçim
          // sunucudaki gerçek planlarla eşitlenir. Önceden `refreshProfile`
          // sonucu beklenmeden mesaj yazılıyordu ve kutular eski halde
          // kalıyordu ("düzenleme çalışmıyor" hissi).
          await refreshProfile();
          if (!onboarding) await loadRequests();
          setMessage(r.message);
        }
        catch (e) { setError((e as Error).message); } finally { setBusy(false); }
      }}>Seçtiğim paketleri etkinleştir</button>}
      {!!requests.length && <section><h3>Paket talepleri</h3><ul>{requests.map(r => <li key={r.id}>
        {r.companyName} · {r.planName} · {r.period === 'MONTHLY' ? 'Aylık' : 'Yıllık'} · {r.amount.toLocaleString('tr-TR')} {r.currency} · {r.status === 'COMPLETED' ? 'Tamamlandı' : 'İncelemede'}
        {isPlatform && r.status === 'REQUESTED' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setReview(r)}>Talebi incele</button>}
      </li>)}</ul></section>}
      {!onboarding && <><h3>e-Dönüşüm hizmetleri</h3>
      <p>e-Fatura, e-Arşiv, e-İrsaliye, e-SMM ve e-Defter hizmetleri için başvuru yapabilirsiniz. Fiyat, başvurunuza hazırlanacak teklifte gösterilir.</p>
      {canOrder ? <EServiceApplications /> : <p>Satın alma başvurusu için firma yöneticinizle iletişime geçin.</p>}</>}
      {onboarding && !canSelect && <p>İlk paket seçimini firma yöneticiniz tamamlamalıdır.</p>}
    </section>
    {isPlatform && review && <CompanyPackageModal companyId={review.tenantId} planRequest={review}
      onClose={() => setReview(undefined)} onSaved={() => {
        setReview(undefined);
        if (review.tenantId === tenantId) void refreshProfile();
        void loadRequests().catch(e => setError(e.message));
      }} />}
  </div>;
}
