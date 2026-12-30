import { test, expect } from './fixtures/adminSession';

// 2026-12-30 regresyonları:
// 1) Gelen faturada "missing" (henüz eşitlenmemiş) belge SEÇİLEBİLİR ve satırdan
//    "İçe aktar" ile önce eşitlenip sonra aktarım onayına yürür.
// 2) Cari kartında birden fazla yetkili satırı eklenebilir.
// 3) Yetersiz stokta satış kaydedilirken sunucu kodlu hatası kullanıcıya uyarı
//    olarak gösterilir; kabul edilince belge aynı bilgilerle yeniden gönderilir.

const MISSING_UUID = 'b304c554-96c0-41ec-be27-b14086226da1';
const MISSING_NO = 'HIZZ2026000022986';

test('missing gelen fatura seçilebilir ve içe aktarma eşitlemeyle yürür', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  let syncUuids: string[] | null = null;
  let state = 'missing';
  const now = new Date().toISOString();
  await page.route('**/api/v1/e-documents/provider-list/**', async route => {
    await route.fulfill({ json: { success: true, environment: 'PRODUCTION', transferEnabled: true,
      documents: [{ uuid: MISSING_UUID, number: MISSING_NO, counterparty: 'Gönderici Firma',
        counterpartyIdentifier: '1234567892', date: '2026-12-29', status: 'DELIVERED',
        transfer: state === 'missing' ? { state: 'missing', issue: 'Önce gelen faturaları eşitleyin.' }
          : { state: 'ready', incomingId: 'inc-1' } }] } });
  });
  await page.route('**/api/v1/e-documents/incoming/sync', async route => {
    syncUuids = (route.request().postDataJSON()?.uuids || []) as string[];
    state = 'ready';
    await route.fulfill({ json: { success: true, message: 'ok', result: { foundCount: 1 } } });
  });
  await page.route('**/api/v1/e-documents/incoming/bulk-preview**', async route => {
    await route.fulfill({ json: { success: true, total: 1, pageSize: 25, data: [{
      id: 'inc-1', number: MISSING_NO, date: '2026-12-29', supplier: 'Gönderici Firma', currency: 'TRY',
      declared: 120, computed: 120, state: 'ready', revision: 'rev-1', issue: '', suggestion: '',
    }] } });
  });
  // Toplu Fatura Aktarımı çalışma alanı eşleştirme önizlemesini bu uçtan alır.
  await page.route('**/api/transfer-jobs/invoice-preview', async route => {
    await route.fulfill({ json: { success: true, data: [{
      id: 'inc-1', number: MISSING_NO, date: '2026-12-29', supplier: 'Gönderici Firma', currency: 'TRY',
      declared: 120, computed: 120, state: 'ready', revision: 'rev-1', issue: '', suggestion: '',
    }] } });
  });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Hızlı Bilişim', exact: true }).click();
  await page.getByRole('navigation', { name: 'Hızlı Bilişim belge ve ayar menüsü' }).getByRole('button', { name: 'Toplu Fatura Aktarımı', exact: true }).click();
  await page.getByRole('button', { name: 'Gelen', exact: true }).click();

  const row = page.getByRole('row', { name: new RegExp(MISSING_NO) });
  await expect(row).toBeVisible();
  await expect(row.getByRole('checkbox')).toBeVisible();
  await row.getByRole('button', { name: /İçe aktar/ }).click();
  // Eşitleme yalnız seçili ETTN ile koşar; hazır hâle gelen belge eşleştirme penceresine yürür.
  const matchDialog = page.getByRole('dialog', { name: 'Fatura eşleştirme ve aktarım' });
  await expect(matchDialog).toBeVisible();
  await expect(matchDialog).toContainText('1 / 1 fatura aktarıma hazır');
  expect(syncUuids).toEqual([MISSING_UUID]);
  await matchDialog.getByRole('button', { name: 'Taslağı sakla ve kapat' }).click();
  void now;
});

test('cari kartında birden fazla yetkili eklenebilir', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByText('Cari', { exact: true }).click();
  await page.getByRole('button', { name: 'Yeni Cari Kart Ekle', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Yeni Cari Kart Oluştur' });
  await form.getByRole('button', { name: 'Bir yetkili daha ekle' }).click();
  await form.getByLabel(/Yetkili Kişinin Adı/).first().fill('Birinci Yetkili');
  await form.getByLabel(/Yetkili Kişinin Adı/).nth(1).fill('İkinci Yetkili');
  await expect(form.getByLabel(/Yetkili Kişinin Adı/)).toHaveCount(2);
});

test('stoktan satış: yetersiz stok uyarısı kabul edilince fatura yeniden gönderilir', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  let creates = 0;
  await page.route('**/api/invoices', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    creates++;
    const body = route.request().postDataJSON();
    if (!body?.acceptNegativeStock) {
      return route.fulfill({ status: 409, json: { success: false, code: 'INSUFFICIENT_STOCK',
        message: 'Yetersiz stok! Ürün: Stok Ürünü' } });
    }
    await route.fulfill({ json: { success: true, message: 'ok',
      invoice: { id: 'inv-neg', invoiceNo: 'SAT-2026-999', grandTotal: 120 } } });
  });
  page.on('dialog', async dialog => { await dialog.accept(); });
  await page.route('**/api/products*', route => {
    if (new URL(route.request().url()).pathname !== '/api/products') return route.continue();
    return route.fulfill({ json: { success: true, products: [{
      id: 'prod-neg', code: 'NEG-1', name: 'Stok Ürünü', barcode: '8690000000001', unit: 'Adet',
      purchasePrice: 80, salePrice: 100, vatRate: 20, criticalStock: 0, currentStock: 0,
      warehouseId: 'wh-1', warehouseName: 'Merkez Depo', active: true,
      createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
    }] } });
  });
  await page.route('**/api/customers', route => route.fulfill({ json: {
    success: true,
    customers: [{ id: 'cust-neg', code: '120.00001', title: 'Negatif Stok Alıcısı', type: 'CUSTOMER',
      taxNumber: '', phone: '05000000000', balance: 0, maturityDays: 30, currency: 'TRY', active: true }],
  } }));
  await page.goto('/');
  await page.locator('aside').getByText('Stok', { exact: true }).click();
  await expect(page.getByText('Stok Ürünü', { exact: true }).first()).toBeVisible();
  await page.locator('main').getByRole('button', { name: 'Satış', exact: true }).click();
  const modal = page.getByRole('dialog', { name: /Yeni Satış/ });
  await modal.getByRole('button', { name: /Cari Seç/ }).click();
  const picker = page.getByRole('dialog', { name: /Cari Hesap & Muhatap Seçimi/ });
  await picker.getByRole('row').filter({ hasText: 'Negatif Stok Alıcısı' }).getByRole('button', { name: 'Seç', exact: true }).click();
  await modal.getByRole('button', { name: /Faturayı Kaydet ve Muhasebeleştir/ }).click();
  await expect.poll(() => creates).toBeGreaterThanOrEqual(2);
});
