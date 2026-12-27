import React, { useState, useEffect } from 'react';
import { DataGrid } from '../../common/DataGrid';
import type { Column } from '../../common/DataGrid';
import type { Tenant, TenantPlan, TenantStatus } from '../../../types';
import { api } from '../../../services/api';
import { useToast } from '../../../context/ToastContext';
import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { NewCompanyModal } from './NewCompanyModal';
import { CompanyDetailModal } from './CompanyDetailModal';
import { CompanyDeleteConfirmModal } from './CompanyDeleteConfirmModal';
import { CompanyPackageBadge, CompanyPackageModal } from './CompanyPackageManager';
import { CompanySupportAccessModal } from './CompanySupportAccessModal';
import {
  Building,
  Plus,
  Search,
  RefreshCw,
  Trash2,
  CheckCircle2,
  XCircle,
  Clock,
  Shield,
  ArrowRightLeft,
  Users,
  TrendingUp,
  Sliders,
  Power,
  Crown,
  X,
} from 'lucide-react';

const norm = (v: unknown) => String(v ?? '').toLocaleLowerCase('tr-TR');
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');

export const CompanyManagementView: React.FC = () => {
  const { showToast } = useToast();
  const { activeTenantId, triggerRefresh, refreshKey } = useApp();
  const { canAccessModule, switchCompany } = useAuth();

  const [companies, setCompanies] = useState<Tenant[]>([]);
  const [kpis, setKpis] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [planFilter, setPlanFilter] = useState<string>('ALL');

  // Selected companies for bulk actions
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Modals
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [detailCompanyId, setDetailCompanyId] = useState<string | null>(null);
  const [deletingCompany, setDeletingCompany] = useState<Tenant | null>(null);
  const [packageCompanyId, setPackageCompanyId] = useState<string | null>(null);
  const [supportCompany, setSupportCompany] = useState<Tenant | null>(null);
  const [billingFilter, setBillingFilter] = useState('ALL');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const latestRequest = React.useRef(0);
  const canManagePackages = canAccessModule('platform-admin');

  // Yazarken debounce ile sunucudan ara; filtre değişince de aynı yol kullanılır.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const loadData = React.useCallback(async () => {
    const requestId = ++latestRequest.current;
    setLoading(true);
    try {
      const res = await api.getCompanies({
        status: statusFilter,
        plan: planFilter,
        search: debouncedSearch || undefined,
      });
      if (requestId === latestRequest.current && res.success) {
        setCompanies(res.companies);
        setKpis(res.kpis);
      }
    } catch (err: any) {
      if (requestId === latestRequest.current) showToast(err.message || 'Firma listesi yüklenemedi.', 'error');
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, [statusFilter, planFilter, debouncedSearch, showToast]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshKey]);

  const clearFilters = () => {
    setSearchQuery('');
    setDebouncedSearch('');
    setStatusFilter('ALL');
    setPlanFilter('ALL');
    setBillingFilter('ALL');
  };
  const hasActiveFilters = searchQuery.trim() !== '' || statusFilter !== 'ALL' || planFilter !== 'ALL' || billingFilter !== 'ALL';
  const STATUS_LABELS: Record<string, string> = { ACTIVE: 'Aktif', INACTIVE: 'Pasif', TRIAL: 'Deneme', SUSPENDED: 'Askıda', EXPIRED: 'Süresi Dolmuş' };
  const PLAN_LABELS: Record<string, string> = { STARTER: 'Starter', PRO: 'Pro', ENTERPRISE: 'Enterprise' };
  const BILLING_LABELS: Record<string, string> = { FREE: 'Ücretsiz', PAID: 'Ücretli', TRIAL: 'Deneme', UNSPECIFIED: 'Belirtilmemiş' };
  const matchesSearch = (c: Tenant) => {
    const q = norm(debouncedSearch);
    if (!q) return true;
    const qd = /^[+\d().\s-]+$/.test(q) ? digits(q) : '';
    return [
      c.name, c.title, c.companyCode, c.ownerName, c.email, c.ownerEmail, c.taxOffice,
      c.authorizedPerson?.firstName, c.authorizedPerson?.lastName,
      [c.authorizedPerson?.firstName, c.authorizedPerson?.lastName].filter(Boolean).join(' '),
      c.authorizedPerson?.email,
    ].some(v => norm(v).includes(q)) ||
      (c.taxNumber || '').includes(debouncedSearch) ||
      (qd !== '' && (digits(c.taxNumber).includes(qd) || digits(c.phone).includes(qd) || digits(c.authorizedPerson?.phone).includes(qd) || digits(c.ownerPhone).includes(qd)));
  };


  const handleSwitch = async (comp: Tenant) => {
    if (comp.status === 'SUSPENDED') {
      showToast('Bu firma askıya alınmıştır, giriş yapılamaz.', 'error');
      return;
    }
    try {
      const ok = await switchCompany(comp.id);
      if (ok) {
        showToast(`"${comp.name}" çalışma ortamına geçildi.`, 'success');
        triggerRefresh();
        loadData();
      } else {
        showToast('Geçiş başarısız.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Geçiş başarısız.', 'error');
    }
  };

  const handleToggleStatus = async (comp: Tenant) => {
    const nextStatus = comp.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      const res = await api.updateCompanyStatus(comp.id, nextStatus);
      if (res.success) {
        showToast(res.message, 'success');
        loadData();
        triggerRefresh();
      }
    } catch (err: any) {
      showToast(err.message || 'Durum güncellenemedi.', 'error');
    }
  };

  const handleBulkAction = async (action: 'ACTIVATE' | 'DEACTIVATE') => {
    if (selectedIds.length === 0) return;
    try {
      const res = await api.bulkCompanyAction({
        companyIds: selectedIds,
        action,
      });
      if (res.success) {
        showToast(res.message, 'success');
        setSelectedIds([]);
        loadData();
        triggerRefresh();
      }
    } catch (err: any) {
      showToast(err.message || 'Toplu işlem başarısız.', 'error');
    }
  };

  const statusBadge = (st: TenantStatus) => {
    switch (st) {
      case 'ACTIVE':
        return <span className="badge badge-success" style={{ fontSize: '10px' }}>✓ Aktif</span>;
      case 'INACTIVE':
        return <span className="badge badge-danger" style={{ fontSize: '10px' }}>Pasif</span>;
      case 'SUSPENDED':
        return <span className="badge badge-danger" style={{ fontSize: '10px', background: 'var(--danger-solid)' }}>Askıda</span>;
      case 'TRIAL':
        return <span className="badge badge-warning"><Clock size={12} aria-hidden="true" /> Deneme</span>;
      case 'EXPIRED':
        return <span className="badge badge-danger" style={{ fontSize: '10px' }}>Süresi Doldu</span>;
      default:
        return <span className="badge badge-secondary" style={{ fontSize: '10px' }}>{st}</span>;
    }
  };

  const planBadge = (plan: TenantPlan) => {
    switch (plan) {
      case 'ENTERPRISE':
        // 2026-09-13 (tasarım sadeleştirmesi): dekoratif gradyan yerine düz birincil token (rozet).
        return <span className="badge badge-primary" style={{ background: 'var(--primary)', color: 'var(--text-on-primary)', fontSize: '10px', fontWeight: 800 }}>ENTERPRISE</span>;
      case 'PRO':
      case 'PROFESSIONAL':
        return <span className="badge badge-info" style={{ background: 'var(--info-solid)', color: 'var(--text-on-primary)', fontSize: '10px', fontWeight: 700 }}>PRO</span>;
      case 'STARTER':
        return <span className="badge badge-secondary" style={{ fontSize: '10px' }}>STARTER</span>;
      default:
        return <span className="badge badge-secondary" style={{ fontSize: '10px' }}>{plan}</span>;
    }
  };

  const columns: Column<Tenant>[] = [
    {
      key: 'companyCode',
      title: 'Firma Kodu',
      width: '120px',
      render: c => (
        <span style={{
          fontFamily: 'var(--font-mono)',
          fontWeight: 800,
          color: 'var(--primary)',
          fontSize: '11.5px',
          background: 'var(--info-bg)',
          padding: '2px 6px',
          borderRadius: '4px',
          border: '1px solid var(--info-border)',
        }}>
          {c.companyCode || '—'}
        </span>
      ),
    },
    {
      key: 'name',
      title: 'Firma & Unvan',
      width: '380px',
      // 2026-12-27: Ünvan uzun metindir; hücre sarılabilir olmalı (DataGrid varsayılanı nowrap).
      wrap: true,
      render: c => {
        const isCurrent = c.id === activeTenantId;
        // Birincil satır resmî ünvandır; kısa ad yalnızca farklıysa ikinci satırda gösterilir.
        const primaryTitle = (c.title || c.name || '').trim();
        const secondaryName = c.name && c.name.trim() !== primaryTitle ? c.name.trim() : '';
        return (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
            <div style={{
              width: '32px', height: '32px', borderRadius: '8px',
              background: isCurrent ? 'var(--primary)' : 'var(--bg-surface-secondary)',
              border: isCurrent ? '1.5px solid var(--info-border)' : '1px solid var(--border-color)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontWeight: 800, fontSize: '12px', color: isCurrent ? 'var(--text-on-primary)' : 'var(--text-main)',
              flexShrink: 0,
            }}>
              {c.logoUrl ? (
                <img src={c.logoUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain', borderRadius: '6px' }} />
              ) : (
                primaryTitle.slice(0, 2).toUpperCase()
              )}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                <span title={primaryTitle} style={{ display: 'block', fontWeight: 800, fontSize: '12.5px', color: 'var(--text-main)', lineHeight: 1.35, overflowWrap: 'break-word', whiteSpace: 'normal' }}>{primaryTitle || '—'}</span>
                {isCurrent && (
                  <span className="badge badge-success" style={{ fontSize: '9px', padding: '1px 5px' }}>
                    Bu firma
                  </span>
                )}
              </div>
              {secondaryName && <div title={secondaryName} style={{ fontSize: '11px', color: 'var(--text-muted)', overflowWrap: 'break-word', whiteSpace: 'normal' }}>{secondaryName}</div>}
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', overflowWrap: 'break-word', whiteSpace: 'normal' }}>{c.companyCode || '—'} · VKN/TCKN: {c.taxNumber || '—'}</div>
            </div>
          </div>
        );
      },
    },
    {
      key: 'taxNumber',
      title: 'Vergi No / Daire',
      width: '200px',
      render: c => (
        <div style={{ minWidth: 0 }}>
          <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: '11.5px', whiteSpace: 'nowrap' }}>{c.taxNumber || '—'}</div>
          <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', overflowWrap: 'break-word' }}>{c.taxOffice}{c.taxOffice ? ' V.D.' : ''}</div>
        </div>
      ),
    },
    {
      key: 'ownerName',
      title: 'Yetkili & İletişim',
      width: '200px',
      render: c => {
        const fullName = [c.authorizedPerson?.firstName || c.ownerName, c.authorizedPerson?.lastName].filter(Boolean).join(' ');
        return (
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: '11.5px', overflowWrap: 'break-word' }}>{fullName || '—'}</div>
            <div style={{ fontSize: '10.5px', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{c.authorizedPerson?.phone || c.phone || c.email || '—'}</div>
          </div>
        );
      },
    },
    {
      key: 'plan',
      title: 'Paket',
      width: '110px',
      render: c => <div style={{ display: 'grid', gap: 4 }}>{planBadge(c.plan)}<CompanyPackageBadge company={c} />
        {c.commercialSubscription?.billingMode === 'PAID' && <small>{c.commercialSubscription.amount.toLocaleString('tr-TR')} {c.commercialSubscription.currency} / {c.commercialSubscription.billingCycle === 'yearly' ? 'yıl' : 'ay'}</small>}</div>,
    },
    {
      key: 'status',
      title: 'Durum',
      width: '100px',
      render: c => statusBadge(c.status),
    },
    {
      key: 'currentUsers',
      title: 'Kullanıcı',
      width: '85px',
      render: c => (
        <span style={{ fontSize: '11.5px', fontWeight: 700, fontFamily: 'var(--font-mono)' }}>
          {c.stats?.userCount ?? c.currentUsers ?? 0} / {c.maxUsers}
        </span>
      ),
    },
    {
      key: 'actions',
      title: 'İşlemler',
      sortable: false,
      width: '270px',
      render: c => {
        const isCurrent = c.id === activeTenantId;
        return (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }} onClick={e => e.stopPropagation()}>
            <button
              className="btn btn-primary btn-sm"
              title="Firma bilgileri ve kullanıcı yönetimi"
              onClick={() => setDetailCompanyId(c.id)}
              style={{ fontSize: '11px', padding: '4px 8px', whiteSpace: 'nowrap' }}
            >
              <Sliders size={11} />
              <span>Firma Detayı</span>
            </button>
            {canManagePackages && <button className="btn btn-secondary btn-sm" title="Paket yükseltme, değiştirme ve ücret yönetimi" onClick={() => setPackageCompanyId(c.id)} style={{ whiteSpace: 'nowrap' }}><Crown size={12} /> Paket / Ücret</button>}

            {!isCurrent ? (
              <button
                className="btn btn-secondary btn-sm"
                title="Çalışma Ortamına Geç"
                onClick={() => handleSwitch(c)}
              >
                <ArrowRightLeft size={11} color="var(--info-text)" />
              </button>
            ) : (
              <span className="btn btn-secondary btn-sm disabled" style={{ opacity: 0.5 }}>
                <CheckCircle2 size={11} color="#16a34a" />
              </span>
            )}

            {canManagePackages && <button className="btn btn-secondary btn-sm" title="Gerekçeli destek erişimi" aria-label="Gerekçeli destek erişimi" disabled={['SUSPENDED', 'INACTIVE'].includes(c.status)} onClick={() => setSupportCompany(c)}><Shield size={12} /></button>}

            {canManagePackages && <button
              className="btn btn-secondary btn-sm"
              title={c.status === 'ACTIVE' ? 'Pasife Al' : 'Aktifleştir'}
              onClick={() => handleToggleStatus(c)}
            >
              <Power size={11} color={c.status === 'ACTIVE' ? 'var(--danger-text)' : 'var(--success-text)'} />
            </button>}

            {canManagePackages && c.id !== 'tnt-isbey' && (
              <button
                className="btn btn-secondary btn-sm"
                title="Firmayı Sil / Arşivle"
                onClick={() => setDeletingCompany(c)}
              >
                <Trash2 size={11} color="#dc2626" />
              </button>
            )}
          </div>
        );
      },
    },
  ];
  const orderedColumns = ['name', 'actions', 'plan', 'status', 'currentUsers', 'companyCode', 'taxNumber', 'ownerName']
    .map(key => columns.find(column => column.key === key)).filter(column => column !== undefined);
  const visibleCompanies = companies.filter(c =>
    matchesSearch(c) &&
    (billingFilter === 'ALL' || (c.commercialSubscription?.billingMode || (c.status === 'TRIAL' ? 'TRIAL' : c.plan === 'FREE' ? 'FREE' : 'UNSPECIFIED')) === billingFilter)
  );

  return (
    <div className="view-content-container">
      {/* ─── Üst KPI Paneli (SuperAdmin Dash) ─── */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
        gap: '10px',
        marginBottom: '14px',
      }}>
        {[
          { label: 'TOPLAM FİRMA', val: kpis?.totalCompanies || 0, icon: <Building size={16} />, color: '#1a56db' },
          { label: 'AKTİF FİRMA', val: kpis?.activeCompanies || 0, icon: <CheckCircle2 size={16} />, color: '#16a34a' },
          { label: 'PASİF / ASKIDA', val: kpis?.passiveCompanies || 0, icon: <XCircle size={16} />, color: '#dc2626' },
          { label: 'DENEME HESABI', val: kpis?.trialCompanies || 0, icon: <Clock size={16} />, color: '#d97706' },
          { label: 'AKTİF KULLANICI', val: kpis?.totalActiveUsers || 0, icon: <Users size={16} />, color: '#7c3aed' },
          { label: 'BU AY YENİ FİRMA', val: kpis?.newThisMonth || 0, icon: <TrendingUp size={16} />, color: '#0284c7' },
        ].map((kpi, i) => (
          <div key={i} className="card-panel" style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'var(--text-muted)' }}>
              <span style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.5px' }}>{kpi.label}</span>
              <span style={{ color: kpi.color }}>{kpi.icon}</span>
            </div>
            <div style={{ fontSize: '20px', fontWeight: 900, color: kpi.color, fontFamily: 'var(--font-mono)' }}>
              {kpi.val}
            </div>
          </div>
        ))}
      </div>

      {/* ─── İşlem Çubuğu & Filtreler ─── */}
      <div className="card-panel" style={{ padding: '12px 14px', marginBottom: '14px', display: 'grid', gap: '12px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            {canManagePackages && <button
              className="btn btn-primary"
              onClick={() => setIsNewModalOpen(true)}
              style={{ display: 'flex', alignItems: 'center', gap: '7px', fontWeight: 800, background: 'var(--primary)', padding: '9px 16px' }}
            >
              <Plus size={15} /><span>+ Yeni Firma Kaydı</span>
            </button>}
            {selectedIds.length > 0 && (
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center', background: 'var(--bg-surface-secondary)', padding: '4px 8px', borderRadius: '6px' }}>
                <span style={{ fontSize: '11.5px', fontWeight: 700 }}>{selectedIds.length} Seçili:</span>
                <button className="btn btn-secondary btn-sm" onClick={() => handleBulkAction('ACTIVATE')}>Toplu Aktifleştir</button>
                <button className="btn btn-secondary btn-sm" onClick={() => handleBulkAction('DEACTIVATE')}>Toplu Pasife Al</button>
              </div>
            )}
          </div>
          <span className="text-sm text-muted" role="status" aria-live="polite">
            {loading ? 'Yükleniyor…' : `${visibleCompanies.length} firma gösteriliyor${hasActiveFilters ? ' (filtreli)' : ''}`}
          </span>
        </div>

        <form onSubmit={e => e.preventDefault()} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
          <label style={{ display: 'grid', gap: '4px', fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>
            Firma ara
            <span style={{ position: 'relative' }}>
              <input
                type="search"
                aria-label="Firma ara"
                className="form-input"
                placeholder="Kod, firma adı, VKN, yetkili, vergi dairesi..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                style={{ width: '100%', paddingLeft: '30px', paddingRight: searchQuery ? '32px' : undefined }}
              />
              <Search size={13} style={{ position: 'absolute', left: '10px', top: '11px', color: 'var(--text-muted)', pointerEvents: 'none' }} />
              {searchQuery && <button type="button" className="btn btn-secondary btn-sm" aria-label="Aramayı temizle" title="Aramayı temizle" onClick={() => setSearchQuery('')} style={{ position: 'absolute', right: '4px', top: '3px', padding: '2px 6px' }}><X size={12} /></button>}
            </span>
          </label>

          <label style={{ display: 'grid', gap: '4px', fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>
            Durum
            <select aria-label="Durum filtresi" className="form-input" value={statusFilter} onChange={e => setStatusFilter(e.target.value)} style={{ width: '100%', fontSize: '12px' }}>
              <option value="ALL">Tüm Durumlar</option>
              <option value="ACTIVE">Aktif</option>
              <option value="INACTIVE">Pasif</option>
              <option value="TRIAL">Deneme</option>
              <option value="SUSPENDED">Askıda</option>
              <option value="EXPIRED">Süresi Dolmuş</option>
            </select>
          </label>

          <label style={{ display: 'grid', gap: '4px', fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>
            Paket
            <select aria-label="Paket filtresi" className="form-input" value={planFilter} onChange={e => setPlanFilter(e.target.value)} style={{ width: '100%', fontSize: '12px' }}>
              <option value="ALL">Tüm Paketler</option>
              <option value="STARTER">Starter</option>
              <option value="PRO">Pro</option>
              <option value="ENTERPRISE">Enterprise</option>
            </select>
          </label>

          <label style={{ display: 'grid', gap: '4px', fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>
            Kullanım türü
            <select aria-label="Kullanım türü filtresi" className="form-input" value={billingFilter} onChange={e => setBillingFilter(e.target.value)} style={{ width: '100%', fontSize: '12px' }}>
              <option value="ALL">Tüm kullanım türleri</option><option value="FREE">Ücretsiz</option><option value="PAID">Ücretli</option><option value="TRIAL">Deneme</option><option value="UNSPECIFIED">Belirtilmemiş</option>
            </select>
          </label>

          <div style={{ display: 'flex', gap: '8px', alignItems: 'end' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadData()} title="Listeyi yenile"><RefreshCw size={13} /> Yenile</button>
            {hasActiveFilters && <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}><X size={13} /> Filtreleri temizle</button>}
          </div>
        </form>

        {hasActiveFilters && (
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }} aria-label="Aktif filtreler">
            <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-muted)' }}>Aktif filtreler:</span>
            {searchQuery.trim() && <span className="badge badge-secondary">Arama: “{searchQuery.trim()}” <button type="button" aria-label="Arama filtresini kaldır" title="Arama filtresini kaldır" onClick={() => setSearchQuery('')} style={{ border: 0, background: 'transparent', cursor: 'pointer', padding: 0, marginLeft: '4px' }}><X size={11} /></button></span>}
            {statusFilter !== 'ALL' && <span className="badge badge-secondary">Durum: {STATUS_LABELS[statusFilter] || statusFilter} <button type="button" aria-label="Durum filtresini kaldır" title="Durum filtresini kaldır" onClick={() => setStatusFilter('ALL')} style={{ border: 0, background: 'transparent', cursor: 'pointer', padding: 0, marginLeft: '4px' }}><X size={11} /></button></span>}
            {planFilter !== 'ALL' && <span className="badge badge-secondary">Paket: {PLAN_LABELS[planFilter] || planFilter} <button type="button" aria-label="Paket filtresini kaldır" title="Paket filtresini kaldır" onClick={() => setPlanFilter('ALL')} style={{ border: 0, background: 'transparent', cursor: 'pointer', padding: 0, marginLeft: '4px' }}><X size={11} /></button></span>}
            {billingFilter !== 'ALL' && <span className="badge badge-secondary">Kullanım: {BILLING_LABELS[billingFilter] || billingFilter} <button type="button" aria-label="Kullanım filtrisini kaldır" title="Kullanım filtrisini kaldır" onClick={() => setBillingFilter('ALL')} style={{ border: 0, background: 'transparent', cursor: 'pointer', padding: 0, marginLeft: '4px' }}><X size={11} /></button></span>}
            <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>Tümünü temizle</button>
          </div>
        )}
      </div>

      {/* ─── DataGrid Tablosu ─── */}
      <div className="card-panel" style={{ padding: '0' }}>
        <DataGrid
          key={JSON.stringify([debouncedSearch, statusFilter, planFilter, billingFilter])}
          hideSearch
          tableMinWidth="1240px"
          columns={orderedColumns}
          data={visibleCompanies}
          rowKey="id"
          loading={loading}
          emptyMessage="Kriterlere uygun kayıtlı firma bulunamadı."
          onRowClick={row => setDetailCompanyId(row.id)}
        />
      </div>

      {/* ─── MODALLAR ─── */}
      {/* 1. Yeni Firma Kayıt Sihirbazı */}
      <NewCompanyModal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        onSuccess={() => { loadData(); triggerRefresh(); }}
      />

      {/* 2. Firma 11-Sekme Yönetim Detayı */}
      <CompanyDetailModal
        isOpen={!!detailCompanyId}
        onClose={() => setDetailCompanyId(null)}
        companyId={detailCompanyId}
        onRefresh={() => { loadData(); triggerRefresh(); }}
      />
      <CompanyPackageModal companyId={packageCompanyId} onClose={() => setPackageCompanyId(null)} onSaved={() => { loadData(); triggerRefresh(); }} />
      {supportCompany && <CompanySupportAccessModal company={supportCompany} onClose={() => setSupportCompany(null)} />}

      {/* 3. Güvenli Silme / Arşivleme Doğrulaması */}
      <CompanyDeleteConfirmModal
        isOpen={!!deletingCompany}
        onClose={() => setDeletingCompany(null)}
        company={deletingCompany}
        onConfirm={async (confirmCode, hardDelete) => {
          if (!deletingCompany) return;
          try {
            const res = await api.deleteCompany(deletingCompany.id, { confirmCode, hardDelete });
            if (res.success) {
              showToast(res.message, 'success');
              loadData();
              triggerRefresh();
            }
          } catch (err: any) {
            showToast(err.message || 'Silme başarısız.', 'error');
          }
        }}
      />
    </div>
  );
};
