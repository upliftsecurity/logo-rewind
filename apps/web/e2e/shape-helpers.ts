// Steps the tracing and fitting tests share: reading the open version out of
// the engine's worker, timing a step as the visitor waits for it, clicking
// shapes on the picture, and phase 2's corrections made on the shape map.
import { expect, type Page } from '@playwright/test';
import { svgToDocument, type LogoDocument } from '@logo-rewind/engine';
import { SEPARATION_CORRECTIONS, framePoint, labelAt } from '@logo-rewind/fixtures';
import { loadManifest } from '@logo-rewind/fixtures/node';
import { shown } from './history-helpers.ts';

export const currentLabel = (page: Page) => page.locator('[data-testid=version][data-current=true]');

/** The open version, whole: read out of the engine's worker through the fixtures build's hook. */
export async function openDocument(page: Page): Promise<LogoDocument> {
  const worker = page.workers().find((w) => w.url().startsWith('blob:'));
  expect(worker, 'the engine worker is running').toBeDefined();
  const svg = await worker!.evaluate(() => (self as unknown as { testDocumentSvg: () => Promise<string | null> }).testDocumentSvg());
  expect(svg).not.toBeNull();
  const { document, warnings } = svgToDocument(svg!);
  expect(warnings).toEqual([]);
  return document;
}

/**
 * Clicks a button and times it in the page, until the history shows a new
 * current version whose label matches: what the visitor waits for.
 */
export function timedStep(page: Page, button: string, label: RegExp): Promise<number> {
  return page.evaluate(
    ({ button, source, flags }) =>
      new Promise<number>((resolve) => {
        const pattern = new RegExp(source, flags);
        const before = document.querySelector('[data-testid=version][data-current=true]')?.getAttribute('data-version');
        const done = () => {
          const current = document.querySelector('[data-testid=version][data-current=true]');
          return current && current.getAttribute('data-version') !== before && pattern.test(current.textContent ?? '');
        };
        const t0 = performance.now();
        const observer = new MutationObserver(() => {
          if (!done()) return;
          observer.disconnect();
          resolve(performance.now() - t0);
        });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
        document.querySelector<HTMLButtonElement>(`[data-testid=${button}]`)!.click();
      }),
    { button, source: label.source, flags: label.flags },
  );
}

/**
 * Clicks a point of the picture, in logo coordinates (the middle of the
 * pixel there), on the overlay that picks shapes: `shape-overlay` on a shape
 * map, `shapes-overlay` on fitted shapes. Shift held to add to the selection.
 */
export async function clickShape(page: Page, doc: LogoDocument, [x, y]: [number, number], add: boolean, overlayId = 'shape-overlay') {
  const overlay = page.getByTestId(overlayId);
  const width = await overlay.evaluate((c: HTMLCanvasElement) => c.clientWidth);
  const css = width / doc.width;
  await overlay.click({ position: { x: (x + 0.5) * css, y: (y + 0.5) * css }, modifiers: add ? ['Shift'] : [] });
}

/** Phase 2's corrections, made as the visitor makes them: the pieces of each shape clicked on the shape map, then merged. */
export async function correct(page: Page, id: string, separated: LogoDocument) {
  const manifest = loadManifest(id);
  for (const name of SEPARATION_CORRECTIONS[id] ?? []) {
    const shape = manifest.shapes.find((s) => s.id === name)!;
    // One manifest point for each label the shape was separated into.
    const pieces = new Map<number, [number, number]>();
    for (const p of shape.points) {
      const label = labelAt(separated, p);
      if (label && !pieces.has(label)) pieces.set(label, framePoint(separated, p));
    }
    expect(pieces.size, `${name} comes apart in separation`).toBeGreaterThan(1);
    let first = true;
    for (const at of pieces.values()) {
      await clickShape(page, separated, at, !first);
      first = false;
    }
    const labels = [...pieces.keys()].sort((a, b) => a - b);
    await expect(page.getByTestId('shape-hint')).toHaveText(`Selected: shapes ${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}.`);
    await page.getByTestId('merge').click();
    await expect(currentLabel(page)).toHaveText(/^Merged shapes /, { timeout: 60_000 });
    await shown(page);
  }
}
