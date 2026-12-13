import { request as httpRequest } from 'node:http';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import express from 'express';
import bcrypt from 'bcryptjs';
process.env.NODE_ENV = 'test';
Object.assign(process.env, { SMTP_HOST: 'smtp.example.test', SMTP_USER: 'fixture', SMTP_PASS: 'fixture', MAIL_FROM: 'security@example.test' });
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.DATABASE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-mfa-')), 'database.json');
const { storage } = await import('../db/storage');
const { migrateMemberships } = await import('../security/memberships');
const { authRouter, generateToken } = await import('../routes/auth');
const { defaultDeny } = await import('../middleware/securityGate');
const { requireAuth } = await import('../middleware/authGuards');
const { trialDecisionGate } = await import('../middleware/trialGate');
const { default: mobileRouter } = await import('../routes/v1/mobile');
const { __setTestSendMail } = await import('../services/mailService');
const { mfaIpHash, twoFactorPath, twoFactorPolicy } = await import('../services/twoFactorAuth');
const password = 'IsolatedMfaPassword123!';
storage.update(db => {
  db.tenants = ['mfa-a', 'mfa-b'].map(id => ({ ...db.tenants[0], id, status: 'ACTIVE', isArchived: false, selectedServicePlanIds: undefined }));
  db.users = ['owner', 'other', 'trial-user'].map(id => ({ id, username: id, fullName: id, email: `${id}@example.test`, passwordHash: bcrypt.hashSync(password, 4), active: true,
    emailVerified: true, role: id === 'trial-user' ? 'COMPANY_ADMIN' : 'SUPER_ADMIN', companyId: id === 'trial-user' ? 'mfa-b' : 'mfa-a', allowedCompanyIds: id === 'trial-user' ? ['mfa-b'] : ['mfa-a', 'mfa-b'], createdAt: new Date().toISOString() }));
  db.tenantUsers = []; migrateMemberships(db);
});
const original = generateToken(storage.getState().users[0], 'mfa-a');
const otherToken = generateToken(storage.getState().users[1], 'mfa-a');
const trialToken = generateToken(storage.getState().users[2], 'mfa-b');
let rejectMail = false;
const mail: { to: string; text: string }[] = [];
__setTestSendMail(async message => { if (rejectMail) return { success: false }; mail.push({ to: message.to, text: message.text || '' }); return { success: true }; });
const app = express(); app.use(express.json()); app.use(defaultDeny);
app.use('/api', trialDecisionGate);
app.use('/api/auth', authRouter); app.use('/api/v1/mobile', mobileRouter);
app.get('/api/protected', requireAuth, (_req, res) => res.json({ success: true }));
const server = app.listen(0, '127.0.0.1'); await new Promise<void>(r => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
let checks = 0;
function equal(a: unknown, b: unknown, label: string) { assert.deepEqual(a, b, label); checks++; }
async function call(route: string, body?: unknown, token?: string, cookie?: string, ip = '127.0.0.1', forwarded?: string) {
  return new Promise<{ status: number; data: any; cookie?: string; setCookie: string }>((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = httpRequest(new URL(base + route), { localAddress: ip, method: payload === undefined ? 'GET' : 'POST', headers: {
      'Content-Type': 'application/json', ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(cookie ? { Cookie: cookie } : {}),
      ...(forwarded ? { 'X-Forwarded-For': forwarded, 'X-Real-IP': forwarded } : {}),
    } }, res => {
      let raw = ''; res.on('data', b => { raw += b; }); res.on('end', () => {
        try { const setCookie = res.headers['set-cookie']?.[0] || ''; resolve({ status: res.statusCode!, data: JSON.parse(raw), cookie: setCookie.split(';')[0] || undefined, setCookie }); }
        catch (e) { reject(e); }
      });
    }); req.once('error', reject); req.end(payload);
  });
}
const auth = '/api/auth/two-factor', A = '127.0.0.1', B = '127.0.0.2';
const code = () => mail.at(-1)!.text.match(/\b(\d{6})\b/)![1];
const login = (cookie?: string, ip = A, forwarded?: string) => call('/api/auth/login', { username: 'owner', password }, undefined, cookie, ip, forwarded);
function age() { const file = twoFactorPath(), data = JSON.parse(fs.readFileSync(file, 'utf8')); for (const c of data.challenges) c.createdAt -= 61_000; fs.writeFileSync(file, JSON.stringify(data)); }
try {
  equal(mfaIpHash(A), mfaIpHash('::ffff:127.0.0.1'), 'IPv4-mapped canonical identity');
  equal(mfaIpHash('2001:db8::1'), mfaIpHash('2001:0db8:0:0:0:0:0:1'), 'IPv6 canonical identity');
  equal(mfaIpHash(A) === mfaIpHash(B), false, 'Different actual addresses');
  let start = await call(auth + '/settings/start', { password }, original);
  let enabled = await call(auth + '/settings/confirm', { challengeId: start.data.challengeId, code: code(), purpose: 'ENABLE' }, original);
  equal(enabled.status, 200, 'Enrollment');
  assert.match(enabled.setCookie, /HttpOnly/); checks++; assert.match(enabled.setCookie, /SameSite=Strict/); checks++;
  equal(enabled.data.trustToken, undefined, 'Trust secret not exposed in JSON');
  const cookieA = enabled.cookie!, tokenA = enabled.data.token, beforeMail = mail.length;
  let remembered = await login(cookieA);
  equal(remembered.status, 200, 'Same browser and same IP skips code');
  equal(remembered.data.twoFactorRequired, undefined, 'No challenge');
  equal(mail.length, beforeMail, 'No email on remembered login');
  equal((await call('/api/protected', undefined, remembered.data.token)).status, 200, 'Remembered session usable');
  equal((await call('/api/auth/login', { username: 'owner', password: 'wrong' }, undefined, cookieA)).status, 401, 'Trust never replaces password');
  equal((await login(cookieA, A, '203.0.113.50')).status, 200, 'Untrusted forwarding headers cannot alter actual IP');
  const mobile = await call('/api/v1/mobile/auth/login', { email: 'owner@example.test', password, deviceId: 'remembered-mobile' }, undefined, cookieA);
  equal(mobile.status, 200, 'Mobile same-IP proof reuse');
  equal((await call('/api/protected', undefined, mobile.data.token)).status, 200, 'Mobile token has IP proof');
  storage.update(db => { db.mobileDevices.find(d => d.deviceId === 'remembered-mobile')!.isRevoked = true; });
  equal((await call('/api/v1/mobile/auth/login', { email: 'owner@example.test', password, deviceId: 'remembered-mobile' }, undefined, cookieA)).status, 403, 'Remembered MFA cannot bypass revoked device');
  const smtpHost = process.env.SMTP_HOST; delete process.env.SMTP_HOST;
  equal((await login(cookieA)).status, 200, 'Known browser and IP need no SMTP operation');
  equal((await login()).status, 503, 'Unknown browser cannot skip proof during mail outage');
  equal(mail.length, beforeMail, 'Remembered sign-ins do not send mail');
  process.env.SMTP_HOST = smtpHost;
  age();
  let challenge = await login(); equal(challenge.status, 202, 'Same NAT without browser trust still requires proof');
  const proof = await call(auth + '/verify', { challengeId: challenge.data.challengeId, code: code() });
  equal(proof.status, 200, 'New browser proves email');
  const invalidSession = await call('/api/protected', undefined, tokenA, cookieA, B, A);
  equal(invalidSession.status, 401, 'Active token bound to actual source IP');
  equal(invalidSession.data.code, 'TWO_FACTOR_IP_CHANGED', 'IP change explicit');
  assert.match(invalidSession.setCookie, /isbey_mfa_trust=;/); checks++;
  age(); challenge = await login(cookieA, B, A);
  equal(challenge.status, 202, 'Forged XFF cannot keep remembered network');
  const movedCode = code();
  equal((await call(auth + '/verify', { challengeId: challenge.data.challengeId, code: movedCode }, undefined, undefined, A)).status, 401, 'Pending proof is IP bound');
  equal((await call(auth + '/resend', { challengeId: challenge.data.challengeId }, undefined, undefined, A)).status, 401, 'Resend is IP bound');
  const moved = await call(auth + '/verify', { challengeId: challenge.data.challengeId, code: movedCode }, undefined, undefined, B);
  equal(moved.status, 200, 'Correct code on new network');
  const cookieB = moved.cookie!, tokenB = moved.data.token;
  equal((await login(cookieB, B)).status, 200, 'New verified IP remembered');
  equal((await call('/api/protected', undefined, tokenA, cookieA, A)).status, 401, 'Previous network token invalid after new network verification');
  age(); equal((await login(cookieA, A)).status, 202, 'Returning to an old IP requires fresh proof');
  // A different browser at the same IP cannot use an arbitrary or duplicate cookie.
  age(); equal((await login('isbey_mfa_trust=' + 'a'.repeat(64), B)).status, 202, 'Forged trust cookie rejected');
  age(); equal((await login(cookieB + '; ' + cookieB, B)).status, 202, 'Ambiguous duplicate cookies rejected');
  equal((await call(auth + '/settings/start', { password }, tokenB, cookieB, B)).status, 429, 'Settings still use send cooldown, not trust bypass');
  age(); start = await call(auth + '/settings/start', { password }, tokenB, cookieB, B);
  equal(start.data.purpose, 'DISABLE', 'Remembered IP does not skip settings email proof');
  const disabled = await call(auth + '/settings/confirm', { challengeId: start.data.challengeId, code: code(), purpose: 'DISABLE' }, tokenB, cookieB, B);
  equal(disabled.status, 200, 'Disable confirmed');
  equal(JSON.parse(fs.readFileSync(twoFactorPath(), 'utf8')).trustedBrowsers.some((b: { userId: string }) => b.userId === 'owner'), false, 'Disable revokes all browser trust');
  assert.match(disabled.setCookie, /isbey_mfa_trust=;/); checks++;
  age(); start = await call(auth + '/settings/start', { password }, disabled.data.token, undefined, B);
  enabled = await call(auth + '/settings/confirm', { challengeId: start.data.challengeId, code: code(), purpose: 'ENABLE' }, disabled.data.token, undefined, B);
  const freshCookie = enabled.cookie!;
  age(); equal((await login(cookieB, B)).status, 202, 'Re-enrollment cannot restore old trust');
  age();
  const oldHash = storage.getState().users[0].passwordHash;
  storage.update(db => { db.users[0].passwordHash = bcrypt.hashSync('NewNetworkPassword123!', 4); });
  const changedPassword = await call('/api/auth/login', { username: 'owner', password: 'NewNetworkPassword123!' }, undefined, freshCookie, B);
  equal(changedPassword.status, 202, 'Changed password invalidates trust and requires fresh email proof');
  storage.update(db => { db.users[0].passwordHash = oldHash; });
  const data = JSON.parse(fs.readFileSync(twoFactorPath(), 'utf8'));
  equal(JSON.stringify(data).includes(A), false, 'Raw IP not persisted');
  equal(JSON.stringify(data).includes(freshCookie.split('=')[1]), false, 'Browser secret stored only as HMAC');
  console.info(`IP-bound MFA trust: ${checks} checks PASS; real TCP source changes, spoofed headers, cookie binding, session invalidation, mobile device revocation and settings proof.`);
} finally { __setTestSendMail(null); await new Promise<void>(r => server.close(() => r())); }
