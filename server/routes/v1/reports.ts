import { Router, Request, Response } from 'express';
import { storage } from '../../db/storage';
import { balanceGroups } from '../../db/affectedBalances';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import { normalizeCostingMethod, valueStock, profitabilityReport, cogsSummary, COSTING_METHOD_LABELS } from '../../services/costingService';
import { isOwnedBy, isOwnedByParent, cashRegisterIdOf, bankAccountIdOf } from '../../security/tenantOwnership';
import { ownsCheck } from '../../services/dueAlerts';

export const v1ReportsRouter = Router();

v1ReportsRouter.use(requireAuth, resolveTenant);

/**
 * GET /api/v1/reports/customer-aging
 * Cari Borç Yaşlandırma Raporu (0-30, 31-60, 61-90, 90+ gün)
 */
v1ReportsRouter.get('/customer-aging', requirePermission(PERMISSIONS.REPORTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const now = new Date();

  const customers = (db.customers || []).filter(
    c => (!c.tenantId || c.tenantId === tenantId) && !c.deletedAt && (c.balance || 0) > 0
  );
  const byCustomer = balanceGroups((db.accountTransactions || []).filter(
    row => row.tenantId === tenantId && row.debit > 0 && !row.isCancelled,
  ), row => row.customerId);

  const report = customers.map(c => {
    const txs = byCustomer.get(c.id) || [];

    let b0_30 = 0;
    let b31_60 = 0;
    let b61_90 = 0;
    let b90_plus = 0;

    txs.forEach(t => {
      const diffDays = Math.floor((now.getTime() - new Date(t.date).getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays <= 30) b0_30 += t.debit;
      else if (diffDays <= 60) b31_60 += t.debit;
      else if (diffDays <= 90) b61_90 += t.debit;
      else b90_plus += t.debit;
    });

    return {
      customerId: c.id,
      customerCode: c.code,
      customerTitle: c.title,
      phone: c.phone,
      totalBalance: c.balance,
      days0_30: b0_30 || (c.balance > 0 ? c.balance : 0),
      days31_60: b31_60,
      days61_90: b61_90,
      days90Plus: b90_plus,
    };
  });

  const totals = {
    totalDebtors: report.length,
    totalReceivables: report.reduce((s, r) => s + r.totalBalance, 0),
    total0_30: report.reduce((s, r) => s + r.days0_30, 0),
    total31_60: report.reduce((s, r) => s + r.days31_60, 0),
    total61_90: report.reduce((s, r) => s + r.days61_90, 0),
    total90Plus: report.reduce((s, r) => s + r.days90Plus, 0),
  };

  res.json({ success: true, data: report, totals });
});

/**
 * GET /api/v1/reports/stock-valuation
 * Stok Değerleme & Envanter Raporu
 */
v1ReportsRouter.get('/stock-valuation', requirePermission(PERMISSIONS.REPORTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();

  const products = (db.products || []).filter(
    p => (!p.tenantId || p.tenantId === tenantId) && !p.deletedAt
  );

  const report = products.map(p => {
    const cost = (p.currentStock || 0) * (p.purchasePrice || 0);
    const potentialSales = (p.currentStock || 0) * (p.salePrice || 0);
    const potentialProfit = potentialSales - cost;
    return {
      productId: p.id,
      code: p.code,
      barcode: p.barcode,
      name: p.name,
      unit: p.unit,
      currentStock: p.currentStock || 0,
      purchasePrice: p.purchasePrice || 0,
      salePrice: p.salePrice || 0,
      totalCost: cost,
      potentialSales,
      potentialProfit,
    };
  });

  const totals = {
    totalItems: products.length,
    totalStockCount: products.reduce((s, p) => s + (p.currentStock || 0), 0),
    totalCostValue: report.reduce((s, r) => s + r.totalCost, 0),
    totalPotentialSalesValue: report.reduce((s, r) => s + r.potentialSales, 0),
    totalPotentialProfit: report.reduce((s, r) => s + r.potentialProfit, 0),
  };

  res.json({ success: true, data: report, totals });
});

/**
 * GET /api/v1/reports/cash-flow
 * Konsolide Kasa & Banka Nakit Akış Raporu
 */
v1ReportsRouter.get('/cash-flow', requirePermission(PERMISSIONS.REPORTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();

  const cashRegisters = (db.cashRegisters || []).filter(
    k => (!k.tenantId || k.tenantId === tenantId) && k.active !== false
  );
  const bankAccounts = (db.bankAccounts || []).filter(
    b => (!b.tenantId || b.tenantId === tenantId) && b.active !== false
  );

  const totalCash = cashRegisters.reduce((s, k) => s + (k.balance || 0), 0);
  const totalBank = bankAccounts.reduce((s, b) => s + (b.balance || 0), 0);

  const recentCashTxs = (db.cashTransactions || [])
    .filter(t => (!t.tenantId || t.tenantId === tenantId) && !t.isCancelled)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 50);

  const recentBankTxs = (db.bankTransactions || [])
    .filter(t => (!t.tenantId || t.tenantId === tenantId) && !t.isCancelled)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 50);

  res.json({
    success: true,
    data: {
      cashRegisters,
      bankAccounts,
      totalCash,
      totalBank,
      totalLiquidFunds: totalCash + totalBank,
      recentCashTransactions: recentCashTxs,
      recentBankTransactions: recentBankTxs,
    },
  });
});

// ─── MALİYET KATMANI RAPORLARI (2026-12-16 — Logo Cloud uyarlaması) ──────────
// FIFO / LIFO / hareketli ortalama / son alış fiyatı — stok HAREKETLERİNDEN
// türetilir. Salt okunur; `Product.purchasePrice`'a yazılmaz ve mevcut
// `/api/reports/profit-loss` (purchasePrice tabanlı) DEĞİŞMEZ. Yeni uçlar:
//   GET /api/v1/reports/costing/valuation?method=
//   GET /api/v1/reports/costing/profitability?method=&from=&to=
//   GET /api/v1/reports/costing/methods
//   GET /api/v1/reports/costing/cogs?method=&from=&to=

function costingRange(req: Request): { from?: string; to?: string } | { error: string } {
  const { from, to } = req.query as { from?: string; to?: string };
  const ok = (v?: string) => {
    if (v === undefined || v === '') return true;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  };
  if (!ok(from) || !ok(to)) return { error: 'Tarih aralığı YYYY-AA-GG biçiminde geçerli bir tarih olmalıdır.' };
  if (from && to && from > to) return { error: 'Başlangıç tarihi bitiş tarihinden sonra olamaz.' };
  return { from: from || undefined, to: to || undefined };
}

v1ReportsRouter.get('/costing/methods', requirePermission(PERMISSIONS.REPORTS_VIEW), (req: Request, res: Response) => {
  const configured = storage.getState().company?.costingMethod;
  res.json({
    success: true,
    methods: Object.entries(COSTING_METHOD_LABELS).map(([id, label]) => ({ id, label })),
    defaultMethod: normalizeCostingMethod(configured, 'AVG_COST'),
  });
});

v1ReportsRouter.get('/costing/valuation', requirePermission(PERMISSIONS.REPORTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const method = normalizeCostingMethod(req.query.method, normalizeCostingMethod(db.company?.costingMethod, 'AVG_COST'));
  const valuation = valueStock(db, tenantId, method);
  res.json({ success: true, method, methodLabel: COSTING_METHOD_LABELS[method], ...valuation });
});

v1ReportsRouter.get('/costing/profitability', requirePermission(PERMISSIONS.REPORTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const range = costingRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const db = storage.getState();
  const method = normalizeCostingMethod(req.query.method, normalizeCostingMethod(db.company?.costingMethod, 'AVG_COST'));
  const report = profitabilityReport(db, tenantId, method, range);
  res.json({ success: true, methodLabel: COSTING_METHOD_LABELS[method], ...report });
});

v1ReportsRouter.get('/costing/cogs', requirePermission(PERMISSIONS.REPORTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const range = costingRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const db = storage.getState();
  const method = normalizeCostingMethod(req.query.method, normalizeCostingMethod(db.company?.costingMethod, 'AVG_COST'));
  res.json({ success: true, methodLabel: COSTING_METHOD_LABELS[method], ...cogsSummary(db, tenantId, method, range) });
});

// ─── AÇIK İRSALİYE RAPORU (2026-12-17 — Logo Cloud "Açık İrsaliye Raporu") ─────
// Faturalanmamış (PENDING) satış/alış irsaliyeleri; cari bazlı özet.
// Salt okunur; tutar satır `lineGrandTotal` (yoksa `lineTotal + KDV`) toplamı.
v1ReportsRouter.get('/open-waybills', requirePermission(PERMISSIONS.REPORTS_VIEW), (req: Request, res: Response) => {
  const tenantId = req.tenantId!;
  const db = storage.getState();
  const q = req.query as Record<string, string>;
  const { type, customerId, search, from, to } = q;
  if (type !== undefined && type !== '' && type !== 'SALES_DESPATCH' && type !== 'PURCHASE_DESPATCH') {
    return res.status(400).json({ success: false, message: 'type SALES_DESPATCH veya PURCHASE_DESPATCH olmalıdır.' });
  }
  const okDate = (v?: string) => !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime()) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v);
  if (!okDate(from) || !okDate(to)) return res.status(400).json({ success: false, message: 'Tarih YYYY-AA-GG biçiminde olmalıdır.' });
  const sq = (search || '').trim().toLocaleLowerCase('tr-TR');

  const rows = (db.waybills || []).filter(w =>
    isOwnedBy(w as { tenantId?: string; companyId?: string }, tenantId)
    && w.status === 'PENDING'
    && (!type || w.type === type)
    && (!customerId || w.customerId === customerId)
    && (!from || String(w.shipmentDate || w.date || '') >= from)
    && (!to || String(w.shipmentDate || w.date || '') <= to)
    && (!sq || `${w.waybillNo} ${w.customerTitle || ''} ${w.carrierTitle || ''} ${w.plateNumber || ''}`.toLocaleLowerCase('tr-TR').includes(sq))
  ).map(w => {
    const items = w.items || [];
    const amount = r2(items.reduce((s, it) => {
      const g = (it as { lineGrandTotal?: number }).lineGrandTotal;
      if (typeof g === 'number' && Number.isFinite(g)) return s + g;
      const vat = r2((Number(it.lineTotal) || 0) * (Number(it.vatRate) || 0) / 100);
      return s + (Number(it.lineTotal) || 0) + vat;
    }, 0));
    const qty = r2(items.reduce((s, it) => s + (Number(it.quantity) || 0), 0));
    return {
      id: w.id, waybillNo: w.waybillNo, type: w.type, customerId: w.customerId, customerTitle: w.customerTitle,
      shipmentDate: w.shipmentDate || w.date, warehouseId: w.warehouseId, status: w.status,
      itemCount: items.length, quantity: qty, amount, currency: 'TRY',
      carrierTitle: w.carrierTitle, plateNumber: w.plateNumber, driverName: w.driverName,
      sourceOrderNo: w.sourceOrderNo, notes: w.notes,
    };
  }).sort((a, b) => String(a.shipmentDate || '').localeCompare(String(b.shipmentDate || '')) || String(a.waybillNo).localeCompare(String(b.waybillNo)));

  const byCustomer = new Map<string, { customerId: string; customerTitle: string; count: number; amount: number }>();
  for (const r of rows) {
    const cur = byCustomer.get(r.customerId) || { customerId: r.customerId, customerTitle: r.customerTitle, count: 0, amount: 0 };
    cur.count += 1; cur.amount = r2(cur.amount + r.amount); byCustomer.set(r.customerId, cur);
  }
  const totals = {
    count: rows.length,
    quantity: r2(rows.reduce((s, r) => s + r.quantity, 0)),
    amount: r2(rows.reduce((s, r) => s + r.amount, 0)),
    salesCount: rows.filter(r => r.type === 'SALES_DESPATCH').length,
    purchaseCount: rows.filter(r => r.type === 'PURCHASE_DESPATCH').length,
    customerCount: byCustomer.size,
  };
  res.json({
    success: true, from: from || undefined, to: to || undefined,
    rows, byCustomer: [...byCustomer.values()].sort((a, b) => b.amount - a.amount), totals,
  });
});

// ─── EK RAPORLAR (2026-12-17 — Logo Cloud uyarlaması) ─────────────────────────
// Üç eksik rapor; hepsi SALT OKUNUR ve tenant kapsamlı:
//   GET /api/v1/reports/inventory             — Stok Envanteri Raporu
//   GET /api/v1/reports/collection-analysis   — Tahsilat Analizi
//   GET /api/v1/reports/checks-status         — Çek / Senet Durum Listesi

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function reportRange(req: Request): { from?: string; to?: string } | { error: string } {
  const { from, to } = req.query as { from?: string; to?: string };
  const ok = (v?: string) => {
    if (v === undefined || v === '') return true;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  };
  if (!ok(from) || !ok(to)) return { error: 'Tarih aralığı YYYY-AA-GG biçiminde geçerli bir tarih olmalıdır.' };
  if (from && to && from > to) return { error: 'Başlangıç tarihi bitiş tarihinden sonra olamaz.' };
  return { from: from || undefined, to: to || undefined };
}

/**
 * Stok Envanteri Raporu: ürün + varyant + depo bazında net stok (giriş − çıkış),
 * tedarikçi/rezerve ayrımı olmadan gerçek hareket bakiyesi. Filtre: warehouseId,
 * productId, categoryId/groupId, search, onlyCritical=1, from/to (hareket tarihi).
 */
v1ReportsRouter.get('/inventory', requirePermission(PERMISSIONS.REPORTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const q = req.query as Record<string, string>;
  const range = reportRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });

  const warehouses = (db.warehouses || []).filter(w => (!w.tenantId || w.tenantId === tenantId) && (w as { deletedAt?: string }).deletedAt === undefined);
  const warehouseName = new Map(warehouses.map(w => [w.id, w.name]));
  const products = (db.products || []).filter(p => (!p.tenantId || p.tenantId === tenantId) && !p.deletedAt);
  const allowedProducts = new Set(products.map(p => p.id));

  // Net miktar: hareketlerden türetilir. Hiç hareketi olmayan ürün kart stoğunu kullanır.
  const balance = new Map<string, { productId: string; variantId?: string; warehouseId: string; inQty: number; outQty: number; qty: number; lastMovement?: string }>();
  const hasFlow = new Set<string>();
  for (const m of db.stockMovements || []) {
    if (!isOwnedBy(m as any, tenantId) || !allowedProducts.has(m.productId)) continue;
    if (range.from && String(m.date || '') < range.from) continue;
    if (range.to && String(m.date || '') > range.to) continue;
    const key = `${m.productId}|${m.variantId || ''}|${m.warehouseId}`;
    const row = balance.get(key) || { productId: m.productId, variantId: m.variantId, warehouseId: m.warehouseId, inQty: 0, outQty: 0, qty: 0 };
    const qty = Number(m.quantity) || 0;
    if (m.direction === 'IN') row.inQty = r2(row.inQty + qty); else row.outQty = r2(row.outQty + qty);
    row.qty = r2(row.inQty - row.outQty);
    if (!row.lastMovement || String(m.date || '') > row.lastMovement) row.lastMovement = m.date;
    balance.set(key, row);
    hasFlow.add(m.productId);
  }

  const rows: any[] = [];
  for (const p of products) {
    if (q.productId && p.id !== q.productId) continue;
    if (q.warehouseId && p.warehouseId !== q.warehouseId) continue;
    if ((q.categoryId && p.categoryId !== q.categoryId) || (q.groupId && p.groupId !== q.groupId)) continue;
    const hasVariants = (p.variants || []).length > 0;
    const matched = [...balance.values()].filter(b => b.productId === p.id);
    if (hasVariants) {
      for (const v of p.variants || []) {
        if (q.warehouseId) {
          const m = matched.find(b => b.variantId === v.id && b.warehouseId === q.warehouseId);
          if (m || !hasFlow.has(p.id)) rows.push({ productId: p.id, variantId: v.id, variantName: v.name, code: p.code, name: p.name, unit: p.unit, warehouseId: q.warehouseId, warehouseName: warehouseName.get(q.warehouseId) || '', currentStock: m ? m.qty : (v.currentStock || 0), inQty: m?.inQty || 0, outQty: m?.outQty || 0, lastMovementDate: m?.lastMovement || null, criticalStock: (v as { criticalStock?: number }).criticalStock ?? p.criticalStock ?? 0, purchasePrice: v.purchasePrice ?? p.purchasePrice ?? 0, salePrice: v.salePrice ?? p.salePrice ?? 0 });
        } else {
          const vs = matched.filter(b => b.variantId === v.id);
          const qty = vs.length ? vs.reduce((s, r) => s + r.qty, 0) : (v.currentStock || 0);
          const last = vs.reduce((max, r) => (r.lastMovement && r.lastMovement > (max || '') ? r.lastMovement : max), null as string | null);
          rows.push({ productId: p.id, variantId: v.id, variantName: v.name, code: p.code, name: p.name, unit: p.unit, warehouseId: p.warehouseId || '', warehouseName: warehouseName.get(p.warehouseId || '') || '', currentStock: r2(qty), inQty: r2(vs.reduce((s, r) => s + r.inQty, 0)), outQty: r2(vs.reduce((s, r) => s + r.outQty, 0)), lastMovementDate: last, criticalStock: (v as { criticalStock?: number }).criticalStock ?? p.criticalStock ?? 0, purchasePrice: v.purchasePrice ?? p.purchasePrice ?? 0, salePrice: v.salePrice ?? p.salePrice ?? 0 });
        }
      }
    } else if (matched.length > 0) {
      for (const b of matched) {
        if (q.warehouseId && b.warehouseId !== q.warehouseId) continue;
        rows.push({ productId: p.id, code: p.code, name: p.name, unit: p.unit, warehouseId: b.warehouseId, warehouseName: warehouseName.get(b.warehouseId) || '', currentStock: b.qty, inQty: b.inQty, outQty: b.outQty, lastMovementDate: b.lastMovement || null, criticalStock: p.criticalStock ?? 0, purchasePrice: p.purchasePrice ?? 0, salePrice: p.salePrice ?? 0 });
      }
    } else if (!hasFlow.has(p.id) || !range.from) {
      rows.push({ productId: p.id, code: p.code, name: p.name, unit: p.unit, warehouseId: p.warehouseId || '', warehouseName: warehouseName.get(p.warehouseId || '') || '', currentStock: Number(p.currentStock) || 0, inQty: 0, outQty: 0, lastMovementDate: null, criticalStock: p.criticalStock ?? 0, purchasePrice: p.purchasePrice ?? 0, salePrice: p.salePrice ?? 0 });
    }
  }
  const search = (q.search || '').trim().toLocaleLowerCase('tr-TR');
  let filtered = rows.filter(r => !search || `${r.code} ${r.name} ${r.variantName || ''}`.toLocaleLowerCase('tr-TR').includes(search));
  if (q.onlyCritical === '1' || q.onlyCritical === 'true') filtered = filtered.filter(r => r.currentStock <= (r.criticalStock || 0));
  filtered.sort((a, b) => String(a.code).localeCompare(String(b.code), 'tr') || String(a.variantName || '').localeCompare(String(b.variantName || ''), 'tr') || String(a.warehouseName).localeCompare(String(b.warehouseName), 'tr'));

  const totals = {
    rowCount: filtered.length,
    totalQuantity: r2(filtered.reduce((s, r) => s + (Number(r.currentStock) || 0), 0)),
    totalIn: r2(filtered.reduce((s, r) => s + (r.inQty || 0), 0)),
    totalOut: r2(filtered.reduce((s, r) => s + (r.outQty || 0), 0)),
    criticalCount: filtered.filter(r => r.currentStock <= (r.criticalStock || 0)).length,
    stockValue: r2(filtered.reduce((s, r) => s + (Number(r.currentStock) || 0) * (Number(r.purchasePrice) || 0), 0)),
  };
  res.json({ success: true, from: range.from, to: range.to, rows: filtered, totals });
});

/**
 * Tahsilat Analizi: kasa + banka + çek/senet tahsilatlarının dönem içi
 * para birimi, kanal, cari ve günlük kırılımı. Salt okunur; tutarlar kayıtlıdır.
 */
v1ReportsRouter.get('/collection-analysis', requirePermission(PERMISSIONS.REPORTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const range = reportRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const inRange = (d?: string) => (!range.from || String(d || '') >= range.from) && (!range.to || String(d || '') <= range.to);
  const cashRegs = new Map((db.cashRegisters || []).filter(c => (!c.tenantId || c.tenantId === tenantId)).map(c => [c.id, c]));
  const banks = new Map((db.bankAccounts || []).filter(b => (!b.tenantId || b.tenantId === tenantId)).map(b => [b.id, b]));

  type Line = { id: string; kind: 'CASH' | 'BANK' | 'CHECK'; date: string; documentNo: string; accountName: string; customerId?: string; customerTitle?: string; amount: number; currency: string; type: string; description?: string };
  const lines: Line[] = [];
  for (const t of db.cashTransactions || []) {
    const reg = cashRegs.get(t.cashRegisterId);
    if (!reg || !inRange(t.date) || t.isCancelled) continue;
    // Sahiplik: hareketin kendi tenantId'si (yoksa ebeveyn kasa) bu firmaya ait olmalı.
    if (!isOwnedByParent(t as any, tenantId, db.cashRegisters, cashRegisterIdOf)) continue;
    if (t.direction !== 'IN' && t.type !== 'COLLECTION' && t.type !== 'CHECK_COLLECTION') continue;
    if (t.type === 'EXPENSE' || t.type === 'PAYMENT') continue;
    lines.push({ id: t.id, kind: 'CASH', date: String(t.date || ''), documentNo: t.documentNo || '', accountName: t.cashRegisterName || reg.name || '', customerId: t.customerId, customerTitle: t.customerTitle, amount: r2(t.amount), currency: t.currency || reg.currency || 'TRY', type: t.type, description: t.description });
  }
  for (const t of db.bankTransactions || []) {
    const bank = banks.get(t.bankAccountId);
    if (!bank || !inRange(t.date) || t.isCancelled) continue;
    if (!isOwnedByParent(t as any, tenantId, db.bankAccounts, bankAccountIdOf)) continue;
    if (t.direction !== 'IN' && !['HAVALE_EFT_IN', 'POS_COLLECTION', 'CHECK_COLLECTION', 'COLLECTION'].includes(t.type)) continue;
    lines.push({ id: t.id, kind: 'BANK', date: String(t.date || ''), documentNo: t.documentNo || '', accountName: t.bankAccountName || bank.accountName || bank.bankName || '', customerId: t.customerId, customerTitle: t.customerTitle, amount: r2(t.amount), currency: t.currency || bank.currency || 'TRY', type: t.type, description: t.description });
  }
  // Çek/senet kısmi tahsilatları ve tahsil edilmiş çek/senetler (çift sayım yok: tamamlanan statusChangeDate, kısmi partialPayments)
  for (const c of db.checksNotes || []) {
    if (!isOwnedBy(c as any, tenantId)) continue;
    const incoming = c.type.startsWith('INCOMING');
    if (!incoming) continue;
    if (c.status === 'COLLECTED' && inRange(c.statusChangeDate)) {
      lines.push({ id: `${c.id}:full`, kind: 'CHECK', date: String(c.statusChangeDate || ''), documentNo: c.documentNo, accountName: c.bankName || 'Çek/Senet', customerId: c.customerId, customerTitle: c.customerTitle, amount: r2(c.amount), currency: 'TRY', type: c.type, description: 'Çek/senet tahsili' });
    }
    for (const p of c.partialPayments || []) {
      if (!inRange(p.date)) continue;
      lines.push({ id: p.id, kind: 'CHECK', date: String(p.date || ''), documentNo: p.documentNo || c.documentNo, accountName: 'Çek/Senet (kısmi)', customerId: c.customerId, customerTitle: c.customerTitle, amount: r2(p.amount), currency: 'TRY', type: c.type, description: p.description || 'Kısmi tahsilat' });
    }
  }
  lines.sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const byKind = new Map<string, { kind: string; currency: string; count: number; total: number }>();
  const byCurrency = new Map<string, { currency: string; count: number; total: number }>();
  const byCustomer = new Map<string, { customerId: string; customerTitle: string; count: number; total: number; byCurrency: Record<string, number> }>();
  const byMonth = new Map<string, { month: string; currency: string; count: number; total: number }>();
  const byDay = new Map<string, { date: string; currency: string; count: number; total: number }>();
  for (const l of lines) {
    const kk = `${l.kind}:${l.currency}`; const k = byKind.get(kk) || { kind: l.kind, currency: l.currency, count: 0, total: 0 };
    k.count++; k.total = r2(k.total + l.amount); byKind.set(kk, k);
    const c = byCurrency.get(l.currency) || { currency: l.currency, count: 0, total: 0 }; c.count++; c.total = r2(c.total + l.amount); byCurrency.set(l.currency, c);
    const ck = l.customerId || 'UNKNOWN'; const cu = byCustomer.get(ck) || { customerId: ck, customerTitle: l.customerTitle || 'Cari belirtilmemiş', count: 0, total: 0, byCurrency: {} };
    cu.count++; cu.total = r2(cu.total + l.amount); cu.byCurrency[l.currency] = r2((cu.byCurrency[l.currency] || 0) + l.amount); byCustomer.set(ck, cu);
    const month = l.date.slice(0, 7); const mk = `${month}:${l.currency}`; const m = byMonth.get(mk) || { month, currency: l.currency, count: 0, total: 0 };
    m.count++; m.total = r2(m.total + l.amount); byMonth.set(mk, m);
    const dk = `${l.date}:${l.currency}`; const d = byDay.get(dk) || { date: l.date, currency: l.currency, count: 0, total: 0 };
    d.count++; d.total = r2(d.total + l.amount); byDay.set(dk, d);
  }
  res.json({
    success: true, from: range.from, to: range.to,
    lines,
    byKind: [...byKind.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.currency.localeCompare(b.currency)),
    byCurrency: [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    byCustomer: [...byCustomer.values()].sort((a, b) => b.total - a.total),
    byMonth: [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month) || a.currency.localeCompare(b.currency)),
    byDay: [...byDay.values()].sort((a, b) => b.date.localeCompare(a.date) || a.currency.localeCompare(b.currency)),
    totals: { count: lines.length, byCurrency: [...byCurrency.values()] },
  });
});

/**
 * Çek / Senet Durum Listesi: tür, durum, vade, cari filtresiyle portföy
 * dökümü. Kısmi tahsil edilmiş evrakların kalanı `remainingAmount` ile
 * gösterilir. Salt okunur.
 */
v1ReportsRouter.get('/checks-status', requirePermission(PERMISSIONS.REPORTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const q = req.query as Record<string, string>;
  const today = new Date().toISOString().slice(0, 10);
  const customers = new Map((db.customers || []).map(c => [c.id, c]));
  const all = (db.checksNotes || []).filter(c => isOwnedBy(c as any, tenantId) || ownsCheck(c, customers.get(c.customerId), tenantId));
  const rows = all.map(c => {
    // Tamamlanmış evrakta (COLLECTED/PAID) tahsil edilen = tam tutar; kısmi
    // alanı yalnız kısmi tahsilatta dolar. Aksi halde tamamlanan çek 0 tahsil
    // gibi görünürdü.
    const collected = c.status === 'COLLECTED' || c.status === 'PAID'
      ? r2(Number(c.amount) || 0)
      : r2(c.collectedAmount || 0);
    const remaining = r2(Math.max(0, (Number(c.amount) || 0) - collected));
    const overdueDays = c.status === 'IN_PORTFOLIO' && c.maturityDate && c.maturityDate < today
      ? Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${c.maturityDate}T00:00:00Z`)) / 86400000)) : 0;
    const direction = c.type.startsWith('INCOMING') ? 'INCOMING' : 'OUTGOING';
    const kind = c.type.includes('CHECK') ? 'CHECK' : 'PROMISSORY';
    return {
      id: c.id, documentNo: c.documentNo, type: c.type, kind, direction,
      bankName: c.bankName, branchName: c.branchName, checkNumber: c.checkNumber,
      drawer: c.drawer, customerId: c.customerId, customerTitle: c.customerTitle,
      amount: r2(c.amount), collectedAmount: collected, remainingAmount: remaining,
      issueDate: c.issueDate, maturityDate: c.maturityDate, status: c.status,
      statusChangeDate: c.statusChangeDate, overdueDays,
      partialCount: (c.partialPayments || []).length,
    };
  }).filter(r => {
    if (q.kind && q.kind !== 'ALL' && r.kind !== q.kind) return false;
    if (q.direction && q.direction !== 'ALL' && r.direction !== q.direction) return false;
    if (q.status && q.status !== 'ALL' && r.status !== q.status) return false;
    if (q.customerId && r.customerId !== q.customerId) return false;
    if (q.from && String(r.maturityDate || '') < q.from) return false;
    if (q.to && String(r.maturityDate || '') > q.to) return false;
    if (q.overdue === '1' && r.overdueDays <= 0) return false;
    if (q.search) { const s = String(q.search).toLocaleLowerCase('tr-TR'); if (!`${r.documentNo} ${r.customerTitle} ${r.drawer} ${r.bankName || ''}`.toLocaleLowerCase('tr-TR').includes(s)) return false; }
    return true;
  }).sort((a, b) => String(a.maturityDate || '').localeCompare(String(b.maturityDate || '')) || String(a.documentNo).localeCompare(String(b.documentNo)));

  const byStatus: Record<string, { count: number; amount: number; remaining: number }> = {};
  const byKind: Record<string, { count: number; amount: number; remaining: number }> = {};
  for (const r of rows) {
    const s = byStatus[r.status] || { count: 0, amount: 0, remaining: 0 }; s.count++; s.amount = r2(s.amount + r.amount); s.remaining = r2(s.remaining + r.remainingAmount); byStatus[r.status] = s;
    const k = byKind[r.kind] || { count: 0, amount: 0, remaining: 0 }; k.count++; k.amount = r2(k.amount + r.amount); k.remaining = r2(k.remaining + r.remainingAmount); byKind[r.kind] = k;
  }
  res.json({
    success: true, today, rows,
    byStatus, byKind,
    totals: {
      count: rows.length,
      amount: r2(rows.reduce((s, r) => s + r.amount, 0)),
      collectedAmount: r2(rows.reduce((s, r) => s + r.collectedAmount, 0)),
      remainingAmount: r2(rows.reduce((s, r) => s + r.remainingAmount, 0)),
      overdueCount: rows.filter(r => r.overdueDays > 0).length,
      partialCount: rows.filter(r => r.partialCount > 0).length,
    },
  });
});
