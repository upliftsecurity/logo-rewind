// Steps the history tests share: opening a logo, running test steps, and
// reading the history panel.
import { expect, type Page } from '@playwright/test';
import { openedImage, type TestImage } from './helpers.ts';

/** An SVG the size of the 300 × 200 test logo: a green square in the middle. */
export const SQUARE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" width="300" height="200"><rect x="100" y="50" width="100" height="100" fill="#22aa44"/></svg>`;

/** Opens an image and waits for its timeline to show its first version. */
export async function openLogo(page: Page, image: TestImage) {
  await page.getByTestId('file-input').setInputFiles(image.path);
  await openedImage(page, image.name);
  await expect(page.getByTestId('version')).toHaveCount(1);
}

/** Runs a test step and waits for its version to be shown. */
export async function run(page: Page, kind: 'test-labels' | 'test-crop' | 'test-shapes', svg = SQUARE, timeout?: number) {
  const count = await page.getByTestId('version').count();
  if (kind === 'test-shapes') {
    await page.getByTestId('test-shapes-input').setInputFiles({ name: 'square.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  } else {
    await page.getByTestId('test-step').selectOption(kind);
  }
  await expect(page.getByTestId('version')).toHaveCount(count + 1, timeout ? { timeout } : {});
  return shown(page);
}

/** The panel's rows: label, depth and whether current, in order. */
export async function rows(page: Page) {
  return page.getByTestId('version').evaluateAll((items) =>
    items.map((li) => ({
      version: li.getAttribute('data-version')!,
      label: li.textContent!,
      depth: Number(li.getAttribute('data-depth')),
      current: li.getAttribute('data-current') === 'true',
    })),
  );
}

/** The current version, once the main view shows it. */
export async function shown(page: Page): Promise<string> {
  const current = page.locator('[data-testid=version][data-current=true]');
  await expect(current).toHaveCount(1);
  const version = (await current.getAttribute('data-version'))!;
  await expect(page.getByTestId('image')).toHaveAttribute('data-version', version);
  return version;
}

/** Waits until a given version is current and shown. */
export async function at(page: Page, version: string) {
  await expect(page.locator(`[data-testid=version][data-version="${version}"]`)).toHaveAttribute('data-current', 'true');
  await expect(page.getByTestId('image')).toHaveAttribute('data-version', version);
}

/** An SVG the size of the test logo with many small shapes: a version far bigger to store than the opened logo, about 315 bytes a shape. */
export function manyShapes(count: number): string {
  const rects = Array.from({ length: count }, (_, i) => {
    const hex = ((i * 2654435761) >>> 8).toString(16).padStart(6, '0').slice(0, 6);
    return `<rect x="${(i * 37) % 290}" y="${(i * 91) % 190}" width="${1 + (i % 9)}" height="${1 + ((i * 7) % 9)}" fill="#${hex}"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" width="300" height="200">${rects.join('')}</svg>`;
}
