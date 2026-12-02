import { test, expect } from './fixtures/adminSession';

test('retail basket accepts gram and centimetre and switches between cash, POS and EFT', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/v1/pos/catalog', route => route.fulfill({ json: { success: true,
    customers: [{ id: 'cash-customer', code: 'C01', title: 'Perakende Cari', balance: 0, type: 'CUSTOMER' }],
    warehouses: [{ id: 'w1', name: 'Mağaza Deposu' }],
    products: [
      { id: 'kg', code: 'KG1', name: 'Deneme Pirinç', unit: 'KGM', salePrice: 100, vatRate: 0, currentStock: 10, barcode: '' },
      { id: 'm', code: 'M1', name: 'Deneme Kumaş', unit: 'MTR', salePrice: 40, vatRate: 0, currentStock: 10, barcode: '' },
    ],
  } }));
  await page.route('**/api/v1/pos/payment-accounts', route => route.fulfill({ json: { success: true,
    cashRegisters: [{ id: 'cash', name: 'Mağaza Kasası', isDefault: true }],
    bankAccounts: [{ id: 'bank', name: 'TL Banka', isDefault: true }],
    posAccounts: [{ id: 'pos', name: 'Mağaza POS', bankAccountId: 'bank' }],
  } }));
  await page.goto('/');
  await page.locator('aside').getByText('Hızlı Satış (POS)', { exact: true }).click();
  await page.getByTitle(/Deneme Pirinç .*Sepete Ekle/).click();
  await page.getByTitle(/Deneme Kumaş .*Sepete Ekle/).click();
  await page.getByRole('combobox', { name: 'Deneme Pirinç miktarı birimi' }).selectOption('subunit');
  await page.getByRole('spinbutton', { name: 'Deneme Pirinç miktarı', exact: true }).fill('250');
  await page.getByRole('combobox', { name: 'Deneme Kumaş miktarı birimi' }).selectOption('subunit');
  await page.getByRole('spinbutton', { name: 'Deneme Kumaş miktarı', exact: true }).fill('75');
  await expect(page.getByLabel('Nakit kasa')).toHaveValue('cash');
  const banknotes = page.getByRole('group', { name: 'Nakit banknot ekleme', exact: true });
  await expect(banknotes.getByRole('button')).toHaveCount(6);
  await expect.poll(() => banknotes.locator('img').evaluateAll(images =>
    images.filter(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0).length,
  )).toBe(6);
  await banknotes.getByRole('button', { name: '50 TL ekle', exact: true }).click();
  await banknotes.getByRole('button', { name: '10 TL ekle', exact: true }).click();
  await expect(page.getByLabel('Alınan nakit (TL)', { exact: true })).toHaveValue('60');
  await expect(page.getByText('Müşteriye Verilecek Para Üstü', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'POS', exact: true }).click();
  await expect(page.getByLabel('POS hesabı', { exact: true })).toHaveValue('pos');
  await page.getByRole('button', { name: 'EFT', exact: true }).click();
  await expect(page.getByLabel('EFT banka hesabı')).toHaveValue('bank');
  await page.getByRole('button', { name: 'Para Üstü Hesaplama' }).click();
  const calculator = page.getByRole('dialog', { name: 'Para Üstü Hesaplama' });
  await expect(calculator.getByLabel('Satış tutarı (TL)')).toHaveValue('55.00');
  await calculator.getByLabel('Alınan nakit (TL)').fill('54');
  await expect(calculator.getByRole('status')).toContainText('Eksik tutar');
  await calculator.getByLabel('Alınan nakit (TL)').fill('10');
  await calculator.getByRole('button', { name: '50 TL ekle', exact: true }).click();
  await expect(calculator.getByLabel('Alınan nakit (TL)')).toHaveValue('60');
  await expect(calculator.getByRole('status')).toContainText('Verilecek para üstü');
  await expect(calculator.getByRole('status')).toContainText('5,00');
  await calculator.getByRole('button', { name: 'Kapat', exact: true }).click();
  await page.locator('aside').getByRole('button', { name: 'Nakit / POS', exact: true }).click();
  await page.getByRole('button', { name: 'POS Hesapları', exact: true }).click();
  await expect(page.getByText('Mağaza POS', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Para Üstü Hesaplama' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'POS Hesabı Ekle' })).toHaveCount(0);
});

test('retail checkout records an edited price and half an item without changing its catalog price', async ({ page, request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const catalog = await (await request.get('/api/v1/pos/catalog', { headers })).json();
  const warehouse = catalog.warehouses[0];
  const name = `Pos Kesirli Ürün ${Date.now()}`;
  const productResponse = await request.post('/api/products', { headers, data: {
    name, unit: 'C62', purchasePrice: 10, salePrice: 0, vatRate: 20, initialStock: 4, warehouseId: warehouse.id,
  } });
  expect(productResponse.ok()).toBeTruthy();
  const { product } = await productResponse.json();
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByText('Hızlı Satış (POS)', { exact: true }).click();
  await page.getByPlaceholder('Hızlı ürün ara (kod, isim, barkod)...').fill(name);
  await page.getByTitle(new RegExp(`${name} .*Sepete Ekle`)).click();
  const quantity = page.getByRole('spinbutton', { name: `${name} miktarı`, exact: true });
  const price = page.getByRole('textbox', { name: `${name} birim fiyatı`, exact: true });
  await expect(price).toHaveValue('0,00');
  await quantity.fill('');
  await quantity.pressSequentially('0.5');
  await expect(quantity).toHaveValue('0.5');
  await page.getByLabel('Depo (Stok Hareketi)').selectOption(warehouse.id);
  await page.getByRole('button', { name: 'Veresiye', exact: true }).click();
  const checkout = page.getByRole('button', { name: 'Satışı Tamamla & Fiş Yazdır' });
  await price.fill('');
  await checkout.click();
  await expect(page.getByText('Her ürün için geçerli bir birim fiyat giriniz.', { exact: true })).toBeVisible();
  await price.fill('120,50');
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toContainText('60,25 ₺');
  await page.reload();
  await expect(page.getByText('Hızlı satış sepeti taslaktan geri yüklendi.')).toBeVisible();
  await expect(quantity).toHaveValue('0.5');
  await expect(price).toHaveValue('120,50');
  await expect(row).toContainText('60,25 ₺');
  await page.screenshot({ path: '.verify-tmp/pos-basket-edit.png' });

  const savedSale = page.waitForResponse(response => response.url().endsWith('/api/v1/pos/sales') && response.request().method() === 'POST');
  await checkout.click();
  const response = await savedSale;
  const result = await response.json();
  expect(response.ok(), result.message).toBeTruthy();
  const { invoice } = result;
  expect(invoice.items[0]).toMatchObject({ quantity: 0.5, unitPrice: 120.5, lineGrandTotal: 60.25 });
  expect(invoice.grandTotal).toBe(60.25);
  const updated = await (await request.get('/api/v1/pos/catalog', { headers })).json();
  expect(updated.products.find(row => row.id === product.id)).toMatchObject({ currentStock: 3.5, salePrice: 0 });
});

test('store device setup persists as draft and does not simulate a successful collection', async ({ page, request, adminSession }) => {
  const { token } = adminSession;
  const headers = { Authorization: `Bearer ${token}` };
  const financialRoutes = ['/api/invoices', '/api/customers', '/api/v1/pos/transactions'];
  const before = await Promise.all(financialRoutes.map(async path => (await request.get(path, { headers })).json()));
  await page.addInitScript(value => localStorage.setItem('isbey_token', value), token);
  await page.goto('/');
  await page.locator('aside').getByText('Hızlı Satış (POS)', { exact: true }).click();
  await page.getByRole('button', { name: 'Yazar Kasa / POS Bağlantıları', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Mağaza Cihaz Bağlantıları' });
  await expect(dialog.getByRole('heading', { name: 'Yazar Kasa / POS Bağlantıları' })).toBeVisible();
  const form = dialog.getByRole('form', { name: 'Cihaz tanımı' });
  await form.getByLabel('Bağlantı kütüphanesi').selectOption('beko-tokenx-wire');
  await form.getByLabel('Cihaz adı', { exact: true }).fill('E2E Beko kasa');
  await form.getByLabel('Model', { exact: true }).fill('300TR');
  await form.getByLabel('Sicil / seri numarası').fill('E2E-BEKO-LOCAL');
  await form.getByLabel('Şube / mağaza').fill('Deneme mağazası');
  await form.getByLabel('Kasa bilgisayarı').fill('KASA-01');
  await form.getByRole('button', { name: 'Cihaz Tanımını Kaydet' }).click();
  await expect(dialog.getByText('Cihaz tanımı taslak olarak kaydedildi.', { exact: false })).toBeVisible();
  const card = dialog.getByRole('article', { name: 'E2E Beko kasa' });
  await card.getByRole('button', { name: 'Kurulum Durumu', exact: true }).click();
  const readiness = dialog.getByRole('region', { name: 'Cihaz kurulum durumu' });
  await expect(readiness.getByText('Bu kontrol cihazla iletişim kurmaz.', { exact: false })).toBeVisible();
  await expect(readiness.getByRole('button', { name: 'Cihazdan Tahsilat — Hazır Değil' })).toBeDisabled();
  await page.screenshot({ path: '.verify-tmp/fiscal-devices-desktop.png', fullPage: true });
  await card.getByRole('button', { name: 'Düzenle', exact: true }).click();
  await form.getByLabel('Cihaz adı', { exact: true }).fill('E2E Beko ikinci kasa');
  await form.getByRole('button', { name: 'Cihaz Tanımını Kaydet' }).click();
  await expect(dialog.getByRole('article', { name: 'E2E Beko ikinci kasa' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Kapat', exact: true }).click();
  await page.reload();
  await page.locator('aside').getByText('Hızlı Satış (POS)', { exact: true }).click();
  await page.getByRole('button', { name: 'Yazar Kasa / POS Bağlantıları', exact: true }).click();
  const saved = dialog.getByRole('article', { name: 'E2E Beko ikinci kasa' });
  await expect(saved).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: '.verify-tmp/fiscal-devices-mobile.png', fullPage: true });
  await saved.getByRole('button', { name: 'Devre Dışı Bırak' }).click();
  await expect(saved.getByText('Devre dışı', { exact: true })).toBeVisible();
  const result = await request.post('/api/v1/pos/charge', { headers, data: { amount: 1, companyId: 'another-company' } });
  expect(result.status()).toBe(503); expect((await result.json()).code).toBe('FISCAL_DEVICE_NOT_READY');
  for (let i = 0; i < financialRoutes.length; i++) expect(await (await request.get(financialRoutes[i], { headers })).json()).toEqual(before[i]);
});
