import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests', fullyParallel: false, forbidOnly: !!process.env.CI,
  retries: 0, workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: 'http://127.0.0.1:4317', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'chromium', testIgnore: '**/application.spec.ts', use: { ...devices['Desktop Chrome'] } },
    { name: 'chromium-auth', testMatch: '**/application.spec.ts', use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:4318' } },
  ],
  webServer: ['4317', '4318', '4319'].map(port => ({
    command: 'node --import tsx tools/test-server.mjs',
    // ⚠️ 2026-12-02: `tools/test-server.mjs` derlenmiş arayüzü `ISBEY_DIST_DIR`
    // altında arar. Verilmediğinde sunucu açılıyor ama arayüzü sunamıyor ve
    // TÜM tarayıcı testleri "element bulunamadı" ile düşüyordu (ölçüldü: 4/4 FAIL).
    //
    // ⚠️ 2026-12-04: 4319 = "POSTA YAPILANDIRILMAMIŞ" sunucusu.
    // `tests/13-user-accounts.spec.ts` gerçek `mailReadiness` yanıtını ölçer.
    // Varsayılan sunucular posta taklidi için SMTP'yi DOLDURUR (tools/test-server.mjs);
    // bu yüzden "sunucu yapılandırılmamış" durumu hiç oluşmuyordu ve assertion
    // gevşetilmek zorunda kalınmıştı. `E2E_SMTP_KAPALI=1` ile AYNI test
    // sunucusu, SMTP DOLDURMADAN açılır; üretim kodunda karşılığı yoktur.
    env: {
      ISBEY_E2E_PORT: port,
      ISBEY_DIST_DIR: process.env.ISBEY_DIST_DIR || 'dist',
      ...(port === '4319' ? { E2E_SMTP_KAPALI: '1' } : {}),
    },
    url: `http://127.0.0.1:${port}/api/health`, reuseExistingServer: false, timeout: 60000,
  })),
});
