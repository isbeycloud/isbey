/**
 * İŞBEY CLOUD — NİŞ BELGE TÜRLERİ TESTİ (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Geçerli `invoiceSubType` değerleri (IHRAC_KAYITLI, FASON, KONSINYE, NUMUNE,
 *     PROFORMA, DAHILI_SEVK, KUR_FARKI, …) kaydedilir ve aynen döner.
 *  2. Bilinmeyen değer 400 — depoya girmez.
 *  3. Verilmezse alan kayıtta YOK (eklemeli/opsiyonel).
 *  4. Hesap DEĞİŞMEZ: aynı satırda subType'lı ve subType'sız fatura aynı
 *     matrah/KDV/toplam üretir; GİB `invoiceCategory` DEĞİŞMEZ.
 *  5. Tenant izolasyonu: B firması A'nın faturasını görmez.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'invoiceSubTypeTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole invoiceSubTypeTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'subtype-data');

const { storage } = await import('../db/storage');
const { ProviderFactory } = await import('../services/providers/providerFactory');
const { TaxpayerService } = await import('../services/taxpayerService');
const oldFactory = ProviderFactory.getProviderForTenant;
const oldCheck = TaxpayerService.checkTaxpayer;
ProviderFactory.getProviderForTenant = (() => ({ provider: { providerId: 'TEST' }, settings: {} })) as typeof oldFactory;
TaxpayerService.checkTaxpayer = (async () => ({ identifier: '0000000000', isEInvoiceUser: false })) as typeof oldCheck;

const { invoicesRouter } = await import('../routes/invoices');
const { invoiceSubTypes, isInvoiceSubType } = await import('../../src/types/invoiceSubType');

const T = 'tnt-sub-a', B = 'tnt-sub-b';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [T, B].map(id => ({ ...db.tenants[0], id, name: id, subdomain: id } as any));
  db.users = [
    { id: 'su', tenantId: T, username: 'su', fullName: 'SU', email: 'a@x', phone: '', role: 'ADMIN', permissions: ['*'], active: true, createdAt: now, updatedAt: now } as any,
    { id: 'sb', tenantId: B, username: 'sb', fullName: 'SB', email: 'b@x', phone: '', role: 'ADMIN', permissions: ['*'], active: true, createdAt: now, updatedAt: now } as any,
  ];
  db.tenantUsers = [
    { id: 'tu1', userId: 'su', tenantId: T, roleSlug: 'company_admin', status: 'active', isOwner: true, joinedAt: now, createdAt: now, updatedAt: now } as any,
    { id: 'tu2', userId: 'sb', tenantId: B, roleSlug: 'company_admin', status: 'active', isOwner: true, joinedAt: now, createdAt: now, updatedAt: now } as any,
  ];
  db.productGroups = [{ id: 'g', tenantId: T, name: 'G', code: 'G' } as any];
  db.warehouses = [{ id: 'w', tenantId: T, name: 'M', code: 'W', isDefault: true } as any];
  db.products = [{ id: 'p', tenantId: T, barcode: '1', code: 'S', name: 'U', groupId: 'g', unit: 'Adet', purchasePrice: 60, salePrice: 100, vatRate: 20, criticalStock: 5, currentStock: 1000, warehouseId: 'w', active: true, createdAt: now, updatedAt: now } as any];
  db.customers = [{ id: 'c', tenantId: T, code: 'C', type: 'CUSTOMER', title: 'M', taxNumber: '0000000000', phone: '1', riskLimit: 1, maturityDays: 30, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as any];
  db.invoices = [];
  db.stockMovements = [{ id: 'sm-0', tenantId: T, productId: 'p', productCode: 'S', productName: 'U', warehouseId: 'w', documentNo: 'DEV', documentType: 'ADJUSTMENT', movementType: 'COUNT_ADJUSTMENT', quantity: 1000, direction: 'IN', unitPrice: 60, totalAmount: 60000, date: '2026-01-01', userId: 'su', createdAt: now } as any];
  db.currentTransactions = [];
});

const app = express();
app.use(express.json());
app.use('/api/invoices', invoicesRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const tokenA = tok('su', T), tokenB = tok('sb', B);
const H = (t = tokenA) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });
const govde = (extra: Record<string, unknown> = {}) => ({
  type: 'SALES', customerId: 'c', date: '2026-12-17',
  items: [{ productId: 'p', quantity: 1, unitPrice: 100 }],
  ...extra,
});
const post = async (body: unknown, t = tokenA) => {
  const r = await fetch(`${base}/api/invoices`, { method: 'POST', headers: H(t), body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) as any };
};

try {
  // 1. her geçerli alt tür kabul edilir
  for (const [code] of invoiceSubTypes) {
    const r = await post(govde({ invoiceSubType: code }));
    assert.equal(r.status, 200, `${code} kabul edilmeli: ${JSON.stringify(r.body)}`);
    if (code === 'NORMAL') assert.equal(r.body.invoice.invoiceSubType, 'NORMAL');
    else assert.equal(r.body.invoice.invoiceSubType, code, `${code} aynen saklanmalı`);
  }
  // 2. bilinmeyen değer 400
  for (const bad of ['XYZ', 'konsinye', 'Fason', 123]) {
    const r = await post(govde({ invoiceSubType: bad }));
    assert.equal(r.status, 400, `"${bad}" reddedilmeli`);
  }
  // 3. verilmezse alan YOK
  const r0 = await post(govde());
  assert.equal(r0.status, 200);
  assert.equal('invoiceSubType' in r0.body.invoice, false, 'verilmesez alan yok');
  // 4. hesap değişmez + GİB kategorisi değişmez
  const rN = await post(govde({ invoiceSubType: 'FASON' }));
  assert.equal(rN.body.invoice.invoiceCategory, 'SATIS', 'GİB tipi DEĞİŞMEZ');
  assert.equal(rN.body.invoice.subTotal, 100, 'matrah');
  assert.equal(rN.body.invoice.totalVat, 20, 'KDV');
  assert.equal(rN.body.invoice.grandTotal, 120, 'toplam');
  assert.equal(r0.body.invoice.grandTotal, rN.body.invoice.grandTotal, 'subType hesabı değiştirmez');
  // 5. tenant izolasyonu: B, A faturasını göremiyor (v1 detay rotası ayrı; en azından list yok)
  const listB = await fetch(`${base}/api/invoices`, { headers: { Authorization: `Bearer ${tokenB}` } });
  const jB = await listB.json().catch(() => ({})) as any;
  const invB = (jB.invoices || []).filter((i: any) => i.tenantId === T);
  assert.equal(invB.length, 0, 'B firması A faturalarını görmez');

  console.log('Invoice sub-types: valid codes stored, unknown 400, absent by default, totals and GİB category unchanged, tenant isolation PASS.');
} finally {
  await new Promise<void>(r => server.close(() => r()));
  ProviderFactory.getProviderForTenant = oldFactory;
  TaxpayerService.checkTaxpayer = oldCheck;
}
