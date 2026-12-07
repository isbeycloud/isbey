import { utils as excel, write as writeWorkbook } from 'xlsx';
import { test, expect } from './fixtures/adminSession';

/**
 * BANKA EKSTRESİ AKTARIMI — TARAYICI AKIŞI (2026-12-07)
 * ====================================================
 * Gerçek uygulama, gerçek uçlar. Sentetik ekstre; canlı banka bağlantısı YOK.
 *
 *  T1 CSL ekstre: kolon eşleme → önizleme → mutabakat → onay → hareket yazıldı.
 *  T2 Mükerrer dosya: aynı ekstre ikinci kez → yazma yok, açık uyarı.
 *  T3 Bakiye farkı: uyarı gösterilir, onay düğmesi AÇIK kalır (engellenmez).
 *  T4 XLSX ekstre: tarih hücresi, borç/alacak kolonları, sayfa seçimi.
 *  T5 Aynı panel banka modülünde de açılır (tek bileşen, iki yer).
 */

async function bankAccount(request: any, headers: Record<string, string>, suffix: string) {
  const created = await request.post('/api/v1/banks', { headers, data: {
    bankName: 'Ekstre Test Bankası', accountName: `Ekstre Hesap ${suffix}`, currency: 'TRY', openingBalance: 0,
  } });
  expect(created.ok()).toBeTruthy();
  const { bankAccount: account } = await created.json();
  return account as { id: string; bankName: string; accountName: string };
}

const HEADER = ['Tarih', 'Açıklama', 'Referans', 'Borç', 'Alacak', 'Bakiye'];
const satir = (tarih: string, aciklama: string, ref: string, borc: string, alacak: string, bakiye: string) =>
  [tarih, aciklama, ref, borc, alacak, bakiye];

/** Bakiye 1.000,00 açılıştan tutarlı ilerler. */
const ekstre = (suffix: string) => [
  HEADER,
  satir('01.12.2026', 'HAVALE GELEN FATURA NO: FTR' + suffix, 'DK-1', '', '1.000,00', '2.000,00'),
  satir('02.12.2026', 'BANKA MASRAFI', 'DK-2', '25,50', '', '1.974,50'),
  satir('03.12.2026', 'HAVALE GIDEN TEDARİKÇİ ÖDEMESİ', 'DK-3', '200,00', '', '1.774,50'),
  satir('04.12.2026', 'POS TAHSİLATI', 'DK-4', '', '774,50', '2.549,00'),
];

test('ekstre aktarımı: önizleme, mutabakat ve onaylı yazma', async ({ page, request, adminSession }) => {
  const headers = { Authorization: 'Bearer ' + adminSession.token };
  const suffix = Date.now().toString().slice(-9);
  const account = await bankAccount(request, headers, suffix);

  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await page.getByRole('button', { name: 'Programdan Geçiş', exact: true }).click();

  const panel = page.getByTestId('statement-migration-panel');
  await expect(panel).toBeVisible();
  await panel.getByLabel('Banka hesabı', { exact: false }).selectOption(account.id);

  const csv = ekstre(suffix).map(row => row.join(';')).join('\n');
  await panel.locator('input[type=file]').setInputFiles({
    name: 'ekstre.csv', mimeType: 'text/csv', buffer: Buffer.from(csv),
  });

  const previewResponse = page.waitForResponse(r => r.url().endsWith('/api/transfer/statement/preview'));
  await panel.getByRole('button', { name: 'Önizle', exact: true }).click();
  const preview = await previewResponse;
  expect(preview.status()).toBe(200);

  const body = page.getByTestId('statement-transfer-preview');
  await expect(body).toBeVisible();
  // Mutabakat satırı: açılış 1.000,00 · giriş 1.774,50 · çıkış 225,50 · fark 0,00
  await expect(body.getByRole('cell', { name: '1.000,00', exact: true }).first()).toBeVisible();
  await expect(body.getByRole('cell', { name: '1.774,50', exact: true }).first()).toBeVisible();
  await expect(body.getByRole('cell', { name: '225,50', exact: true }).first()).toBeVisible();
  // Sınıflandırma: masraf satırı "Masraf/komisyon" olarak görünür.
  await expect(body.getByText('Masraf/komisyon').first()).toBeVisible();

  const applyResponse = page.waitForResponse(r => r.url().endsWith('/api/transfer/statement/apply'));
  await body.getByRole('button', { name: /Satırı Onayla ve Aktar/ }).click();
  const applied = await applyResponse;
  expect(applied.status()).toBe(200);
  const payload = await applied.json();
  expect(payload.written).toHaveLength(4);

  // Sonuç paneli gerçek sayıları gösterir.
  await expect(page.getByRole('status').filter({ hasText: 'banka hareketi yazıldı' })).toBeVisible();

  // Yazma DİSKTE: hesabın hareketleri API'de görünür ve bakiye hareketlerden hesaplanır.
  const list = await request.get(`/api/banks/transactions?bankAccountId=${account.id}`, { headers });
  expect(list.ok()).toBeTruthy();
  const { transactions } = await list.json();
  expect(transactions.length).toBe(4);
  const hesap = (await (await request.get('/api/banks', { headers })).json())
    .bankAccounts.find((b: { id: string }) => b.id === account.id);
  expect(hesap.balance).toBe(1549);
});

test('ekstre aktarımı: aynı dosya ikinci kez yazılmaz', async ({ page, request, adminSession }) => {
  const headers = { Authorization: 'Bearer ' + adminSession.token };
  const suffix = Date.now().toString().slice(-9);
  const account = await bankAccount(request, headers, suffix);

  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await page.getByRole('button', { name: 'Programdan Geçiş', exact: true }).click();
  const panel = page.getByTestId('statement-migration-panel');
  await panel.getByLabel('Banka hesabı', { exact: false }).selectOption(account.id);
  await panel.locator('input[type=file]').setInputFiles({
    name: 'ekstre.csv', mimeType: 'text/csv',
    buffer: Buffer.from(ekstre(suffix).map(row => row.join(';')).join('\n')),
  });

  // Revizyon hash'i GÖVDENİN tamamına bağlıdır; bu yüzden önizleme de aynı
  // gövdeyle API'den alınır (panel gövdesi T1'de ayrıca sınanıyor).
  const govde = {
    columns: HEADER, rows: ekstre(suffix).slice(1),
    map: { date: 0, description: 1, reference: 2, debit: 3, credit: 4, balance: 5 },
    bankAccountId: account.id as string, transferDate: '2026-12-01', currency: 'TRY', overrides: [],
  };
  const onizleme = await request.post('/api/transfer/statement/preview', { headers, data: govde });
  expect(onizleme.ok()).toBeTruthy();
  const revision = (await onizleme.json()).revision as string;
  expect(revision).toBeTruthy();

  const first = await request.post('/api/transfer/statement/apply', { headers, data: { ...govde, revision } });
  const firstBody = await first.json();
  expect(first.ok(), JSON.stringify(firstBody)).toBeTruthy();
  expect(firstBody.written).toHaveLength(4);

  const second = await request.post('/api/transfer/statement/apply', { headers, data: { ...govde, revision } });
  expect(second.status()).toBe(409);
  expect((await second.json()).code).toBe('DUPLICATE_IMPORT');

  // Hareket sayısı DEĞİŞMEDİ.
  const list = await request.get(`/api/banks/transactions?bankAccountId=${account.id}`, { headers });
  expect((await list.json()).transactions).toHaveLength(4);
});

test('ekstre aktarımı: bakiye farkı uyarır ama aktarımı engellemez', async ({ page, request, adminSession }) => {
  const headers = { Authorization: 'Bearer ' + adminSession.token };
  const suffix = Date.now().toString().slice(-9);
  const account = await bankAccount(request, headers, suffix);

  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await page.getByRole('button', { name: 'Programdan Geçiş', exact: true }).click();
  const panel = page.getByTestId('statement-migration-panel');
  await panel.getByLabel('Banka hesabı', { exact: false }).selectOption(account.id);

  // İkinci satırın bakiyesi kendi etkisiyle çelişir → 51,00 fark.
  const bozuk = [HEADER,
    satir('10.12.2026', 'HAVALE GELEN FATURA NO: FTR' + suffix, 'DK-20', '', '500,00', '3.049,00'),
    satir('10.12.2026', 'HAVALE GELEN FATURA NO: FTR' + suffix, 'DK-21', '', '100,00', '3.200,00'),
  ];
  await panel.locator('input[type=file]').setInputFiles({
    name: 'ekstre.csv', mimeType: 'text/csv', buffer: Buffer.from(bozuk.map(row => row.join(';')).join('\n')),
  });
  await panel.getByRole('button', { name: 'Önizle', exact: true }).click();

  const body = page.getByTestId('statement-transfer-preview');
  await expect(body.getByRole('alert').filter({ hasText: /fark var/ })).toBeVisible();
  await expect(body.getByText('Bakiye mutabakatı tutmuyor. Onaylarsanız aktarım yapılır', { exact: false })).toBeVisible();
  // ENGELLENMEZ: onay düğmesi açık.
  const onay = body.getByRole('button', { name: /Satırı Onayla ve Aktar/ });
  await expect(onay).toBeEnabled();
  await expect(onay).toHaveText(/2 Satırı/);
});

test('ekstre aktarımı: XLSX dosyası, sayfa seçimi ve tarih hücresi', async ({ page, request, adminSession }) => {
  const headers = { Authorization: 'Bearer ' + adminSession.token };
  const suffix = Date.now().toString().slice(-9);
  const account = await bankAccount(request, headers, suffix);

  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Ayarlar', exact: true }).click();
  await page.getByRole('button', { name: 'Programdan Geçiş', exact: true }).click();
  const panel = page.getByTestId('statement-migration-panel');
  await panel.getByLabel('Banka hesabı', { exact: false }).selectOption(account.id);

  const workbook = excel.book_new();
  excel.book_append_sheet(workbook, excel.aoa_to_sheet([['Bu sayfa boş.']]), 'Açıklama');
  const ekstreSheet = excel.aoa_to_sheet([
    HEADER,
    ['', 'HAVALE GELEN FATURA NO: FTR' + suffix, 'DK-1', '', '1.000,00', '2.000,00'],
    ['', 'BANKA MASRAFI', 'DK-2', '25,50', '', '1.974,50'],
  ]);
  // Tarih gerçek Excel tarih hücresi (seri no + biçim) — metin değil.
  const serial = (Date.UTC(2026, 11, 1) - Date.UTC(1899, 11, 30)) / 86400000;
  ekstreSheet.A2 = { t: 'n', v: serial, z: 'dd/mm/yyyy' };
  ekstreSheet.A3 = { t: 'n', v: serial + 1, z: 'dd/mm/yyyy' };
  excel.book_append_sheet(workbook, ekstreSheet, 'Ekstre');

  await panel.locator('input[type=file]').setInputFiles({
    name: 'ekstre.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: writeWorkbook(workbook, { type: 'buffer', bookType: 'xlsx', compression: true }),
  });
  await panel.getByRole('combobox', { name: 'Çalışma sayfası' }).selectOption({ label: 'Ekstre' });

  await panel.getByRole('button', { name: 'Önizle', exact: true }).click();
  const body = page.getByTestId('statement-transfer-preview');
  await expect(body).toBeVisible();
  // Excel tarih hücreleri ISO güne çevrildi.
  await expect(body.getByRole('cell', { name: '2026-12-01', exact: true })).toBeVisible();
  await expect(body.getByRole('cell', { name: '2026-12-02', exact: true })).toBeVisible();
  // Açılış 1.000, mutabakat tutuyor.
  await expect(body.getByRole('cell', { name: '1.000,00', exact: true }).first()).toBeVisible();
});

test('ekstre aktarımı banka modülünde de açılır', async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  // Banka modülü: "Nakit / POS" sekmesi → "Banka Hesapları" → "Ekstre Aktarımı".
  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'Nakit / POS', exact: true }).click();
  await page.getByRole('navigation', { name: 'Nakit yönetimi bölümleri' })
    .getByRole('button', { name: 'Ekstre Aktarımı', exact: true }).click();
  const panel = page.getByTestId('statement-migration-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: /Banka Ekstresi Aktarımı/ })).toBeVisible();
});
