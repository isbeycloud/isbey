import { Router } from 'express';
import { storage } from '../db/storage';
import { Employee, EmployeeTransaction } from '../db/schema';
import { DEFAULT_TENANT_ID, isOwnedBy, ownedFields } from '../security/tenantOwnership';
import { requireAuth, resolveTenant } from '../middleware/authGuards';
import { moduleGate } from '../middleware/moduleGate';
import { firstMonthlyDate, validateSalaryScheduleInput } from '../services/recurrenceService';
import { assertPeriodOpen } from '../services/periodLock';

export const employeesRouter = Router();
employeesRouter.use(requireAuth, resolveTenant, moduleGate('personel'));

// List all employees
employeesRouter.get('/', (req, res) => {
  const db = storage.getState();
  res.json({ success: true, employees: db.employees.filter(employee => isOwnedBy(employee, req.tenantId!)) });
});

// List employee transactions
employeesRouter.get('/:id/transactions', (req, res) => {
  const db = storage.getState();
  if (!db.employees.some(employee => employee.id === req.params.id && isOwnedBy(employee, req.tenantId!))) {
    return res.status(404).json({ success: false, message: 'Personel bulunamadı.' });
  }
  const txs = db.employeeTransactions.filter(t => t.employeeId === req.params.id);
  res.json({ success: true, transactions: txs });
});

// Create Employee
employeesRouter.post('/', async (req, res) => {
  const { fullName, phone, email, department, title, salary, commissionRate, salarySchedule } = req.body;

  if (!fullName || !phone) {
    return res.status(400).json({ success: false, message: 'İsim ve telefon zorunludur.' });
  }
  // 2026-12-31: Opsiyonel otomatik maaş şablonu (verilirse doğrulanır).
  const scheduleCheck = salarySchedule ? validateSalaryScheduleInput(req.body) : { ok: true as const };
  if (!scheduleCheck.ok) {
    return res.status(400).json({ success: false, message: scheduleCheck.message || 'Maaş şablonu geçersiz.' });
  }

  try {
    const employee = await storage.runTransaction(draft => {
      const nextNum = draft.employees.length + 1;
      const code = `PER-${String(nextNum).padStart(3, '0')}`;

      const emp: Employee = {
        ...ownedFields(req.tenantId!),
        id: `emp-${Date.now()}`,
        code,
        fullName,
        phone,
        email: email || '',
        department: department || 'Genel',
        title: title || 'Personel',
        salary: Number(salary) || 0,
        commissionRate: Number(commissionRate) || 0,
        totalSales: 0,
        totalCommission: 0,
        totalPaid: 0,
        balance: 0,
        active: true,
        ...('normalized' in scheduleCheck && scheduleCheck.normalized ? {
          salarySchedule: {
            enabled: scheduleCheck.normalized.enabled,
            payDay: scheduleCheck.normalized.payDay,
            channel: scheduleCheck.normalized.channel,
            nextPayDate: firstMonthlyDate(scheduleCheck.normalized.payDay),
          },
        } : {}),
        createdAt: new Date().toISOString(),
      };

      draft.employees.push(emp);
      return emp;
    });

    storage.addAuditLog({
      userId: 'admin',
      username: 'admin',
      action: 'CREATE',
      module: 'EMPLOYEES',
      documentNo: employee.code,
      ipAddress: req.ip || '127.0.0.1',
      details: `Yeni personel kaydedildi: ${employee.fullName} (${employee.department})`,
    });

    res.json({ success: true, employee, message: 'Personel başarıyla kaydedildi.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// 2026-12-31: Mevcut personel için otomatik maaş şablonu tanımla/güncelle
employeesRouter.post('/:id/salary-schedule', async (req, res) => {
  const check = validateSalaryScheduleInput(req.body);
  if (!check.ok || !check.normalized) {
    return res.status(400).json({ success: false, message: check.message || 'Maaş şablonu geçersiz.' });
  }
  try {
    const employee = await storage.runTransaction(draft => {
      const emp = draft.employees.find(e => e.id === req.params.id && isOwnedBy(e, req.tenantId!));
      if (!emp) throw new Error('Personel bulunamadı.');
      // Ödeme günü değiştiyse sonraki tarih yeni güne göre hesaplanır;
      // değişmediyse mevcut takvim korunur (kayıp/tekrar ödeme olmaz).
      const payDayChanged = Boolean(emp.salarySchedule && emp.salarySchedule.payDay !== check.normalized!.payDay);
      const existingNext = !payDayChanged && emp.salarySchedule?.nextPayDate && /^\d{4}-\d{2}-\d{2}$/.test(emp.salarySchedule.nextPayDate)
        ? emp.salarySchedule.nextPayDate : undefined;
      emp.salarySchedule = {
        enabled: check.normalized!.enabled,
        payDay: check.normalized!.payDay,
        channel: check.normalized!.channel,
        nextPayDate: existingNext || firstMonthlyDate(check.normalized!.payDay),
        ...(emp.salarySchedule?.lastGeneratedAt ? { lastGeneratedAt: emp.salarySchedule.lastGeneratedAt } : {}),
        ...(emp.salarySchedule?.lastGeneratedKey ? { lastGeneratedKey: emp.salarySchedule.lastGeneratedKey } : {}),
      };
      return emp;
    });
    storage.addAuditLog({
      userId: req.user?.id || 'admin', username: req.user?.username || 'admin',
      action: 'UPDATE', module: 'EMPLOYEES', documentNo: employee.code, ipAddress: req.ip || '127.0.0.1',
      details: chequeDetails(employee),
    });
    res.json({ success: true, employee, message: 'Otomatik maaş şablonu güncellendi.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});
function chequeDetails(emp: Employee): string {
  return `${emp.fullName} için otomatik maaş şablonu güncellendi (aktif: ${emp.salarySchedule?.enabled}, gün: ${emp.salarySchedule?.payDay}, kanal: ${emp.salarySchedule?.channel}, ilk ödeme: ${emp.salarySchedule?.nextPayDate}).`;
}

// Make Salary / Advance / Commission Payment
employeesRouter.post('/:id/pay', async (req, res) => {
  const { id } = req.params;
  const { type, amount, date, cashRegisterId, bankAccountId, description } = req.body;
  const amt = Number(amount);
  const tenantId = req.tenantId || DEFAULT_TENANT_ID;

  if (!Number.isFinite(amt) || amt <= 0) {
    return res.status(400).json({ success: false, message: 'Geçerli bir ödeme tutarı giriniz.' });
  }

  try {
    const result = await storage.runTransaction(draft => {
      const emp = draft.employees.find(e => e.id === id && isOwnedBy(e, tenantId));
      if (!emp) throw new Error('Personel bulunamadı.');

      const docNo = `PER-TX-${Date.now().toString().slice(-6)}`;
      const txDate = date || new Date().toISOString().split('T')[0];
      assertPeriodOpen(draft, tenantId, txDate);

      // Kasa veya Bankadan düş
      if (cashRegisterId) {
        const cash = draft.cashRegisters.find(c => c.id === cashRegisterId && isOwnedBy(c, tenantId));
        if (!cash) throw new Error('Kasa bulunamadı.');
        if (draft.settings.allowNegativeCashBalance !== true && cash.balance < amt) {
          throw new Error(`Kasada yetersiz bakiye! Mevcut: ${cash.balance} ₺`);
        }
        cash.balance -= amt;
        draft.cashTransactions.push({
          id: `cx-${Date.now()}`,
          ...ownedFields(tenantId),
          cashRegisterId: cash.id,
          cashRegisterName: cash.name,
          documentNo: docNo,
          type: 'EXPENSE',
          direction: 'OUT',
          amount: amt,
          date: txDate,
          category: 'Personel Ödemesi',
          description: `${emp.fullName} - ${type === 'SALARY' ? 'Maaş' : type === 'ADVANCE' ? 'Avans' : 'Prim'} Ödemesi`,
          userId: 'admin',
          createdAt: new Date().toISOString(),
        });
      } else if (bankAccountId) {
        const bank = draft.bankAccounts.find(b => b.id === bankAccountId && isOwnedBy(b, tenantId));
        if (!bank) throw new Error('Banka hesabı bulunamadı.');
        if (draft.settings.allowNegativeBankBalance !== true && bank.balance < amt) {
          throw new Error(`Bankada yetersiz bakiye! Mevcut: ${bank.balance} ₺`);
        }
        bank.balance -= amt;
        draft.bankTransactions.push({
          id: `bx-${Date.now()}`,
          ...ownedFields(tenantId),
          bankAccountId: bank.id,
          bankAccountName: bank.accountName,
          documentNo: docNo,
          type: 'HAVALE_EFT_OUT',
          direction: 'OUT',
          amount: amt,
          date: txDate,
          description: `${emp.fullName} - ${type === 'SALARY' ? 'Maaş' : type === 'ADVANCE' ? 'Avans' : 'Prim'} Transferi`,
          userId: 'admin',
          createdAt: new Date().toISOString(),
        });
      }

      emp.totalPaid += amt;
      emp.balance = Math.max(0, emp.balance - amt);

      const tx: EmployeeTransaction = {
        id: `etx-${Date.now()}`,
        employeeId: emp.id,
        employeeName: emp.fullName,
        documentNo: docNo,
        type: type || 'SALARY',
        amount: amt,
        date: txDate,
        description: description || 'Personel ödemesi yapıldı',
        cashRegisterId,
        bankAccountId,
        userId: 'admin',
        createdAt: new Date().toISOString(),
      };
      draft.employeeTransactions.push(tx);

      return { emp, tx };
    });

    storage.addAuditLog({
      userId: 'admin',
      username: 'admin',
      action: 'CREATE',
      module: 'EMPLOYEES',
      documentNo: result.tx.documentNo,
      ipAddress: req.ip || '127.0.0.1',
      details: `${result.emp.fullName} personeline ${amt.toLocaleString('tr-TR')} ₺ ödeme yapıldı.`,
    });

    res.json({ success: true, transaction: result.tx, message: 'Personel ödemesi tamamlandı.' });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, code: err?.code || (err?.name === 'PeriodLockError' ? 'PERIOD_LOCKED' : undefined), message: err.message });
  }
});
