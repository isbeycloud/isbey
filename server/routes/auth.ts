import usersRouter from './users';
import { redactSecretsDeep } from '../security/credentialMask';
import { canEnterCompany, companyIdentity, isPlatformUser } from '../security/memberships';
import { Router, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { storage } from '../db/storage';
import { Tenant, User } from '../db/schema';
// FAZ 25.1: /auth/users uçları artık korumalı (RBAC)
import { requireAuth } from '../middleware/authGuards';
// FAZ 25.4: login brute-force rate limit
import { loginRateLimit, registerRateLimit } from '../middleware/productionSecurity';
// 2026-10-15: VKN ile self-servis kayıt (Hızlı Bilişim'den firma çekme + şifre maili)
import { registerByVkn, TRIAL_DAYS } from '../services/registrationService';
// 2026-12-01: Üyelik e-posta doğrulaması — kod doğrulanmadan OTURUM VERİLMEZ.
import { issueCode, verifyCode, pendingVerification, CODE_TTL_MS, MAX_ATTEMPTS } from '../services/registrationEmailVerification';
import { registrationVerificationMail, readSmtpConfig } from '../services/mailService';
import { twoFactorPolicy, startTwoFactor, confirmTwoFactor, resendTwoFactor, TwoFactorError, maskedEmail, mfaClientIp, rememberedTwoFactor, trustedBrowserCookie, setTrustedBrowserCookie } from '../services/twoFactorAuth';
import { rateLimit } from '../middleware/productionSecurity';
import { queueAndSendMail } from '../services/emailOutboxService';
// 2026-10-15: Deneme süresi dolduğunda e-Dönüşüm kararı zorunludur
import { evaluateTrialGate, isPackageSelectionRequired } from '../services/trialGateService';
// FAZ 28: Monitoring & Observability auth izleme
import { MonitoringService } from '../services/monitoringService';
import { matchesLoginAlias, userAccounts } from '../services/userAccounts';

export const authRouter = Router();

// FAZ 9: Fallback JWT secret YASAK — secret yoksa uygulama açıkça hata verir (CLAUDE.md kuralı)
const JWT_SECRET = (() => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET ortam değişkeni tanımlı değil. .env dosyasına JWT_SECRET ekleyin.');
  }
  return secret;
})();
const JWT_EXPIRES_IN = '7d';

/**
 * Helper: JWT Token üretir
 */
export function generateToken(user: User, tenantId: string, mfaVersion?: string, mfaIpHash?: string): string {
  // A legacy caller cannot upgrade an old password proof to the newest version.
  // Authenticated flows pass their captured version explicitly; unversioned
  // callers remain valid only while the account has no credential override.
  const credentialVersion = 'credentialVersion' in user ? (user as User & { credentialVersion: string }).credentialVersion : '';
  const payload = {
    userId: user.id,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    tenantId: tenantId,
    companyId: user.companyId || tenantId,
    allowedCompanyIds: user.allowedCompanyIds || [tenantId],
    credentialVersion,
    ...(mfaVersion ? { mfaVersion, mfaIpHash } : {}),
  };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
}

/**
 * Helper: Şifre doğrulama (hem bcrypt hash hem plain-text geriye uyumlu)
 */
function verifyPassword(providedPass: string, storedHash: string): boolean {
  if (!providedPass || !storedHash || Buffer.byteLength(providedPass, 'utf8') > 72) return false;
  // Never accept a stored bcrypt hash as the password itself.
  if (!storedHash.startsWith('$2') && process.env.NODE_ENV !== 'production' && storedHash === providedPass) return true;
  try {
    return bcrypt.compareSync(providedPass, storedHash);
  } catch {
    return false;
  }
}

// ──────────────────────────────────────────────────────────────────────────
// 1. LOGIN (GİRİŞ)
// ──────────────────────────────────────────────────────────────────────────
// FAZ 25.4 #3: Login brute-force koruması — 15 dk / 20 deneme / IP
authRouter.post('/login', loginRateLimit, async (req: Request, res: Response) => {
  const { username, password, email } = req.body;
  // FAZ 25.1: Girdi tipi doğrulaması — string dışı identifier (ör. NoSQL payload) 400 ile reddedilir
  if (typeof username !== 'string' && typeof email !== 'string') {
    return res.status(400).json({ success: false, message: 'Kullanıcı adı/e-posta ve şifre zorunludur.' });
  }
  const loginIdentifier = String(username || email || '').trim().toLowerCase();

  if (!loginIdentifier || typeof password !== 'string' || !password) {
    return res.status(400).json({ success: false, message: 'Kullanıcı adı/e-posta ve şifre zorunludur.' });
  }

  const db = storage.getState();
  let accounts: ReturnType<typeof userAccounts.effectiveUsers>;
  try { accounts = userAccounts.effectiveUsers(); }
  catch { return res.status(503).json({ success: false, message: 'Güncel hesap bilgileri doğrulanamadı. Lütfen tekrar deneyin.' }); }
  const matches = accounts.filter(
    u => u.username.toLowerCase() === loginIdentifier || u.email.toLowerCase() === loginIdentifier
  );
  const user = matches.length === 1 ? matches[0] : undefined;

  if (!user || !verifyPassword(password, user.passwordHash)) {
    MonitoringService.recordAuthEvent('FAILED', loginIdentifier, req.ip || '127.0.0.1', {
      reason: 'Geçersiz kimlik bilgisi',
    });
    storage.addAuditLog({
      userId: 'anonymous',
      username: loginIdentifier || 'unknown',
      action: 'LOGIN',
      module: 'AUTH',
      ipAddress: req.ip || '127.0.0.1',
      details: `Başarısız giriş denemesi: ${loginIdentifier}`,
    });
    return res.status(401).json({ success: false, message: 'Geçersiz kullanıcı adı, e-posta veya şifre!' });
  }

  if (!user.active) {
    return res.status(403).json({ success: false, message: 'Kullanıcı hesabı pasif durumda! Lütfen yöneticinizle iletişime geçin.' });
  }

  // ── 2026-12-01: E-POSTA DOĞRULANMADAN OTURUM VERİLMEZ ──────────────────
  // Şifre DOĞRU olsa bile: e-posta sahipliği kanıtlanmadıysa JWT üretilmez.
  // İstemci bu kodu görünce doğrulama ekranına yönlendirir. `undefined`
  // (eski hesaplar) doğrulanmış sayılır — mevcut müşteriler kilitlenmez.
  if (user.emailVerified === false) {
    const bekleyen = pendingVerification(user.id);
    return res.status(403).json({
      success: false,
      code: 'EMAIL_VERIFICATION_REQUIRED',
      message: 'E-posta adresiniz doğrulanmadı. Kayıt sırasında gönderilen 6 haneli kodu girin.',
      // Doğrulama kimliği yalnız SÜRESİ GEÇMEMİŞ kayıt varsa döner; aksi hâlde
      // istemci "yeniden kod gönder" akışına yönlenir.
      verificationId: bekleyen?.id,
      email: user.email,
    });
  }

  try {
    if (twoFactorPolicy(user.id).enabled) {
      const tenantId = [user.companyId, ...db.tenants.map(t => t.id)].find(id => id && canEnterCompany(db, user, id));
      if (!tenantId) return res.status(403).json({ success: false, message: 'Aktif firma üyeliği bulunamadı.' });
      const ip = mfaClientIp(req), cookie = trustedBrowserCookie(req);
      const remembered = await rememberedTwoFactor(user.id, cookie, ip);
      if (remembered) {
        setTrustedBrowserCookie(res, cookie);
        return completeLogin(user, req, res, remembered.mfaVersion, remembered.mfaIpHash);
      }
      setTrustedBrowserCookie(res);
      const challenge = await startTwoFactor(user.id, 'LOGIN', tenantId, ip);
      return res.status(202).json({ success: true, twoFactorRequired: true, ...challenge, message: 'Size gönderilen giriş kodunu girin.' });
    }
    return completeLogin(user, req, res);
  } catch (error) { return twoFactorFailure(res, error); }
});

function completeLogin(user: ReturnType<typeof userAccounts.effectiveUsers>[number], req: Request, res: Response, mfaVersion?: string, mfaIpHash?: string) {
  const db = storage.getState();
  // Kullanıcının bağlı olduğu tenant / şirket
  const activeTenantId = [user.companyId, ...db.tenants.map(t => t.id)].find(id => id && canEnterCompany(db, user, id));
  if (!activeTenantId) return res.status(403).json({ success: false, message: 'Erişilebilir aktif firma üyeliği bulunamadı.' });
  const tenant = (db.tenants || []).find(t => t.id === activeTenantId);

  // 2026-10-15: Süresi dolmuş deneme + verilmemiş e-Dönüşüm kararı.
  // GİRİŞ ENGELLENMEZ (kullanıcı karar vermek için içeri girmelidir); karar
  // bekleyen istemciye açıkça bildirilir, veri uçları trialGate ile kapalıdır.
  const trialGate = evaluateTrialGate(tenant || {});

  MonitoringService.recordAuthEvent('SUCCESS', user.username, req.ip || '127.0.0.1', {
    tenantId: activeTenantId,
    userId: user.id,
  });

  storage.addAuditLog({
    userId: user.id,
    username: user.username,
    companyId: activeTenantId,
    companyName: tenant?.name || 'İŞBEY',
    action: 'LOGIN',
    module: 'AUTH',
    ipAddress: req.ip || '127.0.0.1',
    details: `${user.fullName} (${user.role}) sisteme giriş yaptı`,
  });

  const token = generateToken(user, activeTenantId, mfaVersion, mfaIpHash);
  const safeUser = companyIdentity(db, user, activeTenantId);

  return res.json({
    success: true,
    message: `Hoş geldiniz, ${user.fullName}!`,
    token,
    user: safeUser,
    trial: {
      state: trialGate.state,
      expiresAt: trialGate.expiresAt,
      daysRemaining: trialGate.daysRemaining,
      decisionRequired: trialGate.state === 'DECISION_REQUIRED',
      packageSelectionRequired: !isPlatformUser(user) && isPackageSelectionRequired(tenant || {}),
    },
    activeTenant: redactSecretsDeep(tenant) || {
      id: activeTenantId,
      name: user.companyName || 'İŞBEY',
      title: user.companyName || 'İŞBEY Cloud',
      plan: 'STARTER',
      status: 'ACTIVE',
    },
  });
}
function twoFactorFailure(res: Response, error: unknown) {
  return res.status(error instanceof TwoFactorError ? error.status : 503).json({ success: false,
    code: error instanceof TwoFactorError ? error.code : 'TWO_FACTOR_UNAVAILABLE',
    message: error instanceof TwoFactorError ? error.message : 'İki aşamalı doğrulama şu anda tamamlanamıyor. Lütfen tekrar deneyin.' });
}
const twoFactorLimit = rateLimit({ name: 'two-factor', windowMs: 15 * 60 * 1000, max: 40 });
authRouter.post('/two-factor/verify', twoFactorLimit, async (req, res) => {
  try {
    const result = await confirmTwoFactor(req.body?.challengeId, req.body?.code, 'LOGIN', mfaClientIp(req));
    setTrustedBrowserCookie(res, result.trustToken);
    return completeLogin(result.user, req, res, result.mfaVersion, result.mfaIpHash);
  } catch (error) { return twoFactorFailure(res, error); }
});
authRouter.post('/two-factor/resend', twoFactorLimit, async (req, res) => {
  try { return res.json({ success: true, ...await resendTwoFactor(req.body?.challengeId, mfaClientIp(req)) }); }
  catch (error) { return twoFactorFailure(res, error); }
});
authRouter.get('/two-factor/settings', requireAuth, (req, res) => {
  try {
    const user = userAccounts.effectiveUsers().find(u => u.id === req.user.id)!;
    return res.json({ success: true, enabled: twoFactorPolicy(user.id).enabled, email: maskedEmail(user.email || ''), mailReady: !!readSmtpConfig() });
  } catch (error) { return twoFactorFailure(res, error); }
});
authRouter.post('/two-factor/settings/start', requireAuth, twoFactorLimit, async (req, res) => {
  try {
    const user = userAccounts.effectiveUsers().find(u => u.id === req.user.id)!;
    if (typeof req.body?.password !== 'string' || !verifyPassword(req.body.password, user.passwordHash)) return res.status(401).json({ success: false, message: 'Mevcut şifreniz doğrulanamadı.' });
    const purpose = twoFactorPolicy(user.id).enabled ? 'DISABLE' : 'ENABLE';
    return res.json({ success: true, purpose, ...await startTwoFactor(user.id, purpose, req.tenantId!, mfaClientIp(req)) });
  } catch (error) { return twoFactorFailure(res, error); }
});
authRouter.post('/two-factor/settings/confirm', requireAuth, twoFactorLimit, async (req, res) => {
  try {
    if (!['ENABLE', 'DISABLE'].includes(req.body?.purpose)) throw new TwoFactorError('Geçersiz güvenlik işlemi.');
    const result = await confirmTwoFactor(req.body?.challengeId, req.body?.code, req.body.purpose, mfaClientIp(req), req.user.id);
    const enabled = twoFactorPolicy(result.user.id).enabled;
    setTrustedBrowserCookie(res, result.trustToken);
    storage.addAuditLog({ userId: result.user.id, username: result.user.username, companyId: req.tenantId!, module: 'AUTH',
      action: enabled ? 'TWO_FACTOR_ENABLED' : 'TWO_FACTOR_DISABLED', ipAddress: req.ip || '127.0.0.1', details: enabled ? 'E-posta ile iki aşamalı doğrulama açıldı.' : 'E-posta ile iki aşamalı doğrulama kapatıldı.' });
    return res.json({ success: true, enabled, token: generateToken(result.user, req.tenantId!, enabled ? result.mfaVersion : undefined, enabled ? result.mfaIpHash : undefined),
      message: enabled ? 'İki aşamalı doğrulama etkinleştirildi. Önceki oturumlar yeniden giriş yapmalıdır.' : 'İki aşamalı doğrulama kapatıldı.' });
  } catch (error) { return twoFactorFailure(res, error); }
});

// ──────────────────────────────────────────────────────────────────────────
// 2. SELF-SERVICE REGISTER (ÜCRETSİZ 14 GÜNLÜK DENEME KAYDI)
// ──────────────────────────────────────────────────────────────────────────
authRouter.post('/register', async (req: Request, res: Response) => {
  const {
    fullName,
    email,
    phone,
    companyName,
    taxNumber,
    taxOffice,
    city,
    password,
  } = req.body;

  if (!fullName || !email || !companyName || !password) {
    return res.status(400).json({
      success: false,
      message: 'Ad Soyad, E-Posta, Firma Ünvanı ve Şifre alanları zorunludur.',
    });
  }

  if (password.length < 6) {
    return res.status(400).json({
      success: false,
      message: 'Şifreniz en az 6 karakter uzunluğunda olmalıdır.',
    });
  }

  const cleanEmail = email.trim().toLowerCase();
  let accounts: ReturnType<typeof userAccounts.effectiveUsers>;
  try { accounts = userAccounts.effectiveUsers(); }
  catch { return res.status(503).json({ success: false, message: 'Güncel hesap bilgileri doğrulanamadı. Lütfen tekrar deneyin.' }); }

  // E-posta veya kullanıcı adı çakışması kontrolü
  const baseUsername = cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '') || `user${Date.now()}`;
  let finalUsername = baseUsername;
  let counter = 1;
  while (accounts.some(u => matchesLoginAlias(u, finalUsername))) {
    finalUsername = `${baseUsername}${counter++}`;
  }

  if (accounts.some(u => matchesLoginAlias(u, cleanEmail))) {
    return res.status(400).json({
      success: false,
      message: 'Bu e-posta adresi ile kayıtlı bir kullanıcı zaten mevcut. Lütfen giriş yapınız.',
    });
  }

  try {
    const now = new Date();
    const expiryDate = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString(); // 14 Gün Deneme
    const tenantId = `tnt-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const companyCode = storage.generateNextCompanyCode();
    const cleanTaxNumber = (taxNumber || '').trim() || `VN${Date.now().toString().slice(-8)}`;

    const newTenant: Tenant = {
      id: tenantId,
      companyCode,
      name: companyName.trim(),
      slug: companyName.trim().toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-'),
      title: companyName.trim(),
      taxNumber: cleanTaxNumber,
      taxOffice: (taxOffice || `${city || 'Merkez'} Vergi Dairesi`).trim(),
      email: cleanEmail,
      phone: phone || '',
      city: city || 'İstanbul',
      district: 'Merkez',
      plan: 'STARTER',
      status: 'TRIAL',
      maxUsers: 5,
      currentUsers: 1,
      maxInvoicesPerMonth: 500,
      eInvoiceCredits: 100,
      storageLimitMb: 2048,
      storageUsedMb: 5,
      activeModules: [],
      selectedServicePlanIds: [],
      ownerName: fullName.trim(),
      ownerEmail: cleanEmail,
      ownerPhone: phone || '',
      expiresAt: expiryDate,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      stats: {
        totalCustomers: 0,
        totalProducts: 0,
        totalInvoices: 0,
        totalRevenue: 0,
        monthlyInvoiceCount: 0,
        userCount: 1,
        lastLoginAt: now.toISOString(),
      },
    };

    const newAdminUser: User = {
      id: `usr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      username: finalUsername,
      fullName: fullName.trim(),
      email: cleanEmail,
      phone: phone || '',
      role: 'COMPANY_ADMIN',
      passwordHash: bcrypt.hashSync(password, 10),
      active: true,
      companyId: tenantId,
      companyName: companyName.trim(),
      allowedCompanyIds: [tenantId],
      createdAt: now.toISOString(),
      lastLoginAt: now.toISOString(),
      // 2026-12-01: Bu yol da doğrulama kapısına TABİ. Aksi hâlde `/register`,
      // `/register-by-vkn`'nin e-posta doğrulamasını tamamen atlatan bir arka
      // kapı olurdu (ölçüldü: JWT dönüyordu, emailVerified yazılmıyordu).
      emailVerified: false,
    };

    // Transaction içinde tenant, kullanıcı ve tüm varsayılan kaynakları oluştur
    await storage.runTransaction(draft => {
      const currentAccounts = userAccounts.effectiveUsers(draft.users);
      if (currentAccounts.some(u => matchesLoginAlias(u, cleanEmail) || matchesLoginAlias(u, finalUsername))) {
        throw new Error('E-posta veya kullanıcı adı zaten mevcut.');
      }
      storage.bootstrapNewTenant(newTenant, newAdminUser, draft);
    });

    storage.addAuditLog({
      userId: newAdminUser.id,
      username: newAdminUser.username,
      companyId: tenantId,
      companyName: newTenant.name,
      action: 'COMPANY_CREATED',
      module: 'AUTH',
      ipAddress: req.ip || '127.0.0.1',
      details: `Yeni İŞBEY CLOUD hesabı oluşturuldu: ${companyName} (${cleanEmail})`,
    });

    // 2026-12-01: OTURUM AÇILMAZ. `/register-by-vkn` ile AYNI sözleşme:
    // doğrulama kodu gönderilir, JWT kod doğrulandıktan sonra üretilir.
    const loginUrl = process.env.PUBLIC_APP_URL || process.env.APP_PUBLIC_URL || 'https://isbey.com.tr';
    const issued = await issueCode(
      { userId: newAdminUser.id, email: cleanEmail },
      async code => {
        const mail = registrationVerificationMail({
          fullName: fullName.trim(), code, companyName: companyName.trim(),
          expiresMinutes: Math.round(CODE_TTL_MS / 60000),
          verifyUrl: `${loginUrl.replace(/\/+$/, '')}/dogrula`,
        });
        const outbox = await queueAndSendMail({
          tenantId, recipientUserId: newAdminUser.id, to: cleanEmail,
          kind: 'REGISTRATION_VERIFICATION',
          subject: mail.subject, text: mail.text, html: mail.html,
        });
        return {
          status: outbox.status === 'SENT' ? 'SENT' as const : outbox.status === 'FAILED' ? 'FAILED' as const : 'QUEUED' as const,
          error: outbox.lastError,
        };
      },
    );

    return res.status(201).json({
      success: true,
      code: 'EMAIL_VERIFICATION_REQUIRED',
      message: 'Hesabınız oluşturuldu. E-posta adresinize gönderilen 6 haneli kodu girerek devam edin.',
      verificationRequired: true,
      verificationId: issued.ok ? issued.id : undefined,
      verificationDelivery: issued.ok ? issued.delivery : 'FAILED',
      verificationMessage: issued.ok ? undefined : (issued as { message: string }).message,
      email: cleanEmail,
      username: newAdminUser.username,
      isFirstLogin: true,
    });
  } catch (err: any) {
    console.error('[AUTH REGISTER ERROR]', err);
    return res.status(500).json({ success: false, message: err.message || 'Kayıt sırasında bir hata oluştu.' });
  }
});

// ──────────────────────────────────────────────────────────────────────────
// 2b. VKN İLE SELF-SERVİS KAYIT (2026-10-15)
// Hızlı Bilişim portföyünden firma ÇEKİLİR, 14 günlük deneme açılır, rastgele
// şifre üretilip e-posta ile gönderilir. Deneme boyunca e-Dönüşüm seçimi
// SORULMAZ; süre bitince seçim zorunludur (server/middleware/trialGate.ts).
//
// Kayıt, mail gönderiminden BAĞIMSIZDIR: mail başarısız olsa da firma açılır ve
// durum gerçek hâliyle bildirilir (sahte başarı yasak).
// ──────────────────────────────────────────────────────────────────────────
authRouter.post('/register-by-vkn', registerRateLimit, async (req: Request, res: Response) => {
  const { vknTckn, fullName, email, phone, password, passwordConfirm } = req.body || {};

  // Girdi tipi doğrulaması (FAZ 25.1 deseni): string dışı payload 400 ile reddedilir.
  if (typeof vknTckn !== 'string' || typeof fullName !== 'string' || typeof email !== 'string') {
    return res.status(400).json({ success: false, message: 'VKN/TCKN, yetkili ad soyad ve e-posta alanları zorunludur.' });
  }

  // 2026-12-01: Kullanıcı kendi şifresini belirler. Tekrar alanı istemci
  // kolaylığıdır ama SUNUCUDA da doğrulanır — istemciye güvenilmez.
  if (typeof password !== 'string' || !password) {
    return res.status(400).json({ success: false, code: 'INVALID_PASSWORD', message: 'Şifre zorunludur.' });
  }
  if (passwordConfirm !== undefined && passwordConfirm !== password) {
    return res.status(400).json({ success: false, code: 'PASSWORD_MISMATCH', message: 'Şifreler birbiriyle uyuşmuyor.' });
  }

  try {
    const result = await registerByVkn({
      vknTckn,
      fullName,
      email,
      phone: typeof phone === 'string' ? phone : undefined,
      password,
      loginUrl: process.env.PUBLIC_APP_URL || process.env.APP_PUBLIC_URL || 'https://isbey.com.tr',
    });

    // Not: `!result.ok` yerine `=== false` — bu repoda `strict: false` olduğu için
    // truthiness ile ayrık birlik (discriminated union) daraltması çalışmıyor.
    if (result.ok === false) {
      return res.status(result.status).json({ success: false, code: result.code, message: result.message });
    }

    // ── 2026-12-01: OTURUM BURADA AÇILMAZ ────────────────────────────────
    // Önceki sürüm doğrulanmamış kullanıcıya JWT veriyordu; e-posta sahipliği
    // hiç kanıtlanmıyordu. Artık yanıt yalnız doğrulama ekranını açmaya yeter:
    // kullanıcı kimliği, kullanıcı adı ve doğrulama kimliği. JWT, kod
    // doğrulandıktan sonra `/email-verification/verify` içinde üretilir.
    return res.status(201).json({
      success: true,
      code: 'EMAIL_VERIFICATION_REQUIRED',
      message: 'Hesabınız oluşturuldu. E-posta adresinize gönderilen 6 haneli kodu girerek devam edin.',
      verificationRequired: true,
      verificationId: result.verificationId,
      verificationDelivery: result.verificationDelivery,
      verificationMessage: result.verificationMessage,
      email: String(req.body?.email || '').trim().toLowerCase(),
      username: result.username,
      trialDays: TRIAL_DAYS,
    });
  } catch (err: any) {
    console.error('[AUTH REGISTER BY VKN ERROR]', err);
    return res.status(500).json({ success: false, message: 'Kayıt sırasında bir hata oluştu.' });
  }
});

// ──────────────────────────────────────────────────────────────────────────
// 3. GET ME (OTURUM PROFİLİ & AKTİF ŞİRKET)
// ──────────────────────────────────────────────────────────────────────────
// ──────────────────────────────────────────────────────────────────────────
// 2c. ÜYELİK E-POSTA DOĞRULAMASI (2026-12-01)
//
// Üç uç vardır ve ÜÇÜ DE PUBLIC'tir (henüz oturum yok — oturumun kendisi
// doğrulamadan SONRA açılır):
//   POST /api/auth/email-verification/verify  → kodu doğrular, JWT üretir
//   POST /api/auth/email-verification/resend  → yeni kod gönderir
//   GET  /api/auth/email-verification/status  → ekranın açılış bilgisi
//
// GÜVENLİK: kullanıcı kimliği ASLA istemciden alınmaz. Doğrulama kimliği
// sunucuda üretilmiş opak bir değerdir; kayıt dosyasındaki `userId` tek
// yetki kaynağıdır. İstemci başka bir kimlik uydurursa eşleşme bulunmaz.
// ──────────────────────────────────────────────────────────────────────────

authRouter.post('/email-verification/verify', async (req: Request, res: Response) => {
  const verificationId = typeof req.body?.verificationId === 'string' ? req.body.verificationId : undefined;
  const code = typeof req.body?.code === 'string' ? req.body.code : '';

  const sonuc = await verifyCode({ verificationId, code });
  if (sonuc.ok === false) {
    return res.status(sonuc.status).json({
      success: false, code: sonuc.code, message: sonuc.message,
      ...(sonuc.attemptsLeft !== undefined ? { attemptsLeft: sonuc.attemptsLeft } : {}),
    });
  }

  const db = storage.getState();
  const user = (db.users || []).find(u => u.id === sonuc.userId);
  if (!user || !user.active) {
    return res.status(403).json({ success: false, code: 'USER_INACTIVE', message: 'Hesap bulunamadı veya pasif durumda.' });
  }

  // Doğrulandı olarak işaretle — TEK yazma noktası.
  storage.update(draft => {
    const u = (draft.users || []).find(x => x.id === user.id);
    if (u) {
      u.emailVerified = true;
      u.emailVerifiedAt = new Date().toISOString();
      u.updatedAt = new Date().toISOString();
    }
  });

  const fresh = storage.getState().users.find(u => u.id === user.id) || user;
  const activeTenantId = [fresh.companyId, ...db.tenants.map(t => t.id)].find(id => id && canEnterCompany(db, fresh, id));
  if (!activeTenantId) {
    return res.status(403).json({ success: false, code: 'MEMBERSHIP_REQUIRED', message: 'Erişilebilir aktif firma üyeliği bulunamadı.' });
  }
  const tenant = (db.tenants || []).find(t => t.id === activeTenantId);

  storage.addAuditLog({
    userId: fresh.id, username: fresh.username, companyId: activeTenantId,
    companyName: tenant?.name || 'İŞBEY', action: 'LOGIN', module: 'AUTH',
    ipAddress: req.ip || '127.0.0.1',
    details: `E-posta doğrulandı ve oturum açıldı: ${fresh.email}`,
  });

  const trialGate = evaluateTrialGate(tenant || {});
  const token = generateToken(fresh, activeTenantId);

  // Kayıt yanıtıyla AYNI şekil: istemci doğrulama sonrası doğrudan paket
  // seçimine/çalışma ekranına geçebilsin.
  return res.json({
    success: true,
    message: `E-posta adresiniz doğrulandı. Hoş geldiniz, ${fresh.fullName}!`,
    token,
    user: companyIdentity(db, fresh, activeTenantId),
    trial: {
      state: trialGate.state,
      expiresAt: trialGate.expiresAt,
      daysRemaining: trialGate.daysRemaining,
      decisionRequired: trialGate.state === 'DECISION_REQUIRED',
      packageSelectionRequired: !isPlatformUser(fresh) && isPackageSelectionRequired(tenant || {}),
    },
    activeTenant: redactSecretsDeep(tenant) || { id: activeTenantId, name: fresh.companyName || 'İŞBEY', plan: 'STARTER', status: 'ACTIVE' },
  });
});

authRouter.post('/email-verification/resend', async (req: Request, res: Response) => {
  const verificationId = typeof req.body?.verificationId === 'string' ? req.body.verificationId : undefined;
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';

  const db = storage.getState();
  // Kullanıcı, doğrulama kimliğinden VEYA e-postadan bulunur. İkisi de yoksa
  // bilgi sızdırmamak için aynı genel yanıt döner.
  let user = verificationId
    ? (db.users || []).find(u => {
        const kayit = pendingVerification(u.id);
        return kayit?.id === verificationId;
      })
    : undefined;
  if (!user && email) user = (db.users || []).find(u => (u.email || '').toLowerCase() === email);

  if (!user || user.emailVerified !== false) {
    // VAR OLMAYAN / DOĞRULANMIŞ hesap için AYNI yanıt: hesap sayımı (enumeration)
    // sızdırılmaz. Gerçek gönderim yapılmaz.
    return res.json({ success: true, message: 'Doğrulama kodu gerekiyorsa e-posta adresinize gönderilecek.' });
  }

  const loginUrl = process.env.PUBLIC_APP_URL || process.env.APP_PUBLIC_URL || 'https://isbey.com.tr';
  const issued = await issueCode(
    { userId: user.id, email: user.email },
    async code => {
      const mail = registrationVerificationMail({
        fullName: user!.fullName || 'Müşterimiz',
        code,
        companyName: user!.companyName || 'İŞBEY',
        expiresMinutes: Math.round(CODE_TTL_MS / 60000),
        verifyUrl: `${loginUrl.replace(/\/+$/, '')}/dogrula`,
      });
      const outbox = await queueAndSendMail({
        tenantId: user!.companyId, recipientUserId: user!.id, to: user!.email,
        kind: 'REGISTRATION_VERIFICATION',
        subject: mail.subject, text: mail.text, html: mail.html,
      });
      return {
        status: outbox.status === 'SENT' ? 'SENT' as const : outbox.status === 'FAILED' ? 'FAILED' as const : 'QUEUED' as const,
        error: outbox.lastError,
      };
    },
  );

  if (issued.ok === false) {
    if (issued.code === 'RESEND_COOLDOWN') {
      return res.status(429).json({
        success: false, code: issued.code, message: issued.message,
        retryAfterSeconds: issued.retryAfterSeconds,
      });
    }
    return res.status(503).json({ success: false, code: issued.code, message: issued.message });
  }

  return res.json({
    success: true,
    message: issued.delivery === 'SENT'
      ? 'Yeni doğrulama kodu gönderildi.'
      : issued.delivery === 'QUEUED'
        ? 'Doğrulama e-postası kuyruğa alındı; birkaç dakika içinde ulaşacak.'
        : 'E-posta şu anda gönderilemedi. Lütfen kısa süre sonra tekrar deneyin.',
    verificationId: issued.id,
    delivery: issued.delivery,
    expiresInSeconds: Math.round(CODE_TTL_MS / 1000),
    maxAttempts: MAX_ATTEMPTS,
  });
});

authRouter.get('/email-verification/status', (req: Request, res: Response) => {
  const verificationId = typeof req.query?.verificationId === 'string' ? req.query.verificationId : '';
  const db = storage.getState();
  const user = verificationId
    ? (db.users || []).find(u => pendingVerification(u.id)?.id === verificationId)
    : undefined;
  return res.json({
    success: true,
    pending: Boolean(user),
    // E-posta maskelenir: doğrulama kimliğini ele geçiren biri adresi öğrenmesin.
    email: user ? String(user.email || '').replace(/^(.).*(@.*)$/, '$1***$2') : undefined,
    expiresInSeconds: Math.round(CODE_TTL_MS / 1000),
    maxAttempts: MAX_ATTEMPTS,
  });
});

authRouter.get('/recent-logins', requireAuth, (req: Request, res: Response) => {
  const logins = storage.getState().auditLogs
    .filter(row => row.action === 'LOGIN' && row.module === 'AUTH' && row.userId === req.user.id
      && (row.tenantId || row.companyId) === req.tenantId)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 10)
    .map(({ id, timestamp, ipAddress }) => ({ id, timestamp, ipAddress }));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, logins });
});

authRouter.get('/me', requireAuth, (req: Request, res: Response) => {
  const db = storage.getState();
  const account = db.users.find(u => u.id === req.user.id)!;
  const tenant = db.tenants.find(t => t.id === req.tenantId);
  // 2026-10-16: karar ekranı ve giriş-sonrası yönlendirme bu alandan beslenir.
  // Kilitliyken de AÇIKTIR (trialGate allowlist) — kullanıcı durumunu görür.
  const gate = evaluateTrialGate(tenant || {});
  res.json({ success: true, user: req.user, activeTenant: redactSecretsDeep(tenant),
    allowedTenants: db.tenants.filter(t => canEnterCompany(db, account, t.id)).map(t => ({ id: t.id, name: t.name, title: t.title, status: t.status })),
    trial: { state: gate.state, expiresAt: gate.expiresAt, daysRemaining: gate.daysRemaining, decisionRequired: gate.state === 'DECISION_REQUIRED', packageSelectionRequired: !isPlatformUser(req.user) && isPackageSelectionRequired(tenant || {}) } });
});

// ──────────────────────────────────────────────────────────────────────────
// 4. SWITCH COMPANY (MUHASEBECİ / ÇOKLU ŞİRKET DEĞİŞTİRME)
// ──────────────────────────────────────────────────────────────────────────
export const switchCompany = (req: Request, res: Response) => {
  const db = storage.getState();
  const targetTenantId = req.params.id || req.body.targetTenantId;
  const account = db.users.find(u => u.id === req.user.id)!;
  if (typeof targetTenantId !== 'string' || !canEnterCompany(db, account, targetTenantId)) {
    return res.status(403).json({ success: false, message: 'Bu firmaya geçiş yetkiniz bulunmuyor.' });
  }
  const tenant = db.tenants.find(t => t.id === targetTenantId)!;
  return res.json({ success: true, message: 'Aktif firma değiştirildi.', token: generateToken({ ...account, credentialVersion: req.authCredentialVersion || '' } as User, targetTenantId, req.authMfaVersion, req.authMfaIpHash),
    user: companyIdentity(db, account, targetTenantId), activeTenant: redactSecretsDeep(tenant), company: redactSecretsDeep(tenant), activeCompanyId: targetTenantId });
};
authRouter.post('/switch-company', requireAuth, switchCompany);

// ──────────────────────────────────────────────────────────────────────────
// 5. LIST USERS (KULLANICILARI LİSTELE)
// FAZ 25.1: Korumalı — yalnızca platform/firma yöneticileri kullanıcı listesini görebilir.
// (Bu router global defaultDeny katmanından zaten geçer; burada ek RBAC uygulanır.)
// ──────────────────────────────────────────────────────────────────────────
authRouter.use('/users', usersRouter);
