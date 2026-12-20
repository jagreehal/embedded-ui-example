import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// Its own ports, so it never meets a running `pnpm dev`. The host is on another site
// (127.0.0.1, not localhost), as a real agency's would be.
const embedPort = '4110';
const hostPort = '4210';

// On macOS, Playwright's Firefox can fail to start with the real home folder. Others ignore this.
const firefoxHome = resolve('data/firefox-home');

mkdirSync(`${firefoxHome}/Library/Application Support`, { recursive: true });

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  reporter: 'list',
  // No page here may need JavaScript, the agency's or ours.
  use: { baseURL: `http://127.0.0.1:${hostPort}`, javaScriptEnabled: false, trace: 'retain-on-failure' },
  projects: [
    // Chrome asks before a public site may frame localhost. A real service isn't on localhost.
    { name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] } } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], launchOptions: { env: { ...process.env, CFFIXED_USER_HOME: firefoxHome } } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: 'rm -rf data/e2e && node e2e/server.ts',
    url: `http://127.0.0.1:${hostPort}`,
    env: { EMBED_PORT: embedPort, HOST_PORT: hostPort, DATA_DIR: 'data/e2e' },
    // A fresh server starts from an empty database.
    reuseExistingServer: false,
  },
});
