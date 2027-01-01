import { Router } from 'express';
import { storage } from '../../db/storage';
import { isOwnedBy } from '../../security/tenantOwnership';
import { AIDataService } from '../../services/ai/aiDataService';
// FAZ 25.2-C: tenantId yalnızca token'dan çözümlenir (query/body/header kaynağı yasak)
import { resolveRequestTenantId } from '../../security/policies';

const router = Router();

/**
 * GET /api/v1/client/dashboard
 * Firma Sahibi / Müşteri Portalı Dashboard Özeti
 */
router.get('/dashboard', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const financial = AIDataService.getTenantFinancialSummary(tenantId);
  const db = storage.getState();

  const missingDocs = (db.documentRequests || []).filter(
    r => (r.tenantId === tenantId || (!r.tenantId && tenantId === 'tnt-isbey')) && r.status === 'PENDING'
  );
  const pendingApprovals = (db.approvalRequests || []).filter(
    a => (a.tenantId === tenantId || (!a.tenantId && tenantId === 'tnt-isbey')) && a.status === 'PENDING'
  );
  const activeTasks = (db.workspaceTasks || []).filter(
    t => (t.tenantId === tenantId || (!t.tenantId && tenantId === 'tnt-isbey')) && t.status !== 'COMPLETED'
  );

  return res.json({
    success: true,
    data: {
      todaySales: financial.todaySales,
      totalSales: financial.totalSales,
      totalReceivables: financial.totalReceivables,
      totalPayables: financial.totalPayables,
      totalCash: financial.totalCash,
      totalBank: financial.totalBank,
      totalLiquid: financial.netLiquidAssets,
      missingDocumentsCount: missingDocs.length,
      pendingApprovalsCount: pendingApprovals.length,
      activeTasksCount: activeTasks.length,
    },
  });
});

/**
 * GET /api/v1/client/customer-screen?customerId=...
 * 2026-12-31 (E7): Seçili cariye özel salt-okunur özet — bakiye, açık kalemler,
 * son faturalar ve hareketler. Yalnız aktif firmanın kendi carisi; başka
 * firmanın carisi 404 döner (varlık sızıntısı yok).
 */
router.get('/customer-screen', (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const customerId = String(req.query.customerId || '');
    if (!customerId || customerId.length > 128) {
      return res.status(400).json({ success: false, message: 'Geçerli bir cari (customerId) seçin.' });
    }
    const db = storage.getState();
    const customer: any = (db.customers || []).find(c => c.id === customerId && isOwnedBy(c, tenantId) && !c.deletedAt);
    if (!customer) return res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Cari bulunamadı.' });

    const ownedInvoices = (db.invoices || []).filter(i => i.customerId === customer.id && isOwnedBy(i, tenantId) && !i.isDeleted && i.status !== 'CANCELLED');
    const openOf = (type: string) => ownedInvoices
      .filter(i => i.type === type && i.paymentStatus !== 'PAID')
      .reduce((sum, i) => sum + Math.max(0, (i.grandTotal || 0) - (i.paidAmount || 0)), 0);
    const invoices = ownedInvoices
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
      .slice(0, 20)
      .map(i => ({
        id: i.id, invoiceNo: i.invoiceNo, date: i.date, type: i.type,
        grandTotal: i.grandTotal, paidAmount: i.paidAmount || 0,
        currency: i.currency || 'TRY', paymentStatus: i.paymentStatus || null, maturityDate: i.maturityDate || null,
      }));
    const movements = ((db as any).currentTransactions || [])
      .filter((t: any) => t.customerId === customer.id)
      .sort((a: any, b: any) => String(b.date || '').localeCompare(String(a.date || '')))
      .slice(0, 10)
      .map((t: any) => ({
        id: t.id, date: t.date, description: t.description || t.documentNo || '',
        amount: t.amount, type: t.type || null, currency: t.currency || customer.currency || 'TRY',
      }));

    return res.json({
      success: true,
      customer: {
        id: customer.id, code: customer.code, title: customer.title, type: customer.type,
        taxNumber: customer.taxNumber || null, email: customer.email || null, phone: customer.phone || null,
        city: customer.city || null, district: customer.district || null,
      },
      balances: customer.balancesByCurrency?.length ? customer.balancesByCurrency : [{ currency: customer.currency || 'TRY', balance: customer.balance || 0 }],
      openItems: { receivable: openOf('SALES'), payable: openOf('PURCHASE') },
      invoices,
      movements,
    });
  } catch (err: any) {
    const status = err?.name === 'TenantResolutionError' ? 401 : 500;
    return res.status(status).json({ success: false, message: err?.message || 'Müşteri ekranı alınamadı.' });
  }
});

export default router;
