import assert from 'node:assert/strict';
import { orderSidebarGroups, packageSidebar, invoiceWorkspaceTabs, packageAllowsSetting } from '../../src/utils/packageNavigation';
import { getMembershipSidebar, canAccessMembershipModule } from '../../src/utils/modulePermissions';
import { menusForModules, serviceAllowsPath, serviceAllowsView } from '../../src/data/serviceAccess';
import { menuAllowsPath, menuAllowsView } from '../../src/data/erpMenus';
import { getHizliBilisimLinks } from '../../src/components/layout/hizliBilisimLinks';

function navigation(modules: string[], roles = ['COMPANY_ADMIN'], allowed?: string[]) {
  const menus = menusForModules(modules);
  const can = (view: string) => serviceAllowsView(menus, view) && menuAllowsView(allowed, view) && canAccessMembershipModule(roles, [], view);
  const groups = packageSidebar(getMembershipSidebar(roles), can);
  const ids = groups.flatMap(group => group.moduleIds);
  assert.equal(ids.length, new Set(ids).size);
  assert.ok(groups.every(group => group.moduleIds.length));
  assert.ok(ids.every(can));
  return { ids, can, hizli: getHizliBilisimLinks(can, modules).map(link => link.id) };
}
const expected: Record<string, string> = { CARI: 'cari', STOK: 'stok', FATURA: 'faturalar', KASA: 'kasa', BANKA: 'banka', POS: 'pos', PERSONEL: 'personel', GIDER: 'gider', TEKLIF_SIPARIS: 'teklif', IRSALIYE: 'irsaliye' };
for (const [module, view] of Object.entries(expected)) {
  const { ids, can, hizli } = navigation([module]);
  assert.ok(ids.includes(view as typeof ids[number]), `${module} must have an accessible menu`);
  if (module !== 'FATURA') assert.equal(ids.includes('faturalar'), false);
  assert.equal(ids.includes('edonusum'), false);
  assert.equal(packageAllowsSetting('HIZLI_CONNECT', can), false);
  assert.deepEqual(hizli, []);
}
const electronic = navigation(['EFATURA']);
assert.ok(packageAllowsSetting('HIZLI_CONNECT', electronic.can));
assert.deepEqual(electronic.hizli, ['outgoing-invoice', 'incoming-invoice', 'portal', 'settings', 'xslt']);
assert.deepEqual(navigation(['EARSIV']).hizli, ['outgoing-archive', 'incoming-archive', 'portal', 'settings']);
assert.deepEqual(navigation(['EIRSALIYE']).hizli, ['outgoing-despatch', 'incoming-despatch', 'portal', 'settings']);
const invoice = navigation(['FATURA']);
assert.deepEqual(invoiceWorkspaceTabs.filter(tab => invoice.can(tab.module)).map(tab => tab.id), ['satis', 'alis', 'sorgulama']);
assert.deepEqual(invoice.ids.filter(id => ['alis', 'satis'].includes(id)), ['alis', 'satis']);
const combined = navigation(['FATURA', 'EFATURA', 'IRSALIYE', 'KASA', 'BANKA']);
assert.deepEqual(combined.ids.filter(id => ['faturalar', 'satis', 'alis', 'edonusum', 'irsaliye'].includes(id)), ['alis', 'satis', 'faturalar']);
assert.equal(combined.ids.includes('finans'), false);
assert.equal(invoiceWorkspaceTabs.filter(tab => combined.can(tab.module)).length, 5);
assert.ok(navigation(['FATURA', 'EFATURA'], ['COMPANY_ADMIN'], ['edonusum']).hizli.includes('outgoing-invoice'));
assert.deepEqual(navigation(['FATURA', 'EFATURA'], ['COMPANY_ADMIN'], ['faturalar']).hizli, []);
assert.equal(navigation(['POS', 'PERSONEL'], ['RAPOR']).ids.some(id => ['pos', 'personel'].includes(id)), false);
const empty = navigation([]);
assert.equal(empty.ids.some(id => ['cari', 'stok', 'pos', 'faturalar', 'edonusum'].includes(id)), false);
assert.equal(packageAllowsSetting('TEMPLATES', empty.can), false);
assert.equal(packageAllowsSetting('PRICE_LISTS', empty.can), false);
assert.equal(packageAllowsSetting('COMPANY', empty.can), true);
const roleGroups = getMembershipSidebar(['COMPANY_ADMIN', 'MUHASEBE']);
const menu = orderSidebarGroups(packageSidebar(roleGroups, () => true), true);
const reversed = roleGroups.slice().reverse().map(group => ({ ...group, moduleIds: group.moduleIds.slice().reverse() }));
assert.deepEqual(orderSidebarGroups(packageSidebar(reversed, () => true), true), menu);
assert.deepEqual(menu.map(group => group.groupLabel), ['ERP', 'E-Belge', 'Ayarlar']);
assert.deepEqual(menu[0].moduleIds.slice(0, 5), ['dashboard', 'cari', 'alis', 'satis', 'faturalar']);
assert.equal(menu[1].moduleIds[0], 'hizlibilisim');
assert.equal(menu[2].moduleIds[0], 'ayarlar');
for (const allowsPath of [menuAllowsPath, serviceAllowsPath]) {
  assert.equal(allowsPath(['cari'], '/api/import/migration/customers/apply'), true);
  assert.equal(allowsPath(['cari'], '/api/import/migration/products/preview'), false);
  assert.equal(allowsPath(['stok'], '/api/import/migration/products/apply'), true);
  assert.equal(allowsPath(['stok'], '/api/import/migration/customers/preview'), false);
  assert.equal(allowsPath(['cari'], '/api/import/customers'), false);
}
// 2026-12-21: DENY-BY-DEFAULT listesi eksikti — paket seçmiş (menüleri dolu)
// firmada yeni ekranların uçları 403 SERVICE_ACCESS_DENIED alıyordu. Aşağıdaki
// kaynaklar kendi menüsü açıkken erişilebilir, menüsü kapalıyken KAPALI kalır.
const trialMenus = ['cari', 'stok', 'faturalar', 'kasa', 'raporlar'];
for (const path of [
  '/api/v1/product-brands', '/api/v1/product-images', '/api/v1/variant-options',
  '/api/v1/recipes/p1/explode', '/api/v1/price-lists', '/api/v1/draft-pdfs/outgoing/x/html',
  '/api/v1/reconciliation', '/api/exchange-rates/daily?currency=USD', '/api/v1/user-scopes/me',
]) assert.equal(serviceAllowsPath(trialMenus, path), true, `plan içi kaynak açık olmalı: ${path}`);
// Menüsü olmayan kaynaklar hâlâ reddedilir (gevşetme yok).
assert.equal(serviceAllowsPath(['kasa'], '/api/v1/recipes'), false, 'stok menüsü yoksa reçete kapalı');
assert.equal(serviceAllowsPath(['kasa'], '/api/v1/product-brands'), false, 'stok menüsü yoksa markalar kapalı');
assert.equal(serviceAllowsPath(['kasa'], '/api/v1/price-lists'), false, 'cari/stok/fatura yoksa fiyat listesi kapalı');
assert.equal(serviceAllowsPath(['stok', 'raporlar'], '/api/v1/reconciliation'), false, 'kasa/banka yoksa mutabakat kapalı');
assert.equal(serviceAllowsPath(trialMenus, '/api/v1/e-documents/incoming/list'), false, 'e-belge menüsü yoksa kapalı');
assert.equal(serviceAllowsPath(trialMenus, '/api/v1/pos/transactions'), false, 'pos menüsü yoksa kapalı');
assert.equal(serviceAllowsPath(null, '/api/v1/recipes'), true, 'menü kısıtı olmayan (eski) hesap açık');
console.info('Package navigation: exact scope, roles, invoice tabs, electronic-only access and deduplication PASS.');
