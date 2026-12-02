import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures/adminSession';
import type { TransferJob } from '../src/types/transferJob';
import { parseUblDocument } from '../server/services/ubl/ublParser';

test('Hızlı Bilişim’de gelen ve giden irsaliyeler özgün görünümle toplu aktarılır', async ({ page, adminSession }) => {
  const records = {
    'incoming-despatch': [
      { uuid: 'b304c554-96c0-41ec-be27-b14086226da1', number: 'GEL2026000000001' },
      { uuid: 'b304c554-96c0-41ec-be27-b14086226da2', number: 'GEL2026000000002' },
    ],
    'outgoing-despatch': [{ uuid: 'b304c554-96c0-41ec-be27-b14086226da3', number: 'GDN2026000000001' }],
  };
  type Direction = keyof typeof records;
  const filler = Array.from({ length: 24 }, (_, i) => ({ uuid: `b304c554-96c0-41ec-be27-b140862270${String(i).padStart(2, '0')}`, number: `INCELE-${i}` }));
  const rendered = '<xsl:stylesheet version="2.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><html><body><h1>Özgün irsaliye tasarımı</h1><p><xsl:value-of select="/DespatchAdvice/ID"/></p><xsl:for-each-group select="/DespatchAdvice/DespatchLine" group-by="Item/Name"><p><xsl:value-of select="current-grouping-key()"/></p></xsl:for-each-group></body></html></xsl:template></xsl:stylesheet>';
  const xml = (row: { uuid: string; number: string }) => `<?xml version="1.0" encoding="UTF-8"?><DespatchAdvice><ID>${row.number}</ID><UUID>${row.uuid}</UUID><IssueDate>2026-11-20</IssueDate><ProfileID>TEMELIRSALIYE</ProfileID><DespatchSupplierParty><Party><PartyName><Name>İrsaliye tedarikçisi</Name></PartyName><PartyIdentification><ID schemeID="VKN">1234567892</ID></PartyIdentification></Party></DespatchSupplierParty><DeliveryCustomerParty><Party><PartyName><Name>İrsaliye alıcısı</Name></PartyName></Party></DeliveryCustomerParty><DespatchLine><ID>1</ID><DeliveredQuantity unitCode="KGM">2.5</DeliveredQuantity><Item><Name>Test malzemesi</Name><SellersItemIdentification><ID>MLZ-01</ID></SellersItemIdentification></Item></DespatchLine></DespatchAdvice>`;
  const requests: Direction[] = [];
  const jobs: TransferJob[] = [];
  const completed = new Set<string>();
  const now = new Date().toISOString();
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.addInitScript(() => Object.defineProperty(window, 'XSLTProcessor', { value: undefined, configurable: true }));
  await page.route('**/api/v1/e-documents/provider-list/**', async route => {
    const [, tail] = new URL(route.request().url()).pathname.split('/provider-list/');
    const [section, uuid] = tail.split('/') as [Direction, string?];
    if (!Object.hasOwn(records, section)) return route.continue();
    if (uuid) {
      const row = records[section].find(doc => doc.uuid === uuid)!;
      await route.fulfill({ json: { success: true, xml: xml(row), xslt: rendered, renderedBy: 'client',
        documentNumber: row.number, templateSource: 'embedded', xmlSource: 'provider', document: parseUblDocument(xml(row)) } });
    } else {
      const list = section === 'incoming-despatch' ? [records[section][0], ...filler, records[section][1]] : records[section];
      await route.fulfill({ json: { success: true, environment: 'PRODUCTION', transferEnabled: true,
        documents: list.map(row => ({ ...row, counterparty: 'Test cari', counterpartyIdentifier: '1234567892', date: '2026-11-20', status: 'DELIVERED',
          transfer: completed.has(row.uuid) ? { state: 'done', waybillId: 'erp-' + row.uuid }
            : row.number.startsWith('INCELE-') ? { state: 'review', issue: 'İnceleme gerekli' } : { state: 'ready' } })) } });
    }
  });
  await page.route('**/api/v1/e-documents/erp-waybills/*/visual', route => {
    const row = records['outgoing-despatch'][0];
    return route.fulfill({ json: { success: true, renderedBy: 'client', xml: xml(row), xslt: rendered,
      documentNumber: row.number, templateSource: 'embedded', xmlSource: 'archive', adjustments: [] } });
  });
  await page.route('**/api/transfer-jobs', async route => {
    if (route.request().method() === 'GET') {
      for (const job of jobs) for (const result of job.results) completed.add(result.id);
      await route.fulfill({ json: { success: true, health: {}, jobs } });
      return;
    }
    const data = route.request().postDataJSON();
    const direction = data.direction as Direction;
    requests.push(direction);
    expect(data.tenantId).toBe(adminSession.activeTenant.id);
    expect(data.items.map((item: { id: string }) => item.id)).toEqual(records[direction].map(row => row.uuid));
    expect(data.items[0].startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const job: TransferJob = { id: data.requestId, direction, actorId: 'test', actorName: 'Test',
      createdAt: now, updatedAt: now, status: 'completed', total: data.items.length, processed: data.items.length, needsReview: 0,
      results: records[direction].map(row => ({ id: row.uuid, waybillNo: row.number, outcome: 'imported', message: 'İrsaliye özgün XML ile ERP’ye kaydedildi.' })) };
    jobs.unshift(job);
    await route.fulfill({ status: 202, json: { success: true, job: { ...job, status: 'queued', processed: 0, results: [] } } });
  });
  const upperMenu = page.getByRole('navigation', { name: 'Üst menü' });
  await page.goto('/');
  await upperMenu.getByRole('button', { name: 'Hızlı Bilişim', exact: true }).click();
  await page.getByRole('navigation', { name: 'Hızlı Bilişim belge ve ayar menüsü' }).getByRole('button', { name: 'Toplu İrsaliye Aktarımı', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Toplu İrsaliye Aktarımı' })).toBeVisible();
  const inbound = records['incoming-despatch'][0];
  const first = page.getByRole('row').filter({ hasText: inbound.number });
  await first.getByRole('button', { name: 'Görüntüle', exact: true }).click();
  const visual = page.getByRole('dialog', { name: `İrsaliye ${inbound.number}` });
  await expect(visual.frameLocator('iframe').getByText('Özgün irsaliye tasarımı')).toBeVisible();
  await expect(visual.frameLocator('iframe').getByText(inbound.number)).toBeVisible();
  await expect(visual.frameLocator('iframe').getByText('Test malzemesi')).toBeVisible();
  await expect(visual.getByText('Belgenin özgün XSLT’si')).toBeVisible();
  const download = page.waitForEvent('download');
  await visual.getByRole('button', { name: 'XML İndir', exact: true }).click();
  expect(await readFile((await (await download).path())!, 'utf8')).toBe(xml(inbound));
  await expect(visual.getByRole('button', { name: 'Yazdır', exact: true })).toBeEnabled();
  await visual.getByRole('button', { name: 'Belge Detayı', exact: true }).click();
  await expect(visual.getByText('VKN 1234567892')).toBeVisible();
  const detailRow = visual.getByRole('row').filter({ hasText: 'Test malzemesi' });
  await expect(detailRow).toContainText('MLZ-01');
  await expect(detailRow).toContainText('2,5');
  await visual.getByRole('button', { name: 'Özgün XML', exact: true }).click();
  await expect(visual.locator('pre')).toContainText(inbound.uuid);
  await visual.getByRole('button', { name: 'Kapat' }).click();

  await page.getByRole('button', { name: 'Sayfadaki uygun irsaliyeleri seç' }).click();
  await expect(first.getByRole('checkbox')).toBeChecked();
  await page.getByRole('button', { name: 'Sonraki', exact: true }).click();
  const second = page.getByRole('row').filter({ hasText: records['incoming-despatch'][1].number });
  await second.getByRole('checkbox').check();
  await page.getByRole('textbox', { name: 'Belge ara' }).fill(records['incoming-despatch'][1].number);
  await expect(page.getByText('2 belge seçildi')).toBeVisible();
  await page.getByRole('button', { name: 'Seçilenleri ERP’ye aktar (2)' }).click();
  const confirmation = page.getByRole('dialog', { name: 'ERP aktarımını onayla' });
  await expect(confirmation).toContainText(records['incoming-despatch'][1].number);
  await confirmation.getByRole('button', { name: 'Onayla ve aktar' }).click();
  await expect(second).toContainText('Aktarıldı');
  await page.getByRole('navigation', { name: 'İrsaliye aktarım yönü' }).getByRole('button', { name: 'Giden', exact: true }).click();
  const outbound = records['outgoing-despatch'][0];
  const last = page.getByRole('row').filter({ hasText: outbound.number });
  await last.getByRole('button', { name: 'ERP’ye aktar', exact: true }).click();
  await confirmation.getByRole('button', { name: 'Onayla ve aktar' }).click();
  await expect(last).toContainText('Aktarıldı');
  await last.getByRole('button', { name: 'ERP kaydını aç' }).click();
  const archive = page.getByRole('dialog', { name: `İrsaliye — ${outbound.number}` });
  await expect(archive.frameLocator('iframe').getByText('Özgün irsaliye tasarımı')).toBeVisible();
  await archive.getByRole('button', { name: 'Kapat', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const scrollableTable = page.locator('.provider-registry .e-service-table-wrap');
  await expect(scrollableTable).toBeVisible();
  await expect.poll(() => scrollableTable.evaluate(element => element.scrollWidth > element.clientWidth && element.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
  expect(requests).toEqual(['incoming-despatch', 'outgoing-despatch']);
});
