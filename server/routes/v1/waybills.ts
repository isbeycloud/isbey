import { Router, Request, Response } from 'express';
import { storage } from '../../db/storage';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { Waybill, StockMovement } from '../../db/schema';
import { isOwnedBy, assertOwnedWarehouse, stockMovementOwnedFields } from '../../security/tenantOwnership';
import { DocumentConversionService } from '../../services/documentConversionService';
// 2026-12-17: SERİ / LOT — irsaliye kalemleri de seri/lot izi taşır (Logo Cloud
// "Malzeme Fişlerinde Seri/Lot Bilgileri" uyarlaması). Doğrulama fatura ile AYNI.
import { validateSerialLotLine, cleanSerialLotFields, deriveSerialLotLedger, availableSerialNumbers, lotBalanceMap } from '../../services/serialLotService';
import {
  parseDateRange,
  normalizeTaxNumber,
  tenantCustomerTaxMap,
  resolveCounterpartyTaxNumber,
  attachCounterpartyTaxNumber,
} from '../../utils/documentQuery';

export const v1WaybillsRouter = Router();

v1WaybillsRouter.use(requireAuth, resolveTenant);

/**
 * GET /api/v1/waybills
 */
v1WaybillsRouter.get('/', requirePermission(PERMISSIONS.WAYBILLS_VIEW), (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const {
    page = '1',
    limit = '25',
    status,
    type,
    search = '',
    startDate,
    endDate,
    taxNumber,
    waybillNo,
    titleOnly,
  } = req.query as Record<string, string>;

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 25));

  // Tarih doğrulaması: geçersiz biçim veya ters aralık 400 döner.
  const range = parseDateRange(startDate, endDate);
  if ('error' in range) {
    return res.status(400).json({ success: false, message: range.error });
  }

  const db = storage.getState();
  // Karşı-taraf VKN'si için tek harita: filtre ve yanıt AYNI kaynağı kullanır.
  const taxMap = tenantCustomerTaxMap(db.customers || [], tenantId);
  let list = (db.waybills || []).filter(
    w => (w.tenantId === tenantId || (tenantId === 'tnt-isbey' && !w.tenantId))
  );

  if (status && status !== 'ALL') {
    list = list.filter(w => w.status === status);
  }

  if (type && type !== 'ALL') {
    list = list.filter(w => w.type === type);
  }

  if (range.startDate) {
    list = list.filter(w => String(w.date || '').slice(0, 10) >= range.startDate!);
  }

  if (range.endDate) {
    // Bitiş günü DAHİL.
    list = list.filter(w => String(w.date || '').slice(0, 10) <= range.endDate!);
  }

  if (waybillNo?.trim()) {
    const n = waybillNo.trim().toLowerCase();
    list = list.filter(w => w.waybillNo?.toLowerCase().includes(n));
  }

  if (taxNumber?.trim()) {
    // İrsaliyede vergi no alanı YOK → cari üzerinden join edilir; cari yoksa boş kalır
    // (tahmin edilmez). Cari haritası belge listesiyle AYNI tenant kuralını uygular.
    const wanted = normalizeTaxNumber(taxNumber);
    if (wanted) {
      list = list.filter(w => resolveCounterpartyTaxNumber(
        { customerId: w.customerId, type: 'SALES', recipientTaxNumber: undefined },
        taxMap
      ) === wanted);
    }
  }

  if (search.trim()) {
    const s = search.trim().toLowerCase();
    if (titleOnly === '1' || titleOnly === 'true') {
      list = list.filter(w => w.customerTitle?.toLowerCase().includes(s));
    } else {
      list = list.filter(
        w =>
          w.waybillNo?.toLowerCase().includes(s) ||
          w.customerTitle?.toLowerCase().includes(s)
      );
    }
  }

  list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const total = list.length;
  const startIndex = (pageNum - 1) * limitNum;
  // İrsaliyede vergi alanı YOK → karşı-taraf VKN'si cari üzerinden türetilip eklenir.
  const paginated = list
    .slice(startIndex, startIndex + limitNum)
    .map(w => attachCounterpartyTaxNumber(
      { ...w, type: 'SALES', recipientTaxNumber: undefined },
      taxMap
    ));

  res.json({
    success: true,
    data: paginated,
    pagination: { total, page: pageNum, limit: limitNum, totalPages: Math.ceil(total / limitNum) },
  });
});

/**
 * POST /api/v1/waybills
 * İrsaliye oluşturma ve fiili stok düşümü
 */
v1WaybillsRouter.post('/', requirePermission(PERMISSIONS.WAYBILLS_CREATE), (req: Request, res: Response) => {
  // 2026-10-17 GÜVENLİK: Bu uçta try/catch YOKTU. Depo kapısı hataları
  // (WAREHOUSE_ID_REQUIRED / NOT_FOUND / FORBIDDEN) global hata yakalayıcıya
  // düşüp 500 olarak sızıyordu. Artık kapı hatası kendi HTTP kodunu korur.
  try {
    createWaybillV1(req, res);
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({
      success: false,
      code: err?.code,
      message: err?.message || 'İrsaliye oluşturulamadı.',
    });
  }
});

function createWaybillV1(req: Request, res: Response) {
  const tenantId = req.tenantId!;
  const user = req.user!;
  const db = storage.getState();

  const {
    type = 'SALES_DESPATCH',
    customerId,
    shipmentDate,
    warehouseId,
    carrierTitle,
    plateNumber,
    driverName,
    carrierTaxNumber,
    trailerPlate,
    driverPhone,
    items = [],
    notes,
  } = req.body;

  // Sahiplik tek kaynaktan: `isOwnedBy` (elle yazılmış tenant karşılaştırması yerine).
  const customer = (db.customers || []).find(c => c.id === customerId && isOwnedBy(c, tenantId));
  if (!customer) return res.status(400).json({ success: false, message: 'Cari hesap bulunamadı.' });

  const now = new Date().toISOString();
  const waybillId = `wb-${Date.now()}`;
  // 2026-10-17 GÜVENLİK: Eski hâl `warehouseId || 'wh-default'` idi.
  // `'wh-default'` canlıda VAR OLMAYAN bir depo kimliğidir; istek gövdesinden
  // gelen `warehouseId` de filtresizdi (yabancı depoya yazma). Artık istekteki
  // depo SAHİPLİK kapısından geçer, istek yoksa firmanın TEK deposu kullanılır;
  // hiçbiri yoksa sessizce başka depoya düşmeden AÇIK HATA verilir.
  let requestedWhId = typeof warehouseId === 'string' && warehouseId.trim() !== '' ? warehouseId.trim() : undefined;
  if (!requestedWhId) {
    const owned = (db.warehouses || []).filter(w => isOwnedBy(w, tenantId));
    requestedWhId = owned.length === 1 ? owned[0].id : undefined;
  }
  // Transaction ÖNCESİ hızlı reddetme (kapı transaction içinde yeniden doğrulanır).
  const preWh = assertOwnedWarehouse(db.warehouses, requestedWhId, tenantId);
  const whId = preWh.id;
  const isSalesDespatch = type === 'SALES_DESPATCH';
  // 2026-12-17: SERİ / LOT — irsaliyede de fatura ile AYNI kural (girişte yeni
  // seri, çıkışta stokta olan seri ve yeterli lot bakiyesi). Takipsiz üründe
  // no-op; eski davranış birebir korunur.
  const anyTracked = (db.products || []).some(p => isOwnedBy(p, tenantId) && (p.trackSerial || p.trackLot));
  const serialLotLedger = anyTracked ? deriveSerialLotLedger(db.stockMovements || [], tenantId) : null;

  const formattedItems = items.map((it: any, i: number) => {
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

    // Ürün + varyant sahiplikle bulunur (ürün yoksa takip yokmuş gibi davranılmaz;
    // bilgi amaçlı alanlar yine taşınır).
    const prod = (db.products || []).find(p => p.id === it.productId && isOwnedBy(p, tenantId));
    const variantId = typeof it.variantId === 'string' && it.variantId.trim() ? it.variantId.trim() : undefined;
    let serialLot: ReturnType<typeof cleanSerialLotFields> = {};
    if (prod && (prod.trackSerial || prod.trackLot)) {
      const available = serialLotLedger && prod.trackSerial ? availableSerialNumbers(serialLotLedger, prod.id, variantId) : [];
      const lots = serialLotLedger && prod.trackLot ? lotBalanceMap(serialLotLedger, prod.id, variantId) : undefined;
      const check = validateSerialLotLine(prod, {
        lotNo: it.lotNo, serialNumbers: it.serialNumbers,
        expiryDate: it.expiryDate, productionDate: it.productionDate, quantity: qty,
      }, available, isSalesDespatch ? 'OUT' : 'IN', lots);
      if (!check.ok) throw Object.assign(new Error(check.issues[0].message), { statusCode: 400 });
      serialLot = check.normalized;
    } else if (it.lotNo || it.serialNumbers?.length || it.expiryDate || it.productionDate) {
      serialLot = cleanSerialLotFields(it);
    }

    return {
      id: `wbi-${Date.now()}-${i}`,
      productId: it.productId,
      productCode: it.productCode || '',
      productName: it.productName || '',
      quantity: qty,
      unit: it.unit || 'Adet',
      unitPrice: price,
      discount1: d1,
      discount2: d2,
      vatRate: vatR,
      ...(serialLot.lotNo ? { lotNo: serialLot.lotNo } : {}),
      ...(serialLot.serialNumbers?.length ? { serialNumbers: serialLot.serialNumbers } : {}),
      ...(serialLot.expiryDate ? { expiryDate: serialLot.expiryDate } : {}),
      ...(serialLot.productionDate ? { productionDate: serialLot.productionDate } : {}),
      lineTotal: net,
      lineGrandTotal: net + vat,
    };
  });

  const waybillBase = {
    id: waybillId,
    tenantId,
    type,
    customerId: customer.id,
    customerCode: customer.code,
    customerTitle: customer.title,
    date: now.slice(0, 10),
    shipmentDate: shipmentDate || now.slice(0, 10),
    warehouseId: whId,
    status: 'PENDING' as const,
    carrierTitle,
    plateNumber,
    driverName,
    ...(typeof carrierTaxNumber === 'string' && carrierTaxNumber.trim() ? { carrierTaxNumber: carrierTaxNumber.trim().slice(0, 20) } : {}),
    ...(typeof trailerPlate === 'string' && trailerPlate.trim() ? { trailerPlate: trailerPlate.trim().slice(0, 30) } : {}),
    ...(typeof driverPhone === 'string' && driverPhone.trim() ? { driverPhone: driverPhone.trim().slice(0, 30) } : {}),
    notes,
    items: formattedItems,
    userId: user.id,
    createdAt: now,
    updatedAt: now,
  };

  // 2026-10-17: bkz. orders.ts — `getNextSequence` bayat referans yaratıyordu.
  // Burada kayıp DAHA AĞIRDI: irsaliye, STOK HAREKETİ ve ÜRÜN STOĞU da ölü
  // nesneye yazılıyordu; uç 201 dönüp stok hiç düşmüyordu. İrsaliye + hareket +
  // stok düşümü + denetim izi TEK güncellemede; hesaplama mantığı DEĞİŞMEDİ.
  let newWaybill!: Waybill;
  storage.update(draft => {
    if (!draft.waybills) draft.waybills = [];
    // 2026-10-17 GÜVENLİK: Depo kapısı transaction İÇİNDE yeniden doğrulanır
    // (arada değişmiş olabilir). Fırlatan API → `strict:false` altında
    // birleşim daraltması gerekmez.
    const warehouse = assertOwnedWarehouse(draft.warehouses, whId, tenantId);
    const waybillNo = storage.nextSequenceInTransaction(draft, 'WAYBILL');
    newWaybill = { ...waybillBase, waybillNo };
    draft.waybills.push(newWaybill);

    // Fiili stok hareketi oluştur
    const isSales = type === 'SALES_DESPATCH';
    for (const item of formattedItems) {
      // 2026-10-17 GÜVENLİK: Ürün de sahiplikle aranır (eskiden filtresizdi →
      // başka firmanın ürününün stoğu bu irsaliyeyle değiştirilebiliyordu).
      const prod = (draft.products || []).find(p => p.id === item.productId && isOwnedBy(p, tenantId));
      if (prod) {
        if (isSales) {
          prod.currentStock = (prod.currentStock || 0) - item.quantity;
        } else {
          prod.currentStock = (prod.currentStock || 0) + item.quantity;
        }
        prod.updatedAt = now;

        const sm: StockMovement = {
          id: `sm-wb-${Date.now()}-${item.productId}`,
          // 2026-10-17: tenantId + doğrulanmış depo kimliği/adı tek kaynaktan.
          ...stockMovementOwnedFields(tenantId, warehouse),
          productId: prod.id,
          productCode: prod.code,
          productName: prod.name,
          documentNo: waybillNo,
          documentType: 'WAYBILL',
          documentId: waybillId,
          movementType: isSales ? 'WAYBILL_OUT' : 'WAYBILL_IN',
          quantity: item.quantity,
          direction: isSales ? 'OUT' : 'IN',
          unitPrice: item.unitPrice,
          totalAmount: item.lineTotal,
          currency: 'TRY',
          date: now.slice(0, 10),
          ...(item.lotNo ? { lotNo: item.lotNo } : {}),
          ...(item.serialNumbers?.length ? { serialNumbers: item.serialNumbers } : {}),
          ...(item.expiryDate ? { expiryDate: item.expiryDate } : {}),
          ...(item.productionDate ? { productionDate: item.productionDate } : {}),
          userId: user.id,
          createdBy: user.fullName || user.username,
          createdAt: now,
        };
        if (!draft.stockMovements) draft.stockMovements = [];
        draft.stockMovements.push(sm);
      }
    }

    draft.auditLogs.unshift({
      id: 'log-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      userId: user.id,
      username: user.fullName || user.username,
      companyId: tenantId,
      action: 'WAYBILL_CREATED',
      module: 'WAYBILLS',
      documentNo: waybillNo,
      ipAddress: req.ip || '127.0.0.1',
      details: `${customer.title} adına ${type} irsaliyesi (${waybillNo}) düzenlendi.`,
      timestamp: now,
    } as any);
  });

  res.status(201).json({ success: true, waybill: newWaybill });
}

/**
 * POST /api/v1/waybills/:id/convert-to-invoice
 */
v1WaybillsRouter.post('/:id/convert-to-invoice', requirePermission(PERMISSIONS.INVOICES_CREATE), async (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const user = req.user!;

  try {
    const invoice = await DocumentConversionService.convertWaybillToInvoice(
      String(req.params.id),
      tenantId,
      user.id,
      user.fullName || user.username
    );
    res.json({ success: true, invoice });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});
