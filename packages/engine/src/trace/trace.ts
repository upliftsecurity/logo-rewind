// Tracing: phase 2's shapes as rough outlines (upliftsecurity/logo-rewind#5).
// VTracer 1.0 traces the shape-label map, each shape in a colour of its own,
// in its cutout mode, so two shapes that touch get one shared boundary
// (experiments/phase-0/FINDINGS.md, "Recommendations"). Every label becomes
// one path shape that keeps its label ID, painted with separation's fit for
// it until phase 4b repaints it.
import { countPoints } from '../measure/points.ts';
import { colorToHex } from '../model/color.ts';
import { ownGradientFromLogoSpace } from '../model/gradient.ts';
import type { StepKind } from '../model/step.ts';
import { transformGeometry, typedToPath } from '../model/transform-geometry.ts';
import type { Color, Contour, FillRule, LabelLayer, LabelPaint, LogoDocument, Matrix, Paint, PathGeometry, Point, Shape, SolidPaint } from '../model/types.ts';
import { SEPARATION_LAYERS } from '../separate/separate.ts';
import { svgToDocument } from '../svg/read.ts';
import { labelColor } from '../timeline/picture.ts';
import { instantiateVtracer, type WasmModule } from './vtracer-wasm.ts';
import { withoutGlows } from '../model/glow.ts';

export const TRACE = {
  /**
   * VTracer's options. `cutout`: each shape is its own region, and two that
   * touch share their boundary. Colour precision 8 and layer difference 1
   * keep every label colour apart (at its defaults VTracer joins colours up
   * to about 16 apart; with these, 2 apart stay apart). The rest are its
   * defaults: spline curves, and specks (patches of about 16 px or less) left out.
   */
  OPTIONS: { hierarchical: 'cutout', colorPrecision: 8, layerDifference: 1 },
  /** The label image's colours use at most this many levels per channel, so its colours are at least 8 apart. */
  MAX_LEVELS: 32,
  /**
   * VTracer gives each traced region its pixels' mean colour, so a region
   * that took in a speckle of another colour comes back a level or two off.
   * One further than this share of the step between levels is a mix of
   * shapes, which tracing should have kept apart.
   */
  MAX_COLOUR_DRIFT: 0.25,
  /** Within this many label-map pixels of the image's edge, the point baseline takes a point as on it: VTracer's points there are off it by float noise only. */
  BASELINE_EDGE: 1e-6,
};

/** The most shapes a label map can have to be traced: the label image's colours, less the background's. */
export const MAX_TRACE_SHAPES = TRACE.MAX_LEVELS ** 3 - 1;

export class TraceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TraceError';
  }
}

/** VTracer, ready to trace: `createTracer` makes one from its compiled WebAssembly module. */
export interface Tracer {
  /** Traces straight-alpha RGBA pixels (width × height × 4 bytes) with VTracer's options and returns its SVG. */
  vectorizeRgba(rgba: Uint8Array, width: number, height: number, options: Record<string, unknown>): string;
}

/** A tracer from VTracer's compiled module: `vtracer_wasm_bg.wasm` from @visioncortex/vtracer 1.0.0. */
export function createTracer(module: WasmModule): Tracer {
  return instantiateVtracer(module);
}

/** A label map as the image VTracer traces. */
export interface LabelImage {
  width: number;
  height: number;
  rgba: Uint8Array;
  /** The label each colour stands for, by its index: index 0 is the background (label 0), then each label in the map, in order. */
  labels: number[];
  /** Levels per channel: index i is colour (level i mod L, level ⌊i / L⌋ mod L, level ⌊i / L²⌋), where level j is round(255 j / (L − 1)). */
  levels: number;
}

const level = (j: number, levels: number) => Math.round((j * 255) / (levels - 1));

/** The colour standing for index `i` in a label image with `levels` levels per channel. */
export function labelImageColor(i: number, levels: number): Color {
  return { r: level(i % levels, levels), g: level(Math.floor(i / levels) % levels, levels), b: level(Math.floor(i / (levels * levels)), levels) };
}

/**
 * The label map as an image for VTracer: each label in a colour of its own
 * and the background in another, spread evenly over the RGB cube, so shapes
 * that touch, or that share a colour in the original, stay apart.
 */
export function labelImage(layer: LabelLayer): LabelImage {
  const { width, height, data } = layer;
  const present = new Uint8Array(65536);
  for (let i = 0; i < data.length; i++) present[data[i]!] = 1;
  const labels = [0];
  for (let l = 1; l < present.length; l++) if (present[l]) labels.push(l);
  if (labels.length - 1 > MAX_TRACE_SHAPES) {
    throw new TraceError(`The logo has ${labels.length - 1} shapes, and up to ${MAX_TRACE_SHAPES} can be traced. Merge some first.`);
  }
  let levels = 2;
  while (levels ** 3 < labels.length) levels++;
  const index = new Int32Array(65536);
  labels.forEach((l, i) => (index[l] = i));
  const table = labels.map((_, i) => labelImageColor(i, levels));
  const rgba = new Uint8Array(width * height * 4);
  for (let p = 0; p < data.length; p++) {
    const c = table[index[data[p]!]!]!;
    rgba[p * 4] = c.r;
    rgba[p * 4 + 1] = c.g;
    rgba[p * 4 + 2] = c.b;
    rgba[p * 4 + 3] = 255;
  }
  return { width, height, rgba, labels, levels };
}

/** The label map tracing works on: separation's, or else the document's first. */
export function tracedLabels(doc: LogoDocument): LabelLayer | undefined {
  const maps = doc.layers.filter((l): l is LabelLayer => l.kind === 'labels');
  return maps.find((l) => l.id === SEPARATION_LAYERS.labels) ?? maps[0];
}

/** Which index of a label image a traced colour stands for, and how far it is from that index's colour, in steps between levels. */
function colourIndex(c: Color, levels: number): { index: number; drift: number } {
  const step = 255 / (levels - 1);
  const j = [c.r, c.g, c.b].map((v) => Math.min(levels - 1, Math.max(0, Math.round(v / step))));
  const drift = Math.max(...[c.r, c.g, c.b].map((v, k) => Math.abs(v - level(j[k]!, levels)))) / step;
  return { index: j[0]! + j[1]! * levels + j[2]! * levels * levels, drift };
}

const solid = (color: Color): SolidPaint => ({ kind: 'solid', color, opacity: 1 });

/** The shape's paint until phase 4b: its label's kept fit, a gradient fitted in logo coordinates becoming the shape's own. */
function paintFor(geometry: PathGeometry, paint: LabelPaint | undefined, label: number): { paint: Paint; flat: SolidPaint } {
  if (!paint) {
    const flat = solid(labelColor(label));
    return { paint: flat, flat };
  }
  const { fit, flat } = paint;
  return { paint: fit.kind === 'solid' ? fit : { kind: 'gradient', gradient: ownGradientFromLogoSpace(geometry, fit) }, flat };
}

/**
 * Traces the document's shape-label map: one path shape per label, `shape-<label>`,
 * painted in label order, made of all of the label's pieces and holes. The
 * shapes replace any the document had; its layers stay as they are, and each
 * region names the shapes of its labels.
 */
export function traceShapes(doc: LogoDocument, tracer: Tracer): LogoDocument {
  const layer = tracedLabels(doc);
  if (!layer) throw new TraceError('Separate the logo into shapes before tracing it.');
  const image = labelImage(layer);
  if (image.labels.length === 1) throw new TraceError('The logo has no shapes to trace.');
  const svg = tracer.vectorizeRgba(image.rgba, image.width, image.height, TRACE.OPTIONS);
  const traced = svgToDocument(svg, { version: 'trace' }).document;

  const contours = new Map<number, Contour[]>();
  const rules = new Map<number, FillRule>();
  for (const s of traced.shapes) {
    if (s.paint.kind !== 'solid') throw new TraceError('Tracing went wrong: VTracer drew a shape that isn’t one flat colour.');
    const { index, drift } = colourIndex(s.paint.color, image.levels);
    if (index >= image.labels.length || drift > TRACE.MAX_COLOUR_DRIFT) {
      throw new TraceError(`Tracing went wrong: VTracer drew a colour no shape has (${colorToHex(s.paint.color)}), so it joined shapes that touch.`);
    }
    const label = image.labels[index]!;
    if (label === 0) continue;
    const path = typedToPath(s.geometry);
    if (rules.has(label) && rules.get(label) !== path.fillRule) throw new TraceError(`Tracing went wrong: shape ${label} came back with two fill rules.`);
    rules.set(label, path.fillRule);
    contours.set(label, [...(contours.get(label) ?? []), ...path.contours]);
  }
  const lost = image.labels.slice(1).filter((l) => !contours.has(l));
  if (lost.length) {
    throw new TraceError(`Tracing lost ${lost.length === 1 ? 'shape' : 'shapes'} ${lost.join(', ')}: ${lost.length === 1 ? 'it is' : 'they are'} too small to trace.`);
  }

  // From label-map pixels to logo coordinates.
  const { bounds } = layer;
  const m: Matrix = [bounds.width / layer.width, 0, 0, bounds.height / layer.height, bounds.x, bounds.y];
  const paints = new Map((layer.paints ?? []).map((p) => [p.labelId, p]));
  const shapes: Shape[] = image.labels.slice(1).map((label) => {
    const geometry = transformGeometry({ kind: 'path', contours: contours.get(label)!, fillRule: rules.get(label)! }, m) as PathGeometry;
    return { id: shapeId(label), order: label, geometry, ...paintFor(geometry, paints.get(label), label), labelId: label };
  });
  const has = new Set(image.labels);
  const { accepted: _accepted, ...rest } = withoutGlows(doc);
  return {
    ...rest,
    layers: [...doc.layers],
    gradients: [],
    shapes,
    regions: doc.regions.map((r) => ({ ...r, shapeIds: r.labelIds.filter((l) => has.has(l) && l !== 0).map(shapeId) })),
  };
}

/** A traced shape's id: `shape-<label>`. */
export const shapeId = (label: number) => `shape-${label}`;

/** The `trace` step: traces the version's shape-label map (traceShapes). It needs VTracer, so each tracer gives its own. */
export function traceStep(tracer: Tracer): StepKind<Record<string, never>> {
  return {
    kind: 'trace',
    run: (input) => traceShapes(input, tracer),
    label: (_params, output) => `Traced ${output.shapes.length} ${output.shapes.length === 1 ? 'shape' : 'shapes'}`,
  };
}

/** Phase 0's colour for label k (`labelColour` in experiments/phase-0/scripts/separate.mjs): hues a golden angle apart, saturation 0.75, lightness 0.55. */
export function phase0LabelColor(k: number): Color {
  const hue = (k * 137.508) % 360;
  const s = 0.75;
  const l = 0.55;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}

const WHITE: Color = { r: 255, g: 255, b: 255 };

/**
 * The umbrella's point baseline (upliftsecurity/logo-rewind#1): the anchor
 * points of VTracer at its defaults on the shape-label image phase 0 set the
 * target against, each label k in phase0LabelColor(k) and the background in
 * the original's background colour, or white for a transparent original.
 * Every outline VTracer draws counts, in whatever colour it paints the
 * shape, so the background-coloured shapes it stacks over another to make
 * its openings count too. Only an outline whose every segment lies on the
 * image's edge is left out, since it draws the image's edge and nothing of
 * the logo. VTracer paints a canvas over the whole image first, in the
 * background's colour or a shape's; where it is a shape's, it then paints the
 * backdrop over it, with the image's edge outside and the logo's outline
 * inside.
 */
export function baselinePoints(layer: LabelLayer, background: Color | null, tracer: Tracer): number {
  const bg = background ?? WHITE;
  const colours = new Map<number, Color>([[0, bg]]);
  const rgba = new Uint8Array(layer.width * layer.height * 4);
  for (let p = 0; p < layer.data.length; p++) {
    const l = layer.data[p]!;
    let c = colours.get(l);
    if (!c) colours.set(l, (c = phase0LabelColor(l)));
    rgba[p * 4] = c.r;
    rgba[p * 4 + 1] = c.g;
    rgba[p * 4 + 2] = c.b;
    rgba[p * 4 + 3] = 255;
  }
  const traced = svgToDocument(tracer.vectorizeRgba(rgba, layer.width, layer.height, {}), { version: 'baseline' }).document;
  const drawn = traced.shapes.map((s) => (s.geometry.kind === 'path' ? { ...s, geometry: { ...s.geometry, contours: s.geometry.contours.filter((c) => !onImageEdge(c, layer.width, layer.height)) } } : s));
  return countPoints({ ...traced, shapes: drawn }).total;
}

/**
 * Whether every segment of the contour, its closing line included, lies on
 * one edge of a w × h image: its points, and a curve's controls, all on that
 * edge's line. An arc never does.
 */
function onImageEdge(c: Contour, w: number, h: number): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) <= TRACE.BASELINE_EDGE;
  const edges = [(p: Point) => near(p.x, 0), (p: Point) => near(p.x, w), (p: Point) => near(p.y, 0), (p: Point) => near(p.y, h)];
  const onOneEdge = (points: Point[]) => edges.some((on) => points.every(on));
  let at = c.start;
  for (const s of c.segments) {
    if (s.kind === 'arc' || !onOneEdge(s.kind === 'cubic' ? [at, s.c1, s.c2, s.to] : [at, s.to])) return false;
    at = s.to;
  }
  return !c.closed || onOneEdge([at, c.start]);
}
