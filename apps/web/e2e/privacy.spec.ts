// Privacy: processing an image makes no request to another origin, and no
// request carries image data; tracing fetches the tracer from the site
// itself. Two kinds of check: what the app actually requests while it works,
// in the fixtures build and in the production build served as GitHub Pages
// serves it, and that the Content Security Policy stops the page and the
// engine's worker from reaching another origin at all.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { FIXTURES_DIR, fixtureIds } from '@logo-rewind/fixtures/node';
import { dropFile, makeTestImages, openedImage, pasteFile } from './helpers.ts';
import { SEPARATED, currentLabel } from './shape-helpers.ts';
import { SITE_PATH, SITE_PORT } from './site.ts';

let images: Awaited<ReturnType<typeof makeTestImages>>;
/** A server on another origin that counts every request it gets. */
let trap: { server: Server; url: string; hits: string[] };

test.beforeAll(async ({}, info) => {
  images = await makeTestImages(info.outputPath('images'));
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.end('caught');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  trap = { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits };
});

test.afterAll(async () => {
  await new Promise((resolve) => trap.server.close(resolve));
});

/**
 * Records every request the page and its workers make, and every refusal by
 * the Content Security Policy: nothing the app does should be refused.
 */
async function watch(page: Page) {
  const requests: { url: string; method: string; body: string | null }[] = [];
  page.context().on('request', (r) => requests.push({ url: r.url(), method: r.method(), body: r.postData() }));
  await page.addInitScript(() => {
    (window as unknown as { violations: string[] }).violations = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { violations: string[] }).violations.push(`${e.effectiveDirective} ${e.blockedURI}`),
    );
  });
  return {
    /** The requests over HTTP: not the app's own blob: and data: URLs. */
    http: () => requests.filter((r) => !r.url.startsWith('blob:') && !r.url.startsWith('data:')),
    violations: () => page.evaluate(() => (window as unknown as { violations: string[] }).violations),
  };
}

/** Every request reads a file from `origin`: GET, with no body and no query. */
function expectOwnFilesOnly(http: { url: string; method: string; body: string | null }[], origin: string) {
  expect(http.length).toBeGreaterThan(0);
  for (const r of http) {
    expect(new URL(r.url).origin, r.url).toBe(origin);
    expect(r.method, r.url).toBe('GET');
    expect(r.body, r.url).toBeNull();
    expect(new URL(r.url).search, r.url).toBe('');
  }
}

/** Compares with an SVG that tries to load an image from the trap: drawn as an image, it can't. */
async function compareWithHostileSvg(page: Page) {
  await page.getByTestId('svg-input').setInputFiles({
    name: 'result.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><image href="${trap.url}/svg-image.png" width="10" height="10"/><rect width="5" height="5"/></svg>`),
  });
  await expect(page.getByTestId('overlay-name')).toHaveText('result.svg');
}

test('opening, separating, tracing and comparing images requests nothing from another origin and sends no data', async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const watched = await watch(page);

  await page.goto('/');
  for (const image of [images.png, images.transparentPng, images.jpeg, images.webp, images.largePng]) {
    await page.getByTestId('file-input').setInputFiles(image.path);
    await openedImage(page, image.name);
  }
  await dropFile(page, images.png);
  await pasteFile(page, images.webp);
  await openedImage(page, images.webp.name);
  for (const id of fixtureIds()) {
    await page.getByTestId('test-logo').selectOption(id);
    await openedImage(page, id);
  }
  await page.getByTestId('file-input').setInputFiles(images.png.path);
  await openedImage(page, images.png.name);
  await page.getByTestId('separate').click();
  await expect(page.locator('[data-testid=version][data-current=true]')).toHaveText(/^Separated into /, { timeout: 60_000 });
  await page.getByTestId('trace').click();
  await expect(page.locator('[data-testid=version][data-current=true]')).toHaveText(/^Traced /, { timeout: 60_000 });
  await compareWithHostileSvg(page);
  await page.waitForTimeout(500);

  const http = watched.http();
  // The tracer: VTracer's WebAssembly, from the site itself.
  expect(http.filter((r) => r.url.endsWith('.wasm')).map((r) => new URL(r.url).pathname)).toEqual([expect.stringMatching(/^\/assets\/vtracer_wasm_bg-[\w-]+\.wasm$/)]);
  expectOwnFilesOnly(http, new URL(baseURL!).origin);
  expect(trap.hits).toEqual([]);
  expect(await watched.violations()).toEqual([]);
});

/** The test logo the production build is checked on: the smallest, so the steps are quick. */
const SITE_LOGO = 'concept-c-kansei';

test('the production build, served under the site’s path, runs every step on a logo and requests nothing but its own files', async ({ page }) => {
  test.setTimeout(300_000);
  const watched = await watch(page);
  const site = `http://127.0.0.1:${SITE_PORT}${SITE_PATH}`;

  await page.goto(site);
  await expect(page.getByTestId('test-logo')).toHaveCount(0);
  await page.getByTestId('file-input').setInputFiles(join(FIXTURES_DIR, SITE_LOGO, 'source.png'));
  await openedImage(page, 'source.png');
  for (const [step, label] of [
    ['separate', SEPARATED],
    ['trace', /^Traced \d+ shapes?$/],
    ['fit', /^Fitted \d+ shapes?$/],
    ['repaint', /^Repainted \d+ shapes?$/],
  ] as const) {
    await page.getByTestId(step).click();
    await expect(currentLabel(page)).toHaveText(label, { timeout: 120_000 });
  }
  await expect(page.getByTestId('error')).toHaveCount(0);
  for (const button of ['export-svg-gradient', 'export-svg-flat']) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId(button).click()]);
    expect(file.suggestedFilename(), button).toMatch(/\.svg$/);
  }
  await expect(page.getByTestId('export')).toHaveAttribute('data-making', 'false', { timeout: 30_000 });
  const [zip] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-favicon').click()]);
  expect(zip.suggestedFilename()).toMatch(/\.zip$/);
  await compareWithHostileSvg(page);

  const http = watched.http();
  // Every file from under the site's path: the page, its scripts and styles, and the tracer.
  for (const r of http) expect(new URL(r.url).pathname, r.url).toMatch(new RegExp(`^${SITE_PATH}`));
  expect(http.filter((r) => r.url.endsWith('.wasm')).map((r) => new URL(r.url).pathname)).toEqual([
    expect.stringMatching(new RegExp(`^${SITE_PATH}assets/vtracer_wasm_bg-[\\w-]+\\.wasm$`)),
  ]);
  expectOwnFilesOnly(http, new URL(site).origin);
  expect(trap.hits).toEqual([]);
  expect(await watched.violations()).toEqual([]);

  // The landing text links the source, and both it and the page's description say the image stays on the computer.
  await expect(page.locator('header')).toContainText('It stays on your computer: nothing is uploaded.');
  await expect(page.locator('header').getByRole('link', { name: 'open source' })).toHaveAttribute('href', 'https://github.com/upliftsecurity/logo-rewind');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /your image never leaves your computer\.$/);
  // The footer links Kansei's site, and its link to the third-party notices finds them under the site's path.
  await expect(page.locator('footer')).toContainText('Built with Kansei');
  await expect(page.locator('footer').getByRole('link', { name: 'Kansei', exact: true })).toHaveAttribute('href', 'https://kansei.sh');
  const notices = await page.getByRole('link', { name: 'Third-party notices' }).getAttribute('href');
  expect(notices).toBe(`${SITE_PATH}third-party-notices.txt`);
  expect(await (await page.request.get(new URL(notices!, site).href)).text()).toContain('VTracer (@visioncortex/vtracer)');
});

test('the Content Security Policy stops the page and the engine’s worker from reaching another origin', async ({ page }) => {
  await page.goto('/');
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(policy).toContain("connect-src 'self'");

  await page.getByTestId('file-input').setInputFiles(images.png.path);
  await openedImage(page, images.png.name);

  const blocked = await page.evaluate(async (url) => {
    const directives: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => directives.push(e.effectiveDirective));
    const outcome = async (p: Promise<unknown>) => p.then(() => 'sent', () => 'refused');
    const results = {
      fetch: await outcome(fetch(`${url}/fetch`, { method: 'POST', body: 'pixels' })),
      xhr: await outcome(
        new Promise((resolve, reject) => {
          const x = new XMLHttpRequest();
          x.open('POST', `${url}/xhr`);
          x.onload = resolve;
          x.onerror = reject;
          x.send('pixels');
        }),
      ),
      beacon: navigator.sendBeacon(`${url}/beacon`, 'pixels') ? 'queued' : 'refused',
      image: await outcome(
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = resolve;
          img.onerror = reject;
          img.src = `${url}/image.png?pixels`;
        }),
      ),
      websocket: await outcome(
        new Promise((resolve, reject) => {
          try {
            const ws = new WebSocket(url.replace('http', 'ws') + '/socket');
            ws.onopen = resolve;
            ws.onerror = reject;
          } catch (e) {
            reject(e);
          }
        }),
      ),
    };
    await new Promise((r) => setTimeout(r, 200));
    return { results, directives };
  }, trap.url);
  expect(blocked.results).toMatchObject({ fetch: 'refused', xhr: 'refused', image: 'refused', websocket: 'refused' });
  expect(blocked.directives).toEqual(expect.arrayContaining(['connect-src', 'img-src']));

  // The engine's worker: started from a blob: URL, so the page's policy covers it.
  const worker = page.workers()[0];
  expect(worker, 'the engine worker is running').toBeDefined();
  expect(worker!.url()).toMatch(/^blob:/);
  const fromWorker = await worker!.evaluate(async (url) => {
    try {
      await fetch(`${url}/from-worker`, { method: 'POST', body: 'pixels' });
      return 'sent';
    } catch {
      return 'refused';
    }
  }, trap.url);
  expect(fromWorker).toBe('refused');

  await page.waitForTimeout(500);
  expect(trap.hits).toEqual([]);
});

test('the production build carries the policy and leaves the test logos out', () => {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  const html = readFileSync(`${dist}index.html`, 'utf8');
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1];
  expect(policy).toContain("connect-src 'self'");
  // Before any script or stylesheet, or they would load outside it.
  expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.search(/<script|<link/));
  const fixturesPolicy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(
    readFileSync(fileURLToPath(new URL('../dist-fixtures/index.html', import.meta.url)), 'utf8'),
  )?.[1];
  expect(fixturesPolicy).toBe(policy);
  expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval';");
  // Scripts and styles, and the tracer's WebAssembly; nothing else.
  const assets = readdirSync(`${dist}assets`);
  expect(assets.filter((f) => !/\.(js|css)$/.test(f))).toEqual([expect.stringMatching(/^vtracer_wasm_bg-[\w-]+\.wasm$/)]);
  for (const f of assets) expect(readFileSync(`${dist}assets/${f}`, 'utf8'), f).not.toContain('concept-');
  // The notices for the third-party code it serves, VTracer's among them (scripts/check-licenses.mjs checks they are complete).
  expect(readFileSync(`${dist}third-party-notices.txt`, 'utf8')).toContain('VTracer (@visioncortex/vtracer)');
});
