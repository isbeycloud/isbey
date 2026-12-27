import { test, expect } from '@playwright/test';
import { marketing, marketingAccountingBenefits, marketingFaqs, marketingPromoVideo, marketingScreens, marketingUseCases } from '../src/data/marketingContent';

test('promotion slides rotate, pause on interaction and keep working on mobile', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  const slider = page.getByRole('region', { name: 'Tanıtım slaytları' });
  await expect(slider.getByRole('button', { name: 'Otomatik geçişi duraklat' })).toBeVisible();
  await page.clock.runFor(7100);
  await expect(slider.getByRole('link', { name: '0537 512 78 10' })).toHaveAttribute('href', 'tel:+905375127810');
  await slider.getByRole('button', { name: 'Önceki slayt', exact: true }).click();
  await page.clock.runFor(8000);
  await expect(slider.getByRole('button', { name: 'Ücretsiz deneyin', exact: true })).toBeVisible();
  await slider.getByRole('button', { name: 'Önceki slayt', exact: true }).press('ArrowRight');
  await expect(slider.getByRole('link', { name: '0537 512 78 10' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const image = slider.getByRole('img');
  await expect(image).toBeVisible();
  expect(await image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await slider.getByRole('button', { name: 'İŞBEY CLOUD slaydını göster' }).click();
  await slider.getByRole('button', { name: 'Ücretsiz deneyin', exact: true }).click();
  await expect(page.getByRole('button', { name: '14 Günlük Ücretsiz Denemeyi Başlat', exact: true })).toBeVisible();
});

test('promotion autoplay respects reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.goto('/');
  const slider = page.getByRole('region', { name: 'Tanıtım slaytları' });
  await expect(slider.getByRole('button', { name: 'Otomatik geçişi başlat' })).toBeVisible();
  await page.clock.runFor(15000);
  await expect(slider.getByRole('button', { name: 'Ücretsiz deneyin', exact: true })).toBeVisible();
});

test('search crawlers receive real page content and matching structured data before JavaScript', async ({ request, browser, baseURL }) => {
  const response = await request.get('/');
  expect(response.status()).toBe(200);
  const html = await response.text();
  expect(html).toContain('Ön muhasebe ve');
  expect(html).toContain('Hesabınızı oluşturun');
  expect(html).toContain(`rel="canonical" href="${marketing.url}/"`);
  expect(html).not.toMatch(/aggregateRating|ratingValue|ISO 27001|Türkiye'nin lider|0850 300|SearchAction|₺349/);
  const rawSchema = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  expect(rawSchema).toBeTruthy();
  const graph = JSON.parse(rawSchema!)['@graph'];
  const webpage = graph.find((item: any) => item['@type'] === 'WebPage');
  expect(webpage.url).toBe(`${marketing.url}/`);
  expect(webpage.dateModified).toBe(marketing.updated);
  expect(webpage.inLanguage).toBe('tr-TR');
  const image = graph.find((item: any) => item['@type'] === 'ImageObject');
  expect(webpage.primaryImageOfPage['@id']).toBe(image['@id']);
  expect(image.url).toBe(`${marketing.url}${marketing.primaryImage}`);
  expect(html).toContain(`rel="sitemap" type="application/xml" href="${marketing.url}/sitemap.xml"`);
  const faq = graph.find((item: any) => item['@type'] === 'FAQPage');
  const organization = graph.find((item: any) => item['@type'] === 'Organization');
  expect(organization.contactPoint.telephone).toBe(marketing.phone);
  const software = graph.find((item: any) => item['@type'] === 'SoftwareApplication');
  expect(software.audience.map((item: any) => item.audienceType)).toEqual(marketingUseCases.map(item => item.title));
  expect(faq.mainEntity.map((item: any) => [item.name, item.acceptedAnswer.text])).toEqual(marketingFaqs.map(item => [item.question, item.answer]));
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    await page.goto(`${baseURL}/`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Bugünkü işinize uygun başlayın.', exact: true })).toBeVisible();
    await page.getByText(marketingFaqs[0].question, { exact: true }).click();
    await expect(page.getByText(marketingFaqs[0].answer, { exact: true })).toBeVisible();
  } finally { await context.close(); }
});

test('use cases reach real product sections and contact actions preserve the actual trial flow', async ({ page }) => {
  for (const width of [1440, 900, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    const cases = page.getByRole('region', { name: 'İşletmenize uygun bir başlangıç.', exact: true });
    await expect(cases.locator('article')).toHaveCount(3);
    for (const item of marketingUseCases) {
      const action = cases.getByRole('link', { name: item.action, exact: true });
      await expect(action).toHaveAttribute('href', item.href);
      await action.click();
      expect(await page.evaluate(() => !!document.querySelector(location.hash))).toBe(true);
    }
    if (width <= 760) await page.getByRole('button', { name: 'Menüyü aç', exact: true }).click();
    await page.getByRole('navigation', { name: 'Tanıtım menüsü' }).getByRole('link', { name: 'İletişim', exact: true }).click();
    const contact = page.getByRole('region', { name: 'İhtiyacınızı birlikte netleştirelim.', exact: true });
    await expect(contact.getByRole('link', { name: `${marketing.contactName} ile telefonla görüşün`, exact: true })).toHaveAttribute('href', `tel:${marketing.phone}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await contact.getByRole('button', { name: 'Çalışma alanımı oluştur', exact: true }).click();
    await expect(page.getByRole('button', { name: '14 Günlük Ücretsiz Denemeyi Başlat', exact: true })).toBeVisible();
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Ücretsiz Başla', exact: true }).click();
  await expect(page.getByRole('button', { name: '14 Günlük Ücretsiz Denemeyi Başlat', exact: true })).toBeVisible();
});

test('canonical, sitemap, crawler controls and AI summary use the approved domain and safe scope', async ({ request }) => {
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('OAI-SearchBot');
  // 2026-12-27 (claude-seo agentic bulgusu): AI arama botları + Content-Signal beyanı.
  expect(robots).toContain('ClaudeBot');
  expect(robots).toContain('GPTBot');
  expect(robots).toContain('Content-Signal: search=yes, ai-input=yes, ai-train=no');
  expect(robots).toContain('Disallow: /api/');
  expect(robots).toContain(`Sitemap: ${marketing.url}/sitemap.xml`);
  const sitemap = await (await request.get('/sitemap.xml')).text();
  expect(sitemap).toContain(`<loc>${marketing.url}/</loc>`);
  expect(sitemap.match(/<loc>/g)).toHaveLength(1);
  expect(sitemap).not.toContain('#');
  expect(sitemap).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
  expect(sitemap).toContain(`<image:loc>${marketing.url}${marketing.primaryImage}</image:loc>`);
  // 2026-12-27: sitemap artık ana sayfadaki gerçek ekran görsellerini de listeliyor.
  for (const screen of marketingScreens) expect(sitemap).toContain(`<image:loc>${marketing.url}${screen.image}</image:loc>`);
  // 2026-12-27: içerik-eşdeğer Markdown sürümü (/index.md) yayımlanıyor.
  const markdownResponse = await request.get('/index.md');
  expect(markdownResponse.status()).toBe(200);
  expect(markdownResponse.headers()['content-type']).toContain('text/markdown');
  const markdownHead = await request.head('/index.md');
  expect(markdownHead.status()).toBe(200);
  expect(markdownHead.headers()['content-type']).toContain('text/markdown');
  const markdown = await markdownResponse.text();
  expect(markdown).toContain(`# ${marketing.name}`);
  expect(markdown).toContain(marketingFaqs[0].question);
  expect(markdown).toContain(marketing.updated);
  const image = await request.get(marketing.primaryImage);
  expect(image.status()).toBe(200);
  expect(image.headers()['content-type']).toContain('image/png');
  const social = await request.get('/brand/isbey-social.png');
  expect(social.status()).toBe(200);
  expect(social.headers()['content-type']).toContain('image/png');
  const summary = await (await request.get('/llms.txt')).text();
  expect(summary).toContain(marketing.url);
  expect(summary).toContain(marketing.updated);
  expect(sitemap).toContain(`<lastmod>${marketing.updated}</lastmod>`);
  expect(summary).not.toMatch(/isbey\.cloud|bey360\.com|ISO 27001|0850|Trendyol|₺349/);
  for (const path of ['/accept-invite', '/reset-password', '/pay/example', '/share/example']) expect((await request.get(path)).headers()['x-robots-tag']).toBe('noindex, nofollow');
});

test('modern landing is responsive, interactive and loads the ERP only when requested', async ({ page }) => {
  const errors: string[] = [];
  const scripts: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (request.resourceType() === 'script') scripts.push(request.url()); });
  await page.goto('/');
  await expect(page).toHaveTitle(marketing.title);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  // Gerçek ekran görüntüsü hero'da (alt metin, yükleme durumu ve boyut doğrulanır).
  const heroImg = page.locator('.lp-hero-screen img');
  await expect(heroImg).toBeVisible();
  await expect(heroImg).toHaveAttribute('src', '/ekranlar/ana-sayfa.webp');
  expect(await heroImg.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  // Galeri: gerçek ekranlar + muhasebe önemi bölümleri.
  const gallery = page.getByRole('region', { name: 'Temsili değil, ürünün kendisi.', exact: true });
  await expect(gallery.locator('.lp-screen-card')).toHaveCount(4);
  await expect(gallery.getByRole('img', { name: marketingScreens[1].alt })).toBeVisible();
  const accounting = page.getByRole('region', { name: 'Ön muhasebe, işletmenin hafızasıdır.', exact: true });
  await expect(accounting.locator('article')).toHaveCount(marketingAccountingBenefits.length);
  await expect(accounting).toContainText('Nakit akışını net görürsünüz');
  // Video: kontroller + poster, otomatik oynatma yok.
  const video = gallery.locator('video');
  await expect(video).toHaveAttribute('poster', marketingPromoVideo.poster);
  await expect(video).toHaveAttribute('preload', 'none');
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  expect(await video.locator('source').getAttribute('src')).toBe(marketingPromoVideo.url);
  expect(scripts.some(url => /\/App-[^/]+\.js/.test(url))).toBe(false);
  await page.screenshot({ path: '.verify-tmp/landing-modern-desktop.png', fullPage: true });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.getByRole('button', { name: 'Menüyü aç', exact: true }).click();
    await page.getByRole('navigation', { name: 'Tanıtım menüsü' }).getByRole('link', { name: 'Sık sorulanlar', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Menüyü aç', exact: true })).toHaveAttribute('aria-expanded', 'false');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '.verify-tmp/landing-modern-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
  await expect(page.getByPlaceholder('admin veya e-posta')).toBeVisible();
  expect(scripts.some(url => /\/App-[^/]+\.js/.test(url))).toBe(true);
  expect(errors).toEqual([]);
});

test('free-trial action opens the real registration flow', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Ücretsiz Dene', exact: true }).click();
  await expect(page.getByRole('button', { name: '14 Günlük Ücretsiz Denemeyi Başlat', exact: true })).toBeVisible();
});

test('product headline and trial action lead the first screen, with keyboard-accessible mobile navigation', async ({ page }) => {
  for (const viewport of [{width:1440,height:900},{width:390,height:844},{width:320,height:740}]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    const title = await page.getByRole('heading', {level:1}).boundingBox();
    const action = await page.getByRole('button', {name:'Ücretsiz Dene',exact:true}).boundingBox();
    expect(title).not.toBeNull(); expect(action).not.toBeNull();
    expect(title!.y).toBeLessThan(viewport.height / 2);
    expect(action!.y + action!.height).toBeLessThan(viewport.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await expect(page.getByRole('heading', {name:'Başka programdan geçişte kontrol sizde olsun.'})).toBeVisible();
    const sliderImage = page.getByRole('region', {name:'Tanıtım slaytları'}).getByRole('img');
    await expect(sliderImage).toHaveAttribute('loading','lazy');
    if (viewport.width < 760) {
      const toggle=page.locator('button[aria-controls="landing-navigation"]');
      await expect(toggle).toHaveAccessibleName('Menüyü aç');
      await toggle.click();
      await expect(toggle).toHaveAccessibleName('Menüyü kapat');
      await expect(toggle).toHaveAttribute('aria-controls','landing-navigation');
      await page.getByRole('navigation',{name:'Tanıtım menüsü'}).getByRole('link').first().focus();
      await page.keyboard.press('Escape');
      await expect(toggle).toHaveAttribute('aria-expanded','false');
      await expect(toggle).toBeFocused();
    }
  }
});

test('needs guide recommends the selected scope without collecting data and keeps brand colors', async ({ page }) => {
  const apiWrites: string[] = [];
  page.on('request', req => { if (req.url().includes('/api/') && req.method() !== 'GET') apiWrites.push(req.url()); });
  await page.goto('/');
  const guide = page.getByRole('region', { name: 'Önce ihtiyacınızı seçin.', exact: true });
  const result = guide.getByRole('region', { name: 'İhtiyacınıza uygun başlangıç' });
  await expect(guide.getByRole('radio', { name: 'Alacak ve borçlarımı görmek' })).toBeChecked();
  await expect(result.locator('.lp-needs-actions').getByRole('link')).toHaveAttribute('href', '#cozum-cari');
  await guide.getByRole('radio', { name: 'Alacak ve borçlarımı görmek' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(guide.getByRole('radio', { name: 'Stok ve satışlarımı düzenlemek' })).toBeChecked();
  await expect(result.locator('.lp-needs-actions').getByRole('link')).toHaveAttribute('href', '#cozum-stok');
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await guide.getByRole('radio', { name: 'e-Fatura ve e-Arşiv kullanmak' }).check();
    await expect(result).toContainText('14 günlük deneme ön muhasebe içindir.');
    await expect(result.locator('.lp-needs-actions').getByRole('link')).toHaveAttribute('href', '#cozum-ebelge');
    await guide.getByRole('radio', { name: 'Başka programdan geçmek' }).check();
    await expect(result).toContainText('Her program veya dosya biçimi otomatik desteklenmez.');
    await expect(result.locator('.lp-needs-actions').getByRole('link')).toHaveAttribute('href', '#aktarim');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
  const button = guide.getByRole('button', { name: '14 günlük denemeye başlayın' });
  await expect(button).toHaveCSS('background-color', 'rgb(196, 33, 58)');
  expect(apiWrites).toEqual([]);
  await button.click();
  await expect(page.getByRole('button', { name: '14 Günlük Ücretsiz Denemeyi Başlat', exact: true })).toBeVisible();
});

test('migration checklist is freely downloadable and matches the public scope', async ({ page, request }) => {
  await page.goto('/');
  const link = page.locator('#aktarim').getByRole('link', { name: 'Geçiş hazırlık listesini indir', exact: true });
  await expect(link).toHaveAttribute('href', '/rehberler/program-gecis-hazirlik.txt');
  const response = await request.get('/rehberler/program-gecis-hazirlik.txt');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('text/plain');
  const body = await response.text();
  expect(body).toContain('Açılış bakiyesi ile aynı dönemin hareketlerini iki kez hesaba katmayın.');
  expect(body).toContain('Her biçim otomatik desteklenmez.');
  expect(body).toContain(marketing.phoneDisplay);
  const downloadPromise = page.waitForEvent('download');
  await link.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('program-gecis-hazirlik.txt');
});

test('campaign fragments select only known needs, survive reload and preserve canonical SEO', async ({ page }) => {
  for (const [id, name] of [['cari', 'Alacak ve borçlarımı görmek'], ['stok', 'Stok ve satışlarımı düzenlemek'], ['ebelge', 'e-Fatura ve e-Arşiv kullanmak'], ['aktarim', 'Başka programdan geçmek']]) {
    await page.goto(`/#ihtiyac-${id}`);
    await expect(page.getByRole('radio', { name, exact: true })).toBeChecked();
    await page.reload();
    await expect(page.getByRole('radio', { name, exact: true })).toBeChecked();
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${marketing.url}/`);
  }
  await expect(page.locator('#needs-result').getByRole('link', { name: 'Geçiş hazırlık listesini indir', exact: true })).toBeVisible();
  await page.evaluate(() => { location.hash = 'ihtiyac-stok'; });
  await expect(page.getByRole('radio', { name: 'Stok ve satışlarımı düzenlemek' })).toBeChecked();
  await page.goto('/#ihtiyac-invalid');
  await expect(page.getByRole('radio', { name: 'Alacak ve borçlarımı görmek' })).toBeChecked();
});

test('share links exclude query data and show an accessible fallback when clipboard is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value: string) => { (window as any).__sharedLink = value; } } });
  });
  await page.goto('/?utm_source=campaign&email=private-test#ihtiyac-stok');
  await page.getByRole('button', { name: 'Bağlantıyı kopyala', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Bağlantı kopyalandı.');
  const shared = await page.evaluate(() => (window as any).__sharedLink);
  expect(shared).toBe(`${new URL(page.url()).origin}/#ihtiyac-stok`);
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('denied'); } } }); });
  await page.getByRole('button', { name: 'Bağlantıyı kopyala', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Kopyalanamadı.');
  await expect(page.getByRole('link', { name: 'Seçimin bağlantısını aç', exact: true })).toHaveAttribute('href', '/#ihtiyac-stok');
});

test('e-invoice campaign displays the approved total credits and price with a real contact action', async ({ page, request }) => {
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/#efatura-kampanyasi');
    const campaign = page.getByRole('region', { name: 'e-Fatura’ya geçiş kampanyası', exact: true });
    await expect(campaign).toContainText('e-Fatura + e-Arşiv');
    await expect(campaign.locator('.lp-campaign-price')).toHaveText('6.500 ₺');
    await expect(campaign).toContainText('1.000 kontör');
    await expect(campaign).toContainText('Başvuru, hizmet etkinleştirme ve firma bağlantısı ayrıca tamamlanır.');
    await expect(campaign.getByRole('link', { name: 'Kampanya hakkında bilgi alın', exact: true })).toHaveAttribute('href', `tel:${marketing.phone}`);
    await expect(campaign.locator('.lp-campaign-price')).toHaveCSS('color', 'rgb(196, 33, 58)');
    await expect(campaign.getByRole('link', { name: 'Kampanya hakkında bilgi alın', exact: true })).toHaveCSS('color', 'rgb(255, 255, 255)');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(await campaign.innerText()).not.toMatch(/KDV dahil|KDV hariç|son gün|eski fiyat|%\s*\d|sınırsız/i);
  }
  const summary = await (await request.get('/llms.txt')).text();
  expect(summary).toContain('1.000 kontör, 6.500 TL');
});
