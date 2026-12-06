// Fitting each shape's paint: its flat colour, or a straight (linear),
// circular or oval (radial with a transform) gradient with 2 or 3 stops, the
// gradients SVG draws. Fits are least squares in gamma-encoded sRGB, the space SVG
// gradients interpolate in, and are judged by CIEDE2000 against the original
// inside the shape, 2 px in from its edge. Phase 0's fit
// (experiments/phase-0/lib/paint.mjs) plus ovals, and 3-colour fits that
// search their own geometry.
import type { Color, Gradient, GradientStop, Matrix, PaintKind, SolidPaint } from '../model/types.ts';
import { applyToPoint, invert } from '../model/matrix.ts';
import { deltaE2000, rgbToLab } from '../measure/color-math.ts';
import { erode } from '../measure/raster-ops.ts';

export const PAINT = {
  /** Px left out along each shape's edge. */
  INTERIOR_ERODE: 2,
  /** Geometry is searched on every 4th pixel each way, and fits are scored on every 2nd. */
  SEARCH_STRIDE: 4,
  SCORE_STRIDE: 2,
  /** ... or sparser, so a large shape has at most about this many search and score samples. */
  MAX_SEARCH: 20_000,
  MAX_SCORE: 80_000,
  /** Straight gradients: the direction is searched in steps of this many degrees, then refined. */
  ANGLE_STEP: 3,
  /** Circular gradients: centre candidates per axis, coarse then fine. */
  RADIAL_GRID: 11,
  /** An oval is at most this many times longer than wide. */
  OVAL_ASPECT: 5,
  /** Complex shading: even the best gradient's 95th percentile is over this. */
  COMPLEX_P95: 10,
  /** A fade: some gradient lowers the mean from the flat colour's by at least this. */
  FADE_MEAN_GAIN: 1,
  /** Gradients are fitted to pixels at least this opaque; fainter ones are only judged. */
  FIT_MIN_OPACITY: 0.5,
  /** Fitted opacities are kept to multiples of this, so a shape opaque to within half of it is drawn opaque. */
  OPACITY_STEP: 0.01,
  /**
   * Where a shape fades out at its outline (FitOptions.fadeOut), how much the
   * outline's pixels weigh in its opacity fit, all together, against its own
   * opacities. Measured on three made-up logos, each with a glow or band
   * fading into a white background, at 0.25, 0.5, 1 and 2: the step left at
   * the outline was 3.9–6.4, 2.6–3.9, 1.3–2.1 and 0.6–1.4 CIE76 from the
   * background. 1 is the least that keeps it under 2.3, about the least
   * difference a person sees, and each shape's colour still met #1's target
   * (worst mean 3.6, 95% 6.6, against 4.1 and 7.8 at 2).
   */
  FADE_OUT_WEIGHT: 1,
};

/**
 * How see-through a shape is: each pixel's opacity (0..1) over the
 * background colour. A fit is drawn at that opacity before it is judged, and
 * fitted to the colour the pixel has with the background taken out.
 */
export interface PaintMatte {
  alpha: Float32Array;
  background: Color;
  /**
   * A glow over the shape: its opacity at each pixel and its colour. A fit is
   * made to the colour under the glow, and judged with the glow laid back on
   * top.
   */
  glow?: PaintGlow;
}

export interface PaintGlow {
  opacity: Float32Array;
  color: Color;
  /**
   * Whether the glow is drawn over the shape as the shape is drawn, at its
   * own opacity, as a glow element over the shapes draws it (repainting,
   * #13). Otherwise it is laid over the shape's own paint, under the shape's
   * opacity, as separation finds it in the glow's layer.
   */
  drawnOver?: boolean;
}

/** The paint kept for a shape: its flat colour when it is solid, otherwise the best gradient, in logo coordinates. */
export type PaintFit = SolidPaint | Gradient;

export interface FitOptions {
  /**
   * Fit each stop's opacity as well as its colour (repainting, #13): the
   * opacity to the matte's, so the paint fades out where the shape does, over
   * any background, and the colour to the shape's own. Each fit is then judged
   * drawn at its own opacity. Without this every fit is opaque, and is judged
   * drawn at the matte's opacity.
   */
  opacity?: boolean;
  /**
   * With `opacity`: the pixels where shapes fade into the background at their
   * outline. Where the shape's own do, each gradient runs out to them and its
   * opacity is fitted toward none there; it ends at a few percent, not
   * exactly none. The flat fill keeps its one opacity.
   */
  fadeOut?: Uint8Array;
}

export interface FitResult {
  kind: PaintKind;
  fit: PaintFit;
  /** CIEDE2000 between the kept fit and the original: mean and 95th percentile. */
  mean: number;
  p95: number;
  /** Every candidate with its two numbers, for reports. */
  candidates: { name: string; fit: PaintFit; mean: number; p95: number }[];
}

interface Pixels {
  /** x, y per pixel. */
  px: Float64Array;
  n: number;
}

interface Samples extends Pixels {
  /** r, g, b per pixel. */
  cs: Float64Array;
  /** L, a, b per pixel, as the original shows it. */
  labs: Float64Array;
  /** Opacity per pixel and the background it is drawn over, when the shape has a matte. */
  alpha: Float64Array | null;
  background: [number, number, number];
  /** The glow's opacity per pixel and its colour, when a glow lies over the shape. */
  glow: Float64Array | null;
  glowColor: [number, number, number];
  /** Whether the glow is drawn over the shape as drawn (PaintGlow.drawnOver). */
  glowOver: boolean;
  /**
   * Least-squares weight per pixel, when a glow lies over the shape: (1 − its
   * opacity)², as taking a glow out multiplies a pixel's error by 1 / (1 − opacity).
   * When opacity is fitted too, also the pixel's opacity squared, as a colour
   * error shows in proportion to it.
   */
  w: Float64Array | null;
  /** When opacity is fitted: each pixel's opacity (from the matte), the target for the paint's. */
  as: Float64Array | null;
  /** ... and its least-squares weight, (1 − any glow's opacity)². */
  wa: Float64Array | null;
  /**
   * How much an opacity error counts against a colour error: the squared
   * distance between the shape's colour and the background (summed over
   * channels), which an opacity error mixes in.
   */
  d2: number;
  /** Whether fits are drawn at their own opacity (FitOptions.opacity), not the matte's. */
  opacity: boolean;
}

/**
 * Every `stride`th pixel of `inner` at least `minAlpha` opaque. `cs` holds
 * each one's colour with the background taken out (the original colour where
 * the pixel is opaque), then any glow (not clamped, and weighted by how much
 * of the shape shows through it), or the glow first when it is drawn over the
 * shape as drawn; `labs` the original's colour. With
 * `opacity`, each pixel's opacity is a target too (see Samples).
 */
function samples(
  img: { width: number; data: Uint8ClampedArray },
  inner: Uint8Array,
  w: number,
  h: number,
  stride: number,
  matte?: PaintMatte,
  minAlpha = 0,
  opacity = false,
  d2 = 0,
): Samples {
  const px: number[] = [];
  const cs: number[] = [];
  const labs: number[] = [];
  const alpha: number[] = [];
  const glow: number[] = [];
  const bg: [number, number, number] = matte ? [matte.background.r, matte.background.g, matte.background.b] : [0, 0, 0];
  const G: [number, number, number] = matte?.glow ? [matte.glow.color.r, matte.glow.color.g, matte.glow.color.b] : [0, 0, 0];
  const glowFirst = !!matte?.glow?.drawnOver;
  const c = [0, 0, 0];
  const withoutGlow = (o: number) => {
    if (o > 0) for (let k = 0; k < 3; k++) c[k] = (c[k]! - o * G[k]!) / (1 - o);
  };
  const withoutBackground = (a: number) => {
    if (a < 1 && a > 0) for (let k = 0; k < 3; k++) c[k] = Math.max(0, Math.min(255, bg[k]! + (c[k]! - bg[k]!) / a));
  };
  for (let y = 0; y < h; y += stride) {
    for (let x = 0; x < w; x += stride) {
      const i = y * w + x;
      if (!inner[i]) continue;
      const a = matte ? matte.alpha[i]! : 1;
      if (a < minAlpha) continue;
      const r = img.data[i * 4]!;
      const g = img.data[i * 4 + 1]!;
      const b = img.data[i * 4 + 2]!;
      px.push(x, y);
      const o = matte?.glow ? matte.glow.opacity[i]! : 0;
      c[0] = r;
      c[1] = g;
      c[2] = b;
      // A glow drawn over the shape as drawn comes off first; one in the shape's own paint, last.
      if (glowFirst) {
        withoutGlow(o);
        withoutBackground(a);
      } else {
        withoutBackground(a);
        withoutGlow(o);
      }
      cs.push(c[0]!, c[1]!, c[2]!);
      const lab = rgbToLab(r, g, b);
      labs.push(lab[0], lab[1], lab[2]);
      alpha.push(a);
      glow.push(o);
    }
  }
  return {
    px: Float64Array.from(px),
    cs: Float64Array.from(cs),
    labs: Float64Array.from(labs),
    alpha: matte ? Float64Array.from(alpha) : null,
    background: bg,
    glow: matte?.glow ? Float64Array.from(glow) : null,
    glowColor: G,
    glowOver: !!matte?.glow?.drawnOver,
    w: opacity ? Float64Array.from(alpha, (a, k) => a * a * (1 - glow[k]!) ** 2) : matte?.glow ? Float64Array.from(glow, (o) => (1 - o) ** 2) : null,
    as: opacity ? Float64Array.from(alpha) : null,
    wa: opacity ? Float64Array.from(glow, (o) => (1 - o) ** 2) : null,
    d2,
    opacity,
    n: px.length / 2,
  };
}

/** The pixels of `fadeOut` that are a shape's own (`mask`), in its box; null when none are. */
function fadePixels(fadeOut: Uint8Array, mask: Uint8Array, w: number, x0: number, y0: number, x1: number, y1: number): Pixels | null {
  const px: number[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      if (fadeOut[i] && mask[i]) px.push(x, y);
    }
  }
  return px.length ? { px: Float64Array.from(px), n: px.length / 2 } : null;
}

/**
 * Samples whose opacity is fitted, with the pixels where the shape fades out
 * at its outline added: each with an opacity of none to match and no colour,
 * and together weighing PAINT.FADE_OUT_WEIGHT times as much as the samples'
 * own opacities.
 */
function withFadeOut(S: Samples, fade: Pixels): Samples {
  const m = fade.n;
  let total = 0;
  for (let i = 0; i < S.n; i++) total += S.wa![i]!;
  const more = (a: Float64Array, per: number, value = 0) => {
    const out = new Float64Array(a.length + m * per).fill(value, a.length);
    out.set(a);
    return out;
  };
  const px = new Float64Array(S.px.length + fade.px.length);
  px.set(S.px);
  px.set(fade.px, S.px.length);
  return {
    ...S,
    px,
    cs: more(S.cs, 3),
    labs: more(S.labs, 3),
    alpha: S.alpha && more(S.alpha, 1),
    glow: S.glow && more(S.glow, 1),
    w: more(S.w!, 1),
    as: more(S.as!, 1),
    wa: more(S.wa!, 1, (PAINT.FADE_OUT_WEIGHT * total) / m),
    n: S.n + m,
  };
}

function solve(Ain: ArrayLike<number>, bin: ArrayLike<number>, k: number): number[] {
  const A = Float64Array.from(Ain);
  const b = Float64Array.from(bin);
  for (let i = 0; i < k; i++) A[i * k + i]! += 1e-9;
  for (let col = 0; col < k; col++) {
    let piv = col;
    for (let r = col + 1; r < k; r++) if (Math.abs(A[r * k + col]!) > Math.abs(A[piv * k + col]!)) piv = r;
    if (piv !== col) {
      for (let c = 0; c < k; c++) [A[col * k + c], A[piv * k + c]] = [A[piv * k + c]!, A[col * k + c]!];
      [b[col], b[piv]] = [b[piv]!, b[col]!];
    }
    const d = A[col * k + col] || 1e-12;
    for (let r = col + 1; r < k; r++) {
      const m = A[r * k + col]! / d;
      for (let c = col; c < k; c++) A[r * k + c]! -= m * A[col * k + c]!;
      b[r]! -= m * b[col]!;
    }
  }
  const x = new Array<number>(k).fill(0);
  for (let r = k - 1; r >= 0; r--) {
    let s = b[r]!;
    for (let c = r + 1; c < k; c++) s -= A[r * k + c]! * x[c]!;
    x[r] = s / (A[r * k + r] || 1e-12);
  }
  return x;
}

/**
 * Colours to fit (r, g, b per pixel), each with a weight when they have one;
 * and, when opacity is fitted too, opacities with their own weights, whose
 * error counts `d2` times.
 */
export type Targets = { cs: Float64Array; w: Float64Array | null; as?: Float64Array | null; wa?: Float64Array | null; d2?: number };

/**
 * Least squares of each colour channel against [1, t] (no `tm`) or the hinge
 * [1, t, max(0, t − tm)]: the coefficients per channel and the summed squared
 * error. With opacities to fit, a fourth channel, the opacity's.
 */
export function fitLine(ts: Float64Array, X: Targets, tm?: number): { coef: number[][]; sse: number } {
  const colour = fitColourLine(ts, X, tm);
  if (!X.as) return colour;
  const k = tm === undefined ? 2 : 3;
  const A = new Float64Array(9);
  const b = new Float64Array(3);
  let aa = 0;
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i]!;
    const f2 = k === 3 ? Math.max(0, t - tm!) : 0;
    const wi = X.wa![i]!;
    const v = X.as[i]!;
    A[0]! += wi;
    A[1]! += wi * t;
    A[2]! += wi * f2;
    A[4]! += wi * t * t;
    A[5]! += wi * t * f2;
    A[8]! += wi * f2 * f2;
    b[0]! += wi * v;
    b[1]! += wi * t * v;
    b[2]! += wi * f2 * v;
    aa += wi * v * v;
  }
  A[3] = A[1]!;
  A[6] = A[2]!;
  A[7] = A[5]!;
  const M = k === 2 ? [A[0]!, A[1]!, A[3]!, A[4]!] : Array.from(A);
  const rhs = Array.from(b.subarray(0, k));
  const x = solve(M, rhs, k);
  let fit = 0;
  for (let j = 0; j < k; j++) fit += x[j]! * rhs[j]!;
  return { coef: [...colour.coef, x], sse: colour.sse + (X.d2 ?? 1) * (aa - fit) };
}

/** fitLine's colour channels. */
function fitColourLine(ts: Float64Array, X: Targets, tm?: number): { coef: number[][]; sse: number } {
  const { cs, w } = X;
  const k = tm === undefined ? 2 : 3;
  const A = new Float64Array(9);
  const B = new Float64Array(9);
  let cc = 0;
  const n = ts.length;
  for (let i = 0; i < n; i++) {
    const t = ts[i]!;
    const f2 = k === 3 ? Math.max(0, t - tm!) : 0;
    const wi = w ? w[i]! : 1;
    A[0]! += wi;
    A[1]! += wi * t;
    A[2]! += wi * f2;
    A[4]! += wi * t * t;
    A[5]! += wi * t * f2;
    A[8]! += wi * f2 * f2;
    for (let c = 0; c < 3; c++) {
      const v = cs[i * 3 + c]!;
      B[c]! += wi * v;
      B[3 + c]! += wi * t * v;
      B[6 + c]! += wi * f2 * v;
      cc += wi * v * v;
    }
  }
  A[3] = A[1]!;
  A[6] = A[2]!;
  A[7] = A[5]!;
  const M = k === 2 ? [A[0]!, A[1]!, A[3]!, A[4]!] : Array.from(A);
  const coef: number[][] = [];
  let fit = 0;
  for (let c = 0; c < 3; c++) {
    const b = k === 2 ? [B[c]!, B[3 + c]!] : [B[c]!, B[3 + c]!, B[6 + c]!];
    const x = solve(M, b, k);
    coef.push(x);
    for (let j = 0; j < k; j++) fit += x[j]! * b[j]!;
  }
  return { coef, sse: cc - fit };
}

/** Hinge positions tried for a 3-colour fit: the 15th to 85th percentiles of t, in steps of 5. */
export const HINGES = Array.from({ length: 15 }, (_, k) => 0.15 + 0.05 * k);

function quantileOf(sorted: Float64Array, q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}

/** Bins for quantiles(). */
const QUANTILE_BINS = 1024;

/**
 * quantileOf() of `ts` sorted, at each of `qs` (non-decreasing), found
 * without sorting all of `ts`: each value is counted into one of
 * QUANTILE_BINS bins across their range, and only the values in the bins
 * holding the wanted ranks are sorted.
 */
export function quantiles(ts: Float64Array, qs: readonly number[]): number[] {
  const n = ts.length;
  if (!n) return qs.map(() => NaN);
  const ks = qs.map((q) => Math.min(n - 1, Math.floor(q * n)));
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const t = ts[i]!;
    if (t < lo) lo = t;
    if (t > hi) hi = t;
  }
  if (!(hi > lo)) return ks.map(() => lo);
  const B = QUANTILE_BINS;
  const scale = B / (hi - lo);
  const bin = (t: number) => Math.min(B - 1, Math.floor((t - lo) * scale));
  const counts = new Int32Array(B);
  for (let i = 0; i < n; i++) counts[bin(ts[i]!)]!++;
  // The bin each wanted rank falls in, and its rank there.
  const at: { bin: number; rank: number }[] = [];
  let k = 0;
  let below = 0;
  for (let b = 0; b < B && k < ks.length; b++) {
    while (k < ks.length && ks[k]! < below + counts[b]!) at.push({ bin: b, rank: ks[k++]! - below });
    below += counts[b]!;
  }
  // The values in those bins, each bin's sorted.
  const slot = new Int32Array(B).fill(-1);
  const kept: number[][] = [];
  for (const a of at) if (slot[a.bin]! < 0) slot[a.bin] = kept.push([]) - 1;
  for (let i = 0; i < n; i++) {
    const s = slot[bin(ts[i]!)]!;
    if (s >= 0) kept[s]!.push(ts[i]!);
  }
  for (const values of kept) values.sort((a, b) => a - b);
  return at.map((a) => kept[slot[a.bin]!]![a.rank]!);
}

/**
 * The best 3-colour fit along `ts`: its hinge and error. Each hinge's fit is
 * fitLine's, with its sums gathered in one pass: each sample's sums go in the
 * bucket of the hinges it lies past, and a hinge's hinge-term sums are those
 * of the buckets past it, Σ w·(t − tm)^k expanded in powers of t.
 */
export function bestHinge(ts: Float64Array, X: Targets): { tm: number; sse: number; coef: number[][] } {
  const tms = quantiles(ts, HINGES);
  const H = tms.length;
  // Per bucket: Σw, Σwt, Σwt², then Σwc and Σwtc per channel; the opacity's alike, last.
  const channels = X.as ? 4 : 3;
  const width = 3 + 2 * channels + (X.as ? 3 : 0);
  const sums = new Float64Array((H + 1) * width);
  let cc = 0;
  let aa = 0;
  const n = ts.length;
  for (let i = 0; i < n; i++) {
    const t = ts[i]!;
    // The number of hinges below t: its bucket.
    let lo = 0;
    let hi = H;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tms[mid]! < t) lo = mid + 1;
      else hi = mid;
    }
    const o = lo * width;
    const wi = X.w ? X.w[i]! : 1;
    sums[o]! += wi;
    sums[o + 1]! += wi * t;
    sums[o + 2]! += wi * t * t;
    for (let c = 0; c < 3; c++) {
      const v = X.cs[i * 3 + c]!;
      sums[o + 3 + c]! += wi * v;
      sums[o + 6 + c]! += wi * t * v;
      cc += wi * v * v;
    }
    if (X.as) {
      const wa = X.wa![i]!;
      const v = X.as[i]!;
      sums[o + 9]! += wa;
      sums[o + 10]! += wa * t;
      sums[o + 11]! += wa * t * t;
      sums[o + 12]! += wa * v;
      sums[o + 13]! += wa * t * v;
      aa += wa * v * v;
    }
  }
  // Suffix sums: entry b holds the sums of buckets b and past it.
  for (let b = H - 1; b >= 0; b--) for (let k = 0; k < width; k++) sums[b * width + k]! += sums[(b + 1) * width + k]!;
  const all = (k: number) => sums[k]!;
  let best: { tm: number; sse: number; coef: number[][] } | null = null;
  for (let j = 0; j < H; j++) {
    const tm = tms[j]!;
    // Samples past hinge j: buckets j + 1 on.
    const past = (k: number) => sums[(j + 1) * width + k]!;
    const solveHinge = (w0: number, w1: number, w2: number, s0: number, s1: number, s2: number, c0: number, c1: number, cp0: number, cp1: number) => {
      // [Σw, Σwt, Σwf], [Σwt, Σwt², Σwtf], [Σwf, Σwtf, Σwf²] with f = max(0, t − tm).
      const f1 = s1 - tm * s0;
      const tf = s2 - tm * s1;
      const ff = s2 - 2 * tm * s1 + tm * tm * s0;
      const M = [w0, w1, f1, w1, w2, tf, f1, tf, ff];
      const rhs = [c0, c1, cp1 - tm * cp0];
      const x = solve(M, rhs, 3);
      return { x, fit: x[0]! * rhs[0]! + x[1]! * rhs[1]! + x[2]! * rhs[2]! };
    };
    const coef: number[][] = [];
    let fit = 0;
    for (let c = 0; c < 3; c++) {
      const r = solveHinge(all(0), all(1), all(2), past(0), past(1), past(2), all(3 + c), all(6 + c), past(3 + c), past(6 + c));
      coef.push(r.x);
      fit += r.fit;
    }
    let sse = cc - fit;
    if (X.as) {
      const r = solveHinge(all(9), all(10), all(11), past(9), past(10), past(11), all(12), all(13), past(12), past(13));
      coef.push(r.x);
      sse += (X.d2 ?? 1) * (aa - r.fit);
    }
    if (!best || sse < best.sse) best = { tm, sse, coef };
  }
  return best!;
}

const sse2 = (ts: Float64Array, X: Targets) => fitLine(ts, X).sse;
const sse3 = (ts: Float64Array, X: Targets) => bestHinge(ts, X).sse;

/** A small Nelder–Mead minimiser. */
export function nelderMead(f: (x: number[]) => number, x0: number[], steps: number[], iterations = 160): number[] {
  const n = x0.length;
  let pts = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const p = x0.slice();
    p[i]! += steps[i]!;
    pts.push(p);
  }
  let vals = pts.map(f);
  for (let it = 0; it < iterations; it++) {
    const order = vals.map((_, i) => i).sort((a, b) => vals[a]! - vals[b]!);
    pts = order.map((i) => pts[i]!);
    vals = order.map((i) => vals[i]!);
    const c = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j]! += pts[i]![j]! / n;
    const at = (s: number) => c.map((v, j) => v + s * (pts[n]![j]! - v));
    const r = at(-1);
    const fr = f(r);
    if (fr < vals[0]!) {
      const e = at(-2);
      const fe = f(e);
      if (fe < fr) {
        pts[n] = e;
        vals[n] = fe;
      } else {
        pts[n] = r;
        vals[n] = fr;
      }
    } else if (fr < vals[n - 1]!) {
      pts[n] = r;
      vals[n] = fr;
    } else {
      const k = at(0.5);
      const fk = f(k);
      if (fk < vals[n]!) {
        pts[n] = k;
        vals[n] = fk;
      } else {
        for (let i = 1; i <= n; i++) {
          pts[i] = pts[i]!.map((v, j) => pts[0]![j]! + 0.5 * (v - pts[0]![j]!));
          vals[i] = f(pts[i]!);
        }
      }
    }
  }
  return pts[vals.indexOf(Math.min(...vals))]!;
}

const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** An opacity as a fit gives it, kept to 0..1 and to the nearest OPACITY_STEP. */
export function fittedOpacity(v: number): number {
  return Math.max(0, Math.min(1, Math.round(v / PAINT.OPACITY_STEP) * PAINT.OPACITY_STEP));
}

/**
 * Stops at t0, the hinge (if any) and t1, offsets mapped by `offset(t)`; each
 * opaque, or at the fourth channel's opacity when the fit has one.
 */
export function stopsFrom(coef: number[][], t0: number, t1: number, tm: number | undefined, offset: (t: number) => number): GradientStop[] {
  const at = (t: number): number[] => coef.map((c) => c[0]! + c[1]! * t + (c.length > 2 ? c[2]! * Math.max(0, t - tm!) : 0));
  const ts = tm === undefined ? [t0, t1] : [t0, tm, t1];
  return ts.map((t) => {
    const v = at(t);
    return { offset: Math.max(0, Math.min(1, offset(t))), color: { r: clamp8(v[0]!), g: clamp8(v[1]!), b: clamp8(v[2]!) }, opacity: v.length > 3 ? fittedOpacity(v[3]!) : 1 };
  });
}

/** A gradient's colour at a point in logo coordinates (SVG's pad spread). */
export function gradientAt(g: Gradient, x: number, y: number, inverse?: Matrix): [number, number, number] {
  const [r, gr, b] = gradientRgbaAt(g, x, y, inverse);
  return [r, gr, b];
}

/**
 * A gradient's colour and opacity at a point in logo coordinates (SVG's pad
 * spread), each interpolated between the stops on its own, as the Node
 * rasterizer (Skia) draws SVG gradients.
 */
export function gradientRgbaAt(g: Gradient, x: number, y: number, inverse?: Matrix): [number, number, number, number] {
  let p = { x, y };
  if (g.transform) p = applyToPoint(inverse ?? invert(g.transform), p);
  let t: number;
  if (g.kind === 'linear') {
    const dx = g.x2 - g.x1;
    const dy = g.y2 - g.y1;
    t = ((p.x - g.x1) * dx + (p.y - g.y1) * dy) / (dx * dx + dy * dy || 1);
  } else {
    t = Math.sqrt((p.x - g.cx) ** 2 + (p.y - g.cy) ** 2) / g.r;
  }
  const s = g.stops;
  const rgba = (st: GradientStop): [number, number, number, number] => [st.color.r, st.color.g, st.color.b, st.opacity];
  if (t <= s[0]!.offset) return rgba(s[0]!);
  for (let k = 1; k < s.length; k++) {
    if (t <= s[k]!.offset) {
      const a = s[k - 1]!;
      const b = s[k]!;
      const u = (t - a.offset) / (b.offset - a.offset || 1);
      return [
        a.color.r + u * (b.color.r - a.color.r),
        a.color.g + u * (b.color.g - a.color.g),
        a.color.b + u * (b.color.b - a.color.b),
        a.opacity + u * (b.opacity - a.opacity),
      ];
    }
  }
  return rgba(s[s.length - 1]!);
}

/**
 * Mean and 95th percentile of CIEDE2000 between a paint, with any glow laid
 * over it and drawn at the samples' opacity (or its own, when opacity is
 * fitted), and the samples.
 */
function score(fit: PaintFit, S: Samples): { mean: number; p95: number } {
  const d = new Float64Array(S.n);
  const inverse = fit.kind !== 'solid' && fit.transform ? invert(fit.transform) : undefined;
  const bg = S.background;
  let sum = 0;
  const G = S.glowColor;
  const c = [0, 0, 0];
  // A glow over the colour, then the colour over the background at opacity a; or the other way round.
  const glowOn = (o: number) => {
    if (o > 0) for (let k = 0; k < 3; k++) c[k] = c[k]! + o * (G[k]! - c[k]!);
  };
  const overBackground = (a: number) => {
    if (a < 1) for (let k = 0; k < 3; k++) c[k] = bg[k]! + a * (c[k]! - bg[k]!);
  };
  for (let i = 0; i < S.n; i++) {
    let own = 1;
    if (fit.kind === 'solid') {
      c[0] = fit.color.r;
      c[1] = fit.color.g;
      c[2] = fit.color.b;
      own = fit.opacity;
    } else {
      const v = gradientRgbaAt(fit, S.px[i * 2]!, S.px[i * 2 + 1]!, inverse);
      c[0] = v[0];
      c[1] = v[1];
      c[2] = v[2];
      own = v[3];
    }
    const o = S.glow ? S.glow[i]! : 0;
    const a = S.opacity ? own : S.alpha ? S.alpha[i]! : 1;
    if (S.glowOver) {
      overBackground(a);
      glowOn(o);
    } else {
      glowOn(o);
      overBackground(a);
    }
    const lab = rgbToLab(Math.round(c[0]!), Math.round(c[1]!), Math.round(c[2]!));
    d[i] = deltaE2000(lab[0], lab[1], lab[2], S.labs[i * 3]!, S.labs[i * 3 + 1]!, S.labs[i * 3 + 2]!);
    sum += d[i]!;
  }
  d.sort();
  return { mean: sum / S.n, p95: quantileOf(d, 0.95) };
}

/** Oval distance: u along the angle, v across it divided by k. */
function ovalDistance(dx: number, dy: number, ct: number, st: number, k: number): number {
  const u = dx * ct + dy * st;
  const v = (-dx * st + dy * ct) / k;
  return Math.sqrt(u * u + v * v);
}

const clampLogK = (lk: number) => Math.max(-Math.log(PAINT.OVAL_ASPECT), Math.min(Math.log(PAINT.OVAL_ASPECT), lk));

/** A label's pixels in a label array: their mask, box, and inside PAINT.INTERIOR_ERODE px in from their edge, with its size. */
export interface Interior {
  mask: Uint8Array;
  inner: Uint8Array;
  /** Pixels in `inner`. */
  m: number;
  /** The mask's box; x1 is -1 when no pixel carries the label. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const interiors = new WeakMap<Int32Array, Map<number, Interior>>();

/**
 * A label's interior in a label array (see Interior), worked out once for
 * each array and label: arrays are never edited once made, so fitting a
 * shape again on the same array finds it here.
 */
export function interiorOf(labels: Int32Array, label: number, w: number, h: number): Interior {
  let byLabel = interiors.get(labels);
  if (!byLabel) interiors.set(labels, (byLabel = new Map()));
  const known = byLabel.get(label);
  if (known) return known;
  const mask = new Uint8Array(w * h);
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let i = 0; i < w * h; i++) {
    if (labels[i] !== label) continue;
    mask[i] = 1;
    const x = i % w;
    const y = (i - x) / w;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const inner = erode(mask, w, h, PAINT.INTERIOR_ERODE);
  let m = 0;
  for (const v of inner) m += v;
  const out = { mask, inner, m, x0, y0, x1, y1 };
  byLabel.set(label, out);
  return out;
}

/** Candidate names, simplest first within each colour count (ties in p95 go to the simpler). */
const COMPLEXITY: Record<string, number> = { flat: 0, linear2: 1, radial2: 1, oval2: 1, linear3: 2, radial3: 2, oval3: 2 };

/**
 * Fits the paint of the shape marked `label`, whose flat colour is `flat`, and
 * applies #4's rule: the best gradient is the one with the lowest 95th
 * percentile; the shape is complex when even that is over COMPLEX_P95,
 * otherwise solid when no gradient lowers the mean from the flat colour's by
 * FADE_MEAN_GAIN or more, else a fade. A solid shape keeps its flat colour.
 * With a matte, each fit is drawn at the shape's opacity over the background
 * before it is judged, under any glow the matte gives: then `flat` is the
 * shape's own colour, with the glow taken out. With `options.opacity`, each
 * fit carries its own opacity instead (FitOptions), and the flat colour is
 * drawn at the shape's mean opacity; where the shape fades into the
 * background at its outline (`options.fadeOut`), each gradient runs out to
 * the outline, its opacity fitted to none there.
 */
export function fitPaint(
  img: { width: number; height: number; data: Uint8ClampedArray },
  labels: Int32Array,
  label: number,
  flat: Color,
  matte?: PaintMatte,
  options: FitOptions = {},
): FitResult {
  const { width: w, height: h } = img;
  const { x0, y0, x1, y1, mask, inner: eroded, m } = interiorOf(labels, label, w, h);
  if (x1 < 0) throw new Error(`No pixels carry label ${label}`);
  const inner = m < 50 ? mask : eroded;
  const stride = (base: number, max: number) => Math.max(base, Math.ceil(Math.sqrt(m / max)));
  const searchStride = stride(PAINT.SEARCH_STRIDE, PAINT.MAX_SEARCH);
  const scoreStride = stride(PAINT.SCORE_STRIDE, PAINT.MAX_SCORE);
  // Geometry is searched and colours fitted on pixels opaque enough to show
  // their colour; every pixel inside is judged. Fitting opacity too, every
  // pixel counts, its colour in proportion to its opacity. A shape opaque at
  // every pixel inside fits as one with no opacity to fit: the same fits, sooner.
  let opacity = false;
  if (options.opacity && matte) for (let i = 0; i < w * h && !opacity; i++) opacity = inner[i] === 1 && matte.alpha[i]! < 1;
  const minAlpha = matte && !opacity ? PAINT.FIT_MIN_OPACITY : 0;
  const bg = matte?.background ?? { r: 0, g: 0, b: 0 };
  const d2 = opacity ? Math.max(1, (flat.r - bg.r) ** 2 + (flat.g - bg.g) ** 2 + (flat.b - bg.b) ** 2) : 0;
  let fitSet = samples(img, inner, w, h, scoreStride, matte, minAlpha, opacity, d2);
  if (fitSet.n < 20) fitSet = samples(img, inner, w, h, scoreStride, matte, 0, opacity, d2);
  const search = samples(img, inner, w, h, searchStride, matte, minAlpha, opacity, d2);
  const scoreSet = matte ? samples(img, inner, w, h, scoreStride, matte, 0, opacity, d2) : fitSet;
  const S = search.n >= 20 ? search : fitSet;
  const candidates: FitResult['candidates'] = [];
  const add = (name: string, fit: PaintFit) => candidates.push({ name, fit, ...score(fit, scoreSet) });

  let flatOpacity = 1;
  if (opacity) {
    let sw = 0;
    let sa = 0;
    for (let i = 0; i < fitSet.n; i++) {
      sw += fitSet.wa![i]!;
      sa += fitSet.wa![i]! * fitSet.as![i]!;
    }
    flatOpacity = sw > 0 ? fittedOpacity(sa / sw) : 1;
  }
  add('flat', { kind: 'solid', color: { r: flat.r, g: flat.g, b: flat.b }, opacity: flatOpacity });

  // Where the shape fades into the background at its outline, the gradients
  // run out to its outline and their opacity is fitted to none there.
  const fade = opacity && options.fadeOut ? fadePixels(options.fadeOut, mask, w, x0, y0, x1, y1) : null;
  if (fade) fitSet = withFadeOut(fitSet, fade);
  const T = new Float64Array(S.n);
  const TS = new Float64Array(scoreSet.n);
  const TF = new Float64Array(fitSet.n);
  const TE = new Float64Array(fade?.n ?? 0);
  /** The range a gradient spans, from `setTs`: over the pixels judged, and out to where the shape fades out. */
  const rangeOf = (setTs: (ts: Float64Array, X: Pixels) => void): [number, number] => {
    setTs(TS, scoreSet);
    if (fade) setTs(TE, fade);
    let lo = Infinity;
    let hi = -Infinity;
    for (const ts of [TS, TE]) {
      for (const t of ts) {
        if (t < lo) lo = t;
        if (t > hi) hi = t;
      }
    }
    return [lo, hi];
  };

  // Straight: the direction searched for each colour count.
  const setLinear = (ts: Float64Array, X: Pixels, deg: number) => {
    const th = (deg * Math.PI) / 180;
    const ct = Math.cos(th);
    const st = Math.sin(th);
    for (let i = 0; i < X.n; i++) ts[i] = X.px[i * 2]! * ct + X.px[i * 2 + 1]! * st;
  };
  const searchAngle = (sse: (ts: Float64Array, X: Targets) => number) => {
    let best = { deg: 0, v: Infinity };
    for (let deg = 0; deg < 180; deg += PAINT.ANGLE_STEP) {
      setLinear(T, S, deg);
      const v = sse(T, S);
      if (v < best.v) best = { deg, v };
    }
    const c = best.deg;
    for (let deg = c - PAINT.ANGLE_STEP; deg <= c + PAINT.ANGLE_STEP; deg += 0.5) {
      setLinear(T, S, deg);
      const v = sse(T, S);
      if (v < best.v) best = { deg, v };
    }
    return best.deg;
  };
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const linearAt = (name: string, deg: number, three: boolean) => {
    const [t0, t1] = rangeOf((ts, X) => setLinear(ts, X, deg));
    const th = (deg * Math.PI) / 180;
    const ct = Math.cos(th);
    const st = Math.sin(th);
    const proj = cx * ct + cy * st;
    setLinear(TF, fitSet, deg);
    const fit = three ? bestHinge(TF, fitSet) : { ...fitLine(TF, fitSet), tm: undefined };
    const span = t1 - t0 || 1;
    add(name, {
      kind: 'linear',
      x1: cx + (t0 - proj) * ct,
      y1: cy + (t0 - proj) * st,
      x2: cx + (t1 - proj) * ct,
      y2: cy + (t1 - proj) * st,
      stops: stopsFrom(fit.coef, t0, t1, fit.tm, (t) => (t - t0) / span),
    });
  };
  // Each 3-colour fit is tried on its own search's geometry and on the
  // 2-colour fit's: least squares can find a geometry with a lower error
  // overall but a worse 95th percentile.
  const deg2 = searchAngle(sse2);
  const deg3 = searchAngle(sse3);
  linearAt('linear2', deg2, false);
  linearAt('linear3', deg3, true);
  if (deg3 !== deg2) linearAt('linear3', deg2, true);

  // Circular: the centre on a coarse grid, then a finer one; the 3-colour
  // fit also searches its own centre.
  const bw = x1 - x0;
  const bh = y1 - y0;
  const setRadial = (ts: Float64Array, X: Pixels, ccx: number, ccy: number) => {
    for (let i = 0; i < X.n; i++) {
      const dx = X.px[i * 2]! - ccx;
      const dy = X.px[i * 2 + 1]! - ccy;
      ts[i] = Math.sqrt(dx * dx + dy * dy);
    }
  };
  const G = PAINT.RADIAL_GRID;
  let centre = { x: cx, y: cy, v: Infinity };
  const tryCentre = (x: number, y: number) => {
    setRadial(T, S, x, y);
    const v = sse2(T, S);
    if (v < centre.v) centre = { x, y, v };
  };
  for (let a = 0; a < G; a++) for (let b = 0; b < G; b++) tryCentre(x0 - bw / 2 + (2 * bw * a) / (G - 1), y0 - bh / 2 + (2 * bh * b) / (G - 1));
  const sx = (2 * bw) / (G - 1);
  const sy = (2 * bh) / (G - 1);
  const coarse = { ...centre };
  for (let a = 0; a < G; a++) for (let b = 0; b < G; b++) tryCentre(coarse.x - sx + (2 * sx * a) / (G - 1), coarse.y - sy + (2 * sy * b) / (G - 1));
  const centre3 = nelderMead(
    ([x, y]) => {
      setRadial(T, S, x!, y!);
      return sse3(T, S);
    },
    [centre.x, centre.y],
    [bw / 8 + 1, bh / 8 + 1],
  );
  const radial = (name: string, ccx: number, ccy: number, transform: Matrix | undefined, setTs: (ts: Float64Array, X: Pixels) => void, three: boolean) => {
    const [d0, d1] = rangeOf(setTs);
    if (!(d1 > 0)) return;
    setTs(TF, fitSet);
    const fit = three ? bestHinge(TF, fitSet) : { ...fitLine(TF, fitSet), tm: undefined };
    const g: Gradient = { kind: 'radial', cx: ccx, cy: ccy, r: d1, stops: stopsFrom(fit.coef, d0, d1, fit.tm, (t) => t / d1) };
    if (transform) g.transform = transform;
    add(name, g);
  };
  radial('radial2', centre.x, centre.y, undefined, (ts, X) => setRadial(ts, X, centre.x, centre.y), false);
  radial('radial3', centre3[0]!, centre3[1]!, undefined, (ts, X) => setRadial(ts, X, centre3[0]!, centre3[1]!), true);
  radial('radial3', centre.x, centre.y, undefined, (ts, X) => setRadial(ts, X, centre.x, centre.y), true);

  // Oval: a circular gradient squashed along one axis and turned (SVG's
  // radialGradient with a gradientTransform), searched from the circular
  // fit's centre over centre, angle and squash.
  const setOval = (ts: Float64Array, X: Pixels, [ox, oy, th, lk]: number[]) => {
    const ct = Math.cos(th!);
    const st = Math.sin(th!);
    const k = Math.exp(clampLogK(lk!));
    for (let i = 0; i < X.n; i++) ts[i] = ovalDistance(X.px[i * 2]! - ox!, X.px[i * 2 + 1]! - oy!, ct, st, k);
  };
  const steps = [bw / 8 + 1, bh / 8 + 1, 0.4, 0.4];
  const f2 = (g: number[]) => {
    setOval(T, S, g);
    return sse2(T, S);
  };
  let g2: number[] | null = null;
  let g2v = Infinity;
  for (const th of [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4]) {
    const g = nelderMead(f2, [centre.x, centre.y, th, Math.log(0.6)], steps);
    const v = f2(g);
    if (v < g2v) {
      g2 = g;
      g2v = v;
    }
  }
  const g3 = nelderMead(
    (g) => {
      setOval(T, S, g);
      return sse3(T, S);
    },
    g2!.slice(),
    steps.map((s) => s / 2),
  );
  for (const [name, g, three] of [
    ['oval2', g2!, false],
    ['oval3', g3, true],
    ['oval3', g2!, true],
  ] as [string, number[], boolean][]) {
    const [ox, oy, th, lk] = g as [number, number, number, number];
    const k = Math.exp(clampLogK(lk));
    const ct = Math.cos(th);
    const st = Math.sin(th);
    // Gradient space (u, v / k) to logo space: translate · rotate · scale(1, k).
    const transform: Matrix = [ct, st, -st * k, ct * k, ox, oy];
    radial(name, 0, 0, transform, (ts, X) => setOval(ts, X, g), three);
  }

  // #4's rule.
  const solid = candidates[0]!;
  const gradients = candidates.slice(1);
  const best = gradients.slice().sort((a, b) => a.p95 - b.p95 || COMPLEXITY[a.name]! - COMPLEXITY[b.name]!)[0]!;
  const gain = solid.mean - Math.min(...gradients.map((c) => c.mean));
  const kind: PaintKind = best.p95 > PAINT.COMPLEX_P95 ? 'complex' : gain < PAINT.FADE_MEAN_GAIN ? 'solid' : 'fade';
  const kept = kind === 'solid' ? solid : best;
  return { kind, fit: kept.fit, mean: kept.mean, p95: kept.p95, candidates };
}
