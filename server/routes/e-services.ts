import { Router } from 'express';
import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import { PERMISSIONS, requireAuth, requirePermission, requireRole, resolveTenant } from '../middleware/authGuards';
import { storage } from '../db/storage';
import { isPlatformUser } from '../security/memberships';
import { submitApplication, quoteApplication, completeServicePayment, type EServicePaymentProvider } from '../services/eServiceApplications';
import { ensureTenantToken } from '../services/hizliTenantCredentialRegistry';
import { HizliConnectService } from '../services/hizliConnectService';
import { selectedPlans, applyServicePlans } from '../services/serviceEntitlements';
import { subscriptionState } from '../security/erpSubscription';
import { insertOutgoingInvoice, normalizeEttn, outgoingErpState, OutgoingImportError, readOutgoingInvoice, validEttn } from '../services/outgoingInvoiceImport';

import { historyDates, outgoingList, outgoingSettings, prepareOutgoingTransfer, transferOutgoingItem } from '../services/outgoingTransferOperations';
import { DocumentStorageService } from '../services/documentStorageService';

export function createEServicesRouter(provider?: EServicePaymentProvider) {
  const router = Router();
  router.post('/payment-callback', async (req, res) => {
    const secret = process.env.E_SERVICE_WEBHOOK_SECRET;
    const signature = req.get('x-payment-signature') || '';
    const { orderId, amountMinor, currency, reference, timestamp } = req.body || {};
    if (!secret || secret.length < 32 || !/^[a-f0-9]{64}$/i.test(signature) || !Number.isSafeInteger(timestamp) || Math.abs(Date.now() - timestamp) > 300_000) return res.status(401).json({ success: false, message: 'Ödeme imzası geçersiz.' });
    const expected = createHmac('sha256', secret).update(JSON.stringify([orderId, amountMinor, currency, reference, timestamp])).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return res.status(401).json({ success: false, message: 'Ödeme imzası geçersiz.' });
    try {
      const application = await completeServicePayment({ orderId, amountMinor, currency, reference });
      // 2026-10-16: e-Dönüşüm kararı ödeme onayıyla netleşir — denetim kaydı
      // burada tutulur (ödeme anı = karar anı). Veren kullanıcı başvuru
      // sahibidir (`createdBy`).
      if (application.status === 'PAID') {
        const tenant = storage.getState().tenants.find(t => t.id === application.tenantId);
        storage.addAuditLog({
          userId: application.createdBy,
          username: application.contactName,
          companyId: application.tenantId,
          companyName: tenant?.name || application.companyName,
          action: 'EDONUSUM_CHOICE',
          module: 'AUTH',
          ipAddress: req.ip || '127.0.0.1',
          details: `e-Dönüşüm tercihi kaydedildi: E_DONUSUM (başvuru ödemesi onaylandı, başvuru ${application.id}).`,
        });
      }
      return res.json({ success: true });
    }
    catch { return res.status(400).json({ success: false, message: 'Ödeme siparişle eşleşmedi.' }); }
  });
  router.use(requireAuth, requireRole('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN', 'MUHASEBE'));
  router.post('/select-plans', requireRole('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN'), async (req, res) => {
    try {
      await storage.runTransaction(db => {
        const tenant = db.tenants.find(t => t.id === req.tenantId);
        if (!tenant) throw new Error('Firma bulunamadı.');
        if (!isPlatformUser(req.user)) {
          const isTrial = tenant.commercialSubscription
            ? tenant.commercialSubscription.billingMode === 'TRIAL'
            : tenant.status === 'TRIAL' || tenant.license?.isTrial === true;
          if (!isTrial || subscriptionState(tenant) !== 'ACTIVE') {
            throw new Error('Paket değişikliği için Hizmetler ve Paketler ekranından talep oluşturun.');
          }
        }
        const plans = selectedPlans(db, req.body?.planIds);
        applyServicePlans(tenant, plans);
      });
      return res.json({ success: true, message: 'Seçtiğiniz paketlerin hizmetleri etkinleştirildi. Ödeme alınmadı.' });
    } catch (e) { return res.status(400).json({ success: false, message: (e as Error).message }); }
  });
  router.get('/plan-requests', (req, res) => res.json({ success: true, requests: (storage.getState().servicePlanRequests || []).filter(r => isPlatformUser(req.user) || r.tenantId === req.tenantId).map(r => ({ ...r, companyName: storage.getState().tenants.find(t => t.id === r.tenantId)?.name || '' })) }));
  router.post('/plan-requests', resolveTenant, async (req, res) => {
    const { planId, period } = req.body || {};
    if (!['MONTHLY', 'YEARLY'].includes(period)) return res.status(400).json({ success: false, message: 'Geçerli faturalama dönemi seçin.' });
    try {
      await storage.runTransaction(db => {
        const plan = db.subscriptionPlans?.find(p => p.id === planId && p.status === 'ACTIVE');
        if (!plan) throw new Error('Satışa açık paket bulunamadı.');
        db.servicePlanRequests ||= [];
        if (db.servicePlanRequests.some(r => r.tenantId === req.tenantId && r.planId === planId && r.status === 'REQUESTED')) throw new Error('Bu paket için bekleyen talebiniz bulunuyor.');
        const amount = period === 'MONTHLY' ? plan.monthlyPrice : plan.yearlyPrice;
        if (!Number.isFinite(amount) || amount < 0) throw new Error('Paket fiyatı henüz tanımlanmadı.');
        db.servicePlanRequests.push({ id: randomUUID(), tenantId: req.tenantId!, userId: req.user.id, planId, planName: plan.name, period, amount, currency: plan.currency, status: 'REQUESTED', createdAt: new Date().toISOString() });
      });
      return res.status(201).json({ success: true });
    } catch (e) { return res.status(400).json({ success: false, message: (e as Error).message }); }
  });
  router.get('/applications', (req, res) => {
    const applications = (storage.getState().eServiceApplications || []).filter(a => isPlatformUser(req.user) || a.tenantId === req.tenantId);
    res.json({ success: true, applications, checkoutAvailable: !!provider });
  });
  router.post('/applications', async (req, res) => {
    try { const application = await submitApplication(req.tenantId!, req.user.id, req.body || {}); res.status(201).json({ success: true, application }); }
    catch (e) { res.status(400).json({ success: false, message: (e as Error).message }); }
  });
  router.post('/applications/:id/quote', requireRole('SUPER_ADMIN', 'ADMIN'), async (req, res) => {
    try { const application = await quoteApplication(String(req.params.id), req.body.amountMinor, req.user.id); res.json({ success: true, application }); }
    catch (e) { res.status(400).json({ success: false, message: (e as Error).message }); }
  });
  router.post('/applications/:id/checkout', async (req, res) => {
    const a = storage.getState().eServiceApplications?.find(a => a.id === req.params.id && a.tenantId === req.tenantId);
    if (!a) return res.status(404).json({ success: false, message: 'Başvuru bulunamadı.' });
    if (a.status !== 'QUOTED' || !a.orderId || !a.amountMinor) return res.status(409).json({ success: false, message: 'Ödenebilir teklif bulunamadı.' });
    if (!provider) return res.status(503).json({ success: false, message: 'Canlı ödeme sağlayıcısı henüz bağlanmadı. Tahsilat yapılmadı.' });
    try {
      const checkout = await provider.createCheckout({ orderId: a.orderId, amountMinor: a.amountMinor, currency: a.currency, email: a.email });
      const url = new URL(checkout.url);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid URL');
      res.json({ success: true, url: url.href });
    } catch { res.status(502).json({ success: false, message: 'Ödeme sayfası oluşturulamadı; tekrar deneyebilirsiniz.' }); }
  });
  router.get('/invoice-history', resolveTenant, requirePermission(PERMISSIONS.EINVOICE_VIEW), async (req, res) => {
    const { startDate, endDate } = req.query;
    const appType = 2; // GetDocumentList: giden e-Fatura (docs/88 canlı salt okunur ölçümü).
    if (typeof endDate !== 'string' || !historyDates(startDate, endDate)) return res.status(400).json({ success: false, message: 'En fazla 93 günlük geçerli bir tarih aralığı seçin.' });
    try {
      const settings = outgoingSettings(req.tenantId!);
      const isTest = settings.environment === 'TEST';
      const { token } = await ensureTenantToken(settings, isTest);
      const rows = await outgoingList(appType, startDate, endDate, token, isTest);
      const db = storage.getState();
      const documents = rows.map(({ localReference, ...row }) => ({ ...row, transferable: row.transferable && !isTest, erpState: outgoingErpState(db, req.tenantId!, row.uuid, row.number, localReference) }));
      res.json({ success: true, documents });
    } catch (error) {
      if (error instanceof OutgoingImportError) return res.status(409).json({ success: false, message: error.message });
      res.status(502).json({ success: false, message: 'Hızlı Bilişim belge listesi alınamadı. Bağlantıyı kontrol edip tekrar deneyin.' });
    }
  });
  router.post('/invoice-history/import', resolveTenant, requirePermission(PERMISSIONS.EINVOICE_VIEW), requirePermission(PERMISSIONS.INVOICES_CREATE), async (req, res) => {
    const { uuid: rawUuid, startDate, endDate } = req.body || {};
    const appType = 2;
    const uuid = normalizeEttn(rawUuid), tenantId = req.tenantId!;
    if (req.body?.tenantId !== undefined && req.body.tenantId !== tenantId) return res.status(409).json({ success: false, message: 'Aktif firma değişti. Önizlemeyi yenileyin.' });
    if (!validEttn(uuid) || !historyDates(startDate, endDate)) return res.status(400).json({ success: false, message: 'Geçerli ETTN ve sorgu tarihleri gerekli.' });
    try {
      const settings = outgoingSettings(tenantId);
      if (settings.environment !== 'PRODUCTION') throw new OutgoingImportError('Test belgeleri ERP’ye aktarılamaz.');
      const { token } = await ensureTenantToken(settings, false);
      const rows = await outgoingList(appType, startDate, endDate, token, false);
      const matches = rows.filter(row => row.uuid === uuid);
      if (matches.length !== 1 || !matches[0].transferable) throw new OutgoingImportError('Belge giden fatura listesinde tekil ve başarılı durumda doğrulanamadı.');
      const row = matches[0];
      const existing = outgoingErpState(storage.getState(), tenantId, row.uuid, row.number, row.localReference);
      if (existing === 'EXISTS') return res.json({ success: true, outcome: 'EXISTS' });
      if (existing === 'CONFLICT') throw new OutgoingImportError('Eski veya çakışan ERP kaydı var; aktarım yapılmadı.');
      const file = await HizliConnectService.getDocumentFile(appType, uuid, 'XML', false, token, false);
      if (!file.success) return res.status(502).json({ success: false, message: 'Fatura XML’i entegratörden alınamadı. Tekrar deneyin.' });
      const parsed = readOutgoingInvoice(file.content, row, settings.senderIdentifier, appType);
      const outcome = await storage.runTransactionForTenant(tenantId, draft => {
        const current = outgoingSettings(tenantId);
        if (current.id !== settings.id || current.senderIdentifier !== settings.senderIdentifier || current.environment !== settings.environment || current.updatedAt !== settings.updatedAt) throw new OutgoingImportError('Firma bağlantısı değişti. Faturaları yeniden sorgulayın.');
        const result = insertOutgoingInvoice(draft, tenantId, req.user!.id, row, parsed);
        if (result === 'IMPORTED') DocumentStorageService.saveOriginalInvoice(tenantId, uuid, file.content);
        if (result === 'IMPORTED') storage.addAuditLog({ userId: req.user!.id, username: req.user!.username, tenantId, companyId: tenantId, action: 'IMPORT', module: 'INVOICE', documentNo: row.number, details: `Giden e-belge ERP aktarımı (ETTN: ${uuid}).`, ipAddress: req.ip || '' });
        return result;
      });
      res.json({ success: true, outcome });
    } catch (error) {
      if (error instanceof OutgoingImportError) return res.status(409).json({ success: false, message: error.message });
      res.status(502).json({ success: false, message: 'Aktarım tamamlanamadı. Faturaları tekrar sorgulayıp ERP durumunu kontrol edin.' });
    }
  });
  router.post('/invoice-history/bulk-import', resolveTenant, requirePermission(PERMISSIONS.EINVOICE_VIEW), requirePermission(PERMISSIONS.INVOICES_CREATE), async (req, res) => {
    if (req.body?.tenantId !== req.tenantId) return res.status(409).json({ success: false, message: 'Aktif firma değişti. Önizlemeyi yenileyin.' });
    const { startDate, endDate, uuids } = req.body || {};
    const identifiers = Array.isArray(uuids) ? uuids.map(normalizeEttn) : [];
    if (!historyDates(startDate, endDate) || !identifiers.length || identifiers.length > 20 ||
        !identifiers.every(validEttn) || new Set(identifiers).size !== identifiers.length) {
      return res.status(400).json({ success: false, message: 'Önizlemeden en fazla 20 farklı fatura seçin.' });
    }
    const tenantId = req.tenantId!;
    try {
      const context = await prepareOutgoingTransfer(tenantId, startDate, endDate);
      const actor = { id: req.user.id, name: req.user.fullName || req.user.username };
      const results = [];
      for (const uuid of identifiers) {
        try { results.push(await transferOutgoingItem(tenantId, actor, uuid, context)); }
        catch (error) {
          results.push({ id: uuid, outcome: 'review', invoiceNo: context.history.find(row => row.uuid === uuid)?.number,
            message: error instanceof OutgoingImportError ? error.message : 'Aktarım tamamlanamadı. Belgeyi yeniden sorgulayın.' });
        }
      }
      return res.json({ success: true, results });
    } catch (error) {
      if (error instanceof OutgoingImportError) return res.status(409).json({ success: false, message: error.message });
      return res.status(502).json({ success: false, message: 'Hızlı Bilişim belge listesi alınamadı.' });
    }
  });
  return router;
}
export const eServicesRouter = createEServicesRouter();
