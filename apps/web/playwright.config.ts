import { defineConfig, devices } from '@playwright/test';

const PORT = 4317;

// The browser tests run against built files, as visitors get them: the
// production build (checked on disk) and the fixtures build (served), which
// is the same app plus the test logos. The favicon set's test serves its own
// files, and runs in Firefox too.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testMatch: 'favicon.spec.ts' },
  ],
  webServer: {
    command: `vite build && LR_OUT_DIR=dist-fixtures vite build --mode fixtures && vite preview --outDir dist-fixtures --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
