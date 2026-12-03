// Repainting the test logos in the browser (#13, "Done when", "In the app"):
// each separated, corrected, traced and fitted as the fitting tests do, then
// repainted from the Shapes panel; the repainted document read out of the
// engine's worker and measured here, in Node, as the engine's tests measure
// the Node repaint. The picture is checked with its gradients and flat
// against the same versions drawn in Node. On the knot, a band is painted
// solid and back by hand, and the star given a new flat colour.
import { expect, test, type Page } from '@playwright/test';
import { colorToHex, coverShapes, repaintShapes, validateDocument, versionPicture, type LogoDocument, type RgbaImage } from '@logo-rewind/engine';
import { REPAINT_TIME_SHARE, colorJudgedLabels, complexLabels, fittedShape, framePoint, measureRepaint } from '@logo-rewind/fixtures';
import { fixtureIds, loadManifest } from '@logo-rewind/fixtures/node';
import { NodeRasterizer } from '@logo-rewind/raster-node';
import { openedImage } from './helpers.ts';
import { at as atVersion, shown } from './history-helpers.ts';
import { TIMED_ROUNDS, clickShape, correct, currentLabel, fastestRuns, openDocument, timedStep } from './shape-helpers.ts';

const rasterizer = new NodeRasterizer();

/** The fixture painted by hand: the knot, its bottom arm painted solid and back, its star given a new flat colour. */
const BY_HAND = 'concept-b-knot';
const BAND = 'arm-bottom';
const STAR = 'star';
const NEW_FLAT = '#1a2b3c';
const REPAINTED = /^Repainted \d+ shapes?$/;

/**
 * In 255: a pixel of the page's picture is drawn as in Node when no channel
 * is further apart than this, premultiplied. Both draw with Skia (Node's
 * through @napi-rs/canvas), but not the same build of it.
 */
const TOLERANCE = 8;
/**
 * The share of pixels that may be further apart, a picture still counting
 * as that version drawn. Every picture measured was within 0.005%. A version
 * the picture must not be, the one before a step or the other view, has to
 * be further apart than this, so each check tells the two apart.
 */
const APART_SHARE = 0.001;

/** "shape 7", "shapes 2, 3 and 4": shapes by their numbers in the shape-label map, in order. */
function named(doc: LogoDocument, ids: readonly string[]): string {
  const labels = ids.map((id) => doc.shapes.find((s) => s.id === id)!.labelId!).sort((a, b) => a - b);
  return labels.length === 1 ? `shape ${labels[0]}` : `shapes ${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
}

for (const id of fixtureIds()) {
  test(`${id}: repainted in the browser, meeting the colour target, flagging the shapes Node flags, in no longer than separating takes (each the fastest of ${TIMED_ROUNDS} runs), and shown with its gradients or flat`, async ({ page }) => {
    test.setTimeout(1_200_000);
    await page.goto('/');
    await page.getByTestId('test-logo').selectOption(id);
    await openedImage(page, id);
    await expect(page.getByTestId('version')).toHaveCount(1);
    const opened = await shown(page);

    const separating = await timedStep(page, 'separate', /^Separated into \d+ shapes?$/);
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

    const repainting = await timedStep(page, 'repaint', REPAINTED);
    await shown(page);
    const n = fitted.shapes.filter((s) => s.labelId !== undefined).length;
    await expect(currentLabel(page)).toHaveText(`Repainted ${n} ${n === 1 ? 'shape' : 'shapes'}`);
    await expect(page.getByTestId('error')).toHaveCount(0);
    await expect(page.getByTestId('repaint')).toHaveCount(0);
    // Timed again, from the opened and fitted versions: the checks below look at the last repaint.
    const times = await fastestRuns(page, { step: repainting, separating }, { opened, from: fittedVersion }, { button: 'repaint', label: REPAINTED });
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

type View = 'gradient' | 'flat';

/**
 * Checks the page's picture is the version drawn with its gradients or flat,
 * as Node draws the same SVG over the same background: no more than
 * APART_SHARE of its pixels further apart than TOLERANCE. With `not`, a
 * version or view the picture must not be (the version before a step, or
 * the other view): more than APART_SHARE of its pixels are further apart
 * from that one.
 */
async function drawnAsInNode(page: Page, doc: LogoDocument, view: View, not?: { doc: LogoDocument; view: View }) {
  await expect(page.getByTestId('image')).toHaveAttribute('data-view', view);
  const canvas = await drawn(page);
  const apart = differing(canvas, await inNode(doc, view, canvas));
  const unlike = not && differing(canvas, await inNode(not.doc, not.view, canvas));
  const pct = (share: number) => `${(share * 100).toFixed(3)}%`;
  test.info().annotations.push({ type: 'drawn', description: `${view}: ${pct(apart)} of pixels apart from Node's${unlike === undefined ? '' : `, ${pct(unlike)} from the ${not!.view} view of the version it must not be`}` });
  expect(apart, `${view}: pixels apart from Node's`).toBeLessThanOrEqual(APART_SHARE);
  if (unlike !== undefined) expect(unlike, `${view}: pixels apart from what it must not be`).toBeGreaterThan(APART_SHARE);
}

/** A version's picture drawn in Node at a canvas's size, with its gradients or flat, over its background as the page draws it. */
async function inNode(doc: LogoDocument, view: View, size: { width: number; height: number }): Promise<RgbaImage> {
  const { content, background } = versionPicture(doc);
  if (content.kind !== 'shapes') throw new Error('The version should show shapes');
  const image = await rasterizer.rasterize(view === 'flat' ? content.flatSvg : content.svg, size.width, size.height);
  if (!background) return image;
  const out = new Uint8ClampedArray(image.data.length);
  const bg = [background.r, background.g, background.b];
  for (let i = 0; i < out.length; i += 4) {
    const a = image.data[i + 3]! / 255;
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(image.data[i + c]! * a + bg[c]! * (1 - a));
    out[i + 3] = 255;
  }
  return { width: image.width, height: image.height, data: out };
}

/** The share of pixels of two images of one size further apart than TOLERANCE in any channel, compared premultiplied: a colour counts as far as it shows. */
function differing(a: RgbaImage, b: RgbaImage): number {
  expect([a.width, a.height]).toEqual([b.width, b.height]);
  let apart = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const aa = a.data[i + 3]!;
    const ba = b.data[i + 3]!;
    let d = Math.abs(aa - ba);
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a.data[i + c]! * aa - b.data[i + c]! * ba) / 255);
    if (d > TOLERANCE) apart++;
  }
  return apart / (a.width * a.height);
}

/** The pixels of the page's picture. */
async function drawn(page: Page): Promise<RgbaImage> {
  const { width, height, base64 } = await page.getByTestId('image').evaluate((c: HTMLCanvasElement) => {
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let text = '';
    for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return { width: c.width, height: c.height, base64: btoa(text) };
  });
  return { width, height, data: new Uint8ClampedArray(Buffer.from(base64, 'base64')) };
}
