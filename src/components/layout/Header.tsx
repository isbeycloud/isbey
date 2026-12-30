import { BrandLogo } from '../common/BrandLogo';
import React, { useState, useEffect, useRef } from 'react';
import {
  Search,
  Bell,
  CheckCheck,
  CircleAlert,
  CircleCheck,
  Info,
  TriangleAlert,
  Building,
  ChevronDown,
  ShieldCheck,
  Settings,
  LogOut,
  Command,
  HelpCircle,
  ExternalLink,
  Layers,
  Sparkles,
  UserCheck,
  Plus,
  ShoppingCart,
  ShoppingBag,
  DollarSign,
  CreditCard,
  Users,
  Package,
  Receipt,
  Menu,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';
import { CompanyLogoModal } from '../common/CompanyLogoModal';
import { UserAccountDialog } from '../common/UserAccountsPanel';
import { UserInvitationModal } from '../common/UserInvitationModal';
import type { Company } from '../../types';
import { findNavigationCommands } from '../../data/navigationSearch';
import type { NavigationCommand } from '../../data/navigationSearch';
import { useNavigationCommands } from '../../hooks/useNavigationCommands';
import { OperationsAssistant } from '../modules/ai/OperationsAssistant';
import { DueAlertsDialog } from '../modules/finans/DueAlertsDialog';
import { PlatformNoticeDialog } from '../modules/platform/PlatformNoticeDialog';
import type { NotificationInbox, PlatformNotice } from '../../types/platformNotices';
import './Header.css';

const actionIcons: Record<NonNullable<NavigationCommand['action']>, typeof Plus> = {
  salesInvoice: ShoppingCart, purchaseInvoice: ShoppingBag, customer: Users,
  product: Package, collection: DollarSign, payment: CreditCard, expense: Receipt,
};
const notificationIcons = { ERROR: CircleAlert, WARNING: TriangleAlert, SUCCESS: CircleCheck, INFO: Info };

export const Header: React.FC = () => {
  const {
    activeView,
    setIsGlobalSearchOpen,
    isOnline,
    refreshKey,
    setActiveView,
    setActiveRibbonTab,
    tenants,
    activeTenant,
    switchTenant,
    // FAZ 25.3-F: mobil sidebar kontrolü
    isMobileSidebarOpen,
    setIsMobileSidebarOpen,
  } = useApp();
  const { user, logout, userWorkspace, canAccessModule } = useAuth();

  const [company, setCompany] = useState<Company | null>(null);
  const canSeeDebtTracking = canAccessModule('borc-takibi');
  const canSeeDueAlerts = ['ceksenet', 'faturalar', 'alis', 'satis'].some(canAccessModule);
  const [dueDialogIdentity, setDueDialogIdentity] = useState('');
  const dueIdentity = JSON.stringify([activeTenant?.id, user?.id]);
  const activeIdentity = useRef(dueIdentity);
  activeIdentity.current = dueIdentity;
  const [noticeInbox, setNoticeInbox] = useState<{ identity: string; data: NotificationInbox }>();
  const [noticeError, setNoticeError] = useState<{ identity: string; message: string }>();
  const [marking, setMarking] = useState('');
  const [openedNotice, setOpenedNotice] = useState<{ identity: string; notice: PlatformNotice }>();
  const [noticeRevision, setNoticeRevision] = useState(0);
  const inboxSequence = useRef(0);
  const markingIdentity = useRef('');
  const welcomed = useRef('');
  const inbox = noticeInbox?.identity === dueIdentity ? noticeInbox.data : undefined;
  const openNotice = openedNotice?.identity === dueIdentity ? openedNotice.notice : undefined;
  const notificationCount = inbox?.totalUnread || 0;
  const noticePanelError = noticeError?.identity === dueIdentity ? noticeError.message : '';
  useEffect(() => {
    if (!activeTenant?.id || !user?.id) return;
    const controller = new AbortController();
    const load = async () => {
      if (document.visibilityState !== 'visible' || markingIdentity.current === dueIdentity) return;
      const request = ++inboxSequence.current;
      try {
        const result = await api.getPlatformNotices(controller.signal);
        if (controller.signal.aborted || request !== inboxSequence.current) return;
        setNoticeInbox({ identity: dueIdentity, data: result });
        setNoticeError(undefined);
        if (welcomed.current !== dueIdentity) {
          welcomed.current = dueIdentity;
          setOpenedNotice(result.welcome ? { identity: dueIdentity, notice: result.welcome } : undefined);
        }
      } catch {
        if (!controller.signal.aborted && request === inboxSequence.current) {
          setNoticeError({ identity: dueIdentity, message: 'Bildirimler alınamadı. Tekrar deneyin.' });
        }
      }
    };
    void load();
    const timer = window.setInterval(load, 60000);
    document.addEventListener('visibilitychange', load);
    return () => { controller.abort(); window.clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, [activeTenant?.id, user?.id, dueIdentity, noticeRevision, refreshKey]);

  const markAllRead = async () => {
    if (!activeTenant?.id || markingIdentity.current === dueIdentity || !notificationCount) return;
    markingIdentity.current = dueIdentity;
    inboxSequence.current++;
    setMarking(dueIdentity);
    setNoticeError(undefined);
    try {
      const result = await api.markAllNotificationsRead(activeTenant.id);
      if (activeIdentity.current === dueIdentity) setNoticeInbox({ identity: dueIdentity, data: result });
    } catch (error) {
      if (activeIdentity.current === dueIdentity) setNoticeError({ identity: dueIdentity, message: (error as Error).message });
    } finally {
      if (markingIdentity.current === dueIdentity) markingIdentity.current = '';
      setMarking(current => current === dueIdentity ? '' : current);
    }
  };
  const [showNotifMenu, setShowNotifMenu] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showTenantMenu, setShowTenantMenu] = useState(false);
  const [tenantSearch, setTenantSearch] = useState('');
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState('');
  const tenantMenuRef = useRef<HTMLDivElement>(null);
  const noticeMenuRef = useRef<HTMLDivElement>(null);
  const [showQuickActionMenu, setShowQuickActionMenu] = useState(false);
  const quickActionRef = useRef<HTMLDivElement>(null);
  const quickTriggerRef = useRef<HTMLButtonElement>(null);
  const { canCreate, openCommand } = useNavigationCommands();
  const quickActions = findNavigationCommands('', canAccessModule, canCreate).filter(command => command.action);
  useEffect(() => { setShowQuickActionMenu(false); setShowNotifMenu(false); }, [dueIdentity]);

  // Close menus on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (tenantMenuRef.current && !tenantMenuRef.current.contains(event.target as Node)) setShowTenantMenu(false);
      if (noticeMenuRef.current && !noticeMenuRef.current.contains(event.target as Node)) setShowNotifMenu(false);
      if (quickActionRef.current && !quickActionRef.current.contains(event.target as Node)) {
        setShowQuickActionMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Modals
  const [isLogoModalOpen, setIsLogoModalOpen] = useState(false);
  const [isMyAccountOpen, setIsMyAccountOpen] = useState(false);
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);

  useEffect(() => {
    loadHeaderData();
  }, [refreshKey]);

  const loadHeaderData = async () => {
    try {
      const compRes = await api.getCompany();
      if (compRes && compRes.success && compRes.company) {
        setCompany(compRes.company);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const getModuleTitle = (view: string): { title: string; category: string } => {
    switch (view) {
      case 'borc-takibi': return { title: 'Alacak / Borç Takibi', category: 'Cari Hesaplar' };
      case 'dashboard': return { title: 'Ana Sayfa', category: 'Özet' };
      case 'companies':
      case 'tenants':
      case 'saas-admin':
      case 'platform-admin': return { title: 'Müşteri & Firmalar', category: 'Yönetim' };
      case 'hizlibilisim': return { title: 'Hızlı Bilişim', category: 'Hizmetler' };
      case 'hizmetler': return { title: 'Hizmetler ve Paketler', category: 'Abonelik' };
      case 'cari': return { title: 'Cari Hesaplar & Müşteriler', category: 'Cari İşlemleri' };
      case 'stok': return { title: 'Stok & Depo Yönetimi', category: 'Stok İşlemleri' };
      case 'alis': return { title: 'Alış Faturaları & Giderler', category: 'Alış İşlemleri' };
      case 'satis': return { title: 'Satış Faturaları & e-Arşiv', category: 'Satış İşlemleri' };
      case 'pos': return { title: 'Hızlı POS Satış Masası', category: 'Satış İşlemleri' };
      case 'kasa': return { title: 'Nakit / POS', category: 'Finans' };
      case 'banka': return { title: 'Banka Hesapları', category: 'Finans' };
      case 'gider': return { title: 'Gider Takibi', category: 'Giderler' };
      case 'teklif': return { title: 'Teklif ve Siparişler', category: 'Satış İşlemleri' };
      case 'irsaliye': return { title: 'İrsaliye ve Sevkiyat', category: 'Sevkiyat' };
      case 'gelen-belgeler': return { title: 'Gelen e-Belgeler', category: 'e-Dönüşüm' };
      case 'documents': return { title: 'Dijital Arşiv', category: 'Belgeler' };
      case 'ai-merkezi': return { title: 'AI Asistan', category: 'Asistan' };
      case 'approvals': return { title: 'Onay Bekleyen İşlemler', category: 'Onaylar' };
      case 'tasks': return { title: 'Görev Yönetimi', category: 'Ortak Çalışma' };
      case 'nakit-tahmin': return { title: 'Nakit Akış Tahmini', category: 'Asistan' };
      case 'client-portal': return { title: 'Firma Sahibi Portalı', category: 'Portal' };
      case 'support-center': return { title: 'Yardım ve Destek', category: 'Destek' };
      case 'support': return { title: 'Destek Masası', category: 'Destek' };
      case 'muhasebe': return { title: 'Genel Muhasebe & Mizan', category: 'Muhasebe' };
      case 'edonusum': return { title: 'e-Belge & GİB Merkezi', category: 'e-Dönüşüm' };
      case 'raporlar': return { title: 'Finansal Raporlar & Bilanço', category: 'Raporlar' };
      case 'vergi': return { title: 'Vergi & Beyanname Takvimi', category: 'Maliye & Vergi' };
      case 'ayarlar': return { title: 'Sistem Parametreleri & Roller', category: 'Ayarlar' };
      case 'kullanici-hesaplari': return { title: 'Kullanıcı Hesapları', category: 'Ayarlar' };
      case 'mali-musavir': return { title: 'Mali Müşavir Portalı', category: 'SMMM Masası' };
      case 'admin': return { title: 'Süper Admin & SaaS Paneli', category: 'Yönetim' };
      case 'customer-billing':
      case 'subscription': return { title: 'Abonelik & Kontör Cüzdanı', category: 'SaaS Masası' };
      case 'dealers':
      case 'dealer-portal': return { title: 'Bayi & Partner Masası', category: 'Bayi Ağı' };
      default: return { title: 'İŞBEY Kurumsal ERP', category: 'ERP' };
    }
  };

  const { title, category } = getModuleTitle(activeView);

  // M3 ghost ikon düğmesi — tekrar eden stil bloklarını tek yerde toplar
  const iconBtnStyle: React.CSSProperties = {
    width: '36px',
    height: '36px',
    borderRadius: 'var(--radius-md, 8px)',
    background: 'transparent',
    border: 'none',
    color: 'var(--color-text-muted, #5f6779)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    position: 'relative',
    transition: 'background 140ms ease',
  };

  const ghostHover = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.style.background = 'var(--bg-surface-hover, #f0f4f9)';
  };
  const ghostLeave = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.style.background = 'transparent';
  };

  return (
    <>
      <header
        className="top-header workspace-header"
        style={{
          height: 'var(--header-height, 56px)',
          background: 'var(--color-surface, #ffffff)',
          borderBottom: '1px solid var(--color-border, #e1e7ef)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 20px',
          position: 'sticky',
          top: 0,
          zIndex: 40,
        }}
      >
        {/* ─── Sol: Breadcrumb & Aktif Modül Başlığı ─── */}
        <div className="workspace-header-location" style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          {/* FAZ 25.3-F: mobil hamburger — sidebar overlay'ini açar */}
          <button
            className="sidebar-hamburger"
            onClick={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
            aria-label="Menüyü aç/kapat"
            style={{
              display: 'none',
              alignItems: 'center',
              justifyContent: 'center',
              width: '36px',
              height: '36px',
              background: 'transparent',
              border: 'none',
              borderRadius: 'var(--radius-md, 8px)',
              cursor: 'pointer',
              color: 'var(--color-text, #1a1f2e)',
            }}
          >
            <Menu size={18} />
          </button>
          <div className="workspace-header-titles" style={{ display: 'flex', flexDirection: 'column' }}>
            <div style={{ fontSize: 'var(--fs-xs, 11px)', fontWeight: 600, color: 'var(--color-text-muted, #5f6779)', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <BrandLogo compact style={{ width: 20 }} />
              <span style={{ color: 'var(--color-text-light, #8b93a5)' }}>/</span>
              <span>{category}</span>
            </div>
            <div style={{ fontSize: 'var(--fs-md, 14px)', fontWeight: 600, color: 'var(--color-text, #1a1f2e)', letterSpacing: '-0.01em', lineHeight: 1.2 }}>
              {title}
            </div>
          </div>
        </div>

        {/* ─── Orta: Global Arama (CTRL+K / F10) — M3 search surface ─── */}
        <div className="workspace-header-search" style={{ flex: 1, maxWidth: '440px', margin: '0 24px' }}>
          <button
            onClick={() => setIsGlobalSearchOpen(true)}
            aria-label="Menü ve kayıt ara"
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '8px 14px',
              background: 'var(--bg-surface-secondary, #f5f7fa)',
              border: '1px solid var(--border-color, #e1e7ef)',
              borderRadius: 'var(--radius-sm, 6px)',
              color: 'var(--text-muted, #5f6779)',
              fontSize: 'var(--fs-sm, 12px)',
              cursor: 'pointer',
              transition: 'border-color 150ms ease, background-color 150ms ease',
            }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--border-strong, #c9d3e0)'; e.currentTarget.style.background = 'var(--bg-surface, #fff)'; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border-color, #e1e7ef)'; e.currentTarget.style.background = 'var(--bg-surface-secondary, #f5f7fa)'; }}
            title="Menü ve kayıt ara (Ctrl + K)"
          >
            <Search size={15} />
            <span>Menü veya kayıt ara…</span>
            <span className="kbd-badge">Ctrl K</span>
          </button>
        </div>

        {quickActions.length > 0 && (
          <div className="workspace-header-quick" ref={quickActionRef} onKeyDown={event => {
            if (event.key === 'Escape' && showQuickActionMenu) {
              event.preventDefault();
              event.stopPropagation();
              setShowQuickActionMenu(false);
              quickTriggerRef.current?.focus();
            }
          }}>
            <button type="button" ref={quickTriggerRef} className="workspace-quick-trigger"
              aria-expanded={showQuickActionMenu} aria-controls={showQuickActionMenu ? 'workspace-quick-actions' : undefined}
              onClick={() => setShowQuickActionMenu(open => !open)}>
              <Plus size={16} aria-hidden="true" /><span>Hızlı İşlem</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            {showQuickActionMenu && <div id="workspace-quick-actions" className="workspace-quick-panel" role="group" aria-label="Hızlı işlemler">
              {quickActions.map(command => {
                const Icon = actionIcons[command.action!];
                const shortcut = command.action === 'collection' ? 'F8' : command.action === 'payment' ? 'F9' : '';
                return <button type="button" key={command.id} onClick={() => { setShowQuickActionMenu(false); openCommand(command); }}>
                  <Icon size={17} aria-hidden="true" />
                  <span><strong>{command.title}</strong><small>{command.description}</small></span>
                  {shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}
                </button>;
              })}
            </div>}
          </div>
        )}

        {/* ─── Sağ: Bildirim, Firma Seçici & Kullanıcı Profili ─── */}
        <div className="workspace-header-tools" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <OperationsAssistant key={activeTenant?.id} />
          {/* Çevrimiçi Rozeti */}
          <div
            className="workspace-header-online"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 10px',
              borderRadius: 'var(--radius-full, 9999px)',
              background: isOnline ? 'var(--success-bg, rgba(30, 169, 124, 0.1))' : 'var(--danger-bg, rgba(239, 83, 80, 0.1))',
              color: isOnline ? 'var(--success-text, #147a58)' : 'var(--danger-text, #c63431)',
              fontSize: 'var(--fs-xs, 11px)',
              fontWeight: 600,
            }}
          >
            <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: isOnline ? 'var(--success, #1ea97c)' : 'var(--danger, #ef5350)' }} />
            <span>{isOnline ? 'Online' : 'Offline'}</span>
          </div>

          <div className="workspace-notifications" ref={noticeMenuRef} onKeyDown={event => {
            if (event.key === 'Escape') {
              setShowNotifMenu(false);
              noticeMenuRef.current?.querySelector('button')?.focus();
            }
          }}>
            <button type="button" aria-label="Bildirimler" title="Bildirimler" aria-expanded={showNotifMenu}
              aria-controls={showNotifMenu ? 'workspace-notification-panel' : undefined}
              className="workspace-notification-trigger"
              onClick={() => { if (!showNotifMenu) setNoticeRevision(value => value + 1); setShowNotifMenu(!showNotifMenu); }}>
              <Bell size={20} aria-hidden="true" />
              {notificationCount > 0 && <span className="workspace-notification-count"
                aria-label={notificationCount + ' okunmamış bildirim'}>{notificationCount}</span>}
            </button>
            {showNotifMenu && <section className="workspace-notification-panel" id="workspace-notification-panel" aria-label="Bildirim paneli">
              <div className="workspace-notification-head">
                <strong>Bildirimler {notificationCount > 0 && `(${notificationCount})`}</strong>
                <button type="button" className="btn btn-secondary btn-sm" disabled={!notificationCount || marking === dueIdentity}
                  onClick={() => void markAllRead()}>
                  <CheckCheck size={15} aria-hidden="true" />
                  {marking === dueIdentity ? 'Kaydediliyor…' : 'Tümünü okundu yap'}
                </button>
              </div>
              {noticePanelError && <p className="workspace-notification-status" role="alert">{noticePanelError}</p>}
              {!inbox && !noticePanelError && <p className="workspace-notification-status" role="status">Bildirimler yükleniyor…</p>}
              {!!inbox && !notificationCount && !inbox.debtError && <p className="workspace-notification-status" role="status">Okunmamış bildirim yok.</p>}
              {!!inbox?.notices.length && <div className="notice-bell-list" aria-label="Firma bildirimleri">
                <strong>Firma bildirimleri</strong>
                {inbox.notices.map(notice => <button key={notice.id} type="button" onClick={() => {
                  setOpenedNotice({ identity: dueIdentity, notice }); setShowNotifMenu(false);
                }}>
                  <span>{notice.read ? notice.title : <strong>{notice.title}</strong>}</span>
                  <small>{notice.kind === 'WELCOME' ? 'Açılış mesajı' : 'Duyuru'}{!notice.read && ' · Okunmadı'}</small>
                </button>)}
              </div>}
              {inbox?.autoTransfer && <div className="workspace-notification-section">
                <strong>Otomatik fatura aktarımı {inbox.autoTransfer.enabled ? 'aktif' : 'pasif'}</strong>
                <p>{inbox.autoTransfer.lastSummary
                  || `${inbox.autoTransfer.waiting} belge bekliyor · ${inbox.autoTransfer.problems} sorunlu belge.`}</p>
                <button type="button" className="btn btn-secondary btn-sm"
                  onClick={() => { setShowNotifMenu(false); setActiveView('edonusum'); setActiveRibbonTab('HIZLI_BILISIM'); }}>Aktarım ekranını aç</button>
              </div>}
              {canSeeDueAlerts && inbox?.dueCounts && <div className="workspace-notification-section">
                <strong>Ödeme ve tahsilat vadeleri</strong>
                <p>{inbox.dueCounts.overdue} gecikmiş · {inbox.dueCounts.today} bugün · {inbox.dueCounts.upcoming} önümüzdeki 7 gün</p>
                <button type="button" className="btn btn-secondary btn-sm"
                  onClick={() => { setDueDialogIdentity(dueIdentity); setShowNotifMenu(false); }}>Vade uyarılarını aç</button>
              </div>}
              {canSeeDebtTracking && (inbox?.debtCounts || inbox?.debtError) && <div className="workspace-notification-section">
                <strong>Alacak ve borç takibi</strong>
                <p>{inbox.debtCounts
                  ? `${inbox.debtCounts.actionable} takip işlem bekliyor · ${inbox.debtCounts.upcoming} takip 7 gün içinde.`
                  : 'Takip uyarıları alınamadı.'}</p>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
                  setActiveView('borc-takibi'); setActiveRibbonTab('CARI'); setShowNotifMenu(false);
                }}>Alacak ve Borç Takibini Aç</button>
              </div>}
              {inbox?.systemNotices.map(notice => {
                const Icon = notificationIcons[notice.severity] || Info;
                return <div key={notice.id} className="workspace-system-notice" data-severity={notice.severity}>
                  <Icon size={15} aria-hidden="true" />
                  <div>
                    <div>{notice.read ? notice.title : <strong>{notice.title}</strong>}</div>
                    <small>{notice.message}</small>
                  </div>
                </div>;
              })}
            </section>}
          </div>
          {/* Firma / Tenant Seçici */}
          <div ref={tenantMenuRef} style={{ position: 'relative' }} onKeyDown={e => { if (e.key === 'Escape') setShowTenantMenu(false); }}>
            <button
              aria-label="Firma seç / değiştir" aria-expanded={showTenantMenu}
              title={activeTenant?.name || 'Firma seç / değiştir'}
              onClick={() => setShowTenantMenu(!showTenantMenu)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '6px 12px',
                background: 'transparent',
                border: 'none',
                borderRadius: 'var(--radius-md, 8px)',
                color: 'var(--text-main, #1a1f2e)',
                fontSize: 'var(--fs-sm, 12px)',
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'background 140ms ease',
              }}
              onMouseEnter={ghostHover}
              onMouseLeave={ghostLeave}
            >
              <Building size={15} color="var(--text-muted, #5f6779)" />
              {/* 2026-09-13 (uydurma temizliği): Önceden kiracı yoksa
                  'Demo Şirket' yazıyordu — var olmayan bir firma adı.
                  Artık nötr 'Şirket seçilmedi' gösterilir. */}
              <span className="workspace-header-company-name" style={{ maxWidth: '140px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {activeTenant?.name || 'Şirket seçilmedi'}
              </span>
              <ChevronDown size={14} color="var(--text-light, #8b93a5)" />
            </button>
            {showTenantMenu && <div style={{ position: 'absolute', right: 0, top: '100%', width: 320, maxWidth: '90vw', zIndex: 100, background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: 10, padding: 14, boxShadow: '0 8px 32px #0002' }}>
              <strong>Firma seç / değiştir</strong>
              <p style={{ fontSize: 12 }}>Yalnızca yetkili olduğunuz firmalar listelenir.</p>
              <input aria-label="Firma adı veya vergi numarası" className="form-input" placeholder="Firma adı veya VKN/TCKN" value={tenantSearch} onChange={e => setTenantSearch(e.target.value)} />
              <div style={{ maxHeight: 280, overflowY: 'auto', marginTop: 8 }}>
                {tenants.filter(t => `${t.name} ${t.taxNumber}`.toLocaleLowerCase('tr').includes(tenantSearch.toLocaleLowerCase('tr'))).map(t => <button key={t.id} className="btn btn-ghost" disabled={switching || t.id === activeTenant?.id} style={{ width: '100%', justifyContent: 'space-between', marginBottom: 4 }} onClick={async () => {
                  setSwitching(true); setSwitchError('');
                  try { if (await switchTenant(t.id)) { setShowTenantMenu(false); setActiveView('dashboard'); } else setSwitchError('Firmaya geçiş yapılamadı. Üyeliğinizi kontrol edin.'); }
                  finally { setSwitching(false); }
                }}><span>{t.name}<small style={{ display: 'block' }}>{t.taxNumber}</small></span>{t.id === activeTenant?.id ? 'Aktif' : 'Seç'}</button>)}
                {!tenants.length && <p>Erişilebilir firma bulunamadı.</p>}
              </div>
              {switchError && <p role="alert">{switchError}</p>}
            </div>}
          </div>

          {/* Kullanıcı Profili & Dropdown */}
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => setShowUserMenu(!showUserMenu)}
              aria-label="Kullanıcı menüsü"
              className="workspace-header-user-button"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                background: 'transparent',
                border: 'none',
                borderRadius: 'var(--radius-sm, 6px)',
                cursor: 'pointer',
                padding: '4px 8px',
                transition: 'background 140ms ease',
              }}
              onMouseEnter={ghostHover}
              onMouseLeave={ghostLeave}
            >
              <div
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '50%',
                  background: 'var(--primary)',
                  color: 'var(--text-on-primary)',
                  fontWeight: 700,
                  fontSize: 'var(--fs-sm, 12px)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {/* KURAL: Kullanıcı bilgisi yoksa UYDURMA isim/baş harf gösterilmez. */}
                {user?.fullName
                  ? user.fullName.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase()
                  : (user?.username ? user.username.slice(0, 2).toUpperCase() : '?')}
              </div>
              <div className="workspace-header-user-details" style={{ textAlign: 'left', lineHeight: 1.25 }}>
                <div style={{ fontSize: 'var(--fs-sm, 12px)', fontWeight: 600, color: 'var(--text-main, #1a1f2e)' }}>
                  {user?.fullName || user?.username || 'Kullanıcı'}
                </div>
                <div style={{ fontSize: 'var(--fs-xs, 11px)', color: 'var(--text-muted, #5f6779)' }}>
                  {user?.role === 'ADMIN' || user?.role === 'COMPANY_ADMIN' || user?.role === 'SUPER_ADMIN'
                    ? 'Yönetici'
                    : (user?.role || '—')}
                </div>
              </div>
              <ChevronDown size={14} color="var(--text-muted, #5f6779)" />
            </button>

            {showUserMenu && (
              <div
                style={{
                  position: 'absolute',
                  top: '100%',
                  right: 0,
                  marginTop: '8px',
                  width: '220px',
                  background: 'var(--bg-surface, #ffffff)',
                  border: '1px solid var(--border-light, #edf1f7)',
                  borderRadius: 'var(--radius-md, 8px)',
                  boxShadow: 'var(--shadow-xl, 0 12px 32px rgba(23, 32, 51, 0.13))',
                  padding: '6px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '2px',
                  zIndex: 100,
                }}
              >
                <button
                  onClick={() => { setShowUserMenu(false); setActiveView('ayarlar'); }}
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 12px', background: 'transparent', border: 'none', borderRadius: 'var(--radius-md, 8px)', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-main, #1a1f2e)', cursor: 'pointer', textAlign: 'left' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-surface-hover, #f0f4f9)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                >
                  <Settings size={14} color="var(--text-muted, #5f6779)" />
                  <span>Sistem Ayarları</span>
                </button>
                <button className="btn btn-ghost" onClick={() => { setShowUserMenu(false); setIsMyAccountOpen(true); }} style={{ justifyContent: 'flex-start', margin: '4px 0' }}>Hesabım ve Şifrem</button>
                {canAccessModule('kullanici-hesaplari') && <button
                  onClick={() => { setShowUserMenu(false); setActiveView('kullanici-hesaplari'); setActiveRibbonTab('AYARLAR'); }}
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 12px', background: 'transparent', border: 'none', borderRadius: 'var(--radius-md, 8px)', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-main, #1a1f2e)', cursor: 'pointer', textAlign: 'left' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-surface-hover, #f0f4f9)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                >
                  <UserCheck size={14} color="var(--text-muted, #5f6779)" />
                  <span>Kullanıcı Yönetimi</span>
                </button>}
                <button className="btn btn-ghost" onClick={() => { setShowUserMenu(false); setActiveView('support'); }} style={{ justifyContent: 'flex-start' }}>Destek Masası</button>
                <button
                  onClick={() => { setShowUserMenu(false); setActiveView('support-center'); }}
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 12px', background: 'transparent', border: 'none', borderRadius: 'var(--radius-md, 8px)', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-main, #1a1f2e)', cursor: 'pointer', textAlign: 'left' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--bg-surface-hover, #f0f4f9)'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                >
                  <HelpCircle size={14} color="var(--text-muted, #5f6779)" />
                  <span>Bilgi Bankası</span>
                </button>
                <div style={{ height: '1px', background: 'var(--border-light, #edf1f7)', margin: '4px 0' }} />
                <button
                  onClick={() => { setShowUserMenu(false); logout(); }}
                  style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 12px', background: 'transparent', border: 'none', borderRadius: 'var(--radius-md, 8px)', fontSize: 'var(--fs-sm, 12px)', color: 'var(--danger, #ef5350)', fontWeight: 600, cursor: 'pointer', textAlign: 'left' }}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--danger-bg, rgba(239, 83, 80, 0.1))'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                >
                  <LogOut size={14} color="var(--danger, #ef5350)" />
                  <span>Güvenli Çıkış</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Modals */}
      {openNotice && <PlatformNoticeDialog key={`${dueIdentity}:${openNotice.id}`} notice={openNotice}
        close={() => setOpenedNotice(undefined)}
        read={() => {
          setOpenedNotice(current => current?.identity === dueIdentity && current.notice.id === openNotice.id ? undefined : current);
          setNoticeRevision(value => value + 1);
        }} />}
      {canSeeDueAlerts && inbox?.dueCounts && dueDialogIdentity === dueIdentity && <DueAlertsDialog
        key={dueIdentity} refreshKey={refreshKey} close={() => setDueDialogIdentity('')}
        openSource={row => {
          const view = row.kind !== 'invoice' ? 'ceksenet' : row.direction === 'collection' ? 'satis' : 'alis';
          setDueDialogIdentity('');
          setActiveView(canAccessModule(view) ? view : 'faturalar');
          setActiveRibbonTab(view === 'ceksenet' ? 'CEK_SENET' : view === 'satis' ? 'SATIS' : 'ALIS');
        }}
      />}
      {isLogoModalOpen && <CompanyLogoModal isOpen={isLogoModalOpen} onClose={() => setIsLogoModalOpen(false)} />}
      {isMyAccountOpen && <UserAccountDialog isOpen={isMyAccountOpen} onClose={() => setIsMyAccountOpen(false)} />}
      {isInviteModalOpen && <UserInvitationModal isOpen={isInviteModalOpen} onClose={() => setIsInviteModalOpen(false)} />}
    </>
  );
};
