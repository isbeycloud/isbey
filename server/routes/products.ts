import { resolveRequestTenantId } from '../security/policies';
import { priceBases, priceCurrencies, type PriceBasis, type PriceCurrency } from '../../src/types/productPricing';
import { validatePriceDefinitions } from '../../src/types/productPricing';
import { Router } from 'express';
import { storage } from '../db/storage';
import { Product, ProductPriceEntry, StockMovement } from '../db/schema';
import { PERMISSIONS, hasRequestPermission, requireAuth, requirePermission, resolveTenant } from '../middleware/authGuards';
import { serviceAllowsView } from '../../src/data/serviceAccess';
import { menuAllowsView } from '../../src/data/erpMenus';
import { resolveProductPrice, addProductPrices, lastProductPrices, productCardPrices } from '../services/productPricing';
import { assertOwnedCategoryId } from './v1/productTaxonomy';
// 2026-12-19: GÜNLÜK DÖVİZ KURU çözümleyici — dövizli stok fiyatının belge/cari
// para birimine çevrilmesi (gerçek TCMB kuru; kur UYDURULMAZ).
import { getRequiredRates } from '../services/exchangeRates';
import { HizliConnectService } from '../services/hizliConnectService';
// 2026-10-17: Depo sahipliği TEK KAYNAKTAN (bkz. security/tenantOwnership.ts).
// `filterOwned` = okuma listesi; `requireOwnedWarehouse` = yazma kapısı (boş /
// geçersiz / yabancı depo seçimini HATA yapar — sessiz fallback yok).
import {
  isOwnedBy,
  assertOwnedWarehouse,
  writableWarehouses,
  stockMovementOwnedFields,
  WarehouseGateError,
} from '../security/tenantOwnership';
import { inWarehouseScope } from '../security/warehouseAccess';
import { normalizeStockSlipType } from '../services/stockService';
import { hasStockOutsideScope, preserveOpeningStock, productsInWarehouses, selectStockVariant, stockAtWarehouse } from '../services/warehouseStock';
// 2026-12-17: SERİ / LOT — manuel stok fişleri ve transferler de seri/lot izi taşır
// (Logo Cloud "Malzeme Fişlerinde Seri/Lot Bilgileri" uyarlaması). Doğrulama
// fatura/irsaliye ile AYNI saf servisten gelir.
import {
  validateSerialLotLine,
  cleanSerialLotFields,
  deriveSerialLotLedger,
  availableSerialNumbers,
  lotBalanceMap,
  suggestExpiryDate,
  type SerialLotFields,
} from '../services/serialLotService';

export const productsRouter = Router();

productsRouter.use(requireAuth);
productsRouter.use(resolveTenant);

/**
 * 2026-12-17: Manuel stok fişi / transfer için satırın seri/lot alanlarını
 * doğrular ve harekete yazılacak temiz alanları döner.
 *  - Takipsiz ürün: verilen varsa temizlenip taşınır (zorunluluk YOK).
 *  - Takip açık: `validateSerialLotLine` — girişte mükerrer seri reddedilir,
 *    çıkışta stokta olan seri ve yeterli lot bakiyesi gerekir.
 *  - Raf ömrü tanımlıysa ve SKT verilmediyse SKT önerisi üretilir.
 */
function serialLotMovementFields(
  draft: import('../db/schema').DatabaseState,
  tenantId: string,
  product: Product,
  variantId: string | undefined,
  input: SerialLotFields & { quantity: number },
  direction: 'IN' | 'OUT',
): SerialLotFields {
  const tracked = product.trackSerial === true || product.trackLot === true;
  if (!tracked) return cleanSerialLotFields(input);
  const ledger = deriveSerialLotLedger(draft.stockMovements || [], tenantId);
  const available = product.trackSerial ? availableSerialNumbers(ledger, product.id, variantId) : [];
  const lotBalances = product.trackLot ? lotBalanceMap(ledger, product.id, variantId) : undefined;
  const check = validateSerialLotLine(product, input, available, direction, lotBalances);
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

// List all products (Tenant Isolated)
productsRouter.get('/', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req, res) => {
  const { groupId, warehouseId, search, criticalOnly } = req.query;
  const db = storage.getState();
  const tenantId = resolveRequestTenantId(req);
  
  const selected = typeof warehouseId === 'string' && warehouseId !== 'ALL' ? warehouseId : undefined;
  let list = productsInWarehouses(db, tenantId, selected);

  if (groupId && groupId !== 'ALL') {
    list = list.filter(p => p.groupId === groupId);
  }

  if (criticalOnly === 'true') {
    list = list.filter(p => p.currentStock <= p.criticalStock);
  }

  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter(p =>
      p.name.toLowerCase().includes(q) ||
      p.code.toLowerCase().includes(q) ||
      (p.barcode ?? '').includes(q)
    );
  }

  res.json({ success: true, products: list });
});

// Barcode Lookup (for POS & Scanner - Tenant Isolated)
productsRouter.get('/barcode/:barcode', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req, res) => {
  const db = storage.getState();
  const tenantId = resolveRequestTenantId(req);
  const product = productsInWarehouses(db, tenantId).find(p => p.barcode === req.params.barcode && p.active);
  if (!product) {
    return res.status(404).json({ success: false, message: 'Barkoda ait aktif ürün bulunamadı.' });
  }
  res.json({ success: true, product });
});

// Get Product Groups & Warehouses (Tenant Isolated)
productsRouter.get('/meta/groups-warehouses', (req, res) => {
  const db = storage.getState();
  const tenantId = resolveRequestTenantId(req);
  
  // 2026-10-17: Sahiplik kimlik dizesinden ÇIKARILAMAZ. Eski filtre
  // (`w.id.includes(tenantId) || tenantId === 'tnt-isbey' || w.isDefault`)
  // hem her firmaya varsayılan depoyu açıyor hem de `warehouses` boş kalınca
  // `db.warehouses`'a (TÜM firmalar) düşüyordu. Tek kaynak: sahiplik alanı.
  const warehouses = writableWarehouses(db.warehouses, tenantId);

  res.json({
    success: true,
    groups: db.productGroups,
    warehouses,
  });
});

productsRouter.get('/:id/prices', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req, res) => {
  const db = storage.getState();
  const tenantId = resolveRequestTenantId(req);
  const product = productsInWarehouses(db, tenantId).find(p => p.id === req.params.id);
  const variantId = typeof req.query.variantId === 'string' ? req.query.variantId || undefined : undefined;
  const customerId = typeof req.query.customerId === 'string' ? req.query.customerId : undefined;
  const variant = variantId ? product?.variants?.find(v => v.id === variantId) : undefined;
  if (!product || (variantId && !variant)) {
    return res.status(404).json({ success: false, message: 'Ürün veya varyant bulunamadı.' });
  }
  const canReadInvoices = hasRequestPermission(req, PERMISSIONS.INVOICES_VIEW)
    && menuAllowsView(req.user.allowedMenuIds, 'faturalar') && serviceAllowsView(req.user.serviceMenuIds, 'faturalar');
  res.json({
    success: true,
    ...productCardPrices(product, variant, db.priceLists || [], tenantId),
    history: canReadInvoices ? lastProductPrices(db.invoices, tenantId, product.id, variantId, customerId) : null,
  });
});

// Get Single Product & Movements (Tenant Isolated & IDOR Protected)
productsRouter.get('/:id', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req, res) => {
  const db = storage.getState();
  const tenantId = resolveRequestTenantId(req);
  const product = productsInWarehouses(db, tenantId).find(p => p.id === req.params.id);
  if (!product) {
    return res.status(404).json({ success: false, message: 'Stok kartı bulunamadı.' });
  }

  const movements = db.stockMovements
    .filter(m => m.productId === product.id && isOwnedBy(m, tenantId) && inWarehouseScope(tenantId, m.warehouseId))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  res.json({ success: true, product, movements });
});

/**
 * 2026-10-12: Varyant girdilerini sunucu tarafında temizler.
 *
 * Neden gerekli: istemci `variants` dizisini olduğu gibi gönderir. Geçersiz
 * girdiler (boş varyant kimliği, sayı olmayan stok/fiyat) diske yazılırsa stok
 * raporu ve belge satırı bozulur. Yalnızca geçerli girdiler alınır.
 *
 * @param variantOptionIds Ürünün kullandığı özellik kimlikleri.
 * @param options Tenant'ın varyant özellik tanımları (atıf doğrulama için).
 */
function sanitizeProductVariants(
  input: unknown,
  variantOptionIds: string[],
  options: import('../db/schema').VariantOption[]
): import('../db/schema').ProductVariant[] {
  if (!Array.isArray(input) || variantOptionIds.length === 0) return [];
  const byId = new Map(options.map(o => [o.id, o]));
  const seen = new Set<string>();
  const out: import('../db/schema').ProductVariant[] = [];
  const now = new Date().toISOString();

  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const v = raw as Record<string, unknown>;
    const attrs = Array.isArray(v.attributes) ? v.attributes : [];
    // Her seçili özelliğe GEÇERLİ bir değer atanmalı; eksik/hatalı atıf varsa
    // satır atlanır (sessizce bozuk varyant yazılmaz).
    const cleanAttrs: Array<{ optionId: string; valueId: string }> = [];
    let valid = true;
    for (const optionId of variantOptionIds) {
      const found = attrs.find(
        (a: any) => a && typeof a === 'object' && a.optionId === optionId && typeof a.valueId === 'string'
      ) as { optionId: string; valueId: string } | undefined;
      const opt = byId.get(optionId);
      if (!found || !opt || !opt.values.some(val => val.id === found.valueId)) {
        valid = false;
        break;
      }
      cleanAttrs.push({ optionId, valueId: found.valueId });
    }
    if (!valid) continue;

    const key = cleanAttrs.map(a => `${a.optionId}=${a.valueId}`).join('|');
    if (seen.has(key)) continue;
    seen.add(key);

    const stock = Number(v.currentStock);
    const sale = v.salePrice === undefined || v.salePrice === null || v.salePrice === '' ? undefined : Number(v.salePrice);
    const purchase = v.purchasePrice === undefined || v.purchasePrice === null || v.purchasePrice === '' ? undefined : Number(v.purchasePrice);
    const barcode = typeof v.barcode === 'string' && v.barcode.trim() ? v.barcode.trim() : undefined;
    const name = typeof v.name === 'string' && v.name.trim()
      ? v.name.trim()
      : cleanAttrs.map(a => byId.get(a.optionId)?.values.find(val => val.id === a.valueId)?.name || '').filter(Boolean).join(' / ');
    const imageUrl = typeof v.imageUrl === 'string' && v.imageUrl.trim() ? v.imageUrl.trim() : undefined;

    out.push({
      id: typeof v.id === 'string' && v.id.trim() ? v.id.trim() : `var-${Date.now()}-${out.length}`,
      attributes: cleanAttrs,
      name: name || `Varyant ${out.length + 1}`,
      barcode,
      currentStock: Number.isFinite(stock) ? Math.max(0, stock) : 0,
      salePrice: sale !== undefined && Number.isFinite(sale) ? sale : undefined,
      purchasePrice: purchase !== undefined && Number.isFinite(purchase) ? purchase : undefined,
      salePrices: sanitizeProductPrices(v.salePrices),
      imageUrl,
      active: v.active !== false,
      createdAt: typeof v.createdAt === 'string' ? v.createdAt : now,
      updatedAt: now,
    });
    if (out.length >= 200) break;
  }
  return out;
}

/**
 * 2026-10-12: Fiyat listesi girdilerini sunucu tarafında temizler.
 *
 * Neden gerekli: istemci `salePrices` dizisini olduğu gibi gönderir. Geçersiz
 * girdiler (boş `priceListId`, sayı olmayan fiyat) diske yazılırsa belge satırı
 * `NaN` fiyatla hesaplanır ve fatura tutarı bozulur. Bu yüzden yalnızca geçerli
 * girdiler alınır; aynı listeye ait tekrar eden kayıtlar son değerle tekilleşir.
 */
function sanitizeProductPrices(input: unknown): ProductPriceEntry[] {
  if (!Array.isArray(input)) return [];
  const byList = new Map<string, ProductPriceEntry>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const priceListId = typeof entry.priceListId === 'string' ? entry.priceListId.trim() : '';
    if (!priceListId) continue;

    const sale = Number(entry.salePrice);
    if (!Number.isFinite(sale)) continue;

    const discount = Number(entry.discountRate);
    const purchase = Number(entry.purchasePrice);

    byList.set(priceListId, {
      priceListId,
      salePrice: sale,
      discountRate: Number.isFinite(discount) ? discount : undefined,
      purchasePrice: Number.isFinite(purchase) ? purchase : undefined,
      updatedAt: new Date().toISOString(),
    });
  }
  return [...byList.values()];
}

// Read-only price quotes are always tenant/warehouse scoped.
productsRouter.post('/:id/price-quote', requirePermission(PERMISSIONS.PRODUCTS_VIEW), async (req, res) => {
  const db = storage.getState();
  const tenantId = resolveRequestTenantId(req);
  const product = productsInWarehouses(db, tenantId).find(p => p.id === req.params.id);
  if (!product) return res.status(404).json({ success: false, message: 'Ürün bulunamadı.' });
  const { basis, currency, date, exchangeRate, quantity, warehouseId, variantId, periodStart, purchase, customerId } = req.body;
  if (!priceBases.some(p => p[0] === basis) || !priceCurrencies.includes(currency) || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)
    || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date
    || !Number.isFinite(Number(exchangeRate)) || Number(exchangeRate) <= 0 || (quantity !== undefined && (!Number.isFinite(Number(quantity)) || !(Number(quantity)>0)))) {
    return res.status(400).json({ success:false, message:'Fiyat kaynağı, para birimi, tarih ve kur bilgilerini kontrol edin.' });
  }
  try {
    if(variantId && !product.variants?.some(v=>v.id===variantId && v.active!==false))return res.status(404).json({success:false,message:'Varyant bulunamadı.'});
    if(warehouseId) assertOwnedWarehouse(db.warehouses, warehouseId, tenantId);
    const history = basis.startsWith('LAST_') || basis === 'AVERAGE' || basis === 'PERIOD_AVERAGE';
    if (history && (!hasRequestPermission(req, PERMISSIONS.INVOICES_VIEW)
      || !menuAllowsView(req.user.allowedMenuIds, 'faturalar') || !serviceAllowsView(req.user.serviceMenuIds, 'faturalar'))) {
      return res.status(403).json({ success: false, message: 'Fiyat geçmişi için fatura görüntüleme yetkisi gerekir.' });
    }
    const scopedCustomerId = typeof customerId === 'string' ? customerId.trim() : '';
    if (basis.startsWith('LAST_') && customerId != null && customerId !== ''
      && (!scopedCustomerId || !(db.customers || []).some(c => c.id === scopedCustomerId && !c.deletedAt && isOwnedBy(c, tenantId)))) {
      return res.status(404).json({ success: false, message: 'Cari bulunamadı.' });
    }
    const sourceRates: Record<string, number> = {};
    if (req.body.sourceRates !== undefined) {
      const input = req.body.sourceRates;
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.entries(input).some(([key, value]) =>
        !['USD', 'EUR', 'GBP'].includes(key) || typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) {
        return res.status(400).json({ success: false, message: 'Kaynak döviz kurlarını kontrol edin.' });
      }
      Object.assign(sourceRates, input);
    }
    const quoteOptions = { basis: basis as PriceBasis, currency: currency as PriceCurrency, date, exchangeRate: Number(exchangeRate),
      quantity: Number(quantity) || 1, warehouseId, variantId, periodStart, purchase: purchase === true, customerId: scopedCustomerId || undefined, sourceRates };
    // Ortalama ve maliyet hesabında birden çok kaynak döviz gerekebilir.
    // Her desteklenen dövizi en fazla bir kez ekle, bulunamayan kurda işlemi durdur.
    for (;;) {
      try {
        const quote = resolveProductPrice(db, tenantId, product, quoteOptions);
        return res.json({ success: true, ...quote });
      } catch (error: any) {
        if (error?.code !== 'RATE_REQUIRED' || !error.currency) throw error;
        const code = error.currency;
        const needed = sourceRates[code] ? undefined : await getRequiredRates(HizliConnectService, [code]);
        if (!needed?.ok || !needed.rates[code]) {
          return res.status(422).json({ success: false, code: 'RATE_UNAVAILABLE', currency: code, message: 'Günlük döviz kuru alınamadı.' });
        }
        sourceRates[code] = needed.rates[code];
      }
    }
  } catch(error:any){return res.status(error.statusCode||422).json({success:false,message:error.message});}
});

// Create Product
productsRouter.post('/', requirePermission(PERMISSIONS.PRODUCTS_CREATE), async (req, res) => {
  const { barcode, code, name, groupId, unit, purchasePrice, salePrice, salePrices, variantOptionIds, variants, vatRate, criticalStock, warehouseId, description, imageUrl, initialStock } = req.body;

  // 2026-10-12: Satış fiyatı artık YALNIZCA `salePrice` değildir — ürün yalnız
  // fiyat listesi fiyatlarıyla da tanımlanabilir (taban fiyat 0 kalabilir).
  // Eski kapı `!salePrice` idi ve `salePrice: 0` + dolu `salePrices` kombinasyonunu
  // reddediyordu; bu, "fiyatı yalnız listeden gelen" ürünü imkânsız kılıyordu.
  // Zorunluluk şimdi "iki fiyat kanalından en az biri dolu" biçimindedir.
  const hasBasePrice = salePrice !== undefined && salePrice !== null && salePrice !== '' && Number.isFinite(Number(salePrice));
  const existingPrices = sanitizeProductPrices(salePrices);
  let priceDefinitions;
  try { priceDefinitions = req.body.priceDefinitions === undefined ? undefined : validatePriceDefinitions(req.body.priceDefinitions); }
  catch (error) { return res.status(400).json({ success: false, message: (error as Error).message }); }
  if (!name || (!hasBasePrice && existingPrices.length === 0 && !req.body.newSalePrices?.length && !priceDefinitions?.some(p => p.kind === 'SALE'))) {
    return res.status(400).json({ success: false, message: 'Ürün adı ve en az bir satış fiyatı (taban veya fiyat listesi) zorunludur.' });
  }

  try {
    const newProduct = await storage.runTransaction(draft => {
      const nextNum = draft.products.length + 1;
      const productCode = code || `STK-${String(nextNum).padStart(3, '0')}`;
      const productBarcode = barcode || `869${Date.now().toString().slice(-10)}`;

      const group = draft.productGroups.find(g => g.id === groupId);
      const tenantId = resolveRequestTenantId(req);
      // 2026-12-22: Kategori bu firmaya ait olmalı (IDOR + sessiz geçersiz yazım yok).
      const validCategoryId = assertOwnedCategoryId(draft, req.body.categoryId, tenantId);
      // 2026-10-17: Depo seçimi ZORUNLU ve sahiplik doğrulanır. Eski hâlde
      // `|| draft.warehouses[0]` ile başka firmanın deposu sessizce atanıyor,
      // hiç depo yoksa `product.warehouseId` tanımsız kalıyordu.
      const warehouse = assertOwnedWarehouse(draft.warehouses, warehouseId, tenantId);

      // 2026-10-12: Varyant özellikleri tenant'a ait olmalı (IDOR koruması).
      // Geçersiz/başka firmaya ait özellik kimliği sessizce ATILIR — varyant
      // satırı tanımsız özellikle yazılmaz.
      const tenantOptions = (draft.variantOptions || []).filter(
        o => o.tenantId === tenantId || (tenantId === 'tnt-isbey' && !o.tenantId)
      );
      const cleanOptionIds = Array.isArray(variantOptionIds)
        ? [...new Set(variantOptionIds.filter(id => typeof id === 'string' && tenantOptions.some(o => o.id === id && o.active !== false)))]
        : [];
      const cleanVariants = sanitizeProductVariants(variants, cleanOptionIds, tenantOptions);
      const prices = [...existingPrices, ...addProductPrices(draft, tenantId, req.body.newSalePrices)];

      const product: Product = {
        id: `prd-${Date.now()}`,
        tenantId,
        barcode: productBarcode,
        code: productCode,
        name,
        groupId: groupId || draft.productGroups[0]?.id || 'grp-1',
        groupName: group?.name || 'Genel',
        unit: unit || 'Adet',
        priceDefinitions,
        purchasePrice: Number(purchasePrice) || 0,
        // 2026-10-12: Taban satış fiyatı verilmediyse liste fiyatlarının EN
        // DÜŞÜĞÜ taban kabul edilir. `salePrice`'ı hâlâ doğrudan okuyan yerler
        // (POS, raporlar, mobil, stok değerleme) 0 görürse bedava satış riski
        // doğar; bu yüzden 0 bırakmak yerine güvenli bir taban türetilir.
        salePrice: hasBasePrice
          ? Number(salePrice)
          : (prices.length ? Math.min(...prices.map(p => p.salePrice)) : 0),
        salePrices: prices.length > 0 ? prices : undefined,
        // 2026-10-12: Varyantlı üründe açılış stoğu VARYANT satırlarından gelir;
        // ürün `initialStock` alanı varyant varsa YOK SAYILIR (çift sayım olmaz).
        variantOptionIds: cleanOptionIds.length > 0 ? cleanOptionIds : undefined,
        variants: cleanVariants.length > 0 ? cleanVariants : undefined,
        vatRate: Number(vatRate) !== undefined ? Number(vatRate) : 20,
        criticalStock: Number(criticalStock) || 5,
        currentStock: cleanVariants.length > 0
          ? cleanVariants.reduce((s, v) => s + (Number(v.currentStock) || 0), 0)
          : (Number(initialStock) || 0),
        // Kapı yukarıda garantiledi: `warehouse` burada HER ZAMAN tanımlı.
        warehouseId: warehouse.id,
        warehouseName: warehouse.name,
        // 2026-12-16: sınıflandırma + seri/lot bayrakları (Logo Cloud uyarlaması).
        ...(typeof req.body.brand === 'string' && req.body.brand.trim() ? { brand: req.body.brand.trim() } : {}),
        ...(typeof req.body.model === 'string' && req.body.model.trim() ? { model: req.body.model.trim() } : {}),
        ...(typeof req.body.sku === 'string' && req.body.sku.trim() ? { sku: req.body.sku.trim() } : {}),
        ...(validCategoryId ? { categoryId: validCategoryId } : {}),
        ...(req.body.trackSerial === true ? { trackSerial: true } : {}),
        ...(req.body.trackLot === true ? { trackLot: true } : {}),
        ...(req.body.allowNegativeStockSale === true ? { allowNegativeStockSale: true } : {}),
        // 2026-12-17: raf ömrü (gün) — Logo Cloud "Raf Ömrü (gün)" (eklemeli).
        ...(Number.isFinite(Number(req.body.shelfLifeDays)) && Number(req.body.shelfLifeDays) > 0
          ? { shelfLifeDays: Math.round(Number(req.body.shelfLifeDays)) } : {}),
        // 2026-12-17: ürün oranları (eklemeli; yalnız verilmişse yazılır).
        ...(['withholdingRate', 'discount1', 'discount2', 'discount3', 'discount4', 'discount5'].reduce((acc, key) => {
          const v = req.body[key];
          if (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) (acc as any)[key] = Number(v);
          return acc;
        }, {}) as Record<string, number>),
        ...(req.body.vatExempt !== undefined ? { vatExempt: req.body.vatExempt === true } : {}),
        description: description || '',
        imageUrl: imageUrl || undefined,
        active: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      draft.products.push(product);

      // 2026-10-12: Varyantlı üründe açılış stoğu VARYANT başına hareketle
      // kurulur. NEDEN: `recalculateBalances` varyant stoğunu hareketlerden
      // hesaplar; varyant satırındaki sayı tek başına yetmez (ilk belgede
      // varyant stoğu sıfırlanırdı). Varyant YOKSA mevcut davranış korunur.
      if (product.variants && product.variants.length > 0) {
        const now = new Date().toISOString();
        const dateStr = now.split('T')[0];
        for (const v of product.variants) {
          const qty = Number(v.currentStock) || 0;
          if (qty <= 0) continue;
          const movement: StockMovement = {
            id: `sm-${Date.now()}-${v.id}`,
            ...stockMovementOwnedFields(tenantId, warehouse),
            productId: product.id,
            variantId: v.id,
            variantName: v.name,
            productCode: product.code,
            productName: product.name,
            documentNo: `DEV-${new Date().getFullYear()}-001`,
            documentType: 'ADJUSTMENT',
            movementType: 'COUNT_ADJUSTMENT',
            quantity: qty,
            direction: 'IN',
            unitPrice: product.purchasePrice,
            totalAmount: qty * product.purchasePrice,
            date: dateStr,
            notes: `Açılış Devir Stoğu (${v.name})`,
            userId: req.user?.id || 'admin',
            createdAt: now,
          };
          draft.stockMovements.push(movement);
        }
      } else if (Number(initialStock) > 0) {
        // If initial stock provided, create opening stock movement
        const movement: StockMovement = {
          id: `sm-${Date.now()}`,
          ...stockMovementOwnedFields(tenantId, warehouse),
          productId: product.id,
          productCode: product.code,
          productName: product.name,
          documentNo: `DEV-${new Date().getFullYear()}-001`,
          documentType: 'ADJUSTMENT',
          movementType: 'COUNT_ADJUSTMENT',
          quantity: Number(initialStock),
          direction: 'IN',
          unitPrice: product.purchasePrice,
          totalAmount: Number(initialStock) * product.purchasePrice,
          date: new Date().toISOString().split('T')[0],
          notes: 'Açılış Devir Stoğu',
          userId: req.user?.id || 'admin',
          createdAt: new Date().toISOString(),
        };
        draft.stockMovements.push(movement);
      }

      return product;
    });

    storage.addAuditLog({
      userId: req.user?.id || 'admin',
      username: req.user?.username || 'admin',
      action: 'CREATE',
      module: 'STOCK',
      documentNo: newProduct.code,
      ipAddress: req.ip || '127.0.0.1',
      details: `Yeni stok kartı eklendi: ${newProduct.name} (${newProduct.code})`,
    });

    res.json({ success: true, product: newProduct, message: 'Stok kartı kaydedildi.' });
  } catch (err: any) {
    res.status(err.statusCode || 400).json({ success: false, code: err.code, message: err.message });
  }
});

// Update Product
productsRouter.put('/:id', requirePermission(PERMISSIONS.PRODUCTS_UPDATE), async (req, res) => {
  const { id } = req.params;
  const updateData = req.body;
  if (updateData.newSalePrices?.length && !hasRequestPermission(req, PERMISSIONS.PRODUCTS_CREATE)) {
    return res.status(403).json({ success: false, message: 'Yeni fiyat listesi oluşturma yetkiniz yok.' });
  }

  try {
    const updated = await storage.runTransaction(draft => {
      const tenantId = resolveRequestTenantId(req);
      const product = draft.products.find(p => p.id === id && isOwnedBy(p, tenantId));
      if (!product) throw new Error('Stok kartı bulunamadı.');
      if (!inWarehouseScope(tenantId, product.warehouseId)) assertOwnedWarehouse(draft.warehouses, product.warehouseId, tenantId);
      if (Array.isArray(updateData.variants) && hasStockOutsideScope(draft, tenantId, product.id)) {
        throw new WarehouseGateError({ ok: false, code: 'WAREHOUSE_ACCESS_DENIED',
          message: 'Varyantları düzenlemek için ürünün stok hareketi bulunan tüm depolarında yetkiniz olmalıdır.' });
      }

      const group = draft.productGroups.find(g => g.id === updateData.groupId);
      // 2026-10-17: `warehouseId` KISMİ güncellemede opsiyoneldir. Gönderildiyse
      // sahipliği DOĞRULANIR (yabancı depoya bağlanamaz); hiç gönderilmediyse
      // ürünün mevcut deposu korunur. Eski hâlde filtre yoktu: başka firmanın
      // depo kimliği gönderilerek ürün oraya bağlanabiliyordu.
      let warehouse = product.warehouseId
        ? draft.warehouses.find(w => w.id === product.warehouseId && isOwnedBy(w, tenantId))
        : undefined;
      if (updateData.warehouseId !== undefined && updateData.warehouseId !== null && updateData.warehouseId !== '') {
        const target = assertOwnedWarehouse(draft.warehouses, updateData.warehouseId, tenantId);
        if (target.id !== product.warehouseId) preserveOpeningStock(draft, tenantId, product, req.user.id, warehouse?.id || target.id);
        warehouse = target;
      }

      // 2026-10-12: Varyant stok farkı için ÖNCEKİ değerler (`Object.assign`
      // öncesi snapshot). Ürün kartından varyant stoğu değiştirilirse fark,
      // düzeltme hareketiyle deftere işlenir; yoksa `recalculateBalances`
      // ilk belgede değişimi silerdi.
      const beforeVariantStock = new Map(
        ((product.variants || []) as import('../db/schema').ProductVariant[]).map(v => [v.id, Number(v.currentStock) || 0])
      );

      // 2026-10-12: `salePrices` ham gövdeyle yazılamaz — geçersiz girdiler
      // (boş priceListId, sayı olmayan fiyat) NaN tutar üretir. POST ile aynı
      // temizleyiciden geçirilir. Alan HİÇ gönderilmediyse mevcut fiyatlar
      // korunur (kısmi güncelleme `salePrices`'ı silmez); boş dizi gönderilirse
      // tüm liste fiyatları kaldırılır.
      const extraPrices = addProductPrices(draft, tenantId, updateData.newSalePrices);
      const sanitizedPrices = updateData.salePrices !== undefined
        ? sanitizeProductPrices(updateData.salePrices)
        : product.salePrices || [];
      const prices = [...sanitizedPrices, ...extraPrices];

      // 2026-10-12: Varyant güncellemesi. `variantOptionIds` HİÇ gönderilmediyse
      // mevcut varyant yapısı korunur; boş dizi gönderilirse varyantlar TAMAMEN
      // kaldırılır (ürün varyantsız olur). `variants` gönderildiyse temizlenir.
      const tenantOptions = (draft.variantOptions || []).filter(
        o => o.tenantId === tenantId || (tenantId === 'tnt-isbey' && !o.tenantId)
      );
      let nextOptionIds: string[] | undefined;
      let nextVariants: import('../db/schema').ProductVariant[] | undefined;
      let variantsTouched = false;
      if (updateData.variantOptionIds !== undefined) {
        variantsTouched = true;
        const rawIds: unknown[] = Array.isArray(updateData.variantOptionIds) ? updateData.variantOptionIds : [];
        nextOptionIds = [...new Set(
          rawIds.filter((id): id is string => typeof id === 'string' && tenantOptions.some(o => o.id === id && o.active !== false))
        )];
        nextVariants = sanitizeProductVariants(updateData.variants, nextOptionIds, tenantOptions);
      } else if (updateData.variants !== undefined) {
        variantsTouched = true;
        nextOptionIds = product.variantOptionIds || [];
        nextVariants = sanitizeProductVariants(updateData.variants, nextOptionIds, tenantOptions);
      }

      Object.assign(product, {
        // 2026-10-17 GÜVENLİK: Ham gövde (`...updateData`) YAYILMAZ — yalnız
        // izin verilen alanlar. Eski hâlde gövde doğrudan ürüne yayıldığı için
        // istemci `tenantId` göndererek ürünü BAŞKA firmaya taşıyabiliyor,
        // `warehouseId: ''` göndererek mevcut depo bağını silebiliyordu
        // (ikisi de yazma IDOR'u / veri kaybı).
        barcode: typeof updateData.barcode === 'string' ? updateData.barcode : product.barcode,
        code: typeof updateData.code === 'string' ? updateData.code : product.code,
        name: typeof updateData.name === 'string' ? updateData.name : product.name,
        groupId: typeof updateData.groupId === 'string' ? updateData.groupId : product.groupId,
        unit: typeof updateData.unit === 'string' ? updateData.unit : product.unit,
        description: updateData.description !== undefined ? updateData.description : product.description,
        imageUrl: updateData.imageUrl !== undefined ? updateData.imageUrl : product.imageUrl,
        // Sahiplik ve depo bağı SUNUCU kararıdır; gövdeden ASLA yazılmaz.
        tenantId: product.tenantId,
        warehouseId: warehouse ? warehouse.id : product.warehouseId,
        groupName: group ? group.name : product.groupName,
        warehouseName: warehouse ? warehouse.name : product.warehouseName,
        priceDefinitions: updateData.priceDefinitions === undefined ? product.priceDefinitions : validatePriceDefinitions(updateData.priceDefinitions),
        purchasePrice: Number(updateData.purchasePrice ?? product.purchasePrice),
        salePrice: Number(updateData.salePrice ?? product.salePrice),
        salePrices: prices.length ? prices : undefined,
        variantOptionIds: variantsTouched
          ? (nextOptionIds && nextOptionIds.length > 0 ? nextOptionIds : undefined)
          : product.variantOptionIds,
        // Varyant kaldırılırsa `variants` undefined olur; ürün varyantsız olur
        // ve `currentStock` mevcut değerinde kalır (stok hareketleri korunur).
        variants: variantsTouched
          ? (nextVariants && nextVariants.length > 0 ? nextVariants : undefined)
          : product.variants,
        vatRate: Number(updateData.vatRate ?? product.vatRate),
        criticalStock: Number(updateData.criticalStock ?? product.criticalStock),
        // 2026-12-16: sınıflandırma + seri/lot bayrakları (Logo Cloud uyarlaması).
        brand: updateData.brand !== undefined ? (typeof updateData.brand === 'string' && updateData.brand.trim() ? updateData.brand.trim() : undefined) : product.brand,
        model: updateData.model !== undefined ? (typeof updateData.model === 'string' && updateData.model.trim() ? updateData.model.trim() : undefined) : product.model,
        sku: updateData.sku !== undefined ? (typeof updateData.sku === 'string' && updateData.sku.trim() ? updateData.sku.trim() : undefined) : product.sku,
        categoryId: updateData.categoryId !== undefined
          ? (assertOwnedCategoryId(draft, updateData.categoryId, tenantId) || undefined)
          : product.categoryId,
        trackSerial: updateData.trackSerial !== undefined ? updateData.trackSerial === true : product.trackSerial,
        trackLot: updateData.trackLot !== undefined ? updateData.trackLot === true : product.trackLot,
        allowNegativeStockSale: updateData.allowNegativeStockSale !== undefined ? updateData.allowNegativeStockSale === true : product.allowNegativeStockSale,
        // 2026-12-17: raf ömrü (gün) — verilmişse sayıya çevrilir; boş/null temizler.
        shelfLifeDays: updateData.shelfLifeDays === undefined
          ? product.shelfLifeDays
          : (updateData.shelfLifeDays === null || updateData.shelfLifeDays === '' ? undefined
            : (Number.isFinite(Number(updateData.shelfLifeDays)) && Number(updateData.shelfLifeDays) > 0
              ? Math.round(Number(updateData.shelfLifeDays)) : product.shelfLifeDays)),
        // 2026-12-17: ürün oranları (eklemeli; verilmemişse mevcut korunur).
        ...(['withholdingRate', 'discount1', 'discount2', 'discount3', 'discount4', 'discount5'].reduce((acc, key) => {
          if (updateData[key] === undefined) return acc;
          const v = updateData[key];
          (acc as any)[key] = v === null || v === '' ? undefined : (Number.isFinite(Number(v)) ? Number(v) : product[key as keyof typeof product]);
          return acc;
        }, {} as Record<string, number | undefined>)) as Record<string, number | undefined>,
        vatExempt: updateData.vatExempt !== undefined ? updateData.vatExempt === true : product.vatExempt,
        updatedAt: new Date().toISOString(),
      });

      // Varyantlı üründe ürün stoğu = varyant toplamıdır.
      if (Array.isArray(product.variants) && product.variants.length > 0) {
        product.currentStock = product.variants.reduce((s, v) => s + (Number(v.currentStock) || 0), 0);
      }

      // 2026-10-12: Varyant stok FARKI için düzeltme hareketi. Ürün kartından
      // varyant stoğu değiştirilirse fark deftere işlenir; yoksa
      // `recalculateBalances` ilk belgede değişimi SİLERDİ. Yeni varyant
      // (önceden yoktu) için TAMAMI açılış sayılır.
      if (variantsTouched && Array.isArray(product.variants) && product.variants.length > 0) {
        const now = new Date().toISOString();
        const dateStr = now.split('T')[0];
        for (const v of product.variants as import('../db/schema').ProductVariant[]) {
          const before = beforeVariantStock.get(v.id);
          const after = Number(v.currentStock) || 0;
          const diff = before === undefined ? after : after - before;
          if (!Number.isFinite(diff) || diff === 0) continue;
          // 2026-10-17: Varyant farkı deftere YAZILMAK ZORUNDA; yazılmazsa
          // `recalculateBalances` değişimi siler. Depo yoksa hareket
          // kaydedilemez → sessizce `'wh-1'`e yazmak yerine AÇIK HATA verilir
          // (aksi hâlde stok değişimi ya kaybolur ya yabancı depoya düşer).
          if (!warehouse) {
            throw new WarehouseGateError({
              ok: false,
              code: 'WAREHOUSE_ID_REQUIRED',
              message: 'Varyant stoğu değiştirilemez: bu ürünün bağlı olduğu geçerli bir depo yok. Lütfen önce depo tanımlayıp ürünü bir depoya bağlayın.',
            });
          }
          draft.stockMovements.push({
            id: `sm-${Date.now()}-${v.id}`,
            ...stockMovementOwnedFields(tenantId, warehouse),
            productId: product.id,
            variantId: v.id,
            variantName: v.name,
            productCode: product.code,
            productName: product.name,
            documentNo: `DUZ-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`,
            documentType: 'ADJUSTMENT',
            movementType: 'COUNT_ADJUSTMENT',
            quantity: Math.abs(diff),
            direction: diff > 0 ? 'IN' : 'OUT',
            unitPrice: product.purchasePrice,
            totalAmount: Math.abs(diff) * product.purchasePrice,
            date: dateStr,
            notes: before === undefined
              ? `Varyant açılış stoğu (${v.name})`
              : `Varyant stok düzeltmesi (${v.name}): ${before} → ${after}`,
            userId: req.user?.id || 'admin',
            createdAt: now,
          });
        }
      }

      return product;
    });

    storage.addAuditLog({
      userId: req.user?.id || 'admin',
      username: req.user?.username || 'admin',
      action: 'UPDATE',
      module: 'STOCK',
      documentNo: updated.code,
      ipAddress: req.ip || '127.0.0.1',
      details: `Stok kartı güncellendi: ${updated.name}`,
    });

    res.json({ success: true, product: updated, message: 'Stok kartı güncellendi.' });
  } catch (err: any) {
    res.status(err.statusCode || 400).json({ success: false, code: err.code, message: err.message });
  }
});

// Direct Stock In / Out Adjustment (Stok Hareketi Giriş / Çıkış)
productsRouter.post('/adjust', requirePermission(PERMISSIONS.WAREHOUSES_UPDATE), async (req, res) => {
  const { productId, variantId, warehouseId, type, quantity, unitPrice, notes } = req.body;
  const qty = Number(quantity);
  // 2026-12-30: Malzeme fişi türü verilirse yönü fiş belirler (type gönderilse bile).
  let slip: ReturnType<typeof normalizeStockSlipType>;
  try { slip = normalizeStockSlipType(req.body.slipType); }
  catch (err: any) { return res.status(400).json({ success: false, message: err.message }); }
  const effectiveType = slip ? slip.direction : type;

  if (!productId || !Number.isFinite(qty) || qty <= 0 || !['IN', 'OUT'].includes(effectiveType)) {
    return res.status(400).json({ success: false, message: 'Geçerli bir ürün ve miktar giriniz.' });
  }

  // 2026-10-17: Depo ve ürün sahipliği DOĞRULANIR. Eski hâlde
  // `draft.warehouses.find(...) || draft.warehouses[0]` fallback'i, depo seçimi
  // boş/geçersizse BAŞKA firmanın deposuna yazıyordu; hareket `tenantId` de
  // taşımadığı için sahipsiz doğuyordu (bkz. security/tenantOwnership.ts).
  const tenantId = resolveRequestTenantId(req);

  try {
    // Ön doğrulama: transaction açmadan hızlı reddet (boş/geçersiz/yabancı depo).
    assertOwnedWarehouse(storage.getState().warehouses, warehouseId, tenantId);
    const movement = await storage.runTransaction(draft => {
      const product = draft.products.find(p => p.id === productId && isOwnedBy(p, tenantId));
      if (!product) throw new Error('Ürün bulunamadı.');

      // Kapı transaction İÇİNDE yeniden doğrulanır: ön okuma ile yazım arasında
      // depo silinmiş/pasife alınmış olabilir. Fallback YOK — seçim yoksa hata.
      const warehouse = assertOwnedWarehouse(draft.warehouses, warehouseId, tenantId);
      const variant = selectStockVariant(product, variantId);
      const isOut = effectiveType === 'OUT';
      const available = isOut ? stockAtWarehouse(draft, tenantId, product, warehouse.id, variant?.id) : 0;
      if (isOut && available < qty) throw new Error(`Seçilen depoda yetersiz stok. Mevcut: ${available} ${product.unit}.`);
      preserveOpeningStock(draft, tenantId, product, req.user.id);

      // 2026-12-17: SERİ / LOT — takipli üründe manuel giriş/çıkış da seri/lot
      // zorunluluğuna tabidir (Logo Cloud "sarf, fire, sayım fazlası/eksiği").
      // Takipsiz üründe no-op: mevcut davranış birebir korunur.
      const serialLot = serialLotMovementFields(draft, tenantId, product, variant?.id, {
        lotNo: req.body.lotNo, serialNumbers: req.body.serialNumbers,
        expiryDate: req.body.expiryDate, productionDate: req.body.productionDate,
        quantity: qty,
      }, isOut ? 'OUT' : 'IN');

      const docNo = `DUZ-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;

      const sm: StockMovement = {
        id: `sm-${Date.now()}`,
        ...stockMovementOwnedFields(tenantId, warehouse),
        productId: product.id,
        variantId: variant?.id,
        variantName: variant?.name,
        productCode: product.code,
        productName: product.name,
        documentNo: docNo,
        documentType: 'ADJUSTMENT',
        movementType: (slip?.movementType || (isOut ? 'ADJUSTMENT_OUT' : 'ADJUSTMENT_IN')) as StockMovement['movementType'],
        ...(slip ? { slipType: slip.code, slipLabel: slip.label } : {}),
        quantity: qty,
        direction: isOut ? 'OUT' : 'IN',
        unitPrice: Number(unitPrice) || product.purchasePrice,
        totalAmount: qty * (Number(unitPrice) || product.purchasePrice),
        date: new Date().toISOString().split('T')[0],
        ...serialLot,
        notes: notes || (isOut ? 'Manuel Stok Çıkışı' : 'Manuel Stok Girişi'),
        userId: req.user?.id || 'admin',
        createdAt: new Date().toISOString(),
      };

      draft.stockMovements.push(sm);
      return sm;
    });

    storage.addAuditLog({
      userId: req.user?.id || 'admin',
      username: req.user?.username || 'admin',
      action: 'UPDATE',
      module: 'STOCK',
      documentNo: movement.documentNo,
      ipAddress: req.ip || '127.0.0.1',
      details: `${movement.productName} için ${movement.direction === 'IN' ? 'Stok Girişi' : 'Stok Çıkışı'}: ${movement.quantity} adet`,
    });

    res.json({ success: true, movement, message: 'Stok hareketi başarıyla işlendi.' });
  } catch (err: any) {
    res.status(err.statusCode || 400).json({ success: false, code: err.code, message: err.message });
  }
});

// Warehouse Transfer (Depolar Arası Transfer)
productsRouter.post('/transfer', requirePermission(PERMISSIONS.WAREHOUSES_UPDATE), async (req, res) => {
  const { productId, variantId, fromWarehouseId, toWarehouseId, quantity, notes } = req.body;
  const qty = Number(quantity);

  if (!productId || fromWarehouseId === toWarehouseId || !Number.isFinite(qty) || qty <= 0) {
    return res.status(400).json({ success: false, message: 'Geçersiz transfer bilgileri veya aynı depolar seçildi.' });
  }

  // 2026-10-17: HEM kaynak HEM hedef depo sahipliği doğrulanır. Eski hâlde
  // `draft.warehouses.find(...)` filtresiz olduğu için yabancı firmanın deposu
  // transfer hedefi olabiliyordu (yazma IDOR'u) ve iki hareket de `tenantId`
  // taşımıyordu.
  const tenantId = resolveRequestTenantId(req);

  try {
    // Ön doğrulama: HEM kaynak HEM hedef depo bu firmaya ait olmalı.
    assertOwnedWarehouse(storage.getState().warehouses, fromWarehouseId, tenantId);
    assertOwnedWarehouse(storage.getState().warehouses, toWarehouseId, tenantId);
    const result = await storage.runTransaction(draft => {
      const product = draft.products.find(p => p.id === productId && isOwnedBy(p, tenantId));
      if (!product) throw new Error('Ürün bulunamadı.');

      const fromWh = assertOwnedWarehouse(draft.warehouses, fromWarehouseId, tenantId);
      const toWh = assertOwnedWarehouse(draft.warehouses, toWarehouseId, tenantId);

      const variant = selectStockVariant(product, variantId);
      const available = stockAtWarehouse(draft, tenantId, product, fromWh.id, variant?.id);
      if (available < qty) throw new Error(`Kaynak depoda yetersiz stok. Mevcut: ${available} ${product.unit}.`);
      preserveOpeningStock(draft, tenantId, product, req.user.id);

      // 2026-12-17: SERİ / LOT — transferde seri/lot ÇIKIŞ yönüyle doğrulanır
      // (stokta olan seri / yeterli lot bakiyesi) ve iki harekete de taşınır.
      // Defter TRANSFER satırlarını atlar (çift sayım yok) — bu yüzden aynı
      // seri hedefte "yeni" sayılmaz.
      const transferSerialLot = serialLotMovementFields(draft, tenantId, product, variant?.id, {
        lotNo: req.body.lotNo, serialNumbers: req.body.serialNumbers,
        expiryDate: req.body.expiryDate, productionDate: req.body.productionDate,
        quantity: qty,
      }, 'OUT');

      const docNo = `TRF-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;
      const dateStr = new Date().toISOString().split('T')[0];

      // OUT from source
      const outMovement: StockMovement = {
        id: `sm-${Date.now()}-out`,
        ...stockMovementOwnedFields(tenantId, fromWh),
        productId: product.id,
        variantId: variant?.id,
        variantName: variant?.name,
        productCode: product.code,
        productName: product.name,
        documentNo: docNo,
        documentType: 'TRANSFER',
        movementType: 'TRANSFER_OUT',
        quantity: qty,
        direction: 'OUT',
        unitPrice: product.purchasePrice,
        totalAmount: qty * product.purchasePrice,
        date: dateStr,
        ...transferSerialLot,
        notes: `Transfer: ${fromWh.name} -> ${toWh.name}. ${notes || ''}`,
        userId: req.user?.id || 'admin',
        createdAt: new Date().toISOString(),
      };

      // IN to destination
      const inMovement: StockMovement = {
        id: `sm-${Date.now()}-in`,
        ...stockMovementOwnedFields(tenantId, toWh),
        productId: product.id,
        variantId: variant?.id,
        variantName: variant?.name,
        productCode: product.code,
        productName: product.name,
        documentNo: docNo,
        documentType: 'TRANSFER',
        movementType: 'TRANSFER_IN',
        quantity: qty,
        direction: 'IN',
        unitPrice: product.purchasePrice,
        totalAmount: qty * product.purchasePrice,
        date: dateStr,
        ...transferSerialLot,
        notes: `Transfer: ${fromWh.name} -> ${toWh.name}. ${notes || ''}`,
        userId: req.user?.id || 'admin',
        createdAt: new Date().toISOString(),
      };

      draft.stockMovements.push(outMovement, inMovement);
      return { docNo, fromWh: fromWh.name, toWh: toWh.name, qty };
    });

    storage.addAuditLog({
      userId: req.user?.id || 'admin',
      username: req.user?.username || 'admin',
      action: 'UPDATE',
      module: 'STOCK',
      documentNo: result.docNo,
      ipAddress: req.ip || '127.0.0.1',
      details: `Depo transferi yapıldı: ${result.qty} adet (${result.fromWh} -> ${result.toWh})`,
    });

    res.json({ success: true, message: 'Depo transferi tamamlandı.' });
  } catch (err: any) {
    res.status(err.statusCode || 400).json({ success: false, code: err.code, message: err.message });
  }
});
