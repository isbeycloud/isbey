import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import nodemailer from 'nodemailer';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.DATABASE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-sales-readiness-')), 'database.json');
process.env.HIZLI_BILISIM_ALLOW_PROD = 'false';
process.env.SMTP_HOST = '';

const { storage } = await import('../db/storage');
const { migrateMemberships } = await import('../security/memberships');
const { generateToken } = await import('../routes/auth');
const { defaultDeny } = await import('../middleware/securityGate');
const { queueAndSendMail, retryQueuedMails, attemptDelivery } = await import('../services/emailOutboxService');
const { resetMailTransporter } = await import('../services/mailService');
const { default: documents } = await import('../routes/v1/documents');
const { default: paymentLinks } = await import('../routes/v1/payment-links');
const { default: onboarding } = await import('../routes/v1/onboarding');

const today = new Date().toISOString();
storage.update(db => {
  const template = db.tenants[0];
  db.tenants = ['shop-a', 'shop-b'].map(id => ({ ...structuredClone(template), id, status: 'ACTIVE',
    erpSubscription: { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: today } }));
  db.users = [{ id: 'owner', username: 'owner', email: 'owner@example.test', fullName: 'Firma sahibi',
    role: 'COMPANY_ADMIN', active: true, companyId: 'shop-a', allowedCompanyIds: ['shop-a'],
    passwordHash: '', createdAt: today, passwordChangedAt: today }];
  db.tenantUsers = [];
  migrateMemberships(db);
  db.documents = ['shop-a', 'shop-b'].map(tenantId => ({
    id: `document-${tenantId}`, tenantId, category: 'OTHER', folderName: 'Satış', title: 'Belge',
    tags: [], currentVersion: 1, versions: [], fileUrl: 'https://example.test/belge.pdf', fileName: 'belge.pdf',
    fileSize: 123, mimeType: 'application/pdf', isArchived: false, sharedWithMaliMusavir: false, createdAt: today, updatedAt: today,
  }));
  db.publicShareTokens = [];
  db.emailOutbox = [];
});

const token = generateToken(storage.getState().users[0], 'shop-a');
const app = express();
app.use(express.json());
app.use('/api', defaultDeny);
app.use('/api/v1/documents', documents);
app.use('/api/v1/payment-links', paymentLinks);
app.use('/api/v1/onboarding', onboarding);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}/api/v1`;
async function call(route: string, status: number, body?: unknown, authenticated = true) {
  const response = await fetch(base + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(authenticated ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();
  assert.equal(response.status, status, `${route}: ${JSON.stringify(payload)}`);
  return payload;
}

const originalTransport = nodemailer.createTransport;
try {
  await call('/payment-links/resolve/previous-link', 503, undefined, false);
  await call('/payment-links/pay', 503, {}, false);
  await call('/payment-links', 503, {});
  await call('/documents/upload', 503, {});
  await call('/onboarding/demo-data', 503, {});
  await call('/documents/share', 400, { entityId: 'document-shop-b', title: 'Belge' });
  const created = await call('/documents/share', 201, {
    entityId: 'document-shop-a', title: 'Belge', password: 'example password', downloadLimit: 1,
  });
  assert.equal(created.shareToken.passwordHash, undefined);
  const shared = `/documents/public-share/${created.shareToken.token}`;
  assert.equal((await call(shared, 200, undefined, false)).requiresPassword, true);
  const resolved = await call(shared, 200, { password: 'example password' }, false);
  assert.deepEqual(Object.keys(resolved.token).sort(), ['expiresAt', 'title']);
  assert.deepEqual(Object.keys(resolved.data).sort(), ['fileName', 'fileUrl']);
  await call(shared, 400, { password: 'example password' }, false);

  const mail = { tenantId: 'shop-a', recipientUserId: 'owner', kind: 'REGISTRATION_PASSWORD' as const,
    to: 'owner@example.test', subject: 'Hesabınız hazır', text: 'Deneme maili' };
  const queued = await queueAndSendMail(mail);
  assert.equal(queued.status, 'QUEUED');
  assert.equal(queued.attempts, 0);
  assert.match(queued.text, /^enc:v1:/);
  assert.ok(!fs.readFileSync(process.env.DATABASE_PATH!, 'utf8').includes(mail.text));
  assert.equal((await retryQueuedMails()).remaining, 1);
  let sendAttempts = 0;
  let reject = true;
  nodemailer.createTransport = (() => ({ sendMail: async (message: { text: string }) => {
    assert.equal(message.text, mail.text);
    sendAttempts++;
    if (sendAttempts === 1) throw Object.assign(new Error('temporary'), { responseCode: 451 });
    return { accepted: reject ? [] : [mail.to] };
  } })) as typeof nodemailer.createTransport;
  Object.assign(process.env, { SMTP_HOST: 'test.invalid', SMTP_USER: 'test@example.test', SMTP_PASS: 'local-stub' });
  await retryQueuedMails();
  assert.equal(storage.getState().emailOutbox![0].status, 'QUEUED');
  assert.ok(storage.getState().emailOutbox![0].nextAttemptAt);
  await retryQueuedMails();
  assert.equal(sendAttempts, 1);
  storage.update(db => { db.emailOutbox![0].nextAttemptAt = undefined; });
  reject = false;
  const [one, two] = await Promise.all([attemptDelivery(queued.id), attemptDelivery(queued.id)]);
  assert.equal(sendAttempts, 2);
  assert.equal(one?.status, 'SENT');
  assert.equal(two?.text, '');
  assert.ok(one?.sentAt);
  reject = true;
  const rejected = await queueAndSendMail(mail);
  assert.equal(rejected.status, 'FAILED');
  assert.equal(rejected.sentAt, undefined);
  assert.equal(rejected.text, '');
  console.log('Sales readiness: customer payment and demo locks, tenant-owned document sharing and SMTP retry contracts PASS.');
} finally {
  nodemailer.createTransport = originalTransport;
  resetMailTransporter();
  await new Promise<void>(resolve => server.close(() => resolve()));
}
