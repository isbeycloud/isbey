import { transferIncomingItem } from '../../services/invoiceTransferOperations';
import { Router, Request, Response } from 'express';
import { storage } from '../../db/storage';
import { hasRequestPermission, PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { ElectronicDocumentService } from '../../services/electronicDocumentService';
import { IncomingInvoiceService } from '../../services/incomingInvoiceService';
import { IncomingDespatchService } from '../../services/incomingDespatchService';
import { HizliConnectService } from '../../services/hizliConnectService';
import { DocumentStorageService } from '../../services/documentStorageService';
import { ProviderConfigurationError, ProviderTransportError } from '../../services/providers/providerFactory';
import { IncomingDocumentError } from '../../errors/incomingDocumentError';
import {
  operationalStatus,
  operasyonDurumunaUygun,
  urunIndeksiKur,
  sayilariTopla,
  type OperationalStatus,
  type RawStatus,
} from '../../services/incomingDocumentStatus';
import { DocumentVisualError, resolveErpDocumentVisual, prepareDocumentVisual, archiveOriginalInvoice } from '../../services/documentVisualService';
import { formatXmlForDisplay } from '../../services/ubl/xmlPrettyPrint';
import { WarehouseGateError } from '../../security/tenantOwnership';
import type { SyncSummary } from '../../services/incomingSyncContract';
import { inspectIncomingTransfer, TRANSFER_BATCH_SIZE } from '../../services/incomingBulkTransfer';
import { menuAllowsPath } from '../../../src/data/erpMenus';
import { allowsElectronicService, serviceAllowsPath } from '../../../src/data/serviceAccess';
import { electronicDocumentSections, type ElectronicDocumentSection, type ElectronicRegistryRow } from '../../../src/data/hizliBilisimNavigation';
import { getHizliProviderDocumentVisual, HizliDirectoryConfigurationError, listHizliProviderDocuments } from '../../services/hizliDocumentDirectory';
import { HizliWsCredentialError } from '../../services/hizliTenantCredentialRegistry';
import { historyDates } from '../../services/outgoingTransferOperations';
import { canQueueTransfer } from '../../services/transferQueueWorker';
import { getAutoTransferPanel, runAutoTransferForTenant } from '../../services/autoTransferService';

export const v1EDocumentsRouter = Router();

v1EDocumentsRouter.use(requireAuth, resolveTenant);

v1EDocumentsRouter.get('/provider-list/:section/:uuid/visual', requirePermission(PERMISSIONS.EINVOICE_VIEW), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const section = String(req.params.section) as ElectronicDocumentSection;
  const uuid = String(req.params.uuid);
  if (!Object.hasOwn(electronicDocumentSections, section) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(uuid)) {
    return res.status(400).json({ success: false, message: 'Geçerli bir belge ve ETTN seçin.' });
  }
  if (!allowsElectronicService(req.user.serviceModuleIds, electronicDocumentSections[section].service)) {
    return res.status(403).json({ success: false, message: 'Bu e-hizmet seçili paketlerinizde bulunmuyor.' });
  }
  try {
    res.json(await getHizliProviderDocumentVisual(req.tenantId!, section, uuid));
  } catch (error) {
    if (error instanceof DocumentVisualError || error instanceof HizliDirectoryConfigurationError) {
      return res.status(error instanceof DocumentVisualError ? error.status : 409).json({ success: false, message: error.message });
    }
    return res.status(502).json({ success: false, message: 'Belge görüntülenemedi. Hızlı Bilişim bağlantısını kontrol edin.' });
  }
});

v1EDocumentsRouter.get('/provider-list/:section', requirePermission(PERMISSIONS.EINVOICE_VIEW), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const key = String(req.params.section);
  if (!Object.hasOwn(electronicDocumentSections, key)) {
    return res.status(400).json({ success: false, message: 'Geçersiz e-belge listesi.' });
  }
  const section = key as ElectronicDocumentSection;
  if (!allowsElectronicService(req.user!.serviceModuleIds, electronicDocumentSections[section].service)) {
    return res.status(403).json({ success: false, message: 'Bu e-hizmet seçili paketlerinizde bulunmuyor.' });
  }
  const { startDate, endDate } = req.query;
  if (typeof endDate !== 'string' || !historyDates(startDate, endDate)) {
    return res.status(400).json({ success: false, message: 'En fazla 93 günlük geçerli bir tarih aralığı seçin.' });
  }
  try {
    const direction = section === 'incoming-despatch' || section === 'outgoing-despatch' ? section
      : electronicDocumentSections[section].direction === 'INCOMING' ? 'incoming' : 'outgoing';
    return res.json({ success: true, ...await listHizliProviderDocuments(req.tenantId!, section, startDate, endDate, canQueueTransfer(req.user, direction)) });
  } catch (error) {
    if (error instanceof HizliDirectoryConfigurationError || error instanceof HizliWsCredentialError) {
      if (!error.code) return res.status(409).json({ success: false, message: error.message });
      const settingsPath = '/api/v1/e-invoice/settings/hizli-connection';
      const canConfigure = hasRequestPermission(req, PERMISSIONS.COMPANY_UPDATE) &&
        serviceAllowsPath(req.user!.serviceMenuIds, settingsPath) && menuAllowsPath(req.user!.allowedMenuIds, settingsPath);
      return res.status(409).json({
        success: false,
        code: canConfigure ? error.code : 'HIZLI_WS_ADMIN_REQUIRED',
        message: canConfigure ? error.message : 'Hızlı Bilişim portal bağlantısını güncellemesi için firma yöneticinize başvurun.',
      });
    }
    return res.status(502).json({ success: false, message: 'Hızlı Bilişim belge listesi alınamadı. Firma bağlantısını kontrol edip tekrar deneyin.' });
  }
});

v1EDocumentsRouter.get('/registry/:section', requirePermission(PERMISSIONS.EINVOICE_VIEW), (req, res) => {
  const key = String(req.params.section);
  if (!Object.hasOwn(electronicDocumentSections, key)) {
    return res.status(400).json({ success: false, message: 'Geçersiz e-belge listesi.' });
  }
  const section = electronicDocumentSections[key as ElectronicDocumentSection];
  if (!allowsElectronicService(req.user!.serviceModuleIds, section.service)) {
    return res.status(403).json({ success: false, message: 'Bu e-hizmet seçili paketlerinizde bulunmuyor.' });
  }

  const tenantId = req.tenantId!;
  const db = storage.getState();
  const outgoing = section.direction === 'OUTGOING';
  const matchesProfile = (profile?: string) => section.type === 'DESPATCH' ||
    (section.service === 'EARSIV' ? profile === 'EARSIVFATURA' : !!profile && profile !== 'EARSIVFATURA');
  const own = (owner?: string) => owner === tenantId || (!owner && tenantId === 'tnt-isbey');
  const rows: ElectronicRegistryRow[] = [];
  const queuedInvoiceIds = new Set<string>();
  const documentUuids = new Set<string>();
  for (const document of db.electronicDocuments || []) {
    if (!own(document.tenantId) || document.documentType !== section.type ||
        document.documentDirection !== section.direction || !matchesProfile(document.profile)) continue;
    if (document.internalDocumentId) queuedInvoiceIds.add(document.internalDocumentId);
    if (document.uuid) documentUuids.add(document.uuid.toLowerCase());
    rows.push({
      id: document.id, number: document.documentNumber, uuid: document.uuid,
      date: document.sentAt || document.receivedAt || document.createdAt,
      counterparty: outgoing ? document.receiverTitle : document.senderTitle, status: document.status,
    });
  }
  if (section.type === 'INVOICE') {
    for (const invoice of db.invoices || []) {
      const uuid = invoice.eInvoiceUUID || '';
      const matchesDirection = outgoing ? invoice.type === 'SALES' || invoice.type === 'RETAIL_POS' : invoice.type === 'PURCHASE';
      if (invoice.isDeleted || !own(invoice.tenantId || invoice.companyId) ||
          !matchesDirection || !matchesProfile(invoice.invoiceProfile) ||
          (section.service !== 'EARSIV' && !uuid) || queuedInvoiceIds.has(invoice.id) ||
          (uuid && documentUuids.has(uuid.toLowerCase()))) continue;
      rows.push({
        id: invoice.id, number: invoice.invoiceNo, uuid, date: invoice.date,
        counterparty: invoice.customerTitle, status: uuid ? invoice.eInvoiceStatus || 'REGISTERED' : 'REGISTERED',
      });
    }
  }
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLocaleLowerCase('tr-TR') : '';
  const filtered = search ? rows.filter(row =>
    [row.number, row.uuid, row.counterparty].some(value => value?.toLocaleLowerCase('tr-TR').includes(search))
  ) : rows;
  filtered.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.id.localeCompare(b.id));
  const pageSize = 25;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(pages, Math.max(1, Number.parseInt(String(req.query.page), 10) || 1));
  res.json({ success: true, data: filtered.slice((page - 1) * pageSize, page * pageSize), page, pages, total: filtered.length });
});

function incomingCardAccess(req: Request) {
  const matches = (permission: string, path: string) => {
    const user = req.user!;
    return menuAllowsPath(user.allowedMenuIds, path) && serviceAllowsPath(user.serviceMenuIds, path) &&
      (user.role === 'SUPER_ADMIN' || req.userRole === 'platform_admin' ||
        (req.userPermissions || []).some(code => ['*', permission, permission.split('.')[0] + '.*'].includes(code)));
  };
  return { supplier: matches(PERMISSIONS.CUSTOMERS_CREATE, '/api/v1/customers'),
    product: matches(PERMISSIONS.PRODUCTS_CREATE, '/api/v1/products') };
}

v1EDocumentsRouter.get('/incoming/bulk-preview', requirePermission(PERMISSIONS.EINVOICE_VIEW), (req, res) => {
  const { startDate, endDate, supplier, documentNo, page = '1', ids } = req.query;
  const selection = typeof ids === 'string' ? ids.split(',') : [];
  const date = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  if ((ids === undefined && (!date(startDate) || !date(endDate) || startDate > endDate || Date.parse(endDate) - Date.parse(startDate) > 366 * 86400000)) ||
      (ids !== undefined && (selection.length < 1 || selection.length > TRANSFER_BATCH_SIZE || new Set(selection).size !== selection.length || selection.some(id => !/^[\w-]{1,100}$/.test(id)))) ||
      (supplier !== undefined && (typeof supplier !== 'string' || supplier.length > 120)) ||
      (documentNo !== undefined && (typeof documentNo !== 'string' || documentNo.length > 80)) ||
      typeof page !== 'string' || !/^[1-9]\d{0,6}$/.test(page)) {
    res.status(400).json({ success: false, message: 'Geçerli filtreler ve en fazla bir yıllık tarih aralığı girin.' });
    return;
  }
  if (selection.length && !canQueueTransfer(req.user, 'incoming')) {
    res.status(403).json({ success: false, message: 'Toplu aktarım yetkiniz yok.' });
    return;
  }
  const tenantId = req.tenantId!;
  const search = typeof supplier === 'string' ? supplier.trim().toLocaleLowerCase('tr-TR') : '';
  const number = typeof documentNo === 'string' ? documentNo.trim().toUpperCase() : '';
  const list = (storage.getState().incomingInvoices || []).filter(row =>
    row.tenantId === tenantId && row.documentKind !== 'DESPATCH' && typeof row.issueDate === 'string' &&
    (selection.length ? selection.includes(row.id) : row.issueDate >= String(startDate) && row.issueDate.slice(0, 10) <= String(endDate)) &&
    (!number || row.invoiceNo?.toUpperCase().includes(number)) &&
    (!search || row.supplierTitle?.toLocaleLowerCase('tr-TR').includes(search) || row.supplierTaxNumber?.includes(search))
  ).sort((a, b) => b.issueDate.localeCompare(a.issueDate) || a.id.localeCompare(b.id));
  const offset = (Number(page) - 1) * TRANSFER_BATCH_SIZE;
  const cardAccess = incomingCardAccess(req);
  const rows = list.slice(offset, offset + TRANSFER_BATCH_SIZE).map(record => {
    const { transfer, ...preview } = inspectIncomingTransfer(tenantId, record, cardAccess);
    return preview;
  });
  res.json({ success: true, data: rows, total: list.length, page: Number(page), pageSize: TRANSFER_BATCH_SIZE });
});

/**
 * GET /incoming/auto-transfer-panel — Kontrol paneli verisi: aktarılan,
 * sorunlu, eşleştirme bekleyen ve hazır belgelerin listeleri + anahtar durumu.
 * Kart erişimi bulk-preview ile aynı kapıdan hesaplanır.
 */
v1EDocumentsRouter.get('/incoming/auto-transfer-panel', requirePermission(PERMISSIONS.EINVOICE_VIEW), (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, panel: getAutoTransferPanel(req.tenantId!, incomingCardAccess(req)) });
});

/**
 * POST /incoming/auto-transfer-run — "Şimdi çalıştır": anahtar AÇIKSA eşitler
 * ve hazır belgeleri aktarır. Anahtar kapalıysa ağa çıkarılmaz (skipped döner).
 */
v1EDocumentsRouter.post('/incoming/auto-transfer-run', requirePermission(PERMISSIONS.EINVOICE_VIEW),
  requirePermission(PERMISSIONS.INVOICES_CREATE), async (req, res) => {
    try {
      const result = await runAutoTransferForTenant(req.tenantId!,
        { id: req.user.id, name: req.user.fullName || req.user.username }, incomingCardAccess(req));
      return res.json({ success: true, ...result, panel: getAutoTransferPanel(req.tenantId!, incomingCardAccess(req)) });
    } catch (error: any) {
      return res.status(502).json({ success: false, message: error instanceof Error ? error.message : 'Otomatik aktarım koşusu tamamlanamadı.' });
    }
  });

v1EDocumentsRouter.post('/incoming/bulk-transfer', requirePermission(PERMISSIONS.EINVOICE_VIEW),
  requirePermission(PERMISSIONS.INVOICES_CREATE), async (req, res) => {
    const selections: unknown = req.body?.documents;
    const valid = (value: unknown): value is { id: string; revision: string } => {
      if (!value || typeof value !== 'object') return false;
      const { id, revision } = value as Record<string, unknown>;
      return typeof id === 'string' && id.length > 0 && id.length <= 100 &&
        typeof revision === 'string' && /^[a-f0-9]{64}$/.test(revision);
    };
    if (!Array.isArray(selections) || !selections.length || selections.length > TRANSFER_BATCH_SIZE ||
        !selections.every(valid) || new Set(selections.map(row => row.id)).size !== selections.length) {
      res.status(400).json({ success: false, message: 'Önizlemeden en fazla 20 farklı belge seçin.' });
      return;
    }
    const tenantId = req.tenantId!;
    const results = [];
    const actor = { id: req.user.id, name: req.user.fullName || req.user.username };
    for (const item of selections) {
      try { results.push(await transferIncomingItem(tenantId, actor, item, incomingCardAccess(req))); }
      catch { results.push({ id: item.id, outcome: 'review', message: 'Aktarım tamamlanamadı. Belge durumunu yeniden sorgulayın.' }); }
    }
    res.json({ success: true, results });
  });

// ERP listelerindeki faturalar/irsaliyeler: aynı oturum ve tenant sınırıyla XSLT önizleme.
function erpVisual(kind: 'INVOICE' | 'DESPATCH') {
  return async (req: Request, res: Response) => {
    try {
      res.json(await resolveErpDocumentVisual(String(req.params.id), req.tenantId!, kind, { refreshFromProvider: req.query.source === 'provider' }));
    } catch (err: any) {
      belgeHatasi(res, err);
    }
  };
}
v1EDocumentsRouter.get('/erp-invoices/:id/visual', requirePermission(PERMISSIONS.INVOICES_VIEW), erpVisual('INVOICE'));
v1EDocumentsRouter.get('/erp-waybills/:id/visual', requirePermission(PERMISSIONS.WAYBILLS_VIEW), erpVisual('DESPATCH'));
v1EDocumentsRouter.post('/erp-invoices/:id/original-xml', requirePermission(PERMISSIONS.INVOICES_UPDATE), (req: Request, res: Response) => {
  try { res.json(archiveOriginalInvoice(String(req.params.id), req.tenantId!, req.body?.xml)); }
  catch (err: any) { belgeHatasi(res, err); }
});

/**
 * 2026-09-12: Entegratör hatalarını SINIFINA göre ayırır:
 *   - yapılandırma eksiği  → 503 + `configured: false` (kurulum sorunu)
 *   - entegratöre ulaşılamama → 502 (üst bağımlılık arızası)
 *   - diğer (doğrulama vb.)   → 400 (istemci kusuru)
 * Önceden ilk ikisi de 400'e düşüyor ve kurulum/ağ arızası "belge geçersiz"
 * gibi görünüp kullanıcıyı yanıltıyordu.
 */
function belgeHatasi(res: Response, err: any) {
  // 2026-10-17 GÜVENLİK: Depo kapısı hatası (WAREHOUSE_ID_REQUIRED /
  // NOT_FOUND → 400, FORBIDDEN → 403) kendi durum kodunu ve `code` alanını
  // KORUR. Aksi hâlde "depo seçin" mesajı 400'e düşer ve makine tarafından
  // okunabilir kod kaybolurdu.
  if (err instanceof WarehouseGateError) {
    return res.status(err.statusCode || 400).json({ success: false, code: err.code, message: err.message });
  }
  if (err instanceof DocumentVisualError) return res.status(err.status).json({ success: false, message: err.message });
  // 2026-09-29 — GELEN BELGE ALAN HATASI KENDİ DURUM KODUNU TAŞIR.
  //
  // ⚠️ NEDEN: Bu akışta "bu belge zaten içeri alınmış" (409) ile "isteğin
  // bozuk" (400) AYNI ŞEY DEĞİLDİR. Hepsi 400 dönerse istemci "bir daha
  // denersem düzelir" sanır ve aynı isteği tekrarlar; oysa mükerrer içeri alma
  // denemesi KALICI bir çakışmadır ve tekrarlanmamalıdır. Ayrıca idempotentlik
  // kuralı yalnız arayüz düğmesinin kapalı olmasına dayanamaz — sunucu da bunu
  // makine tarafından okunabilir bir kodla bildirmelidir.
  if (IncomingDocumentError.is(err)) {
    return res.status(err.httpStatus).json({ success: false, code: err.code, message: err.message });
  }
  return entegratorHatasi(res, err);
}

/**
 * SENKRON SONUÇ MESAJI (§5) — "12 belge bulundu / 8 yeni / 4 zaten mevcut / 0 hata".
 *
 * ⚠️ NEDEN TEK YERDE: fatura ve irsaliye sekmeleri aynı cümleyi kurmak
 * zorundadır. İki ayrı metin zamanla birbirinden ayrışır ve kullanıcı iki
 * sekmede farklı biçimde bilgilendirilir.
 *
 * ⚠️ Mesajda ASLA kimlik bilgisi/token/parola bulunmaz — yalnız sayılar ve
 * tarihler. Belge bazlı hataların ayrıntısı `result.documents` içindedir.
 */
function syncOzetMesaji(r: SyncSummary, tur: string): string {
  const parcalar = [
    `${r.foundCount} ${tur} bulundu`,
    `${r.newCount} yeni`,
    `${r.duplicateCount} zaten mevcut`,
    `${r.errorCount} hatalı`,
  ];
  if (r.updatedCount > 0) parcalar.push(`${r.updatedCount} güncellendi`);
  if (r.skippedCount > 0) parcalar.push(`${r.skippedCount} belge sınır nedeniyle ertelendi`);
  return (
    `${parcalar.join(' / ')}. Stok ve cari DEĞİŞMEDİ; içeri aktarma onayınızı bekliyor.` +
    (r.rangeAdjustment ? ` Not: ${r.rangeAdjustment}` : '')
  );
}

function entegratorHatasi(res: Response, err: any) {
  if (ProviderConfigurationError.is(err)) {
    return res.status(503).json({ success: false, configured: false, message: err.message });
  }
  // 2026-09-12: Entegratöre ULAŞILAMAMA da sunucu tarafı bir arızadır, istemci
  // kusuru değil. Önceden bu durum 400 dönüyordu; "senin isteğin bozuk" demek
  // yanıltıcıdır ve istemcinin retry/uyarı mantığını saptırır.
  if (ProviderTransportError.is(err)) {
    return res.status(502).json({ success: false, message: err.message });
  }
  return res.status(400).json({ success: false, message: err?.message || 'İşlem başarısız.' });
}

/**
 * GET /api/v1/e-documents
 * Giden ve gelen tüm elektronik belgeleri sayfalanmış listeler
 */
v1EDocumentsRouter.get('/', requirePermission(PERMISSIONS.EINVOICE_VIEW), (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const {
    page = '1',
    limit = '25',
    type,
    status,
    direction = 'OUTGOING',
    search = '',
    startDate,
    endDate,
  } = req.query as Record<string, string>;

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 25));

  const db = storage.getState();
  let list = (db.electronicDocuments || []).filter(
    d => (d.tenantId === tenantId || (tenantId === 'tnt-isbey' && !d.tenantId))
  );

  if (direction && direction !== 'ALL') {
    list = list.filter(d => d.documentDirection === direction);
  }

  if (type && type !== 'ALL') {
    list = list.filter(d => d.documentType === type);
  }

  if (status && status !== 'ALL') {
    list = list.filter(d => d.status === status);
  }

  if (startDate) {
    list = list.filter(d => d.createdAt >= startDate);
  }

  if (endDate) {
    list = list.filter(d => d.createdAt <= endDate);
  }

  if (search.trim()) {
    const q = search.trim().toLowerCase();
    list = list.filter(
      d =>
        d.documentNumber?.toLowerCase().includes(q) ||
        d.uuid?.toLowerCase().includes(q) ||
        d.receiverTitle?.toLowerCase().includes(q) ||
        d.receiverIdentifier?.includes(q)
    );
  }

  list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const total = list.length;
  const startIndex = (pageNum - 1) * limitNum;
  const paginated = list.slice(startIndex, startIndex + limitNum);

  const summary = {
    totalDocuments: list.length,
    queued: list.filter(d => d.status === 'QUEUED' || d.status === 'SENDING').length,
    sent: list.filter(d => d.status === 'SENT').length,
    accepted: list.filter(d => d.status === 'ACCEPTED').length,
    rejected: list.filter(d => d.status === 'REJECTED').length,
    failed: list.filter(d => d.status === 'FAILED').length,
  };

  res.json({
    success: true,
    data: paginated,
    pagination: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
    summary,
  });
});

/**
 * POST /api/v1/e-documents/send-invoice
 * Faturayı e-Fatura / e-Arşiv kuyruğuna alır
 */
v1EDocumentsRouter.post('/send-invoice', requirePermission(PERMISSIONS.INVOICES_SEND), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const user = req.user!;
  const { invoiceId, profile } = req.body;

  if (!invoiceId) {
    return res.status(400).json({ success: false, message: 'Fatura ID (invoiceId) zorunludur.' });
  }

  try {
    const doc = await ElectronicDocumentService.queueInvoice({
      invoiceId,
      tenantId,
      profile,
      userId: user.id,
      username: user.fullName || user.username,
    });
    res.status(202).json({
      success: true,
      message: 'Fatura başarıyla e-Belge gönderim kuyruğuna alındı.',
      document: doc,
    });
  } catch (err: any) {
    return entegratorHatasi(res, err);
  }
});

/**
 * POST /api/v1/e-documents/send-waybill
 * İrsaliyeyi e-İrsaliye kuyruğuna alır
 */
v1EDocumentsRouter.post('/send-waybill', requirePermission(PERMISSIONS.WAYBILLS_CREATE), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const user = req.user!;
  const { waybillId } = req.body;

  if (!waybillId) {
    return res.status(400).json({ success: false, message: 'İrsaliye ID (waybillId) zorunludur.' });
  }

  try {
    const doc = await ElectronicDocumentService.queueWaybill({
      waybillId,
      tenantId,
      userId: user.id,
      username: user.fullName || user.username,
    });
    res.status(202).json({
      success: true,
      message: 'İrsaliye başarıyla e-İrsaliye kuyruğuna alındı.',
      document: doc,
    });
  } catch (err: any) {
    return entegratorHatasi(res, err);
  }
});

/**
 * GET /api/v1/e-documents/:id
 * Belge detay kartı ve durum timeline'ı
 */
v1EDocumentsRouter.get('/:id', requirePermission(PERMISSIONS.EINVOICE_VIEW), (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const db = storage.getState();
  const doc = (db.electronicDocuments || []).find(
    d => d.id === req.params.id && (d.tenantId === tenantId || (tenantId === 'tnt-isbey' && !d.tenantId))
  );

  if (!doc) return res.status(404).json({ success: false, message: 'Elektronik belge bulunamadı.' });

  res.json({ success: true, document: doc });
});

/**
 * GET /api/v1/e-documents/:id/status
 * Entegratörden anlık durum senkronizasyonu yapar
 */
v1EDocumentsRouter.get('/:id/status', requirePermission(PERMISSIONS.EINVOICE_VIEW), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  try {
    const doc = await ElectronicDocumentService.syncDocumentStatus(String(req.params.id), tenantId);
    res.json({ success: true, document: doc });
  } catch (err: any) {
    return entegratorHatasi(res, err);
  }
});

/**
 * GET /api/v1/e-documents/:id/xml
 * Belgenin UBL-TR XML içeriğini döner
 */
v1EDocumentsRouter.get('/:id/xml', requirePermission(PERMISSIONS.EINVOICE_VIEW), (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const db = storage.getState();
  const doc = (db.electronicDocuments || []).find(
    d => d.id === req.params.id && (d.tenantId === tenantId || (tenantId === 'tnt-isbey' && !d.tenantId))
  );

  if (!doc || !doc.xmlStoragePath) {
    return res.status(404).json({ success: false, message: 'Belgeye ait XML dosyası bulunamadı.' });
  }

  try {
    const xml = DocumentStorageService.readXml(tenantId, doc.xmlStoragePath);
    if (!xml) return res.status(404).json({ success: false, message: 'XML dosyası okunamadı.' });

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.send(xml);
  } catch (err: any) {
    res.status(403).json({ success: false, message: err.message });
  }
});

// ──────────────────────────────────────────────────────────
// GELEN E-FATURA ENDPOINTLERİ
// ──────────────────────────────────────────────────────────

/**
 * GET /api/v1/e-documents/incoming/list
 */
v1EDocumentsRouter.get('/incoming/list', requirePermission(PERMISSIONS.EINVOICE_VIEW), (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const {
    page = '1',
    limit = '25',
    status,
    search = '',
    startDate,
    endDate,
    supplierTaxNumber,
    documentNo,
    ettn,
    documentType = 'ALL',
  } = req.query as Record<string, string>;

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 25));

  const db = storage.getState();
  const hepsi = (db.incomingInvoices || []).filter(
    inv => (inv.tenantId === tenantId || (tenantId === 'tnt-isbey' && !inv.tenantId))
  );

  // ── OPERASYON DURUMU (2026-09-29) ─────────────────────────────────────
  // Ürün indeksi LİSTE BAŞINA BİR KEZ kurulur; her belge için yeniden aramak
  // 100 belge × 5000 ürün karşılaştırması demekti.
  const idx = urunIndeksiKur(db.products || []);
  const durumlu = hepsi.map(inv => ({
    kayit: inv,
    durum: operationalStatus(
      inv.status as RawStatus,
      inv.items || [],
      idx,
      !!inv.reviewedAt
    ) as OperationalStatus,
  }));

  // Sayaçlar SÜZGEÇTEN ÖNCE hesaplanır: pano kartları ve sekme rozetleri
  // "toplamda kaç belge şu durumda" sorusunu yanıtlar. Süzgeçten sonra
  // hesaplansaydı, kullanıcı bir süzgeç uyguladığında sayaçlar kendi kendini
  // sıfırlar ve geri kalan iş görünmez olurdu.
  const sayaclar = sayilariTopla(durumlu.map(d => d.durum));

  let list = durumlu;
  // `status` artık OPERASYON durumunu süzer (NEW/PENDING_MATCH/…). Ham durum
  // (RECEIVED vb.) de kabul edilir ki eski istemciler kırılmasın.
  if (status && status !== 'ALL') {
    const operasyonel = ['NEW', 'PENDING_MATCH', 'READY', 'INGESTED', 'ERROR'];
    list = operasyonel.includes(status)
      ? list.filter(d => operasyonDurumunaUygun(d.durum, status))
      : list.filter(d => d.kayit.status === status);
  }

  // Belge türü: gelen kutusu fatura ve irsaliyeyi birlikte döndürebilir.
  if (documentType && documentType !== 'ALL') {
    list = list.filter(d => (d.kayit.documentKind || 'INVOICE') === documentType);
  }

  if (startDate) list = list.filter(d => (d.kayit.issueDate || '') >= startDate);
  if (endDate) list = list.filter(d => (d.kayit.issueDate || '') <= endDate);
  if (supplierTaxNumber) {
    const v = supplierTaxNumber.replace(/[^0-9]/g, '');
    list = list.filter(d => (d.kayit.supplierTaxNumber || '').replace(/[^0-9]/g, '') === v);
  }
  if (documentNo) {
    const v = documentNo.toLowerCase();
    list = list.filter(d => d.kayit.invoiceNo?.toLowerCase().includes(v));
  }
  if (ettn) {
    const v = ettn.toLowerCase();
    list = list.filter(d => d.kayit.uuid?.toLowerCase().includes(v));
  }

  if (search.trim()) {
    const q = search.trim().toLowerCase();
    list = list.filter(
      d =>
        d.kayit.invoiceNo?.toLowerCase().includes(q) ||
        d.kayit.supplierTitle?.toLowerCase().includes(q) ||
        d.kayit.supplierTaxNumber?.includes(q) ||
        d.kayit.uuid?.toLowerCase().includes(q)
    );
  }

  list = [...list].sort(
    (a, b) => new Date(b.kayit.issueDate).getTime() - new Date(a.kayit.issueDate).getTime()
  );

  const total = list.length;
  const startIndex = (pageNum - 1) * limitNum;
  const paginated = list.slice(startIndex, startIndex + limitNum);

  res.json({
    success: true,
    // `operationalStatus` kaydın KENDİSİNE yazılmaz (türetilmiştir); yanıtta
    // ayrı bir alan olarak döner ki arayüz belge verisini kirletmesin.
    data: paginated.map(d => ({ ...d.kayit, operationalStatus: d.durum })),
    // Sayaçlar (pano kartları ve sekme rozetleri).
    statusCounts: sayaclar,
    pagination: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
  });
});

/**
 * POST /api/v1/e-documents/incoming/sync
 */
v1EDocumentsRouter.post('/incoming/sync', requirePermission(PERMISSIONS.EINVOICE_VIEW), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  // Geriye dönük uyum: eski gövde `{ startDate }` idi; yeni gövde
  // `{ preset, startDate, endDate }`. İkisi de kabul edilir — arayüz
  // güncellenmeden de eski çağrılar çalışmaya devam eder.
  const { preset, startDate, endDate, uuids } = (req.body || {}) as {
    preset?: any;
    startDate?: string;
    endDate?: string;
    uuids?: string[];
  };

  try {
    const result = await IncomingInvoiceService.syncIncomingInvoices(
      tenantId,
      preset || startDate || endDate || (Array.isArray(uuids) && uuids.length) ? { preset, startDate, endDate, ...(Array.isArray(uuids) ? { uuids } : {}) } : undefined,
      { userId: req.user!.id, username: req.user!.fullName || req.user!.username }
    );
    res.json({ success: true, message: syncOzetMesaji(result, 'e-Fatura'), result });
  } catch (err: any) {
    return entegratorHatasi(res, err);
  }
});

/**
 * GET /api/v1/e-documents/incoming/:id/detail
 *
 * DETAY EKRANI VERİSİ (2026-09-29): belgenin çözümlenmiş içeriği + kaydın
 * kendisi. **Hiçbir şey yazmaz.**
 *
 * ⚠️ PLAN UCUNDAN FARKI: Plan, eşleştirme KARARI için üretilir ve mevcut
 * cari/stok listesine bağlıdır. Detay ise nötr bir okumadır: "belgede ne
 * yazıyor" sorusunu yanıtlar ve hiçbir kart listesi taramaz. Ayrıca plan
 * ucu, içeriği olmayan belgede 422 dönerken detay ucu daha açıklayıcı bir
 * gerekçe verir.
 *
 * `reviewedAt` işareti BURADAN atılmaz: detayı görmek, eşleştirme ekranını
 * açmakla aynı şey değildir.
 */
v1EDocumentsRouter.get(
  '/incoming/:id/detail',
  requirePermission(PERMISSIONS.EINVOICE_VIEW),
  (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    try {
      const { record, document } = IncomingInvoiceService.getDocumentDetail(String(req.params.id), tenantId);
      res.json({ success: true, record, document });
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/**
 * GET /api/v1/e-documents/incoming/:id/xml
 *
 * Belgenin HAM UBL XML'i. `?pretty=1` verilirse girintilenir.
 *
 * ⚠️ Ham içerik DEĞİŞTİRİLMEZ: girintileme ayrı bir saf fonksiyonda yapılır ve
 * yalnız etiketler arasına boşluk ekler. Belgeyi ağaca çevirip yeniden
 * serileştirmek (ad alanı/nitelik sırasını değiştirirdi) yapılmaz —
 * kullanıcı gördüğü XML'in belgedeki XML olduğundan emin olmalıdır.
 *
 * Yanıt JSON'dur (düz metin değil): biçimlendirme uygulanmadıysa NEDEN
 * uygulanmadığı da bildirilir; sessizce ham içerik dönmek yanıltıcı olurdu.
 */
v1EDocumentsRouter.get(
  '/incoming/:id/xml',
  requirePermission(PERMISSIONS.EINVOICE_VIEW),
  (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    try {
      const { xml } = IncomingInvoiceService.getDocumentXml(String(req.params.id), tenantId);
      const istenen = req.query.pretty === '1' || req.query.pretty === 'true';
      if (!istenen) {
        return res.json({ success: true, xml, formatted: false });
      }
      const bicim = formatXmlForDisplay(xml);
      res.json({ success: true, xml: bicim.xml, formatted: bicim.formatted, ...(bicim.reason ? { reason: bicim.reason } : {}) });
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/**
 * GET /api/v1/e-documents/incoming/:id/visual
 *
 * `[Görsel]` sekmesi: belgenin A4 görünümü.
 *
 * Belgenin kendi XML'inde gömülü XSLT varsa kullanılır. Yoksa nötr standart
 * XSLT seçilir; alıcı firmanın logosu/IBAN'ı/tasarımı eklenmez.
 */
v1EDocumentsRouter.get(
  '/incoming/:id/visual',
  requirePermission(PERMISSIONS.EINVOICE_VIEW),
  (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    try {
      const { xml } = IncomingInvoiceService.getDocumentXml(String(req.params.id), tenantId);
      res.json(prepareDocumentVisual(xml, 'EFATURA', tenantId, true, true));
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/**
 * GET /api/v1/e-documents/incoming/:id/plan
 *
 * Onay ekranının verisini üretir: belgenin çözümlenmiş içeriği + tedarikçi ve
 * ürün eşleştirme ÖNERİLERİ. **Hiçbir şey yazmaz.**
 *
 * 2026-09-28: Ayrı bir uç olmasının nedeni, kullanıcının stok/cari üzerinde
 * etki yaratmadan eşleştirmeyi gözden geçirebilmesidir.
 */
v1EDocumentsRouter.get(
  '/incoming/:id/plan',
  requirePermission(PERMISSIONS.EINVOICE_VIEW),
  (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    try {
      const plan = IncomingInvoiceService.getIngestionPlan(String(req.params.id), tenantId);
      res.json({ success: true, plan });
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/**
 * GET /api/v1/e-documents/incoming/:id/exchange-rate
 *
 * Dövizli gelen faturanın TL'ye çevrilmesi için GERÇEK TCMB kurunu getirir.
 * **Salt-okunur** — hiçbir şey yazmaz, belgeye dokunmaz.
 *
 * ⚠️ NEDEN AYRI UÇ: `getIngestionPlan` sözleşmesi gereği ağ çağrısı yapmaz
 * (saf fonksiyondur). Kur için sağlayıcıya çıkılması gerekir; bunu plan
 * ucunun yan etkisi yapmak, "sadece ekrana baktım" durumunda bile entegratör
 * çağrısı doğururdu — üstelik kullanıcı belgeyi dövizli diye açmadıysa
 * gereksiz yere.
 *
 * ⚠️ BAŞARISIZSA `success:false` DÖNER, kur UYDURULMAZ (md.1). Arayüz bu
 * durumda "içeri al" düğmesini KAPALI tutar; sunucu da kur olmadan içeri
 * almaz (`approveAndConvert` kendi kapısını kurar — düğme güvence değildir).
 *
 * Yetki `einvoice.view`: bu bir OKUMA işlemidir, malî sonuç doğurmaz.
 */
v1EDocumentsRouter.get(
  '/incoming/:id/exchange-rate',
  requirePermission(PERMISSIONS.EINVOICE_VIEW),
  async (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    try {
      // Belgenin para birimi KAYITTAN okunur; sorgu parametresine güvenmeyiz.
      // Aksi hâlde istemci USD belgeye EUR kuru isteyebilirdi.
      const plan = IncomingInvoiceService.getIngestionPlan(String(req.params.id), tenantId);
      const doviz = plan.currencyConversion;
      if (!doviz?.isForeign) {
        return res.json({
          success: false,
          isForeign: false,
          message: 'Belge TL para biriminde; kur gerekmez.',
        });
      }

      const kurTipi = req.query.type === 'AlisKur' ? 'AlisKur' : 'SatisKur';
      const sonuc = await HizliConnectService.tcmbKurGetirGuvenli(doviz.documentCurrency, kurTipi);
      if (!sonuc.success || !sonuc.rate) {
        return res.json({
          success: false,
          isForeign: true,
          currency: doviz.documentCurrency,
          message: sonuc.message || 'TCMB kuru alınamadı.',
        });
      }

      res.json({
        success: true,
        isForeign: true,
        currency: doviz.documentCurrency,
        rate: sonuc.rate,
        rateType: kurTipi,
        ...(sonuc.rateDate ? { rateDate: sonuc.rateDate } : {}),
        source: 'TCMB',
        // Önizleme: kullanıcı içeri almadan önce TL karşılığını görür.
        documentPayable: doviz.documentPayable,
        payableInTry: Math.round(doviz.documentPayable * sonuc.rate * 100) / 100,
        cashRegister: doviz.cashRegister,
      });
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/**
 * POST /api/v1/e-documents/incoming/:id/reviewed
 *
 * Kullanıcının belgeyi İNCELEDİĞİNİ işaretler. **Hiçbir malî etkisi yoktur.**
 *
 * ⚠️ NEDEN GEREKLİ: "Yeni" ile "Eşleştirme Bekliyor" arasındaki fark yalnız
 * "kullanıcı baktı mı" sorusundadır; belgenin kendi verisinden çıkarılamaz.
 * Bu işaret olmadan operasyon listesi yeni gelen belgeleri ayırt edemez.
 *
 * Yetki: `einvoice.view` — çünkü bu bir OKUMA davranışının kaydıdır, belge
 * üzerinde değişiklik yapmaz ve malî sonuç doğurmaz.
 */
v1EDocumentsRouter.post(
  '/incoming/:id/reviewed',
  requirePermission(PERMISSIONS.EINVOICE_VIEW),
  async (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    try {
      const kayit = await IncomingInvoiceService.markReviewed(String(req.params.id), tenantId);
      res.json({ success: true, invoice: kayit });
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/**
 * POST /api/v1/e-documents/incoming-despatches/:id/reviewed
 * (fatura akışıyla aynı — bkz. yukarıdaki not)
 */
v1EDocumentsRouter.post(
  '/incoming-despatches/:id/reviewed',
  requirePermission(PERMISSIONS.WAYBILLS_VIEW),
  async (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    try {
      const kayit = await IncomingDespatchService.markReviewed(String(req.params.id), tenantId);
      res.json({ success: true, despatch: kayit });
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/**
 * POST /api/v1/e-documents/incoming/:id/convert
 *
 * Gelen belgeyi ONAYLANAN eşleştirmelerle alış faturasına dönüştürür.
 * Stok girişi ve tedarikçi borcu YALNIZ bu çağrıda oluşur.
 *
 * Gövde (hepsi isteğe bağlı; verilmeyen kalemler için otomatik eşleşme
 * kullanılır, eşleşme de yoksa yeni kart açılır):
 *   { supplierId?, createSupplier?, lines?: [{ lineNo, productId?, createProduct? }] }
 */
v1EDocumentsRouter.post('/incoming/:id/convert', requirePermission(PERMISSIONS.INVOICES_CREATE), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const user = req.user!;
  // 2026-10-17 GÜVENLİK: `warehouseId` artık kabul edilir ve servis içinde
  // SAHİPLİK kapısından geçer (gövdeden gelen sahiplik alanı yazılmaz).
  const { supplierId, createSupplier, lines, currencyConversion, warehouseId, splitCashPayments } = req.body || {};
  if (splitCashPayments !== undefined) {
    const { serviceMenuIds, allowedMenuIds } = user;
    if ((serviceMenuIds && !serviceMenuIds.includes('kasa')) || (allowedMenuIds && !allowedMenuIds.includes('kasa'))) {
      return res.status(403).json({ success: false, message: 'İki kasadan ödeme için Kasa menüsüne erişim gerekir.' });
    }
    if (user.role !== 'SUPER_ADMIN' && req.userRole !== 'platform_admin' && !req.userPermissions?.some(code => ['*', 'cash.*', PERMISSIONS.CASH_CREATE].includes(code))) {
      return res.status(403).json({ success: false, message: 'Kasa ödeme kaydı oluşturma yetkiniz yok.' });
    }
  }

  try {
    const invoice = await IncomingInvoiceService.approveAndConvert(
      String(req.params.id),
      tenantId,
      user.id,
      user.fullName || user.username,
      // 2026-10-03: Dövizli belgede kur ZORUNLU. Gönderilmezse servis işlemi
      // durdurur — burada varsayılan kur ATANMAZ (uydurma kur yasağı, md.1).
      { supplierId, createSupplier, lines, currencyConversion, warehouseId, splitCashPayments }
    );
    res.status(201).json({
      success: true,
      message: splitCashPayments === undefined ? 'Gelen fatura onaylandı; alış faturası, stok girişi ve tedarikçi borcu oluşturuldu.' : 'Alış faturası, stok girişi ve iki kasa ödemesi kaydedildi.',
      invoice,
    });
  } catch (err: any) {
    // ALREADY_INGESTED → 409, NOT_FOUND → 404, NOT_INGESTIBLE → 422.
    return belgeHatasi(res, err);
  }
});

// ──────────────────────────────────────────────────────────
// GELEN e-İRSALİYE (e-DespatchAdvice) — 2026-09-28
//
// e-Fatura akışıyla AYNI üç aşama, ama farklı sonuç: onay STOK GİRİŞİ yapar,
// CARİ BORÇ OLUŞTURMAZ (irsaliye mali belge değildir). Uçlar ayrı tutulur ki
// iki akışın yetkileri ve yan etkileri karışmasın.
// ──────────────────────────────────────────────────────────

/**
 * GET /api/v1/e-documents/incoming-despatches/list
 *
 * 2026-09-28: Sayfalama sözleşmesi gelen e-Fatura ucuyla (`/incoming/list`)
 * BİREBİR eşitlendi: `page / limit / total / totalPages`. Önceden bu uç tüm
 * listeyi tek yanıtta döndürüyordu; gelen kutusu büyüdükçe yanıt sınırsız
 * şişiyor ve iki sekme farklı davranıyordu.
 *
 * Geriye dönük uyum: `incomingDespatches` alanı KORUNUR (sayfalanmış dilim).
 * Böylece eski istemciler kırılmaz; yalnız `data` + `pagination` eklenir.
 */
v1EDocumentsRouter.get(
  '/incoming-despatches/list',
  requirePermission(PERMISSIONS.WAYBILLS_VIEW),
  (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    const {
      page = '1',
      limit = '25',
      status,
      search = '',
      startDate,
      endDate,
      supplierTaxNumber,
      documentNo,
      ettn,
    } = req.query as Record<string, string>;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 25));

    const db = storage.getState();
    const hepsi = (db.incomingDespatches || []).filter(
      d => d.tenantId === tenantId || (tenantId === 'tnt-isbey' && !d.tenantId)
    );

    // Operasyon durumu — fatura listesiyle AYNI kurallar (tek kaynak:
    // `incomingDocumentStatus`). İki sekmenin farklı sayması, kullanıcıya
    // hangi sayının doğru olduğunu bilemediği bir tablo gösterirdi.
    const idx = urunIndeksiKur(db.products || []);
    const durumlu = hepsi.map(d => ({
      kayit: d,
      durum: operationalStatus(
        d.status as RawStatus,
        d.items || [],
        idx,
        !!d.reviewedAt
      ) as OperationalStatus,
    }));

    const sayaclar = sayilariTopla(durumlu.map(d => d.durum));

    let list = durumlu;
    if (status && status !== 'ALL') {
      const operasyonel = ['NEW', 'PENDING_MATCH', 'READY', 'INGESTED', 'ERROR'];
      list = operasyonel.includes(status)
        ? list.filter(d => operasyonDurumunaUygun(d.durum, status))
        : list.filter(d => d.kayit.status === status);
    }

    if (startDate) list = list.filter(d => (d.kayit.issueDate || '') >= startDate);
    if (endDate) list = list.filter(d => (d.kayit.issueDate || '') <= endDate);
    if (supplierTaxNumber) {
      const v = supplierTaxNumber.replace(/[^0-9]/g, '');
      list = list.filter(d => (d.kayit.supplierTaxNumber || '').replace(/[^0-9]/g, '') === v);
    }
    if (documentNo) {
      const v = documentNo.toLowerCase();
      list = list.filter(d => d.kayit.despatchNo?.toLowerCase().includes(v));
    }
    if (ettn) {
      const v = ettn.toLowerCase();
      list = list.filter(d => d.kayit.uuid?.toLowerCase().includes(v));
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        d =>
          d.kayit.despatchNo?.toLowerCase().includes(q) ||
          d.kayit.supplierTitle?.toLowerCase().includes(q) ||
          d.kayit.supplierTaxNumber?.includes(q) ||
          d.kayit.uuid?.toLowerCase().includes(q)
      );
    }

    list = [...list].sort(
      (a, b) => new Date(b.kayit.issueDate).getTime() - new Date(a.kayit.issueDate).getTime()
    );

    const total = list.length;
    const startIndex = (pageNum - 1) * limitNum;
    const paginated = list.slice(startIndex, startIndex + limitNum);
    const dilim = paginated.map(d => ({ ...d.kayit, operationalStatus: d.durum }));

    res.json({
      success: true,
      data: dilim,
      statusCounts: sayaclar,
      // Geriye dönük uyum: `incomingDespatches` KORUNUR.
      incomingDespatches: dilim,
      pagination: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
      total,
    });
  }
);

/**
 * POST /api/v1/e-documents/incoming-despatches/sync
 */
v1EDocumentsRouter.post(
  '/incoming-despatches/sync',
  requirePermission(PERMISSIONS.WAYBILLS_VIEW),
  async (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    const { preset, startDate, endDate } = (req.body || {}) as {
      preset?: any; startDate?: string; endDate?: string;
    };
    try {
      const result = await IncomingDespatchService.syncIncomingDespatches(
        tenantId,
        preset || startDate || endDate ? { preset, startDate, endDate } : undefined,
        { userId: req.user!.id, username: req.user!.fullName || req.user!.username }
      );
      res.json({ success: true, message: syncOzetMesaji(result, 'gelen irsaliye'), result });
    } catch (err: any) {
      return entegratorHatasi(res, err);
    }
  }
);

/**
 * GET /api/v1/e-documents/incoming-despatches/:id/detail — SALT OKUNUR.
 * (fatura akışıyla aynı sözleşme; bkz. `/incoming/:id/detail` notu)
 */
v1EDocumentsRouter.get(
  '/incoming-despatches/:id/detail',
  requirePermission(PERMISSIONS.WAYBILLS_VIEW),
  (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    try {
      const { record, document } = IncomingDespatchService.getDocumentDetail(String(req.params.id), tenantId);
      res.json({ success: true, record, document });
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/** GET /api/v1/e-documents/incoming-despatches/:id/xml — HAM içerik. */
v1EDocumentsRouter.get(
  '/incoming-despatches/:id/xml',
  requirePermission(PERMISSIONS.WAYBILLS_VIEW),
  (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    try {
      const { xml } = IncomingDespatchService.getDocumentXml(String(req.params.id), tenantId);
      const istenen = req.query.pretty === '1' || req.query.pretty === 'true';
      if (!istenen) return res.json({ success: true, xml, formatted: false });
      const bicim = formatXmlForDisplay(xml);
      res.json({ success: true, xml: bicim.xml, formatted: bicim.formatted, ...(bicim.reason ? { reason: bicim.reason } : {}) });
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/** GET /api/v1/e-documents/incoming-despatches/:id/visual — A4 görünüm. */
v1EDocumentsRouter.get(
  '/incoming-despatches/:id/visual',
  requirePermission(PERMISSIONS.WAYBILLS_VIEW),
  (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    try {
      const { xml } = IncomingDespatchService.getDocumentXml(String(req.params.id), tenantId);
      res.json(prepareDocumentVisual(xml, 'EIRSALIYE', tenantId, true, true));
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/**
 * GET /api/v1/e-documents/incoming-despatches/:id/plan — YAZMAZ.
 */
v1EDocumentsRouter.get(
  '/incoming-despatches/:id/plan',
  requirePermission(PERMISSIONS.WAYBILLS_VIEW),
  (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    try {
      const plan = IncomingDespatchService.getIngestionPlan(String(req.params.id), tenantId);
      res.json({ success: true, plan });
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/**
 * POST /api/v1/e-documents/incoming-despatches/:id/approve
 *
 * Onaylanan irsaliye için STOK GİRİŞİ oluşturur. Cari borç OLUŞMAZ.
 *
 * 2026-09-28: Yetki `waybills.create`'ten `waybills.approve`'a alındı. `create`
 * GİDEN sevk irsaliyesi kesmektir; bura ise gelen malı kaydetmektir. Aynı kod
 * kullanılınca muhasebeciye gelen malı onaylatmak için sevk irsaliyesi kesme
 * yetkisi de verilmiş oluyordu (en az yetki ihlali).
 */
v1EDocumentsRouter.post(
  '/incoming-despatches/:id/approve',
  requirePermission(PERMISSIONS.WAYBILLS_APPROVE),
  async (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    const user = req.user!;
    // 2026-10-17 GÜVENLİK: Mal girişinin deposu artık istemciden seçilebilir ve
    // sunucuda SAHİPLİK kapısından geçer. Gönderilmezse servis firmanın TEK
    // deposunu kullanır; belirsizse işlem açık hata ile durur.
    const { supplierId, createSupplier, lines, warehouseId } = req.body || {};
    try {
      const sonuc = await IncomingDespatchService.approveDespatch(
        String(req.params.id),
        tenantId,
        user.id,
        user.fullName || user.username,
        { supplierId, createSupplier, lines, warehouseId }
      );
      res.status(201).json({
        success: true,
        message: `İrsaliye onaylandı: ${sonuc.movements.length} kalem için stok girişi yapıldı. Cari borç oluşturulmadı.`,
        despatch: sonuc.despatch,
        movements: sonuc.movements,
      });
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/**
 * POST /api/v1/e-documents/incoming-despatches/:id/reject
 */
v1EDocumentsRouter.post(
  '/incoming-despatches/:id/reject',
  requirePermission(PERMISSIONS.WAYBILLS_APPROVE),
  async (req: Request, res: Response) => {
    const tenantId = req.tenantId!;
    const user = req.user!;
    const { reason } = req.body || {};
    try {
      const kayit = await IncomingDespatchService.rejectDespatch(
        String(req.params.id),
        tenantId,
        reason || 'Belirtilmedi',
        user.id,
        user.fullName || user.username
      );
      res.json({ success: true, message: 'Gelen irsaliye reddedildi; stok hareketi oluşmadı.', despatch: kayit });
    } catch (err: any) {
      return belgeHatasi(res, err);
    }
  }
);

/**
 * POST /api/v1/e-documents/incoming/:id/respond
 * Gelen faturayı kabul veya reddeder
 */
v1EDocumentsRouter.post('/incoming/:id/respond', requirePermission(PERMISSIONS.EINVOICE_VIEW), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const user = req.user!;
  const { action = 'ACCEPTED', reason } = req.body;

  try {
    const updated = await IncomingInvoiceService.respondToInvoice(
      String(req.params.id),
      tenantId,
      action,
      reason,
      user.id,
      user.fullName || user.username
    );
    res.json({ success: true, message: `Gelen fatura durumu '${action}' olarak güncellendi.`, invoice: updated });
  } catch (err: any) {
    return entegratorHatasi(res, err);
  }
});
