import { test, expect } from './fixtures/adminSession';
import { workspaceKey } from '../src/utils/workspaceMemory';

test('the last screen, tab and unsent quote survive refresh and sign-in', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  const writes: string[] = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && path.startsWith('/api/quotes')) writes.push(path);
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Teklif & Sipariş' }).click();
  await page.getByRole('button', { name: /^Siparişler/ }).click();
  await expect(page.getByRole('button', { name: 'Yeni Sipariş', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Yeni Sipariş', exact: true })).toBeVisible();

  await page.getByRole('button', { name: /^Teklifler/ }).click();
  await page.locator('main').getByRole('button', { name: 'Yeni Teklif', exact: true }).click();
  const draft = page.getByRole('dialog', { name: /Yeni Satış Teklifi/ });
  const terms = draft.getByLabel('Teklif şartları', { exact: true });
  await terms.fill('Teslimat sevk tarihinden sonra yapılacaktır.');
  await page.reload();
  await expect(draft.getByText('Belge taslağı geri yüklendi.')).toBeVisible();
  await expect(terms).toHaveValue('Teslimat sevk tarihinden sonra yapılacaktır.');
  await draft.getByRole('button', { name: 'Taslağı sakla ve kapat' }).click();
  await page.getByTitle('Güvenli Çıkış Yap').click();
  await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
  await page.getByPlaceholder('admin veya e-posta').fill('admin');
  await page.getByPlaceholder('••••••••', { exact: true }).fill('admin123');
  await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
  await expect(draft).toHaveCount(0);
  await page.locator('main').getByRole('button', { name: 'Yeni Teklif', exact: true }).click();
  await expect(terms).toHaveValue('Teslimat sevk tarihinden sonra yapılacaktır.');
  expect(writes).toEqual([]);
});

test('a different firm or user cannot restore another workspace location', async ({ page, adminSession }) => {
  const keys = [
    workspaceKey('another-user', adminSession.activeTenant.id),
    workspaceKey(adminSession.user.id, 'another-tenant'),
  ];
  await page.addInitScript(({ token, keys }) => {
    localStorage.setItem('isbey_token', token);
    for (const key of keys) localStorage.setItem(`${key}.location`, JSON.stringify({ view: 'pos' }));
  }, { token: adminSession.token, keys });
  await page.goto('/');
  await expect(page.getByTitle('Güvenli Çıkış Yap')).toBeVisible();
  await expect(page.getByPlaceholder('Hızlı ürün ara (kod, isim, barkod)...')).toHaveCount(0);
});

test('purchase invoices and waybills restore separate unsent drafts', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  const ribbon = page.getByRole('navigation', { name: 'Üst menü' });
  const main = page.locator('main');
  await ribbon.getByRole('button', { name: 'Alışlar', exact: true }).click();
  await main.getByRole('button', { name: 'Yeni Alış Faturası Girişi', exact: true }).click();
  const invoice = page.getByRole('dialog', { name: 'Yeni Alış Faturası Girişi', exact: true });
  await invoice.getByPlaceholder('Faturada görünecek açıklama...').fill('Bekleyen alış açıklaması');
  await page.reload();
  await expect(invoice.getByPlaceholder('Faturada görünecek açıklama...')).toHaveValue('Bekleyen alış açıklaması');
  await invoice.getByRole('button', { name: 'Taslağı sakla ve kapat' }).click();

  await ribbon.getByRole('button', { name: 'İrsaliye', exact: true }).click();
  await main.getByRole('button', { name: 'Alış İrsaliyeleri', exact: true }).click();
  await main.getByRole('button', { name: 'Yeni Alış İrsaliyesi', exact: true }).click();
  const waybill = page.getByRole('dialog', { name: /^Yeni Alış İrsaliyesi/ });
  const instructions = waybill.getByPlaceholder('Örn: Saat 14:00', { exact: false });
  await instructions.fill('Arka kapıya teslim');
  await page.reload();
  await expect(instructions).toHaveValue('Arka kapıya teslim');
  page.once('dialog', dialog => dialog.accept());
  await waybill.getByRole('button', { name: 'Taslağı sil' }).click();
  await main.getByRole('button', { name: 'Yeni Alış İrsaliyesi', exact: true }).click();
  await expect(instructions).toHaveValue('');
});
