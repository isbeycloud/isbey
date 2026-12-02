import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { storage } from '../../db/storage';
import { PERMISSIONS, requireAuth, requirePermission, requireRole, resolveTenant } from '../../middleware/authGuards';
import { retailPaymentAccounts } from '../../services/retailPaymentAccounts';
import { productsInWarehouses } from '../../services/warehouseStock';
import { filterOwned, writableWarehouses } from '../../security/tenantOwnership';
import { menuAllowsPath } from '../../../src/data/erpMenus';
import { createInvoice } from '../invoices';

const router = Router();
router.use(requireAuth, resolveTenant);
router.get('/catalog', requirePermission(PERMISSIONS.PRODUCTS_VIEW), requirePermission(PERMISSIONS.CUSTOMERS_VIEW), (req, res) => {
  const db = storage.getState();
  const tenant = req.tenantId!;
  const allowed = req.user.allowedMenuIds;
  res.json({ success: true,
    products: menuAllowsPath(allowed, 'products') ? productsInWarehouses(db, tenant).filter(p => p.active !== false) : [],
    warehouses: writableWarehouses(db.warehouses, tenant),
    customers: menuAllowsPath(allowed, 'customers') ? filterOwned(db.customers, tenant).filter(c =>
      !c.deletedAt && c.active !== false && (c.type === 'CUSTOMER' || c.type === 'BOTH')) : [],
  });
});
router.post('/sales', requirePermission(PERMISSIONS.INVOICES_CREATE), (req, res, next) => {
  if (req.body?.type !== 'RETAIL_POS') return res.status(400).json({ success: false, message: 'Hızlı satış belge tipi gerekli.' });
  return createInvoice(req, res, next);
});
router.get('/payment-accounts', requirePermission(PERMISSIONS.INVOICES_CREATE), (req, res) => {
  const { cashRegisters, bankAccounts, posAccounts } = retailPaymentAccounts(storage.getState(), req.tenantId!, req.user.id);
  res.json({
    success: true,
    cashRegisters: cashRegisters.map(({ id, name, isDefault }) => ({ id, name, isDefault })),
    bankAccounts: bankAccounts.map(({ id, accountName: name, isDefault }) => ({ id, name, isDefault })),
    posAccounts: posAccounts.map(({ id, name, bankAccountId }) => ({ id, name, bankAccountId })),
  });
});

router.post('/payment-accounts', requireRole('SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN'), (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const bankAccountId = typeof req.body?.bankAccountId === 'string' ? req.body.bankAccountId : '';
  const bankName = typeof req.body?.bankName === 'string' ? req.body.bankName.trim() : '';
  if (!name || name.length > 80 || Boolean(bankAccountId) === Boolean(bankName) || bankName.length > 80) {
    return res.status(400).json({ success: false, message: 'POS hesabı adı ve bağlı banka hesabı gerekli.' });
  }
  const tenantId = req.tenantId!;
  const account = { id: randomUUID(), name, bankAccountId: bankAccountId || randomUUID() };
  try {
    storage.update(db => {
      const { bankAccounts } = retailPaymentAccounts(db, tenantId, req.user.id);
      if (bankAccountId) {
        if (!bankAccounts.some(bank => bank.id === bankAccountId)) throw new Error('Aktif bir TL banka hesabı seçin.');
      } else {
        const scope = db.userScopes?.find(row => row.tenantId === tenantId && row.userId === req.user.id);
        if (scope?.bankAccountIds?.length || bankAccounts.length) throw new Error('Listeden aktif bir TL banka hesabı seçin.');
        db.bankAccounts.push({
          id: account.bankAccountId, tenantId, companyId: tenantId, bankName, accountName: bankName,
          accountNo: '', branchName: '', iban: '', balance: 0, openingBalance: 0, currency: 'TRY',
          isDefault: true, active: true, status: 'ACTIVE', createdAt: new Date().toISOString(),
        });
      }
      const pos = db.posPaymentAccounts ??= [];
      if (pos.some(row => row.tenantId === tenantId && row.name.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR'))) {
        throw new Error('Bu adla bir POS hesabı zaten var.');
      }
      pos.push({ ...account, tenantId });
    }, true);
    return res.status(201).json({ success: true, account,
      bank: bankName ? { id: account.bankAccountId, name: bankName, isDefault: true } : undefined });
  } catch (error) {
    return res.status(400).json({ success: false, message: error instanceof Error ? error.message : 'POS hesabı tanımlanamadı.' });
  }
});
// Gerçek cihaz adaptörü ve doğrulanmış ödeme sonucu olmadan tahsilat kaydı oluşturulmaz.
router.post('/charge', requirePermission(PERMISSIONS.COLLECTIONS_CREATE), (_req, res) => {
  res.status(503).json({ success: false, code: 'FISCAL_DEVICE_NOT_READY',
    message: 'Yazar kasa/POS bağlantısı henüz doğrulanmadı. Tahsilat yapılmadı.' });
});
router.get('/transactions', requirePermission(PERMISSIONS.CASH_VIEW), (req, res) => {
  const tenantId = req.tenantId!;
  const transactions = (storage.getState().posTransactions || []).filter(t => t.tenantId === tenantId || (!t.tenantId && tenantId === 'tnt-isbey'));
  res.json({ success: true, count: transactions.length, transactions });
});
export default router;
