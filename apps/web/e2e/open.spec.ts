import { expect, test } from '@playwright/test';
import { fixtureIds, loadManifest } from '@logo-rewind/fixtures/node';
import { NodeRasterizer } from '@logo-rewind/raster-node';
import { canvasPixel, canvasPixels, dropFile, makeTestImages, openedImage, pasteFile } from './helpers.ts';

let images: Awaited<ReturnType<typeof makeTestImages>>;
test.beforeAll(async ({}, info) => {
  images = await makeTestImages(info.outputPath('images'));
});

test.beforeEach(async ({ page }) => {
  // Hold back animation frames, as a slow or busy machine can. Anything the
  // page did a frame late (drawing an image, listening for pastes) would then
  // be missing whenever these tests look, not only on a slow CI runner.
  await page.addInitScript(() => {
    window.requestAnimationFrame = () => 0;
  });
  await page.goto('/');
});

test('opens a PNG, a JPEG and a WebP from the file picker', async ({ page }) => {
  for (const [image, format, name] of [
    [images.png, 'png', 'PNG'],
    [images.jpeg, 'jpeg', 'JPEG'],
    [images.webp, 'webp', 'WebP'],
  ] as const) {
    await page.getByTestId('file-input').setInputFiles(image.path);
    const opened = await openedImage(page, image.name);
    expect(opened).toMatchObject({ format, width: 300, height: 200, transparent: false });
    expect(opened.info).toBe(`${image.name} · ${name} · 300 × 200 px`);
    // The red circle in the middle, the blue bar on the left, white elsewhere.
    const [r, g, b, a] = await canvasPixel(page, 'image', 150, 100);
    expect([r! > 200, g! < 80, b! < 80, a]).toEqual([true, true, true, 255]);
  }
});

test('keeps a PNG’s transparency', async ({ page }) => {
  await page.getByTestId('file-input').setInputFiles(images.transparentPng.path);
  const opened = await openedImage(page, images.transparentPng.name);
  expect(opened.transparent).toBe(true);
  expect(opened.info).toContain('transparent background');
  expect((await canvasPixel(page, 'image', 2, 2))[3]).toBe(0);
  expect(await canvasPixel(page, 'image', 150, 100)).toEqual([0xe0, 0x30, 0x30, 255]);
});

test('scales an image over 2048 px down to a working copy', async ({ page }) => {
  await page.getByTestId('file-input').setInputFiles(images.largePng.path);
  const opened = await openedImage(page, images.largePng.name);
  expect(opened).toMatchObject({ width: 2048, height: 1024, originalWidth: 3000, originalHeight: 1500 });
  expect(opened.info).toContain('3000 × 1500 px · working copy 2048 × 1024 px');
});

test('opens a dropped image', async ({ page }) => {
  await dropFile(page, images.webp);
  expect(await openedImage(page, images.webp.name)).toMatchObject({ format: 'webp', width: 300 });
});

test('opens a pasted image', async ({ page }) => {
  await pasteFile(page, images.jpeg);
  expect(await openedImage(page, images.jpeg.name)).toMatchObject({ format: 'jpeg', width: 300 });
});

test('says so when a file is not an image it can open', async ({ page }) => {
  await page.getByTestId('file-input').setInputFiles(images.text.path);
  await expect(page.getByTestId('error')).toHaveText('This file isn’t a PNG, JPEG or WebP image.');
  await expect(page.getByTestId('image')).toHaveCount(0);
});

test('every test logo loads', async ({ page }) => {
  const ids = fixtureIds();
  await expect(page.getByTestId('test-logo').locator('option')).toHaveCount(ids.length + 1);
  for (const id of ids) {
    const m = loadManifest(id);
    await page.getByTestId('test-logo').selectOption(id);
    const opened = await openedImage(page, id);
    expect(opened, id).toMatchObject({ format: 'png', width: m.width, height: m.height, transparent: m.background === null });
  }
});

test('draws an SVG over the image as the Node rasterizer does', async ({ page }) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20">
    <defs><linearGradient id="g"><stop offset="0" stop-color="#ffcc00"/><stop offset="1" stop-color="#7700ff" stop-opacity="0.2"/></linearGradient></defs>
    <circle cx="15" cy="10" r="6" fill="url(#g)"/>
    <path d="M1 1 L29 19" stroke="#008855" stroke-width="0.3" fill="none"/>
    <rect x="1" y="12" width="5" height="6" rx="1" fill="#223344"/>
  </svg>`;
  await page.getByTestId('file-input').setInputFiles(images.png.path);
  await openedImage(page, images.png.name);
  await page.getByTestId('svg-input').setInputFiles({ name: 'result.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  await expect(page.getByTestId('overlay-name')).toHaveText('result.svg');
  const overlay = page.getByTestId('overlay');
  await expect(overlay).toHaveCSS('opacity', '0.5');
  await page.getByLabel('Show differences').check();
  await expect(overlay).toHaveCSS('mix-blend-mode', 'difference');
  await expect(overlay).toHaveCSS('opacity', '1');

  const browser = await canvasPixels(page, 'overlay');
  const node = await new NodeRasterizer().rasterize(svg, 300, 200);
  expect([browser.width, browser.height]).toEqual([300, 200]);
  // Drawn as vectors at 300 × 200: a 0.3-unit line is 3 px wide, not a blur.
  expect(browser.data.slice((100 * 300 + 150) * 4 + 3, (100 * 300 + 150) * 4 + 4)).toEqual([255]);
  let total = 0;
  let far = 0;
  for (let i = 0; i < node.data.length; i++) {
    const d = Math.abs(node.data[i]! - browser.data[i]!);
    total += d;
    if (d > 16) far++;
  }
  // The same drawing library (Skia) in both: near-identical pixels.
  expect(total / node.data.length).toBeLessThan(0.5);
  expect(far / node.data.length).toBeLessThan(0.01);
});
