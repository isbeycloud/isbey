import { Router, Request, Response } from 'express';
import { storage } from '../db/storage';
import { Waybill, WaybillItem, Invoice, InvoiceItem } from '../db/schema';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../middleware/authGuards';
import { randomUUID } from 'node:crypto';
import { menuAllowsPath } from '../../src/data/erpMenus';
import { serviceAllowsPath } from '../../src/data/serviceAccess';
import { isWaybillInvoiced } from '../services/orderFulfillmentService';
import { preserveOpeningStock, stockAtWarehouse } from '../services/warehouseStock';
// 2026-12-17: SERİ / LOT — irsaliye kalemleri de seri/lot izi taşır (Logo Cloud).
import { validateSerialLotLine, cleanSerialLotFields, deriveSerialLotLedger, availableSerialNumbers, lotBalanceMap } from '../services/serialLotService';
import {
  isOwnedBy,
  filterOwned,
  assertOwnedWarehouse,
  stockMovementOwnedFields,
} from '../security/tenantOwnership';

const router = Router();

// 2026-10-17 GÜVENLİK: Bu router daha önce yalnız `/api` defaultDeny üzerinden
// korunuyordu ve İÇİNDE HİÇBİR sahiplik filtresi yoktu: `tenantId` dizesi
// dosyada hiç geçmiyordu, `userId` sabit `'usr-1'`, varsayılan depo `'wh-1'`
// (canlıda VAR OLMAYAN, sahipsiz kimlik). Sonuç: bir firmanın kullanıcısı başka
// firmanın cari/ürün kaydına bağlı irsaliye açabiliyor ve stok, sahipsiz
// hareketle düşüyordu. Ön yüzün irsaliye YAZMA yolu burasıdır (bkz. api.ts
// `createWaybill`), bu yüzden açık canlıydı.
router.use(requireAuth);
router.use(resolveTenant);

router.get('/', (req: Request, res: Response) => {
  try {
    const { type, status, customerId } = req.query;
    const tenantId = req.tenantId!;
    const db = storage.getState();
    let waybills = filterOwned(db.waybills || [], tenantId);
    if (type && type !== 'ALL') waybills = waybills.filter(w => w.type === type);
    if (status && status !== 'ALL') waybills = waybills.filter(w => w.status === status);
    if (customerId) waybills = waybills.filter(w => w.customerId === customerId);
    waybills.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ success: true, waybills });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/:id', (req: Request, res: Response) => {
  try {
    const db = storage.getState();
    const tenantId = req.tenantId!;
    const waybill = (db.waybills || []).find(w => w.id === req.params.id && isOwnedBy(w, tenantId));
    if (!waybill) return res.status(404).json({ success: false, message: 'Irsaliye bulunamadi.' });
    res.json({ success: true, waybill });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

function createWaybill(fromQuote: boolean) { return async (req: Request, res: Response) => {
  try {
    const { date = new Date().toISOString().split('T')[0], shipmentDate = date, warehouseId, carrierTitle, plateNumber, driverName, carrierTaxNumber, trailerPlate, driverPhone, notes } = req.body;
    const tenantId = req.tenantId!;
    if (fromQuote && !menuAllowsPath(req.user.allowedMenuIds, 'quotes')) return res.status(403).json({ success: false, message: 'Teklifler menüsü için yetkiniz yok.' });
    // 2026-10-17: Depo ZORUNLU ve sahipliği doğrulanır. Eski hâlde varsayılan
    // `'wh-1'` idi — canlıda VAR OLMAYAN sahipsiz kimlik; fallback YOK.
    assertOwnedWarehouse(storage.getState().warehouses, warehouseId, tenantId);
    const result = await storage.runTransaction(async draft => {
      const quote = fromQuote ? draft.quotes.find(row => row.id === req.body.quoteId && isOwnedBy(row, tenantId)) : undefined;
      if (fromQuote && !quote) throw new Error('Teklif bulunamadı.');
      if (quote?.convertedWaybillId) {
        const existing = draft.waybills.find(row => row.id === quote.convertedWaybillId && isOwnedBy(row, tenantId));
        if (!existing) throw new Error('Teklife ait irsaliye kaydı bulunamadı.');
        return existing;
      }
      if (quote && quote.status !== 'ACCEPTED') throw new Error('İrsaliye oluşturmak için teklifi onaylayın.');
      const type = quote ? (quote.type === 'PURCHASE_QUOTE' ? 'PURCHASE_DESPATCH' : 'SALES_DESPATCH') : (req.body.type ?? 'SALES_DESPATCH');
      const customerId = quote?.customerId ?? req.body.customerId;
      const items = quote?.items ?? req.body.items;
      if (!['SALES_DESPATCH', 'PURCHASE_DESPATCH'].includes(type)) throw new Error('Geçerli bir irsaliye türü seçin.');
      if (!Array.isArray(items) || !items.length) throw new Error('En az bir ürün satırı ekleyin.');
      const customer = draft.customers.find(c => c.id === customerId && isOwnedBy(c, tenantId) && !c.deletedAt);
      if (!customer) throw new Error('Cari kart bulunamadi.');
      // Kapı transaction içinde yeniden doğrulanır (arada depo değişmiş olabilir).
      const warehouse = assertOwnedWarehouse(draft.warehouses, warehouseId, tenantId);
      const waybillNo = storage.nextSequenceInTransaction(draft, 'WAYBILL');
      const waybillId = 'wb-' + randomUUID();
      const isSalesDespatch = type === 'SALES_DESPATCH';
      // 2026-12-17: SERİ / LOT — fatura ile aynı kural (çıkışta stokta olan
      // seri, girişte yeni seri; lot zorunlu ve yeterli bakiye). Takipsiz ürün
      // no-op. Defter döngü öncesi bir kez türetilir.
      const anyTracked = (draft.products || []).some(p => isOwnedBy(p, tenantId) && (p.trackSerial || p.trackLot));
      const serialLotLedger = anyTracked ? deriveSerialLotLedger(draft.stockMovements || [], tenantId) : null;
      const processedItems: WaybillItem[] = items.map((item: any) => {
        // 2026-10-17: Ürün de sahiplikle aranır — başka firmanın ürününe
        // irsaliye satırı bağlanamaz (yoksa `product` undefined kalır ve satır
        // sahipsiz ürün kimliği taşır).
        const product = draft.products.find(p => p.id === item.productId && isOwnedBy(p, tenantId));
        if (!product) throw new Error('İrsaliye ürünü bulunamadı.');
        const qty = Number(item.quantity);
        if (!Number.isFinite(qty) || qty <= 0) throw new Error('Geçerli bir sevk miktarı girin.');
        const defaultPrice = type === 'PURCHASE_DESPATCH' ? product.purchasePrice : product.salePrice;
        const unitPrice = item.unitPrice == null || item.unitPrice === '' ? defaultPrice : Number(item.unitPrice);
        if (!Number.isFinite(unitPrice) || unitPrice < 0) throw new Error('Geçerli bir irsaliye birim fiyatı girin.');
        const disc1 = Number(item.discount1) || 0;
        const disc2 = Number(item.discount2) || 0;
        const vatRate = Number(item.vatRate ?? product?.vatRate ?? 20);
        const afterDisc = qty * unitPrice * (1 - disc1 / 100) * (1 - disc2 / 100);
        const lineTotal = Math.round(afterDisc * 100) / 100;
        const lineGrandTotal = Math.round(afterDisc * (1 + vatRate / 100) * 100) / 100;
        // 2026-10-12: Varyant kontrolü — varyantlı üründe satır varyantsız
        // geçemez (hangi varyanttan düşüleceği belirsiz olurdu).
        let variant: import('../db/schema').ProductVariant | undefined;
        const variantId = typeof item.variantId === 'string' && item.variantId.trim() ? item.variantId.trim() : undefined;
        if (product && Array.isArray(product.variants) && product.variants.length > 0) {
          if (!variantId) throw new Error('Varyant seçimi zorunlu: ' + product.name + ' için bir varyant seçin.');
          variant = product.variants.find(v => v.id === variantId && v.active !== false);
          if (!variant) throw new Error('Varyant bulunamadı: ' + product.name);
        }
        // 2026-12-17: SERİ / LOT — takip açıksa doğrula; takipsiz üründe verilen
        // alanlar (bilgi amaçlı) temizlenip taşınır.
        let serialLot: ReturnType<typeof cleanSerialLotFields> = {};
        if (product.trackSerial || product.trackLot) {
          const available = serialLotLedger && product.trackSerial ? availableSerialNumbers(serialLotLedger, product.id, variant?.id) : [];
          const lots = serialLotLedger && product.trackLot ? lotBalanceMap(serialLotLedger, product.id, variant?.id) : undefined;
          const check = validateSerialLotLine(product, {
            lotNo: item.lotNo, serialNumbers: item.serialNumbers,
            expiryDate: item.expiryDate, productionDate: item.productionDate, quantity: qty,
          }, available, isSalesDespatch ? 'OUT' : 'IN', lots);
          if (!check.ok) throw new Error(check.issues[0].message);
          serialLot = check.normalized;
        } else if (item.lotNo || item.serialNumbers?.length || item.expiryDate || item.productionDate) {
          serialLot = cleanSerialLotFields(item);
        }
        return { id: 'wi-' + randomUUID(), productId: product.id, variantId: variant?.id, variantName: variant?.name, productCode: item.productCode || product.code, productName: variant ? `${product.name} (${variant.name})` : (item.productName || product.name), quantity: qty, unit: item.unit || product.unit || 'Adet', unitPrice, discount1: disc1, discount2: disc2, vatRate, lineTotal, lineGrandTotal, priceListId: typeof item.priceListId === 'string' && item.priceListId.trim() ? item.priceListId.trim() : undefined, ...(serialLot.lotNo ? { lotNo: serialLot.lotNo } : {}), ...(serialLot.serialNumbers?.length ? { serialNumbers: serialLot.serialNumbers } : {}), ...(serialLot.expiryDate ? { expiryDate: serialLot.expiryDate } : {}), ...(serialLot.productionDate ? { productionDate: serialLot.productionDate } : {}) };
      });
      // 2026-10-17: `tenantId` + `userId` ARTIK yazılır. Eski hâlde ikisi de
      // yoktu / sabitti (`'usr-1'`) → irsaliye sahipsiz doğuyor, denetim izi
      // gerçek kullanıcıyı göstermiyordu.
      const actingUserId = req.user?.id || 'system';
      const newWaybill: Waybill = { id: waybillId, tenantId, waybillNo, type, customerId, customerCode: customer.code, customerTitle: customer.title, date, shipmentDate, warehouseId: warehouse.id, status: 'PENDING', carrierTitle, plateNumber, driverName, ...(typeof carrierTaxNumber === 'string' && carrierTaxNumber.trim() ? { carrierTaxNumber: carrierTaxNumber.trim().slice(0, 20) } : {}), ...(typeof trailerPlate === 'string' && trailerPlate.trim() ? { trailerPlate: trailerPlate.trim().slice(0, 30) } : {}), ...(typeof driverPhone === 'string' && driverPhone.trim() ? { driverPhone: driverPhone.trim().slice(0, 30) } : {}), notes, items: processedItems, userId: actingUserId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      if (quote) {
        newWaybill.sourceQuoteId = quote.id;
        newWaybill.sourceQuoteNo = quote.quoteNo;
        quote.convertedWaybillId = waybillId;
        quote.convertedWaybillNo = waybillNo;
        quote.status = 'CONVERTED';
        quote.updatedAt = newWaybill.updatedAt;
      }
      draft.waybills.unshift(newWaybill);
      // Immediate stock movements
      for (const wi of processedItems) {
        const product = draft.products.find(p => p.id === wi.productId && isOwnedBy(p, tenantId));
        if (product) {
          if (type === 'SALES_DESPATCH') {
            const available = stockAtWarehouse(draft, tenantId, product, warehouse.id, wi.variantId);
            if (available < wi.quantity) throw new Error(`Seçilen depoda yetersiz stok: ${wi.productName}. Mevcut: ${available}.`);
          }
          preserveOpeningStock(draft, tenantId, product, actingUserId, product.warehouseId || warehouse.id);
        }
        draft.stockMovements.push({ id: 'sm-wb-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4), ...stockMovementOwnedFields(tenantId, warehouse), productId: wi.productId, variantId: (wi as any).variantId, variantName: (wi as any).variantName, productCode: wi.productCode, productName: wi.productName, documentNo: waybillNo, documentId: waybillId, documentType: 'WAYBILL', movementType: type === 'SALES_DESPATCH' ? 'WAYBILL_OUT' : 'WAYBILL_IN', quantity: wi.quantity, direction: type === 'SALES_DESPATCH' ? 'OUT' : 'IN', unitPrice: wi.unitPrice, totalAmount: wi.lineTotal, date: shipmentDate, ...(wi.lotNo ? { lotNo: wi.lotNo } : {}), ...(wi.serialNumbers?.length ? { serialNumbers: wi.serialNumbers } : {}), ...(wi.expiryDate ? { expiryDate: wi.expiryDate } : {}), ...(wi.productionDate ? { productionDate: wi.productionDate } : {}), notes: 'Irsaliye: ' + waybillNo, userId: actingUserId, createdAt: new Date().toISOString() });
      }
      storage.addAuditLog({ userId: actingUserId, username: req.user?.username || 'system', action: 'CREATE', module: 'IRSALIYE', documentNo: waybillNo, ipAddress: req.ip || '127.0.0.1', details: waybillNo + ' - ' + customer.title + ' irsaliyesi olusturuldu.' });
      return newWaybill;
    });
    res.json({ success: true, message: 'Irsaliye basariyla kaydedildi ve stoklar guncellendi.', waybill: result });
  } catch (error: any) {
    // Depo kapısı hatası ise HTTP kodu ve `code` alanı korunur (403/400).
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
}; }

router.post('/', createWaybill(false));
router.post('/from-quote', requirePermission(PERMISSIONS.WAYBILLS_CREATE), requirePermission(PERMISSIONS.QUOTES_VIEW), createWaybill(true));

// POST /api/waybills/:id/convert-to-invoice
router.post('/:id/convert-to-invoice', requirePermission(PERMISSIONS.INVOICES_CREATE), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const actingUserId = req.user?.id || 'system';
  if (!serviceAllowsPath(req.user.serviceMenuIds, '/api/invoices') || !menuAllowsPath(req.user.allowedMenuIds, '/api/invoices')) {
    return res.status(403).json({ success: false, message: 'Fatura modülüne erişim yetkiniz yok.' });
  }
  try {
    const result = await storage.runTransaction(async draft => {
      // 2026-10-17 GÜVENLİK: Irsaliye ve cari SAHİPLİKLE aranır. Eski hâlde
      // filtresiz `find` idi; başka firmanın irsaliyesi faturalaştırılabiliyor,
      // cari de o firmadan okunuyordu.
      const waybill = draft.waybills.find(w => w.id === req.params.id && isOwnedBy(w, tenantId));
      if (!waybill) throw new Error('Irsaliye bulunamadi.');
      if (waybill.providerDespatch?.archiveOnly) throw new Error('Entegratör arşiv kaydı doğrudan faturalanamaz. Faturayı kendi belge akışından işleyin.');
      if (isWaybillInvoiced(draft, tenantId, waybill)) throw new Error('Bu irsaliye zaten faturalandırılmış.');
      if (waybill.status === 'CANCELLED') throw new Error('Iptal edilmis irsaliye faturalastirilamaz.');
      const customer = draft.customers.find(c => c.id === waybill.customerId && isOwnedBy(c, tenantId));
      if (!customer) throw new Error('Cari kart bulunamadi.');
      const invoiceType = waybill.type === 'SALES_DESPATCH' ? 'SALES' : 'PURCHASE';
      const seqType = invoiceType === 'SALES' ? 'SALES_INVOICE' : 'PURCHASE_INVOICE';
      const invoiceNo = storage.nextSequenceInTransaction(draft, seqType);
      const invoiceId = 'inv-' + randomUUID();
      let subTotal = 0, totalVat = 0;
      const invoiceItems: InvoiceItem[] = waybill.items.map(wi => {
        const lineTotal = wi.lineTotal;
        const vatAmount = Math.round(lineTotal * (wi.vatRate / 100) * 100) / 100;
        subTotal += lineTotal;
        totalVat += vatAmount;
        return { id: randomUUID(), invoiceId, productId: wi.productId, productCode: wi.productCode, productName: wi.productName, quantity: wi.quantity, unit: wi.unit, unitPrice: wi.unitPrice, discount1: wi.discount1 || 0, discount2: wi.discount2 || 0, discountAmount: wi.quantity * wi.unitPrice - lineTotal, vatRate: wi.vatRate, vatAmount, vatIncluded: false, lineTotal, lineGrandTotal: Math.round((lineTotal + vatAmount) * 100) / 100, variantId: wi.variantId, variantName: wi.variantName, priceListId: wi.priceListId, sourceOrderLine: wi.sourceOrderLine, ...(wi.lotNo ? { lotNo: wi.lotNo } : {}), ...(wi.serialNumbers?.length ? { serialNumbers: wi.serialNumbers } : {}), ...(wi.expiryDate ? { expiryDate: wi.expiryDate } : {}), ...((wi as any).productionDate ? { productionDate: (wi as any).productionDate } : {}) };
      });
      const grandTotal = Math.round((subTotal + totalVat) * 100) / 100;
      const newInvoice: Invoice = { id: invoiceId, tenantId, invoiceNo, type: invoiceType, status: 'ACTIVE', customerId: waybill.customerId, customerCode: waybill.customerCode, customerTitle: waybill.customerTitle, date: new Date().toISOString().split('T')[0], maturityDate: new Date(Date.now() + (customer.maturityDays || 30) * 86400000).toISOString().split('T')[0], subTotal: Math.round(subTotal * 100) / 100, totalDiscount: 0, totalVat: Math.round(totalVat * 100) / 100, grandTotal, paidAmount: 0, paymentStatus: 'UNPAID', paymentType: 'OPEN_ACCOUNT', warehouseId: waybill.warehouseId, notes: 'Irsaliye No: ' + waybill.waybillNo + ' uzerinden faturalastirildi.', items: invoiceItems, sourceWaybillId: waybill.id, sourceWaybillNo: waybill.waybillNo, userId: actingUserId, isDeleted: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      newInvoice.sourceOrderId = waybill.sourceOrderId;
      newInvoice.sourceOrderNo = waybill.sourceOrderNo;
      newInvoice.sourceQuoteId = waybill.sourceQuoteId;
      newInvoice.sourceQuoteNo = waybill.sourceQuoteNo;
      newInvoice.totalDiscount = Math.round(invoiceItems.reduce((sum, item) => sum + item.discountAmount, 0) * 100) / 100;
      draft.invoices.unshift(newInvoice);
      // NOTE: NO additional stock movements - waybill already moved stock!
      draft.currentTransactions.push({ id: 'ctx-' + Date.now(), tenantId, companyId: tenantId, customerId: waybill.customerId, customerCode: waybill.customerCode, customerTitle: waybill.customerTitle, documentNo: invoiceNo, documentType: invoiceType === 'SALES' ? 'SALES_INVOICE' : 'PURCHASE_INVOICE', date: newInvoice.date, maturityDate: newInvoice.maturityDate, debit: invoiceType === 'SALES' ? grandTotal : 0, credit: invoiceType === 'PURCHASE' ? grandTotal : 0, balance: 0, description: waybill.waybillNo + ' irsaliyesinin faturalastirmasi - ' + invoiceNo, relatedInvoiceId: invoiceId, userId: actingUserId, createdAt: new Date().toISOString() });
      waybill.status = 'INVOICED';
      waybill.invoiceId = invoiceId;
      waybill.invoiceNo = invoiceNo;
      waybill.updatedAt = new Date().toISOString();
      storage.addAuditLog({ userId: actingUserId, username: req.user?.username || 'system', action: 'CREATE', module: 'FATURA', documentNo: invoiceNo, ipAddress: req.ip || '127.0.0.1', details: waybill.waybillNo + ' irsaliyesi ' + invoiceNo + ' faturasina donusturuldu.' });
      return { waybill, invoice: newInvoice };
    });
    res.json({ success: true, message: 'Irsaliye basariyla faturaya donusturuldu!', data: result });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

// POST /api/waybills/bulk-invoice - Birden fazla irsaliyeyi tek faturaya
router.post('/bulk-invoice', requirePermission(PERMISSIONS.INVOICES_CREATE), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const actingUserId = req.user?.id || 'system';
  if (!serviceAllowsPath(req.user.serviceMenuIds, '/api/invoices') || !menuAllowsPath(req.user.allowedMenuIds, '/api/invoices')) {
    return res.status(403).json({ success: false, message: 'Fatura modülüne erişim yetkiniz yok.' });
  }
  try {
    const { waybillIds } = req.body as { waybillIds: string[] };
    if (!Array.isArray(waybillIds) || !waybillIds.length || new Set(waybillIds).size !== waybillIds.length) throw new Error('Farklı irsaliyeler seçin.');
    const result = await storage.runTransaction(async draft => {
      // 2026-10-17 GÜVENLİK: Toplu faturalaştırmada her irsaliye ve cari
      // SAHİPLİKLE aranır. Eski hâlde filtresiz `find` idi → başka firmanın
      // irsaliyeleri kendi faturasına bağlanabiliyordu (yazma IDOR'u).
      const waybills = waybillIds.map(id => {
        const wb = draft.waybills.find(w => w.id === id && isOwnedBy(w, tenantId));
        if (!wb) throw new Error('Irsaliye bulunamadi: ' + id);
        if (wb.providerDespatch?.archiveOnly) throw new Error('Entegratör arşiv kaydı doğrudan faturalanamaz: ' + wb.waybillNo);
        if (isWaybillInvoiced(draft, tenantId, wb)) throw new Error('İrsaliye zaten faturalandırılmış: ' + wb.waybillNo);
        if (wb.status === 'CANCELLED') throw new Error('Iptal irsaliye secildi: ' + wb.waybillNo);
        return wb;
      });
      // All waybills must be for same customer and same type
      const customerId = waybills[0].customerId;
      const waybillType = waybills[0].type;
      if (waybills.some(w => w.customerId !== customerId)) throw new Error('Toplu faturalastirma icin tum irsaliyeler ayni cariye ait olmalidir.');
      if (waybills.some(w => w.type !== waybillType)) throw new Error('Satis ve alis irsaliyeleri ayni faturada birlestirilemez.');
      const customer = draft.customers.find(c => c.id === customerId && isOwnedBy(c, tenantId));
      if (!customer) throw new Error('Cari kart bulunamadi.');
      const invoiceType = waybillType === 'SALES_DESPATCH' ? 'SALES' : 'PURCHASE';
      const seqType = invoiceType === 'SALES' ? 'SALES_INVOICE' : 'PURCHASE_INVOICE';
      const invoiceNo = storage.nextSequenceInTransaction(draft, seqType);
      const invoiceId = 'inv-' + randomUUID();
      let subTotal = 0, totalVat = 0;
      const invoiceItems: InvoiceItem[] = [];
      for (const wb of waybills) {
        for (const wi of wb.items) {
          const lineTotal = wi.lineTotal;
          const vatAmount = Math.round(lineTotal * (wi.vatRate / 100) * 100) / 100;
          subTotal += lineTotal;
          totalVat += vatAmount;
          invoiceItems.push({ id: randomUUID(), invoiceId, productId: wi.productId, productCode: wi.productCode, productName: wi.productName, quantity: wi.quantity, unit: wi.unit, unitPrice: wi.unitPrice, discount1: wi.discount1 || 0, discount2: wi.discount2 || 0, discountAmount: wi.quantity * wi.unitPrice - lineTotal, vatRate: wi.vatRate, vatAmount, vatIncluded: false, lineTotal, lineGrandTotal: Math.round((lineTotal + vatAmount) * 100) / 100, variantId: wi.variantId, variantName: wi.variantName, priceListId: wi.priceListId, ...(wi.lotNo ? { lotNo: wi.lotNo } : {}), ...(wi.serialNumbers?.length ? { serialNumbers: wi.serialNumbers } : {}), ...(wi.expiryDate ? { expiryDate: wi.expiryDate } : {}), ...((wi as any).productionDate ? { productionDate: (wi as any).productionDate } : {}) });
        }
      }
      const grandTotal = Math.round((subTotal + totalVat) * 100) / 100;
      const waybillNos = waybills.map(w => w.waybillNo).join(', ');
      const newInvoice: Invoice = { id: invoiceId, tenantId, invoiceNo, type: invoiceType, status: 'ACTIVE', customerId, customerCode: customer.code, customerTitle: customer.title, date: new Date().toISOString().split('T')[0], maturityDate: new Date(Date.now() + (customer.maturityDays || 30) * 86400000).toISOString().split('T')[0], subTotal: Math.round(subTotal * 100) / 100, totalDiscount: Math.round(invoiceItems.reduce((sum, item) => sum + item.discountAmount, 0) * 100) / 100, totalVat: Math.round(totalVat * 100) / 100, grandTotal, paidAmount: 0, paymentStatus: 'UNPAID', paymentType: 'OPEN_ACCOUNT', warehouseId: waybills[0].warehouseId, notes: 'Toplu irsaliye faturalastirmasi: ' + waybillNos, items: invoiceItems, userId: actingUserId, isDeleted: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      draft.invoices.unshift(newInvoice);
      draft.currentTransactions.push({ id: 'ctx-' + Date.now(), tenantId, companyId: tenantId, customerId, customerCode: customer.code, customerTitle: customer.title, documentNo: invoiceNo, documentType: invoiceType === 'SALES' ? 'SALES_INVOICE' : 'PURCHASE_INVOICE', date: newInvoice.date, maturityDate: newInvoice.maturityDate, debit: invoiceType === 'SALES' ? grandTotal : 0, credit: invoiceType === 'PURCHASE' ? grandTotal : 0, balance: 0, description: invoiceNo + ' - Toplu irsaliye faturasi (' + waybillNos + ')', relatedInvoiceId: invoiceId, userId: actingUserId, createdAt: new Date().toISOString() });
      // Mark all waybills as INVOICED
      for (const wb of waybills) {
        wb.status = 'INVOICED';
        wb.invoiceId = invoiceId;
        wb.invoiceNo = invoiceNo;
        wb.updatedAt = new Date().toISOString();
      }
      storage.addAuditLog({ userId: actingUserId, username: req.user?.username || 'system', action: 'CREATE', module: 'FATURA', documentNo: invoiceNo, ipAddress: req.ip || '127.0.0.1', details: waybillNos + ' irsaliyeleri toplu olarak ' + invoiceNo + ' faturasina donusturuldu.' });
      return { invoice: newInvoice, waybillCount: waybills.length };
    });
    res.json({ success: true, message: result.waybillCount + ' irsaliye basariyla tek faturaya donusturuldu!', data: result });
  } catch (error: any) {
    res.status(error?.statusCode || 400).json({ success: false, code: error?.code, message: error.message });
  }
});

export default router;
