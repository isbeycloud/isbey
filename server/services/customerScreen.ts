import crypto from 'node:crypto';
import { storage } from '../db/storage';
import { isOwnedBy } from '../security/tenantOwnership';

/**
 * MÜŞTERİ EKRANI SERVİSİ + PAYLAŞILAN BAĞLANTI (2026-12-31, E7)
 * ============================================================================
 * Veri: yalnız aktif firmanın kendi carisi (tenant izolasyonu).
 * Paylaşılan bağlantı: HMAC imzalı, süreli token (JWT_SECRET ile imzalanır,
 * DB'de saklanmaz). Süresi dolmuş/değiştirilmiş token reddedilir.
 */
export interface CustomerScreenData {
  customer: { id: string; code: string; title: string; type: string; taxNumber: string | null; email: string | null; phone: string | null; city: string | null; district: string | null };
  balances: Array<{ currency: string; balance: number }>;
  openItems: { receivable: number; payable: number };
  invoices: Array<Record<string, unknown>>;
  movements: Array<Record<string, unknown>>;
}

export function getCustomerScreenData(tenantId: string, customerId: string): CustomerScreenData | null {
  const db = storage.getState();
  const customer: any = (db.customers || []).find(c => c.id === customerId && isOwnedBy(c, tenantId) && !c.deletedAt);
  if (!customer) return null;
  const ownedInvoices = (db.invoices || []).filter(i => i.customerId === customer.id && isOwnedBy(i, tenantId) && !i.isDeleted && i.status !== 'CANCELLED');
  const openOf = (type: string) => ownedInvoices
    .filter(i => i.type === type && i.paymentStatus !== 'PAID')
    .reduce((sum, i) => sum + Math.max(0, (i.grandTotal || 0) - (i.paidAmount || 0)), 0);
  const invoices = [...ownedInvoices]
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 20)
    .map(i => ({
      id: i.id, invoiceNo: i.invoiceNo, date: i.date, type: i.type,
      grandTotal: i.grandTotal, paidAmount: i.paidAmount || 0,
      currency: i.currency || 'TRY', paymentStatus: i.paymentStatus || null, status: i.status || null, maturityDate: i.maturityDate || null,
    }));
  const movements = (((db as any).currentTransactions || []) as any[])
    .filter((t: any) => t.customerId === customer.id)
    .sort((a: any, b: any) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 10)
    .map((t: any) => ({
      id: t.id, date: t.date, description: t.description || t.documentNo || '',
      amount: t.amount, type: t.type || null, currency: t.currency || customer.currency || 'TRY',
    }));
  return {
    customer: {
      id: customer.id, code: customer.code, title: customer.title, type: customer.type,
      taxNumber: customer.taxNumber || null, email: customer.email || null, phone: customer.phone || null,
      city: customer.city || null, district: customer.district || null,
    },
    balances: customer.balancesByCurrency?.length ? customer.balancesByCurrency : [{ currency: customer.currency || 'TRY', balance: customer.balance || 0 }],
    openItems: { receivable: openOf('SALES'), payable: openOf('PURCHASE') },
    invoices,
    movements,
  };
}

export function createCustomerScreenToken(tenantId: string, customerId: string, secret: string, days = 30): string {
  const exp = Date.now() + days * 86400000;
  const payload = Buffer.from(JSON.stringify({ tid: tenantId, cid: customerId, exp }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyCustomerScreenToken(token: string, secret: string): { tenantId: string; customerId: string } | null {
  const [payload, sig, extra] = String(token || '').split('.');
  if (!payload || !sig || extra) return null;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(sig); const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data?.tid || !data?.cid || !Number.isFinite(data.exp) || data.exp <= Date.now()) return null;
    return { tenantId: String(data.tid), customerId: String(data.cid) };
  } catch { return null; }
}
