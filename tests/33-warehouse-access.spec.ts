import { test, expect } from './fixtures/adminSession';

test('stok ekranından depo açar, ürün seçer ve kullanıcıya depo yetkisi verir', async ({ page, request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const newUser = await request.post('/api/users', { headers, data: {
    username: 'depo-e2e', fullName: 'Depo E2E', email: 'depo-e2e@example.test', password: 'WarehouseTest123!', role: 'DEPO',
  } });
  expect(newUser.ok()).toBeTruthy();
  const { user } = await newUser.json();
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Stok', exact: true }).click();
  await page.getByRole('button', { name: 'Depo Ekle', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'Depo Ekle' });
  await create.getByLabel('Depo adı').fill('E2E Şube Deposu');
  await create.getByLabel('Depo kodu').fill('DEPO-E2E');
  const saveWarehouse = page.waitForResponse(r => r.url().endsWith('/api/v1/warehouses') && r.request().method() === 'POST');
  await create.getByRole('button', { name: 'Depoyu Kaydet' }).click();
  const created = await saveWarehouse;
  expect(created.status()).toBe(201);
  const { warehouse } = await created.json();
  await expect(page.getByLabel('Stok deposu')).toHaveValue(warehouse.id);
  await page.getByRole('button', { name: 'Yeni Stok Kartı Ekle' }).click();
  await expect(page.getByLabel('Ana depo')).toHaveValue(warehouse.id);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Kullanıcı menüsü' }).click();
  await page.getByText('Kullanıcı Yönetimi', { exact: true }).click();
  await page.getByRole('row').filter({ hasText: 'depo-e2e' }).getByRole('button', { name: 'Hesabı Aç', exact: true }).click();
  await page.getByRole('button', { name: 'Firma Yetkilerini Aç', exact: true }).click();
  const editor = page.getByRole('region', { name: 'Firma üyelikleri' });
  await expect(editor.getByLabel('Depo Sorumlusu', { exact: true })).toBeChecked();
  await editor.getByLabel('Yalnızca seçili depolar').check();
  await editor.getByLabel('DEPO-E2E · E2E Şube Deposu').check();
  const saveMembership = page.waitForResponse(r => r.url().includes(`/users/${user.id}/memberships/`) && r.request().method() === 'PUT');
  await editor.getByRole('button', { name: 'Firma Üyeliğini Kaydet' }).click();
  expect((await saveMembership).status()).toBe(200);
  await expect(editor.getByLabel('DEPO-E2E · E2E Şube Deposu')).toBeChecked();

  const session = await request.post('/api/auth/login', { data: { username: 'depo-e2e', password: 'WarehouseTest123!' } });
  expect(session.ok()).toBeTruthy();
  const token = (await session.json()).token;
  const meta = await request.get('/api/products/meta/groups-warehouses', { headers: { Authorization: `Bearer ${token}` } });
  expect(meta.ok()).toBeTruthy();
  expect((await meta.json()).warehouses.map((w: { id: string }) => w.id)).toEqual([warehouse.id]);
});
