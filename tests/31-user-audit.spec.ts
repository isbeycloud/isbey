import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures/adminSession';

test('kullanıcı izleme kuyruk kaydını doğru firma ve filtre ile gösterir', async ({ page, request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const { activeTenant } = await (await request.get('/api/auth/me', { headers })).json();
  const response = await request.post('/api/transfer-jobs', { headers, data: {
    requestId: randomUUID(), direction: 'incoming', tenantId: activeTenant.id,
    items: [{ id: 'not-a-real-document', revision: '0'.repeat(64) }],
  } });
  expect(response.status()).toBe(202);
  const { job } = await response.json();
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Kullanıcı İzleme', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Kullanıcı İzleme' })).toBeVisible();
  await page.getByLabel('Modül', { exact: true }).selectOption('TRANSFER_QUEUE');
  await page.getByLabel('İşlem', { exact: true }).selectOption('QUEUED');
  await page.getByRole('button', { name: 'Filtrele' }).click();
  await expect(page.getByRole('row').filter({ hasText: job.id })).toContainText('1 belge sıraya alındı.');
});
