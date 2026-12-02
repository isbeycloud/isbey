import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures/adminSession';

test('yönetici hedef firmaya açılış mesajı gönderir, sonraki duyuru zilden okunur', async ({ page, request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const { activeTenant } = await (await request.get('/api/auth/me', { headers })).json();
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true }).click();
  await page.getByRole('navigation', { name: 'Müşteri yönetimi bölümleri' }).getByRole('button', { name: /Platform Ayarları/ }).click();
  await page.getByRole('button', { name: 'Müşterilere bildirim gönder', exact: true }).click();
  const composer = page.getByRole('dialog', { name: 'Müşterilere bildirim gönder' });
  await composer.getByLabel('Bildirim türü').selectOption('WELCOME');
  await composer.getByLabel('Başlık', { exact: true }).fill('Deneme açılış mesajı');
  await composer.getByLabel('Mesaj', { exact: true }).fill('İŞBEY’e hoş geldiniz.');
  await composer.getByRole('checkbox', { name: activeTenant.name, exact: true }).check();
  await composer.getByRole('button', { name: 'Önizle' }).click();
  const confirmation = page.getByRole('dialog', { name: 'Gönderimi onayla' });
  await expect(confirmation.getByText('1 firma · Açılış mesajı')).toBeVisible();
  await confirmation.getByRole('button', { name: 'Onayla ve gönder' }).click();
  await expect(confirmation).toHaveCount(0);
  await page.reload();
  const welcome = page.getByRole('dialog', { name: 'Deneme açılış mesajı' });
  await expect(welcome.getByText('İŞBEY’e hoş geldiniz.')).toBeVisible();
  await welcome.getByRole('button', { name: 'Okudum' }).click();
  await expect(welcome).toHaveCount(0);
  const later = await request.post('/api/v1/platform-admin/announcements', { headers, data: {
    requestId: randomUUID(), tenantIds: [activeTenant.id], kind: 'ANNOUNCEMENT', title: 'Deneme bakım duyurusu', content: 'Bakım tamamlandı.',
  } });
  expect(later.status()).toBe(201);
  await page.getByRole('button', { name: 'Bildirimler', exact: true }).click();
  await page.getByRole('button', { name: /Deneme bakım duyurusu/ }).click();
  const announcement = page.getByRole('dialog', { name: 'Deneme bakım duyurusu' });
  await expect(announcement.getByText('Bakım tamamlandı.')).toBeVisible();
  await announcement.getByRole('button', { name: 'Okudum' }).click();
  await expect(announcement).toHaveCount(0);
});

test('destek talebi ekran görüntüsüyle açılır, yanıt ve görsel konuşmada görünür', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.getByRole('button', { name: 'Kullanıcı menüsü' }).click();
  await page.getByRole('button', { name: 'Destek Masası', exact: true }).click();
  await page.getByRole('button', { name: 'Yeni destek talebi', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'Yeni destek talebi' });
  await create.getByLabel('Konu', { exact: true }).fill('Ekran görüntülü test');
  await create.getByLabel('Mesaj', { exact: true }).fill('İlgili ekranı ekledim.');
  const screenshot = await page.screenshot();
  await create.getByLabel('Ekran görüntüsü ekle').setInputFiles({ name: 'ekran.png', mimeType: 'image/png', buffer: screenshot });
  await create.getByRole('button', { name: 'Talebi gönder' }).click();
  const thread = page.getByRole('region', { name: 'Talep konuşması' });
  await expect(thread.getByText('İlgili ekranı ekledim.')).toBeVisible();
  await thread.getByRole('button', { name: 'ekran.png' }).click();
  const preview = page.getByRole('dialog', { name: 'ekran.png' });
  const image = preview.getByRole('img');
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await preview.getByRole('button', { name: 'Kapat' }).click();
  await thread.getByLabel('Yanıtınız').fill('Ekranı teknik ekip olarak inceledik.');
  await thread.getByRole('button', { name: 'Gönder' }).click();
  await expect(thread.getByText('Ekranı teknik ekip olarak inceledik.')).toBeVisible();
  await expect(thread.getByLabel('Talep durumu')).toHaveValue('IN_PROGRESS');
});

test('tümünü okundu düğmesi sayaçları kalıcı temizler ve vade kayıtları açık kalır', async ({ page, request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const { activeTenant } = await (await request.get('/api/auth/me', { headers })).json();
  const result = await request.post('/api/v1/platform-admin/announcements', { headers, data: {
    requestId: randomUUID(), tenantIds: [activeTenant.id], kind: 'ANNOUNCEMENT', title: 'Toplu okuma testi', content: 'Bildirim panelinden okunur.',
  } });
  expect(result.status()).toBe(201);
  await page.addInitScript(token => {
    localStorage.setItem('isbey_token', token);
    localStorage.setItem('isbey_theme', 'dark');
  }, adminSession.token);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Bildirimler', exact: true });
  await trigger.click();
  const panel = page.getByRole('region', { name: 'Bildirim paneli' });
  const markAll = panel.getByRole('button', { name: 'Tümünü okundu yap' });
  await expect(markAll).toBeEnabled();
  expect(await panel.evaluate(element => {
    const box = element.getBoundingClientRect();
    const swatch = document.createElement('span');
    swatch.style.backgroundColor = 'var(--bg-surface)';
    element.append(swatch);
    const matches = getComputedStyle(element).backgroundColor === getComputedStyle(swatch).backgroundColor;
    swatch.remove();
    return matches && document.documentElement.dataset.theme === 'dark' && box.left >= 0 && box.right <= innerWidth;
  })).toBe(true);
  const dues = await panel.getByText(/gecikmiş ·/).textContent();
  await markAll.click();
  await expect(panel.getByText('Okunmamış bildirim yok.')).toBeVisible();
  await expect(panel.getByText('Toplu okuma testi')).toBeVisible();
  await expect(panel.getByText(dues!, { exact: true })).toBeVisible();
  await page.reload();
  await trigger.click();
  await expect(markAll).toBeDisabled();
  await expect(panel.getByText('Okunmamış bildirim yok.')).toBeVisible();
  await panel.getByRole('button', { name: 'Vade uyarılarını aç' }).click();
  await expect(page.getByRole('heading', { name: 'Ödeme ve tahsilat uyarıları' })).toBeVisible();
});
