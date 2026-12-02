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
  webServer: ['4317', '4318'].map(port => ({
    command: 'node --import tsx tools/test-server.mjs',
    // ⚠️ 2026-12-02: `tools/test-server.mjs` derlenmiş arayüzü `ISBEY_DIST_DIR`
    // altında arar. Verilmediğinde sunucu açılıyor ama arayüzü sunamıyor ve
    // TÜM tarayıcı testleri "element bulunamadı" ile düşüyordu (ölçüldü: 4/4 FAIL).
    env: { ISBEY_E2E_PORT: port, ISBEY_DIST_DIR: process.env.ISBEY_DIST_DIR || 'dist' },
    url: `http://127.0.0.1:${port}/api/health`, reuseExistingServer: false, timeout: 60000,
  })),
});
