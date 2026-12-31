import { randomUUID } from 'node:crypto';
import { storage } from '../db/storage';
import { tenantContext } from '../db/tenantConfiguration';
import type { Expense } from '../db/schema';
import { isOwnedBy, ownedFields } from '../security/tenantOwnership';
import { assertPeriodOpen, PeriodLockError } from './periodLock';
import { assertDocumentApproved, ApprovalFlowError } from './approvalFlow';

/**
 * TEKRARLAYAN GİDER + MAAŞ ÜRETİMİ (2026-12-31)
 * ============================================================================
 * Gider şablonu: Expense satırı + `recurrence` alanı (şablon satırı bakiyeye
 * GİRMEZ, kasadan düşmez). Üretim, şablonun `nextDate` günü geldiğinde AYNI
 * gider hattını (dönem kilidi + onay kapısı + bakiye hareketleri) koşar.
 * Maaş şablonu: Employee.salarySchedule; üretim mevcut /pay hattının aynısını
 * yapar (kasa/banka düşümü, çalışan bakiyesi).
 *
 * DÜRÜSTLÜK KURALLARI
 * - Dönem kilitli / onay gerekli / hesap yok / yetersiz bakiye ise üretim
 *   ATLANIR ve sonraki tarihe İLERLETİLMEZ (atlanmaz, sessizce kaybolmaz) —
 *   sorun rapora yazılır, kayıt ertesi koşuda tekrar denenir.
 * - Mükerrer üretim engellenir: üretilen giderde recurrenceSourceId+period,
 *   maaş işleminde açıklama işareti [TEKRAR:calisanId:YYYY-MM].
 * - Şablon yoksa (eski kayıtlar) bu servis hiçbir şey üretmez.
 */

export interface RecurrenceRunResult {
  ok: boolean;
  tenantId?: string;
  /** Aynı firma için başka koşu sürerken dönen zorunlu kilit sonucu. */
  locked?: boolean;
  reason?: string;
  expensesGenerated: number;
  salariesGenerated: number;
  skipped: number;
  details: string[];
}

/**
 * 2026-12-31 (bağımsız doğrulama — kritik mali düzeltme): Firma bazlı çalışma
 * kilidi. Periyodik görev ile "Şimdi çalıştır" aynı anda koşarsa ikinci koşu
 * aynı ayı yeniden üretir ve bakiyeyi iki kez düşürürdü. Artık aynı firmada
 * ikinci eşzamanlı koşu kilitlenir; firmalar birbirini etkilemez.
 * Ayrıca her üretim, şablon tarihini transaction İÇİNDE yeniden doğrular:
 * vadesi gelmemiş ay (örn. ocak) hiçbir koşu yolundan üretilemez.
 */
const runningTenants = new Set<string>();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDateStr = (v: unknown): v is string =>
  typeof v === 'string' && DATE_RE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

export function todayStr(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Ayın `day` günü (1-28) için o aydaki ilk üretim tarihi; bugün geçtiyse gelecek ay. */
export function firstMonthlyDate(dayOfMonth: number, from = todayStr()): string {
  const [y, m] = from.split('-').map(Number);
  const day = Math.min(28, Math.max(1, Math.floor(dayOfMonth) || 1));
  const thisMonth = `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (from <= thisMonth) return thisMonth;
  const next = new Date(Date.UTC(y, m, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Bir sonraki aylık tarih: mevcut tarihten bir ay sonra, şablon günüyle. */
export function nextMonthlyDate(current: string, dayOfMonth: number): string {
  const [y, m] = current.split('-').map(Number);
  const day = Math.min(28, Math.max(1, Math.floor(dayOfMonth) || 1));
  const next = new Date(Date.UTC(y, m, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function validateRecurrenceInput(body: any):
  { ok: boolean; message?: string; normalized?: { enabled: boolean; dayOfMonth: number } } {
  const r = body?.recurrence;
  if (r === undefined || r === null || r === false) return { ok: true };
  if (typeof r !== 'object') return { ok: false, message: 'Tekrarlama bilgisi geçersiz.' };
  const day = Number(r.dayOfMonth);
  if (!Number.isInteger(day) || day < 1 || day > 28) {
    return { ok: false, message: 'Tekrarlama günü ayın 1-28 arası bir gün olmalıdır.' };
  }
  if (r.frequency !== undefined && r.frequency !== 'MONTHLY') {
    return { ok: false, message: 'Yalnız aylık tekrarlama desteklenir.' };
  }
  return { ok: true, normalized: { enabled: r.enabled !== false, dayOfMonth: day } };
}

export function validateSalaryScheduleInput(body: any):
  { ok: boolean; message?: string; normalized?: { enabled: boolean; payDay: number; channel: 'CASH' | 'BANK' } } {
  const s = body?.salarySchedule;
  if (!s || typeof s !== 'object') return { ok: false, message: 'Maaş şablonu bilgisi geçersiz.' };
  const payDay = Number(s.payDay);
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 28) {
    return { ok: false, message: 'Maaş günü ayın 1-28 arası olmalıdır.' };
  }
  if (s.channel !== 'CASH' && s.channel !== 'BANK') {
    return { ok: false, message: 'Ödeme kanalı Kasa veya Banka olmalıdır.' };
  }
  return { ok: true, normalized: { enabled: s.enabled !== false, payDay, channel: s.channel } };
}

/** Tek şablondan bir gider fişi üretmeyi dener. Başarılıysa üretilen fiş döner. */
async function generateExpenseFromTemplate(templateId: string, tenantId: string, today = todayStr()): Promise<{ generated: boolean; reason?: string }> {
  let outcome: { generated: boolean; reason?: string } = { generated: false, reason: 'Şablon bulunamadı.' };
  await storage.runTransaction(async draft => {
    const tpl = (draft.expenses || []).find(e => e.id === templateId && isOwnedBy(e, tenantId) && !e.deletedAt);
    if (!tpl?.recurrence?.enabled) { outcome = { generated: false, reason: 'Şablon kapalı veya bulunamadı.' }; return; }
    // VADE DOĞRULAMASI (transaction içi): vadesi gelmemiş ay ASLA üretilmez.
    if (!isDateStr(tpl.recurrence.nextDate) || tpl.recurrence.nextDate > today) {
      outcome = { generated: false, reason: `${tpl.title}: ${tpl.recurrence.nextDate} henüz gelmedi; üretim yapılmadı.` };
      return;
    }
    const period = tpl.recurrence.nextDate.slice(0, 7);
    const already = (draft.expenses || []).some(e =>
      e.recurrenceSourceId === tpl.id && e.recurrencePeriod === period && !e.deletedAt && !e.recurrence);
    if (already) {
      tpl.recurrence = { ...tpl.recurrence, nextDate: nextMonthlyDate(tpl.recurrence.nextDate, tpl.recurrence.dayOfMonth) };
      outcome = { generated: false, reason: `Şablon zaten ${period} için üretilmiş; tarih ilerletildi.` };
      return;
    }
    // Dönem kilidi + onay kapısı — gider hattındaki kurallar AYNEN.
    assertPeriodOpen(draft, tenantId, tpl.recurrence.nextDate);
    const vatAmt = Math.round(tpl.amount * (tpl.vatRate / 100) * 100) / 100;
    const totalAmt = Math.round((tpl.amount + vatAmt) * 100) / 100;
    const documentNo = storage.nextSequenceInTransaction(draft, 'EXPENSE');
    assertDocumentApproved(draft, tenantId, 'EXPENSE', totalAmt, { entityId: undefined, documentNo });

    let cashName = '';
    let bankName = '';
    if (tpl.paymentMethod === 'CASH') {
      const cash = (draft.cashRegisters || []).find(c => c.id === tpl.cashRegisterId && isOwnedBy(c, tenantId) && c.active !== false && !('deletedAt' in c && (c as any).deletedAt));
      if (!cash) throw new Error(`Şablonun kasası bulunamadı (${tpl.title}).`);
      if (!Number.isFinite(cash.balance - totalAmt)) throw new Error('Kasa bakiyesi geçersiz.');
      if (draft.settings.allowNegativeCashBalance !== true && cash.balance < totalAmt) throw new Error('Kasada yetersiz bakiye.');
      cash.balance -= totalAmt;
      cashName = cash.name;
      draft.cashTransactions.push({
        id: `ctx-rec-${randomUUID()}`,
        cashRegisterId: cash.id, cashRegisterName: cash.name, documentNo,
        type: 'EXPENSE', direction: 'OUT', amount: totalAmt,
        date: tpl.recurrence.nextDate, category: tpl.expenseCategoryName,
        description: `Gider: ${tpl.title} (${documentNo})`,
        ...ownedFields(tenantId), userId: 'sistem-tekrarlayan', createdAt: new Date().toISOString(),
      });
    } else if (tpl.paymentMethod === 'BANK') {
      const bank = (draft.bankAccounts || []).find(b => b.id === tpl.bankAccountId && isOwnedBy(b, tenantId) && b.active !== false);
      if (!bank) throw new Error(`Şablonun banka hesabı bulunamadı (${tpl.title}).`);
      if (!Number.isFinite(bank.balance - totalAmt)) throw new Error('Banka bakiyesi geçersiz.');
      if (draft.settings.allowNegativeBankBalance !== true && bank.balance < totalAmt) throw new Error('Bankada yetersiz bakiye.');
      bank.balance -= totalAmt;
      bankName = `${bank.bankName} - ${bank.accountName}`;
      draft.bankTransactions.push({
        id: `btx-rec-${randomUUID()}`,
        bankAccountId: bank.id, bankAccountName: bank.accountName, documentNo,
        type: 'EXPENSE', direction: 'OUT', amount: totalAmt,
        date: tpl.recurrence.nextDate,
        description: `Gider: ${tpl.title} (${documentNo})`,
        ...ownedFields(tenantId), userId: 'sistem-tekrarlayan', createdAt: new Date().toISOString(),
      });
    }

    const generated: Expense = {
      id: `exp-${randomUUID()}`,
      documentNo,
      expenseCategoryId: tpl.expenseCategoryId,
      expenseCategoryName: tpl.expenseCategoryName,
      categoryName: tpl.categoryName,
      costCenterId: tpl.costCenterId, costCenterName: tpl.costCenterName,
      employeeId: tpl.employeeId, employeeName: tpl.employeeName,
      title: tpl.title,
      amount: tpl.amount, vatRate: tpl.vatRate, vatAmount: vatAmt, totalAmount: totalAmt,
      date: tpl.recurrence.nextDate,
      paymentMethod: tpl.paymentMethod,
      cashRegisterId: tpl.cashRegisterId, cashRegisterName: cashName || tpl.cashRegisterName,
      bankAccountId: tpl.bankAccountId, bankAccountName: bankName || tpl.bankAccountName,
      supplierId: tpl.supplierId, supplierTitle: tpl.supplierTitle,
      receiptNo: tpl.receiptNo, notes: tpl.notes,
      recurrenceSourceId: tpl.id, recurrencePeriod: period,
      ...ownedFields(tenantId),
      userId: 'sistem-tekrarlayan',
      createdAt: new Date().toISOString(),
    };
    if (!draft.expenses) draft.expenses = [];
    draft.expenses.unshift(generated);
    tpl.recurrence = {
      ...tpl.recurrence,
      nextDate: nextMonthlyDate(tpl.recurrence.nextDate, tpl.recurrence.dayOfMonth),
      lastGeneratedAt: new Date().toISOString(),
      lastGeneratedPeriod: period,
    };
    outcome = { generated: true };
  });
  return outcome;
}

async function generateSalaryForEmployee(employeeId: string, tenantId: string, today = todayStr()): Promise<{ generated: boolean; reason?: string }> {
  let outcome: { generated: boolean; reason?: string } = { generated: false, reason: 'Personel bulunamadı.' };
  await storage.runTransaction(async draft => {
    const emp = draft.employees.find(e => e.id === employeeId && isOwnedBy(e, tenantId));
    if (!emp?.salarySchedule?.enabled || emp.active === false) { outcome = { generated: false, reason: 'Maaş şablonu kapalı veya personel pasif.' }; return; }
    if (!(emp.salary > 0)) { outcome = { generated: false, reason: 'Personel maaşı tanımlı değil.' }; return; }
    // VADE DOĞRULAMASI (transaction içi): vadesi gelmemiş maaş ASLA ödenmez.
    if (!isDateStr(emp.salarySchedule.nextPayDate) || emp.salarySchedule.nextPayDate > today) {
      outcome = { generated: false, reason: `${emp.fullName}: ${emp.salarySchedule.nextPayDate} henüz gelmedi; ödeme yapılmadı.` };
      return;
    }
    const date = emp.salarySchedule.nextPayDate;
    const period = date.slice(0, 7);
    const key = `${emp.id}:${period}`;
    if (emp.salarySchedule.lastGeneratedKey === key) {
      emp.salarySchedule = { ...emp.salarySchedule, nextPayDate: nextMonthlyDate(date, emp.salarySchedule.payDay) };
      outcome = { generated: false, reason: `${emp.fullName}: ${period} maaşı zaten üretilmiş; tarih ilerletildi.` };
      return;
    }
    assertPeriodOpen(draft, tenantId, date);
    const amt = emp.salary;
    const docNo = `PER-OTO-${period.replace('-', '')}-${emp.code || emp.id.slice(-4)}`;
    if (draft.employeeTransactions.some(t => t.employeeId === emp.id && t.description.includes(`[TEKRAR:${key}]`))) {
      emp.salarySchedule = { ...emp.salarySchedule, nextPayDate: nextMonthlyDate(date, emp.salarySchedule.payDay), lastGeneratedKey: key };
      outcome = { generated: false, reason: `${emp.fullName}: ${period} maaşı zaten var; tarih ilerletildi.` };
      return;
    }
    if (emp.salarySchedule.channel === 'CASH') {
      const cash = (draft.cashRegisters || [])
        .filter(c => isOwnedBy(c, tenantId) && c.active !== false && (c.currency || 'TRY') === 'TRY')
        .sort((a, b) => Number(b.isDefault === true) - Number(a.isDefault === true))[0];
      if (!cash) throw new Error(`${emp.fullName} için uygun kasa bulunamadı.`);
      if (draft.settings.allowNegativeCashBalance !== true && cash.balance < amt) {
        throw new Error(`Kasada yetersiz bakiye (${emp.fullName}): ${cash.balance.toLocaleString('tr-TR')} ₺`);
      }
      cash.balance -= amt;
      draft.cashTransactions.push({
        id: `cx-rec-${randomUUID()}`, ...ownedFields(tenantId),
        cashRegisterId: cash.id, cashRegisterName: cash.name, documentNo: docNo,
        type: 'EXPENSE', direction: 'OUT', amount: amt, date,
        category: 'Personel Ödemesi',
        description: `${emp.fullName} - Maaş Ödemesi [TEKRAR:${key}]`,
        userId: 'sistem-tekrarlayan', createdAt: new Date().toISOString(),
      });
    } else {
      const bank = (draft.bankAccounts || [])
        .filter(b => isOwnedBy(b, tenantId) && b.active !== false && (b.currency || 'TRY') === 'TRY')
        .sort((a, b) => Number(b.isDefault === true) - Number(a.isDefault === true))[0];
      if (!bank) throw new Error(`${emp.fullName} için uygun banka hesabı bulunamadı.`);
      if (draft.settings.allowNegativeBankBalance !== true && bank.balance < amt) {
        throw new Error(`Bankada yetersiz bakiye (${emp.fullName}): ${bank.balance.toLocaleString('tr-TR')} ₺`);
      }
      bank.balance -= amt;
      draft.bankTransactions.push({
        id: `bx-rec-${randomUUID()}`, ...ownedFields(tenantId),
        bankAccountId: bank.id, bankAccountName: bank.accountName, documentNo: docNo,
        type: 'HAVALE_EFT_OUT', direction: 'OUT', amount: amt, date,
        description: `${emp.fullName} - Maaş Transferi [TEKRAR:${key}]`,
        userId: 'sistem-tekrarlayan', createdAt: new Date().toISOString(),
      });
    }
    emp.totalPaid += amt;
    emp.balance = Math.max(0, emp.balance - amt);
    draft.employeeTransactions.push({
      id: `etx-rec-${randomUUID()}`,
      employeeId: emp.id, employeeName: emp.fullName, documentNo: docNo,
      type: 'SALARY', amount: amt, date,
      description: `Aylık maaş (otomatik) [TEKRAR:${key}]`,
      userId: 'sistem-tekrarlayan', createdAt: new Date().toISOString(),
    });
    emp.salarySchedule = {
      ...emp.salarySchedule,
      nextPayDate: nextMonthlyDate(date, emp.salarySchedule.payDay),
      lastGeneratedAt: new Date().toISOString(),
      lastGeneratedKey: key,
    };
    outcome = { generated: true };
  });
  return outcome;
}

/** Bir firma için vadesi gelmiş tekrarlayan gider + maaşları üretir. */
async function runRecurrencesForTenantUnlocked(tenantId: string, actor = { id: 'sistem-tekrarlayan', name: 'Tekrarlayan Kayıtlar' }, today = todayStr()): Promise<RecurrenceRunResult> {
  const result: RecurrenceRunResult = { ok: true, tenantId, expensesGenerated: 0, salariesGenerated: 0, skipped: 0, details: [] };
  const db = storage.getState();
  const templates = (db.expenses || []).filter(e =>
    isOwnedBy(e, tenantId) && !e.deletedAt && e.recurrence?.enabled && isDateStr(e.recurrence.nextDate) && e.recurrence.nextDate <= today);
  for (const tpl of templates) {
    // Gecikmiş şablonlarda birden çok ay birikmiş olabilir: en fazla 12 ay üret.
    for (let i = 0; i < 12; i++) {
      let out: { generated: boolean; reason?: string };
      try {
        out = await generateExpenseFromTemplate(tpl.id, tenantId, today);
      } catch (error) {
        const msg = error instanceof PeriodLockError || error instanceof ApprovalFlowError || error instanceof Error
          ? error.message : 'Üretim hatası.';
        result.skipped++;
        result.details.push(`${tpl.title}: ${msg} (tarih ilerletilmedi)`);
        break;
      }
      if (out.generated) {
        result.expensesGenerated++;
        // Gelecek aya geçildiyse döngüyü durdur (yalnız vadesi gelmiş aylar üretilir).
        const current = (storage.getState().expenses || []).find(e => e.id === tpl.id);
        if (!current?.recurrence?.enabled || !isDateStr(current.recurrence.nextDate) || current.recurrence.nextDate > today) break;
      }
      else { if (out.reason) result.details.push(`${tpl.title}: ${out.reason}`); break; }
    }
  }
  const employees = (db.employees || []).filter(e =>
    isOwnedBy(e, tenantId) && e.active !== false && e.salarySchedule?.enabled && isDateStr(e.salarySchedule.nextPayDate) && e.salarySchedule.nextPayDate <= today);
  for (const emp of employees) {
    for (let i = 0; i < 12; i++) {
      let out: { generated: boolean; reason?: string };
      try {
        out = await generateSalaryForEmployee(emp.id, tenantId, today);
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Maaş üretim hatası.';
        result.skipped++;
        result.details.push(`${emp.fullName}: ${msg} (tarih ilerletilmedi)`);
        break;
      }
      if (out.generated) {
        result.salariesGenerated++;
        const current = (storage.getState().employees || []).find(e => e.id === emp.id);
        if (!current?.salarySchedule?.enabled || !isDateStr(current.salarySchedule.nextPayDate) || current.salarySchedule.nextPayDate > today) break;
      }
      else { if (out.reason) result.details.push(`${emp.fullName}: ${out.reason}`); break; }
    }
  }
  if (result.expensesGenerated || result.salariesGenerated || result.skipped) {
    const summary = `Tekrarlayan kayıtlar: ${result.expensesGenerated} gider, ${result.salariesGenerated} maaş üretildi`
      + (result.skipped ? `, ${result.skipped} kayıt bekliyor` : '') + '.';
    try {
      storage.update(draft => {
        if (!draft.notifications) draft.notifications = [];
        draft.notifications.unshift({
          id: `notif-rec-${Date.now()}`,
          tenantId, type: 'SYSTEM_INFO',
          severity: result.skipped ? 'WARNING' : 'SUCCESS',
          title: 'Tekrarlayan kayıtlar işlendi',
          message: summary + (result.details.length ? ` ${result.details.slice(0, 3).join(' · ')}` : ''),
          isRead: false, createdAt: new Date().toISOString(),
        });
      });
    } catch { /* bildirim yazılamazsa üretim sonucu yine de raporlanır */ }
    storage.addAuditLog({
      userId: actor.id, username: actor.name, companyId: tenantId,
      action: 'UPDATE', module: 'RECURRENCE',
      details: summary + (result.details.length ? ` ${result.details.join(' · ')}` : ''),
      ipAddress: '127.0.0.1',
    });
  }
  return result;
}

/** Firma bazlı kilitli giriş noktası (eşzamanlı koşu koruması). */
export async function runRecurrencesForTenant(tenantId: string, actor = { id: 'sistem-tekrarlayan', name: 'Tekrarlayan Kayıtlar' }, today = todayStr()): Promise<RecurrenceRunResult> {
  if (runningTenants.has(tenantId)) {
    return {
      ok: false, tenantId, locked: true,
      reason: 'Tekrarlayan kayıtlar bu firma için zaten çalışıyor; eşzamanlı ikinci koşu engellendi.',
      expensesGenerated: 0, salariesGenerated: 0, skipped: 0, details: [],
    };
  }
  runningTenants.add(tenantId);
  try {
    // Zamanlanmış görev de HTTP isteğiyle aynı firma ayarlarını ve belge sırasını kullanır.
    return await tenantContext.run(tenantId, () => runRecurrencesForTenantUnlocked(tenantId, actor, today));
  } finally {
    runningTenants.delete(tenantId);
  }
}

/** Tüm firmalar için koşar (periyodik görev). */
export async function runRecurrencesAll(): Promise<RecurrenceRunResult[]> {
  const tenantIds = [...new Set([
    ...(storage.getState().expenses || []).filter(e => e.recurrence?.enabled).map(e => e.tenantId || ''),
    ...(storage.getState().employees || []).filter(e => e.salarySchedule?.enabled).map(e => e.tenantId || ''),
  ].filter(Boolean))];
  const results: RecurrenceRunResult[] = [];
  for (const tenantId of tenantIds) {
    try { results.push(await runRecurrencesForTenant(tenantId)); }
    catch (error) {
      console.warn(`[RECURRENCE] ${tenantId} koşusu hata verdi:`, error instanceof Error ? error.message : error);
    }
  }
  return results;
}

export function startRecurrenceWorker(): void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    runRecurrencesAll()
      .catch(error => console.warn('[RECURRENCE] Periyodik koşu hatası:', error instanceof Error ? error.message : error))
      .finally(() => { running = false; });
  };
  const t1 = setTimeout(tick, 30000);
  const t2 = setInterval(tick, 6 * 60 * 60 * 1000);
  t1.unref(); t2.unref();
}
