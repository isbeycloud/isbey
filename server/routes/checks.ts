import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { storage } from '../db/storage';
import { CheckNote, CheckStatus, CheckType, CurrentTransaction } from '../db/schema';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../middleware/authGuards';
import { resolveRequestTenantId } from '../security/policies';
import { isOwnedBy, ownedFields } from '../security/tenantOwnership';
import { ownsCheck } from '../services/dueAlerts';
import { normalizeCurrency } from '../services/currencyCashRegister';
import { assertPeriodOpen } from '../services/periodLock';

export const checksRouter = Router();
checksRouter.use(requireAuth, resolveTenant);

// List checks & notes with filters
checksRouter.get('/', requirePermission(PERMISSIONS.CASH_VIEW, PERMISSIONS.BANK_VIEW, PERMISSIONS.REPORTS_VIEW), (req, res) => {
  const { type, status, search, kind } = req.query;
  const db = storage.getState();
  const customers = new Map(db.customers.map(customer => [customer.id, customer]));
  let list = db.checksNotes.filter(check => ownsCheck(check, customers.get(check.customerId), resolveRequestTenantId(req)!));
  if (kind === 'check') list = list.filter(c => c.type === 'INCOMING_CHECK' || c.type === 'OUTGOING_CHECK');
  if (kind === 'note') list = list.filter(c => c.type === 'INCOMING_PROMISSORY' || c.type === 'OUTGOING_PROMISSORY');

  if (type && type !== 'ALL') {
    list = list.filter(c => c.type === type);
  }

  if (status && status !== 'ALL') {
    list = list.filter(c => c.status === status);
  }

  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter(c =>
      c.documentNo.toLowerCase().includes(q) ||
      c.customerTitle.toLowerCase().includes(q) ||
      c.drawer.toLowerCase().includes(q) ||
      c.bankName?.toLowerCase().includes(q)
    );
  }

  list.sort((a, b) => new Date(a.maturityDate).getTime() - new Date(b.maturityDate).getTime());
  res.json({ success: true, checksNotes: list });
});

// Create Check or Promissory Note
checksRouter.post('/', requirePermission(PERMISSIONS.CASH_CREATE), async (req, res) => {
  const { type, bankName, branchName, accountNo, checkNumber, drawer, amount, issueDate, maturityDate, customerId, description } = req.body;
  const amt = Number(amount);

  if (!customerId || !drawer || !Number.isFinite(amt) || amt <= 0 || !maturityDate ||
      !['INCOMING_CHECK', 'OUTGOING_CHECK', 'INCOMING_PROMISSORY', 'OUTGOING_PROMISSORY'].includes(type)) {
    return res.status(400).json({ success: false, message: 'Cari, Keşideci, Vade Tarihi ve Tutar zorunludur.' });
  }

  try {
    const owner = ownedFields(resolveRequestTenantId(req)!);
    const checkItem = await storage.runTransaction(draft => {
      const cust = draft.customers.find(c => c.id === customerId && isOwnedBy(c, owner.tenantId));
      if (!cust) throw new Error('Cari kart bulunamadı.');
      assertPeriodOpen(draft, owner.tenantId, issueDate || new Date().toISOString().split('T')[0]);

      const docNo = storage.nextSequenceInTransaction(draft, 'CHECK');
      const isIncoming = (type as CheckType).startsWith('INCOMING');

      const check: CheckNote = {
        ...owner,
        id: `chk-${Date.now()}`,
        type: type as CheckType,
        documentNo: docNo,
        bankName: bankName || '',
        branchName: branchName || '',
        accountNo: accountNo || '',
        checkNumber: checkNumber || '',
        drawer,
        amount: amt,
        issueDate: issueDate || new Date().toISOString().split('T')[0],
        maturityDate,
        customerId: cust.id,
        customerTitle: cust.title,
        status: 'IN_PORTFOLIO',
        description: description || '',
        userId: 'usr-1',
        createdAt: new Date().toISOString(),
      };

      draft.checksNotes.push(check);

      // Cari hareket (Alınan Çek: Müşteri borcundan düşer credit+, Verilen Çek: Tedarikçi alacağından düşer debit+)
      const curTx: CurrentTransaction = {
        ...owner,
        id: `ctx-${Date.now()}`,
        customerId: cust.id,
        customerCode: cust.code,
        customerTitle: cust.title,
        documentNo: docNo,
        documentType: isIncoming ? 'CHECK_IN' : 'CHECK_OUT',
        date: check.issueDate,
        maturityDate,
        debit: isIncoming ? 0 : amt,
        credit: isIncoming ? amt : 0,
        balance: 0,
        description: `${docNo} nolu ${isIncoming ? 'Alınan Çek/Senet Girişi' : 'Verilen Çek/Senet Çıkışı'}`,
        paymentMethod: 'CHECK',
        userId: 'admin',
        createdAt: new Date().toISOString(),
      };
      draft.currentTransactions.push(curTx);

      return check;
    });

    storage.addAuditLog({
      userId: req.user?.id || 'system',
      username: req.user?.username || 'system',
      action: 'CREATE',
      module: 'CHECKS',
      documentNo: checkItem.documentNo,
      ipAddress: req.ip || '127.0.0.1',
      details: `${checkItem.customerTitle} için ${checkItem.amount.toLocaleString('tr-TR')} ₺ tutarında ${checkItem.documentNo} kaydedildi.`,
    });

    res.json({ success: true, checkNote: checkItem, message: 'Evrak portföye kaydedildi.' });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, code: err?.code || (err?.name === 'PeriodLockError' ? 'PERIOD_LOCKED' : undefined), message: err.message });
  }
});

// Kısmi tahsil / kısmi ödeme (2026-12-16 — Logo Cloud uyarlaması)
checksRouter.post('/:id/partial', requirePermission(PERMISSIONS.CASH_CREATE), async (req, res) => {
  const { amount, cashRegisterId, bankAccountId, date, description } = req.body;
  const amt = Math.round((Number(amount) || 0) * 100) / 100;
  if (!Number.isFinite(amt) || amt <= 0) return res.status(400).json({ success: false, message: 'Geçerli bir kısmî tahsil tutarı girin.' });
  if (Boolean(cashRegisterId) === Boolean(bankAccountId)) return res.status(400).json({ success: false, message: 'Bir kasa veya banka hesabı seçin.' });

  try {
    const owner = ownedFields(resolveRequestTenantId(req)!);
    const result = await storage.runTransaction(draft => {
      const check = draft.checksNotes.find(c => c.id === req.params.id);
      if (!check || !ownsCheck(check, draft.customers.find(customer => customer.id === check.customerId), owner.tenantId)) {
        throw new Error('Çek/Senet kaydı bulunamadı.');
      }
      if (check.status !== 'IN_PORTFOLIO') throw new Error('Bu evrak portföyde değil; kısmî tahsil yapılamaz.');
      const incoming = check.type.startsWith('INCOMING');
      const collected = Number(check.collectedAmount || 0);
      const remaining = Math.round((check.amount - collected) * 100) / 100;
      if (remaining <= 0) throw new Error('Evrakın kalan bakiyesi kalmadı.');
      if (amt > remaining) throw new Error(`Tutar evrak bakiyesini aşıyor (kalan: ${remaining.toLocaleString('tr-TR')} ₺).`);
      assertPeriodOpen(draft, owner.tenantId, typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().split('T')[0]);

      const movement = {
        ...owner,
        documentNo: check.documentNo,
        type: incoming ? 'CHECK_COLLECTION' as const : 'CHECK_PAYMENT' as const,
        direction: incoming ? 'IN' as const : 'OUT' as const,
        amount: amt,
        date: typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().split('T')[0],
        customerId: check.customerId,
        customerTitle: check.customerTitle,
        description: description || `${check.documentNo} kısmî ${incoming ? 'tahsilat' : 'ödeme'}`,
        relatedDocumentId: check.id,
        userId: req.user.id,
        createdAt: new Date().toISOString(),
      };
      if (cashRegisterId) {
        const cash = draft.cashRegisters.find(account => account.id === cashRegisterId && isOwnedBy(account, owner.tenantId));
        if (!cash || cash.active === false || normalizeCurrency(cash.currency) !== 'TRY') throw new Error('TL kasası bulunamadı.');
        if (!incoming && draft.settings.allowNegativeCashBalance !== true && (cash.balance || 0) < amt) throw new Error(`Kasada yetersiz bakiye! Mevcut: ${cash.balance.toLocaleString('tr-TR')} ₺`);
        if (incoming) check.collectedCashRegisterId = cash.id;
        draft.cashTransactions.push({ ...movement, id: randomUUID(), cashRegisterId: cash.id, cashRegisterName: cash.name });
      } else {
        const bank = draft.bankAccounts.find(account => account.id === bankAccountId && isOwnedBy(account, owner.tenantId));
        if (!bank || bank.active === false || normalizeCurrency(bank.currency) !== 'TRY') throw new Error('TL banka hesabı bulunamadı.');
        if (!incoming && draft.settings.allowNegativeBankBalance !== true && (bank.balance || 0) < amt) throw new Error(`Bankada yetersiz bakiye! Mevcut: ${bank.balance.toLocaleString('tr-TR')} ₺`);
        if (incoming) check.collectedBankAccountId = bank.id;
        draft.bankTransactions.push({ ...movement, id: randomUUID(), bankAccountId: bank.id, bankAccountName: bank.accountName });
      }

      const newCollected = Math.round((collected + amt) * 100) / 100;
      check.collectedAmount = newCollected;
      check.partialPayments = [...(check.partialPayments || []), {
        id: randomUUID(), date: movement.date, amount: amt, cashRegisterId: cashRegisterId || undefined, bankAccountId: bankAccountId || undefined,
        description: movement.description, documentNo: check.documentNo, userId: req.user.id, createdAt: new Date().toISOString(),
      }];
      if (Math.round((check.amount - newCollected) * 100) / 100 <= 0.005) {
        check.status = incoming ? 'COLLECTED' : 'PAID';
        check.statusChangeDate = movement.date;
      }

      storage.addAuditLog({
        userId: req.user.id, username: req.user.username || 'system', action: 'UPDATE', module: 'CHECKS',
        documentNo: check.documentNo, ipAddress: req.ip || '127.0.0.1',
        details: `${check.documentNo} kısmî ${incoming ? 'tahsilat' : 'ödeme'}: ${amt.toLocaleString('tr-TR')} ₺ (kalan: ${(check.amount - newCollected).toLocaleString('tr-TR')} ₺)`,
      });
      return check;
    });
    res.json({ success: true, checkNote: result, remaining: Math.round((result.amount - (result.collectedAmount || 0)) * 100) / 100, message: 'Kısmî tahsil/ödeme işlendi.' });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});

// Update Status (Tahsil Et, Ciro Et, Ödendi, Karşılıksız)
checksRouter.patch('/:id/status', requirePermission(PERMISSIONS.CASH_CREATE), async (req, res) => {
  const { id } = req.params;
  const { status, cashRegisterId, bankAccountId, endorsedToCustomerId } = req.body;

  try {
    const owner = ownedFields(resolveRequestTenantId(req)!);
    const result = await storage.runTransaction(draft => {
      const check = draft.checksNotes.find(c => c.id === id);
      if (!check || !ownsCheck(check, draft.customers.find(customer => customer.id === check.customerId), owner.tenantId)) {
        throw new Error('Çek/Senet kaydı bulunamadı.');
      }
      const incoming = check.type.startsWith('INCOMING');
      if (status === 'COLLECTED' || status === 'PAID') {
        if (check.status !== 'IN_PORTFOLIO') throw new Error('Bu evrak daha önce işlendi.');
        if ((status === 'COLLECTED') !== incoming) throw new Error('İşlem evrakın giriş veya çıkış yönüyle uyuşmuyor.');
        if (Boolean(cashRegisterId) === Boolean(bankAccountId)) throw new Error('Bir kasa veya banka hesabı seçin.');
      }

      // Karşılıksız işleminde de yevmiye fişi durum değişikliği tarihinde oluşur.
      const statusChangeDate = new Date().toISOString().slice(0, 10);
      if (status === 'COLLECTED' || status === 'PAID' || status === 'ENDORSED' || status === 'BOUNCED') {
        assertPeriodOpen(draft, owner.tenantId, statusChangeDate);
      }
      check.status = status as CheckStatus;
      check.statusChangeDate = statusChangeDate;

      if (status === 'COLLECTED' || status === 'PAID') {
        const collected = status === 'COLLECTED';
        // 2026-12-16: kısmi tahsil/ödeme sonrası tam kapanış YALNIZ kalan bakiyeyi işler.
        const remainingAmount = Math.round((check.amount - (check.collectedAmount || 0)) * 100) / 100;
        const movement = {
          ...owner,
          documentNo: check.documentNo,
          type: collected ? 'CHECK_COLLECTION' as const : 'CHECK_PAYMENT' as const,
          direction: collected ? 'IN' as const : 'OUT' as const,
          amount: remainingAmount,
          date: check.statusChangeDate,
          customerId: check.customerId,
          customerTitle: check.customerTitle,
          description: `${check.documentNo} çek/senet ${collected ? 'tahsilatı' : 'ödemesi'}`,
          relatedDocumentId: check.id,
          userId: req.user.id,
          createdAt: new Date().toISOString(),
        };
        if (cashRegisterId) {
          const cash = draft.cashRegisters.find(account => account.id === cashRegisterId && isOwnedBy(account, owner.tenantId));
          if (!cash || cash.active === false || normalizeCurrency(cash.currency) !== 'TRY') throw new Error('TL kasası bulunamadı.');
          if (collected) check.collectedCashRegisterId = cash.id;
          draft.cashTransactions.push({ ...movement, id: randomUUID(), cashRegisterId: cash.id, cashRegisterName: cash.name });
        } else {
          const bank = draft.bankAccounts.find(account => account.id === bankAccountId && isOwnedBy(account, owner.tenantId));
          if (!bank || bank.active === false || normalizeCurrency(bank.currency) !== 'TRY') throw new Error('TL banka hesabı bulunamadı.');
          if (collected) check.collectedBankAccountId = bank.id;
          draft.bankTransactions.push({ ...movement, id: randomUUID(), bankAccountId: bank.id, bankAccountName: bank.accountName });
        }
        // 2026-12-16: tam kapanışta kısmi tahsil toplamı evrak tutarına eşitlenir.
        check.collectedAmount = check.amount;
      } else if (status === 'ENDORSED' && endorsedToCustomerId) {
        const endCust = draft.customers.find(c => c.id === endorsedToCustomerId && isOwnedBy(c, owner.tenantId));
        if (endCust) {
          check.endorsedToCustomerId = endCust.id;
          check.endorsedToCustomerTitle = endCust.title;
          // Cari hareket oluştur: Tedarikçiye çek ciro edildi
          draft.currentTransactions.push({
            ...owner,
            id: `ctx-${Date.now()}`,
            customerId: endCust.id,
            customerCode: endCust.code,
            customerTitle: endCust.title,
            documentNo: check.documentNo,
            documentType: 'PAYMENT',
            date: check.statusChangeDate,
            maturityDate: check.maturityDate,
            debit: check.amount,
            credit: 0,
            balance: 0,
            description: `${check.documentNo} nolu çek ciro edildi (${check.customerTitle} -> ${endCust.title})`,
            paymentMethod: 'CHECK_ENDORSED',
            userId: 'admin',
            createdAt: new Date().toISOString(),
          });
        }
      }

      return check;
    });

    storage.addAuditLog({
      userId: req.user?.id || 'system',
      username: req.user?.username || 'system',
      action: 'UPDATE',
      module: 'CHECKS',
      documentNo: result.documentNo,
      ipAddress: req.ip || '127.0.0.1',
      details: `${result.documentNo} nolu evrak durumu güncellendi: ${status}`,
    });

    res.json({ success: true, checkNote: result, message: 'Çek/Senet durumu güncellendi.' });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, code: err?.code || (err?.name === 'PeriodLockError' ? 'PERIOD_LOCKED' : undefined), message: err.message });
  }
});
