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
// over any background; where separation marks its outline a fade into the
// background, its gradients' opacity is fitted toward none there and ends at
// a few percent, so it leaves no hard edge where the original fades away.
// Such a shape, with no glow drawn over it, may also take a gradient with a
// flat middle, as a glow's pale middle is: as see-through as the paint
// samples read it, its colours fitted so that it matches the original over
// the background (paint.ts). A shape kept flat has one opacity out to its
// outline. A shape that others
// carry on under (stacking, #6) stays opaque, so they stay hidden.
//
// Each shape takes the simplest fill that meets the colour target (#1's), or,
// when none does, the closest; one whose best fill misses the target's 95th
// percentile is complex shading, flagged in the `complex-shading` region. A
// shape painted solid keeps the gradient it would take otherwise, to be
// switched to by hand (by-hand.ts).
//
// Each glow separation found is drawn once over its shapes' visible parts,
// directly above the topmost of them, filled with radial gradients in its
// colour (glow.ts): one, and one more while its shapes, each fitted under
// it, can't meet the colour target. Outlines, stacking, layers and other
// regions stay as they are, and the accepted suggestions but mirrored paints,
// which no longer hold the paint fitted afresh (suggest/paint.ts).
import { TARGETS } from '../measure/overlay.ts';
import { ownGradientFromLogoSpace } from '../model/gradient.ts';
import type { StepKind } from '../model/step.ts';
import type { EdgesLayer, Glow, ImageLayer, LabelLayer, LogoDocument, PaintKind, RadialGradient, Region, Shape, SharedGradient } from '../model/types.ts';
import { ownGradientElementId } from '../model/validate.ts';
import { groupOutlines } from '../fit/fit.ts';
import { originalEdges } from '../fit/original.ts';
import { SOURCE_LAYER_ID } from '../image/prepare.ts';
import { glowsOver, separationFrame } from '../separate/correct.ts';
import { OUTLINE } from '../separate/matte.ts';
import { PAINT, fitPaint, type FitResult, type PaintFit, type PaintGlow, type PaintMatte } from '../separate/paint.ts';
import { SEPARATION_LAYERS } from '../separate/separate.ts';
import { solveInput } from '../suggest/accept.ts';
import { droppingPaints } from '../suggest/paint.ts';
import { coverShapes } from './cover.ts';
import { GLOW_PAINT, fitGlow, overWhite, type FittedGlow, type GlowInput } from './glow.ts';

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
  /**
   * For a shape that fades out under a glow: the same two numbers for the
   * fill kept and the glow, over white, against the original lifted off its
   * background (overWhite).
   */
  overWhite?: { mean: number; p95: number };
}

/** What repainting drew for one glow. */
export interface GlowRepaint {
  glowId: string;
  /** The labels of the shapes it lies over. */
  labelIds: number[];
  /** Its gradients, in logo coordinates. */
  gradients: RadialGradient[];
}

/** A repainted document, with what repainting found for each shape it repainted, and each glow it drew. */
export interface Repainted {
  doc: LogoDocument;
  shapes: ShapeRepaint[];
  glows: GlowRepaint[];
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
  const flat = candidates[0]!;
  const gradients = candidates.slice(1);
  const gain = flat.mean - Math.min(...gradients.map((c) => c.mean));
  const kept = meets(flat) && !(gain >= PAINT.FADE_MEAN_GAIN) ? flat : (simplestMeeting(gradients) ?? closest(candidates));
  const kind: PaintKind = kept.p95 > REPAINT.P95 ? 'complex' : kept.fit.kind === 'solid' ? 'solid' : 'fade';
  return { kind, kept };
}

/**
 * The gradient a shape keeps, from fitPaint's candidates, to be switched to
 * by hand while it is painted solid: the one chooseFill keeps when the flat
 * colour is left out. Undefined when there is none.
 */
export function chooseGradient(candidates: FitResult['candidates']): FitResult['candidates'][number] | undefined {
  const gradients = candidates.filter((c) => c.fit.kind !== 'solid');
  return gradients.length ? (simplestMeeting(gradients) ?? closest(gradients)) : undefined;
}

type Candidate = FitResult['candidates'][number];
const byP95 = (a: Candidate, b: Candidate) => a.p95 - b.p95 || a.mean - b.mean;
const meets = (c: Candidate) => c.mean <= REPAINT.MEAN && c.p95 <= REPAINT.P95;
/** The simplest of the fills that meet the colour target, the lowest 95th percentile among those as simple. */
const simplestMeeting = (cs: Candidate[]) => cs.filter(meets).sort((a, b) => complexity(a) - complexity(b) || byP95(a, b))[0];
/** The closest fill, by 95th percentile, then mean, then simplicity. */
const closest = (cs: Candidate[]) => cs.slice().sort((a, b) => byP95(a, b) || complexity(a) - complexity(b))[0]!;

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

/**
 * Where shapes fade into the background at their outline: the pixels
 * separation's outline marks call a fade, beside the background. Undefined
 * when the version has no outline marks that line up with its labels.
 */
function fadeOutline(doc: LogoDocument, labels: LabelLayer['data'], w: number, h: number): Uint8Array | undefined {
  const edges = doc.layers.find((l): l is EdgesLayer => l.kind === 'edges' && l.id === SEPARATION_LAYERS.edges);
  if (!edges || edges.width !== w || edges.height !== h) return undefined;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (edges.data[i] === OUTLINE.FADE && labels[i] !== 0) {
        out[i] = (x > 0 && labels[i - 1] === 0) || (x + 1 < w && labels[i + 1] === 0) || (y > 0 && labels[i - w] === 0) || (y + 1 < h && labels[i + w] === 0) ? 1 : 0;
      }
    }
  }
  return out;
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
  /** How far two numbers are from the target: the mean or 95th percentile over the target's, whichever is further. */
  const missBy = (d: { mean: number; p95: number }) => Math.max(d.mean / REPAINT.MEAN, d.p95 / REPAINT.P95);
  /** How far a shape is from the target, over white too where it is judged there. */
  const miss = (r: ShapeRepaint) => Math.max(missBy(r), r.overWhite ? missBy(r.overWhite) : 0);
  const meets = (r: ShapeRepaint) => miss(r) <= 1;
  const readingOf = (k: number, l: number): PaintReading => (shading.has(l) ? 'shading' : covering.has(k) ? 'covering' : 'fading');
  const shown = (l: number | undefined): l is number => l !== undefined && (showing.get(l) ?? 0) >= REPAINT.MIN_SHOWING;
  const fadeOut = fadeOutline(doc, s.labels.data, w, h);

  // Each shape's fill, fitted under any glow drawn over it.
  const fillOf = (k: number, glow?: PaintGlow): { report: ShapeRepaint; fit: PaintFit } => {
    const shape = doc.shapes[k]!;
    const l = shape.labelId!;
    const reading = readingOf(k, l);
    const matte: PaintMatte = { alpha: reading === 'fading' ? alpha : opaque, background, ...(glow ? { glow } : {}) };
    const f = fitPaint(frame, shows, l, shape.flat.color, matte, { opacity: reading === 'fading', ...(fadeOut ? { fadeOut } : {}) });
    const { kind, kept } = chooseFill(f.candidates);
    return { report: { shapeId: shape.id, labelId: l, reading, kind, fill: kept.name, mean: kept.mean, p95: kept.p95, candidates: f.candidates }, fit: kept.fit };
  };

  // Each glow, fitted with the shapes it lies over.
  const fills = new Map<number, { report: ShapeRepaint; fit: PaintFit }>();
  const glowReport: GlowRepaint[] = [];
  const kept: { id: string; labelIds: number[]; shapeIds: string[]; gradients: RadialGradient[] }[] = [];
  const paintOf = new Map((s.labels.paints ?? []).map((p) => [p.labelId, p]));
  for (const g of glowsOver(doc, w, h, (l) => [l])) {
    const under = doc.shapes.map((shape, k) => ({ shape, k })).filter(({ shape }) => shape.labelId !== undefined && g.labelIds.includes(shape.labelId));
    const fitted = under.filter(({ shape }) => shown(shape.labelId) && paintOf.has(shape.labelId!));
    if (!fitted.length) continue;
    const input: GlowInput = {
      samples: s.samples.image,
      background,
      shows,
      color: g.color,
      layer: g.opacity,
      shapes: fitted.map(({ shape, k }) => ({ label: shape.labelId!, fit: paintOf.get(shape.labelId!)!.fit, fading: readingOf(k, shape.labelId!) === 'fading' })),
    };
    // A glow tried: its shapes fitted under it, how many miss the target, and how far the furthest does.
    const tried = (glow: FittedGlow) => {
      const out = fitted.map(({ k }) => {
        const f = fillOf(k, { opacity: glow.opacity, color: g.color, drawnOver: true });
        if (f.report.reading === 'fading') f.report.overWhite = overWhite({ samples: s.samples.image, shows, color: g.color }, f.report.labelId, f.fit, glow.opacity);
        return f;
      });
      return { glow, out, missing: out.filter(({ report: r }) => !meets(r)).length, worst: Math.max(...out.map(({ report: r }) => miss(r))) };
    };
    // One gradient, and one more while those can't meet the target, up to
    // GLOW_PAINT.MAX_GRADIENTS, each glow searched from the last. The glow
    // whose shapes come closest is kept: fewest missing, then the nearest.
    let last = tried(fitGlow(input, 1));
    let best = last;
    for (let count = 2; best.missing && count <= GLOW_PAINT.MAX_GRADIENTS; count++) {
      last = tried(fitGlow(input, count, last.glow));
      if (last.missing < best.missing || (last.missing === best.missing && last.worst < best.worst)) best = last;
    }
    for (const r of best.out) fills.set(r.report.labelId, r);
    kept.push({ id: g.regionId ?? 'glow', labelIds: under.map(({ shape }) => shape.labelId!), shapeIds: under.map(({ shape }) => shape.id), gradients: best.glow.gradients });
    glowReport.push({ glowId: '', labelIds: under.map(({ shape }) => shape.labelId!), gradients: best.glow.gradients });
  }

  const report: ShapeRepaint[] = [];
  const complex: Shape[] = [];
  const shapes = doc.shapes.map((shape, k): Shape => {
    const l = shape.labelId;
    if (!shown(l)) return shape;
    const { report: r, fit } = fills.get(l) ?? fillOf(k);
    report.push(r);
    // A shape painted solid keeps its gradient, to be switched to by hand.
    const { fitted: _fitted, ...base } = shape;
    let repainted: Shape;
    if (fit.kind === 'solid') {
      const gradient = chooseGradient(r.candidates)?.fit;
      repainted = { ...base, paint: { kind: 'solid', color: { ...fit.color }, opacity: fit.opacity } };
      if (gradient && gradient.kind !== 'solid') repainted.fitted = ownGradientFromLogoSpace(shape.geometry, gradient);
    } else {
      repainted = { ...base, paint: { kind: 'gradient', gradient: ownGradientFromLogoSpace(shape.geometry, fit) } };
    }
    if (r.kind === 'complex') complex.push(repainted);
    return repainted;
  });

  const regions: Region[] = doc.regions.filter((r) => !r.flags.includes(REPAINT.COMPLEX));
  if (complex.length) {
    regions.push({ id: REPAINT.COMPLEX, flags: [REPAINT.COMPLEX], shapeIds: complex.map((c) => c.id), labelIds: complex.map((c) => c.labelId!) });
  }

  // The glows, in place of any the version had, and their gradients in place
  // of those only the old glows used.
  const { glows: before, ...rest } = doc;
  const oldGradients = new Set((before ?? []).flatMap((g) => g.gradientIds));
  for (const sh of shapes) if (sh.paint.kind === 'shared') oldGradients.delete(sh.paint.gradientId);
  const gradients: SharedGradient[] = doc.gradients.filter((g) => !oldGradients.has(g.id));
  const used = new Set<string>([...gradients.map((g) => g.id), ...shapes.flatMap((sh) => [sh.id, ownGradientElementId(sh.id)])]);
  const free = (base: string) => {
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };
  // Each glow's outline is its shapes' visible parts as the version draws them: solved with any suggestions accepted.
  const outlines = kept.length ? groupOutlines(s.labels, doc.layers.find((l): l is EdgesLayer => l.kind === 'edges' && l.id === SEPARATION_LAYERS.edges), kept.map((g) => g.labelIds), solveInput(doc), originalEdges(doc)) : [];
  const glows: Glow[] = [];
  kept.forEach((g, i) => {
    const geometry = outlines[i];
    if (!geometry) return;
    const id = free(g.id);
    const gradientIds = g.gradients.map((gradient) => {
      const gid = free(`${id}-paint`);
      gradients.push({ id: gid, gradient });
      return gid;
    });
    glows.push({ id, shapeIds: g.shapeIds, geometry, gradientIds });
    glowReport[i]!.glowId = id;
  });
  const out = droppingPaints({ ...rest, layers: [...doc.layers], gradients, shapes, regions, ...(glows.length ? { glows } : {}) }, () => true);
  return { doc: out, shapes: report, glows: glowReport.filter((g) => g.glowId) };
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
