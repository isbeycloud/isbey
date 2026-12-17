import { test, expect } from './fixtures/adminSession';

test('Stok kartında taban fiyat, ek fiyatları düzenleme ve iptal', async ({ page, request, adminSession }) => {
  const headers = { Authorization: 'Bearer ' + adminSession.token };
  const suffix = Date.now();
  const name = 'Liste ürünü ' + suffix;
  const label = 'Özel ' + suffix;
  const { warehouses } = await (await request.get('/api/products/meta/groups-warehouses', { headers })).json();
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Stok', exact: true }).click();
  const addCard = page.getByRole('button', { name: 'Yeni Stok Kartı Ekle' });
  await addCard.click();
  const card = page.getByRole('dialog', { name: /Yeni Stok Kartı Oluştur/ });
  await card.getByPlaceholder('Örn: 27 inç IPS Monitör').fill(name);
  await card.getByLabel('Ana depo').selectOption(warehouses[0].id);
  await card.getByLabel('Satın alma fiyatı').fill('32.25');
  await card.getByRole('button', { name: 'Satış fiyatı ekle' }).click();
  await card.getByLabel('Fiyat adı 1').fill(label);
  await card.getByLabel('Yeni fiyat 1 satış fiyatı').fill('59.95');
  const saved = page.waitForResponse(r => r.url().endsWith('/api/products') && r.request().method() === 'POST');
  await card.getByRole('button', { name: 'Kaydet', exact: true }).click();
  const { product } = await (await saved).json();
  expect(product.salePrice).toBe(59.95);
  await page.getByPlaceholder('Ürün adı, stok kodu veya barkod ile ara...').fill(name);
  await page.getByRole('row').filter({ hasText: name }).getByTitle('Düzenle').click();
  const edit = page.getByRole('dialog', { name: /Stok Kartı Düzenle/ });
  await expect(edit.getByLabel(label + ' satış fiyatı')).toHaveValue('59.95');
  await edit.getByLabel(label + ' satış fiyatı').fill('62');
  await edit.getByRole('button', { name: 'Satış fiyatı ekle' }).click();
  await edit.getByLabel('Fiyat adı 1').fill('İptal ' + suffix);
  await edit.getByRole('button', { name: 'İptal', exact: true }).click();
  const pricing = await (await request.get('/api/products/' + product.id + '/prices', { headers })).json();
  expect(pricing.salePrices).toHaveLength(1);
  expect(pricing.salePrices[0].salePrice).toBe(59.95);
  await addCard.click();
  await expect(card.getByLabel('Taban satış fiyatı')).toHaveValue('');
  await expect(card.getByLabel(label + ' satış fiyatı')).toHaveValue('');
});

test('Hızlı üründe çoklu fiyat, cari ve genel fiyat geçmişi ile satır seçimi', async ({ page, request, adminSession }) => {
  const headers = { Authorization: 'Bearer ' + adminSession.token };
  const suffix = String(Date.now());
  const name = 'Fiyat testi ' + suffix;
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByText('Faturalar', { exact: true }).click();
  await page.locator('main').getByRole('button', { name: 'Satış Faturaları', exact: true }).click();
  await page.getByRole('button', { name: 'Yeni Satış Faturası', exact: true }).click();
  await page.getByRole('button', { name: /Yeni Ürün \(F4\)/ }).click();
  const card = page.getByRole('dialog', { name: /Hızlı Yeni Ürün/ });
  await card.getByPlaceholder(/144Hz/).fill(name);
  await card.getByPlaceholder('0.00').first().fill('40');
  await card.getByPlaceholder('0.00').last().fill('100');
  for (const [index, label] of ['Toptan', 'Bayi'].entries()) {
    await card.getByRole('button', { name: 'Satış fiyatı ekle' }).click();
    await card.getByLabel('Fiyat adı ' + (index + 1)).fill(label + suffix);
    await card.getByLabel(`Yeni fiyat ${index + 1} satış fiyatı`).fill(index ? '77.5' : '90');
  }
  await card.getByLabel('Yeni fiyat 2 iskonto oranı').fill('10');
  const saved = page.waitForResponse(r => r.url().endsWith('/api/products') && r.request().method() === 'POST');
  await card.getByRole('button', { name: 'Kaydet ve Belgeye Ekle' }).click();
  const { product } = await (await saved).json();
  expect(product.salePrices).toHaveLength(2);
  const row = page.getByRole('row').filter({ hasText: name });
  const choose = row.getByRole('button', { name: /için fiyat seç/ });
  const picker = page.getByRole('dialog', { name: /· Fiyat seç/ });
  await choose.click();
  await expect(picker.getByText('Tüm müşteriler')).toBeVisible();
  await picker.getByRole('button', { name: /Bayi/ }).click();
  await expect(row.getByRole('spinbutton').nth(1)).toHaveValue('77.5');
  await expect(row.getByRole('spinbutton').nth(2)).toHaveValue('10');
  const customers = [];
  for (const [i, title] of ['Seçilen', 'Diğer'].entries()) {
    const result = await request.post('/api/customers', { headers, data: {
      title: title + suffix, type: 'BOTH', phone: '0000000000', currency: 'TRY', priceListId: product.salePrices[0].priceListId,
    } });
    const { customer } = await result.json();
    customers.push(customer);
    for (const [type, unitPrice] of [['PURCHASE', 52 + i], ['RETAIL_POS', 96 + 12 * i]] as const) {
      const write = await request.post('/api/invoices', { headers, data: {
        customerId: customer.id, type, date: '2026-04-0' + (i + 1), paymentType: 'OPEN_ACCOUNT', warehouseId: product.warehouseId,
        items: [{ productId: product.id, quantity: type === 'PURCHASE' ? 5 : 1, unitPrice, vatRate: 20, vatIncluded: type === 'RETAIL_POS' }],
      } });
      expect(write.ok(), await write.text()).toBeTruthy();
    }
  }
  await page.getByRole('button', { name: /Cari Seç \(F2\)/ }).click();
  await page.getByRole('dialog', { name: /Cari Hesap & Muhatap Seçimi/ }).getByRole('row').filter({ hasText: customers[0].title })
    .getByRole('button', { name: 'Seç', exact: true }).click();
  await expect(row.getByRole('spinbutton').nth(1)).toHaveValue('77.5');
  await choose.click();
  const selected = picker.getByRole('region', { name: 'Bu müşteri' });
  const all = picker.getByRole('region', { name: 'Tüm müşteriler' });
  await expect(selected.getByRole('button', { name: /Son satın alma/ })).toContainText('52,00');
  await expect(all.getByRole('button', { name: /Son satın alma/ })).toContainText('53,00');
  await expect(selected.getByRole('button', { name: /Son satış/ })).toContainText('80,00');
  await expect(all.getByRole('button', { name: /Son satış/ })).toContainText('90,00');
  await selected.getByRole('button', { name: /Son satış/ }).click();
  await expect(row.getByRole('spinbutton').nth(1)).toHaveValue('80');
  await expect(row.getByRole('spinbutton').nth(2)).toHaveValue('0');
  await page.setViewportSize({ width: 390, height: 760 });
  await choose.click();
  await expect(all.getByRole('button', { name: /Son satış/ })).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await expect(choose).toBeVisible();
});

test('Yeni IP kod ekranı oturumu ancak doğrulamadan sonra açar', async ({ page, adminSession }) => {
  await page.route('**/api/auth/login', route => route.fulfill({ status: 202, json: {
    success: true, twoFactorRequired: true, challengeId: 'fixture', channels: ['email', 'whatsapp'],
    expiresInSeconds: 300, retryAfterSeconds: 60,
  } }));
  await page.route('**/api/auth/two-factor/verify', route => {
    const payload = route.request().postDataJSON();
    if (payload.challengeId !== 'fixture' || payload.code !== '010203') {
      return route.fulfill({ status: 400, json: { success: false, message: 'Doğrulama kodu hatalı.' } });
    }
    return route.fulfill({ json: { ...adminSession, success: true } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
  await page.getByPlaceholder('admin veya e-posta').fill('test');
  await page.getByPlaceholder('••••••••', { exact: true }).fill('fixture');
  await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
  await expect(page.getByText(/Aynı kodu kayıtlı/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Yeni kod için/ })).toBeDisabled();
  const code = page.getByLabel('Giriş doğrulama kodu');
  const submit = page.getByRole('button', { name: 'Kodu Doğrula ve Giriş Yap' });
  await code.fill('000000');
  await submit.click();
  await expect(page.getByText('Doğrulama kodu hatalı.')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('isbey_token'))).toBeNull();
  await code.fill('010203');
  await submit.click();
  await expect(page.getByTitle('Güvenli Çıkış Yap')).toBeVisible();
  await page.getByRole('button', { name: 'Kullanıcı menüsü' }).click();
  await page.getByText('Hesabım ve Şifrem', { exact: true }).click();
  await page.getByText('Son başarılı girişlerim').click();
  await expect(page.getByRole('dialog', { name: 'Kullanıcı Hesabı' }).locator('details code').first()).toContainText('127.0.0.1');
});
