import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import express from 'express';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.DATABASE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-garanti-')), 'database.json');
process.env.ISBEY_DATA_DIR = path.dirname(process.env.DATABASE_PATH);
const { storage } = await import('../db/storage');
const { generateToken } = await import('../routes/auth');
const { migrateMemberships } = await import('../security/memberships');
const { packageCheckoutRouter } = await import('../routes/v1/package-checkout');
const { defaultDeny } = await import('../middleware/securityGate');
const { v1CheckoutRouter } = await import('../routes/v1/checkout');
const { subscriptionsRouter } = await import('../routes/v1/subscriptions');
const { default: billingRouter } = await import('../routes/v1/billing');
const { creditsRouter } = await import('../routes/v1/credits');
const { paymentsRouter } = await import('../routes/v1/payments');
const { garantiPreparationStatus, garantiRequestHash } = await import('../services/payments/garantiPreparation');
const { PaymentGatewayAdapter } = await import('../services/payments/paymentGatewayAdapter');
const { PaymentProviderFactory, MockPaymentProvider: Faz9Mock, IyzicoPaymentProvider } = await import('../services/faz9/paymentProvider');
const { MockPaymentProvider } = await import('../services/payments/mockPaymentProvider');

storage.update(db => {
  db.tenants = ['a', 'b'].map(id => ({ ...structuredClone(db.tenants[0]), id, status: 'ACTIVE', isArchived: false,
    selectedServicePlanIds: undefined, erpSubscription: undefined, commercialSubscription: undefined }));
  db.users = ['admin', 'owner', 'employee'].map(id => ({ id, username: id, fullName: id, email: `${id}@example.test`, passwordHash: '', active: true,
    role: id === 'admin' ? 'SUPER_ADMIN' : id === 'owner' ? 'COMPANY_ADMIN' : 'SATIS', companyId: 'a', allowedCompanyIds: ['a'], createdAt: new Date().toISOString() }));
  db.tenantUsers = []; migrateMemberships(db);
  db.subscriptionPlans = [{ ...db.subscriptionPlans![0], id: 'plan-a', slug: 'PRO', name: 'Test plan', status: 'ACTIVE',
    currency: 'TRY', monthlyPrice: 123.45, yearlyPrice: 1234.5, activeModules: ['CARI'] }];
});
await storage.runTransaction(() => {});
const tokens = Object.fromEntries(storage.getState().users.map(user => [user.id, generateToken(user, 'a')]));
const app = express(); app.use(express.json({ strict: false })); app.use(express.urlencoded({ extended: false }));
app.use('/package-checkout', packageCheckoutRouter); app.use('/checkout', v1CheckoutRouter);
// Verify the bank callback on its production path through the actual public-route gate.
app.use('/api/v1/package-checkout', defaultDeny, packageCheckoutRouter);
app.use('/subscriptions', subscriptionsRouter); app.use('/billing', billingRouter); app.use('/credits', creditsRouter); app.use('/payments', paymentsRouter);
const server = app.listen(0, '127.0.0.1'); await new Promise<void>(r => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
let checks = 0;
async function call(method: string, route: string, user = 'owner', body?: unknown, expected = 200) {
  const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', ...(tokens[user] ? { Authorization: `Bearer ${tokens[user]}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await response.text();
  assert.ok(response.headers.get('content-type')?.includes('application/json'), `${method} ${route}: HTTP ${response.status}: ${raw.slice(0,300)}`);
  const result = JSON.parse(raw); assert.equal(response.status, expected, `${method} ${route}: ${JSON.stringify(result)}`); checks++; return result;
}
try {
  const before = fs.readFileSync(process.env.DATABASE_PATH, 'utf8');
  const previewBody = { planId: 'plan-a', billingCycle: 'monthly' };
  await call('GET', '/package-checkout/status', '', undefined, 401);
  await call('GET', '/package-checkout/status', 'employee', undefined, 403);
  await call('GET', '/package-checkout/admin/readiness', 'owner', undefined, 403);
  await call('GET', '/package-checkout/admin/readiness', 'admin');
  await call('GET', '/api/v1/package-checkout/status', '', undefined, 401);
  await call('GET', '/api/v1/package-checkout/admin/readiness', 'owner', undefined, 403);
  assert.ok((await call('GET', '/api/v1/package-checkout/documents', '')).documents.length);
  const preview = (await call('POST', '/package-checkout/preview', 'owner', previewBody)).preview;
  assert.equal(preview.tenantId, 'a'); assert.equal(preview.catalogAmount, 123.45); assert.equal(preview.paymentCollected, false);
  assert.equal((await call('POST', '/package-checkout/preview', 'owner', { ...previewBody, billingCycle: 'yearly' })).preview.catalogAmount, 1234.5);
  for (const input of [null, [], { ...previewBody, tenantId: 'b' }, { ...previewBody, amount: 0.01 }, { ...previewBody, cardNumber: 'test' },
    { ...previewBody, billingCycle: 'weekly' }, { ...previewBody, planId: 'missing' }, { ...previewBody, paymentProvider: 'MOCK' }]) {
    await call('POST', '/package-checkout/preview', 'owner', input, 400);
  }
  const env = { GARANTI_MODE: 'TEST', GARANTI_MERCHANT_ID: '12345', GARANTI_TERMINAL_ID: '12345678',
    GARANTI_PROV_USER_ID: 'fixture-user', GARANTI_TERMINAL_USER_ID: 'fixture-terminal', GARANTI_PROVISION_PASSWORD: 'fixture-password',
    GARANTI_STORE_KEY: 'fixture-key', APP_PUBLIC_URL: 'https://example.test' };
  const ready = garantiPreparationStatus(env);
  assert.equal(ready.configurationComplete, true); assert.equal(ready.checkoutAvailable, false);
  assert.ok(ready.setupChecks.every(check => !check.configured));
  const completeSetup = garantiPreparationStatus({ ...env, GARANTI_CHECKOUT_TEST_ENABLED: 'true', PACKAGE_CATALOG_TAX_INCLUDED: 'true',
    PACKAGE_SELLER_TITLE: 'Fixture Seller', PACKAGE_SELLER_REGISTRATION: 'Fixture registration', PACKAGE_SELLER_ADDRESS: 'Fixture address',
    PACKAGE_SELLER_EMAIL: 'seller@example.test', PACKAGE_SELLER_PHONE: 'Fixture phone' });
  assert.ok(completeSetup.setupChecks.every(check => check.configured));
  assert.doesNotMatch(JSON.stringify(completeSetup), /seller@example.test|Fixture address|fixture-password|fixture-key/);
  assert.ok(!JSON.stringify(ready).includes('fixture-password')); assert.ok(!JSON.stringify(ready).includes('fixture-key'));
  for (const key of Object.keys(env)) assert.equal(garantiPreparationStatus({ ...env, [key]: '' }).configurationComplete, false);
  assert.equal(garantiPreparationStatus({ ...env, APP_PUBLIC_URL: 'https://user:pass@example.test' }).configurationComplete, false);
  assert.equal(garantiPreparationStatus({ ...env, GARANTI_MODE: 'PROD' }).checkoutAvailable, false);
  const hashInput = { terminalId: '12345678', provisionPassword: 'fixture-ğİŞ', storeKey: 'fixture-key', orderId: 'TEST-ORDER-1',
    amountMinor: 12345, successUrl: 'https://example.test/return', errorUrl: 'https://example.test/return' };
  // ISO-8859-9 Python hashlib ile bağımsız hesaplanmış sabit vektör.
  assert.equal(garantiRequestHash(hashInput), 'F06F0491DDA64B3C05261B1A771E6CBA68B4098F7E79A97C66DFC844A81BB04FA83AFFAB8DA9C3AB92B29BB89CC54C2FD7690F38584811752BFA66C1E0FEB654');
  for (const invalid of [{ amountMinor: 1.1 }, { amountMinor: 0 }, { terminalId: '123' }, { successUrl: 'http://example.test' }, { provisionPassword: '😀' }]) {
    assert.throws(() => garantiRequestHash({ ...hashInput, ...invalid }));
  }
  assert.throws(() => PaymentProviderFactory.getProvider('UNKNOWN' as never), /desteklenmiyor/);
  for (const mode of ['production', 'staging', 'development']) {
    process.env.NODE_ENV = mode;
    const status = await call('GET', '/package-checkout/status'); assert.equal(status.checkoutAvailable, false);
    await call('POST', '/package-checkout/start', 'owner', { ...previewBody, amount: 1, tenantId: 'b' }, 503);
    for (const route of ['/checkout/pay', '/subscriptions/change', '/billing/upgrade', '/billing/buy-credits', '/credits/purchase']) {
      await call('POST', route, 'admin', { targetPlanSlug: 'PRO', planSlug: 'pro', tenantId: 'b', amount: 0.01, paymentProvider: 'MOCK' }, 503);
      await call('POST', route, '', {}, 401);
      await call('POST', route, 'employee', {}, 403);
    }
    await call('POST', '/payments/webhook', '', { eventType: 'PAYMENT_SUCCESS', amount: 1 }, 503);
    await assert.rejects(PaymentGatewayAdapter.processPayment({} as never), /henüz açık değil/);
    assert.throws(() => PaymentProviderFactory.getProvider(), /henüz açık değil/);
    for (const provider of [new Faz9Mock(), new IyzicoPaymentProvider()]) {
      await assert.rejects(provider.createPayment({} as never), /henüz açık değil/);
      await assert.rejects(provider.checkPayment('test'), /henüz açık değil/);
      await assert.rejects(provider.refundPayment('test'), /henüz açık değil/);
      await assert.rejects(provider.cancelPayment('test'), /henüz açık değil/);
    }
    const mock = new MockPaymentProvider();
    await assert.rejects(mock.createPayment({} as never), /henüz açık değil/);
    await assert.rejects(mock.verifyPayment('test'), /henüz açık değil/);
    await assert.rejects(mock.refundPayment({} as never), /henüz açık değil/);
  }
  assert.equal(fs.readFileSync(process.env.DATABASE_PATH, 'utf8'), before, 'Hazırlık veya kapalı ödeme akışı diskte veri değiştirdi');
  process.env.NODE_ENV = 'test';
  Object.assign(process.env, env, {
    GARANTI_CHECKOUT_TEST_ENABLED: 'true', PACKAGE_CATALOG_TAX_INCLUDED: 'true',
    PACKAGE_SELLER_TITLE: 'Test Hizmetleri A.Ş.', PACKAGE_SELLER_REGISTRATION: 'Test kayıt numarası',
    PACKAGE_SELLER_ADDRESS: 'Test adresi', PACKAGE_SELLER_EMAIL: 'seller@example.test', PACKAGE_SELLER_PHONE: '+90 555 555 55 55',
  });
  delete process.env.PUBLIC_APP_URL;
  assert.equal((await call('GET', '/package-checkout/status')).checkoutAvailable, true);
  const { documents } = await call('GET', '/package-checkout/documents', '');
  assert.equal(documents.length, 4);
  assert.match(JSON.stringify(documents), /Test Hizmetleri/);
  assert.doesNotMatch(JSON.stringify(documents), /fixture-key|fixture-password|owner@example.test/);
  const offer = (await call('POST', '/package-checkout/preview', 'owner', previewBody)).preview;
  assert.equal(offer.priceFinalized, true);
  const startBody = { ...previewBody, quoteId: offer.quote.id, expiresAt: offer.quote.expiresAt, signature: offer.quote.signature,
    preInfoConfirmed: true, agreementAccepted: true };
  await call('POST', '/package-checkout/start', 'owner', { ...startBody, agreementAccepted: false }, 400);
  await call('POST', '/package-checkout/start', 'owner', { ...startBody, amount: 0.01 }, 400);
  await call('POST', '/package-checkout/start', 'owner', { ...startBody, billingCycle: 'yearly' }, 400);
  await call('POST', '/package-checkout/start', 'admin', startBody, 400);
  assert.equal(storage.getState().garantiPackageOrders?.length || 0, 0);

  const handoff = await call('POST', '/package-checkout/start', 'owner', startBody);
  assert.equal(handoff.fields.orderid, offer.quote.id);
  assert.equal(handoff.fields.secure3dsecuritylevel, '3D_OOS_PAY');
  assert.equal(handoff.fields.txnamount, '12345');
  assert.equal(handoff.fields.txncurrencycode, '949');
  assert.equal(handoff.fields.customeremailaddress, 'owner@example.test');
  assert.equal(handoff.url, 'https://sanalposprovtest.garantibbva.com.tr/servlet/gt3dengine');
  assert.doesNotMatch(JSON.stringify(handoff), /fixture-key|fixture-password|cardnumber/i);
  assert.deepEqual(await call('POST', '/package-checkout/start', 'owner', startBody), handoff);
  assert.equal(storage.getState().garantiPackageOrders?.length, 1);
  const orderPath = '/package-checkout/orders/' + offer.quote.id;
  await call('GET', orderPath, 'admin', undefined, 404);
  await call('GET', orderPath, '', undefined, 401);
  assert.equal((await call('GET', orderPath)).order.status, 'PENDING');

  const approval = {
    clientid: env.GARANTI_TERMINAL_ID, oid: offer.quote.id, authcode: '123456', procreturncode: '00', response: 'Approved',
    mdstatus: '1', cavv: 'cavv', eci: '05', md: 'md', rnd: 'abc', mode: 'TEST', terminalmerchantid: env.GARANTI_MERCHANT_ID,
    txntype: 'sales', txncurrencycode: '949', txnamount: '12345',
    hashparams: 'clientid:oid:authcode:procreturncode:response:mdstatus:cavv:eci:md:rnd:',
    hashparamsval: 'ignored',
  } as Record<string, string>;
  approval.hash = createHash('sha512').update(approval.hashparams.slice(0, -1).split(':').map(name => approval[name]).join('') + env.GARANTI_STORE_KEY).digest('hex').toUpperCase();
  const originalFetch = globalThis.fetch;
  let inquiries = 0;
  let bankAmount = '1';
  globalThis.fetch = (async (input, init) => {
    if (input !== 'https://sanalposprovtest.garantibbva.com.tr/VPServlet') return originalFetch(input, init);
    inquiries++;
    const xml = Buffer.from(init?.body as Uint8Array).toString('ascii');
    assert.match(xml, /<Type>orderinq<\/Type>/);
    assert.match(xml, /<Amount>12345<\/Amount><CurrencyCode>949<\/CurrencyCode>/);
    assert.ok(xml.includes(`<OrderID>${offer.quote.id}</OrderID>`));
    assert.doesNotMatch(xml, /fixture-password|fixture-key/i);
    return new Response(`<?xml version="1.0"?><GVPSResponse><Mode>TEST</Mode><Terminal><ID>${env.GARANTI_TERMINAL_ID}</ID><MerchantID>${env.GARANTI_MERCHANT_ID}</MerchantID></Terminal>
      <Order><OrderID>${offer.quote.id}</OrderID><OrderInqResult><AuthCode>123456</AuthCode><AuthAmount>${bankAmount}</AuthAmount></OrderInqResult></Order>
      <Transaction><Response><Code>00</Code><Message>Approved</Message></Response></Transaction></GVPSResponse>`);
  }) as typeof fetch;
  const callback = async (changes: Record<string, string>) => {
    const response = await originalFetch(base + '/api/v1/package-checkout/garanti/callback', {
      method: 'POST', redirect: 'manual', body: new URLSearchParams({ ...approval, ...changes }),
    });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('Location'), '/odeme-sonucu?siparis=' + offer.quote.id);
  };
  try {
    await callback({ hash: '0'.repeat(128) });
    await callback({ txnamount: '1' });
    await callback({ mdstatus: '0' });
    assert.equal(inquiries, 0);
    assert.equal((await call('GET', orderPath)).order.status, 'PENDING');
    await callback({});
    assert.equal((await call('GET', orderPath)).order.status, 'VERIFYING');
    assert.equal(inquiries, 1);
    bankAmount = '12345';
    const verified = (await call('POST', orderPath + '/reconcile')).order;
    assert.equal(verified.status, 'TEST_VERIFIED');
    assert.deepEqual(verified.documents, offer.documents);
    assert.equal(inquiries, 2);
    await callback({});
    assert.equal(inquiries, 2);
    await call('POST', '/package-checkout/start', 'owner', startBody, 400);
  } finally { globalThis.fetch = originalFetch; }
  assert.equal(storage.getState().tenants.find(t => t.id === 'a')?.selectedServicePlanIds, undefined);
  assert.equal(storage.getState().paymentOrders?.length || 0, 0);
  process.env.GARANTI_MODE = 'PROD';
  assert.equal((await call('GET', '/package-checkout/status')).checkoutAvailable, false);
  console.info(`Garanti hazırlığı: ${checks} HTTP kontrolü; hash/yapılandırma/simülasyon kapıları ve veri değişmezliği PASS.`);
} finally {
  process.env.NODE_ENV = 'test';
  await new Promise<void>(resolve => server.close(() => resolve()));
}
