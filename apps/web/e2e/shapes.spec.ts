// Separating a logo into shapes, and correcting the split: merging shapes
// and splitting one along a cut drawn across it.
import { writeFileSync } from 'node:fs';
import { createCanvas } from '@napi-rs/canvas';
import { expect, test, type Page } from '@playwright/test';
import type { TestImage } from './helpers.ts';
import { openLogo, shown } from './history-helpers.ts';

let image: TestImage;
test.beforeAll(async ({}, info) => {
  // A red square and a blue one side by side, sharing an edge.
  const c = createCanvas(900, 600);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 900, 600);
  ctx.fillStyle = '#e03030';
  ctx.fillRect(180, 150, 270, 300);
  ctx.fillStyle = '#3050e0';
  ctx.fillRect(450, 150, 270, 300);
  const path = info.outputPath('squares.png');
  writeFileSync(path, await c.encode('png'));
  image = { path, name: 'squares.png', type: 'image/png' };
});

const currentLabel = (page: Page) => page.locator('[data-testid=version][data-current=true]');

/** Where the squares are on the picture, in its canvas pixels: each one's middle, and the line where they meet. */
function squares(page: Page) {
  return page.getByTestId('image').evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    const box = (match: (r: number, g: number, b: number) => boolean) => {
      const b = { x0: Infinity, y0: Infinity, x1: -1, y1: -1 };
      for (let i = 0; i < c.width * c.height; i++) {
        if (!match(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!)) continue;
        const x = i % c.width;
        const y = (i - x) / c.width;
        Object.assign(b, { x0: Math.min(b.x0, x), x1: Math.max(b.x1, x), y0: Math.min(b.y0, y), y1: Math.max(b.y1, y) });
      }
      return b;
    };
    const red = box((r, g, b) => r > 150 && g < 100 && b < 100);
    const blue = box((r, g, b) => b > 150 && r < 100);
    const middle = (b: typeof red): [number, number] => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    return { red: middle(red), blue: middle(blue), meet: (red.x1 + blue.x0 + 1) / 2, top: Math.min(red.y0, blue.y0), bottom: Math.max(red.y1, blue.y1) };
  });
}

/** One pixel of the picture, at canvas pixel (x, y). */
function pixelAt(page: Page, [x, y]: [number, number]): Promise<number[]> {
  return page
    .getByTestId('image')
    .evaluate((c: HTMLCanvasElement, [x, y]) => [...c.getContext('2d')!.getImageData(x, y, 1, 1).data], [Math.round(x), Math.round(y)] as const);
}

/** A point on the shape map's overlay, from canvas pixels to the overlay's own CSS pixels. */
async function onOverlay(page: Page, [x, y]: [number, number]) {
  const overlay = page.getByTestId('shape-overlay');
  const size = await overlay.evaluate((c: HTMLCanvasElement) => [c.width, c.height, c.clientWidth, c.clientHeight]);
  return { x: (x * size[2]!) / size[0]!, y: (y * size[3]!) / size[1]! };
}

/** Drags a cut across the overlay, from one canvas point to another. */
async function drawCut(page: Page, from: [number, number], to: [number, number]) {
  const box = (await page.getByTestId('shape-overlay').boundingBox())!;
  const [a, b] = [await onOverlay(page, from), await onOverlay(page, to)];
  await page.mouse.move(box.x + a.x, box.y + a.y);
  await page.mouse.down();
  await page.mouse.move(box.x + b.x, box.y + b.y, { steps: 8 });
  await page.mouse.up();
}

test('separates a logo into shapes, then merges two and splits them apart again', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await openLogo(page, image);
  await page.getByTestId('separate').click();
  await expect(currentLabel(page)).toHaveText('Separated into 2 shapes', { timeout: 120_000 });
  await shown(page);
  const hint = page.getByTestId('shape-hint');
  await expect(page.getByTestId('shape-count')).toHaveText('2 shapes');
  await expect(hint).toHaveText('Click a shape to select it, and Shift-click to select more.');
  await expect(page.getByTestId('merge')).toBeDisabled();
  const at = await squares(page);

  // Select one square, then Shift-click the other: both selected.
  const overlay = page.getByTestId('shape-overlay');
  await overlay.click({ position: await onOverlay(page, at.red) });
  await expect(hint).toHaveText(/^Selected: shape [12]\.$/);
  await overlay.click({ position: await onOverlay(page, at.blue), modifiers: ['Shift'] });
  await expect(hint).toHaveText('Selected: shapes 1 and 2.');
  await page.getByTestId('merge').click();
  await expect(currentLabel(page)).toHaveText('Merged shapes 1 and 2', { timeout: 60_000 });
  await shown(page);
  await expect(page.getByTestId('shape-count')).toHaveText('1 shape');
  // A new version starts with nothing selected.
  await expect(hint).toHaveText('Click a shape to select it, and Shift-click to select more.');

  // A cut that doesn't go right across the shape is refused, and nothing changes.
  await overlay.click({ position: await onOverlay(page, at.red) });
  await expect(hint).toHaveText('Selected: shape 1.');
  await page.getByTestId('split').click();
  await expect(hint).toHaveText('Drag a line across shape 1 where it should come apart.');
  await drawCut(page, [at.meet, at.top - 15], [at.meet, (at.top + at.bottom) / 2]);
  await expect(page.getByTestId('error')).toHaveText(
    "This cut doesn’t divide shape 1. Draw it right across the shape, from one side to the other, where it should come apart.",
  );
  await expect(currentLabel(page)).toHaveText('Merged shapes 1 and 2');

  // Cut along the edge where the squares met: two shapes again.
  await page.getByTestId('split').click();
  await drawCut(page, [at.meet, at.top - 15], [at.meet, at.bottom + 15]);
  await expect(currentLabel(page)).toHaveText('Split shape 1', { timeout: 60_000 });
  await shown(page);
  await expect(page.getByTestId('shape-count')).toHaveText('2 shapes');
  await expect(page.getByTestId('error')).toHaveCount(0);
  // Each square is a shape of its own again, drawn in its own colour.
  const [r] = await pixelAt(page, at.red);
  const [, , b] = await pixelAt(page, at.blue);
  expect(r).toBeGreaterThan(150);
  expect(b).toBeGreaterThan(150);
});

test('Escape clears the shapes selected', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await openLogo(page, image);
  await page.getByTestId('separate').click();
  await expect(currentLabel(page)).toHaveText('Separated into 2 shapes', { timeout: 120_000 });
  await shown(page);
  const at = await squares(page);
  await page.getByTestId('shape-overlay').click({ position: await onOverlay(page, at.blue) });
  await expect(page.getByTestId('shape-hint')).toHaveText(/^Selected: shape [12]\.$/);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('shape-hint')).toHaveText('Click a shape to select it, and Shift-click to select more.');
});
