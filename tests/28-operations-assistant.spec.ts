import { test, expect } from './fixtures/adminSession';

test('asistan önizleme yapar ve toplu aktarım için açık onay alır', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  let writes = 0;
  let previewPath = '';
  const revision = 'a'.repeat(64);
  await page.route('**/api/v1/e-documents/incoming/bulk-preview?*', async route => {
    previewPath = route.request().url();
    await route.fulfill({ json: { success: true, total: 2, pageSize: 20, data: [
      { id: 'one', number: 'F-001', date: '2026-01-10', supplier: 'Örnek', currency: 'USD', declared: 120,
        exchangeRate: 40, declaredTry: 4800, newSupplier: 'Örnek', newProducts: [{ code: 'UBL-TEST', name: 'Örnek ürün' }],
        computed: 4799.99, state: writes ? 'done' : 'ready', issue: 'Yuvarlama farkı', suggestion: '0,10 TL sınırında', revision },
      { id: 'two', number: 'F-002', date: '2026-01-11', supplier: 'Örnek', currency: 'TRY', declared: 50,
        computed: null, state: 'review', issue: 'Ürün eşleşmesi kontrolü', suggestion: 'Stok kartını doğrulayın.', revision: null },
    ] } });
  });
  const job = {
    id: 'job-1', direction: 'incoming', actorName: 'Yönetici', actorId: 'admin', status: 'queued',
    createdAt: '2026-11-15T10:00:00Z', updatedAt: '2026-11-15T10:00:00Z', total: 1, processed: 0, needsReview: 0, results: [],
  };
  await page.route('**/api/transfer-jobs', async route => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toMatchObject({ direction: 'incoming', items: [{ id: 'one', revision }] });
      writes++;
      return route.fulfill({ status: 202, json: { success: true, job } });
    }
    await route.fulfill({ json: { success: true, jobs: [{ ...job, status: 'completed', processed: 1, results: [
      { id: 'one', outcome: 'imported', message: 'Alış faturası kaydedildi.', invoiceNo: 'ALS-01' },
    ] }], health: { delayed: false, workerError: false } } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'İŞBEY İşlem Asistanı' }).click();
  const panel = page.getByRole('dialog', { name: 'İŞBEY İşlem Asistanı' });
  await panel.getByRole('button', { name: 'Toplu fatura aktarımı' }).click();
  await panel.getByLabel('Dönem', { exact: true }).selectOption('week');
  await panel.getByLabel('Dönem tarihi').fill('2026-01-10');
  await panel.getByLabel('Cari adı veya VKN/TCKN').fill('Örnek');
  await panel.getByRole('button', { name: 'Önizle', exact: true }).click();
  await expect(panel.getByText('Ürün eşleşmesi kontrolü', { exact: false })).toBeVisible();
  await expect(panel.getByText('XML kuru 40', { exact: false })).toBeVisible();
  await expect(panel.getByText('Yeni stok · Örnek ürün (UBL-TEST)')).toBeVisible();
  const params = new URL(previewPath).searchParams;
  expect(params.get('startDate')).toEqual('2026-01-05');
  expect(params.get('endDate')).toEqual('2026-01-11');
  expect(params.get('supplier')).toEqual('Örnek');
  await panel.getByRole('checkbox', { name: 'Bu sayfadaki hazır belgeleri seç' }).check();
  await panel.getByRole('button', { name: 'Seçilenleri işle (1)' }).click();
  await expect(panel.getByText('Kasa ödemesi oluşturulmayacak.', { exact: false })).toBeVisible();
  expect(writes).toBe(0);
  await panel.getByRole('button', { name: 'Onayla ve aktar' }).click();
  await expect(panel.getByText('ALS-01 · Alış faturası kaydedildi.')).toBeVisible();
  expect(writes).toBe(1);
});

test('işlem asistanı soruyu ve takip sorusunu sohbet bağlamıyla iletir', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/v1/ai/operations-chat', async route => {
    const { messages } = route.request().postDataJSON();
    expect(messages.map((message: { role: string }) => message.role)).toEqual(messages.length === 1 ? ['user'] : ['user', 'assistant', 'user']);
    await route.fulfill({ json: {
      success: true, answer: messages.length === 1 ? 'Gelen fatura önizlemesini açın.' : 'XML kurunu doğrulayın.',
      sources: [{ label: 'GİB e-Fatura', url: 'https://ebelge.gib.gov.tr/efaturamevzuat.html' }],
    } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'İŞBEY İşlem Asistanı' }).click();
  await page.getByRole('button', { name: 'Yapay zekâ sohbeti' }).click();
  const question = page.getByLabel('Sorunuz');
  await question.fill('Fatura nasıl aktarılır?');
  await page.getByRole('button', { name: 'Sor', exact: true }).click();
  await expect(page.getByText('Gelen fatura önizlemesini açın.')).toBeVisible();
  await question.fill('Dövizliyse?');
  await page.getByRole('button', { name: 'Sor', exact: true }).click();
  await expect(page.getByText('XML kurunu doğrulayın.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'GİB e-Fatura' })).toBeVisible();
});
