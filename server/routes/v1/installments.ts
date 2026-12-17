/**
 * İŞBEY CLOUD — ÖDEME / TAHSİLAT TAKSİT PLANI API (2026-12-16) — Logo Cloud uyarlaması
 * ==========================================================================
 * Logo Cloud'daki "Ödemesi ve Tahsilatı Yapılacak Taksitler" + fatura
 * "Taksitlendirme Bilgileri" karşılığı.
 *
 *  - Plan oluşturmak cari bakiye DEĞİŞTİRMEZ (sadece hatırlatma kaydıdır).
 *  - TAKSİT ÖDEMESİ gerçek mali kayıttır: kasa/banka hareketi + cari hareket
 *    aynı transaction'da yazılır; taksit paidAmount'ı artar.
 *  - Aynı taksite bakiyeden fazla ödeme REDDEDİLİR; iptal plana ödeme YAPILAMAZ.
 *
 * YETKİ: okuma `cash.view`/`bank.view`/`reports.view`; yazma `cash.create`.
 * TENANT: `resolveRequestTenantId(req)` (token'dan); gövdedeki tenantId okunmaz.
 */

import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { storage } from '../../db/storage';
import type { CurrentTransaction, InstallmentPlan } from '../../db/schema';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import { isOwnedBy, ownedFields } from '../../security/tenantOwnership';
import { validatePlanInput, buildInstallments, upcomingInstallments, planSummary, validateInstallmentPayment, installmentState } from '../../services/installments';

export const v1InstallmentsRouter = Router();
v1InstallmentsRouter.use(requireAuth, resolveTenant);

const readPermission = requirePermission(PERMISSIONS.CASH_VIEW, PERMISSIONS.BANK_VIEW, PERMISSIONS.REPORTS_VIEW);
const writePermission = requirePermission(PERMISSIONS.CASH_CREATE);
const today = () => new Date().toISOString().slice(0, 10);
const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

const paramId = (v: unknown): string => Array.isArray(v) ? String(v[0] ?? '') : String(v ?? '');

function ownedPlan(draft: { installmentPlans?: InstallmentPlan[] }, id: string, tenantId: string): InstallmentPlan | undefined {
  id = Array.isArray(id) ? String((id as unknown as string[]) [0] ?? '') : String(id ?? '');
  return (draft.installmentPlans || []).find(p => p.id === id && p.tenantId === tenantId);
}

function decorate(plan: InstallmentPlan, t: string) {
  const s = planSummary(plan, t);
  return { ...plan, summary: s, installments: plan.installments.map(i => ({ ...i, state: installmentState(plan, i, t), remaining: round2((i.amount || 0) - (i.paidAmount || 0)) })) };
}

/** GET /api/v1/installments/upcoming?from=&to=&direction= — yaklaşan taksitler (Logo ekranı). */
v1InstallmentsRouter.get('/upcoming', readPermission, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const { from, to, direction } = req.query as Record<string, string>;
  const real = (v?: string) => {
    if (v === undefined || v === '') return true;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  };
  if (!real(from) || !real(to)) return res.status(400).json({ success: false, message: 'Tarih aralığı YYYY-AA-GG biçiminde geçerli bir tarih olmalıdır.' });
  if (from && to && from > to) return res.status(400).json({ success: false, message: 'Başlangıç tarihi bitiş tarihinden sonra olamaz.' });
  if (direction !== undefined && direction !== '' && direction !== 'RECEIVABLE' && direction !== 'PAYABLE' && direction !== 'ALL') {
    return res.status(400).json({ success: false, message: 'direction RECEIVABLE, PAYABLE veya ALL olmalıdır.' });
  }
  const report = upcomingInstallments(storage.getState(), tenantId, {
    from: from || undefined, to: to || undefined,
    direction: (direction || undefined) as 'RECEIVABLE' | 'PAYABLE' | 'ALL' | undefined,
  });
  res.json({ success: true, ...report });
});

/** GET /api/v1/installments?direction= */
v1InstallmentsRouter.get('/', readPermission, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const { direction } = req.query as Record<string, string>;
  if (direction !== undefined && direction !== '' && direction !== 'RECEIVABLE' && direction !== 'PAYABLE') {
    return res.status(400).json({ success: false, message: 'direction RECEIVABLE veya PAYABLE olmalıdır.' });
  }
  const t = today();
  const plans = (storage.getState().installmentPlans || [])
    .filter(p => p.tenantId === tenantId && (!direction || p.direction === direction))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map(p => decorate(p, t));
  res.json({ success: true, plans });
});

/** GET /api/v1/installments/:id */
v1InstallmentsRouter.get('/:id', readPermission, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const plan = ownedPlan(storage.getState() as never, paramId(req.params.id), tenantId);
  if (!plan) return res.status(404).json({ success: false, message: 'Taksit planı bulunamadı.' });
  res.json({ success: true, plan: decorate(plan, today()) });
});

/**
 * POST /api/v1/installments
 * Gövde: { direction, totalAmount, currency?, firstDueDate, installmentCount,
 *          intervalDays?, intervalMonths?, customerId?, documentId?, documentType?, note? }
 */
v1InstallmentsRouter.post('/', writePermission, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const v = validatePlanInput(req.body || {}, today());
  if (!v.ok || !v.normalized) return res.status(400).json({ success: false, message: v.message });
  const n = v.normalized;
  try {
    const created = await storage.runTransaction(draft => {
      let customerTitle = n.customerTitle;
      if (n.customerId) {
        const c = (draft.customers || []).find(x => x.id === n.customerId && isOwnedBy(x, tenantId) && !x.deletedAt);
        if (!c) throw Object.assign(new Error('Cari kart bulunamadı.'), { statusCode: 404 });
        if (n.direction === 'RECEIVABLE' && c.type !== 'CUSTOMER' && c.type !== 'BOTH') throw Object.assign(new Error(`'${c.title}' bir müşteri değil (tedarikçi kartı).`), { statusCode: 400 });
        if (n.direction === 'PAYABLE' && c.type !== 'SUPPLIER' && c.type !== 'BOTH') throw Object.assign(new Error(`'${c.title}' bir tedarikçi değil (müşteri kartı).`), { statusCode: 400 });
        customerTitle = c.title;
      }
      // Ait olduğu belge (fatura vb.) tenant'a ait olmalı (varsa).
      if (n.documentId) {
        const inv = (draft.invoices || []).find(i => i.id === n.documentId && isOwnedBy(i, tenantId));
        if (!inv) throw Object.assign(new Error('Bağlı belge (fatura) bulunamadı.'), { statusCode: 404 });
      }
      const documentNo = storage.nextSequenceInTransaction(draft, 'INSTALLMENT');
      const now = new Date().toISOString();
      const plan: InstallmentPlan = {
        id: `inst-${randomUUID()}`, tenantId, documentNo, direction: n.direction, currency: n.currency,
        totalAmount: n.totalAmount, firstDueDate: n.firstDueDate, installmentCount: n.installmentCount,
        intervalDays: n.intervalDays, intervalMonths: n.intervalMonths,
        installments: buildInstallments(n.totalAmount, n.installmentCount, n.firstDueDate, { intervalDays: n.intervalDays, intervalMonths: n.intervalMonths }),
        customerId: n.customerId, customerTitle, documentId: n.documentId, documentType: n.documentType,
        note: n.note, userId: user.id, createdAt: now, updatedAt: now,
      };
      draft.installmentPlans = [...(draft.installmentPlans || []), plan];
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'CREATE', module: 'CASH', documentNo, ipAddress: req.ip || '127.0.0.1',
        details: `${plan.direction === 'RECEIVABLE' ? 'Tahsilat' : 'Ödeme'} taksit planı: ${plan.totalAmount} ${plan.currency} × ${plan.installmentCount}` });
      return decorate(plan, today());
    });
    res.status(201).json({ success: true, plan: created });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/v1/installments/:id/payments/:no
 * Gövde: { amount, date?, cashRegisterId | bankAccountId, description? }
 * Taksit ödemesi: kasa/banka hareketi + cari hareket aynı transaction'da.
 */
v1InstallmentsRouter.post('/:id/payments/:no', writePermission, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const no = Number(req.params.no);
  const amount = round2(Number(req.body?.amount));
  const { cashRegisterId, bankAccountId, date, description } = req.body || {};
  if (!Number.isInteger(no) || no < 1) return res.status(400).json({ success: false, message: 'Geçersiz taksit numarası.' });
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ success: false, message: 'Ödeme tutarı 0’dan büyük olmalıdır.' });
  if (Boolean(cashRegisterId) === Boolean(bankAccountId)) return res.status(400).json({ success: false, message: 'Bir kasa veya banka hesabı seçin.' });
  try {
    const result = await storage.runTransaction(draft => {
      const plan = ownedPlan(draft, paramId(req.params.id), tenantId);
      if (!plan) throw Object.assign(new Error('Taksit planı bulunamadı.'), { statusCode: 404 });
      const check = validateInstallmentPayment(plan, no, amount);
      if (!check.ok || !check.installment) throw Object.assign(new Error(check.message), { statusCode: 400 });
      const direction = plan.direction; // RECEIVABLE = tahsilat (IN), PAYABLE = ödeme (OUT)
      const isCollection = direction === 'RECEIVABLE';
      const owner = ownedFields(tenantId);
      const txDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : today();
      const docNo = `${plan.documentNo}-${no}`;
      let cashTxId: string | undefined, bankTxId: string | undefined;

      const writeAccountMove = (kind: 'CASH' | 'BANK') => {
        if (kind === 'CASH') {
          const cash = (draft.cashRegisters || []).find(c => c.id === cashRegisterId && isOwnedBy(c, tenantId));
          if (!cash || cash.active === false) throw new Error('Kasa bulunamadı.');
          if (!isCollection && draft.settings.allowNegativeCashBalance !== true && (cash.balance || 0) < amount) throw new Error(`Kasada yetersiz bakiye! Mevcut: ${cash.balance.toLocaleString('tr-TR')} ₺`);
          const id = `cx-inst-${Date.now()}-${no}`;
          draft.cashTransactions.push({
            id, ...owner, tenantId, cashRegisterId: cash.id, cashRegisterName: cash.name, documentNo: docNo,
            type: isCollection ? 'COLLECTION' : 'PAYMENT', direction: isCollection ? 'IN' : 'OUT', amount, date: txDate,
            customerId: plan.customerId, customerTitle: plan.customerTitle, category: `Taksit ${no}/${plan.installmentCount}`,
            description: description || `${plan.documentNo} ${no}. taksit ${isCollection ? 'tahsilatı' : 'ödemesi'}`,
            userId: user.id, createdAt: new Date().toISOString(),
          } as never);
          cash.balance = round2((cash.balance || 0) + (isCollection ? amount : -amount));
          return id;
        }
        const bank = (draft.bankAccounts || []).find(b => b.id === bankAccountId && isOwnedBy(b, tenantId));
        if (!bank || bank.active === false) throw new Error('Banka hesabı bulunamadı.');
        if (!isCollection && draft.settings.allowNegativeBankBalance !== true && (bank.balance || 0) < amount) throw new Error(`Bankada yetersiz bakiye! Mevcut: ${bank.balance.toLocaleString('tr-TR')} ₺`);
        const id = `bx-inst-${Date.now()}-${no}`;
        draft.bankTransactions.push({
          id, ...owner, tenantId, bankAccountId: bank.id, bankAccountName: bank.accountName || bank.bankName, documentNo: docNo,
          type: isCollection ? 'HAVALE_EFT_IN' : 'HAVALE_EFT_OUT', direction: isCollection ? 'IN' : 'OUT', amount, date: txDate,
          customerId: plan.customerId, customerTitle: plan.customerTitle,
          description: description || `${plan.documentNo} ${no}. taksit ${isCollection ? 'tahsilatı' : 'ödemesi'}`,
          userId: user.id, createdAt: new Date().toISOString(),
        } as never);
        bank.balance = round2((bank.balance || 0) + (isCollection ? amount : -amount));
        return id;
      };

      if (cashRegisterId) cashTxId = writeAccountMove('CASH'); else bankTxId = writeAccountMove('BANK');

      // Cari hareketi (taksitle ilişkin bir cari varsa)
      if (plan.customerId) {
        const cust = (draft.customers || []).find(c => c.id === plan.customerId && isOwnedBy(c, tenantId));
        if (cust) {
          const curTx: CurrentTransaction = {
            ...owner, tenantId, companyId: tenantId,
            id: `ctx-inst-${Date.now()}-${no}`, customerId: cust.id, customerCode: cust.code, customerTitle: cust.title,
            documentNo: docNo, documentType: isCollection ? 'COLLECTION' : 'PAYMENT', date: txDate,
            maturityDate: txDate, debit: isCollection ? 0 : amount, credit: isCollection ? amount : 0, balance: 0,
            description: `${plan.documentNo} ${no}. taksit ${isCollection ? 'tahsilatı' : 'ödemesi'}`,
            paymentMethod: cashRegisterId ? 'CASH' : 'BANK_TRANSFER', userId: user.id, createdAt: new Date().toISOString(),
          };
          draft.currentTransactions.push(curTx);
        }
      }

      check.installment.paidAmount = round2((check.installment.paidAmount || 0) + amount);
      check.installment.payments = [...(check.installment.payments || []), {
        id: `pay-${randomUUID()}`, date: txDate, amount, cashRegisterId: cashRegisterId || undefined, bankAccountId: bankAccountId || undefined,
        cashTxId, bankTxId, documentNo: docNo, userId: user.id, createdAt: new Date().toISOString(),
      }];
      plan.updatedAt = new Date().toISOString();
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'CREATE', module: 'CASH', documentNo: docNo, ipAddress: req.ip || '127.0.0.1',
        details: `${plan.documentNo} ${no}. taksit ${isCollection ? 'tahsilatı' : 'ödemesi'}: ${amount} ${plan.currency}` });
      return decorate(plan, today());
    });
    res.json({ success: true, plan: result });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});

/** DELETE /api/v1/installments/:id — planı iptal et (zaten ödeme yapılmışsa 409). */
v1InstallmentsRouter.delete('/:id', writePermission, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  try {
    const updated = await storage.runTransaction(draft => {
      const plan = ownedPlan(draft, paramId(req.params.id), tenantId);
      if (!plan) throw Object.assign(new Error('Taksit planı bulunamadı.'), { statusCode: 404 });
      if (plan.isCancelled) throw Object.assign(new Error('Plan zaten iptal edilmiş.'), { statusCode: 409 });
      const paid = (plan.installments || []).reduce((s, i) => s + (i.paidAmount || 0), 0);
      if (paid > 0) throw Object.assign(new Error('Ödemesi yapılmış plan iptal edilemez.'), { statusCode: 409 });
      plan.isCancelled = true;
      plan.cancelReason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 300) : undefined;
      plan.cancelledBy = user.id; plan.cancelledAt = today(); plan.updatedAt = new Date().toISOString();
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'CANCEL', module: 'CASH', documentNo: plan.documentNo, ipAddress: req.ip || '127.0.0.1', details: `${plan.documentNo} taksit planı iptal edildi.` });
      return decorate(plan, today());
    });
    res.json({ success: true, plan: updated });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});
