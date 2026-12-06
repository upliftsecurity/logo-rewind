// The evaluation run end to end on a test logo (#11): v1 with no help, every
// automatic target scored, another tool's SVG in the image's pixels scored the
// same way, and the owner's material written. Kansei's wordmark K comes out of
// separation in two pieces without the correction the fixtures' tests make,
// which the check against the notes reports.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SOURCE_LAYER_ID, documentToSvg, invert, multiply, transformGeometry, withoutGlows, type ImageLayer, type LogoDocument, type Matrix } from '@logo-rewind/engine';
import { loadFixture } from '@logo-rewind/fixtures/node';
import { labelAt } from '@logo-rewind/fixtures';
import { NodeRasterizer, loadTracer } from '@logo-rewind/raster-node';
import { V1_STEPS, colourJudgedLabels, detail, prepare, runV1, score, smallSizeMaterial, summaryTable, type EvaluationManifest } from '../src/index.ts';
import { placeResult, watermarkEffect, watermarkShapes } from '../src/index.ts';

const rasterizer = new NodeRasterizer();
const tracer = loadTracer();
const id = 'concept-c-kansei';
const fixture = loadFixture(id);
const manifest: EvaluationManifest = {
  ...fixture.manifest,
  circles: [{ id: 'i-dot', shape: 'letter-i-dot', description: "The i's dot.", centre: [502, 392], radius: 11 }],
};
const run = runV1(fixture.image, id, tracer);
const prepared = prepare({ separated: run.after.separate, manifest });
const scored = score(run.after.repaint, prepared, rasterizer, tracer);
const out = mkdtempSync(join(tmpdir(), 'evaluate-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

/** v1's result drawn over the image's own pixels, as another tool's SVG would be. */
function inImagePixels(doc: LogoDocument): string {
  const source = doc.layers.find((l) => l.id === SOURCE_LAYER_ID) as ImageLayer;
  const m: Matrix = invert([source.bounds.width / source.image.width, 0, 0, source.bounds.height / source.image.height, source.bounds.x, source.bounds.y]);
  const plain = withoutGlows(doc);
  return documentToSvg({
    ...plain,
    width: source.image.width,
    height: source.image.height,
    layers: [],
    regions: [],
    gradients: plain.gradients.map((g) => ({ ...g, gradient: { ...g.gradient, transform: multiply(m, g.gradient.transform ?? [1, 0, 0, 1, 0, 0]) } })),
    shapes: plain.shapes.map((s) => ({ ...s, geometry: transformGeometry(s.geometry, m) })),
  });
}

describe('the evaluation on a test logo', { timeout: 900_000 }, () => {
  it("runs the app's four steps on the opened image, in order", () => {
    expect(V1_STEPS).toEqual(['separate', 'trace', 'fit', 'repaint']);
    expect(V1_STEPS.map((k) => run.after[k].version)).toEqual(V1_STEPS.map((k) => `${id}-${k}`));
    expect(run.after.repaint.shapes.length).toBeGreaterThan(0);
    expect(run.after.repaint.shapes.every((s) => s.labelId !== undefined)).toBe(true);
  });

  it('scores every automatic target, and the scorecard names each', async () => {
    const s = await scored;
    expect(Object.keys(s.verdicts).sort()).toEqual(['colour', 'edges', 'falseEdges', 'points', 'realGeometry', 'shapes']);
    expect(s.report.points.baseline).toBeGreaterThan(0);
    expect(s.verdicts.points).toBe(true);
    // The notes call every shape solid or a simple fade, so every label is judged for colour.
    expect(s.colour.judged.length).toBe(prepared.labels.paints!.length);
    expect(s.colour).toMatchObject({ undetermined: [], leftOut: [] });
    expect(s.labelSize.enlarged).toBe(1);
    const card = `${summaryTable([{ id, tool: 'v1', score: s }])}\n${detail({ id, tool: 'v1', score: s })}`;
    for (const target of ['Points', 'Real geometry', 'Shapes', 'Edges', 'False edges', 'Colour']) expect(card).toContain(target);
  });

  it('judges colour on every label but complex shading in the notes, and reports undetermined and unclaimed ones', () => {
    const labelOf = (shape: string) => prepared.labels.paints!.find((p) => p.labelId === labelAt(run.after.separate, manifest.shapes.find((x) => x.id === shape)!.points[0]!))!.labelId;
    const notes = (paint: Record<string, 'complex-shading' | 'undetermined'>, drop: string[] = []): EvaluationManifest => ({
      ...manifest,
      shapes: manifest.shapes.filter((x) => !drop.includes(x.id)).map((x) => (paint[x.id] ? { ...x, paint: paint[x.id]!, paintNote: 'For the test.' } : x)),
    });
    const c = colourJudgedLabels({ separated: run.after.separate, manifest: notes({ 'mark-stem': 'complex-shading', 'letter-a': 'undetermined' }, ['letter-n']) });
    expect(c.leftOut).toEqual([{ label: labelOf('mark-stem'), reason: 'the notes call its shape complex shading' }]);
    expect(c.judged).not.toContain(labelOf('mark-stem'));
    expect(c.undetermined).toEqual([labelOf('letter-a')]);
    expect(c.unclaimed).toEqual([labelOf('letter-n')]);
    expect(c.judged).toEqual(expect.arrayContaining([labelOf('letter-a'), labelOf('letter-n')]));
  });

  it("reports the wordmark K split in two, and finds and checks the i's dot the notes list", async () => {
    const s = await scored;
    const k = s.separation.shapes.find((x) => x.shape === 'letter-K')!;
    expect(k).toMatchObject({ pieces: 2, joinedWith: [], droppedPoints: [], fails: false });
    expect(s.separation.pass).toBe(true);
    expect(s.notedCircles).toEqual([expect.objectContaining({ id: 'i-dot', status: 'found-on-map', pass: true })]);
    // Frame positions map back to the image's pixels: the noted centre is the middle of pixel (502, 392).
    const { noted } = s.notedCircles[0]!;
    expect(noted.cx * s.toImage.scale + s.toImage.x).toBeCloseTo(502.5, 6);
    expect(noted.cy * s.toImage.scale + s.toImage.y).toBeCloseTo(392.5, 6);
  });

  it("draws every straight run on the map as one line: the K's stem among them, where its arm's point touches it", async () => {
    const s = await scored;
    expect(s.report.realGeometry.straightRuns.length).toBeGreaterThan(0);
    expect(s.report.realGeometry.straightRuns.filter((r) => !r.pass)).toEqual([]);
  });

  it("scores another tool's SVG, in the image's pixels, as it scores the same drawing from v1", async () => {
    const v1 = await scored;
    const placed = placeResult(inImagePixels(run.after.repaint), run.after.separate);
    expect(placed.backgroundShapes).toEqual([]);
    const other = await score(placed.document, prepared, rasterizer, tracer, placed.backgroundShapes);
    expect(other.report.points.total).toBe(v1.report.points.total);
    expect(other.report.overlay.edges.within2Share).toBeCloseTo(v1.report.overlay.edges.within2Share, 3);
    expect(other.report.overlay.falseEdges.share).toBeCloseTo(v1.report.overlay.falseEdges.share, 3);
    for (const [i, x] of other.report.overlay.shapes.entries()) expect(x.iou).toBeCloseTo(v1.report.overlay.shapes[i]!.iou, 3);
    expect(other.verdicts).toEqual({ ...v1.verdicts, colour: other.verdicts.colour });
  });

  it('reports every target of a watermarked result as spoiled, and judges only the runs and circles clear of it', async () => {
    const v1 = await scored;
    const runs = v1.report.realGeometry.straightRuns;
    expect(runs.length).toBeGreaterThan(1);
    // A grey letter, 6 image px square, over the middle of the first run, drawn on top.
    const mid = { x: ((runs[0]!.from.x + runs[0]!.to.x) / 2) * v1.toImage.scale + v1.toImage.x, y: ((runs[0]!.from.y + runs[0]!.to.y) / 2) * v1.toImage.scale + v1.toImage.y };
    const top = Math.max(...run.after.repaint.shapes.map((x) => x.order)) + 1;
    const letter = `<path lr:order="${top}" d="M${mid.x - 3} ${mid.y - 3}H${mid.x + 3}V${mid.y + 3}H${mid.x - 3}Z" fill="#7f7f7f"/></svg>`;
    const placed = placeResult(inImagePixels(run.after.repaint).replace(/<\/svg>\s*$/, letter), run.after.separate);
    const grey = { r: 127, g: 127, b: 127 };
    const letters = watermarkShapes(placed.document, grey);
    expect(letters).toHaveLength(1);
    const other = await score(placed.document, prepared, rasterizer, tracer, placed.backgroundShapes);
    const w = await watermarkEffect(placed.document, letters, grey, other, rasterizer);
    expect(w).toMatchObject({ color: grey, letters: 1 });
    expect(other.report.points.total).toBe(v1.report.points.total + w.letterPoints);
    const onMap = w.runs.filter((x) => x.on === 'separation');
    expect(onMap).toHaveLength(runs.length);
    expect(onMap[0]!.crossed).toBe(true);
    // The letter is small: every run it doesn't come within 4 px of is clear, and drawn as v1 draws it.
    const clear = onMap.flatMap((x, i) => (x.crossed ? [] : [i]));
    expect(clear.length).toBeGreaterThan(0);
    for (const i of clear) expect(onMap[i]!.drawn).toBe(runs[i]!.pass);
    const row = summaryTable([{ id, tool: 'other', score: other, watermark: w }]);
    expect(row.match(/spoiled by the test watermark/g)).toHaveLength(6);
    expect(row).toContain(`its letters draw ${w.letterPoints} of them`);
    const allClear = w.runs.filter((x) => !x.crossed).length;
    expect(row).toContain(`${w.runs.length - allClear} of ${w.runs.length} runs crossed; of the ${allClear} clear of it, ${w.runs.filter((x) => !x.crossed && x.drawn).length} drawn as one segment`);
    const card = detail({ id, tool: 'other', score: other, watermark: w });
    expect(card).toContain('**Test watermark**: 1 shape painted #7f7f7f');
    expect(card).not.toContain('| Label |');
  });

  it("writes the owner's material: the small-size views with their warnings", async () => {
    const views = await smallSizeMaterial(run.after.repaint, id, join(out, 'small-sizes'), rasterizer);
    // 16 and 32 px, at 1x and 2x, on light and dark, in both versions.
    expect(views).toHaveLength(16);
    expect(new Set(views.map((v) => v.size))).toEqual(new Set([16, 32]));
    for (const v of views) expect(existsSync(join(out, 'small-sizes', v.file))).toBe(true);
    expect(readFileSync(join(out, 'small-sizes', 'index.html'), 'utf8')).toContain('readable at 16 px and at 32 px');
  });
});
