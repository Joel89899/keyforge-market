import { existsSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

// End-to-end tests run against a real API and database started just for them (e2e/start-api.sh)
// and a Vite dev server proxying to it. Browser: CHROMIUM if set, else the system Chromium when
// present, else Playwright's own download.
const chromium = process.env.CHROMIUM ?? (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
const launchOptions = chromium ? { executablePath: chromium } : {}

export default defineConfig({
  testDir: 'e2e',
  workers: 1, // one browser at a time: kinder to the laptop, and tests share one database
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  timeout: 30_000,
  expect: { timeout: 7_000 },
  use: {
    baseURL: 'http://localhost:5174',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, launchOptions } },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 }, launchOptions } },
  ],
  webServer: [
    {
      command: 'bash e2e/start-api.sh',
      url: 'http://127.0.0.1:8091/api/health',
      timeout: 180_000,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: 'npx vite --port 5174 --strictPort',
      url: 'http://localhost:5174',
      env: { API_URL: 'http://127.0.0.1:8091' },
      timeout: 60_000,
      reuseExistingServer: false,
    },
  ],
})
