/**
 * İŞBEY CLOUD — Sayım Fişleri (2026-10-12)
 * ========================================
 *  - GET /api/v1/stock-counts — tenant'ın sayım fişleri (yeniden eskiye).
 *  - GET /api/v1/stock-counts/:id/html — sayım fişi rapor HTML'i.
 *
 * GÜVENLİK: requireAuth + resolveTenant + `products.view`. Tenant izolasyonu
 * zorunlu. Yalnız COMPLETED fişler raporlanır.
 */

import { Router, Request, Response } from 'express';
import { storage } from '../../db/storage';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import { renderStockCountHtml } from '../../services/stockCountReportService';
import { inWarehouseScope } from '../../security/warehouseAccess';
import {
  recordStockCountVarianceSlip, applyStockCountVarianceMovements, listStockCountVarianceSlips,
  findStockCountVarianceSlip, StockCountVarianceError,
} from '../../services/stockCountVarianceSlip';

export const v1StockCountsRouter = Router();

v1StockCountsRouter.use(requireAuth, resolveTenant);

v1StockCountsRouter.get('/', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const list = (db.stockCounts || [])
    .filter(s => s.tenantId === tenantId && inWarehouseScope(tenantId, s.warehouseId))
    .map(s => ({
      ...s,
      plusCount: s.items.filter(i => i.variance > 0).length,
      minusCount: s.items.filter(i => i.variance < 0).length,
      exactCount: s.items.filter(i => i.variance === 0).length,
    }))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  res.json({ success: true, stockCounts: list });
});

v1StockCountsRouter.get('/:id/html', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const id = Array.isArray(req.params.id) ? req.params.id[0] : String(req.params.id || '');
  const count = storage.getState().stockCounts?.find(s => s.id === id && s.tenantId === tenantId);
  if (count && !inWarehouseScope(tenantId, count.warehouseId)) {
    return res.status(404).json({ success: false, message: 'Sayım fişi bulunamadı.' });
  }
  try {
    const { html, documentNo } = renderStockCountHtml(id, tenantId);
    if (req.query.download === '1') {
      const safe = String(documentNo || 'sayim').replace(/[^\w\-]+/g, '_').slice(0, 60);
      res.setHeader('Content-Disposition', `attachment; filename="Sayim_${safe}.html"`);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err: any) {
    const msg = String(err?.message || 'Sayım fişi görüntülenemedi.');
    const status = /bulunamadı/i.test(msg) ? 404 : /tamamlanmış/i.test(msg) ? 409 : 400;
    res.status(status).json({ success: false, message: msg });
  }
});

// ─── SAYIM FARKI FİŞİ (2026-12-17 — Logo Cloud uyarlaması) ──────────────────
// Tamamlanmış sayımdan fark fişi üretir (her farklı satır: fazla → GİRİŞ,
// eksik → ÇIKIŞ düzeltme hareketi). Aynı sayım için ikinci fiş 409.
// `applyMovements:true` ise hareketler hemen yazılır; false ise yalnız fiş
// üretilir, sonradan /apply ile tek seferde uygulanır.

const param = (v: unknown): string => Array.isArray(v) ? String(v[0] ?? '') : String(v ?? '');

v1StockCountsRouter.get('/variance-slips', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const slips = listStockCountVarianceSlips(storage.getState(), tenantId);
  res.json({ success: true, slips });
});

v1StockCountsRouter.get('/variance-slips/:slipId', requirePermission(PERMISSIONS.PRODUCTS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const slip = findStockCountVarianceSlip(storage.getState(), tenantId, param(req.params.slipId));
  if (!slip) return res.status(404).json({ success: false, message: 'Sayım fark fişi bulunamadı.' });
  res.json({ success: true, slip });
});

v1StockCountsRouter.post('/variance-slips', requirePermission(PERMISSIONS.PRODUCTS_UPDATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const stockCountId = typeof req.body?.stockCountId === 'string' ? req.body.stockCountId.trim() : '';
  if (!stockCountId) return res.status(400).json({ success: false, message: 'Sayım fişi seçilmelidir (stockCountId).' });
  try {
    const result = await storage.runTransaction(draft => {
      const count = (draft.stockCounts || []).find(s => s.id === stockCountId && s.tenantId === tenantId);
      if (count && !inWarehouseScope(tenantId, count.warehouseId)) {
        throw new StockCountVarianceError(403, 'WAREHOUSE_SCOPE', 'Bu depoda işlem yapma yetkiniz yok.');
      }
      const out = recordStockCountVarianceSlip(draft, tenantId, user.id, stockCountId,
        { applyMovements: req.body?.applyMovements === true, notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined },
        d => storage.nextSequenceInTransaction(d, 'COUNT_VARIANCE'));
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'CREATE', module: 'STOCK', documentNo: out.slip.documentNo, ipAddress: req.ip || '127.0.0.1',
        details: `Sayım farkı fişi (${out.slip.countNumber}): +${out.slip.totalIn} giriş, -${out.slip.totalOut} çıkış${out.slip.movementsApplied ? `, ${out.movementsWritten} hareket yazıldı` : ', hareketler henüz uygulanmadı'}` });
      return out;
    });
    res.status(201).json({ success: true, slip: result.slip, movementsWritten: result.movementsWritten, message: 'Sayım farkı fişi oluşturuldu.' });
  } catch (err: any) {
    res.status(err instanceof StockCountVarianceError ? err.statusCode : 400).json({ success: false, code: (err as any)?.code, message: err?.message || 'Sayım farkı fişi oluşturulamadı.' });
  }
});

v1StockCountsRouter.post('/variance-slips/:slipId/apply', requirePermission(PERMISSIONS.PRODUCTS_UPDATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  try {
    const result = await storage.runTransaction(draft => {
      const existing = findStockCountVarianceSlip(draft, tenantId, param(req.params.slipId));
      if (existing && !inWarehouseScope(tenantId, existing.warehouseId)) {
        throw new StockCountVarianceError(403, 'WAREHOUSE_SCOPE', 'Bu depoda işlem yapma yetkiniz yok.');
      }
      const out = applyStockCountVarianceMovements(draft, tenantId, user.id, param(req.params.slipId));
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'UPDATE', module: 'STOCK', documentNo: out.slip.documentNo, ipAddress: req.ip || '127.0.0.1',
        details: `Sayım farkı fişinin stok hareketleri uygulandı: ${out.movementsWritten} hareket` });
      return out;
    });
    res.json({ success: true, slip: result.slip, movementsWritten: result.movementsWritten, message: 'Sayım farkı hareketleri uygulandı.' });
  } catch (err: any) {
    res.status(err instanceof StockCountVarianceError ? err.statusCode : 400).json({ success: false, code: (err as any)?.code, message: err?.message || 'Hareketler uygulanamadı.' });
  }
});
