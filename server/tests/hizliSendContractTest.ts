import assert from 'node:assert/strict';
import axios from 'axios';
import { HizliConnectService as H } from '../services/hizliConnectService';
import { setTenantTokenForTest, invalidateTenant } from '../services/hizliTenantCredentialRegistry';
import { validateHizliSendResponse } from '../services/hizliSendContract';
import { storage } from '../db/storage';

const ok = { IsSucceeded: true };
for (const data of [undefined, {}, [], [null], [{ IsSucceeded: false }], [ok, { IsSucceeded: false }], [ok, ok]]) {
  assert.equal(validateHizliSendResponse(data, 1).success, false);
}
assert.equal(validateHizliSendResponse([ok], 1).success, true);
assert.equal(validateHizliSendResponse([ok, { IsSucceeded: false }], 2).success, false);
const originalPost = axios.post;
const originalGet = axios.get;
let calls = 0;
let answer: any = [ok];
let sent: any;
axios.post = (async (_url: string, payload: any, config: any) => {
  calls++; sent = structuredClone(payload);
  assert.equal(config.headers.Authorization, 'Bearer company-token');
  return { data: answer };
}) as typeof axios.post;
// 2026-09-25: 'Otomatik' belge no artık sağlayıcının sırasından çözülür
// (bkz. hizliInvoiceNumberContractTest.ts). Bu testte yalnız o uç taklit edilir.
axios.get = (async (url: string) => {
  if (url.includes('GetGibUserList')) return { data: { IsSucceeded: true, gibUserLists: [{ Identifier: '1234567890', Title: 'Fixture', Alias: url.includes('Type=PK') ? 'urn:mail:pk@example.test' : 'urn:mail:gb@example.test' }] } };
  assert.match(url, /GetLastInvoiceIdAndDate/);
  return { data: { IsSucceeded: true, NextDocumentId: 'BTF2026000000143', Message: 'Başarılı' } };
}) as typeof axios.get;
const settings = { tenantId: 'send-fixture', environment: 'TEST', senderIdentifier: '1681136628', senderAliasGB: 'urn:mail:fixture', defaultInvoicePrefix: 'BTF' } as any;
const customer = { taxNumber: '1234567890' };
const company = { taxNumber: settings.senderIdentifier };
const invoice = { tenantId: settings.tenantId, status: 'DRAFT', hizliModel: {
  invoiceheader: { Prefix: 'BTF', Invoice_ID: 'Otomatik', IssueDate: '2026-09-25' }, customer: { IdentificationID: customer.taxNumber },
  supplier: { supplierParty: { IdentificationID: company.taxNumber } }, invoiceLines: [{ Item_Name: 'Fixture', lineTaxes: [{ Tax_Code: '0015', Tax_Name: 'KDV', Tax_Perc: 20, Tax_Base: 0, Tax_Amnt: 0 }] }],
} };
try {
  setTenantTokenForTest(settings.tenantId, true, 'company-token');
  assert.equal((await H.sendInvoice(invoice, customer, company, { tenantSettings: settings }, 'wrong-global-token')).success, true);
  assert.equal(sent[0].InvoiceModel.invoiceheader.Prefix, 'BTF');
  assert.equal(sent[0].InvoiceModel.invoiceheader.Invoice_ID, 'BTF2026000000143');
  assert.equal(sent[0].SourceUrn, settings.senderAliasGB);
  assert.equal(sent[0].AppType, 1);
  assert.equal(sent[0].DestinationIdentifier, customer.taxNumber);
  assert.equal(sent[0].IsDraft, false);
  const xslt = '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><html><body>Firma Şablonu</body></html></xsl:template></xsl:stylesheet>';
  storage.update(db => { db.documentTemplates = [{ companyId: settings.tenantId, documentType: 'EFATURA', isActive: true, isDefault: true, xsltContent: xslt }] as typeof db.documentTemplates; });
  assert.equal((await H.sendInvoice({ ...invoice, customerCode: customer.taxNumber }, undefined, company, { tenantSettings: settings })).success, true);
  assert.equal(Buffer.from(sent[0].InvoiceModel.invoiceheader.XSLT_Doc, 'base64').toString('utf8'), xslt);
  const beforeMissingCustomer = calls;
  assert.equal((await H.sendInvoice({ ...invoice, customerId: 'missing', customerCode: customer.taxNumber }, undefined, company, { tenantSettings: settings })).success, false);
  assert.equal(calls, beforeMissingCustomer);
  assert.equal(sent[0].tenantId, undefined);
  assert.equal(invoice.hizliModel.invoiceheader.Invoice_ID, 'Otomatik');
  for (const inv of [{ ...invoice, tenantId: 'other' }, { ...invoice, hizliModel: undefined },
    { ...invoice, status: 'CANCELLED' }, { ...invoice, eInvoiceStatus: 'SENT' }]) {
    const before = calls;
    assert.equal((await H.sendInvoice(inv, customer, company, { tenantSettings: settings })).success, false);
    assert.equal(calls, before);
  }
  answer = [{ IsSucceeded: false, Message: 'Rejected' }];
  assert.equal((await H.sendInvoiceModel([invoice.hizliModel], 'company-token', true)).success, false);
  assert.equal((await H.sendDocument([{ XmlContent: '<Invoice/>', DestinationIdentifier: customer.taxNumber }], 'company-token', true)).success, false);
  console.log('PASS: provider acceptance, partial/malformed responses, model payload, tenant token and resend rejection.');
} finally { axios.post = originalPost; axios.get = originalGet; invalidateTenant(settings.tenantId); }
