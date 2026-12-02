// The small-size panel (#9): a test logo's VTracer SVG, opened to compare,
// at every icon size, both densities, light, dark and a custom background,
// and both versions, with the magnified view and a warning of each kind.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { makeTestImages, openedImage } from './helpers.ts';
import { openLogo, run } from './history-helpers.ts';

const SIZES = [16, 20, 24, 32, 48, 64, 128, 256, 512];
const KANSEI = 'concept-c-kansei';
const vtracer = (id: string) => fileURLToPath(new URL(`../../../experiments/phase-0/fixtures/vtracer/${id}.svg`, import.meta.url));

// A size's warnings take a few seconds each in the browser, more at 128 px.
test.setTimeout(300_000);

let images: Awaited<ReturnType<typeof makeTestImages>>;
test.beforeAll(async ({}, info) => {
  images = await makeTestImages(info.outputPath('images'));
});

/** RGBA of one pixel of a canvas the selector finds. */
function pixel(page: Page, selector: string, x: number, y: number): Promise<number[]> {
  return page.evaluate(
    ({ selector, x, y }) => {
      const c = document.querySelector<HTMLCanvasElement>(selector)!;
      return [...c.getContext('2d')!.getImageData(x, y, 1, 1).data];
    },
    { selector, x, y },
  );
}

/** Opens a test logo and compares it with its VTracer SVG; the panel opens on the SVG. */
async function openPanel(page: Page, id: string) {
  await page.goto('/');
  await page.getByTestId('test-logo').selectOption(id);
  await openedImage(page, id);
  await page.getByTestId('svg-input').setInputFiles({ name: `${id}.svg`, mimeType: 'image/svg+xml', buffer: readFileSync(vtracer(id)) });
  const panel = page.getByTestId('small-sizes');
  await expect(panel).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('small-source')).toHaveText(`The compared SVG, ${id}.svg`);
  return panel;
}

/** Chooses a size and waits for its warnings; their kinds. */
async function checkSize(page: Page, size: number, density: 1 | 2 = 1): Promise<string[]> {
  await page.locator(`[data-testid=small-size][data-size="${size}"]`).click();
  const detail = page.getByTestId('small-detail');
  await expect(detail).toHaveAttribute('data-view', new RegExp(`^${size}@${density}x `));
  await expect(detail).toHaveAttribute('data-checked', 'true', { timeout: 240_000 });
  return page.getByTestId('small-warning').evaluateAll((els) => els.map((e) => e.getAttribute('data-kind') ?? ''));
}

test('every size at actual size, at 1x and 2x, with the magnified view up to 64 px', async ({ page }) => {
  await openPanel(page, KANSEI);
  for (const density of [1, 2] as const) {
    if (density === 2) await page.getByTestId('small-density-2').check();
    const previews = page.locator(`[data-testid=small-preview][data-density="${density}"]`);
    await expect(previews).toHaveCount(SIZES.length);
    for (const size of SIZES) {
      const canvas = page.locator(`[data-testid=small-preview][data-size="${size}"]`);
      await expect(canvas).toHaveAttribute('data-ready', 'true');
      // size × density device px, shown size CSS px across.
      await expect(canvas).toHaveAttribute('width', String(size * density));
      expect(await canvas.evaluate((c) => c.getBoundingClientRect().width)).toBe(size);
    }
    // Up to 64 px, the chosen size is magnified, each device px a whole number of CSS px, on a grid.
    await checkSize(page, 32, density);
    const magnified = page.getByTestId('small-magnified');
    await expect(magnified).toHaveAttribute('data-side', String(32 * density));
    const zoom = Number(await magnified.getAttribute('data-zoom'));
    expect(zoom).toBeGreaterThanOrEqual(4);
    expect(await magnified.evaluate((c) => c.getBoundingClientRect().width)).toBe(32 * density * zoom);
  }
  // Above 64 px, the chosen size is shown at actual size, its warnings tinted on it.
  await page.getByTestId('small-density-1').check();
  await checkSize(page, 128);
  await expect(page.getByTestId('small-magnified')).toHaveCount(0);
  await expect(page.getByTestId('small-marked')).toHaveAttribute('data-side', '128');
});

test('light, dark and custom backgrounds, both versions, and a warning of each kind', async ({ page }) => {
  await openPanel(page, KANSEI);
  const corner = () => pixel(page, '[data-testid=small-preview][data-size="16"]', 0, 0);

  // On light, at 16 px, Kansei's letters are under a pixel; at 32 px they run together.
  await expect.poll(corner).toEqual([255, 255, 255, 255]);
  expect(await checkSize(page, 16)).toContain('thin');
  expect(await checkSize(page, 32)).toContain('gap');

  // On dark (Firefox's dark tab), its dark lettering is low contrast.
  await page.getByTestId('small-background-dark').check();
  await expect.poll(corner).toEqual([0x42, 0x41, 0x4d, 255]);
  await expect(page.getByTestId('small-detail')).toHaveAttribute('data-view', '32@1x gradient #42414d');
  await expect(page.getByTestId('small-detail')).toHaveAttribute('data-checked', 'true', { timeout: 240_000 });
  await expect(page.locator('[data-testid=small-warning][data-kind=contrast]').first()).toBeVisible();

  // A custom colour.
  await page.getByTestId('small-background-color').fill('#ff0000');
  await expect(page.getByTestId('small-background-custom')).toBeChecked();
  await expect.poll(corner).toEqual([255, 0, 0, 255]);
  await expect(page.getByTestId('small-detail')).toHaveAttribute('data-view', '32@1x gradient #ff0000');
  await expect(page.getByTestId('small-detail')).toHaveAttribute('data-checked', 'true', { timeout: 240_000 });

  // The flat version is checked too.
  await page.getByTestId('small-background-light').check();
  await page.getByTestId('small-version-flat').check();
  await expect(page.getByTestId('small-detail')).toHaveAttribute('data-view', '32@1x flat #ffffff');
  await expect(page.getByTestId('small-detail')).toHaveAttribute('data-checked', 'true', { timeout: 240_000 });
  expect(await page.getByTestId('small-warning').count()).toBeGreaterThan(0);

  // Choosing a warning marks it.
  const first = page.getByTestId('small-warning').first();
  const before = await page.getByTestId('small-magnified').evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  await first.click();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.getByTestId('small-magnified').evaluate((c) => (c as HTMLCanvasElement).toDataURL())).not.toBe(before);
});

test('an SVG that draws nothing says so', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('test-logo').selectOption(KANSEI);
  await openedImage(page, KANSEI);
  await page.getByTestId('svg-input').setInputFiles({ name: 'empty.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>') });
  await expect(page.getByTestId('small-sizes')).toHaveAttribute('data-state', 'empty');
  await expect(page.getByTestId('small-empty')).toBeVisible();
});

test('says what the check left out of an SVG', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('test-logo').selectOption(KANSEI);
  await openedImage(page, KANSEI);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="6" height="6" stroke="red"/><text x="1" y="9">A</text></svg>';
  await page.getByTestId('svg-input').setInputFiles({ name: 'mixed.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  await expect(page.getByTestId('small-sizes')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('[data-testid=small-left-out] li')).toHaveText(['Strokes were ignored; only fills are read.', '<text> is not part of the model and was left out.'], { useInnerText: true });
});


test('checks the current version when asked, once it is drawn as shapes', async ({ page }) => {
  await page.goto('/');
  await openLogo(page, images.png);
  await expect(page.getByTestId('small-sizes')).toHaveCount(0);
  await run(page, 'test-shapes');
  // Offered, not started: a version can hold many shapes.
  const panel = page.getByTestId('small-sizes');
  await expect(panel).toHaveAttribute('data-state', 'idle');
  await page.getByTestId('small-source-current').click();
  await expect(panel).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('small-source')).toHaveText('The current version');
  // The test shapes' green square, without the white background around it, framed edge to edge.
  await expect.poll(() => pixel(page, '[data-testid=small-preview][data-size="16"]', 8, 8)).toEqual([0x22, 0xaa, 0x44, 255]);
  await expect(page.getByTestId('small-detail')).toHaveAttribute('data-checked', 'true', { timeout: 240_000 });
});
