// Tracing (#5): VTracer's loader, the label image, the trace step on hand-made
// label maps, and the umbrella's point baseline, checked against phase 0's.
import fs from 'node:fs';
import path from 'node:path';
import { loadTracer } from '@logo-rewind/raster-node';
import { describe, expect, it } from 'vitest';
import {
  MAX_TRACE_SHAPES,
  TraceError,
  VtracerLoadError,
  createTracer,
  decodePng,
  documentToSvg,
  labelColor,
  labelImage,
  labelImageColor,
  measureResult,
  ownGradientToLogoSpace,
  phase0LabelColor,
  shapeId,
  svgToDocument,
  traceShapes,
  traceStep,
  validateDocument,
  baselinePoints,
  type Color,
  type Gradient,
  type ImageLayer,
  type LabelLayer,
  type LabelPaint,
  type LogoDocument,
  type PathGeometry,
  type Shape,
  type Tracer,
} from '../src/index.ts';
import { decodeUtf8, encodeUtf8 } from '../src/export/utf8.ts';
import { rasterizer } from './measure-helpers.ts';

const tracer = loadTracer();

/** A label map `w` × `h` from a function of the pixel, covering the logo at `bounds` (by default its own pixels). */
function labelMap(w: number, h: number, at: (x: number, y: number) => number, bounds = { x: 0, y: 0, width: w, height: h }, paints?: LabelPaint[]): LabelLayer {
  const data = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = at(x, y);
  return { kind: 'labels', id: 'shapes', bounds, width: w, height: h, data, ...(paints ? { paints } : {}) };
}

/** A document holding just the label map, `width` × `height` in logo coordinates. */
function docWith(layer: LabelLayer, width = layer.bounds.x + layer.bounds.width, height = layer.bounds.y + layer.bounds.height): LogoDocument {
  return { version: 'v-1', width, height, background: { r: 255, g: 255, b: 255 }, layers: [layer], gradients: [], shapes: [], regions: [] };
}

const flatPaint = (r: number, g: number, b: number) => ({ kind: 'solid' as const, color: { r, g, b }, opacity: 1 });
const solidLabel = (labelId: number, c: Color): LabelPaint => ({ labelId, flat: { kind: 'solid', color: c, opacity: 1 }, kind: 'solid', fit: { kind: 'solid', color: c, opacity: 1 }, fitMean: 1, fitP95: 2 });

/** IoU of a traced shape, drawn at the label map's size, with its label's pixels (the map covering the whole logo). */
async function iou(doc: LogoDocument, shape: Shape, layer: LabelLayer): Promise<number> {
  const alone: LogoDocument = { ...doc, layers: [], regions: [], shapes: [{ ...shape, paint: flatPaint(0, 0, 0) }] };
  const img = await rasterizer.rasterize(documentToSvg(alone), layer.width, layer.height);
  let both = 0;
  let either = 0;
  for (let i = 0; i < layer.data.length; i++) {
    const a = img.data[i * 4 + 3]! >= 128;
    const b = layer.data[i] === shape.labelId;
    if (a && b) both++;
    if (a || b) either++;
  }
  return both / either;
}

/** Every anchor point of a path. */
function anchors(g: PathGeometry): { x: number; y: number }[] {
  return g.contours.flatMap((c) => [c.start, ...c.segments.map((s) => s.to)]);
}

describe("VTracer's loader", () => {
  it('loads the WebAssembly file from @visioncortex/vtracer and traces with it', () => {
    const rgba = new Uint8Array(8 * 8 * 4).fill(255);
    for (let i = 0; i < 16; i++) rgba.set([0, 0, 0, 255], ((2 + (i >> 2)) * 8 + 2 + (i & 3)) * 4);
    expect(tracer.vectorizeRgba(rgba, 8, 8, {})).toMatch(/^<\?xml|^<svg/);
  });

  it("refuses a WebAssembly module that isn't the VTracer build it is made for", () => {
    // Node has WebAssembly, though the tests' types (ES2023, Node's) don't declare it.
    const wasm = (globalThis as unknown as { WebAssembly: { Module: new (bytes: Uint8Array) => object } }).WebAssembly;
    const empty = new wasm.Module(Uint8Array.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
    expect(() => createTracer(empty)).toThrow(VtracerLoadError);
  });

  it("refuses pixels that don't match the size, and passes VTracer's own errors on as errors", () => {
    expect(() => tracer.vectorizeRgba(new Uint8Array(15), 2, 2, {})).toThrow(RangeError);
    expect(() => tracer.vectorizeRgba(new Uint8Array(64).fill(255), 4, 4, { hierarchical: 'bogus' })).toThrow(/VTracer: unknown hierarchical mode bogus/);
  });

  it('reads UTF-8 as TextDecoder does, a malformed byte as U+FFFD', () => {
    const text = 'a é € 😀 <svg/>';
    expect(decodeUtf8(encodeUtf8(text))).toBe(text);
    expect(decodeUtf8(Uint8Array.from([0xff, 0x41, 0xe2, 0x82]))).toBe('�A��');
  });
});

describe('the label image', () => {
  it('gives each label and the background a colour of its own, spread over the RGB cube', () => {
    const layer = labelMap(10, 1, (x) => [0, 3, 7, 7, 12, 3, 0, 40, 41, 42][x]!);
    const image = labelImage(layer);
    expect(image.labels).toEqual([0, 3, 7, 12, 40, 41, 42]);
    expect(image.levels).toBe(2);
    const colours = new Set<string>();
    for (let x = 0; x < 10; x++) colours.add([...image.rgba.slice(x * 4, x * 4 + 4)].join());
    expect(colours.size).toBe(7);
    expect([...image.rgba.slice(0, 4)]).toEqual([0, 0, 0, 255]);
    // Eight colours fit two levels per channel; nine need a third.
    expect(labelImage(labelMap(8, 1, (x) => x)).levels).toBe(2);
    expect(labelImage(labelMap(9, 1, (x) => x)).levels).toBe(3);
    expect(labelImageColor(26, 3)).toEqual({ r: 255, g: 255, b: 255 });
  });

  it(`refuses more than ${MAX_TRACE_SHAPES} shapes before tracing`, () => {
    const layer = labelMap(MAX_TRACE_SHAPES + 1, 1, (x) => x + 1);
    expect(() => labelImage(layer)).toThrow(/32768 shapes, and up to 32767/);
    const counting: Tracer = { vectorizeRgba: () => expect.unreachable() };
    expect(() => traceShapes(docWith(layer), counting)).toThrow(TraceError);
  });
});

describe('tracing a label map', { timeout: 60_000 }, () => {
  it('gives two squares that touch one shape each, with their labels, sharing their boundary', async () => {
    const layer = labelMap(80, 60, (x, y) => (y < 10 || y >= 50 || x < 10 || x >= 70 ? 0 : x < 40 ? 1 : 2));
    const doc = traceShapes(docWith(layer), tracer);
    expect(validateDocument(doc)).toEqual([]);
    expect(doc.shapes.map((s) => [s.id, s.labelId, s.order])).toEqual([
      ['shape-1', 1, 1],
      ['shape-2', 2, 2],
    ]);
    for (const s of doc.shapes) expect(await iou(doc, s, layer), s.id).toBeGreaterThan(0.98);
    // Cutout mode: where they meet, both outlines run through the same points.
    const onEdge = (s: Shape) =>
      anchors(s.geometry as PathGeometry)
        .filter((p) => Math.abs(p.x - 40) < 0.5 && p.y > 9.5 && p.y < 50.5)
        .map((p) => `${p.x},${p.y}`)
        .sort();
    expect(onEdge(doc.shapes[0]!).length).toBeGreaterThan(0);
    expect(onEdge(doc.shapes[0]!)).toEqual(onEdge(doc.shapes[1]!));
  });

  it("keeps a shape's hole, and the pieces another shape cuts it into, in one shape", async () => {
    // Label 1: a ring around a hole, cut in two by label 2, a bar across it.
    const layer = labelMap(100, 100, (x, y) => {
      const d = Math.hypot(x + 0.5 - 50, y + 0.5 - 50);
      if (y >= 45 && y < 55 && x >= 5 && x < 95) return 2;
      return d < 40 && d >= 20 ? 1 : 0;
    });
    const doc = traceShapes(docWith(layer), tracer);
    const [ring, bar] = doc.shapes as [Shape, Shape];
    expect([ring.labelId, bar.labelId]).toEqual([1, 2]);
    expect((ring.geometry as PathGeometry).contours.length).toBeGreaterThanOrEqual(2);
    expect(await iou(doc, ring, layer)).toBeGreaterThan(0.97);
    expect(await iou(doc, bar, layer)).toBeGreaterThan(0.97);
    // The hole stays open.
    const alone: LogoDocument = { ...doc, layers: [], shapes: [{ ...ring, paint: flatPaint(0, 0, 0) }] };
    const img = await rasterizer.rasterize(documentToSvg(alone), 100, 100);
    expect(img.data[(35 * 100 + 50) * 4 + 3]).toBe(0);
    expect(img.data[(20 * 100 + 50) * 4 + 3]).toBe(255);
  });

  it("places the shapes where the label map lies in logo coordinates", () => {
    const layer = labelMap(40, 30, (x, y) => (x >= 10 && x < 30 && y >= 5 && y < 25 ? 1 : 0), { x: 10, y: 20, width: 80, height: 60 });
    const [s] = traceShapes(docWith(layer), tracer).shapes;
    const pts = anchors(s!.geometry as PathGeometry);
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    expect(Math.min(...xs)).toBeCloseTo(30, 0);
    expect(Math.max(...xs)).toBeCloseTo(70, 0);
    expect(Math.min(...ys)).toBeCloseTo(30, 0);
    expect(Math.max(...ys)).toBeCloseTo(70, 0);
  });

  it("paints each shape with its label's fit and keeps its flat colour; a label without paints gets its map colour", () => {
    const gradient: Gradient = {
      kind: 'radial',
      cx: 30,
      cy: 25,
      r: 40,
      stops: [
        { offset: 0, color: { r: 200, g: 40, b: 40 }, opacity: 1 },
        { offset: 1, color: { r: 40, g: 40, b: 200 }, opacity: 1 },
      ],
      transform: [1, 0, 0, 0.5, 0, 12.5],
    };
    const fade: LabelPaint = { labelId: 2, flat: { kind: 'solid', color: { r: 120, g: 40, b: 120 }, opacity: 1 }, kind: 'fade', fit: gradient, fitMean: 2, fitP95: 4 };
    const red = { r: 220, g: 30, b: 30 };
    const layer = labelMap(60, 50, (x, y) => (y < 5 || y >= 45 || x < 5 ? 0 : x < 20 ? 1 : x < 40 ? 2 : x < 55 ? 3 : 0), undefined, [solidLabel(1, red), fade]);
    const [one, two, three] = traceShapes(docWith(layer), tracer).shapes as [Shape, Shape, Shape];
    expect(one.paint).toEqual({ kind: 'solid', color: red, opacity: 1 });
    expect(one.flat.color).toEqual(red);
    expect(two.flat).toEqual(fade.flat);
    if (two.paint.kind !== 'gradient') throw new Error('shape 2 should have its own gradient');
    const back = ownGradientToLogoSpace(two.geometry, two.paint.gradient);
    expect(back.kind).toBe('radial');
    if (back.kind !== 'radial') return;
    const p = (x: number, y: number) => {
      const t = back.transform!;
      return [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
    };
    expect(p(back.cx, back.cy)[0]).toBeCloseTo(30, 6);
    expect(p(back.cx, back.cy)[1]).toBeCloseTo(25, 6);
    expect(back.stops).toEqual(gradient.stops);
    expect(three.paint).toEqual({ kind: 'solid', color: labelColor(3), opacity: 1 });
  });

  it('stops, naming the shape, when tracing loses one', () => {
    const layer = labelMap(60, 40, (x, y) => (x >= 30 && x < 32 && y >= 20 && y < 22 ? 2 : x >= 5 && x < 25 && y >= 5 && y < 35 ? 1 : 0));
    expect(() => traceShapes(docWith(layer), tracer)).toThrow(/Tracing lost shape 2/);
  });

  it('stops when VTracer joins shapes, so it draws a colour none has', () => {
    const layer = labelMap(20, 20, (x) => (x < 10 ? 1 : 2));
    const mixed: Tracer = {
      vectorizeRgba: () => '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><path d="M0 0H20V20H0Z" fill="#808080"/></svg>',
    };
    expect(() => traceShapes(docWith(layer), mixed)).toThrow(/a colour no shape has \(#808080\)/);
  });

  it('needs a label map with a shape in it', () => {
    const empty: LogoDocument = { ...docWith(labelMap(4, 4, () => 0)), layers: [] };
    expect(() => traceShapes(empty, tracer)).toThrow(/Separate the logo into shapes/);
    expect(() => traceShapes(docWith(labelMap(4, 4, () => 0)), tracer)).toThrow(/no shapes to trace/);
  });
});

describe('the trace step', () => {
  const layer = labelMap(60, 40, (x, y) => (y < 5 || y >= 35 || x < 5 ? 0 : x < 30 ? 1 : x < 55 ? 3 : 0));
  const source: ImageLayer = { kind: 'image', id: 'source', bounds: { x: 0, y: 0, width: 60, height: 40 }, image: { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) } };
  const input: LogoDocument = {
    ...docWith(layer),
    layers: [source, layer],
    regions: [{ id: 'glow-1', flags: ['glow'], shapeIds: [], labelIds: [1, 3] }],
  };

  it('labels itself with the shapes made, keeps every layer, and leaves its input alone', () => {
    const before = JSON.stringify(input);
    const step = traceStep(tracer);
    const out = { ...step.run(input, {}), version: 'v-2' };
    expect(JSON.stringify(input)).toBe(before);
    expect(step.label!({}, out)).toBe('Traced 2 shapes');
    expect(out.layers).toHaveLength(2);
    out.layers.forEach((l, i) => expect(l).toBe(input.layers[i]));
    expect(out.regions[0]!.shapeIds).toEqual([shapeId(1), shapeId(3)]);
    expect(validateDocument(out)).toEqual([]);
    const one = { ...input, layers: [source, labelMap(60, 40, (x, y) => (y < 5 || y >= 35 || x < 5 || x >= 55 ? 0 : 1))], regions: [] };
    expect(step.label!({}, step.run(one, {}))).toBe('Traced 1 shape');
  });

  it('is written as SVG and read back with its shapes, their labels and its layers', () => {
    const out = { ...traceStep(tracer).run(input, {}), version: 'v-2' };
    const back = svgToDocument(documentToSvg(out)).document;
    expect(back.shapes.map((s) => [s.id, s.labelId])).toEqual(out.shapes.map((s) => [s.id, s.labelId]));
    expect(back).toEqual(out);
  });
});

const PHASE0 = process.env.LR_PHASE0_DIR ?? path.resolve(import.meta.dirname, '../../../experiments/phase-0');
const present = fs.existsSync(path.join(PHASE0, 'results/metrics.json'));
const hex = (h: string): Color => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) });

describe('the point baseline', { timeout: 120_000 }, () => {
  it('reports a result against it in measureResult, and leaves it out without a tracer', async () => {
    const layer = labelMap(60, 40, (x, y) => (y < 5 || y >= 35 || x < 5 ? 0 : x < 30 ? 1 : x < 55 ? 3 : 0));
    const doc = traceShapes(docWith(layer), tracer);
    const original: ImageLayer = { kind: 'image', id: 'source', bounds: layer.bounds, image: await rasterizer.rasterize(documentToSvg(doc), 60, 40) };
    // The label contract needs 1000 px across the logo: the map, enlarged.
    const big = labelMap(1200, 800, (x, y) => layer.data[Math.floor(y / 20) * 60 + Math.floor(x / 20)]!, layer.bounds);
    const withBaseline = await measureResult({ result: doc, original, labels: big, background: { r: 255, g: 255, b: 255 }, rasterizer, tracer });
    const base = baselinePoints(big, { r: 255, g: 255, b: 255 }, tracer);
    expect(withBaseline.points.baseline).toBe(base);
    expect(withBaseline.points.share).toBeCloseTo(withBaseline.points.total / base, 12);
    expect(withBaseline.points.pass).toBe(withBaseline.points.total <= 0.4 * base);
    const without = await measureResult({ result: doc, original, labels: big, background: { r: 255, g: 255, b: 255 }, rasterizer });
    expect([without.points.baseline, without.points.share, without.points.pass]).toEqual([null, null, null]);
  });

  // Each case is one drawing twice: a part in the background's colour, then
  // in a shape's. VTracer stacks the opening over the square; in the margin
  // case it paints the square's colour over the whole image first and the
  // margin over that, so the square's outline is the margin's inner edge.
  // The foot case is drawn the same way, under a shape that fills the rest:
  // every point of the foot's outline lies on the image's edge, but its top
  // runs across the image. Each rectangle takes 4 points.
  it.each([
    ['an opening painted over a square', 8, (part: number) => (x: number, y: number) => (x >= 80 && x < 120 && y >= 60 && y < 100 ? part : x >= 40 && x < 160 && y >= 30 && y < 130 ? 1 : 0)],
    ['the margin around a square that nearly fills the image', 4, (part: number) => (x: number, y: number) => (x < 10 || y < 10 || x >= 190 || y >= 150 ? part : 1)],
    ["a foot across the image's whole width", 4, (part: number) => (_x: number, y: number) => (y >= 100 ? part : 1)],
  ])("counts %s whichever colour the part is, and not the image's edge", (_name, points, drawing) => {
    const white = { r: 255, g: 255, b: 255 };
    expect(baselinePoints(labelMap(200, 160, drawing(0)), white, tracer)).toBe(points);
    expect(baselinePoints(labelMap(200, 160, drawing(2)), white, tracer)).toBe(points);
  });

  describe.skipIf(!present)("on phase 0's own shape-label images", () => {
    const ids = ['concept-a-lotus', 'concept-b-knot', 'concept-c-kansei'];
    const metrics = present ? JSON.parse(fs.readFileSync(path.join(PHASE0, 'results/metrics.json'), 'utf8')) : null;

    it.each(ids)("%s: its colours are phase 0's", (id) => {
      const meta = JSON.parse(fs.readFileSync(path.join(PHASE0, `fixtures/separation/${id}.json`), 'utf8'));
      for (const s of meta.shapes as { id: number; labelColour: string }[]) expect(phase0LabelColor(s.id), `label ${s.id}`).toEqual(hex(s.labelColour));
    });

    // Phase 0 left out every shape in the background's colour, so on the
    // Kansei logo its baseline lacks the openings VTracer paints over two of
    // its letters, 10 and 14 points.
    const openings: Record<string, number> = { 'concept-a-lotus': 0, 'concept-b-knot': 0, 'concept-c-kansei': 24 };

    it.each(ids)("%s: it counts phase 0's baseline and the openings phase 0 left out", (id) => {
      const meta = JSON.parse(fs.readFileSync(path.join(PHASE0, `fixtures/separation/${id}.json`), 'utf8'));
      const img = decodePng(fs.readFileSync(path.join(PHASE0, `fixtures/separation/${id}.labels.png`)));
      const byColour = new Map<string, number>(meta.shapes.map((s: { labelColour: string; id: number }) => [s.labelColour.toLowerCase(), s.id]));
      const layer = labelMap(img.width, img.height, (x, y) => {
        const i = (y * img.width + x) * 4;
        const c = '#' + [0, 1, 2].map((k) => img.data[i + k]!.toString(16).padStart(2, '0')).join('');
        return byColour.get(c) ?? 0;
      });
      const expected: number = metrics.inputs[id].baselinePoints + openings[id]!;
      expect(baselinePoints(layer, hex(meta.background), tracer)).toBe(expected);
    });
  });
});
