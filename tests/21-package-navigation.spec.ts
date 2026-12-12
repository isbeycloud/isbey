import { test, expect } from './fixtures/adminSession';
import type { AdminSession } from './fixtures/adminSession';
import type { Page } from '@playwright/test';
import { menusForModules } from '../src/data/serviceAccess';
import { electronicDocumentSections } from '../src/data/hizliBilisimNavigation';

for (const sample of [
  { name: 'Cari', modules: ['CARI'], present: 'Cari', absent: ['Stok', 'Faturalar', 'Hızlı Satış (POS)', 'e-Belge & GİB'] },
  { name: 'Stok', modules: ['STOK'], present: 'Stok', absent: ['Cari', 'Faturalar', 'Hızlı Satış (POS)'] },
  { name: 'Fatura', modules: ['FATURA'], present: 'Faturalar', absent: ['Stok', 'Cari', 'e-Belge & GİB'] },
  { name: 'e-Fatura', modules: ['EFATURA'], present: 'Hızlı Bilişim', absent: ['Faturalar', 'Stok', 'Cari'] },
  { name: 'POS', modules: ['POS'], present: 'Hızlı Satış (POS)', absent: ['Faturalar', 'Stok', 'Cari'] },
]) test(`${sample.name} package shows only its services without duplicate navigation`, async ({ page, request, adminSession }) => {
  const original = await (await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${adminSession.token}` } })).json();
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/auth/me', route => route.fulfill({ json: { ...original,
    user: { ...original.user, role: 'COMPANY_ADMIN', effectiveRoles: ['COMPANY_ADMIN'], serviceMenuIds: menusForModules(sample.modules), serviceModuleIds: sample.modules, allowedMenuIds: null },
    activeTenant: { ...original.activeTenant, selectedServicePlanIds: ['test-plan'] },
    trial: { state: 'ACTIVE', decisionRequired: false, packageSelectionRequired: false },
  } }));
  await page.goto('/');
  const sidebar = page.locator('aside');
  await expect(sidebar.getByText(sample.present, { exact: true })).toHaveCount(1);
  const hizli = sidebar.getByRole('button', { name: 'Hızlı Bilişim', exact: true });
  await expect(hizli).toHaveCount(sample.name === 'e-Fatura' ? 1 : 0);
  for (const name of sample.absent) await expect(sidebar.getByText(name, { exact: true })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Üst menü' })).toBeVisible();
  await expect(page.locator('.quick-action-fab')).toHaveCount(0);
  await expect(page.locator('.status-bar')).toHaveCount(0);
  if (sample.name === 'Fatura') {
    const verticalOrder = await sidebar.locator('button.erp-sidebar-item').allTextContents();
    expect(verticalOrder.indexOf('Alış Faturaları')).toBeLessThan(verticalOrder.indexOf('Satış Faturaları'));
    await sidebar.getByText('Faturalar', { exact: true }).click();
    await expect(page.locator('main').getByRole('button', { name: 'Satış Faturaları', exact: true })).toBeVisible();
    await expect(page.locator('main').getByRole('button', { name: 'Alış Faturaları', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'e-Fatura & e-Arşiv Portalı', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'e-İrsaliyeler & Sevk', exact: true })).toHaveCount(0);
  }
  if (sample.name === 'e-Fatura') {
    await hizli.click();
    const links = sidebar.getByRole('navigation', { name: 'Hızlı Bilişim işlemleri' });
    await expect(links.getByRole('button', { name: 'Gelen e-Faturalar', exact: true })).toBeVisible();
    await expect(links.getByRole('button', { name: /e-Arşiv|e-İrsaliye|Müşteri Havuzu/ })).toHaveCount(0);
  }
  if (sample.name === 'Stok') {
    await sidebar.getByRole('button', { name: 'Ayarlar', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Fiyat Listeleri', exact: true })).toBeVisible();
    for (const name of ['e-Dönüşüm (GİB)', 'Hızlı Bilişim Entegrasyonu', 'Fatura Tasarımı', 'Belge & Fatura Tasarımları', 'Belge Numaraları & Seriler']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    }
    await page.setViewportSize({ width: 390, height: 700 });
    await expect(page.getByRole('button', { name: 'Fiyat Listeleri', exact: true })).toBeVisible();
  }
});

test('Hızlı Bilişim appears in the e-document group before Settings', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  const menu = page.locator('.erp-sidebar-scroll');
  const item = menu.getByRole('button', { name: 'Hızlı Bilişim', exact: true });
  await expect(item).toHaveCount(1);
  const settings = menu.getByRole('button', { name: 'Ayarlar', exact: true });
  const rows = await menu.locator('button.erp-sidebar-item').evaluateAll(buttons =>
    buttons.map(button => button.getAttribute('aria-label') ?? button.textContent?.trim()));
  expect(rows.indexOf('Ayarlar')).toBeGreaterThan(rows.indexOf('Hızlı Bilişim'));
  const readFont = (button: HTMLElement) => { const css = getComputedStyle(button); return [css.fontFamily, css.fontSize, css.fontWeight, css.padding, css.height]; };
  expect(await item.evaluate(readFont)).toEqual(await settings.evaluate(readFont));
  await item.click();
  await expect(item).toHaveAttribute('aria-expanded', 'true');
  await menu.getByRole('button', { name: 'Müşteri Havuzu', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Müşteri Havuzu', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Müşteri Havuzu', exact: true })).toBeVisible();
  const restoredRows = await menu.locator('button.erp-sidebar-item').evaluateAll(buttons =>
    buttons.map(button => button.getAttribute('aria-label') ?? button.textContent?.trim()));
  expect(restoredRows).toEqual(rows);
});

test('upper menu opens each e-document direction and the e-invoice XSLT editor', async ({ page, adminSession }) => {
  const portalUsername = 'menu-test-firma-ws';
  const hizliIntegration = {
    companyId: 'tnt-isbey', poolMatched: true, environment: 'TEST', apiKeySource: 'server',
    secretKeyConfigured: true, webServiceConfigured: false, webServiceUsername: portalUsername,
  };
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/v1/e-invoice/settings', route => route.fulfill({ json: {
    configured: true,
    settings: { providerId: 'HIZLI_TEKNOLOJI', environment: 'TEST', username: portalUsername },
    hizliConnection: hizliIntegration,
  } }));
  await page.route('**/api/v1/e-invoice/settings/hizli-connection', route => route.fulfill({ json: {
    success: true, hizliIntegration,
  } }));
  await page.route('**/api/v1/e-documents/provider-list/**', route => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('startDate')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const section = url.pathname.split('/').at(-1);
    return route.fulfill({ json: { success: true, environment: 'PRODUCTION', documents: [
      { uuid: section, number: `HIZLI-${section}`, date: '2026-10-01', counterparty: 'Test carisi', status: '1300' },
    ] } });
  });
  await page.goto('/');
  const ribbon = page.getByRole('navigation', { name: 'Üst menü' });
  await expect(ribbon.getByRole('button')).toHaveText([
    'Ana Sayfa', 'Cari', 'Alışlar', 'Satışlar', 'Teklif & Sipariş', 'İrsaliye', 'Gider', 'Stok',
    'Nakit / POS', 'Çek & Senet', 'Raporlar', 'AI Asistan', 'Hızlı Bilişim', 'Ayarlar',
  ]);
  await ribbon.getByRole('button', { name: 'Hızlı Bilişim', exact: true }).click();
  const links = page.getByRole('navigation', { name: 'Hızlı Bilişim belge ve ayar menüsü' });
  for (const [section, { label }] of Object.entries(electronicDocumentSections)) {
    const link = links.getByRole('button', { name: label, exact: true });
    await link.click();
    await expect(link).toHaveClass(/ribbon-tab active/);
    await expect(page.locator('main').getByRole('heading', { name: label, exact: true })).toBeVisible();
    await expect(page.getByText(`HIZLI-${section}`, { exact: true })).toBeVisible();
  }
  await links.getByRole('button', { name: 'Hızlı Bilişim Ayarları' }).click();
  await expect(page.getByRole('heading', { name: 'Hızlı Bilişim Firma Ayarları' })).toBeVisible();
  const portalUsernameInput = page.getByLabel('Hızlı Bilişim portal kullanıcı adı');
  await expect(portalUsernameInput).toBeVisible({ timeout: 15000 });
  await expect(portalUsernameInput).toHaveValue(portalUsername);
  await links.getByRole('button', { name: 'e-Fatura XSLT Yükle ve Düzenle' }).click();
  await page.locator('main').getByRole('button', { name: /Standart Modern e-Fatura XSLT Yükle ve Düzenle/ }).click();
  await expect(page.getByRole('button', { name: 'Kodu Düzenle', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Dosya Yükle', exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'menu-e-fatura.xslt', mimeType: 'application/xml',
    buffer: Buffer.from('<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><html><body>Menü testi</body></html></xsl:template></xsl:stylesheet>'),
  });
  await page.getByPlaceholder('Örn: Hızlı Bilişim portalından alınan general.xslt yüklendi').fill('Menü üzerinden yüklenen test sürümü');
  const upload = page.waitForResponse(response => response.url().endsWith('/upload-xslt'));
  await page.getByRole('button', { name: 'Yükle ve Yeni Sürüm Oluştur' }).click();
  expect((await upload).ok()).toBe(true);
  await expect(page.getByText(/Özel XSLT dosyası başarıyla yüklendi/)).toBeVisible();
  await ribbon.getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await expect(links).toHaveCount(0);
  await expect(ribbon.getByRole('button', { name: 'Ayarlar', exact: true })).toHaveAttribute('aria-current', 'page');
});

async function openPortalRecoveryScenario(page: Page, adminSession: AdminSession, code: string, retrySucceeds: boolean) {
  const listQueries: string[] = [];
  let saved = false;
  const hizliIntegration = { companyId: adminSession.activeTenant.id, poolMatched: true, environment: 'TEST',
    apiKeySource: 'server', secretKeyConfigured: true, webServiceConfigured: false, webServiceUsername: 'recovery-test-user' };
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/v1/e-invoice/settings/hizli-connection', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { success: true, hizliIntegration } });
    expect(route.request().method()).toBe('POST');
    const { username, password, environment } = route.request().postDataJSON();
    expect([username, environment]).toEqual([hizliIntegration.webServiceUsername, 'TEST']);
    if (password === 'wrong-fixture-password') {
      return route.fulfill({ status: 422, json: { success: false, message: 'Portal hesabı reddedildi.' } });
    }
    expect(password).toBe('correct-fixture-password');
    saved = true;
    return route.fulfill({ json: { success: true, message: 'Bağlantı kaydedildi.',
      hizliIntegration: { ...hizliIntegration, webServiceConfigured: true } } });
  });
  await page.route('**/api/v1/e-documents/provider-list/incoming-invoice?*', route => {
    expect(route.request().method()).toBe('GET');
    listQueries.push(new URL(route.request().url()).search);
    if (!saved || !retrySucceeds) {
      return route.fulfill({ status: 409, json: { success: false, code, message: 'Portal bağlantısını doğrulayın.' } });
    }
    return route.fulfill({ json: { success: true, environment: 'TEST', documents: [
      { uuid: '059c1070-b092-4e12-923c-7f578f2d3bdd', number: 'HIZLI-RECOVERY-1',
        date: '2026-11-10', counterparty: 'Test carisi', status: 'RECEIVED' },
    ] } });
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Hızlı Bilişim', exact: true }).click();
  await page.getByRole('navigation', { name: 'Hızlı Bilişim belge ve ayar menüsü' })
    .getByRole('button', { name: 'Gelen e-Faturalar', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Hızlı Bilişim portal bağlantısı', exact: true });
  await expect(dialog.getByLabel('Hızlı Bilişim portal kullanıcı adı')).toHaveValue(hizliIntegration.webServiceUsername);
  return { dialog, listQueries };
}

test('eksik Hızlı Bilişim kimliği doğrulandıktan sonra aynı tarih aralığı bir kez sorgulanır', async ({ page, adminSession }) => {
  const { dialog, listQueries } = await openPortalRecoveryScenario(page, adminSession, 'HIZLI_WS_CREDENTIALS_REQUIRED', true);
  await dialog.getByRole('button', { name: 'Kapat' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByLabel('Başlangıç tarihi').fill('2026-11-01');
  await page.getByLabel('Bitiş tarihi').fill('2026-11-20');
  await page.getByRole('button', { name: 'Entegratörden Sorgula' }).click();

  const password = dialog.getByLabel('Hızlı Bilişim portal şifresi');
  const submit = dialog.getByRole('button', { name: 'Bağlantıyı Doğrula ve Kaydet' });
  await password.fill('wrong-fixture-password');
  await submit.click();
  await expect(dialog.getByRole('alert')).toHaveText('Portal hesabı reddedildi.');
  expect(listQueries).toHaveLength(2);
  await password.fill('correct-fixture-password');
  await submit.click();

  await expect(page.getByText('HIZLI-RECOVERY-1', { exact: true })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(listQueries).toHaveLength(3);
  expect(listQueries[2]).toBe(listQueries[1]);
  expect(new URLSearchParams(listQueries[2]).get('startDate')).toBe('2026-11-01');
  expect(new URLSearchParams(listQueries[2]).get('endDate')).toBe('2026-11-20');
});

test('Hızlı Bilişim listesi yeniden reddedilirse doğrulama penceresi kendi kendine açılmaz', async ({ page, adminSession }) => {
  const { dialog, listQueries } = await openPortalRecoveryScenario(page, adminSession, 'HIZLI_WS_CREDENTIALS_REJECTED', false);
  await dialog.getByLabel('Hızlı Bilişim portal şifresi').fill('correct-fixture-password');
  await dialog.getByRole('button', { name: 'Bağlantıyı Doğrula ve Kaydet' }).click();
  await expect(page.getByRole('button', { name: 'Portal bağlantısını doğrula' })).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(listQueries).toHaveLength(2);
  expect(listQueries[1]).toBe(listQueries[0]);
  await page.getByRole('button', { name: 'Portal bağlantısını doğrula' }).click();
  await dialog.getByRole('button', { name: 'Hızlı Bilişim Ayarlarına Git' }).click();
  await expect(page.getByRole('heading', { name: 'Hızlı Bilişim Firma Ayarları' })).toBeVisible();
});

test('havuzdan eşleşen Hızlı Bilişim firması etiketleri günceller ve sunucu anahtarı durumunu gösterir', async ({ page, adminSession }) => {
  let refreshed = false;
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  // ⚠️ 2026-12-03: Web servis formu verisini `/settings/hizli-connection` ucundan
  // okur; bu uç da taklit edilmezse form "yükleniyor…" durumunda kalır.
  await page.route('**/api/v1/e-invoice/settings/hizli-connection', route => route.fulfill({ json: {
    success: true,
    hizliIntegration: { companyId: 'tnt-isbey', poolMatched: true, environment: 'TEST', apiKeySource: 'server',
      secretKeyConfigured: true, webServiceConfigured: true, webServiceUsername: 'firma-ws',
      senderAliasGB: refreshed ? 'urn:mail:gb@example.test' : undefined,
      senderAliasPK: refreshed ? 'urn:mail:pk@example.test' : undefined },
  } }));
  await page.route('**/api/v1/e-invoice/settings', route => route.fulfill({ json: {
    configured: true,
    settings: { providerId: 'HIZLI_TEKNOLOJI', environment: 'TEST', username: 'firma-ws', encryptedPassword: '************',
      senderAliasGB: refreshed ? 'urn:mail:gb@example.test' : undefined, senderAliasPK: refreshed ? 'urn:mail:pk@example.test' : undefined },
    hizliConnection: { poolMatched: true, apiKeySource: 'server', secretKeyConfigured: true, webServiceConfigured: true },
  } }));
  await page.route('**/api/v1/e-invoice/settings/portfolio-sync', route => {
    expect(route.request().method()).toBe('POST');
    refreshed = true;
    return route.fulfill({ json: { success: true, changed: true, message: 'Sağlayıcıdan doğrulanan etiketler kaydedildi.' } });
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Hızlı Bilişim', exact: true }).click();
  await page.getByRole('navigation', { name: 'Hızlı Bilişim belge ve ayar menüsü' }).getByRole('button', { name: 'Hızlı Bilişim Ayarları' }).click();
  const gb = page.getByLabel('Gönderici birim etiketi (GB)');
  const pk = page.getByLabel('Gelen posta kutusu etiketi (PK)');
  const apiKey = page.getByLabel('API anahtarı', { exact: true });
  const pass = page.getByLabel('Hızlı Bilişim portal şifresi', { exact: true });
  await expect(apiKey).toHaveCount(0);
  await expect(page.getByText('API anahtarı · Ortak sunucu anahtarı kullanılıyor', { exact: true })).toBeVisible();
  // 2026-12-03: ürün metni güncellendi ("Kayıtlı" → "Yeni veya güncel portal şifresi").
  // Testin ANLAMI aynı: şifre KAYITLI olduğunda alan bunu ipucuyla bildirir.
  await expect(pass).toHaveAttribute('placeholder', 'Yeni veya güncel portal şifresi');
  await expect(page.getByText('API gizli anahtarı · Sunucuda tanımlı')).toBeVisible();
  await expect(gb).toHaveValue('');
  await page.getByRole('button', { name: 'Hızlı Bilişim Bilgilerini Eşitle' }).click();
  await expect(page.getByText('Sağlayıcıdan doğrulanan etiketler kaydedildi.')).toBeVisible();
  await expect(gb).toHaveValue('urn:mail:gb@example.test');
  await expect(pk).toHaveValue('urn:mail:pk@example.test');
  await expect(page.getByLabel('Hızlı Bilişim portal kullanıcı adı')).toHaveValue('firma-ws');
  await expect(pass).toHaveValue('');
});

test('activating a replacement package updates menus immediately and persists on reload', async ({ page, request, adminSession }) => {
  const original = await (await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${adminSession.token}` } })).json();
  let modules = ['CARI'], ids = ['cari-plan'];
  const plan = { status: 'ACTIVE', monthlyPrice: 100, yearlyPrice: 1000, currency: 'TRY', maxUsers: 5, maxCompanies: 1, maxInvoicesPerMonth: 500, includedCredits: 0, features: [] };
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/auth/me', route => route.fulfill({ json: { ...original, user: { ...original.user, role: 'COMPANY_ADMIN', effectiveRoles: ['COMPANY_ADMIN'], serviceMenuIds: menusForModules(modules), serviceModuleIds: modules, allowedMenuIds: null }, activeTenant: { ...original.activeTenant, status: 'TRIAL', commercialSubscription: undefined, selectedServicePlanIds: ids }, trial: { state: 'ACTIVE', decisionRequired: false, packageSelectionRequired: false } } }));
  await page.route('**/api/v1/plans', route => route.fulfill({ json: { success: true, plans: [{ ...plan, id: 'cari-plan', name: 'Cari Paketi', activeModules: ['CARI'] }, { ...plan, id: 'stok-plan', name: 'Stok Paketi', activeModules: ['STOK'] }] } }));
  await page.route('**/api/e-services/select-plans', route => {
    expect(route.request().postDataJSON()).toEqual({ planIds: ['stok-plan'] });
    modules = ['STOK']; ids = ['stok-plan'];
    return route.fulfill({ json: { success: true, message: 'Paket etkinleştirildi.' } });
  });
  await page.goto('/');
  await page.locator('aside').getByText('Hizmetler ve Paketler', { exact: true }).click();
  await page.getByRole('checkbox', { name: 'Cari Paketi paketini seç' }).uncheck();
  await page.getByRole('checkbox', { name: 'Stok Paketi paketini seç' }).check();
  await page.getByRole('button', { name: 'Seçtiğim paketleri etkinleştir', exact: true }).click();
  await expect(page.getByText('Aktif paketler: Stok Paketi', { exact: true })).toBeVisible();
  await expect(page.locator('aside').getByText('Stok', { exact: true })).toBeVisible();
  await expect(page.locator('aside').getByText('Cari', { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('aside').getByText('Stok', { exact: true })).toBeVisible();
  await expect(page.locator('aside').getByText('Cari', { exact: true })).toHaveCount(0);
});
