import { defineConfig, devices } from '@playwright/test';

// Its own ports, so it never meets a running `pnpm dev`. The host is on another site
// (127.0.0.1, not localhost), as a real agency's would be.
const embedPort = '4110';
const hostPort = '4210';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${hostPort}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'rm -rf data/e2e && pnpm dev',
    url: `http://127.0.0.1:${hostPort}`,
    env: { EMBED_PORT: embedPort, HOST_PORT: hostPort, DATA_DIR: 'data/e2e' },
    // A fresh server starts from an empty database.
    reuseExistingServer: false,
  },
});
