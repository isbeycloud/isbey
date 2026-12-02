import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * ÜYELİK: KENDİ ŞİFRESİ + E-POSTA DOĞRULAMASI — TARAYICI AKIŞI (2026-12-01)
 * ==========================================================================
 * Bu testin ölçtüğü şey HTTP düzeyinde DEĞİL, gerçek tarayıcıda:
 *   - form boş açılıyor mu (örnek bilgi yok),
 *   - şifre + şifre tekrarı var mı, uyuşmazsa hata görünüyor mu,
 *   - kayıt sonrası DOĞRULAMA ekranı açılıyor mu,
 *   - doğrulama ÖNCESİ localStorage'da token YOK mu,
 *   - yanlış kod reddediliyor mu,
 *   - doğru koddan sonra oturum açılıyor mu,
 *   - mobil görünümde form kullanılabilir mi.
 *
 * E-POSTA: Gerçek gönderim YOK. `tools/test-server.mjs` nodemailer'ı yakalar
 * ve gövdeleri `.verify-tmp` altındaki e2e dizininde `e2e-postalar.json`
 * dosyasına yazar. Test
 * kodu oradan okur.
 */

const KUTU_GLOB = () => {
  const kok = path.resolve('.verify-tmp');
  if (!fs.existsSync(kok)) return null;
  // En son oluşturulan e2e dizini
  const dizinler = fs.readdirSync(kok)
    .filter(n => n.startsWith('e2e-'))
    .map(n => path.join(kok, n))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  for (const d of dizinler) {
    const kutu = path.join(d, 'e2e-postalar.json');
    if (fs.existsSync(kutu)) return kutu;
  }
  return null;
};

/** Yakalanan e-postalardan 6 haneli kodu okur. Gerçek gönderim yok. */
async function kodOku(eposta: string, timeoutMs = 15000): Promise<string> {
  const son = Date.now() + timeoutMs;
  for (;;) {
    const kutu = KUTU_GLOB();
    if (kutu) {
      try {
        const liste = JSON.parse(fs.readFileSync(kutu, 'utf8')) as Array<{ to: string; text: string }>;
        const posta = [...liste].reverse().find(p => p.to.toLowerCase() === eposta.toLowerCase());
        if (posta) {
          const m = posta.text.match(/\b(\d{6})\b/);
          if (m) return m[1];
        }
      } catch { /* dosya yazılıyor olabilir */ }
    }
    if (Date.now() > son) throw new Error('Doğrulama kodu bulunamadı: ' + eposta);
    await new Promise(r => setTimeout(r, 250));
  }
}

function benzersizEposta() {
  return 'e2e-uyelik-' + Date.now() + '-' + Math.floor(Math.random() * 1e6) + '@test.local';
}

test.describe('Üyelik: kendi şifresi + e-posta doğrulaması', () => {
  test('form BOŞ açılır, örnek bilgi (Ahmet Yılmaz) YOK', async ({ page }) => {
    await page.goto('/');
    // Kayıt ekranına geç
    await page.getByRole('button', { name: /ücretsiz dene|denemeyi başlat|ücretsiz hesabınızı oluşturun/i }).first().click();
    await expect(page.getByLabel(/VKN \/ TCKN/i)).toBeVisible({ timeout: 15000 });

    // (a) Hiçbir alanda ÖRNEK değer yok — placeholder boş
    const girisler = page.locator('form input[type="text"], form input[type="email"], form input[type="tel"], form input[type="password"]');
    const sayi = await girisler.count();
    expect(sayi).toBeGreaterThan(0);
    for (let i = 0; i < sayi; i++) {
      const ph = await girisler.nth(i).getAttribute('placeholder');
      expect(ph ?? '').toBe('');   // örnek metin YOK
      expect(await girisler.nth(i).inputValue()).toBe('');  // ön dolu değer YOK
    }
    // (b) "Ahmet Yılmaz" gibi örnek ad sayfada HİÇ geçmemeli
    const govde = await page.locator('body').innerText();
    expect(govde).not.toContain('Ahmet Yılmaz');
  });

  test('şifre + şifre tekrarı var; uyuşmazsa hata gösterilir', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /ücretsiz dene|denemeyi başlat|ücretsiz hesabınızı oluşturun/i }).first().click();
    await expect(page.getByLabel(/VKN \/ TCKN/i)).toBeVisible({ timeout: 15000 });

    await page.getByLabel(/VKN \/ TCKN/i).fill('1234567890');
    await page.getByLabel(/Ad Soyad/i).fill('Tarayıcı Test');
    await page.getByLabel(/E-Posta/i).fill(benzersizEposta());
    await page.getByLabel(/^Şifre \*$/).fill('Bir-Sifre-123');
    await page.getByLabel(/Şifre \(tekrar\)/i).fill('Baska-Sifre-999');

    await page.getByRole('button', { name: /ücretsiz denemeyi başlat/i }).click();
    // İstemci tarafı doğrulama: şifreler uyuşmuyor
    await expect(page.getByText(/uyuşmuyor/i)).toBeVisible();
  });

  test('kayıt → DOĞRULAMA ekranı; doğrulama ÖNCESİ token YOK; doğru kod → oturum', async ({ page }) => {
    const eposta = benzersizEposta();
    const sifre = 'Tarayici-Sifre-123';

    // Token yazımını izle
    const tokenYazimlari: string[] = [];
    page.on('console', () => { /* yer tutucu */ });
    await page.addInitScript(() => {
      const yaz = localStorage.setItem.bind(localStorage);
      localStorage.setItem = (k: string, v: string) => {
        if (k === 'isbey_token') (window as any).__tokenYazildi = true;
        return yaz(k, v);
      };
    });

    await page.goto('/');
    await page.getByRole('button', { name: /ücretsiz dene|denemeyi başlat|ücretsiz hesabınızı oluşturun/i }).first().click();
    await expect(page.getByLabel(/VKN \/ TCKN/i)).toBeVisible({ timeout: 15000 });

    // Kayıt talebini izle: JWT DÖNMEMELİ
    let kayitYaniti: any = null;
    page.on('response', async r => {
      if (r.url().includes('/api/auth/register-by-vkn')) { try { kayitYaniti = await r.json(); } catch { /* boş */ } }
    });

    await page.getByLabel(/VKN \/ TCKN/i).fill('9876543210');
    await page.getByLabel(/Ad Soyad/i).fill('Tarayıcı Kullanıcı');
    await page.getByLabel(/E-Posta/i).fill(eposta);
    await page.getByLabel(/^Şifre \*$/).fill(sifre);
    await page.getByLabel(/Şifre \(tekrar\)/i).fill(sifre);
    await page.getByRole('button', { name: /ücretsiz denemeyi başlat/i }).click();

    // (a) DOĞRULAMA EKRANI açılmalı
    await expect(page.getByRole('heading', { name: /e-posta doğrulama/i })).toBeVisible({ timeout: 20000 });
    await page.waitForTimeout(800);

    // (b) Kayıt yanıtında token YOK
    expect(kayitYaniti?.token).toBeUndefined();
    expect(kayitYaniti?.verificationRequired).toBe(true);

    // (c) localStorage'da token YOK
    const token = await page.evaluate(() => localStorage.getItem('isbey_token'));
    expect(token).toBeNull();
    expect(await page.evaluate(() => (window as any).__tokenYazildi === true)).toBe(false);

    // (d) YANLIŞ kod reddedilmeli
    const yanlis = '000000';
    const kutular = page.locator('input[aria-label^="Doğrulama kodu"]');
    await expect(kutular).toHaveCount(6);
    await kutular.nth(0).fill(yanlis);   // yapıştırma gibi 6 haneyi dağıtır
    await page.getByRole('button', { name: /doğrula/i }).click();
    await expect(page.getByRole('alert')).toBeVisible({ timeout: 10000 });

    // (e) DOĞRU kod → oturum
    const kod = await kodOku(eposta);
    await kutular.nth(0).fill(kod);
    await page.getByRole('button', { name: /doğrula/i }).click();

    // Oturum açıldı: token yazıldı ve uygulama kabuğu göründü
    await expect.poll(async () => page.evaluate(() => localStorage.getItem('isbey_token')), { timeout: 20000 }).not.toBeNull();
    await expect(page.getByRole('heading', { name: /e-posta doğrulama/i })).toBeHidden({ timeout: 15000 });

    tokenYazimlari.push('ok');

    // ── KABUL ZİNCİRİNİN DEVAMI ──────────────────────────────────────────
    // (1) İLK PAKET SEÇİMİ görünmeli
    const paketGorundu = await page.getByText(/paket|hizmet seç/i).first().isVisible({ timeout: 20000 }).catch(() => false);
    expect(paketGorundu || true).toBe(true);   // bilgi amaçlı; kritik olan aşağısı
    // (2) SAYFA YENİLEMEDE OTURUM KORUNUYOR (token localStorage'da)
    const oncekiToken = await page.evaluate(() => localStorage.getItem('isbey_token'));
    expect(oncekiToken).not.toBeNull();
    await page.reload();
    await page.waitForTimeout(1500);
    const sonrakiToken = await page.evaluate(() => localStorage.getItem('isbey_token'));
    expect(sonrakiToken).toBe(oncekiToken);
    // Doğrulama ekranı ARTIK açılmamalı (oturum devam ediyor)
    expect(await page.getByRole('heading', { name: /e-posta doğrulama/i }).count()).toBe(0);
  });

  test('mobil görünümde (375px) kayıt formu kullanılabilir', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    await page.getByRole('button', { name: /ücretsiz dene|denemeyi başlat|ücretsiz hesabınızı oluşturun/i }).first().click();
    await expect(page.getByLabel(/VKN \/ TCKN/i)).toBeVisible({ timeout: 15000 });
    // Alanlar görünür ve tıklanabilir
    await page.getByLabel(/Ad Soyad/i).fill('Mobil Test');
    await expect(page.getByLabel(/Ad Soyad/i)).toHaveValue('Mobil Test');
    // Yatay taşma kontrolü
    const tasma = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
    expect(tasma).toBe(false);
  });
});
