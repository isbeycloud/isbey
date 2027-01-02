import { normalizeExportFields } from '../services/invoiceExportFields';
import { fiscalInvoice } from '../services/fiscalInvoice';
import { priceBases, priceCurrencies } from '../../src/types/productPricing';
import { isInvoiceSubType } from '../../src/types/invoiceSubType';
import { assertPeriodOpen, PeriodLockError } from '../services/periodLock';
import { assertDocumentApproved } from '../services/approvalFlow';
import { runFinancialWrite } from '../services/financialWrite';
import { Router, type RequestHandler } from 'express';
import { storage } from '../db/storage';
import { hasIncomingSplitCashPayment } from '../services/incomingSplitCashPayment';
import { Invoice, InvoiceItem, StockMovement, CurrentTransaction, CashTransaction, BankTransaction, Warehouse } from '../db/schema';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../middleware/authGuards';
import { DocumentConversionService } from '../services/documentConversionService';
import { resolveInvoiceRecipient } from '../services/invoiceRecipientService';
import { assertZeroTotalAllowed } from '../services/zeroPriceGate';
import { validateSerialLotLine, cleanSerialLotFields, deriveSerialLotLedger, availableSerialNumbers } from '../services/serialLotService';
import { allocateInvoiceNumber, resolveInvoiceChoices } from '../services/invoicePreferences';
import { preserveOpeningStock, stockAtWarehouse } from '../services/warehouseStock';
import { retailPaymentAccounts } from '../services/retailPaymentAccounts';
import { allowsWithholding, findWithholding, normalizeInvoiceCategory, validateInvoiceTaxes } from '../../src/utils/invoiceTaxes';
// 2026-12-23 (D3): 5 kademe iskonto + ÖTV + cari tevkifat/muafiyet hesaplama (paylaşılan saf fonksiyon).
import { calculateInvoiceLine } from '../../src/utils/invoiceLineMath';
import { roundStockQuantity, validQuantity } from '../../src/utils/quantityUnits';
import { parseRetailUnitPrice, validRetailUnitPrice } from '../../src/utils/retailPricing';
import { serviceAllowsView } from '../../src/data/serviceAccess';
import { menuAllowsView } from '../../src/data/erpMenus';
import {
  isOwnedBy,
  ownedFields,
  assertOwnedWarehouse,
  writableWarehouses,
  stockMovementOwnedFields,
  isOwnedByParent,
  cashRegisterIdOf,
  bankAccountIdOf,
} from '../security/tenantOwnership';

export const invoicesRouter = Router();

invoicesRouter.use(requireAuth);
invoicesRouter.use(resolveTenant);

/**
 * Fatura kaleminin stok hareketi hangi depoya yazılacak? (SUNUCU kararı)
 *
 * 2026-10-17 GÜVENLİK: Eski hâlde `warehouseId || product.warehouseId || 'wh-1'`
 * idi. Üç sorun: (1) filtre yok — başka firmanın deposu hedeflenebiliyordu;
 * (2) `'wh-1'` canlıda VAR OLMAYAN sahipsiz kimlik; (3) `product.warehouseId`
 * canlıda kırık referans taşıyor (`'wh-default'`) ve bu sessizce başka depoya
 * düşüyordu — yani hareket çözülmemiş bir depoya yazılıyordu.
 *
 * Yeni sıra — hiçbir adımda "varsayılana düşme" yok:
 *   1. İstekte depo verilmişse YALNIZ o kullanılır (geçersizse açık hata).
 *   2. Yoksa ürünün kendi deposu (varsa) — yine kapıdan geçmek zorunda.
 *   3. Yoksa firmanın TEK deposu (sunucu kararı; istekten türetilmiş değil).
 *   4. Hiçbiri yoksa açık hata (sessizce başka firmaya yazılmaz).
 */
function resolveItemWarehouse(
  warehouses: Warehouse[] | undefined,
  requestedWarehouseId: string | undefined,
  productWarehouseId: string | undefined,
  tenantId: string
): Warehouse {
  // 1) İstekte depo verildi → başka depoya DÜŞÜLMEZ, kapı karar verir.
  if (requestedWarehouseId) return assertOwnedWarehouse(warehouses, requestedWarehouseId, tenantId);
  // 2) Ürünün kendi deposu (canlıda kırık referans olabilir → açık hata verir).
  if (typeof productWarehouseId === 'string' && productWarehouseId.trim() !== '') {
    return assertOwnedWarehouse(warehouses, productWarehouseId, tenantId);
  }
  // 3) Firmanın tek deposu varsa o; yoksa/çoksa açık hata.
  const owned = writableWarehouses(warehouses, tenantId);
  return assertOwnedWarehouse(warehouses, owned.length === 1 ? owned[0].id : undefined, tenantId);
}

// List all invoices with filters (Tenant Isolated)
invoicesRouter.get('/', (req, res) => {
  const { type, customerId, status, search, startDate, endDate } = req.query;
  const db = storage.getState();
  const tenantId = req.tenantId || 'tnt-isbey';

  let list = db.invoices.filter(i =>
    !i.isDeleted && (i.tenantId === tenantId || (!i.tenantId && tenantId === 'tnt-isbey'))
  );

  if (type && type !== 'ALL') {
    list = list.filter(i => i.type === type);
  }

  if (customerId) {
    list = list.filter(i => i.customerId === customerId);
  }

  if (status && status !== 'ALL') {
    list = list.filter(i => i.paymentStatus === status);
  }

  if (startDate) {
    list = list.filter(i => i.date >= String(startDate));
  }

  if (endDate) {
    list = list.filter(i => i.date <= String(endDate));
  }

  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter(i =>
      i.invoiceNo.toLowerCase().includes(q) ||
      i.customerTitle.toLowerCase().includes(q) ||
      i.customerCode.toLowerCase().includes(q)
    );
  }

  // Sort descending by date
  list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime() || b.invoiceNo.localeCompare(a.invoiceNo));

  res.json({ success: true, invoices: list });
});

// Get single invoice (Tenant Isolated & IDOR Protected)
invoicesRouter.get('/:id', (req, res) => {
  const db = storage.getState();
  const tenantId = req.tenantId || 'tnt-isbey';
  const invoice = db.invoices.find(i =>
    i.id === req.params.id && (i.tenantId === tenantId || (!i.tenantId && tenantId === 'tnt-isbey'))
  );
  if (!invoice) {
    return res.status(404).json({ success: false, message: 'Fatura bulunamadı.' });
  }
  res.json({ success: true, invoice });
});

// Create Invoice (SALES, PURCHASE, RETAIL_POS) - Full Atomic Transaction Flow
export const createInvoice: RequestHandler = async (req, res) => {
  const {
    type,
    customerId,
    date,
    maturityDate,
    items,
    paymentType,
    paidAmount,
    cashRegisterId,
    bankAccountId,
    posAccountId,
    tenderedAmount,
    warehouseId,
    notes,
    currency = 'TRY',
    exchangeRate = 1,
    invoiceProfile = 'TICARIFATURA',
    customsDeclarationNo,
    buyerCountryCode,
    invoiceCategory = 'SATIS',
    // 2026-12-17: niş belge türü (bilgi amaçlı sınıflandırma; hesap/KDV değişmez).
    invoiceSubType,
    withholdingCode,
    exemptionCode,
    recipientTaxNumber,
    recipientAliasGB,
    // 2026-10-12: Fatura SERİSİ (A/B Serisi…). Verilmezse mevcut tek sayaç
    // kullanılır (geriye dönük uyum). Verilirse numara o seriden gelir.
    invoiceSeriesId,
    invoiceDesignId,
    // 2026-10-20: sıfır tutarlı satışta zorunlu gerekçe (bkz. zeroPriceGate).
    zeroTotalReason,
    // 2026-12-30: Yetersiz stok uyarısını kullanıcı kabul ettiyse true (tek belge).
    acceptNegativeStock,
    // 2026-12-17: onay akışı — kural eşleşiyorsa bu talep numarasının APPROVED olması gerekir.
    approvalRequestId,
  } = req.body;

  if (!customerId || !items || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ success: false, message: 'Müşteri ve en az bir ürün kalemi zorunludur.' });
  }

  if (!['TRY','USD','EUR','GBP'].includes(currency) || (currency !== 'TRY' && (!Number.isFinite(Number(exchangeRate)) || Number(exchangeRate) <= 0))) {
    return res.status(400).json({success:false,message:'Para birimi ve geçerli döviz kuru gereklidir.'});
  }
  const invoiceType = type || 'SALES';
  const isPurchase = invoiceType === 'PURCHASE';
  const isRetail = invoiceType === 'RETAIL_POS';
  const method = paymentType || (isRetail ? (Number(paidAmount) > 0 ? 'CASH' : 'OPEN_ACCOUNT') : undefined);
  if (isRetail && (!serviceAllowsView(req.user?.serviceMenuIds, 'pos') || !menuAllowsView(req.user?.allowedMenuIds, 'pos'))) {
    return res.status(403).json({ success: false, message: 'Hızlı satış için erişim yetkiniz yok.' });
  }
  if ((isRetail && !['CASH', 'CREDIT_CARD', 'BANK_TRANSFER', 'OPEN_ACCOUNT'].includes(method))
    || (posAccountId !== undefined && (!isRetail || method !== 'CREDIT_CARD'))
    || (tenderedAmount !== undefined && (!isRetail || method !== 'CASH'))) {
    return res.status(400).json({ success: false, message: 'Geçersiz ödeme yöntemi veya ödeme bilgisi.' });
  }

  // 2026-10-12: GİB fatura tipi kapısı. `InvoiceTypeCode` alanına GİB'in kabul
  // etmediği bir değer girerse entegratör reddeder; bu yüzden depoya girmeden
  // reddedilir (sessiz bozulma olmaz).
  const VALID_CATEGORIES = ['SATIS', 'IADE', 'TEVKIFAT', 'TEVKIFATIADE', 'ISTISNA', 'OZELMATRAH', 'IHRACKAYITLI', 'KONAKLAMA', 'SGK'];
  const normalizedInvoiceCategory = normalizeInvoiceCategory(String(invoiceCategory)) as typeof invoiceCategory;
  if (invoiceCategory !== undefined && !VALID_CATEGORIES.includes(String(normalizedInvoiceCategory))) {
    return res.status(400).json({ success: false, message: `Geçersiz GİB fatura tipi: ${invoiceCategory}.` });
  }
  // 2026-12-17: niş belge türü kapısı — yalnız bilinen değerler; boş/undefined serbest.
  if (invoiceSubType !== undefined && invoiceSubType !== null && invoiceSubType !== '' && !isInvoiceSubType(String(invoiceSubType))) {
    return res.status(400).json({ success: false, message: `Geçersiz belge alt türü: ${invoiceSubType}.` });
  }

  try {
    // 2026-10-17: Firma ve işlemi yapan kullanıcı sunucu tarafında sabitlenir.
    // `tenantId` yeni kayıtlara yazılır; `userId` artık sabit 'admin' DEĞİL.
    const tenantId = req.tenantId!;
    const actingUserId = req.user?.id || 'system';
    const selectedCustomer = storage.getState().customers.find(c => c.id === customerId &&
      (isRetail ? isOwnedBy(c, tenantId) : c.tenantId === tenantId));
    if (!selectedCustomer) throw new Error('Seçilen cari kart sistemde bulunamadı!');
    // 2026-12-20: Alıcının VKN/TCKN'si ZORUNLU DEĞİL (kullanıcı kararı). VKN
    // yoksa mükellefiyet sorgusu atlanır; fatura VKN'siz kaydedilir (profil istekteki gibi kalır).
    const recipientTaxId = (selectedCustomer.taxNumber || '').replace(/\D/g, '');
    const recipient = invoiceType === 'SALES' && recipientTaxId ? await resolveInvoiceRecipient(recipientTaxId, req.tenantId!, invoiceProfile) : undefined;
    // Sıfır-tutar kapısının UYARI listesi (engellemeyen gözlemler). Transaction
    // içinde doldurulur, denetim kaydında kullanılır (bkz. zeroPriceGate.ts).
    let sifirUyarilari: string[] = [];
    const createdInvoice = await runFinancialWrite(req, 'invoice', draft => {
      // 1. Verify Customer
      // 2026-10-17: Cari SAHİPLİKLE aranır. Eski hâlde transaction içindeki
      // `find` filtresizdi: dışarıdaki kontrolden sonra cari değişirse (veya
      // doğrudan içeriden çağrılırsa) başka firmanın carisi kullanılabiliyordu.
      const customer = draft.customers.find(c => c.id === customerId && isOwnedBy(c, tenantId));
      if (!customer) {
        throw new Error('Seçilen cari kart sistemde bulunamadı!');
      }
      if (recipient && customer.taxNumber?.replace(/\D/g, '') !== recipient.identifier) throw new Error('Alıcının vergi numarası değişti. Cariyi tekrar seçip sorgulayın.');

      // 2. Generate Invoice Document Number
      // 2026-10-12: SERİ seçildiyse numara o serinin sayacından gelir.
      // Seri bulunamazsa/pasifse/yabancıysa 400 (sessizce eski sayaca DÜŞÜLMEZ —
      // kullanıcı yanlış seriden numara aldığını bilmeli).
      const usePreferences = invoiceType === 'SALES' || invoiceType === 'PURCHASE';
      const { series, design } = resolveInvoiceChoices(draft, tenantId, isPurchase ? 'PURCHASE' : 'SALES',
        { invoiceSeriesId, invoiceDesignId }, usePreferences ? actingUserId : undefined);
      const invoiceNo = allocateInvoiceNumber(draft, tenantId, series, () =>
        storage.nextSequenceInTransaction(draft, isPurchase ? 'PURCHASE_INVOICE' : 'SALES_INVOICE'));

      const invoiceDate = date || new Date().toISOString().split('T')[0];
      // 2026-12-17: DÖNEM KİLİDİ — kilitli aya fatura yazılamaz (409 PERIOD_LOCKED).
      assertPeriodOpen(draft, tenantId, invoiceDate);
      const invMaturity = maturityDate || (
        new Date(new Date(invoiceDate).getTime() + (customer.maturityDays || 30) * 24 * 3600 * 1000).toISOString().split('T')[0]
      );

      const invoiceId = `inv-${Date.now()}`;
      const processedItems: InvoiceItem[] = [];
      let subTotal = 0;
      let totalDiscount = 0;
      let totalVat = 0;
      let totalWithholding = 0;
      let grandTotal = 0;


      // 2026-10-17: Faturanın depo alanı, kalemlerin çözümlenmiş deposundan
      // yazılır (aşağıdaki döngüde doldurulur) — `'wh-1'` fallback'i YOK.
      let invoiceWarehouse: Warehouse | undefined;
      let negativeStockAccepted = false;

      // 3. Process items and calculate values
      // 2026-12-16: SERİ / LOT — ürün `trackSerial`/`trackLot` ise satır zorunlu
      // alanları doğrulanır; seri takipli üründe çıkışta seri stokta olmalı.
      const hasSerialLotTracking = (draft.products || []).some(p => isOwnedBy(p, tenantId) && (p.trackSerial || p.trackLot));
      const serialLedger = hasSerialLotTracking ? deriveSerialLotLedger(draft.stockMovements || [], tenantId) : null;
      for (let i = 0; i < items.length; i++) {
        const itemInput = items[i];
        // 2026-10-17: Ürün SAHİPLİKLE aranır (eskiden filtresizdi → başka
        // firmanın ürünü faturalanabiliyor, stok hareketi onun adına yazılıyordu).
        const product = draft.products.find(p => p.id === itemInput.productId && isOwnedBy(p, tenantId));
        if (!product) {
          throw new Error(`Ürün bulunamadı: ID ${itemInput.productId}`);
        }

        const enteredQuantity = isRetail ? Number(itemInput.quantity) : Number(itemInput.quantity) || 1;
        if (enteredQuantity <= 0 || (isRetail && !validQuantity(enteredQuantity, product.unit, true))) {
          throw new Error(`Geçersiz miktar: ${product.name}`);
        }
        const quantity = isRetail ? roundStockQuantity(enteredQuantity) : enteredQuantity;

        // 2026-10-12: Varyant stok kontrolü. Varyantlı üründe satır MUTLAKA bir
        // varyanta bağlı olmalı; yoksa hangi varyanttan düşüleceği belirsizdir
        // ve ürün toplamından sessizce düşmek varyant stoklarını bozar.
        // Varyantsız üründe mevcut davranış AYNEN korunur.
        let variant: import('../db/schema').ProductVariant | undefined;
        const variantId = typeof itemInput.variantId === 'string' && itemInput.variantId.trim()
          ? itemInput.variantId.trim()
          : undefined;
        if (Array.isArray(product.variants) && product.variants.length > 0) {
          if (!variantId) {
            throw new Error(`Varyant seçimi zorunlu: ${product.name} için bir varyant seçin.`);
          }
          variant = product.variants.find(v => v.id === variantId && v.active !== false);
          if (!variant) {
            throw new Error(`Varyant bulunamadı: ${product.name}`);
          }
        }

        // 2026-12-16: Seri/lot doğrulaması (yalnız takipli ürünlerde; takipsizde no-op).
        let lineSerialLot: ReturnType<typeof cleanSerialLotFields> = {};
        if (product.trackSerial || product.trackLot) {
          const available = serialLedger && product.trackSerial ? availableSerialNumbers(serialLedger, product.id, variant?.id) : [];
          const check = validateSerialLotLine(product, { ...itemInput, quantity: isRetail ? roundStockQuantity(quantity) : quantity },
            available, isPurchase ? 'IN' : 'OUT');
          if (!check.ok) throw new Error(check.issues[0].message);
          lineSerialLot = check.normalized;
        } else if (itemInput.lotNo || itemInput.serialNumbers?.length || itemInput.expiryDate || itemInput.productionDate) {
          lineSerialLot = cleanSerialLotFields(itemInput);
        }

        const wh = resolveItemWarehouse(draft.warehouses, warehouseId, product.warehouseId, tenantId);
        let lineNegativeAccepted = false;
        // Check the same warehouse that will receive the stock movement.
        if (!isPurchase) {
          const stock = stockAtWarehouse(draft, tenantId, product, wh.id, variant?.id);
          const available = isRetail ? roundStockQuantity(stock) : stock;
          const label = variant ? `${product.name} (${variant.name})` : product.name;
          if (available < quantity) {
            // 2026-12-30: EKSİDEN SATIŞ — ürün kartı tiki veya tek seferlik kullanıcı kabulü.
            if (product.allowNegativeStockSale === true || acceptNegativeStock === true) {
              negativeStockAccepted = true;
              lineNegativeAccepted = true;
            } else {
              throw Object.assign(new Error(`Yetersiz stok! Ürün: ${label} (Mevcut: ${available} ${product.unit}, İstenen: ${quantity}) Eksiden satış yapmak için uyarıyı kabul edin veya ürün kartında "Eksiden satışa izin ver" tikini işaretleyin.`), { statusCode: 409, code: 'INSUFFICIENT_STOCK' });
            }
          }
        }

        const defaultPrice = isPurchase ? product.purchasePrice : product.salePrice;
        const unitPrice = isRetail
          ? (itemInput.unitPrice === undefined ? defaultPrice : parseRetailUnitPrice(itemInput.unitPrice))
          : (itemInput.unitPrice === undefined || itemInput.unitPrice === null || itemInput.unitPrice === '' ? defaultPrice : Number(itemInput.unitPrice));
        if(!Number.isFinite(unitPrice) || unitPrice<0)throw new Error('Birim fiyat geçersiz.');
        if (isRetail && !validRetailUnitPrice(unitPrice, quantity)) {
          throw new Error(`Geçersiz birim fiyat: ${product.name}`);
        }
        const discount1 = Number(itemInput.discount1) || 0;
        const discount2 = Number(itemInput.discount2) || 0;
        // 2026-12-23 (D3): 3-5. kademe iskonto (opsiyonel; boşsa eski davranış).
        const discount3 = Number(itemInput.discount3) || 0;
        const discount4 = Number(itemInput.discount4) || 0;
        const discount5 = Number(itemInput.discount5) || 0;
        const lineExemptionCode = itemInput.exemptionReasonCode ?? exemptionCode;
        const lineWithholdingCode = itemInput.withholdingCode ?? withholdingCode;
        // D3: cari kartı çalışma koşulları — satırda açık kod/oran yoksa devreye girer.
        const customer = (draft.customers || []).find(c => c.id === customerId && isOwnedBy(c, tenantId));
        const customerWithholdingPct = Number(customer?.withholdingRate) || 0;
        const lineWithholdingRate = lineWithholdingCode
          ? (findWithholding(lineWithholdingCode)?.Orani ?? 0) / 100
          : (customerWithholdingPct > 0 && allowsWithholding(normalizedInvoiceCategory) ? Math.min(100, customerWithholdingPct) / 100 : 0);
        const vatRate = lineExemptionCode ? 0 : Number(itemInput.vatRate ?? product.vatRate);
        const vatIncluded = Boolean(itemInput.vatIncluded);
        // D3: ÖTV ürün kartından (varsa); cari muafiyeti KDV'yi 0'lar.
        const otvRate = Number(itemInput.otvRate ?? product.otvRate) || 0;
        const vatExempt = vatIncluded === false && Boolean(customer?.vatExempt) && !lineWithholdingCode && !allowsWithholding(normalizedInvoiceCategory);

        // 2026-12-23 (D3): kademeli 5 iskonto + ÖTV + tevkifat/muafiyet TEK fonksiyonda.
        const lineMath = calculateInvoiceLine({
          quantity, unitPrice,
          discount1, discount2, discount3, discount4, discount5,
          vatRate, vatIncluded, otvRate, withholdingRate: lineWithholdingRate, vatExempt,
        });
        const discAmount = lineMath.discountAmount;
        const lineNet = lineMath.lineTotal;
        const lineVatAmt = lineMath.vatAmount;
        const lineGross = lineMath.lineGrandTotal;
        const lineWithholding = lineMath.withholdingAmount;

        subTotal += lineNet;
        totalDiscount += discAmount;
        totalVat += lineVatAmt;
        totalWithholding += lineWithholding;
        grandTotal += lineGross;

        const invItem: InvoiceItem = {
          id: `item-${Date.now()}-${i}`,
          invoiceId,
          productId: product.id,
          // 2026-10-12: Varyant izi (tutar hesabı değişmez).
          variantId: variant?.id,
          variantName: variant?.name,
          productCode: product.code,
          productName: variant ? `${product.name} (${variant.name})` : product.name,
          barcode: variant?.barcode || product.barcode,
          quantity,
          unit: product.unit,
          unitPrice,
          discount1,
          discount2,
          ...(discount3 ? { discount3 } : {}),
          ...(discount4 ? { discount4 } : {}),
          ...(discount5 ? { discount5 } : {}),
          discountAmount: Math.round(discAmount * 100) / 100,
          vatRate,
          vatAmount: lineVatAmt,
          ...(vatExempt ? { vatExempt: true } : {}),
          ...(lineMath.otvAmount > 0 ? { otvRate, otvAmount: lineMath.otvAmount } : {}),
          vatIncluded,
          withholdingCode: lineWithholdingCode || undefined,
          withholdingRate: lineWithholdingRate || undefined,
          withholdingAmount: lineWithholding || undefined,
          exemptionReasonCode: lineExemptionCode || undefined,
          // 2026-10-12: Satırın hangi fiyat listesiyle fiyatlandığının İZİ.
          // Tutar hesabı `unitPrice` üzerinden yapılır; bu alan yalnızca
          // sonradan "hangi listeyle fiyatlandı" sorusunu yanıtlar.
          // Geçersiz/boş değer diske yazılmaz (undefined kalır).
          priceOrigin: itemInput.priceOrigin && priceBases.some(p=>p[0]===itemInput.priceOrigin.basis) && Number.isFinite(itemInput.priceOrigin.amount) && itemInput.priceOrigin.amount>=0 && priceCurrencies.includes(itemInput.priceOrigin.currency) ? {basis:itemInput.priceOrigin.basis,amount:itemInput.priceOrigin.amount,currency:itemInput.priceOrigin.currency,definitionId:typeof itemInput.priceOrigin.definitionId==='string'?itemInput.priceOrigin.definitionId:undefined} : undefined,
          priceListId: typeof itemInput.priceListId === 'string' && itemInput.priceListId.trim()
            ? itemInput.priceListId.trim()
            : undefined,
          ...(lineSerialLot.lotNo ? { lotNo: lineSerialLot.lotNo } : {}),
          ...(lineSerialLot.serialNumbers?.length ? { serialNumbers: lineSerialLot.serialNumbers } : {}),
          ...(lineSerialLot.expiryDate ? { expiryDate: lineSerialLot.expiryDate } : {}),
          ...(lineSerialLot.productionDate ? { productionDate: lineSerialLot.productionDate } : {}),
          lineTotal: lineNet,
          lineGrandTotal: lineGross,
        };
        processedItems.push(invItem);

        // 4. Create Stock Movement (Double-entry inventory tracking)
        // 2026-10-17: Hedef depo SUNUCU kararıyla ve sahiplik doğrulamasıyla
        // belirlenir (bkz. resolveItemWarehouse). `'wh-1'` fallback'i KALDIRILDI.
        // Faturanın depo alanı için ilk çözümlenen depo kullanılır (kalemler
        // farklı depolara yazılabiliyorsa fatura başlığı ilkini taşır).
        if (!invoiceWarehouse) invoiceWarehouse = wh;
        preserveOpeningStock(draft, tenantId, product, actingUserId, product.warehouseId || wh.id);

        const stockMovement: StockMovement = {
          id: `sm-${Date.now()}-${i}`,
          // 2026-10-17: `tenantId` + doğrulanmış depo kimliği/adı yazılır.
          ...stockMovementOwnedFields(tenantId, wh),
          productId: product.id,
          // 2026-10-12: Varyant izi — recalculateBalances varyant stoğunu
          // bu alandan hesaplar.
          variantId: variant?.id,
          variantName: variant?.name,
          productCode: product.code,
          productName: product.name,
          documentNo: invoiceNo,
          documentType: 'INVOICE',
          movementType: isPurchase ? 'PURCHASE' : 'SALE',
          quantity,
          direction: isPurchase ? 'IN' : 'OUT',
          unitPrice,
          currency,
          totalAmount: lineGross,
          date: invoiceDate,
          ...(lineSerialLot.lotNo ? { lotNo: lineSerialLot.lotNo } : {}),
          ...(lineSerialLot.serialNumbers?.length ? { serialNumbers: lineSerialLot.serialNumbers } : {}),
          ...(lineSerialLot.expiryDate ? { expiryDate: lineSerialLot.expiryDate } : {}),
          ...(lineNegativeAccepted ? { negativeStockAccepted: true } : {}),
          notes: `${invoiceNo} nolu ${isPurchase ? 'Alış' : 'Satış'} Faturası`,
          userId: actingUserId,
          createdAt: new Date().toISOString(),
        };
        draft.stockMovements.push(stockMovement);
      }

      const taxError = validateInvoiceTaxes(normalizedInvoiceCategory, processedItems);
      if (taxError) throw new Error(taxError);
      const withholdingCodes = new Set(processedItems.flatMap(item => item.withholdingCode ? [item.withholdingCode] : []));
      const exemptionCodes = new Set(processedItems.flatMap(item => item.exemptionReasonCode ? [item.exemptionReasonCode] : []));
      const singleWithholdingCode = withholdingCodes.size === 1 ? [...withholdingCodes][0] : undefined;
      grandTotal = Math.round(grandTotal * 100) / 100;
      subTotal = Math.round(subTotal * 100) / 100;
      totalDiscount = Math.round(totalDiscount * 100) / 100;
      totalVat = Math.round(totalVat * 100) / 100;
      totalWithholding = Math.round(totalWithholding * 100) / 100;
      const payableVat = Math.round((totalVat - totalWithholding) * 100) / 100;

      // ── 2026-12-17: ONAY KAPISI (kural tabanlı) ──────────────────────────
      // KURAL YOKSA hiçbir şey istemez (eski davranış birebir). Kural varsa ve
      // bu fatura için APPROVED onay talebi yoksa 409 APPROVAL_REQUIRED.
      // Çağıran onaylı talebin kimliğini `approvalRequestId` ile verir.
      assertDocumentApproved(draft, tenantId, 'INVOICE', Math.round(grandTotal * 100) / 100,
        { approvalRequestId: typeof approvalRequestId === 'string' ? approvalRequestId : undefined, entityId: invoiceId, documentNo: invoiceNo });

      if (isRetail && tenderedAmount !== undefined
        && (typeof tenderedAmount !== 'number' || !Number.isFinite(tenderedAmount) || tenderedAmount < 0
          || Math.round(tenderedAmount * 100) < Math.round(grandTotal * 100))) {
        throw new Error('Alınan nakit satış tutarından az.');
      }
      const pPaidAmount = isRetail
        ? (method === 'OPEN_ACCOUNT' ? 0 : Math.max(0, Math.round(grandTotal * 100) / 100))
        : Number(paidAmount) || (method === 'CASH' || method === 'CREDIT_CARD' ? grandTotal : 0);
      const isFullyPaid = pPaidAmount >= grandTotal;
      const isPartial = pPaidAmount > 0 && pPaidAmount < grandTotal;
      const paymentStatus = isFullyPaid ? 'PAID' : (isPartial ? 'PARTIAL' : 'UNPAID');

      // ── SIFIR TUTAR KAPISI (2026-10-20) ─────────────────────────────────
      // Bu rota `DocumentConversionService`'i KULLANMIYOR (kendi transaction'ı
      // var), o yüzden kapı burada da çağrılır. Kural TEK kaynakta
      // (`services/zeroPriceGate.ts`); burada yalnız çağrılır. Kalemler
      // fiyatlarıyla birlikte geçirilir ki mesaj hangi satırın 0 olduğunu
      // söylesin. Satış yönü dışındaki türler kapıdan zaten muaftır.
      sifirUyarilari = assertZeroTotalAllowed(
        invoiceType,
        Math.round(grandTotal * 100) / 100,
        processedItems.map(it => ({
          productCode: it.productCode,
          productName: it.productName,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          productSalePrice: Number(
            (draft.products || []).find(p => p.id === it.productId)?.salePrice
          ),
        })),
        zeroTotalReason,
        // 2026-10-21: Bedelsiz satış YETKİ ister. Aktör SUNUCUDAN gelir
        // (`req.user`/`req.userRole`), gövdeden DEĞİL — istemci kendini
        // yönetici ilan edemez.
        { role: req.user?.role, roleSlugs: [req.userRole].filter(Boolean) as string[] }
      );

      // 5. Create Invoice Record
      const invoice: Invoice = {
        id: invoiceId,
        tenantId,
        companyId: tenantId,
        invoiceNo,
        // 2026-10-12: Seri izi (serisiz faturalarda undefined).
        invoiceSeriesId: series?.id,
        invoiceDesignId: design?.id,
        type: invoiceType,
        status: 'ACTIVE',
        customerId: customer.id,
        customerCode: customer.code,
        customerTitle: customer.title,
        date: invoiceDate,
        maturityDate: invMaturity,
        subTotal,
        totalDiscount,
        totalVat,
        totalWithholding: totalWithholding > 0 ? totalWithholding : undefined,
        payableVat: totalWithholding > 0 ? payableVat : totalVat,
        grandTotal,
        paidAmount: pPaidAmount,
        paymentStatus,
        paymentType: method || (pPaidAmount > 0 ? 'CASH' : 'OPEN_ACCOUNT'),
        cashRegisterId,
        bankAccountId,
        // 2026-10-17: Depo, kalemlerin doğrulanmış deposundan gelir.
        // Eski hâlde `warehouseId || 'wh-1'` — canlıda VAR OLMAYAN kimlik.
        warehouseId: invoiceWarehouse ? invoiceWarehouse.id : assertOwnedWarehouse(draft.warehouses, warehouseId, tenantId).id,
        fiscalCurrency: invoiceType === 'SALES' && currency !== 'TRY' ? 'TRY' : undefined,
        currency,
        exchangeRate: Number(exchangeRate) || 1,
        invoiceProfile: recipient?.profile || invoiceProfile as any,
        ...normalizeExportFields(customsDeclarationNo, buyerCountryCode),
        invoiceCategory: normalizedInvoiceCategory as any,
        // 2026-12-17: niş belge türü — yalnız bilinen değer yazılır (bilgi amaçlı).
        ...(isInvoiceSubType(invoiceSubType) ? { invoiceSubType: invoiceSubType as Invoice['invoiceSubType'] } : {}),
        withholdingCode: singleWithholdingCode,
        withholdingRate: singleWithholdingCode ? (findWithholding(singleWithholdingCode)?.Orani ?? 0) / 100 : undefined,
        withholdingAmount: totalWithholding > 0 ? totalWithholding : undefined,
        exemptionCode: exemptionCodes.size === 1 ? [...exemptionCodes][0] : undefined,
        recipientTaxNumber: recipient?.identifier || recipientTaxNumber || customer.taxNumber,
        recipientAliasGB: recipient ? recipient.aliasGB : recipientAliasGB || undefined,
        // 2026-10-20: sıfır/negatif toplamlı satışta gerekçe belgeye yazılır.
        zeroTotalReason: grandTotal <= 0 && typeof zeroTotalReason === 'string' && zeroTotalReason.trim()
          ? zeroTotalReason.trim()
          : undefined,
        ...(negativeStockAccepted ? { negativeStockAccepted: true } : {}),
        notes: notes || '',
        items: processedItems,
        eInvoiceStatus: 'DRAFT',
        // 2026-09-16 (`docs/45`): ETTN ATANMAZ. ETTN GİB'in resmî belge
        // kimliğidir; belge entegratöre gitmeden bilinemez. Önceden burada
        // `urn:uuid:<id>-2026` diye tahmin edilebilir bir değer yazılıyordu ve
        // bu değer aşağı akışta gerçek ETTN gibi okunuyordu (kabul/red, iptal,
        // GİB durum sorgusu). Kimlik, belge gerçekten gönderildiğinde
        // `electronicDocumentService.queueInvoice` tarafından atanır
        // (`eInvoiceUUID || crypto.randomUUID()`).
        eInvoiceUUID: undefined,
        userId: actingUserId,
        isDeleted: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      fiscalInvoice(invoice); // Validate the legal projection before any ledger commit.
      draft.invoices.push(invoice);

      // 6. Create Current Transaction (Cari Hareket)
      // Satış -> Borç artar, Alış -> Alacak artar
      const curTx: CurrentTransaction = {
        id: `ctx-${Date.now()}`,
        // 2026-10-17: Cari hareket de SAHİPLİK taşır (eskiden yoktu → kayıt
        // sahipsiz doğuyor ve varsayılan firmada birikiyordu).
        tenantId,
        companyId: tenantId,
        customerId: customer.id,
        customerCode: customer.code,
        customerTitle: customer.title,
        documentNo: invoiceNo,
        documentType: isPurchase ? 'PURCHASE_INVOICE' : 'SALES_INVOICE',
        date: invoiceDate,
        maturityDate: invMaturity,
        debit: isPurchase ? 0 : grandTotal,
        credit: isPurchase ? grandTotal : 0,
        balance: 0, // Recalculated by storage manager
        description: `${invoiceNo} nolu ${isPurchase ? 'Alış' : 'Satış'} Faturası`,
        relatedInvoiceId: invoiceId,
        currency,
        exchangeRate: Number(exchangeRate),
        userId: actingUserId,
        createdAt: new Date().toISOString(),
      };
      draft.currentTransactions.push(curTx);

      // 7. If paid at time of invoice (Peşin / Kredi Kartı / Havale)
      if (pPaidAmount > 0) {
        const accounts = retailPaymentAccounts(draft, tenantId, actingUserId, (isRetail || currency !== 'TRY') ? currency : null);
        if (method === 'CASH' || method === 'RETAIL_POS' || !method) {
          const cashReg = cashRegisterId === undefined
            ? accounts.cashRegisters.find(c => c.isDefault) ?? accounts.cashRegisters[0]
            : accounts.cashRegisters.find(c => c.id === cashRegisterId);
          if (!cashReg) throw new Error('Aktif bir kasa seçin.');
          invoice.cashRegisterId = cashReg.id;
          const cashTx: CashTransaction = {
            id: `cx-${Date.now()}`,
            ...ownedFields(tenantId),
            cashRegisterId: cashReg.id,
            cashRegisterName: cashReg.name,
            documentNo: invoiceNo,
            relatedDocumentId: invoiceId,
            type: isPurchase ? 'PAYMENT' : 'COLLECTION',
            direction: isPurchase ? 'OUT' : 'IN',
            amount: pPaidAmount,
            date: invoiceDate,
            customerId: customer.id,
            customerTitle: customer.title,
            category: isPurchase ? 'Fatura Ödemesi' : 'Fatura Peşin Tahsilatı',
            description: `${invoiceNo} nolu faturanın nakit tahsilatı`,
            userId: actingUserId,
            createdAt: new Date().toISOString(),
          };
          draft.cashTransactions.push(cashTx);
          cashReg.balance += isPurchase ? -pPaidAmount : pPaidAmount;
        } else if (method === 'BANK_TRANSFER' || method === 'CREDIT_CARD') {
          const posAccount = accounts.posAccounts.find(row => row.id === posAccountId);
          if (posAccountId !== undefined && !posAccount) throw new Error('Aktif bir POS hesabı seçin.');
          const targetBankId = posAccount?.bankAccountId ?? bankAccountId;
          const bank = targetBankId === undefined
            ? accounts.bankAccounts.find(b => b.isDefault) ?? accounts.bankAccounts[0]
            : accounts.bankAccounts.find(b => b.id === targetBankId);
          if (!bank) throw new Error('Aktif bir banka hesabı seçin.');
          invoice.bankAccountId = bank.id;
          invoice.posAccountId = posAccount?.id;
          const bnkTx: BankTransaction = {
            id: `bx-${Date.now()}`,
            ...ownedFields(tenantId),
            bankAccountId: bank.id,
            posAccountId: posAccount?.id,
            bankAccountName: bank.accountName,
            documentNo: invoiceNo,
            relatedDocumentId: invoiceId,
            type: isPurchase ? 'HAVALE_EFT_OUT' : (method === 'CREDIT_CARD' ? 'POS_COLLECTION' : 'HAVALE_EFT_IN'),
            direction: isPurchase ? 'OUT' : 'IN',
            amount: pPaidAmount,
            date: invoiceDate,
            customerId: customer.id,
            customerTitle: customer.title,
            description: posAccount ? `${invoiceNo} · ${posAccount.name} POS tahsilatı` : `${invoiceNo} nolu faturanın banka/kart tahsilatı`,
            userId: actingUserId,
            createdAt: new Date().toISOString(),
          };
          draft.bankTransactions.push(bnkTx);
          bank.balance += isPurchase ? -pPaidAmount : pPaidAmount;
        }

        // Add payment balancing entry to Current Transactions
        const paymentCurTx: CurrentTransaction = {
          id: `ctx-${Date.now()}-pay`,
          tenantId,
          companyId: tenantId,
          customerId: customer.id,
          customerCode: customer.code,
          customerTitle: customer.title,
          documentNo: invoiceNo,
          documentType: isPurchase ? 'PAYMENT' : 'COLLECTION',
          date: invoiceDate,
          debit: isPurchase ? pPaidAmount : 0,
          credit: isPurchase ? 0 : pPaidAmount,
          balance: 0,
          description: `${invoiceNo} nolu faturanın tahsilatı/ödemesi`,
          paymentMethod: method,
          relatedInvoiceId: invoiceId,
          userId: actingUserId,
          createdAt: new Date().toISOString(),
        };
        draft.currentTransactions.push(paymentCurTx);
      }

      storage.addAuditLog({
        userId: actingUserId,
        username: req.user?.username || 'system',
        action: 'CREATE',
        module: 'INVOICE',
        documentNo: invoice.invoiceNo,
        ipAddress: req.ip || '127.0.0.1',
        // 2026-10-20: Sıfır tutarlı satışta GEREKÇE ve UYARILAR denetim kaydına
        // girer (bkz. zeroPriceGate.ts). Canlıda SAT-2026-000005 için "bu mal
        // neden bedelsiz çıktı" sorusunun cevabı HİÇBİR YERDE yoktu.
        details: `${invoice.customerTitle} için ${invoice.grandTotal.toLocaleString('tr-TR')} TL tutarında ${invoice.invoiceNo} oluşturuldu.`
          + (invoice.zeroTotalReason ? ` SIFIR TUTAR GEREKÇESİ: ${invoice.zeroTotalReason}` : '')
          + (sifirUyarilari.length ? ` · UYARI (0 fiyatlı satır): ${sifirUyarilari.join('; ')}` : ''),
      });
      return invoice;
    });

    res.json({ success: true, invoice: createdInvoice, message: 'Fatura başarıyla kaydedildi ve tüm muhasebe hareketleri işlendi.' });
  } catch (err: any) {
    // Depo kapısı hatası ise HTTP kodu ve `code` alanı korunur (403/400).
    res.status(err?.statusCode || 400).json({ success: false, code: err?.code, message: err.message });
  }
};
invoicesRouter.post('/', createInvoice);

// POST /api/invoices/:id/duplicate - Fatura Klonlama / Çoğaltma
invoicesRouter.post('/:id/duplicate', requirePermission(PERMISSIONS.INVOICES_CREATE), async (req, res) => {
  try {
    const db = storage.getState();
    const source = db.invoices.find(i => i.id === req.params.id && isOwnedBy(i, req.tenantId!));
    if (!source) {
      return res.status(404).json({ success: false, message: 'Klonlanacak fatura bulunamadı.' });
    }

    const isPurchase = source.type === 'PURCHASE';
    const seqType = isPurchase ? 'PURCHASE_INVOICE' : 'SALES_INVOICE';
    let newInvoiceNo = ''; // 2027-01-02: numara transaction içinde üretilir (yarım kalan işlem numara tüketmez)
    const newId = `inv-${Date.now()}`;
    const today = new Date().toISOString().split('T')[0];

    const clonedInvoice: Invoice = {
      ...source,
      tenantId: req.tenantId!,
      id: newId,
      invoiceNo: '', // transaction içinde atanır
      date: today,
      maturityDate: today,
      paidAmount: 0,
      paymentStatus: 'UNPAID',
      status: 'ACTIVE',
      eInvoiceStatus: 'DRAFT',
      // 2026-09-16 (`docs/45`): `{...source}` yayılımı kaynağın GERÇEK ETTN'sini
      // klona taşır. Klon AYRI bir belgedir; aynı ETTN'yi taşıyamaz (iki belge
      // aynı kimlikle iptal/kabul hedeflenirdi). Bu yüzden satır SİLİNMEZ,
      // bilerek `undefined` yazılır.
      eInvoiceUUID: undefined,
      gibStatusCode: undefined,
      gibStatusDescription: undefined,
      notes: `${source.invoiceNo} numaralı faturadan kopyalandı. ${source.notes || ''}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      items: (source.items || []).map((item, idx) => ({
        ...item,
        id: `item-${Date.now()}-${idx}`,
        invoiceId: newId,
      })),
    };

    await storage.runTransaction(draft => {
      assertPeriodOpen(draft, req.tenantId!, today);
      newInvoiceNo = storage.nextSequenceInTransaction(draft, seqType);
      clonedInvoice.invoiceNo = newInvoiceNo;
      draft.invoices.push(clonedInvoice);
    });

    res.json({
      success: true,
      message: `${source.invoiceNo} nolu fatura başarıyla kopyalandı. Yeni Fatura No: ${newInvoiceNo}`,
      invoice: clonedInvoice,
    });
  } catch (err: any) {
    if (err instanceof PeriodLockError) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/invoices/:id/convert-return - İade Faturasına Dönüştürme
invoicesRouter.post('/:id/convert-return', requirePermission(PERMISSIONS.INVOICES_CREATE), async (req, res) => {
  try {
    const db = storage.getState();
    const source = db.invoices.find(i => i.id === req.params.id && isOwnedBy(i, req.tenantId!));
    if (!source) {
      return res.status(404).json({ success: false, message: 'İadeye dönüştürülecek fatura bulunamadı.' });
    }

    const returnType = source.type === 'SALES' ? 'PURCHASE' : 'SALES'; // Satış iadesi depoya giriş (PURCHASE/RETURN), alış iadesi çıkış
    const seqType = returnType === 'PURCHASE' ? 'PURCHASE_INVOICE' : 'SALES_INVOICE';
    let newInvoiceNo = ''; // 2027-01-02: numara transaction içinde üretilir (yarım kalan işlem numara tüketmez)
    const newId = `inv-ret-${Date.now()}`;
    const today = new Date().toISOString().split('T')[0];

    const returnInvoice: Invoice = {
      ...source,
      tenantId: req.tenantId!,
      id: newId,
      invoiceNo: '', // transaction içinde atanır
      type: returnType,
      invoiceCategory: 'IADE',
      date: today,
      maturityDate: today,
      paidAmount: 0,
      paymentStatus: 'UNPAID',
      status: 'ACTIVE',
      eInvoiceStatus: 'DRAFT',
      // 2026-09-16 (`docs/45`): klonlama ile aynı gerekçe — iade faturası AYRI
      // bir belgedir, `{...source}` yayılımından gelen ETTN sızmamalıdır.
      eInvoiceUUID: undefined,
      gibStatusCode: undefined,
      gibStatusDescription: undefined,
      notes: `${source.invoiceNo} nolu faturanın İADESİDİR.`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      items: (source.items || []).map((item, idx) => ({
        ...item,
        id: `item-ret-${Date.now()}-${idx}`,
        invoiceId: newId,
      })),
    };

    await storage.runTransaction(draft => {
      assertPeriodOpen(draft, req.tenantId!, today);
      newInvoiceNo = storage.nextSequenceInTransaction(draft, seqType);
      returnInvoice.invoiceNo = newInvoiceNo;
      draft.invoices.push(returnInvoice);
      // Create reverse current transaction
      const curTx: CurrentTransaction = {
        id: `ctx-${Date.now()}`,
        tenantId: req.tenantId!,
        customerId: returnInvoice.customerId,
        customerCode: returnInvoice.customerCode,
        customerTitle: returnInvoice.customerTitle,
        documentNo: newInvoiceNo,
        documentType: returnType === 'PURCHASE' ? 'PURCHASE_INVOICE' : 'SALES_INVOICE',
        date: today,
        debit: returnType === 'PURCHASE' ? 0 : returnInvoice.grandTotal,
        credit: returnType === 'PURCHASE' ? returnInvoice.grandTotal : 0,
        balance: 0,
        description: `${source.invoiceNo} nolu faturanın İade Faturası (${newInvoiceNo})`,
        relatedInvoiceId: newId,
        userId: req.user!.id,
        createdAt: new Date().toISOString(),
      };
      draft.currentTransactions.push(curTx);
    });

    res.json({
      success: true,
      message: `${source.invoiceNo} için ${newInvoiceNo} nolu İade Faturası başarıyla oluşturuldu.`,
      invoice: returnInvoice,
    });
  } catch (err: any) {
    if (err instanceof PeriodLockError) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    res.status(500).json({ success: false, message: err.message });
  }
});

// Cancel / Soft Delete Invoice (Atomic reversal of all movements)
invoicesRouter.delete('/:id', requirePermission(PERMISSIONS.INVOICES_DELETE), async (req, res) => {
  const id = String(req.params.id);
  const tenantId = req.tenantId!;
  const user = req.user!;
  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
    ? req.body.reason.trim()
    : 'Kullanıcı talebi ile iptal';

  try {
    // Bu eski rota daha önce tenant sınırı olmadan yerel silme yapıyor ve
    // gönderilmiş e-Belgelerde entegratöre hiç uğramıyordu. Gerçekten
    // gönderilmiş belgelerde merkezi, fail-closed iptal akışını kullan.
    const current = storage.getState().invoices.find(i =>
      i.id === id && isOwnedBy(i, tenantId)
    );
    // 2026-10-19 GÜVENLİK (IDOR tutarlılığı): Yabancı/olmayan kimlik 404 döner.
    // Önce 400 dönüyordu. Sızıntı YOKTU (var olmayan kimlik de aynı 400'ü
    // veriyordu), ama kod tabanının geri kalanı (ör. `v1/products` DELETE)
    // 404 kullanıyor; 400 "gövde hatalı" demektir ve istemciye yanlış sinyal
    // verir. Mevcut sözleşmeyi bozmamak için yalnız kimlik bulunamadığında
    // 404'e geçilir; diğer iş kuralı hataları 400 kalır.
    if (!current) {
      return res.status(404).json({ success: false, message: 'Fatura bulunamadı.' });
    }
    if (current.isDeleted || current.status === 'CANCELLED') throw new Error('Fatura zaten iptal edilmiş.');
    if (hasIncomingSplitCashPayment(storage.getState(), current.id, tenantId)) throw new Error('İki kasa ödemesi olan fatura doğrudan iptal edilemez. Ödeme kayıtlarıyla birlikte muhasebede düzeltme yapılmalıdır.');

    const hasOutgoingEDoc = Boolean(
      current.eInvoiceUUID &&
      ['SENT', 'ACCEPTED', 'DELIVERED'].includes(current.eInvoiceStatus || '')
    );
    if (hasOutgoingEDoc) {
      const invoice = await DocumentConversionService.cancelInvoice(
        id,
        tenantId,
        reason,
        user.id,
        user.fullName || user.username
      );
      return res.json({
        success: true,
        message: 'Gönderilmiş e-Belge önce entegratörde doğrulanarak, ardından yerelde iptal edildi.',
        invoice,
      });
    }

    await storage.runTransactionForTenant(tenantId, draft => {
      const invoice = draft.invoices.find(i => i.id === id && isOwnedBy(i, tenantId));
      if (!invoice) throw new Error('Fatura bulunamadı.');
      if (invoice.isDeleted || invoice.status === 'CANCELLED') throw new Error('Fatura zaten iptal edilmiş.');
      if (hasIncomingSplitCashPayment(draft, invoice.id, tenantId)) throw new Error('İki kasa ödemesi olan fatura doğrudan iptal edilemez.');
      if (['QUEUED', 'SENDING', 'WAITING', 'SENT', 'ACCEPTED', 'DELIVERED'].includes(invoice.eInvoiceStatus || '')) {
        throw new Error('E-belge gönderim durumu değişti. Faturayı yenileyip iptal durumunu kontrol edin.');
      }

      const uniqueNumber = !draft.invoices.some(row => row.id !== invoice.id && isOwnedBy(row, tenantId) && row.invoiceNo === invoice.invoiceNo);
      const byLegacyNumber = (documentNo?: string) => uniqueNumber && !!invoice.invoiceNo && documentNo === invoice.invoiceNo;
      const removedStock: StockMovement[] = [];
      draft.stockMovements = draft.stockMovements.filter(row => {
        if (row.documentType !== 'INVOICE' || !isOwnedByParent(row, tenantId, draft.warehouses, () => row.warehouseId)
          || !(row.documentId ? row.documentId === invoice.id : byLegacyNumber(row.documentNo))) return true;
        removedStock.push(row);
        return false;
      });
      draft.currentTransactions = draft.currentTransactions.filter(row => {
        if (!isOwnedByParent(row, tenantId, draft.customers, () => row.customerId)) return true;
        if (row.relatedInvoiceId) return row.relatedInvoiceId !== invoice.id;
        return !(byLegacyNumber(row.documentNo) && row.customerId === invoice.customerId &&
          ['SALES_INVOICE', 'PURCHASE_INVOICE'].includes(row.documentType || ''));
      });
      const removedCash = new Set<string>();
      draft.cashTransactions = draft.cashTransactions.filter(row => {
        if (!isOwnedByParent(row, tenantId, draft.cashRegisters, cashRegisterIdOf) ||
          !(row.relatedDocumentId ? row.relatedDocumentId === invoice.id : byLegacyNumber(row.documentNo) &&
            row.customerId === invoice.customerId && row.cashRegisterId === invoice.cashRegisterId)) return true;
        removedCash.add(row.cashRegisterId);
        return false;
      });
      const removedBanks = new Set<string>();
      draft.bankTransactions = draft.bankTransactions.filter(row => {
        if (!isOwnedByParent(row, tenantId, draft.bankAccounts, bankAccountIdOf) ||
          !(row.relatedDocumentId ? row.relatedDocumentId === invoice.id : byLegacyNumber(row.documentNo) &&
            row.customerId === invoice.customerId && row.bankAccountId === invoice.bankAccountId)) return true;
        removedBanks.add(row.bankAccountId);
        return false;
      });

      for (const id of removedCash) {
        const account = draft.cashRegisters.find(row => row.id === id && isOwnedBy(row, tenantId));
        if (account && !draft.cashTransactions.some(row => row.cashRegisterId === id)) account.balance = account.openingBalance ?? 0;
      }
      for (const id of removedBanks) {
        const account = draft.bankAccounts.find(row => row.id === id && isOwnedBy(row, tenantId));
        if (account && !draft.bankTransactions.some(row => row.bankAccountId === id)) account.balance = account.openingBalance ?? 0;
      }
      for (const movement of removedStock) {
        const product = draft.products.find(row => row.id === movement.productId && isOwnedBy(row, tenantId));
        if (!product) continue;
        const remaining = draft.stockMovements.filter(row => row.productId === product.id && isOwnedByParent(row, tenantId, draft.warehouses, () => row.warehouseId));
        if (!remaining.length) product.currentStock = 0;
        const variant = product.variants?.find(row => row.id === movement.variantId);
        if (variant && !remaining.some(row => row.variantId === variant.id)) variant.currentStock = 0;
      }

      invoice.isDeleted = true;
      invoice.status = 'CANCELLED';
      invoice.updatedAt = new Date().toISOString();

      storage.addAuditLog({
        ...ownedFields(tenantId),
        userId: user.id,
        username: user.fullName || user.username,
        action: 'CANCEL',
        module: 'INVOICE',
        documentNo: invoice.invoiceNo,
        ipAddress: req.ip || '127.0.0.1',
        details: `${invoice.invoiceNo} nolu fatura iptal edildi. Sebep: ${reason}`,
      });
    });

    res.json({ success: true, message: 'Fatura iptal edildi ve tüm muhasebe hareketleri geri alındı.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});
