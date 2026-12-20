import { test, expect } from './fixtures/adminSession';
import { standardDocumentXslt } from '../server/services/ubl/standardDocumentXslt';
import { parseUblDocument } from '../server/services/ubl/ublParser';

test('Hızlı Bilişim opens both invoice directions, downloads original XML and exposes the transfer workspace', async ({ page, adminSession }) => {
  const uuid = 'aa58f0cc-4128-46d9-aa2d-e81bd9f38b7e';
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.addInitScript(() => Object.defineProperty(window, 'XSLTProcessor', { value: undefined, configurable: true }));
  await page.route('**/api/v1/e-documents/provider-list/**', route => {
    const path = new URL(route.request().url()).pathname;
    const number = path.includes('incoming-invoice') ? 'GELEN-01' : 'GIDEN-01';
    if (path.endsWith('/visual')) return route.fulfill({ json: {
      success: true, renderedBy: 'client', documentNumber: number, templateSource: 'embedded', xmlSource: 'provider',
      xml: `<Invoice><ID>${number}</ID></Invoice>`,
      xslt: '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><xsl:message terminate="yes">Dönüşüm durdu</xsl:message></xsl:template></xsl:stylesheet>',
      standardXslt: standardDocumentXslt, fallbackHtml: '<html><body>Hazır HTML</body></html>',
    } });
    return route.fulfill({ json: { success: true, environment: 'TEST', documents: [{ uuid, number, date: '2026-11-19', counterparty: 'Test cari', status: 'SENT' }] } });
  });
  await page.goto('/');
  const sidebar = page.locator('aside');
  await sidebar.getByRole('button', { name: 'Hızlı Bilişim', exact: true }).click();
  const links = sidebar.getByRole('navigation', { name: 'Hızlı Bilişim işlemleri' });
  for (const [direction, number] of [['Giden', 'GIDEN-01'], ['Gelen', 'GELEN-01']]) {
    await links.getByRole('button', { name: `${direction} e-Faturalar`, exact: true }).click();
    await page.getByRole(direction === 'Giden' ? 'listitem' : 'row').filter({ hasText: number }).getByRole('button', { name: 'Görüntüle' }).click();
    const modal = page.getByRole('dialog', { name: `Fatura ${number}` });
    const preview = modal.frameLocator('iframe');
    await expect(preview.getByRole('heading', { name: 'Fatura' })).toBeVisible();
    await expect(preview.getByText(number, { exact: true })).toBeVisible();
    await expect(modal.getByText('Standart XSLT', { exact: true })).toBeVisible();
    await expect(preview.getByText('Hazır HTML')).toHaveCount(0);
    await expect(modal.getByRole('button', { name: 'Yazdır', exact: true })).toBeEnabled();
    const download = page.waitForEvent('download');
    await modal.getByRole('button', { name: 'XML İndir' }).click();
    expect((await download).suggestedFilename()).toBe(`${number}.xml`);
    await modal.getByRole('button', { name: 'Kapat', exact: true }).click();
  }
  await links.getByRole('button', { name: 'Toplu Fatura Aktarımı' }).click();
  const workspace = page.getByRole('region', { name: 'Toplu Fatura Aktarımı' });
  await expect(workspace.getByRole('row').filter({ hasText: 'GELEN-01' })).toBeVisible();
  const directionTabs = workspace.getByRole('navigation', { name: 'Fatura aktarım yönü' });
  await directionTabs.getByRole('button', { name: 'Giden', exact: true }).click();
  await expect(workspace.getByRole('listitem').filter({ hasText: 'GIDEN-01' })).toBeVisible();
  await workspace.getByRole('button', { name: 'Otomatik Toplu Aktarım', exact: true }).click();
  await expect(workspace.getByRole('button', { name: 'Entegratörden Çek ve Önizle' })).toBeVisible();
  await workspace.getByLabel('Yön').selectOption('outgoing');
  await expect(workspace.getByRole('heading', { name: 'Giden e-Faturaları ERP’ye aktar' })).toBeVisible();
});

for (const direction of ['outgoing', 'incoming'] as const) {
  test(`Toplu fatura aktarımı eksik cari ve ürünü eşleştirir (${direction})`, async ({ page, adminSession }) => {
    const uuid = 'aa58f0cc-4128-46d9-aa2d-e81bd9f38b7e';
    const id = direction === 'outgoing' ? uuid : 'incoming-matching';
    const pendingId = 'aa58f0cc-4128-46d9-aa2d-e81bd9f38b7f';
    const revision = 'a'.repeat(64);
    const buyer = { taxNumber: '1234567892', title: 'Belgedeki Cari', issue: 'Cari eşleşmedi' };
    const line = { lineNo: '1', unit: 'Adet', code: 'DIS-1', name: 'Belgedeki Ürün', issue: 'Ürün eşleşmedi' };
    const selectedMatches = { customerId: 'picked-customer', lines: [{ lineNo: '1', productId: 'picked-product' }] };
    const pending = { id, number: 'BULK-01', supplier: buyer.title, date: '2026-11-19', currency: 'TRY', declared: 120,
      computed: null, state: 'review', revision: null, issue: 'Eşleştirme gerekli', suggestion: '',
      matching: { party: buyer, lines: [line] } };
    const second = { ...pending, id: pendingId, number: 'BULK-02' };
    await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
    await page.route('**/api/v1/e-documents/provider-list/outgoing-invoice*', route => route.fulfill({ json: {
      success: true, environment: 'PRODUCTION', transferEnabled: true, documents: [pending, second].map(row => ({
        uuid: row.id, number: row.number, date: row.date, counterparty: buyer.title, lineCount: 1, status: 'DELIVERED',
        payment: { amount: 120, currency: 'TRY' }, transfer: { state: 'ready' },
      })),
    } }));
    await page.route('**/api/v1/e-documents/incoming/bulk-preview?*', route =>
      route.fulfill({ json: { success: true, data: [pending], total: 1, pageSize: 20 } }));
    await page.route('**/api/customers?search=*', route => route.fulfill({ json: { success: true, customers: [
      { id: 'wrong-customer', title: 'Farklı VKN', code: 'CAR-00', taxNumber: '1234567899', active: true, currency: 'TRY' },
      { id: selectedMatches.customerId, title: 'Mevcut Cari', code: 'CAR-01', active: true, currency: 'TRY' },
    ] } }));
    await page.route('**/api/products?search=*', route => route.fulfill({ json: { success: true, products: [
      { id: 'wrong-product', name: 'Kilo Kartı', code: 'STK-00', active: true, unit: 'Kg' },
      { id: selectedMatches.lines[0].productId, name: 'Mevcut Stok', code: 'STK-01', active: true, unit: 'C62' },
    ] } }));
    await page.route('**/api/transfer-jobs/invoice-preview', route => {
      const input = route.request().postDataJSON();
      expect(input.direction).toBe(direction);
      return route.fulfill({ json: { success: true, data: input.documents.map((document: { id: string; matches?: unknown }) => {
        if (document.id === pendingId) return second;
        if (!document.matches) return pending;
        expect(document.matches).toEqual(selectedMatches);
        return { ...pending, state: 'ready', issue: 'Aktarıma hazır', revision,
          matching: { party: { ...buyer, issue: '', matchedLabel: 'CAR-01 · Mevcut Cari' },
            lines: [{ ...line, issue: '', matchedLabel: 'STK-01 · Mevcut Stok' }] } };
      }) } });
    });
    let queued: Record<string, unknown> | undefined;
    let submissions = 0;
    const health = { delayed: false, eventLoopMs: 0, workerError: false };
    await page.route('**/api/transfer-jobs?requestId=*', route => {
      const id = new URL(route.request().url()).searchParams.get('requestId');
      return route.fulfill({ json: { success: true, job: id === queued?.id ? queued : null } });
    });
    await page.route('**/api/transfer-jobs', route => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { success: true, jobs: queued ? [queued] : [], health } });
      submissions++;
      const input = route.request().postDataJSON();
      expect(input.direction).toBe(direction);
      expect(input.items).toHaveLength(1);
      expect(input.items[0]).toMatchObject({ id, revision, matches: selectedMatches });
      if (direction === 'outgoing') expect(input.items[0]).toHaveProperty('startDate');
      queued = { id: input.requestId, direction, status: 'queued', total: 1, processed: 0, needsReview: 0, results: [],
        actorId: 'test-operator', actorName: 'Test Operatörü', createdAt: '2026-11-19T12:00:00Z', updatedAt: '2026-11-19T12:00:00Z' };
      return direction === 'outgoing' ? route.abort() : route.fulfill({ status: 202, json: { success: true, job: queued } });
    });
    await page.goto('/');
    const sidebar = page.locator('aside');
    await sidebar.getByRole('button', { name: 'Hızlı Bilişim', exact: true }).click();
    await sidebar.getByRole('button', { name: 'Toplu Fatura Aktarımı' }).click();
    const workspace = page.getByRole('region', { name: 'Toplu Fatura Aktarımı' });
    if (direction === 'outgoing') {
      await workspace.getByRole('button', { name: 'Giden', exact: true }).click();
      await workspace.getByRole('button', { name: 'Sayfadaki uygun faturaları seç' }).click();
      await workspace.getByRole('button', { name: 'Seçilenleri ERP’ye aktar (2)' }).click();
    } else {
      await workspace.getByRole('button', { name: 'Otomatik Toplu Aktarım', exact: true }).click();
      await workspace.getByRole('button', { name: 'Önizle', exact: true }).click();
      await workspace.getByRole('checkbox', { name: 'BULK-01 seç' }).check();
      await workspace.getByRole('button', { name: 'Seçilenleri işle (1)' }).click();
    }
    const modal = page.getByRole('dialog', { name: 'Fatura eşleştirme ve aktarım' });
    const invoice = modal.getByRole('region', { name: 'Fatura BULK-01' });
    await expect(invoice).toContainText('Belgedeki Ürün');
    await expect(modal.getByRole('button', { name: 'Onayla ve aktar (0)' })).toBeDisabled();
    for (const [button, search, allowed, rejected] of [
      ['Cari seç', 'Cari kartı ara', 'Mevcut Cari', 'Farklı VKN'],
      ['Ürün seç', 'Stok kartı ara', 'Mevcut Stok', 'Kilo Kartı'],
    ]) {
      await invoice.getByRole('button', { name: button, exact: true }).click();
      await invoice.getByRole('textbox', { name: search }).fill('Kart');
      await invoice.getByRole('button', { name: 'Ara', exact: true }).click();
      const results = invoice.getByRole('list', { name: `${search} sonuçları` });
      await expect(results).toContainText(allowed);
      await expect(results).not.toContainText(rejected);
      await results.getByRole('button', { name: 'Seç', exact: true }).click();
    }
    if (direction === 'incoming') {
      await modal.getByRole('button', { name: 'Eşleşmeleri doğrula' }).click();
      await expect(modal.getByRole('button', { name: 'Onayla ve aktar (1)' })).toBeEnabled();
    }
    await page.reload();
    await expect(invoice.getByText('Seçilen cari · CAR-01 · Mevcut Cari')).toBeVisible();
    await expect(invoice.getByText('Seçilen stok kartı · STK-01 · Mevcut Stok')).toBeVisible();
    if (direction === 'outgoing') {
      await modal.getByRole('button', { name: 'Taslağı sakla ve kapat' }).click();
      await page.getByTitle('Güvenli Çıkış Yap').click();
      await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
      await page.getByPlaceholder('admin veya e-posta').fill('admin');
      await page.getByPlaceholder('••••••••', { exact: true }).fill('admin123');
      await page.getByRole('button', { name: 'Giriş Yap', exact: true }).click();
      await expect(workspace.getByText('2 giden fatura taslakta')).toBeVisible();
      await workspace.getByRole('button', { name: 'Eşleştirmeye devam et' }).click();
      await expect(invoice.getByText('Seçilen cari · CAR-01 · Mevcut Cari')).toBeVisible();
      await expect(invoice.getByText('Seçilen stok kartı · STK-01 · Mevcut Stok')).toBeVisible();
    }
    expect(submissions).toBe(0);
    await modal.getByRole('button', { name: 'Onayla ve aktar (1)' }).click();
    await expect.poll(() => queued?.total).toBe(1);
    if (direction === 'outgoing') {
      await expect(modal.getByRole('alert')).toBeVisible();
      await page.reload();
      await expect(modal.getByText('1 fatura aktarım kuyruğuna alındı.')).toBeVisible();
      await expect(invoice).toHaveCount(0);
      await expect(modal.getByRole('region', { name: 'Fatura BULK-02' })).toBeVisible();
      await expect(modal.getByRole('button', { name: 'Onayla ve aktar (0)' })).toBeDisabled();
      await page.reload();
      await expect(modal.getByRole('region', { name: 'Fatura BULK-02' })).toBeVisible();
      await expect(invoice).toHaveCount(0);
      expect(submissions).toBe(1);
      await modal.getByRole('button', { name: 'Taslağı sakla ve kapat' }).click();
      page.once('dialog', dialog => dialog.accept());
      await workspace.getByRole('button', { name: 'Taslağı sil' }).click();
      await page.reload();
      await expect(page.getByTitle('Güvenli Çıkış Yap')).toBeVisible();
      await expect(workspace).toBeVisible();
      await expect(workspace.getByRole('button', { name: 'Eşleştirmeye devam et' })).toHaveCount(0);
      await expect(modal).toHaveCount(0);
    } else {
      await expect(modal).toHaveCount(0);
      await expect(workspace.getByRole('region', { name: 'İş kuyruğu' })).toContainText('1 belge');
    }
  });
}

test('Giden fatura robotu taslağa öneri ekler ve yalnızca hazır faturayı onayla aktarır', async ({ page, adminSession }) => {
  const readyId = 'aa58f0cc-4128-46d9-aa2d-e81bd9f38b7e';
  const reviewId = 'aa58f0cc-4128-46d9-aa2d-e81bd9f38b7f';
  const revision = 'a'.repeat(64);
  const matches = { customerId: 'robot-customer', lines: [{ lineNo: '1', productId: 'robot-stock' }] };
  const party = { title: 'Belgedeki Alıcı', taxNumber: '1234567892', issue: 'Cari eşleşmedi' };
  const line = { lineNo: '1', name: 'Belgedeki Ürün', unit: 'Adet', issue: 'Ürün eşleşmedi' };
  const base = { supplier: party.title, date: '2026-11-19', currency: 'TRY', declared: 120, computed: 120,
    issue: 'Cari veya ürün eşleşmesi gerekli', suggestion: '', state: 'review', revision: null };
  const documents = [{ id: readyId, number: 'ROBOT-01' }, { id: reviewId, number: 'ROBOT-02' }];
  const submissions: unknown[] = [];
  let robotCalls = 0;
  let restoredMatches = false;
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/v1/e-documents/provider-list/outgoing-invoice*', route => route.fulfill({ json: { success: true,
    environment: 'PRODUCTION', transferEnabled: true, documents: documents.map(row => ({ uuid: row.id, number: row.number,
      date: base.date, counterparty: party.title, status: 'DELIVERED', lineCount: 1, payment: { amount: 120, currency: 'TRY' },
      transfer: { state: 'ready' } })) } }));
  await page.route('**/api/transfer-jobs/invoice-preview', route => {
    const input = route.request().postDataJSON();
    expect(input.direction).toBe('outgoing');
    if (input.robot) {
      robotCalls++;
      expect(input.documents.map((document: { id: string }) => document.id)).toEqual([readyId, reviewId]);
    }
    return route.fulfill({ json: { success: true, data: input.documents.map((document: { id: string; matches?: unknown }) => {
      const original = documents.find(row => row.id === document.id)!;
      const preview = { ...base, ...original };
      if (document.id === reviewId) return { ...preview, matching: { party, lines: [{ ...line, issue: input.robot
        ? 'Aynı ürün adı ve birimde birden fazla aktif stok kartı var.' : line.issue }] } };
      if (!input.robot && !document.matches) return { ...preview, matching: { party, lines: [line] } };
      if (!input.robot) {
        expect(document.matches).toEqual(matches);
        restoredMatches = true;
      }
      return { ...preview, state: 'ready', issue: 'Aktarıma hazır', revision, robotMatches: input.robot ? matches : undefined,
        matching: { party: { ...party, issue: '', matchedLabel: 'CAR-01 · Robot Alıcı', matchedBy: input.robot ? 'history' : 'manual' },
          lines: [{ ...line, issue: '', matchedLabel: 'STK-01 · Robot Stok', matchedBy: input.robot ? 'name-unit' : 'manual' }] } };
    }) } });
  });
  await page.route('**/api/transfer-jobs', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { success: true, jobs: [],
      health: { delayed: false, eventLoopMs: 0, workerError: false } } });
    const input = route.request().postDataJSON();
    submissions.push(input.items);
    return route.fulfill({ status: 202, json: { success: true, job: { id: input.requestId, direction: 'outgoing',
      status: 'queued', total: 1, processed: 0, needsReview: 0, results: [], actorId: 'test', actorName: 'Test Operatörü',
      createdAt: '2026-11-19T12:00:00Z', updatedAt: '2026-11-19T12:00:00Z' } } });
  });
  await page.goto('/');
  const sidebar = page.locator('aside');
  await sidebar.getByRole('button', { name: 'Hızlı Bilişim', exact: true }).click();
  await sidebar.getByRole('button', { name: 'Toplu Fatura Aktarımı' }).click();
  const workspace = page.getByRole('region', { name: 'Toplu Fatura Aktarımı' });
  await workspace.getByRole('button', { name: 'Giden', exact: true }).click();
  await workspace.getByRole('button', { name: 'Sayfadaki uygun faturaları seç' }).click();
  await workspace.getByRole('button', { name: 'Seçilenleri ERP’ye aktar (2)' }).click();
  const modal = page.getByRole('dialog', { name: 'Fatura eşleştirme ve aktarım' });
  const ready = modal.getByRole('region', { name: 'Fatura ROBOT-01' });
  const review = modal.getByRole('region', { name: 'Fatura ROBOT-02' });
  await expect(ready).toContainText('Cari eşleşmedi');
  await modal.getByRole('button', { name: 'Eşleştirme robotunu çalıştır' }).click();
  await expect(modal.getByText('2 yeni kart eşleşmesi taslağa eklendi.')).toBeVisible();
  await expect(ready).toContainText('Önceki onaylı eşleşme');
  await expect(ready).toContainText('Ürün adı ve birim eşleşmesi');
  await expect(review).toContainText('birden fazla aktif stok kartı');
  expect(robotCalls).toBe(1);
  expect(submissions).toHaveLength(0);
  await page.reload();
  await expect(ready).toContainText('STK-01 · Robot Stok');
  expect(restoredMatches).toBe(true);
  await modal.getByRole('button', { name: 'Onayla ve aktar (1)' }).click();
  await expect(ready).toHaveCount(0);
  await expect(review).toBeVisible();
  expect(submissions).toEqual([[expect.objectContaining({ id: readyId, revision, matches })]]);
});

test('Satış Faturaları opens outgoing cards with details and single or batch import', async ({ page, adminSession }) => {
  const first = { uuid: 'aa58f0cc-4128-46d9-aa2d-e81bd9f38b7e', number: 'GID202600000001', date: '2026-11-23',
    counterparty: 'Örnek Alıcı Anonim Şirketi', status: 'DELIVERED', lineCount: 3, payment: { amount: 1138.47, currency: 'TRY' }, transfer: { state: 'ready' } };
  const second = { uuid: 'aa58f0cc-4128-46d9-aa2d-e81bd9f38b7f', number: 'GID202600000002', date: '2026-11-23',
    counterparty: 'Diğer Alıcı', status: 'DELIVERED', transfer: { state: 'ready' } };
  const xml = `<Invoice><ID>${second.number}</ID><UUID>${second.uuid}</UUID><IssueDate>${second.date}</IssueDate><DocumentCurrencyCode>USD</DocumentCurrencyCode><LegalMonetaryTotal><PayableAmount currencyID="USD">25</PayableAmount></LegalMonetaryTotal><InvoiceLine><ID>1</ID><InvoicedQuantity unitCode="C62">1</InvoicedQuantity><Item><Name>Örnek ürün</Name></Item></InvoiceLine></Invoice>`;
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/api/v1/e-documents/provider-list/outgoing-invoice*', route => route.fulfill({ json: {
    success: true, environment: 'PRODUCTION', transferEnabled: true, documents: [first, second],
  } }));
  await page.route(`**/api/v1/e-documents/provider-list/outgoing-invoice/${second.uuid}/visual`, route => route.fulfill({ json: {
    success: true, renderedBy: 'client', templateSource: 'standard', xmlSource: 'provider', documentNumber: second.number,
    xml, xslt: standardDocumentXslt, document: parseUblDocument(xml),
  } }));
  await page.route('**/api/transfer-jobs', route => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { success: true, jobs: [], health: {} } });
    const { direction, items, tenantId } = route.request().postDataJSON();
    expect(direction).toBe('outgoing');
    expect(tenantId).toBe(adminSession.activeTenant.id);
    expect(items.map((item: { id: string }) => item.id)).toEqual([first.uuid, second.uuid]);
    return route.fulfill({ status: 202, json: { success: true, job: {
      id: 'outgoing-card-job', direction, status: 'queued', createdAt: '2026-11-24T10:00:00Z', results: [], total: 2, processed: 0, needsReview: 0,
    } } });
  });

  await page.goto('/');
  await page.locator('aside').getByText('Satış Faturaları', { exact: true }).click();
  await page.getByRole('button', { name: 'Giden e-Faturaları İçe Aktar' }).click();
  const dialog = page.getByRole('dialog', { name: 'Giden e-Faturaları İçe Aktar' });
  const cards = dialog.getByRole('list', { name: 'Giden e-Faturalar' });
  const firstCard = cards.getByRole('listitem').filter({ hasText: first.number });
  const secondCard = cards.getByRole('listitem').filter({ hasText: second.number });
  await expect(firstCard).toContainText('1.138,47 ₺');
  await expect(firstCard).toContainText('3 kalem');
  await expect(firstCard).toContainText(first.counterparty);

  await secondCard.getByRole('button', { name: 'Görüntüle' }).click();
  const visual = page.getByRole('dialog', { name: `Fatura ${second.number}` });
  await expect(visual.frameLocator('iframe').getByText(second.number)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(visual).toHaveCount(0);
  await expect(secondCard).toContainText('1 kalem');
  await expect(secondCard).toContainText('25,00 USD');

  await firstCard.getByRole('button', { name: 'Satışa Aktar' }).click();
  const confirmation = page.getByRole('dialog', { name: 'ERP aktarımını onayla' });
  await expect(confirmation.getByText(first.number, { exact: true })).toBeVisible();
  await expect(confirmation.getByText(second.number, { exact: true })).toHaveCount(0);
  await confirmation.getByRole('button', { name: 'İptal' }).click();
  await dialog.getByRole('button', { name: 'Sayfadaki uygun faturaları seç' }).click();
  await dialog.getByRole('button', { name: 'Seçilenleri ERP’ye aktar (2)' }).click();
  await expect(confirmation.getByText(second.number, { exact: true })).toBeVisible();
  const queued = page.waitForResponse(response => response.url().endsWith('/api/transfer-jobs') && response.request().method() === 'POST');
  await confirmation.getByRole('button', { name: 'Onayla ve aktar' }).click();
  expect((await queued).status()).toBe(202);
  await expect(dialog.getByText('Seçilen faturalar aktarım kuyruğuna alındı.')).toBeVisible();
  await page.setViewportSize({ width: 420, height: 800 });
  await expect.poll(() => cards.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test('onaylanan teklif seçilen depodan bir kez sevk edilir; alış irsaliyesi çoklu ürünle ayrı kaydedilir', async ({ page, request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const { warehouses } = await (await request.get('/api/products/meta/groups-warehouses', { headers })).json();
  const warehouseId = warehouses[0].id as string;
  const supplier = await request.post('/api/customers', { headers, data: { title: `Sevk muhatabı ${Date.now()}`, type: 'BOTH', phone: '0000000000', currency: 'TRY' } });
  expect(supplier.ok()).toBeTruthy();
  const { customer } = await supplier.json();
  const products = [];
  for (const name of ['Birinci', 'İkinci']) {
    const response = await request.post('/api/products', { headers, data: { name: `Sevk ${name} ${Date.now()}`, unit: 'C62', initialStock: 12,
      warehouseId, purchasePrice: 10, salePrice: 20, vatRate: 20 } });
    expect(response.ok()).toBeTruthy();
    products.push((await response.json()).product);
  }
  const response = await request.post('/api/quotes', { headers, data: { customerId: customer.id, type: 'SALES_QUOTE',
    items: products.map(product => ({ productId: product.id, quantity: 2, unitPrice: 20 })) } });
  expect(response.ok()).toBeTruthy();
  const { quote } = await response.json();
  const repeatShip = () => request.post('/api/waybills/from-quote', { headers, data: { quoteId: quote.id, warehouseId } });
  expect((await repeatShip()).status()).toBe(400);

  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByText('Teklif & Sipariş', { exact: true }).click();
  const quoteRow = page.getByRole('row').filter({ hasText: quote.quoteNo });
  await quoteRow.getByRole('button', { name: 'Onayla' }).click();
  await page.locator('select[title="Dönüştürme işlemlerinde kullanılacak depo"]').selectOption(warehouseId);
  await quoteRow.getByRole('button', { name: 'Sevk Et' }).click();
  await expect(quoteRow).toContainText(/IRS|İRS/i);
  const bill = (await (await repeatShip()).json()).waybill;
  expect(bill).toMatchObject({ type: 'SALES_DESPATCH', warehouseId, sourceQuoteId: quote.id });
  expect((await (await request.get('/api/waybills', { headers })).json()).waybills.filter(row => row.sourceQuoteId === quote.id)).toHaveLength(1);

  await page.getByRole('navigation', { name: 'Üst menü' }).getByRole('button', { name: 'İrsaliye', exact: true }).click();
  await page.getByRole('button', { name: 'Alış İrsaliyeleri', exact: true }).click();
  await page.getByRole('button', { name: 'Yeni Alış İrsaliyesi', exact: true }).click();
  const purchase = page.getByRole('dialog', { name: /Yeni Alış İrsaliyesi/ });
  await expect(purchase.getByRole('combobox', { name: 'İrsaliye türü', exact: true })).toHaveValue('PURCHASE_DESPATCH');
  await purchase.locator('#waybill-warehouse').selectOption(warehouseId);
  await purchase.getByRole('button', { name: 'Cari Seç', exact: true }).click();
  await page.getByRole('dialog', { name: /Cari Hesap & Muhatap/ }).getByRole('row').filter({ hasText: customer.title }).getByRole('button', { name: 'Seç', exact: true }).click();
  await purchase.getByRole('button', { name: /Ürünler Penceresi/ }).click();
  const selector = page.getByRole('dialog', { name: 'Ürün & Stok Kartı Seçimi' });
  for (const product of products) await selector.getByRole('checkbox', { name: `${product.name} seç`, exact: true }).check();
  await selector.getByRole('button', { name: 'Seçilenleri Ekle (2)', exact: true }).click();
  const saved = page.waitForResponse(r => r.url().endsWith('/api/waybills') && r.request().method() === 'POST');
  await purchase.getByRole('button', { name: 'İrsaliyeyi Kaydet', exact: true }).click();
  const save = await saved;
  const result = await save.json();
  expect(save.ok(), result.message).toBeTruthy();
  expect(result.waybill).toMatchObject({ warehouseId, type: 'PURCHASE_DESPATCH' });
  expect(result.waybill.items).toHaveLength(2);
  await expect(page.getByRole('row').filter({ hasText: result.waybill.waybillNo }).getByRole('button', { name: 'Yazdır', exact: true })).toBeVisible();
});

test('the quote product picker adds checked products together', async ({ page, request, adminSession }) => {
  const { products } = await (await request.get('/api/products', { headers: { Authorization: `Bearer ${adminSession.token}` } })).json();
  const choices = products.filter(product => product.active !== false && !product.variants?.length).slice(0, 2);
  expect(choices).toHaveLength(2);
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByText('Teklif & Sipariş', { exact: true }).click();
  await page.locator('main').getByRole('button', { name: 'Yeni Teklif', exact: true }).click();
  const quote = page.getByRole('dialog', { name: /Yeni Satış Teklifi/ });
  await quote.getByRole('button', { name: /Ürünler Penceresi/ }).click();
  const selector = page.getByRole('dialog', { name: 'Ürün & Stok Kartı Seçimi' });
  for (const product of choices) await selector.getByRole('checkbox', { name: `${product.name} seç`, exact: true }).check();
  await selector.getByRole('button', { name: 'Seçilenleri Ekle (2)', exact: true }).click();
  for (const product of choices) await expect(quote.getByRole('row').filter({ hasText: product.code })).toBeVisible();
});

test('onaylı siparişte gramla kısmi sevk ve kalanların toplu faturalaması birlikte çalışır', async ({ page, request, adminSession }) => {
  const headers = { Authorization: `Bearer ${adminSession.token}` };
  const { warehouses } = await (await request.get('/api/products/meta/groups-warehouses', { headers })).json();
  const warehouseId = warehouses[0].id;
  const stamp = Date.now();
  const savedCustomer = await request.post('/api/customers', { headers, data: { title: `Sipariş carisi ${stamp}`, type: 'BOTH', phone: '0000000000', currency: 'TRY' } });
  expect(savedCustomer.ok(), await savedCustomer.text()).toBeTruthy();
  const { customer } = await savedCustomer.json();
  const products = [];
  for (const label of ['Kumaş', 'Hammadde']) {
    const savedProduct = await request.post('/api/products', { headers, data: { name: `${label} ${stamp}`, warehouseId,
      unit: 'KGM', initialStock: 5, salePrice: 80, purchasePrice: 50 } });
    expect(savedProduct.ok(), await savedProduct.text()).toBeTruthy();
    products.push((await savedProduct.json()).product);
  }
  const savedQuote = await request.post('/api/quotes', { headers, data: { customerId: customer.id,
    items: products.map(product => ({ productId: product.id, quantity: 1, unitPrice: 80 })) } });
  expect(savedQuote.ok()).toBeTruthy();
  const { quote } = await savedQuote.json();
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByText('Teklif & Sipariş', { exact: true }).click();
  const quoteRow = page.getByRole('row').filter({ hasText: quote.quoteNo });
  await quoteRow.getByRole('button', { name: 'Onayla', exact: true }).click();
  await page.getByRole('combobox', { name: 'Dönüştürme işlemlerinde kullanılacak depo' }).selectOption(warehouseId);
  const orderResponse = page.waitForResponse(r => r.url().endsWith('/convert-to-order'));
  await quoteRow.getByRole('button', { name: 'Siparişe', exact: true }).click();
  const result = await (await orderResponse).json();
  expect(result.success, result.message).toBeTruthy();
  const order = result.data.order;
  const row = page.getByRole('row').filter({ hasText: order.orderNo });
  await expect(row).toContainText('Onay Bekliyor');
  await expect(row.getByRole('button', { name: 'Sevk Et / Faturala' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Siparişi Onayla', exact: true }).click();
  await row.getByRole('button', { name: 'Sevk Et / Faturala' }).click();
  const dialog = page.getByRole('dialog', { name: /Sipariş İşlemleri/ });
  const line = dialog.getByRole('row').filter({ hasText: products[0].name });
  await line.getByRole('checkbox').check();
  await line.getByRole('combobox').selectOption('subunit');
  await line.getByRole('spinbutton').fill('125');
  const waybillResponse = page.waitForResponse(r => r.url().endsWith('/convert-to-waybill'));
  await dialog.getByRole('button', { name: 'Seçilenleri Sevk Et' }).click();
  const shipment = await (await waybillResponse).json();
  expect(shipment.success, shipment.message).toBeTruthy();
  expect(shipment.waybill.items.map(item => item.quantity)).toEqual([0.125]);
  await expect(line).toContainText('0,875');
  await dialog.getByRole('button', { name: 'Kalanların Tümünü Seç' }).click();
  const invoiceResponse = page.waitForResponse(r => r.url().endsWith(`/orders/${order.id}/convert-to-invoice`));
  await dialog.getByRole('button', { name: 'Seçilenleri Faturala', exact: true }).click();
  const invoiced = await (await invoiceResponse).json();
  expect(invoiced.success, invoiced.message).toBeTruthy();
  expect(invoiced.invoice.items.map(item => item.quantity)).toEqual([0.875, 1]);
  await dialog.getByRole('checkbox', { name: `${shipment.waybill.waybillNo} irsaliyesini seç` }).check();
  await dialog.getByRole('button', { name: 'Seçili İrsaliyeleri Faturala' }).click();
  await expect(dialog.getByText('Fatura bekliyor', { exact: false })).toHaveCount(0);
  const latest = (await (await request.get('/api/products', { headers })).json()).products;
  for (const product of products) expect(latest.find(p => p.id === product.id).currentStock).toBe(4);

  await dialog.getByRole('button', { name: 'Kapat', exact: true }).click();
  await page.getByRole('button', { name: 'Yeni Sipariş', exact: true }).click();
  const manual = page.getByRole('dialog', { name: 'Yeni Sipariş', exact: true });
  await manual.getByRole('button', { name: 'Cari Seç', exact: true }).click();
  await page.getByRole('dialog', { name: /Cari Hesap & Muhatap/ }).getByRole('row').filter({ hasText: customer.title })
    .getByRole('button', { name: 'Seç', exact: true }).click();
  await manual.getByRole('button', { name: /Ürünler Penceresi/ }).click();
  const picker = page.getByRole('dialog', { name: 'Ürün & Stok Kartı Seçimi' });
  await picker.getByRole('checkbox', { name: `${products[0].name} seç`, exact: true }).check();
  await picker.getByRole('button', { name: 'Seçilenleri Ekle (1)', exact: true }).click();
  const manualRequest = page.waitForResponse(r => r.url().endsWith('/api/quotes/orders') && r.request().method() === 'POST');
  await manual.getByRole('button', { name: 'Siparişi Kaydet', exact: true }).click();
  const manualResult = await (await manualRequest).json();
  expect(manualResult.success, manualResult.message).toBeTruthy();
  await expect(page.getByRole('row').filter({ hasText: manualResult.order.orderNo })).toContainText('Onay Bekliyor');

  const secondQuote = await (await request.post('/api/quotes', { headers, data: { customerId: customer.id,
    items: [{ productId: products[0].id, quantity: 0.5, unitPrice: 80 }] } })).json();
  expect(secondQuote.success, secondQuote.message).toBeTruthy();
  await page.getByRole('button', { name: /^Teklifler/ }).click();
  const invoiceQuoteRow = page.getByRole('row').filter({ hasText: secondQuote.quote.quoteNo });
  const quoteInvoiceRequest = page.waitForResponse(r => r.url().endsWith(`/${secondQuote.quote.id}/convert-to-invoice`));
  await invoiceQuoteRow.getByRole('button', { name: 'Faturala', exact: true }).click();
  const quoteInvoice = await (await quoteInvoiceRequest).json();
  expect(quoteInvoice.success, quoteInvoice.message).toBeTruthy();
  expect(quoteInvoice.data.invoice.sourceQuoteId).toBe(secondQuote.quote.id);
  await expect(invoiceQuoteRow).toContainText(quoteInvoice.data.invoice.invoiceNo);
});
