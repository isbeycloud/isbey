import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/adminSession';

async function chooseCustomer(page: Page, name: string) {
  const picker = page.getByRole('dialog', { name: /Cari Hesap & Muhatap Seçimi/ });
  await picker.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Seç', exact: true }).click();
}

async function requestReload(page: Page, action: 'accept' | 'dismiss') {
  const nextDialog = page.waitForEvent('dialog');
  await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
  const message = await nextDialog;
  expect(message.type()).toBe('beforeunload');
  await message[action]();
}

for (const operation of ['payment', 'invoice'] as const) {
  test(`in-flight ${operation} warns before refresh and checks the existing receipt after accepting`, async ({ page, request, adminSession }) => {
    const headers = { Authorization: `Bearer ${adminSession.token}` };
    const name = `Yenileme ${operation} carisi ${Date.now()}`;
    const customerResponse = await request.post('/api/customers', { headers, data: { title: name, type: 'BOTH', phone: '0000000000', currency: 'TRY' } });
    expect(customerResponse.ok()).toBeTruthy();
    const { customer } = await customerResponse.json();
    const writePath = operation === 'payment' ? '/api/cash/transaction' : '/api/invoices';
    const actionLabel = operation === 'payment' ? 'Ödeme' : 'Fatura';
    let releaseReply!: () => void;
    const held = new Promise<void>(resolve => { releaseReply = resolve; });
    let committedKey = '';
    let writes = 0, checks = 0;
    await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
    await page.route(`**${writePath}`, async route => {
      if (route.request().method() !== 'POST') return route.continue();
      writes++;
      const result = await route.fetch();
      expect(result.ok(), await result.text()).toBeTruthy();
      committedKey = route.request().headers()['idempotency-key'];
      await held;
      await route.abort();
    });
    await page.route('**/api/financial-operation-status/*', async route => {
      expect(route.request().method()).toBe('GET');
      expect(route.request().url()).toContain(committedKey);
      checks++;
      if (checks === 1) return route.fulfill({ status: 404, json: { success: false, message: 'Kayıt henüz hazır değil.' } });
      await route.continue();
    });
    try {
      await page.goto('/');
      let form;
      if (operation === 'payment') {
        const cashResponse = await request.post('/api/v1/cash', { headers, data: {
          name: `Yenileme test kasası ${Date.now()}`, currency: 'TRY', openingBalance: 100,
        } });
        expect(cashResponse.ok()).toBeTruthy();
        const { cashRegister } = await cashResponse.json();
        await page.getByRole('button', { name: 'Hızlı İşlem', exact: true }).waitFor();
        await page.keyboard.press('F9');
        form = page.getByRole('dialog', { name: /Hızlı Cari Ödeme/ });
        await form.getByRole('button', { name: 'Cari Seç', exact: true }).click();
        await chooseCustomer(page, name);
        await form.getByRole('combobox', { name: 'İşlem Kasası' }).selectOption(cashRegister.id);
        await form.getByPlaceholder('0.00').fill('15');
        await form.getByRole('button', { name: 'Ödemeyi Kaydet', exact: true }).click();
      } else {
        const { warehouses } = await (await request.get('/api/products/meta/groups-warehouses', { headers })).json();
        const productName = `Yenileme ürünü ${Date.now()}`;
        const saved = await request.post('/api/products', { headers, data: { name: productName, warehouseId: warehouses[0].id,
          unit: 'C62', purchasePrice: 10, salePrice: 15, vatRate: 20 } });
        expect(saved.ok()).toBeTruthy();
        await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Alışlar', exact: true }).click();
        await page.locator('main').getByRole('button', { name: 'Yeni Alış Faturası Girişi', exact: true }).click();
        form = page.getByRole('dialog', { name: 'Yeni Alış Faturası Girişi', exact: true });
        await form.getByRole('button', { name: /Cari Seç/ }).click();
        await chooseCustomer(page, name);
        await form.getByRole('button', { name: /Ürünler Penceresi/ }).click();
        const picker = page.getByRole('dialog', { name: 'Ürün & Stok Kartı Seçimi' });
        await picker.getByRole('checkbox', { name: `${productName} seç`, exact: true }).check();
        await picker.getByRole('button', { name: 'Seçilenleri Ekle (1)', exact: true }).click();
        await form.getByRole('combobox').filter({ has: page.locator('option', { hasText: '-- Depo Seçiniz --' }) }).selectOption(warehouses[0].id);
        await form.getByRole('button', { name: /Faturayı Kaydet ve Muhasebeleştir/ }).click();
      }
      await expect.poll(() => committedKey).toMatch(/^[a-f0-9-]{36}$/);
      await expect(page.getByText('Fatura veya ödeme işlemi sürüyor.', { exact: false })).toBeVisible();
      await requestReload(page, 'dismiss');
      await expect(form).toBeVisible();

      const navigation = page.waitForNavigation({ waitUntil: 'domcontentloaded' });
      await requestReload(page, 'accept');
      await navigation;
      const banner = page.getByRole('region', { name: 'Yenileme öncesindeki işlemler' });
      await expect(banner.getByRole('status')).toContainText(actionLabel);
      await expect(banner.getByRole('status')).toContainText(/Kayıt tamamlandı|numaralı kayıt doğrulandı/);
      await expect(form).toHaveCount(0);
      expect(writes).toBe(1);
      expect(checks).toBe(2);
      const receipt = await (await request.get(`/api/financial-operation-status/${committedKey}`, { headers })).json();
      expect(receipt.resource.customerId).toBe(customer.id);
      await page.reload();
      await expect(banner).toHaveCount(0);
      expect(writes).toBe(1);
    } finally { releaseReply(); }
  });
}

test('an unsent payment draft returns without posting', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  const writes: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && /\/api\/(cash|banks)\/transaction$/.test(request.url())) writes.push(request.url());
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Hızlı İşlem', exact: true }).waitFor();
  await page.keyboard.press('F9');
  const form = page.getByRole('dialog', { name: /Hızlı Cari Ödeme/ });
  await form.getByPlaceholder('0.00').fill('125');
  await page.reload();
  await expect(form.getByText('Ödeme taslağı geri yüklendi.')).toBeVisible();
  await expect(form.getByPlaceholder('0.00')).toHaveValue('125');
  expect(writes).toEqual([]);
});

test('an unsent invoice returns to the open form on refresh', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  const writes: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/invoices') writes.push(request.url());
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Alışlar', exact: true }).click();
  await page.locator('main').getByRole('button', { name: 'Yeni Alış Faturası Girişi', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Yeni Alış Faturası Girişi', exact: true });
  const notes = form.getByPlaceholder('Faturada görünecek açıklama...');
  await notes.fill('Henüz gönderilmemiş alış faturası');
  await page.reload();
  await expect(form.getByText('Fatura taslağı geri yüklendi.')).toBeVisible();
  await expect(notes).toHaveValue('Henüz gönderilmemiş alış faturası');
  expect(writes).toEqual([]);
});
