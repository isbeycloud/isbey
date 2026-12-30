import type { LoginResult } from '../types/twoFactorAuth';
import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import type { User, Tenant } from '../types';
import { api } from '../services/api';
import { canAccessMembershipModule, getUserWorkspace, getInitialViewForRole, hasPermission as _hasPermission } from '../utils/modulePermissions';
import type { UserWorkspace } from '../utils/modulePermissions';
import type { AppView } from './AppContext';
import { ERP_MENUS, menuAllowsView } from '../data/erpMenus';
import { serviceAllowsView } from '../data/serviceAccess';

interface AuthContextType {
  user: User | null;
  activeTenant: Tenant | null;
  allowedTenants: Tenant[];
  isAuthenticated: boolean;
  isLoading: boolean;
  showOnboardingWizard: boolean;
  setShowOnboardingWizard: (show: boolean) => void;
  login: (credentials: { username?: string; email?: string; password: string }) => Promise<LoginResult>;
  verifyTwoFactorCode: (data: { challengeId: string; code: string }) => Promise<LoginResult>;
  register: (data: {
    fullName: string;
    email: string;
    phone?: string;
    companyName: string;
    taxNumber?: string;
    taxOffice?: string;
    city?: string;
    password: string;
  }) => Promise<{ success: boolean; message?: string; isFirstLogin?: boolean }>;
  // 2026-10-16 (kayıt akışı): VKN ile self-servis kayıt. Firma bilgisi Hızlı
  // Bilişim'den çekilir, 14 gün deneme açılır, geçici şifre e-posta ile gider.
  // Kaynakta şifre alanı YOKTUR — kullanıcı şifreyi mailden alır.
  registerByVkn: (data: {
    vknTckn: string;
    fullName: string;
    email: string;
    phone?: string;
    password: string;
    passwordConfirm?: string;
  }) => Promise<{ success: boolean; message?: string; username?: string; email?: string; verificationId?: string; verificationDelivery?: string; verificationMessage?: string; trialDays?: number }>;
  /** 2026-12-01: 6 haneli kod doğrulanır; başarılıysa oturum BURADA açılır. */
  verifyEmailCode: (data: { verificationId?: string; code: string }) => Promise<{ success: boolean; message?: string; code?: string; attemptsLeft?: number }>;
  resendEmailCode: (data: { verificationId?: string; email?: string }) => Promise<{ success: boolean; message?: string; code?: string; retryAfterSeconds?: number; verificationId?: string }>;
  // 2026-10-16: aktif firmanın deneme durumu (AuthContext dışında karar ekranı
  // da okur; giriş sonrası `decisionRequired` ise kullanıcı hizmetlere yönlenir).
  trial: { state: string; expiresAt: string | null; daysRemaining: number; decisionRequired: boolean; packageSelectionRequired?: boolean } | null;
  logout: () => void;
  switchCompany: (tenantId: string) => Promise<boolean>;
  refreshProfile: () => Promise<void>;
  can: (action: 'view' | 'add' | 'edit' | 'delete' | 'print' | 'export', module: string) => boolean;
  /** FAZ 17: Modül erişim kontrolü — canAccessModule('platform-admin') */
  canAccessModule: (moduleId: string) => boolean;
  /** FAZ 17: Kullanıcının birincil çalışma alanı */
  userWorkspace: UserWorkspace;
  /** FAZ 17: Login sonrası yönlendirilecek başlangıç view'u */
  getInitialView: () => AppView;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [activeTenant, setActiveTenant] = useState<Tenant | null>(null);
  const [allowedTenants, setAllowedTenants] = useState<Tenant[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showOnboardingWizard, setShowOnboardingWizard] = useState(false);
  const [trial, setTrial] = useState<{ state: string; expiresAt: string | null; daysRemaining: number; decisionRequired: boolean; packageSelectionRequired?: boolean } | null>(null);
  const sessionGeneration = useRef(0);

  const refreshProfile = async () => {
    const generation = sessionGeneration.current;
    const token = localStorage.getItem('isbey_token');
    try {
      const res = await api.getMe();
      if (!token || generation !== sessionGeneration.current || localStorage.getItem('isbey_token') !== token) return;
      if (res.success && res.user) {
        setUser(res.user);
        if (res.activeTenant) setActiveTenant(res.activeTenant);
        if (res.allowedTenants) setAllowedTenants(res.allowedTenants);
        // 2026-10-16: karar durumu profil yanıtından okunur (sunucu `trial`
        // alanını login/register/me yanıtlarında döner; yoksa eski değer korunur).
        if ((res as any).trial) setTrial((res as any).trial);
      }
    } catch (err) {
      console.warn('[AUTH] Session check fallback');
    }
  };

  useEffect(() => {
    const checkAuth = async () => {
      const generation = sessionGeneration.current;
      try {
        const token = localStorage.getItem('isbey_token');
        if (token) {
          await refreshProfile();
        } else {
          // Dev default fallback if no explicit logout
          const res = await api.getMe();
          if (generation !== sessionGeneration.current || localStorage.getItem('isbey_token') !== token) return;
          if (res.success && res.user) {
            setUser(res.user);
            if (res.activeTenant) setActiveTenant(res.activeTenant);
            if (res.allowedTenants) setAllowedTenants(res.allowedTenants);
          }
        }
      } catch (err) {
        console.warn('Auth initialization check failed');
      } finally {
        setIsLoading(false);
      }
    };
    checkAuth();
  }, []);

  const performLogin = async (operation: () => ReturnType<typeof api.login>): Promise<LoginResult> => {
    const generation = ++sessionGeneration.current;
    try {
      const res = await operation();
      if (generation !== sessionGeneration.current) return { success: false, message: 'Oturum işlemi geçerliliğini yitirdi. Yeniden giriş yapın.' };
      if (res.twoFactorRequired && res.challengeId) {
        return { success: false, twoFactorRequired: true, challenge: { challengeId: res.challengeId, email: res.email || '',
          channels: res.channels, expiresInSeconds: res.expiresInSeconds || 300, retryAfterSeconds: res.retryAfterSeconds || 60 }, message: res.message };
      }
      if (res.success && res.user && res.token) {
        localStorage.setItem('isbey_token', res.token);
        setUser(res.user);
        if (res.activeTenant) setActiveTenant(res.activeTenant);
        // 2026-10-16: giriş engellenmez; süresi dolmuş deneme + verilmemiş karar
        // giriş yanıtında BİLDİRİLİR, kullanıcı karar için içeri alınır.
        const gateTrial = (res as any).trial;
        if (gateTrial) setTrial(gateTrial);
        await refreshProfile();
        return { success: true, message: res.message, trialDecisionRequired: gateTrial?.decisionRequired === true };
      }
      return { success: false, message: res.message || 'Giriş başarısız.' };
    } catch (err: any) {
      return { success: false, message: err.message || 'Giriş yapılamadı.' };
    }
  };

  const login = (credentials: { username?: string; email?: string; password: string }) => performLogin(() => api.login(credentials));
  const verifyTwoFactorCode = (data: { challengeId: string; code: string }) => performLogin(() => api.verifyTwoFactor(data));

  const registerByVkn = async (data: {
    vknTckn: string;
    fullName: string;
    email: string;
    phone?: string;
    password: string;
    passwordConfirm?: string;
  }): Promise<{ success: boolean; message?: string; username?: string; email?: string; verificationId?: string; verificationDelivery?: string; verificationMessage?: string; trialDays?: number }> => {
    const generation = ++sessionGeneration.current;
    try {
      const res = await api.registerByVkn(data);
      if (generation !== sessionGeneration.current) return { success: false, message: 'Oturum işlemi geçerliliğini yitirdi. Yeniden giriş yapın.' };
      // 2026-12-01: OTURUM AÇILMAZ. Kayıt yalnız doğrulama ekranını açar;
      // token, kod doğrulandıktan sonra `verifyEmailCode` içinde yazılır.
      if (res.success && res.verificationRequired) {
        return {
          success: true, message: res.message, username: res.username, email: res.email,
          verificationId: res.verificationId, verificationDelivery: res.verificationDelivery,
          verificationMessage: res.verificationMessage, trialDays: res.trialDays,
        };
      }
      return { success: false, message: res.message || 'Kayıt başarısız.' };
    } catch (err: any) {
      return { success: false, message: err.message || 'Kayıt işlemi başarısız.' };
    }
  };

  /**
   * 2026-12-01: E-posta doğrulama kodunu gönderir. Başarılıysa oturum BURADA
   * açılır — kayıt anında değil. Token yalnız sunucu doğrulamayı onayladıktan
   * sonra yazılır.
   */
  const verifyEmailCode = async (data: { verificationId?: string; code: string }): Promise<{ success: boolean; message?: string; code?: string; attemptsLeft?: number }> => {
    const generation = ++sessionGeneration.current;
    try {
      const res = await api.verifyEmailCode(data);
      if (generation !== sessionGeneration.current) return { success: false, message: 'Oturum işlemi geçerliliğini yitirdi. Yeniden giriş yapın.' };
      if (res.success && res.token && res.user) {
        localStorage.setItem('isbey_token', res.token);
        setUser(res.user);
        if (res.activeTenant) setActiveTenant(res.activeTenant);
        setTrial(res.trial || null);
        await refreshProfile();
        return { success: true, message: res.message };
      }
      return { success: false, message: res.message || 'Doğrulama başarısız.', code: res.code, attemptsLeft: res.attemptsLeft };
    } catch (err: any) {
      return { success: false, message: err.message || 'Doğrulama başarısız.', code: err?.code, attemptsLeft: err?.attemptsLeft };
    }
  };

  const resendEmailCode = async (data: { verificationId?: string; email?: string }): Promise<{ success: boolean; message?: string; code?: string; retryAfterSeconds?: number; verificationId?: string }> => {
    try {
      const res = await api.resendEmailCode(data);
      return { success: res.success, message: res.message, code: res.code, retryAfterSeconds: res.retryAfterSeconds, verificationId: res.verificationId };
    } catch (err: any) {
      return { success: false, message: err.message || 'Kod gönderilemedi.', code: err?.code, retryAfterSeconds: err?.retryAfterSeconds };
    }
  };

  const register = async (data: {
    fullName: string;
    email: string;
    phone?: string;
    companyName: string;
    taxNumber?: string;
    taxOffice?: string;
    city?: string;
    password: string;
  }): Promise<{ success: boolean; message?: string; isFirstLogin?: boolean }> => {
    const generation = ++sessionGeneration.current;
    try {
      const res = await api.register(data);
      if (generation !== sessionGeneration.current) return { success: false, message: 'Oturum işlemi geçerliliğini yitirdi. Yeniden giriş yapın.' };
      if (res.success && res.user) {
        if (res.token) {
          localStorage.setItem('isbey_token', res.token);
        }
        setUser(res.user);
        if (res.tenant) setActiveTenant(res.tenant);
        setTrial((res as any).trial || null);
        await refreshProfile();
        return { success: true, message: res.message, isFirstLogin: res.isFirstLogin };
      }
      return { success: false, message: res.message || 'Kayıt başarısız.' };
    } catch (err: any) {
      return { success: false, message: err.message || 'Kayıt işlemi başarısız.' };
    }
  };

  const logout = () => {
    sessionGeneration.current++;
    setTrial(null);
    localStorage.removeItem('isbey_token');
    setUser(null);
    setActiveTenant(null);
    setAllowedTenants([]);
  };

  useEffect(() => {
    const requireNewProof = () => logout();
    window.addEventListener('isbey:mfa-ip-changed', requireNewProof);
    return () => window.removeEventListener('isbey:mfa-ip-changed', requireNewProof);
  }, []);

  const switchCompany = async (tenantId: string): Promise<boolean> => {
    const generation = ++sessionGeneration.current;
    const token = localStorage.getItem('isbey_token');
    try {
      const res = await api.switchCompany(tenantId);
      if (generation !== sessionGeneration.current || localStorage.getItem('isbey_token') !== token) return false;
      if (res.success && res.token) {
        localStorage.setItem('isbey_token', res.token);
        setUser(res.user);
        setActiveTenant(res.activeTenant);
        setTrial((res as any).trial || null);
        await refreshProfile();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  // Role-Based Access Control logic (mevcut — korundu)
  const can = (action: 'view' | 'add' | 'edit' | 'delete' | 'print' | 'export', module: string): boolean => {
    if (!user) return false;
    // 2026-12-30: Dış müşavir salt okunur — yalnız görüntüleme/yazdırma/dışa aktarma.
    if ((user.roleSlugs || []).includes('external_accountant') && !['view', 'print', 'export'].includes(action)) return false;
    const roles = user.effectiveRoles || [user.role];
    return roles.some(role => _hasPermission(role, action, module));
  };

  // FAZ 17: Merkezi modül erişim kontrolü
  const canAccessModule = (moduleId: string): boolean => {
    if (!user) return false;
    // UserPermission[] → modül adı string'lerine çevir (module.canView kontrolü)
    return serviceAllowsView(user.serviceMenuIds, moduleId) && menuAllowsView(user.allowedMenuIds, moduleId) && canAccessMembershipModule(user.effectiveRoles || [user.role], user.permissionCodes, moduleId);
  };

  // FAZ 17: Aktif çalışma alanı
  const userWorkspace: UserWorkspace = user ? getUserWorkspace(user.role) : 'ERP';

  // FAZ 17: Login sonrası başlangıç view
  // 2026-10-16: deneme kararı BEKLİYORSA kullanıcı hizmetlere yönlenir — karar
  // ekranı oradadır (veri görünümleri sunucuda kilitlidir, istemci yalnız yönlendirir).
  const getInitialView = (): AppView => {
    if (!user) return 'dashboard';
    if (trial?.decisionRequired) return 'hizmetler';
    if (trial?.packageSelectionRequired) return 'dashboard';
    const home = getInitialViewForRole(user.role);
    if (canAccessModule(home)) return home;
    // Paket kapsamındaki ilk yetkili iş ekranından başla; kapalı bir özet
    // ekranına veya her girişte yeniden paket seçimine yönlendirme.
    const first = ERP_MENUS.flatMap(menu => menu.views).find(view => canAccessModule(view));
    return (first || 'hizmetler') as AppView;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        activeTenant,
        allowedTenants,
        isAuthenticated: !!user,
        isLoading,
        showOnboardingWizard,
        setShowOnboardingWizard,
        login,
        verifyTwoFactorCode,
        register,
        registerByVkn,
    verifyEmailCode,
    resendEmailCode,
        trial,
        logout,
        switchCompany,
        refreshProfile,
        can,
        canAccessModule,
        userWorkspace,
        getInitialView,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
};
