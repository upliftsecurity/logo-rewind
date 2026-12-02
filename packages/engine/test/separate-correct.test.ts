// Correcting a separation, as timeline steps: merging shapes it split apart,
// and splitting a shape it joined.
import { describe, expect, test } from 'vitest';
import {
  CorrectionError,
  OUTLINE,
  SEGMENT,
  SEPARATION_LAYERS,
  SOURCE_LAYER_ID,
  StepRegistry,
  createDocument,
  documentToSvg,
  mergeShapesStep,
  separateStep,
  splitShapeStep,
  svgToDocument,
  validateDocument,
  type Bounds,
  type EdgesLayer,
  type LabelLayer,
  type LabelPaint,
  type LogoDocument,
  type RgbaImage,
  type SeparationWarning,
} from '../src/index.ts';
import { crossingImages, glowPair, transparentCrossing } from './separate-helpers.ts';

const registry = new StepRegistry().register(separateStep).register(mergeShapesStep).register(splitShapeStep);
let versions = 0;
const run = (kind: string, params: object, input: LogoDocument) => registry.apply(kind, params as never, input, `v${++versions}`).document;
const separated = (image: RgbaImage) => run('separate', {}, createDocument(image, 'opened'));
/** A value made the first time it's asked for: separations and fits take seconds. */
const once = <T>(make: () => T): (() => T) => {
  let value: T | undefined;
  return () => (value ??= make());
};

const layer = <T>(doc: LogoDocument, id: string) => doc.layers.find((l) => l.id === id) as T;
const labelsOf = (doc: LogoDocument) => layer<LabelLayer>(doc, SEPARATION_LAYERS.labels);
const outlinesOf = (doc: LogoDocument) => layer<EdgesLayer>(doc, SEPARATION_LAYERS.edges).data;
const shapeNumbers = (doc: LogoDocument) => [...new Set(labelsOf(doc).data)].filter((l) => l).sort((a, b) => a - b);

/** The box around a label's pixels: first and last column and row. */
function boxOf(doc: LogoDocument, label: number): { x0: number; y0: number; x1: number; y1: number } {
  const { width: w, data } = labelsOf(doc);
  const b = { x0: Infinity, y0: Infinity, x1: -1, y1: -1 };
  for (let i = 0; i < data.length; i++) {
    if (data[i] !== label) continue;
    const x = i % w;
    const y = (i - x) / w;
    b.x0 = Math.min(b.x0, x);
    b.x1 = Math.max(b.x1, x);
    b.y0 = Math.min(b.y0, y);
    b.y1 = Math.max(b.y1, y);
  }
  return b;
}

/** Two squares side by side as shapes 1 and 2: the line along which they meet, reaching 10 px past them, and which is on the left. */
function meeting(doc: LogoDocument): { cut: [number, number][]; left: number } {
  const [a, b] = [boxOf(doc, 1), boxOf(doc, 2)];
  const left = a.x0 < b.x0 ? 1 : 2;
  const x = Math.min(a.x1, b.x1) + 1;
  return { cut: [[x, Math.min(a.y0, b.y0) - 10], [x, Math.max(a.y1, b.y1) + 10]], left };
}

/** Pixels whose label differs between two maps, once `same` renames the second's. */
function differing(a: Uint16Array, b: Uint16Array, same: (l: number) => number = (l) => l): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== same(b[i]!)) n++;
  return n;
}

/** For each shape of `after`, the shape of `before` it shares most pixels with. */
function matching(after: LogoDocument, before: LogoDocument): Map<number, number> {
  const a = labelsOf(after).data;
  const b = labelsOf(before).data;
  const counts = new Map<string, number>();
  for (let i = 0; i < a.length; i++) if (a[i]) counts.set(`${a[i]} ${b[i]}`, (counts.get(`${a[i]} ${b[i]}`) ?? 0) + 1);
  const best = new Map<number, [number, number]>();
  for (const [key, n] of counts) {
    const [l, m] = key.split(' ').map(Number) as [number, number];
    if (n > (best.get(l)?.[1] ?? 0)) best.set(l, [m, n]);
  }
  return new Map([...best].map(([l, [m]]) => [l, m]));
}

/** Two paints of one shape agree: the same kind, flat colours within 1, fits judged within 0.1. */
function expectSamePaint(got: LabelPaint, want: LabelPaint) {
  expect(got.kind).toBe(want.kind);
  for (const c of ['r', 'g', 'b'] as const) expect(Math.abs(got.flat.color[c] - want.flat.color[c])).toBeLessThanOrEqual(1);
  expect(Math.abs(got.fitMean - want.fitMean)).toBeLessThanOrEqual(0.1);
  expect(Math.abs(got.fitP95 - want.fitP95)).toBeLessThanOrEqual(0.1);
}

/** The document with its label map's warnings replaced. */
function withLabelWarnings(doc: LogoDocument, warnings: SeparationWarning[]): LogoDocument {
  return { ...doc, layers: doc.layers.map((l) => (l.id === SEPARATION_LAYERS.labels ? { ...(l as LabelLayer), warnings } : l)) };
}

// A blue square and a red one sharing an edge, each with a highlight of its
// own; the same with one glow over both; the bar cut in two by the band, one
// shape of two parts.
const pair = once(() => separated(glowPair('own').image));
const mergedPair = once(() => registry.apply('merge-shapes', { shapes: [2, 1] }, pair(), 'merged'));
const glowing = once(() => separated(glowPair('shared').image));
const mergedGlowing = once(() => run('merge-shapes', { shapes: [1, 2] }, glowing()));
const crossing = once(() => separated(crossingImages().get('cut')!));

describe('merging shapes', { timeout: 120_000 }, () => {
  test('two shapes become one with the lower number, and only its paint is fitted again', () => {
    const before = labelsOf(pair());
    const copy = Uint16Array.from(before.data);
    expect(shapeNumbers(pair())).toEqual([1, 2]);
    const merged = mergedPair().document;
    expect(validateDocument(merged)).toEqual([]);
    const after = labelsOf(merged);
    expect(differing(after.data, before.data, (l) => (l === 2 ? 1 : l))).toBe(0);
    expect(after.paints!.map((p) => p.labelId)).toEqual([1]);
    expect(after.paints![0]).not.toEqual(before.paints![0]);
    // The step leaves its input alone, and keeps the pixels it doesn't change.
    expect(before.data).toEqual(copy);
    for (const id of [SOURCE_LAYER_ID, SEPARATION_LAYERS.paintSamples]) expect(layer(merged, id)).toBe(layer(pair(), id));
    expect(registry.label('merge-shapes', { shapes: [2, 1] }, merged)).toBe('Merged shapes 1 and 2');
  });

  test('the edge between them is no longer an outline; every other outline keeps its mark', () => {
    const { width: w, data } = labelsOf(pair());
    const before = outlinesOf(pair());
    const after = outlinesOf(mergedPair().document);
    let inner = 0;
    for (let i = 0; i < data.length; i++) {
      const near = [i - 1, i + 1, i - w, i + w];
      if (data[i] && near.some((j) => data[j] && data[j] !== data[i]) && !near.some((j) => !data[j])) {
        inner++;
        expect(after[i], `pixel ${i}`).toBe(OUTLINE.NONE);
      } else {
        expect(after[i], `pixel ${i}`).toBe(before[i]);
      }
    }
    expect(inner).toBeGreaterThan(100);
  });

  test('two squares of one colour apart become one solid shape of that colour', () => {
    const squares = separated(crossingImages().get('two-squares')!);
    const [a, b] = labelsOf(squares).paints!;
    const merged = labelsOf(run('merge-shapes', { shapes: [1, 2] }, squares)).paints!;
    expect(merged).toHaveLength(1);
    expect(merged[0]!.kind).toBe('solid');
    for (const c of ['r', 'g', 'b'] as const) {
      expect(Math.abs(merged[0]!.flat.color[c] - a!.flat.color[c])).toBeLessThanOrEqual(1);
      expect(Math.abs(merged[0]!.flat.color[c] - b!.flat.color[c])).toBeLessThanOrEqual(1);
    }
  });

  test('shapes under a glow: the glow lies over the merged shape, and its layer is kept', () => {
    expect(glowing().regions.map((r) => r.labelIds)).toEqual([[1, 2]]);
    expect(mergedGlowing().regions.map((r) => r.labelIds)).toEqual([[1]]);
    expect(layer(mergedGlowing(), SEPARATION_LAYERS.glow(1))).toBe(layer(glowing(), SEPARATION_LAYERS.glow(1)));
  });

  test('an image with transparency merges with no background colour', () => {
    const merged = run('merge-shapes', { shapes: [1, 2] }, separated(transparentCrossing()));
    expect(merged.background).toBeNull();
    expect(validateDocument(merged)).toEqual([]);
    expect(shapeNumbers(merged)).toEqual([1]);
  });

  test('replaying the step gives the same version, which reads back exactly from its SVG form', () => {
    const { step, document: merged } = mergedPair();
    const again = registry.replay(step, pair());
    expect(labelsOf(again).data).toEqual(labelsOf(merged).data);
    expect(labelsOf(again).paints).toEqual(labelsOf(merged).paints);
    const { document, warnings } = svgToDocument(documentToSvg(merged));
    expect(warnings).toEqual([]);
    expect(labelsOf(document).paints).toEqual(labelsOf(merged).paints);
    expect(labelsOf(document).data).toEqual(labelsOf(merged).data);
    expect(outlinesOf(document)).toEqual(outlinesOf(merged));
  });
});

describe('splitting a shape', { timeout: 120_000 }, () => {
  const split = once(() => run('split-shape', { shape: 1, cut: meeting(pair()).cut }, mergedPair().document));

  test('a cut across a shape splits it: the larger piece keeps its number, the other takes the next one free', () => {
    const doc = split();
    expect(validateDocument(doc)).toEqual([]);
    expect(shapeNumbers(doc)).toEqual([1, 2]);
    // The pieces are the two squares again, but for pixels along the cut.
    const original = labelsOf(pair());
    const { cut } = meeting(pair());
    const was = matching(doc, pair());
    const now = new Map([...was].map(([l, m]) => [m, l]));
    expect(differing(labelsOf(doc).data, original.data, (l) => now.get(l) ?? l)).toBeLessThanOrEqual(cut[1]![1] - cut[0]![1]);
    const area = (data: Uint16Array, l: number) => data.reduce((n, v) => n + (v === l ? 1 : 0), 0);
    expect(area(labelsOf(doc).data, 1)).toBeGreaterThanOrEqual(area(labelsOf(doc).data, 2));
    // Each piece's paint is fitted again as separation fitted it.
    const paints = labelsOf(doc).paints!;
    expect(paints.map((p) => p.labelId)).toEqual([1, 2]);
    for (const p of paints) expectSamePaint(p, original.paints!.find((q) => q.labelId === was.get(p.labelId))!);
    expect(registry.label('split-shape', { shape: 1, cut }, doc)).toBe('Split shape 1');
  });

  test('the cut is a hard edge in the outlines', () => {
    const { width: w, data } = labelsOf(split());
    const outlines = outlinesOf(split());
    let n = 0;
    for (let i = 0; i < data.length; i++) {
      if (!data[i] || ![i - 1, i + 1].some((j) => data[j] && data[j] !== data[i]) || [i - w, i + w].some((j) => !data[j])) continue;
      n++;
      expect(outlines[i]).toBe(OUTLINE.HARD);
    }
    expect(n).toBeGreaterThan(100);
  });

  test('a glow over the shape lies over every piece, and the pieces are fitted under it', () => {
    const doc = run('split-shape', { shape: 1, cut: meeting(glowing()).cut }, mergedGlowing());
    expect(doc.regions.map((r) => r.labelIds)).toEqual([[1, 2]]);
    // The squares are the same size, so which piece keeps number 1 may differ from separation.
    const was = matching(doc, glowing());
    expect([...was.values()].sort()).toEqual([1, 2]);
    const before = labelsOf(glowing()).paints!;
    for (const p of labelsOf(doc).paints!) expectSamePaint(p, before.find((q) => q.labelId === was.get(p.labelId))!);
  });

  /** A vertical cut across the bar, a fifth of the way along. */
  const acrossBar = () => {
    const b = boxOf(crossing(), 1);
    const x = Math.round(b.x0 + 0.2 * (b.x1 - b.x0));
    return { x, cut: [[x, b.y0 - 10], [x, b.y1 + 10]] as [number, number][] };
  };

  test("parts of the shape the cut doesn't divide go with the nearest piece", () => {
    expect(labelsOf(crossing()).paints).toHaveLength(2);
    const { x: cutX, cut } = acrossBar();
    const before = labelsOf(crossing());
    const { width: w, data } = labelsOf(run('split-shape', { shape: 1, cut }, crossing()));
    // The far end of the bar is shape 3; its near end and its part across the band stay shape 1.
    for (let i = 0; i < data.length; i++) {
      const x = i % w;
      if (before.data[i] === 1 && Math.abs(x - cutX) > 1) expect(data[i], `x ${x}`).toBe(x < cutX ? 3 : 1);
    }
  });

  test('a shading-order warning naming the shape names the piece each of its places lies on', () => {
    const b = boxOf(crossing(), 1);
    const near: Bounds = { x: b.x1 - 20, y: b.y0 - 4, width: 10, height: 4 };
    const far: Bounds = { x: b.x0 + 2, y: b.y1 + 1, width: 10, height: 4 };
    const texture: SeparationWarning = { kind: 'texture', share: 0.5, places: [near] };
    const doc = withLabelWarnings(crossing(), [{ kind: 'shading-order', labelIds: [2, 1], places: [near, far] }, texture]);
    expect(labelsOf(run('split-shape', { shape: 1, cut: acrossBar().cut }, doc)).warnings).toEqual([
      { kind: 'shading-order', labelIds: [2, 1], places: [near] },
      { kind: 'shading-order', labelIds: [2, 3], places: [far] },
      texture,
    ]);
  });

  test('after a merge, warnings name the merged shape, and one between merged shapes goes', () => {
    const three = run('split-shape', { shape: 1, cut: acrossBar().cut }, crossing());
    const [a, b, c] = [0, 1, 2].map((k): Bounds => ({ x: 10 * k, y: 0, width: 5, height: 5 }));
    const texture: SeparationWarning = { kind: 'texture', share: 0.5, places: [a!] };
    const doc = withLabelWarnings(three, [
      { kind: 'shading-order', labelIds: [1, 3], places: [a!] },
      { kind: 'shading-order', labelIds: [2, 1], places: [b!] },
      { kind: 'shading-order', labelIds: [2, 3], places: [c!] },
      texture,
    ]);
    expect(labelsOf(run('merge-shapes', { shapes: [3, 1] }, doc)).warnings).toEqual([
      { kind: 'shading-order', labelIds: [2, 1], places: [b, c] },
      texture,
    ]);
  });

  test("a cut that doesn't divide the shape, or only clips a sliver off it, is refused", () => {
    const merged = mergedPair().document;
    const { x0, y0, y1 } = boxOf(merged, 1);
    const [top, bottom] = meeting(pair()).cut;
    // A corner cut off at 10 px each way is smaller than the smallest shape separation keeps.
    expect(50).toBeLessThan(SEGMENT.MIN_REGION * merged.width * merged.height);
    for (const cut of [
      [
        [5, 5],
        [40, 5],
      ],
      [
        [x0 - 2, y0 + 12],
        [x0 + 12, y0 - 2],
      ],
      [[top![0], (y0 + y1) / 2], bottom!],
    ]) {
      expect(() => run('split-shape', { shape: 1, cut }, merged)).toThrow(
        "This cut doesn’t divide shape 1. Draw it right across the shape, from one side to the other, where it should come apart.",
      );
    }
  });
});

describe("corrections that can't be made", { timeout: 120_000 }, () => {
  test.each([
    ['merge-shapes', { shapes: [1, 2] }, 'This version has no separated shapes to merge. Separate the logo into shapes first.', true],
    ['split-shape', { shape: 1, cut: [[0, 0], [9, 9]] }, 'This version has no separated shapes to split. Separate the logo into shapes first.', true],
    ['merge-shapes', { shapes: [1] }, 'Choose two or more shapes to merge.', false],
    ['merge-shapes', { shapes: [1, 1] }, 'Choose two or more shapes to merge.', false],
    ['merge-shapes', { shapes: [1, 7] }, 'This version has no shape 7.', false],
    ['split-shape', { shape: 0, cut: [[0, 0], [9, 9]] }, 'This version has no shape 0.', false],
    ['split-shape', { shape: 1, cut: [[0, 0]] }, 'A cut needs two or more points.', false],
  ])('%s %j', (kind, params, message, opened) => {
    const input = opened ? createDocument(glowPair('own').image, 'opened') : pair();
    const attempt = () => run(kind, params, input);
    expect(attempt).toThrow(CorrectionError);
    expect(attempt).toThrow(message);
  });
});
