import { test, expect } from './fixtures/adminSession';

test('bildirim zili vade özetini ve filtreli çek/senet uyarılarını açar', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  const counts = { overdue: 1, today: 1, upcoming: 1 };
  await page.route('**/api/platform-notices', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), dueCounts: counts } });
  });
  await page.route('**/api/due-alerts?*', async route => {
    const params = new URL(route.request().url()).searchParams;
    const row = { id: 'snt-1', documentNo: 'SNT-001', kind: 'promissory', direction: 'payment', state: 'today', dueDate: '2026-11-15', amount: 540, currency: 'TRY', customerTitle: 'Örnek cari' };
    await route.fulfill({ json: {
      success: true, counts, total: 1,
      rows: params.has('summary') || (params.has('direction') && params.get('direction') !== 'payment') ? [] : [row],
    } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Bildirimler', exact: true }).click();
  await expect(page.getByText('1 gecikmiş · 1 bugün · 1 önümüzdeki 7 gün')).toBeVisible();
  await page.getByRole('button', { name: 'Vade uyarılarını aç' }).click();
  await expect(page.getByRole('row', { name: /SNT-001.*540,00 TRY/ })).toBeVisible();
  await page.getByLabel('İşlem', { exact: true }).selectOption('collection');
  await expect(page.getByText('Bu filtrelere uyan açık vade yok.')).toBeVisible();
  await page.getByLabel('İşlem', { exact: true }).selectOption('payment');
  await page.getByRole('button', { name: 'SNT-001' }).click();
  await expect(page.getByRole('heading', { name: 'Ödeme ve tahsilat uyarıları' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Yeni Çek / Senet Girişi', exact: true })).toBeVisible();
});
