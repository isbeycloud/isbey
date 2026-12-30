import { storage } from '../db/storage';
import {
  Product,
  StockMovement,
  ProductBarcode,
  ProductCategory,
  Unit,
  Warehouse,
} from '../db/schema';
import { isOwnedBy, assertOwnedWarehouse, stockMovementOwnedFields, writableWarehouses } from '../security/tenantOwnership';
import { allowedWarehouseIds } from '../security/warehouseAccess';
import { preserveOpeningStock, selectStockVariant, stockAtWarehouse } from './warehouseStock';
import { validatePriceDefinitions } from '../../src/types/productPricing';
import {
  validateSerialLotLine,
  cleanSerialLotFields,
  deriveSerialLotLedger,
  availableSerialNumbers,
  lotBalanceMap,
  suggestExpiryDate,
  type SerialLotFields,
} from './serialLotService';

/**
 * 2026-12-17: Stok fişi (sayım/manuel düzeltme/transfer) için seri/lot alanlarını
 * doğrular. Takipsiz üründe verilen alanlar taşınır; takipli üründe kurallar
 * fatura ile aynıdır (girişte mükerrer seri red, çıkışta stokta olan seri ve
 * yeterli lot bakiyesi). Raf ömrü varsa SKT boşsa öneri üretilir.
 */
function movementSerialLot(
  db: import('../db/schema').DatabaseState,
  tenantId: string,
  product: Product,
  variantId: string | undefined,
  input: SerialLotFields & { quantity: number },
  direction: 'IN' | 'OUT',
): SerialLotFields {
  const tracked = product.trackSerial === true || product.trackLot === true;
  if (!tracked) return cleanSerialLotFields(input);
  const ledger = deriveSerialLotLedger(db.stockMovements || [], tenantId);
  const available = product.trackSerial ? availableSerialNumbers(ledger, product.id, variantId) : [];
  const lots = product.trackLot ? lotBalanceMap(ledger, product.id, variantId) : undefined;
  const check = validateSerialLotLine(product, input, available, direction, lots);
  if (!check.ok) throw new Error(check.issues[0].message);
  const normalized: SerialLotFields = { ...check.normalized };
  if (!normalized.expiryDate && product.shelfLifeDays) {
    const suggested = suggestExpiryDate({
      productionDate: normalized.productionDate,
      today: new Date().toISOString().slice(0, 10),
      shelfLifeDays: product.shelfLifeDays,
    });
    if (suggested) normalized.expiryDate = suggested;
  }
  return cleanSerialLotFields(normalized);
}

export interface CreateProductParams {
  tenantId: string;
  code: string;
  barcode?: string;
  barcodes?: string[];
  name: string;
  categoryId?: string;
  unit?: string;
  unitId?: string;
  purchasePrice?: number;
  salePrice?: number;
  currency?: string;
  vatRate?: number;
  otvRate?: number;
  criticalStock?: number;
  maximumStock?: number;
  initialStock?: number;
  warehouseId?: string;
  description?: string;
  /** 2026-12-16: Ürün sınıflandırma + seri/lot bayrakları (Logo Cloud uyarlaması). */
  brand?: string;
  model?: string;
  sku?: string;
  trackSerial?: boolean;
  trackLot?: boolean;
  /** 2026-12-30: Eksiden satışa izin tiki; yalnız true ise yazılır. */
  allowNegativeStockSale?: boolean;
  /** 2026-12-17: raf ömrü (gün) — SKT önerisi. */
  shelfLifeDays?: number;
  /** 2026-12-17: ürün oranları (eklemeli, opsiyonel). */
  withholdingRate?: number;
  discount1?: number;
  discount2?: number;
  discount3?: number;
  discount4?: number;
  discount5?: number;
  vatExempt?: boolean;
  /** 2026-12-17: tarihli/dövizli fiyat tanımları (v1 POST gövdesinden). */
  priceDefinitions?: unknown;
  userId: string;
  username?: string;
}

/** 2026-12-30: Malzeme fişi türleri → hareket türü/yön eşlemesi (tek kaynak). */
export const STOCK_SLIP_MOVEMENT_TYPES = {
  AMBAR: { label: 'Ambar Fişi', erpNo: '25', direction: 'IN', movementType: 'ADJUSTMENT_IN' },
  URETIMDEN_GIRIS: { label: 'Üretimden Giriş Fişi', erpNo: '13', direction: 'IN', movementType: 'PRODUCTION_IN' },
  SAYIM_FAZLASI: { label: 'Sayım Fazlası Fişi', erpNo: '50', direction: 'IN', movementType: 'ADJUSTMENT_IN' },
  SAYIM_EKSIGI: { label: 'Sayım Eksiği Fişi', erpNo: '51', direction: 'OUT', movementType: 'ADJUSTMENT_OUT' },
} as const;
export type StockSlipCode = keyof typeof STOCK_SLIP_MOVEMENT_TYPES;
export function normalizeStockSlipType(raw: unknown): { code: StockSlipCode; label: string; erpNo: string; direction: 'IN' | 'OUT'; movementType: string } | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  const def = (STOCK_SLIP_MOVEMENT_TYPES as Record<string, { label: string; erpNo: string; direction: 'IN' | 'OUT'; movementType: string }>)[code];
  if (!def) throw new Error(`Geçersiz stok fişi türü: '${String(raw)}'. Tanımlı fişler: ${Object.keys(STOCK_SLIP_MOVEMENT_TYPES).join(', ')}.`);
  return { code: code as StockSlipCode, ...def };
}

export interface AdjustStockParams {
  tenantId: string;
  productId: string;
  variantId?: string;
  warehouseId?: string;
  quantity: number; // pozitif = giriş, negatif = çıkış
  reason: string;
  unitPrice?: number;
  documentNo?: string;
  date?: string;
  /** 2026-12-17: SERİ / LOT — takipli üründe zorunlu (opsiyonel alanlar). */
  lotNo?: string;
  serialNumbers?: string[];
  expiryDate?: string;
  productionDate?: string;
  /** 2026-12-30: Malzeme fişi türü (AMBAR / URETIMDEN_GIRIS / SAYIM_FAZLASI / SAYIM_EKSIGI). Yönü fiş belirler. */
  slipType?: string;
  userId: string;
  username?: string;
}

export interface WarehouseTransferParams {
  tenantId: string;
  productId: string;
  variantId?: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  quantity: number;
  date?: string;
  notes?: string;
  /** 2026-12-17: SERİ / LOT — takipli üründe çıkış yönüyle doğrulanır. */
  lotNo?: string;
  serialNumbers?: string[];
  expiryDate?: string;
  productionDate?: string;
  userId: string;
  username?: string;
}

export class StockService {
  /**
   * 1. YENİ ÜRÜN OLUŞTURMA (ÇOKLU BARKOD VE BİRİM DESTEKLİ)
   */
  static async createProduct(params: CreateProductParams): Promise<Product> {
    const {
      tenantId,
      code,
      barcode,
      barcodes = [],
      name,
      categoryId,
      unit = 'Adet',
      unitId,
      purchasePrice = 0,
      salePrice = 0,
      currency = 'TRY',
      vatRate = 20,
      otvRate = 0,
      criticalStock = 5,
      maximumStock = 1000,
      initialStock = 0,
      warehouseId,
      description,
      brand,
      model,
      sku,
      trackSerial,
      trackLot,
      allowNegativeStockSale,
      shelfLifeDays,
      withholdingRate,
      discount1,
      discount2,
      discount3,
      discount4,
      discount5,
      vatExempt,
      priceDefinitions,
      userId,
      username = 'Sistem',
    } = params;

    const db = storage.getState();
    const existing = (db.products || []).find(p => p.code === code && isOwnedBy(p, tenantId));
    if (existing) throw new Error(`'${code}' ürün kodu bu firmada zaten kullanılıyor.`);

    const productId = `prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();

    // 2026-10-17 GÜVENLİK: Eski hâl `warehouseId || db.warehouses[0]?.id || 'wh-default'` idi —
    // istekteki depo SAHİPLİK kontrolünden geçmiyordu (yabancı depo kimliği ürüne
    // yazılabiliyordu) ve `'wh-default'` canlıda VAR OLMAYAN bir kimlikti.
    // Yeni kural: istekte depo verilmişse SAHİPLİK kapısından geçer; verilmemişse
    // firmanın TEK deposu kullanılır; birden çok/ hiç yok + açılış stoğu varsa
    // AÇIK HATA (sessizce başka depoya düşme yok). Açılış stoğu yoksa ürün
    // deposuz kaydedilebilir (mevcut davranış).
    const requestedWhId = typeof warehouseId === 'string' && warehouseId.trim() !== '' ? warehouseId.trim() : undefined;
    const ownedWhs = writableWarehouses(db.warehouses, tenantId);
    const whId: string | undefined = requestedWhId ?? (ownedWhs.length === 1 ? ownedWhs[0].id : undefined);
    if (whId === undefined && initialStock > 0) {
      // Açılış stoğu yazılacak ama hedef depo belirsiz → AÇIK HATA (fırlatır).
      assertOwnedWarehouse(db.warehouses, undefined, tenantId);
    }
    // Açılış stoğu varsa depo kapısından geçmiş olmak ZORUNDA; yoksa ürün
    // deposuz kaydedilebilir (kapı yalnız depo belirtildiğinde çalışır).
    const openingWh: Warehouse | undefined =
      whId !== undefined || allowedWarehouseIds(tenantId) !== null ? assertOwnedWarehouse(db.warehouses, whId, tenantId) : undefined;

    const newProduct: Product = {
      id: productId,
      tenantId,
      code,
      barcode: barcode || barcodes[0] || `869${Date.now().toString().slice(-9)}`,
      name,
      categoryId,
      unit,
      unitId,
      purchasePrice,
      salePrice,
      currency,
      vatRate,
      otvRate,
      criticalStock,
      maximumStock,
      currentStock: 0,
      warehouseId: whId,
      description,
      ...(typeof brand === 'string' && brand.trim() ? { brand: brand.trim() } : {}),
      ...(typeof model === 'string' && model.trim() ? { model: model.trim() } : {}),
      ...(typeof sku === 'string' && sku.trim() ? { sku: sku.trim() } : {}),
      ...(trackSerial === true ? { trackSerial: true } : {}),
      ...(trackLot === true ? { trackLot: true } : {}),
      ...(allowNegativeStockSale === true ? { allowNegativeStockSale: true } : {}),
      ...(Number.isFinite(Number(shelfLifeDays)) && Number(shelfLifeDays) > 0 ? { shelfLifeDays: Math.round(Number(shelfLifeDays)) } : {}),
      // 2026-12-17: ürün oranları — yalnız VERİLMİŞSE yazılır (boşsa alan yok).
      ...(withholdingRate !== undefined && Number.isFinite(Number(withholdingRate)) ? { withholdingRate: Number(withholdingRate) } : {}),
      ...(discount1 !== undefined && Number.isFinite(Number(discount1)) ? { discount1: Number(discount1) } : {}),
      ...(discount2 !== undefined && Number.isFinite(Number(discount2)) ? { discount2: Number(discount2) } : {}),
      ...(discount3 !== undefined && Number.isFinite(Number(discount3)) ? { discount3: Number(discount3) } : {}),
      ...(discount4 !== undefined && Number.isFinite(Number(discount4)) ? { discount4: Number(discount4) } : {}),
      ...(discount5 !== undefined && Number.isFinite(Number(discount5)) ? { discount5: Number(discount5) } : {}),
      ...(vatExempt !== undefined ? { vatExempt: Boolean(vatExempt) } : {}),
      // 2026-12-17: tarihli/dövizli fiyat tanımları — yalnız geçerliyse yazılır.
      ...(Array.isArray(priceDefinitions) && priceDefinitions.length
        ? { priceDefinitions: validatePriceDefinitions(priceDefinitions) } : {}),
      status: 'ACTIVE',
      active: true,
      createdBy: username,
      createdAt: now,
      updatedAt: now,
    };

    if (!db.products) db.products = [];
    db.products.push(newProduct);

    // Ek barkodları kaydet
    const allBarcodes = Array.from(new Set([newProduct.barcode, ...barcodes]))
      .filter((barcode): barcode is string => typeof barcode === 'string' && Boolean(barcode));
    if (!db.productBarcodes) db.productBarcodes = [];
    allBarcodes.forEach((b, idx) => {
      db.productBarcodes!.push({
        id: `bc-${Date.now()}-${idx}`,
        tenantId,
        productId,
        barcode: b,
        isPrimary: idx === 0,
        createdAt: now,
      });
    });

    // Açılış Stoğu varsa hareket oluştur
    if (initialStock > 0 && openingWh) {
      const openMove: StockMovement = {
        id: `sm-open-${Date.now()}`,
        // 2026-10-17: Doğrulanmış depo (tenantId + kimlik + ad) tek kaynaktan.
        ...stockMovementOwnedFields(tenantId, openingWh),
        productId,
        productCode: code,
        productName: name,
        documentNo: `OPEN-${Date.now().toString().slice(-6)}`,
        documentType: 'OPENING',
        movementType: 'OPENING',
        quantity: initialStock,
        direction: 'IN',
        unitPrice: purchasePrice,
        totalAmount: initialStock * purchasePrice,
        currency,
        date: now.slice(0, 10),
        notes: 'Açılış Stok Devri',
        userId,
        createdBy: username,
        createdAt: now,
      };

      if (!db.stockMovements) db.stockMovements = [];
      db.stockMovements.push(openMove);
      newProduct.currentStock = initialStock;
    }

    storage.addAuditLog({
      userId,
      username,
      companyId: tenantId,
      action: 'PRODUCT_CREATED',
      module: 'STOCK',
      documentNo: code,
      ipAddress: '127.0.0.1',
      details: `'${name}' (${code}) ürünü ${initialStock} adet başlangıç stoğu ile oluşturuldu.`,
    });

    return newProduct;
  }

  /**
   * 2. SAYIM DÜZELTME (ADJUSTMENT IN / OUT)
   */
  static async adjustStock(params: AdjustStockParams): Promise<{
    movement: StockMovement;
    updatedStock: number;
  }> {
    const {
      tenantId,
      productId,
      variantId,
      warehouseId,
      quantity,
      reason,
      unitPrice,
      documentNo,
      date,
      slipType,
      userId,
      username = 'Sistem',
    } = params;

    if (!Number.isFinite(quantity) || quantity === 0) throw new Error('Geçerli bir düzeltme miktarı girin.');

    const db = storage.getState();
    const product = (db.products || []).find(p => p.id === productId && isOwnedBy(p, tenantId));
    if (!product) throw new Error('Ürün bulunamadı veya yetkiniz yok.');

    // 2026-10-17 GÜVENLİK: Eski hâl `warehouseId || product.warehouseId ||
    // db.warehouses[0]?.id || 'wh-default'` idi: istekteki depo sahiplik
    // kontrolünden geçmiyordu (yabancı depoda sayım düzeltmesi yazılabiliyordu)
    // ve `db.warehouses[0]` başka firmanın deposu olabilirdi.
    // Ürünün kendi `warehouseId`'si DB'de VAR OLMAYAN bir kimlikse (canlıdaki
    // 'wh-default'/'wh-1' durumu) sessizce başka depoya DÜŞÜLMEZ → açık hata.
    const requestedWhId = typeof warehouseId === 'string' && warehouseId.trim() !== '' ? warehouseId.trim() : undefined;
    const productWhId =
      !requestedWhId && typeof product.warehouseId === 'string' && product.warehouseId.trim() !== ''
        ? product.warehouseId.trim()
        : undefined;
    const ownedWhs = writableWarehouses(db.warehouses, tenantId);
    const fallbackWhId = ownedWhs.length === 1 ? ownedWhs[0].id : undefined;
    const wh = assertOwnedWarehouse(db.warehouses, requestedWhId ?? productWhId ?? fallbackWhId, tenantId);
    const variant = selectStockVariant(product, variantId);
    // 2026-12-30: Malzeme fişi türü yönü belirler; fişsiz eski çağrı imza ile sürer.
    const slip = normalizeStockSlipType(slipType);
    const signedQuantity = slip
      ? (slip.direction === 'IN' ? Math.abs(quantity) : -Math.abs(quantity))
      : quantity;
    if (signedQuantity < 0 && stockAtWarehouse(db, tenantId, product, wh.id, variant?.id) < -signedQuantity) {
      throw new Error('Seçilen depoda yetersiz stok.');
    }
    preserveOpeningStock(db, tenantId, product, userId);
    const now = new Date().toISOString();
    const isIncrease = signedQuantity > 0;
    const absQty = Math.abs(signedQuantity);
    const price = unitPrice !== undefined ? unitPrice : product.purchasePrice || 0;
    const docNo = documentNo || `ADJ-${Date.now()}`;
    // 2026-12-17: SERİ / LOT — manuel düzeltme de seri/lot taşır (v1 yol).
    const serialLot = movementSerialLot(db, tenantId, product, variant?.id, {
      lotNo: params.lotNo, serialNumbers: params.serialNumbers,
      expiryDate: params.expiryDate, productionDate: params.productionDate,
      quantity: absQty,
    }, isIncrease ? 'IN' : 'OUT');

    const movement: StockMovement = {
      id: `sm-adj-${Date.now()}`,
      // 2026-10-17: tenantId + doğrulanmış depo kimliği/adı tek kaynaktan.
      ...stockMovementOwnedFields(tenantId, wh),
      productId: product.id,
      variantId: variant?.id,
      variantName: variant?.name,
      productCode: product.code,
      productName: product.name,
      documentNo: docNo,
      documentType: 'ADJUSTMENT',
      movementType: (slip?.movementType || (isIncrease ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT')) as StockMovement['movementType'],
      quantity: absQty,
      direction: isIncrease ? 'IN' : 'OUT',
      unitPrice: price,
      totalAmount: absQty * price,
      currency: product.currency || 'TRY',
      date: date || now.slice(0, 10),
      ...serialLot,
      notes: reason || 'Sayım Stok Düzeltmesi',
      ...(slip ? { slipType: slip.code, slipLabel: slip.label } : {}),
      userId,
      createdBy: username,
      createdAt: now,
    };

    if (!db.stockMovements) db.stockMovements = [];
    db.stockMovements.push(movement);

    product.currentStock = isIncrease
      ? (product.currentStock || 0) + absQty
      : (product.currentStock || 0) - absQty;
    product.updatedAt = now;

    storage.addAuditLog({
      userId,
      username,
      companyId: tenantId,
      action: 'STOCK_ADJUSTMENT',
      module: 'STOCK',
      documentNo: docNo,
      ipAddress: '127.0.0.1',
      details: `'${product.name}' ürününde ${quantity > 0 ? `+${absQty}` : `-${absQty}`} adet düzeltme yapıldı. Yeni Stok: ${product.currentStock}`,
    });

    return { movement, updatedStock: product.currentStock };
  }

  /**
   * 3. DEPOLAR ARASI STOK TRANSFERİ (TRANSFER OUT + TRANSFER IN)
   */
  static async transferWarehouse(params: WarehouseTransferParams): Promise<{
    outMove: StockMovement;
    inMove: StockMovement;
  }> {
    const {
      tenantId,
      productId,
      variantId,
      fromWarehouseId,
      toWarehouseId,
      quantity,
      date,
      notes,
      userId,
      username = 'Sistem',
    } = params;

    if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Transfer miktarı 0’dan büyük olmalıdır.');
    if (fromWarehouseId === toWarehouseId) throw new Error('Kaynak ve hedef depo aynı olamaz.');

    const db = storage.getState();
    const product = (db.products || []).find(p => p.id === productId && isOwnedBy(p, tenantId));
    if (!product) throw new Error('Ürün bulunamadı.');

    // 2026-10-17 GÜVENLİK: Kaynak/hedef depo eskiden SAHİPLİK FİLTRESİZ aranıyordu;
    // başka firmanın deposuna stok transfer edilebiliyordu (yazma IDOR'u).
    // Artık ikisi de depo kapısından geçer. Fırlatan API → strict kapalıyken de güvenli.
    const fromWh = assertOwnedWarehouse(db.warehouses, fromWarehouseId, tenantId);
    const toWh = assertOwnedWarehouse(db.warehouses, toWarehouseId, tenantId);
    const variant = selectStockVariant(product, variantId);
    if (stockAtWarehouse(db, tenantId, product, fromWh.id, variant?.id) < quantity) throw new Error('Kaynak depoda yetersiz stok.');
    preserveOpeningStock(db, tenantId, product, userId);

    const now = new Date().toISOString();
    const docNo = `WH-TRF-${Date.now()}`;
    const price = product.purchasePrice || 0;
    // 2026-12-17: SERİ / LOT — transfer ÇIKIŞ yönüyle doğrulanır, iki harekete
    // de taşınır (defter TRANSFER satırlarını atlar; çift sayım yok).
    const transferSerial = movementSerialLot(db, tenantId, product, variant?.id, {
      lotNo: params.lotNo, serialNumbers: params.serialNumbers,
      expiryDate: params.expiryDate, productionDate: params.productionDate,
      quantity,
    }, 'OUT');

    const outMove: StockMovement = {
      id: `sm-out-${Date.now()}`,
      // 2026-10-17: tenantId + doğrulanmış depo alanları tek kaynaktan.
      ...stockMovementOwnedFields(tenantId, fromWh),
      productId: product.id,
      variantId: variant?.id,
      variantName: variant?.name,
      productCode: product.code,
      productName: product.name,
      documentNo: docNo,
      documentType: 'TRANSFER',
      movementType: 'TRANSFER_OUT',
      quantity,
      direction: 'OUT',
      unitPrice: price,
      totalAmount: quantity * price,
      currency: product.currency || 'TRY',
      date: date || now.slice(0, 10),
      ...transferSerial,
      notes: notes || `Depo Transferi: ${fromWh.name} ➔ ${toWh.name}`,
      userId,
      createdBy: username,
      createdAt: now,
    };

    const inMove: StockMovement = {
      id: `sm-in-${Date.now()}`,
      // 2026-10-17: tenantId + doğrulanmış depo alanları tek kaynaktan.
      ...stockMovementOwnedFields(tenantId, toWh),
      productId: product.id,
      variantId: variant?.id,
      variantName: variant?.name,
      productCode: product.code,
      productName: product.name,
      documentNo: docNo,
      documentType: 'TRANSFER',
      movementType: 'TRANSFER_IN',
      quantity,
      direction: 'IN',
      unitPrice: price,
      totalAmount: quantity * price,
      currency: product.currency || 'TRY',
      date: date || now.slice(0, 10),
      ...transferSerial,
      notes: notes || `Depo Transferi: ${fromWh.name} ➔ ${toWh.name}`,
      userId,
      createdBy: username,
      createdAt: now,
    };

    if (!db.stockMovements) db.stockMovements = [];
    db.stockMovements.push(outMove, inMove);

    storage.addAuditLog({
      userId,
      username,
      companyId: tenantId,
      action: 'WAREHOUSE_TRANSFER',
      module: 'STOCK',
      documentNo: docNo,
      ipAddress: '127.0.0.1',
      details: `${product.name} ürününden ${quantity} ${product.unit} ${fromWh.name} ➔ ${toWh.name} deposuna transfer edildi.`,
    });

    return { outMove, inMove };
  }

  /**
   * 4. STANDART BİRİM VE KATEGORİLERİ GARANTİ ET (SEED)
   *
   * 2026-12-22 — FİRMA BAZLI HÂLE GETİRİLDİ ("Stok ilk kayıt esnasında
   * kategori seçilemiyor" şikâyetinin kök nedeni):
   * Eski tohumlama yalnız AD'A bakıyordu ve ID'ler sabitti (`cat-1`...
   * `unit-1`...). İlk firma tohumlandığında "Genel" kategorisi GLOBAL olarak
   * oluşuyor; ikinci firma tohumlandığında `some(x => x.name === 'genel')`
   * TRUE döndüğü için o firmaya HİÇ kategori düşmüyordu → ürün ekranında
   * kategori listesi boş açılıyordu. Ayrıca sabit ID'ler farklı firmalar
   * arasında çakışıyordu.
   *
   * Yeni davranış: varlık kontrolü FİRMA KAPSAMINDA yapılır ve yeni satırların
   * ID'si firma + rastgele son ek ile benzersiz üretilir. Eski (sahipsiz /
   * global) varsayılan kayıtlar geriye dönük uyumluluk için silinmez; varsayılan
   * firmada görünmeye devam eder.
   */
  static seedStockMetadata(tenantId?: string) {
    const db = storage.getState();
    if (!db.units) db.units = [];
    if (!db.productCategories) db.productCategories = [];
    const scope = tenantId || '';
    const ownedBy = (row: { tenantId?: string }, id: string) => {
      if (scope) return isOwnedBy(row as { tenantId?: string }, scope);
      return !row.tenantId && !id.includes('-t-');
    };
    const uniq = (prefix: string) => `${prefix}-${scope || 'tnt'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    const defaultUnits = [
      { name: 'Adet', code: 'C62', isDefault: true },
      { name: 'Kilogram', code: 'KGM', isDefault: false },
      { name: 'Gram', code: 'GRM', isDefault: false },
      { name: 'Litre', code: 'LTR', isDefault: false },
      { name: 'Metre', code: 'MTR', isDefault: false },
      { name: 'Kutu', code: 'BX', isDefault: false },
      { name: 'Paket', code: 'PA', isDefault: false },
      { name: 'Saat', code: 'HUR', isDefault: false },
    ];

    defaultUnits.forEach((u, i) => {
      // Varlık kontrolü yalnız BU firmaya ait kayıtlar arasında yapılır.
      const already = db.units!.some(x => ownedBy(x, `unit-${i + 1}`) && x.name.toLowerCase() === u.name.toLowerCase());
      if (!already) {
        db.units!.push({
          id: scope ? uniq('unit') : `unit-${i + 1}`,
          tenantId,
          name: u.name,
          code: u.code,
          isDefault: u.isDefault,
        });
      }
    });

    const defaultCats = [
      { name: 'Genel', code: 'GENEL' },
      { name: 'Hammadde & Malzeme', code: 'HAM' },
      { name: 'Ticari Mallar', code: 'TIC' },
      { name: 'Hizmet & Danışmanlık', code: 'HIZ' },
    ];

    defaultCats.forEach((c, i) => {
      const already = db.productCategories!.some(x => ownedBy(x, `cat-${i + 1}`) && x.name.toLocaleLowerCase('tr-TR') === c.name.toLocaleLowerCase('tr-TR'));
      if (!already) {
        db.productCategories!.push({
          id: scope ? uniq('cat') : `cat-${i + 1}`,
          tenantId,
          name: c.name,
          code: c.code,
          status: 'ACTIVE',
        });
      }
    });

    storage.save();
  }
}
