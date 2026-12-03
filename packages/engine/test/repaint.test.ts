// Repainting (#13) on hand-made documents: which pixels a shape covers, the
// fill each shape keeps, fading out read apart from shading, a shape others
// carry on under kept opaque, complex shading flagged, and the step.
import { describe, expect, it } from 'vitest';
import {
  REPAINT,
  RepaintError,
  StepRegistry,
  chooseFill,
  chooseGradient,
  coverOf,
  coverShapes,
  documentToSvg,
  ownGradientToLogoSpace,
  repaintAndReport,
  repaintStep,
  svgToDocument,
  validateDocument,
  type Color,
  type FitResult,
  type Geometry,
  type LogoDocument,
  type PaintFit,
  type RgbaImage,
  type SeparationWarning,
  type Shape,
} from '../src/index.ts';

const rect = (x: number, y: number, width: number, height: number): Geometry => ({ kind: 'rect', x, y, width, height, rotation: 0 });
const poly = (pts: [number, number][], fillRule: 'nonzero' | 'evenodd' = 'nonzero'): Geometry => ({
  kind: 'path',
  fillRule,
  contours: [{ start: { x: pts[0]![0], y: pts[0]![1] }, segments: pts.slice(1).map(([x, y]) => ({ kind: 'line' as const, to: { x, y } })), closed: true }],
});
const count = (d: Uint8Array) => d.reduce((a, v) => a + v, 0);
const covers = (g: Geometry, w: number, h: number) => {
  const c = coverOf(g, w, h);
  const full = new Uint8Array(w * h);
  for (let y = 0; y < c.bh; y++) for (let x = 0; x < c.bw; x++) full[(c.y0 + y) * w + c.x0 + x] = c.data[y * c.bw + x]!;
  return full;
};

describe('which pixels a shape covers', () => {
  it('covers the pixels whose centres lie inside it', () => {
    const c = covers(rect(2, 3, 4, 5), 10, 10);
    expect(count(c)).toBe(20);
    expect(c[3 * 10 + 2]).toBe(1);
    expect(c[7 * 10 + 5]).toBe(1);
    expect(c[8 * 10 + 5]).toBe(0);
  });

  it('gives a pixel whose centre lies on a boundary two shapes share to one of them only, straight or slanting', () => {
    for (const [a, b] of [
      [poly([[0, 0], [5.5, 0], [5.5, 10], [0, 10]]), poly([[5.5, 0], [10, 0], [10, 10], [5.5, 10]])],
      [poly([[0, 0], [10, 0], [0, 10]]), poly([[10, 0], [10, 10], [0, 10]])],
      [poly([[0, 0.5], [10, 0.5], [10, 5.5], [0, 5.5]]), poly([[0, 5.5], [10, 5.5], [10, 10], [0, 10]])],
    ]) {
      const ca = covers(a!, 10, 10);
      const cb = covers(b!, 10, 10);
      for (let i = 0; i < 100; i++) expect(ca[i]! + cb[i]!, `pixel ${i}`).toBeLessThanOrEqual(1);
    }
  });

  it('follows the fill rule: a square inside a square, both drawn the same way round, is a hole by evenodd only', () => {
    const contour = (g: Geometry) => (g.kind === 'path' ? g.contours : []);
    const ring = (rule: 'nonzero' | 'evenodd'): Geometry => ({
      kind: 'path',
      fillRule: rule,
      contours: [...contour(poly([[0, 0], [10, 0], [10, 10], [0, 10]])), ...contour(poly([[3, 3], [7, 3], [7, 7], [3, 7]]))],
    });
    expect(count(covers(ring('nonzero'), 10, 10))).toBe(100);
    expect(count(covers(ring('evenodd'), 10, 10))).toBe(84);
  });

  it('follows curves: a circle, and a turned ellipse, cover their area to within a percent', () => {
    expect(count(covers({ kind: 'circle', cx: 50, cy: 50, r: 40 }, 100, 100)) / (Math.PI * 1600)).toBeCloseTo(1, 2);
    expect(count(covers({ kind: 'ellipse', cx: 50, cy: 50, rx: 40, ry: 20, rotation: 30 }, 100, 100)) / (Math.PI * 800)).toBeCloseTo(1, 2);
  });

  it('paints the shapes in order: the top one at each pixel, and whether one lies under it', () => {
    const doc = { shapes: [{ order: 2, geometry: rect(4, 0, 6, 10) }, { order: 1, geometry: rect(0, 0, 6, 10) }] } as unknown as LogoDocument;
    const { top, under } = coverShapes(doc, 10, 10);
    expect([top[0], top[4], top[9]]).toEqual([1, 0, 0]);
    expect([under[0], under[4], under[5], under[6]]).toEqual([0, 1, 1, 0]);
  });
});

/** A candidate with a fill of n colours (1: the flat colour). */
function candidate(name: string, colours: number, mean: number, p95: number): FitResult['candidates'][number] {
  const stop = { offset: 0, color: { r: 0, g: 0, b: 0 }, opacity: 1 };
  const fit: PaintFit = colours === 1 ? { kind: 'solid', color: stop.color, opacity: 1 } : { kind: 'linear', x1: 0, y1: 0, x2: 1, y2: 0, stops: Array(colours).fill(stop) };
  return { name, fit, mean, p95 };
}

describe('the fill each shape keeps', () => {
  it('keeps the flat colour when it meets the colour target and no gradient lowers the mean by 1', () => {
    const r = chooseFill([candidate('flat', 1, 2.5, 6), candidate('linear2', 2, 1.9, 4), candidate('oval3', 3, 1.6, 3)]);
    expect([r.kind, r.kept.name]).toEqual(['solid', 'flat']);
  });

  it('keeps a fade a person can see, the simplest gradient that meets the target', () => {
    const r = chooseFill([candidate('flat', 1, 4.4, 9), candidate('linear2', 2, 0.8, 2.3), candidate('oval3', 3, 0.7, 2.2)]);
    expect([r.kind, r.kept.name]).toEqual(['fade', 'linear2']);
  });

  it('takes a fade where the flat colour misses the target, even when no gradient lowers the mean by 1', () => {
    const r = chooseFill([candidate('flat', 1, 5.4, 9), candidate('linear2', 2, 5.1, 9.5), candidate('linear3', 3, 4.6, 8)]);
    expect([r.kind, r.kept.name]).toEqual(['fade', 'linear3']);
  });

  it('takes the closest fill when none meets the target, a fade while within the 95th percentile cap', () => {
    const r = chooseFill([candidate('flat', 1, 8, 21), candidate('oval2', 2, 5.2, 9.1), candidate('oval3', 3, 5.6, 9.3)]);
    expect([r.kind, r.kept.name]).toEqual(['fade', 'oval2']);
  });

  it('calls a shape complex shading when even its closest fill misses the cap', () => {
    const r = chooseFill([candidate('flat', 1, 14, 42), candidate('radial3', 3, 6.8, 15.7), candidate('linear2', 2, 7, 16)]);
    expect([r.kind, r.kept.name]).toEqual(['complex', 'radial3']);
  });
});

const W = 140;
const H = 60;
const WHITE: Color = { r: 255, g: 255, b: 255 };
const RED: Color = { r: 220, g: 40, b: 40 };
const BLUE: Color = { r: 40, g: 60, b: 200 };
const GREEN: Color = { r: 40, g: 160, b: 60 };

/**
 * A separated and fitted logo over white: a red square (label 1), a blue one
 * (label 2) that fades out to the right, and, with `under`, a green strip
 * (label 3) beside it, painted below it and carrying on under its right end.
 */
function logo(opts: { warnings?: SeparationWarning[]; under?: boolean } = {}): LogoDocument {
  const source: RgbaImage = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  const samples: RgbaImage = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  const labels = new Uint16Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let label = 0;
      let colour = WHITE;
      let a = 0;
      if (y >= 10 && y < 50 && x >= 10 && x < 50) [label, colour, a] = [1, RED, 1];
      else if (y >= 10 && y < 50 && x >= 60 && x < 110) [label, colour, a] = [2, BLUE, Math.min(1, (110 - (x + 0.5)) / 40)];
      else if (opts.under && y >= 10 && y < 50 && x >= 110 && x < 125) [label, colour, a] = [3, GREEN, 1];
      labels[i] = label;
      const c = [colour.r, colour.g, colour.b];
      const bg = [WHITE.r, WHITE.g, WHITE.b];
      for (let k = 0; k < 3; k++) {
        source.data[i * 4 + k] = Math.round(bg[k]! + a * (c[k]! - bg[k]!));
        samples.data[i * 4 + k] = label ? c[k]! : 0;
      }
      source.data[i * 4 + 3] = 255;
      samples.data[i * 4 + 3] = Math.round(a * 255);
    }
  }
  const solid = (c: Color) => ({ kind: 'solid' as const, color: c, opacity: 1 });
  const shape = (l: number, order: number, colour: Color, geometry: Geometry): Shape => ({ id: `shape-${l}`, order, geometry, paint: solid(colour), flat: solid(colour), labelId: l });
  const shapes = [shape(1, 1, RED, rect(10, 10, 40, 40)), shape(2, 2, BLUE, rect(60, 10, 50, 40))];
  if (opts.under) shapes.push(shape(3, 0, GREEN, rect(100, 10, 25, 40)));
  const paints = shapes.map((s) => ({ labelId: s.labelId!, flat: s.flat, kind: 'solid' as const, fit: s.flat, fitMean: 0, fitP95: 0 }));
  const box = { x: 0, y: 0, width: W, height: H };
  return {
    version: 'fitted',
    width: W,
    height: H,
    background: WHITE,
    layers: [
      { kind: 'image', id: 'source', role: 'source', bounds: box, image: source },
      { kind: 'image', id: 'paint-samples', role: 'paint', bounds: box, image: samples },
      { kind: 'labels', id: 'shapes', bounds: box, width: W, height: H, data: labels, paints, ...(opts.warnings ? { warnings: opts.warnings } : {}) },
    ],
    gradients: [],
    shapes,
    regions: [{ id: REPAINT.COMPLEX, flags: [REPAINT.COMPLEX], shapeIds: ['shape-1'], labelIds: [1] }],
  };
}

/** A shape's paint at its stops, in logo coordinates: each stop's opacity, and the colour of the first and last. */
function stopsOf(doc: LogoDocument, id: string) {
  const s = doc.shapes.find((q) => q.id === id)!;
  if (s.paint.kind !== 'gradient') throw new Error(`${id} should be painted with a gradient`);
  const g = ownGradientToLogoSpace(s.geometry, s.paint.gradient);
  return { opacities: g.stops.map((st) => st.opacity), first: g.stops[0]!.color, last: g.stops[g.stops.length - 1]!.color };
}

describe('repainting', () => {
  it('paints a solid shape its flat colour, and a shape that fades out a gradient that fades to transparent in its own colour', () => {
    const { doc, shapes } = repaintAndReport(logo());
    expect(validateDocument(doc)).toEqual([]);
    expect(shapes.map((s) => [s.shapeId, s.reading, s.kind])).toEqual([
      ['shape-1', 'fading', 'solid'],
      ['shape-2', 'fading', 'fade'],
    ]);
    expect(doc.shapes[0]!.paint).toEqual({ kind: 'solid', color: RED, opacity: 1 });
    const blue = stopsOf(doc, 'shape-2');
    expect(blue.opacities[0]).toBeGreaterThanOrEqual(0.95);
    // The last stop sits on the last pixel fitted, 2 px in from the edge, where the blue is 6% opaque.
    expect(blue.opacities[blue.opacities.length - 1]).toBeLessThanOrEqual(0.1);
    for (const c of [blue.first, blue.last]) expect(Math.max(Math.abs(c.r - BLUE.r), Math.abs(c.g - BLUE.g), Math.abs(c.b - BLUE.b))).toBeLessThanOrEqual(12);
    expect(shapes[1]!.mean).toBeLessThanOrEqual(REPAINT.MEAN);
    expect(shapes[1]!.p95).toBeLessThanOrEqual(REPAINT.P95);
  });

  it('reads a shape a shading-order warning names as shading: opaque, its colour running to the background', () => {
    const { doc, shapes } = repaintAndReport(logo({ warnings: [{ kind: 'shading-order', labelIds: [2, 1], places: [] }] }));
    expect(shapes.map((s) => s.reading)).toEqual(['shading', 'shading']);
    const blue = stopsOf(doc, 'shape-2');
    expect(blue.opacities.every((o) => o === 1)).toBe(true);
    expect(Math.min(blue.last.r, blue.last.g, blue.last.b)).toBeGreaterThan(200);
    expect(shapes[1]!.mean).toBeLessThanOrEqual(REPAINT.MEAN);
    expect(shapes[1]!.p95).toBeLessThanOrEqual(REPAINT.P95);
  });

  it('keeps a shape opaque where a shape painted below it carries on under it', () => {
    const { doc, shapes } = repaintAndReport(logo({ under: true }));
    expect(shapes.find((s) => s.shapeId === 'shape-2')!.reading).toBe('covering');
    expect(stopsOf(doc, 'shape-2').opacities.every((o) => o === 1)).toBe(true);
    expect(shapes.find((s) => s.shapeId === 'shape-3')!.reading).toBe('fading');
  });

  it('keeps, for a shape it paints solid, the gradient it would take otherwise, to be switched to by hand; a shape it paints with a gradient keeps none', () => {
    const input = logo();
    input.shapes[1] = { ...input.shapes[1]!, fitted: { kind: 'linear', x1: 0, y1: 0, x2: 1, y2: 0, stops: [{ offset: 0, color: RED, opacity: 1 }, { offset: 1, color: RED, opacity: 1 }] } };
    const { doc, shapes } = repaintAndReport(input);
    const red = doc.shapes[0]!;
    expect(red.paint.kind).toBe('solid');
    const kept = chooseGradient(shapes[0]!.candidates)!;
    expect(kept.fit.kind).not.toBe('solid');
    expect(ownGradientToLogoSpace(red.geometry, red.fitted!)).toEqual(kept.fit);
    expect(doc.shapes[1]!.paint.kind).toBe('gradient');
    expect('fitted' in doc.shapes[1]!).toBe(false);
  });

  it('leaves the paint of a shape that shows on too few pixels to fit', () => {
    const input = logo();
    const red = { kind: 'solid' as const, color: { r: 1, g: 2, b: 3 }, opacity: 1 };
    input.shapes[0] = { ...input.shapes[0]!, paint: red };
    // The blue square's outline grown over all of the red one but its first column: 40 px.
    input.shapes[1] = { ...input.shapes[1]!, geometry: rect(11, 10, 99, 40) };
    const { doc, shapes } = repaintAndReport(input);
    expect(shapes.map((s) => s.shapeId)).toEqual(['shape-2']);
    expect(doc.shapes[0]!.paint).toBe(red);
  });

  it('keeps outlines, flat colours, layers and other regions, and flags complex shading afresh', () => {
    const input = logo();
    input.regions.push({ id: 'lettering-1', flags: ['lettering'], shapeIds: ['shape-1'], labelIds: [1] });
    const { doc } = repaintAndReport(input);
    expect(doc.shapes.map((s) => [s.id, s.order, s.labelId, s.geometry, s.flat])).toEqual(input.shapes.map((s) => [s.id, s.order, s.labelId, s.geometry, s.flat]));
    doc.layers.forEach((l, i) => expect(l).toBe(input.layers[i]));
    // Nothing here is complex shading: the old flag goes, the lettering stays.
    expect(doc.regions).toEqual([input.regions[1]]);
  });

  it('is a step that replays, reads back from its SVG form, and says how many shapes it repainted', () => {
    const steps = new StepRegistry().register(repaintStep);
    const input = logo();
    const out = steps.apply('repaint', {}, input, 'repainted');
    expect(steps.replay(out.step, input)).toEqual(out.document);
    expect(steps.label(out.step.kind, out.step.params, out.document)).toBe('Repainted 2 shapes');
    const { document, warnings } = svgToDocument(documentToSvg(out.document));
    expect(warnings).toEqual([]);
    expect(document.shapes).toEqual(out.document.shapes);
  });

  it('asks for a separated, traced logo', () => {
    const bare: LogoDocument = { version: 'v', width: W, height: H, background: WHITE, layers: [], gradients: [], shapes: [], regions: [] };
    expect(() => repaintAndReport(bare)).toThrow(RepaintError);
    expect(() => repaintAndReport(bare)).toThrow('Separate the logo into shapes before repainting them.');
    expect(() => repaintAndReport({ ...logo(), shapes: [] })).toThrow('Trace the logo and fit its shapes before repainting them.');
  });
});
