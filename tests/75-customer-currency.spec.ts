import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect } from './fixtures/adminSession';

// Yalnız yerel veri. Sağlayıcıya ve gerçek bir belge gönderim servisine çıkılmaz.
async function setup(page: Page, request: APIRequestContext, token: string) {
  const headers = { Authorization: 'Bearer ' + token };
  const title = 'Dövizli cari ' + Date.now();
  const res = await request.post('/api/customers', { headers, data: {
    title, phone: '0000000000', type: 'BOTH', currency: 'USD', defaultPriceBasis: 'DEFINED_SALE',
  } });
  expect(res.ok()).toBeTruthy();
  const { customer } = await res.json();
  const { warehouses } = await (await request.get('/api/products/meta/groups-warehouses', { headers })).json();
  const warehouseId = warehouses.find((w: { isDefault: boolean }) => w.isDefault)?.id;
  expect(warehouseId).toBeTruthy();
  await page.addInitScript(value => localStorage.setItem('isbey_token', value), token);
  await page.route('**/api/v1/taxpayers/check?*', route => route.fulfill({ json: { success: true, taxpayer: { isEInvoiceUser: false } } }));
  await page.route('**/api/exchange-rates/daily?*', route => {
    const currency = new URL(route.request().url()).searchParams.get('currency');
    return route.fulfill({ json: { success: true, currency, rate: currency === 'USD' ? 40 : 45 } });
  });
  await page.goto('/');
  return { headers, customer, warehouseId };
}

async function cari(page: Page, title: string) {
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Cari', exact: true }).click();
  // Önceki senaryoların oluşturduğu kartlar nedeniyle kayıt sonraki sayfada olabilir.
  await page.getByRole('textbox', { name: /Cari ünvan, kod, vergi no veya telefon ile ara/i }).fill(title);
  return page.getByRole('button', { name: title, exact: true });
}

test('cari karttan virman seçili hesap ve para birimi ile açılır', async ({ page, request, adminSession }) => {
  const { customer } = await setup(page, request, adminSession.token);
  await (await cari(page, customer.title)).click();
  const card = page.getByRole('dialog', { name: 'Cari Kart · ' + customer.title });
  await card.getByRole('button', { name: 'Virman Yap', exact: true }).click();
  const transfer = page.getByRole('dialog', { name: 'Müşteriler Arası Virman' });
  await expect(transfer.getByText(customer.title, { exact: true })).toBeVisible();
  await expect(transfer.getByLabel('Virman para birimi')).toHaveValue('USD');
  await expect(transfer.getByLabel('Fiş Türü')).toHaveValue('TRANSFER');
  await expect(transfer.getByLabel('Fiş Türü')).toBeDisabled();
  await expect(transfer.getByLabel('Karşı Cari Hesap', { exact: true }).locator('option[value="' + customer.id + '"]')).toHaveCount(0);
});

test('cari düzenlemede varsayılan fiyat tipine dönüş sunucuya kaydedilir', async ({ page, request, adminSession }) => {
  const { headers, customer } = await setup(page, request, adminSession.token);
  await cari(page, customer.title);
  await page.getByRole('row').filter({ hasText: customer.title }).getByTitle('Düzenle', { exact: true }).click();
  const form = page.getByRole('dialog', { name: /Cari Düzenle/ });
  await expect(form.getByLabel('Fiyat Tipi')).toHaveValue('DEFINED_SALE');
  await form.getByLabel('Fiyat Tipi').selectOption('');
  await form.getByLabel('Para Birimi').selectOption('EUR');
  await form.getByRole('button', { name: 'Güncelle' }).click();
  await expect(form).toHaveCount(0);
  const saved = (await (await request.get('/api/customers/' + customer.id, { headers })).json()).customer;
  expect(saved.currency).toBe('EUR');
  expect(saved.defaultPriceBasis).toBeUndefined();
});

test('cari satış faturasında geç gelen kur elle yazılan kuru ezmez ve fiyat seçici belge kurunu kullanır', async ({ page, request, adminSession }) => {
  const { headers, customer, warehouseId } = await setup(page, request, adminSession.token);
  const res = await request.post('/api/products', { headers, data: {
    name: 'Kur denemesi', warehouseId, unit: 'Adet', purchasePrice: 100, salePrice: 500, initialStock: 1, vatRate: 20,
  } });
  expect(res.ok()).toBeTruthy();
  const { product } = await res.json();
  await page.route('**/api/products', route => route.fulfill({ json: { success: true, products: [product] } }));
  let release!: () => void;
  const held = new Promise<void>(done => { release = done; });
  await page.route('**/api/exchange-rates/daily?*', async route => {
    await held;
    await route.fulfill({ json: { success: true, currency: 'USD', rate: 40 } });
  });
  await (await cari(page, customer.title)).click();
  const pending = page.waitForResponse(r => r.url().includes('/api/exchange-rates/daily?'));
  await page.getByRole('dialog', { name: 'Cari Kart · ' + customer.title }).getByRole('button', { name: 'Satış Yap' }).click();
  const form = page.getByRole('dialog', { name: /Yeni Satış & E-Fatura/ });
  try {
    await expect(form.getByLabel('Fatura para birimi')).toHaveValue('USD');
    await expect(form.getByLabel('Yeni eklenecek ürünlerin fiyat kaynağı')).toHaveValue('DEFINED_SALE');
    await form.getByLabel('Döviz kuru').fill('50');
  } finally { release(); }
  await pending;
  await form.getByRole('button', { name: /Ürünler Penceresi/ }).click();
  await page.getByRole('dialog', { name: /Ürün & Stok Kartı Seçimi/ }).getByRole('button', { name: 'Seç', exact: true }).click();
  const price = form.getByRole('spinbutton', { name: /Kur denemesi fiyatı/ });
  await expect(price).toHaveValue('10');
  await form.getByRole('button', { name: /Kur denemesi için fiyat seç/ }).click();
  const choice = page.getByRole('dialog', { name: /· Fiyat seç/ }).getByRole('button', { name: /Satın alma fiyatı/ });
  await expect(choice).toContainText('2,00 USD');
  await choice.click();
  await expect(price).toHaveValue('2');
  await expect(form.getByLabel('Döviz kuru')).toHaveValue('50');
});

test('faturada cari değişince ilgili para birimi ve fiyat kaynağı yeniden seçilir', async ({ page, request, adminSession }) => {
  const { headers, customer } = await setup(page, request, adminSession.token);
  const response = await request.post('/api/customers', { headers, data: {
    title: 'Standart cari ' + Date.now(), type: 'BOTH', currency: 'TRY', phone: '0000000000',
  } });
  expect(response.ok()).toBeTruthy();
  const other = (await response.json()).customer;
  await page.locator('aside').getByText('Faturalar', { exact: true }).click();
  await page.getByRole('button', { name: 'Yeni Satış Faturası', exact: true }).click();
  const form = page.getByRole('dialog', { name: /Yeni Satış & E-Fatura/ });
  const select = async (title: string) => {
    await form.getByRole('button', { name: /Cari Seç \(F2\)/ }).click();
    await page.getByRole('dialog', { name: /Cari Hesap & Muhatap Seçimi/ }).getByRole('row').filter({ hasText: title }).dblclick();
  };
  await select(customer.title);
  await expect(form.getByLabel('Döviz kuru')).toHaveValue('40');
  await expect(form.getByLabel('Yeni eklenecek ürünlerin fiyat kaynağı')).toHaveValue('DEFINED_SALE');
  await select(other.title);
  await expect(form.getByLabel('Fatura para birimi')).toHaveValue('TRY');
  await expect(form.getByLabel('Yeni eklenecek ürünlerin fiyat kaynağı')).toHaveValue('AUTO');
  await expect(form.getByLabel('Döviz kuru')).toHaveCount(0);
});

test('TL irsaliyede otomatik fiyat USD tanımını dönüştürür', async ({ page, request, adminSession }) => {
  const { headers, warehouseId } = await setup(page, request, adminSession.token);
  const res = await request.post('/api/products', { headers, data: {
    name: 'Dövizli sevk', warehouseId, unit: 'Adet', purchasePrice: 40, salePrice: 0, initialStock: 2, vatRate: 20,
    priceDefinitions: [{ id: 'sevk-usd', kind: 'SALE', amount: 100, currency: 'USD', validFrom: '2026-01-01' }],
  } });
  expect(res.ok()).toBeTruthy();
  const { product } = await res.json();
  await page.route('**/api/products', route => route.fulfill({ json: { success: true, products: [product] } }));
  await page.route('**/api/products/*/price-quote', route => {
    const data = route.request().postDataJSON();
    expect(data).toMatchObject({ basis: 'AUTO', currency: 'TRY', exchangeRate: 1 });
    return route.continue({ postData: JSON.stringify({ ...data, sourceRates: { USD: 40 } }) });
  });
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'İrsaliye', exact: true }).click();
  await page.getByRole('button', { name: 'Yeni İrsaliye Düzenle', exact: true }).last().click();
  const form = page.getByRole('dialog', { name: /Yeni Sevk İrsaliyesi/ });
  await form.getByRole('button', { name: /Ürünler Penceresinden Ekle/ }).click();
  await page.getByRole('dialog', { name: /Ürün & Stok Kartı Seçimi/ }).getByRole('button', { name: 'Seç', exact: true }).click();
  await expect(form.getByLabel('Dövizli sevk birim fiyatı')).toHaveValue('4000');
});
