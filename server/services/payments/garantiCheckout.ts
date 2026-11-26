import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { DatabaseState, GarantiPackageOrder } from '../../db/schema';
import type { PackageCheckoutPreview, PackageCheckoutResult } from '../../../src/types/packageCheckout';
import { bankBytes, garantiHash, garantiPreparationStatus, garantiRequestHash, previewPackageCheckout } from './garantiPreparation';
import { packageCheckoutDocuments, packageSeller } from './packageCheckoutDocuments';

const bankHost = 'https://sanalposprovtest.garantibbva.com.tr';
const callbackPath = '/api/v1/package-checkout/garanti/callback';
const quoteLifetime = 15 * 60 * 1000;
export const packageOrderIdPattern = /^B360[a-f0-9]{32}$/;
const legalVersion = '2026-11-18.1';

export function bankTestConfig(env: NodeJS.ProcessEnv = process.env) {
  const seller = packageSeller(env);
  if (env.GARANTI_CHECKOUT_TEST_ENABLED !== 'true' || env.GARANTI_MODE !== 'TEST'
    || env.PACKAGE_CATALOG_TAX_INCLUDED !== 'true' || !env.JWT_SECRET
    || !garantiPreparationStatus(env).configurationComplete || !seller.complete) return undefined;
  const origin = new URL((env.PUBLIC_APP_URL || env.APP_PUBLIC_URL)!).origin;
  return {
    terminalId: env.GARANTI_TERMINAL_ID!.trim(), merchantId: env.GARANTI_MERCHANT_ID!.trim(),
    terminalUserId: env.GARANTI_TERMINAL_USER_ID!.trim(), provUserId: env.GARANTI_PROV_USER_ID!.trim(),
    provisionPassword: env.GARANTI_PROVISION_PASSWORD!, storeKey: env.GARANTI_STORE_KEY!, quoteKey: env.JWT_SECRET,
    callbackUrl: origin + callbackPath, seller,
  };
}
type BankConfig = NonNullable<ReturnType<typeof bankTestConfig>>;

function equalsHex(expected: string, actual: unknown) {
  return typeof actual === 'string' && actual.length === expected.length && /^[a-f0-9]+$/i.test(actual)
    && timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'));
}

function sameAmount(value: unknown, amountMinor: number) {
  return typeof value === 'string' && /^\d{1,18}$/.test(value) && Number(value) === amountMinor;
}

function quoteSignature(config: BankConfig, preview: PackageCheckoutPreview, userId: string, id: string, expiresAt: string) {
  return createHmac('sha256', config.quoteKey).update(JSON.stringify([
    legalVersion, config.merchantId, config.terminalId, userId, id, expiresAt, preview.tenantId,
    preview.planId, preview.billingCycle, preview.catalogAmount, preview.documents,
  ])).digest('hex');
}

export function checkoutOffer(db: DatabaseState, tenantId: string, userId: string, selection: unknown, config = bankTestConfig()): PackageCheckoutPreview {
  const preview = previewPackageCheckout(db, tenantId, selection);
  const buyer = db.tenants.find(tenant => tenant.id === tenantId)!;
  const offer: PackageCheckoutPreview = {
    ...preview,
    priceFinalized: !!config,
    checkoutAvailable: !!config,
    message: config ? 'Banka test ortamı açık. Test kartıyla işlem yapabilirsiniz.' : preview.message,
    documents: packageCheckoutDocuments(config?.seller ?? packageSeller(), { preview, buyer, finalPrice: !!config }),
  };
  if (config) {
    const id = 'B360' + randomUUID().replace(/-/g, '');
    const expiresAt = new Date(Date.now() + quoteLifetime).toISOString();
    offer.quote = { id, expiresAt, signature: quoteSignature(config, offer, userId, id, expiresAt) };
  }
  return offer;
}

export function createTestOrder(db: DatabaseState, input: unknown, buyer: { tenantId: string; userId: string; email: string; ip: string }, config: BankConfig) {
  const body = input as Record<string, unknown> | undefined;
  if (!body || Object.keys(body).some(key => !['planId', 'billingCycle', 'quoteId', 'expiresAt', 'signature', 'preInfoConfirmed', 'agreementAccepted'].includes(key))
    || body.preInfoConfirmed !== true || body.agreementAccepted !== true) throw new Error('Ön bilgilendirmeyi ve sözleşmeyi onaylayın.');
  const { quoteId, expiresAt, signature } = body;
  if (typeof quoteId !== 'string' || !packageOrderIdPattern.test(quoteId) || typeof expiresAt !== 'string'
    || !(Date.parse(expiresAt) > Date.now()) || Date.parse(expiresAt) > Date.now() + quoteLifetime) {
    throw new Error('Teklifin süresi doldu. Ödeme ekranını yeniden açın.');
  }
  const offer = checkoutOffer(db, buyer.tenantId, buyer.userId, { planId: body.planId, billingCycle: body.billingCycle }, config);
  if (!equalsHex(quoteSignature(config, offer, buyer.userId, quoteId, expiresAt), signature)) {
    throw new Error('Sipariş bilgileri değişti. Güncel tutarı ve sözleşmeyi yeniden onaylayın.');
  }
  const email = buyer.email.trim();
  const ip = buyer.ip.replace(/^::ffff:/i, '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[\x21-\x7e]{1,64}$/.test(email) || !isIP(ip) || ip.length > 20) {
    throw new Error('Banka için geçerli bir e-posta ve IP adresi gerekli.');
  }
  const previous = db.garantiPackageOrders?.find(order => order.id === quoteId);
  if (previous && (previous.userId !== buyer.userId || previous.tenantId !== buyer.tenantId
    || previous.status !== 'PENDING' || previous.quoteSignature !== signature)) throw new Error('Bu sipariş için banka işlemi zaten başlatıldı.');
  const order: GarantiPackageOrder = previous ?? {
    id: quoteId, tenantId: buyer.tenantId, userId: buyer.userId, planId: offer.planId,
    amountMinor: Math.round(offer.catalogAmount * 100), billingCycle: offer.billingCycle, planName: offer.planName,
    status: 'PENDING', mode: 'TEST', acceptedAt: new Date().toISOString(), documents: offer.documents,
    quoteSignature: signature as string, legalVersion, buyerEmail: email, buyerIp: ip,
    terminalId: config.terminalId, merchantId: config.merchantId,
  };
  const fields = {
    mode: 'TEST', apiversion: '512', secure3dsecuritylevel: '3D_OOS_PAY', orderid: order.id,
    terminalprovuserid: config.provUserId, terminaluserid: config.terminalUserId,
    terminalid: config.terminalId, terminalmerchantid: config.merchantId,
    successurl: config.callbackUrl, errorurl: config.callbackUrl,
    customeremailaddress: order.buyerEmail, customeripaddress: order.buyerIp,
    companyname: config.seller.title, lang: 'tr', refreshtime: '1',
    txntimestamp: order.acceptedAt.replace(/\.\d{3}Z$/, 'Z'), txnamount: String(order.amountMinor),
    txntype: 'sales', txncurrencycode: '949', txninstallmentcount: '',
    secure3dhash: garantiRequestHash({ ...config, orderId: order.id, amountMinor: order.amountMinor,
      successUrl: config.callbackUrl, errorUrl: config.callbackUrl }),
  };
  if (!previous) (db.garantiPackageOrders ??= []).push(order);
  return { url: bankHost + '/servlet/gt3dengine', fields };
}

export function publicOrder(order: GarantiPackageOrder): PackageCheckoutResult {
  const { id, status, planName, billingCycle, amountMinor, acceptedAt, documents } = order;
  return { id, status, planName, billingCycle, amountMinor, acceptedAt, documents };
}

export function signedTestApproval(order: GarantiPackageOrder, body: Record<string, unknown>, config: BankConfig) {
  if (body.oid !== order.id || order.mode !== 'TEST' || order.terminalId !== config.terminalId || order.merchantId !== config.merchantId
    || body.clientid !== order.terminalId || body.procreturncode !== '00' || body.response !== 'Approved'
    || body.mdstatus !== '1' || body.mode !== 'TEST' || body.terminalmerchantid !== order.merchantId
    || body.txntype !== 'sales' || body.txncurrencycode !== '949' || !sameAmount(body.txnamount, order.amountMinor)
    || typeof body.authcode !== 'string' || !/^[A-Za-z0-9]{1,16}$/.test(body.authcode)
    || typeof body.hashparams !== 'string' || body.hashparams.length > 512) return undefined;
  const names = body.hashparams.replace(/:$/, '').split(':');
  const required = ['clientid', 'oid', 'authcode', 'procreturncode', 'response', 'mdstatus'];
  const unique = new Set(names);
  if (unique.size !== names.length || required.some(name => !unique.has(name))
    || names.some(name => !/^[a-z0-9_]{1,40}$/.test(name) || ['hash', 'hashparams', 'hashparamsval'].includes(name)
      || (Object.hasOwn(body, name) && typeof body[name] !== 'string'))) return undefined;
  try {
    const digest = garantiHash('sha512', names.map(name => Object.hasOwn(body, name) ? body[name] : '').join('') + config.storeKey);
    return equalsHex(digest, body.hash) ? body.authcode : undefined;
  } catch { return undefined; }
}

function inquiryRequest(order: GarantiPackageOrder, config: BankConfig) {
  const passwordHash = garantiHash('sha1', config.provisionPassword + '0' + config.terminalId);
  const signature = garantiHash('sha512', order.id + config.terminalId + order.amountMinor + '949' + passwordHash);
  const escape = (value: string) => value.replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]!);
  return '<?xml version="1.0" encoding="iso-8859-9"?><GVPSRequest><Mode>TEST</Mode><Version>512</Version>'
    + `<Terminal><ProvUserID>${escape(config.provUserId)}</ProvUserID><HashData>${signature}</HashData><UserID>${escape(config.terminalUserId)}</UserID>`
    + `<ID>${config.terminalId}</ID><MerchantID>${config.merchantId}</MerchantID></Terminal>`
    + `<Customer><IPAddress>${order.buyerIp}</IPAddress><EmailAddress>${escape(order.buyerEmail)}</EmailAddress></Customer>`
    + `<Order><OrderID>${order.id}</OrderID><GroupID/></Order><Transaction><Type>orderinq</Type><ListPageNum>0</ListPageNum>`
    + `<Amount>${order.amountMinor}</Amount><CurrencyCode>949</CurrencyCode><CardholderPresentCode/><MotoInd>N</MotoInd></Transaction></GVPSRequest>`;
}

export async function verifyTestOrder(order: GarantiPackageOrder, config: BankConfig, request = fetch) {
  if (order.mode !== 'TEST' || order.terminalId !== config.terminalId || order.merchantId !== config.merchantId || !order.bankAuthCode) return false;
  const response = await request(bankHost + '/VPServlet', {
    method: 'POST', headers: { 'Content-Type': 'text/xml; charset=iso-8859-9' },
    body: new Uint8Array(bankBytes(inquiryRequest(order, config))), redirect: 'error', signal: AbortSignal.timeout(8000),
  });
  if (!response.ok || !response.body) return false;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 65536) { await reader.cancel(); return false; }
    chunks.push(value);
  }
  const xml = Buffer.concat(chunks).toString('latin1');
  if (/<!/i.test(xml) || !/^\s*(?:<\?xml[^>]*\?>\s*)?<GVPSResponse>[\s\S]*<\/GVPSResponse>\s*$/.test(xml)) return false;
  const tag = (parent: string, name: string) => {
    const matches = [...parent.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'g'))];
    return matches.length === 1 ? matches[0][1].trim() : '';
  };
  const terminal = tag(xml, 'Terminal');
  const bankOrder = tag(xml, 'Order');
  const inquiry = tag(bankOrder, 'OrderInqResult');
  const result = tag(tag(xml, 'Transaction'), 'Response');
  const mode = tag(xml, 'Mode');
  return (!mode || mode === 'TEST') && tag(terminal, 'ID') === order.terminalId
    && tag(terminal, 'MerchantID') === order.merchantId && tag(bankOrder, 'OrderID') === order.id
    && tag(result, 'Code') === '00' && tag(result, 'Message') === 'Approved'
    && tag(inquiry, 'AuthCode') === order.bankAuthCode && sameAmount(tag(inquiry, 'AuthAmount'), order.amountMinor);
}
