import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

test('direct signup selects a package once and can later request a plan', async ({ page, request }) => {
  // 2026-10-16 (VKN akışı): kayıt formunda şifre/firma ünvanı YOK; firma bilgisi
  // Hızlı Bilişim'den çekilir. E2E'de Hızlı Bilişim ağı yok, bu yüzden:
  //  - gerçek token + TAZE (paketsiz) tenant sunucudan (legacy /register) alınır,
  //  - VKN çağrısı arayüz sözleşmesiyle yakalanıp doğrulanır,
  //  - VKN backend mantığı server/tests/registrationTrialGateTest.ts'de koşar
  //    (sahte başarı ASLA ürün koduna girmez).
  const stamp = Date.now();
  /**
   * ⚠️ 2026-12-02 GÜNCELLEME — `/api/auth/register` ARTIK PUBLIC DEĞİL.
   * Üyelik e-posta doğrulaması eklenirken bu uç public listeden çıkarıldı
   * (bkz. server/middleware/securityGate.ts): aksi hâlde `/register-by-vkn`'nin
   * e-posta doğrulamasını atlayan bir arka kapı oluyordu. Bu test 401 alıyordu.
   *
   * ÇÖZÜM (güvenlik kapısı DELİNMEDEN): tohum oturumu, `/register-by-vkn`
   * akışının KENDİSİYLE üretilir — e-posta kodu E2E posta kutusundan okunur
   * ve doğrulanır. Böylece test hem güncel akışı hem de "doğrulama öncesi
   * oturum YOK" kuralını birlikte ölçer.
   */
  const eposta = `catalog-${stamp}@example.test`;
  const kayit = await request.post('/api/auth/register-by-vkn', {
    data: { vknTckn: '1234567890', email: eposta, fullName: 'Katalog Test Kullanıcısı',
      password: 'TestPassword123!', phone: '05320000000' },
  });
  expect(kayit.status(), `register-by-vkn: ${await kayit.text()}`).toBe(201);
  const kayitGovde = await kayit.json();
  expect(kayitGovde.token, 'doğrulama ÖNCESİ token verilmemeli').toBeFalsy();
  const dogrulamaId = kayitGovde.verificationId as string;
  expect(dogrulamaId).toBeTruthy();
  const koduOku = async () => {
    // Test sunucusu yakalanan e-postaları `<e2e dizini>/e2e-postalar.json`'a yazar
    // (tools/test-server.mjs). Gerçek SMTP YOK; ağa çıkılmaz.
    const son = Date.now() + 15000;
    for (;;) {
      const kok = path.resolve('.verify-tmp');
      const dosyalar = fs.existsSync(kok)
        ? fs.readdirSync(kok).filter(n => n.startsWith('e2e-'))
            .map(n => path.join(kok, n, 'e2e-postalar.json')).filter(p => fs.existsSync(p))
        : [];
      for (const dosya of dosyalar) {
        try {
          const liste = JSON.parse(fs.readFileSync(dosya, 'utf8')) as Array<{ to: string; text: string }>;
          const posta = [...liste].reverse().find(p => p.to.toLowerCase() === eposta.toLowerCase());
          const m = posta?.text.match(/\b(\d{6})\b/);
          if (m) return m[1];
        } catch { /* dosya yazılıyor olabilir */ }
      }
      if (Date.now() > son) throw new Error('Doğrulama kodu bulunamadı: ' + eposta);
      await new Promise(r => setTimeout(r, 200));
    }
  };
  const kodDogrula = await request.post('/api/auth/email-verification/verify', {
    data: { verificationId: dogrulamaId, code: await koduOku() },
  });
  expect(kodDogrula.status(), `verify: ${await kodDogrula.text()}`).toBe(200);
  const seeded = await kodDogrula.json();
  expect(seeded.success).toBe(true);
  expect(seeded.token).toBeTruthy();
  // Doğrulama ucu `activeTenant` döner (eski `/register` `tenant` döndürüyordu).
  expect(seeded.activeTenant?.id).toBeTruthy();

  await page.goto('/');
  await page.getByRole('button', { name: /Ücretsiz Deneyin|Ücretsiz Başla|Ücretsiz Dene/ }).first().click();

  // VKN sözleşmesi: firma ünvanı alanı YOKTUR (ünvan Hızlı Bilişim'den gelir).
  await expect(page.getByPlaceholder('ABC Teknoloji Ltd. Şti.')).toHaveCount(0);
  // 2026-12-01 ÜYELİK AKIŞI: kullanıcı KENDİ şifresini belirler (e-postayla
  // şifre GİTMEZ). Eski "Şifrenizi siz belirlemezsiniz" metni artık YANLIŞ.
  await expect(page.getByLabel(/^Şifre \*$/)).toBeVisible();
  await expect(page.getByLabel(/Şifre \(tekrar\)/i)).toBeVisible();

  const sentBodies: Record<string, unknown>[] = [];
  /**
   * ⚠️ 2026-12-01 ÜYELİK AKIŞI: `/register-by-vkn` artık OTURUM AÇMAZ.
   * Yalnız `verificationId` döner; oturum, e-posta kodu doğrulanınca açılır.
   * Bu testte de öyle yapılır: kod yanıtta GÖSTERİLMEZ (gerçek üründe e-postayla
   * gider), bu yüzden kod sabit bir E2E kancasıyla verilir — üretim koduna
   * sahte başarı girmez.
   */
  await page.route('**/api/auth/register-by-vkn', route => {
    sentBodies.push(route.request().postDataJSON());
    return route.fulfill({
      status: 201,
      // `verificationRequired: true` ZORUNLU: ürün doğrulama ekranını bu alan
      // görülünce açıyor (bkz. AuthContext.registerByVkn). Alan kaldırılınca
      // 6 haneli kod ekranı HİÇ açılmıyor ve test "kutu yok" ile düşüyordu.
      json: { success: true, verificationRequired: true, verificationId: 'e2e-verification',
        email: `catalog-${stamp}@example.test`, username: 'catalog-e2e', trialDays: 14,
        verificationDelivery: 'QUEUED', verificationMessage: 'Doğrulama kodu e-posta adresinize gönderildi.',
        message: 'Doğrulama kodu e-posta adresinize gönderildi.' },
    });
  });
  await page.route('**/api/auth/email-verification/verify', route => route.fulfill({
    json: { success: true, message: 'Doğrulandı', token: seeded.token, user: seeded.user,
      trial: seeded.trial, activeTenant: seeded.activeTenant },
  }));

  // 2026-12-01: form artık `label`'a bağlı (placeholder örnek metin YOK).
  await page.getByLabel(/Ad Soyad/i).fill('Yeni ERP Kullanıcısı');
  await page.getByLabel(/E-Posta/i).fill(`catalog-${stamp}@example.test`);
  await page.getByLabel(/Telefon/i).fill('0532 000 00 00');
  await page.getByLabel(/^Şifre \*$/).fill('TestPassword123!');
  await page.getByLabel(/Şifre \(tekrar\)/i).fill('TestPassword123!');
  // 9 hane geçersizdir: istemci reddeder, sunucuya TEK çağrı bile gitmez.
  // KVKK/hizmet sözleşmesi onayı ZORUNLUDUR (#terms) — kaldırılmaz.
  await page.getByLabel(/Hizmet Sözleşmesi ve KVKK/i).check();
  await page.getByLabel(/VKN \/ TCKN/i).fill('123456789');
  await page.getByRole('button', { name: '14 Günlük Ücretsiz Denemeyi Başlat' }).click();
  await expect(page.getByText('Geçerli bir VKN (10 hane) veya TCKN (11 hane) giriniz.', { exact: true })).toBeVisible();
  expect(sentBodies).toHaveLength(0);

  await page.getByLabel(/VKN \/ TCKN/i).fill('1234567890');
  await page.getByRole('button', { name: '14 Günlük Ücretsiz Denemeyi Başlat' }).click();

  // Kayıttan sonra Ana Sayfa açılır ve paket seçimine geçilebilir.
  expect(sentBodies).toHaveLength(1);
  expect(sentBodies[0]).toHaveProperty('password');   // kullanıcı kendi şifresini belirler
  expect(sentBodies[0]).not.toHaveProperty('companyName');
  expect(sentBodies[0].vknTckn).toBe('1234567890');
  expect(sentBodies[0].email).toBe(`catalog-${stamp}@example.test`);
  // 2026-12-01: kayıttan sonra ÖNCE doğrulama ekranı açılır (oturum yok).
  // Doğrulama yanıtı taklit edildiği için tarayıcı doğrudan oturuma geçer.
  // Doğrulama ekranı: 6 AYRI kutu, her biri `aria-label="Doğrulama kodu N. hane"`.
  // 31 numaralı üyelik spec'iyle AYNI desen (kanıtlanmış):
  const kutular = page.locator('input[aria-label^="Doğrulama kodu"]');
  await expect(kutular).toHaveCount(6, { timeout: 15000 });
  await kutular.nth(0).fill('123456');   // yapıştırma gibi 6 haneyi dağıtır
  await page.getByRole('button', { name: /doğrula/i }).click();
  await expect(page.getByRole('heading', { name: 'Genel Bakış', exact: true })).toBeVisible({ timeout: 20000 });
  await page.getByRole('button', { name: 'Deneme Paketini Seç' }).click();
  await expect(page.getByRole('heading', { name: 'Paketinizi seçin', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('isbey_token'))).toBe(seeded.token);
  await expect(page.getByRole('heading', { name: 'e-Dönüşüm hizmetleri' })).toHaveCount(0);
  await expect(page.locator('aside').getByText('Cari', { exact: true })).toHaveCount(0);
  await page.getByRole('checkbox', { name: /paketini seç/ }).first().check();
  await page.getByRole('button', { name: 'Seçtiğim paketleri etkinleştir', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Paketinizi seçin', exact: true })).toHaveCount(0);
  await expect(page.locator('aside').getByText('Cari', { exact: true })).toBeVisible();
  await expect(page.locator('aside').getByText('Banka', { exact: true })).toHaveCount(0);
  await page.locator('aside').getByRole('button', { name: 'Hizmetler ve Paketler', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'e-Dönüşüm hizmetleri' })).toBeVisible();
  await page.getByRole('button', { name: 'Paket talebi oluştur', exact: true }).first().click();
  await expect(page.getByText('paket talebiniz kaydedildi. Henüz ödeme alınmadı.', { exact: false })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Deneme ve e-Dönüşüm kararı' })).toHaveCount(0);
  await page.reload();
  await expect(page.locator('aside').getByText('Cari', { exact: true })).toBeVisible();
  await expect(page.locator('aside').getByText('Banka', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: '.verify-tmp/service-catalog.png', fullPage: true });
});

test('customer operations, company switcher and service application form', async ({ page, request }) => {
  const login = await request.post('/api/auth/login', { data: { username: 'admin', password: 'admin123' } });
  expect(login.status()).toBe(200);
  const { token } = await login.json();
  await page.addInitScript(value => localStorage.setItem('isbey_token', value), token);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'Firma seç / değiştir', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Firma adı veya vergi numarası' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Firma adı veya vergi numarası' }).fill('no-such-company');
  await expect(page.getByRole('button', { name: /Seç$/ })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Firma adı veya vergi numarası' }).fill('');
  const other = page.getByRole('button', { name: /Seç$/ }).first();
  await expect(other).toBeVisible();
  const previous = await page.evaluate(() => localStorage.getItem('isbey_token'));
  await other.click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('isbey_token'))).not.toBe(previous);
  await page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true }).click();
  await page.getByRole('navigation', { name: 'Müşteri yönetimi bölümleri' }).getByRole('button', { name: /Müşteri Havuzu/ }).click();
  await expect(page.getByRole('heading', { name: 'Müşteri Havuzu', exact: true })).toBeVisible();
  await page.route('**/api/admin/hizli-bilisim/customers/dealer-portfolio?*', route => route.fulfill({ json: { success: true, total: 1273, filtered: 1273, customers: [{ externalId: 'test-provider', taxNumber: '1234567890', companyName: 'Bayi Portföy Firması', city: 'Adana', dealerName: 'Test bayi', isActive: true, existing: true }] } }));
  await page.route('**/api/admin/hizli-bilisim/portal/connect', route => route.fulfill({ json: { success: true, verificationRequired: true } }));
  await page.route('**/api/admin/hizli-bilisim/portal/verify', route => route.fulfill({ json: { success: true, verificationRequired: false } }));
  const dealerImported: string[] = [];
  await page.route('**/api/admin/hizli-bilisim/customers/dealer-import', route => {
    dealerImported.push(...route.request().postDataJSON().taxIds);
    return route.fulfill({ json: { success: true, results: [{ taxId: '1234567890', success: true, message: 'Müşteri zaten havuzda kayıtlı. Firma Hızlı Bilişim kaydıyla eşleştirildi.' }] } });
  });
  await page.route('**/api/admin/hizli-bilisim/customers/portfolio-preview', route => route.fulfill({ json: { success: true, results: [
    { taxId: '1234567890', success: true, durum: 'BULUNDU', message: 'Müşteri bulundu.', musteri: { companyName: 'Seçilecek Firma' } },
    { taxId: '1234567891', success: false, durum: 'HATA', message: 'Sağlayıcıya ulaşılamadı.' },
  ] } }));
  const added: string[] = [];
  await page.route('**/api/admin/hizli-bilisim/customers/ekle', route => {
    added.push(route.request().postDataJSON().vknTckn);
    return route.fulfill({ json: { success: true, durum: 'EKLENDI', message: 'Müşteri portföye eklendi.' } });
  });
  await page.getByRole('button', { name: 'Portföyden müşteri seç', exact: true }).click();
  await expect(page.getByText('Bayi Portföy Firması', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Bayi portalına bağlan', exact: true }).click();
  await page.getByLabel('Bayi kullanıcı adı', { exact: true }).fill('test-dealer');
  await page.getByLabel('Bayi şifresi', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Bağlan', exact: true }).click();
  await page.getByLabel('Doğrulama kodu', { exact: true }).fill('123456');
  await page.getByRole('button', { name: 'Kodu doğrula', exact: true }).click();
  await expect(page.getByText('Bayi Portföy Firması', { exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: '1234567890 müşterisini seç' }).check();
  await page.getByRole('button', { name: 'Havuza aktar ve eşleştir (1)' }).click();
  await expect(page.getByRole('status')).toContainText('Firma Hızlı Bilişim kaydıyla eşleştirildi.');
  expect(dealerImported).toEqual(['1234567890']);
  await page.getByRole('button', { name: 'VKN listesiyle sorgula', exact: true }).click();
  await page.getByLabel('VKN/TCKN listesi (en fazla 50)').fill('1234567890\n1234567891');
  await page.getByRole('button', { name: 'Hızlı Bilişim’den sorgula', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: '1234567891 müşterisini seç' })).toBeDisabled();
  await page.getByRole('checkbox', { name: '1234567890 müşterisini seç' }).check();
  await page.getByRole('button', { name: 'Seçilenleri portföye ekle (1)' }).click();
  await expect(page.getByRole('status')).toContainText('Müşteri portföye eklendi.');
  expect(added).toEqual(['1234567890']);
  await page.locator('.modal-header button').click();
  await page.getByText('e-Hizmet Başvuruları ve Ödeme Teklifleri', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'e-Hizmet Başvuru ve Ödeme' })).toBeVisible();
  await expect(page.getByText('Online ödeme henüz etkin değil.', { exact: false })).toBeVisible();
  await page.getByLabel('Yetkili adı', { exact: true }).fill('E2E Yetkili');
  await page.getByLabel('E-posta', { exact: true }).fill('service@example.test');
  await page.getByLabel('Telefon', { exact: true }).fill('05555555555');
  await page.getByLabel('e-Fatura', { exact: true }).check();
  await page.getByLabel('Seçili firma adına başvuru yapmaya yetkili olduğumu', { exact: false }).check();
  await page.getByRole('button', { name: 'Başvuruyu gönder', exact: true }).click();
  await expect(page.getByText('Başvurunuz kaydedildi.', { exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'İncelemede', exact: true })).toBeVisible();
  await page.screenshot({ path: '.verify-tmp/customer-operations.png', fullPage: true });
  expect(errors).toEqual([]);
});
