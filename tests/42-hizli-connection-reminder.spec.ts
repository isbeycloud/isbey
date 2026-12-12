import { test, expect } from './fixtures/adminSession';

test('imported customer is asked for portal credentials and a successful save removes the reminder', async ({ page, adminSession }) => {
  const companyId = adminSession.activeTenant.id;
  let configured = false;
  let saves = 0;
  const connection = () => ({ companyId, poolMatched: true, webServiceConfigured: configured,
    webServiceUsername: 'fixture-portal-user', apiKeySource: 'server', secretKeyConfigured: true,
    environment: 'TEST', productionAllowed: false });
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/v1/e-invoice/settings/hizli-connection', async route => {
    if (route.request().method() === 'POST') {
      saves++;
      expect(route.request().postDataJSON()).toEqual({ username: 'fixture-portal-user', password: 'fixture-portal-secret', environment: 'TEST' });
      configured = true;
    }
    await route.fulfill({ json: { success: true, hizliIntegration: connection(), message: 'Bağlantı doğrulandı ve kaydedildi.' } });
  });
  await page.goto('/');
  const reminder = page.getByRole('region', { name: 'Hızlı Bilişim bağlantısını tamamlayın' });
  await expect(reminder).toBeVisible();
  expect(saves).toBe(0);
  await reminder.getByRole('button', { name: 'Portal Bilgilerini Gir' }).click();
  const dialog = page.getByRole('dialog', { name: 'Hızlı Bilişim Bağlantısını Tamamla' });
  await expect(dialog.getByLabel('Hızlı Bilişim portal kullanıcı adı', { exact: true })).toHaveValue('fixture-portal-user');
  const password = dialog.getByLabel('Hızlı Bilişim portal şifresi', { exact: true });
  await expect(password).toHaveAttribute('type', 'password');
  await expect(password).toHaveValue('');
  await password.fill('fixture-portal-secret');
  await dialog.getByRole('button', { name: 'Bağlantıyı Doğrula ve Kaydet' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(reminder).toHaveCount(0);
  expect(saves).toBe(1);
  expect(await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))).not.toContain('fixture-portal-secret');
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Üst menü' })).toBeVisible();
  await expect(reminder).toHaveCount(0);
});

test('failed verification keeps the reminder; closing the form forgets the entered password', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/v1/e-invoice/settings/hizli-connection', route => route.fulfill(
    route.request().method() === 'POST'
      ? { status: 422, json: { success: false, message: 'Portal hesabı doğrulanamadı.' } }
      : { json: { success: true, hizliIntegration: { companyId: adminSession.activeTenant.id, poolMatched: true,
        webServiceConfigured: false, webServiceUsername: 'fixture-user', environment: 'TEST' } } }));
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Portal Bilgilerini Gir' });
  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Hızlı Bilişim Bağlantısını Tamamla' });
  await dialog.getByLabel('Hızlı Bilişim portal şifresi', { exact: true }).fill('fixture-rejected-secret');
  await dialog.getByRole('button', { name: 'Bağlantıyı Doğrula ve Kaydet' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Portal hesabı doğrulanamadı.');
  await dialog.getByRole('button', { name: 'Kapat', exact: true }).click();
  await expect(button).toBeVisible();
  await button.click();
  await expect(dialog.getByLabel('Hızlı Bilişim portal şifresi', { exact: true })).toHaveValue('');
});

for (const sample of [{ poolMatched: true, webServiceConfigured: true }, { poolMatched: false, webServiceConfigured: false }]) {
  test(`does not request credentials when poolMatched=${sample.poolMatched}, configured=${sample.webServiceConfigured}`, async ({ page, adminSession }) => {
    await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
    await page.route('**/api/v1/e-invoice/settings/hizli-connection', route => route.fulfill({ json: {
      success: true, hizliIntegration: { companyId: adminSession.activeTenant.id, ...sample },
    } }));
    const loaded = page.waitForResponse('**/api/v1/e-invoice/settings/hizli-connection');
    await page.goto('/');
    await loaded;
    await expect(page.getByRole('navigation', { name: 'Üst menü' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Hızlı Bilişim bağlantısını tamamlayın' })).toHaveCount(0);
  });
}

test('read-only customer is not asked to submit company credentials', async ({ page, request, adminSession }) => {
  const original = await (await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${adminSession.token}` } })).json();
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/auth/me', route => route.fulfill({ json: { ...original,
    user: { ...original.user, role: 'USER', effectiveRoles: ['USER'], permissionCodes: ['customer.read'] },
  } }));
  let requests = 0;
  await page.route('**/api/v1/e-invoice/settings/hizli-connection', route => {
    requests++;
    return route.fulfill({ status: 403, json: { message: 'Yetki yok.' } });
  });
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Üst menü' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Hızlı Bilişim bağlantısını tamamlayın' })).toHaveCount(0);
  expect(requests).toBe(0);
});
