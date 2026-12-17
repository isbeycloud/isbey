import type { Request, Response } from 'express';
import { isIP } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomInt, randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { getDatabasePath } from '../config/environment';
import { withFileLock } from './registrationEmailVerification';
import { hardenFileAccess } from './fileAccessControl';
import { sendMail, readSmtpConfig } from './mailService';
import { userAccounts } from './userAccounts';
import { sendLoginWhatsApp, whatsappConfig } from './whatsapp';
import type { LoginChannel } from '../../src/types/twoFactorAuth';

export const MFA_TTL_MS = 5 * 60_000;
export const MFA_COOLDOWN_MS = 60_000;
type Purpose = 'LOGIN' | 'ENABLE' | 'DISABLE';
interface Policy { userId: string; enabled: boolean; version: string; updatedAt: string; lastIpHash?: string }
interface Challenge {
  id: string; userId: string; email: string; credentialVersion: string; policyVersion: string;
  purpose: Purpose; tenantId: string; digest: string; credentialDigest: string; expiresAt: number; createdAt: number;
  attempts: number; used: boolean; delivered: boolean; ipHash?: string;
}
interface TrustedBrowser { userId: string; tokenHash: string; ipHash: string; credentialDigest: string; policyVersion: string; createdAt: number }
interface State { trustedBrowsers?: TrustedBrowser[]; version: 1; policies: Policy[]; challenges: Challenge[]; failures: { userId: string; since: number; count: number }[] }
export class TwoFactorError extends Error {
  constructor(message: string, public status = 400, public code = 'TWO_FACTOR_INVALID') { super(message); }
}
export const twoFactorPath = () => `${getDatabasePath()}.twofactor.json`;
function read(): State {
  try {
    const data = JSON.parse(fs.readFileSync(twoFactorPath(), 'utf8'));
    if (data.version !== 1 || !Array.isArray(data.policies) || !Array.isArray(data.challenges) || !Array.isArray(data.failures)
      || data.policies.some((p: Policy) => !p || typeof p.userId !== 'string' || typeof p.enabled !== 'boolean' || typeof p.version !== 'string')) throw Error('Invalid state');
    if (data.trustedBrowsers !== undefined && !Array.isArray(data.trustedBrowsers)) throw Error('Invalid trust state');
    return data;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, policies: [], challenges: [], failures: [] };
    throw new TwoFactorError('İki aşamalı doğrulama bilgileri okunamadı. Lütfen tekrar deneyin.', 503, 'TWO_FACTOR_UNAVAILABLE');
  }
}
function write(data: State) {
  const file = twoFactorPath();
  const temporary = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(data), { flag: 'wx', mode: 0o600 });
    hardenFileAccess(temporary);
    fs.renameSync(temporary, file);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
async function transaction<T>(fn: (data: State) => T): Promise<T> {
  fs.mkdirSync(path.dirname(twoFactorPath()), { recursive: true });
  return withFileLock(twoFactorPath(), () => {
    const data = read();
    data.challenges = data.challenges.filter(c => c.expiresAt > Date.now());
    data.failures = data.failures.filter(f => f.since + 15 * 60_000 > Date.now());
    const value = fn(data); write(data); return value;
  });
}
function digest(id: string, code: string) {
  if (!process.env.JWT_SECRET) throw new TwoFactorError('Doğrulama hizmeti yapılandırılmamış.', 503);
  return createHmac('sha256', process.env.JWT_SECRET).update(`isbey:login-mfa:v1:${id}:${code}`).digest('hex');
}
export function twoFactorPolicy(userId: string) {
  return read().policies.find(p => p.userId === userId) || { userId, enabled: false, version: '', updatedAt: '' };
}
export const maskedEmail = (email: string) => email.replace(/^(.).*(@.*)$/, '$1***$2');
function account(id: string) {
  const user = userAccounts.effectiveUsers().find(u => u.id === id);
  if (!user?.active || user.emailVerified === false || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email || '')) {
    throw new TwoFactorError('Hesap veya e-posta doğrulaması uygun değil.', 403);
  }
  return user;
}
function checkBudget(data: State, userId: string) {
  if (data.failures.some(f => f.userId === userId && f.count >= 10)) throw new TwoFactorError('Çok fazla hatalı kod. 15 dakika sonra tekrar deneyin.', 429, 'TWO_FACTOR_LIMIT');
}
export async function startTwoFactor(userId: string, purpose: Purpose, tenantId: string, ip: string) {
  const mailReady = !!readSmtpConfig();
  const config = whatsappConfig();
  const useWhatsApp = purpose === 'LOGIN' && config.ready && config.tenantId === tenantId && !!process.env.WHATSAPP_LOGIN_TEMPLATE?.trim();
  if (!mailReady && !useWhatsApp) throw new TwoFactorError('Doğrulama gönderim ayarları hazır değil. Güvenlik adımı atlanmadı.', 503, 'TWO_FACTOR_MAIL_UNAVAILABLE');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const challenge = await transaction(data => {
    const user = account(userId);
    checkBudget(data, userId);
    const policy = data.policies.find(p => p.userId === userId);
    if ((purpose === 'ENABLE') === !!policy?.enabled) throw new TwoFactorError('Doğrulama ayarı değişmiş. Ekranı yenileyin.', 409);
    if (data.challenges.some(c => c.userId === userId && c.createdAt + MFA_COOLDOWN_MS > Date.now())) {
      throw new TwoFactorError('Yeni kod için 60 saniye bekleyin.', 429, 'TWO_FACTOR_COOLDOWN');
    }
    for (const c of data.challenges) if (c.userId === userId) c.used = true;
    const id = randomBytes(32).toString('hex');
    const entry: Challenge = { id, userId, purpose, tenantId, email: user.email.toLowerCase(), credentialVersion: user.credentialVersion,
      ipHash: mfaIpHash(ip), policyVersion: policy?.version || '', digest: digest(id, code), credentialDigest: challengeCredentials(id, user), attempts: 0, used: false, delivered: false,
      createdAt: Date.now(), expiresAt: Date.now() + MFA_TTL_MS };
    data.challenges.push(entry); return { ...entry, phone: user.phone };
  });
  const channels: LoginChannel[] = [];
  try {
    const action = purpose === 'LOGIN' ? 'giriş' : purpose === 'ENABLE' ? 'iki aşamalı doğrulamayı açma' : 'iki aşamalı doğrulamayı kapatma';
    const [mail, whatsapp] = await Promise.allSettled([
      mailReady ? sendMail({ to: challenge.email, subject: 'İŞBEY CLOUD — Güvenlik doğrulama kodu',
        text: `İŞBEY CLOUD ${action} kodunuz: ${code}\nKod 5 dakika geçerlidir ve tek kullanımlıktır. Kodu kimseyle paylaşmayın. Bu işlemi siz başlatmadıysanız şifrenizi değiştirin.` }) : undefined,
      useWhatsApp ? sendLoginWhatsApp(tenantId, challenge.phone, code) : false,
    ]);
    if (mail.status === 'fulfilled' && mail.value?.success) channels.push('email');
    if (whatsapp.status === 'fulfilled' && whatsapp.value) channels.push('whatsapp');
  } finally {
    await transaction(data => {
      const record = data.challenges.find(c => c.id === challenge.id);
      if (record) { record.delivered = channels.length > 0; if (!record.delivered) record.used = true; }
    });
  }
  if (!channels.length) throw new TwoFactorError('Doğrulama kodu gönderilemedi. Lütfen daha sonra tekrar deneyin.', 503, 'TWO_FACTOR_MAIL_UNAVAILABLE');
  return { challengeId: challenge.id, email: maskedEmail(challenge.email), channels, expiresInSeconds: MFA_TTL_MS / 1000, retryAfterSeconds: 60 };
}
export async function resendTwoFactor(id: unknown, ip: string) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new TwoFactorError('Geçersiz doğrulama işlemi.');
  const c = read().challenges.find(c => c.id === id && !c.used && c.expiresAt > Date.now());
  if (!c || c.purpose !== 'LOGIN') throw new TwoFactorError('Kod süresi doldu. Şifrenizle yeniden giriş yapın.');
  if (c.ipHash !== mfaIpHash(ip)) throw new TwoFactorError('IP adresiniz değişti. Giriş bilgilerinizi yeniden girin.', 401, 'TWO_FACTOR_IP_CHANGED');
  const user = account(c.userId);
  if (user.credentialVersion !== c.credentialVersion || challengeCredentials(c.id, user) !== c.credentialDigest
    || user.email.toLowerCase() !== c.email || twoFactorPolicy(user.id).version !== c.policyVersion) throw new TwoFactorError('Hesap güvenlik bilgileri değişti. Yeniden giriş yapın.', 401);
  return startTwoFactor(c.userId, c.purpose, c.tenantId, ip);
}
export async function confirmTwoFactor(id: unknown, code: unknown, purpose: Purpose, ip: string, expectedUserId?: string) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new TwoFactorError('6 haneli doğrulama kodunu girin.');
  // Return errors from the transaction so failed attempt counters are persisted.
  const result = await transaction(data => {
    const c = data.challenges.find(c => c.id === id);
    if (!c || c.used || !c.delivered || c.purpose !== purpose || (expectedUserId && c.userId !== expectedUserId) || c.attempts >= 5) return { error: new TwoFactorError('Kod geçersiz, kullanılmış veya süresi dolmuş.') };
    if (c.ipHash !== mfaIpHash(ip)) return { error: new TwoFactorError('IP adresiniz değişti. Giriş bilgilerinizi yeniden girin.', 401, 'TWO_FACTOR_IP_CHANGED') };
    checkBudget(data, c.userId);
    const user = account(c.userId);
    const policy = data.policies.find(p => p.userId === c.userId);
    if (user.credentialVersion !== c.credentialVersion || challengeCredentials(c.id, user) !== c.credentialDigest
      || user.email.toLowerCase() !== c.email || (policy?.version || '') !== c.policyVersion) {
      c.used = true; return { error: new TwoFactorError('Hesap güvenlik bilgileri değişti. Yeniden giriş yapın.', 401) };
    }
    const actual = Buffer.from(digest(c.id, code), 'hex'), expected = Buffer.from(c.digest, 'hex');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      c.attempts++;
      let failures = data.failures.find(f => f.userId === user.id);
      if (!failures) { failures = { userId: user.id, count: 0, since: Date.now() }; data.failures.push(failures); }
      failures.count++;
      return { error: new TwoFactorError('Kod yanlış. Lütfen tekrar deneyin.') };
    }
    c.used = true;
    let version = policy?.version || '';
    if (purpose !== 'LOGIN') {
      version = randomUUID();
      data.policies = data.policies.filter(p => p.userId !== user.id);
      data.policies.push({ userId: user.id, enabled: purpose === 'ENABLE', version, lastIpHash: c.ipHash, updatedAt: new Date().toISOString() });
      for (const other of data.challenges) if (other.userId === user.id) other.used = true;
      data.trustedBrowsers = (data.trustedBrowsers || []).filter(b => b.userId !== user.id);
    } else if (policy && policy.lastIpHash !== c.ipHash) {
      version = randomUUID();
      policy.version = version; policy.lastIpHash = c.ipHash; policy.updatedAt = new Date().toISOString();
      data.trustedBrowsers = (data.trustedBrowsers || []).filter(b => b.userId !== user.id);
    }
    let trustToken: string | undefined;
    if (purpose !== 'DISABLE') {
      trustToken = randomBytes(32).toString('hex');
      const tokenHash = digest('browser-token', trustToken);
      data.trustedBrowsers = [...(data.trustedBrowsers || []).filter(b => b.userId !== user.id).concat(
        (data.trustedBrowsers || []).filter(b => b.userId === user.id).slice(-19)), {
        userId: user.id, tokenHash, ipHash: mfaIpHash(ip), policyVersion: version,
        credentialDigest: browserCredentials(tokenHash, user), createdAt: Date.now(),
      }];
    }
    return { user, tenantId: c.tenantId, mfaVersion: version, mfaIpHash: c.ipHash!, trustToken };
  });
  if ('error' in result) throw result.error;
  return result;
}

// Only Express's configured proxy policy determines client IP. Raw forwarding
// headers are deliberately never read here.
export function mfaClientIp(req: Request): string {
  const value = req.ip || req.socket.remoteAddress || '';
  if (!isIP(value)) throw new TwoFactorError('İstemci IP adresi doğrulanamadı.', 503, 'TWO_FACTOR_IP_UNAVAILABLE');
  return value;
}
export function mfaIpHash(ip: string): string {
  if (!isIP(ip)) throw new TwoFactorError('İstemci IP adresi doğrulanamadı.', 503, 'TWO_FACTOR_IP_UNAVAILABLE');
  let normalized = isIP(ip) === 6 ? new URL(`http://[${ip}]/`).hostname.slice(1, -1) : ip;
  if (normalized.startsWith('::ffff:')) {
    const parts = normalized.slice(7).split(':');
    if (parts.length === 2) normalized = parts.map(p => parseInt(p, 16)).flatMap(n => [n >> 8, n & 255]).join('.');
  }
  return digest('client-ip', normalized);
}
const cookieName = () => process.env.NODE_ENV === 'production' ? '__Host-isbey_mfa_trust' : 'isbey_mfa_trust';
const cookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict' as const, path: '/' });
export function trustedBrowserCookie(req: Request): string | undefined {
  const parts = (req.headers.cookie || '').split(';').map(p => p.trim()).filter(p => p.startsWith(cookieName() + '='));
  if (parts.length !== 1) return undefined;
  const token = parts[0].slice(cookieName().length + 1);
  return /^[a-f0-9]{64}$/.test(token) ? token : undefined;
}
export function setTrustedBrowserCookie(res: Response, token?: string) {
  if (token) res.cookie(cookieName(), token, { ...cookieOptions(), maxAge: 400 * 24 * 60 * 60_000 });
  else res.clearCookie(cookieName(), cookieOptions());
}
function challengeCredentials(id: string, user: ReturnType<typeof account>) {
  return digest(id, JSON.stringify([user.credentialVersion, user.passwordHash, user.phone || '']));
}
function browserCredentials(tokenHash: string, user: ReturnType<typeof account>) {
  return digest(`browser-credentials:${tokenHash}`, JSON.stringify([user.credentialVersion, user.passwordHash, user.email.toLowerCase(), user.phone || '']));
}
export async function rememberedTwoFactor(userId: string, token: string | undefined, ip: string) {
  if (!token) return undefined;
  const tokenHash = digest('browser-token', token), ipHash = mfaIpHash(ip);
  const state = read(), user = account(userId), policy = state.policies.find(p => p.userId === userId);
  const record = state.trustedBrowsers?.find(b => b.userId === userId && b.tokenHash === tokenHash);
  if (!record || !policy?.enabled) return undefined;
  if (record.ipHash !== ipHash || record.policyVersion !== policy.version || record.credentialDigest !== browserCredentials(tokenHash, user)) {
    await transaction(data => { data.trustedBrowsers = (data.trustedBrowsers || []).filter(b => b.tokenHash !== tokenHash); });
    return undefined;
  }
  return { mfaVersion: policy.version, mfaIpHash: ipHash };
}
