import { Router } from 'express';
import { storage } from '../../db/storage';
import { isOwnedBy } from '../../security/tenantOwnership';
import { requireApiKey } from '../../middleware/apiKeyAuth';

/**
 * DIŞ GELİŞTİRİCİ API (2026-12-31, E9)
 * ============================================================================
 * JWT yerine firma API anahtarı ile çalışan salt-okunur uçlar:
 *   GET /api/v1/external/me        — anahtar + scope bilgisi (kimlik kanıtı)
 *   GET /api/v1/external/customers  — customers.read scope'u
 *   GET /api/v1/external/invoices   — invoices.read scope'u
 *   GET /api/v1/external/invoices/:id
 * Tenant kimliği yalnız anahtardan çözümlenir; başka firmanın kaydı
 * listelenemez/görüntülenemez (404 — varlık sızıntısı yok).
 * Bu router server/index.ts'te JWT defaultDeny kapısından ÖNCE bağlanır
 * ve kendi zorlamasını kendisi yapar; eşleşmeyen yollar JWT kapısına düşer.
 */
const router = Router();

router.get('/me', requireApiKey(), (req, res) => {
  return res.json({
    success: true,
    tenantId: req.apiKeyTenantId,
    applicationId: req.apiKeyApplicationId || null,
    scopes: req.apiKeyScopes || [],
  });
});

router.get('/customers', requireApiKey('customers.read'), (req, res) => {
  const tenantId = req.apiKeyTenantId!;
  const db = storage.getState();
  const customers = (db.customers || [])
    .filter(c => isOwnedBy(c, tenantId) && !c.deletedAt)
    .sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'tr'))
    .slice(0, 500)
    .map(c => ({
      id: c.id, code: c.code, title: c.title, type: c.type,
      taxNumber: c.taxNumber || null, email: c.email || null, phone: c.phone || null,
      city: c.city || null, balance: c.balance || 0, currency: (c as any).currency || 'TRY',
    }));
  return res.json({ success: true, count: customers.length, customers });
});

function invoiceView(i: any) {
  return {
    id: i.id, invoiceNo: i.invoiceNo, date: i.date, type: i.type,
    customerId: i.customerId || null, customerTitle: i.customerTitle || null,
    grandTotal: i.grandTotal, paidAmount: i.paidAmount || 0,
    currency: i.currency || 'TRY', paymentStatus: i.paymentStatus || null, status: i.status || null,
    maturityDate: i.maturityDate || null,
  };
}

router.get('/invoices', requireApiKey('invoices.read'), (req, res) => {
  const tenantId = req.apiKeyTenantId!;
  const rawLimit = Number(req.query.limit);
  const limit = Number.isInteger(rawLimit) && rawLimit >= 1 && rawLimit <= 500 ? rawLimit : 100;
  const db = storage.getState();
  const invoices = (db.invoices || [])
    .filter(i => isOwnedBy(i, tenantId) && !i.isDeleted)
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, limit)
    .map(invoiceView);
  return res.json({ success: true, count: invoices.length, invoices });
});

router.get('/invoices/:id', requireApiKey('invoices.read'), (req, res) => {
  const tenantId = req.apiKeyTenantId!;
  const db = storage.getState();
  const invoice = (db.invoices || []).find(i => i.id === req.params.id && isOwnedBy(i, tenantId) && !i.isDeleted);
  if (!invoice) return res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Fatura bulunamadı.' });
  return res.json({ success: true, invoice: invoiceView(invoice) });
});

export default router;
