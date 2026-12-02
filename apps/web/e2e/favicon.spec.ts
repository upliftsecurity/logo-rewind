// The favicon set in Chromium and Firefox (upliftsecurity/logo-rewind#10): a
// page using the HTML snippet loads every file it names, and the SVG favicon
// draws its light colours in light mode and its dark colours in dark mode.
// It runs on the sets export makes from the model fixtures
// (fixtures/exports/favicon), each served as a site's root.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { decodePng, type RgbaImage } from '@logo-rewind/engine';

const SETS = fileURLToPath(new URL('../../../fixtures/exports/favicon/', import.meta.url));
const TYPES: Record<string, string> = {
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.html': 'text/html',
};

/** The SVG favicon as each mode draws it, with no <style>: light keeps the fills, dark has each class's fill swapped in. */
function expectedSvgs(svg: string): { light: string; dark: string; rules: number } {
  const style = /<style>(.*?)<\/style>\s*/s.exec(svg)!;
  const light = svg.replace(style[0], '');
  const rules = [...style[1]!.matchAll(/\.(dark-\d+) \{ fill: (#[0-9a-f]{6}); fill-opacity: ([\d.]+) \}/g)];
  let dark = light;
  for (const [, cls, fill, opacity] of rules) {
    dark = dark.replace(new RegExp(`<[a-z]+ [^>]*class="${cls}"[^>]*>`, 'g'), (tag) =>
      tag
        .replace(/ fill-opacity="[^"]*"/, '')
        .replace(/ fill="[^"]*"/, ` fill="${fill}" fill-opacity="${opacity}"`)
        .replace(` class="${cls}"`, ''),
    );
  }
  return { light, dark, rules: rules.length };
}

async function shot(page: Page, selector: string): Promise<RgbaImage> {
  return decodePng(new Uint8Array(await page.locator(selector).screenshot()));
}

/**
 * The largest difference in any channel, inside the image's outermost ring of
 * pixels. Where the logo meets the edge of its square, Chromium smooths that
 * edge a little differently for an SVG served and one written inline.
 */
function difference(a: RgbaImage, b: RgbaImage): number {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let worst = 0;
  for (let y = 1; y < a.height - 1; y++) {
    for (let i = (y * a.width + 1) * 4; i < (y * a.width + a.width - 1) * 4; i++) worst = Math.max(worst, Math.abs(a.data[i]! - b.data[i]!));
  }
  return worst;
}

for (const name of readdirSync(SETS).filter((n) => existsSync(join(SETS, n, 'head-snippet.html')))) {
  test.describe(`favicon set: ${name}`, () => {
    const root = join(SETS, name);
    let server: Server;
    let origin: string;
    const requested: string[] = [];

    test.beforeAll(async () => {
      server = createServer((req, res) => {
        const path = new URL(req.url ?? '/', 'http://x').pathname;
        requested.push(path);
        if (path === '/snippet-only') {
          const snippet = readFileSync(join(root, 'head-snippet.html'), 'utf8');
          res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><html><head><meta charset="utf-8"><title>${name}</title>\n${snippet}</head><body></body></html>`);
          return;
        }
        const file = join(root, path === '/' ? 'index.html' : path.slice(1));
        if (path.includes('..') || !existsSync(file)) {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    test.afterAll(async () => {
      await new Promise((resolve) => server.close(resolve));
    });

    test('a page using the HTML snippet loads every file it names', async ({ page }, info) => {
      const snippet = readFileSync(join(root, 'head-snippet.html'), 'utf8');
      // The owner's preview page uses it too.
      expect(readFileSync(join(root, 'index.html'), 'utf8')).toContain(snippet.trim());
      requested.length = 0;
      await page.goto(`${origin}/snippet-only`);
      if (info.project.name === 'firefox') {
        // Firefox loads a page's tab icon itself, before the checks below
        // fetch anything: it picks the SVG favicon over the .ico.
        await expect.poll(() => requested.includes('/favicon.svg')).toBe(true);
        expect(requested).not.toContain('/favicon.ico');
      }
      const loaded = await page.evaluate(async () => {
        const load = async (href: string) => {
          const res = await fetch(href);
          const type = res.headers.get('content-type');
          if (type === 'application/manifest+json') return { href, status: res.status, type, manifest: await res.json() };
          const img = new Image();
          img.src = href;
          await img.decode();
          return { href, status: res.status, type, width: img.naturalWidth, height: img.naturalHeight };
        };
        const out = [];
        for (const link of document.head.querySelectorAll<HTMLLinkElement>('link[href]')) {
          const got = await load(link.href);
          out.push({ rel: link.rel, ...got });
          if ('manifest' in got) {
            for (const icon of (got.manifest as { icons: { src: string; sizes: string }[] }).icons) {
              out.push({ rel: 'manifest icon', sizes: icon.sizes, ...(await load(new URL(icon.src, link.href).href)) });
            }
          }
        }
        return out;
      });
      const path = (href: string) => new URL(href).pathname.slice(1);
      expect(loaded.every((l) => l.status === 200)).toBe(true);
      const files = readdirSync(root).filter((f) => f !== 'index.html' && f !== 'head-snippet.html');
      expect([...new Set(loaded.map((l) => path(l.href)))].sort()).toEqual(files.sort());
      const find = (file: string) => loaded.find((l) => path(l.href) === file)!;
      expect(find('favicon.ico').type).toBe('image/x-icon');
      expect([16, 32, 48]).toContain(find('favicon.ico').width);
      expect(find('favicon.svg').type).toBe('image/svg+xml');
      expect(find('apple-touch-icon.png')).toMatchObject({ rel: 'apple-touch-icon', width: 180, height: 180 });
      for (const l of loaded.filter((x) => x.rel === 'manifest icon')) expect(`${l.width}x${l.height}`).toBe((l as { sizes: string }).sizes);
    });

    test('the SVG favicon draws its light colours in light mode and its dark colours in dark mode', async ({ browser }) => {
      const svg = readFileSync(join(root, 'favicon.svg'), 'utf8');
      const expected = expectedSvgs(svg);
      expect(expected.rules).toBeGreaterThan(0);
      const data = (s: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`;
      const seen: Record<string, RgbaImage> = {};
      for (const colorScheme of ['light', 'dark'] as const) {
        const context = await browser.newContext({ colorScheme });
        const page = await context.newPage();
        await page.goto(`${origin}/`);
        await page.evaluate(
          ([light, dark]) => {
            document.body.innerHTML = '';
            document.body.style.margin = '0';
            for (const [id, src] of [['icon', '/favicon.svg'], ['light', light], ['dark', dark]] as const) {
              const img = document.createElement('img');
              Object.assign(img, { id, src, width: 128, height: 128 });
              img.style.display = 'block';
              document.body.append(img);
            }
            return Promise.all([...document.images].map((i) => i.decode()));
          },
          [data(expected.light), data(expected.dark)],
        );
        const icon = await shot(page, '#icon');
        const light = await shot(page, '#light');
        const dark = await shot(page, '#dark');
        expect(difference(light, dark), 'the modes differ').toBeGreaterThan(64);
        expect(difference(icon, colorScheme === 'light' ? light : dark), colorScheme).toBeLessThanOrEqual(2);
        seen[colorScheme] = icon;
        await context.close();
      }
      expect(difference(seen.light!, seen.dark!)).toBeGreaterThan(64);
    });
  });
}
