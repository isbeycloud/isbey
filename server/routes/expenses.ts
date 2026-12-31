import { Router, Request, Response, NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { storage } from '../db/storage';
import { Expense, ExpenseCategory } from '../db/schema';
import { requireAuth, resolveTenant, requirePermission, PERMISSIONS } from '../middleware/authGuards';
import { cashRegisterIdOf, bankAccountIdOf, isOwnedBy, isOwnedByParent, ownedFields } from '../security/tenantOwnership';
import { assertPeriodOpen, PeriodLockError } from '../services/periodLock';
import { assertDocumentApproved, ApprovalFlowError } from '../services/approvalFlow';
import { firstMonthlyDate, runRecurrencesForTenant, validateRecurrenceInput } from '../services/recurrenceService';

const router = Router();
const userScope = (db: ReturnType<typeof storage.getState>, req: Request) =>
  db.userScopes?.find(s => s.userId === req.user.id && s.tenantId === req.tenantId);
export function requireExpenseScope(req: Request, res: Response, next: NextFunction) {
  const scope = userScope(storage.getState(), req);
  if (scope?.menus?.masraflar === false) return res.status(403).json({ success: false, message: 'Masraflar ekranına erişim yetkiniz kapalı.' });
  next();
}
router.use(requireAuth, resolveTenant, requireExpenseScope);

class ExpenseError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
const missing = () => new ExpenseError('Masraf kaydı veya ödeme hesabı bulunamadı.', 404);
// Untagged entries are the existing shared reference catalog. Custom entries
// with explicit ownership must remain private to their company.
const visibleCategory = (category: ExpenseCategory, tenantId: string) => {
  const owned = category as ExpenseCategory & { tenantId?: string; companyId?: string };
  return !(owned.tenantId || owned.companyId) || isOwnedBy(owned, tenantId);
};
const live = (record: object) => {
  const fields = record as { deletedAt?: string; isDeleted?: boolean };
  return !fields.deletedAt && !fields.isDeleted;
};
function visibleAccounts(db: ReturnType<typeof storage.getState>, req: Request) {
  const scope = userScope(db, req);
  return {
    cash: db.cashRegisters.filter(a => isOwnedBy(a, req.tenantId!) && live(a) && (!scope?.cashRegisterIds?.length || scope.cashRegisterIds.includes(a.id))),
    banks: db.bankAccounts.filter(a => isOwnedBy(a, req.tenantId!) && live(a) && (!scope?.bankAccountIds?.length || scope.bankAccountIds.includes(a.id))),
  };
}
export function visibleExpense(expense: Expense, db: ReturnType<typeof storage.getState>, req: Request) {
  if (!isOwnedBy(expense, req.tenantId!) || !live(expense)) return false;
  const accounts = visibleAccounts(db, req);
  const employeeIds = userScope(db, req)?.employeeIds;
  return (!expense.employeeId || !employeeIds?.length || employeeIds.includes(expense.employeeId))
    && (!expense.cashRegisterId || accounts.cash.some(a => a.id === expense.cashRegisterId))
    && (!expense.bankAccountId || accounts.banks.some(a => a.id === expense.bankAccountId));
}
function resolveAssignment(db: ReturnType<typeof storage.getState>, req: Request, employeeId: unknown, costCenterId: unknown) {
  const tenantId = req.tenantId!;
  const scope = userScope(db, req)?.employeeIds;
  const employee = employeeId ? db.employees.find(row => row.id === employeeId && isOwnedBy(row, tenantId) && live(row) && (!scope?.length || scope.includes(row.id))) : undefined;
  const center = costCenterId ? db.costCenters?.find(row => row.id === costCenterId && isOwnedBy(row, tenantId) && live(row)) : undefined;
  if (employeeId && !employee) throw new ExpenseError('Çalışan bulunamadı.', 404);
  if (costCenterId && !center) throw new ExpenseError('Proje veya masraf merkezi bulunamadı.', 404);
  return { employeeId: employee?.id, employeeName: employee?.fullName, costCenterId: center?.id, costCenterName: center?.name };
}
function fail(res: Response, error: unknown) {
  if (error instanceof PeriodLockError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message });
  if (error instanceof ApprovalFlowError) return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message });
  return res.status(error instanceof ExpenseError ? error.status : 500).json({ success: false, message: error instanceof ExpenseError ? error.message : 'Masraf işlemi tamamlanamadı. Lütfen tekrar deneyin.' });
}

// GET /api/expenses
router.get('/', requirePermission(PERMISSIONS.EXPENSES_VIEW), (req: Request, res: Response) => {
  try {
    const { categoryId, startDate, endDate, employeeId, costCenterId, assignment } = req.query;
    const db = storage.getState();
    let expenses = (db.expenses || []).filter(e => visibleExpense(e, db, req));

    if (categoryId && categoryId !== 'ALL') {
      expenses = expenses.filter(e => e.expenseCategoryId === categoryId);
    }
    if (employeeId) expenses = expenses.filter(e => e.employeeId === employeeId);
    if (costCenterId) expenses = expenses.filter(e => e.costCenterId === costCenterId);
    if (assignment === 'employee') expenses = expenses.filter(e => Boolean(e.employeeId));
    if (assignment === 'project') {
      const projects = new Set((db.costCenters || []).filter(row => row.type === 'PROJECT' && isOwnedBy(row, req.tenantId!)).map(row => row.id));
      expenses = expenses.filter(e => e.costCenterId && projects.has(e.costCenterId));
    }
    if (startDate) {
      expenses = expenses.filter(e => e.date >= String(startDate));
    }
    if (endDate) {
      expenses = expenses.filter(e => e.date <= String(endDate));
    }

    expenses.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    // 2026-12-31: Şablon satırları gerçek gider değildir; listeden ayrılır,
    // özetlere GİRMEZ (bakiye hareketi de oluşmaz).
    const templates = expenses.filter(e => Boolean(e.recurrence));
    const postedExpenses = expenses.filter(e => !e.recurrence);

    // Summary calculations (yalnız gerçekleşmiş giderler)
    const totalAmount = postedExpenses.reduce((sum, e) => sum + e.totalAmount, 0);
    const totalVat = postedExpenses.reduce((sum, e) => sum + e.vatAmount, 0);
    const netAmount = postedExpenses.reduce((sum, e) => sum + e.amount, 0);

    res.json({
      success: true,
      expenses: postedExpenses,
      templates,
      summary: {
        totalAmount,
        totalVat,
        netAmount,
        count: postedExpenses.length,
        templateCount: templates.length,
      },
    });
  } catch (error: any) {
    fail(res, error);
  }
});

router.get('/assignments', requirePermission(PERMISSIONS.EXPENSES_VIEW), (req, res) => {
  const db = storage.getState();
  const scope = userScope(db, req)?.employeeIds;
  const employees = db.employees.filter(row => isOwnedBy(row, req.tenantId!) && live(row) && (!scope?.length || scope.includes(row.id)))
    .map(({ id, fullName, active }) => ({ id, name: fullName, active }));
  const projects = (db.costCenters || []).filter(row => row.type === 'PROJECT' && isOwnedBy(row, req.tenantId!) && live(row))
    .map(({ id, name, active }) => ({ id, name, active }));
  res.json({ success: true, employees, projects });
});

// GET /api/expenses/categories
router.get('/categories', requirePermission(PERMISSIONS.EXPENSES_VIEW), (req: Request, res: Response) => {
  try {
    const db = storage.getState();
    res.json({ success: true, categories: (db.expenseCategories || []).filter(category => visibleCategory(category, req.tenantId!)) });
  } catch (error: any) {
    fail(res, error);
  }
});

// POST /api/expenses/categories
router.post('/categories', requirePermission(PERMISSIONS.EXPENSES_CREATE), async (req: Request, res: Response) => {
  try {
    const { name, code, description, color = '#6366f1' } = req.body;
    if (typeof name !== 'string' || !name.trim()) throw new ExpenseError('Kategori adı zorunludur.');

    const result = await storage.runTransaction(async draft => {
      const newCat: ExpenseCategory = {
        id: `expcat-${Date.now()}`,
        name: name.trim(),
        code: code?.trim() || `EXP-${Date.now().toString().slice(-4)}`,
        description,
        color,
        ...ownedFields(req.tenantId!),
      };
      if (!draft.expenseCategories) draft.expenseCategories = [];
      draft.expenseCategories.push(newCat);
      return newCat;
    });

    res.json({ success: true, message: 'Masraf kategorisi eklendi.', category: result });
  } catch (error: any) {
    fail(res, error);
  }
});

// POST /api/expenses
router.post('/', requirePermission(PERMISSIONS.EXPENSES_CREATE), async (req: Request, res: Response) => {
  try {
    const {
      expenseCategoryId,
      title,
      amount,
      vatRate = 20,
      date = new Date().toISOString().split('T')[0],
      paymentMethod = 'CASH',
      cashRegisterId,
      bankAccountId,
      supplierId,
      employeeId,
      costCenterId,
      receiptNo,
      notes,
    } = req.body;

    const numAmt = Number(amount);
    if (!expenseCategoryId || typeof title !== 'string' || !title.trim() || !['number', 'string'].includes(typeof amount) || !Number.isFinite(numAmt) || numAmt <= 0 || numAmt > Number.MAX_SAFE_INTEGER) {
      throw new ExpenseError('Kategori, Masraf Başlığı ve geçerli bir tutar girilmelidir.');
    }
    const numVat = Number(vatRate);
    if (!['CASH', 'BANK', 'OTHER'].includes(paymentMethod) || !['number', 'string'].includes(typeof vatRate) || !Number.isFinite(numVat) || numVat < 0 || numVat > 100) throw new ExpenseError('Geçerli ödeme yöntemi ve KDV oranı girilmelidir.');
    // 2026-12-31: Tekrarlayan şablon doğrulaması (opsiyonel; yoksa normal gider).
    const recurrenceCheck = validateRecurrenceInput(req.body);
    if (!recurrenceCheck.ok) throw new ExpenseError(recurrenceCheck.message || 'Tekrarlama bilgisi geçersiz.');
    const recurrenceTemplate = recurrenceCheck.normalized?.enabled
      ? { enabled: true as const, frequency: 'MONTHLY' as const, dayOfMonth: recurrenceCheck.normalized.dayOfMonth, nextDate: firstMonthlyDate(recurrenceCheck.normalized.dayOfMonth, String(date)) }
      : undefined;

    const result = await storage.runTransaction(async draft => {
      const assignment = resolveAssignment(draft, req, employeeId, costCenterId);
      const category = draft.expenseCategories?.find(c => c.id === expenseCategoryId && visibleCategory(c, req.tenantId!));
      if (!category) throw missing();
      const accounts = visibleAccounts(draft, req);
      const cash = paymentMethod === 'CASH' ? accounts.cash.find(c => c.id === (cashRegisterId || accounts.cash[0]?.id)) : undefined;
      const bank = paymentMethod === 'BANK' ? accounts.banks.find(b => b.id === (bankAccountId || accounts.banks[0]?.id)) : undefined;
      if ((paymentMethod === 'CASH' && !cash) || (paymentMethod === 'BANK' && !bank)) throw missing();
      if (supplierId && !draft.customers.some(c => c.id === supplierId && isOwnedBy(c, req.tenantId!) && live(c))) throw missing();

      const vatAmt = numAmt * (numVat / 100);
      const totalAmt = numAmt + vatAmt;
      if (!Number.isFinite(totalAmt) || totalAmt > Number.MAX_SAFE_INTEGER || (cash && (!Number.isFinite(cash.balance) || !Number.isFinite(cash.balance - totalAmt))) || (bank && (!Number.isFinite(bank.balance) || !Number.isFinite(bank.balance - totalAmt)))) throw new ExpenseError('Tutar veya hesap bakiyesi geçersiz.');
      // 2026-12-17: DÖNEM KİLİDİ — kilitli aya gider yazılamaz (409 PERIOD_LOCKED).
      if (!recurrenceTemplate) assertPeriodOpen(draft, req.tenantId!, date); // şablon fiş değildir
      const documentNo = storage.nextSequenceInTransaction(draft, 'EXPENSE');
      // 2026-12-17: ONAY KAPISI — kural yoksa no-op; kural eşleşiyorsa APPROVED
      // onay talebi olmadan gider yazılamaz (409 APPROVAL_REQUIRED).
      // Şablon kaydı henüz gider değildir: onay kapısı yalnız gerçekleşen fişte.
      if (!recurrenceTemplate) assertDocumentApproved(draft, req.tenantId!, 'EXPENSE', Math.round(totalAmt * 100) / 100,
        { approvalRequestId: typeof req.body?.approvalRequestId === 'string' ? req.body.approvalRequestId : undefined, entityId: undefined, documentNo });

      let cashName = '';
      let bankName = '';

      // Deduct from Cash (şablonda düşüş yok)
      if (!recurrenceTemplate && paymentMethod === 'CASH') {
        if (!cash) throw missing();
        cashName = cash.name;
        cash.balance -= totalAmt;

        draft.cashTransactions.push({
          id: `ctx-exp-${Date.now()}`,
          cashRegisterId: cash.id,
          cashRegisterName: cash.name,
          documentNo,
          type: 'EXPENSE',
          direction: 'OUT',
          amount: totalAmt,
          date,
          category: category.name,
          description: `Gider: ${title} (${documentNo})`,
          ...ownedFields(req.tenantId!),
          userId: req.user.id,
          createdAt: new Date().toISOString(),
        });
      }

      // Deduct from Bank (şablonda düşüş yok)
      if (!recurrenceTemplate && paymentMethod === 'BANK') {
        if (!bank) throw missing();
        bankName = `${bank.bankName} - ${bank.accountName}`;
        bank.balance -= totalAmt;

        draft.bankTransactions.push({
          id: `btx-exp-${Date.now()}`,
          bankAccountId: bank.id,
          bankAccountName: bank.accountName,
          documentNo,
          type: 'EXPENSE',
          direction: 'OUT',
          amount: totalAmt,
          date,
          description: `Gider: ${title} (${documentNo})`,
          ...ownedFields(req.tenantId!),
          userId: req.user.id,
          createdAt: new Date().toISOString(),
        });
      }

      const newExpense: Expense = {
        id: `exp-${randomUUID()}`,
        documentNo,
        expenseCategoryId,
        expenseCategoryName: category.name,
        title: title.trim(),
        amount: numAmt,
        vatRate: Number(vatRate),
        vatAmount: vatAmt,
        totalAmount: totalAmt,
        date,
        paymentMethod,
        cashRegisterId: cash?.id,
        cashRegisterName: cashName || undefined,
        bankAccountId: bank?.id,
        bankAccountName: bankName || undefined,
        supplierId,
        receiptNo,
        notes,
        ...(recurrenceTemplate ? { recurrence: recurrenceTemplate } : {}),
        ...assignment,
        ...ownedFields(req.tenantId!),
        userId: req.user.id,
        createdAt: new Date().toISOString(),
      };

      if (!draft.expenses) draft.expenses = [];
      draft.expenses.unshift(newExpense);

      storage.addAuditLog({
        userId: req.user.id,
        username: req.user.username,
        action: 'CREATE',
        module: 'GİDER',
        documentNo,
        ipAddress: req.ip || '',
        details: recurrenceTemplate
          ? `${documentNo} no'lu tekrarlayan gider şablonu kaydedildi (${title} - ilk üretim: ${recurrenceTemplate.nextDate}). Bu kayıt kasadan/bankadan DÜŞMEZ.`
          : `${documentNo} no'lu masraf kaydı (${title} - ${totalAmt.toLocaleString('tr-TR')} TL) işlendi.`,
      });

      return newExpense;
    });

    res.json({ success: true, message: recurrenceTemplate ? 'Tekrarlayan gider şablonu kaydedildi. Şablon kasadan/bankadan DÜŞMEZ; vadesi gelince fiş üretilir.' : 'Masraf kaydı başarıyla kaydedildi.', expense: result });
  } catch (error: any) {
    fail(res, error);
  }
});

router.patch('/:id/assignment', requirePermission(PERMISSIONS.EXPENSES_UPDATE), async (req, res) => {
  try {
    const { employeeId, costCenterId } = req.body || {};
    const expense = await storage.runTransaction(draft => {
      const row = (draft.expenses || []).find(e => e.id === req.params.id && visibleExpense(e, draft, req));
      if (!row) throw missing();
      Object.assign(row, resolveAssignment(draft, req,
        employeeId === undefined ? row.employeeId : employeeId,
        costCenterId === undefined ? row.costCenterId : costCenterId));
      storage.addAuditLog({ userId: req.user.id, username: req.user.username, action: 'UPDATE', module: 'GİDER',
        documentNo: row.documentNo, ipAddress: req.ip || '', details: 'Masrafın çalışan ve proje bilgileri güncellendi.' });
      return row;
    });
    res.json({ success: true, expense, message: 'Masraf bağlantıları güncellendi.' });
  } catch (error) {
    fail(res, error);
  }
});

// POST /api/expenses/run-recurrences - Vadesi gelen şablonları şimdi üretir
router.post('/run-recurrences', requirePermission(PERMISSIONS.EXPENSES_CREATE), async (req: Request, res: Response) => {
  try {
    const result = await runRecurrencesForTenant(req.tenantId!, { id: req.user.id, name: req.user.username || req.user.name || req.user.id });
    // Eşzamanlı koşu kilidi: ikinci istek çakışmayı açıkça görür, üretim yapmaz.
    if (result.locked) {
      return res.status(409).json({ success: false, code: 'RECURRENCE_LOCKED', message: result.reason || 'Tekrarlayan kayıtlar zaten çalışıyor.', result });
    }
    res.json({ success: true, message: `Tekrarlayan kayıtlar işlendi: ${result.expensesGenerated} gider, ${result.salariesGenerated} maaş üretildi${result.skipped ? `, ${result.skipped} kayıt bekliyor` : ''}.`, result });
  } catch (error: any) {
    fail(res, error);
  }
});

router.patch('/:id/recurrence', requirePermission(PERMISSIONS.EXPENSES_UPDATE), async (req, res) => {
  try {
    const check = validateRecurrenceInput(req.body);
    if (!check.ok || !check.normalized) throw new ExpenseError(check.message || 'Tekrarlama bilgisi geçersiz.');
    const expense = await storage.runTransaction(draft => {
      const row = (draft.expenses || []).find(e => e.id === req.params.id && visibleExpense(e, draft, req));
      if (!row?.recurrence) throw missing();
      row.recurrence = { ...row.recurrence, enabled: check.normalized!.enabled, dayOfMonth: check.normalized!.dayOfMonth };
      storage.addAuditLog({ userId: req.user.id, username: req.user.username, action: 'UPDATE', module: 'GİDER',
        documentNo: row.documentNo, ipAddress: req.ip || '', details: `Tekrarlayan gider şablonu güncellendi (aktif: ${check.normalized!.enabled}, gün: ${check.normalized!.dayOfMonth}).` });
      return row;
    });
    res.json({ success: true, expense, message: 'Tekrarlayan gider şablonu güncellendi.' });
  } catch (error) {
    fail(res, error);
  }
});

// DELETE /api/expenses/:id
router.delete('/:id', requirePermission(PERMISSIONS.EXPENSES_DELETE), async (req: Request, res: Response) => {
  try {
    const expenseId = req.params.id;

    await storage.runTransaction(async draft => {
      const idx = (draft.expenses || []).findIndex(e => e.id === expenseId && visibleExpense(e, draft, req));
      if (idx === -1) throw missing();

      const exp = draft.expenses[idx];
      const accounts = visibleAccounts(draft, req);
      const cash = accounts.cash.find(c => c.id === exp.cashRegisterId);
      const bank = accounts.banks.find(b => b.id === exp.bankAccountId);
      if ((exp.paymentMethod === 'CASH' && (!cash || exp.bankAccountId)) || (exp.paymentMethod === 'BANK' && (!bank || exp.cashRegisterId)) || !['CASH', 'BANK', 'OTHER'].includes(exp.paymentMethod) || (exp.paymentMethod === 'OTHER' && (exp.cashRegisterId || exp.bankAccountId))) throw missing();
      if (!Number.isFinite(exp.totalAmount) || exp.totalAmount <= 0) throw new ExpenseError('Masraf tutarı doğrulanamadı.');
      const cashMatches = draft.cashTransactions.filter(t => t.cashRegisterId === cash?.id && t.documentNo === exp.documentNo && t.type === 'EXPENSE' && t.direction === 'OUT' && live(t) && isOwnedByParent(t, req.tenantId!, draft.cashRegisters, cashRegisterIdOf));
      const bankMatches = draft.bankTransactions.filter(t => t.bankAccountId === bank?.id && t.documentNo === exp.documentNo && t.type === 'EXPENSE' && t.direction === 'OUT' && live(t) && isOwnedByParent(t, req.tenantId!, draft.bankAccounts, bankAccountIdOf));
      if ((exp.paymentMethod === 'CASH' && (cashMatches.length !== 1 || cashMatches[0].amount !== exp.totalAmount)) || (exp.paymentMethod === 'BANK' && (bankMatches.length !== 1 || bankMatches[0].amount !== exp.totalAmount))) throw new ExpenseError('İlgili ödeme hareketi doğrulanamadı; kayıt silinmedi.');
      if ((cash && (!Number.isFinite(cash.balance) || !Number.isFinite(cash.balance + exp.totalAmount))) || (bank && (!Number.isFinite(bank.balance) || !Number.isFinite(bank.balance + exp.totalAmount)))) throw new ExpenseError('Hesap bakiyesi doğrulanamadı.');

      // Revert Cash
      if (exp.paymentMethod === 'CASH' && exp.cashRegisterId) {
        cash!.balance += exp.totalAmount;
        draft.cashTransactions = draft.cashTransactions.filter(t => t !== cashMatches[0]);
      }

      // Revert Bank
      if (exp.paymentMethod === 'BANK' && exp.bankAccountId) {
        bank!.balance += exp.totalAmount;
        draft.bankTransactions = draft.bankTransactions.filter(t => t !== bankMatches[0]);
      }

      draft.expenses.splice(idx, 1);

      storage.addAuditLog({
        userId: req.user.id,
        username: req.user.username,
        action: 'DELETE',
        module: 'GİDER',
        documentNo: exp.documentNo,
        ipAddress: req.ip || '',
        details: `${exp.documentNo} no'lu masraf kaydı silindi, kasa/banka bakiyesi iade edildi.`,
      });
    });

    res.json({ success: true, message: 'Masraf kaydı silindi ve bakiye geri yüklendi.' });
  } catch (error: any) {
    fail(res, error);
  }
});

export default router;
