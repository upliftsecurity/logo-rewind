// Privacy: processing an image makes no request to another origin, and no
// request carries image data; tracing fetches the tracer from the site
// itself. Two kinds of check: what the app actually requests while it works,
// and that the Content Security Policy stops the page and the engine's worker
// from reaching another origin at all.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { fixtureIds } from '@logo-rewind/fixtures/node';
import { dropFile, makeTestImages, openedImage, pasteFile } from './helpers.ts';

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

test('opening, separating, tracing and comparing images requests nothing from another origin and sends no data', async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const requests: { url: string; method: string; body: string | null }[] = [];
  page.context().on('request', (r) => requests.push({ url: r.url(), method: r.method(), body: r.postData() }));
  // The app works within its own policy: nothing it does is refused.
  await page.addInitScript(() => {
    (window as unknown as { violations: string[] }).violations = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { violations: string[] }).violations.push(`${e.effectiveDirective} ${e.blockedURI}`),
    );
  });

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
  await page.getByTestId('svg-input').setInputFiles({
    name: 'result.svg',
    mimeType: 'image/svg+xml',
    // An SVG that tries to load from elsewhere: drawn as an image, it can't.
    buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><image href="${trap.url}/svg-image.png" width="10" height="10"/><rect width="5" height="5"/></svg>`),
  });
  await expect(page.getByTestId('overlay-name')).toHaveText('result.svg');
  await page.waitForTimeout(500);

  const origin = new URL(baseURL!).origin;
  const http = requests.filter((r) => !r.url.startsWith('blob:') && !r.url.startsWith('data:'));
  expect(http.length).toBeGreaterThan(0);
  // The tracer: VTracer's WebAssembly, from the site itself.
  expect(http.filter((r) => r.url.endsWith('.wasm')).map((r) => new URL(r.url).pathname)).toEqual([expect.stringMatching(/^\/assets\/vtracer_wasm_bg-[\w-]+\.wasm$/)]);
  for (const r of http) {
    expect(new URL(r.url).origin, r.url).toBe(origin);
    expect(r.method, r.url).toBe('GET');
    expect(r.body, r.url).toBeNull();
    expect(new URL(r.url).search, r.url).toBe('');
  }
  expect(trap.hits).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { violations: string[] }).violations)).toEqual([]);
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
