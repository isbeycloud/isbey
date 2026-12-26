import { Router, Request, Response } from 'express';
import { storage } from '../db/storage';
import { randomUUID } from 'node:crypto';
import { Quote, Order, QuoteItem, OrderItem, Invoice, InvoiceItem } from '../db/schema';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../middleware/authGuards';
import { resolveRequestTenantId } from '../security/policies';
import { preserveOpeningStock, selectStockVariant, stockAtWarehouse } from '../services/warehouseStock';
import { roundStockQuantity, validQuantity } from '../../src/utils/quantityUnits';
import { menuAllowsPath } from '../../src/data/erpMenus';
import { serviceAllowsPath } from '../../src/data/serviceAccess';
import { registerOrderFulfillmentRoutes } from './orderFulfillmentRoutes';
import { orderFulfillment } from '../services/orderFulfillmentService';
import { DocumentConversionService } from '../services/documentConversionService';
import { suggestReplenishment } from '../services/autoReplenishment';
import { assertDocumentApproved } from '../services/approvalFlow';
import {
  isOwnedBy,
  filterOwned,
  assertOwnedWarehouse,
  stockMovementOwnedFields,
  WarehouseGateError,
} from '../security/tenantOwnership';

const router = Router();

// 2026-10-17 GÜVENLİK: Bu router'da kimlik doğrulaması ve firma çözümlemesi
// YOKTU — `tenantId` dizesi dosyada hiç geçmiyordu. Sonuç: bir firmanın
// kullanıcısı başka firmanın teklifini/siparişini okuyup dönüştürebiliyor,
// oluşan fatura/irsaliye SAHİPSİZ doğuyor ve stok, sahipsiz depo kimliğiyle
// (`'wh-1'` — canlıda VAR OLMAYAN) düşüyordu. Artık her istek kimlik + firma
// ile gelir ve her okuma/yazma sahiplikle süzülür.
router.use(requireAuth);
router.use(resolveTenant);

/**
 * Dönüştürme yollarında hedef depoyu SUNUCU kararıyla belirler.
 *
 * 2026-10-17: Eski hâlde hedef `draft.warehouses[0]?.id || 'wh-1'` idi —
 * filtresiz (başka firmanın deposu olabilir) ve canlıda var olmayan bir
 * kimlik. Yeni kural:
 *   - İstekte `warehouseId` varsa yalnız o kullanılır (sahiplik kapıdan geçer).
 *   - İstekte yoksa ve firmanın TEK yazılabilir deposu varsa o kullanılır.
 *   - İstekte yoksa ve firmanın birden çok deposu varsa belirsizlik AÇIK hata
 *     verir; hiçbir koşulda başka depoya / başka firmaya düşülmez.
 */
function resolveTargetWarehouseId(
  warehouses: import('../db/schema').Warehouse[] | undefined,
  requested: unknown,
  tenantId: string
): string {
  if (typeof requested === 'string' && requested.trim() !== '') return requested.trim();
  const owned = (warehouses || []).filter(w => isOwnedBy(w, tenantId));
  if (owned.length === 1) return owned[0].id;
  throw new WarehouseGateError({
    ok: false,
    code: 'WAREHOUSE_ID_REQUIRED',
    message:
      owned.length === 0
        ? 'Bu firma için tanımlı depo yok. İşlem için önce bir depo tanımlayın.'
        : 'Birden çok depo tanımlı. Lütfen işlem için depo seçiniz.',
  });
}

// ==========================================
// 1. QUOTES (TEKLİFLER)
// ==========================================

router.get('/', (req: Request, res: Response) => {
  try {
    const { type, status, customerId } = req.query;
    const tenantId = resolveRequestTenantId(req);
    const db = storage.getState();
    // 2026-10-17: Liste SAHİPLİKLE süzülür (eski hâlde filtresizdi → IDOR).
    let quotes = filterOwned(db.quotes || [], tenantId);
    if (type && type !== 'ALL') quotes = quotes.filter(q => q.type === type);
    if (status && status !== 'ALL') quotes = quotes.filter(q => q.status === status);
    if (customerId) quotes = quotes.filter(q => q.customerId === customerId);
    quotes.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ success: true, quotes });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/:id', (req: Request, res: Response) => {
  try {
    const db = storage.getState();
    const tenantId = resolveRequestTenantId(req);
    const quote = (db.quotes || []).find(q => q.id === req.params.id && isOwnedBy(q, tenantId));
    if (!quote) return res.status(404).json({ success: false, message: 'Teklif bulunamadi.' });
    res.json({ success: true, quote });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/', async (req: Request, res: Response) => {
  try {
    const { type = 'SALES_QUOTE', customerId, date = new Date().toISOString().split('T')[0], validUntil, termsAndConditions, paymentTerms, deliveryTerms, notes, items = [] } = req.body;
    // 2026-12-21: teklif şablonu — istekte açıkça verilirse o; verilmezse cari
    // kartındaki `quoteTemplate` (yoksa boş → firma varsayılanı uygulanır).
    const allowedQuoteTemplates = ['classic', 'modern', 'corporate', 'compact', 'professional', 'reference'];
    const requestedQuoteTemplate = typeof req.body.quoteTemplate === 'string' ? req.body.quoteTemplate.trim().toLowerCase() : undefined;
    if (requestedQuoteTemplate && !allowedQuoteTemplates.includes(requestedQuoteTemplate)) {
      return res.status(400).json({ success: false, message: 'Geçersiz teklif şablonu.' });
    }
    const tenantId = resolveRequestTenantId(req);
    const actingUserId = req.user?.id || 'system';
    const result = await storage.runTransaction(async draft => {
      const customer = draft.customers.find(c => c.id === customerId && isOwnedBy(c, tenantId) && !c.deletedAt);
      if (!customer) throw new Error('Cari bulunamadi.');
      const quoteNo = storage.nextSequenceInTransaction(draft, type);
      let subTotal = 0, totalDiscount = 0, totalVat = 0;
      const processedItems: QuoteItem[] = items.map((item: any) => {
        const product = draft.products.find(p => p.id === item.productId && isOwnedBy(p, tenantId));
        const variant = product?.variants?.find(row => row.id === item.variantId && row.active !== false);
        if (item.variantId && !variant) throw new Error('Teklif satırında geçerli varyant seçin.');
        const qty = Number(item.quantity) || 1;
        const unitPrice = item.unitPrice == null || item.unitPrice === ''
          ? (type === 'PURCHASE_QUOTE' ? product?.purchasePrice : product?.salePrice) ?? 0 : Number(item.unitPrice);
        if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new Error('Geçerli bir teklif fiyatı girin.');
        const disc1 = Number(item.discount1) || 0;
        const disc2 = Number(item.discount2) || 0;
        const vatRate = Number(item.vatRate ?? product?.vatRate ?? 20);
        const baseTotal = qty * unitPrice;
        const afterDisc = baseTotal * (1 - disc1 / 100) * (1 - disc2 / 100);
        const discAmount = baseTotal - afterDisc;
        const vatAmount = Math.round(afterDisc * (vatRate / 100) * 100) / 100;
        const lineTotal = Math.round(afterDisc * 100) / 100;
        const lineGrandTotal = Math.round((lineTotal + vatAmount) * 100) / 100;
        subTotal += lineTotal;
        totalDiscount += discAmount;
        totalVat += vatAmount;
        return { id: 'qi-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4), productId: item.productId, variantId: variant?.id, variantName: variant?.name, productCode: item.productCode || product?.code || '', productName: item.productName || product?.name || '', quantity: qty, unit: item.unit || product?.unit || 'Adet', unitPrice, discount1: disc1, discount2: disc2, vatRate, vatAmount, lineTotal, lineGrandTotal, priceListId: typeof item.priceListId === 'string' && item.priceListId.trim() ? item.priceListId.trim() : undefined, imageUrl: quoteItemImage(item, product) };
      });
      const grandTotal = Math.round((subTotal + totalVat) * 100) / 100;
      // 2026-10-17: `tenantId` yazılır ve `userId` gerçek kullanıcıdır.
      const newQuote: Quote = { id: 'quote-' + Date.now(), tenantId, quoteNo, type, customerId, customerCode: customer.code, customerTitle: customer.title, ...(requestedQuoteTemplate || customer.quoteTemplate ? { quoteTemplate: requestedQuoteTemplate || customer.quoteTemplate } : {}), date, validUntil: validUntil || new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0], subTotal: Math.round(subTotal * 100) / 100, totalDiscount: Math.round(totalDiscount * 100) / 100, totalVat: Math.round(totalVat * 100) / 100, grandTotal, status: 'SENT', termsAndConditions, ...quotePrintFields(req.body), notes, items: processedItems, userId: actingUserId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      draft.quotes.unshift(newQuote);
      storage.addAuditLog({ userId: actingUserId, username: req.user?.username || 'system', action: 'CREATE', module: 'TEKLIF', documentNo: quoteNo, ipAddress: req.ip || '127.0.0.1', details: quoteNo + ' - ' + customer.title + ' - ' + grandTotal.toLocaleString('tr-TR') + ' TL' });
      return newQuote;
    });
    res.json({ success: true, message: 'Teklif basariyla kaydedildi.', quote: result });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

const ALLOWED_QUOTE_TEMPLATES = ['classic', 'modern', 'corporate', 'compact', 'professional', 'reference'] as const;
// 2026-12-26: teklif baskı alanları + teklife özel logo sınırı (300 KB dataURL).
// Logo verilmezse baskıda firma logosu kullanılır; burada yalnız DOĞRULAMA yapılır.
const QUOTE_LOGO_MAX = 400_000;
function quotePrintFields(body: any) {
  const text = (v: unknown, max: number) => typeof v === 'string' ? v.slice(0, max) : undefined;
  const logoRaw = body?.quoteLogoDataUrl;
  const logo = typeof logoRaw === 'string' && logoRaw ? logoRaw : undefined;
  if (logo && (!logo.startsWith('data:image/') || logo.length > QUOTE_LOGO_MAX)) {
    throw Object.assign(new Error('Teklif logosu en fazla 300 KB görsel (PNG/JPG/WebP/SVG) olabilir.'), { statusCode: 400 });
  }
  return {
    paymentTerms: text(body?.paymentTerms, 4000),
    deliveryTerms: text(body?.deliveryTerms, 4000),
    exclusions: text(body?.exclusions, 4000),
    preparedBy: text(body?.preparedBy, 120),
    quoteLogoDataUrl: logo,
  };
}
function quoteItemImage(item: any, product: any) {
  const ref = typeof item?.imageUrl === 'string' && item.imageUrl ? item.imageUrl : product?.imageUrl;
  if (typeof ref !== 'string' || !ref || ref.length > 600_000) return undefined;
  return (ref.startsWith('data:image/') || ref.startsWith('/') || ref.startsWith('http://') || ref.startsWith('https://')) ? ref : undefined;
}


function processQuoteItemsForUpdate(draft: any, type: Quote['type'], items: any[]) {
  if (!Array.isArray(items) || items.length === 0) throw new Error('Teklifte en az bir ürün kalemi olmalıdır.');
  let subTotal = 0, totalDiscount = 0, totalVat = 0;
  const processedItems: QuoteItem[] = items.map((item: any) => {
    const product = draft.products.find((p: any) => p.id === item.productId && isOwnedBy(p, draft.tenantId || ''));
    const variant = product?.variants?.find((row: any) => row.id === item.variantId && row.active !== false);
    if (item.variantId && !variant) throw new Error('Teklif satırında geçerli varyant seçin.');
    const qty = Number(item.quantity);
    if (!validQuantity(qty, item.unit || product?.unit || 'Adet')) throw new Error('Teklif satırında geçerli bir miktar girin.');
    const unitPrice = item.unitPrice == null || item.unitPrice === ''
      ? (type === 'PURCHASE_QUOTE' ? product?.purchasePrice : product?.salePrice) ?? 0 : Number(item.unitPrice);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new Error('Geçerli bir teklif fiyatı girin.');
    const disc1 = Number(item.discount1) || 0;
    const disc2 = Number(item.discount2) || 0;
    const vatRate = Number(item.vatRate ?? product?.vatRate ?? 20);
    const baseTotal = qty * unitPrice;
    const afterDisc = baseTotal * (1 - disc1 / 100) * (1 - disc2 / 100);
    const discAmount = baseTotal - afterDisc;
    const vatAmount = Math.round(afterDisc * (vatRate / 100) * 100) / 100;
    const lineTotal = Math.round(afterDisc * 100) / 100;
    const lineGrandTotal = Math.round((lineTotal + vatAmount) * 100) / 100;
    subTotal += lineTotal;
    totalDiscount += discAmount;
    totalVat += vatAmount;
    return {
      id: typeof item.id === 'string' && item.id ? item.id : `qi-${randomUUID()}`,
      productId: item.productId, variantId: variant?.id, variantName: variant?.name,
      productCode: item.productCode || product?.code || '', productName: item.productName || product?.name || '',
      quantity: qty, unit: item.unit || product?.unit || 'Adet', unitPrice,
      discount1: disc1, discount2: disc2, vatRate, vatAmount, lineTotal, lineGrandTotal,
      priceListId: typeof item.priceListId === 'string' && item.priceListId.trim() ? item.priceListId.trim() : undefined,
      imageUrl: quoteItemImage(item, product),
    };
  });
  return {
    processedItems,
    subTotal: Math.round(subTotal * 100) / 100,
    totalDiscount: Math.round(totalDiscount * 100) / 100,
    totalVat: Math.round(totalVat * 100) / 100,
    grandTotal: Math.round((subTotal + totalVat) * 100) / 100,
  };
}

// PUT /api/quotes/:id — mevcut teklifi günceller (yalnız dönüştürülmemiş/iptal edilmemiş kayıtlar).
router.put('/:id', requirePermission(PERMISSIONS.QUOTES_UPDATE), async (req: Request, res: Response) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const actingUserId = req.user?.id || 'system';
    const result = await storage.runTransaction(async draft => {
      const quote = draft.quotes.find(q => q.id === req.params.id && isOwnedBy(q, tenantId));
      if (!quote) throw Object.assign(new Error('Teklif bulunamadı.'), { statusCode: 404 });
      if (quote.status === 'CONVERTED') throw Object.assign(new Error('Dönüştürülmüş teklif düzenlenemez; silinemez.'), { statusCode: 409 });
      if (quote.status === 'CANCELLED') throw Object.assign(new Error('İptal edilmiş teklif düzenlenemez.'), { statusCode: 409 });

      const customerId = typeof req.body.customerId === 'string' && req.body.customerId ? req.body.customerId : quote.customerId;
      const customer = draft.customers.find(c => c.id === customerId && isOwnedBy(c, tenantId) && !c.deletedAt);
      if (!customer) throw new Error('Cari bulunamadı.');

      const dateValue = req.body.date === undefined ? quote.date : String(req.body.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) throw new Error('Geçerli bir teklif tarihi girin.');
      const validUntilValue = req.body.validUntil === undefined ? quote.validUntil : String(req.body.validUntil);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntilValue)) throw new Error('Geçerli bir geçerlilik tarihi girin.');

      const hasTemplateField = Object.prototype.hasOwnProperty.call(req.body, 'quoteTemplate');
      const requestedQuoteTemplate = typeof req.body.quoteTemplate === 'string' ? req.body.quoteTemplate.trim().toLowerCase() : undefined;
      if (hasTemplateField && requestedQuoteTemplate && !(ALLOWED_QUOTE_TEMPLATES as readonly string[]).includes(requestedQuoteTemplate)) {
        throw Object.assign(new Error('Geçersiz teklif şablonu.'), { statusCode: 400 });
      }
      // Açıkça boş gönderilirse "Firma Varsayılanı" seçilmiş demektir; cari şablonu yeniden miras alınmaz.
      const resolvedQuoteTemplate = hasTemplateField
        ? requestedQuoteTemplate
        : (quote.quoteTemplate || customer.quoteTemplate || undefined);

      const totals = processQuoteItemsForUpdate({ ...draft, tenantId }, quote.type, req.body.items);

      quote.customerId = customer.id;
      quote.customerCode = customer.code;
      quote.customerTitle = customer.title;
      quote.date = dateValue;
      quote.validUntil = validUntilValue;
      if (req.body.termsAndConditions !== undefined) quote.termsAndConditions = req.body.termsAndConditions;
      if (req.body.paymentTerms !== undefined) quote.paymentTerms = req.body.paymentTerms;
      if (req.body.deliveryTerms !== undefined) quote.deliveryTerms = req.body.deliveryTerms;
      if (req.body.notes !== undefined) quote.notes = req.body.notes;
      { const pf = quotePrintFields(req.body);
        if (req.body.paymentTerms !== undefined) quote.paymentTerms = pf.paymentTerms;
        if (req.body.deliveryTerms !== undefined) quote.deliveryTerms = pf.deliveryTerms;
        if (req.body.exclusions !== undefined) quote.exclusions = pf.exclusions;
        if (req.body.preparedBy !== undefined) quote.preparedBy = pf.preparedBy;
        if (Object.prototype.hasOwnProperty.call(req.body, 'quoteLogoDataUrl')) { if (pf.quoteLogoDataUrl) quote.quoteLogoDataUrl = pf.quoteLogoDataUrl; else delete quote.quoteLogoDataUrl; } }
      if (resolvedQuoteTemplate) quote.quoteTemplate = resolvedQuoteTemplate; else delete quote.quoteTemplate;
      quote.items = totals.processedItems;
      quote.subTotal = totals.subTotal;
      quote.totalDiscount = totals.totalDiscount;
      quote.totalVat = totals.totalVat;
      quote.grandTotal = totals.grandTotal;
      quote.updatedAt = new Date().toISOString();
      storage.addAuditLog({ userId: actingUserId, username: req.user?.username || 'system', action: 'UPDATE', module: 'TEKLIF', documentNo: quote.quoteNo, ipAddress: req.ip || '127.0.0.1', details: `${quote.quoteNo} - ${customer.title} - teklif güncellendi (${quote.grandTotal.toLocaleString('tr-TR')} TL)` });
      return quote;
    });
    res.json({ success: true, message: 'Teklif güncellendi.', quote: result });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

// DELETE /api/quotes/:id — dönüştürülmemiş teklifi siler.
router.delete('/:id', requirePermission(PERMISSIONS.QUOTES_DELETE), async (req: Request, res: Response) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const actingUserId = req.user?.id || 'system';
    const result = await storage.runTransaction(async draft => {
      const index = draft.quotes.findIndex(q => q.id === req.params.id && isOwnedBy(q, tenantId));
      if (index < 0) throw Object.assign(new Error('Teklif bulunamadı.'), { statusCode: 404 });
      const quote = draft.quotes[index];
      if (quote.status === 'CONVERTED' || quote.convertedInvoiceId || quote.convertedOrderId || quote.convertedWaybillId) {
        throw Object.assign(new Error('Dönüştürülmüş teklif silinemez.'), { statusCode: 409 });
      }
      draft.quotes.splice(index, 1);
      storage.addAuditLog({ userId: actingUserId, username: req.user?.username || 'system', action: 'DELETE', module: 'TEKLIF', documentNo: quote.quoteNo, ipAddress: req.ip || '127.0.0.1', details: `${quote.quoteNo} - ${quote.customerTitle} - teklif silindi` });
      return quote;
    });
    res.json({ success: true, message: 'Teklif silindi.', quote: result });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

// PATCH /api/quotes/:id/status
router.patch('/:id/status', requirePermission(PERMISSIONS.QUOTES_UPDATE), async (req: Request, res: Response) => {
  try {
    const { status } = req.body;
    const tenantId = resolveRequestTenantId(req);
    const result = await storage.runTransaction(async draft => {
      const quote = draft.quotes.find(q => q.id === req.params.id && isOwnedBy(q, tenantId));
      if (!quote) throw new Error('Teklif bulunamadi.');
      if (quote.status === 'CONVERTED') throw new Error('Donusturulmus teklif durumu degistirilemez.');
      if (!['DRAFT', 'SENT', 'WAITING_APPROVAL', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED'].includes(status)) throw new Error('Geçerli bir teklif durumu seçin.');
      if (status === 'ACCEPTED' && !['DRAFT', 'SENT', 'WAITING_APPROVAL', 'ACCEPTED'].includes(quote.status)) throw new Error('Bu teklif onaylanamaz.');
      quote.status = status;
      quote.updatedAt = new Date().toISOString();
      return quote;
    });
    res.json({ success: true, message: 'Teklif durumu guncellendi.', quote: result });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

// POST /api/quotes/:id/convert-to-order
router.post('/:id/convert-to-order', requirePermission(PERMISSIONS.QUOTES_UPDATE), async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const order = await DocumentConversionService.convertQuoteToOrder(String(req.params.id), resolveRequestTenantId(req)!, user.id,
      user.username, req.body?.warehouseId, req.body?.deliveryDate);
    const quote = storage.getState().quotes.find(row => row.id === order.sourceQuoteId && isOwnedBy(row, resolveRequestTenantId(req)!));
    res.json({ success: true, message: 'Sipariş oluşturuldu ve onaya gönderildi.', data: { quote, order } });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

// POST /api/quotes/:id/convert-to-invoice
router.post('/:id/convert-to-invoice', requirePermission(PERMISSIONS.QUOTES_VIEW), requirePermission(PERMISSIONS.INVOICES_CREATE), async (req: Request, res: Response) => {
  try {
    if (!serviceAllowsPath(req.user.serviceMenuIds, '/api/invoices') || !menuAllowsPath(req.user.allowedMenuIds, '/api/invoices')) {
      return res.status(403).json({ success: false, message: 'Fatura modülüne erişim yetkiniz yok.' });
    }
    const tenantId = resolveRequestTenantId(req);
    const actingUserId = req.user?.id || 'system';
    const result = await storage.runTransaction(async draft => {
      // 2026-10-17: Teklif ve cari SAHİPLİKLE aranır (eskiden filtresizdi).
      const quote = draft.quotes.find(q => q.id === req.params.id && isOwnedBy(q, tenantId));
      if (!quote) throw new Error('Teklif bulunamadi.');
      if (quote.status === 'CONVERTED') throw new Error('Bu teklif zaten donusturulmustur.');
      if (['CANCELLED', 'REJECTED', 'EXPIRED'].includes(quote.status)) throw new Error('Bu teklif faturalanamaz.');
      const customer = draft.customers.find(c => c.id === quote.customerId && isOwnedBy(c, tenantId));
      if (!customer) throw new Error('Cari kart bulunamadi.');
      // 2026-10-17: Hedef depo ZORUNLU ve sahiplikli (eskiden `'wh-1'` fallback'i vardı).
      const invoiceWhId = resolveTargetWarehouseId(draft.warehouses, req.body.warehouseId, tenantId);
      const invoiceWarehouse = assertOwnedWarehouse(draft.warehouses, invoiceWhId, tenantId);
      const invoiceType = quote.type === 'SALES_QUOTE' ? 'SALES' : 'PURCHASE';
      const seqType = invoiceType === 'SALES' ? 'SALES_INVOICE' : 'PURCHASE_INVOICE';
      const invoiceNo = storage.nextSequenceInTransaction(draft, seqType);
      const invoiceId = 'inv-' + Date.now();
      const remaining = new Map<string, number>();
      const invoiceItems: InvoiceItem[] = quote.items.map(item => {
        const product = draft.products.find(row => row.id === item.productId && isOwnedBy(row, tenantId) && !row.deletedAt);
        if (!product) throw new Error(`Teklif ürünü bulunamadı: ${item.productName}`);
        const variant = selectStockVariant(product, item.variantId);
        if (!validQuantity(item.quantity, product.unit, true)) throw new Error(`Geçersiz stok miktarı: ${item.productName}`);
        preserveOpeningStock(draft, tenantId, product, actingUserId, product.warehouseId || invoiceWarehouse.id);
        if (invoiceType === 'SALES') {
          const key = JSON.stringify([product.id, variant?.id]);
          const available = remaining.get(key) ?? stockAtWarehouse(draft, tenantId, product, invoiceWarehouse.id, variant?.id);
          const after = roundStockQuantity(available - item.quantity);
          if (after < 0) throw new Error(`Seçilen depoda yetersiz stok: ${item.productName}. Mevcut: ${roundStockQuantity(available)}.`);
          remaining.set(key, after);
        }
        return {
          id: randomUUID(), invoiceId, productId: product.id, productCode: item.productCode, productName: item.productName,
          variantId: variant?.id, variantName: variant?.name, priceListId: item.priceListId,
          quantity: item.quantity, unit: item.unit, unitPrice: item.unitPrice, discount1: item.discount1, discount2: item.discount2,
          discountAmount: item.quantity * item.unitPrice - item.lineTotal, vatRate: item.vatRate, vatAmount: item.vatAmount,
          vatIncluded: false, lineTotal: item.lineTotal, lineGrandTotal: item.lineGrandTotal,
        };
      });
      const newInvoice: Invoice = { id: invoiceId, tenantId, companyId: tenantId, invoiceNo, type: invoiceType, status: 'ACTIVE', customerId: quote.customerId, customerCode: quote.customerCode, customerTitle: quote.customerTitle, date: new Date().toISOString().split('T')[0], maturityDate: new Date(Date.now() + (customer.maturityDays || 30) * 86400000).toISOString().split('T')[0], subTotal: quote.subTotal, totalDiscount: quote.totalDiscount, totalVat: quote.totalVat, grandTotal: quote.grandTotal, paidAmount: 0, paymentStatus: 'UNPAID', paymentType: 'OPEN_ACCOUNT', warehouseId: invoiceWarehouse.id, notes: 'Teklif No: ' + quote.quoteNo + ' uzerinden faturalastirildi.', items: invoiceItems, sourceQuoteId: quote.id, sourceQuoteNo: quote.quoteNo, userId: actingUserId, isDeleted: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      draft.invoices.unshift(newInvoice);
      // Stock movements
      // 2026-10-17: Hareket sahiplik + DOĞRULANMIŞ depo taşır; eskiden
      // `warehouseId: newInvoice.warehouseId` (filtresiz `warehouses[0]`)
      // yazılıyor ve `tenantId` hiç atanmıyordu.
      for (const item of invoiceItems) {
        draft.stockMovements.push({ id: 'sm-' + randomUUID(), ...stockMovementOwnedFields(tenantId, invoiceWarehouse), productId: item.productId, variantId: item.variantId, variantName: item.variantName, productCode: item.productCode, productName: item.productName, documentNo: invoiceNo, documentId: invoiceId, documentType: 'INVOICE', movementType: invoiceType === 'SALES' ? 'SALE' : 'PURCHASE', quantity: item.quantity, direction: invoiceType === 'SALES' ? 'OUT' : 'IN', unitPrice: item.unitPrice, totalAmount: item.lineGrandTotal, date: newInvoice.date, userId: actingUserId, createdAt: new Date().toISOString() });
      }
      // Current transaction
      draft.currentTransactions.push({ id: 'ctx-' + Date.now(), tenantId, companyId: tenantId, customerId: quote.customerId, customerCode: quote.customerCode, customerTitle: quote.customerTitle, documentNo: invoiceNo, documentType: invoiceType === 'SALES' ? 'SALES_INVOICE' : 'PURCHASE_INVOICE', date: newInvoice.date, maturityDate: newInvoice.maturityDate, debit: invoiceType === 'SALES' ? quote.grandTotal : 0, credit: invoiceType === 'PURCHASE' ? quote.grandTotal : 0, balance: 0, description: invoiceNo + ' - Tekliften donusturuldu (' + quote.quoteNo + ')', relatedInvoiceId: invoiceId, userId: actingUserId, createdAt: new Date().toISOString() });
      quote.status = 'CONVERTED';
      quote.convertedInvoiceId = invoiceId;
      quote.convertedInvoiceNo = invoiceNo;
      quote.updatedAt = new Date().toISOString();
      storage.addAuditLog({ userId: actingUserId, username: req.user?.username || 'system', action: 'CREATE', module: 'FATURA', documentNo: invoiceNo, ipAddress: req.ip || '127.0.0.1', details: quote.quoteNo + ' teklifi ' + invoiceNo + ' faturasina donusturuldu.' });
      return { quote, invoice: newInvoice };
    });
    res.json({ success: true, message: 'Teklif basariyla faturaya donusturuldu!', data: result });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

// ==========================================
// 2. ORDERS (SİPARİŞLER)
// ==========================================

router.get('/orders/list', requirePermission(PERMISSIONS.QUOTES_VIEW), (req: Request, res: Response) => {
  try {
    const { type, status } = req.query;
    const tenantId = resolveRequestTenantId(req);
    const db = storage.getState();
    // 2026-10-17: Liste SAHİPLİKLE süzülür (eski hâlde filtresizdi → IDOR).
    let orders = filterOwned(db.orders || [], tenantId);
    orders = orders.map(order => {
      if (order.status !== 'SHIPPED' && order.status !== 'COMPLETED') return order;
      try { return { ...order, status: orderFulfillment(db, tenantId, order).status }; }
      catch { return order; }
    });
    if (type && type !== 'ALL') orders = orders.filter(o => o.type === type);
    if (status && status !== 'ALL') orders = orders.filter(o => o.status === status);
    orders.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ success: true, orders });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * GET /api/quotes/orders/replenishment — OTOMATİK TEDARİK ÖNERİSİ (2026-12-16)
 * Kritik stok seviyesine inen ürünler için önerilen satınalma siparişi
 * miktar/fiyat/tedarikçi taslağı. Salt okunur; sipariş OLUŞTURMAZ.
 * Query: warehouseId (opsiyonel), zeroOnly=1 (yalnız stoğu 0 olanlar).
 */
router.get('/orders/replenishment', requirePermission(PERMISSIONS.QUOTES_VIEW), (req: Request, res: Response) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const db = storage.getState();
    const warehouseId = typeof req.query.warehouseId === 'string' && req.query.warehouseId.trim() ? req.query.warehouseId.trim() : undefined;
    if (warehouseId) assertOwnedWarehouse(db.warehouses, warehouseId, tenantId);
    const report = suggestReplenishment(db, tenantId, { warehouseId, includeZeroStockOnly: req.query.zeroOnly === '1' || req.query.zeroOnly === 'true' });
    res.json({ success: true, ...report });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

/**
 * POST /api/quotes/orders/auto-replenish — KRİTİK STOKTAN SATINALMA SİPARİŞİ
 * Gövde: { warehouseId?, productIds?: string[], groupBySupplier?: boolean (varsayılan true), deliveryDate?, notes? }
 *  - productIds verilmezse TÜM öneriler kullanılır.
 *  - groupBySupplier (varsayılan true): tedarikçi başına AYRI PURCHASE_ORDER
 *    taslağı; tedarikçisi bilinmeyen öneriler için tedarikçi seçilmeden sipariş
 *    AÇILMAZ → `unassigned` listesinde döner (açık uyarı; sessiz atama yok).
 *  - groupBySupplier false: seçilen tüm kalemler TEK siparişe girer; bu durumda
 *    `supplierId` gövdede ZORUNLUDUR (yalnız tedarikçi tipindeki cari kabul edilir).
 * Sipariş kuralları mevcut POST /orders ile aynıdır (fiyat/KDV/quantity doğrulaması).
 */
router.post('/orders/auto-replenish', requirePermission(PERMISSIONS.QUOTES_CREATE), async (req: Request, res: Response) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const actingUserId = req.user?.id || 'system';
    const username = req.user?.username || 'system';
    const db = storage.getState();
    const warehouseId = typeof req.body?.warehouseId === 'string' && req.body.warehouseId.trim() ? req.body.warehouseId.trim() : undefined;
    const orderWhId = resolveTargetWarehouseId(db.warehouses, warehouseId, tenantId);
    assertOwnedWarehouse(db.warehouses, orderWhId, tenantId);
    const report = suggestReplenishment(db, tenantId, { warehouseId });
    const wantedIds: string[] | undefined = Array.isArray(req.body?.productIds) ? req.body.productIds.filter((id: unknown) => typeof id === 'string') : undefined;
    let suggestions = report.items.filter(i => !wantedIds || wantedIds.includes(i.productId));
    const groupBySupplier = req.body?.groupBySupplier !== false;
    const explicitSupplierId = typeof req.body?.supplierId === 'string' && req.body.supplierId.trim() ? req.body.supplierId.trim() : undefined;
    const deliveryDate = typeof req.body?.deliveryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.deliveryDate)
      ? req.body.deliveryDate : new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];

    if (suggestions.length === 0) {
      return res.json({ success: true, message: 'Kritik stokta öneri yok; sipariş oluşturulmadı.', orders: [], unassigned: [] });
    }

    // Tedarikçi grupları
    const buckets: Array<{ supplierId: string; supplierTitle: string; items: typeof suggestions }> = [];
    const unassigned: typeof suggestions = [];
    if (groupBySupplier) {
      for (const g of report.groups) {
        const picked = suggestions.filter(i => i.supplierId === g.supplierId);
        if (picked.length) buckets.push({ supplierId: g.supplierId, supplierTitle: g.supplierTitle, items: picked });
      }
      unassigned.push(...suggestions.filter(i => !i.supplierId));
    } else {
      if (!explicitSupplierId) {
        return res.status(400).json({ success: false, message: 'Tek sipariş için supplierId zorunludur (veya groupBySupplier=true kullanın).' });
      }
      buckets.push({ supplierId: explicitSupplierId, supplierTitle: '', items: suggestions });
    }

    const created = await storage.runTransaction(async draft => {
      const orders: Order[] = [];
      for (const bucket of buckets) {
        const supplier = draft.customers.find(c => c.id === bucket.supplierId && isOwnedBy(c, tenantId) && !c.deletedAt);
        if (!supplier) throw Object.assign(new Error(`Tedarikçi bulunamadı: ${bucket.supplierId}`), { statusCode: 404 });
        if (supplier.type !== 'SUPPLIER' && supplier.type !== 'BOTH') {
          throw Object.assign(new Error(`'${supplier.title}' bir tedarikçi değil (müşteri kartı). Tedarikçi kartı seçin.`), { statusCode: 400 });
        }
        const warehouse = assertOwnedWarehouse(draft.warehouses, orderWhId, tenantId);
        const orderNo = storage.nextSequenceInTransaction(draft, 'PURCHASE_ORDER');
        let subTotal = 0, totalVat = 0;
        const processedItems: OrderItem[] = [];
        for (const s of bucket.items) {
          const product = draft.products.find(p => p.id === s.productId && !p.deletedAt && isOwnedBy(p, tenantId));
          if (!product) continue;
          const qty = Number(s.suggestedQuantity);
          if (!(qty > 0) || !validQuantity(qty, product.unit, true)) continue;
          const unitPrice = Number(s.estimatedUnitPrice);
          if (!Number.isFinite(unitPrice) || unitPrice < 0) continue;
          const vatRate = Number(product.vatRate ?? 20);
          const lineTotal = Math.round(qty * unitPrice * 100) / 100;
          const vatAmount = Math.round(lineTotal * (vatRate / 100) * 100) / 100;
          subTotal += lineTotal; totalVat += vatAmount;
          processedItems.push({
            id: 'oi-' + randomUUID(), productId: product.id, productCode: product.code, productName: product.name,
            orderedQuantity: qty, shippedQuantity: 0, remainingQuantity: qty, unit: product.unit || 'Adet',
            unitPrice, discount1: 0, discount2: 0, vatRate, vatAmount, lineTotal, lineGrandTotal: Math.round((lineTotal + vatAmount) * 100) / 100,
          });
        }
        if (!processedItems.length) continue;
        const order: Order = {
          id: 'ord-' + randomUUID(), tenantId, orderNo, type: 'PURCHASE_ORDER', customerId: supplier.id, customerCode: supplier.code,
          customerTitle: supplier.title, date: new Date().toISOString().split('T')[0], deliveryDate,
          subTotal: Math.round(subTotal * 100) / 100, totalDiscount: 0, totalVat: Math.round(totalVat * 100) / 100,
          grandTotal: Math.round((subTotal + totalVat) * 100) / 100, status: 'PENDING', warehouseId: warehouse.id,
          notes: (typeof req.body?.notes === 'string' && req.body.notes.trim() ? req.body.notes.trim() + ' · ' : '') + 'Otomatik tedarik önerisi (kritik stok)',
          items: processedItems, userId: actingUserId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        };
        draft.orders.unshift(order);
        orders.push(order);
        storage.addAuditLog({ userId: actingUserId, username, action: 'CREATE', module: 'SIPARIS', documentNo: orderNo, ipAddress: req.ip || '127.0.0.1', details: `${orderNo} - ${supplier.title} otomatik tedarik siparişi (${processedItems.length} kalem)` });
      }
      return orders;
    });
    res.json({ success: true, message: `${created.length} taslak satınalma siparişi oluşturuldu.`, orders: created, unassigned });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

router.get('/orders/:id', requirePermission(PERMISSIONS.QUOTES_VIEW), (req: Request, res: Response) => {
  try {
    const db = storage.getState();
    const tenantId = resolveRequestTenantId(req);
    const order = (db.orders || []).find(o => o.id === req.params.id && isOwnedBy(o, tenantId));
    if (!order) return res.status(404).json({ success: false, message: 'Siparis bulunamadi.' });
    res.json({ success: true, order });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/orders', requirePermission(PERMISSIONS.QUOTES_CREATE), async (req: Request, res: Response) => {
  try {
    const { type = 'SALES_ORDER', customerId, date = new Date().toISOString().split('T')[0], deliveryDate, warehouseId, notes, items = [] } = req.body;
    if (!['SALES_ORDER', 'PURCHASE_ORDER'].includes(type) || !Array.isArray(items) || !items.length) throw new Error('Geçerli bir sipariş türü ve en az bir ürün seçin.');
    const tenantId = resolveRequestTenantId(req);
    const actingUserId = req.user?.id || 'system';
    // 2026-10-17 GÜVENLİK: Depo kapısı ÖNCE (transaction dışında). Eski hâlde
    // gövdeden gelen `warehouseId = 'wh-1'` varsayılanı filtreye girmeden
    // siparişe yazılıyordu: canlıda VAR OLMAYAN ve sahipsiz bir kimlik.
    const orderWhId = resolveTargetWarehouseId(storage.getState().warehouses, warehouseId, tenantId);
    assertOwnedWarehouse(storage.getState().warehouses, orderWhId, tenantId);
    const result = await storage.runTransaction(async draft => {
      const customer = draft.customers.find(c => c.id === customerId && isOwnedBy(c, tenantId) && !c.deletedAt);
      if (!customer) throw new Error('Cari bulunamadi.');
      const warehouse = assertOwnedWarehouse(draft.warehouses, orderWhId, tenantId);
      const orderNo = storage.nextSequenceInTransaction(draft, type);
      let subTotal = 0, totalDiscount = 0, totalVat = 0;
      const processedItems: OrderItem[] = items.map((item: any) => {
        const product = draft.products.find(p => p.id === item.productId && !p.deletedAt && isOwnedBy(p, tenantId));
        if (!product) throw new Error('Sipariş ürünü bulunamadı.');
        const variant = selectStockVariant(product, item.variantId);
        const qty = Number(item.quantity);
        if (!validQuantity(qty, product.unit, true)) throw new Error('Geçerli bir sipariş miktarı girin.');
        const unitPrice = Number(item.unitPrice ?? (type === 'PURCHASE_ORDER' ? product.purchasePrice : product.salePrice));
        if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new Error('Geçerli birim fiyat girin.');
        const disc1 = Number(item.discount1) || 0;
        const disc2 = Number(item.discount2) || 0;
        const vatRate = Number(item.vatRate ?? product?.vatRate ?? 20);
        const baseTotal = qty * unitPrice;
        const afterDisc = baseTotal * (1 - disc1 / 100) * (1 - disc2 / 100);
        const vatAmount = Math.round(afterDisc * (vatRate / 100) * 100) / 100;
        const lineTotal = Math.round(afterDisc * 100) / 100;
        const lineGrandTotal = Math.round((lineTotal + vatAmount) * 100) / 100;
        subTotal += lineTotal;
        totalDiscount += baseTotal - afterDisc;
        totalVat += vatAmount;
        return { id: 'oi-' + randomUUID(), productId: product.id, productCode: product.code, productName: variant ? `${product.name} (${variant.name})` : product.name, variantId: variant?.id, variantName: variant?.name, orderedQuantity: qty, shippedQuantity: 0, remainingQuantity: qty, unit: item.unit || product.unit || 'Adet', unitPrice, discount1: disc1, discount2: disc2, vatRate, vatAmount, lineTotal, lineGrandTotal, priceListId: typeof item.priceListId === 'string' && item.priceListId.trim() ? item.priceListId.trim() : undefined };
      });
      const grandTotal = Math.round((subTotal + totalVat) * 100) / 100;
      // 2026-12-18: ONAY KAPISI — SATINALMA SİPARİŞİ (PURCHASE_ORDER) için
      // tutar tabanlı kural. Kural yoksa hiçbir şey istemez (eski davranış).
      // Kural eşleşip APPROVED talep yoksa 409 APPROVAL_REQUIRED; sipariş
      // YAZILMAZ (transaction geri alınır). Satış siparişi kapı dışıdır.
      if (type === 'PURCHASE_ORDER') {
        assertDocumentApproved(draft, tenantId, 'PURCHASE_ORDER', grandTotal,
          { approvalRequestId: typeof req.body?.approvalRequestId === 'string' ? req.body.approvalRequestId : undefined, documentNo: orderNo });
      }
      const newOrder: Order = { id: 'ord-' + randomUUID(), tenantId, orderNo, type, customerId, customerCode: customer.code, customerTitle: customer.title, date, deliveryDate: deliveryDate || new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0], subTotal: Math.round(subTotal * 100) / 100, totalDiscount: Math.round(totalDiscount * 100) / 100, totalVat: Math.round(totalVat * 100) / 100, grandTotal, status: 'PENDING', warehouseId: warehouse.id, notes, items: processedItems, userId: actingUserId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      draft.orders.unshift(newOrder);
      storage.addAuditLog({ userId: actingUserId, username: req.user?.username || 'system', action: 'CREATE', module: 'SIPARIS', documentNo: orderNo, ipAddress: req.ip || '127.0.0.1', details: orderNo + ' - ' + customer.title });
      return newOrder;
    });
    res.json({ success: true, message: 'Siparis basariyla olusturuldu.', order: result });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

registerOrderFulfillmentRoutes(router, '/orders');

export default router;
