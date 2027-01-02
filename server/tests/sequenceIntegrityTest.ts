/**
 * SIRA NUMARASI BÜTÜNLÜĞÜ + FORM GUARD REGRESYONU (2027-01-02)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Fatura çoğaltma / iadeye dönüştürme: belge numarası transaction İÇİNDE
 *     üretilir — başarılı işlemde tek numara tüketilir, başarısızda (404/403)
 *     numara TÜKETİLMEZ.
 *  2. Kaynak fatura yalnız isteği yapan firmanın kapsamında bulunur
 *     (B firması A faturasını çoğaltamaz → 404).
 *  3. Çoğaltma/iade için `invoices.create` izni zorunludur (RAPOR → 403).
 *  4. Klon/iade belgesi kaynak ETTN'sini TAŞIMAZ.
 *  5. Form tasarımcı ön yüz matrisi sunucu kapısıyla aynı roller: ayarlar
 *     rolleri açar, MUHASEBE/RAPOR kapalı.
 * Ağa ÇIKMAZ. İZOLASYON: NODE_ENV=test + DATABASE_PATH=<tmp>/sequenceIntegrityTest.ts.json
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';

const configuredPath = process.env.DATABASE_PATH || '';
if (process.env.NODE_ENV !== 'test' || path.basename(configuredPath) !== 'sequenceIntegrityTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/sequenceIntegrityTest.ts.json ile çalıştırılabilir.');
}
if (!process.env.ISBEY_DATA_DIR) {
  process.env.ISBEY_DATA_DIR = path.join(path.dirname(configuredPath), 'seq-data');
}
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(48).toString('hex');
process.env.HIZLI_BILISIM_ALLOW_PROD = 'false';
process.env.HIZLI_BILISIM_IS_TEST_MODE = 'true';

const { storage } = await import('../db/storage');
const { migrateMemberships } = await import('../security/memberships');
const { invoicesRouter } = await import('../routes/invoices');
const { canAccessModule, canWriteFormDesign } = await import('../../src/utils/modulePermissions');

const A = 'tnt-seq-a';
const B = 'tnt-seq-b';
const now = new Date().toISOString();
const sub = { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' };

storage.update((db: any) => {
  const tpl = db.tenants[0];
  db.tenants = [A, B].map((id) => ({ ...tpl, id, name: id, status: 'ACTIVE', isArchived: false, selectedServicePlanIds: undefined, erpSubscription: sub }));
  db.users = [
    { id: 'seq-firm', username: 'seq-firm', fullName: 'Firma A', email: 'fa@x.test', role: 'COMPANY_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'seq-firm-b', username: 'seq-firm-b', fullName: 'Firma B', email: 'fb@x.test', role: 'COMPANY_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
    { id: 'seq-rapor', username: 'seq-rapor', fullName: 'İzleyici', email: 'fr@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
  ];
  db.tenantUsers = [];
  migrateMemberships(db);
  db.invoices = [{
    id: 'inv-seq-src', tenantId: A, invoiceNo: 'SAT-2026-000001', type: 'SALES',
    customerId: 'cust-seq', customerTitle: 'Sıra Cari', date: '2026-12-01', maturityDate: '2026-12-31',
    items: [{ id: 'it-1', invoiceId: 'inv-seq-src', productId: 'p1', productCode: 'P1', productName: 'Ürün', quantity: 1, unitPrice: 100, vatRate: 20, lineTotal: 100 }],
    subTotal: 100, totalVat: 20, grandTotal: 120, paidAmount: 0, paymentStatus: 'UNPAID', status: 'APPROVED',
    eInvoiceStatus: 'SENT', eInvoiceUUID: 'urn:uuid:kaynak-ettn', warehouseId: 'wh-seq',
    createdAt: now, updatedAt: now,
  }];
  db.currentTransactions = [];
  db.sequences = {
    SALES_INVOICE: { prefix: 'SAT', year: new Date().getFullYear(), lastNumber: 1, length: 6 },
    PURCHASE_INVOICE: { prefix: 'ALN', year: new Date().getFullYear(), lastNumber: 0, length: 6 },
  };
  db.warehouses = [{ id: 'wh-seq', tenantId: A, code: 'W1', name: 'Depo', active: true }];
}, true);

const app = express();
app.use(express.json());
app.use('/api/invoices', invoicesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>((r) => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const FIRM = tok('seq-firm', A), FIRMB = tok('seq-firm-b', B), VIEW = tok('seq-rapor', A);
async function call(url: string, token: string, method = 'POST', body?: unknown) {
  const r = await fetch(base + url, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
}
// NOT: Sayaç, firma yapılandırması (tenantConfigurations) üzerinden tutulur;
// ham db.sequences alanına bakmak yanıltır. Bu test belge numaralarının
// kendisini doğrular: aralıksız ve tekrarsız artış tüketim kanıtıdır.
const YIL = new Date().getFullYear();

try {
  // ── 1. İzin kapısı: RAPOR çoğaltamaz, numara tüketmez ─────────────────────
  let r = await call('/api/invoices/inv-seq-src/duplicate', VIEW);
  assert.equal(r.status, 403, 'izleyici fatura çoğaltamaz');

  // ── 2. Tenant kapsamı: B, A faturasını göremez/çoğaltamaz ────────────────
  r = await call('/api/invoices/inv-seq-src/duplicate', FIRMB);
  assert.equal(r.status, 404, 'başka firmanın faturası 404 (varlık sızdırılmaz)');

  const paths = ['/api/invoices/inv-seq-src/duplicate', '/api/invoices/inv-seq-src/convert-return'];
  const counts = () => [storage.getState().invoices.length, storage.getState().currentTransactions.length];
  const initial = counts();
  storage.update(draft => {
    draft.accountingPeriodLocks = [{ id: 'seq-lock', tenantId: A, period: now.slice(0, 7), lockedAt: now, lockedBy: 'seq-firm', createdAt: now, note: 'test' }];
  }, true);
  for (const path of paths) {
    const locked = await call(path, FIRM);
    assert.equal(locked.status, 409);
    assert.equal(locked.body.code, 'PERIOD_LOCKED');
    assert.deepEqual(counts(), initial);
  }
  storage.update(draft => { draft.accountingPeriodLocks = []; }, true);

  // 403/404 işlem başlamadan döner. Burada gerçek sayacı artırdıktan sonra hata üret.
  const allocate = storage.nextSequenceInTransaction;
  const attempts: string[] = [];
  try {
    storage.nextSequenceInTransaction = (draft, type) => {
      attempts.push(allocate.call(storage, draft, type));
      throw new Error('Test: numara ayrıldıktan sonra işlem durduruldu');
    };
    for (const path of paths) {
      assert.equal((await call(path, FIRM)).status, 500);
      assert.deepEqual(counts(), initial);
    }
  } finally {
    storage.nextSequenceInTransaction = allocate;
  }
  assert.deepEqual(attempts, [`SAT-${YIL}-000002`, `ALN-${YIL}-000001`]);

  // ── 3. Başarılı çoğaltma: tek numara, transaction içinde ──────────────────
  r = await call('/api/invoices/inv-seq-src/duplicate', FIRM);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.invoice?.invoiceNo, 'klona numara atandı');
  assert.equal(r.body.invoice?.invoiceNo, `SAT-${YIL}-000002`, 'reddedilen denemeler numara tüketmedi; ilk başarılı klon 2 numarayı alır');
  const clone = (storage.getState().invoices as any[]).find((i) => i.id === r.body.invoice.id);
  assert.equal(clone.invoiceNo, r.body.invoice.invoiceNo);
  assert.equal(clone.eInvoiceUUID, undefined, 'klon kaynak ETTN taşımaz');
  assert.equal(clone.tenantId, A);

  // ── 4. İadeye dönüştürme: izin + atomik numara + cari fişi ────────────────
  r = await call('/api/invoices/inv-seq-src/convert-return', VIEW);
  assert.equal(r.status, 403, 'izleyici iade faturası oluşturamaz');
  r = await call('/api/invoices/inv-seq-src/convert-return', FIRM);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.invoice?.invoiceNo, `ALN-${YIL}-000001`, 'iade ilk alış numarasını transaction içinde alır');
  const ret = r.body.invoice;
  assert.equal(ret.type, 'PURCHASE');
  assert.equal(ret.eInvoiceUUID, undefined, 'iade belgesi kaynak ETTN taşımaz');
  const ctx = (storage.getState().currentTransactions as any[]).filter((t) => t.documentNo === ret.invoiceNo);
  assert.equal(ctx.length, 1, 'iade cari fişi tek kayıt olarak yazıldı');

  // ── 5. Form tasarımcı matrisi (sunucu ayarlar kapısıyla aynı) ─────────────
  assert.equal(ctx[0].tenantId, A);
  assert.equal(ctx[0].userId, 'seq-firm');
  const writer = { role: 'COMPANY_ADMIN', permissionCodes: ['company.update'] };
  assert.equal(canWriteFormDesign(null), false);
  assert.equal(canWriteFormDesign({ role: 'COMPANY_ADMIN', permissionCodes: ['company.view'] }), false);
  assert.equal(canWriteFormDesign(writer), true);
  assert.equal(canWriteFormDesign(writer, { id: 'mine', tenantId: A }), true);
  assert.equal(canWriteFormDesign(writer, { id: 'shared' }), false);
  assert.equal(canWriteFormDesign({ role: 'SUPER_ADMIN' }, { id: 'shared' }), true);
  assert.equal(canAccessModule('COMPANY_ADMIN', 'form-designer'), true);
  assert.equal(canAccessModule('SUPER_ADMIN', 'form-designer'), true);
  assert.equal(canAccessModule('MUHASEBE', 'form-designer'), false);
  assert.equal(canAccessModule('RAPOR', 'form-designer'), false);
  assert.equal(canAccessModule('PERSONEL', 'form-designer'), false);

  console.log('Sequence integrity: duplicate/convert izin+tenant+atomik numara, ETTN temizliği, form-designer matrisi PASS.');
} finally {
  server.close();
}
