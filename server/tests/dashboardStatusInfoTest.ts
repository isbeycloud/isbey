/**
 * İŞBEY CLOUD — PANO DURUM BİLGİLERİ TESTİ (2026-12-30)
 * ============================================================================
 * Ölçülenler (GET /api/dashboard/summary → data.statusInfo):
 *  1. Tahsilatlar: açık satışların (grandTotal − paidAmount) toplamı;
 *     vadesi geçmiş / vadesiz (planlanmamış) ayrımı; PAID/CANCELLED/DRAFT ve
 *     başka firma belgeleri HARİÇ.
 *  2. Ödemeler: açık alışlar için aynısı.
 *  3. Bu ay oluşan KDV: bu ay tarihli faturaların totalVat toplamı.
 *  4. Bankaya bağlı hesaplar: yalnız firmanın hesapları; hesap yoksa
 *     bankCount 0 (uydurma hesap yok).
 *  5. Çizelge: bugünden 60 gün içindeki vadeler güne gruplanır; geçmiş ve
 *     60 gün sonrası HARİÇ.
 *  6. Yetkisiz istek 401.
 * Ağa ÇIKMAZ (router yerel express üzerinde; despatch deseni dueAlertsTest).
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Invoice } from '../db/schema';

const dir = mkdtempSync(join(tmpdir(), 'isbey-dash-status-'));
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.DATABASE_PATH = join(dir, 'database.json');
const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { dashboardRouter } = await import('../routes/dashboard');

const today = new Date();
const iso = (d: Date) => d.toISOString().slice(0, 10);
const gun = (n: number) => iso(new Date(today.getTime() + n * 86400000));
const thisMonthPrefix = iso(today).slice(0, 7);

const inv = (id: string, settings: Partial<Invoice> = {}) => ({
  id, invoiceNo: id, tenantId: 'dash-a', customerId: 'dash-cust', customerTitle: 'Pano Cari',
  type: 'SALES', status: 'ACTIVE', paymentStatus: 'UNPAID', currency: 'TRY',
  date: gun(0), maturityDate: gun(10), subTotal: 100, totalVat: 20, grandTotal: 120, paidAmount: 0,
  items: [], isDeleted: false, ...settings,
} as Invoice);

storage.update(state => {
  const template = state.tenants[0];
  state.tenants = ['dash-a', 'dash-b'].map(id => ({ ...template, id, status: 'ACTIVE', isArchived: false }));
  state.users = [{ ...state.users[0], id: 'dash-admin', role: 'SUPER_ADMIN', active: true, companyId: 'dash-a' }];
  state.customers = [{ ...state.customers[0], id: 'dash-cust', tenantId: 'dash-a', code: 'DASH-1', title: 'Pano Cari', balance: 0, totalDebit: 0, totalCredit: 0 }];
  state.products = [];
  state.cashRegisters = [];
  state.bankAccounts = [
    { ...state.bankAccounts[0], id: 'dash-bank-a', tenantId: 'dash-a', bankName: 'Test Bankası', accountName: 'Ana Hesap', currency: 'TRY', balance: 1234.5 },
    { ...state.bankAccounts[0], id: 'dash-bank-b', tenantId: 'dash-b', bankName: 'Yabancı Banka', accountName: 'Yabancı Hesap', currency: 'TRY', balance: 9999 },
  ] as never;
  state.invoices = [
    // Tahsilat: geçmiş vadeli kısmi ödenmiş (açık 80)
    inv('s-overdue', { maturityDate: gun(-3), grandTotal: 120, paidAmount: 40, totalVat: 20 }),
    // Tahsilat: gelecek vadeli açık (120)
    inv('s-future', { maturityDate: gun(5), grandTotal: 120, paidAmount: 0, totalVat: 20 }),
    // Tahsilat: vadesiz (planlanmamış) (60)
    inv('s-nodate', { maturityDate: '', grandTotal: 60, paidAmount: 0, totalVat: 10 }),
    // Ödeme: açık alış (200), vade +7
    inv('p-open', { type: 'PURCHASE', maturityDate: gun(7), grandTotal: 240, paidAmount: 40, totalVat: 40 }),
    // Hariç: ödenmiş / iptal / taslak / başka firma
    inv('s-paid', { paymentStatus: 'PAID', grandTotal: 500, totalVat: 100 }),
    inv('s-cancelled', { status: 'CANCELLED', grandTotal: 500, totalVat: 100 }),
    inv('s-draft', { status: 'DRAFT', grandTotal: 500, totalVat: 100 }),
    inv('s-foreign', { tenantId: 'dash-b', grandTotal: 500, totalVat: 100 }),
    // Geçen ay: bu ay KDV'sine İKİNCİ AY GİRMEZ ama açık kalem olarak sayılır (vade gelecek)
    inv('s-lastmonth', { date: '2020-01-15', maturityDate: gun(2), totalVat: 77, grandTotal: 10 }),
  ] as Invoice[];
});

const token = generateToken(storage.getState().users[0], 'dash-a');
const app = express();
app.use(express.json());
app.use('/api/dashboard', dashboardRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
try {
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/dashboard/summary`;
  assert.equal((await fetch(base)).status, 401, 'yetkisiz pano isteği 401 olmalı');

  const res = await fetch(base, { headers: { Authorization: `Bearer ${token}`, 'x-tenant-id': 'dash-a' } });
  assert.equal(res.status, 200);
  const body = await res.json();
  const si = body.data.statusInfo;
  assert.ok(si, 'statusInfo alanı bulunmalı');

  // Tahsilatlar: 80 + 120 + 60 + 10 (geçen ay tarihli açık da vadeden sayılır)
  assert.equal(si.collections.total, 270, JSON.stringify(si.collections));
  assert.equal(si.collections.overdue, 80, 'yalnız geçmiş vadeli gecikmiş sayılır');
  assert.equal(si.collections.noDate, 60, 'vadesiz = planlanmamış');
  assert.equal(si.collections.count, 4);

  // Ödemeler
  assert.equal(si.payments.total, 200);
  assert.equal(si.payments.count, 1);
  assert.equal(si.payments.overdue, 0);

  // Bu ay KDV: bu ay tarihli, iptal/taslak olmayanlar (20+20+10+40+100 ödenmiş; geçen ay 77 yok, iptal/taslak 100+100 yok)
  assert.equal(si.thisMonthVat, 190, `bu ay KDV ${si.thisMonthVat}`);

  // Banka: yalnız A firması
  assert.equal(si.bankCount, 1);
  assert.equal(si.bankAccounts[0].bankName, 'Test Bankası');

  // Çizelge: +2 (geçen ay tarihli, vade +2) / +5 / +7 — geçmiş ve vadesiz yok
  assert.deepEqual(si.timeline.map((r: any) => r.date), [gun(2), gun(5), gun(7)]);
  assert.equal(si.timeline[0].collections, 10);
  assert.equal(si.timeline[1].collections, 120);
  assert.equal(si.timeline[2].payments, 200);

  console.log('Dashboard statusInfo: collections/payments open totals, overdue & no-date buckets, this-month VAT, tenant-scoped bank accounts, 60-day timeline, 401 PASS.');
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  rmSync(dir, { recursive: true, force: true });
}
