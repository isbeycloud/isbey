import type { AppView } from '../context/AppContext';
import type { SidebarGroup } from './modulePermissions';

// Presentation only: every destination still passes the existing package and role gates.
export function packageSidebar(groups: SidebarGroup[], canAccess: (view: string) => boolean): SidebarGroup[] {
  const candidates = groups.map(group => ({ ...group, moduleIds: group.moduleIds.filter(canAccess) }));
  // Role sidebar lists are not exhaustive; include each entitled service once.
  const listed = new Set(candidates.flatMap(group => group.moduleIds));
  const services: AppView[] = ['dashboard', 'cari', 'alis', 'satis', 'stok', 'faturalar', 'kasa', 'banka', 'teklif', 'irsaliye', 'gider', 'ceksenet', 'personel', 'pos', 'muhasebe', 'vergi', 'raporlar', 'documents', 'ai', 'otomasyon'];
  const missing = services.filter(id => !listed.has(id) && canAccess(id));
  if (missing.length) candidates.push({ groupLabel: 'PAKET HİZMETLERİ', moduleIds: missing });
  const all = new Set(candidates.flatMap(group => group.moduleIds));
  // The Hızlı Bilişim menu owns these destinations in the sidebar.
  const hidden = new Set<AppView>(['edonusum']);
  if (all.has('faturalar')) {
    if (canAccess('irsaliye')) hidden.add('irsaliye');
  }
  if (all.has('kasa')) hidden.add('finans');
  if (all.has('ai-merkezi')) hidden.add('ai');
  const management = (['companies', 'tenants', 'platform-admin', 'saas-admin'] as AppView[]).filter(id => all.has(id));
  management.slice(1).forEach(id => hidden.add(id));
  const core = (['dashboard', 'cari', 'alis', 'satis'] as AppView[]).filter(id => all.has(id));
  const seen = new Set<AppView>(core);
  const remaining = candidates.map(group => ({ ...group, moduleIds: group.moduleIds.filter(id => {
    if (hidden.has(id) || seen.has(id)) return false;
    seen.add(id); return true;
  }) })).filter(group => group.moduleIds.length > 0);
  return core.length ? [{ groupLabel: 'İŞLEMLER', moduleIds: core }, ...remaining] : remaining;
}

const sidebarOrder: SidebarGroup[] = [
  { groupLabel: 'ERP', moduleIds: [
    'dashboard', 'cari', 'alis', 'satis', 'faturalar', 'borc-takibi', 'teklif', 'irsaliye', 'gider', 'stok', 'kasa', 'banka',
    'ceksenet', 'pos', 'personel', 'muhasebe', 'vergi', 'raporlar', 'rapor-tasarimci', 'rapor-detay', 'muhasebe-kontrol',
    'ai', 'ai-merkezi', 'support',
  ] },
  { groupLabel: 'E-Belge', moduleIds: ['hizlibilisim', 'edonusummerkezi', 'gelen-belgeler'] },
  { groupLabel: 'Ayarlar', moduleIds: [
    'ayarlar', 'companies', 'tenants', 'platform-admin', 'saas-admin', 'kullanici-hesaplari', 'mali-musavir', 'dealers',
    'subscription', 'customer-billing', 'whitelabel-settings', 'developer-portal', 'marketplace-store', 'activity-logs',
    'otomasyon', 'documents', 'hizmetler',
  ] },
];

export function orderSidebarGroups(eligible: SidebarGroup[], hasHizliLinks: boolean): SidebarGroup[] {
  const visible = new Set(eligible.flatMap(group => group.moduleIds));
  visible.add('hizmetler');
  if (hasHizliLinks) visible.add('hizlibilisim');
  else visible.delete('hizlibilisim');
  return sidebarOrder.map(group => ({ ...group, moduleIds: group.moduleIds.filter(id => visible.has(id)) }))
    .filter(group => group.moduleIds.length > 0);
}

export const invoiceWorkspaceTabs = [
  { id: 'satis', module: 'satis', label: 'Satış Faturaları' },
  { id: 'alis', module: 'alis', label: 'Alış Faturaları' },
  { id: 'efatura', module: 'edonusum', label: 'e-Fatura & e-Arşiv Portalı' },
  { id: 'irsaliye', module: 'irsaliye', label: 'e-İrsaliyeler & Sevk' },
  { id: 'sorgulama', module: 'faturalar', label: 'Belge Sorgulama' },
] as const;

export function packageAllowsSetting(tab: string, canAccess: (view: string) => boolean): boolean {
  const required: Record<string, string[]> = {
    HIZLI_CONNECT: ['edonusum'], HIZLI_BILISIM: ['edonusum'],
    TEMPLATES: ['faturalar', 'irsaliye', 'edonusum'], INVOICE_DESIGN: ['faturalar'],
    SEQUENCES: ['faturalar', 'irsaliye', 'edonusum'], PRICE_LISTS: ['cari', 'stok'],
  };
  return !required[tab] || required[tab].some(canAccess);
}
