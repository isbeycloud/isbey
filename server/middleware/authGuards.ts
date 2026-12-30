import { tenantContext } from '../db/tenantConfiguration';
import { subscriptionState } from '../security/erpSubscription';
import { canEnterCompany, companyIdentity } from '../security/memberships';
import { menuAllowsPath } from '../../src/data/erpMenus';
import { serviceAllowsPath, allowsElectronicService } from '../../src/data/serviceAccess';
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { storage } from '../db/storage';
import { warehouseContext } from '../security/warehouseAccess';
import { UserRole } from '../db/schema';
import { userAccounts } from '../services/userAccounts';
import { twoFactorPolicy, mfaClientIp, mfaIpHash, setTrustedBrowserCookie } from '../services/twoFactorAuth';

// FAZ 25.3-E (B-3): PERMISSIONS sabitleri security registry'den re-export edilir —
// route'lar tek import noktasından (authGuards) kanonik kodlara erişir.
// Kodların KAYNAĞI server/security/permissions.ts'tir; burada duplicate TANIM yoktur.
export { PERMISSIONS } from '../security/permissions';

// FAZ 9: Fallback JWT secret YASAK — secret yoksa açıkça hata ver
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET ortam değişkeni tanımlı değil. .env dosyasına JWT_SECRET ekleyin.');
}

// Extend Express Request
declare global {
  namespace Express {
    interface Request {
      user?: any;
      tenantId?: string;
      activeCompanyId?: string;
      userRole?: string;
      userPermissions?: string[];
      authCredentialVersion?: string;
      authMfaVersion?: string;
      authMfaIpHash?: string;
    }
  }
}

/**
 * 1. Require Authentication Guard (JWT & Session Destekli)
 */
export const requireAuth = (req: Request, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  const db = storage.getState();
  let accounts: ReturnType<typeof userAccounts.effectiveUsers>;
  try { accounts = userAccounts.effectiveUsers(); }
  catch { return res.status(503).json({ success: false, message: 'Hesap bilgileri doğrulanamadı. Lütfen tekrar deneyin.' }); }

  let resolvedUser: any = null;
  let resolvedTenantId = '';

  if (authHeader && authHeader.startsWith('Bearer ')) {
    const rawToken = authHeader.replace('Bearer ', '').trim();
    if (rawToken.startsWith('session_')) {
      // GÜVENLİK DÜZELTMESİ (FAZ 25 güvenlik incelemesi): token'dan userId DEĞİL,
      // sessionId okunur ve db.sessions koleksiyonunda DOĞRULANIR.
      // Eski davranış (session_<userId> → doğrudan kullanıcı girişi) sahte token ile
      // herhangi bir kullanıcının kimliğine bürünmeye izin veriyordu.
      const sessionId = rawToken.slice('session_'.length);
      const session = (db.sessions || []).find(s => s.id === sessionId);
      if (!session || session.isRevoked) {
        return res.status(401).json({
          success: false,
          message: 'Oturum bulunamadı veya sonlandırılmış. Lütfen tekrar giriş yapınız.',
          code: 'SESSION_INVALID',
        });
      }
      // Oturum aktifliği: 7 günden uzun süredir hareketsiz oturumlar geçersiz sayılır
      const idleLimitMs = 7 * 24 * 60 * 60 * 1000;
      if (session.lastActiveAt && (Date.now() - new Date(session.lastActiveAt).getTime()) > idleLimitMs) {
        return res.status(401).json({
          success: false,
          message: 'Oturum uzun süre hareketsiz kaldığı için sonlandırıldı. Lütfen tekrar giriş yapınız.',
          code: 'SESSION_EXPIRED',
        });
      }
      resolvedUser = accounts.find(u => u.id === session.userId);
      if (resolvedUser && resolvedUser.credentialVersion !== ((session as typeof session & { credentialVersion?: string }).credentialVersion || '')) {
        return res.status(401).json({ success: false, code: 'CREDENTIALS_CHANGED', message: 'Hesap güvenlik bilgileri değişti. Lütfen tekrar giriş yapın.' });
      }
      req.authCredentialVersion = resolvedUser?.credentialVersion || '';
      if (resolvedUser && session.companyId) {
        // Oturum hangi şirket için açıldıysa tenant o olur (token'dan değiştirilemez)
        resolvedTenantId = session.companyId;
      }
    } else {
      try {
        const decoded: any = jwt.verify(rawToken, JWT_SECRET);
        resolvedUser = accounts.find(u => u.id === decoded.userId);
        if (resolvedUser && resolvedUser.credentialVersion !== (decoded.credentialVersion || '')) {
          return res.status(401).json({ success: false, code: 'CREDENTIALS_CHANGED', message: 'Hesap güvenlik bilgileri değişti. Lütfen tekrar giriş yapın.' });
        }
        req.authCredentialVersion = decoded.credentialVersion || '';
        req.authMfaVersion = typeof decoded.mfaVersion === 'string' ? decoded.mfaVersion : undefined;
        req.authMfaIpHash = typeof decoded.mfaIpHash === 'string' ? decoded.mfaIpHash : undefined;
        if (decoded.tenantId) {
          resolvedTenantId = decoded.tenantId;
        }
      } catch (err: any) {
        return res.status(401).json({
          success: false,
          message: 'Oturum süreniz dolmuş veya geçersiz JWT token. Lütfen tekrar giriş yapınız.',
          code: 'TOKEN_EXPIRED',
        });
      }
    }
  }

  // FAZ 9: "Token yoksa ilk kullanıcı" fallback'i YASAK — kimlik doğrulaması zorunlu
  if (!resolvedUser) {
    return res.status(401).json({
      success: false,
      message: 'Oturum açmanız gerekmektedir.',
      code: 'UNAUTHORIZED',
    });
  }

  if (!resolvedUser.active) {
    return res.status(403).json({
      success: false,
      message: 'Kullanıcı hesabınız pasife alınmıştır. Sistem yöneticinizle iletişime geçiniz.',
      code: 'USER_INACTIVE',
    });
  }

  try {
    const policy = twoFactorPolicy(resolvedUser.id);
    if (policy.enabled && req.authMfaVersion !== policy.version) {
      return res.status(401).json({ success: false, code: 'TWO_FACTOR_REQUIRED', message: 'İki aşamalı doğrulama ile yeniden giriş yapın.' });
    }
    if (policy.enabled && req.authMfaIpHash !== mfaIpHash(mfaClientIp(req))) {
      setTrustedBrowserCookie(res);
      return res.status(401).json({ success: false, code: 'TWO_FACTOR_IP_CHANGED', message: 'IP adresiniz değişti. E-posta koduyla yeniden giriş yapın.' });
    }
  } catch {
    return res.status(503).json({ success: false, code: 'TWO_FACTOR_UNAVAILABLE', message: 'Hesap güvenliği doğrulanamadı. Tekrar deneyin.' });
  }

  // ── 2026-12-01: E-POSTA DOĞRULAMA KAPISI (yalnız ÖZEL uçlarda) ──────────
  // Kural: `emailVerified === false` olan hesap hiçbir iş verisine erişemez.
  // `undefined` (alanı taşımayan ESKİ hesaplar) doğrulanmış sayılır — mevcut
  // müşteriler yeni sürümde kilitlenmez.
  //
  // NEDEN BURADA: kapı `requireAuth` içinde olunca /api/* altındaki HER korumalı
  // uç otomatik kapsanır. Tek tek route'lara yazmak, yeni eklenen bir ucu
  // korumasız bırakma riski taşır.
  //
  // İSTİSNA: doğrulama akışının KENDİSİ (`/api/auth/email-verification/*`) ve
  // oturum kapatma çalışabilmeli. Aksi hâlde kullanıcı kilitlenir.
  if (resolvedUser.emailVerified === false) {
    const yol = (req.originalUrl || req.url).split('?')[0];
    const dogrulamaAkisi = /^\/api\/auth\/email-verification(\/|$)/.test(yol)
      || /^\/api\/auth\/(logout|me)(\/|$)/.test(yol);
    if (!dogrulamaAkisi) {
      return res.status(403).json({
        success: false,
        message: 'E-posta adresiniz doğrulanmadı. Kayıt sırasında gönderilen 6 haneli kodu girin.',
        code: 'EMAIL_VERIFICATION_REQUIRED',
      });
    }
  }

  if (!canEnterCompany(db, resolvedUser, resolvedTenantId)) {
    return res.status(403).json({ success: false, message: 'Bu firmada aktif üyeliğiniz bulunmuyor veya firma erişime kapalı.', code: 'MEMBERSHIP_REQUIRED' });
  }
  const identity = companyIdentity(db, resolvedUser, resolvedTenantId);
  if (!identity.roleSlugs.length) {
    return res.status(403).json({ success: false, message: 'Bu firma üyeliğine geçerli bir rol atanmamış.', code: 'MEMBERSHIP_ROLE_REQUIRED' });
  }
  req.user = identity;
  req.tenantId = resolvedTenantId;
  req.activeCompanyId = resolvedTenantId;
  req.userRole = identity.roleSlugs[0] || '';
  req.userPermissions = identity.permissionCodes;
  const subscription = subscriptionState(db.tenants.find(t => t.id === resolvedTenantId)!);
  const path = (req.originalUrl || req.url).split('?')[0];
  if (!serviceAllowsPath(identity.serviceMenuIds, path)) return res.status(403).json({ success: false, code: 'SERVICE_ACCESS_DENIED', message: 'Bu hizmet seçili paketlerinizde bulunmuyor.' });
  const electronicService = /\/edefter(\/|$)/.test(path) ? 'EDEFTER' : /\/incoming-despatches(\/|$)/.test(path) ? 'EIRSALIYE' : null;
  if (electronicService && !allowsElectronicService(identity.serviceModuleIds, electronicService)) return res.status(403).json({ success: false, code: 'SERVICE_ACCESS_DENIED', message: 'Bu e-hizmet seçili paketlerinizde bulunmuyor.' });
  if (!menuAllowsPath(identity.allowedMenuIds, path)) return res.status(403).json({ success: false, code: 'MENU_ACCESS_DENIED', message: 'Bu menü için erişim yetkiniz kapalı.' });
  const sessionOperation = /\/auth\/(switch-company|logout)$/.test(path) || /\/companies\/[^/]+\/switch$/.test(path);
  // 2026-10-16: e-Dönüşüm KARAR uçları abonelik yazı bloğundan muaftır. Deneme
  // süresi gerçekten dolmuş firmada abonelik EXPIRED olur; karar uçları kapalı
  // olsaydı kullanıcı kararını VEREMEZ ve kilit hiç açılmazdı (ölü kilit).
  // Bu uçlar iş verisi yazmaz — yalnız karar/başvuru kaydı (tenant kapsamlı).
  const decisionOperation = /^\/api\/v1\/e-donusum\/(choice|applications)(\/|$)/.test(path);
  // Identity maintenance does not post accounting data; it retains route-level
  // membership, permission and current-password checks during read-only periods.
  const identityOperation = (req.method === 'PUT' && /^\/api\/user-accounts\/[^/]+\/profile$/.test(path))
    || (req.method === 'POST' && /^\/api\/user-accounts\/[^/]+\/(password|password-email)$/.test(path))
    || (req.method === 'POST' && /^\/api\/auth\/two-factor\/settings\/(start|confirm)$/.test(path));
  const supportOperation = req.method === 'POST' && (/^\/api\/support\/tickets(\/[^/]+\/responses)?$/.test(path)
    || /^\/api\/platform-notices\/(?:read-all|[^/]+\/read)\/?$/.test(path));
  const renewalRequest = req.method === 'POST' && /^\/api\/e-services\/plan-requests\/?$/.test(path);
  // 2026-12-30: DIŞ MALİ MÜŞAVİR salt-okunur. Slug üzerinden kilitlenir; etkin
  // MUHASEBE rolü tek başına yazma yetkisi vermez. İzinli yazmalar yalnız
  // evrak talebi + kimlik/oturum/destek işlemleridir (aşağıdaki istisnalar).
  const externalAccountantOnly = identity.roleSlugs.includes('external_accountant')
    && !identity.roleSlugs.includes('accountant') && !identity.roleSlugs.includes('company_admin')
    && !identity.roleSlugs.includes('platform_admin');
  const externalAccountantWrite = req.method === 'POST' && /^\/api\/v1\/accountant\/requests\/?$/.test(path);
  if (externalAccountantOnly && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
    && !externalAccountantWrite && !sessionOperation && !identityOperation && !supportOperation) {
    return res.status(403).json({ success: false, code: 'EXTERNAL_ACCOUNTANT_READONLY', message: 'Dış mali müşavir hesabı salt okunur yapıdadır; kayıt değiştirilemez. Evrak talebi oluşturulabilir.' });
  }
  if (!identity.roleSlugs.includes('platform_admin') && subscription !== 'ACTIVE'
      && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !sessionOperation && !decisionOperation && !identityOperation && !supportOperation && !renewalRequest) {
    return res.status(403).json({ success: false, code: `ERP_SUBSCRIPTION_${subscription}`, message: 'ERP aboneliği etkin değil. Görüntüleme açık; yeni kayıt ve değişiklik için abonelik yenilenmeli.' });
  }
  warehouseContext.run({ tenantId: resolvedTenantId, userId: identity.id,
    platform: identity.roleSlugs.includes('platform_admin'), ids: identity.allowedWarehouseIds },
  () => tenantContext.run(resolvedTenantId, next));
};

/**
 * 2. Role-Based Access Control Guard
 */
export const requireRole = (...allowedRoles: (UserRole | string)[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Oturum açmanız gerekmektedir.',
        code: 'UNAUTHORIZED',
      });
    }

    // Super Admin has universal access
    if (user.role === 'SUPER_ADMIN' || req.userRole === 'platform_admin') {
      return next();
    }

    const currentRoles = [...(user.effectiveRoles || [user.role]), ...(user.roleSlugs || [])].filter(Boolean);
    const hasRole = allowedRoles.some(r => currentRoles.includes(r as any));

    if (!hasRole) {
      return res.status(403).json({
        success: false,
        message: 'Bu işlem için yetkiniz bulunmamaktadır.',
        code: 'FORBIDDEN_ROLE',
      });
    }

    next();
  };
};

/**
 * 3. Granular Permission Guard (Örn: 'customers.create', 'invoices.delete')
 */
export function hasRequestPermission(req: Request, permissionCode: string): boolean {
  if (!req.user) return false;
  if (req.user.role === 'SUPER_ADMIN' || req.userRole === 'platform_admin') return true;
  const permissions = req.userPermissions || [];
  return permissions.includes('*') || permissions.includes(permissionCode) || permissions.includes(`${permissionCode.split('.')[0]}.*`);
}

export const requirePermission = (permissionCode: string, ...alternativeCodes: string[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user) {
      return res.status(401).json({ success: false, message: 'Oturum açmanız gerekmektedir.', code: 'UNAUTHORIZED' });
    }

    if (![permissionCode, ...alternativeCodes].some(code => hasRequestPermission(req, code))) {
      return res.status(403).json({
        success: false,
        message: alternativeCodes.length
          ? 'Bu işlem için gerekli izinlerden birine sahip olmanız gerekir.'
          : `Bu işlem için gerekli '${permissionCode}' iznine sahip değilsiniz.`,
        code: 'FORBIDDEN_PERMISSION',
        requiredPermission: permissionCode,
      });
    }

    next();
  };
};

/**
 * 4. Tenant Resolver & Isolation Guard (IDOR Koruması)
 */
export const resolveTenant = (req: Request, res: Response, next: NextFunction) => {
  const db = storage.getState();
  const tenantId = req.tenantId;
  if (!tenantId) {
    return res.status(403).json({ success: false, code: 'TENANT_REQUIRED', message: 'İşlem için doğrulanmış firma seçimi zorunludur.' });
  }
  const tenant = (db.tenants || []).find(t => t.id === tenantId);

  if (!tenant) {
    return res.status(404).json({
      success: false,
      message: 'İşlem yapılmak istenen şirket/tenant bulunamadı.',
      code: 'TENANT_NOT_FOUND',
    });
  }

  if (tenant.status === 'SUSPENDED') {
    return res.status(403).json({
      success: false,
      message: 'Bu şirket hesabı askıya alınmıştır. Lütfen destek ile iletişime geçiniz.',
      code: 'TENANT_SUSPENDED',
    });
  }

  next();
};

/**
 * 5. Company Service Entitlement Guard
 */
export const requireService = (serviceCode: string) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const db = storage.getState();
    const activeTenantId = req.tenantId || db.activeTenantId || 'tnt-isbey';
    const tenant = (db.tenants || []).find(t => t.id === activeTenantId);

    if (!tenant) {
      return next();
    }

    if (tenant.status === 'SUSPENDED') {
      return res.status(403).json({
        success: false,
        message: 'Firmanız askıya alınmıştır. İşlem gerçekleştiremezsiniz.',
        code: 'COMPANY_SUSPENDED',
      });
    }

    if (subscriptionState(tenant) !== 'ACTIVE' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.userRole !== 'platform_admin') {
      return res.status(403).json({
        success: false,
        message: 'Firma lisansınızın süresi dolmuştur. Sistem yöneticinizle iletişime geçin.',
        code: 'COMPANY_EXPIRED',
      });
    }

    const hasActiveService = tenant.activeServices
      ? tenant.activeServices.some(s => s.serviceCode === serviceCode && s.status === 'ACTIVE')
      : (tenant.activeModules as string[] || []).includes(serviceCode);

    if (!hasActiveService) {
      return res.status(403).json({
        success: false,
        message: 'Bu özellik firmanızın aktif hizmetleri arasında bulunmamaktadır.',
        code: 'SERVICE_NOT_ENABLED',
        serviceCode,
      });
    }

    next();
  };
};

/**
 * 6. Company License Status Guard
 */
export const checkLicenseStatus = (req: Request, res: Response, next: NextFunction) => {
  const db = storage.getState();
  const activeTenantId = req.tenantId || db.activeTenantId || 'tnt-isbey';
  const tenant = (db.tenants || []).find(t => t.id === activeTenantId);

  if (tenant) {
    if (tenant.status === 'SUSPENDED') {
      return res.status(403).json({
        success: false,
        message: 'Firmanız askıya alınmıştır. Sistem yöneticinizle iletişime geçiniz.',
        code: 'COMPANY_SUSPENDED',
      });
    }
    if (subscriptionState(tenant) !== 'ACTIVE' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.userRole !== 'platform_admin') {
      return res.status(403).json({
        success: false,
        message: 'Firma lisansınızın süresi dolmuştur. Sistem yöneticinizle iletişime geçin.',
        code: 'LICENSE_EXPIRED',
      });
    }
  }

  next();
};
