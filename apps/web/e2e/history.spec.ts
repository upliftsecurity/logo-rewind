// History: every version kept as a tree, Back and Forward by button and by
// keyboard, and what survives a reload, including when the browser won't
// store anything or runs out of room.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { canvasPixel, makeTestImages, openedImage } from './helpers.ts';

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

/** An SVG the size of the 300 × 200 test logo: a green square in the middle. */
const SQUARE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" width="300" height="200"><rect x="100" y="50" width="100" height="100" fill="#22aa44"/></svg>`;

async function openLogo(page: Page) {
  await page.getByTestId('file-input').setInputFiles(images.png.path);
  await openedImage(page, images.png.name);
  await expect(page.getByTestId('version')).toHaveCount(1);
}

/** Runs a test step and waits for its version to be shown. */
async function run(page: Page, kind: 'test-labels' | 'test-crop' | 'test-shapes', svg = SQUARE, timeout?: number) {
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
async function rows(page: Page) {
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
async function shown(page: Page): Promise<string> {
  const current = page.locator('[data-testid=version][data-current=true]');
  await expect(current).toHaveCount(1);
  const version = (await current.getAttribute('data-version'))!;
  await expect(page.getByTestId('image')).toHaveAttribute('data-version', version);
  return version;
}

/** Waits until a given version is current and shown. */
async function at(page: Page, version: string) {
  await expect(page.locator(`[data-testid=version][data-version="${version}"]`)).toHaveAttribute('data-current', 'true');
  await expect(page.getByTestId('image')).toHaveAttribute('data-version', version);
}

const canvasSize = (page: Page) => page.getByTestId('image').evaluate((c: HTMLCanvasElement) => [c.width, c.height]);

test('keeps every version and its branches, and brings them back after a reload', async ({ page }) => {
  await page.goto('/');
  await openLogo(page);
  const opened = await shown(page);
  const labels = await run(page, 'test-labels');
  // The shape map: the red circle in its mean colour.
  const [r, g, b, a] = await canvasPixel(page, 'image', 150, 100);
  expect([r! > 200, g! < 70, b! < 70, a]).toEqual([true, true, true, 255]);
  const cropped = await run(page, 'test-crop');
  expect(await canvasSize(page)).toEqual([480, 320]);

  await page.getByTestId('back').click();
  await at(page, labels);
  expect(await canvasSize(page)).toEqual([300, 200]);
  // A step from an earlier version starts a branch; the later version stays.
  const shapes = await run(page, 'test-shapes');
  expect(await canvasPixel(page, 'image', 150, 100)).toEqual([0x22, 0xaa, 0x44, 255]);
  expect((await canvasPixel(page, 'image', 10, 10))[3]).toBe(0);

  const expected = [
    { version: opened, label: 'Opened logo.png', depth: 0, current: false },
    { version: labels, label: expect.stringMatching(/^Test labels: \d+$/), depth: 0, current: false },
    { version: shapes, label: 'Test shapes: 1', depth: 1, current: true },
    { version: cropped, label: 'Test crop ×2', depth: 0, current: false },
  ];
  expect(await rows(page)).toEqual(expected);
  await expect(page.getByTestId('history-note')).toHaveCount(0);

  await page.reload();
  await openedImage(page, images.png.name);
  await at(page, shapes);
  expect(await rows(page)).toEqual(expected);
  expect(await canvasPixel(page, 'image', 150, 100)).toEqual([0x22, 0xaa, 0x44, 255]);

  // Every version comes back as it was, and Forward goes where it went before the reload.
  await page.getByRole('button', { name: 'Test crop ×2' }).click();
  await at(page, cropped);
  expect(await canvasSize(page)).toEqual([480, 320]);
  await page.getByTestId('back').click();
  await at(page, labels);
  await page.getByTestId('forward').click();
  await at(page, cropped);
});

test('says why a step failed and keeps the version it ran on', async ({ page }) => {
  await page.goto('/');
  await openLogo(page);
  const opened = await shown(page);
  await page.getByTestId('test-shapes-input').setInputFiles({
    name: 'small.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20" width="30" height="20"><rect width="5" height="5"/></svg>'),
  });
  await expect(page.getByTestId('error')).toHaveText('This SVG is 30 × 20, and the logo is 300 × 200. Use an SVG the logo’s size.');
  await expect(page.getByTestId('version')).toHaveCount(1);
  await at(page, opened);
});

/** Opens the logo and runs two steps: [opened, labels, cropped], at cropped. */
async function threeVersions(page: Page) {
  await openLogo(page);
  const opened = await shown(page);
  const labels = await run(page, 'test-labels');
  const cropped = await run(page, 'test-crop');
  return [opened, labels, cropped] as const;
}

test('Back and Forward by button and with Ctrl, which a text field keeps for itself', async ({ page }) => {
  await page.goto('/');
  const [opened, labels, cropped] = await threeVersions(page);
  await expect(page.getByTestId('back')).toHaveAttribute('title', 'Back (Ctrl+Z)');
  await expect(page.getByTestId('forward')).toHaveAttribute('title', 'Forward (Ctrl+Shift+Z or Ctrl+Y)');
  await expect(page.getByTestId('forward')).toBeDisabled();

  await page.keyboard.press('Control+z');
  await at(page, labels);
  await page.keyboard.press('Control+z');
  await at(page, opened);
  await expect(page.getByTestId('back')).toBeDisabled();
  await page.keyboard.press('Control+Shift+Z');
  await at(page, labels);
  await page.keyboard.press('Control+y');
  await at(page, cropped);
  // The Mac's keys do nothing here.
  await page.keyboard.press('Meta+z');
  await page.getByTestId('back').click();
  await at(page, labels);
  await page.getByTestId('forward').click();
  await at(page, cropped);

  // A text field with focus keeps its undo.
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'text';
    input.dataset['testid'] = 'text-field';
    document.body.append(input);
  });
  await page.getByTestId('text-field').focus();
  await page.keyboard.press('Control+z');
  await page.getByTestId('text-field').blur();
  await page.keyboard.press('Control+z');
  await at(page, labels);
  // Only one press reached history: the first went to the field.
  expect((await rows(page)).filter((r) => r.current).map((r) => r.version)).toEqual([labels]);
});

test('on a Mac, Back and Forward are ⌘Z and ⇧⌘Z', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' });
    Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => ({ platform: 'macOS', mobile: false, brands: [] }) });
  });
  await page.goto('/');
  const [, labels, cropped] = await threeVersions(page);
  await expect(page.getByTestId('back')).toHaveAttribute('title', 'Back (⌘Z)');
  await expect(page.getByTestId('forward')).toHaveAttribute('title', 'Forward (⇧⌘Z)');

  await page.keyboard.press('Control+z');
  await page.keyboard.press('Meta+z');
  await at(page, labels);
  await page.keyboard.press('Control+y');
  await page.keyboard.press('Meta+Shift+Z');
  await at(page, cropped);
});

test('when storage won’t open, says history won’t survive a reload, and history still works', async ({ page }) => {
  await page.goto('/?storage=off');
  const [opened, labels, cropped] = await threeVersions(page);
  await expect(page.getByTestId('history-note')).toHaveText(
    'History won’t survive a reload: this browser isn’t letting the page store anything, as happens in some private windows.',
  );
  await page.getByTestId('back').click();
  await at(page, labels);
  await page.getByRole('button', { name: 'Opened logo.png' }).click();
  await at(page, opened);
  await page.getByTestId('forward').click();
  await at(page, labels);
  await page.getByTestId('forward').click();
  await at(page, cropped);
  expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).toEqual([]);

  await page.reload();
  await expect(page.getByTestId('drop-zone')).toBeVisible();
  await expect(page.getByTestId('status')).toHaveText('');
  await expect(page.getByTestId('image')).toHaveCount(0);
});

/** An SVG the size of the test logo with many small shapes: a version far bigger to store than the opened logo. */
function manyShapes(count: number): string {
  const rects = Array.from({ length: count }, (_, i) => {
    const hex = ((i * 2654435761) >>> 8).toString(16).padStart(6, '0').slice(0, 6);
    return `<rect x="${(i * 37) % 290}" y="${(i * 91) % 190}" width="${1 + (i % 9)}" height="${1 + ((i * 7) % 9)}" fill="#${hex}"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" width="300" height="200">${rects.join('')}</svg>`;
}

test('when the browser runs out of room, says so, and steps go on and can be revisited', async ({ page, baseURL }) => {
  // Cut the site's quota through the DevTools protocol, so a save gets a real
  // QuotaExceededError: room for the opened logo, not for 15,000 shapes.
  // Chromium reads the room a site has when it first uses storage, so the
  // cut comes before the page stores anything.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(baseURL!).origin, quotaSize: 300_000 });
  await page.goto('/');
  await openLogo(page);
  const opened = await shown(page);
  await expect(page.getByTestId('history-note')).toHaveCount(0);

  const shapes = await run(page, 'test-shapes', manyShapes(15_000), 20_000);
  await expect(page.getByTestId('history-note')).toHaveText(
    'History from here on won’t survive a reload: the browser has no more room for this site. A reload goes back to the last version kept.',
  );
  await expect(page.getByTestId('history-note')).toHaveAttribute('title', /^QuotaExceededError/);
  const labels = await run(page, 'test-labels');
  await page.getByTestId('back').click();
  await at(page, shapes);
  await page.getByTestId('back').click();
  await at(page, opened);
  await page.getByTestId('forward').click();
  await at(page, shapes);
  await page.getByRole('button', { name: /^Test labels/ }).click();
  await at(page, labels);

  // What was saved before the browser ran out of room comes back.
  await page.reload();
  await at(page, opened);
  expect((await rows(page)).map((r) => r.label)).toEqual(['Opened logo.png']);
});

test('when the browser has no room even for the opened logo, says a reload won’t bring it back', async ({ page, baseURL }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(baseURL!).origin, quotaSize: 1 });
  await page.goto('/');
  await openLogo(page);
  await expect(page.getByTestId('history-note')).toHaveText(
    'This logo’s history won’t survive a reload: the browser has no more room for this site. Nothing of it was kept, so a reload won’t bring it back.',
  );
  // History still works in the meantime.
  const opened = await shown(page);
  await run(page, 'test-labels');
  await page.getByTestId('back').click();
  await at(page, opened);

  await page.reload();
  await expect(page.getByTestId('drop-zone')).toBeVisible();
  await expect(page.getByTestId('status')).toHaveText('');
  await expect(page.getByTestId('image')).toHaveCount(0);
});

test('the production build leaves the test steps out', () => {
  const assets = fileURLToPath(new URL('../dist/assets/', import.meta.url));
  for (const f of readdirSync(assets)) {
    const text = readFileSync(assets + f, 'utf8');
    expect(text, f).not.toContain('test-crop');
    expect(text, f).not.toContain('Test shapes from an SVG');
  }
});
