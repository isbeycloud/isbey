import { test, expect } from './fixtures/adminSession';
import type { Page } from '@playwright/test';
import type { WhatsAppStatus } from '../src/types/whatsapp';

const ready: WhatsAppStatus = { success: true, configured: true, verified: true, canManage: true, canSend: true, windowOpen: true, displayPhone: '+90 216 555 00 00', message: 'WhatsApp üzerinden yanıt gönderebilirsiniz.', messages: [{ id: 'incoming-test', direction: 'IN', text: 'Ürün hakkında bilgi alabilir miyim?', timestamp: Date.now() }] };
test.beforeEach(async ({ page, adminSession }) => {
  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.route(url => url.pathname === '/api/customers', route => route.fulfill({ json: { success: true, customers: [{ id: 'whatsapp-test', tenantId: adminSession.activeTenant.id, code: 'WA-001', type: 'CUSTOMER', title: 'WhatsApp Test Müşterisi', phone: '0537 512 78 10', balance: 0, totalDebit: 0, totalCredit: 0 }] } }));
  await page.route('**/communication/status', route => route.fulfill({ json: { success: true, ready: false, message: 'Yapay zekâ bağlantısı henüz kurulmadı.' } }));
});
async function openPanel(page: Page) {
  await page.goto('/'); await page.locator('aside').getByText('Cari', { exact: true }).click();
  await page.getByRole('button', { name: /için mesaj hazırla$/ }).first().click();
  await page.getByText('WhatsApp Business bağlantısı', { exact: true }).click();
  return page.locator('.communication-whatsapp');
}
test('unconfigured WhatsApp exposes setup, never claims connected and cannot send', async ({ page }) => {
  await page.route('**/communication/whatsapp', route => route.fulfill({ json: { ...ready, configured: false, verified: false, windowOpen: false, messages: [], displayPhone: undefined, message: 'Bu firma için WhatsApp Business bağlantısı kurulmadı.' } }));
  const panel = await openPanel(page);
  await expect(panel.getByText('Bu firma için WhatsApp Business bağlantısı kurulmadı.', { exact: true })).toBeVisible();
  await expect(panel.getByRole('link', { name: "Meta Business'ı aç" })).toHaveAttribute('href', 'https://business.facebook.com/');
  await expect(panel.getByRole('button', { name: 'WhatsApp üzerinden gönder' })).toHaveCount(0);
});
test('manual API reply works while AI is off and accepted is distinct from delivered', async ({ page }) => {
  let sends = 0;
  await page.route('**/communication/whatsapp', route => route.fulfill({ json: ready }));
  await page.route('**/communication/whatsapp/send', route => {
    sends++; const data = route.request().postDataJSON(); expect(data.body).toBe('Merhaba, nasıl yardımcı olabiliriz?'); expect(data.requestId).toMatch(/^[a-f0-9-]{36}$/); expect(Object.keys(data).sort()).toEqual(['body', 'requestId']);
    return route.fulfill({ json: { success: true, requestId: data.requestId, state: 'ACCEPTED', message: 'Meta mesajı kabul etti. Teslim durumu ayrıca bildirilir.' } });
  });
  const panel = await openPanel(page);
  await expect(page.getByRole('button', { name: 'Yapay zekâ ile taslak hazırla' })).toBeDisabled();
  await panel.getByRole('textbox', { name: 'WhatsApp mesajı', exact: true }).fill('Merhaba, nasıl yardımcı olabiliriz?');
  await panel.getByRole('button', { name: 'WhatsApp üzerinden gönder', exact: true }).click();
  await expect(panel.getByRole('status')).toHaveText('Meta mesajı kabul etti. Teslim durumu ayrıca bildirilir.');
  await expect(panel.getByRole('button', { name: 'WhatsApp üzerinden gönder', exact: true })).toBeDisabled(); expect(sends).toBe(1);
  await panel.getByRole('button', { name: 'Bu mesaja yanıt hazırla' }).click();
  await expect(page.getByRole('textbox', { name: 'Gelen müşteri mesajı', exact: true })).toHaveValue(ready.messages[0].text);
  await page.setViewportSize({ width: 390, height: 844 });
  const button = panel.getByRole('button', { name: 'WhatsApp üzerinden gönder', exact: true }); await button.scrollIntoViewIfNeeded(); await expect(button).toBeInViewport();
  const area = await panel.boundingBox(); expect(area!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: '.verify-tmp/whatsapp-mobile.png' });
});
test('expired service window prevents free text sending', async ({ page }) => {
  let sends = 0;
  await page.route('**/communication/whatsapp', route => route.fulfill({ json: { ...ready, windowOpen: false, message: '24 saatlik yanıt süresi açık değil.' } }));
  await page.route('**/communication/whatsapp/send', route => { sends++; return route.abort(); });
  const panel = await openPanel(page);
  await panel.getByRole('textbox', { name: 'WhatsApp mesajı', exact: true }).fill('İlk mesaj');
  await expect(panel.getByRole('button', { name: 'WhatsApp üzerinden gönder', exact: true })).toBeDisabled(); expect(sends).toBe(0);
});
test('ambiguous outcome blocks repeat sending and does not claim success', async ({ page }) => {
  let sends = 0;
  await page.route('**/communication/whatsapp', route => route.fulfill({ json: ready }));
  await page.route('**/communication/whatsapp/send', route => { sends++; return route.fulfill({ status: 202, json: { success: true, requestId: route.request().postDataJSON().requestId, state: 'UNKNOWN', message: 'Gönderim sonucu henüz doğrulanamadı. Mükerrer mesaj oluşmaması için otomatik tekrar yapılmadı.' } }); });
  const panel = await openPanel(page);
  await panel.getByRole('textbox', { name: 'WhatsApp mesajı', exact: true }).fill('Belirsiz sonuç');
  await panel.getByRole('button', { name: 'WhatsApp üzerinden gönder', exact: true }).click();
  await expect(panel.getByRole('status')).toHaveText(/Gönderim sonucu henüz doğrulanamadı/);
  await expect(panel.getByRole('button', { name: 'WhatsApp üzerinden gönder', exact: true })).toBeDisabled(); expect(sends).toBe(1);
});
test('viewer cannot manage connection or send and delivered receipt is visible', async ({ page }) => {
  await page.route('**/communication/whatsapp', route => route.fulfill({ json: { ...ready, canManage: false, canSend: false, messages: [{ id: 'outgoing', direction: 'OUT', text: 'Önceki mesaj', timestamp: Date.now(), state: 'ACCEPTED', delivery: 'delivered' }] } }));
  const panel = await openPanel(page);
  await expect(panel.getByRole('button', { name: 'Bağlantıyı kontrol et' })).toHaveCount(0);
  await expect(panel.getByText(/Teslim edildi/)).toBeVisible();
  await panel.getByRole('textbox', { name: 'WhatsApp mesajı', exact: true }).fill('Yetkisiz');
  await expect(panel.getByRole('button', { name: 'WhatsApp üzerinden gönder', exact: true })).toBeDisabled();
});
