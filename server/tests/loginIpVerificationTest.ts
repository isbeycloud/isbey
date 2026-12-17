import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import bcrypt from 'bcryptjs';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'loginIpVerificationTest.ts.json') throw Error('İzole test gerekli');
Object.assign(process.env, {
  JWT_SECRET: randomBytes(48).toString('hex'), SMTP_HOST: 'smtp.example.test', SMTP_USER: 'fixture', SMTP_PASS: 'fixture', MAIL_FROM: 'security@example.test',
  WHATSAPP_TENANT_ID: 'test-co', WHATSAPP_PHONE_NUMBER_ID: '123456', WHATSAPP_API_VERSION: 'v23.0',
  WHATSAPP_ACCESS_TOKEN: 'fixture', WHATSAPP_APP_SECRET: 'fixture', WHATSAPP_VERIFY_TOKEN: 'fixture',
  WHATSAPP_LOGIN_TEMPLATE: 'test_login',
});
const { twoFactorPath } = await import('../services/twoFactorAuth');
const { storage } = await import('../db/storage');
const { authRouter } = await import('../routes/auth');
const { default: mobileRouter } = await import('../routes/v1/mobile');
const { __setTestSendMail } = await import('../services/mailService');
const { migrateMemberships } = await import('../security/memberships');
const password = randomBytes(20).toString('hex');
storage.update(db => {
  db.tenants = [{ ...db.tenants[0], id: 'test-co', status: 'ACTIVE', isArchived: false }];
  db.users = ['one', 'two'].map(id => ({ id, username: id, fullName: id, role: 'COMPANY_ADMIN', email: id + '@example.test',
    phone: '05001112233', active: true, passwordHash: bcrypt.hashSync(password, 4), companyId: 'test-co', createdAt: new Date().toISOString() }));
  db.tenantUsers = [];
  migrateMemberships(db);
});
const app = express();
app.set('trust proxy', 'loopback');
app.use(express.json());
app.use('/api/auth', authRouter);
app.use('/api/v1/mobile', mobileRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = 'http://127.0.0.1:' + (server.address() as import('node:net').AddressInfo).port;
const localFetch = globalThis.fetch;
const emails: { to: string; code: string }[] = [];
const messages: any[] = [];
let deliverMail = true, deliverWhatsApp = true;
__setTestSendMail(async mail => {
  emails.push({ to: mail.to, code: (mail.text || '').match(/\b\d{6}\b/)![0] });
  return { success: deliverMail };
});
globalThis.fetch = async (_url, options) => {
  messages.push(JSON.parse(String(options?.body)));
  return Response.json(deliverWhatsApp ? { messages: [{ id: 'test' }] } : {}, { status: deliverWhatsApp ? 200 : 400 });
};
const a = '192.0.2.11', b = '192.0.2.12';
const call = async (ip: string, url: string, data: Record<string, unknown>, cookie = '') => {
  const response = await localFetch(base + '/api/' + url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, cookie },
    body: JSON.stringify(data),
  });
  const body = await response.json();
  if (response.status !== 200) assert.equal(body.token, undefined);
  return { status: response.status, body, cookie: response.headers.get('set-cookie')?.split(';')[0] };
};
const login = (ip: string, cookie?: string, mobile = false) => call(ip, mobile ? 'v1/mobile/auth/login' : 'auth/login',
  { email: 'one@example.test', password, phone: '05009998877' }, cookie);
const resetCooldown = () => {
  const state = JSON.parse(fs.readFileSync(twoFactorPath(), 'utf8'));
  for (const c of state.challenges) c.createdAt -= 61_000;
  fs.writeFileSync(twoFactorPath(), JSON.stringify(state));
};
try {
  fs.writeFileSync(twoFactorPath(), JSON.stringify({
    version: 1, policies: [{ userId: 'one', enabled: true, version: 'v1' }], challenges: [], failures: [],
  }));
  assert.equal((await call(a, 'auth/login', { username: 'one', password: 'wrong' })).status, 401);
  assert.equal(emails.length, 0);
  const first = await login(a);
  assert.equal(first.status, 202);
  assert.deepEqual(first.body.channels, ['email', 'whatsapp']);
  const code = emails[0].code;
  assert.equal(emails[0].to, 'one@example.test');
  assert.equal(messages[0].to, '905001112233');
  assert.equal(messages[0].template.components[0].parameters[0].text, code);
  assert.equal(messages[0].template.components[1].parameters[0].text, code);
  assert.ok(!fs.readFileSync(twoFactorPath(), 'utf8').includes('"' + code + '"'));
  const proof = { challengeId: first.body.challengeId, code };
  const verify = 'auth/two-factor/verify';
  assert.equal((await call(b, verify, proof)).status, 401);
  const confirmed = await call(a, verify, proof);
  assert.ok(confirmed.body.token);
  assert.equal((await call(a, verify, proof)).status, 400);
  const known = await login(a, confirmed.cookie);
  assert.ok(known.body.token);
  assert.equal(messages.length, 1);
  const history = await (await localFetch(base + '/api/auth/recent-logins', {
    headers: { Authorization: 'Bearer ' + known.body.token, 'X-Forwarded-For': a },
  })).json();
  assert.deepEqual(history.logins.map((l: any) => l.ipAddress), [a, a]);
  resetCooldown();
  const mobile = await login(b, confirmed.cookie, true);
  assert.equal(mobile.status, 202);
  assert.deepEqual(mobile.body.channels, ['email', 'whatsapp']);
  assert.equal(messages[1].template.components[0].parameters[0].text, emails[1].code);
  resetCooldown();
  deliverWhatsApp = false;
  const resend = await call(b, 'auth/two-factor/resend', { challengeId: mobile.body.challengeId });
  assert.deepEqual(resend.body.channels, ['email']);
  resetCooldown();
  deliverMail = false;
  assert.equal((await login(a)).status, 503);
  resetCooldown();
  deliverWhatsApp = true;
  const whatsapp = await login(a);
  assert.deepEqual(whatsapp.body.channels, ['whatsapp']);
  storage.update(db => { db.users[0].phone = '05002223344'; });
  assert.equal((await call(a, verify, { challengeId: whatsapp.body.challengeId, code: emails.at(-1)!.code })).status, 401);
  resetCooldown();
  process.env.WHATSAPP_TENANT_ID = 'other';
  const count = messages.length;
  assert.equal((await login(a)).status, 503);
  assert.equal(messages.length, count);
  console.log('Dual-channel IP verification: delivery, account binding, replay, mobile, resend, isolation and login history PASS.');
} finally {
  globalThis.fetch = localFetch;
  server.close();
}
