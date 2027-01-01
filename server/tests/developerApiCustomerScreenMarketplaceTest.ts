/**
 * E9 API ANAHTARI + E7 MÜŞTERİ EKRANI + E8 PAZARYERİ DÜRÜSTLÜĞÜ + K1 İHRACAT (2026-12-31)
 * ============================================================================
 * Ölçülenler:
 *  1. E9: X-Api-Key/Bearer ile /api/v1/external çalışır; anahtarsız 401,
 *     yetersiz scope 403, iptal edilmiş anahtar 401; başka firmanın
 *     kaydı listelenemez/görüntülenemez (tenant izolasyonu).
 *  2. E7: customer-screen yalnız kendi carisini döner; başka firmanın
 *     carisi 404, parametresiz 400.
 *  3. E8: GenericMockConnector.sync sahte SUCCESS üretmez (FAILED + 0 kayıt);
 *     Trendyol okuma servisi siparişi normalize eder, eksik kimlikte hata verir.
 *  4. K1: IHRACAT profilinde gümrük beyannamesi UBL'e AdditionalDocumentReference
 *     olarak yazılır; alan yoksa yazılmaz.
 * Ağa ÇIKMAZ: axios taklidi. İZOLASYON: NODE_ENV=test + DATABASE_PATH=<tmp>/developerApiCustomerScreenMarketplaceTest.ts.json
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import axios from 'axios';

const configuredPath = process.env.DATABASE_PATH || '';
if (process.env.NODE_ENV !== 'test' || path.basename(configuredPath) !== 'developerApiCustomerScreenMarketplaceTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/developerApiCustomerScreenMarketplaceTest.ts.json ile çalıştırılabilir.');
}
if (!process.env.ISBEY_DATA_DIR) {
  process.env.ISBEY_DATA_DIR = path.join(path.dirname(configuredPath), 'devapi-data');
}
process.env.JWT_SECRET = process.env.JWT_SECRET || randomBytes(48).toString('hex');
process.env.HIZLI_BILISIM_ALLOW_PROD = 'false';
process.env.HIZLI_BILISIM_IS_TEST_MODE = 'true';

const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { invoicesRouter } = await import('../routes/invoices');
const { v1InvoicesRouter } = await import('../routes/v1/invoices');
const { ApiPlatformService } = await import('../services/faz9/apiPlatformService');
const { GenericMockConnector } = await import('../services/faz9/integrationFramework');
const { fetchTrendyolOrders, validateTrendyolCredentials } = await import('../services/faz9/trendyolOrders');
const { UblInvoiceBuilder } = await import('../services/ubl/ublInvoiceBuilder');
const externalRouter = (await import('../routes/v1/externalApi')).default;
const clientRouter = (await import('../routes/v1/client')).default;
const marketplaceRouter = (await import('../routes/v1/marketplace')).default;
const publicCustomerScreenRouter = (await import('../routes/v1/publicCustomerScreen')).default;
const { createCustomerScreenToken } = await import('../services/customerScreen');
const { BankMatchingService } = await import('../services/bankMatchingService');

const TENANT = 'a';
const OTHER = 'b';

storage.update(state => {
  const template = state.tenants[0];
  state.tenants = ['a', 'b'].map(id => ({ ...template, id, status: 'ACTIVE', isArchived: false, title: `Firma ${id.toUpperCase()}` }));
  state.users = [{ ...state.users[0], id: 'admin-test', role: 'SUPER_ADMIN', active: true, companyId: TENANT }];
  state.customers = [
    { id: 'customer-a', tenantId: TENANT, code: '120.00001', title: 'Müşteri A', type: 'CUSTOMER', email: 'a@ornek.com', taxNumber: '12345678901', phone: '0500', city: 'İstanbul', balance: 7500, currency: 'TRY', active: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    { id: 'customer-b', tenantId: OTHER, code: '120.00002', title: 'Müşteri B', type: 'CUSTOMER', email: 'b@ornek.com', taxNumber: '10987654321', balance: 0, active: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
  ] as any;
  state.invoices = [
    { id: 'inv-a', invoiceNo: 'TSF2026000001', tenantId: TENANT, customerId: 'customer-a', customerTitle: 'Müşteri A', type: 'SALES', status: 'APPROVED', paymentStatus: 'PARTIAL', grandTotal: 1000, paidAmount: 250, currency: 'TRY', date: '2026-12-20', maturityDate: '2027-01-10', items: [] },
    { id: 'inv-b', invoiceNo: 'TSF2026000002', tenantId: OTHER, customerId: 'customer-b', customerTitle: 'Müşteri B', type: 'SALES', status: 'APPROVED', paymentStatus: 'UNPAID', grandTotal: 2000, paidAmount: 0, currency: 'TRY', date: '2026-12-21', items: [] },
  ] as any;
  state.currentTransactions = [
    { id: 'ct-1', tenantId: TENANT, customerId: 'customer-a', date: '2026-12-20', description: 'Fatura TSF2026000001', amount: 1000, type: 'DEBIT', currency: 'TRY' },
  ] as any;
  state.expenses = [];
  state.cashTransactions = [];
  state.bankTransactions = [];
  state.employeeTransactions = [];
  state.checksNotes = [];
  state.emailOutbox = [];
  state.apiKeyCredentials = [];
  state.apiUsageLogs = [];
}, true);

const app = express();
app.use(express.json());
app.use('/api/v1/external', externalRouter);
app.use('/api/invoices', invoicesRouter);
app.use('/api/v1/invoices', v1InvoicesRouter);
app.use((req: any, res: any, next: any) => { req.tenantId = TENANT; req.user = { id: 'admin-test' }; next(); });
app.use('/api/v1/client', clientRouter);
app.use('/api/v1/public/customer-screen', publicCustomerScreenRouter);
app.use('/api/v1/marketplace', marketplaceRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

try {
  // ── E9: API anahtarı zorlaması ───────────────────────────────────────────
  const keyA = await ApiPlatformService.createApiKey({ tenantId: TENANT, applicationId: 'app-test', name: 'Test', scopes: ['customers.read'] });
  assert.ok(keyA.plainSecretKey.startsWith('isb_live_'));

  const noKey = await fetch(`${base}/api/v1/external/me`);
  assert.equal(noKey.status, 401);
  assert.equal(((await noKey.json()) as any).code, 'API_KEY_REQUIRED');

  const me = await fetch(`${base}/api/v1/external/me`, { headers: { 'x-api-key': keyA.plainSecretKey } });
  assert.equal(me.status, 200);
  const meBody: any = await me.json();
  assert.equal(meBody.tenantId, TENANT);
  assert.deepEqual(meBody.scopes, ['customers.read']);

  const customers = await fetch(`${base}/api/v1/external/customers`, { headers: { Authorization: `Bearer ${keyA.plainSecretKey}` } });
  assert.equal(customers.status, 200);
  const customersBody: any = await customers.json();
  assert.equal(customersBody.count, 1);
  assert.equal(customersBody.customers[0].id, 'customer-a');

  const invoicesForbidden = await fetch(`${base}/api/v1/external/invoices`, { headers: { 'x-api-key': keyA.plainSecretKey } });
  assert.equal(invoicesForbidden.status, 403);
  assert.equal(((await invoicesForbidden.json()) as any).code, 'SCOPE_REQUIRED');

  const keyInv = await ApiPlatformService.createApiKey({ tenantId: TENANT, applicationId: 'app-test-2', name: 'Fatura', scopes: ['invoices.read'] });
  const invoices = await fetch(`${base}/api/v1/external/invoices`, { headers: { 'x-api-key': keyInv.plainSecretKey } });
  assert.equal(invoices.status, 200);
  const invoicesBody: any = await invoices.json();
  assert.equal(invoicesBody.count, 1);
  assert.equal(invoicesBody.invoices[0].id, 'inv-a');

  const foreign = await fetch(`${base}/api/v1/external/invoices/inv-b`, { headers: { 'x-api-key': keyInv.plainSecretKey } });
  assert.equal(foreign.status, 404);

  const bogus = await fetch(`${base}/api/v1/external/me`, { headers: { 'x-api-key': 'isb_live_bogus1111111111111111' } });
  assert.equal(bogus.status, 401);

  storage.update(state => {
    const cred = (state.apiKeyCredentials || []).find(k => k.id === keyA.credential.id);
    if (cred) cred.isRevoked = true;
  }, true);
  const revoked = await fetch(`${base}/api/v1/external/me`, { headers: { 'x-api-key': keyA.plainSecretKey } });
  assert.equal(revoked.status, 401);

  // ── E7: Müşteri ekranı ───────────────────────────────────────────────────
  const screenRes = await fetch(`${base}/api/v1/client/customer-screen?customerId=customer-a`);
  assert.equal(screenRes.status, 200);
  const screen: any = await screenRes.json();
  assert.equal(screen.customer.title, 'Müşteri A');
  assert.equal(screen.openItems.receivable, 750);
  assert.equal(screen.invoices.length, 1);
  assert.equal(screen.invoices[0].invoiceNo, 'TSF2026000001');
  assert.equal(screen.movements.length, 1);

  const foreignScreen = await fetch(`${base}/api/v1/client/customer-screen?customerId=customer-b`);
  assert.equal(foreignScreen.status, 404);
  const missingParam = await fetch(`${base}/api/v1/client/customer-screen`);
  assert.equal(missingParam.status, 400);

  // ── E8: Stub dürüstlüğü + Trendyol okuma ─────────────────────────────────
  const connector = new GenericMockConnector('trendyol', TENANT);
  const job = await connector.sync('INCOMING');
  assert.equal(job.status, 'FAILED');
  assert.equal(job.recordsProcessed, 0);
  assert.match(job.errorMessage || '', /sahte başarı üretilmez/);

  assert.equal(validateTrendyolCredentials({ sellerId: '1' }).ok, false);
  await assert.rejects(fetchTrendyolOrders({ sellerId: '', apiKey: '', apiSecret: '' } as any), /zorunludur/);

  const originalGet = axios.get;
  let seenUrl = '';
  let seenHeaders: any = {};
  axios.get = (async (url: string, config: any) => {
    seenUrl = url; seenHeaders = config?.headers || {};
    return { data: { content: [{ id: 987, orderNumber: 'TY2026001', customerFirstName: 'Ali', customerLastName: 'Veli', customerEmail: 'ali@ornek.com', status: 'Created', currencyCode: 'TRY', totalPrice: 250, createdDate: '2026-12-31', lines: [{ barcode: '8691111', productName: 'Test Ürün', quantity: 2, price: 125 }] }], totalPages: 1 } };
  }) as typeof axios.get;
  try {
    const result = await fetchTrendyolOrders({ sellerId: '12345', apiKey: 'api-key-x', apiSecret: 'secret-y' }, { page: 0, size: 10 });
    assert.match(seenUrl, /stores\/12345\/orders/);
    assert.equal(seenHeaders['api-key'], 'api-key-x');
    assert.equal(result.orders.length, 1);
    assert.equal(result.orders[0].orderNumber, 'TY2026001');
    assert.equal(result.orders[0].customer.title, 'Ali Veli');
    assert.equal(result.orders[0].lines[0].barcode, '8691111');
    assert.equal(result.orders[0].total, 250);

    const httpRes = await fetch(`${base}/api/v1/marketplace/trendyol/orders`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: '12345', apiKey: 'api-key-x', apiSecret: 'secret-y' }),
    });
    assert.equal(httpRes.status, 200);
    const httpBody: any = await httpRes.json();
    assert.equal(httpBody.count, 1);
  } finally {
    axios.get = originalGet;
  }

  // ── K1: e-İhracat gümrük referansı ───────────────────────────────────────
  const baseInvoice: any = {
    id: 'inv-exp', invoiceNo: 'IHR2026000001', date: '2026-12-05', type: 'SALES', currency: 'TRY',
    items: [{ productName: 'Makine', productCode: 'M1', quantity: 1, unitPrice: 100, lineTotal: 100, vatRate: 0, vatAmount: 0, unit: 'Adet' }],
    subTotal: 100, totalVat: 0, grandTotal: 100, invoiceProfile: 'IHRACAT',
  };
  const tenant: any = { title: 'Test Firma A.Ş.', taxNumber: '9998887776', city: 'İstanbul', district: 'Merkez', taxOffice: 'Merkez VD' };
  const customer: any = { title: 'Foreign Buyer GmbH', taxNumber: '12345678901', city: 'Berlin', district: 'Berlin', taxOffice: 'Berlin VD' };
  const uuid = '11111111-2222-4333-8444-555555555555';

  const withCustoms = UblInvoiceBuilder.buildXml({ invoice: { ...baseInvoice, customsDeclarationNo: 'GB2026000001' }, tenant, customer, uuid, profile: 'IHRACAT' } as any);
  assert.ok(withCustoms.includes('<cbc:ProfileID>IHRACAT</cbc:ProfileID>'));
  assert.ok(withCustoms.includes('GB2026000001'), 'gümrük beyannamesi XML\'de olmalı');
  assert.ok(withCustoms.includes('Gümrük Beyannamesi'));

  const withoutCustoms = UblInvoiceBuilder.buildXml({ invoice: baseInvoice, tenant, customer, uuid, profile: 'IHRACAT' } as any);
  assert.ok(!withoutCustoms.includes('Gümrük Beyannamesi'), 'alan yoksa referans yazılmamalı');

  // ── K1b: e-İhracat alanları HTTP kayıt zincirinden geçmeli (bağımsız bulgu) ──
  storage.update(state => {
    const customer = (state.customers || []).find(c => c.id === 'customer-a') as any;
    if (customer) customer.taxNumber = ''; // mükellefiyet sorgusundan kaçın (ağ yok)
    state.warehouses = [{ id: 'wh-a', tenantId: TENANT, code: 'WH-A', name: 'Test Deposu', isDefault: true, active: true, createdAt: '2026-01-01T00:00:00.000Z' } as any];
    state.products = [{ id: 'prd-a', tenantId: TENANT, code: 'IHRA-1', name: 'İhracat Ürünü', unit: 'Adet', purchasePrice: 50, salePrice: 100, vatRate: 0, currentStock: 10, stock: 10, criticalStock: 0, warehouseId: 'wh-a', active: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } as any];
  }, true);
  const invToken = generateToken(storage.getState().users[0] as any, TENANT);
  for (const [route, status] of [['/api/invoices', 200], ['/api/v1/invoices', 201]] as const) {
    const create = async (customsDeclarationNo: string, buyerCountryCode: string) => {
      const response = await fetch(`${base}${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${invToken}` },
        body: JSON.stringify({
          type: 'SALES', customerId: 'customer-a', warehouseId: 'wh-a', date: '2026-12-28',
          invoiceProfile: 'IHRACAT', customsDeclarationNo, buyerCountryCode,
          items: [{ productId: 'prd-a', quantity: 1, unitPrice: 100, vatRate: 0, exemptionReasonCode: '351' }],
        }),
      });
      assert.equal(response.status, status, await response.clone().text());
      const { invoice } = await response.json() as any;
      const disk = JSON.parse(readFileSync(configuredPath, 'utf8'));
      const saved = disk.invoices.find((i: any) => i.id === invoice.id && i.tenantId === TENANT);
      assert.ok(saved, `${route}: kayıt diskte bulunmalı`);
      return { invoice, saved };
    };
    const { invoice, saved } = await create('  GB2026000001  ', ' de ');
    for (const row of [invoice, saved]) {
      assert.equal(row.invoiceProfile, 'IHRACAT');
      assert.equal(row.customsDeclarationNo, 'GB2026000001');
      assert.equal(row.buyerCountryCode, 'DE');
    }
    const xml = UblInvoiceBuilder.buildXml({ invoice: saved, tenant, customer, uuid });
    assert.ok(xml.includes('<cbc:ID>GB2026000001</cbc:ID>'));
    const buyer = xml.split('<cac:AccountingCustomerParty>')[1].split('</cac:AccountingCustomerParty>')[0];
    assert.ok(buyer.includes('<cbc:IdentificationCode>DE</cbc:IdentificationCode>'));
    assert.ok(buyer.includes('<cbc:Name>Almanya</cbc:Name>'));
    const invalid = await create('   ', 'ZZ');
    for (const row of [invalid.invoice, invalid.saved]) {
      assert.equal(row.customsDeclarationNo, undefined);
      assert.equal(row.buyerCountryCode, undefined);
    }
    console.log(`PASS: ${route} ihracat yanıtı, disk kaydı, alıcı ülkesi ve gümrük referansı`);
  }

  // ── E7b: Paylaşılan salt-okunur bağlantı ─────────────────────────────────
  const secret = process.env.JWT_SECRET!;
  const pubToken = createCustomerScreenToken(TENANT, 'customer-a', secret, 7);
  const pubRes = await fetch(`${base}/api/v1/public/customer-screen/${pubToken}`);
  assert.equal(pubRes.status, 200);
  const pubBody: any = await pubRes.json();
  assert.equal(pubBody.customer.title, 'Müşteri A');
  const tampered = pubToken.slice(0, -1) + (pubToken.endsWith('A') ? 'B' : 'A');
  assert.equal((await fetch(`${base}/api/v1/public/customer-screen/${tampered}`)).status, 401);
  const expiredToken = createCustomerScreenToken(TENANT, 'customer-a', secret, -1);
  assert.equal((await fetch(`${base}/api/v1/public/customer-screen/${expiredToken}`)).status, 401);

  // ── E8b: Trendyol siparişi faturaya çevirme ──────────────────────────────
  storage.update(state => {
    state.products = [...(state.products || []), { id: 'prd-ty', tenantId: TENANT, code: 'TY-1', barcode: '8691111', name: 'Trendyol Ürünü', unit: 'Adet', purchasePrice: 80, salePrice: 125, vatRate: 20, currentStock: 10, stock: 10, criticalStock: 0, warehouseId: 'wh-a', active: true, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } as any];
  }, true);
  const originalGet2 = axios.get;
  let tyOrder: any = { id: 555, orderNumber: 'TY2026001', customerFirstName: 'Ali', customerLastName: 'Veli', status: 'Created', currencyCode: 'TRY', totalPrice: 250, createdDate: '2026-12-31', lines: [{ barcode: '8691111', productName: 'Trendyol Ürünü', quantity: 2, price: 125 }] };
  axios.get = (async () => ({ data: { content: [tyOrder], totalPages: 1 } })) as typeof axios.get;
  try {
    const importRes = await fetch(`${base}/api/v1/marketplace/trendyol/orders/import`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: '12345', apiKey: 'api-key-x', apiSecret: 'secret-y', orderNumber: 'TY2026001', customerId: 'customer-a', warehouseId: 'wh-a' }),
    });
    assert.equal(importRes.status, 201, await importRes.clone().text());
    const importBody: any = await importRes.json();
    assert.ok(String(importBody.invoice.notes || '').includes('TRENDYOL:TY2026001'));
    // Satır fiyatı KDV dahil geldiği için nete çevrilir: toplam kuruşu kuruşuna 250 TL olmalı.
    assert.equal(importBody.invoice.grandTotal, 250, `fatura toplamı siparişle birebir mutabık olmalı: ${importBody.invoice.grandTotal}`);
    assert.equal((storage.getState().products || []).find((pr: any) => pr.id === 'prd-ty')?.currentStock, 8);

    const dupRes = await fetch(`${base}/api/v1/marketplace/trendyol/orders/import`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: '12345', apiKey: 'api-key-x', apiSecret: 'secret-y', orderNumber: 'TY2026001', customerId: 'customer-a', warehouseId: 'wh-a' }),
    });
    assert.equal(dupRes.status, 409);

    tyOrder = { ...tyOrder, orderNumber: 'TY2026002', lines: [{ barcode: 'YOK-999', productName: 'Bilinmeyen', quantity: 1, price: 10 }] };
    const missRes = await fetch(`${base}/api/v1/marketplace/trendyol/orders/import`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: '12345', apiKey: 'api-key-x', apiSecret: 'secret-y', orderNumber: 'TY2026002', customerId: 'customer-a', warehouseId: 'wh-a' }),
    });
    assert.equal(missRes.status, 422);

    // Tutar mutabakatı: sipariş toplamı uymazsa fatura üretilmez (422).
    tyOrder = { ...tyOrder, orderNumber: 'TY2026003', totalPrice: 999, lines: [{ barcode: '8691111', productName: 'Trendyol Ürünü', quantity: 2, price: 125 }] };
    const mismatchRes = await fetch(`${base}/api/v1/marketplace/trendyol/orders/import`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: '12345', apiKey: 'api-key-x', apiSecret: 'secret-y', orderNumber: 'TY2026003', customerId: 'customer-a', warehouseId: 'wh-a' }),
    });
    assert.equal(mismatchRes.status, 422);
    const mismatchBody: any = await mismatchRes.json();
    assert.equal(mismatchBody.code, 'AMOUNT_MISMATCH');

    // Önek kontrolü: TY202600, TY2026001'den farklı sipariştir; 409 almamalı.
    tyOrder = { ...tyOrder, orderNumber: 'TY202600', totalPrice: 250 };
    const prefixRes = await fetch(`${base}/api/v1/marketplace/trendyol/orders/import`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: '12345', apiKey: 'api-key-x', apiSecret: 'secret-y', orderNumber: 'TY202600', customerId: 'customer-a', warehouseId: 'wh-a' }),
    });
    assert.equal(prefixRes.status, 201, await prefixRes.clone().text());
    const prefixDupRes = await fetch(`${base}/api/v1/marketplace/trendyol/orders/import`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: '12345', apiKey: 'api-key-x', apiSecret: 'secret-y', orderNumber: 'TY202600', customerId: 'customer-a', warehouseId: 'wh-a' }),
    });
    assert.equal(prefixDupRes.status, 409);

    // Sipariş toplamı sıfır/eksikse fatura üretilmez (422 ORDER_TOTAL_MISSING).
    tyOrder = { ...tyOrder, orderNumber: 'TY2026004', totalPrice: 0 };
    const zeroTotalRes = await fetch(`${base}/api/v1/marketplace/trendyol/orders/import`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: '12345', apiKey: 'api-key-x', apiSecret: 'secret-y', orderNumber: 'TY2026004', customerId: 'customer-a', warehouseId: 'wh-a' }),
    });
    assert.equal(zeroTotalRes.status, 422);
    assert.equal(((await zeroTotalRes.json()) as any).code, 'ORDER_TOTAL_MISSING');

    // Kuruş kesin mutabakat: 299,99 sipariş birebir 299,99 faturalaşmalı.
    tyOrder = { ...tyOrder, orderNumber: 'TY29999X', totalPrice: 299.99, lines: [{ barcode: '8691111', productName: 'Trendyol Ürünü', quantity: 1, price: 249.99 }] };
    const exactRes = await fetch(`${base}/api/v1/marketplace/trendyol/orders/import`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: '12345', apiKey: 'api-key-x', apiSecret: 'secret-y', orderNumber: 'TY29999X', customerId: 'customer-a', warehouseId: 'wh-a' }),
    });
    assert.equal(exactRes.status, 201, await exactRes.clone().text());
    const exactBody: any = await exactRes.json();
    assert.equal(exactBody.invoice.grandTotal, 299.99);

    // Kuruş kesin mutabakat: 125,01 toplamı bu KDV oranında kuruşuna tutturulamazsa reddedilmeli.
    tyOrder = { ...tyOrder, orderNumber: 'TY12501X', totalPrice: 125.01, lines: [{ barcode: '8691111', productName: 'Trendyol Ürünü', quantity: 1, price: 125 }] };
    const kurusRes = await fetch(`${base}/api/v1/marketplace/trendyol/orders/import`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sellerId: '12345', apiKey: 'api-key-x', apiSecret: 'secret-y', orderNumber: 'TY12501X', customerId: 'customer-a', warehouseId: 'wh-a' }),
    });
    assert.equal(kurusRes.status, 422);
    assert.equal(((await kurusRes.json()) as any).code, 'AMOUNT_MISMATCH');
    assert.ok(!(storage.getState().invoices || []).some((i: any) => String(i.notes || '').includes('TRENDYOL:TY12501X')), '125,01 için fatura üretilmemeli');
  } finally {
    axios.get = originalGet2;
  }

  // ── Banka: yalnız-tutar önerisi ──────────────────────────────────────────
  storage.update(state => {
    (state.invoices as any[]).push({ id: 'inv-amt', invoiceNo: 'TSF2026000777', tenantId: TENANT, customerId: 'customer-a', customerTitle: 'Müşteri A', type: 'SALES', status: 'APPROVED', paymentStatus: 'UNPAID', grandTotal: 777, paidAmount: 0, currency: 'TRY', date: '2026-12-29', items: [] });
    (state.invoices as any[]).push({ id: 'inv-usd', invoiceNo: 'TSF2026000778', tenantId: TENANT, customerId: 'customer-a', customerTitle: 'Müşteri A', type: 'SALES', status: 'APPROVED', paymentStatus: 'UNPAID', grandTotal: 777, paidAmount: 0, currency: 'USD', date: '2026-12-29', items: [] });
    (state as any).bankTransactions = [
      { id: 'btx-amt', tenantId: TENANT, bankAccountId: 'bank-x', amount: 777, date: '2026-12-29', description: 'EFT ile gönderildi', direction: 'IN', type: 'HAVALE_EFT_IN', currency: 'TRY' },
      { id: 'btx-partial', tenantId: TENANT, bankAccountId: 'bank-x', amount: 1000, date: '2026-12-29', description: 'EFT', direction: 'IN', type: 'HAVALE_EFT_IN', currency: 'TRY' },
      { id: 'btx-out', tenantId: TENANT, bankAccountId: 'bank-x', amount: 750, date: '2026-12-29', description: 'Ödeme', direction: 'OUT', type: 'HAVALE_EFT_OUT', currency: 'TRY' },
      { id: 'btx-invno', tenantId: TENANT, bankAccountId: 'bank-x', amount: 777, date: '2026-12-29', description: 'TSF2026000778 numaralı faturaya ödeme', direction: 'IN', type: 'HAVALE_EFT_IN', currency: 'TRY' },
    ];
  }, true);
  const suggestions = await BankMatchingService.analyzeBankTransactions(TENANT);
  const amtSuggestion = suggestions.find(x => x.bankTransaction.id === 'btx-amt');
  assert.ok(amtSuggestion?.match.matchRules?.includes('EXACT_AMOUNT_ONLY_MATCH'), `tutar-only kuralı çalışmalı: ${JSON.stringify(amtSuggestion?.match.matchRules)}`);
  assert.equal(amtSuggestion?.matchedInvoice?.invoiceNo, 'TSF2026000777');
  // Para birimi: USD fatura TL hareketiyle eşleşmemeli (amtSuggestion TRY faturayı buldu).
  const partialSuggestion = suggestions.find(x => x.bankTransaction.id === 'btx-partial');
  assert.ok(partialSuggestion);
  assert.ok(!partialSuggestion.match.matchRules?.some(r => r.includes('AMOUNT')), 'kısmi ödemede tam tutar eşleşmesi olmamalı (açık bakiye 750)');
  const outSuggestion = suggestions.find(x => x.bankTransaction.id === 'btx-out');
  assert.ok(outSuggestion);
  assert.ok(!outSuggestion.match.matchRules?.includes('EXACT_AMOUNT_ONLY_MATCH'), 'çıkış hareketi satış faturasıyla eşleşmemeli');
  assert.ok(!outSuggestion.match.matchRules?.includes('EXACT_AMOUNT_MATCH'), 'çıkış hareketi satış faturasıyla eşleşmemeli');
  // Para birimi: açıklamada USD fatura numarası geçse bile TL hareket o faturayla eşleşemez.
  const invNoSuggestion = suggestions.find(x => x.bankTransaction.id === 'btx-invno');
  assert.ok(invNoSuggestion);
  assert.ok(!invNoSuggestion.match.matchRules?.includes('EXACT_INVOICE_NO_MATCH'), 'USD fatura TL hareketiyle fatura-no eşleşmesi almamalı');
  assert.notEqual(invNoSuggestion.matchedInvoice?.invoiceNo, 'TSF2026000778');

  // ── E9b: OpenAPI şeması ──────────────────────────────────────────────────
  const openapi = JSON.parse(readFileSync('public/openapi.json', 'utf8'));
  assert.equal(openapi.openapi, '3.0.3');
  assert.ok(openapi.paths['/api/v1/external/me']);
  assert.ok(openapi.paths['/api/v1/external/customers']);
  assert.ok(openapi.paths['/api/v1/external/invoices']);
  assert.ok(openapi.paths['/api/v1/external/invoices/{id}']);
  assert.ok(openapi.components.securitySchemes.ApiKeyAuth);

  console.log('E9 API anahtarı + E7 müşteri ekranı + E8 pazaryeri dürüstlüğü/Trendyol + K1 ihracat PASS.');
} finally {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
