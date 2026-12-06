// Tracing the test logos in the browser (#5, "Done when"): each separated,
// corrected on the shape map as phase 2's tests correct it, and traced; the
// traced document read out of the engine's worker and measured here, in
// Node, as the engine's tests measure the Node trace.
import { expect, test } from '@playwright/test';
import { shapeId, validateDocument } from '@logo-rewind/engine';
import { TRACE_BEHIND, TRACE_MEETS_TARGET, TRACE_TIME_SHARE, measureTrace, separationLabels } from '@logo-rewind/fixtures';
import { fixtureIds } from '@logo-rewind/fixtures/node';
import { NodeRasterizer } from '@logo-rewind/raster-node';
import { openedImage } from './helpers.ts';
import { shown } from './history-helpers.ts';
import { SEPARATED, TIMED_ROUNDS, bestRound, correct, currentLabel, openDocument } from './shape-helpers.ts';

const rasterizer = new NodeRasterizer();

for (const id of fixtureIds()) {
  test(`${id}: separated, corrected and traced in the browser, one shape per label, as close to the original as the map drawn pixel for pixel, tracing, VTracer's loading included, in at most ${TRACE_TIME_SHARE * 100}% of the time separating takes right before it (in the best of ${TIMED_ROUNDS} rounds)`, async ({ page }) => {
    test.setTimeout(600_000);
    await page.goto('/');
    await page.getByTestId('test-logo').selectOption(id);
    await openedImage(page, id);
    await expect(page.getByTestId('version')).toHaveCount(1);
    const opened = await shown(page);

    await page.getByTestId('separate').click();
    await expect(currentLabel(page)).toHaveText(SEPARATED, { timeout: 120_000 });
    await shown(page);
    await correct(page, id, await openDocument(page));
    const correctedVersion = await shown(page);
    const corrected = await openDocument(page);
    const labels = [...new Set(separationLabels(corrected).data)].filter((l) => l !== 0).sort((a, b) => a - b);

    // Traced in each round, each round in a reloaded page, so each trace is
    // the page's first and VTracer's download and compiling are in its time.
    // The checks below look at the last trace.
    const times = await bestRound(page, { opened, from: correctedVersion }, { button: 'trace', label: /^Traced \d+ shapes?$/, reload: true });
    test.info().annotations.push({ type: 'times', description: times.runs });
    await expect(currentLabel(page)).toHaveText(`Traced ${labels.length} shapes`);
    await expect(page.getByTestId('shape-count')).toHaveText(`${labels.length} shapes`);
    await expect(page.getByTestId('shape-hint')).toHaveText('To merge or split shapes, go back to the shape map in the history, change it there, and trace again.');
    await expect(page.getByTestId('error')).toHaveCount(0);
    expect(times.step, times.runs).toBeLessThanOrEqual(TRACE_TIME_SHARE * times.separating);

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
