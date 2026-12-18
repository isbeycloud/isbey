import { test, expect } from './fixtures/adminSession';

for (const choice of ['Onayla', 'İtiraz Et']) {
  test(`Mutabakat bağlantısı oturum açmadan tek yanıt alır — ${choice}`, async ({ page, request, adminSession, baseURL }) => {
    expect(new URL(baseURL!).hostname).toBe('127.0.0.1');
    const headers = { Authorization: `Bearer ${adminSession.token}` };
    const suffix = Date.now();
    const title = `Mutabakat test ${suffix}`;
    const email = `mutabakat-${suffix}@example.test`;
    const customer = await request.post('/api/customers', { headers, data: { title, type: 'BOTH', phone: '0000000000', email, currency: 'TRY' } });
    expect(customer.ok()).toBeTruthy();
    const created = await request.post('/api/v1/reconciliation', { headers, data: {
      customerId: (await customer.json()).customer.id, from: '2026-11-01', to: '2026-11-30', message: 'Kasım mutabakatı',
    } });
    expect(created.status()).toBe(201);
    const { statement } = await created.json();
    const path = '/mutabakat/' + statement.publicToken;
    await page.goto(path);
    await expect(page.getByRole('alert')).toContainText('bulunamadı');
    const sent = await request.post(`/api/v1/reconciliation/${statement.id}/send`, { headers, data: {} });
    expect(sent.status()).toBe(200);
    expect((await sent.json()).statement.emailStatus).toBe('SENT');
    if (choice === 'İtiraz Et') await page.setViewportSize({ width: 390, height: 790 });
    await page.reload();
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    await page.getByLabel('Yanıtlayan adı').fill('Test Yetkilisi');
    await page.getByLabel('Yanıt notu').fill('Kontrol edildi');
    await page.getByRole('button', { name: choice, exact: true }).click();
    const expected = choice === 'Onayla' ? 'Onaylandı' : 'İtiraz edildi';
    await expect(page.getByText(expected, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText(expected, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: choice, exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('isbey_token'))).toBeNull();
  });
}

test('Mutabakat listesi kuyruktaki, gönderilen ve gönderilemeyen e-postaları ayırır', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/v1/reconciliation', route => route.fulfill({ json: {
    success: true,
    statements: ['QUEUED', 'SENT', 'FAILED'].map((emailStatus, i) => ({
      id: String(i), customerTitle: 'Test ' + i, from: '2026-11-01', to: '2026-11-30',
      status: 'SENT', emailStatus, emailTo: 'local@example.test', movementCount: 0, balances: [],
    })),
  } }));
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Nakit / POS', exact: true }).click();
  await page.getByRole('button', { name: 'Mutabakat Beyanları', exact: true }).click();
  const panel = page.getByTestId('reconciliation-panel');
  for (const [i, label] of ['kuyrukta', 'gönderildi', 'gönderilemedi'].entries()) {
    await expect(panel.getByRole('row').filter({ hasText: 'Test ' + i })).toContainText('E-posta: ' + label);
  }
});
