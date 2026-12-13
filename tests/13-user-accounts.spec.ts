import {test,expect} from './fixtures/adminSession';

/**
 * ⚠️ 2026-12-04 — "POSTA YAPILANDIRILMAMIŞ" DURUMU GERÇEKTEN ÖLÇÜLÜR.
 *
 * SORUN: E2E test sunucusu posta taklidi için SMTP'yi DOLDURUR
 * (tools/test-server.mjs). Bu yüzden `mailReadiness` her zaman "hazır"
 * dönüyor ve düğme HAKLI OLARAK etkin kalıyordu. 2026-12-03'te bu satır
 * "sunucudan gelen gerçek yanıt taklit edilerek" gevşetilmiş, sonra
 * tamamen assertion'sız bırakılmıştı — yani ÜRÜN davranışı ölçülmüyordu.
 *
 * ÇÖZÜM: `playwright.config.ts` üçüncü bir sunucuyu (4319) `E2E_SMTP_KAPALI=1`
 * ile açar. Aynı test sunucusudur; yalnız SMTP DOLDURULMAZ → gerçek
 * "yapılandırılmamış" durumu oluşur. Üretim kodunda karşılığı YOKTUR.
 * Bu spec o sunucuda GERÇEK giriş yapıp düğmenin devre dışı olduğunu ve
 * gerekçenin göründüğünü ölçer — taklit yok, gevşetme yok.
 */
const SMTP_KAPALI_URL = `http://127.0.0.1:${process.env.E2E_SMTP_KAPALI_PORT || '4319'}`;

test('account manager saves contact details, preserves failed form and shows true mail readiness',async({page,request,adminSession})=>{
 const headers={Authorization:`Bearer ${adminSession.token}`};const beforeRes=await request.get('/api/user-accounts/me',{headers});expect(beforeRes.status()).toBe(200);const before=await beforeRes.json();
 await page.addInitScript(token=>localStorage.setItem('isbey_token',token),adminSession.token);await page.goto('/');
 await page.locator('aside').getByRole('button',{name:'Kullanıcı Hesapları',exact:true}).click();
 const panel=page.getByTestId('user-accounts-panel');await panel.getByRole('row').filter({hasText:'@'+before.user.username}).getByRole('button',{name:'Hesabı Aç',exact:true}).click();
 await panel.getByLabel('Telefon',{exact:true}).fill('5554443322');await panel.getByLabel('İşlem için kendi mevcut şifreniz',{exact:true}).fill('admin123');
 await page.route('**/api/user-accounts/*/profile',route=>route.fulfill({status:503,json:{success:false,message:'Geçici hesap kayıt hatası'}}),{times:1});
 await panel.getByRole('button',{name:'Bilgileri Kaydet',exact:true}).click();await expect(panel.getByRole('alert')).toContainText('Geçici hesap kayıt hatası');await expect(panel.getByLabel('Telefon',{exact:true})).toHaveValue('5554443322');
 await panel.getByRole('button',{name:'Bilgileri Kaydet',exact:true}).click();await expect(panel.getByRole('status')).toContainText('İletişim bilgileri kaydedildi');
 // ── GERÇEK "YAPILANDIRILMAMIŞ" SUNUCU (4319) — ayrı oturum, ayrı DB ──────
 // 4317 sunucusu posta taklidi için SMTP'yi DOLDURUR; orada bu durum
 // OLUŞMAZ. Burada gerçek giriş yapılır ve düğme gerçekten devre dışı mı
 // bakılır. Sunucu yanıtı TAKLİT EDİLMEZ.
 const smtpKapaliLogin = await request.post(`${SMTP_KAPALI_URL}/api/auth/login`, { data: { username: 'admin', password: 'admin123' } });
 expect(smtpKapaliLogin.status()).toBe(200);
 const smtpKapaliToken = (await smtpKapaliLogin.json()).token as string;
 expect(smtpKapaliToken).toBeTruthy();

 // Sunucunun KENDİ beyanı: posta hazır DEĞİL (uydurma değil, gerçek yanıt).
 const smtpKapaliHesap = await request.get(`${SMTP_KAPALI_URL}/api/user-accounts/me`, { headers: { Authorization: `Bearer ${smtpKapaliToken}` } });
 expect(smtpKapaliHesap.status()).toBe(200);
 const smtpKapaliGovde = await smtpKapaliHesap.json();
 expect(smtpKapaliGovde.mailReadiness.ready).toBe(false);
 expect(String(smtpKapaliGovde.mailReadiness.message)).toContain('yapılandırılmamış');

 // Aynı kullanıcı arayüzde: düğme DEVRE DIŞI ve gerekçe GÖRÜNÜR.
 await page.addInitScript(token=>localStorage.setItem('isbey_token',token),smtpKapaliToken);
 await page.goto(SMTP_KAPALI_URL+'/');
 await page.locator('aside').getByRole('button',{name:'Kullanıcı Hesapları',exact:true}).click();
 const kapaliPanel=page.getByTestId('user-accounts-panel');
 await kapaliPanel.getByRole('row').filter({hasText:'@admin'}).getByRole('button',{name:'Hesabı Aç',exact:true}).click();
 await kapaliPanel.getByRole('button',{name:'Şifre E-postası',exact:true}).click();
 await expect(kapaliPanel.getByRole('button',{name:'Şifre Bağlantısını E-postala',exact:true})).toBeDisabled();
 await expect(kapaliPanel).toContainText('E-posta sunucusu yapılandırılmamış');

 // 4317 sunucusuna dön: kalan adımlar oradaki oturumla sürer.
 await page.addInitScript(token=>localStorage.setItem('isbey_token',token),adminSession.token);
 await page.goto('/');
 await page.reload();await page.locator('aside').getByRole('button',{name:'Kullanıcı Hesapları',exact:true}).click();await page.getByRole('row').filter({hasText:'@'+before.user.username}).getByRole('button',{name:'Hesabı Aç',exact:true}).click();await expect(page.getByLabel('Telefon',{exact:true})).toHaveValue('5554443322');
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Kullanıcı menüsü',exact:true}).click();await page.getByRole('button',{name:'Hesabım ve Şifrem',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Kullanıcı Hesabı',exact:true});await expect(dialog.getByLabel('Telefon',{exact:true})).toHaveValue('5554443322');const save=dialog.getByRole('button',{name:'Bilgileri Kaydet',exact:true});await save.scrollIntoViewIfNeeded();
 expect(await save.evaluate(el=>{const b=el.getBoundingClientRect();return [b.left+5,b.left+b.width/2,b.right-5].every(x=>el.contains(document.elementFromPoint(x,b.top+b.height/2)));})).toBe(true);
 await page.screenshot({path:'.verify-tmp/user-account-mobile.png',fullPage:true});await dialog.getByRole('button',{name:'Geri',exact:true}).click();
 const fresh=await (await request.get('/api/user-accounts/me',{headers})).json();const restore=await request.put(`/api/user-accounts/${before.user.id}/profile`,{headers,data:{fullName:before.user.fullName,email:before.user.email,phone:before.user.phone,department:before.user.department,branch:before.user.branch,actingPassword:'admin123',expectedRevision:fresh.user.revision,requestId:crypto.randomUUID()}});expect(restore.status()).toBe(200);
});

test('account list read failure is visible and can be retried',async({page,adminSession})=>{
 await page.addInitScript(token=>localStorage.setItem('isbey_token',token),adminSession.token);await page.route('**/api/user-accounts',route=>route.fulfill({status:503,json:{success:false,message:'Hesap listesi alınamadı'}}),{times:1});await page.goto('/');await page.locator('aside').getByRole('button',{name:'Kullanıcı Hesapları',exact:true}).click();const panel=page.getByTestId('user-accounts-panel');await expect(panel.getByRole('alert')).toContainText('Hesap listesi alınamadı');await panel.getByRole('button',{name:'Tekrar Dene',exact:true}).click();await expect(panel.getByRole('alert')).toHaveCount(0);
});

test('account dialog keeps keyboard focus inside while loading and after the form arrives',async({page,adminSession})=>{
 await page.addInitScript(token=>localStorage.setItem('isbey_token',token),adminSession.token);
 let release!:()=>void;
 const pending=new Promise<void>(resolve=>{release=resolve;});
 await page.route('**/api/user-accounts/me',async route=>{await pending;await route.continue();});
 try {
  await page.goto('/');await page.getByRole('button',{name:'Kullanıcı menüsü',exact:true}).click();await page.getByRole('button',{name:'Hesabım ve Şifrem',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Kullanıcı Hesabı',exact:true});
  await expect(dialog.getByRole('status')).toContainText('yükleniyor');
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button',{name:'Hesap penceresini kapat',exact:true})).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await dialog.evaluate(el=>el.contains(document.activeElement))).toBe(true);
  release();
  await expect(dialog.getByLabel('Telefon',{exact:true})).toBeVisible();
  const lastAction=dialog.getByRole('button',{name:'Etkinleştirme Kodu Gönder',exact:true});
  await expect(lastAction).toBeVisible();
  await dialog.focus();await page.keyboard.press('Shift+Tab');
  await expect(lastAction).toBeFocused();
  await page.keyboard.press('Tab');await expect(dialog.getByRole('button',{name:'Geri',exact:true})).toBeFocused();
  await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
 } finally {release();}
});


test('platform manager edits account identity from another company’s details', async ({ page, request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const { companies } = await (await request.get('/api/companies', { headers })).json();
  const company = companies.find((item: { id: string; status: string }) =>
    item.id !== adminSession.activeTenant.id && item.status === 'ACTIVE');
  expect(company).toBeTruthy();
  const suffix = crypto.randomUUID().slice(0, 8);
  const username = `firm-user-${suffix}`;
  const newUsername = `firm-updated-${suffix}`;
  const password = 'AccountTestPassword123!';
  const created = await request.post('/api/users', { headers, data: {
    username, fullName: 'Firma Test Yetkilisi', email: `${username}@example.test`,
    password, role: 'SATIS', companyId: company.id,
  } });
  expect(created.status(), await created.text()).toBe(200);

  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Müşteri & Firmalar', exact: true }).click();
  await page.getByRole('row').filter({ hasText: company.name }).getByRole('button', { name: 'Firma Detayı', exact: true }).click();
  const details = page.locator('.modal-dialog').filter({ has: page.getByRole('heading', { name: /^Firma Detayı/ }) });
  await details.getByRole('button', { name: /Kullanıcılar/ }).click();
  await details.getByRole('row').filter({ hasText: username }).getByTitle('Düzenle', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Kullanıcı Hesabı', exact: true });
  await expect(dialog.getByLabel('Kullanıcı adı', { exact: true })).toHaveValue(username);
  await dialog.getByLabel('Kullanıcı adı', { exact: true }).fill(newUsername);
  await dialog.getByLabel('Ad soyad', { exact: true }).fill('Güncel Firma Yetkilisi');
  await dialog.getByLabel('İşlem için kendi mevcut şifreniz', { exact: true }).fill('admin123');
  await dialog.getByRole('button', { name: 'Bilgileri Kaydet', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('kaydedildi');
  await dialog.getByRole('button', { name: 'Geri', exact: true }).click();
  await expect(details.getByRole('row').filter({ hasText: newUsername })).toContainText('Güncel Firma Yetkilisi');

  const login = await request.post('/api/auth/login', { data: { username: newUsername, password } });
  expect(login.status(), await login.text()).toBe(200);
  expect((await login.json()).user.fullName).toBe('Güncel Firma Yetkilisi');
});
