import axios from 'axios';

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
