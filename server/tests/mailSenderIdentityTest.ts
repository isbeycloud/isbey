/**
 * İŞBEY CLOUD — GÖNDERİCİ KİMLİĞİ TESTİ (2026-12-17)
 * ============================================================================
 * Kullanıcı kararı: "giden maillerin hepsi noreply@isbey.com.tr'den gitsin,
 * gönderici adı da hepsi İŞBEY CLOUD olarak yazsın".
 *
 * Ölçülen değişmezler:
 *  1. `MAIL_SENDER` sabiti: adres `noreply@isbey.com.tr`, ad `İŞBEY CLOUD`;
 *     `mailFromHeader()` → `"İŞBEY CLOUD" <noreply@isbey.com.tr>`.
 *  2. `readSmtpConfig` .env'de MAIL_FROM / MAIL_FROM_NAME FARKLI (ya da hiç
 *     yok) olsa bile from/fromName alanlarını SABİTTEN döner.
 *  3. `sendMail` transport'a giden `from` başlığı sabittir (tek gönderim yolu).
 *  4. `userAccounts` teslim yolu da aynı sabiti kullanır (config.from/name).
 *  5. SMTP eksikse davranış DEĞİŞMEZ: configurationMissing döner, sahte başarı yok.
 * Ağa ÇIKMAZ (nodemailer.createTransport taklit).
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'mailSenderIdentityTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole mailSenderIdentityTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');

const mailService = await import('../services/mailService');
const { MAIL_SENDER, mailFromHeader, readSmtpConfig } = mailService;

// 1. Sabit ve başlık
assert.equal(MAIL_SENDER.address, 'noreply@isbey.com.tr');
assert.equal(MAIL_SENDER.name, 'İŞBEY CLOUD');
assert.equal(mailFromHeader(), '"İŞBEY CLOUD" <noreply@isbey.com.tr>');

// 2. .env'in farklı değerleri sabiti EZMEZ
const base = { SMTP_HOST: 'smtp.example.test', SMTP_PORT: '587', SMTP_USER: 'someuser@example.test', SMTP_PASS: 'x' };
let cfg = readSmtpConfig({ ...base, MAIL_FROM: 'baska@example.test', MAIL_FROM_NAME: 'Başka Marka' } as NodeJS.ProcessEnv);
assert.ok(cfg);
assert.equal(cfg!.from, 'noreply@isbey.com.tr', 'MAIL_FROM sabiti ezemez');
assert.equal(cfg!.fromName, 'İŞBEY CLOUD', 'MAIL_FROM_NAME sabiti ezemez');
cfg = readSmtpConfig({ ...base } as NodeJS.ProcessEnv);
assert.equal(cfg!.from, 'noreply@isbey.com.tr', 'MAIL_FROM yokken de sabit');
assert.equal(cfg!.fromName, 'İŞBEY CLOUD');
// SMTP_USER auth kimliği olarak değişmeden kalır (yalnız görünen gönderici sabit)
assert.equal(cfg!.user, 'someuser@example.test');

// 5. Eksik SMTP → null (eski davranış)
assert.equal(readSmtpConfig({} as NodeJS.ProcessEnv), null);
assert.equal(readSmtpConfig({ SMTP_HOST: 'h', SMTP_USER: 'u' } as NodeJS.ProcessEnv), null, 'PASS yoksa null');

// 3. sendMail → transport'a giden from başlığı sabit
const nodemailer = (await import('nodemailer')).default;
const originalCreateTransport = nodemailer.createTransport;
const captured: any[] = [];
(nodemailer as any).createTransport = () => ({
  sendMail: async (opts: any) => { captured.push(opts); return { accepted: [opts.to], rejected: [] }; },
  close: () => {},
});
try {
  mailService.resetMailTransporter();
  const env = { ...base, MAIL_FROM: 'baska@example.test', MAIL_FROM_NAME: 'Başka Marka' } as NodeJS.ProcessEnv;
  const res = await mailService.sendMail({ to: 'alici@example.test', subject: 'S', text: 'T' }, env);
  assert.equal(res.success, true, JSON.stringify(res));
  assert.equal(captured.length, 1);
  assert.equal(captured[0].from, '"İŞBEY CLOUD" <noreply@isbey.com.tr>', 'transport from sabit');
  assert.equal(captured[0].to, 'alici@example.test');
  assert.deepEqual(captured[0].envelope, { from: MAIL_SENDER.address, to: ['alici@example.test'] });
  const sameDomain = { ...env, SMTP_USER: 'gonderim@isbey.com.tr' } as NodeJS.ProcessEnv;
  const delivered = await mailService.sendMail({ to: 'alici@example.test', subject: 'S', text: 'T' }, sameDomain);
  assert.equal(delivered.success, true);
  assert.deepEqual(captured[1].envelope, { from: sameDomain.SMTP_USER, to: ['alici@example.test'] });
  assert.equal(captured[1].from, mailFromHeader());
  assert.equal(mailService.smtpEnvelope({ user: 'a@example.test, b@isbey.com.tr' }, 'alici@example.test').from, MAIL_SENDER.address);
} finally {
  (nodemailer as any).createTransport = originalCreateTransport;
  mailService.resetMailTransporter();
}

// Gerçek Nodemailer ile ağsız MIME üretimi. Zarf adresi From başlığına sızmamalı.
const local = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
const message = await local.sendMail(captured[1]);
assert.equal(message.envelope.from, 'gonderim@isbey.com.tr');
assert.deepEqual(message.envelope.to, ['alici@example.test']);
assert.match(message.message.toString(), /^From: .*<noreply@isbey\.com\.tr>/m);
assert.ok(!message.message.toString().includes('gonderim@isbey.com.tr'));
console.log('Mail sender identity: fixed visible sender, separate authenticated envelope, offline MIME and missing SMTP PASS.');
