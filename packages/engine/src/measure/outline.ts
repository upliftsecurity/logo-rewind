// Outlines of the shapes in a label map, and the straight runs and circles in
// them, following phase 0's defect analysis (experiments/phase-0/lib/geometry.mjs).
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
  const fits = (i: number, j: number) => {
    const seg = span(i, j);
    const L = fitLine(seg);
    for (const p of seg) if (Math.abs(across(L, p)) > o.TOLERANCE) return false;
    return true;
  };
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
      const bw = bow(seg);
      if (Math.abs(bw.bow) <= (bw.length * bw.length) / (8 * o.MIN_RADIUS)) {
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
