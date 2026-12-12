import { test, expect } from './fixtures/adminSession';

test('Garanti preparation shows no secrets and package preview cannot collect or activate', async ({ page, request, adminSession }) => {
  const { token, activeTenant } = adminSession;
  const headers = { Authorization: `Bearer ${token}` };
  const before = await (await request.get(`/api/companies/${activeTenant.id}/package`, { headers })).json();
  const writes: string[] = [];
  page.on('request', req => {
    if (req.url().includes('/api/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method())) writes.push(new URL(req.url()).pathname);
  });
  await page.addInitScript(value => localStorage.setItem('isbey_token', value), token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true }).click();
  await page.getByRole('navigation', { name: 'Müşteri yönetimi bölümleri' }).getByRole('button', { name: /Platform Ayarları/ }).click();
  await page.getByRole('button', { name: 'Sanal POS', exact: true }).click();
  const preparation = page.getByRole('region', { name: 'Garanti BBVA sanal POS hazırlığı' });
  await expect(preparation.getByRole('heading', { name: 'Garanti BBVA Sanal POS' })).toBeVisible();
  await expect(preparation.getByText('Online tahsilat kapalı.', { exact: false })).toBeVisible();
  await expect(preparation.getByText('Üye işyeri numarası:', { exact: false })).toBeVisible();
  await expect(preparation.getByRole('heading', { name: 'Ödeme testine başlamadan önce' })).toBeVisible();
  await expect(preparation.getByText('Vergiler dahil paket fiyatlarının teyidi:', { exact: false })).toBeVisible();
  await expect(preparation.getByRole('link', { name: 'Garanti BBVA resmî API kataloğu' })).toHaveAttribute('href', 'https://dev.garantibbva.com.tr/api-katalog');
  await expect(preparation.locator('input')).toHaveCount(0);
  await page.screenshot({ path: '.verify-tmp/garanti-readiness-desktop.png', fullPage: true });
  await page.locator('aside').getByRole('button', { name: 'Faturalama', exact: true }).click();
  await page.getByRole('button', { name: 'Paket Değiştir / Yükselt' }).click();
  await page.getByRole('button', { name: 'Aylık Faturalama', exact: true }).click();
  await page.getByRole('button', { name: 'Paket Önizlemesi', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Paket Satın Alma Önizlemesi' });
  await expect(dialog.getByRole('button', { name: 'Garanti BBVA ile Öde — Yakında' })).toBeDisabled();
  await expect(dialog.getByText('Kart bilgisi alınmıyor.', { exact: false })).toBeVisible();
  await expect(dialog.locator('input')).toHaveCount(0);
  await dialog.getByText('Mesafeli Satış Sözleşmesi', { exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Sözleşmenin konusu' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Metni indir' }).filter({ visible: true })).toBeVisible();
  await dialog.getByText('Mesafeli Satış Sözleşmesi', { exact: true }).click();
  await page.screenshot({ path: '.verify-tmp/garanti-preview-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await dialog.evaluate(el => el.getBoundingClientRect().width <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '.verify-tmp/garanti-preview-mobile.png', fullPage: true });
  await dialog.getByRole('button', { name: 'Önizlemeyi kapat' }).click();
  const after = await (await request.get(`/api/companies/${activeTenant.id}/package`, { headers })).json();
  expect(after).toEqual(before);
  expect(writes).toEqual(['/api/v1/package-checkout/preview']);
});

test('checkout policy pages are reachable without a session', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const footer = page.getByRole('navigation', { name: 'Ödeme belgeleri' });
  await footer.getByRole('link', { name: 'Mesafeli Satış Sözleşmesi' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mesafeli Satış Sözleşmesi' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sözleşmenin konusu' })).toBeVisible();
  await expect(page.getByText('14 gün içinde', { exact: false }).first()).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Metni indir' }).click();
  expect((await download).suggestedFilename()).toBe('mesafeli-satis-sozlesmesi.txt');
  await page.getByRole('link', { name: 'İptal ve İade' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'İptal, Cayma ve İade' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('checkout sends the hosted form after both acknowledgements', async ({ page, adminSession }) => {
  const id = 'B360' + 'a'.repeat(32);
  const bankUrl = 'https://sanalposprovtest.garantibbva.com.tr/servlet/gt3dengine';
  await page.addInitScript(value => localStorage.setItem('isbey_token', value), adminSession.token);
  await page.route('**/api/v1/package-checkout/preview', route => route.fulfill({ json: { success: true, preview: {
    tenantId: adminSession.activeTenant.id, planId: 'test-plan', planName: 'Test Paketi', billingCycle: 'monthly',
    catalogAmount: 123.45, currency: 'TRY', priceFinalized: true, checkoutAvailable: true, paymentCollected: false,
    documents: [], quote: { id, signature: 'fixture', expiresAt: new Date(Date.now() + 900000).toISOString() },
    message: 'Banka test ortamı açık.',
  } } }));
  await page.route('**/api/v1/package-checkout/start', route => {
    expect(route.request().postDataJSON()).toMatchObject({ quoteId: id, preInfoConfirmed: true, agreementAccepted: true });
    return route.fulfill({ json: { success: true, url: bankUrl, fields: { orderid: id, txnamount: '12345', txncurrencycode: '949' } } });
  });
  await page.route(bankUrl, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>Banka test ekranı</h1>' }));
  await page.goto('/paket-odeme?paket=test-plan&donem=monthly');
  await expect(page.getByRole('heading', { name: 'Paket ödemesi' })).toBeVisible();
  const action = page.getByRole('button', { name: /test ödemesini başlat/ });
  await expect(action).toBeDisabled();
  await page.getByRole('checkbox', { name: /Ön Bilgilendirme Formu/ }).check();
  await expect(action).toBeDisabled();
  await page.getByRole('checkbox', { name: /Mesafeli Satış Sözleşmesi/ }).check();
  const bankRequest = page.waitForRequest(bankUrl);
  await action.click();
  const request = await bankRequest;
  expect(request.method()).toBe('POST');
  expect(new URLSearchParams(request.postData() || '').get('orderid')).toBe(id);
  await expect(page.getByRole('heading', { name: 'Banka test ekranı' })).toBeVisible();
});
