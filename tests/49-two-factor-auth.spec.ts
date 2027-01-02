import { test, expect } from './fixtures/adminSession';
import fs from 'node:fs';
import path from 'node:path';
async function codeFor(email: string, port = '4317') {
  let result = '';
  await expect.poll(() => {
    const file = path.resolve('.verify-tmp', `e2e-aktif-${port}`, 'e2e-postalar.json');
    try {
      const messages = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{ to: string; text: string }>;
      result = [...messages].reverse().find(m => m.to === email && m.text.includes('İŞBEY CLOUD'))?.text.match(/\b(\d{6})\b/)?.[1] || '';
    } catch { result = ''; }
    return result;
  }).toMatch(/^\d{6}$/);
  return result;
}
test('email second factor is enrolled with proof, blocks password-only login and can be explicitly disabled', async ({ page, request, adminSession }) => {
  const username = `mfa-${Date.now()}`, email = `${username}@example.test`, password = 'BrowserMfaPassword123!';
  // Duyuru testi aynı firmaya açılış mesajı bırakabilir. Yeni kullanıcı bu
  // mesajı henüz okumamıştır. Yalnız bu test duyurusunu normal yoldan kapat.
  const welcome = page.getByRole('dialog', { name: 'Deneme açılış mesajı', exact: true });
  await page.addLocatorHandler(welcome, async () => {
    await welcome.getByRole('button', { name: 'Okudum', exact: true }).click();
  });
  const created = await request.post('/api/users', { headers: { Authorization: `Bearer ${adminSession.token}` },
    data: { username, fullName: 'İki Aşama Test', email, password, role: 'COMPANY_ADMIN' } });
  expect(created.status()).toBe(200);
  const response = await request.post('/api/auth/login', { data: { username, password } });
  expect(response.status()).toBe(200);
  const original = (await response.json()).token;
  await page.goto('/'); await page.evaluate(t => localStorage.setItem('isbey_token', t), original); await page.reload();
  const openAccount = async () => {
    await page.getByRole('button', { name: 'Kullanıcı menüsü', exact: true }).click();
    await page.getByRole('button', { name: 'Hesabım ve Şifrem', exact: true }).click();
    return page.getByRole('region', { name: 'İki aşamalı doğrulama ayarları', exact: true });
  };
  const settings = await openAccount();
  await expect(settings.getByTestId('two-factor-state')).toContainText('Kapalı');
  await settings.getByLabel('Güvenlik ayarı için mevcut şifreniz').fill(password);
  await settings.getByRole('button', { name: 'Etkinleştirme Kodu Gönder', exact: true }).click();
  await expect(settings.getByLabel('Güvenlik ayarı doğrulama kodu')).toBeVisible();
  await settings.getByLabel('Güvenlik ayarı doğrulama kodu').fill(await codeFor(email));
  await settings.getByRole('button', { name: 'İki Aşamalı Doğrulamayı Aç', exact: true }).click();
  await expect(settings.getByTestId('two-factor-state')).toContainText('Etkin');
  expect((await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${original}` } })).status()).toBe(401);
  // This is isolated fixture data; age only the send cooldown, never the OTP expiry.
  const file = path.resolve('.verify-tmp/e2e-aktif-4317/database.json.twofactor.json');
  const age = () => { const state = JSON.parse(fs.readFileSync(file, 'utf8')); for (const c of state.challenges) if (c.email === email) c.createdAt -= 61_000; fs.writeFileSync(file, JSON.stringify(state)); };
  age();
  await page.evaluate(() => localStorage.removeItem('isbey_token')); await page.goto('/');
  await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
  await page.getByPlaceholder('admin veya e-posta').fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
  await expect(page.locator('aside')).toBeVisible();
  // The enrolled browser at the same IP must not receive another code.
  const messages = () => (JSON.parse(fs.readFileSync(path.resolve('.verify-tmp/e2e-aktif-4317/e2e-postalar.json'), 'utf8')) as Array<{ to: string }>).filter(m => m.to === email).length;
  expect(messages()).toBe(1);
  await page.context().clearCookies();
  await page.evaluate(() => localStorage.removeItem('isbey_token')); await page.goto('/');
  await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
  await page.getByPlaceholder('admin veya e-posta').fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
  const verification = page.getByRole('form', { name: 'İki aşamalı giriş doğrulaması' });
  await expect(verification).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('two-factor-login.png'), fullPage: true });
  expect(await page.evaluate(() => localStorage.getItem('isbey_token'))).toBeNull();
  await expect(page.locator('aside')).toHaveCount(0);
  const valid = await codeFor(email);
  await verification.getByLabel('Giriş doğrulama kodu').fill(valid === '111111' ? '222222' : '111111');
  await verification.getByRole('button', { name: 'Kodu Doğrula ve Giriş Yap', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Kod yanlış');
  expect(await page.evaluate(() => localStorage.getItem('isbey_token'))).toBeNull();
  await verification.getByLabel('Giriş doğrulama kodu').fill(valid);
  await verification.getByRole('button', { name: 'Kodu Doğrula ve Giriş Yap', exact: true }).click();
  await expect(page.locator('aside')).toBeVisible();
  await page.reload(); await expect(page.locator('aside')).toBeVisible();
  age(); const disable = await openAccount();
  await disable.getByLabel('Güvenlik ayarı için mevcut şifreniz').fill(password);
  await disable.getByRole('button', { name: 'Kapatmak İçin Kod Gönder', exact: true }).click();
  await expect(disable.getByLabel('Güvenlik ayarı doğrulama kodu')).toBeVisible();
  await disable.getByLabel('Güvenlik ayarı doğrulama kodu').fill(await codeFor(email));
  await disable.getByRole('button', { name: 'İki Aşamalı Doğrulamayı Kapat', exact: true }).click();
  await expect(disable.getByTestId('two-factor-state')).toContainText('Kapalı');
});
