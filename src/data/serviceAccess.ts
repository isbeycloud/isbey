import { ERP_MENUS } from './erpMenus';

export function allowsElectronicService(modules: string[] | null | undefined, service: string): boolean {
  return modules == null || modules.includes('*') || modules.some(m => m.replace(/_/g, '').toUpperCase() === service.toUpperCase());
}

const MODULE_MENUS: Record<string, string[]> = {
  CARI: ['cari'], STOK: ['stok'], FATURA: ['faturalar'], POS: ['pos'],
  KASA: ['kasa'], BANKA: ['banka'], CEK_SENET: ['ceksenet'],
  TEKLIF_SIPARIS: ['teklif'], IRSALIYE: ['irsaliye'], PERSONEL: ['personel'],
  EFATURA: ['edonusum'], E_FATURA: ['edonusum'], EARSIV: ['edonusum'],
  EIRSALIYE: ['edonusum'], ESMM: ['edonusum'], EDEFTER: ['edonusum'],
  RAPORLAR: ['raporlar'], MUHASEBE: ['muhasebe'], AI_ASISTAN: ['ai'],
  DOCUMENTS: ['documents'], OTOMASYON: ['otomasyon'],
  GIDER: ['gider'], FORM_DESIGNER: ['form-designer'],
};

export function menusForModules(modules: string[]): string[] {
  if (modules.includes('*')) return [...ERP_MENUS.map(m => m.id), 'form-designer'];
  return [...new Set(modules.flatMap(m => MODULE_MENUS[m.toUpperCase()] || []))];
}

const COMMON_VIEWS = ['dashboard', 'kullanici-hesaplari', 'hizmetler', 'ayarlar', 'admin', 'roles-permissions', 'companies',
  'support', 'support-center', 'device-security', 'activity-logs'];
const EXTRA_VIEWS: Record<string, string> = {
  'document-ai': 'ai', 'nakit-tahmin': 'ai', 'saha-tahsilat': 'kasa',
  'mobil-pos': 'pos', 'banka-mutabakat': 'banka', 'odeme-linkleri': 'kasa',
  'gelismis-raporlar': 'raporlar', 'tasks': 'documents', 'approvals': 'documents',
  collaboration: 'documents', 'client-portal': 'documents',
  'form-designer': 'form-designer',
};

// Null preserves existing accounts; an empty selection grants no business service.
export function serviceAllowsView(menus: string[] | null | undefined, view: string): boolean {
  if (menus == null || COMMON_VIEWS.includes(view)) return true;
  const menu = ERP_MENUS.find(m => (m.views as readonly string[]).includes(view));
  return menus.includes(menu?.id || EXTRA_VIEWS[view] || '');
}

export function serviceAllowsPath(menus: string[] | null | undefined, path: string): boolean {
  if (menus == null) return true;
  const normalized = path.split('?')[0].replace(/^\/api\/(v1\/)?/, '');
  if (/^transfer\/(invoices\/(options|preview|apply)|jobs\/[^/]+)\/?$/.test(normalized)) return menus.includes('faturalar');
  if (/^transfer\/statement\/(options|preview|apply)\/?$/.test(normalized)) return menus.includes('banka');
  if (normalized === 'dashboard/summary') return true;
  if (/^financial-operation-status\/[^/]+$/.test(normalized)) return true;
  if (/^platform-notices(\/|$)/.test(normalized)) return true;
  if (/^due-alerts(\/|$)/.test(normalized)) return menus.includes('faturalar') || menus.includes('ceksenet') || menus.includes('cari');
  if (normalized === 'transfer-jobs' || normalized === 'transfer-jobs/') return menus.includes('edonusum') && (menus.includes('faturalar') || menus.includes('irsaliye'));
  if (normalized === 'transfer-jobs/invoice-preview') return menus.includes('edonusum') && menus.includes('faturalar');
  if (normalized === 'e-documents/incoming/bulk-transfer') return menus.includes('edonusum') && menus.includes('faturalar');
  if (/^e-documents\/erp-invoices\/[^/]+\/visual$/.test(normalized)) return menus.includes('faturalar');
  if (/^e-documents\/erp-waybills\/[^/]+\/visual$/.test(normalized)) return menus.includes('irsaliye');
  if (/^document-templates(\/|$)/.test(normalized)) return ['faturalar', 'irsaliye', 'edonusum'].some(id => menus.includes(id));
  if (/^(auth|e-services|users|user-accounts|roles|permissions|invitations|members|companies|tenants|settings|notifications|support|support-faz8|devices|activity-logs|audit|subscriptions|credits|payments|usage|checkout|package-checkout|billing|onboarding)(\/|$)/.test(normalized)) {
    if (/^e-services\/invoice-history\/(bulk-import|import)$/.test(normalized)) return menus.includes('edonusum') && menus.includes('faturalar');
    if (normalized === 'e-services/invoice-history') return menus.includes('edonusum');
    return true;
  }
  if (/^(saas\/plans|plans)(\/|$)/.test(normalized)) return true;
  // e-Dönüşüm KARAR uçları (2026-10-15): deneme kilitliyken kararın verilebilmesi
  // için servis katmanında AÇIKTIR. Bunlar veri ucu DEĞİLDİR — yalnız firmanın
  // kendi karar/başvuru durumunu okur/yazar (tenant kapsamlı). Asıl e-belge
  // uçları efatura/e-documents/e-invoice/taxpayers/edefter/hizli-bayi altında
  // menü+servis denetimine TABİDİR. Yeni bir e-donusum/* yolu eklenirse bu
  // desene DAHİL DEĞİLDİR — varsayılan deny (aşağıdaki `!!menu`) sürer.
  if (/^e-donusum\/(choice|applications)(\/|$)/.test(normalized)) return true;
  // 2026-12-21: Bu dosya DENY-BY-DEFAULT çalışır (`!!menu`). Listeye eklenmeyen
  // yeni bir kaynak, paket seçmiş HER firmada 403 SERVICE_ACCESS_DENIED alır.
  // Aşağıdakiler bir ekranın/menünün parçası değil, OTURUM AÇMIŞ her kullanıcının
  // ihtiyaç duyduğu yardımcı uçlardır: döviz kuru (fatura/irsaliye/ürün fiyatı
  // çevirisi), kullanıcı görünürlük kapsamı (Ayarlar), çalışma durumu izi.
  if (/^(exchange-rates|user-scopes|financial-operation-status)(\/|$)/.test(normalized)) return true;
  const migration = /^import\/migration\/(customers|products)\/(preview|apply)\/?$/.exec(normalized);
  if (migration) return menus.includes(migration[1] === 'customers' ? 'cari' : 'stok');
  if (/^(search|import|sync)(\/|$)/.test(normalized)) return ERP_MENUS.every(m => menus.includes(m.id));
  const resource = normalized.split('/')[0];
  const extras: Record<string, string> = { categories: 'stok', units: 'stok', warehouses: 'stok', 'product-categories': 'stok', 'product-groups': 'stok', 'stock-counts': 'stok', 'product-brands': 'stok', 'product-images': 'stok', 'variant-options': 'stok', recipes: 'stok', 'production-orders': 'stok', 'letters-of-guarantee': 'kasa', 'installments': 'kasa', 'payment-order-slips': 'kasa', 'form-designs': 'form-designer', 'cost-centers': 'gider', 'document-ai': 'ai', tasks: 'documents', approvals: 'documents', messages: 'documents', client: 'documents', visits: 'kasa', mobile: 'pos' };
  if (extras[resource]) return menus.includes(extras[resource]);
  // Birden fazla menüye hizmet eden kaynaklar (herhangi biri açıksa yeter):
  // fiyat listeleri cari/stok/fatura ekranlarında seçilir; mutabakat beyanı
  // kasa veya banka ekranında görünür; taslak PDF'ler alış/satış faturalarından
  // üretilir. Tek menüye bağlamak diğer ekranlarda 403'e yol açardı.
  const multi: Record<string, string[]> = { 'price-lists': ['cari', 'stok', 'faturalar'], reconciliation: ['kasa', 'banka'], 'draft-pdfs': ['faturalar'] };
  if (multi[resource]) return multi[resource].some(id => menus.includes(id));
  const menu = ERP_MENUS.find(m => (m.paths as readonly string[]).includes(resource));
  return !!menu && menus.includes(menu.id);
}
