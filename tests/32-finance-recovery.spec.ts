import { test, expect } from './fixtures/adminSession';

test('nakit yönetimi tahsilatı ve ödemeyi ayırır, portföydeki çek ve senetleri gösterir', async ({ page, request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const title = `Nakit akışı test carisi ${Date.now()}`;
  const created = await request.post('/api/customers', { headers, data: { title, type: 'BOTH', phone: '0000000000', currency: 'TRY' } });
  expect(created.ok()).toBeTruthy();
  const customerId = (await created.json()).customer.id;
  const note = await request.post('/api/checks', { headers, data: { type: 'INCOMING_PROMISSORY', drawer: title, amount: 105,
    maturityDate: '2027-01-31', customerId } });
  expect(note.ok()).toBeTruthy();

  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Nakit / POS', exact: true }).click();
  const menu = page.getByRole('navigation', { name: 'Nakit yönetimi bölümleri' });
  await menu.getByRole('button', { name: 'Tahsilatlar', exact: true }).click();
  await page.getByRole('button', { name: 'Yeni Tahsilat', exact: true }).click();
  const record = async (mode: 'Tahsilat' | 'Ödeme', amount: string) => {
    const dialog = page.getByRole('dialog', { name: new RegExp(`Hızlı.*${mode}`) });
    await dialog.getByRole('button', { name: 'Cari Seç', exact: true }).click();
    await page.getByRole('dialog', { name: /Cari Hesap & Muhatap Seçimi/ })
      .getByRole('row').filter({ hasText: title }).getByRole('button', { name: 'Seç', exact: true }).click();
    await dialog.getByPlaceholder('0.00').fill(amount);
    await dialog.getByRole('button', { name: mode === 'Tahsilat' ? 'Tahsilatı Kaydet' : 'Ödemeyi Kaydet', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  await record('Tahsilat', '42');
  await expect(page.getByRole('row').filter({ hasText: title })).toContainText('+42,00');
  await menu.getByRole('button', { name: 'Ödemeler', exact: true }).click();
  await page.getByRole('navigation', { name: 'İşlem kanalları' }).getByRole('button', { name: 'Banka', exact: true }).click();
  await page.getByRole('button', { name: 'Yeni Ödeme', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('combobox', { name: 'Banka Hesabı', exact: true })).toBeVisible();
  await record('Ödeme', '13');
  await expect(page.getByRole('row').filter({ hasText: title })).toContainText('-13,00');
  await page.getByRole('navigation', { name: 'İşlem kanalları' }).getByRole('button', { name: 'Nakit', exact: true }).click();
  await page.getByRole('textbox').filter({ visible: true }).first().waitFor();
  await expect(page.getByRole('row').filter({ hasText: title })).toHaveCount(0);

  await menu.getByRole('button', { name: 'Çek Portföyü', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'ÇEK-2026-001' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: title })).toHaveCount(0);
  await menu.getByRole('button', { name: 'Senet Portföyü', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Portföy durumu' })).toHaveValue('IN_PORTFOLIO');
  await expect(page.getByRole('row').filter({ hasText: title })).toContainText('Alınan Senet');
  await expect(page.getByRole('row').filter({ hasText: 'ÇEK-2026-001' })).toHaveCount(0);
});

test('KDV ile onay eşiğini aşan gider, onay olmadan kasa hareketi oluşturmaz', async ({ request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const { categories } = await (await request.get('/api/expenses/categories', { headers })).json();
  const transactions = async () => {
    const response = await request.get('/api/cash/transactions', { headers });
    expect(response.ok()).toBeTruthy();
    const ledger = await response.json();
    expect(Array.isArray(ledger.transactions)).toBeTruthy();
    return ledger.transactions;
  };
  const before = await transactions();
  const result = await request.post('/api/expenses', { headers, data: {
    expenseCategoryId: categories[0].id, title: 'Onay bekleyen gider', paymentMethod: 'CASH',
    amount: 900, vatRate: 20,
  } });
  expect(result.status()).toBe(409);
  expect((await result.json()).code).toBe('APPROVAL_REQUIRED');
  expect(await transactions()).toEqual(before);
});

test('çalışan ve proje aynı masraf fişine bağlanır ve bağlantı ödeme hareketi tekrarlanmadan düzenlenir', async ({ page, request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const assignments = await (await request.get('/api/expenses/assignments', { headers })).json();
  const employee = assignments.employees[0];
  expect(employee?.id).toBeTruthy();
  const projectName = `Saha projesi ${Date.now()}`;
  const expenseName = `${projectName} yol masrafı`;
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Nakit / POS', exact: true }).click();
  const menu = page.getByRole('navigation', { name: 'Nakit yönetimi bölümleri' });
  await menu.getByRole('button', { name: 'Proje Masrafları', exact: true }).click();
  await page.getByRole('button', { name: 'Yeni Proje', exact: true }).click();
  const project = page.getByRole('dialog', { name: 'Yeni Proje' });
  await project.getByLabel('Proje adı').fill(projectName);
  await project.getByRole('button', { name: 'Projeyi Kaydet' }).click();
  await expect(project).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Projeye göre', exact: true }).selectOption({ label: projectName });
  await page.getByRole('button', { name: 'Yeni Masraf Fişi Ekle' }).click();
  const form = page.getByRole('dialog', { name: 'Yeni Masraf & Gider Fişi Kaydet' });
  await form.getByLabel('Gider / Masraf Başlığı').fill(expenseName);
  await form.getByLabel('Tutar (KDV Hariç)', { exact: true }).fill('100');
  await form.getByRole('combobox', { name: 'Çalışan', exact: true }).selectOption(employee.id);
  await expect(form.getByRole('combobox', { name: 'Proje', exact: true }).locator('option:checked')).toHaveText(projectName);
  await form.getByRole('button', { name: 'Gideri Kaydet & Kasadan/Bankadan Düş' }).click();
  await expect(form).toHaveCount(0);
  const row = page.getByRole('row').filter({ hasText: expenseName });
  await expect(row).toContainText(employee.name);
  await expect(row).toContainText('120,00');
  await page.screenshot({ path: '.verify-tmp/cash-operations-expenses.png' });
  const documentNo = await row.getByRole('cell').first().innerText();
  await menu.getByRole('button', { name: 'Çalışan Masrafları', exact: true }).click();
  await page.getByRole('combobox', { name: 'Çalışana göre', exact: true }).selectOption(employee.id);
  await expect(row).toContainText(projectName);
  await row.getByRole('button', { name: 'Çalışan ve projeyi düzenle' }).click();
  const edit = page.getByRole('dialog', { name: 'Çalışan ve Projeyi Düzenle' });
  await edit.getByRole('combobox', { name: 'Proje', exact: true }).selectOption('');
  await edit.getByRole('button', { name: 'Bağlantıları Kaydet' }).click();
  await expect(edit).toHaveCount(0);
  await expect(row.getByRole('cell', { name: '—', exact: true })).toBeVisible();
  const ledger = await (await request.get('/api/cash/transactions', { headers })).json();
  expect(ledger.transactions.filter(movement => movement.documentNo === documentNo)).toHaveLength(1);
  await menu.getByRole('button', { name: 'Proje Masrafları', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Projeye göre', exact: true }).locator('option').filter({ hasText: projectName })).toBeAttached();
  await expect(row).toHaveCount(0);
});

test('kasa sayfalaması, filtreler ve toplamlar sunucudan gelir', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/cash/transactions?*', async route => {
    const params = new URL(route.request().url()).searchParams;
    const current = Number(params.get('page'));
    expect(params.get('limit')).toBe('25');
    const filtered = Boolean(params.get('search'));
    const code = filtered ? 'ARA-001' : `SAYFA-${current}`;
    await route.fulfill({ json: { success: true, transactions: [{ id: code, documentNo: code, date: '2026-11-16',
      customerTitle: 'Test cari', amount: 50, direction: 'IN' }],
      pagination: { page: current, limit: 25, total: filtered ? 1 : 57, totalPages: filtered ? 1 : 3 }, totals: { amount: filtered ? 50 : 2850 },
    } });
  });
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Nakit / POS', exact: true }).click();
  await page.getByRole('button', { name: 'Kasa Hareketleri', exact: true }).click();
  await expect(page.getByText('SAYFA-1', { exact: true })).toBeVisible();
  await expect(page.getByText('2.850,00 ₺', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sonraki', exact: true }).click();
  await expect(page.getByText('SAYFA-2', { exact: true })).toBeVisible();
  await page.getByPlaceholder('Belge no, açıklama veya cari adı ile filtrele...').fill('ara');
  await expect(page.getByText('ARA-001', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sonraki', exact: true })).toBeDisabled();
});

test('nakit yönetimi hesapları gruplar, döviz bakiyesini korur ve seçilen hesabın hareketlerini açar', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  const name = `Euro işletme hesabı ${Date.now()}`;
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Nakit / POS', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Nakit Yönetimi' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Kasa Hesapları' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'POS Hesapları' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Şirket Kredi Kartları' })).toBeVisible();
  await page.getByRole('button', { name: 'Yeni Hesap Ekle', exact: true }).click();
  await page.getByRole('button', { name: 'Banka Hesabı', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Yeni Banka Hesabı' });
  await dialog.getByLabel('Hesap adı', { exact: true }).fill(name);
  await dialog.getByLabel('Banka adı', { exact: true }).fill('Yerel test bankası');
  await dialog.getByLabel('Para birimi').selectOption('EUR');
  await dialog.getByLabel('Açılış bakiyesi').fill('32.25');
  await dialog.getByRole('button', { name: 'Hesabı Kaydet' }).click();
  await expect(dialog).toHaveCount(0);
  const banks = page.getByRole('region', { name: 'Banka Hesapları', exact: true });
  const row = banks.getByRole('button', { name: new RegExp(name) });
  await expect(row).toContainText('32,25 EUR');
  await page.screenshot({ path: '.verify-tmp/cash-management-overview.png' });
  const ledger = page.waitForRequest(request => request.url().includes('/api/banks/transactions?') &&
    Boolean(new URL(request.url()).searchParams.get('bankAccountId')?.match(/^bank-/)));
  await row.click();
  const requested = new URL((await ledger).url());
  await expect(page.getByRole('combobox', { name: 'Hesap', exact: true })).toHaveValue(requested.searchParams.get('bankAccountId')!);
  await expect(page.getByText('Bakiye 32,25 EUR', { exact: true })).toBeVisible();
  await expect(page.getByText('Hızlı tahsilat, ödeme ve virman TL hesaplarıyla yapılır.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Gelen Havale / Tahsilat', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Hesaplara dön' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(row).toBeVisible();
  expect(await page.locator('.cash-management').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.getByRole('button', { name: 'Yeni Hesap Ekle', exact: true }).click();
  await page.getByRole('button', { name: 'Kasa Hesabı', exact: true }).click();
  const cashDialog = page.getByRole('dialog', { name: 'Yeni Kasa Hesabı' });
  const cashName = `Dolar kasası ${Date.now()}`;
  await cashDialog.getByLabel('Kasa adı').fill(cashName);
  await cashDialog.getByLabel('Para birimi').selectOption('USD');
  await cashDialog.getByLabel('Açılış bakiyesi').fill('15.50');
  await cashDialog.getByRole('button', { name: 'Hesabı Kaydet' }).click();
  await expect(page.getByRole('region', { name: 'Kasa Hesapları' }).getByRole('button', { name: new RegExp(cashName) })).toContainText('15,50 USD');
});

test('yanıt kaybından sonra kullanıcı mevcut tahsilatı sorgular ve tekrar yazılmaz', async ({ page, request, adminSession }) => {
  const name = 'Bağlantı Test Cari';
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const created = await request.post('/api/customers', { headers, data: { title: name, type: 'CUSTOMER', phone: '0000000000', currency: 'TRY' } });
  expect(created.ok()).toBeTruthy();
  const customers = await created.json();
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  let key = '';
  let writes = 0;
  let lookups = 0;
  await page.route('**/api/cash/transaction', async route => {
    writes++;
    key = route.request().headers()['idempotency-key'];
    expect(key).toMatch(/^[a-f0-9-]{36}$/);
    const committed = await route.fetch();
    expect(committed.ok()).toBeTruthy();
    await route.abort('connectionreset');
  });
  await page.route('**/api/financial-operation-status/*', async route => {
    lookups++;
    expect(route.request().url()).toContain(key);
    if (lookups === 1) return route.fulfill({ status: 503, json: { success: false, message: 'Test kesintisi' } });
    await route.continue();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Hızlı İşlem', exact: true }).waitFor();
  await page.keyboard.press('F8');
  const form = page.getByRole('dialog', { name: /Hızlı.*Tahsilat/ });
  await form.getByRole('button', { name: 'Cari Seç', exact: true }).click();
  const picker = page.getByRole('dialog', { name: /Cari Hesap & Muhatap Seçimi/ });
  await picker.getByRole('row').filter({ hasText: name }).getByRole('button', { name: 'Seç', exact: true }).click();
  await form.getByPlaceholder('0.00').fill('70');
  await form.getByRole('button', { name: 'Tahsilatı Kaydet', exact: true }).click();
  await form.getByRole('button', { name: 'Kayıt durumunu kontrol et' }).click();
  await expect(form).toHaveCount(0);
  const status = await (await request.get(`/api/financial-operation-status/${key}`, { headers })).json();
  expect(status.resource.customerId).toBe(customers.customer.id);
  expect(writes).toBe(1);
  expect(lookups).toBe(2);
});
