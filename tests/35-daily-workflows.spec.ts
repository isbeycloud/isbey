import { readFile } from 'node:fs/promises';
import { utils as excel, write as writeWorkbook } from 'xlsx';
import { test, expect } from './fixtures/adminSession';
import { migrationFields } from '../src/types/programMigration';

test('cari kartından açılan işlem formlarında cari seçilidir', async ({ page, request, adminSession }) => {
  const response = await request.post('/api/customers', { headers: { Authorization: `Bearer ${adminSession.token}` },
    data: { title: `Cari İşlemler ${Date.now()}`, type: 'BOTH', currency: 'TRY', phone: '0000000000' } });
  expect(response.ok()).toBeTruthy();
  const { customer } = await response.json();
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Cari', exact: true }).click();
  await page.getByRole('button', { name: customer.title, exact: true }).click();
  const account = page.getByRole('dialog', { name: `Cari Kart · ${customer.title}` });
  await expect(account.getByText('Henüz hareket yok.')).toBeVisible();
  for (const [action, title] of [
    ['Satış Yap', /Yeni Satış & E-Fatura Oluştur/], ['Alış Gir', /Yeni Alış Faturası Girişi/],
    ['Teklif Hazırla', /Yeni Satış Teklifi/], ['Tahsilat Al', /Hızlı Cari Tahsilat/], ['Ödeme Yap', /Hızlı Cari Ödeme Yap/],
  ] as const) {
    await account.getByRole('button', { name: action, exact: true }).click();
    const form = page.getByRole('dialog', { name: title });
    await expect(form.getByText(customer.title, { exact: true })).toBeVisible();
    await form.getByRole('button', { name: 'Kapat', exact: true }).first().click();
    await expect(account).toBeVisible();
  }
});

test('Logo ve diğer program tabloları eşlenir, önizlenir ve ERP’ye alınır', async ({ page, request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const suffix = Date.now().toString().slice(-9);
  const customerCode = `LOGO-${suffix}`, productCode = `PROD-${suffix}`;
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await page.getByRole('button', { name: 'Programdan Geçiş', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Programdan Geçiş' });
  const sheet = panel.getByRole('textbox', { name: 'Tablo verisi' });
  await expect(panel.getByRole('combobox', { name: 'Kaynak program' })).toHaveValue('logo');
  await sheet.fill(`Cari Hesap Kodu;Cari Hesap Unvanı;Borç Bakiyesi;Vergi No\r\n${customerCode};"Logo; Örnek A.Ş.";1.250,75;\r\nHATALI;;25;1`);
  await panel.getByRole('button', { name: 'Sütunları Eşleştir' }).click();
  await panel.getByRole('button', { name: 'Aktarımı Önizle' }).click();
  const preview = panel.getByRole('region', { name: 'Aktarım önizlemesi' });
  await expect(preview.getByRole('row', { name: /Logo; Örnek/ })).toContainText('1.250,75');
  await expect(preview.getByRole('row', { name: /HATALI/ })).toContainText('Kontrol gerekli');
  const findCustomer = async () => (await (await request.get(`/api/customers?search=${customerCode}`, { headers })).json()).customers;
  expect(await findCustomer()).toHaveLength(0);
  await panel.getByRole('button', { name: '1 Kaydı Onayla ve Aktar' }).click();
  await expect(panel.getByText('1 kart ERP’ye aktarıldı.')).toBeVisible();
  const [customer] = await findCustomer();
  expect(customer).toMatchObject({ code: customerCode, title: 'Logo; Örnek A.Ş.', balance: 1250.75 });
  const statement = await (await request.get(`/api/customers/${customer.id}/statement`, { headers })).json();
  expect(statement.statement).toEqual([expect.objectContaining({ documentType: 'CARRY_FORWARD', debit: 1250.75, credit: 0 })]);
  await panel.getByRole('button', { name: 'Aktarımı Önizle' }).click();
  await expect(preview.getByRole('row', { name: /Logo; Örnek/ })).toContainText('Mükerrer');
  await expect(panel.getByRole('button', { name: '0 Kaydı Onayla ve Aktar' })).toBeDisabled();

  await panel.getByRole('combobox', { name: 'Kaynak program' }).selectOption('other');
  await panel.getByRole('combobox', { name: 'Aktarılacak kayıtlar' }).selectOption('products');
  await panel.getByLabel('CSV veya TSV dosyası').setInputFiles({ name: 'stok.csv', mimeType: 'text/csv',
    buffer: Buffer.from(`Kaynak No;Özel ad;Birim;Alış fiyatı;Satış fiyatı;KDV;Mevcut Stok\n${productCode};Geçiş ürünü;Kg;4,20;8,50;0;1,250`) });
  await expect(sheet).toHaveValue(/Geçiş ürünü/);
  await panel.getByRole('button', { name: 'Sütunları Eşleştir' }).click();
  await panel.getByRole('combobox', { name: 'Stok kodu *', exact: true }).selectOption('0');
  await panel.getByRole('combobox', { name: 'Ürün adı *', exact: true }).selectOption('1');
  const warehouse = panel.getByRole('combobox', { name: 'Hedef depo', exact: true });
  await expect(warehouse.locator('option').nth(1)).toBeAttached();
  await warehouse.selectOption({ index: 1 });
  await panel.getByRole('button', { name: 'Aktarımı Önizle' }).click();
  await expect(preview.getByRole('row', { name: /Geçiş ürünü/ })).toContainText('1,25 Kg');
  await panel.getByRole('button', { name: '1 Kaydı Onayla ve Aktar' }).click();
  await expect(panel.getByText('1 kart ERP’ye aktarıldı.')).toBeVisible();
  const { products } = await (await request.get(`/api/products?search=${productCode}`, { headers })).json();
  expect(products).toEqual([expect.objectContaining({ code: productCode, currentStock: 1.25, vatRate: 0, salePrice: 8.5, warehouseId: await warehouse.inputValue() })]);
});

test('cari ve ürün CSV şablonları indirilir ve sütunları otomatik eşleşir', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await page.getByRole('button', { name: 'Programdan Geçiş', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Programdan Geçiş' });
  for (const [kind, label, name, values] of [
    ['customers', 'Cari Hesap Şablonunu İndir (CSV)', 'cari-hesap-aktarim-sablonu.csv', ['000-CARI-Ş', 'Örnek Çözüm A.Ş.']],
    ['products', 'Ürün Şablonunu İndir (CSV)', 'urun-aktarim-sablonu.csv', ['000-URUN-Ş', 'Örnek Ürün', '00123456789', 'Kg', '11,50', '15,75', '20', '2,250']],
  ] as const) {
    await panel.getByRole('combobox', { name: 'Aktarılacak kayıtlar' }).selectOption(kind);
    const pending = page.waitForEvent('download');
    await panel.getByRole('link', { name: label }).click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe(name);
    const headers = Object.values(migrationFields[kind]).map(aliases => aliases[0]).join(';');
    const template = await readFile(await download.path(), 'utf8');
    expect(template).toBe(`\uFEFF${headers}\r\n`);
    const row = values.join(';');
    await panel.getByLabel('CSV veya TSV dosyası').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(`${template}${row}\r\n`) });
    await panel.getByRole('button', { name: 'Sütunları Eşleştir' }).click();
    if (kind === 'products') await panel.getByRole('combobox', { name: 'Hedef depo' }).selectOption({ index: 1 });
    await panel.getByRole('button', { name: 'Aktarımı Önizle' }).click();
    const preview = panel.getByRole('region', { name: 'Aktarım önizlemesi' });
    await expect(preview.getByText(values[0], { exact: true })).toBeVisible();
    await expect(preview.getByRole('button', { name: '1 Kaydı Onayla ve Aktar' })).toBeEnabled();
  }
});

test('cari fiş taslağı geri yüklenir ve virman iki cari ekstresine işlenir', async ({ page, request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const created = async (label: string) => {
    const response = await request.post('/api/customers', { headers, data: { title: `${label} ${Date.now()}`, type: 'BOTH', phone: '0000000000' } });
    expect(response.ok()).toBeTruthy();
    return (await response.json()).customer;
  };
  const source = await created('Fiş Kaynak');
  const target = await created('Fiş Karşı Hesap');
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  const openVoucher = async () => {
    const link = page.getByRole('button', { name: source.title, exact: true });
    if (!await link.isVisible()) await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Cari', exact: true }).click();
    await link.click();
    await page.getByRole('dialog', { name: `Cari Kart · ${source.title}` }).getByRole('button', { name: 'Cari Fişi' }).click();
  };
  await openVoucher();
  const voucher = page.getByRole('dialog', { name: 'Cari Fişi', exact: true });
  await expect(voucher.getByLabel('Fiş Türü').locator('option')).toHaveText(['Açılış Fişi', 'Devir Fişi', 'Cari Virman', 'Borç Fişi', 'Alacak Fişi']);
  await voucher.getByLabel('Fiş Türü').selectOption('TRANSFER');
  await voucher.getByLabel('Bu Caride İşlenecek Yön').selectOption('CREDIT');
  await voucher.getByRole('searchbox', { name: 'Karşı Cari Hesap Ara' }).fill(target.title);
  const counterpartField = voucher.getByRole('combobox', { name: 'Karşı Cari Hesap', exact: true });
  await counterpartField.selectOption(target.id);
  await voucher.getByLabel('Tutar (₺)').fill('42,75');
  await voucher.getByLabel('Açıklama').fill('Cari virman test kaydı');
  await expect(voucher.getByText(`${source.title} carisine alacak, ${target.title} carisine borç işlenecek.`)).toBeVisible();
  await page.reload();
  await openVoucher();
  await expect(voucher.getByText('Cari fiş taslağı geri yüklendi.')).toBeVisible();
  await expect(counterpartField).toHaveValue(target.id);
  await expect(voucher.getByLabel('Tutar (₺)')).toHaveValue('42,75');
  const posted = page.waitForResponse(response => response.url().endsWith('/api/customers/vouchers') && response.request().method() === 'POST');
  await voucher.getByRole('button', { name: 'Fişi Kaydet' }).click();
  const response = await posted;
  expect(response.status()).toBe(201);
  const { transaction } = await response.json();
  await expect(voucher).toHaveCount(0);
  const account = page.getByRole('dialog', { name: `Cari Kart · ${source.title}` });
  await expect(account.getByRole('row', { name: /Cari virman test kaydı/ })).toContainText('42,75');
  await account.getByRole('button', { name: 'Ekstre', exact: true }).click();
  const statement = page.getByRole('dialog', { name: /Cari Hesap Ekstresi/ });
  await expect(statement.getByRole('cell', { name: 'Cari Virman', exact: true })).toBeVisible();
  const counterpart = await request.get(`/api/customers/${target.id}/statement`, { headers });
  expect((await counterpart.json()).statement).toEqual([expect.objectContaining({ documentNo: transaction.documentNo, debit: 42.75, credit: 0 })]);
});

test('ana sayfadaki vade kartı filtreli listeyi ve tam belgeyi açar', async ({ page, adminSession }) => {
  const dueRow = { id: 'focused-invoice', documentNo: 'VADE-001', kind: 'invoice', direction: 'collection', state: 'overdue', dueDate: '2026-11-15', amount: 540, currency: 'TRY', customerTitle: 'Vade carisi' };
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/due-alerts?*', route => {
    const query = new URL(route.request().url()).searchParams;
    const filtered = query.get('state') === 'overdue' && query.get('direction') === 'collection' && query.get('kind') === 'invoice';
    return route.fulfill({ json: { success: true, total: 1, rows: filtered ? [dueRow] : [], counts: { overdue: 1, today: 0, upcoming: 0 }, groups: {
      overdueCollections: { count: 1, amounts: { TRY: 540 } }, upcomingPayments: { count: 0, amounts: {} }, upcomingInstruments: { count: 0, amounts: {} },
    } } });
  });
  await page.route('**/api/invoices/focused-invoice', route => route.fulfill({ json: { success: true, invoice: { invoiceNo: dueRow.documentNo,
    items: [{ productName: 'Belgedeki ürün', quantity: 1, unit: 'Adet', lineGrandTotal: 540 }] } } }));
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Ana Sayfa', exact: true }).click();
  await page.getByRole('button', { name: /Geciken alacaklar.*540,00 TRY/ }).click();
  await page.getByRole('button', { name: 'VADE-001' }).click();
  const document = page.getByRole('dialog', { name: 'Fatura · VADE-001' });
  await expect(document.getByText('Belgedeki ürün')).toBeVisible();
  await document.getByRole('button', { name: 'Vade listesine dön' }).click();
  await expect(page.getByRole('button', { name: 'VADE-001' })).toBeVisible();
});

test('alış faturası aktarım penceresi ERP gelen kutusu boşken entegratördeki faturayı gösterir', async ({ page, adminSession }) => {
  const uuid = 'aa58f0cc-4128-46d9-aa2d-e81bd9f38b7e';
  const number = 'TEST-GELEN-ALIS-01';
  let syncCalls = 0;
  let legacyCalls = 0;
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/efatura/incoming', route => {
    legacyCalls++;
    return route.fulfill({ json: { success: true, incomingInvoices: [] } });
  });
  await page.route('**/api/v1/e-documents/provider-list/incoming-invoice?*', route => {
    const date = new URL(route.request().url()).searchParams.get('endDate');
    return route.fulfill({ json: { success: true, environment: 'PRODUCTION', transferEnabled: true, documents: [
      { uuid, number, counterparty: 'Test tedarikçisi', date, status: 'RECEIVED', transfer: syncCalls
        ? { state: 'ready', incomingId: 'incoming-purchase' }
        : { state: 'missing', issue: 'Önce gelen faturaları eşitleyin.' } },
    ] } });
  });
  await page.route('**/api/v1/e-documents/incoming/sync', route => {
    syncCalls++;
    expect(route.request().postDataJSON()).toMatchObject({ preset: 'CUSTOM', startDate: expect.any(String), endDate: expect.any(String) });
    return route.fulfill({ json: { success: true, result: { foundCount: 1, newCount: 1 } } });
  });

  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Alışlar', exact: true }).click();
  await page.getByRole('button', { name: 'Gelen e-Faturalardan Aktar', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Gelen e-Faturaları İçe Aktar' });
  const invoice = dialog.getByRole('row').filter({ hasText: number });
  await expect(invoice).toContainText('Eşitleme gerekli');
  await expect(invoice.getByRole('button', { name: 'ERP’ye aktar', exact: true })).toHaveCount(0);
  expect(legacyCalls).toBe(0);
  expect(syncCalls).toBe(0);

  await dialog.getByRole('button', { name: 'Gelen faturaları eşitle', exact: true }).click();
  await expect(invoice).toContainText('Aktarıma hazır');
  await expect(invoice.getByRole('button', { name: 'ERP’ye aktar', exact: true })).toBeEnabled();
  expect(syncCalls).toBeGreaterThan(0);
});

test('gelen fatura listesindeki toplu aktarım yalnız doğrulanan seçimi kuyruğa alır', async ({ page, adminSession }) => {
  const uuid = 'aa58f0cc-4128-46d9-aa2d-e81bd9f38b7e';
  const reviewUuid = 'b7bc17e3-682e-4795-a96d-8b88340a8ced';
  const revision = '1'.repeat(64);
  let queued = false;
  const job = { id: 'job-1', status: 'queued', direction: 'incoming', createdAt: '2026-11-15', results: [], processed: 0, total: 1, needsReview: 0 };
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/v1/e-documents/provider-list/incoming-invoice?*', route => route.fulfill({ json: { success: true, environment: 'PRODUCTION', transferEnabled: true, documents: [
    { uuid, number: 'TEST-FATURA-01', counterparty: 'Tedarikçi', date: '2026-11-15', status: 'RECEIVED', transfer: { state: 'ready', incomingId: 'record-1' } },
    { uuid: reviewUuid, number: 'TEST-FATURA-02', counterparty: 'Tedarikçi', date: '2026-11-16', status: 'RECEIVED', transfer: { state: 'ready', incomingId: 'record-2' } },
  ] } }));
  await page.route('**/api/v1/e-documents/incoming/bulk-preview?*', route => {
    expect(new URL(route.request().url()).searchParams.get('ids')).toBe('record-1,record-2');
    return route.fulfill({ json: { success: true, data: [{ id: 'record-1', state: 'ready', revision }, { id: 'record-2', state: 'review', issue: 'Ürün eşleşmiyor.' }] } });
  });
  await page.route('**/api/transfer-jobs', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { success: true, jobs: [job], health: { workerError: false, delayed: false } } });
    expect(route.request().postDataJSON()).toMatchObject({ direction: 'incoming', tenantId: adminSession.activeTenant.id, items: [{ id: 'record-1', revision }] });
    expect(route.request().postDataJSON().items).toHaveLength(1);
    queued = true;
    return route.fulfill({ status: 202, json: { success: true, job } });
  });
  await page.goto('/');
  const sidebar = page.locator('aside');
  await sidebar.getByRole('button', { name: 'Hızlı Bilişim', exact: true }).click();
  await sidebar.getByRole('button', { name: 'Gelen e-Faturalar', exact: true }).click();
  await page.getByRole('button', { name: 'Sayfadaki uygun faturaları seç' }).click();
  await page.getByRole('button', { name: 'Seçilenleri ERP’ye aktar (2)', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'ERP aktarımını onayla' });
  await expect(confirmation.getByText('TEST-FATURA-01')).toBeVisible();
  await expect(confirmation.getByText('TEST-FATURA-02')).toHaveCount(0);
  expect(queued).toBe(false);
  await confirmation.getByRole('button', { name: 'Onayla ve aktar' }).click();
  await expect(page.getByRole('region', { name: 'İş kuyruğu' })).toBeVisible();
  expect(queued).toBe(true);
  await page.getByRole('combobox', { name: 'ERP aktarım durumu' }).selectOption('review');
  await expect(page.getByRole('row').filter({ hasText: 'TEST-FATURA-02' })).toContainText('Ürün eşleşmiyor.');
  await expect(page.getByRole('row').filter({ hasText: 'TEST-FATURA-01' })).toHaveCount(0);
});

test('havuzdan geçen firmanın yetkili kullanıcı adı ve şifre e-postası görünür', async ({ page, adminSession }) => {
  const customer = {
    id: 'fixture-havuz', externalId: 'TEST-1', companyName: 'Aktarım Test Firması', status: 'NEW',
    contactName: 'İrem Öztürk', email: 'yetkili@example.test', taxNumber: '1234567890',
  };
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route(/\/api\/admin\/hizli-bilisim\/customers(?:\?.*)?$/, route => {
    return route.fulfill({ json: { success: true, customers: [customer] } });
  });
  await page.route('**/api/v1/plans', route => route.fulfill({ json: { success: true, plans: [
    { id: 'fixture-paket', name: 'Aktarım Test Paketi', status: 'ACTIVE', monthlyPrice: 500, currency: 'TRY' },
  ] } }));
  await page.route('**/api/admin/hizli-bilisim/create-company', route => {
    expect(route.request().postDataJSON()).toMatchObject({
      customerId: customer.id, createAdminUser: true,
      customAdminFullName: 'Şule Yıldız', customAdminEmail: customer.email,
    });
    return route.fulfill({ json: {
      success: true, company: { name: customer.companyName, companyCode: 'TEST01', plan: 'Aktarım Test Paketi' },
      user: { username: 'sule.yildiz.2', fullName: 'Şule Yıldız', email: customer.email, role: 'COMPANY_ADMIN' },
      mailStatus: 'QUEUED', message: 'Firma oluşturuldu. Şifre oluşturma e-postası gönderim kuyruğunda.',
    } });
  });

  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true }).click();
  await page.getByRole('navigation', { name: 'Müşteri yönetimi bölümleri' }).getByRole('button', { name: /Müşteri Havuzu/ }).click();
  await page.getByRole('button', { name: 'Firma Oluştur', exact: true }).click();
  const form = page.getByRole('dialog', { name: /İŞBEY Firması Oluştur/ });
  const preview = form.getByRole('textbox', { name: 'Kullanıcı adı (otomatik)' });
  // 2026-12-24: önizleme yetkili adından değil e-posta yerel parçasından türetilir.
  await expect(preview).toHaveValue('yetkili');
  await expect(form.getByPlaceholder('yetkili@firma.com')).toHaveValue(customer.email);
  // Ad değişse bile e-posta öncelikli kalır.
  await form.getByPlaceholder('Ad Soyad').fill('Şule Yıldız');
  await expect(preview).toHaveValue('yetkili');
  // E-posta yerel parçası kullanılamıyorsa firma adına düşer.
  await form.getByPlaceholder('yetkili@firma.com').fill('...@firma.com');
  await expect(preview).toHaveValue('aktarim.test.firmasi');
  // Gönderim, gerçek yetkili e-postasıyla yapılır (sunucu tarafı e-posta önceliği).
  await form.getByPlaceholder('yetkili@firma.com').fill(customer.email);
  await expect(preview).toHaveValue('yetkili');
  await form.getByRole('checkbox', { name: /Aktarım Test Paketi/ }).check();
  await form.getByRole('button', { name: 'FİRMA + KULLANICI OLUŞTUR' }).click();
  const result = page.getByRole('dialog', { name: /İŞBEY Firması ve Kullanıcısı Başarıyla Kuruldu/ });
  await expect(result.getByText(/@sule.yildiz.2/)).toBeVisible();
  await expect(result.getByRole('status')).toHaveText('Şifre oluşturma e-postası gönderim kuyruğunda.');
});

for (const format of ['csv', 'xlsx'] as const) test(`fatura aktarım dosyası onayla fatura servisine yazılır (${format})`, async ({ page, request, adminSession }) => {
  const headers = { Authorization: 'Bearer ' + adminSession.token };
  const suffix = Date.now().toString().slice(-9);
  const documentNo = format === 'xlsx' ? '000' + suffix : 'CSV-' + suffix;
  const party = await request.post('/api/customers', { headers, data: {
    title: 'Fatura Aktarım Test Cari ' + suffix, type: 'BOTH', currency: 'TRY', phone: '0000000000',
  } });
  expect(party.ok()).toBeTruthy();
  const { customer } = await party.json();
  const products = await request.get('/api/products', { headers });
  expect(products.ok()).toBeTruthy();
  const { products: items } = await products.json();
  const product = items.find((item: { code?: string }) => item.code && /^[^;\r\n]+$/.test(item.code));
  expect(product).toBeTruthy();
  const options = await request.get('/api/transfer/invoices/options', { headers });
  expect(options.ok()).toBeTruthy();
  const { warehouses } = await options.json();
  expect(warehouses[0]?.id).toBeTruthy();

  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await page.getByRole('button', { name: 'Programdan Geçiş', exact: true }).click();
  const panel = page.getByTestId('invoice-migration-panel');
  await panel.getByLabel('Depo', { exact: false }).selectOption(warehouses[0].id);
  const header = ['Belge No', 'Tarih', 'Belge Türü', 'Cari Ünvan', 'Para Birimi', 'Ödeme durumu', 'Ürün Kodu', 'Miktar', 'Birim Fiyat', 'KDV'];
  const row = (number: string, currency: string, payment: string) =>
    [number, '2026-11-01', 'SATIŞ', customer.title, currency, payment, product.code, '2', '100', '20'];
  const rows = [header, row(documentNo, 'TL', 'Açık hesap'), row('DURUM-' + suffix, 'TL', ''), row('DOVIZ-' + suffix, '', 'AÇIK')];
  const file = panel.locator('input[type=file]');
  if (format === 'xlsx') {
    const workbook = excel.book_new();
    workbook.Workbook = { WBProps: { date1904: true } };
    excel.book_append_sheet(workbook, excel.aoa_to_sheet([['Bu sayfada fatura yok.']]), 'Açıklama');
    const invoices = excel.aoa_to_sheet(rows);
    invoices.A2 = { t: 'n', v: Number(documentNo), z: '000000000000' };
    invoices.B2 = { t: 'n', v: (Date.UTC(2026, 10, 1) - Date.UTC(1904, 0, 1)) / 86400000, z: 'dd/mm/yyyy' };
    invoices.I2 = { t: 'n', v: 100.125 };
    invoices.J2 = { t: 'n', v: 0.2, z: '0%' };
    const invalid = excel.aoa_to_sheet(rows);
    invalid.A2 = { t: 'n', f: 'A3' };
    excel.book_append_sheet(workbook, invalid, 'Formül hatası');
    excel.book_append_sheet(workbook, invoices, 'Faturalar');
    await file.setInputFiles({
      name: 'fatura-aktarim.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: writeWorkbook(workbook, { type: 'buffer', bookType: 'xlsx', compression: true }),
    });
    const worksheet = panel.getByRole('combobox', { name: 'Çalışma sayfası' });
    await expect(panel.getByRole('button', { name: 'Önizle', exact: true })).toHaveCount(0);
    await worksheet.selectOption({ label: 'Açıklama' });
    await expect(panel.getByRole('alert')).toContainText('Başlık satırı ve en az bir veri satırı');
    await worksheet.selectOption({ label: 'Formül hatası' });
    await expect(panel.getByRole('alert')).toContainText('Eşlenen sütunlarda Excel hücre hatası var.');
    await expect(panel.getByRole('button', { name: 'Önizle', exact: true })).toBeDisabled();
    await worksheet.selectOption({ label: 'Faturalar' });
  } else {
    await file.setInputFiles({ name: 'fatura-aktarim.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.map(data => data.join(';')).join('\n')) });
  }
  const preview = page.waitForResponse(response => response.url().endsWith('/api/transfer/invoices/preview'));
  await panel.getByRole('button', { name: 'Önizle', exact: true }).click();
  const previewResponse = await preview;
  expect(previewResponse.ok()).toBeTruthy();
  const previewResult = await previewResponse.json();
  await expect(panel.getByRole('row').filter({ hasText: 'DURUM-' + suffix })).toContainText('Ödeme durumu belirtilmemiş.');
  await expect(panel.getByRole('row').filter({ hasText: 'DOVIZ-' + suffix })).toContainText('Para birimi belirtilmemiş.');
  // The deliberately new title is only a candidate, so approve its exact ID through the UI.
  if (!previewResult.counts.ready) {
    const record = panel.getByRole('row').filter({ hasText: documentNo });
    await record.getByRole('combobox').selectOption(customer.id);
    await panel.getByRole('button', { name: 'Önizle', exact: true }).click();
  }
  const applied = page.waitForResponse(response => response.url().endsWith('/api/transfer/invoices/apply'));
  await panel.getByRole('button', { name: '1 Faturayı Onayla ve Aktar', exact: true }).click();
  const response = await applied;
  expect(response.ok(), await response.text()).toBeTruthy();
  await expect(panel.getByRole('status')).toContainText('1 fatura yazıldı');
  const { written, skipped } = await response.json();
  expect(written).toHaveLength(1);
  expect(skipped.error).toBe(2);
  const invoiceResponse = await request.get('/api/invoices/' + written[0].invoiceId, { headers });
  expect(invoiceResponse.ok()).toBeTruthy();
  expect((await invoiceResponse.json()).invoice).toMatchObject({
    customerId: customer.id, warehouseId: warehouses[0].id, date: '2026-11-01',
    grandTotal: format === 'xlsx' ? 240.31 : 240, importSourceDocumentNo: documentNo,
  });
});
