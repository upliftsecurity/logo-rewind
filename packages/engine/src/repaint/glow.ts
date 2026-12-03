// Repainting a glow (#13): one colour laid over several shapes, drawn once
// over their visible parts and filled with radial gradients in its colour,
// circular or oval, each fading to transparent, laid one over another.
//
// The gradients are fitted to the colour the glow's layer shows over its
// shapes, not to the layer's opacity alone: over each shape in its fill from
// separation (found under the layer), the colour with the gradients over it
// against the colour with the layer over it, weighed as CIEDE2000 weighs a
// difference near that colour, its tail most (the colour target judges a
// shape's 95th percentile as well as its mean), each shape counting alike.
// A little glow on a dark shape shows far more than on a light one, as on
// the lotus keel, whose colour hangs on the glow's peak. A shape that fades
// out is weighed over white too: the gradients don't fade where it does, so
// they must lie faint over its faint parts, as the layer does. Each shape is
// then fitted again under the gradients kept (repaint.ts).
import type { Color, Gradient, RadialGradient, RgbaImage, SolidPaint } from '../model/types.ts';
import { invert } from '../model/matrix.ts';
import { deltaE2000, rgbToLab } from '../measure/color-math.ts';
import { PAINT, fittedOpacity, gradientRgbaAt, interiorOf, nelderMead } from '../separate/paint.ts';

export const GLOW_PAINT = {
  /** A glow is filled with at most this many gradients: more would be the many-gradient effects #1 leaves for later. */
  MAX_GRADIENTS: 3,
  /** Each shape is sampled on every STRIDE-th pixel each way, or sparser, so it has at most about MAX_SAMPLES samples. */
  STRIDE: 3,
  MAX_SAMPLES: 800,
  /** Nelder–Mead steps per search, and searches, each from where the last stopped. */
  ITERATIONS: 400,
  SEARCHES: 2,
  /** A gradient's radii stay within these (px). */
  MIN_RADIUS: 4,
  MAX_RADIUS: 8192,
  /** Its middle stop lies within these offsets. */
  MIN_MIDDLE: 0.05,
  MAX_MIDDLE: 0.95,
};

/** One shape a glow lies over, as the glow's search needs it. */
export interface GlowShape {
  label: number;
  /** Its fill from separation, found under the glow's layer, in logo coordinates. */
  fit: SolidPaint | Gradient;
  /** Whether it fades out: it is drawn at the paint samples' opacity, and judged over white as well as its background. */
  fading: boolean;
}

/** What a glow is fitted to. */
export interface GlowInput {
  /** The paint samples on the frame: each shape's colours with the background taken out, alpha how see-through it is. */
  samples: RgbaImage;
  background: Color;
  /** For each frame pixel, the label of the shape that shows there, 0 where none does. */
  shows: Int32Array;
  /** The glow's colour, and its opacity at each frame pixel from its layer. */
  color: Color;
  layer: Float32Array;
  shapes: GlowShape[];
}

/** A glow as fitted: its gradients, in logo coordinates, and how strongly they lie over each frame pixel. */
export interface FittedGlow {
  gradients: RadialGradient[];
  /** The gradients' opacity at each frame pixel's centre where its shapes show, laid one over another; 0 elsewhere. */
  opacity: Float32Array;
}

/**
 * One gradient's numbers, as searched: its centre, the logs of its radii, the
 * angle of its first axis, the opacities at its centre and its middle stop,
 * and that stop's offset. Its last stop is transparent, at offset 1.
 */
type Oval = [number, number, number, number, number, number, number, number];
const OVAL = 8;
const OVAL_STEPS = [20, 20, 0.3, 0.3, 0.3, 0.1, 0.1, 0.1];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const radius = (lr: number) => clamp(Math.exp(lr), GLOW_PAINT.MIN_RADIUS, GLOW_PAINT.MAX_RADIUS);
const middle = (tm: number) => clamp(tm, GLOW_PAINT.MIN_MIDDLE, GLOW_PAINT.MAX_MIDDLE);

/**
 * Ovals' opacity, laid one over another (1 − the product of what each lets
 * through), as a function of a point: each oval's opacity runs from its
 * centre's, through its middle stop's, to 0 at its edge.
 */
function opacityField(ps: Oval[]): (x: number, y: number) => number {
  const ovals = ps.map(([cx, cy, l1, l2, ang, a0, a1, tm]) => {
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const r1 = radius(l1);
    const r2 = radius(l2);
    return { cx, cy, uc: c / r1, us: s / r1, vc: c / r2, vs: s / r2, A0: clamp(a0, 0, 1), A1: clamp(a1, 0, 1), T: middle(tm) };
  });
  return (x, y) => {
    let clear = 1;
    for (const o of ovals) {
      const dx = x - o.cx;
      const dy = y - o.cy;
      const u = dx * o.uc + dy * o.us;
      const v = -dx * o.vs + dy * o.vc;
      const d = Math.sqrt(u * u + v * v);
      if (d >= 1) continue;
      clear *= 1 - (d <= o.T ? o.A0 + ((o.A1 - o.A0) * d) / o.T : (o.A1 * (1 - d)) / (1 - o.T));
    }
    return 1 - clear;
  };
}

/** The gradient an oval stands for: a radial gradient of radius 1 at the origin, placed by its transform, its opacities kept to PAINT.OPACITY_STEP. */
function ovalGradient(p: Oval, color: Color): RadialGradient {
  const [cx, cy, l1, l2, ang, a0, a1, tm] = p;
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const r1 = radius(l1);
  const r2 = radius(l2);
  const stop = (offset: number, opacity: number) => ({ offset, color: { ...color }, opacity: fittedOpacity(opacity) });
  return {
    kind: 'radial',
    cx: 0,
    cy: 0,
    r: 1,
    stops: [stop(0, a0), stop(middle(tm), a1), stop(1, 0)],
    transform: [r1 * c, r1 * s, -r2 * s, r2 * c, cx, cy],
  };
}

/** An oval's numbers from its gradient (ovalGradient's inverse), to start a search from. */
function gradientOval(g: RadialGradient): Oval {
  const [a, b, c, d, e, f] = g.transform!;
  const [s0, s1] = g.stops;
  return [e, f, Math.log(Math.hypot(a, b)), Math.log(Math.hypot(c, d)), Math.atan2(b, a), s0!.opacity, s1!.opacity, s1!.offset];
}

/** A shape's samples for the glow's search. */
interface Samples {
  n: number;
  /** Each sample's pixel centre. */
  xs: Float64Array;
  ys: Float64Array;
  /**
   * For each background the shape is judged over (its own, then white for a
   * shape that fades out), r, g, b per sample: the shape drawn there in its
   * fill; that with the layer's glow over it, which the gradients are fitted
   * to; and how CIEDE2000 grows with each channel there (3 × 3 per sample).
   */
  drawn: Float64Array[];
  shown: Float64Array[];
  metric: Float64Array[];
}

function shapeSamples(input: GlowInput, shape: GlowShape, w: number, h: number): Samples {
  const own = interiorOf(input.shows, shape.label, w, h);
  const inner = own.m < 50 ? own.mask : own.inner;
  const m = own.m < 50 ? own.mask.reduce((s, v) => s + v, 0) : own.m;
  const stride = Math.max(GLOW_PAINT.STRIDE, Math.ceil(Math.sqrt(m / GLOW_PAINT.MAX_SAMPLES)));
  const idx: number[] = [];
  for (let y = 0; y < h; y += stride) for (let x = 0; x < w; x += stride) if (inner[y * w + x]) idx.push(y * w + x);
  const n = idx.length;
  const fit = shape.fit;
  const inverse = fit.kind !== 'solid' && fit.transform ? invert(fit.transform) : undefined;
  const G = [input.color.r, input.color.g, input.color.b];
  const back = [input.background.r, input.background.g, input.background.b];
  const backs = shape.fading ? [back, [255, 255, 255]] : [back];
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const drawn = backs.map(() => new Float64Array(n * 3));
  const shown = backs.map(() => new Float64Array(n * 3));
  const metric = backs.map(() => new Float64Array(n * 9));
  const d = input.samples.data;
  idx.forEach((i, j) => {
    const x = i % w;
    const y = (i - x) / w;
    xs[j] = x + 0.5;
    ys[j] = y + 0.5;
    const a = shape.fading ? d[i * 4 + 3]! / 255 : 1;
    const p = fit.kind === 'solid' ? [fit.color.r, fit.color.g, fit.color.b] : gradientRgbaAt(fit, x, y, inverse);
    const L = input.layer[i]!;
    backs.forEach((bk, b) => {
      for (let c = 0; c < 3; c++) {
        const under = bk[c]! * (1 - a) + a * p[c]!;
        drawn[b]![j * 3 + c] = under;
        shown[b]![j * 3 + c] = under + L * (G[c]! - under);
      }
      differenceMetric(shown[b]!.subarray(j * 3, j * 3 + 3), metric[b]!, j * 9);
    });
  });
  return { n, xs, ys, drawn, shown, metric };
}

/**
 * How a shape's samples miss the layer's glow with a glow of opacity `og` and
 * colour `G` over its fill instead: over each background, the mean of each sample's
 * squared colour difference, squared (its tail counted most), square-rooted;
 * averaged over the backgrounds.
 */
function shapeError(S: Samples, og: Float64Array, G: [number, number, number]): number {
  let total = 0;
  const r = [0, 0, 0];
  S.shown.forEach((Y, b) => {
    let e = 0;
    const D = S.drawn[b]!;
    const M = S.metric[b]!;
    for (let i = 0; i < S.n; i++) {
      const o = og[i]!;
      for (let c = 0; c < 3; c++) r[c] = D[i * 3 + c]! + o * (G[c]! - D[i * 3 + c]!) - Y[i * 3 + c]!;
      let e2 = 0;
      for (let q = 0; q < 3; q++) {
        const v = M[i * 9 + q * 3]! * r[0]! + M[i * 9 + q * 3 + 1]! * r[1]! + M[i * 9 + q * 3 + 2]! * r[2]!;
        e2 += v * v;
      }
      e += e2 * e2;
    }
    total += Math.sqrt(e / S.n);
  });
  return total / S.shown.length;
}

/**
 * How CIEDE2000 grows with r, g and b near a colour, as 3 rows into `out` at
 * `at`: the Jacobian of L*a*b*, its rows turned to lightness, chroma and hue
 * and each divided by CIEDE2000's weight for it there.
 */
function differenceMetric(c: ArrayLike<number>, out: Float64Array, at: number): void {
  for (let k = 0; k < 3; k++) {
    const up = [c[0]!, c[1]!, c[2]!];
    const down = [c[0]!, c[1]!, c[2]!];
    up[k] = Math.min(255, up[k]! + 1);
    down[k] = Math.max(0, down[k]! - 1);
    const a = rgbToLab(up[0]!, up[1]!, up[2]!);
    const b = rgbToLab(down[0]!, down[1]!, down[2]!);
    const span = up[k]! - down[k]! || 1;
    for (let q = 0; q < 3; q++) out[at + q * 3 + k] = (a[q]! - b[q]!) / span;
  }
  const [L, A, B] = rgbToLab(c[0]!, c[1]!, c[2]!);
  const C = Math.hypot(A, B);
  const [ua, ub] = C > 1e-6 ? [A / C, B / C] : [1, 0];
  const SL = 1 + (0.015 * (L - 50) ** 2) / Math.sqrt(20 + (L - 50) ** 2);
  const SC = 1 + 0.045 * C;
  const SH = 1 + 0.015 * C;
  for (let k = 0; k < 3; k++) {
    const dL = out[at + k]!;
    const da = out[at + 3 + k]!;
    const db = out[at + 6 + k]!;
    out[at + k] = dL / SL;
    out[at + 3 + k] = (ua * da + ub * db) / SC;
    out[at + 6 + k] = (-ub * da + ua * db) / SH;
  }
}

/** Nelder–Mead run SEARCHES times, each from where the last stopped. */
function search(f: (x: number[]) => number, x0: number[], steps: number[]): number[] {
  let x = x0;
  for (let k = 0; k < GLOW_PAINT.SEARCHES; k++) x = nelderMead(f, x, steps, GLOW_PAINT.ITERATIONS);
  return x;
}

/**
 * Fits a glow with `count` gradients. Without `start`, one gradient, first
 * fitted to the glow's layer over its shapes, then to the original's colours.
 * With `start`, its gradients are searched again; when `count` adds one, the
 * new gradient starts where the layer lies furthest above the start's, and is
 * searched alone before all of them are.
 */
export function fitGlow(input: GlowInput, count: number, start?: FittedGlow): FittedGlow {
  const { width: w, height: h } = input.samples;
  const G: [number, number, number] = [input.color.r, input.color.g, input.color.b];
  const shapes = input.shapes.map((s) => shapeSamples(input, s, w, h));
  const split = (x: number[]): Oval[] => Array.from({ length: x.length / OVAL }, (_, k) => x.slice(k * OVAL, k * OVAL + OVAL) as Oval);

  // The layer's opacity over the shapes, for the start.
  const lx: number[] = [];
  const ly: number[] = [];
  const lo: number[] = [];
  let mx = 0;
  let my = 0;
  let mw = 0;
  for (const S of shapes) {
    for (let i = 0; i < S.n; i++) {
      const o = input.layer[Math.floor(S.ys[i]!) * w + Math.floor(S.xs[i]!)]!;
      lx.push(S.xs[i]!);
      ly.push(S.ys[i]!);
      lo.push(o);
      mx += S.xs[i]! * o;
      my += S.ys[i]! * o;
      mw += o;
    }
  }
  const size = Math.log(Math.max(w, h) / 4);
  let x0: number[];
  let held: number[] = [];
  if (!start) {
    const layerError = (x: number[]) => {
      const at = opacityField(split(x));
      let e = 0;
      for (let i = 0; i < lx.length; i++) e += (at(lx[i]!, ly[i]!) - lo[i]!) ** 2;
      return e;
    };
    x0 = search(layerError, [mx / (mw || 1), my / (mw || 1), size, size, 0, 0.7, 0.3, 0.4], OVAL_STEPS);
  } else {
    x0 = start.gradients.flatMap(gradientOval);
    if (count > start.gradients.length) {
      held = x0;
      const at = opacityField(split(x0));
      let worst = 0;
      let peak = { x: mx / (mw || 1), y: my / (mw || 1) };
      for (let i = 0; i < lx.length; i++) {
        const d = lo[i]! - at(lx[i]!, ly[i]!);
        if (d > worst) [worst, peak] = [d, { x: lx[i]!, y: ly[i]! }];
      }
      x0 = [...x0, peak.x, peak.y, size - 1, size - 1, 0, Math.max(0.1, worst), Math.max(0.05, worst / 2), 0.5];
    }
  }

  // Then to the colours.
  const ogs = shapes.map((S) => new Float64Array(S.n));
  const colourError = (x: number[]) => {
    const at = opacityField(split(x));
    let e = 0;
    shapes.forEach((S, k) => {
      const og = ogs[k]!;
      for (let i = 0; i < S.n; i++) og[i] = at(S.xs[i]!, S.ys[i]!);
      e += shapeError(S, og, G);
    });
    return e;
  };
  if (held.length) x0 = [...held, ...search((x) => colourError([...held, ...x]), x0.slice(held.length), OVAL_STEPS)];
  const best = search(colourError, x0, Array.from({ length: x0.length / OVAL }, () => OVAL_STEPS).flat());
  const gradients = split(best).map((p) => ovalGradient(p, input.color));
  return { gradients, opacity: glowOpacityField(gradients, input.shows, new Set(input.shapes.map((s) => s.label)), w, h) };
}

/** Gradients' opacity at the centre of each frame pixel where one of `labels` shows, laid one over another; 0 elsewhere. */
export function glowOpacityField(gradients: Gradient[], shows: Int32Array, labels: ReadonlySet<number>, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  const inverses = gradients.map((g) => (g.transform ? invert(g.transform) : undefined));
  for (let i = 0; i < w * h; i++) {
    if (!labels.has(shows[i]!)) continue;
    const x = (i % w) + 0.5;
    const y = Math.floor(i / w) + 0.5;
    let clear = 1;
    gradients.forEach((g, k) => (clear *= 1 - gradientRgbaAt(g, x, y, inverses[k])[3]));
    out[i] = 1 - clear;
  }
  return out;
}

/**
 * CIEDE2000 between a shape that fades out, in its fill with a glow of
 * opacity `glow` over it, and the original lifted off its background, both
 * over white: mean and 95th percentile, 2 px in from where the shape shows,
 * on every PAINT.SCORE_STRIDE-th pixel. A glow over the shape doesn't fade
 * where the shape does, so over white it can show where the original
 * doesn't.
 */
export function overWhite(input: Pick<GlowInput, 'samples' | 'shows' | 'color'>, label: number, fit: SolidPaint | Gradient, glow: Float32Array): { mean: number; p95: number } {
  const { width: w, height: h, data: d } = input.samples;
  const own = interiorOf(input.shows, label, w, h);
  const inner = own.m < 50 ? own.mask : own.inner;
  const inverse = fit.kind !== 'solid' && fit.transform ? invert(fit.transform) : undefined;
  const G = [input.color.r, input.color.g, input.color.b];
  const ds: number[] = [];
  for (let y = 0; y < h; y += PAINT.SCORE_STRIDE) {
    for (let x = 0; x < w; x += PAINT.SCORE_STRIDE) {
      const i = y * w + x;
      if (!inner[i]) continue;
      const p = fit.kind === 'solid' ? [fit.color.r, fit.color.g, fit.color.b, fit.opacity] : gradientRgbaAt(fit, x, y, inverse);
      const a = p[3]!;
      const o = glow[i]!;
      const α = d[i * 4 + 3]! / 255;
      const drawn = [0, 1, 2].map((c) => {
        const under = 255 * (1 - a) + a * p[c]!;
        return Math.round(under + o * (G[c]! - under));
      });
      const lifted = [0, 1, 2].map((c) => Math.round(255 * (1 - α) + α * d[i * 4 + c]!));
      ds.push(deltaE2000(...rgbToLab(drawn[0]!, drawn[1]!, drawn[2]!), ...rgbToLab(lifted[0]!, lifted[1]!, lifted[2]!)));
    }
  }
  ds.sort((a, b) => a - b);
  return { mean: ds.reduce((s, v) => s + v, 0) / (ds.length || 1), p95: ds[Math.min(ds.length - 1, Math.floor(0.95 * ds.length))] ?? 0 };
}
