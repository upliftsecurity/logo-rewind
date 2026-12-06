// Fitting the test logos in the browser (#6, "Done when"): each separated,
// corrected and traced as the tracing tests do, then fitted in the Shapes
// panel; the fitted document read out of the engine's worker and measured
// here, in Node, as the engine's tests measure the Node fit. On Kansei, its
// i's dot is then unflagged and flagged again as lettering by hand.
import { expect, test, type Page } from '@playwright/test';
import {
  LETTERING_FLAG,
  POINT_TARGET,
  baselinePoints,
  checkRealGeometry,
  countPoints,
  validateDocument,
  type LogoDocument,
} from '@logo-rewind/engine';
import { FIT_BEHIND, FIT_TIME_SHARE, TRACE_MEETS_TARGET, fittedShape, framePoint, measureTrace, separationLabels } from '@logo-rewind/fixtures';
import { fixtureIds, loadManifest } from '@logo-rewind/fixtures/node';
import { NodeRasterizer, loadTracer } from '@logo-rewind/raster-node';
import { openedImage } from './helpers.ts';
import { at as atVersion, shown } from './history-helpers.ts';
import { SEPARATED, TIMED_ROUNDS, bestRound, clickShape, correct, currentLabel, openDocument } from './shape-helpers.ts';

const rasterizer = new NodeRasterizer();
const tracer = loadTracer();

/** The fixture whose lettering is flagged by hand: Kansei, its i's dot unflagged and flagged again. */
const BY_HAND = 'concept-c-kansei';

const lettering = (doc: LogoDocument) => doc.regions.filter((r) => r.flags.includes(LETTERING_FLAG));

/** "shape 7", "shapes 2, 3 and 4": shapes by their numbers in the shape-label map, in order. */
function named(doc: LogoDocument, ids: readonly string[]): string {
  const labels = ids.map((id) => doc.shapes.find((s) => s.id === id)!.labelId!).sort((a, b) => a - b);
  return labels.length === 1 ? `shape ${labels[0]}` : `shapes ${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
}

for (const id of fixtureIds()) {
  test(`${id}: separated, corrected, traced and fitted in the browser, meeting the point, real-geometry and overlay targets and flagging the manifest's lettering, fitting in at most ${FIT_TIME_SHARE * 100}% of the time separating takes right before it (in the best of ${TIMED_ROUNDS} rounds)`, async ({ page }) => {
    test.setTimeout(900_000);
    await page.goto('/');
    await page.getByTestId('test-logo').selectOption(id);
    await openedImage(page, id);
    await expect(page.getByTestId('version')).toHaveCount(1);
    const opened = await shown(page);

    await page.getByTestId('separate').click();
    await expect(currentLabel(page)).toHaveText(SEPARATED, { timeout: 120_000 });
    await shown(page);
    await correct(page, id, await openDocument(page));
    await page.getByTestId('trace').click();
    await expect(currentLabel(page)).toHaveText(/^Traced \d+ shapes?$/, { timeout: 300_000 });
    const tracedVersion = await shown(page);
    const traced = await openDocument(page);
    // A traced version offers the fit, and nothing to flag yet.
    await expect(page.getByTestId('fit')).toBeEnabled();
    await expect(page.getByTestId('flag-lettering')).toHaveCount(0);

    // Fitted in each round: the checks below look at the last fit.
    const times = await bestRound(page, { opened, from: tracedVersion }, { button: 'fit', label: /^Fitted \d+ shapes?$/ });
    test.info().annotations.push({ type: 'times', description: times.runs });
    await expect(currentLabel(page)).toHaveText(`Fitted ${traced.shapes.length} shapes`);
    await expect(page.getByTestId('error')).toHaveCount(0);
    expect(times.step, times.runs).toBeLessThanOrEqual(FIT_TIME_SHARE * times.separating);

    const doc = await openDocument(page);
    expect(validateDocument(doc)).toEqual([]);
    expect(doc.shapes.map((s) => [s.id, s.order, s.labelId])).toEqual(traced.shapes.map((s) => [s.id, s.order, s.labelId]));

    // Points: at most 40% of the baseline.
    const labels = separationLabels(doc);
    const baseline = baselinePoints(labels, doc.background, tracer);
    const points = countPoints(doc).total;
    test.info().annotations.push({ type: 'points', description: `${points} of a baseline of ${baseline}` });
    expect(points).toBeLessThanOrEqual(POINT_TARGET.MAX_SHARE * baseline);

    // Real geometry: every straight run one line, every whole circle arcs of one.
    const geometry = checkRealGeometry(doc, labels);
    expect(geometry.straightRuns.filter((r) => !r.pass)).toEqual([]);
    expect(geometry.circles.filter((c) => !c.pass)).toEqual([]);

    // Overlay: within half a point of the map drawn pixel for pixel, and the umbrella's whole target where the trace meets it.
    const { trace: t, pixels: p } = await measureTrace(doc, rasterizer);
    const pct = (share: number) => `${(share * 100).toFixed(2)}%`;
    test.info().annotations.push({
      type: 'measured',
      description: `edges within 2 px ${pct(t.edges.within2Share)} (map ${pct(p.edges.within2Share)}), within 4 px ${pct(t.edges.within4Share)} (${pct(p.edges.within4Share)}), false edges ${pct(t.falseEdges.share)} (${pct(p.falseEdges.share)})`,
    });
    expect(t.edges.within2Share, 'edges within 2 px').toBeGreaterThanOrEqual(p.edges.within2Share - FIT_BEHIND);
    expect(t.edges.within4Share, 'edges within 4 px').toBeGreaterThanOrEqual(p.edges.within4Share - FIT_BEHIND);
    expect(t.falseEdges.share, 'false edges').toBeLessThanOrEqual(p.falseEdges.share + FIT_BEHIND);
    for (const s of t.shapes.filter((q) => q.iouJudged)) expect(s.iou, `shape ${s.labelId}`).toBeGreaterThanOrEqual(0.98);
    expect(t.unmatchedElements).toEqual([]);
    if (TRACE_MEETS_TARGET.includes(id)) {
      expect({ edges: t.edges.pass, falseEdges: t.falseEdges.pass, shapes: t.shapes.every((s) => s.iouPass !== false) }).toEqual({ edges: true, falseEdges: true, shapes: true });
    }

    // Lettering: the manifest's letters, one line of them, shown in the panel and boxed on the picture.
    const manifest = loadManifest(id);
    const letters = [...new Set((manifest.lettering?.shapes ?? []).map((name) => fittedShape(doc, manifest, name).id))];
    const lines = lettering(doc);
    expect(lines.flatMap((r) => r.shapeIds).sort()).toEqual(letters.sort());
    expect(lines).toHaveLength(manifest.hasLettering ? 1 : 0);
    await expect(page.getByTestId('lettering')).toHaveText(
      lines.length ? `Lettering, boxed on the picture: ${named(doc, lines[0]!.shapeIds)}.` : 'No shapes are flagged as lettering.',
    );
    await expect(page.getByTestId('lettering-box')).toHaveCount(lines.length);
    await expect(page.getByTestId('fit')).toHaveCount(0);
    await expect(page.getByTestId('shape-hint')).toHaveText('Click a shape to select it, and Shift-click to select more.');
    await expect(page.getByTestId('flag-lettering')).toBeDisabled();
    await expect(page.getByTestId('unflag-lettering')).toBeDisabled();

    if (id === BY_HAND) await byHand(page, doc);
  });
}

/** Kansei's i's dot unflagged and flagged again as lettering, each a step in the history that is kept. */
async function byHand(page: Page, fitted: LogoDocument) {
  const manifest = loadManifest(BY_HAND);
  const dot = fittedShape(fitted, manifest, 'letter-i-dot');
  const [line] = lettering(fitted);
  const at = framePoint(fitted, manifest.shapes.find((s) => s.id === 'letter-i-dot')!.points[0]!);
  await clickShape(page, fitted, at, false, 'shapes-overlay');
  await expect(page.getByTestId('shape-hint')).toHaveText(`Selected: shape ${dot.labelId}.`);
  await expect(page.getByTestId('flag-lettering')).toBeDisabled();
  await page.getByTestId('unflag-lettering').click();
  await expect(currentLabel(page)).toHaveText(`Flagged shape ${dot.labelId} as not lettering`);
  const unflaggedVersion = await shown(page);
  const unflagged = await openDocument(page);
  const rest = line!.shapeIds.filter((s) => s !== dot.id);
  expect(lettering(unflagged).map((r) => r.shapeIds)).toEqual([rest]);
  await expect(page.getByTestId('lettering')).toHaveText(`Lettering, boxed on the picture: ${named(fitted, rest)}.`);
  // A new version clears the selection.
  await expect(page.getByTestId('shape-hint')).toHaveText('Click a shape to select it, and Shift-click to select more.');

  await clickShape(page, fitted, at, false, 'shapes-overlay');
  await expect(page.getByTestId('unflag-lettering')).toBeDisabled();
  await page.getByTestId('flag-lettering').click();
  await expect(currentLabel(page)).toHaveText(`Flagged shape ${dot.labelId} as lettering`);
  const flagged = await shown(page);
  expect((await openDocument(page)).regions).toEqual(fitted.regions);

  // The steps are kept: Back to the unflagged version, Forward again, and after a reload, the flagged one still.
  await page.getByTestId('back').click();
  await atVersion(page, unflaggedVersion);
  await expect(page.getByTestId('lettering')).toHaveText(`Lettering, boxed on the picture: ${named(fitted, rest)}.`);
  await page.getByTestId('forward').click();
  await atVersion(page, flagged);
  await page.reload();
  await atVersion(page, flagged);
  expect((await openDocument(page)).regions).toEqual(fitted.regions);
  await expect(page.getByTestId('lettering')).toHaveText(`Lettering, boxed on the picture: ${named(fitted, line!.shapeIds)}.`);
}
