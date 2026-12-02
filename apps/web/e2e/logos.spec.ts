// The logos whose history the browser keeps: listed to reopen or delete, and
// kept under the size cap by removing the one used longest ago, never one
// open in any tab.
import { expect, test, type Page } from '@playwright/test';
import { makeTestImages, openedImage } from './helpers.ts';
import { at, manyShapes, openLogo, run, shown } from './history-helpers.ts';

let images: Awaited<ReturnType<typeof makeTestImages>>;
test.beforeAll(async ({}, info) => {
  images = await makeTestImages(info.outputPath('images'));
});

async function holdFrames(page: Page) {
  // Hold back animation frames, as open.spec.ts does: nothing may wait on one.
  await page.addInitScript(() => {
    window.requestAnimationFrame = () => 0;
  });
}

test.beforeEach(({ page }) => holdFrames(page));

/** How many records IndexedDB holds for a logo's timeline, in each object store. */
function stored(page: Page, timeline: string): Promise<{ timelines: number; versions: number; pixels: number }> {
  return page.evaluate(
    (id) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('logo-rewind');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['timelines', 'versions', 'pixels']);
          const all = IDBKeyRange.bound([id], [id, []]);
          const count = (store: string, key: IDBValidKey | IDBKeyRange) =>
            new Promise<number>((done) => {
              tx.objectStore(store).count(key).onsuccess = (e) => done((e.target as IDBRequest<number>).result);
            });
          void Promise.all([count('timelines', id), count('versions', all), count('pixels', all)]).then(([timelines, versions, pixels]) => {
            db.close();
            resolve({ timelines: timelines!, versions: versions!, pixels: pixels! });
          });
        };
      }),
    timeline,
  );
}

const logo = (page: Page, name: string) => page.getByTestId('logo').filter({ has: page.locator('.logo-name', { hasText: name }) });
const idOf = async (page: Page, name: string) => (await logo(page, name).getAttribute('data-id'))!;

async function deleteLogo(page: Page, name: string) {
  await logo(page, name).getByTestId('logo-delete').click();
  await logo(page, name).getByTestId('logo-delete-confirm').click();
}

test('lists the logos kept, reopens one where it was left, and deletes one with every record it has', async ({ page }) => {
  await page.goto('/');
  await openLogo(page, images.png);
  const labels = await run(page, 'test-labels');
  await openLogo(page, images.jpeg);

  await expect(page.getByTestId('logo')).toHaveCount(2);
  await expect(page.locator('[data-testid=logo] .logo-name')).toHaveText(['logo.jpg', 'logo.png']);
  await expect(logo(page, 'logo.jpg')).toHaveAttribute('data-open', 'true');
  await expect(logo(page, 'logo.jpg')).toContainText('open now · 1 version');
  await expect(logo(page, 'logo.png')).toContainText(/last used .+ · 2 versions/);
  await expect(page.getByTestId('logos-note')).toHaveText(
    'Their history is kept in this browser, on this computer, and never uploaded. The browser may clear it on its own: when the disk runs low, or in Safari after a week of use without a visit. History is kept under 250 MB; past that, the logos used longest ago are removed first. Delete removes a logo’s history from this browser.',
  );
  const png = await idOf(page, 'logo.png');
  const jpg = await idOf(page, 'logo.jpg');

  // Reopened at the version that was current, and now the most recently used.
  await logo(page, 'logo.png').getByTestId('logo-open').click();
  await openedImage(page, 'logo.png');
  await at(page, labels);
  await expect(page.locator('[data-testid=logo] .logo-name')).toHaveText(['logo.png', 'logo.jpg']);
  await expect(logo(page, 'logo.png')).toHaveAttribute('data-open', 'true');

  // Delete asks first; Keep keeps it.
  await logo(page, 'logo.jpg').getByTestId('logo-delete').click();
  await logo(page, 'logo.jpg').getByTestId('logo-delete-cancel').click();
  await expect(page.getByTestId('logo')).toHaveCount(2);
  await deleteLogo(page, 'logo.jpg');
  await expect(page.getByTestId('logo')).toHaveCount(1);
  expect(await stored(page, jpg)).toEqual({ timelines: 0, versions: 0, pixels: 0 });
  expect(await stored(page, png)).toMatchObject({ timelines: 1, versions: 2 });

  // Deleting the open logo closes it, and a reload has nothing to bring back.
  await deleteLogo(page, 'logo.png');
  await expect(page.getByTestId('image')).toHaveCount(0);
  await expect(page.getByTestId('logos')).toHaveCount(0);
  expect(await stored(page, png)).toEqual({ timelines: 0, versions: 0, pixels: 0 });
  await page.reload();
  await expect(page.getByTestId('drop-zone')).toBeVisible();
  await expect(page.getByTestId('status')).toHaveText('');
  await expect(page.getByTestId('image')).toHaveCount(0);
});

// The cap is lowered to 1.5 MB. A version of 2,000 shapes takes about 0.63 MB
// and one of 3,000 about 0.95 MB; an opened 300 × 200 logo counts as 0.24 MB
// before it is saved, and much less once compressed.

test('over the size cap, removes the logo used longest ago, keeps the open one, and says which it removed', async ({ page }) => {
  await page.goto('/?cap=1.5');
  await openLogo(page, images.png);
  await run(page, 'test-shapes', manyShapes(2000), 20_000);
  const png = await idOf(page, 'logo.png');
  await openLogo(page, images.jpeg);
  await run(page, 'test-shapes', manyShapes(3000), 20_000);

  await expect(page.getByTestId('removed-note')).toHaveText(
    'To keep history under 1.5 MB, the history of logo.png was removed from this browser. Dismiss',
  );
  await expect(page.locator('[data-testid=logo] .logo-name')).toHaveText(['logo.jpg']);
  expect(await stored(page, png)).toEqual({ timelines: 0, versions: 0, pixels: 0 });
  expect(await stored(page, await idOf(page, 'logo.jpg'))).toMatchObject({ timelines: 1, versions: 2 });
  await expect(page.getByTestId('history-note')).toHaveCount(0);
  await page.getByTestId('removed-dismiss').click();
  await expect(page.getByTestId('removed-note')).toHaveCount(0);

  // The open logo alone would go over: its new versions stay until the page closes.
  const kept = await shown(page);
  const more = await run(page, 'test-shapes', manyShapes(2000), 20_000);
  await expect(page.getByTestId('history-note')).toHaveText(
    'History from here on won’t survive a reload: this logo’s history would take more than the 1.5 MB kept for history. A reload goes back to the last version kept.',
  );
  await page.getByTestId('back').click();
  await at(page, kept);
  await page.getByTestId('forward').click();
  await at(page, more);
  await page.reload();
  await openedImage(page, 'logo.jpg');
  await at(page, kept);
});

test('never removes a logo open in another tab, and won’t delete it while it is open there', async ({ page, context }) => {
  await page.goto('/?cap=1.5');
  await openLogo(page, images.png);
  await run(page, 'test-shapes', manyShapes(2000), 20_000);
  // Another tab brings back the logo used last: logo.png.
  const other = await context.newPage();
  await holdFrames(other);
  await other.goto('/?cap=1.5');
  await openedImage(other, 'logo.png');

  await openLogo(page, images.jpeg);
  await run(page, 'test-shapes', manyShapes(3000), 20_000);
  await expect(page.getByTestId('history-note')).toHaveText(
    'History from here on won’t survive a reload: the 1.5 MB kept for history is taken by logos open in other tabs. A reload goes back to the last version kept.',
  );
  await expect(page.getByTestId('removed-note')).toHaveCount(0);
  await expect(page.locator('[data-testid=logo] .logo-name')).toHaveText(['logo.jpg', 'logo.png']);

  await deleteLogo(page, 'logo.png');
  await expect(page.getByTestId('error')).toHaveText('This logo is open in another tab. Close it there, then delete it here.');
  await expect(page.getByTestId('logo')).toHaveCount(2);

  // Once that tab closes, it can go.
  await other.close();
  await expect(async () => {
    await deleteLogo(page, 'logo.png');
    await expect(page.getByTestId('logo')).toHaveCount(1, { timeout: 1000 });
  }).toPass();
});
