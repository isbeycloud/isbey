/**
 * TEKRARLAYAN KAYITLAR + VADE HATIRLATMA + PWA + HIZLI BELGE MODELLERİ (2026-12-31)
 * ============================================================================
 * Ölçülenler:
 *  1. Gider şablonu kasadan/bankadan DÜŞMEZ; vadesi gelince gerçek fiş üretilir,
 *     ikinci koşu mükerrer üretmez.
 *  2. Maaş şablonu aylık üretir, mükerrer üretmez; salary-schedule ucu çalışır.
 *  2b. EŞZAMANLILIK (2026-12-31 bağımsız kritik bulgu): otomatik görev ile
 *     "şimdi çalıştır" aynı anda koşarsa ikinci koşu kilitlenir; vadesi
 *     gelmemiş ay (ocak/şubat) hiçbir yoldan erkenden üretilmez.
 *  3. Vade hatırlatma tek belge için kuyruğa yazar, ikinci çağrı yazmaz;
 *     SMTP test kancası SENT döndürür.
 *  4. 12 aylık projeksiyon 12 kova üretir, son bakiye dönem sonu tahminiyle eşit.
 *  5. e-SMM gövdesi AppType 6 + doğru toplamlar; müstahsil/gider gövdesi satıcı
 *     örneği zarfını taşır (MUSTAHSILMAKBUZ / SATIS / IADE, gg.aa.yyyy).
 *  6. send-receipt ucu firma tokenıyla SendReceiptModel'e gider; entegratör
 *     reddi 502 olarak açıkça döner. Ağa ÇIKMAZ: axios taklidi.
 *  7. PWA dosyaları mevcut; service worker /api isteklerini cache'lemez.
 * İZOLASYON: yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/recurrenceDuePwaHizliDocumentsTest.ts.json
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import axios from 'axios';

const configuredPath = process.env.DATABASE_PATH || '';
if (process.env.NODE_ENV !== 'test' || path.basename(configuredPath) !== 'recurrenceDuePwaHizliDocumentsTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/recurrenceDuePwaHizliDocumentsTest.ts.json ile çalıştırılabilir.');
}
if (!process.env.ISBEY_DATA_DIR) {
  process.env.ISBEY_DATA_DIR = path.join(path.dirname(configuredPath), 'recurrence-data');
}
process.env.JWT_SECRET = process.env.JWT_SECRET || randomBytes(48).toString('hex');
process.env.HIZLI_BILISIM_ALLOW_PROD = 'false';
process.env.HIZLI_BILISIM_IS_TEST_MODE = 'true';

const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { runRecurrencesForTenant } = await import('../services/recurrenceService');
const { deriveJournal } = await import('../services/accountingLedger');
const { sendDueReminderForAlert, runDueRemindersAll, runDueRemindersForTenant } = await import('../services/dueReminderService');
const { __setTestSendMail } = await import('../services/mailService');
const { ForecastService } = await import('../services/ai/forecastService');
const { buildCreditNotePayload, buildReceiptPayload } = await import('../services/hizliDocumentModels');
const { setTenantTokenForTest, invalidateTenant } = await import('../services/hizliTenantCredentialRegistry');
const { istanbulToday } = await import('../services/debtTracking');
const expensesRouter = (await import('../routes/expenses')).default;
const { employeesRouter } = await import('../routes/employees');
const { dueAlertsRouter } = await import('../routes/dueAlerts');
const efaturaRouter = (await import('../routes/efatura')).default;

const TENANT = 'a';
const today = istanbulToday();

// ── Kurulum ────────────────────────────────────────────────────────────────
storage.update(state => {
  const template = state.tenants[0];
  state.tenants = [{ ...template, id: TENANT, status: 'ACTIVE', isArchived: false, title: 'Test Firma A.Ş.', taxNumber: '9998887776' }];
  state.users = [{ ...state.users[0], id: 'admin-test', role: 'SUPER_ADMIN', active: true, companyId: TENANT, email: 'admin@test.local' }];
  state.customers = [{
    id: 'customer-a', tenantId: TENANT, code: '120.00001', title: 'Müşteri A', type: 'CUSTOMER',
    email: 'musteri@ornek.com', taxNumber: '12345678901', balance: 0, totalDebit: 0, totalCredit: 0, active: true,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  } as any];
  state.cashRegisters = [{
    id: 'cash-1', tenantId: TENANT, name: 'Test Kasa', code: 'K1', isDefault: true,
    openingBalance: 10000, balance: 10000, currency: 'TRY', active: true, createdAt: '2026-01-01T00:00:00.000Z',
  } as any];
  state.bankAccounts = [{
    id: 'bank-1', tenantId: TENANT, bankName: 'Test Banka', accountName: 'TL Hesap', accountNo: '1', branchName: '',
    iban: '', currency: 'TRY', openingBalance: 50000, balance: 50000, isDefault: true, active: true, createdAt: '2026-01-01T00:00:00.000Z',
  } as any];
  state.expenseCategories = [{ id: 'cat-1', name: 'Kira', code: 'KIRA' } as any];
  state.expenses = [];
  state.cashTransactions = [];
  state.bankTransactions = [];
  state.employeeTransactions = [];
  state.employees = [{
    id: 'emp-1', tenantId: TENANT, code: 'PER-001', fullName: 'Test Personel', phone: '05000000000',
    department: 'Genel', title: 'Personel', salary: 3000, commissionRate: 0,
    totalSales: 0, totalCommission: 0, totalPaid: 0, balance: 0, active: true,
    salarySchedule: { enabled: true, payDay: 5, channel: 'CASH', nextPayDate: '2026-12-05' },
    createdAt: '2026-01-01T00:00:00.000Z',
  } as any];
  state.invoices = [{
    id: 'inv-1', invoiceNo: 'TSF2026000001', tenantId: TENANT, customerId: 'customer-a', customerTitle: 'Müşteri A',
    type: 'SALES', status: 'APPROVED', paymentStatus: 'UNPAID', grandTotal: 1000, paidAmount: 0,
    currency: 'TRY', maturityDate: today, date: today, items: [],
  } as any];
  state.checksNotes = [];
  state.emailOutbox = [];
  state.tenantEinvoiceSettings = [{
    id: 'eis-a', tenantId: TENANT, providerId: 'HIZLI_TEKNOLOJI', environment: 'TEST',
    senderIdentifier: '9998887776', status: 'ACTIVE', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  } as any];
  state.company = { ...state.company, title: 'Test Firma A.Ş.', taxNumber: '9998887776' } as any;
}, true);

const token = generateToken(storage.getState().users[0], TENANT);
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const app = express();
app.use(express.json());
app.use('/api/expenses', expensesRouter);
app.use('/api/employees', employeesRouter);
app.use('/api/due-alerts', dueAlertsRouter);
app.use('/api/efatura', efaturaRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

try {
  // 1) Gider şablonu: kayıt kasayı DÜŞÜRMEZ
  const templateRes = await fetch(`${base}/api/expenses`, {
    method: 'POST', headers,
    body: JSON.stringify({
      expenseCategoryId: 'cat-1', title: 'Ofis Kirası', amount: 1000, vatRate: 0,
      date: '2026-12-01', paymentMethod: 'CASH', cashRegisterId: 'cash-1',
      recurrence: { enabled: true, frequency: 'MONTHLY', dayOfMonth: 5 },
    }),
  });
  assert.equal(templateRes.status, 200);
  const templateBody: any = await templateRes.json();
  assert.equal(templateBody.expense.recurrence.dayOfMonth, 5);
  assert.equal(templateBody.expense.recurrence.nextDate, '2026-12-05');
  let db = storage.getState();
  assert.equal(db.cashRegisters.find(c => c.id === 'cash-1')!.balance, 10000, 'şablon kasadan düşmemeli');

  // Listede şablon ayrı görünür, özetlere girmez
  const listRes = await fetch(`${base}/api/expenses`, { headers });
  const listBody: any = await listRes.json();
  assert.equal(listBody.templates.length, 1);
  assert.equal(listBody.summary.count, 0);
  assert.equal(listBody.summary.totalAmount, 0);
  assert.ok(!deriveJournal(db, TENANT).entries.some(e => e.documentNo === templateBody.expense.documentNo),
    'Şablon vadesinden önce yevmiyeye girmemeli');

  // 2) Üretim: vade gününde fiş üretilir + maaş ödenir; ikinci koşu mükerrer üretmez
  const run1 = await runRecurrencesForTenant(TENANT, { id: 'test', name: 'Test' }, '2026-12-05');
  assert.equal(run1.expensesGenerated, 1, `gider üretilmeli: ${JSON.stringify(run1)}`);
  assert.equal(run1.salariesGenerated, 1, `maaş üretilmeli: ${JSON.stringify(run1)}`);
  db = storage.getState();
  assert.equal(db.cashRegisters.find(c => c.id === 'cash-1')!.balance, 10000 - 1000 - 3000);
  const generated = db.expenses.find(e => e.recurrenceSourceId === templateBody.expense.id);
  assert.ok(generated, 'üretilen gider fişi bulunmalı');
  assert.equal(generated!.recurrencePeriod, '2026-12');
  const journal = deriveJournal(db, TENANT).entries;
  assert.equal(journal.filter(e => e.documentNo === generated!.documentNo).length, 1);
  assert.ok(!journal.some(e => e.documentNo === templateBody.expense.documentNo));
  assert.equal(db.employeeTransactions.filter(t => t.description.includes('[TEKRAR:')).length, 1);
  const run2 = await runRecurrencesForTenant(TENANT, { id: 'test', name: 'Test' }, '2026-12-05');
  assert.equal(run2.expensesGenerated, 0);
  assert.equal(run2.salariesGenerated, 0);
  db = storage.getState();
  assert.equal(db.cashRegisters.find(c => c.id === 'cash-1')!.balance, 6000);

  // 2b) EŞZAMANLILIK + ERKEN ÜRETİM KORUMASI (bağımsız doğrulama bulgusu)
  // Kasaya 10.000 TL ekle ki ocak+şubat üretimleri bakiyeye takılmasın.
  storage.update(state => {
    const cash = state.cashRegisters.find(c => c.id === 'cash-1')!;
    cash.openingBalance = (cash.openingBalance || 0) + 10000;
    cash.balance += 10000;
  }, true);
  assert.equal(storage.getState().cashRegisters.find(c => c.id === 'cash-1')!.balance, 16000);

  // Erken koşu: ocak vadesi (2027-01-05) gelmeden üretim YOK.
  const early = await runRecurrencesForTenant(TENANT, { id: 'test', name: 'Test' }, '2027-01-04');
  assert.equal(early.expensesGenerated, 0, `erken gider üretilmemeli: ${JSON.stringify(early)}`);
  assert.equal(early.salariesGenerated, 0, `erken maaş üretilmemeli: ${JSON.stringify(early)}`);
  assert.equal(storage.getState().cashRegisters.find(c => c.id === 'cash-1')!.balance, 16000);

  // Eşzamanlı iki koşu (otomatik görev + şimdi çalıştır): biri kilitlenir,
  // ocak yalnızca BİR kez üretilir; bakiye 16.000 − 1.000 − 3.000 = 12.000.
  const firstRun = runRecurrencesForTenant(TENANT, { id: 'test', name: 'Test' }, '2027-01-05');
  const secondRun = runRecurrencesForTenant(TENANT, { id: 'test', name: 'Test' }, '2027-01-05');
  const [firstResult, secondResult] = await Promise.all([firstRun, secondRun]);
  assert.equal(firstResult.expensesGenerated, 1, `ilk koşu ocağı üretmeli: ${JSON.stringify(firstResult)}`);
  assert.equal(firstResult.salariesGenerated, 1);
  assert.equal(secondResult.locked, true, `ikinci eşzamanlı koşu kilitlenmeli: ${JSON.stringify(secondResult)}`);
  assert.equal(secondResult.expensesGenerated, 0);
  assert.equal(secondResult.salariesGenerated, 0);
  db = storage.getState();
  assert.equal(db.cashRegisters.find(c => c.id === 'cash-1')!.balance, 12000, 'ocak gider+maaş yalnızca bir kez düşmeli');
  const janExpense = db.expenses.filter(e => e.recurrenceSourceId === templateBody.expense.id && e.recurrencePeriod === '2027-01');
  assert.equal(janExpense.length, 1, 'ocak gideri tek olmalı');
  const janSalary = db.employeeTransactions.filter(t => t.description.includes('[TEKRAR:emp-1:2027-01]'));
  assert.equal(janSalary.length, 1, 'ocak maaşı tek olmalı');
  const janTemplate = db.expenses.find(e => e.id === templateBody.expense.id)!;
  assert.equal(janTemplate.recurrence?.nextDate, '2027-02-05', 'sonraki üretim şubatta olmalı (erken üretim yok)');
  const janEmployee = db.employees.find(e => e.id === 'emp-1')!;
  assert.equal(janEmployee.salarySchedule?.nextPayDate, '2027-02-05');

  // Sıralı tekrar koşusu da ocak üretmez; şubat gelmeden (2027-02-04) erken üretim yok.
  const againJan = await runRecurrencesForTenant(TENANT, { id: 'test', name: 'Test' }, '2027-01-05');
  assert.equal(againJan.expensesGenerated + againJan.salariesGenerated, 0);
  const earlyFeb = await runRecurrencesForTenant(TENANT, { id: 'test', name: 'Test' }, '2027-02-04');
  assert.equal(earlyFeb.expensesGenerated + earlyFeb.salariesGenerated, 0, 'şubat erkenden üretilmemeli');
  assert.equal(storage.getState().cashRegisters.find(c => c.id === 'cash-1')!.balance, 12000);

  // HTTP ucu: koşu sürerken "şimdi çalıştır" 409 RECURRENCE_LOCKED döner.
  // Yarışı deterministik yapmak için ilk transaction'a test-içi kısa gecikme verilir
  const originalTx = storage.runTransaction.bind(storage);
  let slowed = false;
  (storage as any).runTransaction = async (...args: any[]) => {
    if (!slowed) { slowed = true; await new Promise(resolve => setTimeout(resolve, 500)); }
    return (originalTx as any)(...args);
  };
  const febRun = runRecurrencesForTenant(TENANT, { id: 'test', name: 'Test' }, '2027-02-05');
  const lockedRes = await fetch(`${base}/api/expenses/run-recurrences`, { method: 'POST', headers });
  assert.equal(lockedRes.status, 409, 'eşzamanlı HTTP koşusu 409 dönmeli');
  const lockedBody: any = await lockedRes.json();
  assert.equal(lockedBody.code, 'RECURRENCE_LOCKED');
  const febResult = await febRun;
  (storage as any).runTransaction = originalTx;
  assert.equal(febResult.expensesGenerated, 1);
  assert.equal(febResult.salariesGenerated, 1);
  assert.equal(storage.getState().cashRegisters.find(c => c.id === 'cash-1')!.balance, 8000);

  // Maaş şablonu ucu
  const schedRes = await fetch(`${base}/api/employees/emp-1/salary-schedule`, {
    method: 'POST', headers, body: JSON.stringify({ salarySchedule: { enabled: true, payDay: 7, channel: 'BANK' } }),
  });
  assert.equal(schedRes.status, 200);
  const schedBody: any = await schedRes.json();
  assert.match(schedBody.employee.salarySchedule.nextPayDate, /^\d{4}-\d{2}-07$/);

  // 3) Vade hatırlatma: tek kayıt + mükerrer koruma
  const sentMails: any[] = [];
  __setTestSendMail(async m => { sentMails.push(m); return { success: true }; });
  delete process.env.DUE_REMINDER_TENANT_IDS;
  assert.deepEqual(await runDueRemindersAll(), []);
  process.env.DUE_REMINDER_TENANT_IDS = 'other-tenant';
  assert.deepEqual(await runDueRemindersAll(), []);
  const restricted = await runDueRemindersForTenant(TENANT, undefined, new Date(),
    { collection: false, payment: true, check: false, promissory: false });
  assert.equal(restricted.queued, 0);
  assert.equal(sentMails.length, 0);
  const alert = {
    id: 'inv-1', customerId: 'customer-a', kind: 'invoice' as const, direction: 'collection' as const,
    state: 'today' as const, documentNo: 'TSF2026000001', customerTitle: 'Müşteri A',
    dueDate: today, amount: 1000, currency: 'TRY',
  };
  const first = await sendDueReminderForAlert(TENANT, alert, { id: 'admin-test', name: 'Test' });
  assert.equal(first.queued, true);
  assert.equal(first.status, 'SENT');
  const second = await sendDueReminderForAlert(TENANT, alert, { id: 'admin-test', name: 'Test' });
  assert.equal(second.queued, false);
  assert.match(second.reason || '', /zaten/);
  process.env.DUE_REMINDER_TENANT_IDS = TENANT;
  const scheduled = await runDueRemindersAll();
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].alreadySent, 1, 'periyodik görev elle gönderilmiş vadeyi yinelememeli');
  delete process.env.DUE_REMINDER_TENANT_IDS;
  db = storage.getState();
  assert.equal((db.emailOutbox || []).filter(m => m.kind === 'DUE_REMINDER').length, 1);
  assert.equal(sentMails.length, 1);
  __setTestSendMail(null);

  // 4) 12 aylık projeksiyon
  const monthly = ForecastService.calculateCashFlowForecast(TENANT, '12_MONTHS');
  assert.equal(monthly.monthlyProjections?.length, 12);
  assert.equal(monthly.monthlyProjections![11].endingBalance, monthly.projectedEndingBalance);
  const ninety = ForecastService.calculateCashFlowForecast(TENANT, '90_DAYS');
  assert.equal(ninety.monthlyProjections, undefined);

  // 5) Belge modelleri
  const baseInput = {
    customer: { taxNumber: '12345678901', title: 'Müşteri A' }, description: 'Danışmanlık',
    quantity: 2, unitPrice: 100, vatRate: 20, withholdingRate: 20, date: '2026-12-05',
  };
  const [esmm] = buildReceiptPayload(baseInput as any, { senderIdentifier: '9998887776', localId: 'x' });
  assert.equal(esmm.AppType, 6);
  assert.equal(esmm.DestinationIdentifier, '12345678901');
  assert.equal(esmm.Smm.baslik.ToplamTutar, 200);
  assert.equal(esmm.Smm.baslik.OdenecekTutar, 232); // 200 + 40 KDV − 8 tevkifat
  assert.equal(esmm.Smm.baslik.DuzenlemeTarihi, '05.12.2026');
  assert.equal(esmm.Smm.vergiler.length, 2);
  const [mustahsil] = buildCreditNotePayload({ ...baseInput, documentKind: 'MUSTAHSIL', withholdingRate: 2 } as any, { senderIdentifier: '9998887776' });
  assert.equal(mustahsil.mustahsil.mustahsilBaslik.Mustahsil_Tipi, 'MUSTAHSILMAKBUZ');
  assert.equal(mustahsil.mustahsil.mustahsilBaslik.Senaryo, 'EARSIVBELGE');
  assert.equal(mustahsil.mustahsil.mustahsilBaslik.OdenecekTutar, 196); // 200 − %2 stopaj
  const [gider] = buildCreditNotePayload({ ...baseInput, documentKind: 'GIDER', expenseTypeCode: 'IADE', withholdingRate: 0 } as any, { senderIdentifier: '9998887776' });
  assert.equal(gider.mustahsil.mustahsilBaslik.Mustahsil_Tipi, 'IADE');
  assert.equal(gider.mustahsil.toplamVergiler.length, 0);

  // 6) Belge uçları: firma tokenı + entegratör kabulü/reddi
  const originalPost = axios.post;
  let answer: any = [{ IsSucceeded: true }];
  let sentUrl = '';
  let sentBody: any;
  let sentAuth = '';
  axios.post = (async (url: string, body: any, config: any) => {
    sentUrl = url; sentBody = body; sentAuth = config?.headers?.Authorization || '';
    return { data: answer };
  }) as typeof axios.post;
  try {
    setTenantTokenForTest(TENANT, true, 'test-token', undefined, '9998887776');
    const okRes = await fetch(`${base}/api/efatura/hizli/send-receipt`, {
      method: 'POST', headers,
      body: JSON.stringify({
        customer: { taxNumber: '12345678901', title: 'Müşteri A', email: 'musteri@ornek.com' },
        description: 'Danışmanlık', quantity: 1, unitPrice: 100, vatRate: 20, withholdingRate: 20, date: '2026-12-05',
      }),
    });
    assert.equal(okRes.status, 200, await okRes.clone().text());
    assert.match(sentUrl, /SendReceiptModel$/);
    assert.equal(sentAuth, 'Bearer test-token');
    assert.equal(sentBody[0].AppType, 6);
    assert.equal(sentBody[0].Smm.baslik.OdenecekTutar, 116); // 100 + 20 − 4

    answer = [{ IsSucceeded: false, Message: 'Belge reddedildi (test)' }];
    const badRes = await fetch(`${base}/api/efatura/hizli/send-credit-note`, {
      method: 'POST', headers,
      body: JSON.stringify({
        customer: { taxNumber: '12345678901', title: 'Üretici A' },
        description: 'Buğday alımı', quantity: 1, unitPrice: 200, vatRate: 20, withholdingRate: 2,
        date: '2026-12-05', documentKind: 'MUSTAHSIL',
      }),
    });
    assert.equal(badRes.status, 502);
    assert.match(sentUrl, /SendCreditNoteModel$/);
    assert.equal(sentBody[0].mustahsil.mustahsilBaslik.Mustahsil_Tipi, 'MUSTAHSILMAKBUZ');

    const invalidRes = await fetch(`${base}/api/efatura/hizli/send-receipt`, {
      method: 'POST', headers, body: JSON.stringify({ customer: { taxNumber: '123', title: 'X' }, description: 'Y', quantity: 1, unitPrice: 10, date: '2026-12-05' }),
    });
    assert.equal(invalidRes.status, 400);

    const unauthRes = await fetch(`${base}/api/efatura/hizli/send-receipt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(unauthRes.status, 401);
  } finally {
    axios.post = originalPost;
    invalidateTenant(TENANT);
  }

  // 7) PWA dosyaları
  const root = path.resolve(process.cwd());
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public', 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.name, 'İŞBEY CLOUD');
  assert.ok(manifest.icons.some((i: any) => i.sizes === '512x512'));
  for (const icon of ['pwa-192.png', 'pwa-512.png', 'pwa-180.png', 'pwa-maskable-512.png']) {
    assert.ok(fs.existsSync(path.join(root, 'public', 'brand', icon)), `${icon} olmalı`);
  }
  const sw = fs.readFileSync(path.join(root, 'public', 'sw.js'), 'utf8');
  assert.match(sw, /startsWith\('\/api\/'\)/, 'service worker /api isteklerini cachelememeli');

  // Martta her iki ödeme kanalı da yetersiz. Vade ve hareketler değişmemeli.
  storage.update(state => {
    // Genel ayar açık olsa bile firma kendi negatif bakiye kuralını kullanır.
    state.settings.allowNegativeCashBalance = true;
    state.settings.allowNegativeBankBalance = true;
    state.tenantConfigurations![TENANT].settings.allowNegativeCashBalance = false;
    state.tenantConfigurations![TENANT].settings.allowNegativeBankBalance = false;
    state.cashRegisters.find(c => c.id === 'cash-1')!.balance = 500;
    state.bankAccounts.find(b => b.id === 'bank-1')!.balance = 500;
    state.employees.find(e => e.id === 'emp-1')!.salarySchedule!.enabled = false;
    const tpl = state.expenses.find(e => e.id === templateBody.expense.id)!;
    state.expenses.push({ ...tpl, id: 'tpl-bank', documentNo: 'TPL-BANK', paymentMethod: 'BANK',
      cashRegisterId: undefined, bankAccountId: 'bank-1', recurrence: { ...tpl.recurrence! } });
  }, true);
  const before = storage.getState();
  const blocked = await runRecurrencesForTenant(TENANT, undefined, '2027-03-05');
  assert.equal(blocked.expensesGenerated, 0);
  assert.equal(blocked.skipped, 2);
  const after = storage.getState();
  assert.equal(after.cashTransactions.length, before.cashTransactions.length);
  assert.equal(after.bankTransactions.length, before.bankTransactions.length);
  assert.equal(after.cashRegisters.find(c => c.id === 'cash-1')!.balance, 500);
  assert.equal(after.bankAccounts.find(b => b.id === 'bank-1')!.balance, 500);
  for (const id of [templateBody.expense.id, 'tpl-bank']) {
    assert.equal(after.expenses.find(e => e.id === id)!.recurrence!.nextDate, '2027-03-05');
  }
  console.log('Tekrarlayan kayıtlar + vade hatırlatma + PWA + Hızlı belge modelleri/uçları PASS.');
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
