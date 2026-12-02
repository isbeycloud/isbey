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
    env: { ISBEY_E2E_PORT: port },
    url: `http://127.0.0.1:${port}/api/health`, reuseExistingServer: false, timeout: 60000,
  })),
});
