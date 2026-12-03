// Glow layers: paint that runs smoothly across the shapes it lies over.
//
// A glow is one overlay over several shapes: p = (1 − a) base + a G, with one
// colour G and one opacity field a(x) shared by every shape it covers. Under
// it each shape's own paint is a plane per channel, which can't make a bump.
// a(x) is made of parts, each an elliptical Gaussian (centre, two sizes,
// angle, peak), laid over one another: a = 1 − Π(1 − a_k). For a fixed a(x)
// the model is linear in the planes and G, so only a(x)'s numbers are
// searched (six per part).
//
// Two shapes that lie near each other share a glow when one part over both
// - takes out a real part of what their planes leave (MIN_GAIN);
// - does at least MIN_SHARE as well as one overlay per shape: two shapes with
//   a highlight each are not one glow;
// - lies over both (MIN_COVER);
// - has a colour neither shape shows on its own, where the glow is faint and,
//   with the glow taken out, everywhere, and not the background's
//   (MIN_FOREIGN, MIN_FROM_BACKGROUND): a shape fading toward its own lighter
//   colour, a see-through shape over another, or darkening to the
//   background, is not a glow;
// - is a bump: no narrower than MIN_SIZE, no longer than the two shapes'
//   extent, and at most MAX_PEAK opaque.
// The pair that shares a glow most clearly sets its colour. The glow spreads
// to each shape near one of its own that shares it, tested with that colour
// held. Its layer is then fitted over all of its shapes with one part per
// pair, and with every shape's own colour under it kept within 0–255: a glow
// brighter than a shape allows would leave that shape a colour no screen
// shows once the glow is taken out. That search settles in different places
// from different starts, so it starts from a few and keeps the best fit that
// meets the same rules as a pair's glow; without one there is no glow.
import type { Color, ImageLayer } from '../model/types.ts';
import { deltaE2000, rgbToLab } from '../measure/color-math.ts';
import { erode } from '../measure/raster-ops.ts';
import { regionMask } from './join.ts';
import { nelderMead } from './paint.ts';

export const GLOW = {
  /** Shapes are near each other when at least MIN_NEAR px of one lie within NEAR px of the other. */
  NEAR: 3,
  MIN_NEAR: 20,
  /**
   * A shape is sampled at least this opaque, this many px in from its edge,
   * on every STRIDE-th px each way, or sparser, so the logo's shapes have at
   * most about MAX_SAMPLES samples in all. Every shape is sampled alike, so
   * each pixel counts the same in a fit.
   */
  MIN_OPACITY: 0.9,
  INSET: 3,
  STRIDE: 6,
  MAX_SAMPLES: 6000,
  /** Shapes with fewer samples are left out. */
  MIN_SAMPLES: 30,
  /** A pair is only searched when its planes leave an RMS error (8-bit units) of at least this. */
  MIN_RESIDUAL: 5,
  /** The shared overlay takes out at least this share of the planes' RMS error. */
  MIN_GAIN: 0.2,
  /** ... and at least this share of what one overlay per shape takes out. */
  MIN_SHARE: 0.4,
  /** A glow lies over at least this share of each shape's samples at opacity COVER_OPACITY or more. */
  MIN_COVER: 0.05,
  COVER_OPACITY: 0.2,
  /** Where the glow is fainter than FAINT, a shape shows its own colours. */
  FAINT: 0.1,
  /** A shape needs this many such samples for its colours to be compared with the glow's. */
  MIN_FAINT: 20,
  /** The glow's colour is at least this far (CIEDE2000) from the background ... */
  MIN_FROM_BACKGROUND: 15,
  /** ... and from all but FOREIGN_QUANTILE of each shape's own colours. */
  MIN_FOREIGN: 10,
  FOREIGN_QUANTILE: 0.02,
  /** At its strongest a glow still lets the shapes show through: its peak opacity is at most this. */
  MAX_PEAK: 0.95,
  /** The glow's narrower size (Gaussian sigma, px) is at least this. */
  MIN_SIZE: 8,
  /** Pairs whose glow colours are within this (CIEDE2000) of each other join one glow. */
  SAME_COLOUR: 10,
  /** Nelder–Mead steps per start, per part. */
  ITERATIONS: 250,
  /** Starting sizes (px) for a(x), around the centre of what the planes leave. */
  START_SIZES: [40, 80, 160],
  /** A glow layer's parts start these widths (px) across the edges they run along. */
  START_ACROSS: [30, 60, 120],
  /** The layer's best few starts go on searching from where they stopped, up to RESTARTS times, while that lowers the cost by RESTART_GAIN. */
  KEEP_STARTS: 2,
  RESTARTS: 3,
  RESTART_GAIN: 0.001,
};

/** One part of a glow's opacity: a Gaussian with this centre, sizes (sigma along and across `angle`, radians) and peak. */
export interface GlowPart {
  centre: { x: number; y: number };
  size: [number, number];
  angle: number;
  peak: number;
}

/** A glow found over shapes: its colour and where it lies. */
export interface FoundGlow {
  /** The labels of the shapes it lies over. */
  labelIds: number[];
  color: Color;
  /** Its opacity is its parts laid over one another. */
  parts: GlowPart[];
}

function partOpacity(g: GlowPart, x: number, y: number): number {
  const c = Math.cos(g.angle);
  const s = Math.sin(g.angle);
  const dx = x - g.centre.x;
  const dy = y - g.centre.y;
  const u = (dx * c + dy * s) / g.size[0];
  const v = (-dx * s + dy * c) / g.size[1];
  return g.peak * Math.exp(-0.5 * (u * u + v * v));
}

/** A glow's opacity at a point. */
export function glowOpacity(g: Pick<FoundGlow, 'parts'>, x: number, y: number): number {
  let clear = 1;
  for (const p of g.parts) clear *= 1 - partOpacity(p, x, y);
  return 1 - clear;
}

/** One shape's samples: positions and 8-bit colours. */
interface ShapeSamples {
  label: number;
  xs: Float64Array;
  ys: Float64Array;
  cs: Float64Array;
  n: number;
}

/** a(x)'s searched numbers, six per part: centre x, y, log of the two sizes, angle, logit of the peak. */
type Params = number[];

function partsOf(p: Params): GlowPart[] {
  const parts: GlowPart[] = [];
  for (let k = 0; k + 6 <= p.length; k += 6) {
    parts.push({
      centre: { x: p[k]!, y: p[k + 1]! },
      size: [Math.exp(p[k + 2]!), Math.exp(p[k + 3]!)],
      angle: p[k + 4]!,
      peak: 1 / (1 + Math.exp(-p[k + 5]!)),
    });
  }
  return parts;
}

function toGlow(p: Params, labelIds: number[], G: number[]): FoundGlow {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return { labelIds, color: { r: clamp(G[0]!), g: clamp(G[1]!), b: clamp(G[2]!) }, parts: partsOf(p) };
}

const opacityOf = (p: Params) => {
  const parts = partsOf(p).map((q) => ({
    x: q.centre.x,
    y: q.centre.y,
    c: Math.cos(q.angle),
    s: Math.sin(q.angle),
    iu: 1 / q.size[0],
    iv: 1 / q.size[1],
    peak: q.peak,
  }));
  return (x: number, y: number) => {
    let clear = 1;
    for (const q of parts) {
      const dx = x - q.x;
      const dy = y - q.y;
      const u = (dx * q.c + dy * q.s) * q.iu;
      const v = (dy * q.c - dx * q.s) * q.iv;
      clear *= 1 - q.peak * Math.exp(-0.5 * (u * u + v * v));
    }
    return 1 - clear;
  };
};

function solve(Ain: Float64Array, bin: Float64Array, k: number): Float64Array {
  const A = Float64Array.from(Ain);
  const b = Float64Array.from(bin);
  for (let i = 0; i < k; i++) A[i * k + i]! += 1e-6;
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
      if (!m) continue;
      for (let c = col; c < k; c++) A[r * k + c]! -= m * A[col * k + c]!;
      b[r]! -= m * b[col]!;
    }
  }
  const x = new Float64Array(k);
  for (let r = k - 1; r >= 0; r--) {
    let s = b[r]!;
    for (let c = r + 1; c < k; c++) s -= A[r * k + c]! * x[c]!;
    x[r] = s / (A[r * k + r] || 1e-12);
  }
  return x;
}

interface Fit {
  /** Summed squared error over all channels and samples. */
  sse: number;
  /** sse plus a penalty for colours outside 0–255, which the search minimises. */
  cost: number;
  n: number;
  rms: number;
  /** Per channel: each shape's plane (3 numbers each), then the glow colour when there is one. */
  coefs: Float64Array[];
  /** The glow colour (not clamped), or null without a glow. */
  G: number[] | null;
}

const SCALE = 1000;

/** How an overlay is fitted: its colour held at `G` when given, and with `inGamut` every shape's own colour kept within 0–255. */
interface FitOptions {
  G?: number[];
  inGamut?: boolean;
}

/**
 * Least squares of the shapes' samples against a plane per shape, under one
 * overlay with opacity `a` when it is given, its colour fitted or held. The
 * cost charges a fitted glow colour outside 0–255, and with `inGamut` each
 * shape's plane outside it at a sample.
 */
function fitPlanes(sets: ShapeSamples[], a: ((x: number, y: number) => number) | null, opts: FitOptions = {}): Fit {
  const m = sets.length;
  const nb = 3 * m;
  const held = a ? opts.G : undefined;
  const free = !!a && !held;
  const k = nb + (free ? 1 : 0);
  const A = new Float64Array(k * k);
  const B = [new Float64Array(k), new Float64Array(k), new Float64Array(k)];
  const yy = [0, 0, 0];
  const idx = [0, 0, 0, 0];
  const f = [0, 0, 0, 0];
  let n = 0;
  sets.forEach((s, si) => {
    const o = si * 3;
    idx[0] = o;
    idx[1] = o + 1;
    idx[2] = o + 2;
    idx[3] = nb;
    const nf = free ? 4 : 3;
    const t = [0, 0, 0];
    for (let j = 0; j < s.n; j++) {
      const x = s.xs[j]!;
      const y = s.ys[j]!;
      const g = a ? a(x, y) : 0;
      f[0] = 1 - g;
      f[1] = ((1 - g) * x) / SCALE;
      f[2] = ((1 - g) * y) / SCALE;
      f[3] = g;
      // With the colour held, the glow's share is known and comes off first.
      for (let ch = 0; ch < 3; ch++) t[ch] = s.cs[j * 3 + ch]! - (held ? g * held[ch]! : 0);
      for (let r = 0; r < nf; r++) {
        const fr = f[r]!;
        const ir = idx[r]!;
        for (let c = 0; c < nf; c++) A[ir * k + idx[c]!]! += fr * f[c]!;
        for (let ch = 0; ch < 3; ch++) B[ch]![ir]! += fr * t[ch]!;
      }
      for (let ch = 0; ch < 3; ch++) yy[ch]! += t[ch]! ** 2;
    }
    n += s.n;
  });
  let sse = 0;
  const coefs: Float64Array[] = [];
  for (let ch = 0; ch < 3; ch++) {
    const x = solve(A, B[ch]!, k);
    coefs.push(x);
    let xb = 0;
    let xax = 0;
    for (let r = 0; r < k; r++) {
      xb += x[r]! * B[ch]![r]!;
      for (let c = 0; c < k; c++) xax += x[r]! * A[r * k + c]! * x[c]!;
    }
    sse += yy[ch]! - 2 * xb + xax;
  }
  sse = Math.max(0, sse);
  const G = held ?? (a ? coefs.map((c) => c[nb]!) : null);
  // Under a glow, every shape's own colour and the glow's are colours: the
  // search pays for each 8-bit step outside 0-255, squared, at each sample.
  const out = (v: number) => (v < 0 ? -v : v > 255 ? v - 255 : 0) ** 2;
  let penalty = 0;
  if (free) for (const v of G!) penalty += out(v) * n;
  if (G && opts.inGamut) {
    sets.forEach((s, si) => {
      const o = si * 3;
      for (let j = 0; j < s.n; j++) {
        const X = s.xs[j]! / SCALE;
        const Y = s.ys[j]! / SCALE;
        for (let ch = 0; ch < 3; ch++) {
          const c = coefs[ch]!;
          penalty += out(c[o]! + c[o + 1]! * X + c[o + 2]! * Y);
        }
      }
    });
  }
  return { sse, cost: sse + penalty, n, rms: Math.sqrt(sse / (3 * Math.max(1, n))), coefs, G };
}

/** Starting points for a(x): around the centre of what the shapes' planes leave, at a few sizes. */
function startsFor(sets: ShapeSamples[]): Params[] {
  let sx = 0;
  let sy = 0;
  let sw = 0;
  for (const s of sets) {
    const base = fitPlanes([s], null);
    for (let j = 0; j < s.n; j++) {
      let r2 = 0;
      for (let ch = 0; ch < 3; ch++) {
        const c = base.coefs[ch]!;
        r2 += (s.cs[j * 3 + ch]! - (c[0]! + (c[1]! * s.xs[j]!) / SCALE + (c[2]! * s.ys[j]!) / SCALE)) ** 2;
      }
      sx += s.xs[j]! * r2;
      sy += s.ys[j]! * r2;
      sw += r2;
    }
  }
  const cx = sw ? sx / sw : 0;
  const cy = sw ? sy / sw : 0;
  return GLOW.START_SIZES.map((sg) => [cx, cy, Math.log(sg), Math.log(sg), 0, 1]);
}

/** The best overlay over `sets` from several starts (each with the same number of parts): its numbers and fit. */
function fitOverlay(sets: ShapeSamples[], starts: Params[], opts: FitOptions = {}): { params: Params; fit: Fit } {
  let best: { params: Params; fit: Fit } | null = null;
  for (const s of starts) {
    const steps = s.map((_, k) => [30, 30, 0.4, 0.4, 0.5, 1][k % 6]!);
    const p = nelderMead((q) => fitPlanes(sets, opacityOf(q), opts).cost, s, steps, (GLOW.ITERATIONS * s.length) / 6);
    const fit = fitPlanes(sets, opacityOf(p), opts);
    if (!best || fit.cost < best.fit.cost) best = { params: p, fit };
  }
  return best!;
}

const labOf = (c: ArrayLike<number>) => rgbToLab(Math.max(0, Math.min(255, c[0]!)), Math.max(0, Math.min(255, c[1]!)), Math.max(0, Math.min(255, c[2]!)));
function colourDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const p = labOf(a);
  const q = labOf(b);
  return deltaE2000(p[0], p[1], p[2], q[0], q[1], q[2]);
}

/**
 * Each shape's share of samples the overlay covers, and how far the glow's
 * colour is (CIEDE2000) from the colours the shape shows on its own: where
 * the glow is faint (the FOREIGN_QUANTILE-th closest; NaN with too few such
 * samples), and everywhere with the glow taken out (the median).
 */
function coverAndForeign(sets: ShapeSamples[], p: Params, G: number[]): { cover: number[]; faint: number[]; own: number[] } {
  const a = opacityOf(p);
  const cover: number[] = [];
  const faint: number[] = [];
  const own: number[] = [];
  for (const s of sets) {
    let strong = 0;
    const d: number[] = [];
    const e: number[] = [];
    for (let j = 0; j < s.n; j++) {
      const v = a(s.xs[j]!, s.ys[j]!);
      const c = [s.cs[j * 3]!, s.cs[j * 3 + 1]!, s.cs[j * 3 + 2]!];
      if (v >= GLOW.COVER_OPACITY) strong++;
      if (v < GLOW.FAINT) d.push(colourDistance(G, c));
      const o = Math.min(v, GLOW.MAX_PEAK);
      e.push(colourDistance(G, c.map((x, ch) => (x - o * G[ch]!) / (1 - o))));
    }
    cover.push(strong / s.n);
    d.sort((x, y) => x - y);
    e.sort((x, y) => x - y);
    faint.push(d.length >= GLOW.MIN_FAINT ? d[Math.min(d.length - 1, Math.floor(GLOW.FOREIGN_QUANTILE * d.length))]! : NaN);
    own.push(e[Math.floor(e.length / 2)]!);
  }
  return { cover, faint, own };
}

/**
 * Why an overlay over `sets` is not a glow by the rules every glow meets
 * (empty when it is one): its colour in range and far from the
 * background's; every part a bump, at most MAX_PEAK opaque, no narrower than
 * MIN_SIZE and no longer than the shapes' extent; over each shape; and its
 * colour far from each shape's own colours, where the glow is faint (in at
 * least one shape) and with the glow taken out.
 */
function glowRules(sets: ShapeSamples[], p: Params, G: number[], background: Color): string[] {
  const why: string[] = [];
  if (G.some((v) => v < -2 || v > 257)) why.push('gamut');
  if (colourDistance(G, [background.r, background.g, background.b]) < GLOW.MIN_FROM_BACKGROUND) why.push('background');
  const span = extent(sets);
  for (const part of partsOf(p)) {
    if (part.peak > GLOW.MAX_PEAK) why.push('peak');
    if (Math.min(...part.size) < GLOW.MIN_SIZE || Math.max(...part.size) > span) why.push('size');
  }
  const { cover, faint, own } = coverAndForeign(sets, p, G);
  if (cover.some((c) => c < GLOW.MIN_COVER)) why.push('cover');
  const measured = faint.filter((d) => !Number.isNaN(d));
  if (!measured.length || measured.some((d) => d < GLOW.MIN_FOREIGN) || own.some((d) => d < GLOW.MIN_FOREIGN)) why.push('own colour');
  return [...new Set(why)];
}

function extent(sets: ShapeSamples[]): number {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const s of sets) {
    for (let j = 0; j < s.n; j++) {
      x0 = Math.min(x0, s.xs[j]!);
      x1 = Math.max(x1, s.xs[j]!);
      y0 = Math.min(y0, s.ys[j]!);
      y1 = Math.max(y1, s.ys[j]!);
    }
  }
  return Math.hypot(x1 - x0, y1 - y0);
}

/**
 * Two shapes near each other: their labels, and where they meet: the middle,
 * direction (radians) and spread (standard deviation along that direction,
 * px) of the px of `a` near `b`.
 */
export interface NearPair {
  a: number;
  b: number;
  meet: { x: number; y: number; angle: number; spread: number };
}

/** Pairs of labels with at least MIN_NEAR px of one within NEAR px of the other. */
export function nearPairs(labels: Int32Array, w: number, h: number): NearPair[] {
  const R = GLOW.NEAR;
  const near = new Map<number, { n: number; sx: number; sy: number; sxx: number; syy: number; sxy: number }>();
  const seen = new Set<number>();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = labels[y * w + x]!;
      if (!a) continue;
      seen.clear();
      for (let dy = -R; dy <= R; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -R; dx <= R; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const b = labels[yy * w + xx]!;
          if (b > a && !seen.has(b)) {
            seen.add(b);
            const key = a * 65536 + b;
            const v = near.get(key) ?? { n: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0 };
            v.n++;
            v.sx += x;
            v.sy += y;
            v.sxx += x * x;
            v.syy += y * y;
            v.sxy += x * y;
            near.set(key, v);
          }
        }
      }
    }
  }
  const out: NearPair[] = [];
  for (const [key, v] of near) {
    if (v.n < GLOW.MIN_NEAR) continue;
    const mx = v.sx / v.n;
    const my = v.sy / v.n;
    const cxx = v.sxx / v.n - mx * mx;
    const cyy = v.syy / v.n - my * my;
    const cxy = v.sxy / v.n - mx * my;
    const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const spread = Math.sqrt(Math.max(0, (cxx + cyy) / 2 + Math.sqrt(((cxx - cyy) / 2) ** 2 + cxy * cxy)));
    out.push({ a: Math.floor(key / 65536), b: key % 65536, meet: { x: mx, y: my, angle, spread } });
  }
  return out.sort((p, q) => p.a - q.a || p.b - q.b);
}

/** A shape's samples: opaque, inset from its edge, on a regular grid. */
function shapeSamples(frame: Frame, labels: Int32Array, alpha: Float32Array, label: number, stride: number): ShapeSamples | null {
  const { width: W, height: H } = frame;
  const r = regionMask(labels, W, H, label);
  if (!r) return null;
  const [x0, y0, x1, y1] = r.box;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const X = x + x0;
      const Y = y + y0;
      if (r.mask[y * w + x] && alpha[Y * W + X]! >= GLOW.MIN_OPACITY) mask[y * w + x] = 1;
    }
  }
  const inner = erode(mask, w, h, GLOW.INSET);
  const xs: number[] = [];
  const ys: number[] = [];
  const cs: number[] = [];
  for (let Y = Math.ceil(y0 / stride) * stride; Y <= y1; Y += stride) {
    for (let X = Math.ceil(x0 / stride) * stride; X <= x1; X += stride) {
      if (!inner[(Y - y0) * w + (X - x0)]) continue;
      const i = Y * W + X;
      xs.push(X);
      ys.push(Y);
      cs.push(frame.data[i * 4]!, frame.data[i * 4 + 1]!, frame.data[i * 4 + 2]!);
    }
  }
  if (xs.length < GLOW.MIN_SAMPLES) return null;
  return { label, xs: Float64Array.from(xs), ys: Float64Array.from(ys), cs: Float64Array.from(cs), n: xs.length };
}

/** One pair's test: why the two shapes don't share a glow (empty when they do), and the shared overlay. */
export interface PairTest {
  a: number;
  b: number;
  why: string[];
  glow: FoundGlow;
}

/**
 * Whether two shapes share a glow: why not (empty when they do), the shared
 * overlay's numbers and colour, and how much of what the planes leave it
 * takes out. With `colour`, the glow's colour is held at it.
 */
function pairTest(
  sets: ShapeSamples[],
  meet: NearPair['meet'],
  background: Color,
  colour?: number[],
): { why: string[]; params: Params; G: number[]; gain: number } | null {
  const planes = fitPlanes(sets, null);
  if (planes.rms < GLOW.MIN_RESIDUAL) return null;
  const starts = [...startsFor(sets), ...GLOW.START_SIZES.map((sg) => [meet.x, meet.y, Math.log(sg), Math.log(sg), 0, 1])];
  const shared = fitOverlay(sets, starts, colour ? { G: colour } : {});
  const G = shared.fit.G!;
  const gain = (planes.rms - shared.fit.rms) / planes.rms;
  const why = glowRules(sets, shared.params, G, background);
  if (gain < GLOW.MIN_GAIN) why.unshift('gain');
  if (!why.length) {
    let sse = 0;
    let n = 0;
    for (const s of sets) {
      const own = fitOverlay([s], startsFor([s]));
      sse += own.fit.sse;
      n += own.fit.n;
    }
    const separate = Math.sqrt(sse / (3 * n));
    if ((planes.rms - shared.fit.rms) / Math.max(1e-9, planes.rms - separate) < GLOW.MIN_SHARE) why.push('share');
  }
  return { why, params: shared.params, G, gain };
}

type Frame = { width: number; height: number; data: Uint8ClampedArray };

function samplesCache(frame: Frame, labels: Int32Array, alpha: Float32Array): (l: number) => ShapeSamples | null {
  let m = 0;
  for (let i = 0; i < labels.length; i++) if (labels[i] && alpha[i]! >= GLOW.MIN_OPACITY) m++;
  const stride = Math.max(GLOW.STRIDE, Math.ceil(Math.sqrt(m / GLOW.MAX_SAMPLES)));
  const cache = new Map<number, ShapeSamples | null>();
  return (l) => {
    if (!cache.has(l)) cache.set(l, shapeSamples(frame, labels, alpha, l, stride));
    return cache.get(l)!;
  };
}

type Tested = { a: number; b: number; meet: NearPair['meet']; why: string[]; params: Params; G: number[]; gain: number };

function testPairs(near: NearPair[], background: Color, samplesOf: (l: number) => ShapeSamples | null): Tested[] {
  const out: Tested[] = [];
  for (const { a, b, meet } of near) {
    const sa = samplesOf(a);
    const sb = samplesOf(b);
    if (!sa || !sb) continue;
    const t = pairTest([sa, sb], meet, background);
    if (t) out.push({ a, b, meet, ...t });
  }
  return out;
}

/** Every pair of nearby shapes whose planes leave enough to search, and why each does or doesn't share a glow. */
export function glowPairs(frame: Frame, labels: Int32Array, alpha: Float32Array, background: Color): PairTest[] {
  const near = nearPairs(labels, frame.width, frame.height);
  return testPairs(near, background, samplesCache(frame, labels, alpha)).map((t) => ({ a: t.a, b: t.b, why: t.why, glow: toGlow(t.params, [t.a, t.b], t.G) }));
}

/**
 * The glows over a split image: each over two or more shapes. `alpha` is how
 * opaque each pixel of a shape is; only the shapes' opaque insides are fitted.
 */
export function findGlows(frame: Frame, labels: Int32Array, alpha: Float32Array, background: Color): FoundGlow[] {
  const samplesOf = samplesCache(frame, labels, alpha);
  const near = nearPairs(labels, frame.width, frame.height);
  const tested = testPairs(near, background, samplesOf);
  // The pair that shares a glow most clearly sets its colour. The glow then
  // spreads to each shape near one of its own that shares it, tested with
  // its colour held, so that a shape's own shading can't pass for another
  // colour of glow; a pair that found the same colour on its own joins as it
  // is. A shape joins one glow at most.
  const owner = new Map<number, number>();
  const groups: { labels: Set<number>; G: number[]; pairs: { meet: NearPair['meet']; params: Params }[] }[] = [];
  for (const seed of tested.filter((t) => !t.why.length).sort((p, q) => q.gain - p.gain)) {
    if (owner.has(seed.a) || owner.has(seed.b)) continue;
    const k = groups.length;
    const g = { labels: new Set([seed.a, seed.b]), G: seed.G, pairs: [{ meet: seed.meet, params: seed.params }] };
    groups.push(g);
    owner.set(seed.a, k);
    owner.set(seed.b, k);
    const tried = new Set<NearPair>();
    for (let grew = true; grew; ) {
      grew = false;
      for (const p of near) {
        if (tried.has(p) || g.labels.has(p.a) === g.labels.has(p.b)) continue;
        const other = g.labels.has(p.a) ? p.b : p.a;
        if (owner.has(other)) continue;
        tried.add(p);
        const sa = samplesOf(p.a);
        const sb = samplesOf(p.b);
        if (!sa || !sb) continue;
        const free = tested.find((t) => t.a === p.a && t.b === p.b);
        const t = free && !free.why.length && colourDistance(free.G, g.G) <= GLOW.SAME_COLOUR ? free : pairTest([sa, sb], p.meet, background, g.G);
        if (!t || t.why.length) continue;
        g.labels.add(other);
        owner.set(other, k);
        g.pairs.push({ meet: p.meet, params: t.params });
        grew = true;
      }
    }
  }
  const glows: FoundGlow[] = [];
  for (const g of groups) {
    const ids = [...g.labels].sort((x, y) => x - y);
    if (ids.length < 2) continue;
    const sets = ids.map((l) => samplesOf(l)!);
    // One part per pair. The glow runs across where the two shapes meet, so
    // a part starts there, along that edge, at a few widths; or as the pair's
    // own part. The best few go on searching from where they stopped.
    const starts: Params[] = [
      ...GLOW.START_ACROSS.map((across) =>
        g.pairs.flatMap(({ meet: m }) => [m.x, m.y, Math.log(Math.max(GLOW.MIN_SIZE, m.spread)), Math.log(across), m.angle, 0]),
      ),
      g.pairs.flatMap((q) => q.params),
    ];
    const fits = starts.map((st) => fitOverlay(sets, [st], { inGamut: true })).sort((x, y) => x.fit.cost - y.fit.cost);
    for (let i = 0; i < Math.min(GLOW.KEEP_STARTS, fits.length); i++) {
      for (let k = 0; k < GLOW.RESTARTS; k++) {
        const next = fitOverlay(sets, [fits[i]!.params], { inGamut: true });
        const better = next.fit.cost < fits[i]!.fit.cost * (1 - GLOW.RESTART_GAIN);
        if (next.fit.cost < fits[i]!.fit.cost) fits[i] = next;
        if (!better) break;
      }
    }
    // The best fit that meets every glow's rules over the shapes it covers;
    // none, and there is no glow.
    fits.sort((x, y) => x.fit.cost - y.fit.cost);
    for (const fit of fits) {
      const { cover } = coverAndForeign(sets, fit.params, fit.fit.G!);
      const kept = sets.filter((_, k) => cover[k]! >= GLOW.MIN_COVER);
      if (kept.length < 2 || glowRules(kept, fit.params, fit.fit.G!, background).length) continue;
      glows.push(toGlow(fit.params, kept.map((q) => q.label), fit.fit.G!));
      break;
    }
  }
  return glows;
}

/**
 * A glow as an image layer on the frame: its colour, with its opacity as
 * alpha over the shapes it lies over, cropped to their box.
 */
export function glowLayer(glow: FoundGlow, labels: Int32Array, w: number, h: number, id: string): ImageLayer {
  const inGlow = new Set(glow.labelIds);
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let i = 0; i < w * h; i++) {
    if (!inGlow.has(labels[i]!)) continue;
    const x = i % w;
    const y = (i - x) / w;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const data = new Uint8ClampedArray(bw * bh * 4);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const X = x + x0;
      const Y = y + y0;
      if (!inGlow.has(labels[Y * w + X]!)) continue;
      const o = (y * bw + x) * 4;
      data[o] = glow.color.r;
      data[o + 1] = glow.color.g;
      data[o + 2] = glow.color.b;
      data[o + 3] = Math.round(255 * glowOpacity(glow, X, Y));
    }
  }
  return { kind: 'image', id, role: 'glow', bounds: { x: x0, y: y0, width: bw, height: bh }, image: { width: bw, height: bh, data } };
}

/** Each glow's opacity over the frame, on the shapes it lies over (0 elsewhere). */
export function glowField(glow: FoundGlow, labels: Int32Array, w: number, h: number): Float32Array {
  const inGlow = new Set(glow.labelIds);
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!inGlow.has(labels[i]!)) continue;
    const x = i % w;
    out[i] = glowOpacity(glow, x, (i - x) / w);
  }
  return out;
}
