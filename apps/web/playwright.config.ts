import { availableParallelism } from 'node:os';
import { defineConfig, devices } from '@playwright/test';
import { SITE_PATH, SITE_PORT } from './e2e/site.ts';

const PORT = 4317;

// Half the CPUs, as Playwright's own default, but only those this process
// may use. Playwright counts every CPU the machine has: in a CI container
// allowed 4 of the host's 32 CPUs, it ran 16 browsers at once (#72).
const WORKERS = Math.max(1, Math.floor(availableParallelism() / 2));

// The browser tests run against built files, as visitors get them: the
// fixtures build, which is the same app plus the test logos, served at the
// root; and the production build, served under SITE_PATH as GitHub Pages
// serves it, and checked on disk too. The favicon set's test serves its own
// files, and runs in Firefox too.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: WORKERS,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testMatch: 'favicon.spec.ts' },
  ],
  // Playwright starts these in order, each once the one before answers, so
  // the first makes both builds before the second serves one.
  webServer: [
    {
      command: `LR_BASE=${SITE_PATH} vite build && LR_OUT_DIR=dist-fixtures vite build --mode fixtures && vite preview --outDir dist-fixtures --host 127.0.0.1 --port ${PORT} --strictPort`,
      url: `http://127.0.0.1:${PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `LR_BASE=${SITE_PATH} vite preview --host 127.0.0.1 --port ${SITE_PORT} --strictPort`,
      url: `http://127.0.0.1:${SITE_PORT}${SITE_PATH}`,
      reuseExistingServer: false,
    },
  ],
});
