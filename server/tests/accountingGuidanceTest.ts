/**
 * MİZAN & E-DEFTER YOL GÖSTERİCİSİ (2027-01-01)
 * ============================================================================
 * Ölçülenler:
 *  1. Servis: boş defterde mizan/bilanço denk (ok), e-defter HAZIR DEĞİL
 *     (dönem fişi yok); 9 kontrolün tamamı üretilir; motor 'rule-based'.
 *  1b. Ek senaryolar: geçersiz snapshot hash'i hazır sayılmaz, kapanmış dönem atlananı sayılır,
 *     berat ERROR genel durumu bastırır, tarama hatası temiz sayılmaz.
 *  2. Dönem kilidi + DRAFT e-defter kaydı doğru durumlarla yansır.
 *  3. Firma B (VKN boş): firma-bilgileri ERROR + blockers içinde.
 *  4. HTTP: tokensiz 401; geçersiz dönem 400 INVALID_PERIOD; tenant yalnız token'dan.
 *  5. Tenant izolasyonu: A'nın DRAFT kaydı B'nin rehberine sızmaz.
 * Ağa ÇIKMAZ: yalnız 127.0.0.1. İZOLASYON: NODE_ENV=test + DATABASE_PATH=<tmp>/accountingGuidanceTest.ts.json
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';

const configuredPath = process.env.DATABASE_PATH || '';
if (process.env.NODE_ENV !== 'test' || path.basename(configuredPath) !== 'accountingGuidanceTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/accountingGuidanceTest.ts.json ile çalıştırılabilir.');
}
if (!process.env.ISBEY_DATA_DIR) {
  process.env.ISBEY_DATA_DIR = path.join(path.dirname(configuredPath), 'guidance-data');
}
process.env.JWT_SECRET = process.env.JWT_SECRET || randomBytes(48).toString('hex');
process.env.HIZLI_BILISIM_ALLOW_PROD = 'false';
process.env.HIZLI_BILISIM_IS_TEST_MODE = 'true';

const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { v1AccountingRouter } = await import('../routes/v1/accounting');
const { buildAccountingGuidance } = await import('../services/accountingGuidance');
const { AnomalyService } = await import('../services/ai/anomalyService');
const { hashSnapshotContent } = await import('../services/journalSnapshot');

storage.update((state: any) => {
  const template = state.tenants[0];
  const sub = { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' };
  state.tenants = [
    { ...template, id: 'a', status: 'ACTIVE', isArchived: false, title: 'Firma A', taxNumber: '1111111111', selectedServicePlanIds: undefined, erpSubscription: sub },
    { ...template, id: 'b', status: 'ACTIVE', isArchived: false, title: 'Firma B', taxNumber: '', selectedServicePlanIds: undefined, erpSubscription: sub },
  ];
  state.users = [
    { id: 'u-a', username: 'ua', fullName: 'A Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: 'a', allowedCompanyIds: ['a'], passwordHash: 'x', createdAt: new Date().toISOString() },
    { id: 'u-b', username: 'ub', fullName: 'B Admin', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: 'b', allowedCompanyIds: ['b'], passwordHash: 'x', createdAt: new Date().toISOString() },
  ];
  state.invoices = [];
  state.expenses = [];
  state.customers = [];
  state.currentTransactions = [];
  state.cashTransactions = [];
  state.bankTransactions = [];
  state.employeeTransactions = [];
  state.checksNotes = [];
  state.accountingAccounts = [];
  state.accountingJournalSnapshots = [];
  state.accountingPeriodLocks = [
    { id: 'lock-a', tenantId: 'a', period: '2026-12', note: 'test kilidi', lockedBy: 'u-a', lockedAt: '2026-12-31T00:00:00.000Z', createdAt: '2026-12-31T00:00:00.000Z' },
  ];
  state.defterRecords = [
    {
      id: 'defter-a', customerId: 'a', customerTitle: 'Firma A', taxNumber: '1111111111',
      year: 2026, month: 12, yevmiyeStartNo: 1, yevmiyeEndNo: 1, yevmiyeLineCount: 2,
      yevmiyeTotalDebit: 0, yevmiyeTotalCredit: 0, status: 'DRAFT',
      yevmiyeBeratStatus: '', kebirBeratStatus: '',
      createdAt: '2026-12-31T00:00:00.000Z', updatedAt: '2026-12-31T00:00:00.000Z',
    },
  ];
}, true);

const checkById = (g: ReturnType<typeof buildAccountingGuidance>, id: string) => g.checks.find((c) => c.id === id);

// ── 1-3. Servis birim denetimi ───────────────────────────────────────────────
const gA = buildAccountingGuidance('a', '2026-12');
assert.equal(gA.period, '2026-12');
assert.equal(gA.engine, 'rule-based');
assert.equal(gA.checks.length, 9, `9 kontrol bekleniyor, gelen: ${gA.checks.map((c) => c.id).join(',')}`);
for (const id of ['donem-goruntusu-butunlugu', 'mizan-dengesi', 'bilanco-denkligi', 'yevmiye-kayitlari', 'donem-kilidi', 'edefter-hazirlik', 'firma-bilgileri', 'anomali-taramasi', 'yansitilamayan-kayitlar']) {
  assert.ok(checkById(gA, id), `kontrol eksik: ${id}`);
}
assert.equal(checkById(gA, 'mizan-dengesi')?.status, 'ok');       // boş defter denk
assert.equal(checkById(gA, 'bilanco-denkligi')?.status, 'ok');
assert.equal(checkById(gA, 'yevmiye-kayitlari')?.status, 'warning'); // fiş yok
assert.equal(checkById(gA, 'donem-kilidi')?.status, 'ok');           // kilit ekili
assert.equal(checkById(gA, 'edefter-hazirlik')?.status, 'info');     // DRAFT kayıt
assert.equal(checkById(gA, 'firma-bilgileri')?.status, 'ok');
assert.equal(gA.mizanReady, true);
assert.equal(gA.eDefterReady, false, 'dönem fişi olmadan e-defter hazır sayılmamalı');
assert.ok(gA.score >= 0 && gA.score <= 100);
assert.ok(gA.summary.length > 20);
assert.equal(gA.metrics.entryCountInPeriod, 0);

const gB = buildAccountingGuidance('b', '2026-12');
assert.equal(checkById(gB, 'firma-bilgileri')?.status, 'error', 'VKN boş firma engel olmalı');
assert.ok(gB.blockers.includes('firma-bilgileri'));
assert.equal(checkById(gB, 'edefter-hazirlik')?.status, 'warning', 'A\'nın DRAFT kaydı B\'ye sızmamalı');
assert.equal(checkById(gB, 'donem-kilidi')?.status, 'warning', 'A\'nın kilidi B\'ye sızmamalı');
assert.equal(gB.eDefterReady, false);

console.log('Birim denetimler PASS: 9 kontrol, kilit/defter durumu, firma engeli, tenant izolasyonu');

// ── Ek senaryolar: bağımsız doğrulama bulguları (2027-01-01) ─────────────────
const snapEntry = {
  id: 'je-x', sourceKey: 'x', source: 'EXPENSE', documentNo: 'EXP-1', documentId: 'e1',
  date: '2026-11-05', description: 'test',
  lines: [
    { id: 'l1', accountCode: '770.01', accountName: 'Genel Yönetim Giderleri', debit: 100, credit: 0 },
    { id: 'l2', accountCode: '320.01', accountName: 'Satıcılar', debit: 0, credit: 100 },
  ],
};
const snapSkipped = [{ source: 'EXPENSE', documentNo: 'EXP-SKIP-1', reason: 'eksik hesap' }];

// A) Geçersiz snapshot hash'i: denk fişlere rağmen mizan/e-defter hazır DEĞİL; görüntüdeki atlanan kayıt sayılır
storage.update((state: any) => {
  state.accountingJournalSnapshots = [{
    id: 'snap-bad', tenantId: 'a', period: '2026-11', entries: [snapEntry], skipped: snapSkipped,
    entryCount: 1, debitTotal: 100, creditTotal: 100, balanced: true, hash: 'deadbeef',
    closedBy: 'u-a', closedAt: '2026-11-30T00:00:00.000Z', createdAt: '2026-11-30T00:00:00.000Z',
  }];
}, true);
const gBad = buildAccountingGuidance('a', '2026-12');
assert.equal(checkById(gBad, 'donem-goruntusu-butunlugu')?.status, 'error');
assert.equal(gBad.mizanReady, false, 'geçersiz snapshot ile mizan hazır sayılmamalı');
assert.equal(gBad.eDefterReady, false);
assert.ok(gBad.blockers.includes('donem-goruntusu-butunlugu'));
assert.equal(gBad.metrics.invalidSnapshotCount, 1);
assert.equal(gBad.metrics.skippedCount, 1, 'kapanmış dönem görüntüsündeki atlanan kayıt sayılmalı');
assert.equal(checkById(gBad, 'yansitilamayan-kayitlar')?.status, 'warning');

// B) Geçerli snapshot: bütünlük ok + atlanan kayıt yine sayılır
const goodHash = hashSnapshotContent({ entries: [snapEntry] as unknown[], skipped: snapSkipped as unknown[] });
storage.update((state: any) => { state.accountingJournalSnapshots[0].hash = goodHash; }, true);
const gGood = buildAccountingGuidance('a', '2026-12');
assert.equal(checkById(gGood, 'donem-goruntusu-butunlugu')?.status, 'ok');
assert.equal(gGood.metrics.invalidSnapshotCount, 0);
assert.equal(gGood.metrics.skippedCount, 1);

// Gelecek dönem kayıtları geçmiş dönemin mizanını ve uyarılarını değiştirmemeli.
const { entriesForPeriod } = await import('../services/journalSnapshot');
storage.update((state: any) => {
  state.accountingJournalSnapshots.push({ ...state.accountingJournalSnapshots[0],
    id: 'future', period: '2027-01', hash: 'invalid', entries: [], skipped: [] });
  state.invoices = ['2026-11', '2026-12', '2027-01'].map(month => ({
    id: month, tenantId: 'a', date: month + '-10', invoiceNo: month, status: 'CANCELLED',
  }));
}, true);
const december = buildAccountingGuidance('a', '2026-12');
assert.equal(december.metrics.invalidSnapshotCount, 0, 'Ocak görüntüsü Aralık mizanını etkilememeli');
assert.equal(december.metrics.skippedCount, 2, 'Kasım donmuş kayıt + Aralık açık kayıt');
assert.equal(buildAccountingGuidance('a', '2026-10').metrics.skippedCount, 0);
assert.equal(buildAccountingGuidance('a', '2027-01').metrics.invalidSnapshotCount, 1);
assert.deepEqual(entriesForPeriod(storage.getState(), 'a', '2026-12').skipped.map(sk => sk.documentNo), ['2026-12']);
storage.update((state: any) => {
  state.invoices = [];
  state.accountingJournalSnapshots = [];
  const rec = state.defterRecords[0];
  state.defterRecords.unshift({ ...rec, id: 'other', customerId: 'b', status: 'ERROR' });
}, true);
assert.equal(checkById(buildAccountingGuidance('a', '2026-12'), 'edefter-hazirlik')?.status, 'info');
storage.update((state: any) => { state.defterRecords.pop(); }, true);
assert.equal(checkById(buildAccountingGuidance('a', '2026-12'), 'edefter-hazirlik')?.status, 'warning',
  'Aynı VKN başka firmaya ait defteri seçtirmemeli');
storage.update((state: any) => { state.defterRecords[0].customerId = 'a'; }, true);

// C) Berat ERROR: genel durum SENT olsa da e-defter kontrolü error
storage.update((state: any) => {
  state.accountingJournalSnapshots = [];
  const d = state.defterRecords[0];
  d.status = 'SENT'; d.yevmiyeBeratStatus = 'ERROR'; d.kebirBeratStatus = 'GIB_APPROVED';
}, true);
const gBerat = buildAccountingGuidance('a', '2026-12');
assert.equal(checkById(gBerat, 'edefter-hazirlik')?.status, 'error', 'yevmiye beratı ERROR iken başarılı gösterilmemeli');

// D) Tarama hatası: sıfır anomali "temiz" sayılmaz
const originalDetect = AnomalyService.detectAnomalies;
(AnomalyService as any).detectAnomalies = () => { throw new Error('tarama patladı'); };
try {
  const gScan = buildAccountingGuidance('a', '2026-12');
  assert.equal(checkById(gScan, 'anomali-taramasi')?.status, 'error');
  assert.equal(gScan.metrics.anomalyScanFailed, true);
  assert.equal(gScan.metrics.anomalyCount, 0);
  assert.equal(gScan.eDefterReady, false);
} finally {
  (AnomalyService as any).detectAnomalies = originalDetect;
}

// HTTP aşaması için ilk durumu geri yükle
storage.update((state: any) => {
  const d = state.defterRecords[0];
  d.status = 'DRAFT'; d.yevmiyeBeratStatus = ''; d.kebirBeratStatus = '';
}, true);
console.log('Ek senaryolar PASS: geçersiz snapshot, geçerli snapshot atlananı, berat ERROR, tarama hatası');

// ── 4-5. HTTP denetimi ───────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/v1/accounting', v1AccountingRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

try {
  const users = storage.getState().users as any[];
  const tokenA = generateToken(users.find((u) => u.id === 'u-a'), 'a');
  const tokenB = generateToken(users.find((u) => u.id === 'u-b'), 'b');

  storage.update((state: any) => {
    state.accountingJournalSnapshots = ['2026-10', '2026-11'].map(period => ({
      tenantId: 'a', period, entries: [], skipped: snapSkipped,
      hash: hashSnapshotContent({ entries: [], skipped: snapSkipped }),
    }));
  }, true);
  const journal = async (from: string) => {
    const res = await fetch(`${base}/api/v1/accounting/journal?from=${from}&to=2026-12-31`, { headers: { Authorization: `Bearer ${tokenA}` } });
    assert.equal(res.status, 200);
    return (await res.json() as { skipped: unknown[] }).skipped;
  };
  assert.equal((await journal('2026-10-01')).length, 1, 'Eski görüntülerde yinelenen kayıt tek olmalı');
  assert.equal((await journal('2026-12-01')).length, 0, 'Önceki ayın atlanan kaydı aralık listesine taşmamalı');
  storage.update((state: any) => { state.accountingJournalSnapshots = []; });

  const noToken = await fetch(`${base}/api/v1/accounting/guidance?period=2026-12`);
  assert.equal(noToken.status, 401, 'tokensiz istek 401 olmalı');

  const okA = await fetch(`${base}/api/v1/accounting/guidance?period=2026-12`, { headers: { Authorization: `Bearer ${tokenA}` } });
  assert.equal(okA.status, 200);
  const bodyA: any = await okA.json();
  assert.equal(bodyA.success, true);
  assert.equal(bodyA.guidance.tenantId, 'a');
  assert.equal(bodyA.guidance.period, '2026-12');
  assert.equal(bodyA.guidance.checks.length, 9);

  const badPeriod = await fetch(`${base}/api/v1/accounting/guidance?period=2026-13`, { headers: { Authorization: `Bearer ${tokenA}` } });
  assert.equal(badPeriod.status, 400);
  assert.equal(((await badPeriod.json()) as any).code, 'INVALID_PERIOD');

  const repeatedPeriod = await fetch(`${base}/api/v1/accounting/guidance?period=2026-12&period=2027-01`, { headers: { Authorization: `Bearer ${tokenA}` } });
  assert.equal(repeatedPeriod.status, 400);

  const garbagePeriod = await fetch(`${base}/api/v1/accounting/guidance?period=abc`, { headers: { Authorization: `Bearer ${tokenA}` } });
  assert.equal(garbagePeriod.status, 400);

  const okB = await fetch(`${base}/api/v1/accounting/guidance?period=2026-12`, { headers: { Authorization: `Bearer ${tokenB}` } });
  assert.equal(okB.status, 200);
  const bodyB: any = await okB.json();
  assert.equal(bodyB.guidance.tenantId, 'b');
  assert.ok(bodyB.guidance.blockers.includes('firma-bilgileri'));

  const defaultPeriod = await fetch(`${base}/api/v1/accounting/guidance`, { headers: { Authorization: `Bearer ${tokenA}` } });
  assert.equal(defaultPeriod.status, 200);
  const bodyD: any = await defaultPeriod.json();
  assert.match(bodyD.guidance.period, /^\d{4}-\d{2}$/);

  console.log('HTTP denetimler PASS: 401 tokensiz, 400 geçersiz dönem, tenant token\'dan, varsayılan dönem');
  console.log('accountingGuidanceTest: ALL PASS');
} finally {
  server.close();
}
