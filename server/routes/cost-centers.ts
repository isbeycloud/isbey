import { Router, Request, Response } from 'express';
import { storage } from '../db/storage';
import { CostCenter } from '../db/schema';
import { randomUUID } from 'node:crypto';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../middleware/authGuards';
import { isOwnedBy, ownedFields } from '../security/tenantOwnership';
import { requireExpenseScope, visibleExpense } from './expenses';

const router = Router();
router.use(requireAuth, resolveTenant, requireExpenseScope);
const centerTypes = ['BRANCH', 'DEPARTMENT', 'PROJECT'];

router.get('/', requirePermission(PERMISSIONS.EXPENSES_VIEW), (req: Request, res: Response) => {
  try {
    const db = storage.getState();
    const costCenters = (db.costCenters || []).filter(cc => cc.active && isOwnedBy(cc, req.tenantId!));
    res.json({ success: true, costCenters });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/', requirePermission(PERMISSIONS.EXPENSES_CREATE), async (req: Request, res: Response) => {
  try {
    const { name, code, type = 'DEPARTMENT', description, parentId } = req.body;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 120 || !centerTypes.includes(type)) throw new Error('Geçerli bir masraf merkezi adı ve türü girin.');
    if (code !== undefined && typeof code !== 'string') throw new Error('Geçerli bir merkez kodu girin.');
    const result = await storage.runTransaction(async draft => {
      if (!draft.costCenters) draft.costCenters = [];
      const own = draft.costCenters.filter(cc => isOwnedBy(cc, req.tenantId!));
      if (code?.trim() && own.some(cc => cc.code === code.trim())) throw new Error('Bu masraf merkezi kodu zaten mevcut.');
      if (parentId && !own.some(cc => cc.id === parentId)) throw new Error('Üst masraf merkezi bulunamadı.');
      const id = randomUUID();
      const newCC: CostCenter = { ...ownedFields(req.tenantId!), id: 'cc-' + id, name: name.trim(), code: code?.trim() || 'MC-' + id.slice(0, 8), type, description, parentId, active: true, createdAt: new Date().toISOString() };
      draft.costCenters.push(newCC);
      storage.addAuditLog({ userId: req.user.id, username: req.user.username, action: 'CREATE', module: 'MASRAF_MERKEZI', ipAddress: req.ip || '', details: 'Masraf merkezi oluşturuldu: ' + newCC.name });
      return newCC;
    });
    res.json({ success: true, message: 'Masraf merkezi eklendi.', costCenter: result });
  } catch (error: any) {
    res.status(400).json({ success: false, message: error.message });
  }
});

router.put('/:id', requirePermission(PERMISSIONS.EXPENSES_UPDATE), async (req: Request, res: Response) => {
  try {
    const { name, description, type, parentId, active } = req.body;
    const result = await storage.runTransaction(async draft => {
      const own = (draft.costCenters || []).filter(c => isOwnedBy(c, req.tenantId!));
      const cc = own.find(c => c.id === req.params.id);
      if (!cc) throw new Error('Masraf merkezi bulunamadi.');
      if (type && !centerTypes.includes(type)) throw new Error('Geçerli bir masraf merkezi türü girin.');
      if (parentId && (parentId === cc.id || !own.some(c => c.id === parentId))) throw new Error('Üst masraf merkezi bulunamadı.');
      if (name) cc.name = name.trim();
      if (description !== undefined) cc.description = description;
      if (type) cc.type = type;
      if (parentId !== undefined) cc.parentId = parentId;
      if (active !== undefined) cc.active = active;
      return cc;
    });
    res.json({ success: true, message: 'Masraf merkezi guncellendi.', costCenter: result });
  } catch (error: any) {
    res.status(400).json({ success: false, message: error.message });
  }
});

router.delete('/:id', requirePermission(PERMISSIONS.EXPENSES_DELETE), async (req: Request, res: Response) => {
  try {
    await storage.runTransaction(async draft => {
      const idx = (draft.costCenters || []).findIndex(c => c.id === req.params.id && isOwnedBy(c, req.tenantId!));
      if (idx === -1) throw new Error('Masraf merkezi bulunamadi.');
      const expenseCount = (draft.expenses || []).filter(e => e.costCenterId === req.params.id && !e.deletedAt).length;
      if (expenseCount > 0) throw new Error('Bu masraf merkezine bagli ' + expenseCount + ' gider kaydi var. Once giderleri tasiniz.');
      draft.costCenters[idx].active = false;
      storage.addAuditLog({ userId: req.user.id, username: req.user.username, action: 'DELETE', module: 'MASRAF_MERKEZI', ipAddress: req.ip || '', details: 'Masraf merkezi pasife alındı: ' + draft.costCenters[idx].name });
    });
    res.json({ success: true, message: 'Masraf merkezi kaldirildi.' });
  } catch (error: any) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// GET /api/cost-centers/:id/expenses - Masraf merkezi bazında gider listesi
router.get('/:id/expenses', requirePermission(PERMISSIONS.EXPENSES_VIEW), (req: Request, res: Response) => {
  try {
    const db = storage.getState();
    const { startDate, endDate } = req.query;
    if (!db.costCenters?.some(c => c.id === req.params.id && isOwnedBy(c, req.tenantId!))) return res.status(404).json({ success: false, message: 'Masraf merkezi bulunamadı.' });
    let expenses = (db.expenses || []).filter(e => !e.recurrence && e.costCenterId === req.params.id && visibleExpense(e, db, req));
    if (startDate) expenses = expenses.filter(e => e.date >= String(startDate));
    if (endDate) expenses = expenses.filter(e => e.date <= String(endDate));
    const totalAmount = expenses.reduce((s, e) => s + e.totalAmount, 0);
    res.json({ success: true, expenses, summary: { totalAmount: Math.round(totalAmount * 100) / 100, count: expenses.length } });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

export const costCentersRouter = router;
