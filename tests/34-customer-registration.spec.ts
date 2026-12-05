import { test, expect } from './fixtures/adminSession';

test.beforeEach(async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
});

test('cari kartı yeni varsayılanlarla açılır ve ilçe düzenleme formuna geri yüklenir', async ({ page }) => {
  const title = 'İlçe Kayıt Testi';
  await page.goto('/');
  await page.locator('aside').getByText('Cari', { exact: true }).click();
  await page.getByRole('button', { name: 'Yeni Cari Kart Ekle', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Yeni Cari Kart Oluştur' });

  await expect(form.getByLabel('Cari Tipi')).toHaveValue('BOTH');
  await expect(form.getByLabel('İl', { exact: true })).toHaveValue('Adana');
  await expect(form.getByLabel('İlçe', { exact: true })).toHaveValue('');
  await form.getByLabel('Cari Ünvan / Firma Adı').fill(title);
  await form.getByLabel('Telefon', { exact: true }).fill('05000000000');
  await form.getByLabel('İlçe', { exact: true }).fill('Seyhan');

  const taxId = form.getByLabel('VKN / TCKN');
  await taxId.fill('10000000147');
  await form.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('Geçerli bir T.C. kimlik numarası');
  await expect(page.getByRole('row').filter({ hasText: title })).toHaveCount(0);

  await taxId.fill('100 000 001 46');
  await form.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect(form).toBeHidden();
  await page.getByRole('row').filter({ hasText: title }).getByTitle('Düzenle', { exact: true }).click();
  const editor = page.getByRole('dialog', { name: `Cari Düzenle: ${title}` });
  await expect(editor.getByLabel('VKN / TCKN')).toHaveValue('10000000146');
  await expect(editor.getByLabel('İlçe', { exact: true })).toHaveValue('Seyhan');
  await expect(editor.getByLabel('İl', { exact: true })).toHaveValue('Adana');

  const updatedTitle = 'GİB Kayıtlı Cari';
  await page.route('**/api/customers/tax-id-lookup/consent', route => route.fulfill({ json: { success: true, required: true, consentToken: 'e2e-onay', tariffCredits: 1, message: 'ok' } }));
  await page.route('**/api/customers/tax-id-lookup', route => {
    // 2026-12-05: gövde `forceRefresh` ve `consentToken` taşır. VKN yine
    // BİREBİR doğrulanır; ek alanlar da açıkça iddia edilir.
    expect(route.request().postDataJSON()).toEqual({ taxNumber: '10000000146', forceRefresh: false, consentToken: 'e2e-onay' });
    return route.fulfill({ json: { success: true, source: 'HIZLI', taxpayer: { identifier: '10000000146', title: updatedTitle } } });
  });
  await editor.getByRole('button', { name: 'Sorgula', exact: true }).click();
  // 2026-12-05: ücretli sorgu onayı (1 kontör).
  await editor.getByRole('button', { name: 'Sorgula (1 kontör)' }).click();
  // ⚠️ 2026-12-04 KULLANICI KARARI: "Kullanıcının elle girdiği HİÇBİR alan
  // ezilmez." Kayıtlı carinin ünvanı DOLU olduğu için GİB ünvanı forma
  // YAZILMAZ; bunun yerine UYARI gösterilir (kayıt engellenmez).
  await expect(editor.getByLabel('Cari Ünvan / Firma Adı')).toHaveValue(title);
  await expect(editor.getByText(/GİB kaydındaki ünvan/i)).toContainText(updatedTitle);
  await expect(editor.getByLabel('İlçe', { exact: true })).toHaveValue('Seyhan');
  await expect(page.getByRole('row').filter({ hasText: title })).toHaveCount(1);
  await editor.getByRole('button', { name: 'Güncelle', exact: true }).click();
  await expect(editor).toBeHidden();
  // Ünvan EZİLMEDİ: satır hâlâ kullanıcının yazdığı ünvanla görünür.
  await expect(page.getByRole('row').filter({ hasText: title })).toHaveCount(1);
  await expect(page.getByRole('row').filter({ hasText: updatedTitle })).toHaveCount(0);
});

test('faturadan hızlı cari ekleme ilçe ve VKN bilgilerini kaydeder', async ({ page }) => {
  await page.goto('/');
  await page.locator('aside').getByText('Faturalar', { exact: true }).click();
  await page.locator('main').getByRole('button', { name: 'Satış Faturaları', exact: true }).click();
  await page.getByRole('button', { name: 'Yeni Satış Faturası', exact: true }).click();
  await page.getByRole('button', { name: 'Yeni Cari (F5)', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Hızlı Yeni Cari Kart Ekle' });
  await expect(form.getByLabel('Cari Türü')).toHaveValue('BOTH');
  await expect(form.getByLabel('İl', { exact: true })).toHaveValue('Adana');
  await form.getByLabel('Firma Ünvanı / Ad Soyad').fill('Hızlı Cari İlçe Testi');
  await form.getByLabel('Telefon', { exact: true }).fill('05000000000');
  await form.getByLabel('İlçe', { exact: true }).fill('Çukurova');

  const taxId = form.getByLabel('VKN / TCKN');
  const save = form.getByRole('button', { name: 'Kaydet ve Belgeye Seç', exact: true });
  await taxId.fill('A0123456789');
  await save.click();
  await expect(form.getByRole('alert')).toContainText('Vergi kimlik numarası 10');

  await taxId.fill('012 345 6789');
  let titleFromRegistry: string | null = null;
  await page.route('**/api/customers/tax-id-lookup/consent', route => route.fulfill({ json: { success: true, required: true, consentToken: 'e2e-onay', tariffCredits: 1, message: 'ok' } }));
  await page.route('**/api/customers/tax-id-lookup', route => {
    expect(route.request().postDataJSON()).toEqual({ taxNumber: '0123456789', forceRefresh: false, consentToken: 'e2e-onay' });
    return route.fulfill({ json: { success: true, taxpayer: titleFromRegistry && { identifier: '0123456789', title: titleFromRegistry } } });
  });
  const lookup = form.getByRole('button', { name: 'Sorgula', exact: true });
  await lookup.click();
  // 2026-12-05: ücretli sorgu onayı — YALNIZ ilk sorguda istenir.
  // Onay düğmesi React render'ından sonra çıkar; `count()` hemen çağrılırsa
  // yarışa girer. Kısa süre bekleyip tıkla; çıkmazsa akış zaten onaylıdır.
  await form.getByRole('button', { name: 'Sorgula (1 kontör)' }).click({ timeout: 3000 }).catch(() => {});
  await expect(form.getByRole('status')).toContainText('listelerinde bulunamadı');
  await expect(form.getByLabel('Firma Ünvanı / Ad Soyad')).toHaveValue('Hızlı Cari İlçe Testi');
  titleFromRegistry = 'GİB Hızlı Cari';
  await lookup.click();
  // 2026-12-05: ikinci sorguda onay İSTENMEZ (kullanıcı bir kez onayladı).
  await form.getByRole('button', { name: 'Sorgula (1 kontör)' }).click({ timeout: 1500 }).catch(() => {});
  await expect(form.getByLabel('Firma Ünvanı / Ad Soyad')).toHaveValue(titleFromRegistry);

  const saved = page.waitForResponse(response => response.url().endsWith('/api/customers') && response.request().method() === 'POST');
  await save.click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect((await response.json()).customer).toMatchObject({ title: titleFromRegistry, taxNumber: '0123456789', district: 'Çukurova', city: 'Adana', type: 'BOTH' });
  await expect(form).toBeHidden();
});

test('cari API’leri hatalı kimlik numaralarını reddeder ve eksik varsayılanları tamamlar', async ({ request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  for (const endpoint of ['/api/customers', '/api/v1/customers']) {
    const data = { title: `Kayıt API Testi ${endpoint}`, phone: '05000000000', district: 'Yüreğir' };
    const invalid = await request.post(endpoint, { headers, data: { ...data, taxNumber: '0000000000' } });
    expect(invalid.status()).toBe(400);
    const created = await request.post(endpoint, { headers, data });
    expect(created.ok()).toBe(true);
    const { customer } = await created.json();
    expect(customer).toMatchObject({ city: 'Adana', district: 'Yüreğir', type: 'BOTH' });

    const field = endpoint.includes('/v1/') ? 'nationalId' : 'taxNumber';
    const rejected = await request.put(`${endpoint}/${customer.id}`, { headers, data: { [field]: '10000000147', city: 'Mersin' } });
    expect(rejected.status()).toBe(400);
    const read = await request.get(`${endpoint}/${customer.id}`, { headers });
    expect((await read.json()).customer.city).toBe('Adana');
  }
});
