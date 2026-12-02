import { test, expect } from './fixtures/adminSession';

test('platform operator can approve a customer package request after checking bank payment', async ({ page, request, adminSession }) => {
  const name = 'Paket Onay Test Firması';
  const signup = await request.post('/api/auth/register', { data: {
    fullName: 'Paket Onay Test Kullanıcısı', email: `sales-${Date.now()}@example.test`,
    companyName: name, taxNumber: '6234567890', password: 'LocalTestPassword123!',
  } });
  expect(signup.status()).toBe(201);
  const customer = await signup.json();
  const headers = { Authorization: `Bearer ${customer.token}` };
  const catalog = await (await request.get('/api/v1/plans', { headers })).json();
  const plan = catalog.plans.find((p: { status: string; monthlyPrice: number }) => p.status === 'ACTIVE' && p.monthlyPrice > 0);
  expect(plan).toBeTruthy();
  const expiry = await request.put(`/api/companies/${customer.tenant.id}/erp-subscription`, {
    headers: { Authorization: `Bearer ${adminSession.token}` },
    data: { startDate: '2020-01-01', endDate: '2020-01-14' },
  });
  expect(expiry.ok()).toBeTruthy();
  const expired = await (await request.get('/api/auth/me', { headers })).json();
  expect(expired.trial.decisionRequired).toBe(true);
  const order = await request.post('/api/e-services/plan-requests', { headers, data: { planId: plan.id, period: 'MONTHLY' } });
  expect(order.status()).toBe(201);

  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Hizmetler ve Paketler', exact: true }).click();
  const entry = page.getByRole('listitem').filter({ hasText: name });
  await expect(entry).toContainText('İncelemede');
  await entry.getByRole('button', { name: 'Talebi incele' }).click();
  const editor = page.getByRole('dialog', { name: 'Müşteri Paket Yönetimi' });
  await expect(editor.getByText('Kaydetmeden önce ödemeyi banka kaydından doğrulayın.', { exact: false })).toBeVisible();
  await expect(editor.getByRole('radio', { name: 'Ücretli' })).toBeChecked();
  await editor.getByLabel('Başlangıç tarihi').fill(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format());
  await editor.getByLabel('Bitiş tarihi').fill('2099-12-31');
  await editor.getByLabel('Değişiklik gerekçesi').fill('İzole test için banka kontrolü kaydı');
  await editor.getByRole('button', { name: 'Talebi Onayla ve Paketi Etkinleştir' }).click();
  await expect(editor).toHaveCount(0);
  await expect(entry).toContainText('Tamamlandı');
  const me = await (await request.get('/api/auth/me', { headers })).json();
  expect(me.activeTenant.selectedServicePlanIds).toEqual([plan.id]);
  expect(me.activeTenant.commercialSubscription.amount).toBe(plan.monthlyPrice);
});
