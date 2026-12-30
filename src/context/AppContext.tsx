import { useAuth } from './AuthContext';
import React, { createContext, useContext, useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { hizliSectionView, type HizliBilisimSection } from '../data/hizliBilisimNavigation';
import type { Tenant, OperationalStatus } from '../types';
import { canCreateNavigationAction } from '../data/navigationSearch';
import { workspaceKey, writeWorkspaceLocation } from '../utils/workspaceMemory';

export const APP_VIEWS = [
  'hizmetler', 'dashboard', 'cari', 'kullanici-hesaplari', 'borc-takibi', 'stok',
  'faturalar', 'finans', 'muhasebe', 'personel', 'vergi', 'raporlar',
  'ayarlar', 'satis', 'alis', 'edonusum', 'edonusummerkezi', 'gelen-belgeler',
  'irsaliye', 'teklif', 'gider', 'kasa', 'banka', 'ceksenet',
  'pos', 'companies', 'tenants', 'hizlibilisim', 'admin', 'ai',
  'form-designer', 'support', 'roles-permissions', 'subscription', 'dealers', 'saas-admin',
  'saha-tahsilat', 'mobil-pos', 'banka-mutabakat', 'odeme-linkleri', 'gelismis-raporlar', 'rapor-tasarimci',
  'rapor-detay', 'mobil-uygulama', 'ai-merkezi', 'document-ai', 'nakit-tahmin', 'muhasebe-kontrol',
  'mali-musavir', 'otomasyon', 'client-portal', 'documents', 'tasks', 'approvals',
  'collaboration', 'support-center', 'device-security', 'activity-logs', 'platform-admin', 'dealer-portal',
  'developer-portal', 'marketplace-store', 'customer-billing', 'whitelabel-settings',
] as const;
export type AppView = typeof APP_VIEWS[number];
export type WorkspaceForm = 'invoice' | 'quote' | 'waybill' | 'payment' | 'collection';

export type RibbonTab = 
  | 'ANASAYFA' 
  | 'CARI' 
  | 'SATIS' 
  | 'TEKLIF'
  | 'IRSALIYE'
  | 'GIDER'
  | 'ALIS' 
  | 'STOK' 
  | 'KASA_BANKA' 
  | 'CEK_SENET' 
  | 'RAPORLAR' 
  | 'AI_ASISTAN' 
  | 'AYARLAR'
  | 'HIZLI_BILISIM';

interface AppContextType {
  activeView: AppView;
  setActiveView: (view: AppView) => void;
  activeRibbonTab: RibbonTab;
  setActiveRibbonTab: (tab: RibbonTab) => void;
  isSidebarCollapsed: boolean;
  setIsSidebarCollapsed: (collapsed: boolean) => void;
  // FAZ 25.3-F: mobil sidebar overlay aç/kapa
  isMobileSidebarOpen: boolean;
  setIsMobileSidebarOpen: (open: boolean) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  
  // Modals & Omnibox
  isGlobalSearchOpen: boolean;
  setIsGlobalSearchOpen: (open: boolean) => void;
  isFastCollectionOpen: boolean;
  setIsFastCollectionOpen: (open: boolean) => void;
  isFastPaymentOpen: boolean;
  setIsFastPaymentOpen: (open: boolean) => void;
  isNewCustomerModalOpen: boolean;
  setIsNewCustomerModalOpen: (open: boolean) => void;
  isNewProductModalOpen: boolean;
  setIsNewProductModalOpen: (open: boolean) => void;
  isNewInvoiceModalOpen: boolean;
  setIsNewInvoiceModalOpen: (open: boolean) => void;
  newInvoiceType: 'SALES' | 'PURCHASE';
  setNewInvoiceType: (type: 'SALES' | 'PURCHASE') => void;
  /** 2026-12-30: Stok listesinden "Satış" ile açılan faturada ön-seçili ürün. */
  initialInvoiceProduct?: import('../types').Product | null;
  setInitialInvoiceProduct: (product: import('../types').Product | null) => void;

  // New Modals
  isNewQuoteModalOpen: boolean;
  setIsNewQuoteModalOpen: (open: boolean) => void;
  isNewWaybillModalOpen: boolean;
  setIsNewWaybillModalOpen: (open: boolean) => void;
  isNewExpenseModalOpen: boolean;
  setIsNewExpenseModalOpen: (open: boolean) => void;
  isImportModalOpen: boolean;
  setIsImportModalOpen: (open: boolean) => void;
  importType: 'CUSTOMERS' | 'PRODUCTS';
  setImportType: (type: 'CUSTOMERS' | 'PRODUCTS') => void;
  isEInvoiceModalOpen: boolean;
  setIsEInvoiceModalOpen: (open: boolean) => void;
  selectedEInvoiceInvoiceId: string | null;
  setSelectedEInvoiceInvoiceId: (id: string | null) => void;

  // Print modal
  // 2026-10-12: `designId` — önizlemede hangi e-belge tasarımının seçili
  // geleceği (fatura ekranından taşınır; yoksa varsayılan kullanılır).
  printData: { open: boolean; type: 'A4_INVOICE' | 'THERMAL_80MM' | 'STATEMENT' | 'QUOTE' | 'PROFORMA' | 'WAYBILL' | 'REPORT'; title: string; payload: any; designId?: string } | null;
  openPrintModal: (type: 'A4_INVOICE' | 'THERMAL_80MM' | 'STATEMENT' | 'QUOTE' | 'PROFORMA' | 'WAYBILL' | 'REPORT', title: string, payload: any, designId?: string) => void;
  closePrintModal: () => void;

  // Data refresh trigger
  refreshKey: number;
  triggerRefresh: () => void;

  // Online status
  isOnline: boolean;

  // Form Designer
  formDesignerId: string | null;
  openFormDesigner: (id?: string) => void;

  // Multi-Tenant
  tenants: Tenant[];
  activeTenant: Tenant | null;
  activeTenantId: string;
  switchTenant: (id: string) => Promise<boolean>;
  loadTenants: () => Promise<void>;

  /**
   * GELEN BELGELER'E ÖN SÜZGEÇLE GİT (2026-09-29).
   *
   * Pano kartları "3 fatura eşleştirme bekliyor" der ve kullanıcı tıkladığında
   * listeyi TAM O KOVADA açmalıdır. Aksi hâlde kullanıcı 300 belgelik listeye
   * düşer ve az önce gördüğü 3 belgeyi elle arar.
   *
   * `nonce` her çağrıda artar: kullanıcı aynı karta iki kez bastığında da
   * süzgecin yeniden uygulanması gerekir (önceki süzgeci elle değiştirmiş
   * olabilir).
   */
  incomingPreset: { tur: 'INVOICE' | 'DESPATCH'; durum: OperationalStatus | 'ALL'; ettn?: string; nonce: number } | null;
  openIncomingDocuments: (preset?: { tur?: 'INVOICE' | 'DESPATCH'; durum?: OperationalStatus | 'ALL'; ettn?: string }) => void;
  hizliSection: HizliBilisimSection | null;
  hizliNavigationKey: number;
  openHizliSection: (section: HizliBilisimSection) => void;
}


const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{
  children: React.ReactNode;
  initialView?: AppView;
  initialHizliSection?: HizliBilisimSection;
  initialForm?: WorkspaceForm;
  rememberLocation?: boolean;
}> = ({
  children, initialView, initialHizliSection, initialForm, rememberLocation = false,
}) => {
  const [activeView, setView] = useState<AppView>(initialView || 'dashboard');
  const [hizliSection, setHizliSection] = useState<HizliBilisimSection | null>(initialHizliSection ?? null);
  const [hizliNavigationKey, setHizliNavigationKey] = useState(0);
  const setActiveView = useCallback((view: AppView) => {
    setHizliSection(null);
    setView(view);
  }, []);
  const [activeRibbonTab, setActiveRibbonTab] = useState<RibbonTab>(initialHizliSection ? 'HIZLI_BILISIM' : 'ANASAYFA');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  // FAZ 25.3-F: mobil sidebar overlay
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('isbey_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  // Multi-Tenant State
  const { user, allowedTenants: tenants, activeTenant, switchCompany: switchAuthenticatedCompany, refreshProfile, canAccessModule, can } = useAuth();
  const activeTenantId = activeTenant?.id || '';
  
  const [isGlobalSearchOpen, setIsGlobalSearchOpen] = useState(false);
  const [isFastCollectionOpen, setIsFastCollectionOpen] = useState(initialForm === 'collection');
  const [isFastPaymentOpen, setIsFastPaymentOpen] = useState(initialForm === 'payment');
  const [isNewCustomerModalOpen, setIsNewCustomerModalOpen] = useState(false);
  const [isNewProductModalOpen, setIsNewProductModalOpen] = useState(false);
  const [isNewInvoiceModalOpen, setIsNewInvoiceModalOpen] = useState(initialForm === 'invoice');
  const [newInvoiceType, setNewInvoiceType] = useState<'SALES' | 'PURCHASE'>('SALES');
  const [initialInvoiceProduct, setInitialInvoiceProduct] = useState<import('../types').Product | null>(null);

  // Phase 2 Modals
  const [isNewQuoteModalOpen, setIsNewQuoteModalOpen] = useState(initialForm === 'quote');
  const [isNewWaybillModalOpen, setIsNewWaybillModalOpen] = useState(initialForm === 'waybill');
  const [isNewExpenseModalOpen, setIsNewExpenseModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importType, setImportType] = useState<'CUSTOMERS' | 'PRODUCTS'>('CUSTOMERS');
  const [isEInvoiceModalOpen, setIsEInvoiceModalOpen] = useState(false);
  const [selectedEInvoiceInvoiceId, setSelectedEInvoiceInvoiceId] = useState<string | null>(null);

  const [printData, setPrintData] = useState<{ open: boolean; type: 'A4_INVOICE' | 'THERMAL_80MM' | 'STATEMENT' | 'QUOTE' | 'PROFORMA' | 'WAYBILL' | 'REPORT'; title: string; payload: any; designId?: string } | null>(null);

  const [refreshKey, setRefreshKey] = useState(0);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [formDesignerId, setFormDesignerId] = useState<string | null>(null);
  const locationKey = workspaceKey(user?.id, activeTenantId);
  const openForm: WorkspaceForm | undefined =
    isFastPaymentOpen ? 'payment' : isFastCollectionOpen ? 'collection'
      : isNewInvoiceModalOpen && (activeView === 'satis' || activeView === 'alis') ? 'invoice'
      : isNewQuoteModalOpen && activeView === 'teklif' ? 'quote'
        : isNewWaybillModalOpen && activeView === 'irsaliye' ? 'waybill' : undefined;
  useLayoutEffect(() => {
    if (rememberLocation && locationKey && canAccessModule(activeView)) {
      writeWorkspaceLocation(locationKey, { view: activeView, hizliSection, form: openForm });
    }
  }, [rememberLocation, locationKey, activeView, hizliSection, openForm, canAccessModule]);

  /** Gelen Belgeler'e ön süzgeçle gitme isteği (bkz. `openIncomingDocuments`). */
  const [incomingPreset, setIncomingPreset] = useState<
    AppContextType['incomingPreset']
  >(null);

  const openIncomingDocuments: AppContextType['openIncomingDocuments'] = preset => {
    // `nonce` her çağrıda artar: aynı karta ikinci kez basıldığında da hedef
    // süzgeç yeniden uygulanır. Sabit bir değer olsaydı React state'i
    // değişmediği için ikinci tıklama hiçbir şey yapmazdı.
    setIncomingPreset(prev => ({
      tur: preset?.tur ?? prev?.tur ?? 'INVOICE',
      durum: preset?.durum ?? 'ALL',
      ettn: preset?.ettn,
      nonce: (prev?.nonce ?? 0) + 1,
    }));
    setActiveView('gelen-belgeler');
  };

  const openHizliSection = (section: HizliBilisimSection) => {
    setView(hizliSectionView(section));
    setHizliSection(section);
    setHizliNavigationKey(key => key + 1);
    setActiveRibbonTab('HIZLI_BILISIM');
    setIsMobileSidebarOpen(false);
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const toggleTheme = () => {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(nextTheme);
    localStorage.setItem('isbey_theme', nextTheme);
    document.documentElement.setAttribute('data-theme', nextTheme);
  };

  const triggerRefresh = () => {
    setRefreshKey(prev => prev + 1);
  };

  const openPrintModal = (type: 'A4_INVOICE' | 'THERMAL_80MM' | 'STATEMENT' | 'QUOTE' | 'PROFORMA' | 'WAYBILL' | 'REPORT', title: string, payload: any, designId?: string) => {
    setPrintData({ open: true, type, title, payload, designId });
  };


  const closePrintModal = () => {
    setPrintData(null);
  };

  const openFormDesigner = (id?: string) => {
    setFormDesignerId(id || null);
    setActiveView('form-designer');
    setActiveRibbonTab('AYARLAR');
  };

  const loadTenants = async () => {
    await refreshProfile();
  };

  const switchTenant = async (tenantId: string): Promise<boolean> => {
    try {
      const success = await switchAuthenticatedCompany(tenantId);
      if (success) {
        setIsGlobalSearchOpen(false);
        setIsFastCollectionOpen(false);
        setIsFastPaymentOpen(false);
        setIsNewCustomerModalOpen(false);
        setIsNewProductModalOpen(false);
        setIsNewInvoiceModalOpen(false);
        setIsNewQuoteModalOpen(false);
        setIsNewWaybillModalOpen(false);
        setIsNewExpenseModalOpen(false);
        setIsImportModalOpen(false);
        setIsEInvoiceModalOpen(false);
        setPrintData(null);
        triggerRefresh();
        return true;
      }
      return false;
    } catch (err) {
      console.error('[TENANT] Error switching tenant:', err);
      return false;
    }
  };

  useEffect(() => {
    loadTenants();
  }, [refreshKey]);

  // Keyboard Shortcuts Listener (CTRL+K, F4, F6, F8, F9, ESC)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!user || e.defaultPrevented) return;
      // Formun kendi kısayollarını genel ekran geçişleriyle ezme.
      const target = e.target instanceof Element ? e.target : null;
      const dialogOpen = !!document.querySelector('[role="dialog"], .modal-overlay');
      const editing = !!target?.closest('input, textarea, select, [contenteditable="true"]');
      // Global Search: F10 or Ctrl+K or Cmd+K
      if ((e.key === 'F10' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) && (!dialogOpen || isGlobalSearchOpen)) {
        e.preventDefault();
        setIsGlobalSearchOpen(prev => !prev);
        return;
      }

      if (e.key !== 'Escape' && (editing || dialogOpen)) return;

      // F4: Cari Modülüne veya Hızlı Tahsilata git
      if (e.key === 'F4' && canAccessModule('cari')) {
        e.preventDefault();
        setActiveView('cari');
        setActiveRibbonTab('CARI');
      }
      // F6: Stok Modülüne veya POS Arama
      if (e.key === 'F6' && canAccessModule('pos')) {
        e.preventDefault();
        setActiveView('pos');
        setActiveRibbonTab('SATIS');
      }
      // F8: Hızlı Tahsilat
      if (e.key === 'F8' && canAccessModule('kasa') && canCreateNavigationAction('COLLECTIONS', can('add', 'COLLECTIONS'), user.permissionCodes)) {
        e.preventDefault();
        setIsFastCollectionOpen(true);
      }
      // F9: Hızlı Ödeme
      if (e.key === 'F9' && canAccessModule('kasa') && canCreateNavigationAction('COLLECTIONS', can('add', 'COLLECTIONS'), user.permissionCodes)) {
        e.preventDefault();
        setIsFastPaymentOpen(true);
      }
      // ESC: Açık olan modalları kapat
      if (e.key === 'Escape') {
        setIsGlobalSearchOpen(false);
        setIsFastCollectionOpen(false);
        setIsFastPaymentOpen(false);
        setIsNewCustomerModalOpen(false);
        setIsNewProductModalOpen(false);
        setIsNewInvoiceModalOpen(false);
        setIsNewQuoteModalOpen(false);
        setIsNewWaybillModalOpen(false);
        setIsNewExpenseModalOpen(false);
        setIsImportModalOpen(false);
        setIsEInvoiceModalOpen(false);
        closePrintModal();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [can, canAccessModule, isGlobalSearchOpen, user]);

  return (
    <AppContext.Provider
      value={{
        activeView,
        setActiveView,
        activeRibbonTab,
        setActiveRibbonTab,
        isSidebarCollapsed,
        setIsSidebarCollapsed,
        isMobileSidebarOpen,
        setIsMobileSidebarOpen,
        theme,
        toggleTheme,
        isGlobalSearchOpen,
        setIsGlobalSearchOpen,
        isFastCollectionOpen,
        setIsFastCollectionOpen,
        isFastPaymentOpen,
        setIsFastPaymentOpen,
        isNewCustomerModalOpen,
        setIsNewCustomerModalOpen,
        isNewProductModalOpen,
        setIsNewProductModalOpen,
        isNewInvoiceModalOpen,
        setIsNewInvoiceModalOpen,
        newInvoiceType,
        setNewInvoiceType,
        initialInvoiceProduct,
        setInitialInvoiceProduct,
        isNewQuoteModalOpen,
        setIsNewQuoteModalOpen,
        isNewWaybillModalOpen,
        setIsNewWaybillModalOpen,
        isNewExpenseModalOpen,
        setIsNewExpenseModalOpen,
        isImportModalOpen,
        setIsImportModalOpen,
        importType,
        setImportType,
        isEInvoiceModalOpen,
        setIsEInvoiceModalOpen,
        selectedEInvoiceInvoiceId,
        setSelectedEInvoiceInvoiceId,
        printData,
        openPrintModal,
        closePrintModal,
        refreshKey,
        triggerRefresh,
        isOnline,
        formDesignerId,
        openFormDesigner,
        tenants,
        activeTenant,
        activeTenantId,
        switchTenant,
        loadTenants,
        incomingPreset,
        openIncomingDocuments,
        hizliSection,
        hizliNavigationKey,
        openHizliSection,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};


export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within AppProvider');
  return context;
};
