import { test, expect } from '@playwright/test';

test('dövizli gelen faturayı iki kasaya bölerek içe alır', async ({ page, request }) => {
  const login = await request.post('/api/auth/login', { data: { username: 'admin', password: 'admin123' } });
  expect(login.ok()).toBeTruthy();
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), (await login.json()).token);
  const root = '**/api/v1/e-documents/incoming';
  const supplier = { title: 'Test Tedarikçi', taxNumber: '1234567890' };
  const record = { id: 'split-incoming', uuid: 'test-ettn', invoiceNo: 'TEST20260000001', issueDate: '2026-11-10', supplierTitle: supplier.title, supplierTaxNumber: supplier.taxNumber, currency: 'USD', payableAmount: 120, status: 'RECEIVED', items: [] };
  await page.route(`${root}/list?*`, route => route.fulfill({ json: { success: true, data: [record] } }));
  await page.route(`${root}/${record.id}/plan`, route => route.fulfill({ json: { success: true, plan: {
    document: { documentNo: record.invoiceNo, uuid: record.uuid, issueDate: record.issueDate, supplier, currency: 'USD', warnings: [] },
    party: { exact: true, customer: { id: 'test-supplier', title: supplier.title } }, lines: [], totals: { computedGrandTotal: 120, computedPayableTotal: 120 },
    currencyConversion: { isForeign: true, documentCurrency: 'USD', documentPayable: 120 },
  } } }));
  await page.route(`${root}/${record.id}/exchange-rate?*`, route => route.fulfill({ json: { success: true, rate: 40, currency: 'USD', payableInTry: 4800, source: 'TCMB' } }));
  await page.route(`${root}/${record.id}/reviewed`, route => route.fulfill({ json: { success: true, invoice: record } }));
  await page.route('**/api/cash', route => route.fulfill({ json: { success: true, cashRegisters: [
    { id: 'test-usd', name: 'Dolar kasası', currency: 'USD', active: true }, { id: 'test-try', name: 'TL kasası', currency: 'TRY', active: true },
    { id: 'test-eur', name: 'Euro kasası', currency: 'EUR', active: true },
  ] } }));
  let submitted: unknown;
  await page.route(`${root}/${record.id}/convert`, route => {
    submitted = route.request().postDataJSON().splitCashPayments;
    return route.fulfill({ json: { success: true, invoice: { invoiceNo: 'ALS-TEST' } } });
  });
  await page.goto('/');
  await page.getByText('Gelen e-Belgeler', { exact: true }).click();
  await page.getByRole('button', { name: 'İçeri Al', exact: true }).click();
  await page.getByLabel('İki kasadan ödeme kaydet').check();
  await expect(page.getByRole('option', { name: /Euro kasası/ })).toHaveCount(0);
  await page.getByRole('combobox', { name: '1. kasa', exact: true }).selectOption('test-usd');
  await page.getByLabel('1. ödeme tutarı').fill('50');
  await page.getByRole('combobox', { name: '2. kasa', exact: true }).selectOption('test-try');
  await page.getByLabel('2. ödeme tutarı').fill('3000');
  const confirm = page.getByRole('button', { name: 'ALIŞ FATURASI OLARAK İÇERİ AL' });
  await expect(confirm).toBeDisabled();
  await page.getByLabel('2. ödeme tutarı').fill('1800');
  await confirm.click();
  await expect(page.getByText(/iki kasa ödemesi işlendi/)).toBeVisible();
  expect(submitted).toEqual([{ cashRegisterId: 'test-usd', amount: 50 }, { cashRegisterId: 'test-try', amount: 1800 }]);
});

/**
 * GELEN e-BELGELER EKRANI — E2E
 * ═══════════════════════════════════════════════════════════════════════════
 * 2026-09-28 eklendi.
 *
 * Bu spec'in ASIL amacı "ekran açılıyor mu" değil, İKİ DÜRÜSTLÜK KURALINI
 * tarayıcıda kanıtlamaktır:
 *   1. Entegratör yapılandırılmamışken "Entegratörden Çek" UYDURMA BAŞARI
 *      göstermemelidir (proje kuralı: "API hatasında asla sahte/simüle başarılı
 *      response üretilmez").
 *   2. Ekran, çekmenin stok/cariyi DEĞİŞTİRMEDİĞİNİ kullanıcıya açıkça
 *      yazmalıdır — aksi hâlde "senkron ettim, işlendi" yanılgısı doğar.
 */

test('gelen e-belgeler ekranı: sekmeler, dürüst hata ve stok uyarısı', async ({ page, request }) => {
  const login = await request.post('/api/auth/login', { data: { username: 'admin', password: 'admin123' } });
  expect(login.status()).toBe(200);
  const { token } = await login.json();
  await page.addInitScript(value => localStorage.setItem('isbey_token', value), token);

  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));

  await page.goto('/');

  // ── Sidebar'dan ekrana gidilir (rota + menü kaydı çalışıyor mu) ──────────
  await page.getByText('Gelen e-Belgeler', { exact: true }).click();
  await expect(page.getByRole('button', { name: /Gelen e-Faturalar/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Gelen e-İrsaliyeler/ })).toBeVisible();

  // ── İDİA 1: kullanıcıya "çekmek stok/cariyi değiştirmez" açıkça yazılır ──
  await expect(
    page.getByText('Entegratörden çekmek stok ve cariyi değiştirmez.', { exact: false })
  ).toBeVisible();

  // ── İDİA 2: entegratör yokken çekme UYDURMA BAŞARI göstermez ────────────
  // Test ortamında HIZLI_BILISIM yapılandırması yoktur; sunucu 503 +
  // `configured: false` döner. Ekran bunu bir hata olarak göstermelidir.
  await page.getByRole('button', { name: /Entegratörden Çek/ }).click();
  const integrationError = page.getByRole('region', { name: 'Bildirimler' })
    .getByRole('alert').filter({ hasText: /yapılandırılmamış|yapılandırma/i });
  await expect(integrationError).toBeVisible({ timeout: 15000 });
  // "senkronize edildi" gibi bir başarı mesajı GÖRÜNMEMELİ.
  await expect(page.getByText(/senkronize edildi/i)).toHaveCount(0);
  await integrationError.getByRole('button', { name: 'Bildirimi kapat' }).click();
  await expect(integrationError).toHaveCount(0);

  // ── İrsaliye sekmesi: borç doğurmadığı yazılı olmalı ────────────────────
  await page.getByRole('button', { name: /Gelen e-İrsaliyeler/ }).click();
  await expect(page.getByText('CARİ BORÇ DOĞURMAZ', { exact: false })).toBeVisible();

  // ── İDİA 3: TARİH ARALIĞI seçilebilir ve sınırı kullanıcıya yazılıdır ────
  await expect(page.getByText('Çekilecek dönem:', { exact: false })).toBeVisible();
  const son30 = page.getByRole('button', { name: 'Son 30 Gün', exact: true });
  const bugun = page.getByRole('button', { name: 'Bugün', exact: true });
  await expect(son30).toBeVisible();
  await expect(page.getByRole('button', { name: 'Son 7 Gün', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Özel Tarih', exact: true })).toBeVisible();
  await expect(
    page.getByText('En fazla 366 gün. Uzun dönemler 90 günlük dilimlerle sorgulanır.')
  ).toBeVisible();

  // Varsayılan "Son 30 Gün" seçilidir (entegratörün gelen kutusu ucu geniş
  // aralıkta yavaş; varsayılanı dar tutmak kullanıcıyı bekletmemek içindir).
  await expect(son30).toHaveClass(/btn-primary/);

  // Seçim gerçekten değişiyor mu — ve özel tarihte takvim alanları AÇILIYOR mu?
  await bugun.click();
  await expect(bugun).toHaveClass(/btn-primary/);
  await expect(son30).not.toHaveClass(/btn-primary/);

  await page.getByRole('button', { name: 'Özel Tarih', exact: true }).click();
  await expect(page.getByLabel('Çekilecek dönem başlangıcı')).toBeVisible();
  await expect(page.getByLabel('Çekilecek dönem bitişi')).toBeVisible();

  const requests: { startDate: string; endDate: string }[] = [];
  await page.route('**/api/v1/e-documents/incoming/sync', route => {
    const { startDate, endDate } = route.request().postDataJSON();
    requests.push({ startDate, endDate });
    return route.fulfill({ json: { success: true, message: 'Dönem çekildi.', result: {
      dateRange: { startDate, endDate }, foundCount: 1, newCount: 1, updatedCount: 0, duplicateCount: 0,
      errorCount: 0, skippedCount: 0, syncedCount: 1, unreadableCount: 0, truncated: false, documents: [],
    } } });
  });
  await page.getByRole('button', { name: /^Gelen e-Faturalar/ }).click();
  await page.getByRole('button', { name: 'Son 180 Gün', exact: true }).click();
  await page.getByRole('button', { name: 'Entegratörden Çek', exact: true }).click();
  await expect(page.getByText('2 bulundu', { exact: true })).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(Date.parse(requests[1].startDate) - Date.parse(requests[0].endDate)).toBe(86_400_000);

  expect(errors).toEqual([]);
  await page.screenshot({ path: '.verify-tmp/incoming-documents.png', fullPage: true });
});

/**
 * MUHASEBE (ACCOUNTANT) KULLANICISI — tarayıcıda erişim ve SINIR kontrolü
 * ═══════════════════════════════════════════════════════════════════════════
 * Kullanıcı isteği: "MUHASEBE kullanıcısı Gelen Belgeler ekranını açabilmeli,
 * gelen faturaları görebilmeli, gelen irsaliyeleri görebilmeli, eşleştirme/onay
 * ekranını açabilmeli, bunun dışında admin yetkisi kazanmamalı."
 *
 * ⚠️ Bu testin varoluş nedeni: `einvoice.view` DB kataloğunda olmadığı için
 * MUHASEBE (ve COMPANY_ADMIN) gelen fatura ucunda 403 alıyordu; hiçbir statik
 * test bunu görmüyordu. Sunucu tarafı `incomingDocumentAuthzTest.ts` ile
 * ölçülür; burada ARAYÜZÜN de aynı davranışı göstermesi kanıtlanır.
 *
 * ⚠️ Giriş hız sınırı: 15 dk / 20 deneme (test-server.mjs bunu KASITLI olarak
 * yükseltmez). Spec başına TEK giriş yapılır, oturum paylaşılır.
 */
test('MUHASEBE kullanıcısı: ekran açılır, belgeler görünür, ADMIN yetkisi YOK', async ({ page, request }) => {
  // Parola seed'den gelir: server/db/seed.ts → muhasebe / muhasebe123
  // (admin123 DEĞİL; ilk denemede bu yüzden 401 alınmıştı).
  const login = await request.post('/api/auth/login', { data: { username: 'muhasebe', password: 'muhasebe123' } });
  expect(login.status(), 'muhasebe girişi başarısız (parola seed ile uyuşmuyor mu?)').toBe(200);
  const { token } = await login.json();
  await page.addInitScript(value => localStorage.setItem('isbey_token', value), token);

  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));

  // Yetki matrisini SUNUCUDAN oku: arayüz kararı bu izinlere dayanır.
  const me = await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
  expect(me.status()).toBe(200);
  const identity = (await me.json()).user;
  const codes: string[] = identity.permissionCodes || [];
  const izinler = await request.get('/api/v1/e-documents/incoming/list?limit=5', {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(izinler.status()).toBe(200);

  await page.goto('/');

  // ── 1. Ekranı AÇABİLMELİ ─────────────────────────────────────────────────
  await page.getByText('Gelen e-Belgeler', { exact: true }).click();
  await expect(page.getByRole('button', { name: /Gelen e-Faturalar/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Gelen e-İrsaliyeler/ })).toBeVisible();

  // ── 2. Gelen fatura ve irsaliye sekmelerini GÖREBİLMELİ ──────────────────
  await expect(page.getByText('Entegratörden çekmek stok ve cariyi değiştirmez.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: /Gelen e-İrsaliyeler/ }).click();
  await expect(page.getByText('CARİ BORÇ DOĞURMAZ', { exact: false })).toBeVisible();

  // ── 3. Eşleştirme/onay ekranını AÇABİLMELİ ───────────────────────────────
  // Onaylanabilir belge varsa "İçeri Al" düğmesi görünür ve modal açılır.
  // Belge yoksa bu adım atlanır (test ortamında veri değişebilir); sunucu
  // tarafı yetki zaten yukarıdaki 200 yanıtıyla kanıtlanmıştır.
  const iceriAl = page.getByRole('button', { name: /İçeri Al|Mal Girişi/ }).first();
  if (await iceriAl.count() > 0) {
    await iceriAl.click();
    await expect(page.getByText(/eşleştir|içeri al|onay/i).first()).toBeVisible({ timeout: 10000 });
  }

  // ── 4. ADMIN YETKİSİ KAZANMAMALI ─────────────────────────────────────────
  // (a) Sunucu tarafı: yasak izinlerin HİÇBİRİ muhasebede olmamalı.
  for (const yasak of [
    'tenants.manage', 'users.create', 'users.update', 'users.delete', 'company.update',
    'products.create', 'waybills.create', 'waybills.update', 'waybills.delete',
  ]) {
    expect(codes, `MUHASEBE '${yasak}' iznine SAHİP OLMAMALI`).not.toContain(yasak);
  }
  expect(codes).not.toContain('*');

  // (b) Arayüz tarafı: admin/rol yönetimi menüleri GÖRÜNMEMELİ.
  // Etiketler Sidebar.tsx'teki GERÇEK metinlerdir (uydurma isim yazılırsa test
  // her koşulda "yok" der ve yanlış güven verir).
  // NOT: 'Mali Müşavir Portalı' listede DEĞİL — MUHASEBE'nin kendi çalışma
  // alanıdır ve görmesi doğrudur. Buraya yalnız YÖNETİM menüleri yazılır.
  for (const yasakMenu of ['Roller & Yetkiler', 'Müşteri & Firmalar', 'Tenant Yönetimi', 'Yönetim Paneli']) {
    await expect(page.getByText(yasakMenu, { exact: true }), `MUHASEBE '${yasakMenu}' menüsünü GÖRMEMELİ`).toHaveCount(0);
  }

  // (c) Firma admininin yapabildiği bir şeyi yapamamalı: kullanıcı listesi 403.
  const kullanicilar = await request.get('/api/users', { headers: { Authorization: `Bearer ${token}` } });
  expect(kullanicilar.status()).toBe(403);

  expect(errors).toEqual([]);
  await page.screenshot({ path: '.verify-tmp/incoming-documents-muhasebe.png', fullPage: true });
});
