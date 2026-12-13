import { test, expect } from './fixtures/adminSession';
import fs from 'node:fs';
import path from 'node:path';

test('platform operator can approve a customer package request after checking bank payment', async ({ page, request, adminSession }) => {
  /**
   * ⚠️ 2026-12-03: `/api/auth/register` ARTIK PUBLIC DEĞİL — üyelik e-posta
   * doğrulamasını atlayan arka kapı olduğu için public listeden çıkarıldı
   * (server/middleware/securityGate.ts). Bu test 401 alıyordu.
   *
   * ÇÖZÜM: güvenlik kapısı GEVŞETİLMEDEN, gerçek self-servis akışı kullanılır:
   *   /register-by-vkn → e-posta kodu → /email-verification/verify → oturum.
   * Kod, test sunucusunun yakaladığı posta kutusundan okunur (gerçek SMTP yok).
   */
  const eposta = `sales-${Date.now()}@example.test`;
  const kayit = await request.post('/api/auth/register-by-vkn', { data: {
    fullName: 'Paket Onay Test Kullanıcısı', email: eposta,
    taxNumber: '6234567890', vknTckn: '6234567890', password: 'LocalTestPassword123!',
  } });
  expect(kayit.status(), `register-by-vkn: ${await kayit.text()}`).toBe(201);
  const kayitGovde = await kayit.json();
  expect(kayitGovde.token, 'doğrulama ÖNCESİ token verilmemeli').toBeFalsy();
  const kodBul = async () => {
    const son = Date.now() + 15000;
    for (;;) {
      const kok = path.resolve('.verify-tmp');
      const dosyalar = fs.existsSync(kok)
        ? fs.readdirSync(kok).filter(n => n.startsWith('e2e-'))
            .map(n => path.join(kok, n, 'e2e-postalar.json')).filter(f => fs.existsSync(f))
        : [];
      for (const d of dosyalar) {
        try {
          const liste = JSON.parse(fs.readFileSync(d, 'utf8')) as Array<{ to: string; text: string }>;
          const posta = [...liste].reverse().find(p => p.to.toLowerCase() === eposta.toLowerCase());
          const m = posta?.text.match(/\b(\d{6})\b/);
          if (m) return m[1];
        } catch { /* yazılıyor */ }
      }
      if (Date.now() > son) throw new Error('Doğrulama kodu bulunamadı');
      await new Promise(r => setTimeout(r, 200));
    }
  };
  const dogrula = await request.post('/api/auth/email-verification/verify', {
    data: { verificationId: kayitGovde.verificationId, code: await kodBul() },
  });
  expect(dogrula.status(), `verify: ${await dogrula.text()}`).toBe(200);
  const customer = await dogrula.json();
  expect(customer.token).toBeTruthy();
  const tenantId = customer.activeTenant?.id ?? customer.tenant?.id;
  expect(tenantId).toBeTruthy();
  const headers = { Authorization: `Bearer ${customer.token}` };
  const catalog = await (await request.get('/api/v1/plans', { headers })).json();
  const plan = catalog.plans.find((p: { status: string; monthlyPrice: number }) => p.status === 'ACTIVE' && p.monthlyPrice > 0);
  expect(plan).toBeTruthy();
  const expiry = await request.put(`/api/companies/${tenantId}/erp-subscription`, {
    headers: { Authorization: `Bearer ${adminSession.token}` },
    data: { startDate: '2020-01-01', endDate: '2020-01-14' },
  });
  expect(expiry.ok()).toBeTruthy();
  const expired = await (await request.get('/api/auth/me', { headers })).json();
  expect(expired.trial.decisionRequired).toBe(true);
  const order = await request.post('/api/e-services/plan-requests', { headers, data: { planId: plan.id, period: 'MONTHLY' } });
  expect(order.status()).toBe(201);

  await page.addInitScript(token => localStorage.setItem('isbey_token', token), adminSession.token);
  await page.goto('/');
  await page.locator('aside').getByRole('button', { name: 'Hizmetler ve Paketler', exact: true }).click();
  // ⚠️ VKN akışında firma ÜNVANI Hızlı Bilişim'den gelir (elle yazılmaz).
  // Bu yüzden talep listesindeki gerçek ünvan kullanılır.
  const operatorHeaders = { Authorization: `Bearer ${adminSession.token}` };
  const requests = (await (await request.get('/api/e-services/plan-requests',
    { headers: operatorHeaders })).json()).requests as Array<{ id: string; tenantId: string; planId: string; status: string; companyName: string }>;
  // Full runs contain requests created by earlier tests. Approve this customer's
  // request, never whichever unrelated request happens to be first in storage.
  const target = requests.find(item => item.tenantId === tenantId && item.planId === plan.id && item.status === 'REQUESTED');
  expect(target).toBeTruthy();
  const unchangedRequests = requests.filter(item => item.id !== target!.id).map(({ id, status }) => ({ id, status }));
  const gercekUnvan = target!.companyName;
  expect(gercekUnvan).toBeTruthy();
  const entry = page.getByRole('listitem').filter({ hasText: gercekUnvan });
  await expect(entry).toContainText('İncelemede');
  await entry.getByRole('button', { name: 'Talebi incele' }).click();
  const editor = page.getByRole('dialog', { name: 'Müşteri Paket Yönetimi' });
  await expect(editor.getByText('Kaydetmeden önce ödemeyi banka kaydından doğrulayın.', { exact: false })).toBeVisible();
  await expect(editor.getByRole('radio', { name: 'Ücretli' })).toBeChecked();
  await editor.getByLabel('Başlangıç tarihi').fill(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format());
  await editor.getByLabel('Bitiş tarihi').fill('2099-12-31');
  await editor.getByLabel('Değişiklik gerekçesi').fill('İzole test için banka kontrolü kaydı');
  await editor.getByRole('button', { name: 'Talebi Onayla ve Paketi Etkinleştir' }).click();
  await expect(editor).toHaveCount(0);
  await expect(entry).toContainText('Tamamlandı');
  const me = await (await request.get('/api/auth/me', { headers })).json();
  expect(me.activeTenant.selectedServicePlanIds).toEqual([plan.id]);
  expect(me.activeTenant.commercialSubscription.amount).toBe(plan.monthlyPrice);
  const after = (await (await request.get('/api/e-services/plan-requests', { headers: operatorHeaders })).json()).requests as typeof requests;
  expect(after.find(item => item.id === target!.id)?.status).toBe('COMPLETED');
  expect(after.filter(item => item.id !== target!.id).map(({ id, status }) => ({ id, status }))).toEqual(unchangedRequests);
});
