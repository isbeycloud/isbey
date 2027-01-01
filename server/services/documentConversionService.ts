import { storage } from '../db/storage';
import { hasIncomingSplitCashPayment } from './incomingSplitCashPayment';
import {
  Invoice,
  InvoiceItem,
  Quote,
  Order,
  Waybill,
  StockMovement,
  AccountTransaction,
} from '../db/schema';
import { FinancialTransactionService } from './financialTransactionService';
import { ProviderFactory } from './providers/providerFactory';
import { isOwnedBy, assertOwnedWarehouse, stockMovementOwnedFields } from '../security/tenantOwnership';
import { assertZeroTotalAllowed, type ZeroPriceLineInput } from './zeroPriceGate';
import { validateSerialLotLine, cleanSerialLotFields, deriveSerialLotLedger, availableSerialNumbers, lotBalanceMap } from './serialLotService';
// 2026-12-23 (D3): 5 kademe iskonto + ÖTV + tevkifat/muafiyet hesabı (paylaşılan saf fonksiyon).
import { calculateInvoiceLine } from '../../src/utils/invoiceLineMath';
import { allowsWithholding, findWithholding, normalizeInvoiceCategory, validateInvoiceTaxes } from '../../src/utils/invoiceTaxes';
import { assertPeriodOpen } from './periodLock';
import { preserveOpeningStock, stockAtWarehouse } from './warehouseStock';
import { assertDocumentApproved } from './approvalFlow';
import { allocateInvoiceNumber, resolveInvoiceChoices } from './invoicePreferences';
import { fulfillOrder, isWaybillInvoiced } from './orderFulfillmentService';
import { randomUUID } from 'node:crypto';

export interface CreateInvoiceParams {
  tenantId: string;
  type: 'SALES' | 'PURCHASE' | 'RETAIL_POS' | 'PROFORMA';
  customerId: string;
  date?: string;
  maturityDate?: string;
  items: Array<{
    productId: string;
    variantId?: string;
    variantName?: string;
    sourceOrderLine?: number;
    priceListId?: string;
    quantity: number;
    unitPrice: number;
    vatRate?: number;
    discount1?: number;
    discount2?: number;
    withholdingCode?: string;
    withholdingRate?: number; // e.g. 5 for 5/10
    exemptionReasonCode?: string;
    /** 2026-12-30: Satır ÖTV oranı % (belgeden aktarımda); motor KDV matrahına ekler. */
    otvRate?: number;
    /** 2026-12-16: SERİ / LOT (lot takipli üründe lotNo, seri takipli üründe serialNumbers). */
    lotNo?: string;
    serialNumbers?: string[];
    expiryDate?: string;
    productionDate?: string;
  }>;
  paidAmount?: number;
  paymentType?: 'CASH' | 'CREDIT_CARD' | 'BANK_TRANSFER' | 'OPEN_ACCOUNT';
  cashRegisterId?: string;
  bankAccountId?: string;
  warehouseId?: string;
  notes?: string;
  sourceQuoteId?: string;
  sourceOrderId?: string;
  sourceWaybillId?: string;
  userId: string;
  username?: string;
  invoiceProfile?: Invoice['invoiceProfile'];
  /** 2026-12-31 (K1): İhracat gümrük beyannamesi no + alıcı ülke kodu (ISO 2). */
  customsDeclarationNo?: string;
  buyerCountryCode?: string;
  /** 2026-12-29: GİB fatura tipi (InvoiceTypeCode). Verilmezse satışta SATIS. */
  invoiceCategory?: Invoice['invoiceCategory'];
  /** 2026-12-17: niş belge türü (bilgi amaçlı; hesabı DEĞİŞTİRMEZ). */
  invoiceSubType?: Invoice['invoiceSubType'];
  /** 2026-12-17: onay akışı — kural eşleşiyorsa bu talep numarasının APPROVED olması gerekir. */
  approvalRequestId?: string;
  recipientTaxNumber?: string;
  recipientAliasGB?: string;
  invoiceSeriesId?: string | null;
  invoiceDesignId?: string | null;
  applyUserInvoicePreferences?: boolean;
  /**
   * 2026-10-20: Sıfır tutarlı SATIŞ faturasının GEREKÇESİ. Toplam > 0 ise
   * yok sayılır. Boşsa/yetersizse `zeroPriceGate` faturasız 400 döndürür.
   */
  zeroTotalReason?: string;
  /** 2026-12-30: Yetersiz stok uyarısını kullanıcı kabul ettiyse true (tek belge). */
  acceptNegativeStock?: boolean;
  /**
   * 2026-10-21: Bedelsiz satışın YETKİSİ. Çağıran route bunu `req.user` ve
   * `req.userRole`'den doldurur — istemci gövdesinden ASLA. Boş bırakılırsa
   * kapı "yetkisiz" sayar (fail-closed): sıfır tutarlı satış yazılmaz.
   */
  actorRole?: string;
  actorRoleSlugs?: string[];
  /**
   * 2026-12-06 — AKTARIM İZİ. Yalnız içe aktarma yolundan verilir; elle
   * kesilen faturada boş kalır. Mali hesaplamayı ETKİLEMEZ.
   */
  importSourceUuid?: string;
  importSourceDocumentNo?: string;
  importJobId?: string;
}

export class DocumentConversionService {
  /**
   * 1. MERKEZİ FATURA OLUŞTURMA MOTORU
   * Fatura + Otomatik Stok Hareketi + Cari Hareket + (Varsa) Tahsilat/Ödeme
   */
  static async createInvoice(params: CreateInvoiceParams): Promise<Invoice> {
    // 2026-10-06 — KALICILIK DÜZELTMESİ (bkz. documentConversionPersistenceTest).
    //
    // Gövde veriyi `storage.getState()` ile okur. Transaction DIŞINDA bu çağrı
    // `this.db`'nin CANLI referansını döndürür; `storage.getNextSequence()`
    // içeride `update()` çağırır, `update()` derin klon üretip `this.db`'yi YENİ
    // nesneyle değiştirir. O andan sonra metot başındaki referans BAYATLAR ve
    // tüm yazımlar (fatura, stok hareketi, cari hareket) sessizce kaybolur —
    // üstelik metot `newInvoice` döndürdüğü için API "başarılı" der.
    //
    // Çözüm: okuma+yazmayı TEK transaction draft'ı üzerinde yürütmek. Transaction
    // içindeyken `getState()` zaten draft'ı döndürür ve `update()` erken çıkar;
    // bayatlama oluşmaz.
    return storage.runTransaction(() => DocumentConversionService.createInvoiceCore(params));
  }

  private static async createInvoiceCore(params: CreateInvoiceParams): Promise<Invoice> {
    const {
      tenantId,
      type = 'SALES',
      customerId,
      date,
      maturityDate,
      items = [],
      paidAmount = 0,
      paymentType = 'OPEN_ACCOUNT',
      cashRegisterId,
      bankAccountId,
      warehouseId,
      notes,
      sourceQuoteId,
      sourceOrderId,
      sourceWaybillId,
      userId,
      username = 'Sistem',
    } = params;

    if (!items || items.length === 0) {
      throw new Error('Faturada en az bir ürün/hizmet satırı bulunmalıdır.');
    }

    // 2026-12-29: GİB tipi kanonikleştirilir; açıkça verilen bilinmeyen tip
    // sessizce SATIS'a düşürülmez (legacy kapısıyla aynı fail-closed kural).
    const rawInvoiceCategory = typeof params.invoiceCategory === 'string' && params.invoiceCategory.trim() !== ''
      ? params.invoiceCategory.trim() : undefined;
    const invoiceCategory = (normalizeInvoiceCategory(rawInvoiceCategory) || (type === 'SALES' ? 'SATIS' : undefined)) as Invoice['invoiceCategory'] | undefined;
    if (rawInvoiceCategory && invoiceCategory && !['SATIS', 'IADE', 'TEVKIFAT', 'TEVKIFATIADE', 'ISTISNA', 'OZELMATRAH', 'IHRACKAYITLI', 'KONAKLAMA', 'SGK'].includes(invoiceCategory)) {
      throw new Error(`Geçersiz GİB fatura tipi: ${rawInvoiceCategory}.`);
    }

    const db = storage.getState();
    const customer = (db.customers || []).find(c => c.id === customerId && isOwnedBy(c, tenantId));
    if (!customer) throw new Error('Cari hesap bulunamadı.');

    // 2026-10-17 GÜVENLİK: Eski hâl `warehouseId || db.warehouses[0]?.id || 'wh-default'`
    // idi — istekteki depo sahiplik kontrolünden geçmiyordu (yabancı depoya stok
    // hareketi yazma), `db.warehouses[0]` başka firmanın deposu olabilirdi ve
    // `'wh-default'` canlıda VAR OLMAYAN bir kimlikti. Stok hareketi YAZILACAKSA
    // hedef depo artık ZORUNLU (kaynak irsaliyeden gelen faturada stok zaten
    // düşülmüşse depo kapısı aranmaz — `sourceWaybillId` durumu).
    // Kayıt DB'de olmayan bir depo kimliği taşıyorsa sessizce başka depoya
    // düşülmez → açık hata (canlıdaki gerçek durum).
    const willCreateStockMovements = !sourceWaybillId;
    const requestedWhId = typeof warehouseId === 'string' && warehouseId.trim() !== '' ? warehouseId.trim() : undefined;
    const ownedWhs = (db.warehouses || []).filter(w => isOwnedBy(w, tenantId));
    const resolvedWhId = requestedWhId ?? (ownedWhs.length === 1 ? ownedWhs[0].id : undefined);
    const wh = willCreateStockMovements ? assertOwnedWarehouse(db.warehouses, resolvedWhId, tenantId) : undefined;
    const whId = wh ? wh.id : resolvedWhId || '';

    const now = new Date().toISOString();
    const invoiceDate = date || now.slice(0, 10);
    // 2026-12-17: DÖNEM KİLİDİ — kilitli aya fatura yazılamaz (409 PERIOD_LOCKED).
    // İrsaliyeden dönüşen fatura da belge tarihiyle aynı kurala tabidir.
    assertPeriodOpen(db, tenantId, invoiceDate);
    const invoiceId = `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const usePreferences = params.applyUserInvoicePreferences && (type === 'SALES' || type === 'PURCHASE');
    const { series, design } = resolveInvoiceChoices(db, tenantId, type === 'PURCHASE' ? 'PURCHASE' : 'SALES', params, usePreferences ? userId : undefined);
    const invoiceNo = allocateInvoiceNumber(db, tenantId, series, () =>
      storage.nextSequenceInTransaction(db, type === 'PURCHASE' ? 'PURCHASE_INVOICE' : 'SALES_INVOICE'));

    let subTotal = 0;
    let totalDiscount = 0;
    let totalVat = 0;
    let totalOtv = 0;
    let totalWithholding = 0;

    const formattedItems: InvoiceItem[] = [];
    const stockMovementsToCreate: StockMovement[] = [];
    // Sıfır-tutar kapısının girdisi (bkz. services/zeroPriceGate.ts). Ürünün
    // KENDİ satış fiyatı da taşınır: "fiyatı var ama satıra 0 girilmiş" satırı
    // toplam 0 olmasa bile görünür kılabilmek için.
    const kapiSatirlari: ZeroPriceLineInput[] = [];
    let negativeStockAccepted = false;

    // 2026-12-16: SERİ / LOT — ürün `trackSerial`/`trackLot` ise satır zorunlu
    // alanları doğrulanır (stoktaki seri listesi OUT yönünde kontrol için).
    const serialLedger = (db.products || []).some(p => isOwnedBy(p, tenantId) && (p.trackSerial || p.trackLot))
      ? deriveSerialLotLedger(db.stockMovements || [], tenantId) : null;
    const isSalesFlow = type === 'SALES' || type === 'RETAIL_POS';
    const remainingStock = new Map<string, number>();
    const serialLotPerLine: Array<{ lotNo?: string; serialNumbers?: string[]; expiryDate?: string; productionDate?: string }> = [];

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const product = (db.products || []).find(p => p.id === it.productId && isOwnedBy(p, tenantId));
      if (!product) throw new Error(`Ürün bulunamadı (ID: ${it.productId})`);

      const qty = Number(it.quantity) || 1;
      let lineSerialLot: ReturnType<typeof cleanSerialLotFields> = {};
      // 2026-12-17: İrsaliyeden dönüşen faturada stok hareketi irsaliyede
      // yapılmıştır; seri/lot STOK KONTROLÜ orada yapıldı — burada tekrar
      // doğrulamak çıkışta SERIAL_NOT_IN_STOCK hatası verir (seri zaten
      // stoktan düşmüş). Alanlar tempize edilerek taşınır.
      if (sourceWaybillId) {
        lineSerialLot = cleanSerialLotFields(it);
      } else if (product.trackSerial || product.trackLot) {
        const available = serialLedger && product.trackSerial ? availableSerialNumbers(serialLedger, product.id, it.variantId) : [];
        const lots = serialLedger && product.trackLot ? lotBalanceMap(serialLedger, product.id, it.variantId) : undefined;
        const check = validateSerialLotLine(product, { ...it, quantity: qty },
          // SATIŞ = stoktan çıkış (seri stokta olmalı); ALIŞ = giriş (seri yeni olmalı)
          available, isSalesFlow ? 'OUT' : 'IN', lots);
        if (!check.ok) throw new Error(check.issues[0].message);
        lineSerialLot = check.normalized;
      } else if (it.lotNo || it.serialNumbers?.length || it.expiryDate || it.productionDate) {
        lineSerialLot = cleanSerialLotFields(it);
      }
      serialLotPerLine.push(lineSerialLot);
      // 2026-12-30: EKSİDEN SATIŞ KAPISI — seri/lot doğrulamasından SONRA,
      // stok hareketinden ÖNCE. Ürün kartı tiki (allowNegativeStockSale) ya da
      // kullanıcının tek seferlik kabulü (acceptNegativeStock) ister.
      // İkisi de yoksa kodlu 409 ile durur; modal uyarıyı gösterip sorar.
      let lineNegativeAccepted = false;
      if (isSalesFlow && !sourceWaybillId) {
        // Hareketler toplu yazılır. Aynı faturada önceki satırların çıkışını da düş.
        const key = JSON.stringify([product.id, it.variantId]);
        const available = remainingStock.get(key) ?? stockAtWarehouse(db, tenantId, product, whId, it.variantId);
        remainingStock.set(key, available - qty);
        if (available < qty) {
          if (product.allowNegativeStockSale === true || params.acceptNegativeStock === true) {
            negativeStockAccepted = true;
            lineNegativeAccepted = true;
          } else {
            throw Object.assign(new Error(`Yetersiz stok! Ürün: ${product.name} (Mevcut: ${available} ${product.unit || 'Adet'}, İstenen: ${qty}) Eksiden satış yapmak için uyarıyı kabul edin veya ürün kartında "Eksiden satışa izin ver" tikini işaretleyin.`), { statusCode: 409, code: 'INSUFFICIENT_STOCK' });
          }
        }
      }
      const price = Number(it.unitPrice) || 0;
      const vatR = it.vatRate !== undefined ? Number(it.vatRate) : (product.vatRate ?? 20);
      const d1 = Number(it.discount1) || 0;
      const d2 = Number(it.discount2) || 0;
      // 2026-12-23 (D3): 3-5 kademe + ÖTV + cari tevkifat/muafiyet.
      const d3 = Number((it as any).discount3) || 0;
      const d4 = Number((it as any).discount4) || 0;
      const d5 = Number((it as any).discount5) || 0;
      const otvRate = Number((it as any).otvRate ?? product.otvRate) || 0;
      // Tevkifat oranı: satırda `withholdingRate` 0..1 oran (eski motor %10
      // böleniyle uyumlu: 0.5 → 0.05 gibiydi!). Yeni fonksiyon 0..1 bekler;
      // satır oranı `it.withholdingRate` zaten 0..1 (ör. 0.5 = %50).
      // 2026-12-29: Satır istisna kodu korunur; kod varsa etkin KDV %0'dır
      // (legacy invoiceroutes ile aynı kural). Önceden v1 çekirdeği kodu düşürüyordu.
      const lineExemptionCode = typeof it.exemptionReasonCode === 'string' && it.exemptionReasonCode.trim()
        ? it.exemptionReasonCode.trim() : undefined;
      const lineWithholdingCode = typeof it.withholdingCode === 'string' && it.withholdingCode.trim()
        ? it.withholdingCode.trim() : undefined;
      const effectiveVatRate = lineExemptionCode ? 0 : vatR;
      const suppliedWithholdingRate = Math.max(0, Math.min(1, Number(it.withholdingRate) || 0));
      const codeWithholdingRate = lineWithholdingCode ? findWithholding(lineWithholdingCode)?.Orani : undefined;
      const customerWithholdingPct = Number((customer as any)?.withholdingRate) || 0;
      const lineWithholdingRate = lineWithholdingCode
        ? (codeWithholdingRate !== undefined ? codeWithholdingRate / 100 : suppliedWithholdingRate)
        : suppliedWithholdingRate > 0
          ? suppliedWithholdingRate
          : (allowsWithholding(invoiceCategory) && customerWithholdingPct > 0 ? Math.min(100, customerWithholdingPct) / 100 : 0);
      const vatExempt = Boolean(customer?.vatExempt) && !lineWithholdingCode && type !== 'PURCHASE' && lineWithholdingRate === 0 && !allowsWithholding(invoiceCategory);

      const lineMath = calculateInvoiceLine({
        quantity: qty, unitPrice: price,
        discount1: d1, discount2: d2, discount3: d3, discount4: d4, discount5: d5,
        vatRate: effectiveVatRate, vatIncluded: false, otvRate, withholdingRate: lineWithholdingRate, vatExempt,
      });
      const lineDiscTotal = lineMath.discountAmount;
      const lineNet = lineMath.lineTotal;
      const lineVat = lineMath.vatAmount;
      const lineWithholding = lineMath.withholdingAmount;

      subTotal += lineNet;
      totalDiscount += lineDiscTotal;
      totalVat += lineVat;
      // 2026-12-23 (D3): ÖTV toplamı (KDV matrahına dâhil; genel toplama ayrıca eklenir).
      totalOtv += lineMath.otvAmount || 0;
      totalWithholding += lineWithholding;

      const lineGrand = lineMath.lineGrandTotal;

      formattedItems.push({
        id: `item-${Date.now()}-${i}`,
        invoiceId,
        productId: product.id,
        variantId: sourceWaybillId ? it.variantId : undefined,
        variantName: sourceWaybillId ? it.variantName : undefined,
        sourceOrderLine: sourceWaybillId ? it.sourceOrderLine : undefined,
        priceListId: sourceWaybillId ? it.priceListId : undefined,
        productCode: product.code,
        productName: product.name,
        barcode: product.barcode,
        quantity: qty,
        unit: product.unit || 'Adet',
        unitPrice: price,
        discount1: d1,
        discount2: d2,
        ...(d3 ? { discount3: d3 } : {}),
        ...(d4 ? { discount4: d4 } : {}),
        ...(d5 ? { discount5: d5 } : {}),
        discountAmount: lineDiscTotal,
        vatRate: effectiveVatRate,
        vatAmount: lineVat,
        ...(vatExempt ? { vatExempt: true } : {}),
        ...(lineMath.otvAmount > 0 ? { otvRate, otvAmount: lineMath.otvAmount } : {}),
        vatIncluded: false,
        withholdingCode: lineWithholdingCode,
        withholdingRate: lineWithholdingRate || it.withholdingRate,
        withholdingAmount: lineWithholding,
        exemptionReasonCode: lineExemptionCode,
        ...(lineSerialLot.lotNo ? { lotNo: lineSerialLot.lotNo } : {}),
        ...(lineSerialLot.serialNumbers?.length ? { serialNumbers: lineSerialLot.serialNumbers } : {}),
        ...(lineSerialLot.expiryDate ? { expiryDate: lineSerialLot.expiryDate } : {}),
        ...(lineSerialLot.productionDate ? { productionDate: lineSerialLot.productionDate } : {}),
        lineTotal: lineNet,
        lineGrandTotal: lineGrand,
      });
      kapiSatirlari.push({
        productCode: product.code,
        productName: product.name,
        quantity: qty,
        unitPrice: price,
        productSalePrice: Number(product.salePrice),
      });

      // İrsaliyeden aktarılmadıysa fiili stok hareketi oluştur
      if (!sourceWaybillId) {
        // İlk hareketten önce karttaki devreden bakiyeyi depo defterine taşı.
        preserveOpeningStock(db, tenantId, product, userId, product.warehouseId || whId);
        const isSales = type === 'SALES' || type === 'RETAIL_POS';
        const direction = isSales ? 'OUT' : 'IN';
        const movementType = isSales ? 'SALE' : 'PURCHASE';

        stockMovementsToCreate.push({
          id: `sm-${Date.now()}-${i}`,
          // 2026-10-17: tenantId + doğrulanmış depo kimliği/adı tek kaynaktan.
          // `willCreateStockMovements === true` olduğu için `wh` burada TANIMLIDIR.
          ...stockMovementOwnedFields(tenantId, assertOwnedWarehouse(db.warehouses, whId, tenantId)),
          productId: product.id,
          productCode: product.code,
          productName: product.name,
          documentNo: invoiceNo,
          documentType: 'INVOICE',
          documentId: invoiceId,
          movementType,
          quantity: qty,
          direction,
          unitPrice: price,
          totalAmount: lineNet,
          currency: 'TRY',
          date: invoiceDate,
          ...(lineSerialLot.lotNo ? { lotNo: lineSerialLot.lotNo } : {}),
          ...(lineSerialLot.serialNumbers?.length ? { serialNumbers: lineSerialLot.serialNumbers } : {}),
          ...(lineSerialLot.expiryDate ? { expiryDate: lineSerialLot.expiryDate } : {}),
          ...(lineNegativeAccepted ? { negativeStockAccepted: true } : {}),
          userId,
          createdBy: username,
          createdAt: now,
        });

        // Ürün mevcut stok bakiye güncellemesi
        if (isSales) {
          product.currentStock = (product.currentStock || 0) - qty;
        } else {
          product.currentStock = (product.currentStock || 0) + qty;
        }
        product.updatedAt = now;
      }
    }

    // 2026-12-29: Tür/kod doğrulaması legacy yolla aynı ortak kuraldan geçer.
    // Yalnız açık tür verildiyse ya da satırda vergi kodu varsa uygulanır;
    // dahili yolların (irsaliye dönüşümü/aktarım/gelen belge) davranışı değişmez.
    const taxGateActive = Boolean(rawInvoiceCategory) || formattedItems.some(item => item.withholdingCode || item.exemptionReasonCode);
    if (taxGateActive) {
      const taxError = validateInvoiceTaxes(invoiceCategory, formattedItems);
      if (taxError) throw new Error(taxError);
    }
    const withholdingCodeSet = new Set(formattedItems.flatMap(item => item.withholdingCode ? [item.withholdingCode] : []));
    const exemptionCodeSet = new Set(formattedItems.flatMap(item => item.exemptionReasonCode ? [item.exemptionReasonCode] : []));
    const singleWithholdingCode = withholdingCodeSet.size === 1 ? [...withholdingCodeSet][0] : undefined;
    const singleExemptionCode = exemptionCodeSet.size === 1 ? [...exemptionCodeSet][0] : undefined;

    const payableVat = totalVat - totalWithholding;
    // 2026-12-23 (D3): ÖTV genel toplama dâhil (satır toplamıyla tutarlı: net + ÖTV + KDV − tevkifat).
    const grandTotal = subTotal + totalOtv + payableVat;

    // 2026-12-17: ONAY KAPISI (kural tabanlı) — kural yoksa no-op (eski davranış).
    // Kural eşleşiyor ve bu fatura için APPROVED talep yoksa 409 APPROVAL_REQUIRED.
    assertDocumentApproved(db, tenantId, 'INVOICE', Math.round(grandTotal * 100) / 100,
      { ...(params.approvalRequestId ? { approvalRequestId: params.approvalRequestId } : {}), entityId: invoiceId, documentNo: invoiceNo });

    // ── SIFIR TUTAR KAPISI (2026-10-20) ──────────────────────────────────────
    // Sıfır tutarlı satış YASAK DEĞİL (numune/promosyon meşru) ama SESSİZ de
    // değil: gerekçe yoksa burada, hiçbir kayıt yazılmadan durur. Kapı
    // transaction'ın İÇİNDE ve yazmalardan ÖNCE çalışır; düşerse `runTransaction`
    // tüm taslağı atar (yarım fatura/stok hareketi kalmaz).
    const sifirUyarilari = assertZeroTotalAllowed(
      type,
      Math.round(grandTotal * 100) / 100,
      kapiSatirlari,
      params.zeroTotalReason,
      // 2026-10-21: Yetki SUNUCUDAN gelen aktörden okunur; gövdeye güvenilmez.
      { role: params.actorRole, roleSlugs: params.actorRoleSlugs }
    );

    const isSalesInvoice = type === 'SALES' || type === 'RETAIL_POS';
    const isPaid = paidAmount >= grandTotal;
    const paymentStatus = isPaid ? 'PAID' : paidAmount > 0 ? 'PARTIAL' : 'UNPAID';

    const newInvoice: Invoice = {
      id: invoiceId,
      tenantId,
      invoiceNo,
      invoiceSeriesId: series?.id,
      invoiceDesignId: design?.id,
      type,
      status: 'ACTIVE',
      customerId: customer.id,
      customerCode: customer.code,
      customerTitle: customer.title,
      date: invoiceDate,
      maturityDate: maturityDate || invoiceDate,
      subTotal: Math.round(subTotal * 100) / 100,
      totalDiscount: Math.round(totalDiscount * 100) / 100,
      totalVat: Math.round(totalVat * 100) / 100,
      totalWithholding: Math.round(totalWithholding * 100) / 100,
      payableVat: Math.round(payableVat * 100) / 100,
      grandTotal: Math.round(grandTotal * 100) / 100,
      paidAmount: Math.round(paidAmount * 100) / 100,
      paymentStatus,
      paymentType,
      cashRegisterId,
      bankAccountId,
      warehouseId: whId,
      notes,
      items: formattedItems,
      sourceQuoteId,
      sourceOrderId,
      sourceWaybillId,
      currency: 'TRY',
      invoiceProfile: params.invoiceProfile,
      // K1: ihracat alanları yalnız geçerli değerle yazılır (eklemeli alanlar).
      ...(typeof params.customsDeclarationNo === 'string' && params.customsDeclarationNo.trim() ? { customsDeclarationNo: params.customsDeclarationNo.trim() } : {}),
      ...(typeof params.buyerCountryCode === 'string' && /^[A-Za-z]{2}$/.test(params.buyerCountryCode.trim()) ? { buyerCountryCode: params.buyerCountryCode.trim().toUpperCase() } : {}),
      invoiceCategory,
      withholdingCode: singleWithholdingCode,
      withholdingRate: singleWithholdingCode ? (findWithholding(singleWithholdingCode)?.Orani ?? 0) / 100 : undefined,
      withholdingAmount: totalWithholding > 0 ? Math.round(totalWithholding * 100) / 100 : undefined,
      exemptionCode: singleExemptionCode,
      ...(params.invoiceSubType ? { invoiceSubType: params.invoiceSubType } : {}),
      recipientTaxNumber: params.recipientTaxNumber,
      recipientAliasGB: params.recipientAliasGB,
      // 2026-12-06: aktarım izi (mükerrer aktarım kapısı). Mali hesaba girmez.
      importSourceUuid: params.importSourceUuid,
      importSourceDocumentNo: params.importSourceDocumentNo,
      importJobId: params.importJobId,
      // Gerekçe YALNIZ sıfır/negatif toplamlı satışta yazılır; meşru bir
      // gerekçeyle kesilmiş 0 TL belge altı ay sonra "neden" sorusunu yanıtlar.
      zeroTotalReason: !Number.isFinite(grandTotal) || grandTotal <= 0
        ? String(params.zeroTotalReason || '').trim() || undefined
        : undefined,
      ...(negativeStockAccepted ? { negativeStockAccepted: true } : {}),
      userId,
      isDeleted: false,
      createdAt: now,
      updatedAt: now,
    };

    if (!db.invoices) db.invoices = [];
    db.invoices.push(newInvoice);

    // Stok hareketlerini kaydet
    if (!db.stockMovements) db.stockMovements = [];
    db.stockMovements.push(...stockMovementsToCreate);

    // Cari Hareket Oluştur
    const accountTx: AccountTransaction = {
      id: `actx-inv-${Date.now()}`,
      tenantId,
      customerId: customer.id,
      customerCode: customer.code,
      customerTitle: customer.title,
      transactionType: 'INVOICE',
      documentType: type === 'PURCHASE' ? 'PURCHASE_INVOICE' : 'SALES_INVOICE',
      documentId: invoiceId,
      documentNo: invoiceNo,
      date: invoiceDate,
      dueDate: maturityDate || invoiceDate,
      description: `${type === 'PURCHASE' ? 'Alış Faturası' : 'Satış Faturası'}: ${invoiceNo}`,
      debit: isSalesInvoice ? grandTotal : 0,
      credit: isSalesInvoice ? 0 : grandTotal,
      currency: 'TRY',
      relatedInvoiceId: invoiceId,
      createdBy: username,
      createdAt: now,
    };

    if (!db.accountTransactions) db.accountTransactions = [];
    db.accountTransactions.push(accountTx);

    // Cari Bakiye Güncelle
    if (isSalesInvoice) {
      customer.totalDebit = (customer.totalDebit || 0) + grandTotal;
    } else {
      customer.totalCredit = (customer.totalCredit || 0) + grandTotal;
    }
    customer.balance = (customer.totalDebit || 0) - (customer.totalCredit || 0);
    customer.updatedAt = now;

    // Kapalı Fatura veya Peşin Ödeme Varsa Anında Kasa/Banka Tahsilat/Ödeme Kaydı Yap
    if (paidAmount > 0) {
      if (isSalesInvoice) {
        await FinancialTransactionService.createCollection({
          tenantId,
          customerId: customer.id,
          amount: paidAmount,
          currency: 'TRY',
          targetType: bankAccountId ? 'BANK' : 'CASH',
          targetId: bankAccountId || cashRegisterId || (db.cashRegisters && db.cashRegisters[0]?.id) || 'cash-1',
          date: invoiceDate,
          description: `Fatura Peşinat / Tahsilatı (${invoiceNo})`,
          documentNo: `THS-${invoiceNo}`,
          userId,
          username,
        });
      } else {
        await FinancialTransactionService.createPayment({
          tenantId,
          customerId: customer.id,
          amount: paidAmount,
          currency: 'TRY',
          sourceType: bankAccountId ? 'BANK' : 'CASH',
          sourceId: bankAccountId || cashRegisterId || (db.cashRegisters && db.cashRegisters[0]?.id) || 'cash-1',
          date: invoiceDate,
          description: `Alış Faturası Ödemesi (${invoiceNo})`,
          documentNo: `ODM-${invoiceNo}`,
          userId,
          username,
        });
      }
    }

    storage.addAuditLog({
      userId,
      username,
      companyId: tenantId,
      action: 'INVOICE_CREATED',
      module: 'INVOICES',
      documentNo: invoiceNo,
      ipAddress: '127.0.0.1',
      // Sıfır tutarlı satışta GEREKÇE denetim kaydına AYNEN geçer: belge altı
      // ay sonra "bu mal neden bedelsiz çıktı" sorusuna cevap verebilmelidir.
      // (Canlıda SAT-2026-000005 için bu cevap HİÇBİR YERDE yoktu.)
      details: `${customer.title} adına ${grandTotal} TL tutarında ${type} faturası (${invoiceNo}) oluşturuldu.`
        + (newInvoice.zeroTotalReason
          ? ` SIFIR TUTAR GEREKÇESİ: ${newInvoice.zeroTotalReason}`
          : '')
        + (sifirUyarilari.length
          ? ` · UYARI (0 fiyatlı satır): ${sifirUyarilari.join('; ')}`
          : ''),
    });

    // `storage.save()` KALDIRILDI: commit `runTransaction` içinde yapılır.
    return newInvoice;
  }

  /**
   * 2. FATURA İPTALİ VE STOK/CARİ İADESİ (ROLLBACK)
   */
  static async cancelInvoice(invoiceId: string, tenantId: string, reason: string, userId: string, username: string = 'Sistem'): Promise<Invoice> {
    const db = storage.getState();
    const invoice = (db.invoices || []).find(
      inv => inv.id === invoiceId && isOwnedBy(inv, tenantId)
    );
    if (!invoice) throw new Error('Fatura bulunamadı.');
    if (invoice.status === 'CANCELLED') throw new Error('Bu fatura zaten iptal edilmiş.');
    if (hasIncomingSplitCashPayment(db, invoice.id, tenantId)) throw new Error('İki kasa ödemesi olan fatura doğrudan iptal edilemez. Ödeme kayıtlarıyla birlikte muhasebede düzeltme yapılmalıdır.');

    // 0. INTEGRATION GAP ÇÖZÜMÜ: Giden Belge Entegratör İptali (CancelDocument)
    // Fatura daha önce entegratöre iletilmişse (eInvoiceUUID mevcut ve geçerli giden durumu var),
    // önce entegratör üzerinden CancelDocument çağrısı yapılır ve iş-seviyesi doğrulanır.
    // Entegratör çağrısı başarısızsa veya doğrulanmazsa YEREL İPTAL KESİNLİKLE YAPILMAZ (fail-closed).
    const hasOutgoingEDoc = Boolean(
      invoice.eInvoiceUUID &&
      ['SENT', 'ACCEPTED', 'DELIVERED'].includes(invoice.eInvoiceStatus || '')
    );

    const linkedElectronicDocument = (db.electronicDocuments || []).find(
      d => d.internalDocumentId === invoice.id && isOwnedBy(d, tenantId)
    );

    if (hasOutgoingEDoc) {
      // Hızlı Bilişim'in doğrulanmış CancelDocument sözleşmesi yalnız
      // e-Arşiv AppType=3 kapsamındadır. e-Fatura/e-İrsaliye için aynı çağrıyı
      // yapmak, yanlış belge türünde "iptal" denemek anlamına gelir. Bu durumda
      // yerel kayıt da değiştirilmez: doğru GİB/entegratör iptal yöntemi
      // uygulanana kadar işlem fail-closed kalır.
      if (!linkedElectronicDocument || linkedElectronicDocument.documentDirection !== 'OUTGOING') {
        throw new Error('Gönderilmiş e-Belgenin entegratör gönderim kaydı bulunamadı. Entegratör iptali doğrulanmadan yerel iptal yapılamaz.');
      }
      if (linkedElectronicDocument.profile !== 'EARSIVFATURA') {
        throw new Error('Bu gönderilmiş belge için doğrulanmış bir entegratör iptal sözleşmesi bulunmuyor. Yerel kayıt değiştirilmedi; ilgili GİB/entegratör iptal prosedürünü kullanın.');
      }
      const { provider, settings } = ProviderFactory.getProviderForTenant(tenantId);
      const cancelRes = await provider.cancelInvoice(invoice.eInvoiceUUID!, reason, settings);
      if (!cancelRes.success) {
        throw new Error(`Entegratör fatura iptalini reddetti: ${cancelRes.message || 'Bilinmeyen hata'}`);
      }
      if (cancelRes.dogrulandi === false) {
        throw new Error(`Entegratör yanıtında iş-seviyesi başarı doğrulanamadı: ${cancelRes.message || 'Belirsiz durum'}`);
      }
    }

    return storage.runTransaction(draft => {
      const current = draft.invoices.find(row => row.id === invoiceId && isOwnedBy(row, tenantId));
      if (!current) throw new Error('Fatura bulunamadı.');
      if (current.status === 'CANCELLED' || current.isDeleted) throw new Error('Bu fatura zaten iptal edilmiş.');
      DocumentConversionService.applyInvoiceCancellation(draft, current, tenantId, reason, userId, username);
      return current;
    });
  }

  private static applyInvoiceCancellation(db: import('../db/schema').DatabaseState, invoice: Invoice, tenantId: string, reason: string, userId: string, username: string) {
    const now = new Date().toISOString();
    const isSales = invoice.type === 'SALES' || invoice.type === 'RETAIL_POS';
    // 1. Stokları Geri Al (Ters Hareket)
    // FAZ 25.2-D runtime bulgusu (2026-09-11): Gelen e-Fatura aktarımından doğan bazı
    // kayıtlarda satırlar `lines` altında tutuluyor; `invoice.items` undefined kalıyor.
    // Çıplak iterasyon `TypeError: invoice.items is not iterable` ile ucu düşürüyordu.
    // Satır listesi savunmacı okunur (raporlardaki invoiceLines() ile aynı desen).
    const linkedWaybill = db.waybills.some(waybill => waybill.invoiceId === invoice.id && isOwnedBy(waybill, tenantId));
    const cancelLines: any[] = linkedWaybill ? [] : Array.isArray(invoice.items)
      ? invoice.items : Array.isArray((invoice as any).lines) ? (invoice as any).lines : [];
    for (const item of cancelLines) {
      // 2026-10-17 GÜVENLİK: Ürün sahiplikle aranır (eskiden filtresizdi).
      const product = (db.products || []).find(p => p.id === item.productId && isOwnedBy(p, tenantId));
      if (product) {
        // 2026-10-17 GÜVENLİK: İade hareketinin deposu artık ZORUNLU ve
        // sahiplikli. Eski hâl `invoice.warehouseId || 'wh-default'` idi;
        // `'wh-default'` canlıda VAR OLMAYAN bir kimliktir. Faturanın kendi
        // deposu DB'de YOKSA sessizce başka depoya düşülmez → açık hata.
        const requestedRevWhId =
          typeof invoice.warehouseId === 'string' && invoice.warehouseId.trim() !== ''
            ? invoice.warehouseId.trim()
            : undefined;
        const ownedRevWhs = (db.warehouses || []).filter(w => isOwnedBy(w, tenantId));
        const revWh = assertOwnedWarehouse(
          db.warehouses,
          requestedRevWhId ?? (ownedRevWhs.length === 1 ? ownedRevWhs[0].id : undefined),
          tenantId
        );

        if (isSales) {
          product.currentStock = (product.currentStock || 0) + item.quantity;
        } else {
          product.currentStock = Math.max(0, (product.currentStock || 0) - item.quantity);
        }
        product.updatedAt = now;

        const revMove: StockMovement = {
          id: `sm-rev-${Date.now()}-${item.id}`,
          // 2026-10-17: tenantId + doğrulanmış depo alanları tek kaynaktan.
          ...stockMovementOwnedFields(tenantId, revWh),
          productId: product.id,
          variantId: item.variantId,
          variantName: item.variantName,
          productCode: product.code,
          productName: product.name,
          documentNo: `IPT-${invoice.invoiceNo}`,
          documentType: 'INVOICE',
          documentId: invoice.id,
          movementType: isSales ? 'SALE_RETURN' : 'PURCHASE_RETURN',
          quantity: item.quantity,
          direction: isSales ? 'IN' : 'OUT',
          unitPrice: item.unitPrice,
          totalAmount: typeof item.lineTotal === 'number'
            ? item.lineTotal
            : (Number(item.totalAmount) || 0) - (Number(item.vatAmount) || 0),
          currency: 'TRY',
          date: now.slice(0, 10),
          // 2026-12-17: SERİ / LOT — iptal ters hareketi de seri/lot izini taşır;
          // aksi hâlde satılan seri numarası stokta geri görünmez (ledger IN
          // hareketi arar) ve lot bakiyesi yanlış kalır.
          ...(item.lotNo ? { lotNo: item.lotNo } : {}),
          ...(item.serialNumbers?.length ? { serialNumbers: item.serialNumbers } : {}),
          ...(item.expiryDate ? { expiryDate: item.expiryDate } : {}),
          ...((item as { productionDate?: string }).productionDate ? { productionDate: (item as { productionDate?: string }).productionDate } : {}),
          notes: `Fatura İptali: ${invoice.invoiceNo} (Sebep: ${reason})`,
          userId,
          createdBy: username,
          createdAt: now,
        };
        if (!db.stockMovements) db.stockMovements = [];
        db.stockMovements.push(revMove);
      }
    }

    // 2. Cari Hareketi İptal Et / Ters Kayıt
    const customer = (db.customers || []).find(c => c.id === invoice.customerId && isOwnedBy(c, tenantId));
    if (customer) {
      if (isSales) {
        customer.totalDebit = Math.max(0, (customer.totalDebit || 0) - invoice.grandTotal);
      } else {
        customer.totalCredit = Math.max(0, (customer.totalCredit || 0) - invoice.grandTotal);
      }
      customer.balance = (customer.totalDebit || 0) - (customer.totalCredit || 0);
      customer.updatedAt = now;

      // Cari hareketini isCancelled yap
      const actx = (db.accountTransactions || []).find(t => t.relatedInvoiceId === invoice.id);
      if (actx) {
        actx.isCancelled = true;
        actx.cancelReason = reason;
      }
      if (invoice.sourceOrderId || linkedWaybill) {
        db.currentTransactions = db.currentTransactions.filter(row =>
          row.relatedInvoiceId !== invoice.id || row.customerId !== invoice.customerId || !isOwnedBy(row, tenantId));
      }
    }

    // 3. Durumları Kesinleştir
    invoice.status = 'CANCELLED';
    invoice.updatedAt = now;
    if (invoice.eInvoiceStatus) {
      invoice.eInvoiceStatus = 'CANCELLED';
    }

    const edoc = db.electronicDocuments?.find(row => row.internalDocumentId === invoice.id && isOwnedBy(row, tenantId));
    if (edoc) {
      edoc.status = 'CANCELLED';
      edoc.updatedAt = now;
      if (!edoc.timeline) edoc.timeline = [];
      edoc.timeline.push({
        status: 'CANCELLED',
        description: `Fatura ERP üzerinden iptal edildi (Sebep: ${reason}).`,
        timestamp: now,
      });
    }

    storage.addAuditLog({
      userId,
      username,
      companyId: tenantId,
      action: 'INVOICE_CANCELLED',
      module: 'INVOICES',
      documentNo: invoice.invoiceNo,
      ipAddress: '127.0.0.1',
      details: `${invoice.invoiceNo} nolu fatura iptal edildi. Sebep: ${reason}`,
    });

  }

  /**
   * 3. TEKLİFİ SİPARİŞE DÖNÜŞTÜRME
   */
  static async convertQuoteToOrder(
    quoteId: string,
    tenantId: string,
    userId: string,
    username: string = 'Sistem',
    warehouseId?: string,
    deliveryDate?: string,
  ): Promise<Order> {
    // 2026-10-06 — KALICILIK: `getNextSequence` bayatlatmasına karşı transaction.
    return storage.runTransaction(() =>
      DocumentConversionService.convertQuoteToOrderCore(quoteId, tenantId, userId, username, warehouseId, deliveryDate)
    );
  }

  private static async convertQuoteToOrderCore(quoteId: string, tenantId: string, userId: string, username: string, warehouseId?: string, deliveryDate?: string): Promise<Order> {
    const db = storage.getState();
    const quote = (db.quotes || []).find(q => q.id === quoteId && isOwnedBy(q, tenantId));
    if (!quote) throw new Error('Teklif bulunamadı.');
    if (['CONVERTED', 'CANCELLED', 'REJECTED', 'EXPIRED'].includes(quote.status)) throw new Error('Bu teklif siparişe dönüştürülemez.');
    if (!db.customers.some(c => c.id === quote.customerId && !c.deletedAt && isOwnedBy(c, tenantId))) throw new Error('Cari kart bulunamadı.');
    if (!quote.items.length) throw new Error('Teklifte en az bir ürün bulunmalıdır.');

    const now = new Date().toISOString();
    const type = quote.type === 'PURCHASE_QUOTE' ? 'PURCHASE_ORDER' : 'SALES_ORDER';
    const orderNo = storage.nextSequenceInTransaction(db, type);
    const orderId = 'ord-' + randomUUID();

    // 2026-10-17 GÜVENLİK: Eski hâl koşulsuz `warehouseId: 'wh-default'` yazıyordu
    // (canlıda VAR OLMAYAN kimlik). Sipariş stok hareketi doğurmaz ama bu kimlik
    // sipariş→irsaliye dönüşümünde stok düşümünün deposu olur; sessizce başka
    // depoya düşmemek için sipariş de doğrulanmış depo taşır.
    const ownedOrderWhs = (db.warehouses || []).filter(w => isOwnedBy(w, tenantId));
    const orderWh = assertOwnedWarehouse(
      db.warehouses,
      (typeof warehouseId === 'string' && warehouseId.trim() !== '' ? warehouseId.trim() : undefined) ??
        (ownedOrderWhs.length === 1 ? ownedOrderWhs[0].id : undefined),
      tenantId
    );

    const newOrder: Order = {
      id: orderId,
      tenantId,
      orderNo,
      type,
      customerId: quote.customerId,
      customerCode: quote.customerCode,
      customerTitle: quote.customerTitle,
      date: now.slice(0, 10),
      deliveryDate: deliveryDate || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      subTotal: quote.subTotal,
      totalDiscount: quote.totalDiscount,
      totalVat: quote.totalVat,
      grandTotal: quote.grandTotal,
      status: 'PENDING',
      warehouseId: orderWh.id,
      sourceQuoteId: quote.id,
      sourceQuoteNo: quote.quoteNo,
      notes: `Tekliften dönüştürüldü: ${quote.quoteNo}`,
      items: quote.items.map(it => ({
        id: 'oi-' + randomUUID(),
        productId: it.productId,
        productCode: it.productCode,
        productName: it.productName,
        variantId: it.variantId,
        variantName: it.variantName,
        priceListId: it.priceListId,
        orderedQuantity: it.quantity,
        shippedQuantity: 0,
        remainingQuantity: it.quantity,
        unit: it.unit,
        unitPrice: it.unitPrice,
        discount1: it.discount1 || 0,
        discount2: it.discount2 || 0,
        vatRate: it.vatRate,
        vatAmount: it.vatAmount,
        lineTotal: it.lineTotal,
        lineGrandTotal: it.lineGrandTotal,
      })),
      userId,
      createdAt: now,
      updatedAt: now,
    };

    if (!db.orders) db.orders = [];
    db.orders.push(newOrder);

    quote.status = 'CONVERTED';
    quote.convertedOrderId = orderId;
    quote.convertedOrderNo = orderNo;
    quote.updatedAt = now;

    storage.addAuditLog({
      userId,
      username,
      companyId: tenantId,
      action: 'QUOTE_CONVERTED_TO_ORDER',
      module: 'QUOTES',
      documentNo: quote.quoteNo,
      ipAddress: '127.0.0.1',
      details: `${quote.quoteNo} nolu teklif ${orderNo} nolu siparişe dönüştürüldü.`,
    });

    return newOrder;
  }

  /**
   * 4. SİPARİŞİ İRSALİYEYE DÖNÜŞTÜRME
   */
  static async convertOrderToWaybill(
    orderId: string,
    tenantId: string,
    userId: string,
    username: string = 'Sistem',
    warehouseId?: string
  ): Promise<Waybill> {
    return storage.runTransaction(db =>
      fulfillOrder(db, tenantId, orderId, { id: userId, username }, 'SHIP', { warehouseId }).waybill!
    );
  }

  /**
   * 5. İRSALİYEYİ FATURAYA DÖNÜŞTÜRME
   */
  static async convertWaybillToInvoice(waybillId: string, tenantId: string, userId: string, username: string = 'Sistem'): Promise<Invoice> {
    // 2026-10-06 — KALICILIK: `createInvoice` bir transaction açar; bu metot ise
    // irsaliyeyi faturalandırıldı olarak işaretler. Ayrı transaction'lara
    // bölünürse irsaliye "INVOICED" işaretlenip fatura yazılmadan kalabilirdi.
    // Tek transaction'da atomik yapılır.
    return storage.runTransaction(() => DocumentConversionService.convertWaybillToInvoiceCore(waybillId, tenantId, userId, username));
  }

  private static async convertWaybillToInvoiceCore(waybillId: string, tenantId: string, userId: string, username: string): Promise<Invoice> {
    const db = storage.getState();
    const waybill = (db.waybills || []).find(w => w.id === waybillId && isOwnedBy(w, tenantId));
    if (!waybill) throw new Error('İrsaliye bulunamadı.');
    if (waybill.providerDespatch?.archiveOnly) throw new Error('Entegratör arşiv kaydı doğrudan faturalanamaz.');
    if (waybill.status === 'CANCELLED' || isWaybillInvoiced(db, tenantId, waybill)) throw new Error('Bu irsaliye faturalanamaz.');

    const invoice = await DocumentConversionService.createInvoice({
      tenantId,
      type: waybill.type === 'PURCHASE_DESPATCH' ? 'PURCHASE' : 'SALES',
      customerId: waybill.customerId,
      // 2026-10-17 GÜVENLİK: Fatura, irsaliyenin deposunu DEVRALIR. Eski hâlde
      // depo hiç verilmiyordu ve `createInvoice` içindeki eski varsayılan
      // (`db.warehouses[0]?.id || 'wh-default'`) BAŞKA firmanın deposunu ya da
      // canlıda VAR OLMAYAN bir kimliği faturaya yazıyordu. Bu yolda stok
      // hareketi ÜRETİLMEZ (`sourceWaybillId` dolu) — stok zaten irsaliyede
      // düşülmüştür; depo kapısı bu yüzden stok kapısı değil, referans
      // tutarlılığı içindir.
      warehouseId: typeof waybill.warehouseId === 'string' && waybill.warehouseId.trim() !== ''
        ? waybill.warehouseId.trim()
        : undefined,
      items: waybill.items.map(it => ({
        productId: it.productId,
        variantId: it.variantId,
        variantName: it.variantName,
        sourceOrderLine: it.sourceOrderLine,
        priceListId: it.priceListId,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        vatRate: it.vatRate,
        discount1: it.discount1,
        discount2: it.discount2,
        // 2026-12-17: SERİ / LOT — irsaliye kalemindeki iz faturaya taşınır.
        ...(it.lotNo ? { lotNo: it.lotNo } : {}),
        ...(it.serialNumbers?.length ? { serialNumbers: it.serialNumbers } : {}),
        ...(it.expiryDate ? { expiryDate: it.expiryDate } : {}),
        ...((it as { productionDate?: string }).productionDate ? { productionDate: (it as { productionDate?: string }).productionDate } : {}),
      })),
      sourceWaybillId: waybill.id,
      sourceOrderId: waybill.sourceOrderId,
      sourceQuoteId: waybill.sourceQuoteId,
      notes: `İrsaliyeden faturalandırıldı: ${waybill.waybillNo}`,
      userId,
      username,
    });

    waybill.status = 'INVOICED';
    waybill.invoiceId = invoice.id;
    waybill.invoiceNo = invoice.invoiceNo;

    storage.addAuditLog({
      userId,
      username,
      companyId: tenantId,
      action: 'WAYBILL_INVOICED',
      module: 'WAYBILLS',
      documentNo: waybill.waybillNo,
      ipAddress: '127.0.0.1',
      details: `${waybill.waybillNo} nolu irsaliye ${invoice.invoiceNo} nolu faturaya dönüştürüldü.`,
    });

    return invoice;
  }
}
