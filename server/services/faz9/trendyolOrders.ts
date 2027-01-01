import axios from 'axios';
import { storage } from '../../db/storage';
import { isOwnedBy } from '../../security/tenantOwnership';
import { DocumentConversionService } from '../documentConversionService';
import type { Invoice } from '../../db/schema';

/**
 * TRENDYOL SİPARİŞ OKUMA (2026-12-31, E8)
 * ============================================================================
 * Salt-okunur sağlayıcı okuması: verilen satıcı kimlik bilgileriyle
 * Trendyol Marketplace sipariş listesini çeker ve İŞBEY'in gösterim
 * biçimine çevirir. Fatura/stok YAZMAZ — siparişin faturaya dönüşümü
 * mevcut fatura ekranlarıyla ayrıca yapılır. Kimlik bilgileri loglanmaz,
 * saklanmaz; hata durumunda açık mesaj döner (sahte sipariş üretilmez).
 */
export interface TrendyolCredentials {
  sellerId: string;
  apiKey: string;
  apiSecret: string;
  integrationName?: string;
}

export interface TrendyolOrderLine {
  barcode?: string;
  name: string;
  quantity: number;
  price: number;
}

export interface TrendyolOrder {
  providerOrderId?: string;
  orderNumber: string;
  status?: string;
  currency: string;
  total: number;
  customer: { title: string; taxNumber?: string; email?: string; phone?: string };
  lines: TrendyolOrderLine[];
  createdAt?: string;
}

export function validateTrendyolCredentials(input: any): { ok: boolean; message?: string; normalized?: TrendyolCredentials } {
  const b = input && typeof input === 'object' ? input : {};
  const sellerId = String(b.sellerId || '').trim();
  const apiKey = String(b.apiKey || '').trim();
  const apiSecret = String(b.apiSecret || '').trim();
  if (!sellerId || !apiKey || !apiSecret) {
    return { ok: false, message: 'Trendyol için sellerId, apiKey ve apiSecret zorunludur.' };
  }
  const integrationName = String(b.integrationName || 'ISBEYERP').trim().slice(0, 80) || 'ISBEYERP';
  return { ok: true, normalized: { sellerId, apiKey, apiSecret, integrationName } };
}

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function normalizeTrendyolOrder(raw: any): TrendyolOrder {
  const o = raw && typeof raw === 'object' ? raw : {};
  const title = [o.customerFirstName, o.customerLastName].filter(Boolean).join(' ').trim()
    || String(o.customerName || o.buyerName || 'Trendyol Müşterisi');
  const lines = Array.isArray(o.lines) ? o.lines.map((l: any) => ({
    barcode: l?.barcode ? String(l.barcode) : undefined,
    name: String(l?.productName || l?.product || ''),
    quantity: num(l?.quantity),
    price: num(l?.price),
  })) : [];
  return {
    providerOrderId: o.id != null ? String(o.id) : undefined,
    orderNumber: String(o.orderNumber || o.id || ''),
    status: o.status ? String(o.status) : undefined,
    currency: String(o.currencyCode || o.currency || 'TRY'),
    total: num(o.totalPrice ?? o.total ?? o.grossMarketplace),
    customer: {
      title,
      taxNumber: o.taxNumber ? String(o.taxNumber) : undefined,
      email: o.customerEmail || o.email ? String(o.customerEmail || o.email) : undefined,
      phone: o.customerPhone || o.phone ? String(o.customerPhone || o.phone) : undefined,
    },
    lines,
    createdAt: o.createdDate ? String(o.createdDate) : undefined,
  };
}

export async function fetchTrendyolOrders(
  credentials: TrendyolCredentials,
  options: { page?: number; size?: number; status?: string } = {},
): Promise<{ orders: TrendyolOrder[]; totalPages: number; page: number; size: number }> {
  const check = validateTrendyolCredentials(credentials);
  if (!check.ok || !check.normalized) throw new Error(check.message || 'Trendyol kimlik bilgileri geçersiz.');
  const creds = check.normalized;
  const page = Number.isInteger(options.page) && (options.page as number) >= 0 ? (options.page as number) : 0;
  const sizeRaw = Number(options.size);
  const size = Number.isInteger(sizeRaw) && sizeRaw >= 1 ? Math.min(sizeRaw, 100) : 50;
  const url = `https://apigw.trendyol.com/v1/marketplace/stores/${encodeURIComponent(creds.sellerId)}/orders`;
  const res = await axios.get(url, {
    params: { page, size, ...(options.status ? { status: String(options.status) } : {}) },
    headers: {
      'api-key': creds.apiKey,
      'api-secret': creds.apiSecret,
      'x-integration-name': creds.integrationName,
      'Content-Type': 'application/json',
    },
    timeout: 30000,
  });
  const data: any = res.data;
  if (!data || !Array.isArray(data.content)) {
    throw new Error('Trendyol yanıtı beklenen biçimde değil; sipariş listesi alınamadı.');
  }
  return {
    orders: data.content.map(normalizeTrendyolOrder),
    totalPages: num(data.totalPages) || 1,
    page,
    size,
  };
}

export interface TrendyolImportActor { id: string; name: string }

function codedError(message: string, status: number, code?: string): Error {
  return Object.assign(new Error(message), { status, code: code || null });
}

function trendyolOrderDate(order: TrendyolOrder): string {
  const raw = String(order.createdAt || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  if (/^\d+$/.test(raw)) {
    const d = new Date(Number(raw));
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Siparişi mevcut fatura motoruyla satış faturasına çevirir.
 * - Cari önceden tanımlı olmalı (bu uç cari UYDURMAZ).
 * - Satır ürünleri barkod'la eşleşmezse 422 döner, hiçbir kayıt yazılmaz.
 * - Aynı sipariş ikinci kez içe alınamaz (409) — not izi: TRENDYOL:<no>.
 */
export async function importTrendyolOrderAsInvoice(params: {
  tenantId: string;
  actor: TrendyolImportActor;
  credentials: TrendyolCredentials;
  orderNumber: string;
  customerId: string;
  warehouseId?: string;
}): Promise<Invoice> {
  const { tenantId, actor, credentials, orderNumber, customerId } = params;
  const db0 = storage.getState();
  const customer = (db0.customers || []).find(c => c.id === customerId && isOwnedBy(c, tenantId) && !c.deletedAt);
  if (!customer) throw codedError('Cari bulunamadı.', 404, 'NOT_FOUND');

  const fetched = await fetchTrendyolOrders(credentials, { page: 0, size: 100 });
  const order = fetched.orders.find(o => o.orderNumber === orderNumber);
  if (!order) throw codedError(`Trendyol siparişi bulunamadı: ${orderNumber}`, 404, 'ORDER_NOT_FOUND');

  const marker = `TRENDYOL:${orderNumber}`;
  // Tam işaret kontrolü: TY202600, TY2026001'in öneki olduğu için substring
  // araması yanlışlıkla 409 üretir — işaret sözcüğü sınırıyla eşleşmeli.
  const markerRe = new RegExp(`TRENDYOL:${orderNumber.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`);
  const duplicate = (storage.getState().invoices || []).some(i => isOwnedBy(i, tenantId) && markerRe.test(String((i as any).notes || '')));
  if (duplicate) throw codedError(`Trendyol siparişi zaten içe aktarıldı: ${orderNumber}`, 409, 'ALREADY_IMPORTED');

  const db = storage.getState();
  const missing: string[] = [];
  const items: Array<{ productId: string; quantity: number; unitPrice: number; vatRate?: number }> = [];
  for (const line of order.lines) {
    const product = (db.products || []).find(pr =>
      isOwnedBy(pr, tenantId) && pr.active !== false && line.barcode && (pr.barcode === line.barcode || pr.code === line.barcode));
    if (!product) { missing.push(line.barcode || line.name || '?'); continue; }
    items.push({ productId: product.id, quantity: line.quantity, unitPrice: line.price, vatRate: (product as any).vatRate });
  }
  if (missing.length) {
    throw codedError(`Ürün kartı bulunamayan satırlar (barkod/kod): ${missing.join(', ')}. Önce ürün kartlarını oluşturun.`, 422, 'PRODUCTS_MISSING');
  }
  if (!items.length) throw codedError('Siparişte içe aktarılabilir satır yok.', 422, 'EMPTY_ORDER');

  // TUTAR MUTABAKATI (kritik): Hesaplanan fatura toplamı sipariş toplamıyla
  // uyuşmazsa sessizce yanlış tutarlı fatura üretilmez.
  // Satır fiyatı KDV dahil gelmiş olabilir: önce fiyatlar net kabul edilir;
  // uymazsa brüt kabul edilip nete çevrilir; yine uymazsa 422 ile durulur.
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const grossOf = (list: typeof items) => round2(list.reduce((sum, it) => {
    const net = round2(it.quantity * it.unitPrice);
    return sum + net + round2(net * (it.vatRate || 0) / 100);
  }, 0));
  // Sipariş toplamı okunamadıysa (eksik/alansız yanıt) sessizce faturalaşılmaz.
  if (!(order.total > 0)) {
    throw codedError('Sipariş toplamı okunamadı; tutar mutabakatı yapılamadığı için içe aktarma yapılmadı.', 422, 'ORDER_TOTAL_MISSING');
  }
  // KURUŞ KESİN MUTABAKAT (2026-12-31): Nihai fatura toplamı sipariş
  // toplamıyla kuruş bazında BİREBİR eşit olmalı; eşitlik sağlanamazsa
  // işlem reddedilir (toleransla yanlış tutarlı fatura üretilmez).
  const target = round2(order.total);
  const exactOf = (list: typeof items) => grossOf(list) === target;
  let chosen: typeof items | null = null;
  if (exactOf(items)) {
    chosen = items;
  } else {
    const round6 = (n: number) => Math.round(n * 1000000) / 1000000;
    const netDown = items.map(it => ({ ...it, unitPrice: round6(it.unitPrice / (1 + (it.vatRate || 0) / 100)) }));
    const candidates: Array<typeof items> = [netDown];
    const diff0 = round2(target - grossOf(netDown));
    // Kuruş farkı dağıtımı yalnız kuruş düzeyindeki kalıntıda yapılır;
    // büyük farkta birim fiyatı şişirmek sahte mutabakat üretir.
    if (diff0 !== 0 && Math.abs(diff0) <= 0.05) {
      for (let i = 0; i < netDown.length; i++) {
        const it = netDown[i];
        if (!(it.quantity > 0)) continue;
        const deltaUnit = round6(diff0 / (it.quantity * (1 + (it.vatRate || 0) / 100)));
        candidates.push(netDown.map((x, j) => (j === i ? { ...x, unitPrice: round6(x.unitPrice + deltaUnit) } : x)));
      }
    }
    chosen = candidates.find(c => exactOf(c)) || null;
  }
  if (!chosen) {
    throw codedError(`Tutar mutabakatı sağlanamadı: sipariş toplamı ${target} TL, hesaplanan fatura toplamı ${grossOf(items)} TL. Kuruşu kuruşuna eşit fatura üretilemediği için içe aktarma yapılmadı.`, 422, 'AMOUNT_MISMATCH');
  }
  items.splice(0, items.length, ...chosen);

  const firstProduct: any = (db.products || []).find(pr => pr.id === items[0].productId);
  return DocumentConversionService.createInvoice({
    tenantId,
    type: 'SALES',
    customerId,
    date: trendyolOrderDate(order),
    warehouseId: params.warehouseId || firstProduct?.warehouseId,
    items,
    notes: marker,
    userId: actor.id,
    username: actor.name,
  });
}
