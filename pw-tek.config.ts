import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests', fullyParallel: false, workers: 1, retries: 0,
  reporter: [['list']], outputDir: '/tmp/pw-tek-out',
  use: { baseURL: 'http://127.0.0.1:4320', trace: 'off', screenshot: 'off' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node --import tsx tools/test-server.mjs',
    env: { ISBEY_E2E_PORT: '4320', ISBEY_DIST_DIR: '/tmp/dist-e2e' },
    url: 'http://127.0.0.1:4320/api/health', reuseExistingServer: false, timeout: 90000,
  },
});
