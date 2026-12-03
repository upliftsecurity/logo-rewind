// Repainting (upliftsecurity/logo-rewind#13): each fitted shape painted with
// the paint it has in the original, fitted again inside its fitted outline,
// where it shows, against the original's pixels: its flat colour, or a
// straight, circular or oval gradient with 2 or 3 stops, each stop a colour
// and an opacity (paint.ts).
//
// Over an opaque background, a shape whose colour runs to the background's
// may be fading out or darkening in its shading, and the original looks the
// same either way. A shape a shading-order warning names is read as shading:
// it stays opaque and its colour darkens. Every other shape fades to
// transparent where the paint samples read it as fading out, so it fades out
// over any background. A shape that others carry on under (stacking, #6)
// stays opaque, so they stay hidden.
//
// Each shape takes the simplest fill that meets the colour target (#1's), or,
// when none does, the closest; one whose best fill misses the target's 95th
// percentile is complex shading, flagged in the `complex-shading` region.
// Outlines, stacking, layers and other regions stay as they are.
import { TARGETS } from '../measure/overlay.ts';
import { ownGradientFromLogoSpace } from '../model/gradient.ts';
import type { StepKind } from '../model/step.ts';
import type { ImageLayer, LabelLayer, LogoDocument, Paint, PaintKind, Region, Shape } from '../model/types.ts';
import { SOURCE_LAYER_ID } from '../image/prepare.ts';
import { glowsOver, separationFrame } from '../separate/correct.ts';
import { PAINT, fitPaint, type FitResult, type PaintGlow, type PaintMatte } from '../separate/paint.ts';
import { SEPARATION_LAYERS } from '../separate/separate.ts';
import { coverShapes } from './cover.ts';

export const REPAINT = {
  /** The region flag, and the region's id, for shapes repainting reads as complex shading. */
  COMPLEX: 'complex-shading',
  /** The colour target a fill must meet (#1's): mean and 95th percentile CIEDE2000. */
  MEAN: TARGETS.COLOR_MEAN,
  P95: TARGETS.COLOR_P95,
  /** A shape showing on fewer pixels than this keeps its paint: too few to fit a gradient to (fitPaint's own floor). */
  MIN_SHOWING: 50,
};

/** Repainting that can't be done; its message is shown to the user as it is. */
export class RepaintError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RepaintError';
  }
}

/**
 * How a shape's paint was read. 'shading': a shading-order warning names it,
 * so it is opaque and its colour darkens. 'covering': other shapes carry on
 * under it, so it is opaque to hide them. 'fading': its opacity is fitted, and
 * it fades out where the original does.
 */
export type PaintReading = 'shading' | 'covering' | 'fading';

/** What repainting found for one shape. */
export interface ShapeRepaint {
  shapeId: string;
  labelId: number;
  reading: PaintReading;
  kind: PaintKind;
  /** The fill kept: 'flat', or the gradient's form and stop count, such as 'oval3'. */
  fill: string;
  /** CIEDE2000 between the fill and the original where the shape shows, 2 px in from its edges: mean and 95th percentile. */
  mean: number;
  p95: number;
  /** Every fill tried, with its two numbers. */
  candidates: FitResult['candidates'];
}

/** A repainted document, with what repainting found for each shape it repainted. */
export interface Repainted {
  doc: LogoDocument;
  shapes: ShapeRepaint[];
}

/** How many colours a fill has beyond the first: 0 for a solid colour, 1 or 2 for a gradient. */
function complexity(c: FitResult['candidates'][number]): number {
  return c.fit.kind === 'solid' ? 0 : c.fit.stops.length - 1;
}

/**
 * The fill a shape keeps, from fitPaint's candidates, the flat colour first.
 * The flat colour when it meets the colour target and no gradient lowers the
 * mean from it by PAINT.FADE_MEAN_GAIN or more: the test separation calls a
 * shape a fade by (#4), so a fade a person can see is kept even where the
 * flat colour would meet the target. Otherwise the simplest gradient that
 * meets the target, the lowest 95th percentile among those as simple; and
 * when none does, the closest fill, by 95th percentile, then mean. Complex
 * shading when even that misses the target's 95th percentile.
 */
export function chooseFill(candidates: FitResult['candidates']): { kind: PaintKind; kept: FitResult['candidates'][number] } {
  type Candidate = FitResult['candidates'][number];
  const byP95 = (a: Candidate, b: Candidate) => a.p95 - b.p95 || a.mean - b.mean;
  const meets = (c: Candidate) => c.mean <= REPAINT.MEAN && c.p95 <= REPAINT.P95;
  const flat = candidates[0]!;
  const gradients = candidates.slice(1);
  const gain = flat.mean - Math.min(...gradients.map((c) => c.mean));
  let kept: Candidate;
  if (meets(flat) && !(gain >= PAINT.FADE_MEAN_GAIN)) kept = flat;
  else kept = gradients.filter(meets).sort((a, b) => complexity(a) - complexity(b) || byP95(a, b))[0] ?? candidates.slice().sort((a, b) => byP95(a, b) || complexity(a) - complexity(b))[0]!;
  const kind: PaintKind = kept.p95 > REPAINT.P95 ? 'complex' : kept.fit.kind === 'solid' ? 'solid' : 'fade';
  return { kind, kept };
}

/** The layers repainting works from; a version without them can't be repainted. */
function separation(doc: LogoDocument): { labels: LabelLayer; samples: ImageLayer; source: ImageLayer } {
  const find = (id: string, kind: string) => doc.layers.find((l) => l.id === id && l.kind === kind);
  const labels = find(SEPARATION_LAYERS.labels, 'labels') as LabelLayer | undefined;
  const samples = find(SEPARATION_LAYERS.paintSamples, 'image') as ImageLayer | undefined;
  const source = find(SOURCE_LAYER_ID, 'image') as ImageLayer | undefined;
  if (!labels || !samples || !source || !labels.paints) throw new RepaintError('Separate the logo into shapes before repainting them.');
  if (!doc.shapes.some((s) => s.labelId !== undefined)) throw new RepaintError('Trace the logo and fit its shapes before repainting them.');
  const { width: w, height: h } = labels;
  const b = labels.bounds;
  if (samples.image.width !== w || samples.image.height !== h || w !== doc.width || h !== doc.height || b.x !== 0 || b.y !== 0 || b.width !== w || b.height !== h) {
    throw new RepaintError('This version’s shapes don’t line up with its logo, so they can’t be repainted.');
  }
  return { labels, samples, source };
}

/** Repaints a document's shapes (see the top of this file), with what it found for each. */
export function repaintAndReport(doc: LogoDocument): Repainted {
  const s = separation(doc);
  const { width: w, height: h } = s.labels;
  const n = w * h;
  const { frame, background } = separationFrame(doc, s);
  const alpha = new Float32Array(n);
  for (let i = 0; i < n; i++) alpha[i] = s.samples.image.data[i * 4 + 3]! / 255;
  const opaque = new Float32Array(n).fill(1);

  // Where each shape shows: its own label's pixels with it on top. A shape
  // covering pixels of shapes painted below it hides what carries on there.
  const { top, under } = coverShapes(doc, w, h);
  const shows = new Int32Array(n);
  const covering = new Set<number>();
  const showing = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const k = top[i]!;
    if (k < 0) continue;
    if (under[i]) covering.add(k);
    const l = doc.shapes[k]!.labelId;
    if (l === undefined || l !== s.labels.data[i]) continue;
    shows[i] = l;
    showing.set(l, (showing.get(l) ?? 0) + 1);
  }

  // Shading darkens to the background's colour only over an opaque one: in
  // an image with transparency, the image's own alpha is how see-through
  // every shape is.
  const shading = new Set<number>();
  if (doc.background) for (const wn of s.labels.warnings ?? []) if (wn.kind === 'shading-order') for (const l of wn.labelIds) shading.add(l);
  const glowOf = new Map<number, PaintGlow>();
  for (const g of glowsOver(doc, w, h, (l) => [l])) for (const l of g.labelIds) glowOf.set(l, { opacity: g.opacity, color: g.color });

  const report: ShapeRepaint[] = [];
  const complex: Shape[] = [];
  const shapes = doc.shapes.map((shape, k): Shape => {
    const l = shape.labelId;
    if (l === undefined || (showing.get(l) ?? 0) < REPAINT.MIN_SHOWING) return shape;
    const reading: PaintReading = shading.has(l) ? 'shading' : covering.has(k) ? 'covering' : 'fading';
    const glow = glowOf.get(l);
    const matte: PaintMatte = { alpha: reading === 'fading' ? alpha : opaque, background, ...(glow ? { glow } : {}) };
    const f = fitPaint(frame, shows, l, shape.flat.color, matte, { opacity: reading === 'fading' });
    const { kind, kept } = chooseFill(f.candidates);
    report.push({ shapeId: shape.id, labelId: l, reading, kind, fill: kept.name, mean: kept.mean, p95: kept.p95, candidates: f.candidates });
    const paint: Paint = kept.fit.kind === 'solid' ? { kind: 'solid', color: { ...kept.fit.color }, opacity: kept.fit.opacity } : { kind: 'gradient', gradient: ownGradientFromLogoSpace(shape.geometry, kept.fit) };
    const repainted = { ...shape, paint };
    if (kind === 'complex') complex.push(repainted);
    return repainted;
  });

  const regions: Region[] = doc.regions.filter((r) => !r.flags.includes(REPAINT.COMPLEX));
  if (complex.length) {
    regions.push({ id: REPAINT.COMPLEX, flags: [REPAINT.COMPLEX], shapeIds: complex.map((c) => c.id), labelIds: complex.map((c) => c.labelId!) });
  }
  return { doc: { ...doc, layers: [...doc.layers], shapes, regions }, shapes: report };
}

/** Repaints a document's shapes (repaintAndReport). */
export function repaintShapes(doc: LogoDocument): LogoDocument {
  return repaintAndReport(doc).doc;
}

/** The `repaint` step: repaints the version's shapes (repaintShapes). */
export const repaintStep: StepKind<Record<string, never>> = {
  kind: 'repaint',
  run: (input) => repaintShapes(input),
  label: (_params, output) => {
    const n = output.shapes.filter((s) => s.labelId !== undefined).length;
    return `Repainted ${n} ${n === 1 ? 'shape' : 'shapes'}`;
  },
};
