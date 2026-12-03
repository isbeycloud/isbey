import { test, expect } from './fixtures/adminSession';

test('giden fatura aktarımı onay ister, hatadan sonra tekrar denenir ve ERP durumunu günceller', async ({ page, adminSession }) => {
  const uuid = 'a1b2c3d4-1111-4222-8333-012345678901';
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/e-services/invoice-history?*', route => route.fulfill({ json: { success: true, documents: [
    { uuid, number: 'IMP2026000000001', date: '2026-01-15', receiver: 'Alıcı', status: 'Otomatik Onaylandı', transferable: true, erpState: 'MISSING' },
    { uuid: 'a1b2c3d4-1111-4222-8333-012345678902', number: 'IMP2026000000002', transferable: true, erpState: 'EXISTS' },
  ] } }));
  let imports = 0;
  await page.route('**/api/e-services/invoice-history/import', route => {
    expect(route.request().postDataJSON().uuid).toBe(uuid);
    imports++;
    return imports === 1 ? route.fulfill({ status: 409, json: { success: false, message: 'Cari kartı kontrol edin.' } }) : route.fulfill({ json: { success: true, outcome: 'IMPORTED' } });
  });
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Faturalar', exact: true }).click();
  await page.getByRole('button', { name: 'e-Fatura & e-Arşiv Portalı', exact: true }).click();
  await page.getByText('Entegratördeki Giden Faturalar · ERP’ye Aktar', { exact: true }).click();
  await page.getByRole('button', { name: 'Faturaları getir' }).click();
  const row = page.getByRole('row').filter({ hasText: 'IMP2026000000001' });
  await expect(page.getByRole('row').filter({ hasText: 'IMP2026000000002' })).toContainText('ERP’de Kayıtlı');
  await row.getByRole('button', { name: 'ERP’ye Aktar' }).click();
  expect(imports).toBe(0);
  await page.getByRole('button', { name: 'Aktarımı Onayla' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Cari kartı kontrol edin.' })).toBeVisible();
  await row.getByRole('button', { name: 'Tekrar Aktar' }).click();
  await page.getByRole('button', { name: 'Aktarımı Onayla' }).click();
  await expect(row).toContainText('ERP’de Kayıtlı');
  await expect(row.getByRole('button')).toHaveCount(0);
  expect(imports).toBe(2);
});

test('180 günü iki dilimde sorgular ve yalnız uygun faturaları toplu kuyruğa alır', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  const windows: { startDate: string; endDate: string }[] = [];
  const uuid = (index: number) => `a1b2c3d4-1111-4222-8333-01234567890${index}`;
  await page.route('**/api/e-services/invoice-history?*', route => {
    const query = new URL(route.request().url()).searchParams;
    const window = { startDate: query.get('startDate')!, endDate: query.get('endDate')! };
    windows.push(window);
    const index = windows.length;
    const row = { uuid: uuid(index), number: `TOPLU-${index}`, date: window.endDate, receiver: 'Test Alıcı', status: 'Onaylandı', transferable: true, erpState: 'MISSING' };
    return route.fulfill({ json: { success: true, documents: index === 1 ? [row, { ...row, uuid: uuid(3), number: 'MEVCUT', erpState: 'EXISTS' }] : [row] } });
  });
  let queued: { direction: string; items: { id: string; startDate: string; endDate: string }[] } | undefined;
  const date = new Date().toISOString();
  const job = { id: 'e2e-transfer', direction: 'outgoing', createdAt: date, updatedAt: date, total: 2, processed: 0, needsReview: 0, status: 'queued', results: [] };
  await page.route('**/api/transfer-jobs', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { jobs: [job], health: {} } });
    queued = route.request().postDataJSON();
    return route.fulfill({ status: 202, json: { success: true, job } });
  });
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Faturalar', exact: true }).click();
  await page.getByRole('button', { name: 'e-Fatura & e-Arşiv Portalı', exact: true }).click();
  await page.getByText('Entegratördeki Giden Faturalar · ERP’ye Aktar', { exact: true }).click();
  await page.getByRole('button', { name: 'Son 180 gün', exact: true }).click();
  await page.getByRole('button', { name: 'Faturaları getir' }).click();
  await expect(page.getByRole('row').filter({ hasText: 'MEVCUT' }).getByRole('checkbox')).toHaveCount(0);
  /**
   * ⚠️ 2026-12-03: TEST YARIŞI (ölçüldü). Sorgu 90 günlük pencerelere BÖLÜNÜR
   * ve her pencere ARDIŞIK çağrılır; test pencereler dolmadan sayıyordu
   * (1500 ms beklenince 2/2 geliyordu). Beklenti koşula bağlanır:
   * ikinci pencere gelene kadar bekle, sonra say.
   */
  await expect.poll(() => windows.length, { timeout: 10000 }).toBe(2);
  expect(Date.parse(windows[1].startDate) - Date.parse(windows[0].endDate)).toBe(86_400_000);
  await page.getByRole('button', { name: 'Bu sayfadaki uygun faturaları seç' }).click();
  await page.getByRole('button', { name: 'Seçilenleri aktar (2)' }).click();
  expect(queued).toBeUndefined();
  await page.getByRole('button', { name: 'Aktarımı Onayla' }).click();
  await expect(page.getByText('Sırada · 0/2 belge · 0 inceleme')).toBeVisible();
  expect(queued).toMatchObject({ direction: 'outgoing', items: [ { id: uuid(2), ...windows[1] }, { id: uuid(1), ...windows[0] } ] });
});
