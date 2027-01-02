import 'dotenv/config'; // .env dosyasını yükle — import hoisting'den önce çalışması için side-effect import
import './config/productionGuard';
import { storage } from './db/storage';
import { backfillCentralWarehouses } from './services/defaultWarehouse';
import path from 'node:path';

import express from 'express';
import cors from 'cors';
import { authRouter } from './routes/auth';
import { dashboardRouter } from './routes/dashboard';
import { customersRouter } from './routes/customers';
import { whatsappRawBody, whatsappWebhookRouter } from './routes/whatsapp';
import { productsRouter } from './routes/products';
import { invoicesRouter } from './routes/invoices';
import { cashRouter } from './routes/cash';
import { banksRouter } from './routes/banks';
import { checksRouter } from './routes/checks';
import { employeesRouter } from './routes/employees';
import { reportsRouter } from './routes/reports';
import { managementReportsRouter } from './routes/managementReports';
import { expenseReportsRouter } from './routes/expenseReports';
import { aiRouter } from './routes/ai';
import { settingsRouter } from './routes/settings';
import { syncRouter } from './routes/sync';
import quotesRouter from './routes/quotes';
import waybillsRouter from './routes/waybills';
import expensesRouter from './routes/expenses';
import { userAccountsRouter, accountPasswordResetRouter } from './routes/userAccounts';
import { debtTrackingRouter } from './routes/debtTracking';
import { dueAlertsRouter } from './routes/dueAlerts';
import { transferJobsRouter } from './routes/transferJobs';
import { financialOperationStatusRouter } from './routes/financialOperationStatus';
import { startTransferWorker } from './services/transferQueueWorker';
import { startEmailOutboxWorker } from './services/emailOutboxService';
import { startRecurrenceWorker } from './services/recurrenceService';
import { startDueReminderWorker } from './services/dueReminderService';
import { auditBusinessRequests } from './middleware/auditBusinessRequests';
import { platformNoticesRouter } from './routes/platformNotices';
import { companyCardsRouter } from './routes/companyCards';
import usersRouter from './routes/users';
import efaturaRouter from './routes/efatura';
import importRouter from './routes/import';
import { transferRouter } from './routes/transfer';
import { searchRouter } from './routes/search';
import { costCentersRouter } from './routes/cost-centers';
import { formDesignsRouter } from './routes/form-designs';
import invoiceDesignsRouter from './routes/invoice-designs';
import reportDesignsRouter from './routes/report-designs';
import { tenantsRouter } from './routes/tenants';
import { eServicesRouter } from './routes/e-services';
import { companiesRouter } from './routes/companies';
import { adminUsersRouter } from './routes/admin-users';
import { servicesRouter } from './routes/services';
import { hizliBilisimRouter } from './routes/hizli-bilisim';
import { hizliDefterRouter } from './routes/hizli-defter';
import { documentTemplatesRouter } from './routes/document-templates';
import { hizliBayiRouter } from './routes/hizli-bayi';
import { supportRouter } from './routes/support';
import { rolesRouter } from './routes/roles';
import { permissionsRouter } from './routes/permissions';
import { invitationsRouter } from './routes/invitations';
import { impersonationRouter } from './routes/admin-impersonation';
import { v1CustomersRouter } from './routes/v1/customers';
import { v1ProductsRouter } from './routes/v1/products';
import { v1RecipesRouter } from './routes/v1/recipes';
import { v1ProductionOrdersRouter } from './routes/v1/productionOrders';
import { v1ReconciliationRouter, v1ReconciliationPublicRouter } from './routes/v1/reconciliation';
import { exchangeRatesRouter } from './routes/exchangeRates';
import { v1ProductCategoriesRouter, v1ProductGroupsRouter, v1ProductBrandsRouter } from './routes/v1/productTaxonomy';
import { v1PriceListsRouter } from './routes/v1/priceLists';
import { v1VariantOptionsRouter } from './routes/v1/variantOptions';
import { v1ProductImagesRouter } from './routes/v1/productImages';
import { v1UserScopesRouter } from './routes/v1/userScopes';
import { v1InvoiceSeriesRouter } from './routes/v1/invoiceSeries';
import { v1DraftPdfsRouter } from './routes/v1/draftPdfs';
import { v1StockCountsRouter } from './routes/v1/stockCounts';
import { v1CashRouter } from './routes/v1/cash';
import { v1BanksRouter } from './routes/v1/banks';
import { v1CollectionsRouter } from './routes/v1/collections';
import { v1FinancialTransactionsRouter } from './routes/v1/financial-transactions';
import { v1ReportsRouter } from './routes/v1/reports';
import { v1ReportDetailRouter } from './routes/v1/report-detail';
import { v1InvoicesRouter } from './routes/v1/invoices';
import { v1QuotesRouter } from './routes/v1/quotes';
import { v1OrdersRouter } from './routes/v1/orders';
import { v1WaybillsRouter } from './routes/v1/waybills';
import { v1EDocumentsRouter } from './routes/v1/e-documents';
import { v1TaxpayersRouter } from './routes/v1/taxpayers';
import { v1EinvoiceSettingsRouter } from './routes/v1/e-invoice-settings';
import { eDonusumRouter } from './routes/e-donusum';
import { trialDecisionGate } from './middleware/trialGate';
import { v1IntegrationsRouter } from './routes/v1/integrations';
import { hizliIntegrationsRouter } from './routes/v1/hizli-integrations';
import { plansRouter } from './routes/v1/plans';
import { subscriptionsRouter } from './routes/v1/subscriptions';
import { creditsRouter } from './routes/v1/credits';
import { kontorRouter } from './routes/v1/kontor';
import { paymentsRouter } from './routes/v1/payments';
import { usageRouter } from './routes/v1/usage';
import { dealersRouter } from './routes/v1/dealers';
import { adminSaasRouter } from './routes/v1/admin-saas';
import { v1CheckoutRouter } from './routes/v1/checkout';
import { packageCheckoutRouter } from './routes/v1/package-checkout';
import { fiscalDevicesRouter } from './routes/v1/fiscal-devices';
import v1MobileRouter from './routes/v1/mobile';
import v1FieldCollectionsRouter from './routes/v1/field-collections';
import v1VisitsRouter from './routes/v1/visits';
import v1PosRouter from './routes/v1/pos';
import v1BankMatchingRouter from './routes/v1/bank-matching';
import v1PaymentLinksRouter from './routes/v1/payment-links';
import v1AdvancedReportsRouter from './routes/v1/advanced-reports';
import v1AiRouter from './routes/v1/ai';
import v1AiInsightsRouter from './routes/v1/ai-insights';
import v1DocumentAiRouter from './routes/v1/document-ai';
import v1AccountantRouter from './routes/v1/accountant';
import v1AutomationsRouter from './routes/v1/automations';
import v1ClientRouter from './routes/v1/client';
import v1DocumentsRouter from './routes/v1/documents';
import v1TasksRouter from './routes/v1/tasks';
import v1ApprovalsRouter from './routes/v1/approvals';
import v1MessagesRouter from './routes/v1/messages';
import v1SupportFaz8Router from './routes/v1/support-faz8';
import v1OnboardingRouter from './routes/v1/onboarding';
import v1DevicesRouter from './routes/v1/devices';
import v1ActivityLogsRouter from './routes/v1/activity-logs';
import v1PlatformAdminRouter from './routes/v1/platform-admin';
import v1DealerRouter from './routes/v1/dealer';
import v1DeveloperRouter from './routes/v1/developer';
import v1ExternalApiRouter from './routes/v1/externalApi';
import v1PublicCustomerScreenRouter from './routes/v1/publicCustomerScreen';
import v1MarketplaceRouter from './routes/v1/marketplace';
import v1BillingRouter from './routes/v1/billing';
import v1WhiteLabelRouter from './routes/v1/whitelabel';
import v1PromotionsRouter from './routes/v1/promotions';
import { monitoringRouter } from './routes/v1/monitoring';
// 2026-12-16: Muhasebe çekirdeği (hesap planı, yansıtma, mizan/yevmiye/kebir, kur farkı).
import { v1AccountingRouter } from './routes/v1/accounting';
import { v1LettersOfGuaranteeRouter } from './routes/v1/lettersOfGuarantee';
import { v1InstallmentsRouter } from './routes/v1/installments';
import { v1PaymentOrderSlipsRouter } from './routes/v1/paymentOrderSlips';
import { MonitoringService, sanitizeRequestUrl } from './services/monitoringService';
import { HizliConnectService } from './services/hizliConnectService';
import { ElectronicDocumentQueue } from './services/electronicDocumentQueue';
// Canlı QA Test Ekranı (FAZ 25 doğrulama paneli — yalnız SUPER_ADMIN/ADMIN)
import { testScreenRouter } from './routes/test-screen';
// FAZ 25.1: DEFAULT DENY security gate — tüm router mount'larından ÖNCE bağlanır
import { defaultDeny } from './middleware/securityGate';
// FAZ 25.4: Production security layer — security headers + CORS allowlist
// (rate limit router içinde yalnızca public webhook uçlarına uygulanır —
//  mount öneki yerine route seviyesinde, kimlikli uçlar etkilenmesin diye)
import { securityHeaders, buildCorsOptions } from './middleware/productionSecurity';
// FAZ 27: Environment management & fail-closed security validation
import { validateEnvironmentConfig, getEnvironment, getDatabasePath, getDataDirectory, isProduction } from './config/environment';

// FAZ 27: Ortam konfigürasyonu güvenlik doğrulaması
const envValidation = validateEnvironmentConfig();
if (!envValidation.isValid && isProduction()) {
  console.error('❌ [FATAL CONFIG] Production environment validation failed:');
  for (const err of envValidation.errors) {
    console.error('   - ' + err);
  }
  process.exit(1);
}
if (envValidation.warnings.length > 0) {
  for (const warn of envValidation.warnings) {
    console.warn('⚠️  [CONFIG WARN] ' + warn);
  }
}

const app = express();
const PORT = process.env.PORT || 4000;

// 2026-09-12 (XFF bypass düzeltmesi): Rate limiter'ın doğru istemci IP'sini
// görebilmesi için proxy güveni AÇIKÇA ve env ile yapılandırılır. Express
// varsayılanı `trust proxy = false`'tur: bu durumda `req.ip` gerçek socket
// adresidir ve istemcinin uydurduğu `X-Forwarded-For` başlığı YOK SAYILIR
// (güvenli varsayılan). Ters proxy arkasında dağıtımda TRUST_PROXY ayarlanmalı:
//   TRUST_PROXY=true      → tüm proxy'ler güvenilir (yalnızca tümü sizinse)
//   TRUST_PROXY=1         → 1 atlama (ör. tek nginx/cloudflare tüneli)
//   TRUST_PROXY=loopback  → yalnızca loopback proxy (ör. aynı makinede nginx)
// Tanımsızsa hiçbir şey yapılmaz = mevcut/güvenli davranış korunur.
const trustProxyRaw = (process.env.TRUST_PROXY || '').trim();
if (trustProxyRaw) {
  if (trustProxyRaw === 'true') {
    app.set('trust proxy', true);
  } else if (/^\d+$/.test(trustProxyRaw)) {
    app.set('trust proxy', Number.parseInt(trustProxyRaw, 10));
  } else {
    app.set('trust proxy', trustProxyRaw);
  }
}

// FAZ 25.4 #1: Temel güvenlik başlıkları (nosniff, frame-deny, referrer-policy; HSTS/CSP env ile)
app.use(securityHeaders);

// FAZ 25.4 #2: CORS — CORS_ALLOW_ORIGINS env tanımlıysa allowlist devrede;
// tanımsızsa mevcut geliştirme davranışı KORUNUR (çalışan akışı bozmamak için).
app.use(cors(buildCorsOptions() as cors.CorsOptions));

app.use('/api/webhooks/whatsapp', whatsappRawBody);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// FAZ 25.1: Security Gate — allowlist dışındaki HER /api/* isteği requireAuth'tan geçer.
// Not: Tüm router mount'larından ÖNCE gelmelidir (bypass önleme — FAZ 25 planı §25.2).
// 2026-12-31 (E9): Dış API anahtarı uçları JWT kapısından ÖNCE — kendi zorlaması var.
app.use('/api/v1/external', v1ExternalApiRouter);
// 2026-12-31 (E7): Paylaşılan müşteri ekranı — imzalı token zorunlu, JWT kapısından önce.
app.use('/api/v1/public/customer-screen', v1PublicCustomerScreenRouter);
app.use('/api', defaultDeny);
app.use('/api', auditBusinessRequests);

// 2026-10-15: Deneme Kararı Kapısı — deneme süresi dolmuş ve e-Dönüşüm kararı
// verilmemiş firmaların VERİ uçları kapalıdır (kullanıcı kararı: "seçim
// zorunlu"). `defaultDeny`'den SONRA gelir: `req.tenantId` yetkili JWT'den
// çözülmüş olur; başlık (x-tenant-id) yetki kaynağı DEĞİLDİR.
app.use('/api', trialDecisionGate);

// FAZ 28: Request logger & API metrik kaydı
app.use((req, res, next) => {
  const start = Date.now();
  // 2027-01-02: log/metric URL'i sorgusuz ve imzalı-belirteçsiz saklanır
  // (customer-screen/public-share/payment-links/reconciliation-public token'ları).
  const logUrl = sanitizeRequestUrl(req.path === '/api/webhooks/whatsapp' ? req.path : req.originalUrl);
  res.on('finish', () => {
    const duration = Date.now() - start;
    MonitoringService.recordRequest(req.method, logUrl, res.statusCode, duration, (req as any).user?.companyId);
  });
  next();
});

// API Routes
app.use('/api/webhooks/whatsapp', whatsappWebhookRouter);
app.use('/api/auth', authRouter);
app.use('/api/search', searchRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/customers', customersRouter);
app.use('/api/products', productsRouter);
app.use('/api/invoices', invoicesRouter);
app.use('/api/quotes', quotesRouter);
app.use('/api/waybills', waybillsRouter);
app.use('/api/expenses', expensesRouter);
app.use('/api/user-accounts', userAccountsRouter);
app.use('/api/account-password-reset', accountPasswordResetRouter);
app.use('/api/debt-tracking', debtTrackingRouter);
app.use('/api/due-alerts', dueAlertsRouter);
app.use('/api/transfer-jobs', transferJobsRouter);
app.use('/api/financial-operation-status', financialOperationStatusRouter);
app.use('/api/platform-notices', platformNoticesRouter);
app.use('/api/company-cards', companyCardsRouter);
app.use('/api/users', usersRouter);
app.use('/api/efatura', efaturaRouter);
app.use('/api/import', importRouter);
// 2026-12-06: Veri aktarımı — fatura önizleme/uygulama (mevcut mali yol üzerinden).
app.use('/api/transfer', transferRouter);
app.use('/api/cash', cashRouter);
app.use('/api/banks', banksRouter);
app.use('/api/checks', checksRouter);
app.use('/api/employees', employeesRouter);
app.use('/api/form-designs', formDesignsRouter);
app.use('/api/invoice-designs', invoiceDesignsRouter);
app.use('/api/report-designs', reportDesignsRouter);
app.use('/api/document-templates', documentTemplatesRouter);
app.use('/api/reports', managementReportsRouter);
app.use('/api/reports', expenseReportsRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/ai', aiRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/sync', syncRouter);
app.use('/api/cost-centers', costCentersRouter);
app.use('/api/tenants', tenantsRouter);
app.use('/api/e-services', eServicesRouter);
app.use('/api/admin/companies', companiesRouter);
app.use('/api/companies', companiesRouter);
app.use('/api/admin/users', adminUsersRouter);
app.use('/api/admin/services', servicesRouter);
app.use('/api/admin/hizli-bilisim', hizliBilisimRouter);
app.use('/api/edefter', hizliDefterRouter);
app.use('/api/hizli-bayi', hizliBayiRouter);
app.use('/api/support', supportRouter);
app.use('/api/roles', rolesRouter);
app.use('/api/permissions', permissionsRouter);
app.use('/api/invitations', invitationsRouter);
app.use('/api/admin', impersonationRouter);

// ──────────────────────────────────────────────────────────
// FAZ 2: V1 REST API ROTARI
// ──────────────────────────────────────────────────────────
app.use('/api/v1/customers', v1CustomersRouter);
app.use('/api/v1/products', v1ProductsRouter);
// 2026-12-17: Reçete / ürün ağacı (BOM) — Logo Cloud "Hızlı Üretim" uyarlaması.
app.use('/api/v1/recipes', v1RecipesRouter);
app.use('/api/v1/production-orders', v1ProductionOrdersRouter);
// 2026-12-17: Cari mutabakat beyanı / e-Mutabakat (Logo Cloud uyarlaması).
app.use('/api/v1/reconciliation', v1ReconciliationRouter);
app.use('/api/v1/reconciliation-public', v1ReconciliationPublicRouter);
// 2026-12-19: Günlük TCMB döviz kuru (dövizli stok fiyatının TL'ye çevrilmesi).
app.use('/api/exchange-rates', exchangeRatesRouter);
// 2026-12-16: Ürün sınıflandırma CRUD (Logo Cloud uyarlaması — kategori/grup).
app.use('/api/v1/product-categories', v1ProductCategoriesRouter);
app.use('/api/v1/product-groups', v1ProductGroupsRouter);
// 2026-12-20: Marka listesi (ürünlerin brand alanından türetilmiş) + toplu yeniden adlandırma.
app.use('/api/v1/product-brands', v1ProductBrandsRouter);
app.use('/api/v1/price-lists', v1PriceListsRouter);
app.use('/api/v1/variant-options', v1VariantOptionsRouter);
app.use('/api/v1/product-images', v1ProductImagesRouter);
app.use('/api/v1/user-scopes', v1UserScopesRouter);
app.use('/api/v1/invoice-series', v1InvoiceSeriesRouter);
app.use('/api/v1/draft-pdfs', v1DraftPdfsRouter);
app.use('/api/v1/invoices', v1InvoicesRouter);
app.use('/api/v1/quotes', v1QuotesRouter);
app.use('/api/v1/orders', v1OrdersRouter);
app.use('/api/v1/waybills', v1WaybillsRouter);
app.use('/api/v1/e-documents', v1EDocumentsRouter);
app.use('/api/v1/taxpayers', v1TaxpayersRouter);
app.use('/api/v1/e-invoice', v1EinvoiceSettingsRouter);
// 2026-10-15: Deneme sonu e-Dönüşüm tercih ucu. Deneme kapısı KİLİTLİYKEN de
// erişilebilir olmalıdır (kullanıcı kararı buradan verir).
app.use('/api/v1/e-donusum', eDonusumRouter);
app.use('/api/v1/integrations', v1IntegrationsRouter);
app.use('/api/admin/integrations/hizli-bilisim', hizliIntegrationsRouter);
app.use('/api/v1/plans', plansRouter);
app.use('/api/v1/subscriptions', subscriptionsRouter);
app.use('/api/v1/credits', creditsRouter);
// 2026-12-04: Kontör bakiye/hareket takibi (üç bakiye ayrı; sağlayıcı yalnız yetkili).
app.use('/api/v1/kontor', kontorRouter);
app.use('/api/v1/payments', paymentsRouter);
app.use('/api/v1/usage', usageRouter);
app.use('/api/v1/dealers', dealersRouter);
app.use('/api/v1/admin/saas', adminSaasRouter);
app.use('/api/v1/checkout', v1CheckoutRouter);
app.use('/api/v1/package-checkout', packageCheckoutRouter);
app.use('/api/v1/cash', v1CashRouter);
app.use('/api/v1/banks', v1BanksRouter);
app.use('/api/v1/collections', v1CollectionsRouter);
app.use('/api/v1/financial-transactions', v1FinancialTransactionsRouter);
app.use('/api/v1/reports', v1ReportsRouter);
// 2026-10-17: Kapsamlı filtre sözleşmesi + cari/stok(varyant)/kasa-banka detay
// raporları (`/api/v1/reports/detail/*`, `/api/v1/reports/filter-options`).
// Salt-okunur; sahiplik `security/tenantOwnership.ts`'ten okunur. Aynı yol
// tabanına ikinci mount güvenlidir: `v1ReportsRouter`'ın catch-all'ı yoktur,
// eşleşmeyen istek bu router'a düşer.
app.use('/api/v1/reports', v1ReportDetailRouter);
// 2026-12-16: Muhasebe çekirdeği — menuAllowsPath 'accounting' zaten 'muhasebe' menüsünde.
app.use('/api/v1/accounting', v1AccountingRouter);
// 2026-12-16: Teminat mektupları (alınan/verilen) — Logo Cloud uyarlaması.
app.use('/api/v1/letters-of-guarantee', v1LettersOfGuaranteeRouter);
// 2026-12-16: Ödeme/tahsilat taksit planları — Logo Cloud uyarlaması.
app.use('/api/v1/installments', v1InstallmentsRouter);
// 2026-12-17: Ödeme emri fişi / ödeme planı — Logo Cloud uyarlaması.
app.use('/api/v1/payment-order-slips', v1PaymentOrderSlipsRouter);
// 2026-12-21: Sayım fişleri + sayım farkı fişi (Logo Cloud uyarlaması).
// Router index.ts'e import edilmişti ama MOUNT EDİLMEMİŞTİ → Stok → "Sayım Farkı"
// sekmesi ve sayım raporu canlıda 404 dönüyordu. Test kendi app'ine mount ettiği
// için yakalanmamıştı; gerçek sunucuda bu satır zorunlu.
app.use('/api/v1/stock-counts', v1StockCountsRouter);

// FAZ 6: Mobil + Saha + POS + Banka Mutabakat + QR + Raporlama
app.use('/api/v1/mobile', v1MobileRouter);
app.use('/api/v1/field-collections', v1FieldCollectionsRouter);
app.use('/api/v1/visits', v1VisitsRouter);
app.use('/api/v1/pos', v1PosRouter);
app.use('/api/v1/fiscal-devices', fiscalDevicesRouter);
app.use('/api/v1/bank-matching', v1BankMatchingRouter);
app.use('/api/v1/payment-links', v1PaymentLinksRouter);
app.use('/api/v1/reports/advanced', v1AdvancedReportsRouter);

// FAZ 7: AI Muhasebe + OCR + Akıllı Finans + Otomasyon + Mali Müşavir Platformu
app.use('/api/v1/ai', v1AiRouter);
app.use('/api/v1/ai-insights', v1AiInsightsRouter);
app.use('/api/v1/document-ai', v1DocumentAiRouter);
app.use('/api/v1/accountant', v1AccountantRouter);
app.use('/api/v1/automations', v1AutomationsRouter);

// FAZ 8: Müşteri Portalı + Belge Merkezi + Görev & Onay + İletişim + Güvenlik
app.use('/api/v1/client', v1ClientRouter);
app.use('/api/v1/documents', v1DocumentsRouter);
app.use('/api/v1/tasks', v1TasksRouter);
app.use('/api/v1/approvals', v1ApprovalsRouter);
app.use('/api/v1/messages', v1MessagesRouter);
app.use('/api/v1/support-faz8', v1SupportFaz8Router);
app.use('/api/v1/onboarding', v1OnboardingRouter);
app.use('/api/v1/devices', v1DevicesRouter);
app.use('/api/v1/activity-logs', v1ActivityLogsRouter);

// FAZ 9: SaaS Platform + Bayi + Marketplace + API Platformu + White-Label
app.use('/api/v1/platform-admin', v1PlatformAdminRouter);
app.use('/api/v1/dealer', v1DealerRouter);
app.use('/api/v1/developer', v1DeveloperRouter);
app.use('/api/v1/marketplace', v1MarketplaceRouter);
app.use('/api/v1/billing', v1BillingRouter);
app.use('/api/v1/whitelabel', v1WhiteLabelRouter);
app.use('/api/v1/promotions', v1PromotionsRouter);

// FAZ 28: Monitoring & Observability API
app.use('/api/v1/monitoring', monitoringRouter);

// Geriye dönük uyumluluk alias'ları
app.use('/api/v1/categories', (req, res, next) => { req.url = '/categories'; v1ProductsRouter(req, res, next); });
app.use('/api/v1/units', (req, res, next) => { req.url = '/units'; v1ProductsRouter(req, res, next); });
app.use('/api/v1/warehouses', (req, res, next) => {
  req.url = '/warehouses' + (req.url === '/' ? '' : req.url);
  v1ProductsRouter(req, res, next);
});



// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'healthy',
    system: 'İŞBEY Ön Muhasebe & ERP',
    version: '2.0.0',
    capabilities: ['ledger-native-fiscal-try-v1', 'central-warehouse-v1', 'customer-transfer-currency-v1'],
    timestamp: new Date().toISOString(),
  });
});

// Canlı QA Test Ekranı (docs/20 zincirinin tarayıcı karşılığı)
app.use('/api/test-screen', testScreenRouter);

// 2026-10-12: Ürün görselleri (`data/uploads/...`). Salt-okunur statik servis;
// yükleme/silme YALNIZCA `/api/v1/product-images` uçlarından (auth + izinli).
// `dotfiles: 'deny'` ile gizli dosyalar servis edilmez; tenant klasörü dışına
// çıkış express.static içinde engellenir.
app.use('/uploads', express.static(path.join(getDataDirectory(), 'uploads'), {
  index: false,
  maxAge: '7d',
  dotfiles: 'deny',
}));

// Global Error Handler
// API misses stay JSON; SPA fallback must never turn them into successful HTML.
app.use('/api', (_req, res) => res.status(404).json({ success: false, message: 'API endpoint bulunamadı.' }));
if (isProduction() || process.env.SERVE_STATIC === 'true') {
  // 2026-12-01: Test/E2E ortamında derlenmiş arayüz başka bir dizinde
  // olabilir (Windows bind mount'ta `dist` silinemiyor → build `/tmp`'ye
  // alınıyor). `ISBEY_DIST_DIR` YALNIZ testte okunur; üretimde yok sayılır.
  const distPath = (process.env.NODE_ENV === 'test' && process.env.ISBEY_DIST_DIR)
    ? path.resolve(process.env.ISBEY_DIST_DIR)
    : path.resolve('dist');
  app.use(express.static(distPath, { index: false, maxAge: 0 }));
  app.get('/{*path}', (req, res, next) => {
    if (path.extname(req.path)) return next();
    res.setHeader('Cache-Control', 'no-store');
    // Only the public home page is indexable; account/payment/share routes
    // retain their SPA behavior without entering search results.
    if (req.path !== '/') res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('[SERVER ERROR]', err);
  MonitoringService.recordError('EXPRESS_GLOBAL_HANDLER', err, {
    method: req.method,
    url: sanitizeRequestUrl(req.originalUrl),
    tenantId: (req as any).user?.companyId,
    ip: req.ip,
  });
  res.status(err.status || 500).json({
    success: false,
    message: isProduction() && (!err.status || err.status >= 500)
      ? 'Sunucu tarafında beklenmeyen bir hata oluştu.'
      : err.message || 'Sunucu tarafında beklenmeyen bir hata oluştu.',
    errorId: `ERR-${Date.now()}`,
  });
});

const startListening = () => app.listen(Number(PORT), process.env.HOST || '127.0.0.1', () => {
  startTransferWorker();
  if (getEnvironment() !== 'test') startEmailOutboxWorker();
  console.warn(`====================================================`);
  console.warn(`🚀 İŞBEY API Sunucusu http://localhost:${PORT} üzerinde aktif!`);
  console.warn(`🌍 Ortam: ${getEnvironment().toUpperCase()} | DB: ${getDatabasePath()}`);
  console.warn(`💼 Ön Muhasebe & İşletme Yönetim Motoru Hazır.`);
  console.warn(`====================================================`);

  // ──────────────────────────────────────────────────────────
  // Hızlı Teknoloji e-Connect: Otomatik kimlik doğrulama
  // Sunucu başladıktan 3 saniye sonra çalışır (env yüklenmesi için bekler)
  // ──────────────────────────────────────────────────────────
  const integrationJobsEnabled = getEnvironment() !== 'test' && process.env.INTEGRATION_JOBS_ENABLED !== 'false';
  if (integrationJobsEnabled) setTimeout(async () => {
    try {
      await HizliConnectService.autoInitialize();
    } catch (e) {
      console.warn('[HIZLI_CONNECT] Startup init hatası (uygulama çalışmaya devam ediyor):', e);
    }
  }, 3000);

  // ──────────────────────────────────────────────────────────
  // 2026-09-12: Elektronik belge kuyruğu işleyicisi.
  // Önceden `ElectronicDocumentQueue.processQueue()` HİÇBİR YERDEN ÇAĞRILMIYORDU:
  // `queueInvoice` yalnızca tek belgeyi işliyor, ilk denemesi başarısız olan belge
  // (veya entegratör yapılandırması sonradan düzeltilen belge) sonsuza kadar
  // QUEUED kalıyordu — ne yeniden deneniyor ne de rezerve kontör iade ediliyordu.
  // Bu tur, biriken belgeleri gerçek gönderim/retry akışına sokar.
  // Test ortamında (NODE_ENV=test) ÇALIŞMAZ: suitlerin ürettiği fixture belgeler
  // arka planda entegratöre gitmemelidir. Ayrıca reentrancy koruması vardır
  // (isProcessing) → iç içe tur başlamaz.
  const E_DOC_QUEUE_INTERVAL_MS = 60 * 1000; // 1 dakika
  if (integrationJobsEnabled) {
    setInterval(async () => {
      try {
        await ElectronicDocumentQueue.processQueue();
      } catch (e) {
        console.warn('[E-DOC QUEUE] Periyodik işleme hatası:', e);
      }
    }, E_DOC_QUEUE_INTERVAL_MS);
  }

  // 2026-12-30: Otomatik fatura aktarımı — anahtarı açık firmalar için 15 dk'da bir
  // eşitler + hazır belgeleri içe aktarır, sonucu bildirime yazar (autoTransferService).
  if (integrationJobsEnabled) {
    setInterval(async () => {
      try {
        const { runAutoTransferAll } = await import('./services/autoTransferService');
        await runAutoTransferAll();
      } catch (error) {
        console.warn('[AUTO-TRANSFER] Periyodik koşu hatası:', error instanceof Error ? error.message : error);
      }
    }, 15 * 60 * 1000);
  }

  // 2026-12-31: Tekrarlayan gider/maaş + vade hatırlatma görevleri.
  if (integrationJobsEnabled) {
    startRecurrenceWorker();
    startDueReminderWorker();
  }

  // Her 23 saatte bir token yenile (token 24 saat geçerli)
  const TOKEN_REFRESH_INTERVAL_MS = 23 * 60 * 60 * 1000; // 23 saat
  if (integrationJobsEnabled) setInterval(async () => {
    try {
      console.warn('[HIZLI_CONNECT] ⏰ Periyodik token yenileme başlatıldı...');
      await HizliConnectService.refreshToken();
    } catch (e) {
      console.warn('[HIZLI_CONNECT] Periyodik token yenileme hatası:', e);
    }
  }, TOKEN_REFRESH_INTERVAL_MS);
});

// Apply existing-company backfill atomically before accepting requests.
storage.runTransaction(draft => backfillCentralWarehouses(draft,getDatabasePath())).then(startListening).catch(error => {
  console.error('[WAREHOUSE_DEFAULT] Varsayılan depo hazırlığı başarısız:', error);
  process.exitCode = 1;
});
