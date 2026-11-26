import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../services/api';

/**
 * 2026-10-12: Kullanıcı kapsamı → sidebar modül eşlemesi. Kapsam menüleri
 * muhasebeci ekranındaki adlardır; burada uygulamanın modül kimliklerine
 * çevrilir. Eşlenmeyen modül KISITLANMAZ (varsayılan-açık).
 */
const SCOPE_TO_MODULES: Record<string, string[]> = {
  'dashboard': ['dashboard'],
  'maas': ['personel'],
  'vergi': ['vergi'],
  'finansal-tablolar': ['muhasebe', 'raporlar'],
  'alis-faturalari': ['alis', 'faturalar'],
  'satis-faturalari': ['satis', 'faturalar'],
  'cekler': ['ceksenet'],
  'senetler': ['ceksenet'],
  'masraflar': ['gider'],
  'kdv-detaylari': ['vergi', 'muhasebe'],
  'ba-bs': ['muhasebe', 'raporlar'],
  'vadesi-gecenler': ['cari', 'raporlar'],
  'stok-durum': ['stok'],
  'banka-hareketleri': ['kasa', 'banka'],
  'musteri-listesi': ['cari'],
};

/**
 * Kapsam menüsü kapalıysa ilgili modülleri gizler. Kapsam YOKSA (null) veya
 * menü belirtilmemişse modül AÇIK kalır.
 */
function scopeAllowsModule(
  scopeMenus: Partial<Record<string, boolean>> | null,
  moduleId: string
): boolean {
  if (!scopeMenus) return true;
  for (const [scopeKey, visible] of Object.entries(scopeMenus)) {
    if (visible === false && (SCOPE_TO_MODULES[scopeKey] || []).includes(moduleId)) {
      return false;
    }
  }
  return true;
}

export function useNavigationAccess() {
  const { canAccessModule, activeTenant, user } = useAuth();
  const tenantId = activeTenant?.id;
  const userId = user?.id;
  const [scope, setScope] = useState<{ tenantId?: string; userId?: string; menus: Partial<Record<string, boolean>> }>();
  useEffect(() => {
    let cancelled = false;
    api.getMyScope()
      .then(res => {
        if (!cancelled && res.success) setScope({ tenantId, userId, menus: res.scope?.menus || {} });
      })
      .catch(() => { /* Mevcut rol ve paket denetimleri uygulanmaya devam eder. */ });
    return () => { cancelled = true; };
  }, [tenantId, userId]);
  const scopeMenus = scope && scope.tenantId === tenantId && scope.userId === userId ? scope.menus : null;
  return (view: string) => canAccessModule(view) && scopeAllowsModule(scopeMenus, view);
}
