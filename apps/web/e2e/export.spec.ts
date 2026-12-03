// The export panel (upliftsecurity/logo-rewind#10, "In the app"): on the
// current version, download each SVG and the favicon set; pick the version for
// each app icon, each light and dark variant and the tile's colour; see each
// icon at its real size on a light and a dark tab. What the app downloads is
// checked against what the engine makes from the same document in Node.
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { NodeRasterizer } from '@logo-rewind/raster-node';
import {
  FAVICON_FILES,
  LR_NAMESPACE,
  colorToHex,
  decodePng,
  exportSvg,
  faviconSet,
  iconFrame,
  svgToDocument,
  type FaviconOptions,
  type FaviconSet,
  type LogoDocument,
  type RgbaImage,
} from '@logo-rewind/engine';
import { makeTestImages } from './helpers.ts';
import { at, openLogo, run, shown } from './history-helpers.ts';

/**
 * Shapes for the 300 × 200 test logo: a grey band in a fade, painted first; a
 * yellow disc, too pale for a light tab; a navy block, too dark for a dark
 * one; and a white dot drawn only inside the block.
 */
const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" width="300" height="200">
  <defs><linearGradient id="fade" gradientUnits="userSpaceOnUse" x1="20" y1="0" x2="280" y2="0"><stop offset="0" stop-color="#5f5f5f"/><stop offset="1" stop-color="#bfbfbf"/></linearGradient></defs>
  <rect id="band" x="20" y="165" width="260" height="30" fill="url(#fade)"/>
  <circle id="spark" cx="90" cy="90" r="60" fill="#ffd166"/>
  <rect id="block" x="170" y="30" width="100" height="120" fill="#1a2b5c"/>
  <circle id="dot" cx="220" cy="90" r="20" fill="#ffffff"/>
</svg>`;

const DOC: LogoDocument = svgToDocument(LOGO).document;
/** The same shapes over a teal background, as a redraw that removed a backdrop leaves them. */
const TEAL = '#2a9d8f';
const LOGO_ON_TEAL = LOGO.replace('<svg ', `<svg xmlns:lr="${LR_NAMESPACE}" lr:background="${TEAL}" `);
const DATE = new Date(2026, 11, 2);
const node = new NodeRasterizer();
/** The set the engine makes in Node, with the same options. */
const engineSet = (options: FaviconOptions = {}): Promise<FaviconSet> => faviconSet(DOC, node, { date: DATE, ...options });
const engineFile = (set: FaviconSet, name: string) => set.files.find((f) => f.name === name)!.bytes;

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** A stored zip's files, by name, in its order. */
function readZip(zip: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = zip.length - 22;
  let central = view.getUint32(end + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    const nameLength = view.getUint16(central + 28, true);
    const local = view.getUint32(central + 42, true);
    const size = view.getUint32(local + 18, true);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    out.set(text(zip.subarray(central + 46, central + 46 + nameLength)), zip.subarray(start, start + size));
    central += 46 + nameLength + view.getUint16(central + 30, true) + view.getUint16(central + 32, true);
  }
  return out;
}

/** Clicks a button that downloads a file; the file's name and bytes. */
async function downloaded(page: Page, button: Locator): Promise<{ name: string; bytes: Uint8Array }> {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return { name: file.suggestedFilename(), bytes: new Uint8Array(readFileSync((await file.path())!)) };
}

/** Waits until the panel has made the favicon set for its latest choices. */
async function made(page: Page) {
  await expect(page.getByTestId('export')).toHaveAttribute('data-making', 'false', { timeout: 30_000 });
  await expect(page.getByTestId('export-favicon')).toBeEnabled();
}

/** The favicon set the panel downloads now, by file name. */
async function zipped(page: Page): Promise<Map<string, Uint8Array>> {
  await made(page);
  const zip = await downloaded(page, page.getByTestId('export-favicon'));
  expect(zip.name).toBe('logo-favicon.zip');
  return readZip(zip.bytes);
}

const pixel = (img: RgbaImage, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];
const near = (a: number[], b: number[], tolerance: number) => a.every((v, i) => Math.abs(v - b[i]!) <= tolerance);
const rgba = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(255);

/** Where a point of the logo falls in an icon `size` px across. */
function iconPoint(kind: 'tab' | 'app', size: number, x: number, y: number): [number, number] {
  const { viewBox: v } = iconFrame(DOC, size, kind)!;
  return [Math.floor(((x - v.x) / v.width) * size), Math.floor(((y - v.y) / v.height) * size)];
}

let images: Awaited<ReturnType<typeof makeTestImages>>;
test.beforeAll(async ({}, info) => {
  images = await makeTestImages(info.outputPath('images'));
});

/** Opens the test logo and gives it the shapes above, or those of `svg`. */
async function withShapes(page: Page, svg = LOGO): Promise<string> {
  await page.goto('/');
  await openLogo(page, images.png);
  await expect(page.getByTestId('export-none')).toHaveText('This version has no shapes yet, so there is nothing to export.');
  return run(page, 'test-shapes', svg);
}

test('downloads the gradient and the flat SVG of the current version, as the engine writes them', async ({ page }) => {
  await withShapes(page);
  for (const version of ['gradient', 'flat'] as const) {
    const svg = await downloaded(page, page.getByTestId(`export-svg-${version}`));
    expect(svg.name).toBe(`logo-${version}.svg`);
    expect(text(svg.bytes)).toBe(exportSvg(DOC, { version }));
  }
  expect(exportSvg(DOC, { version: 'gradient' })).toContain('linearGradient');
  expect(exportSvg(DOC, { version: 'flat' })).not.toContain('linearGradient');
});

test('the favicon set: each colour checked on both tabs, with variants picked, as one zip', async ({ page }) => {
  test.setTimeout(120_000);
  await withShapes(page);
  await made(page);

  // Each colour once, in painting order: the band's fade as its flat colour, then the yellow, the navy and the white.
  const rows = page.getByTestId('tab-color');
  await expect(rows).toHaveCount(4);
  const [band, yellow, navy, white] = [rows.nth(0), rows.nth(1), rows.nth(2), rows.nth(3)];
  await expect(yellow).toHaveAttribute('data-key', '#ffd166/1');
  await expect(navy).toHaveAttribute('data-key', '#1a2b5c/1');
  await expect(white).toHaveAttribute('data-key', '#ffffff/1');
  for (const mode of ['light', 'dark']) await expect(band.getByTestId(`mode-${mode}`)).toContainText('kept as it is');
  await expect(yellow.getByTestId('mode-light')).toContainText(/Light tab: 1\.\d:1, under 3:1/);
  await expect(yellow.getByTestId('mode-dark')).toContainText('kept as it is');
  await expect(navy.getByTestId('mode-dark')).toContainText(/Dark tab: 1\.\d:1, under 3:1/);
  await expect(white.getByTestId('inside')).toBeVisible();

  // By default: each suggestion, the gradient version and no tile (the opened image's document has no background).
  const plain = await engineSet();
  let files = await zipped(page);
  expect([...files.keys()]).toEqual(plain.files.map((f) => f.name));
  for (const name of [FAVICON_FILES.svg, FAVICON_FILES.manifest, FAVICON_FILES.snippet]) {
    expect(text(files.get(name)!), name).toBe(text(engineFile(plain, name)));
  }
  for (const [name, size] of [[FAVICON_FILES.appleTouchIcon, 180], [FAVICON_FILES.icon192, 192], [FAVICON_FILES.icon512, 512]] as const) {
    const png = decodePng(files.get(name)!);
    expect([png.width, png.height]).toEqual([size, size]);
    expect(pixel(png, 0, 0)[3]).toBe(0);
  }
  const suggested = plain.colors.find((c) => c.key === '#ffd166/1')!.light.suggestion!;
  await expect(yellow.getByTestId('variant-light')).toHaveValue('suggestion');
  await expect(yellow.getByTestId('variant-light-ratio')).toHaveText(/^3\.\d:1$/);

  // The yellow kept as it is on the light tab; the navy drawn on the dark tab in another colour of the logo, then in any colour.
  await yellow.getByTestId('variant-light').selectOption('keep');
  await expect(yellow.getByTestId('variant-light-ratio')).toHaveClass(/short/);
  await navy.getByTestId('variant-dark').selectOption({ label: 'From the logo: #ffd166' });
  files = await zipped(page);
  let picked = await engineSet({ light: { '#ffd166/1': { kind: 'solid', color: { r: 0xff, g: 0xd1, b: 0x66 }, opacity: 1 } }, dark: { '#1a2b5c/1': plain.colors[1]!.paint } });
  expect(text(files.get(FAVICON_FILES.svg)!)).toBe(text(engineFile(picked, FAVICON_FILES.svg)));
  expect(text(files.get(FAVICON_FILES.svg)!)).toMatch(/<circle id="spark"[^>]* fill="#ffd166"/);
  expect(text(files.get(FAVICON_FILES.svg)!)).not.toContain(colorToHex(suggested.color));

  await navy.getByTestId('variant-dark').selectOption('any');
  await navy.getByTestId('variant-dark-color').fill('#e0f0ff');
  await expect(navy.getByTestId('variant-dark-ratio')).not.toHaveClass(/short/);
  files = await zipped(page);
  expect(text(files.get(FAVICON_FILES.svg)!)).toContain('fill: #e0f0ff; fill-opacity: 1');

  // The 512 px icon in the flat version, on a tile; then with the tile off again.
  await page.getByTestId('app-version-512').selectOption('flat');
  await page.getByTestId('tile-on').check();
  await page.getByTestId('tile-color').fill('#102030');
  files = await zipped(page);
  const icon512 = decodePng(files.get(FAVICON_FILES.icon512)!);
  expect(pixel(icon512, 0, 0)).toEqual([0x10, 0x20, 0x30, 255]);
  expect(text(files.get(FAVICON_FILES.manifest)!)).toContain('"purpose": "maskable"');
  // The band's left end: the fade's dark end in the gradient version (the 192 px icon), its flat grey in the flat one.
  const [x512, y512] = iconPoint('app', 512, 24, 180);
  expect(near(pixel(icon512, x512, y512), rgba('#8f8f8f'), 3), String(pixel(icon512, x512, y512))).toBe(true);
  const icon192 = decodePng(files.get(FAVICON_FILES.icon192)!);
  const [x192, y192] = iconPoint('app', 192, 24, 180);
  expect(near(pixel(icon192, x192, y192), rgba('#616161'), 6), String(pixel(icon192, x192, y192))).toBe(true);

  await page.getByTestId('tile-on').uncheck();
  await expect(page.getByTestId('tile-color')).toBeDisabled();
  files = await zipped(page);
  expect(pixel(decodePng(files.get(FAVICON_FILES.icon512)!), 0, 0)[3]).toBe(0);
  expect(text(files.get(FAVICON_FILES.manifest)!)).not.toContain('maskable');
});

test("the tile starts in the logo's background, and comes back in its colour when turned off and on", async ({ page }) => {
  test.setTimeout(120_000);
  await withShapes(page, LOGO_ON_TEAL);
  const on = page.getByTestId('tile-on');
  const color = page.getByTestId('tile-color');
  const corner = async () => pixel(decodePng((await zipped(page)).get(FAVICON_FILES.icon512)!), 0, 0);

  await expect(on).toBeChecked();
  await expect(color).toBeEnabled();
  await expect(color).toHaveValue(TEAL);
  expect(await corner()).toEqual(rgba(TEAL));

  await on.uncheck();
  await expect(color).toBeDisabled();
  await expect(color).toHaveValue(TEAL);
  expect((await corner())[3]).toBe(0);

  await on.check();
  await expect(color).toBeEnabled();
  await expect(color).toHaveValue(TEAL);
  expect(await corner()).toEqual(rgba(TEAL));

  // A colour picked comes back the same way.
  await color.fill('#102030');
  await on.uncheck();
  await expect(color).toHaveValue('#102030');
  await on.check();
  await expect(color).toHaveValue('#102030');
  expect(await corner()).toEqual([0x10, 0x20, 0x30, 255]);
});

test('the icons at real size on a light and a dark tab, following the current version', async ({ page }) => {
  test.setTimeout(120_000);
  const shapes = await withShapes(page);
  await made(page);
  await page.getByTestId('show-icons').click();
  const view = page.getByTestId('icons-view');
  await expect(view).toHaveAttribute('data-version', shapes);
  await expect(page.getByTestId('image')).toBeHidden();

  for (const mode of ['light', 'dark'] as const) {
    const box = page.getByTestId(`icons-${mode}`);
    await expect(box).toHaveCSS('background-color', mode === 'light' ? 'rgb(255, 255, 255)' : 'rgb(66, 65, 77)');
    // Each icon is shown at its own size in CSS px, the app icons' images being that many px across.
    const sizes = (id: string) => box.getByTestId(id).evaluateAll((imgs) => imgs.map((i) => [i.getBoundingClientRect().width, (i as HTMLImageElement).naturalWidth]));
    await expect.poll(() => sizes('app-icon-' + mode)).toEqual([[180, 180], [192, 192], [512, 512]]);
    await expect.poll(() => sizes('ico-' + mode)).toEqual([[16, 16], [32, 32], [48, 48]]);
    expect((await sizes('tab-icon-' + mode)).map(([w]) => w)).toEqual([16, 32, 48]);
  }

  // The tab icon in each mode's colours: the yellow takes its suggestion on the light tab only, the navy on the dark tab only.
  const plain = await engineSet();
  const paints = Object.fromEntries(plain.tabPaints.map((t) => [t.key, t]));
  /** A pixel of the 48 px tab icon of a mode, as the page draws it. */
  const tabPixel = (mode: string, x: number, y: number) =>
    page.evaluate(
      async ({ mode, x, y }) => {
        const img = document.querySelectorAll<HTMLImageElement>(`[data-testid=tab-icon-${mode}]`)[2]!;
        await img.decode();
        const ctx = Object.assign(document.createElement('canvas'), { width: 48, height: 48 }).getContext('2d')!;
        ctx.drawImage(img, 0, 0, 48, 48);
        return [...ctx.getImageData(x, y, 1, 1).data];
      },
      { mode, x, y },
    );
  const [sx, sy] = iconPoint('tab', 48, 90, 90);
  const [bx, by] = iconPoint('tab', 48, 185, 50);
  for (const mode of ['light', 'dark'] as const) {
    expect(near(await tabPixel(mode, sx, sy), rgba(colorToHex(paints['#ffd166/1']![mode].color)), 2)).toBe(true);
    expect(near(await tabPixel(mode, bx, by), rgba(colorToHex(paints['#1a2b5c/1']![mode].color)), 2)).toBe(true);
  }
  expect(colorToHex(paints['#ffd166/1']!.light.color)).not.toBe('#ffd166');
  expect(colorToHex(paints['#1a2b5c/1']!.dark.color)).not.toBe('#1a2b5c');

  // Back to the opened image, which has no shapes: the logo again. Forward: the icons of the shapes once they are made.
  await page.getByTestId('back').click();
  // The note shows once the move is made; the current version is read after it.
  await expect(page.getByTestId('export-none')).toBeVisible();
  const opened = await shown(page);
  await expect(view).toHaveCount(0);
  await page.getByTestId('forward').click();
  await expect(view).toHaveAttribute('data-version', shapes, { timeout: 30_000 });
  await page.getByTestId('show-icons').click();
  await at(page, shapes);
  expect(opened).not.toBe(shapes);
});

test("the logo's view, hidden while the icons are shown, keeps its SVG to compare and its small-size check", async ({ page }) => {
  test.setTimeout(120_000);
  await withShapes(page);
  await made(page);
  await page.getByTestId('svg-input').setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(LOGO) });
  await expect(page.getByTestId('overlay-name')).toHaveText('logo.svg');
  await expect(page.getByTestId('small-sizes')).toHaveAttribute('data-state', 'ready');
  await page.getByTestId('small-density-2').check();

  await page.getByTestId('show-icons').click();
  await expect(page.getByTestId('icons-view')).toBeVisible();
  await expect(page.getByTestId('image')).toBeHidden();
  await page.getByTestId('show-icons').click();
  await expect(page.getByTestId('icons-view')).toHaveCount(0);
  await expect(page.getByTestId('image')).toBeVisible();
  await expect(page.getByTestId('overlay-name')).toHaveText('logo.svg');
  await expect(page.getByTestId('small-source')).toHaveText('The compared SVG, logo.svg');
  await expect(page.getByTestId('small-density-2')).toBeChecked();
});

test("a version that export can't draw says why, in the panel", async ({ page }) => {
  await page.goto('/');
  await openLogo(page, images.png);
  await run(page, 'test-shapes', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" width="300" height="200"><rect x="10" y="10" width="0.001" height="0.001"/></svg>');
  await expect(page.getByTestId('export-error')).toHaveText('Every shape is too small to draw at 0.01 units.', { timeout: 30_000 });
  await expect(page.getByTestId('export-favicon')).toBeDisabled();
  await page.getByTestId('export-svg-flat').click();
  await expect(page.getByTestId('export').getByRole('alert').first()).toHaveText('Every shape is too small to draw at 0.01 units.');
});

test('a move through history does not wait for a favicon set being made', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await openLogo(page, images.png);
  // Forty discs: a set that takes a few seconds to make.
  const discs = Array.from({ length: 40 }, (_, i) => {
    const fill = ((i * 2654435761) >>> 8).toString(16).padStart(6, '0').slice(0, 6);
    return `<circle cx="${20 + (i % 10) * 28}" cy="${30 + Math.floor(i / 10) * 45}" r="${12 + (i % 3) * 3}" fill="#${fill}"/>`;
  });
  await run(page, 'test-shapes', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" width="300" height="200">${discs.join('')}</svg>`);
  const panel = page.getByTestId('export');
  let start = Date.now();
  await made(page);
  const making = Date.now() - start;

  // Made again for a new choice, and Back while it is made.
  await page.getByTestId('app-version-512').selectOption('flat');
  await expect(panel).toHaveAttribute('data-making', 'true');
  await page.waitForTimeout(400);
  await expect(panel).toHaveAttribute('data-making', 'true');
  start = Date.now();
  await page.getByTestId('back').click();
  await expect(page.getByTestId('export-none')).toBeVisible();
  expect(Date.now() - start, `Back took ${Date.now() - start} ms; a set takes ${making} ms`).toBeLessThan(making / 2);
});
