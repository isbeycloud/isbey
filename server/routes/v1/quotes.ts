import { Router, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { storage } from '../../db/storage';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { Quote, QuoteItem } from '../../db/schema';
import { isOwnedBy } from '../../security/tenantOwnership';
import { DocumentConversionService } from '../../services/documentConversionService';
import { validQuantity } from '../../../src/utils/quantityUnits';

// 2026-12-26: v1 güncelle/sil paritesi — legacy /api/quotes ile AYNI kural:
// sahiplik (isOwnedBy), yetki (quotes.update/delete), şablon doğrulama,
// dönüştürülmüş kayıtta 409 ve tutarların sunucuda yeniden hesabı.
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


function processQuoteItemsForUpdate(draft: any, tenantId: string, type: Quote['type'], items: any[]) {
  if (!Array.isArray(items) || items.length === 0) throw new Error('Teklifte en az bir ürün kalemi olmalıdır.');
  let subTotal = 0, totalDiscount = 0, totalVat = 0;
  const processedItems: QuoteItem[] = items.map((item: any) => {
    const product = draft.products.find((p: any) => p.id === item.productId && isOwnedBy(p, tenantId));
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

export const v1QuotesRouter = Router();

v1QuotesRouter.use(requireAuth, resolveTenant);

/**
 * GET /api/v1/quotes
 */
v1QuotesRouter.get('/', requirePermission(PERMISSIONS.QUOTES_VIEW), (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const { page = '1', limit = '25', status, search = '' } = req.query as Record<string, string>;

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 25));

  const db = storage.getState();
  let list = (db.quotes || []).filter(
    q => (q.tenantId === tenantId || (tenantId === 'tnt-isbey' && !q.tenantId))
  );

  if (status && status !== 'ALL') {
    list = list.filter(q => q.status === status);
  }

  if (search.trim()) {
    const s = search.trim().toLowerCase();
    list = list.filter(
      q =>
        q.quoteNo?.toLowerCase().includes(s) ||
        q.customerTitle?.toLowerCase().includes(s)
    );
  }

  list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const total = list.length;
  const startIndex = (pageNum - 1) * limitNum;
  const paginated = list.slice(startIndex, startIndex + limitNum);

  res.json({
    success: true,
    data: paginated,
    pagination: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
  });
});

/**
 * POST /api/v1/quotes
 */
v1QuotesRouter.post('/', requirePermission(PERMISSIONS.QUOTES_CREATE), (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const user = req.user!;
  const db = storage.getState();

  const { customerId, validUntil, items = [], termsAndConditions, notes } = req.body;
  let printFields: ReturnType<typeof quotePrintFields>;
  try { printFields = quotePrintFields(req.body); } catch (e: any) { return res.status(e?.statusCode || 400).json({ success: false, message: e.message }); }
  // 2026-12-21: teklif şablonu (v1 ucu da legacy ile aynı kuralı uygular):
  // açıkça verilen geçerli değer öncelikli; verilmezse cari kartındaki
  // `quoteTemplate` miras alınır; geçersiz değer 400.
  const allowedQuoteTemplates = ['classic', 'modern', 'corporate', 'compact', 'professional', 'reference'];
  const requestedQuoteTemplate = typeof req.body.quoteTemplate === 'string' ? req.body.quoteTemplate.trim().toLowerCase() : undefined;
  if (requestedQuoteTemplate && !allowedQuoteTemplates.includes(requestedQuoteTemplate)) {
    return res.status(400).json({ success: false, message: 'Geçersiz teklif şablonu.' });
  }

  // 2026-10-17 GÜVENLİK: Cari SAHİPLİK kontrolü tek kaynaktan (isOwnedBy).
  const customer = (db.customers || []).find(c => c.id === customerId && isOwnedBy(c, tenantId));
  if (!customer) return res.status(400).json({ success: false, message: 'Cari hesap bulunamadı.' });

  const now = new Date().toISOString();
  const quoteId = `quote-${Date.now()}`;

  let subTotal = 0;
  let totalDiscount = 0;
  let totalVat = 0;

  const formattedItems = items.map((it: any, i: number) => {
    const productForImage = (db.products || []).find(p => p.id === it.productId && isOwnedBy(p, tenantId));
    const qty = Number(it.quantity) || 1;
    const price = Number(it.unitPrice) || 0;
    const vatR = it.vatRate !== undefined ? Number(it.vatRate) : 20;
    const d1 = Number(it.discount1) || 0;
    const d2 = Number(it.discount2) || 0;

    const raw = qty * price;
    const d1A = raw * (d1 / 100);
    const afterD1 = raw - d1A;
    const d2A = afterD1 * (d2 / 100);
    const disc = d1A + d2A;
    const net = raw - disc;
    const vat = net * (vatR / 100);

    subTotal += net;
    totalDiscount += disc;
    totalVat += vat;

    return {
      id: `qi-${Date.now()}-${i}`,
      productId: it.productId,
      productCode: it.productCode || '',
      productName: it.productName || '',
      quantity: qty,
      unit: it.unit || 'Adet',
      unitPrice: price,
      discount1: d1,
      discount2: d2,
      vatRate: vatR,
      vatAmount: vat,
      lineTotal: net,
      lineGrandTotal: net + vat,
      imageUrl: quoteItemImage(it, productForImage),
    };
  });

  const grandTotal = subTotal + totalVat;

  const quoteBase = {
    id: quoteId,
    tenantId,
    type: 'SALES_QUOTE' as const,
    customerId: customer.id,
    customerCode: customer.code,
    customerTitle: customer.title,
    date: now.slice(0, 10),
    validUntil: validUntil || now.slice(0, 10),
    subTotal: Math.round(subTotal * 100) / 100,
    totalDiscount: Math.round(totalDiscount * 100) / 100,
    totalVat: Math.round(totalVat * 100) / 100,
    grandTotal: Math.round(grandTotal * 100) / 100,
    status: 'SENT' as const,
    termsAndConditions,
    ...printFields,
    notes,
    ...(requestedQuoteTemplate || customer.quoteTemplate ? { quoteTemplate: requestedQuoteTemplate || customer.quoteTemplate } : {}),
    items: formattedItems,
    userId: user.id,
    createdAt: now,
    updatedAt: now,
  };

  // 2026-10-17: bkz. orders.ts — `getNextSequence` bayat referans yaratıyordu;
  // numara + kayıt + denetim izi TEK güncellemede.
  let newQuote!: Quote;
  storage.update(draft => {
    if (!draft.quotes) draft.quotes = [];
    const quoteNo = storage.nextSequenceInTransaction(draft, 'QUOTE');
    newQuote = { ...quoteBase, quoteNo };
    draft.quotes.push(newQuote);
    draft.auditLogs.unshift({
      id: 'log-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      userId: user.id,
      username: user.fullName || user.username,
      companyId: tenantId,
      action: 'QUOTE_CREATED',
      module: 'QUOTES',
      documentNo: quoteNo,
      ipAddress: req.ip || '127.0.0.1',
      details: `${customer.title} adına ${grandTotal} TL tutarında teklif (${quoteNo}) hazırlandı.`,
      timestamp: now,
    } as any);
  });

  res.status(201).json({ success: true, quote: newQuote });
});

/**
 * PUT /api/v1/quotes/:id — mevcut teklifi günceller.
 * Legacy /api/quotes/:id ile aynı güvenlik ve hesaplama kuralları:
 * firma sahipliği, silinmemiş cari, geçerli tarihler/şablon, dönüştürülmüş
 * veya iptal edilmiş kayıtta 409 ve sunucuda yeniden hesaplanan tutarlar.
 */
v1QuotesRouter.put('/:id', requirePermission(PERMISSIONS.QUOTES_UPDATE), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const user = req.user!;
  try {
    const result = await storage.runTransaction(async draft => {
      const quote = draft.quotes.find(q => q.id === req.params.id && isOwnedBy(q, tenantId));
      if (!quote) throw Object.assign(new Error('Teklif bulunamadı.'), { statusCode: 404 });
      if (quote.status === 'CONVERTED') throw Object.assign(new Error('Dönüştürülmüş teklif düzenlenemez.'), { statusCode: 409 });
      if (quote.status === 'CANCELLED') throw Object.assign(new Error('İptal edilmiş teklif düzenlenemez.'), { statusCode: 409 });

      const customerId = typeof req.body.customerId === 'string' && req.body.customerId ? req.body.customerId : quote.customerId;
      const customer = draft.customers.find(c => c.id === customerId && isOwnedBy(c, tenantId) && !c.deletedAt);
      if (!customer) throw new Error('Cari bulunamadı.');

      const dateValue = req.body.date === undefined ? quote.date : String(req.body.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) throw new Error('Geçerli bir teklif tarihi girin.');
      const validUntilValue = req.body.validUntil === undefined ? quote.validUntil : String(req.body.validUntil);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntilValue)) throw new Error('Geçerli bir geçerlilik tarihi girin.');

      const hasTemplateField = Object.prototype.hasOwnProperty.call(req.body || {}, 'quoteTemplate');
      const requestedQuoteTemplate = typeof req.body.quoteTemplate === 'string' ? req.body.quoteTemplate.trim().toLowerCase() : undefined;
      if (hasTemplateField && requestedQuoteTemplate && !(ALLOWED_QUOTE_TEMPLATES as readonly string[]).includes(requestedQuoteTemplate)) {
        throw Object.assign(new Error('Geçersiz teklif şablonu.'), { statusCode: 400 });
      }
      // Açıkça boş gönderilirse "Firma Varsayılanı" seçilmiş demektir; cari şablonu yeniden miras alınmaz.
      const resolvedQuoteTemplate = hasTemplateField
        ? requestedQuoteTemplate
        : (quote.quoteTemplate || customer.quoteTemplate || undefined);

      const totals = processQuoteItemsForUpdate(draft, tenantId, quote.type, req.body.items);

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

      draft.auditLogs.unshift({
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        tenantId,
        userId: user.id,
        username: user.fullName || user.username,
        companyId: tenantId,
        action: 'QUOTE_UPDATED',
        module: 'QUOTES',
        documentNo: quote.quoteNo,
        ipAddress: req.ip || '127.0.0.1',
        details: `${quote.quoteNo} - ${customer.title} - teklif güncellendi (${quote.grandTotal.toLocaleString('tr-TR')} TL)`,
        timestamp: new Date().toISOString(),
      } as any);

      return quote;
    });
    res.json({ success: true, message: 'Teklif güncellendi.', quote: result });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

/**
 * DELETE /api/v1/quotes/:id — dönüştürülmemiş teklifi siler.
 */
v1QuotesRouter.delete('/:id', requirePermission(PERMISSIONS.QUOTES_DELETE), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const user = req.user!;
  try {
    const result = await storage.runTransaction(async draft => {
      const index = draft.quotes.findIndex(q => q.id === req.params.id && isOwnedBy(q, tenantId));
      if (index < 0) throw Object.assign(new Error('Teklif bulunamadı.'), { statusCode: 404 });
      const quote = draft.quotes[index];
      if (quote.status === 'CONVERTED' || quote.convertedInvoiceId || quote.convertedOrderId || quote.convertedWaybillId) {
        throw Object.assign(new Error('Dönüştürülmüş teklif silinemez.'), { statusCode: 409 });
      }
      draft.quotes.splice(index, 1);
      draft.auditLogs.unshift({
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        tenantId,
        userId: user.id,
        username: user.fullName || user.username,
        companyId: tenantId,
        action: 'QUOTE_DELETED',
        module: 'QUOTES',
        documentNo: quote.quoteNo,
        ipAddress: req.ip || '127.0.0.1',
        details: `${quote.quoteNo} - ${quote.customerTitle} - teklif silindi`,
        timestamp: new Date().toISOString(),
      } as any);
      return quote;
    });
    res.json({ success: true, message: 'Teklif silindi.', quote: result });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

/**
 * POST /api/v1/quotes/:id/convert-to-order
 */
v1QuotesRouter.post('/:id/convert-to-order', requirePermission(PERMISSIONS.QUOTES_UPDATE), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const user = req.user!;
  // 2026-10-17 GÜVENLİK: Dönüşümde yazılacak depo istemciden seçilebilir;
  // servis içinde SAHİPLİK kapısından geçer. Gönderilmezse firmanın TEK
  // deposu kullanılır; belirsizse işlem AÇIK hata ile durur
  // (`'wh-default'` gibi canlıda VAR OLMAYAN bir kimliğe sessizce düşülmez).
  const { warehouseId } = req.body || {};

  try {
    const order = await DocumentConversionService.convertQuoteToOrder(
      String(req.params.id),
      tenantId,
      user.id,
      user.fullName || user.username,
      typeof warehouseId === 'string' && warehouseId.trim() !== '' ? warehouseId.trim() : undefined
    );
    res.json({ success: true, order });
  } catch (err: any) {
    // Depo kapısı hatası kendi kodunu korur (403/400).
    res.status(err?.statusCode || 400).json({ success: false, code: err?.code, message: err.message });
  }
});
