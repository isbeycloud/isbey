/**
 * İŞBEY CLOUD — ONAY AKIŞI TESTİ (2026-12-17 — Logo Cloud "Bildirim ve Onay Yönetimi")
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Kural YOKKEN fatura/gider eskisi gibi yazılır (geriye dönük uyum).
 *  2. Kural CRUD: POST/PUT/DELETE /api/v1/approvals/rules (cash.create);
 *     geçersiz kural 400 (tür, tutar aralığı, rol, sıra); RAPOR yazamaz 403.
 *  3. Tutar aralığına uyan kural eşleşir (`GET /check`); sıra = approvalOrder.
 *  4. Kural eşleşiyor ve APPROVED talep YOKSA fatura (legacy + v1) 409
 *     APPROVAL_REQUIRED döner ve HİÇBİR ŞEY yazılmaz.
 *  5. Gider de aynı kapıdan geçer (409 APPROVAL_REQUIRED).
 *  6. APPROVED onay talebi varken yazım GEÇER (approvalRequestId ile).
 *  7. PENDING/REJECTED talep GEÇMEZ.
 *  8. Tenant izolasyonu: B'nin kuralı A'yı etkilemez; B, A'nın talebini kullanamaz.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'approvalFlowTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole approvalFlowTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'approval-flow-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { matchApprovalRules, assertDocumentApproved, validateApprovalRuleInput, ApprovalFlowError } = await import('../services/approvalFlow');
const { ProviderFactory } = await import('../services/providers/providerFactory');
const { TaxpayerService } = await import('../services/taxpayerService');
const oldFactory = ProviderFactory.getProviderForTenant;
const oldCheck = TaxpayerService.checkTaxpayer;
ProviderFactory.getProviderForTenant = (() => ({ provider: { providerId: 'TEST' }, settings: {} })) as typeof oldFactory;
TaxpayerService.checkTaxpayer = (async () => ({ identifier: '0000000000', isEInvoiceUser: false })) as typeof oldCheck;

const { default: v1ApprovalsRouter } = await import('../routes/v1/approvals');
const { invoicesRouter } = await import('../routes/invoices');
const { v1InvoicesRouter } = await import('../routes/v1/invoices');
const { default: expensesRouter } = await import('../routes/expenses');
const { requireAuth } = await import('../middleware/authGuards');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-af-a', B = 'tnt-af-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false, selectedServicePlanIds: undefined,
    erpSubscription: { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' } } as never));
  db.users = [
    { id: 'af-admin', username: 'af-admin', fullName: 'AF Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'af-rapor', username: 'af-rapor', fullName: 'AF Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: now },
    { id: 'af-beta', username: 'af-beta', fullName: 'AF Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: now },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.warehouses = [{ id: 'wh-af', tenantId: A, code: 'AF', name: 'Depo AF', address: '', active: true, isDefault: true } as never];
  db.customers = [
    { id: 'c-af', tenantId: A, code: 'CAF', title: 'Cari AF', type: 'CUSTOMER', taxNumber: '0000000000', phone: '0555', maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as never,
  ];
  db.products = [{ id: 'p-af', tenantId: A, code: 'PAF', name: 'Ürün AF', unit: 'Adet', barcode: '1', purchasePrice: 50, salePrice: 100, vatRate: 20, currentStock: 1000, criticalStock: 1, active: true, warehouseId: 'wh-af', createdAt: now, updatedAt: now } as never];
  db.stockMovements = [{ id: 'sm-af-0', tenantId: A, productId: 'p-af', productCode: 'PAF', productName: 'Ürün AF', warehouseId: 'wh-af', documentNo: 'DEV', documentType: 'ADJUSTMENT', movementType: 'COUNT_ADJUSTMENT', quantity: 1000, direction: 'IN', unitPrice: 50, totalAmount: 50000, date: '2026-01-01', userId: 'af-admin', createdAt: now } as never];
  db.invoices = []; db.currentTransactions = []; db.accountTransactions = []; db.expenses = [];
  db.expenseCategories = [{ id: 'ec-af', tenantId: A, name: 'Kira', isActive: true } as never];
  db.cashRegisters = [{ id: 'kasa-af', tenantId: A, name: 'Kasa AF', code: 'K1', isDefault: true, balance: 1000000, currency: 'TRY', active: true, openingBalance: 1000000 } as never];
  db.approvalRules = []; db.approvalRequests = [];
  db.accountingPeriodLocks = []; db.accountingTemplates = []; db.accountingAccounts = []; db.fxDifferenceNotes = []; db.fixedAssets = [];
});

// ── 1. Saf fonksiyonlar ─────────────────────────────────────────────────────
const rulesDb = (rules: unknown[], requests: unknown[] = []) => ({ approvalRules: rules, approvalRequests: requests }) as never;
const rule = (o: Record<string, unknown> = {}) => ({ id: 'r-' + Math.random().toString(36).slice(2, 6), tenantId: A, documentType: 'INVOICE', minAmount: 1000, maxAmount: 10000, approverRole: 'MANAGER', approvalOrder: 1, isActive: true, createdAt: now, ...o });
let m = matchApprovalRules(rulesDb([]), A, 'INVOICE', 5000);
assert.equal(m.required, false, 'kural yoksa zorunlu değil');
m = matchApprovalRules(rulesDb([rule()]), A, 'INVOICE', 5000);
assert.equal(m.required, true); assert.equal(m.requiredRole, 'MANAGER');
m = matchApprovalRules(rulesDb([rule()]), A, 'INVOICE', 999);
assert.equal(m.required, false, 'alt sınırın altı');
m = matchApprovalRules(rulesDb([rule()]), A, 'INVOICE', 10001);
assert.equal(m.required, false, 'üst sınırın üstü');
m = matchApprovalRules(rulesDb([rule()]), A, 'INVOICE', 1000);
assert.equal(m.required, true, 'alt sınır dahil');
m = matchApprovalRules(rulesDb([rule()]), B, 'INVOICE', 5000);
assert.equal(m.required, false, 'B nin kuralı yok');
m = matchApprovalRules(rulesDb([rule({ isActive: false })]), A, 'INVOICE', 5000);
assert.equal(m.required, false, 'pasif kural');
m = matchApprovalRules(rulesDb([rule({ id: 'r2', approvalOrder: 2, approverRole: 'OWNER' }), rule({ approverRole: 'MANAGER', approvalOrder: 1 })]), A, 'INVOICE', 5000);
assert.equal(m.rules.length, 2); assert.equal(m.requiredRole, 'MANAGER', 'sıra = approvalOrder');

assert.throws(() => assertDocumentApproved(rulesDb([rule()]), A, 'INVOICE', 5000, { documentNo: 'X' }), (e: any) => e instanceof ApprovalFlowError && e.code === 'APPROVAL_REQUIRED' && e.statusCode === 409);
assert.doesNotThrow(() => assertDocumentApproved(rulesDb([rule()], [{ id: 'q', tenantId: A, status: 'APPROVED', entityType: 'INVOICE', entityId: 'i1', documentNo: 'X' }]), A, 'INVOICE', 5000, { entityId: 'i1' }));
assert.throws(() => assertDocumentApproved(rulesDb([rule()], [{ id: 'q', tenantId: A, status: 'PENDING', entityType: 'INVOICE', entityId: 'i1' }]), A, 'INVOICE', 5000, { approvalRequestId: 'q' }), /onay gerekiyor/i, 'PENDING geçmez');
assert.throws(() => assertDocumentApproved(rulesDb([rule()], [{ id: 'q', tenantId: B, status: 'APPROVED', entityType: 'INVOICE' }]), A, 'INVOICE', 5000, { approvalRequestId: 'q' }), /onay gerekiyor/i, 'başka firmanın talebi geçmez');
assert.doesNotThrow(() => assertDocumentApproved(rulesDb([rule()], [{ id: 'q', tenantId: A, status: 'APPROVED', entityType: 'INVOICE' }]), A, 'INVOICE', 5000, { approvalRequestId: 'q' }));

assert.equal(validateApprovalRuleInput({ documentType: 'INVOICE', minAmount: 0, maxAmount: 1000, approverRole: 'OWNER' }).ok, true);
assert.equal(validateApprovalRuleInput({ documentType: 'X', minAmount: 0, maxAmount: 1000, approverRole: 'OWNER' }).ok, false);
assert.equal(validateApprovalRuleInput({ documentType: 'INVOICE', minAmount: 100, maxAmount: 50, approverRole: 'OWNER' }).ok, false, 'max < min');
assert.equal(validateApprovalRuleInput({ documentType: 'INVOICE', minAmount: -1, maxAmount: 50, approverRole: 'OWNER' }).ok, false);
assert.equal(validateApprovalRuleInput({ documentType: 'INVOICE', minAmount: 0, maxAmount: 50, approverRole: 'CEO' }).ok, false, 'geçersiz rol');
assert.equal(validateApprovalRuleInput({ documentType: 'INVOICE', minAmount: 0, maxAmount: 50, approverRole: 'OWNER', approvalOrder: 0 }).ok, false);
assert.equal(validateApprovalRuleInput({ documentType: 'INVOICE', minAmount: 0, maxAmount: 50, approverRole: 'OWNER', isActive: false }).normalized!.isActive, false);

// ── HTTP testleri ───────────────────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use('/api/v1/approvals', requireAuth, v1ApprovalsRouter);
app.use('/api/invoices', invoicesRouter);
app.use('/api/v1/invoices', v1InvoicesRouter);
app.use('/api/expenses', expensesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const admin = tok('af-admin', A), rapor = tok('af-rapor', A), beta = tok('af-beta', B);
const call = async (url: string, token: string | null, method = 'GET', body?: unknown) => {
  const r = await fetch(origin + url, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};
const invBody = (extra: Record<string, unknown> = {}) => ({ type: 'SALES', customerId: 'c-af', date: '2026-12-17', warehouseId: 'wh-af',
  items: [{ productId: 'p-af', productCode: 'PAF', productName: 'Ürün AF', quantity: 1, unit: 'Adet', unitPrice: 1000, vatRate: 20 }], ...extra });
const expBody = (extra: Record<string, unknown> = {}) => ({ expenseCategoryId: 'ec-af', title: 'Ofis kirası', amount: 1000, vatRate: 20, date: '2026-12-17', paymentMethod: 'CASH', cashRegisterId: 'kasa-af', ...extra });
const counts = () => ({ inv: storage.getState().invoices.length, exp: storage.getState().expenses.length, sm: storage.getState().stockMovements.length });

try {
  // 1) Kural YOKKEN fatura + gider çalışır (eski davranış)
  let r = await call('/api/invoices', admin, 'POST', invBody());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await call('/api/expenses', admin, 'POST', expBody());
  assert.equal(r.status, 200, JSON.stringify(r.body));

  // 2) Kural CRUD + yetki
  r = await call('/api/v1/approvals/rules', rapor, 'POST', { documentType: 'INVOICE', minAmount: 1000, maxAmount: 100000, approverRole: 'MANAGER' });
  assert.equal(r.status, 403, 'RAPOR kural ekleyemez');
  r = await call('/api/v1/approvals/rules', admin, 'POST', { documentType: 'XX', minAmount: 0, maxAmount: 10, approverRole: 'OWNER' });
  assert.equal(r.status, 400, 'geçersiz tür 400');
  r = await call('/api/v1/approvals/rules', admin, 'POST', { documentType: 'INVOICE', minAmount: 1000, maxAmount: 100000, approverRole: 'MANAGER', approvalOrder: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const ruleId = r.body.rule.id;
  r = await call('/api/v1/approvals/rules', admin, 'POST', { documentType: 'EXPENSE', minAmount: 1000, maxAmount: 100000, approverRole: 'MANAGER', approvalOrder: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const expRuleId = r.body.rule.id;
  // Kural eşleşmesi
  r = await call('/api/v1/approvals/check?documentType=INVOICE&amount=1200', admin);
  assert.equal(r.status, 200); assert.equal(r.body.required, true); assert.equal(r.body.requiredRole, 'MANAGER');
  r = await call('/api/v1/approvals/check?documentType=INVOICE&amount=500', admin);
  assert.equal(r.body.required, false, 'aralık dışı');
  // PUT + DELETE
  r = await call(`/api/v1/approvals/rules/${ruleId}`, admin, 'PUT', { documentType: 'INVOICE', minAmount: 1000, maxAmount: 100000, approverRole: 'OWNER', approvalOrder: 1 });
  assert.equal(r.status, 200); assert.equal(r.body.rule.approverRole, 'OWNER');

  // 3) Kural eşleşirken APPROVED talep YOK → 409 + hiçbir şey yazılmaz
  const before = counts();
  r = await call('/api/invoices', admin, 'POST', invBody());
  assert.equal(r.status, 409, 'legacy fatura 409'); assert.equal(r.body.code, 'APPROVAL_REQUIRED');
  r = await call('/api/v1/invoices', admin, 'POST', invBody());
  assert.equal(r.status, 409, 'v1 fatura 409'); assert.equal(r.body.code, 'APPROVAL_REQUIRED');
  assert.deepEqual(counts(), before, 'reddedilen fatura hiçbir şey yazmaz');
  r = await call('/api/expenses', admin, 'POST', expBody());
  assert.equal(r.status, 409, 'gider 409'); assert.equal(r.body.code, 'APPROVAL_REQUIRED');
  assert.deepEqual(counts(), before, 'reddedilen gider hiçbir şey yazmaz');

  // 4) APPROVED talep ile GEÇER
  storage.update(d => {
    d.approvalRequests = [
      { id: 'req-ok', tenantId: A, entityType: 'INVOICE', entityId: 'e1', documentNo: 'D1', title: 't', requestedByUserId: 'u', requestedByName: 'U', amount: 1200, currency: 'TRY', status: 'APPROVED', requiredRole: 'OWNER', createdAt: now } as never,
      { id: 'req-exp', tenantId: A, entityType: 'EXPENSE', entityId: 'e2', documentNo: 'G1', title: 't', requestedByUserId: 'u', requestedByName: 'U', amount: 1200, currency: 'TRY', status: 'APPROVED', requiredRole: 'OWNER', createdAt: now } as never,
      { id: 'req-pending', tenantId: A, entityType: 'INVOICE', entityId: 'e3', documentNo: 'D2', title: 't', requestedByUserId: 'u', requestedByName: 'U', amount: 1200, currency: 'TRY', status: 'PENDING', requiredRole: 'OWNER', createdAt: now } as never,
    ];
  });
  // APPROVED + eşleşen onaylanmış talep varsa (entityId/documentNo eşleşmiyor → yine 409):
  // approvalRequestId ile açıkça verilir.
  r = await call('/api/invoices', admin, 'POST', invBody({ approvalRequestId: 'req-ok' }));
  assert.equal(r.status, 200, 'APPROVED taleple fatura yazılır: ' + JSON.stringify(r.body));
  r = await call('/api/v1/invoices', admin, 'POST', invBody({ approvalRequestId: 'req-ok' }));
  assert.equal(r.status, 201, 'v1: ' + JSON.stringify(r.body));
  r = await call('/api/expenses', admin, 'POST', expBody({ approvalRequestId: 'req-exp' }));
  assert.equal(r.status, 200, 'APPROVED taleple gider yazılır: ' + JSON.stringify(r.body));

  // 5) PENDING talep GEÇMEZ; B firmasının APPROVED talebi GEÇMEZ
  r = await call('/api/invoices', admin, 'POST', invBody({ approvalRequestId: 'req-pending' }));
  assert.equal(r.status, 409, 'PENDING talep geçmez');
  storage.update(d => { d.approvalRequests.push({ id: 'req-b', tenantId: B, entityType: 'INVOICE', entityId: 'e9', documentNo: 'D9', title: 't', requestedByUserId: 'u', requestedByName: 'U', amount: 1200, currency: 'TRY', status: 'APPROVED', requiredRole: 'OWNER', createdAt: now } as never); });
  r = await call('/api/invoices', admin, 'POST', invBody({ approvalRequestId: 'req-b' }));
  assert.equal(r.status, 409, 'başka firmanın talebi geçmez');

  // 6) Tenant izolasyonu: B'nin kuralı A'yı etkilemez — B'nin kendi kuralı yok, talep etmeden yazabilir
  storage.update(d => { d.approvalRequests = d.approvalRequests.filter(x => x.id !== 'req-b'); });
  r = await call('/api/v1/approvals/rules', beta, 'POST', { documentType: 'INVOICE', minAmount: 1, maxAmount: 10, approverRole: 'OWNER' });
  assert.equal(r.status, 201);
  r = await call('/api/v1/approvals/rules', admin);
  assert.equal(r.body.rules.length, 2, 'A yalnız kendi kurallarını görür (INVOICE + EXPENSE)');
  // 7) Kural silinince eski davranış geri gelir
  r = await call(`/api/v1/approvals/rules/${ruleId}`, admin, 'DELETE');
  assert.equal(r.status, 200);
  r = await call('/api/invoices', admin, 'POST', invBody());
  assert.equal(r.status, 200, 'kural silinince talep gerekmez');
  r = await call(`/api/v1/approvals/rules/${expRuleId}`, admin, 'DELETE');
  assert.equal(r.status, 200);
  r = await call('/api/expenses', admin, 'POST', expBody());
  assert.equal(r.status, 200, 'gider kuralı silinince talep gerekmez');

  console.log('Approval flow: rule CRUD + validation, match by amount/order, gate on invoice (legacy+v1) and expense (409 without writes), APPROVED-only pass, tenant isolation PASS.');
} finally {
  await new Promise<void>(r => server.close(() => r()));
  ProviderFactory.getProviderForTenant = oldFactory;
  TaxpayerService.checkTaxpayer = oldCheck;
}
