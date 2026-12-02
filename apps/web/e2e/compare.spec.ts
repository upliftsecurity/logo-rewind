// Comparing two versions: side by side and one over the other, both lined up
// on the opened image, so a cropped version sits where it came from.
import { expect, test, type Page } from '@playwright/test';
import { canvasPixel, makeTestImages } from './helpers.ts';
import { openLogo, run, shown } from './history-helpers.ts';

let images: Awaited<ReturnType<typeof makeTestImages>>;
test.beforeAll(async ({}, info) => {
  images = await makeTestImages(info.outputPath('images'));
});

test.beforeEach(async ({ page }) => {
  // Hold back animation frames, as open.spec.ts does: nothing may wait on one.
  await page.addInitScript(() => {
    window.requestAnimationFrame = () => 0;
  });
});

/** One pixel of a canvas, checked until it has the expected value: the page redraws after the input that changed it. */
const pixel = (page: Page, testId: string, x: number, y: number) => expect.poll(() => canvasPixel(page, testId, x, y));

/** Marks two versions in the history panel and waits for the comparison to be drawn. */
async function compare(page: Page, a: string, b: string, mode: 'side' | 'over' = 'side') {
  for (const v of [a, b]) await page.locator(`[data-testid=version][data-version="${v}"] [data-testid=compare-mark]`).check();
  await expect(page.getByTestId('compare')).toHaveAttribute('data-ready', 'true');
  if (mode === 'over') await page.getByLabel('One over the other').check();
  await expect(page.getByTestId('compare')).toHaveAttribute('data-mode', mode);
}

test('two versions side by side and one over the other, at an opacity or as differences', async ({ page }) => {
  await page.goto('/');
  await openLogo(page, images.png);
  const opened = await shown(page);
  const shapes = await run(page, 'test-shapes');
  const labels = await run(page, 'test-labels');
  await compare(page, opened, shapes);

  // The opened image and the green square, each on a canvas of its own, at the opened image's size.
  await pixel(page, 'compare-first', 150, 100).toEqual([0xe0, 0x30, 0x30, 255]);
  await pixel(page, 'compare-second', 150, 100).toEqual([0x22, 0xaa, 0x44, 255]);
  await expect(page.getByTestId('compare-second')).toHaveAttribute('height', '200');
  await expect(page.locator('.compare-figure figcaption')).toHaveText(['Opened logo.png', 'Test shapes: 1']);

  await page.getByLabel('One over the other').check();
  await expect(page.locator('.compare-figure figcaption')).toHaveText('Test shapes: 1 over Opened logo.png');
  const opacity = page.getByTestId('compare-opacity');
  await opacity.fill('100');
  await pixel(page, 'compare-over', 150, 100).toEqual([0x22, 0xaa, 0x44, 255]);
  // Where the later version has nothing, the earlier one shows through.
  await pixel(page, 'compare-over', 10, 10).toEqual([255, 255, 255, 255]);
  await opacity.fill('0');
  await pixel(page, 'compare-over', 150, 100).toEqual([0xe0, 0x30, 0x30, 255]);
  await opacity.fill('50');
  const half = [0xe0 + 0x22, 0x30 + 0xaa, 0x30 + 0x44].map((c) => c / 2);
  await expect
    .poll(async () => (await canvasPixel(page, 'compare-over', 150, 100)).slice(0, 3).every((c, i) => Math.abs(c - half[i]!) <= 2))
    .toBe(true);

  await page.getByTestId('compare-difference').check();
  await expect(opacity).toBeDisabled();
  await pixel(page, 'compare-over', 150, 100).toEqual([0xe0 - 0x22, 0xaa - 0x30, 0x44 - 0x30, 255]);
  await pixel(page, 'compare-over', 120, 20).toEqual([255, 255, 255, 255]);

  // A third mark replaces the first; Stop comparing goes back to the current version.
  await page.locator(`[data-testid=version][data-version="${labels}"] [data-testid=compare-mark]`).check();
  await expect(page.locator('.compare-figure figcaption')).toHaveText(/^Test labels: \d+ over Test shapes: 1$/);
  await expect(page.locator(`[data-testid=version][data-version="${opened}"] [data-testid=compare-mark]`)).not.toBeChecked();
  await page.getByTestId('compare-close').click();
  await expect(page.getByTestId('compare')).toHaveCount(0);
  await expect(page.getByTestId('image')).toHaveAttribute('data-version', labels);
  await expect(page.getByTestId('compare-mark').and(page.locator(':checked'))).toHaveCount(0);
});

test('a version that crops and scales the logo lines up with the opened image to within 1 px', async ({ page }) => {
  await page.goto('/');
  await openLogo(page, images.png);
  const opened = await shown(page);
  // Keeps the middle 80% (30, 20 to 270, 180 in the opened image's pixels), twice the size.
  const cropped = await run(page, 'test-crop');
  await compare(page, opened, cropped);

  const lineUp = () =>
    page.evaluate(() => {
      const read = (id: string) => {
        const c = document.querySelector<HTMLCanvasElement>(`[data-testid=${id}]`)!;
        return { c, data: c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data };
      };
      const a = read('compare-first');
      const b = read('compare-second');
      const scale = a.c.width / Number(a.c.dataset['frameWidth']);
      const crop = { left: 30, top: 20, right: 270, bottom: 180 };
      let worstInside = 0;
      let coveredOutside = 0;
      for (let y = 0; y < a.c.height; y++) {
        for (let x = 0; x < a.c.width; x++) {
          // This canvas pixel's middle, in the opened image's pixels.
          const ix = (x + 0.5) / scale;
          const iy = (y + 0.5) / scale;
          const i = (y * a.c.width + x) * 4;
          if (ix > crop.left + 1 && ix < crop.right - 1 && iy > crop.top + 1 && iy < crop.bottom - 1) {
            for (let k = 0; k < 4; k++) worstInside = Math.max(worstInside, Math.abs(a.data[i + k]! - b.data[i + k]!));
          } else if (ix < crop.left - 1 || ix > crop.right + 1 || iy < crop.top - 1 || iy > crop.bottom + 1) {
            if (b.data[i + 3]! > 0) coveredOutside++;
          }
        }
      }
      return { size: [a.c.width, a.c.height, b.c.width, b.c.height], scale, worstInside, coveredOutside };
    });
  // Drawn at twice the opened image's size, so the cropped version keeps its detail.
  await expect(page.getByTestId('compare-second')).toHaveAttribute('width', '600');
  const { size, scale, worstInside, coveredOutside } = await lineUp();
  expect({ size, scale, coveredOutside }).toEqual({ size: [600, 400, 600, 400], scale: 2, coveredOutside: 0 });
  expect(worstInside).toBeLessThanOrEqual(2);

  // As differences: nothing inside the crop; outside it, the opened image, which the cropped version doesn't cover.
  await page.getByLabel('One over the other').check();
  await page.getByTestId('compare-difference').check();
  await pixel(page, 'compare-over', 300, 200).toEqual([0, 0, 0, 255]);
  await pixel(page, 'compare-over', 100, 100).toEqual([0, 0, 0, 255]);
  await pixel(page, 'compare-over', 20, 20).toEqual([255, 255, 255, 255]);
  await pixel(page, 'compare-over', 580, 380).toEqual([255, 255, 255, 255]);
});
