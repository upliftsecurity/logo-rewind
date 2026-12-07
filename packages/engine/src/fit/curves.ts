// The curves fitting draws with, and fitting them to points: straight lines,
// circles, and cubic Béziers with given end directions (Schneider's method,
// "An Algorithm for Automatically Fitting Digitized Curves", Graphics Gems,
// 1990).
import type { Point } from '../model/types.ts';

export const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a: Point, s: number): Point => ({ x: a.x * s, y: a.y * s });
export const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
export const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const unit = (a: Point): Point => {
  const l = Math.hypot(a.x, a.y);
  return l > 0 ? { x: a.x / l, y: a.y / l } : { x: 1, y: 0 };
};

export interface Cubic {
  p0: Point;
  c1: Point;
  c2: Point;
  p3: Point;
}

export function cubicAt(c: Cubic, t: number): Point {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const d = 3 * mt * t * t;
  const e = t * t * t;
  return { x: a * c.p0.x + b * c.c1.x + d * c.c2.x + e * c.p3.x, y: a * c.p0.y + b * c.c1.y + d * c.c2.y + e * c.p3.y };
}

function cubicD1(c: Cubic, t: number): Point {
  const mt = 1 - t;
  const a = 3 * mt * mt;
  const b = 6 * mt * t;
  const d = 3 * t * t;
  return {
    x: a * (c.c1.x - c.p0.x) + b * (c.c2.x - c.c1.x) + d * (c.p3.x - c.c2.x),
    y: a * (c.c1.y - c.p0.y) + b * (c.c2.y - c.c1.y) + d * (c.p3.y - c.c2.y),
  };
}

function cubicD2(c: Cubic, t: number): Point {
  const mt = 1 - t;
  return {
    x: 6 * mt * (c.c2.x - 2 * c.c1.x + c.p0.x) + 6 * t * (c.p3.x - 2 * c.c2.x + c.c1.x),
    y: 6 * mt * (c.c2.y - 2 * c.c1.y + c.p0.y) + 6 * t * (c.p3.y - 2 * c.c2.y + c.c1.y),
  };
}

/** A straight line: a point on it and its unit direction. */
export interface Line {
  cx: number;
  cy: number;
  dx: number;
  dy: number;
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
  return { cx, cy, dx: Math.cos(th), dy: Math.sin(th) };
}

/** Signed distance of a point from a line (positive to the line's right, y down). */
export const lineOffset = (l: Line, p: Point) => -(p.x - l.cx) * l.dy + (p.y - l.cy) * l.dx;
export const lineAlong = (l: Line, p: Point) => (p.x - l.cx) * l.dx + (p.y - l.cy) * l.dy;
export const lineProject = (l: Line, p: Point): Point => {
  const t = lineAlong(l, p);
  return { x: l.cx + l.dx * t, y: l.cy + l.dy * t };
};

/** Where two lines cross, or null when they are within about a degree of parallel. */
export function intersectLines(a: Line, b: Line): Point | null {
  const den = a.dx * b.dy - a.dy * b.dx;
  if (Math.abs(den) < 0.02) return null;
  const t = ((b.cx - a.cx) * b.dy - (b.cy - a.cy) * b.dx) / den;
  return { x: a.cx + a.dx * t, y: a.cy + a.dy * t };
}

export interface Circle {
  cx: number;
  cy: number;
  r: number;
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
 * Circles sharing one centre, each through its own set of points: an
 * algebraic start (the sets' own fits, centres averaged), then Gauss–Newton
 * steps on the geometric distance. One set is an ordinary circle fit.
 */
export function fitConcentric(sets: readonly (readonly Point[])[]): { cx: number; cy: number; radii: number[] } {
  let cx = 0;
  let cy = 0;
  let n = 0;
  const radii: number[] = [];
  for (const pts of sets) {
    const c = kasa(pts);
    cx += c.cx * pts.length;
    cy += c.cy * pts.length;
    n += pts.length;
  }
  cx /= n;
  cy /= n;
  for (const pts of sets) {
    let r = 0;
    for (const p of pts) r += Math.hypot(p.x - cx, p.y - cy);
    radii.push(r / pts.length);
  }
  const k = sets.length;
  for (let it = 0; it < 20; it++) {
    // Unknowns: cx, cy, r_0..r_{k-1}. Normal equations J^T J u = J^T res.
    const size = 2 + k;
    const JtJ = new Float64Array(size * size);
    const Jtr = new Float64Array(size);
    sets.forEach((pts, s) => {
      for (const p of pts) {
        const dx = p.x - cx;
        const dy = p.y - cy;
        const d = Math.hypot(dx, dy) || 1e-12;
        const res = d - radii[s]!;
        const J = new Map<number, number>([
          [0, -dx / d],
          [1, -dy / d],
          [2 + s, -1],
        ]);
        for (const [a, ja] of J) {
          Jtr[a]! += ja * res;
          for (const [b, jb] of J) JtJ[a * size + b]! += ja * jb;
        }
      }
    });
    const u = solveDense(JtJ, Jtr, size);
    cx -= u[0]!;
    cy -= u[1]!;
    for (let s = 0; s < k; s++) radii[s]! -= u[2 + s]!;
    let step = 0;
    for (const v of u) step += Math.abs(v);
    if (step < 1e-9) break;
  }
  return { cx, cy, radii };
}

function solveDense(A: Float64Array, b: Float64Array, n: number): Float64Array {
  const m = new Float64Array(n * (n + 1));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) m[i * (n + 1) + j] = A[i * n + j]!;
    m[i * (n + 1) + n] = b[i]!;
  }
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r * (n + 1) + i]!) > Math.abs(m[p * (n + 1) + i]!)) p = r;
    if (p !== i) for (let c = 0; c <= n; c++) [m[i * (n + 1) + c], m[p * (n + 1) + c]] = [m[p * (n + 1) + c]!, m[i * (n + 1) + c]!];
    const piv = m[i * (n + 1) + i]! || 1e-12;
    for (let r = i + 1; r < n; r++) {
      const f = m[r * (n + 1) + i]! / piv;
      if (f) for (let c = i; c <= n; c++) m[r * (n + 1) + c]! -= f * m[i * (n + 1) + c]!;
    }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = m[i * (n + 1) + n]!;
    for (let c = i + 1; c < n; c++) s -= m[i * (n + 1) + c]! * x[c]!;
    x[i] = s / (m[i * (n + 1) + i]! || 1e-12);
  }
  return x;
}

function kasa(pts: readonly Point[]): Circle {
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
  const cx = -D / 2;
  const cy = -E / 2;
  return { cx, cy, r: Math.sqrt(Math.max(0, cx * cx + cy * cy - F)) };
}

export function fitCircle(pts: readonly Point[]): Circle {
  const { cx, cy, radii } = fitConcentric([pts]);
  return { cx, cy, r: radii[0]! };
}

export const circleOffset = (c: Circle, p: Point) => Math.hypot(p.x - c.cx, p.y - c.cy) - c.r;
export const circleProject = (c: Circle, p: Point): Point => {
  const d = Math.hypot(p.x - c.cx, p.y - c.cy) || 1;
  return { x: c.cx + ((p.x - c.cx) * c.r) / d, y: c.cy + ((p.y - c.cy) * c.r) / d };
};

/**
 * The two handles by least squares, the ends fixed: a handle with a given
 * direction (unit, pointing into the curve) only sets its length; a free
 * one (null) sets both coordinates.
 */
function handles(pts: readonly Point[], u: readonly number[], p0: Point, p3: Point, t1: Point | null, t2: Point | null): [Point, Point] {
  const n1 = t1 ? 1 : 2;
  const n = n1 + (t2 ? 1 : 2);
  const A = new Float64Array(n * n);
  const B = new Float64Array(n);
  const col = new Float64Array(n);
  for (let i = 0; i < pts.length; i++) {
    const t = u[i]!;
    const mt = 1 - t;
    const b0 = mt * mt * mt;
    const b1 = 3 * mt * mt * t;
    const b2 = 3 * mt * t * t;
    const b3 = t * t * t;
    // Whatever the unknowns leave: the ends, and a given handle's start.
    const base = add(scale(p0, b0 + (t1 ? b1 : 0)), scale(p3, b3 + (t2 ? b2 : 0)));
    const r = sub(pts[i]!, base);
    for (const axis of [0, 1] as const) {
      col.fill(0);
      if (t1) col[0] = b1 * (axis ? t1.y : t1.x);
      else col[axis] = b1;
      if (t2) col[n1] = b2 * (axis ? t2.y : t2.x);
      else col[n1 + axis] = b2;
      const rv = axis ? r.y : r.x;
      for (let j = 0; j < n; j++) {
        B[j]! += col[j]! * rv;
        for (let k = 0; k < n; k++) A[j * n + k]! += col[j]! * col[k]!;
      }
    }
  }
  const chord = dist(p0, p3);
  const fallback = (t: Point | null, from: Point, to: Point) => (t ? add(from, scale(t, chord / 3)) : add(from, scale(sub(to, from), 1 / 3)));
  let det = 1;
  if (n === 2) det = A[0]! * A[3]! - A[1]! * A[2]!;
  if (Math.abs(det) < 1e-12 || pts.length < n) return [fallback(t1, p0, p3), fallback(t2, p3, p0)];
  const x = solveDense(A, B, n);
  const c1 = t1 ? add(p0, scale(t1, x[0]!)) : { x: x[0]!, y: x[1]! };
  const c2 = t2 ? add(p3, scale(t2, x[n1]!)) : { x: x[n1]!, y: x[n1 + 1]! };
  // A handle pointing backwards, or reaching past 1.5 chords, would loop: fall back.
  const bad1 = t1 ? x[0]! < 1e-6 * chord : false;
  const bad2 = t2 ? x[n1]! < 1e-6 * chord : false;
  const long = (c: Point, at: Point) => dist(c, at) > 1.5 * chord;
  return [bad1 || long(c1, p0) ? fallback(t1, p0, p3) : c1, bad2 || long(c2, p3) ? fallback(t2, p3, p0) : c2];
}

/** Chord-length parameters for points between two ends. */
function chordParams(pts: readonly Point[], p0: Point, p3: Point): number[] {
  const u: number[] = [];
  let s = 0;
  let prev = p0;
  for (const p of pts) {
    s += dist(prev, p);
    u.push(s);
    prev = p;
  }
  s += dist(prev, p3);
  return u.map((v) => v / (s || 1));
}

function newtonStep(c: Cubic, p: Point, t: number): number {
  const q = sub(cubicAt(c, t), p);
  const d1 = cubicD1(c, t);
  const d2 = cubicD2(c, t);
  const num = dot(q, d1);
  const den = dot(d1, d1) + dot(q, d2);
  if (Math.abs(den) < 1e-12) return t;
  return Math.min(1, Math.max(0, t - num / den));
}

export interface CubicFit {
  cubic: Cubic;
  /** Largest distance of a point from the curve, as a share of that point's tolerance. */
  error: number;
  /** Which point is furthest. */
  worst: number;
}

/**
 * The cubic from p0 to p3 closest to the points in between, leaving p0 along
 * t1 and arriving at p3 along −t2 (both unit, t2 pointing back into the
 * curve); a null direction is free. Its handles stay within 1.5 times the
 * chord, so it can't loop. Its error is each point's distance as a share of
 * its tolerance.
 */
export function fitCubic(pts: readonly Point[], p0: Point, p3: Point, t1: Point | null, t2: Point | null, tol: readonly number[], iterations = 6): CubicFit {
  let u = chordParams(pts, p0, p3);
  let best: CubicFit | null = null;
  for (let it = 0; it <= iterations; it++) {
    const [c1, c2] = handles(pts, u, p0, p3, t1, t2);
    const cubic = { p0, c1, c2, p3 };
    const res = errorOf(cubic, pts, u, tol);
    if (!best || res.error < best.error) best = res;
    if (it < iterations) u = u.map((t, i) => newtonStep(cubic, pts[i]!, t));
  }
  return best!;
}

/** The cubic's largest distance from the points, each at the parameter nearest it (refined from `u`). */
function errorOf(cubic: Cubic, pts: readonly Point[], u: readonly number[], tol: readonly number[]): CubicFit {
  let error = 0;
  let worst = 0;
  for (let i = 0; i < pts.length; i++) {
    let t = u[i]!;
    t = newtonStep(cubic, pts[i]!, t);
    t = newtonStep(cubic, pts[i]!, t);
    const d = dist(cubicAt(cubic, t), pts[i]!) / tol[i]!;
    if (d > error) {
      error = d;
      worst = i;
    }
  }
  return { cubic, error, worst };
}

/**
 * The direction of a run of points at one end (`atEnd` false: the first
 * point; true: the last), from a quadratic fitted to them by arc length:
 * its slope there.
 */
export function endTangent(pts: readonly Point[], atEnd: boolean): Point {
  const p = atEnd ? pts.slice().reverse() : pts;
  if (p.length < 3) return unit(sub(p[p.length - 1]!, p[0]!));
  const s: number[] = [0];
  for (let i = 1; i < p.length; i++) s.push(s[i - 1]! + dist(p[i]!, p[i - 1]!));
  const fit = (coord: (q: Point) => number) => {
    // Least squares a + b s + c s².
    const A = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const B = [0, 0, 0];
    for (let i = 0; i < p.length; i++) {
      const f = [1, s[i]!, s[i]! * s[i]!];
      for (let a = 0; a < 3; a++) {
        B[a]! += f[a]! * coord(p[i]!);
        for (let b = 0; b < 3; b++) A[a * 3 + b]! += f[a]! * f[b]!;
      }
    }
    return solve3(A, B)[1];
  };
  const t = unit({ x: fit((q) => q.x), y: fit((q) => q.y) });
  return atEnd ? scale(t, -1) : t;
}

/** The direction through the middle point of an odd run of points, from a quadratic fitted by arc length. */
export function midTangent(pts: readonly Point[]): Point {
  const mid = (pts.length - 1) >> 1;
  const s: number[] = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1]! + dist(pts[i]!, pts[i - 1]!));
  const s0 = s[mid]!;
  const fit = (coord: (q: Point) => number) => {
    const A = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    const B = [0, 0, 0];
    for (let i = 0; i < pts.length; i++) {
      const v = s[i]! - s0;
      const f = [1, v, v * v];
      for (let a = 0; a < 3; a++) {
        B[a]! += f[a]! * coord(pts[i]!);
        for (let b = 0; b < 3; b++) A[a * 3 + b]! += f[a]! * f[b]!;
      }
    }
    return solve3(A, B)[1];
  };
  return unit({ x: fit((q) => q.x), y: fit((q) => q.y) });
}

/** Distance from a point to a segment. */
export function toSegment(p: Point, a: Point, b: Point): number {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  return dist(p, { x: a.x + ab.x * t, y: a.y + ab.y * t });
}

/** The angle a run of points sweeps round a circle's centre, signed. */
export function sweepThrough(C: Circle, pts: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = Math.atan2(pts[i - 1]!.y - C.cy, pts[i - 1]!.x - C.cx);
    const b = Math.atan2(pts[i]!.y - C.cy, pts[i]!.x - C.cx);
    let d = b - a;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    total += d;
  }
  return total;
}

/** Where two circles cross, nearest a point, or null when they don't. */
export function intersectCircles(a: Circle, b: Circle, near: Point): Point | null {
  const d = Math.hypot(b.cx - a.cx, b.cy - a.cy);
  if (d < 1e-9 || d > a.r + b.r || d < Math.abs(a.r - b.r)) return null;
  const along = (a.r * a.r - b.r * b.r + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, a.r * a.r - along * along));
  const ux = (b.cx - a.cx) / d;
  const uy = (b.cy - a.cy) / d;
  const mx = a.cx + ux * along;
  const my = a.cy + uy * along;
  const p = { x: mx - uy * h, y: my + ux * h };
  const q = { x: mx + uy * h, y: my - ux * h };
  return dist(p, near) <= dist(q, near) ? p : q;
}

/** Where a line crosses a circle, nearest a point, or null when it doesn't. */
export function intersectLineCircle(L: Line, C: Circle, near: Point): Point | null {
  const t0 = (C.cx - L.cx) * L.dx + (C.cy - L.cy) * L.dy;
  const foot = { x: L.cx + L.dx * t0, y: L.cy + L.dy * t0 };
  const h2 = C.r * C.r - (foot.x - C.cx) ** 2 - (foot.y - C.cy) ** 2;
  if (h2 < 0) return null;
  const h = Math.sqrt(h2);
  const p = { x: foot.x - L.dx * h, y: foot.y - L.dy * h };
  const q = { x: foot.x + L.dx * h, y: foot.y + L.dy * h };
  return dist(p, near) <= dist(q, near) ? p : q;
}

/** An ellipse: centre, semi-axes, and the turn of its x-axis in radians (clockwise on screen). */
export interface Ellipse {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  angle: number;
}

/** The real roots of x³ + a x² + b x + c. */
function cubicRoots(a: number, b: number, c: number): number[] {
  const q = (a * a - 3 * b) / 9;
  const r = (2 * a * a * a - 9 * a * b + 27 * c) / 54;
  if (r * r < q * q * q) {
    const t = Math.acos(Math.max(-1, Math.min(1, r / Math.sqrt(q * q * q))));
    const m = -2 * Math.sqrt(q);
    return [m * Math.cos(t / 3) - a / 3, m * Math.cos((t + 2 * Math.PI) / 3) - a / 3, m * Math.cos((t - 2 * Math.PI) / 3) - a / 3];
  }
  const A = -Math.sign(r) * Math.cbrt(Math.abs(r) + Math.sqrt(r * r - q * q * q));
  const B = A ? q / A : 0;
  return [A + B - a / 3];
}

/**
 * The ellipse through points by direct least squares (Fitzgibbon, Pilu and
 * Fisher; Halíř and Flusser's stable form), or null when they fit none.
 */
export function fitEllipse(pts: readonly Point[]): Ellipse | null {
  if (pts.length < 6) return null;
  // Centre and scale for conditioning.
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= pts.length;
  my /= pts.length;
  let sc = 0;
  for (const p of pts) sc = Math.max(sc, Math.abs(p.x - mx), Math.abs(p.y - my));
  if (!sc) return null;
  const S1 = new Float64Array(9);
  const S2 = new Float64Array(9);
  const S3 = new Float64Array(9);
  for (const p of pts) {
    const x = (p.x - mx) / sc;
    const y = (p.y - my) / sc;
    const d1 = [x * x, x * y, y * y];
    const d2 = [x, y, 1];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        S1[i * 3 + j]! += d1[i]! * d1[j]!;
        S2[i * 3 + j]! += d1[i]! * d2[j]!;
        S3[i * 3 + j]! += d2[i]! * d2[j]!;
      }
    }
  }
  const inv3 = (m: Float64Array): Float64Array | null => {
    const [a, b, c, d, e, f, g, h, i] = m as unknown as number[];
    const A = e! * i! - f! * h!;
    const B = -(d! * i! - f! * g!);
    const C = d! * h! - e! * g!;
    const det = a! * A + b! * B + c! * C;
    if (Math.abs(det) < 1e-15) return null;
    return Float64Array.from([A, -(b! * i! - c! * h!), b! * f! - c! * e!, B, a! * i! - c! * g!, -(a! * f! - c! * d!), C, -(a! * h! - b! * g!), a! * e! - b! * d!].map((v) => v / det));
  };
  const S3i = inv3(S3);
  if (!S3i) return null;
  // T = −S3⁻¹ S2ᵀ (3×3); M = S1 + S2 T.
  const T = new Float64Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) T[i * 3 + j]! -= S3i[i * 3 + k]! * S2[j * 3 + k]!;
  const M = Float64Array.from(S1);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) M[i * 3 + j]! += S2[i * 3 + k]! * T[k * 3 + j]!;
  // Premultiply by the constraint's inverse: rows (M2/2, −M1, M0/2).
  const N = Float64Array.from([M[6]! / 2, M[7]! / 2, M[8]! / 2, -M[3]!, -M[4]!, -M[5]!, M[0]! / 2, M[1]! / 2, M[2]! / 2]);
  // Eigenvalues: roots of det(N − λI).
  const tr = N[0]! + N[4]! + N[8]!;
  const minors = N[0]! * N[4]! - N[1]! * N[3]! + N[0]! * N[8]! - N[2]! * N[6]! + N[4]! * N[8]! - N[5]! * N[7]!;
  const det = N[0]! * (N[4]! * N[8]! - N[5]! * N[7]!) - N[1]! * (N[3]! * N[8]! - N[5]! * N[6]!) + N[2]! * (N[3]! * N[7]! - N[4]! * N[6]!);
  let best: number[] | null = null;
  for (const l of cubicRoots(-tr, minors, -det)) {
    // Eigenvector: cross product of two rows of N − λI.
    const r0 = [N[0]! - l, N[1]!, N[2]!];
    const r1 = [N[3]!, N[4]! - l, N[5]!];
    const r2 = [N[6]!, N[7]!, N[8]! - l];
    const cand = [
      [r0[1]! * r1[2]! - r0[2]! * r1[1]!, r0[2]! * r1[0]! - r0[0]! * r1[2]!, r0[0]! * r1[1]! - r0[1]! * r1[0]!],
      [r0[1]! * r2[2]! - r0[2]! * r2[1]!, r0[2]! * r2[0]! - r0[0]! * r2[2]!, r0[0]! * r2[1]! - r0[1]! * r2[0]!],
      [r1[1]! * r2[2]! - r1[2]! * r2[1]!, r1[2]! * r2[0]! - r1[0]! * r2[2]!, r1[0]! * r2[1]! - r1[1]! * r2[0]!],
    ].sort((u, v) => Math.hypot(...v) - Math.hypot(...u))[0]!;
    if (4 * cand[0]! * cand[2]! - cand[1]! * cand[1]! > 0) best = cand;
  }
  if (!best) return null;
  const a2 = [0, 1, 2].map((i) => T[i * 3]! * best![0]! + T[i * 3 + 1]! * best![1]! + T[i * 3 + 2]! * best![2]!);
  // Conic A x² + B xy + C y² + D x + E y + F = 0, in the scaled coordinates.
  const [A, B, C] = best as [number, number, number];
  const [D, E, F] = a2 as [number, number, number];
  const den = B * B - 4 * A * C;
  if (den >= 0) return null;
  const x0 = (2 * C * D - B * E) / den;
  const y0 = (2 * A * E - B * D) / den;
  const F0 = A * x0 * x0 + B * x0 * y0 + C * y0 * y0 + D * x0 + E * y0 + F;
  const angle = 0.5 * Math.atan2(B, A - C);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const Ap = A * cos * cos + B * cos * sin + C * sin * sin;
  const Cp = A * sin * sin - B * cos * sin + C * cos * cos;
  if (-F0 / Ap <= 0 || -F0 / Cp <= 0) return null;
  let rx = Math.sqrt(-F0 / Ap) * sc;
  let ry = Math.sqrt(-F0 / Cp) * sc;
  let turn = angle;
  // The x-axis the longer, turned less than a quarter turn either way.
  if (rx < ry) {
    [rx, ry] = [ry, rx];
    turn += Math.PI / 2;
  }
  while (turn > Math.PI / 2) turn -= Math.PI;
  while (turn <= -Math.PI / 2) turn += Math.PI;
  return { cx: x0 * sc + mx, cy: y0 * sc + my, rx, ry, angle: turn };
}

/** A point's distance from an ellipse (Newton on the nearest point's parameter). */
export function ellipseDistance(e: Ellipse, p: Point): number {
  const cos = Math.cos(e.angle);
  const sin = Math.sin(e.angle);
  const u = (p.x - e.cx) * cos + (p.y - e.cy) * sin;
  const v = -(p.x - e.cx) * sin + (p.y - e.cy) * cos;
  let t = Math.atan2(e.rx * v, e.ry * u);
  for (let it = 0; it < 8; it++) {
    const ct = Math.cos(t);
    const st = Math.sin(t);
    const f = (e.rx * e.rx - e.ry * e.ry) * st * ct - u * e.rx * st + v * e.ry * ct;
    const df = (e.rx * e.rx - e.ry * e.ry) * (ct * ct - st * st) - u * e.rx * ct - v * e.ry * st;
    if (Math.abs(df) < 1e-12) break;
    t -= f / df;
  }
  return Math.hypot(u - e.rx * Math.cos(t), v - e.ry * Math.sin(t));
}

/** The point at parameter t on an ellipse. */
export function ellipseAt(e: Ellipse, t: number): Point {
  const cos = Math.cos(e.angle);
  const sin = Math.sin(e.angle);
  const u = e.rx * Math.cos(t);
  const v = e.ry * Math.sin(t);
  return { x: e.cx + u * cos - v * sin, y: e.cy + u * sin + v * cos };
}

/** The point of an ellipse nearest p (Newton on its parameter, as ellipseDistance). */
export function ellipseNearest(E: Ellipse, p: Point): Point {
  const cos = Math.cos(E.angle);
  const sin = Math.sin(E.angle);
  const u = (p.x - E.cx) * cos + (p.y - E.cy) * sin;
  const v = -(p.x - E.cx) * sin + (p.y - E.cy) * cos;
  let t = Math.atan2(E.rx * v, E.ry * u);
  for (let it = 0; it < 30; it++) {
    const ct = Math.cos(t);
    const st = Math.sin(t);
    const f = (E.rx * E.rx - E.ry * E.ry) * st * ct - u * E.rx * st + v * E.ry * ct;
    const df = (E.rx * E.rx - E.ry * E.ry) * (ct * ct - st * st) - u * E.rx * ct - v * E.ry * st;
    if (Math.abs(df) < 1e-15) break;
    const dt = f / df;
    t -= dt;
    if (Math.abs(dt) < 1e-15) break;
  }
  const a = E.rx * Math.cos(t);
  const b = E.ry * Math.sin(t);
  return { x: E.cx + a * cos - b * sin, y: E.cy + a * sin + b * cos };
}
