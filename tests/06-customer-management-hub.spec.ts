import { test, expect } from '@playwright/test';

let adminSession: { token: string; activeTenant: { id: string }; user: { id: string; username: string } };
test.beforeAll(async ({ request }) => {
  const login = await request.post('/api/auth/login', { data: { username: 'admin', password: 'admin123' } });
  expect(login.status()).toBe(200);
  adminSession = await login.json();
});

test('one customer management entry connects company details, provider portfolio and platform settings', async ({ page }) => {
  const { token } = adminSession;
  await page.addInitScript(value => localStorage.setItem('isbey_token', value), token);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const writes: string[] = [];
  page.on('request', r => { if (r.url().includes('/api/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method())) writes.push(r.method()); });
  await page.goto('/');
  const entry = page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true });
  await expect(entry).toHaveCount(1);
  await expect(page.locator('aside').getByText('Müşteri İşlemleri', { exact: true })).toHaveCount(0);
  await expect(page.locator('aside').getByText('Admin & SaaS Paneli', { exact: true })).toHaveCount(0);
  await entry.click();
  const sections = page.getByRole('navigation', { name: 'Müşteri yönetimi bölümleri' });
  await expect(sections.getByRole('button')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Firma Detayı', exact: true }).first()).toBeVisible();
  const count = await page.getByRole('button', { name: 'Firma Detayı', exact: true }).count();
  await page.getByRole('button', { name: 'Firma Detayı', exact: true }).first().click();
  await page.getByRole('button', { name: /Kullanıcılar/ }).click();
  await expect(page.getByRole('heading', { name: /Firma Kullanıcıları/ })).toBeVisible();
  await page.locator('.modal-header button').click();
  await page.getByRole('button', { name: 'Gerekçeli destek erişimi' }).first().click();
  await expect(page.getByLabel('Destek erişimi gerekçesi')).toBeVisible();
  await page.getByRole('button', { name: 'İptal', exact: true }).click();
  await sections.getByRole('button', { name: /Müşteri Havuzu/ }).click();
  await expect(page.getByRole('heading', { name: 'Müşteri Havuzu', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Portföyden müşteri seç', exact: true })).toBeVisible();
  await sections.getByRole('button', { name: /Platform Ayarları/ }).click();
  await page.getByRole('button', { name: /Paket Tarifeleri/ }).click();
  await expect(page.getByRole('heading', { name: 'Başlangıç Paketi', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Firma Listesini Aç', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Firma Detayı', exact: true })).toHaveCount(count);
  await page.screenshot({ path: '.verify-tmp/customer-hub-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sections.getByRole('button', { name: /^Firmalar/ })).toBeVisible();
  expect(await page.locator('.customer-management-hub').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await page.locator('.customer-management-hub').evaluate(el => el.getBoundingClientRect().right <= window.innerWidth + 1)).toBe(true);
  await page.screenshot({ path: '.verify-tmp/customer-hub-mobile.png', fullPage: true });
  expect(errors).toEqual([]); expect(writes).toEqual([]);
});

test('company administrator only sees their company and cannot enter platform or portfolio management', async ({ page, request }) => {
  const session = adminSession;
  const headers = { Authorization: `Bearer ${session.token}` };
  const username = 'hub-company-owner';
  const created = await request.post('/api/users', { headers, data: { username, fullName: 'Hub Company Owner', email: 'hub-owner@example.test', password: 'HubOwnerTest123!', role: 'COMPANY_ADMIN', companyId: session.activeTenant.id } });
  expect(created.status()).toBe(200);
  const login = await request.post('/api/auth/login', { data: { username, password: 'HubOwnerTest123!' } });
  expect(login.status()).toBe(200); const { token } = await login.json();
  await page.addInitScript(value => localStorage.setItem('isbey_token', value), token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true }).click();
  const sections = page.getByRole('navigation', { name: 'Müşteri yönetimi bölümleri' });
  await expect(sections.getByRole('button')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Firma Detayı', exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Paket / Ücret', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Gerekçeli destek erişimi' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Yeni Firma Kaydı/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Firma Detayı', exact: true }).click();
  await page.getByRole('button', { name: 'E-Belge', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Kontrol ve Güncelle', exact: true })).toHaveCount(0);
  for (const route of ['/api/v1/platform-admin/metrics', '/api/v1/platform-admin/tenants', '/api/companies/' + session.activeTenant.id + '/package']) {
    expect((await request.get(route, { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(403);
  }
  for (const route of ['/api/v1/platform-admin/impersonate', '/api/v1/platform-admin/announcements']) {
    expect((await request.post(route, { headers: { Authorization: `Bearer ${token}` }, data: { targetTenantId: session.activeTenant.id, reason: 'Yetkisiz erişim denemesi', title: 'Unauthorized', content: 'Should not be saved' } })).status()).toBe(403);
  }
  expect((await request.get('/api/v1/platform-admin/metrics')).status()).toBe(401);
});

test('firmalar canlı aranır; filtre temizlenince tam liste döner', async ({ page, request }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const { companies } = await (await request.get('/api/companies', { headers })).json();
  const target = companies.find((c: any) => c.id !== adminSession.activeTenant.id && c.companyCode);
  expect(target).toBeTruthy();
  await page.addInitScript(token => { if (!localStorage.getItem('isbey_token')) localStorage.setItem('isbey_token', token); }, adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true }).click();
  const detailButtons = page.getByRole('button', { name: /^Firma Detayı(?: —|$)/ });
  await expect(detailButtons.first()).toBeVisible();
  const initialCount = await detailButtons.count();
  expect(initialCount).toBeGreaterThan(1);

  const numbered = companies.find((c: { taxNumber?: string }) => /^\d{10,11}$/.test(c.taxNumber ?? ''));
  expect(numbered).toBeTruthy();
  const formatted = numbered.taxNumber.replace(/^(\d{3})(\d{3})/, '$1 $2-');
  const result = await request.get('/api/admin/companies', { headers, params: { search: formatted } });
  expect(result.ok()).toBeTruthy();
  expect((await result.json()).companies).toContainEqual(expect.objectContaining({ id: numbered.id }));

  // Yazarken debounce ile sunucudan aranır; ayrıca sunucu tarafı arama yetkili/taxOffice alanlarını da kapsar.
  const search = page.getByLabel('Firma ara', { exact: true });
  await search.fill(target.companyCode);
  await expect(detailButtons).toHaveCount(1);
  await expect(page.getByRole('row').filter({ hasText: target.companyCode })).toBeVisible();
  await expect(page.getByText(/1 firma gösteriliyor \(filtreli\)/)).toBeVisible();

  // Durum filtresi de canlıdır; hedef aktifken "Pasif" seçimi sonucu boşaltır.
  const statusFilter = page.getByLabel('Durum filtresi', { exact: true });
  if (target.status === 'ACTIVE') {
    await statusFilter.selectOption('INACTIVE');
    await expect(detailButtons).toHaveCount(0);
    await expect(page.getByText('Kriterlere uygun kayıtlı firma bulunamadı.')).toBeVisible();
    await page.getByRole('button', { name: 'Durum filtresini kaldır' }).click();
    await expect(detailButtons).toHaveCount(1);
  }

  // Arama × ile, filtreler tek dokunuşla temizlenir ve tam liste geri gelir.
  await page.getByRole('button', { name: 'Aramayı temizle' }).click();
  await expect(search).toHaveValue('');
  await expect(detailButtons).toHaveCount(initialCount);
  await search.fill(target.companyCode);
  await expect(detailButtons).toHaveCount(1);
  await page.getByRole('button', { name: 'Filtreleri temizle' }).click();
  await expect(search).toHaveValue('');
  await expect(detailButtons).toHaveCount(initialCount);
});

test('support access switches the real company context, records the reason and can return to the administrator', async ({ page, request }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const companies = (await (await request.get('/api/companies', { headers })).json()).companies;
  const target = companies.find((c: any) => c.id !== adminSession.activeTenant.id && c.status === 'ACTIVE');
  expect(target).toBeTruthy();
  const invoicesBefore = await (await request.get('/api/invoices', { headers })).json();
  expect((await request.post('/api/admin/impersonate', { headers, data: { targetTenantId: target.id } })).status()).toBe(400);
  expect((await request.post('/api/admin/companies/' + target.id + '/status', { headers, data: { status: 'INACTIVE' } })).status()).toBe(200);
  try {
    expect((await request.post('/api/admin/impersonate', { headers, data: { targetTenantId: target.id, reason: 'Pasif firma erişimi reddedilmeli' } })).status()).toBe(403);
  } finally {
    expect((await request.post('/api/admin/companies/' + target.id + '/status', { headers, data: { status: 'ACTIVE' } })).status()).toBe(200);
  }
  await page.addInitScript(token => { if (!localStorage.getItem('isbey_token')) localStorage.setItem('isbey_token', token); }, adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true }).click();
  await page.getByRole('row').filter({ hasText: target.name }).getByRole('button', { name: 'Gerekçeli destek erişimi' }).click();
  const reason = 'Müşteri talebiyle firma destek ekranı kontrolü';
  await page.getByLabel('Destek erişimi gerekçesi').fill(reason);
  const response = page.waitForResponse(r => r.url().endsWith('/api/admin/impersonate') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Destek Erişimini Başlat', exact: true }).click();
  expect((await response).status()).toBe(200);
  await expect(page.getByText('Platform Admin Denetim Modu:', { exact: true })).toBeVisible();
  const token = await page.evaluate(() => localStorage.getItem('isbey_token'));
  const me = await (await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })).json();
  expect(me.activeTenant.id).toBe(target.id);
  const detail = await (await request.get('/api/companies/' + target.id, { headers })).json();
  expect(detail.details.auditLogs.some((row: any) => row.action === 'ADMIN_IMPERSONATION' && row.userId === adminSession.user.id && row.details.includes(reason))).toBe(true);
  await page.getByRole('button', { name: 'Yönetici Hesabına Geri Dön', exact: true }).click();
  await expect(page.getByText('Platform Admin Denetim Modu:', { exact: true })).toHaveCount(0);
  const restored = await page.evaluate(() => localStorage.getItem('isbey_token'));
  const original = await (await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${restored}` } })).json();
  expect(original.activeTenant.id).toBe(adminSession.activeTenant.id);
  expect(await (await request.get('/api/invoices', { headers })).json()).toEqual(invoicesBefore);
});

test('platform yöneticisi firma değiştirmeden müşteri yetkilisine şifre bağlantısını yeniden gönderir', async ({ page, request }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const { companies } = await (await request.get('/api/companies', { headers })).json();
  const company = companies.find((item: { id: string; status: string }) => item.id !== adminSession.activeTenant.id && item.status === 'ACTIVE');
  expect(company).toBeTruthy();
  const email = 'password-resend@example.test';
  const created = await request.post('/api/users', { headers, data: {
    companyId: company.id, username: 'password-resend', fullName: 'Test Firma Yetkilisi', email,
    role: 'COMPANY_ADMIN', password: 'FixtureCustomer-Password123',
  } });
  expect(created.ok()).toBe(true);
  const { user } = await created.json();
  const customer = { id: 'resend-hb', externalId: 'RESEND-1', companyName: company.name, status: 'USER_CREATED',
    taxNumber: company.taxNumber, contactName: user.fullName, isbeyCompanyId: company.id, isbeyUserId: user.id };
  await page.route(/\/api\/admin\/hizli-bilisim\/customers(?:\?.*)?$/, route => route.fulfill({ json: { success: true, customers: [customer] } }));
  await page.route('**/api/admin/hizli-bilisim/customers/resend-hb', route => route.fulfill({ json: { success: true, customer, linkedUser: user, linkedCompany: company } }));
  const query = `?companyId=${encodeURIComponent(company.id)}`;
  let account: Record<string, unknown>;
  await page.route(`**/api/user-accounts/${user.id}${query}`, async route => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    const result = await response.json();
    account = result.user;
    return route.fulfill({ response, json: { ...result, mailReadiness: { ready: true, message: 'E-posta gönderimi kullanılabilir.' } } });
  });
  const requestIds: string[] = [];
  await page.route(`**/api/user-accounts/${user.id}/password-email${query}`, route => {
    const input = route.request().postDataJSON();
    expect(input).toMatchObject({ actingPassword: 'admin123', expectedRevision: account.revision });
    expect(input.to).toBeUndefined();
    requestIds.push(input.requestId);
    if (requestIds.length === 1) return route.fulfill({ status: 503, json: { success: false, code: 'PASSWORD_EMAIL_REJECTED', message: 'E-posta kabul edilmedi. Yeniden gönderebilirsiniz.' } });
    return route.fulfill({ json: { success: true, user: account, mail: { status: 'SENT' } } });
  });

  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true }).click();
  await page.getByRole('row').filter({ hasText: company.name }).getByRole('button', { name: 'Firma Detayı', exact: true }).click();
  await page.getByRole('button', { name: /Kullanıcılar/ }).click();
  await page.getByRole('row').filter({ hasText: user.fullName }).getByRole('button', { name: 'Şifre Bağlantısı Gönder' }).click();
  const dialog = page.getByRole('dialog', { name: 'Şifre Bağlantısı Gönder', exact: true });
  await expect(dialog.getByText(`Alıcı ${email}`)).toBeVisible();
  await expect(dialog.getByText(/30 dakika/)).toBeVisible();
  await dialog.getByLabel('İşlem için kendi mevcut şifreniz').fill('admin123');
  const send = dialog.getByRole('button', { name: 'Şifre Bağlantısını E-postala' });
  await send.click();
  await expect(dialog.getByRole('alert')).toContainText('Yeniden gönderebilirsiniz.');
  await expect(dialog.getByRole('alert')).not.toContainText('gelen kutusunu kontrol edin');
  await send.click();
  await expect(dialog.getByText(/gönderim sunucusu kabul etti/)).toBeVisible();
  expect(requestIds).toHaveLength(2);
  expect(requestIds[0]).not.toBe(requestIds[1]);
  await dialog.getByRole('button', { name: 'Geri', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Kapat', exact: true }).click();
  await page.getByRole('navigation', { name: 'Müşteri yönetimi bölümleri' }).getByRole('button', { name: /Müşteri Havuzu/ }).click();
  await page.getByRole('row').filter({ hasText: company.name }).getByRole('button', { name: 'Yönet', exact: true }).click();
  await page.getByRole('button', { name: 'Şifre Bağlantısı Gönder', exact: true }).click();
  await expect(dialog.getByText(`Alıcı ${email}`)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('isbey_token'))).toBe(adminSession.token);
});

test('müşteri havuzunda eşleşen firmanın Hızlı Bilişim ayarları eşitlenir', async ({ page }) => {
  const company = { id: 'sync-company', name: 'Eşitleme Test Firması', companyCode: 'SYNC1', status: 'ACTIVE' };
  const linked = { id: 'sync-customer', externalId: 'HB-1', companyName: company.name, taxNumber: '1234567890',
    status: 'MATCHED', isbeyCompanyId: company.id };
  const unlinked = { id: 'sync-unlinked', externalId: 'HB-2', companyName: 'Eşleşmemiş Test Firması', taxNumber: '1234567891', status: 'NEW' };
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route(/\/api\/admin\/hizli-bilisim\/customers(?:\?.*)?$/, route =>
    route.fulfill({ json: { success: true, customers: [linked, unlinked] } }));
  await page.route('**/api/admin/hizli-bilisim/customers/sync-unlinked', route =>
    route.fulfill({ json: { success: true, customer: unlinked } }));
  await page.route('**/api/admin/hizli-bilisim/customers/sync-customer', route =>
    route.fulfill({ json: { success: true, customer: linked, linkedCompany: company } }));
  await page.route('**/api/admin/hizli-bilisim/customers/sync-customer/portfolio-sync', route => {
    expect(route.request().method()).toBe('POST');
    return route.fulfill({ json: { success: true, changed: true, message: 'Sağlayıcıdan doğrulanan etiketler kaydedildi.' } });
  });

  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true }).click();
  await page.getByRole('navigation', { name: 'Müşteri yönetimi bölümleri' }).getByRole('button', { name: /Müşteri Havuzu/ }).click();
  await page.getByRole('row').filter({ hasText: unlinked.companyName }).getByRole('button', { name: 'Detay', exact: true }).click();
  const detail = page.getByRole('dialog', { name: /Hızlı Bilişim Müşteri Detayı/ });
  const sync = detail.getByRole('button', { name: 'Hızlı Bilişim Bilgilerini Eşitle' });
  await expect(detail).toBeVisible();
  await expect(sync).toHaveCount(0);
  await detail.getByRole('button', { name: 'Kapat', exact: true }).first().click();
  await page.getByRole('row').filter({ hasText: linked.companyName }).getByRole('button', { name: 'Yönet', exact: true }).click();
  await sync.click();
  await expect(detail.getByRole('status')).toHaveText('Sağlayıcıdan doğrulanan etiketler kaydedildi.');
});

test('firma detayında yönetici seçili firmayı otomatik eşleştirir ve ayarlarını günceller', async ({ page, request }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const { companies } = await (await request.get('/api/companies', { headers })).json();
  const company = companies.find((item: { id: string; status: string }) => item.id !== adminSession.activeTenant.id && item.status === 'ACTIVE');
  expect(company).toBeTruthy();

  const integration = { companyId: company.id, poolMatched: true, webServiceConfigured: true, apiKeySource: 'company', environment: 'TEST' };
  await page.route(`**/api/admin/companies/${company.id}`, async route => {
    const response = await route.fetch();
    const result = await response.json();
    return route.fulfill({ response, json: { ...result, details: { ...result.details, hizliIntegration: { companyId: company.id, poolMatched: false } } } });
  });
  await page.route(`**/api/admin/companies/${company.id}/hizli-portfolio-sync`, route => {
    expect(route.request().method()).toBe('POST');
    return route.fulfill({ json: { success: true, changed: true, message: 'Firma Hızlı Bilişim kaydıyla eşleştirildi. Sağlayıcıdan doğrulanan etiketler kaydedildi.',
      hizliIntegration: { ...integration, externalCustomerId: 'HB-TEST', senderAliasGB: 'urn:mail:gb@example.test', senderAliasPK: 'urn:mail:pk@example.test' } } });
  });
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true }).click();
  await page.getByRole('row').filter({ hasText: company.name }).getByRole('button', { name: 'Firma Detayı', exact: true }).click();
  await page.getByRole('button', { name: 'E-Belge', exact: true }).click();
  const details = page.getByRole('dialog', { name: /Firma/ });
  await expect(details.getByText('Havuz eşleşmesi yok')).toBeVisible();
  const checkAndUpdate = details.getByRole('button', { name: 'Kontrol ve Güncelle', exact: true });
  await expect(checkAndUpdate).toHaveCSS('background-color', 'rgb(209, 33, 49)');
  await checkAndUpdate.click();
  await expect(details.getByRole('status')).toContainText('Sağlayıcıdan doğrulanan etiketler kaydedildi.');
  await expect(details.getByText('urn:mail:gb@example.test')).toBeVisible();
  await expect(details.getByText('urn:mail:pk@example.test')).toBeVisible();
  await expect(details.getByText('HB-TEST')).toBeVisible();
  await expect(checkAndUpdate).toBeEnabled();
  await page.route(`**/api/admin/companies/${company.id}/hizli-ws-connection`, route => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({
      username: 'portal-test-user', password: 'PendingPortalTestPassword', environment: 'TEST',
    });
    return route.fulfill({ json: { success: true, message: 'Portal hesabı doğrulandı.',
      hizliIntegration: { ...integration, webServiceUsername: 'portal-test-user' } } });
  });
  await details.getByText('Hızlı Bilişim portal hesabını tanımla', { exact: true }).click();
  const connection = details.getByRole('form', { name: 'Hızlı Bilişim Portal Bağlantısı' });
  await connection.getByLabel('Hızlı Bilişim portal kullanıcı adı', { exact: true }).fill('portal-test-user');
  const password = connection.getByLabel('Hızlı Bilişim portal şifresi', { exact: true });
  await expect(password).toHaveAttribute('type', 'password');
  await password.fill('PendingPortalTestPassword');
  await connection.getByRole('button', { name: 'Bağlantıyı Doğrula ve Kaydet' }).click();
  await expect(connection.getByRole('status')).toHaveText('Portal hesabı doğrulandı.');
  await expect(password).toHaveValue('');
  expect(await page.evaluate(() => localStorage.getItem('isbey_token'))).toBe(adminSession.token);
});

test('müşteri havuzu ayraçlı VKN ile doğru firmayı otomatik seçer', async ({ page }) => {
  const customer = { id: 'formatted-vkn', externalId: 'HB-TEST', companyName: 'Havuz Test Müşterisi', taxNumber: '123 456 7890', status: 'NEW' };
  const company = { id: 'match-company', name: 'Eşleşen İŞBEY Firması', companyCode: 'MATCH', taxNumber: '123.456.7890' };
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route(/\/api\/admin\/hizli-bilisim\/customers(?:\?.*)?$/, route => route.fulfill({ json: { success: true, customers: [customer] } }));
  await page.route('**/api/admin/hizli-bilisim/customers/formatted-vkn', route => route.fulfill({ json: { success: true, customer } }));
  await page.route('**/api/admin/companies', route => route.fulfill({ json: { success: true, companies: [
    { ...company, id: 'other', name: 'Başka Test Firması', taxNumber: '1234567891' }, company,
  ] } }));
  await page.route('**/api/admin/hizli-bilisim/match-company', route => {
    expect(route.request().postDataJSON()).toEqual({ customerId: customer.id, companyId: company.id });
    return route.fulfill({ json: { success: true, message: 'Firma Hızlı Bilişim kaydıyla eşleştirildi.' } });
  });
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true }).click();
  await page.getByRole('navigation', { name: 'Müşteri yönetimi bölümleri' }).getByRole('button', { name: /Müşteri Havuzu/ }).click();
  await page.getByRole('row').filter({ hasText: customer.companyName }).getByRole('button', { name: 'Eşleştir', exact: true }).click();
  const match = page.getByRole('dialog', { name: 'Hızlı Bilişim Müşterisini İŞBEY Firmasıyla Eşleştir' });
  await expect(match.getByText(company.name)).toBeVisible();
  await expect(match.getByText('Başka Test Firması')).toHaveCount(0);
  await match.getByRole('button', { name: 'Mevcut Firmayla Eşleştir' }).click();
  await expect(page.getByText('Firma Hızlı Bilişim kaydıyla eşleştirildi.', { exact: true })).toBeVisible();
  await expect(match).toHaveCount(0);
});
