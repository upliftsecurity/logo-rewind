// Outlines of the shapes in a label map, and the straight runs and circles in
// them, following phase 0's defect analysis (experiments/phase-0/lib/geometry.mjs).
import { ellipseNearest, fitEllipse } from '../fit/curves.ts';
import type { Point } from '../model/types.ts';

/**
 * The closed outlines of a mask, outer and hole, as ordered points: the
 * midpoints of the pixel edges between the mask and the rest (the same
 * positions as edge sites). Diagonally touching pixels belong to separate
 * outlines.
 */
export function traceOutlines(mask: ArrayLike<number>, w: number, h: number): Point[][] {
  const W = w + 1;
  // Directed pixel edges with the mask on their right (y down): at most two
  // leave any corner.
  const out1 = new Int32Array(W * (h + 1)).fill(-1);
  const out2 = new Int32Array(W * (h + 1)).fill(-1);
  const from: number[] = [];
  const to: number[] = [];
  const dir: number[] = []; // 0 east, 1 south, 2 west, 3 north
  const add = (a: number, b: number, d: number) => {
    const e = from.length;
    from.push(a);
    to.push(b);
    dir.push(d);
    if (out1[a] === -1) out1[a] = e;
    else out2[a] = e;
  };
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] !== 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!inside(x, y)) continue;
      if (!inside(x, y - 1)) add(y * W + x, y * W + x + 1, 0);
      if (!inside(x + 1, y)) add(y * W + x + 1, (y + 1) * W + x + 1, 1);
      if (!inside(x, y + 1)) add((y + 1) * W + x + 1, (y + 1) * W + x, 2);
      if (!inside(x - 1, y)) add((y + 1) * W + x, y * W + x, 3);
    }
  }
  const used = new Uint8Array(from.length);
  const loops: Point[][] = [];
  const mid = (e: number): Point => {
    const a = from[e]!;
    const b = to[e]!;
    return { x: ((a % W) + (b % W)) / 2, y: (Math.floor(a / W) + Math.floor(b / W)) / 2 };
  };
  for (let e0 = 0; e0 < from.length; e0++) {
    if (used[e0]) continue;
    const pts: Point[] = [];
    let e = e0;
    while (!used[e]) {
      used[e] = 1;
      pts.push(mid(e));
      const v = to[e]!;
      const a = out1[v]!;
      const b = out2[v]!;
      let next = a;
      if (b !== -1) {
        // Two ways on at a corner where pixels touch diagonally: turn right,
        // keeping each pixel group's outline to itself.
        const right = (dir[e]! + 1) % 4;
        next = dir[a] === right ? a : b;
        if (used[next]) next = next === a ? b : a;
      }
      if (next === -1) break;
      e = next;
    }
    if (pts.length) loops.push(pts);
  }
  return loops;
}

export interface Line {
  cx: number;
  cy: number;
  /** Unit direction. */
  dx: number;
  dy: number;
  /** Unit normal. */
  nx: number;
  ny: number;
}

/** Total-least-squares line through points. */
export function fitLine(pts: readonly Point[]): Line {
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p.x;
    cy += p.y;
  }
  cx /= pts.length;
  cy /= pts.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of pts) {
    sxx += (p.x - cx) ** 2;
    syy += (p.y - cy) ** 2;
    sxy += (p.x - cx) * (p.y - cy);
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { cx, cy, dx: Math.cos(th), dy: Math.sin(th), nx: -Math.sin(th), ny: Math.cos(th) };
}

export function along(L: Line, p: Point): number {
  return (p.x - L.cx) * L.dx + (p.y - L.cy) * L.dy;
}

export function across(L: Line, p: Point): number {
  return (p.x - L.cx) * L.nx + (p.y - L.cy) * L.ny;
}

function solve3(A: number[], b: number[]): [number, number, number] {
  const m = [
    [A[0]!, A[1]!, A[2]!, b[0]!],
    [A[3]!, A[4]!, A[5]!, b[1]!],
    [A[6]!, A[7]!, A[8]!, b[2]!],
  ];
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(m[r]![i]!) > Math.abs(m[p]![i]!)) p = r;
    [m[i], m[p]] = [m[p]!, m[i]!];
    for (let r = i + 1; r < 3; r++) {
      const f = m[r]![i]! / (m[i]![i]! || 1e-12);
      for (let c = i; c < 4; c++) m[r]![c]! -= f * m[i]![c]!;
    }
  }
  const x: [number, number, number] = [0, 0, 0];
  for (let i = 2; i >= 0; i--) {
    let s = m[i]![3]!;
    for (let c = i + 1; c < 3; c++) s -= m[i]![c]! * x[c]!;
    x[i] = s / (m[i]![i]! || 1e-12);
  }
  return x;
}

/**
 * How much a stretch of points bows: fit a quadratic across its best-fit line
 * and take that curve's largest departure from the chord between its ends.
 */
export function bow(pts: readonly Point[]): { bow: number; length: number } {
  return bowAcross(pts, fitLine(pts));
}

/** As bow, with the quadratic fitted across a given line. */
function bowAcross(pts: readonly Point[], L: Line): { bow: number; length: number } {
  const { fit, tmin, tmax } = quadraticAcross(pts, L);
  let worst = 0;
  for (let k = 0; k <= 20; k++) {
    const tt = tmin + ((tmax - tmin) * k) / 20;
    const chord = fit(tmin) + ((fit(tmax) - fit(tmin)) * (tt - tmin)) / (tmax - tmin || 1);
    if (Math.abs(fit(tt) - chord) > Math.abs(worst)) worst = fit(tt) - chord;
  }
  return { bow: worst, length: tmax - tmin };
}

/** The least-squares quadratic across line L through the points: offset across L as a function of position along it, and the points' extent along it. */
function quadraticAcross(pts: readonly Point[], L: Line): { fit: (t: number) => number; tmin: number; tmax: number } {
  const t = pts.map((p) => along(L, p));
  const r = pts.map((p) => across(L, p));
  const S = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const B = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const f = [1, t[i]!, t[i]! * t[i]!];
    for (let a = 0; a < 3; a++) {
      B[a]! += f[a]! * r[i]!;
      for (let b = 0; b < 3; b++) S[a * 3 + b]! += f[a]! * f[b]!;
    }
  }
  const c = solve3(S, B);
  return { fit: (tt: number) => c[0] + c[1] * tt + c[2] * tt * tt, tmin: Math.min(...t), tmax: Math.max(...t) };
}

/** The quadratic across a run's line that its points follow, at the run's start, middle and end: the run's own curve. */
function runCurve(pts: readonly Point[], L: Line): [Point, Point, Point] {
  const { fit, tmin, tmax } = quadraticAcross(pts, L);
  const at = (t: number): Point => ({ x: L.cx + L.dx * t + L.nx * fit(t), y: L.cy + L.dy * t + L.ny * fit(t) });
  return [at(tmin), at((tmin + tmax) / 2), at(tmax)];
}

/**
 * px: how far a point lies off a run's own curve (the quadratic through the
 * curve's three points, across the run's line), at its position along the line.
 */
export function offCurve(L: Line, curve: readonly [Point, Point, Point], p: Point): number {
  const [t0, t1, t2] = curve.map((q) => along(L, q)) as [number, number, number];
  const [a0, a1, a2] = curve.map((q) => across(L, q)) as [number, number, number];
  const t = along(L, p);
  // Lagrange's quadratic through the three points.
  const q = a0 * (((t - t1) * (t - t2)) / ((t0 - t1) * (t0 - t2))) + a1 * (((t - t0) * (t - t2)) / ((t1 - t0) * (t1 - t2))) + a2 * (((t - t0) * (t - t1)) / ((t2 - t0) * (t2 - t1)));
  return across(L, p) - q;
}

/**
 * Share of a run's length left off each end when its middle's bow is read
 * (steadyBow). On made-up logos, 10% leaves out the hook where a straight
 * edge rounds into its corner or runs on into a curve. 20% leaves so short a
 * middle that small bumps in it read as bows of over 1 px: 2.48 px on an
 * 86 px run of the knot test logo that bows 0.08 px whole.
 */
const MIDDLE_TRIM = 0.1;

/**
 * px: how far a run's middle stands off the line between its ends, as two
 * readings agree on it: the bow of the whole run, and the bow of its middle
 * (MIDDLE_TRIM of its length left off each end), scaled to the run's length
 * as a circle's sagitta scales, with the square of the length. The smaller of
 * the two, or 0 where they bow opposite ways, so neither a hook at an end
 * (which the whole reads as bow) nor a bump in the middle (which the middle
 * reads as bow) counts (#91).
 */
export function steadyBow(pts: readonly Point[]): number {
  const L = fitLine(pts);
  const whole = bowAcross(pts, L);
  const ts = pts.map((p) => along(L, p));
  const lo = Math.min(...ts);
  const hi = Math.max(...ts);
  const trim = MIDDLE_TRIM * (hi - lo);
  const middle = pts.filter((_, i) => ts[i]! >= lo + trim && ts[i]! <= hi - trim);
  if (middle.length < 3) return 0;
  const mid = bowAcross(middle, L);
  if (!(mid.length > 0)) return 0;
  const scaled = mid.bow * (whole.length / mid.length) ** 2;
  return Math.sign(scaled) === Math.sign(whole.bow) ? Math.min(Math.abs(whole.bow), Math.abs(scaled)) : 0;
}

export const STRAIGHT_RUN = {
  /** px: every point within this of the run's line. */
  TOLERANCE: 2,
  /** px: shortest run, end to end. */
  MIN_LENGTH: 80,
  /** px: a run must bow less than a circle of this radius would over its length. */
  MIN_RADIUS: 1500,
  /** Points the search advances by. */
  STEP: 4,
};

export interface StraightRun {
  pts: Point[];
  line: Line;
  /** Extent along the line. */
  t0: number;
  t1: number;
  /** px: how far its middle stands off the line between its ends (steadyBow). */
  bow: number;
  /** Its own curve, the quadratic across its line its points follow, at its start, middle and end. */
  curve: [Point, Point, Point];
}

/** Whether every point lies within `tolerance` of the points' best-fit line. */
export function nearOwnLine(pts: readonly Point[], tolerance: number): boolean {
  const L = fitLine(pts);
  for (const p of pts) if (Math.abs(across(L, p)) > tolerance) return false;
  return true;
}

/** Whether points bow less than a circle of radius `minRadius` would over their length: under its sagitta, length² / 8r. */
export function flatEnough(pts: readonly Point[], minRadius: number): boolean {
  const b = bow(pts);
  return Math.abs(b.bow) <= (b.length * b.length) / (8 * minRadius);
}

/**
 * Splits a closed outline into maximal straight runs: stretches within 2 px
 * of their best-fit line, at least 80 px long, flatter than a circle of
 * radius 1,500 px (their bow under length² / 12,000, that circle's sagitta),
 * which keeps stretches of large arcs out.
 */
export function straightRuns(outline: readonly Point[], o = STRAIGHT_RUN): StraightRun[] {
  const n = outline.length;
  if (n < 3) return [];
  // Start from the point furthest from the middle (a corner on most shapes),
  // so no run is cut in two by where the outline happens to begin.
  let cx = 0;
  let cy = 0;
  for (const p of outline) {
    cx += p.x;
    cy += p.y;
  }
  cx /= n;
  cy /= n;
  let s0 = 0;
  let far = -1;
  outline.forEach((p, i) => {
    const d = (p.x - cx) ** 2 + (p.y - cy) ** 2;
    if (d > far) [far, s0] = [d, i];
  });
  const pts = [...outline.slice(s0), ...outline.slice(0, s0)];
  const span = (i: number, j: number) => pts.slice(i, j + 1);
  const fits = (i: number, j: number) => nearOwnLine(span(i, j), o.TOLERANCE);
  const runs: StraightRun[] = [];
  let i = 0;
  while (i < n - 1) {
    let j = Math.min(i + o.STEP, n - 1);
    if (!fits(i, j)) {
      i += o.STEP;
      continue;
    }
    while (j + o.STEP < n && fits(i, j + o.STEP)) j += o.STEP;
    while (j + 1 < n && fits(i, j + 1)) j++;
    const seg = span(i, j);
    const a = seg[0]!;
    const b = seg[seg.length - 1]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) >= o.MIN_LENGTH) {
      if (flatEnough(seg, o.MIN_RADIUS)) {
        const line = fitLine(seg);
        const ts = seg.map((p) => along(line, p));
        runs.push({ pts: seg, line, t0: Math.min(...ts), t1: Math.max(...ts), bow: steadyBow(seg), curve: runCurve(seg, line) });
      }
    }
    i = j + 1;
  }
  return runs;
}

export interface Circle {
  cx: number;
  cy: number;
  r: number;
  /** Largest distance of an outline point from the circle. */
  max: number;
}

/** Algebraic (Kåsa) circle fit, refined by a few Gauss–Newton steps on the geometric distance. */
export function fitCircle(pts: readonly Point[]): Circle {
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let sxz = 0;
  let syz = 0;
  let sz = 0;
  for (const { x, y } of pts) {
    const z = x * x + y * y;
    sx += x;
    sy += y;
    sxx += x * x;
    syy += y * y;
    sxy += x * y;
    sxz += x * z;
    syz += y * z;
    sz += z;
  }
  const [D, E, F] = solve3([sxx, sxy, sx, sxy, syy, sy, sx, sy, pts.length], [-sxz, -syz, -sz]);
  let cx = -D / 2;
  let cy = -E / 2;
  let r = Math.sqrt(Math.max(0, cx * cx + cy * cy - F));
  for (let it = 0; it < 10; it++) {
    // Minimise sum (|p - c| - r)^2.
    const JtJ = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const Jtr = [0, 0, 0];
    for (const p of pts) {
      const dx = p.x - cx;
      const dy = p.y - cy;
      const d = Math.hypot(dx, dy) || 1e-12;
      const res = d - r;
      const J = [-dx / d, -dy / d, -1];
      for (let a = 0; a < 3; a++) {
        Jtr[a]! += J[a]! * res;
        for (let b = 0; b < 3; b++) JtJ[a * 3 + b]! += J[a]! * J[b]!;
      }
    }
    const [ux, uy, ur] = solve3(JtJ, Jtr);
    cx -= ux;
    cy -= uy;
    r -= ur;
    if (Math.abs(ux) + Math.abs(uy) + Math.abs(ur) < 1e-9) break;
  }
  let max = 0;
  for (const p of pts) max = Math.max(max, Math.abs(Math.hypot(p.x - cx, p.y - cy) - r));
  return { cx, cy, r, max };
}

export const CIRCLE = {
  /** px: every outline point within this of the circle. */
  TOLERANCE: 2,
  /** px: smaller round outlines are too small to tell from other shapes. */
  MIN_RADIUS: 10,
  /**
   * Share of the way round its circle an outline must go to be one, in
   * circleBins' bins; the result must draw as much of a circle
   * (REAL_GEOMETRY.MIN_COVERAGE is this value). A thin strip along part of a
   * large circle lies within TOLERANCE of it but goes only part of the way
   * round, so it is no circle (#91).
   */
  MIN_COVERAGE: 0.9,
};

/** How many bins a circle's angle is counted in: one per degree, but none shorter than 1 px of the circle. */
export function circleBins(r: number): number {
  return Math.max(8, Math.min(360, Math.floor(2 * Math.PI * r)));
}

/** The bin of `bins` round circle c that point p lies in, seen from its centre. */
export function circleBin(c: { cx: number; cy: number }, p: Point, bins: number): number {
  return Math.min(bins - 1, Math.floor(((Math.atan2(p.y - c.cy, p.x - c.cx) + Math.PI) / (2 * Math.PI)) * bins));
}

/**
 * The share of circle c's bins a closed outline goes through. Every bin a
 * step between neighbouring points crosses (the shorter way round) counts, as
 * outlines along the original's edges are sampled more sparsely than a pixel.
 */
function roundShare(outline: readonly Point[], c: Circle): number {
  const n = circleBins(c.r);
  const covered = new Uint8Array(n);
  for (let i = 0; i < outline.length; i++) {
    const a = circleBin(c, outline[i]!, n);
    let d = (((circleBin(c, outline[(i + 1) % outline.length]!, n) - a) % n) + n) % n;
    let step = 1;
    if (d > n / 2) [d, step] = [n - d, -1];
    for (let k = 0; k <= d; k++) covered[(((a + step * k) % n) + n) % n] = 1;
  }
  let m = 0;
  for (const v of covered) m += v;
  return m / n;
}

/** The closed outline as a circle, when every point lies within TOLERANCE of one and it goes MIN_COVERAGE of the way round it. */
export function outlineCircle(outline: readonly Point[], o = CIRCLE): Circle | null {
  if (outline.length < 8) return null;
  const c = fitCircle(outline);
  return c.r >= o.MIN_RADIUS && c.max <= o.TOLERANCE && roundShare(outline, c) >= o.MIN_COVERAGE ? c : null;
}

/** A round part of an outline (roundParts): its circle, and how far round it the part goes. */
export interface RoundPart extends Circle {
  /** Radians: where the part begins on its circle, seen from the centre (as Math.atan2(y - cy, x - cx)). */
  start: number;
  /** Radians: how far round its circle the part goes from `start`, signed the way the outline runs. */
  turn: number;
}

/** Radians round a round part's circle, or an arc's, from its start to angle a (as RoundPart.start is), the way it turns: 0 up to 2π. */
export function intoPart(part: { start: number; turn: number }, a: number): number {
  const d = ((a - part.start) * Math.sign(part.turn)) % (2 * Math.PI);
  return d < 0 ? d + 2 * Math.PI : d;
}

/** The signed angle from a to b round centre c, the short way. */
function angleStep(c: { cx: number; cy: number }, a: Point, b: Point): number {
  const d = Math.atan2(b.y - c.cy, b.x - c.cx) - Math.atan2(a.y - c.cy, a.x - c.cx);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
}

/** Whether every point lies within `tolerance` of the ellipse fitted to them. */
function onOneEllipse(pts: readonly Point[], tolerance: number): boolean {
  const E = fitEllipse(pts);
  return !!E && pts.every((p) => {
    const q = ellipseNearest(E, p);
    return Math.hypot(q.x - p.x, q.y - p.y) <= tolerance;
  });
}

/** Outline points a round stretch is grown from, about a point per px: a quarter of the smallest circle's round. */
export function roundSeed(o = CIRCLE): number {
  return Math.max(8, Math.floor((Math.PI * o.MIN_RADIUS) / 2));
}

/**
 * The stretch of outline points from i to j, grown from the `seed` points
 * starting at s, each way while `fits(i, j)` holds it: by doubling steps,
 * then halving back to the last that fits, twice over. Null where the seed's
 * own points don't fit.
 */
export function growStretch(fits: (i: number, j: number) => boolean, s: number, seed: number): [number, number] | null {
  let lo = s;
  let hi = s + seed - 1;
  if (!fits(lo, hi)) return null;
  for (let round = 0; round < 2; round++) {
    let step = seed;
    let ok = hi;
    while (fits(lo, ok + step)) {
      ok += step;
      step *= 2;
    }
    let bad = ok + step;
    while (bad - ok > 1) {
      const m = (ok + bad) >> 1;
      if (fits(lo, m)) ok = m;
      else bad = m;
    }
    hi = ok;
    step = seed;
    ok = lo;
    while (fits(ok - step, hi)) {
      ok -= step;
      step *= 2;
    }
    bad = ok - step;
    while (ok - bad > 1) {
      const m = (ok + bad) >> 1;
      if (fits(m, hi)) ok = m;
      else bad = m;
    }
    lo = ok;
  }
  return [lo, hi];
}

/**
 * The round parts of a closed outline that is no circle: a circle's part that
 * runs on into another part, such as a keyhole's round end (#84). A round part
 * is a stretch of the outline within TOLERANCE of the circle fitted to it,
 * radius MIN_RADIUS or more, where
 * - past each end the outline runs on outside the circle (more than TOLERANCE
 *   out): another part is attached there. Where it turns inside the circle (a
 *   half disc's straight side, a C's outer edge at its cut, a notch), the
 *   circle is cut, and has no round part; and
 * - the circle goes more than half way round, by more than TOLERANCE of its
 *   length at each end, counted from where it really ends. The outline runs
 *   on along a line, and follows both the circle and the line for a while,
 *   and the circle ends midway along that, not where the outline leaves the
 *   TOLERANCE band about the circle: so a stadium's ends are half way round,
 *   and a C's inner edge goes round to its cut. The line is the outline's
 *   straight run (`runs`, straightRuns') that carries on across where the
 *   outline leaves the circle, as the check judges that run and fitting
 *   draws it; else the stretch past the end within TOLERANCE of one line,
 *   where that runs on a seed's length or more; else, where the outline turns
 *   again sooner (as at a thin C's cut), the straight stretch where it leaves
 *   the circle, up to the corner it turns at each way.
 * An outline within TOLERANCE of one ellipse has none: it is drawn as that
 * ellipse, and one near round is offered as a circle (suggest/round.ts). The
 * longest parts first, none overlapping another.
 */
export function roundParts(outline: readonly Point[], o = CIRCLE, runs: readonly StraightRun[] = straightRuns(outline)): RoundPart[] {
  const n = outline.length;
  const seed = roundSeed(o);
  if (n < 2 * seed || outlineCircle(outline, o) || onOneEllipse(outline, o.TOLERANCE)) return [];
  const at = (k: number) => outline[((k % n) + n) % n]!;
  const span = (i: number, j: number) => {
    const s: Point[] = [];
    for (let k = i; k <= j; k++) s.push(at(k));
    return s;
  };
  // A circle more than half way round holds two ends of a diameter, so none is wider than the outline.
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of outline) [x0, y0, x1, y1] = [Math.min(x0, p.x), Math.min(y0, p.y), Math.max(x1, p.x), Math.max(y1, p.y)];
  const widest = Math.hypot(x1 - x0, y1 - y0) / 2 + o.TOLERANCE;
  const fits = (i: number, j: number) => {
    if (j - i + 1 >= n) return false;
    const c = fitCircle(span(i, j));
    return c.max <= o.TOLERANCE && c.r <= widest;
  };
  // The stretch from i to j grown each way while one circle holds it within TOLERANCE.
  const grow = (s: number) => growStretch(fits, s, seed);
  const turnOf = (c: Circle, lo: number, hi: number) => {
    let t = 0;
    for (let k = lo + 1; k <= hi; k++) t += angleStep(c, at(k - 1), at(k));
    return t;
  };
  const seen = new Uint8Array(n);
  const mark = (lo: number, hi: number) => {
    for (let k = lo; k <= hi; k++) seen[((k % n) + n) % n] = 1;
  };
  // The round part grown from seed s, with the stretch it lies along; or null.
  const partFrom = (s: number): (RoundPart & { lo: number; hi: number }) | null => {
    let g = grow(s);
    if (!g) return null;
    // Grown from its own middle, a stretch that turns a quarter or more is no
    // longer held back by where its seed began. One that turns less is none:
    // from a seed on a round part, one circle holds it within TOLERANCE well
    // past a quarter turn.
    mark(g[0], g[1]);
    if (Math.abs(turnOf(fitCircle(span(g[0], g[1])), g[0], g[1])) < Math.PI / 2) return null;
    const again = grow((g[0] + g[1] - seed + 1) >> 1);
    if (again && again[1] - again[0] > g[1] - g[0]) g = again;
    // Settled to the points either way from its middle within TOLERANCE of the
    // circle fitted to them: growth stops short where a circle's fit sits just
    // over TOLERANCE for a while, as it can where the outline starts to leave.
    let [lo, hi] = g;
    for (let it = 0; it < 8; it++) {
      const c = fitCircle(span(lo, hi));
      const on = (k: number) => Math.abs(Math.hypot(at(k).x - c.cx, at(k).y - c.cy) - c.r) <= o.TOLERANCE;
      let a = (lo + hi) >> 1;
      let b = a;
      while (on(a - 1) && b - a + 2 < n) a--;
      while (on(b + 1) && b - a + 2 < n) b++;
      if (a === lo && b === hi) break;
      [lo, hi] = [a, b];
    }
    mark(lo, hi);
    const c = fitCircle(span(lo, hi));
    const turn = turnOf(c, lo, hi);
    if (c.r < o.MIN_RADIUS || Math.abs(turn) <= Math.PI) return null;
    const room = n - (hi - lo + 1);
    const off = (k: number) => Math.hypot(at(k).x - c.cx, at(k).y - c.cy) - c.r;
    // How far the stretch runs on past where its circle ends, from its end
    // `from` going `dir`: radians; or null where the outline turns inside.
    const past = (from: number, dir: 1 | -1): number | null => {
      let k = 1;
      while (k < room && off(from + dir * k) <= o.TOLERANCE) {
        if (off(from + dir * k) < -o.TOLERANCE) return null;
        k++;
      }
      if (k >= room) return null;
      // The line the outline runs on along: a straight run of the outline
      // that carries on across where it leaves the circle; else the stretch
      // from the end within TOLERANCE of one line, where that is a seed long
      // or more; else, where the outline turns again sooner (as at a thin C's
      // cut), the straight stretch where it leaves the circle, up to the
      // corner it turns at each way.
      const leaves = [at(from + dir * (k - 1)), at(from + dir * k)];
      const onRun = (r: StraightRun) => leaves.every((p) => Math.abs(across(r.line, p)) <= o.TOLERANCE && along(r.line, p) >= r.t0 && along(r.line, p) <= r.t1);
      const onto = runs.filter(onRun).sort((p, q) => q.t1 - q.t0 - (p.t1 - p.t0))[0];
      let L: Line;
      if (onto) L = onto.line;
      else {
        // The outline from a points back along the stretch to e points past its end.
        const run = (a: number, e: number) => Array.from({ length: a + e + 1 }, (_, j) => at(from + dir * (j - a)));
        const straight = (a: number, e: number) => {
          const q = run(a, e);
          const M = fitLine(q);
          return q.every((p) => Math.abs(across(M, p)) <= o.TOLERANCE);
        };
        // The longest n up to most for which ok(n) holds, from ok(from): by doubling steps from step, then halving back.
        const longest = (ok: (n: number) => boolean, most: number, from = 1, step = 1) => {
          let n = from;
          while (n + step <= most && ok(n + step)) {
            n += step;
            step *= 2;
          }
          let bad = Math.min(most + 1, n + step);
          while (bad - n > 1) {
            const m = (n + bad) >> 1;
            if (ok(m)) n = m;
            else bad = m;
          }
          return n;
        };
        // A line fitted across a corner tilts to hold both its sides, so a
        // stretch within TOLERANCE of one line can turn a short way round a
        // corner. The corner is the point furthest from the line through the
        // stretch's ends, where that is more than TOLERANCE off it: its index
        // from the end (negative back along the stretch), or null.
        const corner = (a: number, e: number) => {
          const q = run(a, e);
          const chord = fitLine([q[0]!, q[a + e]!]);
          let far = 0;
          q.forEach((p, j) => {
            if (Math.abs(across(chord, p)) > Math.abs(across(chord, q[far]!))) far = j;
          });
          return Math.abs(across(chord, q[far]!)) > o.TOLERANCE ? far - a : null;
        };
        const seedOn = Math.min(Math.max(k, seed), room - 1);
        if (straight(0, seedOn)) L = fitLine(run(0, longest((m) => straight(0, m), room - 1, seedOn, seed)));
        else {
          // Fewer points than a seed set no direction of their own: a line
          // fitted to them alone tilts round the corner they end at, as a
          // stroke's side does where it turns into an arm 5 px past the
          // circle. So on from the end as far as it stays straight, cut back
          // to the first corner; then back along the stretch the same way:
          // where a line runs on from a tangent, the stretch about the tangent
          // point lies along it too, and sets its direction. Two points always
          // lie on one line.
          let e = longest((m) => straight(0, m), room - 1);
          for (let bend = corner(0, e); bend !== null; bend = corner(0, e)) e = bend;
          let a = straight(1, e) ? longest((m) => straight(m, e), hi - lo) : 0;
          for (let bend = corner(a, e); bend !== null; bend = corner(a, e)) a = Math.max(0, -bend);
          L = fitLine(run(a, e));
        }
      }
      // The outline follows both the circle and the line for a stretch about
      // where one gives way to the other, as far either side of it as each
      // leaves the other's TOLERANCE band: past a tangent point the two part
      // with the square of the distance, past a crossing in proportion to it.
      // So the circle ends midway between where the outline leaves its band
      // (the stretch's end) and where, back along the stretch, it leaves the line's.
      let b = 0;
      while (b < hi - lo && Math.abs(across(L, at(from - dir * b))) <= o.TOLERANCE) b++;
      const meet = at(from - dir * Math.floor(b / 2));
      return Math.max(0, -angleStep(c, at(from), meet) * Math.sign(turn) * dir);
    };
    const hiPast = past(hi, 1);
    const loPast = hiPast === null ? null : past(lo, -1);
    if (hiPast === null || loPast === null) return null;
    // More than half way round, by more than TOLERANCE of its length at each end.
    const round = Math.abs(turn) - hiPast - loPast;
    if (round <= Math.PI + (2 * o.TOLERANCE) / c.r) return null;
    const first = at(lo);
    return { ...c, start: Math.atan2(first.y - c.cy, first.x - c.cx) + Math.sign(turn) * loPast, turn: Math.sign(turn) * round, lo, hi };
  };
  const parts: (RoundPart & { lo: number; hi: number })[] = [];
  for (let s = 0; s < n; s += seed >> 1) {
    const part = seen[s] ? null : partFrom(s);
    if (part) parts.push(part);
  }
  // The longest first: one overlapping a longer one is the same part grown from another seed.
  const kept: RoundPart[] = [];
  const own = new Uint8Array(n);
  for (const { lo, hi, ...part } of parts.sort((a, b) => b.hi - b.lo - (a.hi - a.lo))) {
    let clash = false;
    for (let k = lo; k <= hi && !clash; k++) clash = own[((k % n) + n) % n] === 1;
    if (!clash) {
      for (let k = lo; k <= hi; k++) own[((k % n) + n) % n] = 1;
      kept.push(part);
    }
  }
  return kept;
}
