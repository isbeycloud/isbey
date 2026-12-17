/**
 * İŞBEY CLOUD — SERİ / LOT TAKİBİ (2026-12-16) — Logo Cloud uyarlaması
 * ======================================================================
 * Ürün kartındaki `trackSerial` / `trackLot` bayrakları artık GERÇEKTEN
 * çalışır: fatura kalemlerinde lot numarası, seri numaraları, son kullanma ve
 * üretim tarihi taşınır; stok hareketine iz olarak yazılır; lot/seri özeti ve
 * raporu bu modülden türetilir.
 *
 * TASARIM
 * -------
 * - TÜM fonksiyonlar SAF: storage'a yazmaz, ağa çıkmaz. Doğrulama çağıran
 *   route'larda yapılır; burada yalnız karar + türetim vardır.
 * - GERİYE DÖNÜK UYUM: `trackSerial`/`trackLot` tanımlı DEĞİLSE (eski ürün)
 *   seri/lot zorunluluğu YOKTUR; mevcut davranış birebir korunur.
 * - SERİ NUMARASI KURALI: seri numaralı üründe her birim için benzersiz seri
 *   no gerekir (adet kadar). Aynı seri numarası stoğa ikinci kez GİREMEZ
 *   (mükerrer seri = kayıp/karışıklık kaynağı); çıkışta ise yalnız MEVCUT
 *   (stokta görünen) seri numaraları seçilebilir.
 * - LOT KURALI: lot numaralı üründe lot no zorunludur (birden çok birim aynı
 *   lotu paylaşır). Lot bakiyesi = giriş − çıkış (lot bazında).
 * - Sonsuz döngü/sessizlik yok: ihlal AÇIK hata mesajı döner (Error).
 */

import type { DatabaseState, Invoice, InvoiceItem, Product, StockMovement } from '../db/schema';

export interface SerialLotFields {
  lotNo?: string;
  serialNumbers?: string[];
  expiryDate?: string;
  productionDate?: string;
}

export interface SerialLotPolicy {
  trackSerial: boolean;
  trackLot: boolean;
}

export function productPolicy(product: Pick<Product, 'trackSerial' | 'trackLot'> | undefined | null): SerialLotPolicy {
  return { trackSerial: product?.trackSerial === true, trackLot: product?.trackLot === true };
}

const norm = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
function normSerials(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(v => norm(v)).filter(Boolean))];
}
const round4 = (n: number) => Math.round((Number(n) || 0) * 10000) / 10000;

export interface SerialLotIssue {
  code: 'SERIAL_REQUIRED' | 'SERIAL_COUNT_MISMATCH' | 'SERIAL_DUPLICATE' | 'LOT_REQUIRED' | 'SERIAL_NOT_IN_STOCK' | 'SERIAL_NOT_FOUND' | 'INVALID_QUANTITY';
  message: string;
}

export interface SerialLotValidationResult {
  ok: boolean;
  issues: SerialLotIssue[];
  normalized: SerialLotFields;
}

/**
 * Bir belge satırının seri/lot alanlarını ürün politikasına göre doğrular.
 * `direction`:
 *  - 'IN'  → stoğa giriş (alış faturası, sayım fazlası, açılış): seri no'lar
 *            yeni olmalı; aynı seri zaten stokta/başka lotta olamaz.
 *  - 'OUT' → stoktan çıkış (satış faturası): seri no'lar stokta MEVCUT olmalı.
 */
export function validateSerialLotLine(
  product: Pick<Product, 'trackSerial' | 'trackLot' | 'name'> | undefined | null,
  item: SerialLotFields & { quantity?: number },
  availableSerials: Iterable<string> = [],
  direction: 'IN' | 'OUT' = 'OUT',
): SerialLotValidationResult {
  const policy = productPolicy(product);
  const issues: SerialLotIssue[] = [];
  const normalized: SerialLotFields = {};
  const quantity = Number(item?.quantity);
  const rawSerials = Array.isArray(item?.serialNumbers) ? item.serialNumbers.map(v => norm(v)).filter(Boolean) : [];
  const serials = normSerials(item?.serialNumbers);
  const lot = norm(item?.lotNo);
  const expiry = norm(item?.expiryDate);
  const production = norm(item?.productionDate);
  if (expiry) normalized.expiryDate = expiry;
  if (production) normalized.productionDate = production;

  if (!policy.trackSerial && !policy.trackLot) {
    // Takip yok: alanlar varsa yine de taşınır (bilgi amaçlı) ama ZORUNLULUK YOK.
    if (lot) normalized.lotNo = lot;
    if (serials.length) normalized.serialNumbers = serials;
    return { ok: true, issues, normalized };
  }

  if (!(quantity > 0) || !Number.isFinite(quantity)) {
    issues.push({ code: 'INVALID_QUANTITY', message: `${product?.name || 'Ürün'}: miktar geçersiz.` });
    return { ok: false, issues, normalized };
  }

  if (policy.trackLot) {
    if (!lot) issues.push({ code: 'LOT_REQUIRED', message: `${product?.name || 'Ürün'}: lot numarası zorunludur (lot takipli ürün).` });
    else normalized.lotNo = lot;
  } else if (lot) {
    normalized.lotNo = lot;
  }

  if (policy.trackSerial) {
    const whole = Math.abs(quantity - Math.round(quantity)) < 1e-9;
    if (!whole) {
      issues.push({ code: 'INVALID_QUANTITY', message: `${product?.name || 'Ürün'}: seri numaralı ürünün miktarı tam sayı olmalıdır.` });
    }
    if (serials.length !== Math.round(quantity)) {
      issues.push({ code: serials.length === 0 ? 'SERIAL_REQUIRED' : 'SERIAL_COUNT_MISMATCH',
        message: `${product?.name || 'Ürün'}: ${Math.round(quantity)} adet için ${Math.round(quantity)} benzersiz seri numarası girin (girilen: ${serials.length}).` });
    }
    if (rawSerials.length !== new Set(rawSerials).size) {
      issues.push({ code: 'SERIAL_DUPLICATE', message: `${product?.name || 'Ürün'}: aynı seri numarası satırda birden çok kez girildi.` });
    }
    if (issues.length === 0) {
      const stock = new Set([...availableSerials].map(s => norm(s)).filter(Boolean));
      if (direction === 'OUT') {
        const missing = serials.filter(s => !stock.has(s));
        if (missing.length) {
          issues.push({ code: 'SERIAL_NOT_IN_STOCK', message: `${product?.name || 'Ürün'}: stokta olmayan seri numarası: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''}.` });
        }
      } else {
        const dup = serials.filter(s => stock.has(s));
        if (dup.length) {
          issues.push({ code: 'SERIAL_DUPLICATE', message: `${product?.name || 'Ürün'}: bu seri numarası zaten stokta kayıtlı: ${dup.slice(0, 5).join(', ')}${dup.length > 5 ? '…' : ''}.` });
        }
      }
    }
    normalized.serialNumbers = serials;
  } else if (serials.length) {
    normalized.serialNumbers = serials;
  }

  return { ok: issues.length === 0, issues, normalized };
}

/** Seri numaraları temizler; boş/tekrarlı olanları atar (kalıcı yazım için). */
export function cleanSerialLotFields(input: SerialLotFields | undefined | null): SerialLotFields {
  const lotNo = norm(input?.lotNo);
  const serialNumbers = normSerials(input?.serialNumbers);
  const expiryDate = norm(input?.expiryDate);
  const productionDate = norm(input?.productionDate);
  const out: SerialLotFields = {};
  if (lotNo) out.lotNo = lotNo;
  if (serialNumbers.length) out.serialNumbers = serialNumbers;
  if (expiryDate) out.expiryDate = expiryDate;
  if (productionDate) out.productionDate = productionDate;
  return out;
}

// ─── Stoktaki seri numaraları & lot bakiyeleri ───────────────────────────────

function isOwned(r: { tenantId?: string; companyId?: string }, tenantId: string): boolean {
  const t = r.tenantId || r.companyId;
  return t ? t === tenantId : tenantId === 'tnt-isbey';
}

function movementKey(productId: string, variantId?: string): string {
  return variantId ? `${productId}::${variantId}` : productId;
}

export interface SerialStock {
  serial: string;
  productId: string;
  variantId?: string;
  lotNo?: string;
  expiryDate?: string;
  inDate?: string;
  documentNo?: string;
}

export interface LotStock {
  productId: string;
  variantId?: string;
  lotNo: string;
  /** Giriş − çıkış (kalan lot miktarı). */
  balance: number;
  inQuantity: number;
  outQuantity: number;
  expiryDate?: string;
  productionDate?: string;
  lastDate?: string;
  documents: string[];
}

export interface SerialLotLedger {
  /** productKey → stoktaki benzersiz seri numaraları (çıkışlar düşülmüş). */
  serialsByProduct: Map<string, SerialStock[]>;
  /** productKey → lot bakiyeleri. */
  lotsByProduct: Map<string, LotStock[]>;
}

/** Hareketlerdeki seri/lot izlerinden stoktaki seri ve lot durumunu türetir. */
export function deriveSerialLotLedger(
  movements: StockMovement[],
  tenantId: string,
): SerialLotLedger {
  const sorted = [...(movements || [])].filter(m => isOwned(m as { tenantId?: string; companyId?: string }, tenantId))
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || String(a.id || '').localeCompare(String(b.id || '')));
  const serials = new Map<string, Map<string, SerialStock>>();
  const lots = new Map<string, Map<string, LotStock>>();

  for (const m of sorted) {
    const key = movementKey(m.productId, m.variantId);
    const serialList = normSerials((m as { serialNumbers?: string[] }).serialNumbers);
    const lotNo = norm((m as { lotNo?: string }).lotNo);
    const expiryDate = norm((m as { expiryDate?: string }).expiryDate);
    const qty = Math.abs(Number(m.quantity) || 0);
    const isTransfer = m.movementType === 'TRANSFER_IN' || m.movementType === 'TRANSFER_OUT';
    const dir: 'IN' | 'OUT' = m.direction === 'OUT' ? 'OUT' : 'IN';

    if (serialList.length && !isTransfer) {
      const bucket = serials.get(key) || new Map<string, SerialStock>();
      for (const serial of serialList) {
        if (dir === 'IN') {
          bucket.set(serial, { serial, productId: m.productId, variantId: m.variantId, lotNo: lotNo || undefined, expiryDate: expiryDate || undefined, inDate: m.date, documentNo: m.documentNo });
        } else {
          bucket.delete(serial);
        }
      }
      serials.set(key, bucket);
    }

    if (lotNo && !isTransfer) {
      const bucket = lots.get(key) || new Map<string, LotStock>();
      const current = bucket.get(lotNo) || { productId: m.productId, variantId: m.variantId, lotNo, balance: 0, inQuantity: 0, outQuantity: 0, expiryDate: undefined, productionDate: undefined, documents: [] };
      if (dir === 'IN') current.inQuantity = round4(current.inQuantity + qty);
      else current.outQuantity = round4(current.outQuantity + qty);
      current.balance = round4(current.inQuantity - current.outQuantity);
      if (expiryDate) current.expiryDate = expiryDate;
      const prodDate = norm((m as { productionDate?: string }).productionDate);
      if (prodDate) current.productionDate = prodDate;
      current.lastDate = m.date;
      if (m.documentNo && !current.documents.includes(m.documentNo)) current.documents = [...current.documents, m.documentNo].slice(-20);
      bucket.set(lotNo, current);
      lots.set(key, bucket);
    }
  }

  const serialsByProduct = new Map<string, SerialStock[]>();
  for (const [key, bucket] of serials) serialsByProduct.set(key, [...bucket.values()].sort((a, b) => a.serial.localeCompare(b.serial, 'tr')));
  const lotsByProduct = new Map<string, LotStock[]>();
  for (const [key, bucket] of lots) lotsByProduct.set(key, [...bucket.values()].sort((a, b) => a.lotNo.localeCompare(b.lotNo, 'tr')));
  return { serialsByProduct, lotsByProduct };
}

/** Bir ürün+varyantın şu an stokta görünen seri numaraları (çıkış kontrolü için). */
export function availableSerialNumbers(ledger: SerialLotLedger, productId: string, variantId?: string): string[] {
  return (ledger.serialsByProduct.get(movementKey(productId, variantId)) || []).map(s => s.serial);
}

// ─── Seri / Lot Raporu ───────────────────────────────────────────────────────

export interface LotSummaryRow {
  productId: string;
  productCode: string;
  productName: string;
  variantId?: string;
  variantName?: string;
  lotNo: string;
  balance: number;
  inQuantity: number;
  outQuantity: number;
  expiryDate?: string;
  productionDate?: string;
  lastDate?: string;
  /** Son kullanma tarihi bugünden önce mi (geçmiş)? */
  expired?: boolean;
  /** 30 gün içinde son kullanacak lot mu? */
  expiringSoon?: boolean;
  documents: string[];
}

export interface SerialSummaryRow {
  productId: string;
  productCode: string;
  productName: string;
  variantId?: string;
  variantName?: string;
  serial: string;
  lotNo?: string;
  expiryDate?: string;
  inDate?: string;
  documentNo?: string;
  expired?: boolean;
}

export interface SerialLotReport {
  today: string;
  lotRows: LotSummaryRow[];
  serialRows: SerialSummaryRow[];
  totals: { lotCount: number; lotBalance: number; serialInStock: number; expiredLots: number; expiringSoonLots: number };
}

export interface SerialLotReportFilter {
  productId?: string;
  variantId?: string;
  lotNo?: string;
  serial?: string;
  /** Yalnız son kullanma tarihi geçmiş / yaklaşan lotlar. */
  expiry?: 'ALL' | 'EXPIRED' | 'SOON';
  today?: string;
  /** Arama (ürün kodu/adı, lot, seri). */
  search?: string;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Seri / Lot raporu — hareketlerdeki izlerden türetilir; stokta olan seri ve lotlar. */
export function buildSerialLotReport(
  db: Pick<DatabaseState, 'stockMovements' | 'products'>,
  tenantId: string,
  filter: SerialLotReportFilter = {},
): SerialLotReport {
  const today = filter.today || new Date().toISOString().slice(0, 10);
  const soonLimit = addDays(today, 30);
  const ledger = deriveSerialLotLedger(db.stockMovements || [], tenantId);
  const products = new Map((db.products || []).filter(p => isOwned(p, tenantId)).map(p => [p.id, p]));
  const q = norm(filter.search).toLocaleLowerCase('tr-TR');

  const productInfo = (productId: string, variantId?: string) => {
    const p = products.get(productId);
    const v = variantId ? p?.variants?.find(x => x.id === variantId) : undefined;
    return { code: p?.code || '', name: p?.name || '', variantName: v?.name, product: p, variant: v };
  };

  const lotRows: LotSummaryRow[] = [];
  for (const list of ledger.lotsByProduct.values()) {
    for (const l of list) {
      if (filter.productId && l.productId !== filter.productId) continue;
      if (filter.variantId && (l.variantId || '') !== filter.variantId) continue;
      if (filter.lotNo && l.lotNo.toLocaleLowerCase('tr-TR') !== filter.lotNo.toLocaleLowerCase('tr-TR')) continue;
      const expired = !!l.expiryDate && l.expiryDate < today;
      const expiringSoon = !!l.expiryDate && !expired && l.expiryDate <= soonLimit;
      if (filter.expiry === 'EXPIRED' && !expired) continue;
      if (filter.expiry === 'SOON' && !expiringSoon) continue;
      const info = productInfo(l.productId, l.variantId);
      if (q && !`${info.code} ${info.name} ${info.variantName || ''} ${l.lotNo}`.toLocaleLowerCase('tr-TR').includes(q)) continue;
      lotRows.push({
        productId: l.productId, productCode: info.code, productName: info.name, variantId: l.variantId, variantName: info.variantName,
        lotNo: l.lotNo, balance: l.balance, inQuantity: l.inQuantity, outQuantity: l.outQuantity,
        expiryDate: l.expiryDate, productionDate: l.productionDate, lastDate: l.lastDate,
        expired: expired || undefined, expiringSoon: expiringSoon || undefined, documents: l.documents,
      });
    }
  }
  lotRows.sort((a, b) => a.productCode.localeCompare(b.productCode, 'tr') || a.lotNo.localeCompare(b.lotNo, 'tr'));

  const serialRows: SerialSummaryRow[] = [];
  for (const list of ledger.serialsByProduct.values()) {
    for (const s of list) {
      if (filter.productId && s.productId !== filter.productId) continue;
      if (filter.variantId && (s.variantId || '') !== filter.variantId) continue;
      if (filter.serial && s.serial.toLocaleLowerCase('tr-TR') !== filter.serial.toLocaleLowerCase('tr-TR')) continue;
      const info = productInfo(s.productId, s.variantId);
      if (q && !`${info.code} ${info.name} ${info.variantName || ''} ${s.serial} ${s.lotNo || ''}`.toLocaleLowerCase('tr-TR').includes(q)) continue;
      serialRows.push({
        productId: s.productId, productCode: info.code, productName: info.name, variantId: s.variantId, variantName: info.variantName,
        serial: s.serial, lotNo: s.lotNo, expiryDate: s.expiryDate, inDate: s.inDate, documentNo: s.documentNo,
        expired: (!!s.expiryDate && s.expiryDate < today) || undefined,
      });
    }
  }
  serialRows.sort((a, b) => a.productCode.localeCompare(b.productCode, 'tr') || a.serial.localeCompare(b.serial, 'tr'));

  const totals = {
    lotCount: lotRows.length,
    lotBalance: round4(lotRows.reduce((s, r) => s + r.balance, 0)),
    serialInStock: serialRows.length,
    expiredLots: lotRows.filter(r => r.expired).length,
    expiringSoonLots: lotRows.filter(r => r.expiringSoon).length,
  };
  return { today, lotRows, serialRows, totals };
}

/** Bir faturanın kalemlerinden seri/lot alanlarını dışa aktarır (rapor/XML). */
export function invoiceSerialLotFields(invoice: Pick<Invoice, 'items'>): Array<SerialLotFields & { productId: string; quantity: number; productName: string }> {
  const items = Array.isArray(invoice.items) ? invoice.items : [];
  return items.map((it: InvoiceItem) => ({
    productId: it.productId, productName: it.productName, quantity: it.quantity,
    ...cleanSerialLotFields(it as SerialLotFields),
  }));
}
