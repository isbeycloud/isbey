import type { AuthenticationResponse, TwoFactorChallenge } from '../types/twoFactorAuth';
import type { GarantiReadiness, PackageCheckoutPreview, PackageCheckoutResult } from '../types/packageCheckout';
import type { ManagementReportsResponse, ManagementReportFilters } from '../types/managementReports';
import type { ExpenseReportsResponse, ExpenseReportFilters } from '../types/expenseReports';
import type { UserAccountsResponse, UserAccountMeResponse, UserAccountProfile, UserAccountProfileInput, UserAccountPasswordInput, UserAccountPasswordEmailInput, UserAccountMail } from '../types/userAccounts';
import type { DebtTrackingResponse, DebtTrackingInput, DebtTrackingRow, DebtFollowup } from '../types/debtTracking';
import type { DueAlert, DueAlertFilters, DueAlertResponse } from '../types/dueAlerts';
import type { TransferJob, TransferJobInput } from '../types/transferJob';
import type { CustomerVoucherInput } from '../types/customerVoucher';
import type { MigrationInput, MigrationKind, MigrationPreview } from '../types/programMigration';
import type { CurrentTransaction } from '../types';
import {
  financialSession, forgetInterruptedFinancialWrite, holdFinancialNavigation, rememberInterruptedFinancialWrite,
  type FinancialAction, type FinancialWriteKind, type InterruptedFinancialWrite,
} from '../utils/financialNavigation';
import type { AuditStreamEntry } from '../types/auditStream';
import type { NotificationInbox, PlatformNoticeInput } from '../types/platformNotices';
import type { SupportDeskTicket, SupportStatus } from '../types/supportDesk';
import type { CompanyCard, CompanyCardEntry, CompanyCardInput, CompanyCardEntryInput } from '../types/companyCards';
import type { FiscalDeviceProfile, FiscalDeviceInput, FiscalAdapterManifest, FiscalDeviceReadiness } from '../types/fiscalDevices';
import type { PosPaymentAccount, RetailPaymentAccount, RetailPaymentAccounts } from '../types/posPaymentAccounts';
import type { KontorOzet, KontorSaglayiciSayaclari, KontorHareketSatiri, KontorUzlastirmaRaporu } from '../types/kontor';
import type {
  User,
  Customer,
  Product,
  Warehouse,
  PriceList,
  VariantOption,
  VariantOptionValue,
  UserVisibilityScope,
  InvoiceSeries,
  InvoiceDirection,
  InvoiceFormOptions,
  InvoicePreferenceSelection,
  Invoice,
  Quote,
  Order,
  Waybill,
  Expense,
  ExpenseCategory,
  ExpenseAssignmentOption,
  CostCenter,
  CashRegister,
  CashTransaction,
  BankAccount,
  BankTransaction,
  CheckNote,
  Employee,
  Company,
  AuditLog,
  Tenant,
  ExternalCustomer,
  IntegrationSyncLog,
  HizliBilisimSettings,
  CompanyHizliIntegration,
  HizliWsConnectionInput,
  SubscriptionPlan,
  Subscription,
  ProrationResult,
  CreditWallet,
  CreditPackage,
  CreditTxRecord,
  Payment,
  BillingInvoice,
  UsageRecord,
  Dealer,
  DealerCommission,
  SaasKpis,
  FieldCollection,
  FieldCollectionReceipt,
  CustomerVisit,
  PosTransaction,
  BankMatchSuggestion,
  BankTransactionMatch,
  PaymentLink,
  MobileDevice,
  CustomerRiskScore,
  FieldAgentPerformance,
  AIConversation,
  AIMessage,
  DocumentAIJob,
  CashFlowForecastResult,
  AuditDeskIssue,
  AccountantClient,
  DocumentRequest,
  AutomationRule,
  AutomationRun,
  WebhookEndpoint,
  DocumentItem,
  PublicShareToken,
  WorkspaceTask,
  ApprovalRule,
  ApprovalRequest,
  TopicConversation,
  TopicMessage,
  SupportTicketFaz8,
  KnowledgeArticle,
  UserDevice,
  OnboardingProgress,
  SaaSPlanItem,
  PartnerNode,
  CommissionPayoutTx,
  PromoCoupon,
  MarketplaceAppItem,
  TenantIntegrationConnection,
  ApiKeyCredential,
  ApiUsageLog,
  WebhookSubscriptionItem,
  WhiteLabelBrandProfile,
  SystemHealthIndicator,
  IncomingInvoice,
  IncomingDespatch,
  StatusCounts,
  ParsedUblDocument,
  IngestionPlan,
  SyncSummary,
  SyncRangeInput,
} from '../types';

const API_BASE = '/api';

/** Sunucu sayfalaması sözleşmesi (v1 uçları). */
export interface QueryPagination {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// 2026-10-02: CANLI HATA — `params ? \`?${new URLSearchParams(params as any)}\` : ''`
// kalıbı `undefined`/`null` alanları "undefined"/"null" STRING'ine çeviriyordu.
// Nesne her zaman truthy olduğu için boş filtrede bile `?search=undefined`
// gidiyor, backend bunu GERÇEK arama terimi sanıp TÜM kayıtları eliyordu
// (Hızlı Bilişim listesi: KPI "Toplam Müşteri = 1" ama liste boş).
// Bu yardımcı yalnız DOLU değerleri geçirir; undefined/null/boş metin düşer.
// `0` ve `false` KORUNUR (geçerli filtre değerleridir).
export function buildQuery(params?: Record<string, unknown>): string {
  if (!params) return '';
  const usp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const text = String(value);
    if (text.trim() === '') continue;
    usp.append(key, text);
  }
  const qs = usp.toString();
  return qs ? '?' + qs : '';
}

export class ApiError extends Error {
  status?: number;
  // 2026-10-16 (kayıt akışı): sunucu hata `code` alanını taşır (VKN_NOT_FOUND,
  // HIZLI_*, DECISION_NOT_REQUIRED, CHOICE_ALREADY_MADE, EDONUSUM_REQUIRES_APPLICATION…).
  // Karar ekranı ve kayıt formu mesaja göre değil koda göre dallanır; kod kaybolmamalı.
  code?: string;
  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

// FAZ 25.3-F: Teknik HTTP durumlarını kullanıcı dostu Türkçe mesajlara çevirir.
// Kural: Sunucunun kendi mesajı varsa AYNEN korunur; yalnızca boş mesajda fallback devreye girer.
function humanizeHttpError(status: number, serverMessage?: string): string {
  if (serverMessage && serverMessage.trim().length > 0) return serverMessage;
  switch (status) {
    case 400: return 'Gönderilen bilgiler eksik veya hatalı. Lütfen form alanlarını kontrol edip tekrar deneyin.';
    case 401: return 'Oturumunuz sona erdi veya geçersiz. Devam etmek için lütfen yeniden giriş yapın.';
    case 403: return 'Bu işlem için yetkiniz bulunmuyor. Gerekirse sistem yöneticinize danışın.';
    case 404: return 'Aradığınız kayıt bulunamadı. Silinmiş veya taşınmış olabilir.';
    case 409: return 'Bu kayıt zaten mevcut veya işlem çakışıyor. Lütfen bilgileri kontrol edin.';
    case 413: return 'Yüklemeye çalıştığınız içerik çok büyük. Daha küçük bir dosya deneyin.';
    case 429: return 'Çok fazla istek gönderildi. Lütfen kısa bir süre bekleyip tekrar deneyin.';
    case 500: case 502: case 503: case 504: return 'Sunucuda beklenmeyen bir sorun oluştu. Lütfen birkaç dakika sonra tekrar deneyin; sorun sürerse yöneticinize bildirin.';
    default: return 'İşlem sırasında bir hata oluştu. Lütfen tekrar deneyin.';
  }
}

/**
 * Belge tasarım önizlemesinin sunucu yanıtı.
 *
 * 2026-09-26: Dönüşüm istemciye taşındı. `renderedBy` alanı hangi tarafın
 * çıktı ürettiğini söyler:
 *   • 'client'   → `xslt` + `xml` alanları dolduruludur; dönüşümü istemci
 *                  tarayıcının XSLTProcessor'ı ile yapar.
 *   • 'fallback' → `html` alanı dolduruludur; yüklenen XSLT çalıştırılamadı
 *                  (yok ya da XSLT 2.0 yapıları içeriyor) ve sunucunun yedek
 *                  görünümü döndü. `unsupportedFeatures` nedenini taşır.
 */
export interface PreviewResponse {
  success: boolean;
  /** 'client' ise dönüşüm istemcide yapılmalı. */
  renderedBy?: 'client' | 'fallback';
  /** İstemcinin dönüştüreceği UBL XML. */
  xml?: string;
  /** İstemcinin çalıştıracağı (uyumlulaştırılmış) XSLT. */
  xslt?: string;
  /** `renderedBy === 'fallback'` iken gösterilecek hazır HTML. */
  html?: string;
  /** Yüklenen XSLT'de yapılan otomatik uyumlulaştırmalar. */
  adjustments?: string[];
  /** Tarayıcıda çalıştırılamayan XSLT 2.0 yapıları (varsa). */
  unsupportedFeatures?: string[];
}

export interface DocumentVisualResponse extends PreviewResponse {
  documentNumber?: string;
  documentProfile?: string;
  xml: string;
  xslt: string;
  templateSource: 'embedded' | 'company' | 'standard';
  templateWarning?: string;
  fallbackHtml?: string;
  standardXslt?: string;
  document?: ParsedUblDocument;
  xmlSource?: 'archive' | 'erp' | 'provider';
}

/**
 * XSLT doğrulama yanıtı.
 *
 * 2026-09-27: `line`/`column`/`severity` eklendi. Editör bunları Monaco marker'ı
 * olarak kullanır. Konum sunucuda bulunamadıysa alanlar `undefined` gelir ve
 * istemci marker KOYMAZ — uydurma satır numarası gösterilmez.
 */
export interface XsltValidationResponse {
  success: boolean;
  valid: boolean;
  message: string;
  error?: string;
  warning?: string;
  unsupportedFeatures?: string[];
  /** 1 tabanlı satır numarası (hataysa). */
  line?: number;
  /** 1 tabanlı kolon numarası (hataysa). */
  column?: number;
  severity?: 'error' | 'warning';
}

/**
 * XML gövdeli uçlar için ortak alıcı.
 *
 * 2026-09-27: `getSampleXml` içindeki mantık buraya taşındı; Test XML de
 * aynı kurallara uyar. Kural: kimlik başlığı GÖNDERİLİR ve JSON hata gövdesi
 * XML sanılmaz — yanıt `<` ile başlamalıdır. Aksi hâlde hata JSON'u
 * dönüşüm girdisi olarak kullanılır ve önizleme sessizce bozulur.
 */
async function fetchXmlText(endpoint: string, label: string): Promise<string> {
  const token = localStorage.getItem('isbey_token');
  const res = await fetch(`${API_BASE}${endpoint}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const text = await res.text();
  if (!res.ok) {
    // Sunucu JSON hata gövdesi döndüyse mesajı kullanıcıya taşı.
    let detail = '';
    try {
      const j = JSON.parse(text);
      if (j?.message) detail = ` ${j.message}`;
    } catch {
      /* gövde JSON değil — sorun değil */
    }
    throw new ApiError(`${label} alınamadı (HTTP ${res.status}).${detail}`, res.status);
  }
  if (!text.trimStart().startsWith('<')) {
    throw new ApiError(`${label} yerine geçersiz bir yanıt alındı.`, res.status);
  }
  return text;
}

const financialPostPaths = new Set([
  '/transfer-jobs', '/expenses', '/cash/transfer-to-bank', '/banks/transfer-to-cash', '/waybills/bulk-invoice',
  '/efatura/hizli/create-model-invoice', '/efatura/hizli/send-invoice', '/v1/e-documents/incoming/bulk-transfer',
  '/e-services/invoice-history/import', '/e-services/invoice-history/bulk-import', '/v1/package-checkout/start',
]);
const financialPostPattern = /^\/(?:import\/migration\/(?:customers|products)\/apply|v1\/e-documents\/incoming\/[^/]+\/convert|efatura\/incoming\/[^/]+\/convert-to-purchase|employees\/[^/]+\/pay|invoices\/[^/]+\/convert-return|(?:quotes(?:\/orders)?|waybills)\/[^/]+\/convert-to-invoice)$/;

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const path = endpoint.split('?')[0];
  const release = options.method === 'POST' && (financialPostPaths.has(path) || financialPostPattern.test(path))
    ? holdFinancialNavigation() : undefined;
  try {
    const token = localStorage.getItem('isbey_token');
    const authHeaders: Record<string, string> = {};
    if (token) {
      authHeaders['Authorization'] = `Bearer ${token}`;
    }

    const res = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers: {
        ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...authHeaders,
        ...options.headers,
      },
    });

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      const text = await res.text();
      if (!res.ok) {
        throw new ApiError(`API sunucusu yanıt vermedi (HTTP ${res.status}). Lütfen backend sunucusunun (Port 4000) aktif olduğundan emin olun.`, res.status);
      }
      throw new ApiError('Sunucudan JSON formatında geçerli bir yanıt alınamadı.', res.status);
    }

    const data = await res.json();
    if (!res.ok || data.success === false) {
      // Sunucu hem `code` hem `message` döner — ikisi de korunur. Mesaj boşsa
      // kullanıcı dostu Türkçe yedeğe düşülür (FAZ 25.3-F kuralı aynen sürer).
      const code = typeof data.code === 'string' && data.code ? data.code : undefined;
      if (token && localStorage.getItem('isbey_token') === token && ['TWO_FACTOR_IP_CHANGED', 'TWO_FACTOR_REQUIRED'].includes(code || '')) {
        window.dispatchEvent(new Event('isbey:mfa-ip-changed'));
      }
      throw new ApiError(humanizeHttpError(res.status, data.message), res.status, code);
    }
    return data;
  } catch (error: any) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(error.message || 'Sunucuya bağlanılamadı. Lütfen internet bağlantınızı ve sunucu durumunu kontrol edin.');
  } finally { release?.(); }
}

export type FinancialResource = Invoice | CashTransaction | BankTransaction | CurrentTransaction;
const financeKeys = new Map<string, string>();
export class FinancialStatusUncertainError extends ApiError {
  check: () => Promise<FinancialResource>;
  constructor(check: () => Promise<FinancialResource>) {
    super('Kayıt durumu doğrulanamadı. Kayıt durumunu kontrol edin veya aynı formu yeniden gönderin.', undefined, 'FINANCIAL_STATUS_UNKNOWN');
    this.check = check;
  }
}

function financialOperationStatus(key: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(8000);
  return request<{ success: boolean; kind: FinancialWriteKind; committedAt: string; resource: FinancialResource }>(
    `/financial-operation-status/${encodeURIComponent(key)}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout },
  );
}

function clearFinancialRetry(scope: string | undefined, slot: string, key: string) {
  if (financeKeys.get(slot) === key) financeKeys.delete(slot);
  try { if (sessionStorage.getItem(slot) === key) sessionStorage.removeItem(slot); } catch { /* Storage can be disabled. */ }
  forgetInterruptedFinancialWrite(scope, key);
}

async function checkInterruptedFinancialOperation(scope: string, pending: InterruptedFinancialWrite, signal?: AbortSignal) {
  const token = localStorage.getItem('isbey_token') || '';
  if (financialSession(token).scope !== scope) throw new ApiError('Aktif oturum değişti.', 409);
  let resource: FinancialResource | null;
  try {
    const status = await financialOperationStatus(pending.key, signal);
    if (status.kind !== pending.kind) throw new ApiError('Kayıt türü doğrulanamadı.');
    resource = status.resource;
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 410 && error.code === 'ALREADY_COMMITTED')) throw error;
    resource = null;
  }
  if (signal?.aborted || localStorage.getItem('isbey_token') !== token) throw new ApiError('Aktif oturum değişti.', 409);
  clearFinancialRetry(scope, pending.slot, pending.key);
  return resource;
}

function financialAction(endpoint: string, kind: FinancialWriteKind, data: unknown): FinancialAction {
  if (kind === 'invoice') return endpoint === '/v1/pos/sales' ? 'retail' : 'invoice';
  const type = data && typeof data === 'object' && 'type' in data ? data.type : undefined;
  if (type === 'COLLECTION' || type === 'HAVALE_EFT_IN') return 'collection';
  if (type === 'PAYMENT' || type === 'HAVALE_EFT_OUT') return 'payment';
  return kind;
}

async function submitFinance<T extends FinancialResource, F extends 'invoice' | 'transaction'>(
  endpoint: string, kind: FinancialWriteKind, field: F, data: unknown,
): Promise<{ success: boolean; message: string } & Record<F, T>> {
  const release = holdFinancialNavigation();
  try { return await performFinancialWrite<T, F>(endpoint, kind, field, data); }
  finally { release(); }
}

async function performFinancialWrite<T extends FinancialResource, F extends 'invoice' | 'transaction'>(
  endpoint: string, kind: FinancialWriteKind, field: F, data: unknown,
): Promise<{ success: boolean; message: string } & Record<F, T>> {
  const token = localStorage.getItem('isbey_token') || '';
  const { scope, identity } = financialSession(token);
  const body = JSON.stringify(data);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([identity, kind, body])));
  const sameSession = () => (localStorage.getItem('isbey_token') || '') === token;
  if (!sameSession()) throw new ApiError('Aktif oturum değişti. İşlemi yeniden açın.', 409);
  const slot = 'isbey_finance_' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  let cached: string | null = null;
  try { cached = sessionStorage.getItem(slot); } catch { /* In-memory retry state remains available. */ }
  const key = cached || financeKeys.get(slot) || crypto.randomUUID();
  financeKeys.set(slot, key);
  try { sessionStorage.setItem(slot, key); } catch { /* In-memory retry state remains available. */ }
  rememberInterruptedFinancialWrite(scope, { key, slot, kind, action: financialAction(endpoint, kind, data) });
  const clear = () => clearFinancialRetry(scope, slot, key);
  try {
    const response = await request<{ success: boolean; message: string } & Record<F, T>>(endpoint, {
      method: 'POST', body, headers: { 'Idempotency-Key': key }, signal: AbortSignal.timeout(15000),
    });
    clear();
    return response;
  } catch (error) {
    if (error instanceof ApiError && error.status && error.status >= 400 && error.status < 500 &&
        ![401, 403, 408, 429].includes(error.status)) {
      if (error.code !== 'ALREADY_COMMITTED' && error.code !== 'RETRY_PAYLOAD_CHANGED') clear();
      throw error;
    }
    if (sameSession()) {
      try {
        const status = await financialOperationStatus(key);
        if (status.kind === kind) {
          clear();
          return { success: true, message: 'Kayıt sunucuda doğrulandı.', [field]: status.resource } as { success: boolean; message: string } & Record<F, T>;
        }
      } catch (statusError) {
        if (statusError instanceof ApiError && statusError.code === 'ALREADY_COMMITTED') throw statusError;
      }
    }
    throw new FinancialStatusUncertainError(async () => {
      if (!sameSession()) throw new ApiError('Aktif oturum değişti. İşlemi yeniden açın.', 409);
      const status = await financialOperationStatus(key);
      if (status.kind !== kind) throw new ApiError('Bu işlem için kayıt doğrulanamadı.');
      clear();
      return status.resource;
    });
  }
}

export interface LedgerPageInfo {
  pagination?: QueryPagination;
  totals?: { amount: number };
}

export const api = {
  getCustomerWhatsApp: (id: string, signal?: AbortSignal) => request<import('../types/whatsapp').WhatsAppStatus>(`/customers/${encodeURIComponent(id)}/communication/whatsapp`, { signal }),
  checkCustomerWhatsApp: (id: string, signal?: AbortSignal) => request<{ success: boolean; displayPhone: string }>(`/customers/${encodeURIComponent(id)}/communication/whatsapp/check`, { method: 'POST', signal }),
  sendCustomerWhatsApp: (id: string, input: { body: string; requestId: string }, signal?: AbortSignal) => request<import('../types/whatsapp').WhatsAppSendResult>(`/customers/${encodeURIComponent(id)}/communication/whatsapp/send`, { method: 'POST', body: JSON.stringify(input), signal }),
  getCustomerCommunicationStatus: (id: string, signal?: AbortSignal) => request<import('../types/customerCommunication').CommunicationStatus>(`/customers/${encodeURIComponent(id)}/communication/status`, { signal }),
  createCustomerCommunicationDraft: (id: string, input: import('../types/customerCommunication').CommunicationDraftInput, signal?: AbortSignal) => request<import('../types/customerCommunication').CommunicationDraft>(`/customers/${encodeURIComponent(id)}/communication/draft`, { method: 'POST', body: JSON.stringify(input), signal }),
  getUserAccounts: () => request<UserAccountsResponse>('/user-accounts'),
  getUserAccount: (id: string, companyId?: string) => request<UserAccountMeResponse>(`/user-accounts/${encodeURIComponent(id)}${buildQuery({ companyId })}`),
  getMyUserAccount: () => request<UserAccountMeResponse>('/user-accounts/me'),
  updateUserAccountProfile: (id: string, input: UserAccountProfileInput, companyId?: string) => request<{ success: boolean; user: UserAccountProfile; requiresLogin?: boolean }>(`/user-accounts/${encodeURIComponent(id)}/profile${buildQuery({ companyId })}`, { method: 'PUT', body: JSON.stringify(input) }),
  setUserAccountPassword: (id: string, input: UserAccountPasswordInput, companyId?: string) => request<{ success: boolean; user: UserAccountProfile; requiresLogin: boolean }>(`/user-accounts/${encodeURIComponent(id)}/password${buildQuery({ companyId })}`, { method: 'POST', body: JSON.stringify(input) }),
  sendUserAccountPasswordEmail: (id: string, input: UserAccountPasswordEmailInput, companyId?: string) => request<{ success: boolean; user: UserAccountProfile; mail?: UserAccountMail }>(`/user-accounts/${encodeURIComponent(id)}/password-email${buildQuery({ companyId })}`, { method: 'POST', body: JSON.stringify(input) }),
  completePasswordSetup: (input: { token: string; newPassword: string; confirmPassword: string }) => request<{ success: boolean; message: string }>('/account-password-reset', { method: 'POST', body: JSON.stringify(input) }),
  getDebtTracking: () => request<DebtTrackingResponse>('/debt-tracking'),
  getDebtTrackingSummary: () => request<Pick<DebtTrackingResponse, 'success' | 'today' | 'counts'>>('/debt-tracking/summary'),
  getDueAlerts: (filters: DueAlertFilters & { page?: number; summary?: 1 }, signal?: AbortSignal) =>
    request<DueAlertResponse>(`/due-alerts${buildQuery(filters)}`, { signal }),
  sendDueReminder: (input: { id: string; kind: DueAlert['kind'] }) =>
    request<{ success: boolean; message: string; ok?: boolean; queued?: boolean; status?: string; email?: string; reason?: string }>('/due-alerts/remind', { method: 'POST', body: JSON.stringify(input) }),
  runDueReminders: () =>
    request<{ success: boolean; message: string; result: { queued: number; alreadySent: number; noEmail: number; details: string[] } }>('/due-alerts/reminders/run', { method: 'POST' }),
  queueInvoiceTransfer: (input: TransferJobInput & { tenantId: string }) =>
    request<{ success: boolean; job: TransferJob }>('/transfer-jobs', { method: 'POST', body: JSON.stringify(input) }),
  previewInvoiceTransfer: (input: import('../types/invoiceTransfer').InvoiceTransferPreviewRequest, signal?: AbortSignal) =>
    request<{ success: boolean; data: import('../types/invoiceTransfer').IncomingTransferPreview[] }>('/transfer-jobs/invoice-preview', {
      method: 'POST', body: JSON.stringify(input), signal,
    }),
  getTransferJobs: () =>
    request<{ success: boolean; jobs: TransferJob[]; health: { delayed: boolean; eventLoopMs: number; workerError: boolean } }>('/transfer-jobs'),
  getTransferJob: (requestId: string, signal?: AbortSignal) =>
    request<{ success: boolean; job: TransferJob | null }>(`/transfer-jobs${buildQuery({ requestId })}`, { signal }),
  updateDebtTracking: (customerId: string, data: DebtTrackingInput) => request<{ success: boolean; row: DebtTrackingRow; followup: DebtFollowup }>(`/debt-tracking/${encodeURIComponent(customerId)}`, { method: 'PUT', body: JSON.stringify(data) }),
  getCompanyCards: () => request<{ success: boolean; cards: CompanyCard[]; entries: CompanyCardEntry[] }>('/company-cards'),
  createCompanyCard: (data: CompanyCardInput) => request<{ success: boolean; card: CompanyCard }>('/company-cards', { method: 'POST', body: JSON.stringify(data) }),
  updateCompanyCard: (id: string, data: CompanyCardInput & { expectedRevision: string }) => request<{ success: boolean; card: CompanyCard }>(`/company-cards/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  createCompanyCardEntry: (id: string, data: CompanyCardEntryInput) => request<{ success: boolean; entry: CompanyCardEntry }>(`/company-cards/${encodeURIComponent(id)}/entries`, { method: 'POST', body: JSON.stringify(data) }),
  voidCompanyCardEntry: (cardId: string, id: string, expectedRevision: string, reason: string) => request<{ success: boolean; entry: CompanyCardEntry }>(`/company-cards/${encodeURIComponent(cardId)}/entries/${encodeURIComponent(id)}/void`, { method: 'POST', body: JSON.stringify({ expectedRevision, reason }) }),
  getCompanyPackage: (id: string) => request<{ success: boolean; tenant: Tenant; plans: SubscriptionPlan[]; subscription: Subscription | null; history: AuditLog[] }>(`/companies/${encodeURIComponent(id)}/package`),
  updateCompanyPackage: (id: string, data: {
    planIds: string[]; billingMode: 'FREE' | 'PAID' | 'TRIAL'; billingCycle: 'monthly' | 'yearly'; amount: number;
    startDate: string; endDate: string; autoRenew: boolean; reason: string; expectedUpdatedAt: string; requestId?: string;
  }) => request<{ success: boolean; tenant: Tenant; message: string }>(`/companies/${encodeURIComponent(id)}/package`, { method: 'PUT', body: JSON.stringify(data) }),
  selectServicePlans: (planIds: string[]) => request<{ success: boolean; message: string }>('/e-services/select-plans', { method: 'POST', body: JSON.stringify({ planIds }) }),
  requestServicePlan: (planId: string, period: 'MONTHLY' | 'YEARLY') => request<{ success: boolean }>('/e-services/plan-requests', { method: 'POST', body: JSON.stringify({ planId, period }) }),
  getServicePlanRequests: () => request<{ success: boolean; requests: import('../types').ServicePlanRequest[] }>('/e-services/plan-requests'),
  updateErpSubscription: (id: string, data: { startDate: string; endDate: string }) => request<{ success: boolean; message: string }>(`/companies/${id}/erp-subscription`, { method: 'PUT', body: JSON.stringify(data) }),
  getUserMemberships: (id: string) => request<{ success: boolean; companies: { id: string; name: string }[]; warehouses: (Pick<Warehouse, 'id' | 'name' | 'code'> & { tenantId: string })[]; roles: { id: string; name: string; tenantId?: string; isSystem: boolean }[]; memberships: { tenantId: string; roleIds: string[]; status: string; isOwner?: boolean; allowedMenuIds?: string[] | null; allowedWarehouseIds?: string[] | null }[] }>(`/users/${id}/memberships`),
  saveUserMembership: (id: string, tenantId: string, data: { roleIds: string[]; status: string; isOwner?: boolean; allowedMenuIds?: string[] | null; allowedWarehouseIds?: string[] | null }) => request<{ success: boolean; message: string }>(`/users/${id}/memberships/${tenantId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteUserMembership: (id: string, tenantId: string) => request<{ success: boolean; message: string }>(`/users/${id}/memberships/${tenantId}`, { method: 'DELETE' }),
  // Auth
  getRecentLogins: () => request<{ logins: { id: string; timestamp: string; ipAddress: string }[] }>('/auth/recent-logins'),
  login: (credentials: { username?: string; email?: string; password: string }) =>
    request<AuthenticationResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    }),

  verifyTwoFactor: (data: { challengeId: string; code: string }) => request<AuthenticationResponse>('/auth/two-factor/verify', { method: 'POST', body: JSON.stringify(data) }),
  resendTwoFactor: (challengeId: string) => request<{ success: boolean } & TwoFactorChallenge>('/auth/two-factor/resend', { method: 'POST', body: JSON.stringify({ challengeId }) }),
  getTwoFactorSettings: () => request<{ success: boolean; enabled: boolean; email: string; mailReady: boolean }>('/auth/two-factor/settings'),
  startTwoFactorSettings: (password: string) => request<{ success: boolean; purpose: 'ENABLE' | 'DISABLE' } & TwoFactorChallenge>('/auth/two-factor/settings/start', { method: 'POST', body: JSON.stringify({ password }) }),
  confirmTwoFactorSettings: (data: { challengeId: string; code: string; purpose: 'ENABLE' | 'DISABLE' }) => request<{ success: boolean; enabled: boolean; token: string; message: string }>('/auth/two-factor/settings/confirm', { method: 'POST', body: JSON.stringify(data) }),

  register: (data: {
    fullName: string;
    email: string;
    phone?: string;
    companyName: string;
    taxNumber?: string;
    taxOffice?: string;
    city?: string;
    password: string;
  }) =>
    request<{ success: boolean; message: string; token: string; user: any; tenant: any; isFirstLogin: boolean }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getMe: () =>
    request<{ success: boolean; user: any; activeTenant?: any; allowedTenants?: any[]; trial?: { state: string; expiresAt: string; daysRemaining: number; decisionRequired: boolean } }>('/auth/me'),

  switchCompany: (targetTenantId: string) =>
    request<{ success: boolean; message: string; token: string; user: any; activeTenant: any }>('/auth/switch-company', {
      method: 'POST',
      body: JSON.stringify({ targetTenantId }),
    }),

  // Roles & Permissions (RBAC)
  getRoles: () => request<{ success: boolean; roles: any[] }>('/roles'),
  getRole: (id: string) => request<{ success: boolean; role: any }>(`/roles/${id}`),
  createRole: (data: { name: string; description?: string; permissions: string[] }) =>
    request<{ success: boolean; message: string; role: any }>('/roles', { method: 'POST', body: JSON.stringify(data) }),
  updateRole: (id: string, data: { name?: string; description?: string; permissions?: string[] }) =>
    request<{ success: boolean; message: string; role: any }>(`/roles/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteRole: (id: string) =>
    request<{ success: boolean; message: string }>(`/roles/${id}`, { method: 'DELETE' }),
  getPermissions: () => request<{ success: boolean; permissions: any[]; grouped: Record<string, any[]> }>('/permissions'),

  // User Invitations
  getInvitations: () => request<{ success: boolean; invitations: any[] }>('/invitations'),
  createInvitation: (data: { email: string; fullName?: string; roleSlug: string }) =>
    request<{ success: boolean; message: string; invitation: any }>('/invitations', { method: 'POST', body: JSON.stringify(data) }),
  verifyInvitation: (token: string) =>
    request<{ success: boolean; invitation: any; message?: string }>(`/invitations/verify/${token}`),
  acceptInvitation: (data: { token: string; fullName?: string; password: string }) =>
    request<{ success: boolean; message: string; token: string; user: any }>('/invitations/accept', { method: 'POST', body: JSON.stringify(data) }),

  // Platform Admin Impersonation
  impersonateTenant: (targetTenantId: string, reason?: string) =>
    request<{ success: boolean; message: string; token: string; impersonatedTenant: any; sessionId: string }>('/admin/impersonate', {
      method: 'POST',
      body: JSON.stringify({ targetTenantId, reason }),
    }),
  stopImpersonation: () =>
    request<{ success: boolean; message: string; token: string; activeTenant: any }>('/admin/impersonate/stop', {
      method: 'POST',
    }),

  // Dashboard
  getDashboardSummary: () => request<{ success: boolean; data: any }>('/dashboard/summary'),

  // Customers & Suppliers
  getCustomers: (params?: { type?: string; search?: string }, signal?: AbortSignal) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; customers: Customer[] }>(`/customers${query}`, { signal });
  },
  getCustomer: (id: string) => request<{ success: boolean; customer: Customer }>(`/customers/${id}`),
  /**
   * ÜCRETLİ sorgu onayı: 5 dk geçerli, tek kullanımlık belirteç alır.
   * Önbellekte kayıt varsa `required:false` döner (ücret doğmaz).
   */
  requestTaxLookupConsent: (taxNumber: string) =>
    request<{ success: boolean; required: boolean; consentToken?: string; expiresAt?: string; tariffCredits?: number; message: string }>(
      '/customers/tax-id-lookup/consent',
      { method: 'POST', body: JSON.stringify({ taxNumber }) },
    ),

  lookupCustomerTaxId: (taxNumber: string, signal?: AbortSignal, forceRefresh = false, consentToken?: string) =>
    request<{
      success: true;
      taxpayer: { identifier: string; title?: string; taxOffice?: string; address?: string; city?: string; district?: string } | null;
      source: 'GIB_LIST' | 'HIZLI' | 'NONE';
      /** Ünvan + en az bir adres bileşeni geldiyse true. */
      complete: boolean;
      errors: Array<{ source: string; kind: string }>;
      /**
       * 2026-12-05: Mükellef sorgusu ÜCRETLİ. Bu blok, çağrının sağlayıcıya
       * çıkıp çıkmadığını ve tahmini kontör maliyetini bildirir.
       */
      billing: {
        calledProvider: boolean;
        fromCache: boolean;
        estimatedCredits: number;
        note: string;
        cacheAgeHours?: number;
      };
      /** Kaynak ve sorgulanma zamanı (kullanıcıya gösterilir). */
      cache: { source: 'GIB_LIST' | 'HIZLI' | 'NONE'; fetchedAt: string | null };
    }>('/customers/tax-id-lookup', {
      method: 'POST', body: JSON.stringify({ taxNumber, forceRefresh, consentToken }), signal,
    }),
  getCustomerStatement: (id: string, options?: { recent: number; signal?: AbortSignal }) => request<{ success: boolean; customer: Customer; statement: import('../types').CurrentTransaction[]; summary: any }>(`/customers/${encodeURIComponent(id)}/statement${options ? buildQuery({ recent: options.recent }) : ''}`, { signal: options?.signal }),
  createCustomerVoucher: (data: CustomerVoucherInput) => submitFinance<CurrentTransaction, 'transaction'>('/customers/vouchers', 'customer-voucher', 'transaction', data),
  // ─── Cari Bakiye Kapama (2026-12-17 — Logo Cloud uyarlaması) ───────────
  // Borç/alacak eşleştirme belgesi. Cari bakiye ve hareket tutarları DEĞİŞMEZ;
  // açık kalemler kapama kayıtlarından türetilir, iptal edilince geri gelir.
  getOpenItems: (customerId: string) => request<{ success: boolean } & import('../types/balanceClosing').OpenItemsReport>(`/v1/customers/${encodeURIComponent(customerId)}/open-items`),
  getBalanceClosures: (params?: { customerId?: string; status?: 'ACTIVE' | 'CANCELLED' | 'ALL' }) => request<{ success: boolean; closures: import('../types/balanceClosing').BalanceClosure[] }>(`/v1/customers/balance-closures${buildQuery(params as Record<string, unknown>)}`),
  planBalanceClosure: (data: { customerId: string; date?: string; description?: string; maxAmount?: number; allocations?: import('../types/balanceClosing').BalanceClosureAllocationInput[] }) => request<{ success: boolean; plan: import('../types/balanceClosing').BalanceClosurePlan }>('/v1/customers/balance-closures/plan', { method: 'POST', body: JSON.stringify(data) }),
  createBalanceClosure: (data: { customerId: string; date?: string; description?: string; maxAmount?: number; allocations?: import('../types/balanceClosing').BalanceClosureAllocationInput[] }) => request<{ success: boolean; closure: import('../types/balanceClosing').BalanceClosure; message: string }>('/v1/customers/balance-closures', { method: 'POST', body: JSON.stringify(data) }),
  cancelBalanceClosure: (closureId: string, reason?: string) => request<{ success: boolean; closure: import('../types/balanceClosing').BalanceClosure; message: string }>(`/v1/customers/balance-closures/${encodeURIComponent(closureId)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  createCustomer: (data: Partial<Customer>) => request<{ success: boolean; customer: Customer; message: string }>('/customers', { method: 'POST', body: JSON.stringify(data) }),
  updateCustomer: (id: string, data: Partial<Customer>) => request<{ success: boolean; customer: Customer; message: string }>(`/customers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  /**
   * 2026-12-22 — Cari silme/pasife alma. Sunucu kuralı: hareket yoksa doğrudan
   * siler ('DELETED'), hareket varsa devre dışı bırakır ('DEACTIVATED').
   */
  deleteCustomer: (id: string) => request<{ success: boolean; mode: 'DELETED' | 'DEACTIVATED'; movementCount: number; customer: Customer; message: string }>(`/customers/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Products & Stock
  getProducts: (params?: { groupId?: string; warehouseId?: string; search?: string; criticalOnly?: boolean }, signal?: AbortSignal) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; products: Product[] }>(`/products${query}`, { signal });
  },
  getProductByBarcode: (barcode: string) => request<{ success: boolean; product: Product }>(`/products/barcode/${barcode}`),
  getProductMeta: () => request<{ success: boolean; groups: any[]; warehouses: Warehouse[] }>('/products/meta/groups-warehouses'),
  createWarehouse: (data: { name: string; code: string; address: string }) =>
    request<{ success: boolean; warehouse: Warehouse }>('/v1/warehouses', { method: 'POST', body: JSON.stringify(data) }),
  getProductDetail: (id: string) => request<{ success: boolean; product: Product; movements: any[] }>(`/products/${id}`),
  getProductPrice: (id: string, data: { basis: import('../types/productPricing').PriceBasis; currency: string; date: string; exchangeRate: number; quantity?: number; warehouseId?: string; variantId?: string; purchase?: boolean; customerId?: string }) => request<{success:boolean;unitPrice:number;origin:import('../types/productPricing').PriceOrigin}>(`/products/${encodeURIComponent(id)}/price-quote`, {method:'POST',body:JSON.stringify(data)}),
  getProductPrices: (id: string, params: { variantId?: string; customerId?: string }, signal?: AbortSignal) =>
    request<import('../types/productPricing').ProductPricing>(`/products/${encodeURIComponent(id)}/prices${buildQuery(params)}`, { signal }),
  createProduct: (data: any) => request<{ success: boolean; product: Product; message: string }>('/products', { method: 'POST', body: JSON.stringify(data) }),
  updateProduct: (id: string, data: any) => request<{ success: boolean; product: Product; message: string }>(`/products/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  adjustStock: (data: any) => request<{ success: boolean; movement: any; message: string }>('/products/adjust', { method: 'POST', body: JSON.stringify(data) }),
  transferStock: (data: any) => request<{ success: boolean; message: string }>('/products/transfer', { method: 'POST', body: JSON.stringify(data) }),

  // ── Fiyat Listeleri (2026-10-12) ─────────────────────────────────────────
  // İsimli satış fiyat listeleri: Perakende, Toptan, Bayi, Proje…
  // Silme ucu YOKTUR; `deletePriceList` listeyi pasife alır (bkz. sunucu rotası).
  getPriceLists: (params?: { activeOnly?: boolean }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; priceLists: PriceList[] }>(`/v1/price-lists${query}`);
  },
  createPriceList: (data: Partial<PriceList>) =>
    request<{ success: boolean; priceList: PriceList; message: string }>('/v1/price-lists', { method: 'POST', body: JSON.stringify(data) }),
  updatePriceList: (id: string, data: Partial<PriceList>) =>
    request<{ success: boolean; priceList: PriceList; message: string }>(`/v1/price-lists/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deletePriceList: (id: string) =>
    request<{ success: boolean; priceList: PriceList; message: string }>(`/v1/price-lists/${id}`, { method: 'DELETE' }),

  // ── Varyant Özellikleri (2026-10-12) ─────────────────────────────────
  // Silme ucu YOKTUR; `deleteVariantOption` pasife alır (ürün atıfları korunur).
  getVariantOptions: (params?: { activeOnly?: boolean }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; variantOptions: VariantOption[] }>(`/v1/variant-options${query}`);
  },
  createVariantOption: (data: Omit<Partial<VariantOption>, 'values'> & { values?: Array<Partial<VariantOptionValue>> }) =>
    request<{ success: boolean; variantOption: VariantOption; message: string }>('/v1/variant-options', { method: 'POST', body: JSON.stringify(data) }),
  updateVariantOption: (id: string, data: Omit<Partial<VariantOption>, 'values'> & { values?: Array<Partial<VariantOptionValue>> }) =>
    request<{ success: boolean; variantOption: VariantOption; message: string }>(`/v1/variant-options/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteVariantOption: (id: string) =>
    request<{ success: boolean; variantOption: VariantOption; message: string }>(`/v1/variant-options/${id}`, { method: 'DELETE' }),

  // ── Ürün Görseli Yükleme (2026-10-12) ─────────────────────────────────
  // Dosya sunucuya kaydedilir (`data/uploads/products/<tenant>/`); dış URL
  // zorunluluğu kalkar. 5 MB + 4096px kapıları sunucuda zorlanır.
  uploadProductImage: async (file: File): Promise<{ success: boolean; url: string; width?: number; height?: number; needsResize?: boolean; message: string }> => {
    const formData = new FormData();
    formData.append('image', file);
    // FormData gönderiminde Content-Type BAŞLIĞI KONULMAZ — tarayıcı boundary
    // ile kendisi üretir; elle JSON başlığı konulursa sunucu gövdeyi okuyamaz.
    const token = localStorage.getItem('isbey_token');
    const res = await fetch(`${API_BASE}/v1/product-images`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: formData,
    });
    const body = await res.json().catch(() => ({ success: false, message: 'Sunucu yanıtı okunamadı.' }));
    if (!res.ok || !body.success) {
      throw new Error(body.message || 'Görsel yüklenemedi.');
    }
    return body;
  },
  deleteProductImage: (url: string) =>
    request<{ success: boolean; message: string }>('/v1/product-images', { method: 'DELETE', body: JSON.stringify({ url }) }),

  // Invoices & Sales
  getInvoices: (params?: { type?: string; customerId?: string; status?: string; search?: string; startDate?: string; endDate?: string }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; invoices: Invoice[] }>(`/invoices${query}`);
  },
  // ── Belge sorgulama (docs/85) ──────────────────────────────────────────────
  // v1 uçları SUNUCU sayfalaması + özet döndürür; düz uçların hepsini çekip
  // tarayıcıda süzme alışkanlığından farklıdır. `signal` ile istek iptal edilebilir.
  queryInvoices: (params?: Record<string, unknown>, signal?: AbortSignal) => {
    const query = buildQuery(params);
    return request<{ success: boolean; data: Invoice[]; pagination: QueryPagination; summary: any }>(`/v1/invoices${query}`, { signal });
  },
  queryWaybills: (params?: Record<string, unknown>, signal?: AbortSignal) => {
    const query = buildQuery(params);
    return request<{ success: boolean; data: Waybill[]; pagination: QueryPagination }>(`/v1/waybills${query}`, { signal });
  },
  getInvoice: (id: string, signal?: AbortSignal) => request<{ success: boolean; invoice: Invoice }>(`/invoices/${encodeURIComponent(id)}`, { signal }),
  createInvoice: (data: any) => submitFinance<Invoice, 'invoice'>('/invoices', 'invoice', 'invoice', data),
  createRetailSale: (data: any) => submitFinance<Invoice, 'invoice'>('/v1/pos/sales', 'invoice', 'invoice', data),
  getFinancialOperationStatus: financialOperationStatus,
  checkInterruptedFinancialOperation,
  deleteInvoice: (id: string) => request<{ success: boolean; message: string }>(`/invoices/${id}`, { method: 'DELETE' }),
  duplicateInvoice: (id: string) => request<{ success: boolean; invoice: Invoice; message: string }>(`/invoices/${id}/duplicate`, { method: 'POST' }),
  convertInvoiceToReturn: (id: string) => request<{ success: boolean; invoice: Invoice; message: string }>(`/invoices/${id}/convert-return`, { method: 'POST' }),

  // Cash Registers
  getCashRegisters: () => request<{ success: boolean; cashRegisters: CashRegister[] }>('/cash'),
  createCashRegister: (data: { name: string; currency: string; openingBalance: number }) =>
    request<{ success: boolean; cashRegister: CashRegister }>('/v1/cash', { method: 'POST', body: JSON.stringify(data) }),
  getCashTransactions: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; transactions: CashTransaction[] } & LedgerPageInfo>(`/cash/transactions${query}`);
  },
  createCashTransaction: (data: any) => submitFinance<CashTransaction, 'transaction'>('/cash/transaction', 'cash', 'transaction', data),
  transferCashToBank: (data: any) => request<{ success: boolean; message: string }>('/cash/transfer-to-bank', { method: 'POST', body: JSON.stringify(data) }),

  // Bank Accounts
  getBankAccounts: () => request<{ success: boolean; bankAccounts: BankAccount[] }>('/banks'),
  createBankAccount: (data: { bankName: string; accountName: string; currency: string; openingBalance: number; iban?: string }) =>
    request<{ success: boolean; bankAccount: BankAccount }>('/v1/banks', { method: 'POST', body: JSON.stringify(data) }),
  getRetailPaymentAccounts: () => request<RetailPaymentAccounts & { success: boolean }>('/v1/pos/payment-accounts'),
  getRetailCatalog: () => request<{ success: boolean; products: Product[]; customers: Customer[]; warehouses: Warehouse[] }>('/v1/pos/catalog'),
  createPosPaymentAccount: (data: { name: string; bankAccountId?: string; bankName?: string }) =>
    request<{ success: boolean; account: PosPaymentAccount; bank?: RetailPaymentAccount }>('/v1/pos/payment-accounts', { method: 'POST', body: JSON.stringify(data) }),
  getBankTransactions: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; transactions: BankTransaction[] } & LedgerPageInfo>(`/banks/transactions${query}`);
  },
  createBankTransaction: (data: any) => submitFinance<BankTransaction, 'transaction'>('/banks/transaction', 'bank', 'transaction', data),
  transferBankToCash: (data: any) => request<{ success: boolean; message: string }>('/banks/transfer-to-cash', { method: 'POST', body: JSON.stringify(data) }),

  // Checks & Notes
  getChecksNotes: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; checksNotes: CheckNote[] }>(`/checks${query}`);
  },
  createCheckNote: (data: any) => request<{ success: boolean; checkNote: CheckNote; message: string }>('/checks', { method: 'POST', body: JSON.stringify(data) }),
  updateCheckStatus: (id: string, data: any) => request<{ success: boolean; checkNote: CheckNote; message: string }>(`/checks/${id}/status`, { method: 'PATCH', body: JSON.stringify(data) }),

  // Employees
  getEmployees: () => request<{ success: boolean; employees: Employee[] }>('/employees'),
  createEmployee: (data: any) => request<{ success: boolean; employee: Employee; message: string }>('/employees', { method: 'POST', body: JSON.stringify(data) }),
  setSalarySchedule: (id: string, data: { salarySchedule: { enabled: boolean; payDay: number; channel: 'CASH' | 'BANK' } }) =>
    request<{ success: boolean; employee: Employee; message: string }>(`/employees/${encodeURIComponent(id)}/salary-schedule`, { method: 'POST', body: JSON.stringify(data) }),
  payEmployee: (id: string, data: any) => request<{ success: boolean; transaction: any; message: string }>(`/employees/${id}/pay`, { method: 'POST', body: JSON.stringify(data) }),

  // Reports
  getExpenseTransactionReport: (params: Partial<ExpenseReportFilters> & Pick<ExpenseReportFilters, 'currency'>) =>
    request<ExpenseReportsResponse>(`/reports/expense-transactions${buildQuery(params)}`),
  getManagementReports: (params: Partial<ManagementReportFilters> & Pick<ManagementReportFilters, 'currency'>) =>
    request<ManagementReportsResponse>(`/reports/management${buildQuery(params)}`),
  getProfitLossReport: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; data: any }>(`/reports/profit-loss${query}`);
  },
  getAgingReport: () => request<{ success: boolean; report: any[] }>('/reports/aging'),
  getStockValuationReport: () => request<{ success: boolean; report: any[]; totals: any }>('/reports/stock-valuation'),
  getCashFlowReport: () => request<{ success: boolean; months: any[]; summary: any }>('/reports/cash-flow'),
  getVatReport: (params?: any) => { const query = buildQuery(params as Record<string, unknown>); return request<{ success: boolean; rows: any[]; totals: any }>(`/reports/vat-report${query}`); },
  getExpenseReport: (params?: any) => { const query = buildQuery(params as Record<string, unknown>); return request<{ success: boolean; rows: any[]; byCategory: any[]; totals: any }>(`/reports/expense-report${query}`); },
  getCollectionReport: (params?: any) => { const query = buildQuery(params as Record<string, unknown>); return request<{ success: boolean; data: any; details: any }>(`/reports/collection-report${query}`); },

  // 2026-10-17: KAPSAMLI FİLTRELİ DETAY RAPORLARI (`/api/v1/reports/detail/*`).
  // Geçersiz filtre sunucuda 400 döner ve `request` bunu ApiError'a çevirir;
  // burada sessizce yutulmaz (kullanıcı "veri yok" ile "filtre bozuk"u ayırır).
  getReportFilterOptions: () => request<{
    success: boolean;
    customers: { id: string; code: string; title: string; type?: string }[];
    products: { id: string; code: string; name: string; unit?: string }[];
    variants: { id: string; name: string; productId: string; productName: string; barcode?: string }[];
    warehouses: { id: string; code: string; name: string }[];
    cashRegisters: { id: string; code: string; name: string; currency?: string }[];
    bankAccounts: { id: string; name: string; bankName?: string; currency?: string }[];
    statuses: string[];
    types: string[];
  }>('/v1/reports/filter-options'),
  getCustomerDetailReport: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; appliedFilters: any; rows: any[]; totals: any }>(`/v1/reports/detail/customer${query}`);
  },
  getStockDetailReport: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; appliedFilters: any; rows: any[]; totals: any }>(`/v1/reports/detail/stock${query}`);
  },
  getCashBankDetailReport: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; appliedFilters: any; cash: any; bank: any; transactions: any[]; totals: any }>(`/v1/reports/detail/cash-bank${query}`);
  },

  // Cost Centers
  getCostCenters: () => request<{ success: boolean; costCenters: CostCenter[] }>('/cost-centers'),
  createCostCenter: (data: Pick<CostCenter, 'name' | 'type' | 'description'> & { code?: string }) => request<{ success: boolean; costCenter: CostCenter; message: string }>('/cost-centers', { method: 'POST', body: JSON.stringify(data) }),
  updateCostCenter: (id: string, data: any) => request<{ success: boolean; costCenter: any; message: string }>(`/cost-centers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCostCenter: (id: string) => request<{ success: boolean; message: string }>(`/cost-centers/${id}`, { method: 'DELETE' }),
  getCostCenterExpenses: (id: string, params?: any) => { const query = buildQuery(params as Record<string, unknown>); return request<{ success: boolean; expenses: any[]; summary: any }>(`/cost-centers/${id}/expenses${query}`); },

  // AI Assistant
  getAIInsights: () => request<{ success: boolean; insights: any }>('/ai/insights'),

  // Quotes & Orders
  getQuotes: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; quotes: Quote[] }>(`/quotes${query}`);
  },
  getQuoteById: (id: string) => request<{ success: boolean; quote: Quote }>(`/quotes/${id}`),
  createQuote: (data: any) => request<{ success: boolean; quote: Quote; message: string }>('/quotes', { method: 'POST', body: JSON.stringify(data) }),
  updateQuote: (id: string, data: any) => request<{ success: boolean; quote: Quote; message: string }>(`/quotes/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteQuote: (id: string) => request<{ success: boolean; quote: Quote; message: string }>(`/quotes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  updateQuoteStatus: (id: string, status: string) => request<{ success: boolean; quote: Quote; message: string }>(`/quotes/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  convertQuoteToOrder: (id: string, data?: any) => request<{ success: boolean; message: string; data: any }>(`/quotes/${id}/convert-to-order`, { method: 'POST', body: JSON.stringify(data || {}) }),
  // 2026-10-17: `data` parametresi eklendi — sunucu artık faturalaştırmada
  // depo seçimini ZORUNLU kılıyor (firma tek depoluysa sunucu kendisi seçer).
  convertQuoteToInvoice: (id: string, data?: any) => request<{ success: boolean; message: string; data: any }>(`/quotes/${id}/convert-to-invoice`, { method: 'POST', body: JSON.stringify(data || {}) }),
  getOrders: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; orders: Order[] }>(`/quotes/orders/list${query}`);
  },
  getOrderById: (id: string) => request<{ success: boolean; order: Order }>(`/quotes/orders/${id}`),
  createOrder: (data: any) => request<{ success: boolean; order: Order; message: string }>('/quotes/orders', { method: 'POST', body: JSON.stringify(data) }),
  approveOrder: (id: string) => request<{ success: boolean; order: Order }>(`/quotes/orders/${encodeURIComponent(id)}/approve`, { method: 'POST' }),
  getOrderFulfillment: (id: string) => request<{ success: boolean; fulfillment: import('../types').OrderFulfillment }>(`/quotes/orders/${encodeURIComponent(id)}/fulfillment`),
  convertOrderToWaybill: (id: string, data: import('../types').OrderFulfillmentInput) =>
    request<{ success: boolean; waybill: Waybill }>(`/quotes/orders/${encodeURIComponent(id)}/convert-to-waybill`, { method: 'POST', body: JSON.stringify(data) }),
  convertOrderToInvoice: (id: string, data: import('../types').OrderFulfillmentInput) =>
    request<{ success: boolean; invoice: Invoice }>(`/quotes/orders/${encodeURIComponent(id)}/convert-to-invoice`, { method: 'POST', body: JSON.stringify(data) }),

  // Waybills
  getWaybills: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; waybills: Waybill[] }>(`/waybills${query}`);
  },
  createWaybill: (data: any) => request<{ success: boolean; waybill: Waybill; message: string }>('/waybills', { method: 'POST', body: JSON.stringify(data) }),
  shipQuote: (quoteId: string, warehouseId: string) => request<{ success: boolean; waybill: Waybill; message: string }>('/waybills/from-quote', { method: 'POST', body: JSON.stringify({ quoteId, warehouseId }) }),
  convertWaybillToInvoice: (id: string) => request<{ success: boolean; message: string; data: any }>(`/waybills/${id}/convert-to-invoice`, { method: 'POST' }),
  bulkWaybillToInvoice: (waybillIds: string[]) => request<{ success: boolean; message: string; data: any }>('/waybills/bulk-invoice', { method: 'POST', body: JSON.stringify({ waybillIds }) }),

  // Expenses
  getExpenses: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; expenses: Expense[]; templates?: Expense[]; summary: any }>(`/expenses${query}`);
  },
  getExpenseCategories: () => request<{ success: boolean; categories: ExpenseCategory[] }>('/expenses/categories'),
  getExpenseAssignments: () => request<{ success: boolean; employees: ExpenseAssignmentOption[]; projects: ExpenseAssignmentOption[] }>('/expenses/assignments'),
  updateExpenseAssignment: (id: string, data: { employeeId: string | null; costCenterId: string | null }) =>
    request<{ success: boolean; expense: Expense; message: string }>(`/expenses/${encodeURIComponent(id)}/assignment`, { method: 'PATCH', body: JSON.stringify(data) }),
  createExpenseCategory: (data: any) => request<{ success: boolean; category: ExpenseCategory; message: string }>('/expenses/categories', { method: 'POST', body: JSON.stringify(data) }),
  createExpense: (data: any) => request<{ success: boolean; expense: Expense; message: string }>('/expenses', { method: 'POST', body: JSON.stringify(data) }),
  runRecurrences: () =>
    request<{ success: boolean; message: string; result: { expensesGenerated: number; salariesGenerated: number; skipped: number; details: string[] } }>('/expenses/run-recurrences', { method: 'POST' }),
  setExpenseRecurrence: (id: string, data: { recurrence: { enabled: boolean; dayOfMonth: number } }) =>
    request<{ success: boolean; expense: Expense; message: string }>(`/expenses/${encodeURIComponent(id)}/recurrence`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteExpense: (id: string) => request<{ success: boolean; message: string }>(`/expenses/${id}`, { method: 'DELETE' }),

  // Users & RBAC
  getUsers: () => request<{ success: boolean; users: User[] }>('/users'),
  createUser: (data: any) => request<{ success: boolean; user: User; message: string }>('/users', { method: 'POST', body: JSON.stringify(data) }),
  updateUser: (id: string, data: any) => request<{ success: boolean; user: User; message: string }>(`/users/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteUser: (id: string) => request<{ success: boolean; message: string }>(`/users/${id}`, { method: 'DELETE' }),

  // ── Kullanıcı Görünürlük Kapsamı (2026-10-12) ─────────────────────────
  // Muhasebeci/personel için menü + hesap kısıtlaması. Kayıt yoksa her şey görünür.
  getUserScope: (userId: string) =>
    request<{ success: boolean; scope: UserVisibilityScope | null }>(`/v1/user-scopes?userId=${encodeURIComponent(userId)}`),
  getMyScope: () =>
    request<{ success: boolean; scope: UserVisibilityScope | null }>('/v1/user-scopes/me'),
  updateUserScope: (userId: string, data: Partial<UserVisibilityScope>) =>
    request<{ success: boolean; scope: UserVisibilityScope; message: string }>(`/v1/user-scopes/${encodeURIComponent(userId)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteUserScope: (userId: string) =>
    request<{ success: boolean; message: string }>(`/v1/user-scopes/${encodeURIComponent(userId)}`, { method: 'DELETE' }),

  // ── Fatura Serileri (2026-10-12) ─────────────────────────────────────
  // Fatura ekranında seri seçilir; numara o seriden gelir. Seri seçilmezse
  // eski tek sayaç kullanılır. Silme ucu YOKTUR; pasife alır.
  getInvoiceSeries: (params?: { type?: 'SALES' | 'PURCHASE'; activeOnly?: boolean }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; invoiceSeries: InvoiceSeries[] }>(`/v1/invoice-series${query}`);
  },
  getInvoicePreferences: (type: InvoiceDirection, userId?: string) =>
    request<{ success: true } & InvoiceFormOptions>(`/v1/invoices/preferences${userId ? `/${encodeURIComponent(userId)}` : ''}${buildQuery({ type })}`),
  saveInvoicePreferences: (type: InvoiceDirection, preferences: InvoicePreferenceSelection, userId?: string) =>
    request<{ success: true; message: string }>(`/v1/invoices/preferences${userId ? `/${encodeURIComponent(userId)}` : ''}`, {
      method: 'PUT', body: JSON.stringify({ type, ...preferences }),
    }),
  createInvoiceSeries: (data: Partial<InvoiceSeries>) =>
    request<{ success: boolean; invoiceSeries: InvoiceSeries; message: string }>('/v1/invoice-series', { method: 'POST', body: JSON.stringify(data) }),
  updateInvoiceSeries: (id: string, data: Partial<InvoiceSeries>) =>
    request<{ success: boolean; invoiceSeries: InvoiceSeries; message: string }>(`/v1/invoice-series/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteInvoiceSeries: (id: string) =>
    request<{ success: boolean; invoiceSeries: InvoiceSeries; message: string }>(`/v1/invoice-series/${id}`, { method: 'DELETE' }),

  // E-Invoice & E-Arşiv
  getEInvoiceXml: (invoiceId: string) => fetchXmlText(`/efatura/${invoiceId}/xml`, 'Fatura XML'),
  getHizliProviderDocuments: (section: import('../data/hizliBilisimNavigation').ElectronicDocumentSection, dates: { startDate: string; endDate: string }, signal?: AbortSignal) =>
    request<import('../data/hizliBilisimNavigation').HizliProviderDocumentList>(
      `/v1/e-documents/provider-list/${section}${buildQuery(dates)}`, { signal }),
  getHizliProviderDocumentVisual: (section: import('../data/hizliBilisimNavigation').ElectronicDocumentSection, uuid: string, signal?: AbortSignal) =>
    request<DocumentVisualResponse>(`/v1/e-documents/provider-list/${encodeURIComponent(section)}/${encodeURIComponent(uuid)}/visual`, { signal }),
  getErpInvoiceVisual: (id: string, signal?: AbortSignal) => request<DocumentVisualResponse>(`/v1/e-documents/erp-invoices/${encodeURIComponent(id)}/visual`, { signal }),
  getErpWaybillVisual: (id: string, signal?: AbortSignal) => request<DocumentVisualResponse>(`/v1/e-documents/erp-waybills/${encodeURIComponent(id)}/visual`, { signal }),
  getEInvoiceStatus: (invoiceId: string) => request<{ success: boolean; eInvoice: any }>(`/efatura/${invoiceId}/status`),

  // Batch Import
  previewProgramMigration: (kind: MigrationKind, input: MigrationInput, signal?: AbortSignal) =>
    request<MigrationPreview>(`/import/migration/${kind}/preview`, { method: 'POST', body: JSON.stringify(input), signal }),
  applyProgramMigration: (kind: MigrationKind, input: MigrationInput, revision: string) =>
    request<{ imported: number }>(`/import/migration/${kind}/apply`, { method: 'POST', body: JSON.stringify({ ...input, revision }) }),
  importCustomers: (rows: any[]) => request<{ success: boolean; message: string }>('/import/customers', { method: 'POST', body: JSON.stringify({ rows }) }),
  importProducts: (rows: any[]) => request<{ success: boolean; message: string }>('/import/products', { method: 'POST', body: JSON.stringify({ rows }) }),

  // Settings & Audit Logs
  getSettings: () => request<{ success: boolean; company: Company; sequences: any; settings: any }>('/settings'),
  getTenantInvoiceDefaults: () => request<{ success: boolean; settings: { defaultInvoicePrefix?: string } }>('/v1/e-invoice/settings'),
  getTenantHizliSettings: (signal?: AbortSignal) => request<{
    configured: boolean; settings: {
      providerId: string; environment: 'TEST' | 'PRODUCTION'; username?: string; encryptedPassword?: string;
      apiKeyEncrypted?: string; senderAliasGB?: string; senderAliasPK?: string;
    };
    hizliConnection?: { poolMatched: boolean; apiKeySource: 'company' | 'server' | 'missing'; secretKeyConfigured: boolean; webServiceConfigured: boolean };
  }>('/v1/e-invoice/settings', { signal }),
  syncTenantHizliPortfolio: () => request<{ success: boolean; changed: boolean; message: string }>('/v1/e-invoice/settings/portfolio-sync', { method: 'POST' }),
  setAutoTransfer: (enabled: boolean) => request<{ success: boolean; enabled: boolean; message: string }>('/v1/e-invoice/settings/auto-transfer', {
    method: 'POST', body: JSON.stringify({ enabled }),
  }),
  getAutoTransferPanel: (signal?: AbortSignal) => request<{ success: boolean; panel: import('../types/invoiceTransfer').AutoTransferPanel }>('/v1/e-documents/incoming/auto-transfer-panel', { signal }),
  runAutoTransferNow: () => request<{ success: boolean; ok: boolean; skipped?: boolean; imported: number; summary: string; panel?: import('../types/invoiceTransfer').AutoTransferPanel }>('/v1/e-documents/incoming/auto-transfer-run', { method: 'POST' }),
  saveTenantHizliSettings: (settings: {
    environment: 'TEST' | 'PRODUCTION';
    senderAliasGB: string; senderAliasPK: string; senderIdentifier?: string; senderTitle?: string;
  }) => request<{ success: boolean; message: string }>('/v1/e-invoice/settings', {
    method: 'PUT', body: JSON.stringify({ ...settings, providerId: 'HIZLI_TEKNOLOJI' }),
  }),
  getCompany: () => request<{ success: boolean; company: Company; sequences: any; settings: any }>('/settings'),
  updateCompany: (data: Partial<Company>) => request<{ success: boolean; company: Company; message: string }>('/settings/company', { method: 'PUT', body: JSON.stringify(data) }),

  updateSequences: (data: any) => request<{ success: boolean; message: string }>('/settings/sequences', { method: 'PUT', body: JSON.stringify({ sequences: data }) }),
  updateSystemSettings: (data: any) => request<{ success: boolean; settings: any; message: string }>('/settings/system', { method: 'PUT', body: JSON.stringify(data) }),
  createBackup: () => request<{ success: boolean; filename: string; message: string }>('/settings/backup', { method: 'POST' }),
  getAuditLogs: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; auditLogs: AuditLog[] }>(`/settings/audit-logs${query}`);
  },

  // Global Search (F10)
  globalSearch: (q: string, type: string = 'all') =>
    request<{ success: boolean; query: string; totalCount: number; categories: any[] }>(
      `/search?q=${encodeURIComponent(q)}&type=${encodeURIComponent(type)}`
    ),

  // Offline Sync
  syncOfflineBatch: (actions: any[]) => request<{ success: boolean; processed: number; message: string }>('/sync/batch', { method: 'POST', body: JSON.stringify({ actions }) }),

  // Form Designs
  getFormDesigns: (documentType?: string) => {
    const query = documentType ? `?documentType=${encodeURIComponent(documentType)}` : '';
    return request<{ success: boolean; formDesigns: any[]; total: number }>(`/form-designs${query}`);
  },
  getFormDesign: (id: string) =>
    request<{ success: boolean; formDesign: any }>(`/form-designs/${id}`),
  createFormDesign: (data: any) =>
    request<{ success: boolean; formDesign: any }>('/form-designs', { method: 'POST', body: JSON.stringify(data) }),
  updateFormDesign: (id: string, data: any) =>
    request<{ success: boolean; formDesign: any }>(`/form-designs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteFormDesign: (id: string) =>
    request<{ success: boolean; message: string }>(`/form-designs/${id}`, { method: 'DELETE' }),
  setDefaultFormDesign: (id: string) =>
    request<{ success: boolean; message: string }>(`/form-designs/${id}/default`, { method: 'POST' }),
  duplicateFormDesign: (id: string) =>
    request<{ success: boolean; formDesign: any }>(`/form-designs/${id}/duplicate`, { method: 'POST' }),
  exportFormDesign: (id: string) =>
    request<any>(`/form-designs/${id}/export`),
  importFormDesign: (data: any) =>
    request<{ success: boolean; formDesign: any }>('/form-designs/import', { method: 'POST', body: JSON.stringify(data) }),

  // FAZ 25.3-A: Fatura Tasarım Modülü (Invoice Design)
  getInvoiceDesigns: () =>
    request<{ success: boolean; invoiceDesigns: any[]; total: number }>('/invoice-designs'),
  getInvoiceDesign: (id: string) =>
    request<{ success: boolean; invoiceDesign: any }>(`/invoice-designs/${id}`),
  createInvoiceDesign: (data: any) =>
    request<{ success: boolean; invoiceDesign: any }>('/invoice-designs', { method: 'POST', body: JSON.stringify(data) }),
  updateInvoiceDesign: (id: string, data: any) =>
    request<{ success: boolean; invoiceDesign: any }>(`/invoice-designs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteInvoiceDesign: (id: string) =>
    request<{ success: boolean; message: string }>(`/invoice-designs/${id}`, { method: 'DELETE' }),
  setDefaultInvoiceDesign: (id: string) =>
    request<{ success: boolean; message: string }>(`/invoice-designs/${id}/set-default`, { method: 'POST' }),

  // FAZ 25.3-B: Rapor Tasarım Merkezi (Report Design)
  getReportDesigns: () =>
    request<{ success: boolean; reportDesigns: any[]; total: number; error?: string }>('/report-designs'),
  getReportDesign: (id: string) =>
    request<{ success: boolean; reportDesign: any; error?: string }>(`/report-designs/${id}`),
  createReportDesign: (data: any) =>
    request<{ success: boolean; reportDesign: any; error?: string }>('/report-designs', { method: 'POST', body: JSON.stringify(data) }),
  updateReportDesign: (id: string, data: any) =>
    request<{ success: boolean; reportDesign: any; error?: string }>(`/report-designs/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteReportDesign: (id: string) =>
    request<{ success: boolean; message: string; error?: string }>(`/report-designs/${id}`, { method: 'DELETE' }),

  // Multi-Tenant & Company Management
  getCompanies: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{
      success: boolean;
      companies: Tenant[];
      activeCompanyId: string;
      kpis: {
        totalCompanies: number;
        activeCompanies: number;
        passiveCompanies: number;
        trialCompanies: number;
        expiringSoon: number;
        expiredCompanies: number;
        totalActiveUsers: number;
        newThisMonth: number;
        totalMRR: number;
      };
    }>(`/admin/companies${query}`);
  },
  getCompanyDetail: (id: string) =>
    request<{
      success: boolean;
      company: Tenant;
      details: {
        users: User[];
        auditLogs: AuditLog[];
        sessions: any[];
        warehouses: any[];
        cashRegisters: any[];
        bankAccounts: any[];
        hizliIntegration: CompanyHizliIntegration;
      };
    }>(`/admin/companies/${id}`),
  getTenantHizliConnection: (signal?: AbortSignal) =>
    request<{ success: boolean; hizliIntegration: CompanyHizliIntegration }>('/v1/e-invoice/settings/hizli-connection', { signal }),
  saveTenantHizliConnection: (input: HizliWsConnectionInput, signal?: AbortSignal) =>
    request<{ success: boolean; message: string; hizliIntegration: CompanyHizliIntegration }>(
      '/v1/e-invoice/settings/hizli-connection', { method: 'POST', body: JSON.stringify(input), signal }),
  saveCompanyHizliConnection: (id: string, input: HizliWsConnectionInput, signal?: AbortSignal) =>
    request<{ success: boolean; message: string; hizliIntegration: CompanyHizliIntegration }>(
      `/admin/companies/${encodeURIComponent(id)}/hizli-ws-connection`, { method: 'POST', body: JSON.stringify(input), signal }),
  syncCompanyHizliIntegration: (id: string) => request<{ success: boolean; changed: boolean; message: string; hizliIntegration: CompanyHizliIntegration }>(
    `/admin/companies/${encodeURIComponent(id)}/hizli-portfolio-sync`, { method: 'POST' }),
  createCompany: (data: any) =>
    request<{ success: boolean; company: Tenant; message: string }>('/admin/companies', { method: 'POST', body: JSON.stringify(data) }),
  updateAdminCompany: (id: string, data: any) =>
    request<{ success: boolean; company: Tenant; message: string }>(`/admin/companies/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  updateCompanyStatus: (id: string, status: string) =>
    request<{ success: boolean; company: Tenant; message: string }>(`/admin/companies/${id}/status`, { method: 'POST', body: JSON.stringify({ status }) }),
  updateCompanyServices: (id: string, data: { action: string; serviceCode: string; startDate?: string; endDate?: string; limit?: number; notes?: string }) =>
    request<{ success: boolean; company: Tenant; message: string }>(`/admin/companies/${id}/services`, { method: 'POST', body: JSON.stringify(data) }),
  updateCompanyLicense: (id: string, data: any) =>
    request<{ success: boolean; company: Tenant; message: string }>(`/admin/companies/${id}/license`, { method: 'POST', body: JSON.stringify(data) }),
  adminSwitchCompany: (id: string) =>
    request<{ success: boolean; activeCompanyId: string; company: Tenant; message: string }>(`/admin/companies/${id}/switch`, { method: 'POST' }),
  deleteCompany: (id: string, data: { confirmCode: string; hardDelete?: boolean }) =>
    request<{ success: boolean; message: string }>(`/admin/companies/${id}/delete`, { method: 'POST', body: JSON.stringify(data) }),
  bulkCompanyAction: (data: { companyIds: string[]; action: string; serviceCode?: string }) =>
    request<{ success: boolean; message: string }>('/admin/companies/bulk-action', { method: 'POST', body: JSON.stringify(data) }),

  // Admin User Management & Security
  getAdminUsers: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; users: User[]; totalUsers: number; activeUsers: number }>(`/admin/users${query}`);
  },
  getAdminUser: (id: string) =>
    request<{ success: boolean; user: User; sessions: any[] }>(`/admin/users/${id}`),
  createAdminUser: (data: any) =>
    request<{ success: boolean; user: User; resetLink?: string; message: string }>('/admin/users', { method: 'POST', body: JSON.stringify(data) }),
  updateAdminUser: (id: string, data: any) =>
    request<{ success: boolean; user: User; message: string }>(`/admin/users/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  toggleUserStatus: (id: string, active: boolean) =>
    request<{ success: boolean; user: User; message: string }>(`/admin/users/${id}/toggle-status`, { method: 'POST', body: JSON.stringify({ active }) }),
  resetUserPassword: (id: string, newPassword?: string) =>
    request<{ success: boolean; token?: string; resetLink?: string; message: string }>(`/admin/users/${id}/reset-password`, { method: 'POST', body: JSON.stringify({ newPassword }) }),
  revokeUserSessions: (id: string) =>
    request<{ success: boolean; message: string }>(`/admin/users/${id}/revoke-sessions`, { method: 'POST' }),
  deleteAdminUser: (id: string) =>
    request<{ success: boolean; message: string }>(`/admin/users/${id}`, { method: 'DELETE' }),

  // Service & Plan Catalogs
  getServiceCatalog: () =>
    request<{ success: boolean; services: any[] }>('/admin/services'),
  getPlanCatalog: () =>
    request<{ success: boolean; plans: any[] }>('/admin/services/plans'),
  savePlanCatalog: (data: any) =>
    request<{ success: boolean; plan: any; message: string }>('/admin/services/plans', { method: 'POST', body: JSON.stringify(data) }),

  // Legacy Tenant Aliases
  getTenants: (params?: any) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{
      success: boolean;
      tenants: Tenant[];
      activeTenantId: string;
      summary: {
        totalTenants: number;
        activeTenants: number;
        trialTenants: number;
        totalCredits: number;
        totalUsers: number;
        totalMRR: number;
      };
    }>(`/tenants${query}`);
  },
  getTenant: (id: string) =>
    request<{ success: boolean; tenant: Tenant }>(`/tenants/${id}`),
  createTenant: (data: any) =>
    request<{ success: boolean; tenant: Tenant; message: string }>('/tenants', { method: 'POST', body: JSON.stringify(data) }),
  updateTenant: (id: string, data: any) =>
    request<{ success: boolean; tenant: Tenant; message: string }>(`/tenants/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  addTenantCredits: (id: string, amount: number, notes?: string) =>
    request<{ success: boolean; tenant: Tenant; newCredits: number; message: string }>(`/tenants/${id}/credits`, { method: 'POST', body: JSON.stringify({ amount, notes }) }),
  switchTenant: (id: string) =>
    request<{ success: boolean; activeTenant: Tenant; message: string }>(`/tenants/${id}/switch`, { method: 'POST' }),
  deleteTenant: (id: string) =>
    request<{ success: boolean; message: string }>(`/tenants/${id}`, { method: 'DELETE' }),

  // Hızlı Teknoloji e-Connect Özel Entegratör API
  getHizliConfig: () =>
    request<{ success: boolean; config: any }>('/efatura/hizli/config'),
  // 2026-09-12: Yanıt artık hash DÖNDÜRMEZ (secretKey ile üretilen değerler
  // frontend'e taşınmaz). Yalnız "hash üretildi mi" bilgisi döner.
  encryptHizliCredentials: (data: { secretKey: string; username: string; password: string; isTest?: boolean }) =>
    request<{ success: boolean; hashesObtained?: boolean; isTestMode?: boolean; message?: string }>('/efatura/hizli/encrypt', { method: 'POST', body: JSON.stringify(data) }),
  testHizliConnection: (data?: any) =>
    request<{ success: boolean; token?: string; expireDate?: string; message: string }>('/efatura/hizli/test-connection', { method: 'POST', body: JSON.stringify(data || {}) }),
  checkGibUser: (vkn: string) =>
    request<{ success: boolean; isEInvoiceUser: boolean; title?: string; aliasPk?: string; aliasGb?: string; message?: string }>('/efatura/hizli/check-gib-user', { method: 'POST', body: JSON.stringify({ vkn }) }),
  /**
   * Mükellefiyet sorgusu — GERÇEK uç (kiracı bazlı token, önbellekli).
   * 2026-09-25: E-Dönüşüm Merkezi'nin kullandığı uydurma `checkHizliGibUser`
   * kaldırıldı; bu uç onun yerine geçer.
   * `taxpayer.isEInvoiceUser` ÜÇ DEĞERLİDİR: true / false / null (doğrulanamadı).
   */
  checkTaxpayerV1: (vkn: string, force = false) =>
    request<{
      success: boolean;
      taxpayer: {
        identifier: string;
        title: string;
        isEInvoiceUser: boolean;
        isEDespatchUser?: boolean;
        aliasGB?: string;
        aliasPK?: string;
        lastCheckedAt?: string;
        expiresAt?: string;
      };
    }>(`/v1/taxpayers/check?vkn=${encodeURIComponent(vkn)}${force ? '&force=true' : ''}`),
  checkTaxpayer: (vkn: string) =>
    request<{
      success: boolean;
      // 2026-09-12: Mükellefiyet alanları ÜÇ DEĞERLİ — true (mükellef),
      // false (değil), null (DOĞRULANAMADI: yerel kayıt var ama GİB durumu
      // bilinmiyor). Uydurma yerine "bilinmiyor" döndürüldüğü için tüketici
      // null'ı ayrı ele almalıdır.
      source?: 'GIB_ONLINE' | 'YEREL_KAYIT' | null;
      taxpayer: {
        vkn: string;
        title: string;
        isEInvoiceUser: boolean | null;
        isEArchiveUser: boolean | null;
        firstRegistrationDate?: string | null;
        aliases: Array<{ alias: string; type: 'GB' | 'PK'; creationDate?: string }>;
        taxOffice?: string;
        address?: string;
        city?: string;
        district?: string;
      } | null;
      message?: string;
    }>(`/efatura/taxpayer-check/${vkn}`),
  getHizliCredits: () =>
    request<{ success: boolean; totalCredits: number; remainingCredits: number; message: string }>('/efatura/hizli/credits'),
  sendHizliInvoice: (invoiceId: string) =>
    request<{
      success: boolean;
      uuid: string;
      invoiceNumber?: string;
      gibStatusCode?: string | number;
      gibStatusDescription?: string;
      message: string;
    }>('/efatura/hizli/send-invoice', { method: 'POST', body: JSON.stringify({ invoiceId }) }),
  batchSendEInvoices: (invoiceIds: string[]) =>
    request<{ success: boolean; message: string; sentCount: number; results: any[] }>('/efatura/batch-send', {
      method: 'POST',
      body: JSON.stringify({ invoiceIds }),
    }),
  batchSyncEInvoiceStatus: (invoiceIds?: string[]) =>
    request<{ success: boolean; message: string; syncedCount: number; updated: any[] }>('/efatura/batch-status-sync', {
      method: 'POST',
      body: JSON.stringify({ invoiceIds: invoiceIds || [] }),
    }),
  // 2026-09-25: SENDING kilitli faturaları sağlayıcıyla mutabık kılar.
  // Belge GÖNDERMEZ; yalnız sorgular. Zarf GİB'e iletildiyse (1300) kaydı
  // SENT'e çeker, aksi halde DOKUNMAZ. `result` alanı üç durumludur:
  // FOUND (düzeldi) / AT_PROVIDER (işlemde) / NOT_FOUND (sağlayıcı tanımıyor)
  // / QUERY_FAILED (sorgu yapılamadı — 'yok' DEĞİLDİR).
  reconcileSendingInvoices: (invoiceIds?: string[]) =>
    request<{
      success: boolean;
      message: string;
      checkedCount: number;
      reconciledCount: number;
      atProviderCount: number;
      notFoundCount: number;
      results: Array<{
        invoiceId: string;
        invoiceNo: string;
        result: 'FOUND' | 'AT_PROVIDER' | 'NOT_FOUND' | 'QUERY_FAILED' | 'NO_UUID' | 'SKIPPED';
        previousStatus: string;
        newStatus?: string;
        gibStatus?: string;
        message: string;
      }>;
    }>('/efatura/reconcile-sending', {
      method: 'POST',
      body: JSON.stringify({ invoiceIds: invoiceIds || [] }),
    }),
  // 2026-09-25: SENDING kilidini KONTROLLÜ serbest bırakır. Sunucu, serbest
  // bırakmadan ÖNCE sağlayıcıya taze sorgu yapar: belge işlemdeyse reddeder,
  // bulunduysa SENT yazar, yalnız "bulunamadı" hâlinde ERROR'a çeker.
  // `reason` zorunludur ve denetim kaydına geçer.
  releaseSendingInvoice: (invoiceId: string, reason: string) =>
    request<{
      success: boolean;
      released: boolean;
      reconciled: boolean;
      previousStatus?: string;
      newStatus?: string;
      message: string;
      outcome?: any;
    }>('/efatura/release-sending', {
      method: 'POST',
      body: JSON.stringify({ invoiceId, reason }),
    }),
  getIncomingEInvoices: () =>
    request<{ success: boolean; incomingInvoices: Invoice[] }>('/efatura/incoming'),
  convertIncomingToPurchase: (id: string, options?: { warehouseId?: string; updateStock?: boolean }) =>
    request<{ success: boolean; message: string }>(`/efatura/incoming/${id}/convert-to-purchase`, {
      method: 'POST',
      body: JSON.stringify(options || {}),
    }),
  // 2026-09-16: Gövde sözleşmeye uyduruldu (docs/43). Sunucu `Documents[]` için
  // gereken DocumentId/DocumentDate'i yerel kayıttan türetir; istemci yalnız
  // belge kimliği + yanıt kodu + neden gönderir.
  sendIncomingCommercialResponse: (data: { uuid: string; responseType: 'KABUL' | 'RED'; reason?: string }) =>
    request<{ success: boolean; message: string }>('/efatura/hizli/application-response', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // ───────────────────────────────────────────────────────────────────────────
  // GELEN ELEKTRONİK BELGELER — /api/v1/e-documents/incoming* (2026-09-28)
  //
  // Üç aşamalı akış: senkron (çeker) → plan (önerir, YAZMAZ) → onay (hareket
  // ettirir). Stok ve cari YALNIZ onay çağrısında değişir; bu yüzden burada
  // "sync sonrası stok güncellenir" gibi bir varsayım YAPILMAMALIDIR.
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Gelen e-Faturaları listeler (sayfalanmış + süzgeçli).
   *
   * ⚠️ `statusCounts` SÜZGEÇTEN ÖNCE hesaplanır: sekme rozetleri "toplamda kaç
   * belge şu durumda" sorusunu yanıtlar. Süzgeçten sonra hesaplansaydı bir
   * sekmeye geçildiğinde diğer sayaçlar sıfırlanır ve kalan iş görünmezdi.
   */
  getIncomingDocuments: (params?: {
    page?: number;
    limit?: number;
    status?: string;
    search?: string;
    documentType?: string;
    startDate?: string;
    endDate?: string;
    supplierTaxNumber?: string;
    documentNo?: string;
    ettn?: string;
  }, signal?: AbortSignal) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{
      success: boolean;
      data: IncomingInvoice[];
      statusCounts: StatusCounts;
      pagination: { total: number; page: number; limit: number; totalPages: number };
    }>(`/v1/e-documents/incoming/list${query}`, { signal });
  },

  /** Detay ekranı verisi (Belge + Kalemler sekmeleri). SALT OKUNUR. */
  getIncomingDocumentDetail: (id: string) =>
    request<{ success: boolean; record: IncomingInvoice; document: ParsedUblDocument }>(
      `/v1/e-documents/incoming/${id}/detail`
    ),

  getIncomingTransferPreview: (filters: { startDate: string; endDate: string; supplier: string; documentNo: string; page: number } | { ids: string }, signal?: AbortSignal) =>
    request<{ success: boolean; data: import('../types/invoiceTransfer').IncomingTransferPreview[]; total: number; pageSize: number }>(
      `/v1/e-documents/incoming/bulk-preview${buildQuery(filters)}`, { signal }
    ),

  bulkTransferIncoming: (documents: { id: string; revision: string }[]) =>
    request<{ success: boolean; results: import('../types/invoiceTransfer').IncomingTransferResult[] }>(
      '/v1/e-documents/incoming/bulk-transfer', { method: 'POST', body: JSON.stringify({ documents }) }
    ),

  /** Ham UBL XML. `pretty` verilirse sunucu girintiler (içerik değişmez). */
  getIncomingDocumentXml: (id: string, pretty = true) =>
    request<{ success: boolean; xml: string; formatted: boolean; reason?: string }>(
      `/v1/e-documents/incoming/${id}/xml${pretty ? '?pretty=1' : ''}`
    ),

  /** Belgenin XML'i ve gömülü XSLT'si (yoksa nötr standart XSLT). */
  getIncomingDocumentVisual: (id: string, signal?: AbortSignal) =>
    request<DocumentVisualResponse>(
      `/v1/e-documents/incoming/${id}/visual`, { signal }
    ),

  /** İrsaliye detayı. SALT OKUNUR. */
  getIncomingDespatchDetail: (id: string) =>
    request<{ success: boolean; record: IncomingDespatch; document: ParsedUblDocument }>(
      `/v1/e-documents/incoming-despatches/${id}/detail`
    ),

  /** İrsaliye ham XML'i. */
  getIncomingDespatchXml: (id: string, pretty = true) =>
    request<{ success: boolean; xml: string; formatted: boolean; reason?: string }>(
      `/v1/e-documents/incoming-despatches/${id}/xml${pretty ? '?pretty=1' : ''}`
    ),

  /** İrsaliye A4 görünümü. */
  getIncomingDespatchVisual: (id: string, signal?: AbortSignal) =>
    request<DocumentVisualResponse>(
      `/v1/e-documents/incoming-despatches/${id}/visual`, { signal }
    ),

  /**
   * Belgenin İNCELENDİĞİNİ işaretler — malî etkisi yoktur.
   * "Yeni" → "Eşleştirme Bekliyor" geçişini sağlar.
   */
  markIncomingDocumentReviewed: (id: string) =>
    request<{ success: boolean; invoice: IncomingInvoice }>(
      `/v1/e-documents/incoming/${id}/reviewed`,
      { method: 'POST' }
    ),

  /** İrsaliye inceleme işareti — malî etkisi yoktur. */
  markIncomingDespatchReviewed: (id: string) =>
    request<{ success: boolean; despatch: IncomingDespatch }>(
      `/v1/e-documents/incoming-despatches/${id}/reviewed`,
      { method: 'POST' }
    ),

  /**
   * Entegratörden gelen faturaları çeker. STOK/CARİ DEĞİŞMEZ.
   *
   * 2026-09-29 — Tarih aralığı ön ayarı (`preset`) sunucuya gönderilir; sunucu
   * aralığı kendisi hesaplar ve sınırlar. `startDate` yalnız eski imzayla
   * uyumluluk ve `CUSTOM` için gönderilir.
   */
  syncIncomingDocuments: (aralik?: SyncRangeInput | string, signal?: AbortSignal) =>
    request<{
      success: boolean;
      message: string;
      result: SyncSummary;
    }>('/v1/e-documents/incoming/sync', {
      method: 'POST',
      signal,
      body: JSON.stringify(typeof aralik === 'string' ? { startDate: aralik } : aralik || {}),
    }),

  /** Onay ekranı verisi — SALT OKUNUR, hiçbir kayıt açmaz. */
  getIncomingDocumentPlan: (id: string) =>
    request<{ success: boolean; plan: IngestionPlan }>(`/v1/e-documents/incoming/${id}/plan`),

  /**
   * Dövizli gelen faturanın TL'ye çevrilmesi için GERÇEK TCMB kurunu getirir.
   *
   * ⚠️ SALT OKUNUR — belgeye dokunmaz, hiçbir şey yazmaz.
   * ⚠️ `success:false` dönebilir (sağlayıcı kur vermezse). Bu durumda kur
   * UYDURULMAZ; arayüz "içeri al" düğmesini kapalı tutmalıdır. Varsayılan bir
   * kur kullanmak, 1 USD = 1 TL gibi sessiz bir muhasebe hatası demek olurdu.
   */
  getIncomingExchangeRate: (id: string, type: 'AlisKur' | 'SatisKur' = 'SatisKur') =>
    request<{
      success: boolean;
      isForeign?: boolean;
      currency?: string;
      rate?: number;
      rateType?: string;
      rateDate?: string;
      source?: string;
      documentPayable?: number;
      payableInTry?: number;
      cashRegister?: { id: string; name: string; code: string; currency: string; exists: boolean };
      message?: string;
    }>(`/v1/e-documents/incoming/${id}/exchange-rate?type=${type}`),

  /**
   * Gelen faturayı ONAYLANAN eşleştirmelerle alış faturasına dönüştürür.
   * Stok girişi ve tedarikçi borcu yalnız burada oluşur.
   */
  convertIncomingDocument: (
    id: string,
    decisions?: {
      supplierId?: string;
      splitCashPayments?: { cashRegisterId: string; amount: number }[];
      createSupplier?: boolean;
      lines?: Array<{
        lineNo: string; productId?: string; createProduct?: boolean;
        /** 2026-12-22: Onay ekranındaki lot/seri düzeltmeleri (belgedekini ezer). */
        lotNo?: string; serialNumbers?: string[]; expiryDate?: string; productionDate?: string;
      }>;
      /**
       * Dövizli belgede ZORUNLU: gerçek TCMB kuru. Gönderilmezse sunucu
       * içeri almayı durdurur — varsayılan kur atanmaz (uydurma kur yasağı).
       */
      currencyConversion?: {
        documentCurrency: string;
        exchangeRate: number;
        rateDate?: string;
        rateSource?: string;
      };
    }
  ) =>
    request<{ success: boolean; message: string; invoice: Invoice }>(
      `/v1/e-documents/incoming/${id}/convert`,
      { method: 'POST', body: JSON.stringify(decisions || {}) }
    ),

  /** Gelen faturayı kabul/red olarak yanıtlar (GİB'e ticari yanıt). */
  respondIncomingDocument: (id: string, data: { action: 'ACCEPTED' | 'REJECTED'; reason?: string }) =>
    request<{ success: boolean; message: string; invoice: IncomingInvoice }>(
      `/v1/e-documents/incoming/${id}/respond`,
      { method: 'POST', body: JSON.stringify(data) }
    ),

  /**
   * Gelen e-İrsaliyeleri listeler.
   *
   * 2026-09-28: Sayfalama sözleşmesi gelen e-Fatura ucuyla eşitlendi
   * (`page/limit/total/totalPages`). Önceden uç TÜM listeyi döndürüyordu.
   */
  getIncomingDespatches: (params?: {
    page?: number;
    limit?: number;
    status?: string;
    search?: string;
    startDate?: string;
    endDate?: string;
    supplierTaxNumber?: string;
    documentNo?: string;
    ettn?: string;
  }, signal?: AbortSignal) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{
      success: boolean;
      data: IncomingDespatch[];
      incomingDespatches: IncomingDespatch[];
      statusCounts: StatusCounts;
      pagination: { total: number; page: number; limit: number; totalPages: number };
      total: number;
    }>(`/v1/e-documents/incoming-despatches/list${query}`, { signal });
  },

  /** Entegratörden gelen irsaliyeleri çeker. STOK/CARİ DEĞİŞMEZ. */
  syncIncomingDespatches: (aralik?: SyncRangeInput | string, signal?: AbortSignal) =>
    request<{
      success: boolean;
      message: string;
      result: SyncSummary;
    }>('/v1/e-documents/incoming-despatches/sync', {
      method: 'POST',
      signal,
      body: JSON.stringify(typeof aralik === 'string' ? { startDate: aralik } : aralik || {}),
    }),

  /** İrsaliye eşleştirme planı — SALT OKUNUR. */
  getIncomingDespatchPlan: (id: string) =>
    request<{ success: boolean; plan: IngestionPlan }>(`/v1/e-documents/incoming-despatches/${id}/plan`),

  /**
   * Onaylanan irsaliye için STOK GİRİŞİ oluşturur.
   * ⚠️ CARİ BORÇ OLUŞMAZ — irsaliye mali belge değildir; borç satıcı
   * faturasıyla doğar. Mesaj bu yüzden bunu açıkça söyler.
   */
  approveIncomingDespatch: (
    id: string,
    decisions?: {
      supplierId?: string;
      createSupplier?: boolean;
      lines?: Array<{
        lineNo: string; productId?: string; createProduct?: boolean;
        lotNo?: string; serialNumbers?: string[]; expiryDate?: string; productionDate?: string;
      }>;
    }
  ) =>
    request<{ success: boolean; message: string; despatch: IncomingDespatch; movements: any[] }>(
      `/v1/e-documents/incoming-despatches/${id}/approve`,
      { method: 'POST', body: JSON.stringify(decisions || {}) }
    ),

  /** Gelen irsaliyeyi reddeder — stok hareketi oluşmaz. */
  rejectIncomingDespatch: (id: string, reason: string) =>
    request<{ success: boolean; message: string; despatch: IncomingDespatch }>(
      `/v1/e-documents/incoming-despatches/${id}/reject`,
      { method: 'POST', body: JSON.stringify({ reason }) }
    ),


  // Hızlı Bilişim Müşteri & Üye Entegrasyonu
  getHizliCustomers: (params?: { status?: string; search?: string }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{
      success: boolean;
      customers: ExternalCustomer[];
      kpis: {
        total: number;
        new: number;
        imported: number;
        userCreated: number;
        matched: number;
        error: number;
      };
      settings?: HizliBilisimSettings;
    }>(`/admin/hizli-bilisim/customers${query}`);
  },
  getHizliCustomer: (id: string) =>
    request<{
      success: boolean;
      customer: ExternalCustomer;
      linkedCompany?: Tenant;
      linkedUser?: Pick<User, 'id' | 'username' | 'fullName' | 'role' | 'active'>;
      duplicateCheck?: any;
    }>(`/admin/hizli-bilisim/customers/${id}`),
  syncHizliCustomerSettings: (id: string) => request<{ success: boolean; changed: boolean; message: string }>(
    `/admin/hizli-bilisim/customers/${encodeURIComponent(id)}/portfolio-sync`, { method: 'POST' }),
  syncHizliCustomers: () =>
    request<{
      success: boolean;
      checked: number;
      updated: number;
      unchanged: number;
      failed: number;
      hatalar: { vkn: string; sinif?: string }[];
      bos: boolean;
      message: string;
    }>('/admin/hizli-bilisim/sync', { method: 'POST' }),

  // 2026-10-01 — İlk mükellef bootstrap akışı.
  // `sorgula` YAZMAZ (yalnız önizleme), `ekle` MUTASYON'dur (onay sonrası).
  sorgulaHizliMukellef: (vknTckn: string) =>
    request<{
      success: boolean;
      durum: 'BULUNDU' | 'BULUNAMADI' | 'HATA' | 'GECERSIZ';
      musteri?: ExternalCustomer;
      mevcutKayit?: boolean;
      mevcutId?: string;
      hataSinifi?: string;
      message: string;
    }>('/admin/hizli-bilisim/customers/sorgula', { method: 'POST', body: JSON.stringify({ vknTckn }) }),

  ekleHizliMukellef: (vknTckn: string) =>
    request<{
      success: boolean;
      durum: 'EKLENDI' | 'MEVCUT' | 'BULUNAMADI' | 'HATA' | 'GECERSIZ';
      customer?: ExternalCustomer;
      message: string;
    }>('/admin/hizli-bilisim/customers/ekle', { method: 'POST', body: JSON.stringify({ vknTckn }) }),
  previewHizliPortfolio: (taxIds: string[]) => request<{ success: boolean; results: { taxId: string; success: boolean; durum: string; message: string; musteri?: ExternalCustomer; mevcutKayit?: boolean }[] }>('/admin/hizli-bilisim/customers/portfolio-preview', { method: 'POST', body: JSON.stringify({ taxIds }) }),
  getHizliDealerPortfolio: (start = 0, search = '') => request<{ success: boolean; total: number; filtered: number; customers: { externalId: string; taxNumber: string; companyName: string; city: string; dealerName: string; isActive: boolean; existing: boolean }[] }>(`/admin/hizli-bilisim/customers/dealer-portfolio${buildQuery({ start, length: 50, search })}`),
  connectHizliPortal: (username: string, password: string) => request<{ success: boolean; verificationRequired: boolean }>('/admin/hizli-bilisim/portal/connect', { method: 'POST', body: JSON.stringify({ username, password }) }),
  verifyHizliPortal: (code: string) => request<{ success: boolean; verificationRequired: boolean }>('/admin/hizli-bilisim/portal/verify', { method: 'POST', body: JSON.stringify({ code }) }),
  importHizliDealerCustomers: (taxIds: string[]) => request<{ success: boolean; results: { taxId: string; success: boolean; message: string }[] }>('/admin/hizli-bilisim/customers/dealer-import', { method: 'POST', body: JSON.stringify({ taxIds }) }),
  convertHizliToCompany: (data: {
    customerId: string;
    planIds: string[];
    plan?: string;
    isTrial?: boolean;
    trialDays?: number;
    createAdminUser?: boolean;
    customAdminFullName?: string;
    customAdminEmail?: string;
    customAdminPhone?: string;
  }) =>
    request<{
      success: boolean;
      company: Tenant;
      hizliIntegration: CompanyHizliIntegration;
      user?: User;
      mailStatus?: 'SENT' | 'QUEUED' | 'FAILED';
      message: string;
    }>('/admin/hizli-bilisim/create-company', { method: 'POST', body: JSON.stringify(data) }),
  createHizliUser: (data: { customerId: string }) =>
    request<{
      success: boolean;
      user: User;
      mailStatus: 'SENT' | 'QUEUED' | 'FAILED';
      message: string;
    }>('/admin/hizli-bilisim/create-user', { method: 'POST', body: JSON.stringify(data) }),
  matchHizliCompany: (data: { customerId: string; companyId: string }) =>
    request<{ success: boolean; message: string; hizliIntegration: CompanyHizliIntegration }>('/admin/hizli-bilisim/match-company', { method: 'POST', body: JSON.stringify(data) }),
  bulkConvertHizli: (data: { customerIds: string[]; planIds: string[]; plan?: string; createAdminUser?: boolean }) =>
    request<{
      success: boolean;
      processed: number;
      successCount: number;
      errors: string[];
      message: string;
    }>('/admin/hizli-bilisim/bulk-convert', { method: 'POST', body: JSON.stringify(data) }),
  testHizliIntegration: () =>
    request<{
      success: boolean;
      serverReachable: boolean;
      authSuccess: boolean;
      // 2026-09-12: backend bu alanı ölçmez; her zaman `null` döner
      // ("ölçülmedi"). Eski `totalRemoteCount` alanı da kaldırıldı — sabit VKN
      // listesinin uzunluğunu "uzak kayıt sayısı" diye raporluyordu.
      customerServiceAvailable: boolean | null;
      message: string;
      latencyMs: number;
    }>('/admin/hizli-bilisim/test-connection', { method: 'POST' }),
  getHizliIntegrationStats: () =>
    request<{
      success: boolean;
      stats: any;
      logs: IntegrationSyncLog[];
      settings?: HizliBilisimSettings;
    }>('/admin/hizli-bilisim/stats'),

  // Hızlı Bilişim Bayi / Mükellef Yönetimi (Plan B)
  getHizliDealers: () =>
    request<{
      success: boolean;
      dealers: Array<{
        id: string;
        companyName: string;
        title: string;
        taxNumber: string;
        taxOffice: string;
        contactName: string;
        phone: string;
        email: string;
        city: string;
        district: string;
        customerType: string;
        status: string;
        wsUsername: string;
        hasWsPassword: boolean;
        connectionStatus: 'ACTIVE' | 'ERROR' | 'PENDING';
        tokenStatus: 'VALID' | 'EXPIRING' | 'EXPIRED' | 'NONE';
        tokenExpiresAt: string | null;
        lastLoginAt: string | null;
        isbeyStatus: 'ACTIVE' | 'PENDING' | 'NONE';
        isbeyCompanyId: string | null;
        createdAt: string;
      }>;
      kpis: {
        total: number;
        activeIntegration: number;
        tokenIssue: number;
        pendingSetup: number;
      };
    }>('/admin/hizli-bilisim/dealers'),

  testDealerConnection: (data: { id?: string; wsUsername?: string; wsPassword?: string }) =>
    request<{
      success: boolean;
      message: string;
      expiresAt?: string;
    }>('/admin/hizli-bilisim/dealers/test-connection', { method: 'POST', body: JSON.stringify(data) }),

  refreshDealerToken: (id: string) =>
    request<{
      success: boolean;
      message: string;
      expiresAt?: string;
    }>(`/admin/hizli-bilisim/dealers/${id}/refresh-token`, { method: 'POST' }),

  createHizliDealer: (data: {
    companyName: string;
    title?: string;
    taxNumber: string;
    taxOffice?: string;
    contactName?: string;
    phone?: string;
    email?: string;
    city?: string;
    district?: string;
    address?: string;
    wsUsername?: string;
    wsPassword?: string;
    createIsbeyAccount?: boolean;
  }) =>
    request<{
      success: boolean;
      message: string;
      dealerId?: string;
      connectionStatus?: string;
    }>('/admin/hizli-bilisim/dealers', { method: 'POST', body: JSON.stringify(data) }),

  updateHizliDealer: (id: string, data: any) =>
    request<{
      success: boolean;
      message: string;
    }>(`/admin/hizli-bilisim/dealers/${id}`, { method: 'PUT', body: JSON.stringify(data) }),

  getHizliDealerLogs: () =>
    request<{
      success: boolean;
      logs: Array<{
        id: string;
        provider: string;
        action: string;
        username: string;
        details: string;
        status: 'SUCCESS' | 'ERROR';
        errorMessage?: string;
        createdAt: string;
      }>;
    }>('/admin/hizli-bilisim/dealers/logs'),
  updateHizliIntegrationSettings: (data: Partial<HizliBilisimSettings>) =>
    request<{ success: boolean; settings: HizliBilisimSettings; message: string }>('/admin/hizli-bilisim/settings', { method: 'PUT', body: JSON.stringify(data) }),

  // Hızlı Bilişim E-Fatura Portal & Firma Eşleme Matrisi
  getHizliPortalMappingMatrix: () =>
    request<{
      success: boolean;
      matrix: Array<{
        companyId: string;
        companyCode: string;
        companyName: string;
        title: string;
        taxNumber: string;
        taxOffice?: string;
        city?: string;
        plan: string;
        status: string;
        isMatched: boolean;
        matchedCustomer: {
          id: string;
          externalId: string;
          companyName: string;
          status: string;
          syncedAt?: string;
        } | null;
        portalConfig: {
          apiKey: string;
          gbUrn: string;
          pkUrn: string;
          isTestMode: boolean;
          autoCheckGibUser: boolean;
          defaultProfile: string;
          customUsername?: string;
        };
        services: {
          eFatura: boolean;
          eArsiv: boolean;
          eIrsaliye: boolean;
          eDefter: boolean;
          eMustahsil: boolean;
        };
        credits: {
          total: number;
          remaining: number;
          used: number;
        };
        stats: {
          outgoingInvoices: number;
          incomingInvoices: number;
          syncedEInvoices: number;
          lastSyncAt?: string;
        };
      }>;
      summary: {
        totalCompanies: number;
        matchedCompanies: number;
        unmappedCompanies: number;
        totalRemainingCredits: number;
        totalSyncedDocs: number;
        portalConnected: boolean;
        isTestMode: boolean;
        lastSyncAt?: string;
      };
    }>('/admin/hizli-bilisim/portal-mapping-matrix'),

  mapCompanyPortal: (data: {
    companyId: string;
    apiKey?: string;
    username?: string;
    gbUrn?: string;
    pkUrn?: string;
    isTestMode?: boolean;
    autoCheckGibUser?: boolean;
    defaultProfile?: string;
    eInvoiceCredits?: number;
    services?: {
      eFatura?: boolean;
      eArsiv?: boolean;
      eIrsaliye?: boolean;
      eDefter?: boolean;
      eMustahsil?: boolean;
    };
  }) =>
    request<{ success: boolean; message: string }>('/admin/hizli-bilisim/map-company-portal', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  autoMatchPortalMatrix: () =>
    request<{
      success: boolean;
      matchedCount: number;
      matches: Array<{ companyName: string; externalName: string; taxNumber: string }>;
      skipped: Array<{ companyName: string; message: string }>;
      message: string;
    }>('/admin/hizli-bilisim/auto-match-matrix', { method: 'POST' }),

  syncPortalInvoices: () =>
    request<{
      success: boolean;
      updatedCount: number;
      newIncomingCount: number;
      message: string;
    }>('/admin/hizli-bilisim/sync-portal-invoices', { method: 'POST' }),

  // e-Fatura XSLT Şablonu
  getEInvoiceXsltTemplate: async (type: string = 'EFATURA', code: string = 'general'): Promise<string> => {
    const res = await fetch(`/api/efatura/templates/content?type=${encodeURIComponent(type)}&code=${encodeURIComponent(code)}`);
    if (!res.ok) throw new Error('XSLT şablonu yüklenemedi.');
    return res.text();
  },

  // Profesyonel XSLT Belge Tasarımları (e-Fatura, e-Arşiv, e-İrsaliye, e-SMM)
  getDocumentTemplates: (params?: { documentType?: string; search?: string; companyId?: string }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; templates: any[]; stats: any }>(`/document-templates${query}`);
  },
  getDocumentTemplate: (id: string) =>
    request<{ success: boolean; template: any; versions: any[] }>(`/document-templates/${id}`),
  createDocumentTemplate: (data: any) =>
    request<{ success: boolean; template: any; message: string }>('/document-templates', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateDocumentTemplate: (id: string, data: any) =>
    request<{ success: boolean; template: any; message: string }>(`/document-templates/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteDocumentTemplate: (id: string) =>
    request<{ success: boolean; message: string }>(`/document-templates/${id}`, { method: 'DELETE' }),
  // 2026-09-26: Önizleme dönüşümü istemcide yapılır. Sunucu, çalıştırılacak
  // XSLT ile birlikte `renderedBy` alanını döner: 'client' ise dönüşümü
  // tarayıcı yapar, 'fallback' ise sunucunun yedek HTML'i gösterilir.
  previewDocumentTemplate: (id: string, data?: { customXml?: string; config?: any }, signal?: AbortSignal) =>
    request<PreviewResponse>(`/document-templates/${id}/preview`, {
      method: 'POST',
      body: JSON.stringify(data || {}),
      signal,
    }),
  previewCustomDocumentTemplate: (data: { documentType?: string; customXml?: string; config?: any; customXslt?: string }, signal?: AbortSignal) =>
    request<PreviewResponse>('/document-templates/preview-custom', {
      method: 'POST',
      body: JSON.stringify(data),
      signal,
    }),
  validateXslt: (xsltContent: string) =>
    request<XsltValidationResponse>('/document-templates/validate-xslt', {
      method: 'POST',
      body: JSON.stringify({ xsltContent }),
    }),
  uploadDocumentTemplateXslt: (id: string, data: { xsltContent: string; versionNote?: string }) =>
    request<{ success: boolean; message: string; version?: number; adjustments?: string[] }>(`/document-templates/${id}/upload-xslt`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  setDefaultDocumentTemplate: (id: string) =>
    request<{ success: boolean; message: string }>(`/document-templates/${id}/set-default`, { method: 'POST' }),
  duplicateDocumentTemplate: (id: string) =>
    request<{ success: boolean; template: any; message: string }>(`/document-templates/${id}/duplicate`, { method: 'POST' }),
  getDocumentTemplateVersions: (id: string) =>
    request<{ success: boolean; versions: any[] }>(`/document-templates/${id}/versions`),
  restoreDocumentTemplateVersion: (id: string, version: number) =>
    request<{ success: boolean; message: string }>(`/document-templates/${id}/restore/${version}`, { method: 'POST' }),
  // 2026-09-26 DÜZELTME: Bu çağrı ham `fetch` kullanıyordu ve `Authorization`
  // başlığını göndermiyordu. Sunucu 401 JSON'u dönüyor, o JSON "XML" sanılıp
  // `sampleXml` olarak state'e yazılıyor ve önizleme dönüşümüne GİRDİ oluyordu
  // (hatalı çıktı veya sessiz boş sayfa). Artık kimlik başlığı gönderilir ve
  // JSON hata gövdesi XML olarak kabul edilmez: yanıt `<` ile başlamalıdır.
  getSampleXml: (documentType: string = 'EFATURA') =>
    fetchXmlText(`/document-templates/sample-xml/${encodeURIComponent(documentType)}`, 'Örnek XML'),

  // 2026-09-27: XSLT Stüdyosu "Test XML" modu. Sunucu kataloğu tek kaynaktır;
  // istemci yalnız buradaki kimlikleri ister. Şablon BOZULMADAN farklı
  // senaryolar (iade, istisna, çok satır) sınanabilir.
  getTestScenarios: () =>
    request<{ success: boolean; scenarios: Array<{ id: string; label: string; description: string; highlights: string[] }> }>(
      '/document-templates/test-scenarios'
    ),
  getTestXml: (scenario: string) =>
    fetchXmlText(`/document-templates/test-xml/${encodeURIComponent(scenario)}`, 'Test XML'),

  // 2026-10-16: VKN ile self-servis kayıt + deneme kararı (kayıt akışı).
  // Firma bilgisi Hızlı Bilişim'den çekilir; 14 gün deneme açılır; rastgele
  // şifre e-posta ile gönderilir. Deneme bitince e-Dönüşüm kararı zorunludur.
  // 2026-12-01: Kullanıcı KENDİ şifresini belirler; yanıt artık JWT DEĞİL
  // doğrulama kimliği taşır. Oturum, kod doğrulandıktan sonra açılır.
  registerByVkn: (data: { vknTckn: string; fullName: string; email: string; phone?: string; password: string; passwordConfirm?: string }) =>
    request<{ success: boolean; message?: string; code?: string; verificationRequired: boolean; verificationId?: string; verificationDelivery: 'SENT' | 'QUEUED' | 'FAILED'; verificationMessage?: string; email: string; username: string; trialDays: number }>('/auth/register-by-vkn', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  /** 2026-12-01: Üyelik e-posta doğrulaması. Oturum bu uçta açılır. */
  verifyEmailCode: (data: { verificationId?: string; code: string }) =>
    request<{ success: boolean; message?: string; code?: string; attemptsLeft?: number; token?: string; user?: any; trial?: any; activeTenant?: any }>('/auth/email-verification/verify', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  resendEmailCode: (data: { verificationId?: string; email?: string }) =>
    request<{ success: boolean; message?: string; code?: string; retryAfterSeconds?: number; verificationId?: string; delivery?: string }>('/auth/email-verification/resend', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getEmailVerificationStatus: (verificationId: string) =>
    request<{ success: boolean; pending: boolean; email?: string; expiresInSeconds: number; maxAttempts: number }>(`/auth/email-verification/status?verificationId=${encodeURIComponent(verificationId)}`),
  getEDonusumChoice: () =>
    request<{ success: boolean; choice: 'ON_MUHASEBE' | 'E_DONUSUM' | null; choiceAt: string | null; trial: { state: string; expiresAt: string; daysRemaining: number; decisionRequired: boolean }; options: { value: string; label: string }[] }>('/v1/e-donusum/choice'),
  submitEDonusumChoice: (choice: 'ON_MUHASEBE' | 'E_DONUSUM') =>
    request<{ success: boolean; message?: string; code?: string; choice?: string; choiceAt?: string; applicationUrl?: string }>('/v1/e-donusum/choice', {
      method: 'POST',
      body: JSON.stringify({ choice }),
    }),
  getEDonusumApplications: () =>
    request<{ success: boolean; choice: 'ON_MUHASEBE' | 'E_DONUSUM' | null; trial: { state: string; expiresAt: string; daysRemaining: number; decisionRequired: boolean }; applications: import('../components/modules/edonusum/EServiceApplications').ServiceApplication[]; checkoutAvailable: boolean }>('/v1/e-donusum/applications'),
  submitEDonusumApplication: (data: { contactName: string; email: string; phone: string; services: string[]; consent: boolean }) =>
    request<{ success: boolean; application: import('../components/modules/edonusum/EServiceApplications').ServiceApplication }>('/v1/e-donusum/applications', { method: 'POST', body: JSON.stringify(data) }),

  // Hızlı Bilişim e-Connect Belgeler & İşlemler
  getCompanyInvoiceHistory: (startDate: string, endDate: string, signal?: AbortSignal) => request<{ success: boolean; documents: import('../components/modules/edonusum/InvoiceHistory').HistoryDocument[] }>(`/e-services/invoice-history?${new URLSearchParams({ startDate, endDate })}`, { signal }),
  importOutgoingInvoice: (data: { uuid: string; startDate: string; endDate: string; tenantId?: string }) => request<{ success: boolean; outcome: 'IMPORTED' | 'EXISTS' }>('/e-services/invoice-history/import', { method: 'POST', body: JSON.stringify(data) }),
  bulkTransferOutgoing: (data: { tenantId: string; startDate: string; endDate: string; uuids: string[] }) =>
    request<{ success: boolean; results: import('../types/invoiceTransfer').IncomingTransferResult[] }>(
      '/e-services/invoice-history/bulk-import', { method: 'POST', body: JSON.stringify(data) }
    ),
  getEServiceApplications: () => request<{ success: boolean; applications: import('../components/modules/edonusum/EServiceApplications').ServiceApplication[]; checkoutAvailable: boolean }>('/e-services/applications'),
  submitEServiceApplication: (data: { contactName: string; email: string; phone: string; services: string[]; consent: boolean }) => request<{ success: boolean }>('/e-services/applications', { method: 'POST', body: JSON.stringify(data) }),
  quoteEServiceApplication: (id: string, amountMinor: number) => request<{ success: boolean }>(`/e-services/applications/${id}/quote`, { method: 'POST', body: JSON.stringify({ amountMinor }) }),
  checkoutEServiceApplication: (id: string) => request<{ success: boolean; url: string }>(`/e-services/applications/${id}/checkout`, { method: 'POST' }),
  getHizliDocuments: (params?: { appType?: number; dateType?: string; startDate?: string; endDate?: string; isNew?: boolean }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; documents: any[] }>(`/efatura/hizli/documents${query}`);
  },
  getHizliDocumentFile: (appType: number, uuid: string, format: 'PDF' | 'HTML' | 'XML' = 'PDF') =>
    request<{ success: boolean; content: string; format: string; message?: string }>(`/efatura/hizli/document-file?appType=${appType}&uuid=${uuid}&format=${format}`),
  sendHizliApplicationResponse: (data: { uuid: string; responseType: 'KABUL' | 'RED'; reason?: string }) =>
    request<{ success: boolean; data?: any; message: string }>('/efatura/hizli/application-response', { method: 'POST', body: JSON.stringify(data) }),
  cancelHizliEArsiv: (data: { uuid: string; cancelReason?: string }) =>
    request<{ success: boolean; message: string }>('/efatura/hizli/cancel-earsiv', { method: 'POST', body: JSON.stringify(data) }),
  sendHizliDespatch: (payload: any[]) =>
    request<{ success: boolean; data?: any; message: string }>('/efatura/hizli/send-despatch', { method: 'POST', body: JSON.stringify({ payload }) }),
  sendHizliReceipt: (input: any) =>
    request<{ success: boolean; data?: any; message: string }>('/efatura/hizli/send-receipt', { method: 'POST', body: JSON.stringify(input) }),
  sendHizliCreditNote: (input: any) =>
    request<{ success: boolean; data?: any; message: string }>('/efatura/hizli/send-credit-note', { method: 'POST', body: JSON.stringify(input) }),
  getHizliCodeList: (type: string) =>
    request<{ success: boolean; list: Array<{ code: string; name: string }> }>(`/efatura/hizli/code-list?type=${type}`),
  getHizliTcmbRate: (currency: string = 'USD', type: 'SatisKur' | 'AlisKur' = 'SatisKur') =>
    request<{ success: boolean; rate: number; currency: string }>(`/efatura/hizli/tcmb-rate?currency=${currency}&type=${type}`),
  // 2026-12-19: GÜNLÜK DÖVİZ KURU (dövizli stok fiyatının TL'ye çevrilmesi için).
  // Sadece oturum ister; kur UYDURULMAZ (başarısızsa rate:null döner).
  getDailyExchangeRate: (currency: string, type: 'SatisKur' | 'AlisKur' = 'SatisKur') =>
    request<{ success: boolean; currency: string; rate: number | null; rateType: string; rateDate?: string; source?: string; message?: string }>(`/exchange-rates/daily?currency=${encodeURIComponent(currency)}&type=${type}`),
  getHizliPrefixList: (type: number = 1) =>
    request<{ success: boolean; list: any[] }>(`/efatura/hizli/prefix-list?type=${type}`),
  saveHizliPrefix: (data: any) =>
    request<{ success: boolean; message: string }>('/efatura/hizli/prefix-save', { method: 'POST', body: JSON.stringify(data) }),
  getHizliXsltList: () =>
    request<{ success: boolean; list: any[] }>('/efatura/hizli/xslt-list'),
  importHizliXslt: (serviceType: string = 'ALL', xsltCode: string = 'general') =>
    request<{ success: boolean; importedCount: number; designs: any[]; message: string }>('/efatura/hizli/import-xslt', {
      method: 'POST',
      body: JSON.stringify({ serviceType, xsltCode }),
    }),

  // Hızlı Bilişim e-Defter (HizliDefter)
  getHizliDefterProcesses: () =>
    request<{ success: boolean; data: any; message?: string }>('/edefter/processes'),
  createHizliDefterProcess: (data: any) =>
    request<{ success: boolean; data: any; message: string }>('/edefter/create', { method: 'POST', body: JSON.stringify(data) }),
  getHizliDefterSequence: () =>
    request<{ success: boolean; data: any }>('/edefter/sequence'),
  getHizliDefterList: (year?: number) => {
    const query = year ? `?year=${year}` : '';
    return request<{ success: boolean; data: any[] }>(`/edefter/list${query}`);
  },
  createHizliInventoryDefter: (data: any) =>
    request<{ success: boolean; message: string }>('/edefter/inventory', { method: 'POST', body: JSON.stringify(data) }),
  // 2026-09-12: `sendToGib` parametresi kaldırıldı. Uç HİÇBİR gönderim yapmaz
  // (yalnız taslak kaydeder); `sendToGib: true` göndermek faturayı gönderilmiş
  // gibi varsaydırdığı için yanıltıcıydı. Gönderim için `sendHizliInvoice`.
  createHizliModelInvoice: (data: { model: any; isDraft?: boolean; warehouseId?: string }) =>
    request<{
      success: boolean;
      message: string;
      invoice?: any;
      invoiceNo?: string;
      ettn?: string;
      gibSent?: boolean;
    }>('/efatura/hizli/create-model-invoice', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // HBT Bayi Yönetimi & E-Dönüşüm Merkezi
  getDealerDashboardStats: () =>
    request<{ success: boolean; stats: any }>('/hizli-bayi/dashboard-stats'),
  getDealerCustomers: (params?: { search?: string; status?: string; service?: string }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; customers: any[]; count: number }>(`/hizli-bayi/customers${query}`);
  },
  createDealerCustomer: (data: any) =>
    request<{ success: boolean; message: string; customer: any; activationLink?: string }>('/hizli-bayi/customers', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateDealerCustomer: (id: string, data: any) =>
    request<{ success: boolean; message: string }>(`/hizli-bayi/customers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  getDealerCredits: () =>
    request<{ success: boolean; transactions: any[] }>('/hizli-bayi/credits'),
  addDealerCredits: (data: { customerId: string; type?: string; unit?: string; amount: number; description?: string }) =>
    request<{ success: boolean; message: string; customer: any; transaction: any }>('/hizli-bayi/credits/add', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  transferDealerCredits: (data: { fromCustomerId: string; toCustomerId: string; amount: number; description?: string }) =>
    request<{ success: boolean; message: string }>('/hizli-bayi/credits/transfer', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getDealerCommissionReports: () =>
    request<{ success: boolean; reports: any[] }>('/hizli-bayi/commission-reports'),
  getDealerPrefixes: () =>
    request<{ success: boolean; prefixes: any[] }>('/hizli-bayi/prefixes'),
  saveDealerPrefix: (data: any) =>
    request<{ success: boolean; message: string; prefix: any }>('/hizli-bayi/prefixes', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getDealerDisputes: () =>
    request<{ success: boolean; disputes: any[] }>('/hizli-bayi/disputes'),
  uploadDealerTransferXml: (documents: any[]) =>
    request<{
      success: boolean;
      importedCount: number;
      duplicateCount: number;
      totalCount: number;
      records: any[];
      message: string;
    }>('/hizli-bayi/transfer/upload-xml', {
      method: 'POST',
      body: JSON.stringify({ documents }),
    }),
  // 2026-09-25: Burada `checkHizliGibUser` adında TAMAMEN UYDURMA bir sorgu vardı:
  // sunucuya hiç gitmiyor, VKN uzunluğuna bakıp "mükellef" kararı veriyor ve
  // posta kutusu etiketlerini `urn:mail:defaultpk@<vkn>.com.tr` diye üretiyordu.
  // E-Dönüşüm Merkezi bunu kullanıp kullanıcıya "✓ e-Fatura mükellefidir!"
  // gösteriyordu — yanlış belge tipi seçimine yol açan bir yalandı
  // (CLAUDE.md md.1: "API response'u uydurmak yasak").
  // Yerine gerçek uç kullanılır: `checkTaxpayer` → /efatura/taxpayer-check/:vkn
  // (yerel cari kaydı VEYA canlı GİB sorgusu; doğrulanamazsa açıkça bildirir).
  // ── Yeni: Token & Mod Yönetimi ──────────────────────────────────────────────

  // Token durumunu kontrol et (sunucu-taraflı e-Connect token'ı)
  // 2026-09-25: Burada `checkHizliGibUser` adında TAMAMEN UYDURMA bir sorgu vardı:
  // sunucuya hiç gitmiyor, VKN uzunluğuna bakıp "mükellef" kararı veriyor ve
  // posta kutusu etiketlerini `urn:mail:defaultpk@<vkn>.com.tr` diye üretiyordu.
  // E-Dönüşüm Merkezi bunu kullanıp kullanıcıya "✓ e-Fatura mükellefidir!"
  // gösteriyordu — yanlış belge tipi seçimine yol açan bir yalandı
  // (CLAUDE.md md.1: "API response'u uydurmak yasak").
  // Yerine gerçek uç kullanılır: `checkTaxpayer` → /efatura/taxpayer-check/:vkn
  // (yerel cari kaydı VEYA canlı GİB sorgusu; doğrulanamazsa açıkça bildirir).
  // ── Yeni: Token & Mod Yönetimi ──────────────────────────────────────────────

  // Token durumunu kontrol et (sunucu-taraflı e-Connect token'ı)
  getHizliTokenStatus: () =>
    request<{
      success: boolean;
      hasToken: boolean;
      isExpired: boolean;
      token: string | null;
      expireDate: string | null;
      remainingHours: number;
      isTestMode: boolean;
      lastInitAt: string | null;
      apiUrl: string;
      message: string;
    }>('/efatura/hizli/token-status'),

  // Token yenile
  refreshHizliToken: () =>
    request<{ success: boolean; message: string }>('/efatura/hizli/refresh-token', { method: 'POST' }),

  // Test ↔ Canlı mod değiştir
  switchHizliMode: (isTestMode: boolean) =>
    request<{ success: boolean; message: string; isTestMode: boolean; apiUrl: string }>(
      '/efatura/hizli/switch-mode',
      { method: 'POST', body: JSON.stringify({ isTestMode }) }
    ),

  // WS kullanıcı adı/şifre kaydet + şifrele + login yap
  saveHizliCredentials: (data: { username: string; password: string; isTestMode?: boolean }) =>
    request<{
      success: boolean;
      message: string;
      hashedUsername: string;
      tokenObtained: boolean;
      expireDate: string;
    }>('/efatura/hizli/save-credentials', { method: 'POST', body: JSON.stringify(data) }),

  // ── Yeni: Cari Yönetimi ──────────────────────────────────────────────────
  getHizliCariList: () =>
    request<{ success: boolean; data: any }>('/efatura/hizli/cari-list'),

  getHizliCari: (vkn: string) =>
    request<{ success: boolean; data: any }>(`/efatura/hizli/cari/${vkn}`),

  // ── Yeni: Stok Yönetimi ──────────────────────────────────────────────────
  getHizliStockList: () =>
    request<{ success: boolean; data: any }>('/efatura/hizli/stock-list'),

  saveHizliStock: (data: any) =>
    request<{ success: boolean; data: any; message: string }>('/efatura/hizli/stock-save', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  deleteHizliStock: (stokId: number) =>
    request<{ success: boolean; message: string }>('/efatura/hizli/stock-delete', {
      method: 'POST',
      body: JSON.stringify({ stokId }),
    }),

  // ── Yeni: Dashboard Bilgisi ───────────────────────────────────────────────
  getHizliDashboardInfo: (identifier?: string) => {
    const query = identifier ? `?identifier=${encodeURIComponent(identifier)}` : '';
    return request<{ success: boolean; data: any }>(`/efatura/hizli/dashboard-info${query}`);
  },

  // ── Yeni: E-posta İşlemleri ───────────────────────────────────────────────
  sendHizliEmail: (data: { uuid: string; emailList: string[]; appType?: number; subject?: string }) =>
    request<{ success: boolean; message: string }>('/efatura/hizli/send-email', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  resendHizliEmail: (data: { uuid: string; appType?: number }) =>
    request<{ success: boolean; message: string }>('/efatura/hizli/resend-email', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // ── Yeni: Belge Sorgulama ─────────────────────────────────────────────────
  getHizliDocumentViewer: (params: { vknTckn: string; documentNo: string; payableAmount: number; appType?: number }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; data: any }>(`/efatura/hizli/document-viewer${query}`);
  },

  getHizliIncomingAll: (params?: { dateType?: string; startDate?: string; endDate?: string }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; data: any }>(`/efatura/hizli/incoming-all${query}`);
  },

  setHizliDocumentFlag: (data: { uuid: string; flagName: string; flagValue: number; appType?: number }) =>
    request<{ success: boolean; message: string }>('/efatura/hizli/document-flag', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // ── Yeni: Kontör Hareketleri ──────────────────────────────────────────────
  getHizliKontorHareketleri: (vkn?: string) => {
    const query = vkn ? `?vkn=${encodeURIComponent(vkn)}` : '';
    return request<{ success: boolean; data: any }>(`/efatura/hizli/kontor-hareketleri${query}`);
  },

  // ── Yeni: XML Doğrulama ───────────────────────────────────────────────────
  validateHizliXml: (data: { xmlContent: string; appType?: number }) =>
    request<{ success: boolean; isValid?: boolean; data?: any; message: string }>('/efatura/hizli/validate-xml', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // ── Yeni: Son Fatura Numarası ─────────────────────────────────────────────
  getHizliLastInvoiceId: (params?: { appType?: number; seri?: string }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; data: { lastInvoiceId: string; lastDate: string } }>(
      `/efatura/hizli/last-invoice-id${query}`
    );
  },

  // ── Support Tickets ──────────────────────────────────────────────────────
  getSupportTickets: () =>
    request<{ success: boolean; tickets: SupportDeskTicket[] }>('/support/tickets'),
  getSupportTicket: (id: string) =>
    request<{ success: boolean; ticket: SupportDeskTicket }>(`/support/tickets/${encodeURIComponent(id)}`),
  createSupportTicket: (data: { category: string; priority: string; subject: string; message: string } | FormData) =>
    request<{ success: boolean; message: string; ticket: SupportDeskTicket }>('/support/tickets', {
      method: 'POST',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  addSupportTicketResponse: (ticketId: string, message: string | FormData) =>
    request<{ success: boolean; message: string; ticket: SupportDeskTicket }>(`/support/tickets/${encodeURIComponent(ticketId)}/responses`, {
      method: 'POST',
      body: message instanceof FormData ? message : JSON.stringify({ message }),
    }),
  updateSupportTicketStatus: (ticketId: string, status: SupportStatus) =>
    request<{ success: boolean; message: string; ticket: SupportDeskTicket }>(`/support/tickets/${encodeURIComponent(ticketId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  async getSupportAttachment(ticketId: string, id: string, signal: AbortSignal) {
    const token = localStorage.getItem('isbey_token');
    const res = await fetch(`${API_BASE}/support/tickets/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(id)}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal });
    if (!res.ok || !['image/png', 'image/jpeg', 'image/webp'].includes(res.headers.get('content-type') || '')) {
      throw new ApiError('Ekran görüntüsü açılamadı.', res.status);
    }
    return res.blob();
  },

  // ── FAZ 5: SAAS ABONELİK + PAKET + KONTÖR + ONLİNE ÖDEME + BAYİ ──────────
  getSubscriptionPlans: () =>
    request<{ success: boolean; plans: SubscriptionPlan[] }>('/v1/plans'),
  getSubscriptionPlan: (slug: string) =>
    request<{ success: boolean; plan: SubscriptionPlan }>(`/v1/plans/${slug}`),

  getCurrentSubscription: () =>
    request<{
      success: boolean;
      subscription: Subscription;
      plan: SubscriptionPlan;
      tenantStatus: string;
      daysRemaining: number;
      isTrialActive: boolean;
      trialDaysRemaining: number;
      usage: UsageRecord[];
    }>('/v1/subscriptions/current'),

  previewSubscriptionChange: (data: { targetPlanSlug: string; billingCycle?: 'monthly' | 'yearly' }) =>
    request<{
      success: boolean;
      isDowngrade: boolean;
      proration: ProrationResult;
      message?: string;
    }>('/v1/subscriptions/preview-change', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getGarantiReadiness: () => request<GarantiReadiness & { success: boolean }>('/v1/package-checkout/admin/readiness'),
  previewPackageCheckout: (data: { planId: string; billingCycle: 'monthly' | 'yearly' }) =>
    request<{ success: boolean; preview: PackageCheckoutPreview }>('/v1/package-checkout/preview', { method: 'POST', body: JSON.stringify(data) }),
  startPackageCheckout: (data: {
    planId: string; billingCycle: 'monthly' | 'yearly'; quoteId: string; expiresAt: string; signature: string;
    preInfoConfirmed: boolean; agreementAccepted: boolean;
  }) => request<{ success: boolean; url: string; fields: Record<string, string> }>('/v1/package-checkout/start', { method: 'POST', body: JSON.stringify(data) }),
  getPackageCheckoutOrder: (id: string) =>
    request<{ success: boolean; order: PackageCheckoutResult }>(`/v1/package-checkout/orders/${encodeURIComponent(id)}`),
  reconcilePackageCheckoutOrder: (id: string) =>
    request<{ success: boolean; order: PackageCheckoutResult }>(`/v1/package-checkout/orders/${encodeURIComponent(id)}/reconcile`, { method: 'POST' }),

  changeSubscription: (data: {
    targetPlanSlug: string;
    billingCycle?: 'monthly' | 'yearly';
    paymentDetails?: {
      cardNumber: string;
      cardHolder?: string;
      expireMonth: string;
      expireYear: string;
      cvv: string;
    };
  }) =>
    request<{ success: boolean; message: string; subscription: Subscription }>('/v1/subscriptions/change', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  cancelSubscription: (data: { reason: string; note?: string }) =>
    request<{ success: boolean; message: string; subscription: Subscription }>('/v1/subscriptions/cancel', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  toggleAutoRenew: (autoRenew: boolean) =>
    request<{ success: boolean; message: string }>('/v1/subscriptions/auto-renew', {
      method: 'POST',
      body: JSON.stringify({ autoRenew }),
    }),

  // Kontör Cüzdanı
  getCreditWallet: () =>
    request<{
      success: boolean;
      wallet: CreditWallet;
      availableBalance: number;
      isLowCredit: boolean;
      lowCreditMessage?: string;
    }>('/v1/credits/wallet'),

  getCreditPackages: () =>
    request<{ success: boolean; packages: CreditPackage[] }>('/v1/credits/packages'),

  purchaseCredits: (data: {
    packageId: string;
    cardNumber: string;
    cardHolder?: string;
    expireMonth: string;
    expireYear: string;
    cvv: string;
  }) =>
    request<{
      success: boolean;
      message: string;
      payment: Payment;
      wallet: CreditWallet;
    }>('/v1/credits/purchase', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getCreditTransactions: () =>
    request<{ success: boolean; transactions: CreditTxRecord[] }>('/v1/credits/transactions'),

  // ── Kontör Bakiye ve Hareket Takibi (2026-12-04) ────────────────────────
  // Üç bakiye AYRI döner: uygulamaIci (ana bakiye), bayiTahsisi, saglayici.
  getKontorOzet: (tenantId?: string) =>
    request<KontorOzet>('/v1/kontor/ozet' + (tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : '')),

  refreshKontorSaglayici: () =>
    request<{
      success: boolean;
      environment: 'PRODUCTION' | 'TEST';
      remaining: number | null;
      counters: KontorSaglayiciSayaclari | null;
      lastSuccessAt: string | null;
      lastAttemptAt: string | null;
      guncellenemedi: boolean;
      message: string;
    }>('/v1/kontor/saglayici/yenile', { method: 'POST' }),

  refreshKontorSaglayiciHareketler: () =>
    request<{
      success: boolean;
      environment: 'PRODUCTION' | 'TEST';
      totalCount: number | null;
      pageSize: number;
      lastSuccessAt: string | null;
      lastError: string | null;
      sayfalamaSiniri: string | null;
    }>('/v1/kontor/saglayici/hareketler/yenile', { method: 'POST' }),

  getKontorHareketler: (params: { from?: string; to?: string; kind?: string; tenantId?: string; kaynak?: string } = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v) q.set(k, String(v));
    const qs = q.toString();
    return request<{ success: boolean; count: number; rows: KontorHareketSatiri[]; filters: Record<string, unknown> }>(
      '/v1/kontor/hareketler' + (qs ? `?${qs}` : ''),
    );
  },

  getKontorAyarlar: (tenantId?: string) =>
    request<{ success: boolean; lowCreditThreshold: number | null; canEdit: boolean }>(
      '/v1/kontor/ayarlar' + (tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : ''),
    ),

  setKontorEsik: (lowCreditThreshold: number, tenantId?: string) =>
    request<{ success: boolean; lowCreditThreshold: number; message: string }>(
      '/v1/kontor/ayarlar' + (tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : ''),
      { method: 'PUT', body: JSON.stringify({ lowCreditThreshold }) },
    ),

  getKontorUzlastirma: () =>
    request<{ success: boolean; report: KontorUzlastirmaRaporu }>('/v1/kontor/uzlastirma'),

  // ── Fatura Aktarımı (2026-12-06) — mevcut mali yol üzerinden yazar ──────
  getInvoiceMigrationOptions: () => request<{
    warehouses: Array<{ id: string; name: string }>;
    customers: Array<{ id: string; code: string; title: string }>;
  }>('/transfer/invoices/options'),

  previewInvoiceMigration: (data: {
    rows: unknown[]; transferDate: string;
    overrides?: Array<{ line: number; customerId?: string; skip?: boolean }>;
    includeOpeningBalances?: boolean; openingMethod?: string; hasOpenItems?: boolean;
  }, signal?: AbortSignal) =>
    request<{
      success: boolean; revision: string;
      rows: Array<{
        line: number; documentNo: string | null; date: string | null; operation: string;
        customerMatched: boolean; matchedCustomerCode?: string;
        customerCandidates?: Array<{ id: string; code: string; title: string; reason: string }>;
        itemCount: number; unmatchedProducts: string[]; totalMinor: number | null; currency: string;
        state: 'ready' | 'needs_review' | 'duplicate' | 'error'; messages: string[];
      }>;
      counts: { ready: number; needsReview: number; duplicate: number; error: number };
      totalsByCurrency: Array<{ currency: string; totalMinor: number; count: number }>;
      operationCounts: Record<string, number>;
      transferDate: string;
      openingPolicy: { method: string | null; explanation: string; warnings: string[] };
    }>('/transfer/invoices/preview', { method: 'POST', body: JSON.stringify(data), signal }),

  applyInvoiceMigration: (data: {
    rows: unknown[]; transferDate: string; revision: string;
    overrides?: Array<{ line: number; customerId?: string; skip?: boolean }>;
    warehouseId?: string; fileHash?: string; fileName?: string; mappingVersion?: number;
  }) =>
    request<{
      success: boolean;
      job: { id: string; status: string; counts: { planned: number; written: number; skipped: number; failed: number } };
      written: Array<{ line: number; invoiceId: string; invoiceNo: string }>;
      failed: Array<{ line: number; message: string }>;
      skipped: { duplicate: number; needsReview: number; error: number };
    }>('/transfer/invoices/apply', { method: 'POST', body: JSON.stringify(data) }),

  // ── Banka Ekstresi Aktarımı (2026-12-07) — mevcut defterlere yazar ─────
  getStatementMigrationOptions: () => request<{
    success: boolean;
    bankAccounts: Array<{ id: string; bankName: string; accountName: string; iban: string; currency: string; balance: number }>;
    customers: Array<{ id: string; code: string; title: string; currency: string }>;
    canWrite: boolean;
  }>('/transfer/statement/options'),

  previewStatementMigration: (data: {
    columns: string[]; rows: string[][];
    map: Record<string, number | undefined>;
    bankAccountId: string; transferDate: string; currency?: string;
    overrides?: Array<{ line: number; customerId?: string; include?: boolean; skip?: boolean }>;
    writeOpeningBalance?: boolean;
  }, signal?: AbortSignal) =>
    request<{
      success: boolean; revision: string;
      rows: Array<{
        line: number; key: string; date: string | null; description: string; reference: string | null;
        direction: 'IN' | 'OUT' | null; amountMinor: number | null; currency: string;
        kind: string; kindConfidence: 'kesin' | 'öneri' | 'belirsiz'; kindReason: string;
        bankType: string | null; invoiceRefs: string[];
        canLinkCustomer: boolean; customerMatched: boolean; matchedCustomerId?: string; matchedCustomerCode?: string;
        matchedCustomerTitle?: string; customerReason?: string;
        customerCandidates?: Array<{ id: string; code: string; title: string; reason: string }>;
        state: 'ready' | 'needs_review' | 'duplicate' | 'error'; messages: string[];
      }>;
      counts: { ready: number; needsReview: number; duplicate: number; error: number };
      totalsByCurrency: Array<{ currency: string; inMinor: number; outMinor: number; count: number }>;
      reconciliation: Array<{
        currency: string; openingMinor: number | null; closingMinor: number | null;
        inMinor: number; outMinor: number; expectedClosingMinor: number | null;
        differenceMinor: number | null; ok: boolean; reversedOrder: boolean; warnings: string[];
      }>;
      warnings: string[];
      openingBalance: { minor: number | null; writable: boolean; reason: string };
      kindCounts: Record<string, number>;
      transferDate: string;
      bankAccount: { id: string; bankName: string; accountName: string; currency: string };
    }>('/transfer/statement/preview', { method: 'POST', body: JSON.stringify(data), signal }),

  applyStatementMigration: (data: {
    columns: string[]; rows: string[][];
    map: Record<string, number | undefined>;
    bankAccountId: string; transferDate: string; revision: string; currency?: string;
    overrides?: Array<{ line: number; customerId?: string; include?: boolean; skip?: boolean }>;
    writeOpeningBalance?: boolean; fileName?: string; mappingVersion?: number;
  }) =>
    request<{
      success: boolean;
      job: { id: string; status: string; counts: { planned: number; written: number; skipped: number; failed: number } };
      written: Array<{ line: number; bankTransactionId: string; documentNo: string; voucherId?: string; voucherDocumentNo?: string }>;
      failed: Array<{ line: number; message: string }>;
      skipped: { duplicate: number; needsReview: number; error: number };
      opening?: { bankTransactionId: string; minor: number };
      balanceDifference: Array<{ currency: string; differenceMinor: number | null }>;
    }>('/transfer/statement/apply', { method: 'POST', body: JSON.stringify(data) }),

  // Ödemeler ve Faturalandırma
  getPaymentHistory: () =>
    request<{ success: boolean; payments: Payment[]; invoices: BillingInvoice[] }>('/v1/payments/history'),

  getPaymentDetail: (id: string) =>
    request<{ success: boolean; payment: Payment; invoice?: BillingInvoice }>(`/v1/payments/${id}`),

  refundPayment: (id: string, data: { amount?: number; reason?: string }) =>
    request<{ success: boolean; message: string; refundResult: any }>(`/v1/payments/${id}/refund`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Kullanım ve Limitler
  getUsageLimits: () =>
    request<{ success: boolean; usages: UsageRecord[] }>('/v1/usage/limits'),

  checkUsageLimit: (metric: string, count: number = 1) =>
    request<{ success: boolean; check: any }>(`/v1/usage/check/${metric}?count=${count}`),

  // Bayi Portalı
  getSaasDealerDashboard: () =>
    request<{
      success: boolean;
      dealer: Dealer;
      metrics: {
        totalCustomers: number;
        activeCustomers: number;
        trialCustomers: number;
        subDealersCount: number;
        totalCommissionEarned: number;
        currentBalance: number;
        pendingCommissions: number;
      };
      recentCommissions: DealerCommission[];
    }>('/v1/dealers/dashboard'),

  getSaasDealerCustomers: () =>
    request<{ success: boolean; customers: any[] }>('/v1/dealers/customers'),

  createSaasDealerCustomer: (data: {
    companyName: string;
    title?: string;
    taxNumber?: string;
    taxOffice?: string;
    city?: string;
    phone?: string;
    adminFullName?: string;
    adminEmail: string;
    adminPassword: string;
    planSlug?: string;
    externalCustomerId?: string;
    externalSource?: string;
  }) =>
    request<{ success: boolean; message: string; tenant: any; user: any }>('/v1/dealers/customers', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getSaasDealerSubDealers: () =>
    request<{ success: boolean; subDealers: Dealer[] }>('/v1/dealers/sub-dealers'),

  createSaasDealerSubDealer: (data: {
    name: string;
    email: string;
    phone?: string;
    contactPerson?: string;
    taxNumber?: string;
    taxOffice?: string;
    city?: string;
    commissionRate?: number;
  }) =>
    request<{ success: boolean; message: string; subDealer: Dealer }>('/v1/dealers/sub-dealers', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getSaasDealerCommissions: () =>
    request<{ success: boolean; commissions: DealerCommission[] }>('/v1/dealers/commissions'),

  // Super Admin SaaS Analytics & Management
  getAdminSaasKpis: () =>
    request<{
      success: boolean;
      kpis: SaasKpis;
      recentPayments: Payment[];
      recentSubscriptions: Subscription[];
    }>('/v1/admin/saas/kpis'),

  updateAdminPlan: (id: string, data: any) =>
    request<{ success: boolean; message: string; plan: SubscriptionPlan }>(`/v1/admin/saas/plans/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  createAdminCreditPackage: (data: any) =>
    request<{ success: boolean; message: string; package: CreditPackage }>('/v1/admin/saas/credits/packages', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getAdminDealers: () =>
    request<{ success: boolean; dealers: Dealer[]; commissions: DealerCommission[] }>('/v1/admin/saas/dealers'),

  payoutAdminDealer: (id: string, data: { amount?: number; note?: string }) =>
    request<{ success: boolean; message: string; dealer: Dealer }>(`/v1/admin/saas/dealers/${id}/payout`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // ──────────────────────────────────────────────────────────────────────────
  // FAZ 6: MOBİL + SAHA TAHSİLAT + POS + BANKA MUTABAKAT + QR + RAPORLAMA API
  // ──────────────────────────────────────────────────────────────────────────

  // Mobil Cihaz & Sync
  getMobileBootstrap: () =>
    request<{
      success: boolean;
      serverTime: string;
      tenantId: string;
      company: any;
      customers: any[];
      products: any[];
      warehouses: any[];
      settings: any;
    }>('/v1/mobile/bootstrap'),

  syncMobileData: (data: {
    tenantId?: string;
    userId?: string;
    userName?: string;
    deviceId?: string;
    operations: any[];
  }) =>
    request<{
      success: boolean;
      syncedCount: number;
      failedCount: number;
      serverTimestamp: string;
      results: any[];
    }>('/v1/mobile/sync', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getMobileDevices: () =>
    request<{ success: boolean; devices: MobileDevice[] }>('/v1/mobile/devices'),

  revokeMobileDevice: (id: string, data?: { revokedBy?: string }) =>
    request<{ success: boolean; message: string; device: MobileDevice }>(`/v1/mobile/devices/${id}/revoke`, {
      method: 'POST',
      body: JSON.stringify(data || {}),
    }),

  getMobileDashboard: () =>
    request<{
      success: boolean;
      kpis: {
        todaySales: number;
        todayCollections: number;
        pendingCollections: number;
        totalCash: number;
        totalBank: number;
        totalReceivables: number;
        criticalStockCount: number;
        plannedVisitsCount: number;
        completedVisitsCount: number;
      };
    }>('/v1/mobile/dashboard'),

  // Saha Tahsilat
  getFieldCollections: (params?: { status?: string; userId?: string; customerId?: string; startDate?: string; endDate?: string }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; count: number; collections: FieldCollection[] }>(`/v1/field-collections${query}`);
  },

  createFieldCollection: (data: {
    customerId: string;
    amount: number;
    currency?: 'TRY' | 'USD' | 'EUR';
    paymentMethod: any;
    description?: string;
    latitude?: number;
    longitude?: number;
    locationAccuracy?: number;
    signatureFileUrl?: string;
    photoFileUrl?: string;
    clientTransactionId?: string;
    targetCashRegisterId?: string;
    targetBankAccountId?: string;
  }) =>
    request<{ success: boolean; message: string; collection: FieldCollection; receipt: FieldCollectionReceipt }>('/v1/field-collections', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  approveFieldCollection: (id: string, data?: { approvedBy?: string }) =>
    request<{ success: boolean; message: string; collection: FieldCollection }>(`/v1/field-collections/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify(data || {}),
    }),

  cancelFieldCollection: (id: string, data: { reason: string; cancelledBy?: string }) =>
    request<{ success: boolean; message: string; collection: FieldCollection }>(`/v1/field-collections/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getFieldCollectionReceipt: (collectionId: string) =>
    request<{ success: boolean; receipt: FieldCollectionReceipt }>(`/v1/field-collections/${collectionId}/receipt`),

  // Ziyaretler & Rota
  getVisits: (params?: { date?: string; agentId?: string; status?: string }) => {
    const query = buildQuery(params as Record<string, unknown>);
    return request<{ success: boolean; count: number; visits: CustomerVisit[] }>(`/v1/visits${query}`);
  },

  createVisit: (data: any) =>
    request<{ success: boolean; message: string; visit: CustomerVisit }>('/v1/visits', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getVisitMapPins: () =>
    request<{ success: boolean; count: number; pins: any[] }>('/v1/visits/map'),

  // Mobil POS
  getFiscalDevices: () => request<{ success: boolean; devices: FiscalDeviceProfile[]; adapters: FiscalAdapterManifest[]; collectionAvailable: false }>('/v1/fiscal-devices'),
  saveFiscalDevice: (data: FiscalDeviceInput, id?: string) => request<{ success: boolean; device: FiscalDeviceProfile }>(`/v1/fiscal-devices${id ? '/' + encodeURIComponent(id) : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(data) }),
  disableFiscalDevice: (id: string, expectedRevision: string) => request<{ success: boolean }>(`/v1/fiscal-devices/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ expectedRevision }) }),
  inspectFiscalDevice: (id: string) => request<{ success: boolean; readiness: FiscalDeviceReadiness }>(`/v1/fiscal-devices/${encodeURIComponent(id)}/readiness`),
  chargeMobilePos: (data: {
    amount: number;
    currency?: 'TRY' | 'USD' | 'EUR';
    cardNumber?: string;
    cardHolderName?: string;
    cardExpiry?: string;
    cardCvv?: string;
    installment?: number;
    referenceType?: string;
    referenceId?: string;
  }) =>
    request<{ success: boolean; message: string; transaction: PosTransaction; authCode?: string }>('/v1/pos/charge', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getPosTransactions: () =>
    request<{ success: boolean; count: number; transactions: PosTransaction[] }>('/v1/pos/transactions'),

  // Banka Mutabakat
  getBankMatchingSuggestions: () =>
    request<{ success: boolean; count: number; suggestions: BankMatchSuggestion[] }>('/v1/bank-matching/suggestions'),

  reconcileBankTransaction: (data: {
    bankTransactionId: string;
    customerId: string;
    invoiceId?: string;
    notes?: string;
    reconciledBy?: string;
  }) =>
    request<{ success: boolean; message: string; match: BankTransactionMatch }>('/v1/bank-matching/reconcile', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Ödeme & QR Linkleri
  getPaymentLinks: () =>
    request<{ success: boolean; count: number; paymentLinks: Pick<PaymentLink, 'id' | 'customerTitle' | 'amount' | 'currency' | 'status' | 'createdAt'>[] }>('/v1/payment-links'),

  // Gelişmiş Raporlar
  getAdvancedDashboardReports: () =>
    request<{ success: boolean; data: any }>('/v1/reports/advanced/dashboard'),

  getFieldAgentPerformance: () =>
    request<{ success: boolean; count: number; performance: FieldAgentPerformance[] }>('/v1/reports/advanced/field-performance'),

  getCustomerRiskScores: () =>
    request<{ success: boolean; count: number; riskScores: CustomerRiskScore[] }>('/v1/reports/advanced/customer-risk'),

  getCashBankFlowReports: () =>
    request<{ success: boolean; cashRegisters: any[]; bankAccounts: any[]; recentCashTxs: any[]; recentBankTxs: any[] }>('/v1/reports/advanced/cash-bank-flow'),

  // ──────────────────────────────────────────────────────────────────────────
  // FAZ 7: AI MUHASEBE + OCR + AKILLI FİNANS + OTOMASYON + MALİ MÜŞAVİR API
  // ──────────────────────────────────────────────────────────────────────────

  // AI Asistan & Chat
  askOperationsAssistant: (messages: { role: 'user' | 'assistant'; content: string }[], signal?: AbortSignal) =>
    request<{ success: boolean; answer: string; sources: { label: string; url: string }[] }>(
      '/v1/ai/operations-chat', { method: 'POST', body: JSON.stringify({ messages }), signal }
    ),

  sendAIChatMessage: (data: { message: string; conversationId?: string; userId?: string }) =>
    request<{
      success: boolean;
      conversationId: string;
      answer: string;
      sources?: string[];
      suggestedActions?: any[];
      confidence: number;
      model: string;
    }>('/v1/ai/chat', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getAIDashboardSummary: () =>
    request<{
      success: boolean;
      summary: any;
      recommendations: any[];
    }>('/v1/ai/dashboard'),

  getAIConversations: () =>
    request<{ success: boolean; count: number; conversations: AIConversation[] }>('/v1/ai/conversations'),

  getAIConversationMessages: (conversationId: string) =>
    request<{ success: boolean; count: number; messages: AIMessage[] }>(`/v1/ai/conversations/${conversationId}/messages`),

  // Akıllı Finans & Tahmin
  getCashFlowForecast: (period: CashFlowForecastResult['period'] = '30_DAYS') =>
    request<{ success: boolean; forecast: CashFlowForecastResult }>(`/v1/ai-insights/forecast/cashflow?period=${period}`),

  getStockDepletionForecast: () =>
    request<{ success: boolean; count: number; products: any[] }>('/v1/ai-insights/forecast/stock'),

  getAccountingGuidance: (period?: string) =>
    request<{ success: boolean; guidance: import('../types/accounting').AccountingGuidance }>(`/v1/accounting/guidance${period ? `?period=${encodeURIComponent(period)}` : ''}`),

  getAccountingAuditDesk: () =>
    request<{ success: boolean; count: number; issues: AuditDeskIssue[] }>('/v1/ai-insights/audit-desk'),

  // Document AI / OCR
  getDocumentAIJobs: () =>
    request<{ success: boolean; count: number; jobs: DocumentAIJob[] }>('/v1/document-ai/jobs'),

  getDocumentAIJobDetails: (id: string) =>
    request<{ success: boolean; job: DocumentAIJob }>(`/v1/document-ai/jobs/${id}`),

  // Mali Müşavir Portalı
  getAccountantClients: () =>
    request<{ success: boolean; count: number; clients: AccountantClient[] }>('/v1/accountant/clients'),

  getAccountantMonthlyReport: (tenantId: string, period?: string) =>
    request<{ success: boolean; report: any }>(`/v1/accountant/clients/${tenantId}/monthly-report${period ? `?period=${period}` : ''}`),

  getAccountantDocumentRequests: () =>
    request<{ success: boolean; count: number; requests: DocumentRequest[] }>('/v1/accountant/requests'),

  createAccountantDocumentRequest: (data: {
    tenantId?: string;
    accountantUserId?: string;
    accountantName?: string;
    companyName?: string;
    documentType: string;
    period: string;
    description: string;
    dueDate?: string;
  }) =>
    request<{ success: boolean; message: string; request: DocumentRequest }>('/v1/accountant/requests', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Otomasyon & Webhook
  getAutomationRules: () =>
    request<{ success: boolean; count: number; rules: AutomationRule[] }>('/v1/automations/rules'),

  createAutomationRule: (data: any) =>
    request<{ success: boolean; message: string; rule: AutomationRule }>('/v1/automations/rules', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getAutomationRuns: () =>
    request<{ success: boolean; count: number; runs: AutomationRun[] }>('/v1/automations/runs'),

  testTriggerAutomation: (data: { triggerEvent: string; payload?: any }) =>
    request<{ success: boolean; message: string; runs: AutomationRun[] }>('/v1/automations/test-trigger', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getWebhookEndpoints: () =>
    request<{ success: boolean; count: number; webhooks: WebhookEndpoint[] }>('/v1/automations/webhooks'),

  createWebhookEndpoint: (data: { url: string; description?: string; events?: string[] }) =>
    request<{ success: boolean; message: string; webhook: WebhookEndpoint }>('/v1/automations/webhooks', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // ──────────────────────────────────────────────────────────────────────────
  // FAZ 8: MÜŞTERİ PORTALI + BELGE MERKEZİ + GÖREV & ONAY + İLETİŞİM API
  // ──────────────────────────────────────────────────────────────────────────

  // Müşteri Portalı Dashboard
  createCustomerScreenLink: (customerId: string, expiresInDays = 30) =>
    request<{ success: boolean; token: string; path: string; expiresInDays: number }>('/v1/client/customer-screen/link', { method: 'POST', body: JSON.stringify({ customerId, expiresInDays }) }),
  getPublicCustomerScreen: (token: string) =>
    request<{ success: boolean; customer: any; balances: any[]; openItems: any; invoices: any[]; movements: any[] }>(`/v1/public/customer-screen/${encodeURIComponent(token)}`),
  getCustomerScreen: (customerId: string, signal?: AbortSignal) =>
    request<{ success: boolean; customer: any; balances: any[]; openItems: { receivable: number; payable: number }; invoices: any[]; movements: any[] }>(`/v1/client/customer-screen${buildQuery({ customerId })}`, { signal }),
  getClientDashboard: () =>
    request<{ success: boolean; data: any }>('/v1/client/dashboard'),

  // Belge Merkezi & Dijital Arşiv
  getDocuments: (params?: { folder?: string; category?: string }) =>
    request<{ success: boolean; count: number; documents: DocumentItem[] }>(
      `/v1/documents${params?.folder ? `?folder=${encodeURIComponent(params.folder)}` : params?.category ? `?category=${encodeURIComponent(params.category)}` : ''}`
    ),

  createDocumentShareToken: (data: {
    entityType?: 'DOCUMENT' | 'ACCOUNT_STATEMENT';
    entityId: string;
    title: string;
    password?: string;
    expiresInHours?: number;
    downloadLimit?: number;
  }) =>
    request<{ success: boolean; message: string; shareToken: PublicShareToken }>('/v1/documents/share', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  resolvePublicShareToken: (token: string, password?: string) =>
    request<{
      success: boolean;
      requiresPassword?: boolean;
      title?: string;
      token?: Pick<PublicShareToken, 'title' | 'expiresAt'>;
      data?: { fileUrl: string; fileName: string } | {
        customer: { title: string; currency: string };
        transactions: { id: string; date: string; documentNo: string; debit: number; credit: number; balance: number }[];
      };
    }>(`/v1/documents/public-share/${encodeURIComponent(token)}`,
      password ? { method: 'POST', body: JSON.stringify({ password }) } : undefined),

  // Görev Yönetimi
  getWorkspaceTasks: (status?: string) =>
    request<{ success: boolean; count: number; tasks: WorkspaceTask[] }>(`/v1/tasks${status ? `?status=${status}` : ''}`),

  createWorkspaceTask: (data: any) =>
    request<{ success: boolean; message: string; task: WorkspaceTask }>('/v1/tasks', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateWorkspaceTaskStatus: (id: string, status: string) =>
    request<{ success: boolean; message: string; task: WorkspaceTask }>(`/v1/tasks/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  // Onay Merkezi
  getApprovalRequests: (status?: string) =>
    request<{ success: boolean; count: number; requests: ApprovalRequest[] }>(`/v1/approvals/requests${status ? `?status=${status}` : ''}`),

  getApprovalRules: () =>
    request<{ success: boolean; count: number; rules: ApprovalRule[] }>('/v1/approvals/rules'),

  // 2026-12-17: onay kuralları CRUD (Logo Cloud "Bildirim ve Onay Yönetimi").
  createApprovalRule: (data: { documentType: string; minAmount: number; maxAmount: number; approverRole: string; approvalOrder?: number; isActive?: boolean }) =>
    request<{ success: boolean; rule: ApprovalRule; message: string }>('/v1/approvals/rules', { method: 'POST', body: JSON.stringify(data) }),
  updateApprovalRule: (id: string, data: { documentType: string; minAmount: number; maxAmount: number; approverRole: string; approvalOrder?: number; isActive?: boolean }) =>
    request<{ success: boolean; rule: ApprovalRule; message: string }>(`/v1/approvals/rules/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteApprovalRule: (id: string) =>
    request<{ success: boolean; message: string }>(`/v1/approvals/rules/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  checkApprovalRule: (params: { documentType: string; amount: number }) =>
    request<{ success: boolean; required: boolean; rules: ApprovalRule[]; requiredRole?: string }>(`/v1/approvals/check${buildQuery(params as Record<string, unknown>)}`),

  createApprovalRequest: (data: any) =>
    request<{ success: boolean; message: string; request: ApprovalRequest }>('/v1/approvals/requests', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  processApprovalDecision: (id: string, data: { decision: 'APPROVE' | 'REJECT'; rejectReason?: string }) =>
    request<{ success: boolean; message: string; request: ApprovalRequest }>(`/v1/approvals/requests/${id}/decision`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // İletişim & Mesajlaşma
  getTopicConversations: () =>
    request<{ success: boolean; count: number; conversations: TopicConversation[] }>('/v1/messages/conversations'),

  getTopicMessages: (convId: string) =>
    request<{ success: boolean; count: number; messages: TopicMessage[] }>(`/v1/messages/conversations/${convId}/messages`),

  sendTopicMessage: (data: any) =>
    request<{ success: boolean; conversation: TopicConversation; message: TopicMessage }>('/v1/messages/send', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Destek & Bilgi Bankası
  getSupportTicketsFaz8: () =>
    request<{ success: boolean; count: number; tickets: SupportTicketFaz8[] }>('/v1/support-faz8/tickets'),

  createSupportTicketFaz8: (data: any) =>
    request<{ success: boolean; message: string; ticket: SupportTicketFaz8 }>('/v1/support-faz8/tickets', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getKnowledgeArticles: (q?: string) =>
    request<{ success: boolean; count: number; articles: KnowledgeArticle[] }>(`/v1/support-faz8/knowledge${q ? `?q=${encodeURIComponent(q)}` : ''}`),

  // Cihazlar & Güvenlik
  getUserDevices: () =>
    request<{ success: boolean; count: number; devices: UserDevice[] }>('/v1/devices'),

  terminateUserDevice: (id: string) =>
    request<{ success: boolean; message: string }>(`/v1/devices/${id}/terminate`, {
      method: 'POST',
    }),

  // Aktivite & Audit Logları
  getActivityLogs: (filters?: { user?: string; action?: string; module?: string; from?: string; to?: string; page?: number }) =>
    request<{ success: boolean; count: number; rows: AuditStreamEntry[]; choices: { actions: string[]; modules: string[] }; queueUnavailable: boolean }>(
      `/v1/activity-logs${buildQuery(filters)}`,
    ),

  // Onboarding
  getOnboardingProgress: () =>
    request<{ success: boolean; progress: OnboardingProgress }>('/v1/onboarding/progress'),

  // ──────────────────────────────────────────────────────────────────────────
  // FAZ 9: SAAS PLATFORM + BAYİ + MARKETPLACE + API + WHITE-LABEL API
  // ──────────────────────────────────────────────────────────────────────────

  // Platform Admin
  getPlatformMetrics: () =>
    request<{ success: boolean; totalTenants: number; activeTenants: number; mrr: number; arr: number; arpu: number; activeDealersCount: number; healthIndicators: SystemHealthIndicator[] }>('/v1/platform-admin/metrics'),

  getPlatformTenants: () =>
    request<{ success: boolean; count: number; tenants: any[] }>('/v1/platform-admin/tenants'),

  startPlatformImpersonation: (targetTenantId: string, reason: string) =>
    request<{ success: boolean; message: string; token: string; targetTenantName: string }>('/v1/platform-admin/impersonate', {
      method: 'POST',
      body: JSON.stringify({ targetTenantId, reason }),
    }),

  createPlatformAnnouncement: (data: { title: string; content: string; targetAudience?: string; priority?: string }) =>
    request<{ success: boolean; announcement: any }>('/v1/platform-admin/announcements', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getNoticeRecipients: () =>
    request<{ success: boolean; tenants: { id: string; name: string; companyCode?: string }[] }>('/v1/platform-admin/announcement-recipients'),
  publishNotice: (data: PlatformNoticeInput) =>
    request<{ success: boolean; id: string; recipientCount: number }>('/v1/platform-admin/announcements', {
      method: 'POST', body: JSON.stringify(data),
    }),
  getPlatformNotices: (signal?: AbortSignal) => request<NotificationInbox>('/platform-notices', { signal }),
  markAllNotificationsRead: (tenantId: string) => request<NotificationInbox>('/platform-notices/read-all', {
    method: 'POST', body: JSON.stringify({ tenantId }),
  }),
  markPlatformNoticeRead: (id: string) =>
    request<{ success: boolean }>(`/platform-notices/${encodeURIComponent(id)}/read`, { method: 'POST' }),

  // Bayi & Alt Bayi
  getDealerPartners: (parentId?: string) =>
    request<{ success: boolean; count: number; partners: PartnerNode[] }>(`/v1/dealer/partners${parentId ? `?parentId=${parentId}` : ''}`),

  getDealerCommissions: (partnerId?: string) =>
    request<{ success: boolean; count: number; commissions: CommissionPayoutTx[] }>(`/v1/dealer/commissions${partnerId ? `?partnerId=${partnerId}` : ''}`),

  createDealerPartner: (data: any) =>
    request<{ success: boolean; partner: PartnerNode }>('/v1/dealer/partners', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  approveDealerCommission: (id: string) =>
    request<{ success: boolean; message: string; transaction: CommissionPayoutTx }>(`/v1/dealer/commissions/${id}/approve`, {
      method: 'POST',
    }),

  // Developer & API Platform
  getDeveloperKeys: () =>
    request<{ success: boolean; count: number; keys: ApiKeyCredential[] }>('/v1/developer/keys'),

  createDeveloperKey: (data: { name: string; isSandbox?: boolean; scopes?: string[]; rateLimitTier?: string }) =>
    request<{ success: boolean; credential: ApiKeyCredential; plainSecretKey: string }>('/v1/developer/keys', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  getDeveloperLogs: () =>
    request<{ success: boolean; count: number; logs: ApiUsageLog[] }>('/v1/developer/logs'),

  getDeveloperWebhooks: () =>
    request<{ success: boolean; count: number; webhooks: WebhookSubscriptionItem[] }>('/v1/developer/webhooks'),

  createDeveloperWebhook: (data: { url: string; events?: string[] }) =>
    request<{ success: boolean; webhook: WebhookSubscriptionItem; plainSecret: string }>('/v1/developer/webhooks', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Marketplace
  getMarketplaceApps: (category?: string) =>
    request<{ success: boolean; count: number; apps: MarketplaceAppItem[] }>(`/v1/marketplace/apps${category ? `?category=${category}` : ''}`),

  getMarketplaceConnections: () =>
    request<{ success: boolean; count: number; connections: TenantIntegrationConnection[] }>('/v1/marketplace/connections'),

  connectMarketplaceApp: (data: { appSlug: string; credentials?: Record<string, string> }) =>
    request<{ success: boolean; message: string; connection: TenantIntegrationConnection }>('/v1/marketplace/connect', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  disconnectMarketplaceApp: (appSlug: string) =>
    request<{ success: boolean; message: string }>('/v1/marketplace/disconnect', {
      method: 'POST',
      body: JSON.stringify({ appSlug }),
    }),

  testMarketplaceConnection: (appSlug: string) =>
    request<{ healthy: boolean; latencyMs: number; message: string }>('/v1/marketplace/test-connection', {
      method: 'POST',
      body: JSON.stringify({ appSlug }),
    }),

  // Billing & Subscriptions
  getBillingPortalSummary: () =>
    request<{ success: boolean; data: { creditBalance: number | null } }>('/v1/billing/portal'),

  upgradeBillingPlan: (data: { planSlug: string; billingCycle?: 'monthly' | 'yearly'; couponCode?: string; paymentProvider?: string }) =>
    request<{ success: boolean; subscription: any; paidAmount: number }>('/v1/billing/upgrade', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  buyBillingCredits: (data: { quantity: number; amount: number; paymentProvider?: string }) =>
    request<{ success: boolean; newBalance: number; paymentId: string }>('/v1/billing/buy-credits', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  cancelBillingSubscription: (data: { reason?: string; cancelImmediately?: boolean }) =>
    request<{ success: boolean; message: string; subscription: any }>('/v1/billing/cancel', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // White-Label
  getWhiteLabelProfile: () =>
    request<{ success: boolean; profile: WhiteLabelBrandProfile }>('/v1/whitelabel/profile'),

  saveWhiteLabelProfile: (data: Partial<WhiteLabelBrandProfile>) =>
    request<{ success: boolean; message: string; profile: WhiteLabelBrandProfile }>('/v1/whitelabel/profile', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  verifyWhiteLabelDomain: (domain: string) =>
    request<{ success: boolean; message: string; verification: any }>('/v1/whitelabel/verify-domain', {
      method: 'POST',
      body: JSON.stringify({ domain }),
    }),

  // Promotions & Coupons
  validatePromoCoupon: (code: string, amount?: number) =>
    request<{ valid: boolean; discountAmount: number; message?: string }>('/v1/promotions/validate-coupon', {
      method: 'POST',
      body: JSON.stringify({ code, amount }),
    }),

  getReferralProgramCode: () =>
    request<{ success: boolean; referralCode: string; shareUrl: string; inviterReward: string; inviteeReward: string }>('/v1/promotions/referral-code'),

  // AI Agents & Copilot
  getAIAgents: () =>
    request<{ success: boolean; agents: any[] }>('/v1/ai/agents'),

  runAIAgentScan: (agentId: string) =>
    request<{ success: boolean; result: any }>(`/v1/ai/agents/${agentId}/scan`, {
      method: 'POST',
    }),

  sendAIChat: (data: { message: string; conversationId?: string; agentId?: string }) =>
    request<{ success: boolean; conversationId: string; answer: string; sources?: string[]; suggestedActions?: any[]; confidence: number; model: string }>('/v1/ai/chat', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Canlı QA Test Ekranı (FAZ 25 doğrulama paneli — yalnız SUPER_ADMIN/ADMIN)
  // Uç requireAuth + requireRole ile korunur; token yukarıdaki request() ile otomatik eklenir.
  runQaTestReport: () =>
    request<{ success: boolean; report: any }>('/test-screen/run', { method: 'POST' }),

  // ─── Hızlı Bilişim Entegrasyon Yönetimi (2026-09-14) ───
  // Credential (secretKey/apiKey/token) backend'de kalır, frontend'e dönmez.
  getHizliIntegrations: () =>
    request<{ success: boolean; integrations: any[]; summary: any }>(
      '/admin/integrations/hizli-bilisim'
    ),

  getHizliIntegrationDetail: (tenantId: string) =>
    request<{ success: boolean; integration: any }>(
      `/admin/integrations/hizli-bilisim/${tenantId}`
    ),

  setHizliIntegration: (tenantId: string, enabled: boolean) =>
    request<{ success: boolean; message: string; integrationEnabled: boolean }>(
      `/admin/integrations/hizli-bilisim/${tenantId}`,
      { method: 'PUT', body: JSON.stringify({ enabled }) }
    ),

  // ─── Muhasebe Çekirdeği (2026-12-16 — Logo Cloud uyarlaması) ─────────────
  // Türetilmiş defter: hesap planı, yansıtma şablonları, yevmiye fişleri,
  // mizan, kebir, gelir tablosu, bilanço ve kur farkı dekontları.
  getAccountingAccounts: () =>
    request<{ success: boolean; accounts: import('../types/accounting').AccountingAccount[]; isDefault: boolean; defaults: import('../types/accounting').AccountingAccount[] }>('/v1/accounting/accounts'),
  createAccountingAccount: (data: { code: string; name: string; group: import('../types/accounting').AccountGroup; normalBalance: 'DEBIT' | 'CREDIT' }) =>
    request<{ success: boolean; account: import('../types/accounting').AccountingAccount }>('/v1/accounting/accounts', { method: 'POST', body: JSON.stringify(data) }),
  getAccountingTemplates: () =>
    request<{ success: boolean; templates: import('../types/accounting').AccountingTemplate[]; defaults: import('../types/accounting').AccountingTemplate[] }>('/v1/accounting/templates'),
  saveAccountingTemplate: (source: string, data: Partial<import('../types/accounting').AccountingTemplate>) =>
    request<{ success: boolean; template: import('../types/accounting').AccountingTemplate }>(`/v1/accounting/templates/${encodeURIComponent(source)}`, { method: 'PUT', body: JSON.stringify(data) }),
  resetAccountingTemplate: (source: string) =>
    request<{ success: boolean; message: string }>(`/v1/accounting/templates/${encodeURIComponent(source)}`, { method: 'DELETE' }),
  getAccountingJournal: (params?: { from?: string; to?: string }) =>
    request<{ success: boolean; entries: import('../types/accounting').JournalEntry[]; skipped: import('../types/accounting').SkippedRecord[]; accounts: import('../types/accounting').AccountingAccount[] }>(`/v1/accounting/journal${buildQuery(params as Record<string, unknown>)}`),
  getAccountingTrialBalance: (params?: { from?: string; to?: string }) =>
    request<import('../types/accounting').TrialBalance & { success: boolean; from?: string; to?: string }>(`/v1/accounting/trial-balance${buildQuery(params as Record<string, unknown>)}`),
  getAccountingLedger: (code: string, params?: { from?: string; to?: string }) =>
    request<{ success: boolean; ledger: import('../types/accounting').LedgerAccount }>(`/v1/accounting/ledger${buildQuery({ code, ...params })}`),
  getAccountingIncomeStatement: (params?: { from?: string; to?: string }) =>
    request<import('../types/accounting').IncomeStatement & { success: boolean }>(`/v1/accounting/income-statement${buildQuery(params as Record<string, unknown>)}`),
  getAccountingBalanceSheet: (params?: { from?: string; to?: string }) =>
    request<import('../types/accounting').BalanceSheet & { success: boolean }>(`/v1/accounting/balance-sheet${buildQuery(params as Record<string, unknown>)}`),
  getAccountingSummary: (params?: { from?: string; to?: string }) =>
    request<import('../types/accounting').AccountingSummary>(`/v1/accounting/summary${buildQuery(params as Record<string, unknown>)}`),
  getFxNotes: () =>
    request<{ success: boolean; notes: import('../types/accounting').FxDifferenceNote[] }>('/v1/accounting/fx-notes'),
  createFxNote: (data: { type: 'DEBIT' | 'CREDIT'; date: string; invoiceId?: string; currency: string; originalAmount: number; invoiceRate: number; paymentRate: number; settledAmount?: number; description?: string; cashOrBankCode?: string }) =>
    request<{ success: boolean; note: import('../types/accounting').FxDifferenceNote }>('/v1/accounting/fx-notes', { method: 'POST', body: JSON.stringify(data) }),
  getFxNoteJournal: (id: string) =>
    request<{ success: boolean; entry: import('../types/accounting').JournalEntry }>(`/v1/accounting/fx-notes/${encodeURIComponent(id)}/journal`),
  // ─── Sabit Kıymet / Amortisman (2026-12-17 — Logo Cloud uyarlaması) ────
  getFixedAssets: (params?: { asOf?: string }) =>
    request<{ success: boolean; asOf: string; assets: any[]; totals: { count: number; activeCount: number; disposedCount: number; totalCost: number; accumulatedDepreciation: number; netBookValue: number } }>(`/v1/accounting/fixed-assets${buildQuery(params as Record<string, unknown>)}`),
  createFixedAsset: (data: { name: string; code?: string; category?: string; cost: number; salvageValue?: number; usefulLifeMonths: number; acquiredAt: string; method?: 'STRAIGHT_LINE'; notes?: string }) =>
    request<{ success: boolean; asset: any; message: string }>('/v1/accounting/fixed-assets', { method: 'POST', body: JSON.stringify(data) }),
  updateFixedAsset: (id: string, data: Partial<{ name: string; code: string; category: string; cost: number; salvageValue: number; usefulLifeMonths: number; acquiredAt: string; notes: string; status: 'ACTIVE' | 'DISPOSED'; disposedAt: string }>) =>
    request<{ success: boolean; asset: any; message: string }>(`/v1/accounting/fixed-assets/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteFixedAsset: (id: string) =>
    request<{ success: boolean; message: string }>(`/v1/accounting/fixed-assets/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // ─── Dönem Kilidi (2026-12-17 — eklemeli) ────────────────────────────────
  getPeriodLocks: () =>
    request<{ success: boolean; locks: Array<{ id: string; period: string; note?: string; lockedBy?: string; lockedAt: string }>; today: string }>('/v1/accounting/period-locks'),
  createPeriodLock: (data: { period: string; note?: string }) =>
    request<{ success: boolean; lock: any; message: string }>('/v1/accounting/period-locks', { method: 'POST', body: JSON.stringify(data) }),
  deletePeriodLock: (period: string) =>
    request<{ success: boolean; message: string }>(`/v1/accounting/period-locks/${encodeURIComponent(period)}`, { method: 'DELETE' }),
  // 2026-12-23 (D5): KALICI YEVMMİYE — dönem kapanışı snapshot'ı (yevmiye donar + dönem kilitlenir).
  getJournalSnapshots: () =>
    request<{ success: boolean; snapshots: Array<{ id: string; period: string; entryCount: number; debitTotal: number; creditTotal: number; balanced: boolean; hash: string; closedBy?: string; closedAt: string; hashValid: boolean }> }>('/v1/accounting/journal/snapshots'),
  getJournalPeriod: (period: string) =>
    request<{ success: boolean; period: string; entries: any[]; skipped: any[]; frozen: boolean; snapshotValid?: boolean }>(`/v1/accounting/journal/period?period=${encodeURIComponent(period)}`),
  closeJournalPeriod: (data: { period: string; note?: string }) =>
    request<{ success: boolean; snapshot: any; lock: any; message: string }>('/v1/accounting/journal/period-close', { method: 'POST', body: JSON.stringify(data) }),
  unlockJournalPeriod: (period: string) =>
    request<{ success: boolean; message: string }>('/v1/accounting/journal/period-unlock', { method: 'POST', body: JSON.stringify({ period }) }),

  // ─── Maliyet Katmanı Raporları (2026-12-16 — Logo Cloud uyarlaması) ──────
  // FIFO / LIFO / hareketli ortalama / son alış — stok hareketlerinden türetilir.
  getCostingValuation: (method?: string) =>
    request<{ success: boolean; method: string; methodLabel: string; rows: any[]; totals: { onHand: number; inventoryValue: number; cardValue: number; difference: number } }>(`/v1/reports/costing/valuation${buildQuery({ method })}`),
  getCostingProfitability: (params?: { method?: string; from?: string; to?: string }) =>
    request<{ success: boolean; method: string; methodLabel: string; from?: string; to?: string; totals: { revenue: number; cost: number; grossProfit: number; marginPercent: number; quantitySold: number; invoiceCount: number }; byProduct: any[]; byInvoice: any[]; lines: any[] }>(`/v1/reports/costing/profitability${buildQuery(params as Record<string, unknown>)}`),
  getCostingCogs: (params?: { method?: string; from?: string; to?: string }) =>
    request<{ success: boolean; method: string; methodLabel: string; cogs: number; movementCount: number; fallbackCount: number }>(`/v1/reports/costing/cogs${buildQuery(params as Record<string, unknown>)}`),
  getCostingMethods: () =>
    request<{ success: boolean; methods: Array<{ id: string; label: string }>; defaultMethod: string }>('/v1/reports/costing/methods'),
  // ─── EK RAPORLAR (2026-12-17 — Logo Cloud uyarlaması) ───────────────
  getInventoryReport: (params?: { from?: string; to?: string; warehouseId?: string; productId?: string; categoryId?: string; groupId?: string; search?: string; onlyCritical?: '1' | 'true' }) =>
    request<{ success: boolean; from?: string; to?: string; rows: any[]; totals: { rowCount: number; totalQuantity: number; totalIn: number; totalOut: number; criticalCount: number; stockValue: number } }>(`/v1/reports/inventory${buildQuery(params as Record<string, unknown>)}`),
  getCollectionAnalysis: (params?: { from?: string; to?: string }) =>
    request<{ success: boolean; from?: string; to?: string; lines: any[]; byKind: any[]; byCurrency: any[]; byCustomer: any[]; byMonth: any[]; byDay: any[]; totals: { count: number; byCurrency: any[] } }>(`/v1/reports/collection-analysis${buildQuery(params as Record<string, unknown>)}`),
  getChecksStatusReport: (params?: { kind?: 'CHECK' | 'PROMISSORY' | 'ALL'; direction?: 'INCOMING' | 'OUTGOING' | 'ALL'; status?: string; customerId?: string; from?: string; to?: string; overdue?: '1'; search?: string }) =>
    request<{ success: boolean; today: string; rows: any[]; byStatus: Record<string, { count: number; amount: number; remaining: number }>; byKind: Record<string, { count: number; amount: number; remaining: number }>; totals: { count: number; amount: number; collectedAmount: number; remainingAmount: number; overdueCount: number; partialCount: number } }>(`/v1/reports/checks-status${buildQuery(params as Record<string, unknown>)}`),
  // 2026-12-17: AÇIK İRSALİYE RAPORU (Logo Cloud "Açık İrsaliye Raporu").
  getOpenWaybillsReport: (params?: { type?: 'SALES_DESPATCH' | 'PURCHASE_DESPATCH'; customerId?: string; from?: string; to?: string; search?: string }) =>
    request<{ success: boolean; from?: string; to?: string; rows: any[]; byCustomer: any[]; totals: { count: number; quantity: number; amount: number; salesCount: number; purchaseCount: number; customerCount: number } }>(`/v1/reports/open-waybills${buildQuery(params as Record<string, unknown>)}`),
  // ─── Seri / Lot Raporu (2026-12-16 — Logo Cloud uyarlaması) ──────────────
  getSerialLotReport: (params?: { productId?: string; variantId?: string; lotNo?: string; serial?: string; expiry?: 'ALL' | 'EXPIRED' | 'SOON'; search?: string; today?: string }) =>
    request<{ success: boolean; today: string; lotRows: any[]; serialRows: any[]; totals: { lotCount: number; lotBalance: number; serialInStock: number; expiredLots: number; expiringSoonLots: number } }>(`/v1/products/serial-lot-report${buildQuery(params as Record<string, unknown>)}`),
  // 2026-12-17: Logo Cloud ek raporları — hareket dökümü, miktar özeti, SKT dökümü.
  getSerialLotMovements: (params?: { productId?: string; variantId?: string; lotNo?: string; serial?: string; direction?: 'ALL' | 'IN' | 'OUT'; from?: string; to?: string; search?: string; excludeTransfers?: '1'; limit?: number }) =>
    request<{ success: boolean; rows: any[]; totals: { count: number; inQuantity: number; outQuantity: number } }>(`/v1/products/serial-lot-movements${buildQuery(params as Record<string, unknown>)}`),
  getSerialLotQuantitySummary: (params?: { today?: string; search?: string }) =>
    request<{ success: boolean; today: string; rows: any[] }>(`/v1/products/serial-lot-quantity-summary${buildQuery(params as Record<string, unknown>)}`),
  getSerialLotExpirySchedule: (params?: { today?: string; withinDays?: number; stepDays?: number; search?: string }) =>
    request<{ success: boolean; today: string; withinDays: number; batches: any[]; rows: any[]; totals: { lotCount: number; lotBalance: number } }>(`/v1/products/serial-lot-expiry-schedule${buildQuery(params as Record<string, unknown>)}`),
  // 2026-12-17: Reçete / ürün ağacı (BOM) — Logo Cloud "Hızlı Üretim" uyarlaması.
  getRecipes: () =>
    request<{ success: boolean; recipes: any[] }>('/v1/recipes'),
  getRecipe: (productId: string) =>
    request<{ success: boolean; productId: string; recipe: any | null }>(`/v1/recipes/${encodeURIComponent(productId)}`),
  saveRecipe: (productId: string, data: { lines: Array<{ componentId: string; quantity: number; scrapRate?: number; note?: string }>; active?: boolean; notes?: string }) =>
    request<{ success: boolean; recipe: any; message: string }>(`/v1/recipes/${encodeURIComponent(productId)}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteRecipe: (productId: string) =>
    request<{ success: boolean; message: string }>(`/v1/recipes/${encodeURIComponent(productId)}`, { method: 'DELETE' }),
  explodeRecipe: (productId: string, quantity: number) =>
    request<{ success: boolean; productId: string; quantity: number; lines: any[]; intermediates: any[]; warning?: string }>(`/v1/recipes/${encodeURIComponent(productId)}/explode${buildQuery({ quantity })}`),
  // 2026-12-23 (D4): ÜRETİM EMRİ — reçeteden hammadde çıkışı + fire + mamul girişi.
  getProductionOrders: (params?: { status?: string }) =>
    request<{ success: boolean; orders: any[] }>(`/v1/production-orders${buildQuery(params as Record<string, unknown>)}`),
  previewProductionOrder: (data: { productId: string; quantity: number; warehouseId: string; extraScrapPct?: number }) =>
    request<{ success: boolean; plan: any }>('/v1/production-orders/preview', { method: 'POST', body: JSON.stringify(data) }),
  createProductionOrder: (data: { productId: string; quantity: number; warehouseId: string; extraScrapPct?: number; date?: string; notes?: string }) =>
    request<{ success: boolean; order: any; message: string }>('/v1/production-orders', { method: 'POST', body: JSON.stringify(data) }),
  completeProductionOrder: (id: string) =>
    request<{ success: boolean; order: any; movements: any[]; message: string }>(`/v1/production-orders/${encodeURIComponent(id)}/complete`, { method: 'POST', body: '{}' }),
  cancelProductionOrder: (id: string, reason?: string) =>
    request<{ success: boolean; order: any; message: string }>(`/v1/production-orders/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  // 2026-12-17: Cari mutabakat beyanı / e-Mutabakat (Logo Cloud "Online Mutabakat").
  getReconciliationStatements: () =>
    request<{ success: boolean; statements: any[]; summary: { total: number; byStatus: Record<string, number>; confirmedAmountByCurrency: any[] } }>('/v1/reconciliation'),
  createReconciliationStatement: (data: { customerId: string; from: string; to: string; notes?: string; message?: string }) =>
    request<{ success: boolean; statement: any; message: string }>('/v1/reconciliation', { method: 'POST', body: JSON.stringify(data) }),
  getReconciliationStatement: (id: string) =>
    request<{ success: boolean; statement: any; snapshot: any | null }>(`/v1/reconciliation/${encodeURIComponent(id)}`),
  sendReconciliationStatement: (id: string) =>
    request<{ success: boolean; statement: any; publicPath: string; message: string }>(`/v1/reconciliation/${encodeURIComponent(id)}/send`, { method: 'POST', body: '{}' }),
  cancelReconciliationStatement: (id: string) =>
    request<{ success: boolean; statement: any; message: string }>(`/v1/reconciliation/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: '{}' }),
  // 2026-12-18: karşı taraf public sayfası (oturumsuz; yalnız token bilen erişir).
  getReconciliationPublic: (token: string) =>
    request<{ success: boolean; statement: { customerTitle: string; from: string; to: string; balances: Array<{ currency: string; debit: number; credit: number; balance: number }>; movementCount: number; status: string; message?: string; notes?: string; sentAt?: string; respondedAt?: string; responseNote?: string } }>(`/v1/reconciliation-public/${encodeURIComponent(token)}`),
  respondReconciliationPublic: (token: string, data: { decision: 'CONFIRM' | 'DISPUTE'; name?: string; note?: string }) =>
    request<{ success: boolean; status: string; message: string }>(`/v1/reconciliation-public/${encodeURIComponent(token)}/respond`, { method: 'POST', body: JSON.stringify(data) }),
  // ─── Ürün Sınıflandırma: Kategori / Grup CRUD (2026-12-16 — Logo Cloud) ──
  getProductCategories: () =>
    request<{ success: boolean; categories: any[] }>('/v1/product-categories'),
  // ─── Rezerve / Kullanılabilir Stok (2026-12-17 — Logo Cloud) ───────────
  getStockAvailability: (params?: { productId?: string; warehouseId?: string }) =>
    request<{ success: boolean; rows: Array<{ productId: string; variantId?: string; warehouseId: string; onHand: number; reserved: number; available: number; negativeAvailable: boolean }>; totals: { onHand: number; reserved: number; available: number; negativeAvailableCount: number }; orders: any[] }>(`/v1/products/stock-availability${buildQuery(params as Record<string, unknown>)}`),
  createProductCategory: (data: { name: string; code?: string; parentId?: string | null; status?: 'ACTIVE' | 'PASSIVE' }) =>
    request<{ success: boolean; category: any }>('/v1/product-categories', { method: 'POST', body: JSON.stringify(data) }),
  updateProductCategory: (id: string, data: { name?: string; code?: string; parentId?: string | null; status?: 'ACTIVE' | 'PASSIVE' }) =>
    request<{ success: boolean; category: any }>(`/v1/product-categories/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  getProductGroupsApi: () =>
    request<{ success: boolean; groups: any[] }>('/v1/product-groups'),
  // 2026-12-20: Markalar — ürünlerin `brand` alanından türetilmiş liste + toplu yeniden adlandırma.
  getProductBrands: () =>
    request<{ success: boolean; brands: Array<{ name: string; productCount: number }> }>('/v1/product-brands'),
  renameProductBrand: (from: string, to: string) =>
    request<{ success: boolean; updated: number; message: string }>('/v1/product-brands', { method: 'PUT', body: JSON.stringify({ from, to }) }),
  createProductGroup: (data: { name: string; code?: string }) =>
    request<{ success: boolean; group: any }>('/v1/product-groups', { method: 'POST', body: JSON.stringify(data) }),
  updateProductGroup: (id: string, data: { name?: string; code?: string }) =>
    request<{ success: boolean; group: any }>(`/v1/product-groups/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  // ─── Otomatik Tedarik Önerisi (2026-12-16 — Logo Cloud uyarlaması) ────────
  getReplenishmentSuggestions: (params?: { warehouseId?: string; zeroOnly?: '1' }) =>
    request<{ success: boolean; today: string; items: any[]; totals: { productCount: number; estimatedTotal: number; withoutSupplier: number }; groups: any[] }>(`/quotes/orders/replenishment${buildQuery(params as Record<string, unknown>)}`),
  autoReplenishOrders: (data: { productIds?: string[]; warehouseId?: string; groupBySupplier?: boolean; supplierId?: string; deliveryDate?: string; notes?: string }) =>
    request<{ success: boolean; message: string; orders: any[]; unassigned: any[] }>('/quotes/orders/auto-replenish', { method: 'POST', body: JSON.stringify(data) }),
  // ─── Teminat Mektupları (2026-12-16 — Logo Cloud uyarlaması) ─────────────
  getLettersOfGuarantee: (params?: { direction?: 'RECEIVED' | 'ISSUED'; status?: string }) =>
    request<{ success: boolean; letters: any[]; totals: any; byCurrency: any[]; today: string }>(`/v1/letters-of-guarantee${buildQuery(params as Record<string, unknown>)}`),
  createLetterOfGuarantee: (data: { direction: 'RECEIVED' | 'ISSUED'; type: string; amount: number; currency?: string; issueDate?: string; expiryDate: string; bankName?: string; branchName?: string; customerId?: string; customerTitle?: string; relatedInvoiceNo?: string; notes?: string }) =>
    request<{ success: boolean; letter: any }>('/v1/letters-of-guarantee', { method: 'POST', body: JSON.stringify(data) }),
  updateLetterOfGuaranteeStatus: (id: string, status: string) =>
    request<{ success: boolean; letter: any }>(`/v1/letters-of-guarantee/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  deleteLetterOfGuarantee: (id: string) =>
    request<{ success: boolean; message: string }>(`/v1/letters-of-guarantee/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // ─── Ödeme / Tahsilat Taksit Planları (2026-12-16 — Logo Cloud) ─────────
  getInstallments: (params?: { direction?: 'RECEIVABLE' | 'PAYABLE' }) =>
    request<{ success: boolean; plans: any[] }>(`/v1/installments${buildQuery(params as Record<string, unknown>)}`),
  getInstallment: (id: string) =>
    request<{ success: boolean; plan: any }>(`/v1/installments/${encodeURIComponent(id)}`),
  getUpcomingInstallments: (params?: { from?: string; to?: string; direction?: 'RECEIVABLE' | 'PAYABLE' | 'ALL' }) =>
    request<{ success: boolean; today: string; rows: any[]; totals: any[] }>(`/v1/installments/upcoming${buildQuery(params as Record<string, unknown>)}`),
  createInstallmentPlan: (data: { direction: 'RECEIVABLE' | 'PAYABLE'; totalAmount: number; currency?: string; firstDueDate: string; installmentCount: number; intervalDays?: number; intervalMonths?: number; customerId?: string; documentId?: string; note?: string }) =>
    request<{ success: boolean; plan: any }>('/v1/installments', { method: 'POST', body: JSON.stringify(data) }),
  payInstallment: (planId: string, no: number, data: { amount: number; date?: string; cashRegisterId?: string; bankAccountId?: string; description?: string }) =>
    request<{ success: boolean; plan: any }>(`/v1/installments/${encodeURIComponent(planId)}/payments/${no}`, { method: 'POST', body: JSON.stringify(data) }),
  cancelInstallmentPlan: (id: string, reason?: string) =>
    request<{ success: boolean; plan: any }>(`/v1/installments/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  partialCollectCheck: (id: string, data: { amount: number; date?: string; cashRegisterId?: string; bankAccountId?: string; description?: string }) =>
    request<{ success: boolean; checkNote: any; remaining: number; message: string }>(`/checks/${encodeURIComponent(id)}/partial`, { method: 'POST', body: JSON.stringify(data) }),
  // ─── Ödeme Emri Fişi / Ödeme Planı (2026-12-17 — Logo Cloud uyarlaması) ──
  getPaymentOrderSlips: (params?: { direction?: 'PAYMENT' | 'COLLECTION'; status?: string; customerId?: string }) =>
    request<{ success: boolean; slips: any[] }>(`/v1/payment-order-slips${buildQuery(params as Record<string, unknown>)}`),
  getPaymentOrderSlip: (id: string) =>
    request<{ success: boolean; slip: any }>(`/v1/payment-order-slips/${encodeURIComponent(id)}`),
  createPaymentOrderSlip: (data: { direction: 'PAYMENT' | 'COLLECTION'; customerId: string; currency?: string; plannedDate: string; description?: string; items: Array<{ description: string; amount: number; dueDate?: string; invoiceId?: string; invoiceNo?: string }>; installmentPlanId?: string }) =>
    request<{ success: boolean; slip: any; message: string }>('/v1/payment-order-slips', { method: 'POST', body: JSON.stringify(data) }),
  applyPaymentOrderSlip: (id: string, data: { cashRegisterId?: string; bankAccountId?: string; date?: string; description?: string }) =>
    request<{ success: boolean; slip: any; message: string }>(`/v1/payment-order-slips/${encodeURIComponent(id)}/apply`, { method: 'POST', body: JSON.stringify(data) }),
  cancelPaymentOrderSlip: (id: string, reason?: string) =>
    request<{ success: boolean; slip: any; message: string }>(`/v1/payment-order-slips/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  // ─── Sayım Farkı Fişi (2026-12-17 — Logo Cloud uyarlaması) ─────────────
  getStockCounts: () =>
    request<{ success: boolean; stockCounts: any[] }>('/v1/stock-counts'),
  getStockCountVarianceSlips: () =>
    request<{ success: boolean; slips: any[] }>('/v1/stock-counts/variance-slips'),
  createStockCountVarianceSlip: (data: { stockCountId: string; applyMovements?: boolean; notes?: string }) =>
    request<{ success: boolean; slip: any; movementsWritten: number; message: string }>('/v1/stock-counts/variance-slips', { method: 'POST', body: JSON.stringify(data) }),
  applyStockCountVarianceSlip: (slipId: string) =>
    request<{ success: boolean; slip: any; movementsWritten: number; message: string }>(`/v1/stock-counts/variance-slips/${encodeURIComponent(slipId)}/apply`, { method: 'POST' }),
};

