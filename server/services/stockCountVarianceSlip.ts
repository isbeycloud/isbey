/**
 * İŞBEY CLOUD — SAYIM FARKI FİŞİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Tamamlanmış bir stok sayımından (StockCount, status COMPLETED) FARK FİŞİ
 * üretir: her farklı satır için (fazla → giriş, eksik → çıkış) TEK bir stok
 * düzeltme hareketi yazar. "Yalnız fiş üret" seçeneğinde hareket YAZMAZ.
 *
 * - TEK SEFERLİK (idempotent): aynı sayım için ikinci kez fiş üretilemez /
 *   hareket yazılamaz (aynı `stockCountId` ile mevcut fiş varsa 409).
 * - Sıfır fark satırı için hareket yazılmaz.
 * - Fiş, sayımın stok farklarını `sourceCountId` ile izler; mevcut stok
 *   hareketi üretme mantığına DOKUNMAZ (yalnızca yeni kayıt ekler).
 * - Tüm fonksiyonlar saf çalışır (storage'a yazmaz); kalıcılık route'ta.
 */

import type { DatabaseState, StockCount, StockCountVarianceSlip, StockMovement, Warehouse } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';

const roundQty = (n: number) => Math.round((Number(n) || 0) * 1000) / 1000;
const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export class StockCountVarianceError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message); }
}

export interface VarianceSlipLine {
  stockCountItemIndex: number;
  productId: string;
  variantId?: string;
  productCode: string;
  productName: string;
  variantName?: string;
  unit: string;
  systemQuantity: number;
  countedQuantity: number;
  variance: number;
  direction: 'IN' | 'OUT';
  quantity: number;
  unitPrice: number;
  totalAmount: number;
}

/** Sayım farklarını fiş satırlarına çevirir (sıfır fark atlanır). Saf. */
export function buildVarianceLines(db: DatabaseState, tenantId: string, count: StockCount): VarianceSlipLine[] {
  const lines: VarianceSlipLine[] = [];
  (count.items || []).forEach((it, index) => {
    const variance = roundQty(Number(it.variance) || 0);
    if (Math.abs(variance) < 0.0005) return;
    const product = (db.products || []).find(p => p.id === it.productId && isOwnedBy(p as { tenantId?: string; companyId?: string }, tenantId));
    const variant = it.variantId ? product?.variants?.find(v => v.id === it.variantId) : undefined;
    const unitPrice = round2(Number(variant?.purchasePrice ?? product?.purchasePrice ?? 0) || 0);
    const quantity = roundQty(Math.abs(variance));
    lines.push({
      stockCountItemIndex: index, productId: it.productId, variantId: it.variantId,
      productCode: it.productCode, productName: it.productName, variantName: it.variantName,
      unit: it.unit, systemQuantity: roundQty(it.systemQuantity), countedQuantity: roundQty(it.countedQuantity),
      variance, direction: variance > 0 ? 'IN' : 'OUT', quantity, unitPrice, totalAmount: round2(quantity * unitPrice),
    });
  });
  return lines;
}

export interface StockCountVarianceSlipInput {
  /** true ise stok hareketleri de yazılır; false ise yalnız fiş üretilir. */
  applyMovements?: boolean;
  notes?: string;
}

export interface StockCountVarianceSlipResult {
  slip: StockCountVarianceSlip;
  movementsWritten: number;
}

/**
 * Tamamlanmış sayımdan fark fişi üretir. Aynı sayım için mevcut fiş varsa 409.
 * applyMovements=true ise her farklı satır için stok hareketi yazar
 * (documentType ADJUSTMENT, movementType COUNT_ADJUSTMENT).
 */
export function recordStockCountVarianceSlip(
  db: DatabaseState, tenantId: string, userId: string, countId: string,
  input: StockCountVarianceSlipInput | undefined,
  nextDocumentNo: (draft: DatabaseState) => string,
): StockCountVarianceSlipResult {
  const count = (db.stockCounts || []).find(s => s.id === countId && s.tenantId === tenantId);
  if (!count) throw new StockCountVarianceError(404, 'COUNT_NOT_FOUND', 'Sayım fişi bulunamadı.');
  if (count.status !== 'COMPLETED') throw new StockCountVarianceError(409, 'COUNT_NOT_COMPLETED', 'Yalnız tamamlanmış sayımdan fark fişi üretilebilir.');
  if ((db.stockCountVarianceSlips || []).some(s => s.tenantId === tenantId && s.stockCountId === countId)) {
    throw new StockCountVarianceError(409, 'SLIP_ALREADY_EXISTS', 'Bu sayım için fark fişi zaten üretilmiş.');
  }
  const warehouse = (db.warehouses || []).find(w => w.id === count.warehouseId && isOwnedBy(w as { tenantId?: string; companyId?: string }, tenantId));
  if (!warehouse) throw new StockCountVarianceError(404, 'WAREHOUSE_NOT_FOUND', 'Sayımın deposu bulunamadı.');

  const lines = buildVarianceLines(db, tenantId, count);
  if (lines.length === 0) {
    throw new StockCountVarianceError(400, 'NO_VARIANCE', 'Sayımda fark yok; fark fişi üretilemez.');
  }
  const documentNo = nextDocumentNo(db);
  const now = new Date().toISOString();
  const applyMovements = input?.applyMovements === true;
  const movements: StockMovement[] = [];
  if (applyMovements) {
    for (const line of lines) {
      const movement: StockMovement = {
        id: `sm-svf-${Date.now()}-${movements.length}-${Math.random().toString(36).slice(2, 6)}`,
        tenantId, warehouseId: warehouse.id, warehouseName: warehouse.name,
        productId: line.productId, productCode: line.productCode, productName: line.productName,
        variantId: line.variantId, variantName: line.variantName,
        documentNo, documentType: 'ADJUSTMENT', movementType: 'COUNT_ADJUSTMENT',
        quantity: line.quantity, direction: line.direction, unitPrice: line.unitPrice, totalAmount: line.totalAmount,
        date: now.slice(0, 10),
        notes: `Sayım farkı fişi (${documentNo}) · ${count.countNumber}: sistem ${line.systemQuantity} → sayılan ${line.countedQuantity}`,
        userId, createdAt: now,
      };
      movements.push(movement);
    }
    db.stockMovements = [...(db.stockMovements || []), ...movements];
  }

  const slip: StockCountVarianceSlip = {
    id: `svs-${now.replace(/\D/g, '')}-${Math.random().toString(36).slice(2, 8)}`,
    tenantId, companyId: tenantId, documentNo, stockCountId: count.id, countNumber: count.countNumber,
    warehouseId: warehouse.id, warehouseName: warehouse.name,
    lines, totalIn: roundQty(lines.filter(l => l.direction === 'IN').reduce((s, l) => s + l.quantity, 0)),
    totalOut: roundQty(lines.filter(l => l.direction === 'OUT').reduce((s, l) => s + l.quantity, 0)),
    totalValue: round2(lines.reduce((s, l) => s + (l.direction === 'IN' ? l.totalAmount : -l.totalAmount), 0)),
    movementsApplied: applyMovements, movementsWritten: movements.length,
    notes: typeof input?.notes === 'string' && input.notes.trim() ? input.notes.trim().slice(0, 500) : undefined,
    userId, createdAt: now,
  };
  db.stockCountVarianceSlips = [...(db.stockCountVarianceSlips || []), slip];
  return { slip, movementsWritten: movements.length };
}

/** Uygulanmamış (yalnız fiş) fark fişinin stok hareketlerini sonradan uygular; tek seferlik. */
export function applyStockCountVarianceMovements(db: DatabaseState, tenantId: string, userId: string, slipId: string): { slip: StockCountVarianceSlip; movementsWritten: number } {
  const slip = (db.stockCountVarianceSlips || []).find(s => s.id === slipId && s.tenantId === tenantId);
  if (!slip) throw new StockCountVarianceError(404, 'SLIP_NOT_FOUND', 'Sayım fark fişi bulunamadı.');
  if (slip.movementsApplied) throw new StockCountVarianceError(409, 'MOVEMENTS_ALREADY_APPLIED', 'Bu fark fişinin stok hareketleri zaten uygulanmış.');
  const warehouse = (db.warehouses || []).find(w => w.id === slip.warehouseId && isOwnedBy(w as { tenantId?: string; companyId?: string }, tenantId));
  if (!warehouse) throw new StockCountVarianceError(404, 'WAREHOUSE_NOT_FOUND', 'Fişin deposu bulunamadı.');
  const now = new Date().toISOString();
  const movements: StockMovement[] = slip.lines.map((line, i) => ({
    id: `sm-svf-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
    tenantId, warehouseId: warehouse.id, warehouseName: warehouse.name,
    productId: line.productId, productCode: line.productCode, productName: line.productName,
    variantId: line.variantId, variantName: line.variantName,
    documentNo: slip.documentNo, documentType: 'ADJUSTMENT', movementType: 'COUNT_ADJUSTMENT',
    quantity: line.quantity, direction: line.direction, unitPrice: line.unitPrice, totalAmount: line.totalAmount,
    date: now.slice(0, 10),
    notes: `Sayım farkı fişi (${slip.documentNo}) · ${slip.countNumber}: sistem ${line.systemQuantity} → sayılan ${line.countedQuantity}`,
    userId, createdAt: now,
  }));
  db.stockMovements = [...(db.stockMovements || []), ...movements];
  const updated: StockCountVarianceSlip = { ...slip, movementsApplied: true, movementsWritten: movements.length };
  db.stockCountVarianceSlips = (db.stockCountVarianceSlips || []).map(s => s.id === slip.id ? updated : s);
  return { slip: updated, movementsWritten: movements.length };
}

export function listStockCountVarianceSlips(db: DatabaseState, tenantId: string): StockCountVarianceSlip[] {
  return (db.stockCountVarianceSlips || []).filter(s => s.tenantId === tenantId).slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export function findStockCountVarianceSlip(db: DatabaseState, tenantId: string, id: string): StockCountVarianceSlip | undefined {
  return (db.stockCountVarianceSlips || []).find(s => s.id === id && s.tenantId === tenantId);
}

export type { Warehouse };
