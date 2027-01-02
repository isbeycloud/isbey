import { BrandLogo } from './components/common/BrandLogo';
import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ServiceCatalogView } from './components/modules/billing/ServiceCatalogView';
import { ToastProvider } from './context/ToastContext';
import { APP_VIEWS, AppProvider, useApp, type WorkspaceForm } from './context/AppContext';
import { Header } from './components/layout/Header';
import { RibbonBar } from './components/layout/RibbonBar';
import { Sidebar } from './components/layout/Sidebar';
import { useNavigationAccess } from './components/layout/useNavigationAccess';
import { hizliSectionView, isElectronicDocumentSection } from './data/hizliBilisimNavigation';
import { getHizliBilisimLinks } from './components/layout/hizliBilisimLinks';
import { canCreateNavigationAction } from './data/navigationSearch';
import { invoiceTransferDraftKey, readInvoiceTransferDraft } from './utils/invoiceTransferDraft';
import { readWorkspaceLocation, readWorkspaceValue, workspaceKey } from './utils/workspaceMemory';
import { StatusBar } from './components/layout/StatusBar';
import { GlobalSearch } from './components/common/GlobalSearch';
import { PrintModal } from './components/common/PrintModal';
import { CollectionPaymentModal } from './components/modules/cari/CollectionPaymentModal';
import { FormDesignerView } from './components/formdesigner/FormDesignerView';
import { AccessDeniedView } from './components/common/AccessDeniedView';
import { FinancialNavigationNotice } from './components/common/FinancialNavigationNotice';

// SaaS Pages & Onboarding
import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { EmailVerificationPage } from './pages/EmailVerificationPage';
import { SetupWizard } from './components/modules/onboarding/SetupWizard';
import { SupportView } from './components/modules/support/SupportView';

// Modules
import { DashboardView } from './components/modules/dashboard/DashboardView';
import { CustomerListView } from './components/modules/cari/CustomerListView';
import { POSSalesView } from './components/modules/satis/POSSalesView';
import { InvoiceListView } from './components/modules/satis/InvoiceListView';
import { PurchaseInvoiceView } from './components/modules/alis/PurchaseInvoiceView';
import { ProductListView } from './components/modules/stok/ProductListView';
import { CashManagementView } from './components/modules/finans/CashManagementView';
import { UserAccountsPanel } from './components/common/UserAccountsPanel';
import { PasswordSetupPage } from './components/auth/PasswordSetupPage';
import { DebtTrackingView } from './components/modules/finans/DebtTrackingView';
import { CheckNotesView } from './components/modules/ceksenet/CheckNotesView';
import { EmployeeView } from './components/modules/personel/EmployeeView';
import { ReportsView } from './components/modules/raporlar/ReportsView';
import { AIAssistantView } from './components/modules/ai/AIAssistantView';
import { SettingsView } from './components/modules/ayarlar/SettingsView';

// Phase 2 Modules & Modals
import { QuotesOrdersView } from './components/modules/teklif/QuotesOrdersView';
import { WaybillListView } from './components/modules/irsaliye/WaybillListView';
import { ExpenseListView } from './components/modules/gider/ExpenseListView';
import { ImportWizardModal } from './components/common/ImportWizardModal';
import { EInvoicePreviewModal } from './components/common/EInvoicePreviewModal';
import { TenantManagementView } from './components/modules/tenants/TenantManagementView';
import { CustomerManagementHub } from './components/modules/companies/CustomerManagementHub';
import { AdminPanelView } from './components/modules/yonetim/AdminPanelView';
import { EDonusumView } from './components/modules/edonusum/EDonusumView';
import { DespatchTransferWorkspace, ElectronicDocumentRegistryView, InvoiceTransferWorkspace } from './components/modules/edonusum/ElectronicDocumentRegistryView';
import { EDonusumMerkeziView } from './components/modules/edonusummerkezi/EDonusumMerkeziView';
import { IncomingDocumentsView } from './components/modules/edonusum/IncomingDocumentsView';
import { AcceptInvitePage } from './pages/AcceptInvitePage';
// FAZ 5: SaaS & Bayi Modülleri
import { ImpersonationBanner } from './components/layout/ImpersonationBanner';

// FAZ 6: Mobil + Saha + POS + Banka + QR + Raporlama
import { FieldCollectionListView } from './components/modules/saha/FieldCollectionListView';
import { MobilePOSView } from './components/modules/pos/MobilePOSView';
import { BankReconciliationView } from './components/modules/banka/BankReconciliationView';
import { PaymentLinksView } from './components/modules/paymentlinks/PaymentLinksView';
import { AdvancedReportsView } from './components/modules/raporlar/AdvancedReportsView';
import { ReportDesignerView } from './components/modules/raporlar/ReportDesignerView';
// 2026-10-17: kapsamlı filtreli detay raporları (cari ekstre / stok-varyant / kasa-banka)
import { ReportDetailView } from './components/modules/raporlar/ReportDetailView';
import { MobileAppView } from './components/modules/mobile/MobileAppView';
import { PublicPaymentPage } from './pages/PublicPaymentPage';
import { PackageCheckoutPage, PackageCheckoutResultPage, PublicCheckoutDocumentPage } from './pages/PackageCheckoutPages';
import { checkoutDocumentLinks } from './data/checkoutDocumentLinks';

// FAZ 7: AI Muhasebe + OCR + Akıllı Finans + Otomasyon + Mali Müşavir Platformu
import { AIMerkeziView } from './components/modules/ai/AIMerkeziView';
import { DocumentAIView } from './components/modules/ai/DocumentAIView';
import { CashFlowForecastView } from './components/modules/ai/CashFlowForecastView';
import { AccountingAuditDeskView } from './components/modules/ai/AccountingAuditDeskView';
import { AccountantPortalView } from './components/modules/accountant/AccountantPortalView';
import { AutomationStudioView } from './components/modules/automations/AutomationStudioView';

// FAZ 8: Müşteri Portalı + Belge Merkezi + Görev & Onay + İletişim + Güvenlik
import { ClientPortalDashboardView } from './components/modules/client/ClientPortalDashboardView';
import { DocumentCenterView } from './components/modules/documents/DocumentCenterView';
import { TaskManagementView } from './components/modules/tasks/TaskManagementView';
import { ApprovalCenterView } from './components/modules/approvals/ApprovalCenterView';
import { CollaborationMessengerView } from './components/modules/messaging/CollaborationMessengerView';
import { SupportKnowledgeCenterView } from './components/modules/support/SupportKnowledgeCenterView';
import { DeviceSecurityView } from './components/modules/devices/DeviceSecurityView';
import { ActivityAuditStreamView } from './components/modules/audit/ActivityAuditStreamView';
import { PublicDocumentSharePage } from './pages/PublicDocumentSharePage';
import { PublicReconciliationPage } from './pages/PublicReconciliationPage';

// FAZ 9: SaaS Platform + Bayi + Marketplace + API Platformu + White-Label (Consolidated Master Views)
import { DealerPortalView } from './components/modules/dealer/DealerPortalView';
import { DeveloperPortalView } from './components/modules/developer/DeveloperPortalView';
import { MarketplaceStoreView } from './components/modules/marketplace/MarketplaceStoreView';
import { CustomerBillingPortalView } from './components/modules/billing/CustomerBillingPortalView';
import { WhiteLabelSettingsView } from './components/modules/whitelabel/WhiteLabelSettingsView';
import { HizliConnectionReminder } from './components/modules/hizlibilisim/HizliConnectionReminder';

// Consolidated Core Hub Views
import { FaturalarHubView } from './components/modules/faturalar/FaturalarHubView';
import { FinansHubView } from './components/modules/finans/FinansHubView';
import { MuhasebeDefterView } from './components/modules/muhasebe/MuhasebeDefterView';
import { VergiBeyannameView } from './components/modules/vergi/VergiBeyannameView';

const MainLayout: React.FC = () => {
  const {
    activeView,
    hizliSection,
    hizliNavigationKey,
    isFastCollectionOpen,
    setIsFastCollectionOpen,
    isFastPaymentOpen,
    setIsFastPaymentOpen,
    isImportModalOpen,
    setIsImportModalOpen,
    importType,
    isEInvoiceModalOpen,
    setIsEInvoiceModalOpen,
    selectedEInvoiceInvoiceId,
    formDesignerId,
    setActiveView,
    setActiveRibbonTab,
  } = useApp();

  const { showOnboardingWizard, setShowOnboardingWizard, canAccessModule, getInitialView, user, trial } = useAuth();
  const canNavigate = useNavigationAccess();

  // A package change can revoke the currently open screen without changing the tenant.
  useEffect(() => {
    if (!canNavigate(activeView) || (hizliSection &&
      !getHizliBilisimLinks(canNavigate, user?.serviceModuleIds).some(link => link.id === hizliSection))) {
      const home = getInitialView();
      setActiveView(canNavigate(home) ? home : 'hizmetler');
    }
  }, [user, activeView, hizliSection, canNavigate, getInitialView, setActiveView]);

  // FAZ 17: Guard helper — erişim yoksa AccessDenied döndür
  const guard = (moduleId: string, component: React.ReactNode): React.ReactNode => {
    if (!canAccessModule(moduleId)) {
      return <AccessDeniedView moduleId={moduleId} />;
    }
    return component;
  };

  const renderActiveView = () => {
    if (!canAccessModule(activeView)) return <AccessDeniedView moduleId={activeView} />;
    switch (activeView) {
      case 'hizmetler': return <ServiceCatalogView onboarding={trial?.packageSelectionRequired} />;
      case 'dashboard': return <DashboardView />;
      case 'cari': return guard('cari', <CustomerListView />);
      case 'kullanici-hesaplari': return guard('kullanici-hesaplari', <UserAccountsPanel />);
      case 'borc-takibi': return guard('borc-takibi', <DebtTrackingView />);
      case 'pos': return guard('pos', <POSSalesView />);
      case 'teklif': return guard('teklif', <QuotesOrdersView />);
      case 'faturalar': return guard('faturalar', <FaturalarHubView />);
      case 'finans': return guard('finans', <FinansHubView />);
      case 'muhasebe': return guard('muhasebe', <MuhasebeDefterView />);
      case 'vergi': return guard('vergi', <VergiBeyannameView />);
      case 'irsaliye': return guard('irsaliye', <WaybillListView />);
      case 'satis': return guard('satis', <InvoiceListView />);
      case 'alis': return guard('alis', <PurchaseInvoiceView />);
      case 'gider': return guard('gider', <ExpenseListView />);
      case 'stok': return guard('stok', <ProductListView />);
      case 'kasa': return guard('kasa', <CashManagementView />);
      case 'banka': return guard('banka', <CashManagementView initialSection="bank" />);
      case 'ceksenet': return guard('ceksenet', <CheckNotesView />);
      case 'personel': return guard('personel', <EmployeeView />);
      case 'raporlar': return <ReportsView />;
      case 'ai': return guard('ai', <AIAssistantView />);
      case 'ayarlar': return guard('ayarlar', <SettingsView
        key={hizliSection ? hizliNavigationKey : 'settings'}
        initialTab={hizliSection === 'settings' ? 'HIZLI_CONNECT' : hizliSection === 'xslt' ? 'TEMPLATES' : undefined}
      />);
      case 'subscription':
      case 'customer-billing': return guard('customer-billing', <CustomerBillingPortalView />);
      case 'dealers':
      case 'dealer-portal': return guard('dealers', <DealerPortalView />);
      case 'saas-admin':
      case 'platform-admin': return guard('platform-admin', <CustomerManagementHub initialSection="platform" />);
      case 'saha-tahsilat': return guard('saha-tahsilat', <FieldCollectionListView />);
      case 'mobil-pos': return guard('mobil-pos', <MobilePOSView />);
      case 'banka-mutabakat': return guard('banka-mutabakat', <BankReconciliationView />);
      case 'odeme-linkleri': return guard('odeme-linkleri', <PaymentLinksView />);
      case 'gelismis-raporlar': return guard('gelismis-raporlar', <AdvancedReportsView />);
      case 'rapor-tasarimci': return guard('rapor-tasarimci', <ReportDesignerView />);
      case 'rapor-detay': return guard('rapor-detay', <ReportDetailView />);
      case 'mobil-uygulama': return guard('mobil-uygulama', <MobileAppView />);
      case 'ai-merkezi': return guard('ai-merkezi', <AIMerkeziView />);
      case 'document-ai': return guard('document-ai', <DocumentAIView />);
      case 'nakit-tahmin': return guard('nakit-tahmin', <CashFlowForecastView />);
      case 'muhasebe-kontrol': return guard('muhasebe-kontrol', <AccountingAuditDeskView />);
      case 'mali-musavir': return guard('mali-musavir', <AccountantPortalView />);
      case 'otomasyon': return guard('otomasyon', <AutomationStudioView />);
      case 'client-portal': return guard('client-portal', <ClientPortalDashboardView />);
      case 'documents': return guard('documents', <DocumentCenterView />);
      case 'tasks': return guard('tasks', <TaskManagementView />);
      case 'approvals': return guard('approvals', <ApprovalCenterView />);
      case 'collaboration': return guard('collaboration', <CollaborationMessengerView />);
      case 'support-center': return <SupportKnowledgeCenterView />;
      case 'device-security': return guard('device-security', <DeviceSecurityView />);
      case 'activity-logs': return guard('activity-logs', <ActivityAuditStreamView />);
      case 'developer-portal': return guard('developer-portal', <DeveloperPortalView />);
      case 'marketplace-store': return guard('marketplace-store', <MarketplaceStoreView />);
      case 'whitelabel-settings': return guard('whitelabel-settings', <WhiteLabelSettingsView />);
      case 'companies':
      case 'tenants': return guard('companies', <CustomerManagementHub />);
      case 'roles-permissions': return guard('roles-permissions', <UserAccountsPanel initialSection="roles" />);
      case 'hizlibilisim': return guard('hizlibilisim', <CustomerManagementHub initialSection="portfolio" />);
      case 'admin': return guard('admin', <AdminPanelView />);
      case 'edonusum': return guard('edonusum', hizliSection === 'transfer' ? <InvoiceTransferWorkspace key={hizliNavigationKey} />
        : hizliSection === 'despatch-transfer' ? <DespatchTransferWorkspace key={hizliNavigationKey} /> : hizliSection && isElectronicDocumentSection(hizliSection)
        ? <ElectronicDocumentRegistryView key={hizliSection} section={hizliSection} />
        : <EDonusumView />);
      case 'edonusummerkezi': return guard('edonusummerkezi', <EDonusumMerkeziView />);
      case 'gelen-belgeler': return guard('gelen-belgeler', <IncomingDocumentsView />);
      case 'support': return <SupportView />;
      case 'form-designer': return guard('form-designer', (
        <FormDesignerView
          designId={formDesignerId}
          onBack={() => {
            setActiveView('ayarlar');
            setActiveRibbonTab('AYARLAR');
          }}
        />
      ));
      default: return <DashboardView />;
    }
  };

  // Hide header+ribbon+sidebar in form-designer for full-screen experience
  const isFormDesigner = activeView === 'form-designer' && canAccessModule('form-designer');

  return (
    <div className="app-container" style={{ display: 'flex', flexDirection: 'column' }}>
      {/* Platform Admin Impersonation Denetim Banner */}
      <ImpersonationBanner />

      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        {/* Sol Akıllı Menü */}
        {!isFormDesigner && <Sidebar canNavigate={canNavigate} />}

        {/* Ana Uygulama Gövdesi */}
        <div className="app-main">
          {/* Üst Başlık */}
          {!isFormDesigner && <Header />}

          {!isFormDesigner && <RibbonBar canNavigate={canNavigate} />}
          <FinancialNavigationNotice />
          {!isFormDesigner && <HizliConnectionReminder />}

          {/* Aktif Modül İçeriği */}
          <main style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            {renderActiveView()}
          </main>

          {/* Alt Durum Çubuğu */}
          {!isFormDesigner && activeView !== 'dashboard' && <StatusBar />}
        </div>
      </div>

      {/* Global Modallar & Arama */}
      <GlobalSearch />
      <PrintModal />

      {/* Hızlı Tahsilat / Ödeme Modalları (F8 & F9) */}
      <CollectionPaymentModal
        isOpen={isFastCollectionOpen}
        onClose={() => setIsFastCollectionOpen(false)}
        mode="COLLECTION"
      />
      <CollectionPaymentModal
        isOpen={isFastPaymentOpen}
        onClose={() => setIsFastPaymentOpen(false)}
        mode="PAYMENT"
      />

      {/* Toplu Excel / CSV İçe Aktarma Sihirbazı */}
      <ImportWizardModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        importType={importType}
      />

      {/* E-Fatura & GİB Karekod Önizleme Modalı */}
      <EInvoicePreviewModal
        isOpen={isEInvoiceModalOpen}
        onClose={() => setIsEInvoiceModalOpen(false)}
        invoiceId={selectedEInvoiceInvoiceId}
      />



      {/* Yeni Kayıt İlk Kurulum Sihirbazı (Onboarding Wizard) */}
      {showOnboardingWizard && (
        <SetupWizard onComplete={() => { setShowOnboardingWizard(false); setActiveView('hizmetler'); }} />
      )}
    </div>
  );
};

const AppContent: React.FC<{ initialAuthScreen?: 'LANDING' | 'LOGIN' | 'REGISTER' }> = ({ initialAuthScreen = 'LANDING' }) => {
  const { isAuthenticated, isLoading, getInitialView, activeTenant, trial, user, canAccessModule, can } = useAuth();
  const [authScreen, setAuthScreen] = useState<'LANDING' | 'LOGIN' | 'REGISTER' | 'VERIFY_EMAIL'>(initialAuthScreen);
  /**
   * 2026-12-01: Kayıt sonrası doğrulama ekranının ihtiyaç duyduğu bilgi.
   * Oturum AÇILMAZ — yalnız doğrulama kimliği ve e-posta taşınır. Şifre ve kod
   * burada TUTULMAZ.
   */
  const [pendingVerification, setPendingVerification] = useState<{ verificationId?: string; email: string; delivery?: string; deliveryMessage?: string } | null>(null);

  // `/dogrula` doğrudan açıldığında (e-postadaki bağlantı) sorgu parametresinden
  // doğrulama kimliğini al. Kimlik yoksa ekran "yeniden kod gönder" ile çalışır.
  useEffect(() => {
    if (typeof window === 'undefined' || window.location.pathname !== '/dogrula') return;
    const params = new URLSearchParams(window.location.search);
    const id = params.get('v') || undefined;
    const mail = params.get('e') || '';
    if (id || mail) {
      setPendingVerification({ verificationId: id, email: mail });
      setAuthScreen('VERIFY_EMAIL');
    }
  }, []);
  const pathname = typeof window === 'undefined' ? '/' : window.location.pathname.replace(/\/$/, '');
  const checkoutDocument = checkoutDocumentLinks.find(link => pathname === '/' + link.slug);
  if (checkoutDocument) return <PublicCheckoutDocumentPage slug={checkoutDocument.slug} />;
  const isPackageCheckout = pathname === '/paket-odeme' || pathname === '/odeme-sonucu';
  if (isPackageCheckout && isAuthenticated && !isLoading) {
    return pathname === '/paket-odeme' ? <PackageCheckoutPage /> : <PackageCheckoutResultPage />;
  }

  // Check if landing on public payment link (/pay/:token)
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/pay/')) {
    const token = window.location.pathname.replace('/pay/', '').trim();
    if (token) {
      return <PublicPaymentPage />;
    }
  }

  // Check if landing on public document share link (/share/:token)
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/share/')) {
    const token = window.location.pathname.replace('/share/', '').trim();
    if (token) {
      return <PublicDocumentSharePage token={token} />;
    }
  }

  // 2026-12-18: e-Mutabakat karşı taraf onay sayfası (/mutabakat/:token).
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/mutabakat/')) {
    const token = window.location.pathname.replace('/mutabakat/', '').trim();
    if (token) {
      return <PublicReconciliationPage token={token} />;
    }
  }

  if (typeof window !== 'undefined' && window.location.pathname === '/reset-password') {
    return <PasswordSetupPage />;
  }

  // Davet ve şifre belirleme bağlantıları ayrı sayfalardır.
  if (typeof window !== 'undefined' && window.location.pathname === '/accept-invite') {
    return <AcceptInvitePage />;
  }

  if (isLoading) {
    return (
      // 2026-09-13 (tasarım düzeltmesi): Açılış (yükleniyor) ekranı koyu bir
      // zeminde ve açık mavi metinle çiziliyordu; uygulama kabuğu açık temaya
      // geçtiği için bu ekran "başka bir program" gibi görünüyordu. Açık yüzey
      // token'larına ve normal başlık ağırlığına çevrildi.
      <div style={{ minHeight: '100vh', background: 'var(--bg-surface-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--info)', fontFamily: 'system-ui' }}>
        <div style={{ textAlign: 'center' }}>
          <BrandLogo width={280} style={{ marginBottom: 16 }} />
          <div style={{ color: 'var(--text-muted)', fontSize: 'var(--fs-base, 13px)' }}>Yükleniyor...</div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    if (authScreen === 'LOGIN' || (isPackageCheckout && authScreen === 'LANDING')) {
      return (
        <LoginPage
          onRegisterClick={() => setAuthScreen('REGISTER')}
          onLandingClick={() => isPackageCheckout ? window.location.assign('/') : setAuthScreen('LANDING')}
          onSuccessLogin={() => {}}
        />
      );
    }
    if (authScreen === 'REGISTER') {
      return (
        <RegisterPage
          onLoginClick={() => setAuthScreen('LOGIN')}
          onLandingClick={() => setAuthScreen('LANDING')}
          onSuccessRegister={() => {}}
          onNeedsEmailVerification={info => {
            setPendingVerification(info);
            setAuthScreen('VERIFY_EMAIL');
          }}
        />
      );
    }
    if (authScreen === 'VERIFY_EMAIL') {
      return (
        <EmailVerificationPage
          verificationId={pendingVerification?.verificationId}
          email={pendingVerification?.email}
          delivery={pendingVerification?.delivery}
          deliveryMessage={pendingVerification?.deliveryMessage}
          onVerified={() => {
            // Oturum `verifyEmailCode` içinde açıldı; burada yalnız ekranı bırak.
            setPendingVerification(null);
            setAuthScreen('LOGIN');
          }}
          onLoginClick={() => setAuthScreen('LOGIN')}
          onBackToRegister={() => setAuthScreen('REGISTER')}
        />
      );
    }
    return (
      <LandingPage
        onLoginClick={() => setAuthScreen('LOGIN')}
        onRegisterClick={() => setAuthScreen('REGISTER')}
      />
    );
  }

  const initialView = getInitialView();
  const scope = workspaceKey(user?.id, activeTenant?.id);
  const rememberLocation = !!scope && !trial?.decisionRequired && !trial?.packageSelectionRequired;
  const saved = rememberLocation ? readWorkspaceLocation(scope) : undefined;
  const links = getHizliBilisimLinks(canAccessModule, user?.serviceModuleIds);
  const savedSection = links.find(link => link.id === saved?.hizliSection)?.id;
  const savedView = APP_VIEWS.find(view => view === saved?.view && canAccessModule(view) &&
    (!saved.hizliSection || (savedSection && hizliSectionView(savedSection) === view)));
  const resumeTransfer = rememberLocation && !saved && links.some(link => link.id === 'transfer') &&
    !!readInvoiceTransferDraft(invoiceTransferDraftKey(user?.id, activeTenant?.id));
  const canCreate = (resource: string) => user?.role === 'SUPER_ADMIN' ||
    user?.permissionCodes?.some(code => code === '*' || code === `${resource}.*` || code === `${resource}.create`);
  const draftExists = (name: string) => !!readWorkspaceValue(`${scope}.draft.${name}`);
  let initialForm: WorkspaceForm | undefined;
  if (saved?.form === 'invoice' && (savedView === 'satis' || savedView === 'alis') && canCreate('invoices') &&
      draftExists(`invoice-${savedView === 'alis' ? 'PURCHASE' : 'SALES'}--`)) initialForm = 'invoice';
  if (saved?.form === 'quote' && savedView === 'teklif' && canCreate('quotes') && draftExists('quote-SALES_QUOTE-offer-')) initialForm = 'quote';
  if (saved?.form === 'waybill' && savedView === 'irsaliye' && canCreate('waybills')) {
    const type = readWorkspaceValue(`${scope}.preference.waybill-type`) === 'PURCHASE_DESPATCH' ? 'PURCHASE_DESPATCH' : 'SALES_DESPATCH';
    if (draftExists(`waybill-${type}`)) initialForm = 'waybill';
  }
  if (savedView && (saved?.form === 'payment' || saved?.form === 'collection') && canAccessModule('kasa') &&
      canCreateNavigationAction('COLLECTIONS', can('add', 'COLLECTIONS'), user?.permissionCodes) &&
      draftExists(`quick-finance-${saved.form.toUpperCase()}--`)) initialForm = saved.form;
  return (
    <AppProvider key={scope} initialView={resumeTransfer ? 'edonusum' : savedView ?? initialView}
      initialHizliSection={resumeTransfer ? 'transfer' : savedView ? savedSection : undefined} initialForm={initialForm} rememberLocation={rememberLocation}>
      <MainLayout key={activeTenant?.id} />
    </AppProvider>
  );
};

export function App({ initialAuthScreen = 'LANDING' }: { initialAuthScreen?: 'LANDING' | 'LOGIN' | 'REGISTER' }) {
  return (
    <ToastProvider>
      <AuthProvider>
        <AppContent initialAuthScreen={initialAuthScreen} />
      </AuthProvider>
    </ToastProvider>
  );
}

export default App;
