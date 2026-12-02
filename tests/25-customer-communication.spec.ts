import { test, expect } from './fixtures/adminSession';
import type { Page } from '@playwright/test';

async function openAssistant(page: Page) {
  await page.goto('/');
  await page.locator('aside').getByText('Cari', { exact: true }).click();
  await page.getByRole('button', { name: /için mesaj hazırla$/ }).first().click();
  return page.getByRole('region', { name: 'Müşteri mesajı hazırlama' });
}
test.beforeEach(async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route('**/communication/whatsapp', route => route.fulfill({ json: { success: true, configured: false, verified: false, canManage: true, canSend: false, windowOpen: false, messages: [], message: 'Bu firma için WhatsApp Business bağlantısı kurulmadı.' } }));
  await page.route(url => url.pathname === '/api/customers', route => route.fulfill({ json: { success: true, customers: [{ id: 'communication-test', tenantId: adminSession.activeTenant.id, code: 'TEST-001', type: 'CUSTOMER', title: 'İletişim Test Müşterisi', contactName: 'Ayşe', phone: '0537 512 78 10', email: 'customer@example.test', balance: 0, totalDebit: 0, totalCredit: 0 }] } }));
});

test('customer message draft can be edited and opened in email without sending', async ({ page }) => {
  const writes: string[] = [];
  page.on('request', request => { if (request.url().includes('/api/') && !['GET', 'HEAD'].includes(request.method())) writes.push(new URL(request.url()).pathname); });
  await page.route('**/communication/status', route => route.fulfill({ json: { success: true, ready: true, message: 'Hazır' } }));
  await page.route('**/communication/draft', async route => {
    expect(route.request().postDataJSON()).toEqual({ purpose: 'reply', channel: 'email', tone: 'warm', context: 'Ürün detaylarını soralım.', incomingMessage: 'Teklif alabilir miyim?' });
    await route.fulfill({ json: { success: true, body: 'Merhaba, ürün detaylarını paylaşabilir misiniz?' } });
  });
  const assistant = await openAssistant(page);
  await assistant.getByRole('combobox', { name: 'Kanal', exact: true }).selectOption('email');
  await assistant.getByRole('combobox', { name: 'Üslup', exact: true }).selectOption('warm');
  await assistant.getByRole('textbox', { name: 'Gelen müşteri mesajı', exact: true }).fill('Teklif alabilir miyim?');
  await assistant.getByRole('textbox', { name: 'Yanıtta belirtmek istedikleriniz', exact: true }).fill('Ürün detaylarını soralım.');
  await assistant.getByRole('button', { name: 'Yapay zekâ ile taslak hazırla' }).click();
  await expect(assistant.getByRole('textbox', { name: 'Mesaj metni', exact: true })).toHaveValue('Merhaba, ürün detaylarını paylaşabilir misiniz?');
  await assistant.getByRole('textbox', { name: 'E-posta konusu', exact: true }).fill('Talebiniz & detaylar');
  await assistant.getByRole('textbox', { name: 'Mesaj metni', exact: true }).fill('Düzenlenmiş yanıt & bilgi?');
  const email = assistant.getByRole('link', { name: 'E-posta taslağını aç' });
  await expect(email).toBeVisible();
  const href = await email.getAttribute('href');
  expect(href).toMatch(/^mailto:/); expect(decodeURIComponent(href!)).toContain('subject=Talebiniz & detaylar'); expect(decodeURIComponent(href!)).toContain('body=Düzenlenmiş yanıt & bilgi?');
  expect(writes).toHaveLength(1); expect(writes[0]).toMatch(/\/communication\/draft$/);
});

test('unconfigured connection is honest, prevents generation and supports retry', async ({ page }) => {
  let ready = false, drafts = 0;
  await page.route('**/communication/status', route => route.fulfill({ json: { success: true, ready, message: 'Yapay zekâ bağlantısı henüz kurulmadı.' } }));
  await page.route('**/communication/draft', route => { drafts++; return route.abort(); });
  const assistant = await openAssistant(page);
  await expect(assistant.getByText('Yapay zekâ bağlantısı henüz kurulmadı.', { exact: true })).toBeVisible();
  await assistant.getByRole('textbox', { name: 'Gelen müşteri mesajı', exact: true }).fill('Merhaba');
  await expect(assistant.getByRole('button', { name: 'Yapay zekâ ile taslak hazırla' })).toBeDisabled();
  expect(drafts).toBe(0);
  ready = true; await assistant.getByRole('button', { name: 'Bağlantıyı tekrar kontrol et' }).click();
  await expect(assistant.getByRole('button', { name: 'Yapay zekâ ile taslak hazırla' })).toBeEnabled();
});

test('provider errors preserve input, retry produces a draft and WhatsApp fits mobile', async ({ page }) => {
  let count = 0;
  await page.route('**/communication/status', route => route.fulfill({ json: { success: true, ready: true } }));
  await page.route('**/communication/draft', route => ++count === 1 ? route.fulfill({ status: 502, json: { success: false, message: 'Yapay zekâ hizmetinden yanıt alınamadı.' } }) : route.fulfill({ json: { success: true, body: 'Merhaba, görüşmemizi takip etmek istedim.' } }));
  const assistant = await openAssistant(page);
  await assistant.getByRole('combobox', { name: 'Mesaj amacı', exact: true }).selectOption('followup');
  await assistant.getByRole('textbox', { name: 'Mesajda belirtmek istedikleriniz', exact: true }).fill('Dünkü görüşmeyi takip edelim.');
  await assistant.getByRole('button', { name: 'Yapay zekâ ile taslak hazırla' }).click();
  await expect(assistant.getByRole('alert')).toHaveText('Yapay zekâ hizmetinden yanıt alınamadı.');
  await expect(assistant.getByRole('textbox', { name: 'Mesaj metni', exact: true })).toHaveCount(0);
  await expect(assistant.getByRole('textbox', { name: 'Mesajda belirtmek istedikleriniz', exact: true })).toHaveValue('Dünkü görüşmeyi takip edelim.');
  await assistant.getByRole('button', { name: 'Yapay zekâ ile taslak hazırla' }).click();
  await expect(assistant.getByRole('link', { name: "WhatsApp'ta aç" })).toHaveAttribute('href', /^https:\/\/wa\.me\/\d+\?text=/);
  await page.setViewportSize({ width: 390, height: 844 });
  const area = await assistant.boundingBox(); expect(area!.width).toBeLessThanOrEqual(390);
  const button = assistant.getByRole('link', { name: "WhatsApp'ta aç" }); await button.scrollIntoViewIfNeeded(); await expect(button).toBeInViewport();
  await page.screenshot({ path: '.verify-tmp/communication-mobile.png' });
});

test('switching purpose removes stale output and does not reuse hidden incoming message', async ({ page }) => {
  const inputs: unknown[] = [];
  await page.route('**/communication/status', route => route.fulfill({ json: { success: true, ready: true } }));
  await page.route('**/communication/draft', route => { inputs.push(route.request().postDataJSON()); return route.fulfill({ json: { success: true, body: 'Merhaba, tanışmak isteriz.' } }); });
  const assistant = await openAssistant(page);
  await assistant.getByRole('textbox', { name: 'Gelen müşteri mesajı', exact: true }).fill('Eski müşteri mesajı');
  await assistant.getByRole('combobox', { name: 'Mesaj amacı', exact: true }).selectOption('introduction');
  await assistant.getByRole('textbox', { name: 'Mesajda belirtmek istedikleriniz', exact: true }).fill('İş birliği için tanışalım.');
  await assistant.getByRole('button', { name: 'Yapay zekâ ile taslak hazırla' }).click();
  await expect(assistant.getByRole('textbox', { name: 'Mesaj metni', exact: true })).toBeVisible();
  expect(inputs).toHaveLength(1); expect((inputs[0] as { purpose: string }).purpose).toBe('introduction');
  expect((inputs[0] as { incomingMessage: string }).incomingMessage).toBe('');
  await assistant.getByRole('combobox', { name: 'Üslup', exact: true }).selectOption('brief');
  await expect(assistant.getByRole('textbox', { name: 'Mesaj metni', exact: true })).toHaveCount(0);
});
