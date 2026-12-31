import { test, expect } from './fixtures/adminSession';
import type { Page } from '@playwright/test';

/**
 * CARİ VKN SORGUSU — GERÇEK TARAYICI TESTLERİ (2026-12-04)
 * ========================================================
 * Kapsam (kullanıcı talebi):
 *  A. Başarılı sorgu (ünvan + vergi dairesi + il/ilçe dolar, adres ÖNERİ)
 *  B. Kısmi sonuç (adres yok → açık bilgi, alanlar boş kalmaz/yanlış dolmaz)
 *  C. Servis hatası (kayıt ENGELLENMEZ, sır sızmaz)
 *  D. Ünvan uyuşmazlığı (uyarı görünür, kayıt ENGELLENMEZ)
 *  E. Elle girilmiş alanlar korunur
 *  F. Hızlı VKN değişimi (eski yanıt yeni carinin alanlarına YAZILMAZ)
 */

const TAM = {
  taxpayer: {
    identifier: '1234567890', title: 'ACME TEKNOLOJİ A.Ş.',
    taxOffice: 'BEYOĞLU', address: 'Levent Mah. No:5', city: 'İSTANBUL', district: 'BEŞİKTAŞ',
  },
  source: 'HIZLI', complete: true, errors: [],
};

// 2026-12-05: ücret/önbellek bildirimi (gerçek yanıt sözleşmesi).
const BILLING = { calledProvider: true, fromCache: false, estimatedCredits: 1, note: 'Ücretli sorgu yapıldı; sağlayıcı tarifesi 1 kontör.' };
const CACHE = { source: 'HIZLI', fetchedAt: '2026-12-05T08:00:00.000Z' };

const KISMI = {
  taxpayer: { identifier: '1234567890', title: 'SADE ÜNVAN LTD.' },
  source: 'GIB_LIST', complete: false, errors: [{ source: 'HIZLI', kind: 'AG' }],
};

/** Cari formunu açar ve VKN alanını döndürür. */
async function cariFormu(page: Page, adminSession: { token: string }) {
  await page.addInitScript((t: string) => localStorage.setItem('isbey_token', t), adminSession.token);
  await page.goto('/');
  // Yan menüden Cari (SPA; /cari doğrudan yol DEĞİL)
  await page.locator('aside').getByRole('button', { name: 'Cari', exact: true }).click();
  await page.getByRole('button', { name: /Yeni Cari Kart Ekle/ }).click();
  const dialog = page.getByRole('dialog').first();
  await expect(dialog).toBeVisible({ timeout: 15000 });
  return dialog;
}

const vknAlani = (d: ReturnType<Page['getByRole']>) => d.getByLabel('VKN / TCKN');

test.describe('Cari VKN sorgusu', () => {
  test('A: başarılı sorgu ünvan/vergi dairesi/il/ilçe doldurur, adresi ÖNERİR', async ({ page, adminSession }) => {
    // 2026-12-05: ÜCRETLİ sorgu için sunucu onay belirteci ister.
    await page.route('**/api/customers/tax-id-lookup/consent', r => r.fulfill({ json: { success: true, required: true, consentToken: 'e2e-onay', tariffCredits: 1, message: 'ok' } }));
    await page.route('**/api/customers/tax-id-lookup', r => r.fulfill({ json: { success: true, billing: BILLING, cache: CACHE, ...TAM } }));
    const d = await cariFormu(page, adminSession);

    await vknAlani(d).fill('1234567890');
    await d.getByRole('button', { name: 'Sorgula' }).click();
    // 2026-12-05: Mükellef sorgusu ÜCRETLİ. İlk sorguda onay istenir;
    // testler bu onayı VERİR (aksi hâlde sağlayıcıya hiç çıkılmaz).
    await d.getByRole('button', { name: 'Sorgula (1 kontör)' }).click();

    // Ünvan, vergi dairesi, il, ilçe DOLAR
    await expect(d.getByLabel(/Cari Ünvan \/ Firma Adı/i)).toHaveValue('ACME TEKNOLOJİ A.Ş.');
    await expect(d.getByLabel(/Vergi Dairesi/i)).toHaveValue('BEYOĞLU');
    await expect(d.getByLabel(/^İl$/i)).toHaveValue('İSTANBUL');
    await expect(d.getByLabel(/İlçe/i)).toHaveValue('BEŞİKTAŞ');

    // Sokak adresi DOĞRUDAN YAZILMAZ — öneri olarak görünür
    await expect(d.getByLabel('Açık Adres')).toHaveValue('');
    const oneri = d.getByRole('group', { name: 'Adres önerisi' });
    await expect(oneri).toBeVisible();
    await expect(oneri).toContainText('Levent Mah. No:5');

    // Kullanıcı kabul ederse aktarılır
    await oneri.getByRole('button', { name: 'Adresi aktar' }).click();
    await expect(d.getByLabel('Açık Adres')).toHaveValue('Levent Mah. No:5');
    await expect(oneri).toHaveCount(0);
  });

  test('B: kısmi sonuç — eksik alanlar adıyla bildirilir, uydurulmaz', async ({ page, adminSession }) => {
    await page.route('**/api/customers/tax-id-lookup/consent', r => r.fulfill({ json: { success: true, required: true, consentToken: 'e2e-onay', tariffCredits: 1, message: 'ok' } }));
    await page.route('**/api/customers/tax-id-lookup', r => r.fulfill({ json: { success: true, billing: BILLING, cache: CACHE, ...KISMI } }));
    const d = await cariFormu(page, adminSession);

    await vknAlani(d).fill('1234567890');
    await d.getByRole('button', { name: 'Sorgula' }).click();
    // 2026-12-05: Mükellef sorgusu ÜCRETLİ. İlk sorguda onay istenir;
    // testler bu onayı VERİR (aksi hâlde sağlayıcıya hiç çıkılmaz).
    await d.getByRole('button', { name: 'Sorgula (1 kontör)' }).click();

    await expect(d.getByLabel(/Cari Ünvan \/ Firma Adı/i)).toHaveValue('SADE ÜNVAN LTD.');
    await expect(d.getByText(/adres.*elle girin|kaynakta yok/i)).toBeVisible();
    // Uydurma yok
    await expect(d.getByLabel(/Vergi Dairesi/i)).toHaveValue('');
    await expect(d.getByLabel('Açık Adres')).toHaveValue('');
  });

  test('C: servis hatası kaydı engellemez ve sır sızdırmaz', async ({ page, adminSession }) => {
    await page.route('**/api/customers/tax-id-lookup/consent', r => r.fulfill({ json: { success: true, required: true, consentToken: 'e2e-onay', tariffCredits: 1, message: 'ok' } }));
    await page.route('**/api/customers/tax-id-lookup', r => r.fulfill({
      status: 502,
      json: { success: false, message: 'GİB e-Fatura kaydı sorgulanamadı. Lütfen tekrar deneyin.' },
    }));
    const d = await cariFormu(page, adminSession);

    await vknAlani(d).fill('1234567890');
    await d.getByRole('button', { name: 'Sorgula' }).click();
    // 2026-12-05: Mükellef sorgusu ÜCRETLİ. İlk sorguda onay istenir;
    // testler bu onayı VERİR (aksi hâlde sağlayıcıya hiç çıkılmaz).
    await d.getByRole('button', { name: 'Sorgula (1 kontör)' }).click();

    const uyari = d.getByRole('alert');
    await expect(uyari).toContainText(/sorgulanamadı/i);
    // Sır/ ham servis yanıtı sızmaz
    const metin = await d.innerText();
    expect(metin).not.toMatch(/Bearer|secretKey|password|token=|stack|at Object\./i);

    // Form hâlâ kullanılabilir: elle doldurup kayıt denenebilir
    await expect(d.getByLabel(/Cari Ünvan \/ Firma Adı/i)).toBeEditable();
    await expect(d.getByRole('button', { name: /Kaydet/ })).toBeEnabled();
  });

  test('D: ünvan uyuşmazlığı uyarır ama kaydı ENGELLEMEZ', async ({ page, adminSession }) => {
    // 2026-12-05: ÜCRETLİ sorgu için sunucu onay belirteci ister.
    await page.route('**/api/customers/tax-id-lookup/consent', r => r.fulfill({ json: { success: true, required: true, consentToken: 'e2e-onay', tariffCredits: 1, message: 'ok' } }));
    await page.route('**/api/customers/tax-id-lookup', r => r.fulfill({ json: { success: true, billing: BILLING, cache: CACHE, ...TAM } }));
    await page.route('**/api/customers', r => r.request().method() === 'POST'
      ? r.fulfill({ json: { success: true, customer: { id: 'c1' }, message: 'Cari kart başarıyla kaydedildi.' } })
      : r.fallback());
    const d = await cariFormu(page, adminSession);

    await d.getByLabel('Telefon', { exact: true }).fill('05551112233');
    await vknAlani(d).fill('1234567890');
    await d.getByRole('button', { name: 'Sorgula' }).click();
    // 2026-12-05: Mükellef sorgusu ÜCRETLİ. İlk sorguda onay istenir;
    // testler bu onayı VERİR (aksi hâlde sağlayıcıya hiç çıkılmaz).
    await d.getByRole('button', { name: 'Sorgula (1 kontör)' }).click();
    await expect(d.getByLabel(/Cari Ünvan \/ Firma Adı/i)).toHaveValue('ACME TEKNOLOJİ A.Ş.');

    // Kullanıcı resmî ünvandan FARKLI yazar
    await d.getByLabel(/Cari Ünvan \/ Firma Adı/i).fill('Kendi Yazdigim Unvan');

    // Uyarı GÖRÜNÜR
    await expect(d.getByText(/GİB kaydındaki ünvan/i)).toBeVisible();
    // Ama kaydet düğmesi AKTİF ve istek gider
    await d.getByRole('button', { name: /Kaydet/ }).click();
    await expect(page.getByText(/başarıyla kaydedildi/i)).toBeVisible({ timeout: 10000 });
  });

  test('E: elle girilmiş alanlar korunur', async ({ page, adminSession }) => {
    // 2026-12-05: ÜCRETLİ sorgu için sunucu onay belirteci ister.
    await page.route('**/api/customers/tax-id-lookup/consent', r => r.fulfill({ json: { success: true, required: true, consentToken: 'e2e-onay', tariffCredits: 1, message: 'ok' } }));
    await page.route('**/api/customers/tax-id-lookup', r => r.fulfill({ json: { success: true, billing: BILLING, cache: CACHE, ...TAM } }));
    const d = await cariFormu(page, adminSession);

    // Kullanıcı ÖNCE elle doldurur
    await d.getByLabel(/Cari Ünvan \/ Firma Adı/i).fill('ELLE GIRILEN UNVAN');
    await d.getByLabel(/Vergi Dairesi/i).fill('KADIKÖY');
    await d.getByLabel(/^İl$/i).fill('ANKARA');
    await d.getByLabel('Açık Adres').fill('Elle girilen sokak 1');

    await vknAlani(d).fill('1234567890');
    await d.getByRole('button', { name: 'Sorgula' }).click();
    // 2026-12-05: Mükellef sorgusu ÜCRETLİ. İlk sorguda onay istenir;
    // testler bu onayı VERİR (aksi hâlde sağlayıcıya hiç çıkılmaz).
    await d.getByRole('button', { name: 'Sorgula (1 kontör)' }).click();
    await expect(d.getByRole('group', { name: 'Adres önerisi' })).toBeVisible();

    // HİÇBİR alan ezilmedi
    await expect(d.getByLabel(/Cari Ünvan \/ Firma Adı/i)).toHaveValue('ELLE GIRILEN UNVAN');
    await expect(d.getByLabel(/Vergi Dairesi/i)).toHaveValue('KADIKÖY');
    await expect(d.getByLabel(/^İl$/i)).toHaveValue('ANKARA');
    await expect(d.getByLabel('Açık Adres')).toHaveValue('Elle girilen sokak 1');

    // "Adresi aktar" bile dolu alanı ezmez
    await d.getByRole('group', { name: 'Adres önerisi' }).getByRole('button', { name: 'Adresi aktar' }).click();
    await expect(d.getByLabel('Açık Adres')).toHaveValue('Elle girilen sokak 1');
  });

  test('F: hızlı VKN değişimi — eski yanıt yeni cariye yazılmaz', async ({ page, adminSession }) => {
    let cozumle: (v: unknown) => void = () => {};
    await page.route('**/api/customers/tax-id-lookup/consent', r => r.fulfill({ json: { success: true, required: true, consentToken: 'e2e-onay', tariffCredits: 1, message: 'ok' } }));
    await page.route('**/api/customers/tax-id-lookup', async r => {
      const govde = r.request().postDataJSON() as { taxNumber: string };
      if (govde.taxNumber === '1234567890') {
        // İLK istek: yavaş — kullanıcı bu arada VKN'yi değiştirecek
        await new Promise<void>(res => { cozumle = () => res(); });
        return r.fulfill({ json: { success: true, ...TAM } });
      }
      return r.fulfill({ json: { success: true, taxpayer: { identifier: govde.taxNumber, title: 'IKINCI FIRMA A.Ş.' }, source: 'GIB_LIST', complete: false, errors: [] } });
    });
    const d = await cariFormu(page, adminSession);

    await vknAlani(d).fill('1234567890');
    await d.getByRole('button', { name: 'Sorgula' }).click();
    // 2026-12-05: Mükellef sorgusu ÜCRETLİ. İlk sorguda onay istenir;
    // testler bu onayı VERİR (aksi hâlde sağlayıcıya hiç çıkılmaz).
    await d.getByRole('button', { name: 'Sorgula (1 kontör)' }).click();

    // Sorgu sürerken VKN'yi değiştir
    await vknAlani(d).fill('9876543210');
    // Şimdi eski isteği serbest bırak
    cozumle();

    // Eski yanıtın ünvanı forma YAZILMAMALI
    await page.waitForTimeout(1500);
    await expect(d.getByLabel(/Cari Ünvan \/ Firma Adı/i)).not.toHaveValue('ACME TEKNOLOJİ A.Ş.');
    await expect(d.getByLabel(/Vergi Dairesi/i)).toHaveValue('');
    // Eski öneri de görünmemeli
    await expect(d.getByRole('group', { name: 'Adres önerisi' })).toHaveCount(0);
  });
});
