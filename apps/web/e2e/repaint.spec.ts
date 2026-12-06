// Repainting the test logos in the browser (#13, "Done when", "In the app"):
// each separated, corrected, traced and fitted as the fitting tests do, then
// repainted from the Shapes panel; the repainted document read out of the
// engine's worker and measured here, in Node, as the engine's tests measure
// the Node repaint. The picture is checked with its gradients and flat
// against the same versions drawn in Node. On the knot, a band is painted
// solid and back by hand, and the star given a new flat colour.
import { expect, test, type Page } from '@playwright/test';
import { colorToHex, coverShapes, repaintShapes, validateDocument, type LogoDocument } from '@logo-rewind/engine';
import { REPAINT_TIME_SHARE, colorJudgedLabels, complexLabels, fittedShape, framePoint, measureRepaint } from '@logo-rewind/fixtures';
import { fixtureIds, loadManifest } from '@logo-rewind/fixtures/node';
import { NodeRasterizer } from '@logo-rewind/raster-node';
import { openedImage } from './helpers.ts';
import { at as atVersion, shown } from './history-helpers.ts';
import { drawnAsInNode } from './picture-helpers.ts';
import { SEPARATED, TIMED_ROUNDS, bestRound, clickShape, correct, currentLabel, openDocument } from './shape-helpers.ts';

const rasterizer = new NodeRasterizer();

/** The fixture painted by hand: the knot, its bottom arm painted solid and back, its star given a new flat colour. */
const BY_HAND = 'concept-b-knot';
const BAND = 'arm-bottom';
const STAR = 'star';
const NEW_FLAT = '#1a2b3c';
const REPAINTED = /^Repainted \d+ shapes?$/;

/** "shape 7", "shapes 2, 3 and 4": shapes by their numbers in the shape-label map, in order. */
function named(doc: LogoDocument, ids: readonly string[]): string {
  const labels = ids.map((id) => doc.shapes.find((s) => s.id === id)!.labelId!).sort((a, b) => a - b);
  return labels.length === 1 ? `shape ${labels[0]}` : `shapes ${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
}

for (const id of fixtureIds()) {
  test(`${id}: repainted in the browser, meeting the colour target, flagging the shapes Node flags, in no longer than separating takes right before it (in the best of ${TIMED_ROUNDS} rounds), and shown with its gradients or flat`, async ({ page }) => {
    test.setTimeout(1_200_000);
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
    await shown(page);
    await page.getByTestId('fit').click();
    await expect(currentLabel(page)).toHaveText(/^Fitted \d+ shapes?$/, { timeout: 300_000 });
    const fittedVersion = await shown(page);
    const fitted = await openDocument(page);
    // A fitted version offers repainting, and no flat version or painting by hand yet.
    await expect(page.getByTestId('repaint')).toBeEnabled();
    await expect(page.getByTestId('view-switch')).toHaveCount(0);
    await expect(page.getByTestId('paint-by-hand')).toHaveCount(0);

    await page.getByTestId('repaint').click();
    await expect(currentLabel(page)).toHaveText(REPAINTED, { timeout: 300_000 });
    await shown(page);
    const n = fitted.shapes.filter((s) => s.labelId !== undefined).length;
    await expect(currentLabel(page)).toHaveText(`Repainted ${n} ${n === 1 ? 'shape' : 'shapes'}`);
    await expect(page.getByTestId('error')).toHaveCount(0);
    await expect(page.getByTestId('repaint')).toHaveCount(0);
    // Timed in rounds, from the opened and fitted versions: the checks below look at the last repaint.
    const times = await bestRound(page, { opened, from: fittedVersion }, { button: 'repaint', label: REPAINTED });
    test.info().annotations.push({ type: 'times', description: times.runs });
    expect(times.step, times.runs).toBeLessThanOrEqual(REPAINT_TIME_SHARE * times.separating);
    await expect(currentLabel(page)).toHaveText(`Repainted ${n} ${n === 1 ? 'shape' : 'shapes'}`);

    const doc = await openDocument(page);
    expect(validateDocument(doc)).toEqual([]);

    // The colour target, on every shape it judges, any glow drawn.
    const { repainted } = await measureRepaint(doc, colorJudgedLabels(doc, loadManifest(id)), rasterizer);
    const judged = repainted.shapes.filter((s) => s.colorJudged);
    expect(judged.length).toBeGreaterThan(0);
    test.info().annotations.push({
      type: 'colour',
      description: judged.map((s) => `shape ${s.labelId} ${s.color ? `${s.color.mean.toFixed(2)} / ${s.color.p95.toFixed(2)}` : 'nothing compared'}`).join('; '),
    });
    for (const s of judged) expect(s.colorPass, `shape ${s.labelId}`).toBe(true);

    // Complex shading: the shapes Node's repainting of the same fitted version flags, named in the panel and marked on the picture.
    const complex = doc.regions.filter((r) => r.flags.includes('complex-shading')).flatMap((r) => r.shapeIds);
    expect([...complexLabels(doc)].sort((a, b) => a - b)).toEqual([...complexLabels(repaintShapes(fitted))].sort((a, b) => a - b));
    await expect(page.getByTestId('complex-shading')).toHaveText(
      complex.length
        ? `Complex shading, marked on the picture: ${named(doc, complex)}. No simple fade draws ${complex.length === 1 ? 'its' : 'their'} shading, so ${complex.length === 1 ? 'it has' : 'they have'} the closest one.`
        : 'No shape has shading a simple fade can’t draw.',
    );
    await expect(page.getByTestId('complex-mark')).toHaveCount(complex.length);
    test.info().annotations.push({ type: 'complex shading', description: complex.length ? named(doc, complex) : 'none' });

    // Shown with its gradients, flat, and with its gradients again: where a
    // gradient or glow is drawn, each view told apart from the other.
    const faded = doc.shapes.some((s) => s.paint.kind === 'gradient') || (doc.glows?.length ?? 0) > 0;
    await drawnAsInNode(page, doc, 'gradient');
    await page.getByTestId('view-flat').check();
    await drawnAsInNode(page, doc, 'flat', faded ? { doc, view: 'gradient' } : undefined);
    await page.getByTestId('view-gradient').check();
    await drawnAsInNode(page, doc, 'gradient', faded ? { doc, view: 'flat' } : undefined);

    if (id === BY_HAND) await byHand(page, doc);
  });
}

/** The knot's bottom arm painted solid and back to its gradient, and its star given a new flat colour, each a step the picture draws, kept after a reload. */
async function byHand(page: Page, repainted: LogoDocument) {
  const manifest = loadManifest(BY_HAND);
  const band = fittedShape(repainted, manifest, BAND);
  const star = fittedShape(repainted, manifest, STAR);
  expect(band.paint.kind, `the ${BAND} is painted with its gradient`).toBe('gradient');
  expect(star.paint.kind, `the ${STAR} is painted solid`).toBe('solid');
  const shape = (doc: LogoDocument, id: string) => doc.shapes.find((s) => s.id === id)!;

  // The band painted solid, in its flat colour.
  await clickShape(page, repainted, frontPoint(repainted, BAND), false, 'shapes-overlay');
  await expect(page.getByTestId('shape-hint')).toHaveText(`Selected: shape ${band.labelId}.`);
  await expect(page.getByTestId('paint-gradient')).toBeDisabled();
  await page.getByTestId('paint-solid').click();
  await expect(currentLabel(page)).toHaveText(`Painted shape ${band.labelId} solid`);
  await shown(page);
  const solid = await openDocument(page);
  expect(shape(solid, band.id).paint).toEqual(band.flat);
  await drawnAsInNode(page, solid, 'gradient', { doc: repainted, view: 'gradient' });

  // And back to its gradient.
  await clickShape(page, solid, frontPoint(solid, BAND), false, 'shapes-overlay');
  await expect(page.getByTestId('paint-solid')).toBeDisabled();
  await page.getByTestId('paint-gradient').click();
  await expect(currentLabel(page)).toHaveText(`Painted shape ${band.labelId} with its gradient`);
  await shown(page);
  const back = await openDocument(page);
  expect(shape(back, band.id).paint).toEqual(band.paint);
  await drawnAsInNode(page, back, 'gradient', { doc: solid, view: 'gradient' });

  // The star given a new flat colour: solid, it is drawn in it with the gradients too, and flat.
  await clickShape(page, back, frontPoint(back, STAR), false, 'shapes-overlay');
  await expect(page.getByTestId('shape-hint')).toHaveText(`Selected: shape ${star.labelId}.`);
  await expect(page.getByTestId('flat-color')).toHaveValue(colorToHex(star.flat.color));
  await expect(page.getByTestId('set-flat-color')).toBeDisabled();
  await page.getByTestId('flat-color').fill(NEW_FLAT);
  await page.getByTestId('set-flat-color').click();
  await expect(currentLabel(page)).toHaveText(`Set the flat colour of shape ${star.labelId} to ${NEW_FLAT}`);
  const recolouredVersion = await shown(page);
  const recoloured = await openDocument(page);
  expect(colorToHex(shape(recoloured, star.id).flat.color)).toBe(NEW_FLAT);
  await drawnAsInNode(page, recoloured, 'gradient', { doc: back, view: 'gradient' });
  await page.getByTestId('view-flat').check();
  await drawnAsInNode(page, recoloured, 'flat', { doc: back, view: 'flat' });

  // Kept: after a reload, the recoloured version, shown with its gradients.
  await page.reload();
  await atVersion(page, recolouredVersion);
  await drawnAsInNode(page, recoloured, 'gradient');
}

/**
 * A manifest point of a shape of the knot where the shape is on top, and on
 * top all round it too, in logo coordinates: a click there picks it.
 */
function frontPoint(doc: LogoDocument, name: string): [number, number] {
  const manifest = loadManifest(BY_HAND);
  const target = doc.shapes.indexOf(fittedShape(doc, manifest, name));
  const { top } = coverShapes(doc, doc.width, doc.height);
  for (const p of manifest.shapes.find((s) => s.id === name)!.points) {
    const [x, y] = framePoint(doc, p);
    let clear = true;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (top[(y + dy) * doc.width + x + dx] !== target) clear = false;
    if (clear) return [x, y];
  }
  throw new Error(`No manifest point of ${name} has it on top all round`);
}
