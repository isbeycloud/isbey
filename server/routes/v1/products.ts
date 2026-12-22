import { Router, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { storage } from '../../db/storage';
import { PERMISSIONS, requireAuth, requirePermission, requireRole, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import { Warehouse } from '../../db/schema';
import { filterOwned, assertOwnedWarehouse, writableWarehouses, isOwnedBy } from '../../security/tenantOwnership';
import { allowedWarehouseIds, inWarehouseScope } from '../../security/warehouseAccess';
import { hasStockOutsideScope, preserveOpeningStock, productsInWarehouses } from '../../services/warehouseStock';
import { StockService } from '../../services/stockService';
import { assertOwnedCategoryId } from './productTaxonomy';
import { buildSerialLotReport, buildSerialLotMovements, buildSerialLotQuantitySummary, buildExpirySchedule } from '../../services/serialLotService';
import { reservedStockSummary, computeReservations, reservationKey } from '../../services/reservedStock';

export const v1ProductsRouter = Router();

v1ProductsRouter.use(requireAuth, resolveTenant);

/**
 * GET /api/v1/products
 * Sayfalanmış, filtrelenmiş ürün listesi
 */
v1ProductsRouter.get('/', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const {
    page = '1',
    limit = '25',
    search = '',
    categoryId,
    warehouseId,
    criticalOnly,
    sort = 'name',
    order = 'asc',
  } = req.query as Record<string, string>;

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 25));

  const db = storage.getState();
  let list = productsInWarehouses(db, tenantId, typeof warehouseId === 'string' && warehouseId !== 'ALL' ? warehouseId : undefined)
    .filter(p => !p.deletedAt);

  // Arama (Barkod, Kod, Ad)
  if (search.trim()) {
    const q = search.trim().toLowerCase();
    list = list.filter(
      p =>
        p.name?.toLowerCase().includes(q) ||
        p.code?.toLowerCase().includes(q) ||
        p.barcode?.includes(q)
    );
  }

  // Kategori Filtresi
  if (categoryId) {
    list = list.filter(p => p.categoryId === categoryId || p.groupId === categoryId);
  }

  // Kritik Stok Filtresi
  if (criticalOnly === 'true') {
    list = list.filter(p => (p.currentStock || 0) <= (p.criticalStock || 0));
  }

  // Sıralama
  list.sort((a: any, b: any) => {
    const valA = a[sort] ?? '';
    const valB = b[sort] ?? '';
    if (typeof valA === 'number' && typeof valB === 'number') {
      return order === 'desc' ? valB - valA : valA - valB;
    }
    return order === 'desc'
      ? String(valB).localeCompare(String(valA), 'tr')
      : String(valA).localeCompare(String(valB), 'tr');
  });

  const total = list.length;
  const startIndex = (pageNum - 1) * limitNum;
  const paginated = list.slice(startIndex, startIndex + limitNum);

  // 2026-12-17: REZERVE STOK (Logo Cloud uyarlaması). Açık satış siparişlerinin
  // sevk edilmemiş kalanı rezervedir; `availableStock = currentStock - reservedStock`.
  // EK ALANLAR: mevcut `currentStock` ve yanıt şekli DEĞİŞMEZ.
  // Performans: sayfadaki her satır için tüm siparişleri taramak yerine TEK
  // geçişle rezerve haritası çıkarılır (O(sipariş) + O(satır)).
  const allReservations = computeReservations(db, tenantId).byKey;
  const paginatedWithReserved = paginated.map(p => {
    // Varyantlı üründe kart `reservedStock` = varyant rezervelerinin toplamı.
    const variantKeys = (p.variants || []).map((v: any) => reservationKey({ productId: p.id, variantId: v.id, warehouseId: p.warehouseId || '' }));
    const reservedStock = variantKeys.length
      ? variantKeys.reduce((sum: number, k: string) => sum + (allReservations.get(k) || 0), 0)
      : (allReservations.get(reservationKey({ productId: p.id, variantId: undefined, warehouseId: p.warehouseId || '' })) || 0);
    const reservedRounded = Math.round(reservedStock * 1000) / 1000;
    return { ...p, reservedStock: reservedRounded, availableStock: Math.round(((p.currentStock || 0) - reservedRounded) * 1000) / 1000 };
  });

  const summary = {
    totalProducts: list.length,
    criticalCount: list.filter(p => (p.currentStock || 0) <= (p.criticalStock || 0)).length,
    totalStockQuantity: list.reduce((sum, p) => sum + (p.currentStock || 0), 0),
    totalInventoryCost: list.reduce((sum, p) => sum + (p.currentStock || 0) * (p.purchasePrice || 0), 0),
    totalInventoryPotentialSales: list.reduce((sum, p) => sum + (p.currentStock || 0) * (p.salePrice || 0), 0),
    totalReservedStock: paginatedWithReserved.reduce((sum, p) => sum + (p.reservedStock || 0), 0),
  };

  res.json({
    success: true,
    data: paginatedWithReserved,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
    summary,
  });
});

/**
 * GET /api/v1/products/stock-availability?productId=&warehouseId=
 * REZERVE / KULLANILABİLİR STOK RAPORU (2026-12-17 — Logo Cloud uyarlaması).
 * Açık satış siparişlerinin sevk edilmemiş kalanı ürün/varyant/depo bazında
 * rezervedir; available = onHand − reserved. Salt okunur.
 */
v1ProductsRouter.get('/stock-availability', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const q = req.query as Record<string, string>;
  const report = reservedStockSummary(storage.getState(), tenantId, {
    productId: q.productId || undefined, warehouseId: q.warehouseId || undefined,
  });
  res.json({ success: true, ...report });
});

/**
 * GET /api/v1/products/serial-lot-report
 * SERİ / LOT RAPORU (2026-12-16 — Logo Cloud uyarlaması). Stokta bekleyen
 * seri numaraları ve lot bakiyeleri (hareketlerdeki seri/lot izlerinden
 * türetilir). Filtre: productId, variantId, lotNo, serial, expiry=EXPIRED|SOON,
 * search, today. Salt okunur.
 */
v1ProductsRouter.get('/serial-lot-report', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const q = req.query as Record<string, string>;
  if (q.expiry !== undefined && !['ALL', 'EXPIRED', 'SOON'].includes(q.expiry)) {
    return res.status(400).json({ success: false, message: "expiry filtresi ALL, EXPIRED veya SOON olmalıdır." });
  }
  if (q.today !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(q.today)) {
    return res.status(400).json({ success: false, message: 'today tarihi YYYY-AA-GG biçiminde olmalıdır.' });
  }
  const db = storage.getState();
  const report = buildSerialLotReport(db, tenantId, {
    productId: q.productId || undefined, variantId: q.variantId || undefined, lotNo: q.lotNo || undefined,
    serial: q.serial || undefined, expiry: (q.expiry as 'ALL' | 'EXPIRED' | 'SOON' | undefined) || 'ALL',
    today: q.today || undefined, search: q.search || undefined,
  });
  res.json({ success: true, ...report });
});

/**
 * GET /api/v1/products/serial-lot-movements
 * SERİ / LOT HAREKETLERİ DÖKÜMÜ (2026-12-17 — Logo Cloud "Lot / Seri
 * Hareketleri Dökümü" uyarlaması). Seri/lot izi taşıyan stok hareketleri;
 * filtre: productId, variantId, lotNo, serial, direction=ALL|IN|OUT, from, to,
 * search. Salt okunur.
 */
v1ProductsRouter.get('/serial-lot-movements', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const q = req.query as Record<string, string>;
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (q.direction !== undefined && !['ALL', 'IN', 'OUT'].includes(q.direction)) {
    return res.status(400).json({ success: false, message: 'direction filtresi ALL, IN veya OUT olmalıdır.' });
  }
  if ((q.from && !dateRe.test(q.from)) || (q.to && !dateRe.test(q.to))) {
    return res.status(400).json({ success: false, message: 'Tarih filtresi YYYY-AA-GG biçiminde olmalıdır.' });
  }
  if (q.from && q.to && q.from > q.to) {
    return res.status(400).json({ success: false, message: 'Başlangıç tarihi bitiş tarihinden sonra olamaz.' });
  }
  const db = storage.getState();
  const result = buildSerialLotMovements(db, tenantId, {
    productId: q.productId || undefined, variantId: q.variantId || undefined,
    lotNo: q.lotNo || undefined, serial: q.serial || undefined,
    direction: (q.direction as 'ALL' | 'IN' | 'OUT' | undefined) || 'ALL',
    from: q.from || undefined, to: q.to || undefined, search: q.search || undefined,
    excludeTransfers: q.excludeTransfers === '1' || q.excludeTransfers === 'true',
    limit: q.limit ? Number(q.limit) : undefined,
  });
  res.json({ success: true, ...result });
});

/**
 * GET /api/v1/products/serial-lot-quantity-summary
 * SERİ / LOT NO MİKTAR ÖZETİ (2026-12-17 — Logo Cloud "Seri/Lot No Miktar
 * Özeti" uyarlaması). Takip bayrağı açık ürünler için lot sayısı, kalan lot
 * bakiyesi, stoktaki seri sayısı ve SKT uyarıları. Salt okunur.
 */
v1ProductsRouter.get('/serial-lot-quantity-summary', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const q = req.query as Record<string, string>;
  if (q.today !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(q.today)) {
    return res.status(400).json({ success: false, message: 'today tarihi YYYY-AA-GG biçiminde olmalıdır.' });
  }
  const result = buildSerialLotQuantitySummary(storage.getState(), tenantId, {
    today: q.today || undefined, search: q.search || undefined,
  });
  res.json({ success: true, ...result });
});

/**
 * GET /api/v1/products/serial-lot-expiry-schedule
 * SON KULLANIM TARİHLERİ DÖKÜMÜ (2026-12-17 — Logo Cloud "Son Kullanım
 * Tarihleri Dökümü (gün artırımı)" uyarlaması). SKT'si bugünden itibaren
 * `withinDays` gün içinde olan lotlar; `stepDays` günlük bantlara ayrılır.
 * Salt okunur.
 */
v1ProductsRouter.get('/serial-lot-expiry-schedule', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const q = req.query as Record<string, string>;
  if (q.today !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(q.today)) {
    return res.status(400).json({ success: false, message: 'today tarihi YYYY-AA-GG biçiminde olmalıdır.' });
  }
  if (q.withinDays !== undefined && (!Number.isFinite(Number(q.withinDays)) || Number(q.withinDays) < 0)) {
    return res.status(400).json({ success: false, message: 'withinDays negatif olmayan bir sayı olmalıdır.' });
  }
  if (q.stepDays !== undefined && (!Number.isFinite(Number(q.stepDays)) || Number(q.stepDays) <= 0)) {
    return res.status(400).json({ success: false, message: 'stepDays pozitif bir sayı olmalıdır.' });
  }
  const result = buildExpirySchedule(storage.getState(), tenantId, {
    today: q.today || undefined,
    withinDays: q.withinDays !== undefined ? Number(q.withinDays) : undefined,
    stepDays: q.stepDays !== undefined ? Number(q.stepDays) : undefined,
    search: q.search || undefined,
  });
  res.json({ success: true, ...result });
});

/**
 * POST /api/v1/products
 * Yeni ürün oluşturma (Çoklu barkod, birim, açılış stoğu)
 */
v1ProductsRouter.post('/', requirePermission(PERMISSIONS.PRODUCTS_CREATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;

  try {
    // 2026-10-17 GÜVENLİK: `...req.body` en SONA konulmaz — gövdedeki `tenantId`
    // sunucunun çözdüğü firmayı EZEBİLİR ve depo kapısı yanlış firmaya göre
    // doğrulanır. Sahiplik alanları sunucu kararıdır (gövdeden yazılmaz).
    const product = await storage.runTransaction(() => {
      // 2026-12-22: Kategori bu firmaya ait olmalı (IDOR + geçersiz kimlik 400).
      const categoryId = assertOwnedCategoryId(storage.getState(), req.body?.categoryId, tenantId);
      return StockService.createProduct({
        ...req.body,
        ...(categoryId !== undefined ? { categoryId } : {}),
        tenantId,
        userId: user.id,
        username: user.fullName || user.username,
      });
    });
    res.status(201).json({ success: true, product });
  } catch (err: any) {
    // Depo kapısı hatası kendi kodunu korur (403/400).
    res.status(err?.statusCode || 400).json({ success: false, code: err?.code, message: err.message });
  }
});

/**
 * PUT /api/v1/products/:id
 * Ürün güncelleme
 */
v1ProductsRouter.put('/:id', requirePermission(PERMISSIONS.PRODUCTS_UPDATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const updates = { ...req.body };
  delete updates.id;
  delete updates.tenantId;
  delete updates.companyId;
  delete updates.currentStock;
  delete updates.stock;
  delete updates.deletedAt;
  delete updates.deletedBy;
  delete updates.warehouseName;
  try {
    const product = await storage.runTransaction(db => {
      const existing = db.products.find(p => p.id === req.params.id && isOwnedBy(p, tenantId) && !p.deletedAt);
      if (!existing) throw Object.assign(new Error('Ürün bulunamadı.'), { statusCode: 404 });
      if (!inWarehouseScope(tenantId, existing.warehouseId)) {
        throw Object.assign(new Error('Ürünün ana deposunda işlem yapma yetkiniz yok.'), { statusCode: 403 });
      }
      if (updates.variants !== undefined && allowedWarehouseIds(tenantId) !== null) {
        throw Object.assign(new Error('Varyantları stok kartı ekranından güncelleyin.'), { statusCode: 400 });
      }
      // 2026-12-22: Kategori kimliği doğrulanır (sahiplik + varlık).
      if (updates.categoryId !== undefined) {
        updates.categoryId = assertOwnedCategoryId(db, updates.categoryId, tenantId) ?? undefined;
      }
      if (updates.warehouseId != null && updates.warehouseId !== '') {
        const warehouse = assertOwnedWarehouse(db.warehouses, updates.warehouseId, tenantId);
        const previous = db.warehouses.find(w => w.id === existing.warehouseId && isOwnedBy(w, tenantId));
        if (warehouse.id !== existing.warehouseId) preserveOpeningStock(db, tenantId, existing, user.id, previous?.id || warehouse.id);
        updates.warehouseId = warehouse.id;
        updates.warehouseName = warehouse.name;
      } else {
        delete updates.warehouseId;
      }
      Object.assign(existing, updates, { updatedAt: new Date().toISOString() });
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'PRODUCT_UPDATED', module: 'STOCK', documentNo: existing.code, ipAddress: req.ip || '127.0.0.1',
        details: `'${existing.name}' ürünü güncellendi.` });
      return existing;
    });
    res.json({ success: true, product });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, code: err?.code, message: err?.message });
  }
});

/**
 * DELETE /api/v1/products/:id
 * Soft delete
 */
v1ProductsRouter.delete('/:id', requirePermission(PERMISSIONS.PRODUCTS_DELETE), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const db = storage.getState();
  const product = (db.products || []).find(
    p => p.id === req.params.id && (p.tenantId === tenantId || (tenantId === 'tnt-isbey' && !p.tenantId)) && !p.deletedAt
  );

  if (!product) {
    return res.status(404).json({ success: false, message: 'Ürün bulunamadı.' });
  }

  if (!inWarehouseScope(tenantId, product.warehouseId) || hasStockOutsideScope(db, tenantId, product.id)) {
    return res.status(403).json({ success: false, message: 'Ürünün bulunduğu tüm depolarda silme yetkiniz olmalıdır.' });
  }
  product.deletedAt = new Date().toISOString();
  product.deletedBy = user.fullName || user.username;
  product.active = false;

  storage.addAuditLog({
    userId: user.id,
    username: user.fullName || user.username,
    companyId: tenantId,
    action: 'PRODUCT_DELETED',
    module: 'STOCK',
    documentNo: product.code,
    ipAddress: req.ip || '127.0.0.1',
    details: `'${product.name}' ürünü silindi (soft delete).`,
  });

  storage.save();
  res.json({ success: true, message: 'Ürün silindi.' });
});

/**
 * POST /api/v1/products/adjust
 * Sayım ve stok miktar düzeltme
 */
v1ProductsRouter.post('/adjust', requirePermission(PERMISSIONS.WAREHOUSES_UPDATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;

  try {
    // 2026-10-17 GÜVENLİK: sahiplik alanları gövdeden EZİLEMEZ (bkz. POST /).
    const result = await storage.runTransaction(() => StockService.adjustStock({
      ...req.body,
      tenantId,
      userId: user.id,
      username: user.fullName || user.username,
    }));
    res.json({ success: true, ...result });
  } catch (err: any) {
    // Depo kapısı hatası kendi kodunu korur (403/400).
    res.status(err?.statusCode || 400).json({ success: false, code: err?.code, message: err.message });
  }
});

/**
 * POST /api/v1/warehouses/transfer
 * Depolar arası transfer
 */
v1ProductsRouter.post('/warehouses/transfer', requirePermission(PERMISSIONS.WAREHOUSES_UPDATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;

  try {
    // 2026-10-17 GÜVENLİK: sahiplik alanları gövdeden EZİLEMEZ (bkz. POST /).
    const result = await storage.runTransaction(() => StockService.transferWarehouse({
      ...req.body,
      tenantId,
      userId: user.id,
      username: user.fullName || user.username,
    }));
    res.json({ success: true, ...result });
  } catch (err: any) {
    // Depo kapısı hatası kendi kodunu korur (403/400).
    res.status(err?.statusCode || 400).json({ success: false, code: err?.code, message: err.message });
  }
});

/**
 * GET /api/v1/categories
 */
v1ProductsRouter.get('/categories', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  StockService.seedStockMetadata(tenantId);
  const categories = (db.productCategories || []).filter(c => !c.tenantId || c.tenantId === tenantId);
  res.json({ success: true, categories });
});

/**
 * GET /api/v1/units
 */
v1ProductsRouter.get('/units', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  StockService.seedStockMetadata(tenantId);
  const units = (db.units || []).filter(u => !u.tenantId || u.tenantId === tenantId);
  res.json({ success: true, units });
});

/**
 * GET /api/v1/warehouses
 */
v1ProductsRouter.get('/warehouses', requirePermission(PERMISSIONS.WAREHOUSES_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  // 2026-10-17 GÜVENLİK: `!w.tenantId` KOŞULU SIZINTIYDI — sahipsiz depo
  // (canlıdaki `'wh-1'` gibi) HER firmaya listeleniyordu. Tek kaynak `isOwnedBy`:
  // sahipsiz kayıt yalnız varsayılan firmada görünür. Liste ile yazma kapısı
  // (`assertOwnedWarehouse`) aynı kuralı uygular; aksi hâlde istemci listede
  // gördüğü depoyu seçip 403 alırdı.
  const warehouses = writableWarehouses(db.warehouses, tenantId);
  res.json({ success: true, warehouses });
});

v1ProductsRouter.post('/warehouses', requireRole('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN'),
  requirePermission(PERMISSIONS.WAREHOUSES_UPDATE), async (req, res) => {
    const tenantId = resolveRequestTenantId(req);
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim().toLocaleUpperCase('tr-TR') : '';
    const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
    if (!name || name.length > 100 || !code || code.length > 30 || address.length > 250) {
      return res.status(400).json({ success: false, message: 'Depo adı ve kodunu kontrol edin.' });
    }
    if (allowedWarehouseIds(tenantId) !== null) {
      return res.status(403).json({ success: false, message: 'Depo açmak için tüm depolarda yönetim yetkisi gerekir.' });
    }
    try {
      const warehouse = await storage.runTransaction(draft => {
        const owned = filterOwned(draft.warehouses, tenantId);
        if (owned.some(w => w.code.toLocaleUpperCase('tr-TR') === code)) {
          throw Object.assign(new Error('Bu depo kodu zaten kullanılıyor.'), { statusCode: 409 });
        }
        const limit = draft.tenants.find(tenant => tenant.id === tenantId)?.limits?.maxWarehouses;
        if (limit != null && owned.length >= limit) throw Object.assign(new Error('Firmanızın depo limiti doldu.'), { statusCode: 409 });
        const now = new Date().toISOString();
        const row: Warehouse = { id: randomUUID(), tenantId, name, code, address: address || undefined,
          isDefault: !owned.length, status: 'ACTIVE', createdAt: now, updatedAt: now };
        draft.warehouses.push(row);
        storage.addAuditLog({ tenantId, userId: req.user.id, username: req.user.username, action: 'CREATE',
          module: 'STOCK', documentNo: code, details: `Depo oluşturuldu: ${name}`, ipAddress: req.ip || '' });
        return row;
      });
      res.status(201).json({ success: true, warehouse });
    } catch (error: any) {
      res.status(error.statusCode || 500).json({ success: false, message: error.statusCode ? error.message : 'Depo kaydedilemedi.' });
    }
  });

// 2026-12-21: SIRA ONEMLI - Express rotalari tanimlandiklari sirayla esler.
// `GET /:id` daha once burada tanimliydi ve `/categories`, `/units`,
// `/warehouses` isteklerini `:id` sanip 404 "Urun bulunamadi" donduruyordu
// (GET /api/v1/warehouses alias'i da ayni sekilde kirikti). Statik rotalar
// yukarida kaldi; parametreli rota EN SONA alindi.
/**
 * GET /api/v1/products/:id
 * Ürün detay ve stok hareketleri
 */
v1ProductsRouter.get('/:id', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const product = productsInWarehouses(db, tenantId).find(p => p.id === req.params.id && !p.deletedAt);

  if (!product) {
    return res.status(404).json({ success: false, message: 'Ürün bulunamadı.' });
  }

  const movements = (db.stockMovements || []).filter(
    m => m.productId === product.id && (m.tenantId === tenantId || (tenantId === 'tnt-isbey' && !m.tenantId))
      && inWarehouseScope(tenantId, m.warehouseId)
  );

  res.json({ success: true, product, movements });
});
