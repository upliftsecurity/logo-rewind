// Tracing the test logos in the browser (#5, "Done when"): each separated,
// corrected on the shape map as phase 2's tests correct it, and traced; the
// traced document read out of the engine's worker and measured here, in
// Node, as the engine's tests measure the Node trace.
import { expect, test, type Page } from '@playwright/test';
import { shapeId, svgToDocument, validateDocument, type LogoDocument } from '@logo-rewind/engine';
import {
  SEPARATION_CORRECTIONS,
  TRACE_BEHIND,
  TRACE_MEETS_TARGET,
  TRACE_TIME_SHARE,
  framePoint,
  labelAt,
  measureTrace,
  separationLabels,
} from '@logo-rewind/fixtures';
import { fixtureIds, loadManifest } from '@logo-rewind/fixtures/node';
import { NodeRasterizer } from '@logo-rewind/raster-node';
import { openedImage } from './helpers.ts';
import { shown } from './history-helpers.ts';

const rasterizer = new NodeRasterizer();
const currentLabel = (page: Page) => page.locator('[data-testid=version][data-current=true]');

/** The open version, whole: read out of the engine's worker through the fixtures build's hook. */
async function openDocument(page: Page): Promise<LogoDocument> {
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
function timedStep(page: Page, button: string, label: RegExp): Promise<number> {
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

/** Clicks a pixel of the shape map, in logo coordinates, Shift held to add it to the selection. */
async function clickShape(page: Page, doc: LogoDocument, [x, y]: [number, number], add: boolean) {
  const overlay = page.getByTestId('shape-overlay');
  const width = await overlay.evaluate((c: HTMLCanvasElement) => c.clientWidth);
  const css = width / doc.width;
  await overlay.click({ position: { x: (x + 0.5) * css, y: (y + 0.5) * css }, modifiers: add ? ['Shift'] : [] });
}

/** Phase 2's corrections, made as the visitor makes them: the pieces of each shape clicked on the shape map, then merged. */
async function correct(page: Page, id: string, separated: LogoDocument) {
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

for (const id of fixtureIds()) {
  test(`${id}: separated, corrected and traced in the browser, one shape per label, as close to the original as the map drawn pixel for pixel`, async ({ page }) => {
    test.setTimeout(600_000);
    await page.goto('/');
    await page.getByTestId('test-logo').selectOption(id);
    await openedImage(page, id);
    await expect(page.getByTestId('version')).toHaveCount(1);

    const separating = await timedStep(page, 'separate', /^Separated into \d+ shapes?$/);
    await shown(page);
    await correct(page, id, await openDocument(page));
    const corrected = await openDocument(page);
    const labels = [...new Set(separationLabels(corrected).data)].filter((l) => l !== 0).sort((a, b) => a - b);

    // The first trace in this page, so VTracer's download and compiling are in its time.
    const tracing = await timedStep(page, 'trace', /^Traced \d+ shapes?$/);
    await shown(page);
    await expect(currentLabel(page)).toHaveText(`Traced ${labels.length} shapes`);
    await expect(page.getByTestId('shape-count')).toHaveText(`${labels.length} shapes`);
    await expect(page.getByTestId('shape-hint')).toHaveText('To merge or split shapes, go back to the shape map in the history, change it there, and trace again.');
    await expect(page.getByTestId('error')).toHaveCount(0);
    const times = `separating took ${Math.round(separating)} ms, tracing ${Math.round(tracing)} ms`;
    test.info().annotations.push({ type: 'times', description: times });
    expect(tracing, times).toBeLessThanOrEqual(TRACE_TIME_SHARE * separating);

    // One shape per label, with its label, none for the background; the layers kept.
    const traced = await openDocument(page);
    expect(validateDocument(traced)).toEqual([]);
    expect(traced.shapes.map((s) => [s.id, s.labelId])).toEqual(labels.map((l) => [shapeId(l), l]));
    expect(traced.layers.map((l) => l.id)).toEqual(corrected.layers.map((l) => l.id));

    const { trace: t, pixels: p } = await measureTrace(traced, rasterizer);
    const pct = (share: number) => `${(share * 100).toFixed(2)}%`;
    test.info().annotations.push({
      type: 'measured',
      description: `edges within 2 px ${pct(t.edges.within2Share)} (map ${pct(p.edges.within2Share)}), within 4 px ${pct(t.edges.within4Share)} (${pct(p.edges.within4Share)}), false edges ${pct(t.falseEdges.share)} (${pct(p.falseEdges.share)})`,
    });
    expect(t.edges.within2Share, 'edges within 2 px').toBeGreaterThanOrEqual(p.edges.within2Share - TRACE_BEHIND);
    expect(t.edges.within4Share, 'edges within 4 px').toBeGreaterThanOrEqual(p.edges.within4Share - TRACE_BEHIND);
    expect(t.falseEdges.share, 'false edges').toBeLessThanOrEqual(p.falseEdges.share + TRACE_BEHIND);
    for (const s of t.shapes.filter((q) => q.iouJudged)) expect(s.iou, `shape ${s.labelId}`).toBeGreaterThanOrEqual(0.98);
    expect(t.unmatchedElements).toEqual([]);
    if (TRACE_MEETS_TARGET.includes(id)) {
      expect(p.pass, 'the map itself meets the overlay target').toBe(true);
      expect({ edges: t.edges.pass, falseEdges: t.falseEdges.pass, shapes: t.shapes.every((s) => s.iouPass !== false) }).toEqual({ edges: true, falseEdges: true, shapes: true });
    }
  });
}
