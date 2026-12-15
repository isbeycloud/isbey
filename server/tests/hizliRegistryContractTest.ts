import assert from 'node:assert/strict';
import axios from 'axios';
import { HizliConnectService as H } from '../services/hizliConnectService';
import { findCustomerInGibRegistries } from '../services/gibUserList';
import { invalidateTenant } from '../services/hizliTenantCredentialRegistry';

const original = axios.get;
const calls: string[] = [];
let response: (url: string) => unknown;
axios.get = (async (url: string) => { calls.push(url); return { data: response(url) }; }) as typeof axios.get;
const vkn = '1681136628';
const user = (alias: string) => ({ Identifier: vkn, Title: 'Fixture company', Alias: alias });
try {
  response = url => ({ IsSucceeded: true, gibUserLists: [user(url.includes('Type=PK') ? 'urn:mail:pk@example.test' : 'urn:mail:gb@example.test')] });
  const result = await H.checkGibUser(vkn, 'fixture-token', true);
  assert.equal(result.success, true); assert.equal(result.isEInvoiceUser, true);
  assert.equal(result.aliasPk, 'urn:mail:pk@example.test'); assert.equal(result.aliasGb, 'urn:mail:gb@example.test');
  assert.equal(calls.length, 2); assert.ok(calls.every(u => u.includes('Identifier=' + vkn) && !u.includes('Type=VKN_TCKN')));
  response = () => ({ IsSucceeded: true, gibUserLists: [] });
  assert.equal((await H.checkGibUser(vkn, '', true)).isEInvoiceUser, false);
  const negative = { IsSucceeded: false, Message: `${vkn} Vergi Kimlik Numarası e-Fatura Mükellefi Değil!` };
  response = () => negative;
  assert.equal((await H.checkGibUser(vkn, '', true)).success, true);
  assert.equal((await H.checkGibUser(vkn, '', true)).isEInvoiceUser, false);
  for (const status of [400, 422]) {
    response = () => { throw { response: { status, data: negative } }; };
    const checked = await H.checkGibUser(vkn, '', true);
    assert.equal(checked.success, true); assert.equal(checked.isEInvoiceUser, false);
  }
  for (const status of [401, 403, 429, 500, 503]) {
    response = () => { throw { response: { status, data: negative } }; };
    assert.equal((await H.checkGibUser(vkn, '', true)).success, false);
  }
  response = () => ({ ...negative, Message: '1234567890 Vergi Kimlik Numarası e-Fatura Mükellefi Değil!' });
  assert.equal((await H.checkGibUser(vkn, '', true)).success, false);
  response = url => url.includes('Type=PK') ? negative : { IsSucceeded: true, gibUserLists: [user('urn:mail:gb@example.test')] };
  assert.equal((await H.checkGibUser(vkn, '', true)).success, false);
  response = () => ({ ...negative, Message: `Token hatası: ${negative.Message}` });
  assert.equal((await H.checkGibUser(vkn, '', true)).success, false);
  for (const bad of [{ IsSucceeded: false, gibUserLists: [] }, {}, { IsSucceeded: true, gibUserLists: [null] },
    { IsSucceeded: true, gibUserLists: [{ ...user('urn:mail:pk@example.test'), Identifier: '1234567890' }] },
    { IsSucceeded: true, gibUserLists: [user('')] }]) {
    response = () => bad;
    assert.equal((await H.checkGibUser(vkn, '', true)).success, false);
  }
  response = url => { if (url.includes('Type=GB')) throw new Error('fixture outage'); return { IsSucceeded: true, gibUserLists: [] }; };
  assert.equal((await H.checkGibUser(vkn, '', true)).success, false);
  response = () => ({ IsSucceeded: true, gibUserLists: [user('urn:mail:first@example.test'), user('urn:mail:second@example.test')] });
  assert.equal((await H.checkGibUser(vkn, '', true)).aliasPk, '');
  response = () => ({ IsSucceeded: true, Prefix: ['BTE', 'BTF'] });
  assert.deepEqual((await H.getPrefixCodeList(1, '', true)).list, ['BTE', 'BTF']);
  response = () => ({ IsSucceeded: false, Prefix: ['BTE'] });
  assert.equal((await H.getPrefixCodeList(1, '', true)).success, false);
  response = () => ({ IsSucceeded: false, Message: 'Invalid prefix' });
  assert.equal((await H.getLastInvoiceIdAndDate(1, 'BTE', '', true)).success, false);
  response = () => ({ IsSucceeded: true, InvoiceId: 'BTE2026000000137', NextDocumentId: 'BTE2026000000138' });
  assert.equal((await H.getLastInvoiceIdAndDate(1, 'BTE2026', '', true)).success, true);
  console.log('PASS: mailbox query parameters, provider failures, company isolation, ambiguous aliases and prefix response contract.');
} finally { axios.get = original; }

const fallbackEnv = {
  GIB_USER_LIST_URL: '', HIZLI_BILISIM_ALLOW_PROD: 'true', HIZLI_BILISIM_IS_TEST_MODE: 'false',
  HIZLI_BILISIM_VKN: vkn, HIZLI_BILISIM_API_KEY: 'fixture', HIZLI_BILISIM_SECRET_KEY: 'fixture',
  HIZLI_BILISIM_WS_USERNAME: 'fixture', HIZLI_BILISIM_WS_PASSWORD: 'fixture',
};
const savedEnv = new Map(Object.keys(fallbackEnv).map(key => [key, process.env[key]]));
const { utilEncrypt, login, checkGibUser } = H;
try {
  Object.assign(process.env, fallbackEnv);
  H.utilEncrypt = async () => ({ success: true, hashedUsername: 'fixture', hashedPassword: 'fixture' });
  H.login = async () => ({ success: true, token: 'registry-token', message: 'ok', vkn });
  H.checkGibUser = (async (identifier: string, token: string, isTest: boolean) => {
    assert.equal(identifier, vkn);
    assert.equal(token, 'registry-token');
    assert.equal(isTest, false);
    return { success: true, isEInvoiceUser: true, title: 'Fixture company', aliasPk: '', aliasGb: '', message: 'ok' };
  }) as typeof H.checkGibUser;
  assert.deepEqual(await findCustomerInGibRegistries(vkn), {
    taxpayer: { identifier: vkn, title: 'Fixture company' }, source: 'HIZLI',
  });
  invalidateTenant('gib-public-registry');
  H.login = async () => ({ success: true, token: 'wrong-company-token', message: 'ok', vkn: '1352523310' });
  await assert.rejects(findCustomerInGibRegistries(vkn), { status: 502 });
  console.log('PASS: customer registry fallback uses the isolated configured account and checks the login identity.');
} finally {
  invalidateTenant('gib-public-registry');
  H.utilEncrypt = utilEncrypt;
  H.login = login;
  H.checkGibUser = checkGibUser;
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
