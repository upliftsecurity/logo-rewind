// Solving (upliftsecurity/logo-rewind#7): a fit held to the accepted
// suggestions' constraints. The pieces a constraint names are found on the
// fit as phase 4 makes it from the shape-label map alone, so they don't
// depend on which other constraints hold. Each constrained piece lies on a
// line, circle or ellipse: one each, pieces a constraint makes one line,
// circle or ellipse sharing one, and every piece of one of #1's runs or
// circles sharing the run's. Directions, radii and centres the constraints
// tie are one value. Each line, circle and ellipse is the one that best fits
// its pieces' samples while the constraints hold: lines in closed form, each
// set of directions tied together from all their samples at once; circles and
// ellipses by least squares (Levenberg–Marquardt), the shared radii and
// centres solved with all of them. The knots at their ends move onto them:
// where two meet, to where they cross; next to a line or arc the fit drew
// itself, to where it crosses that; otherwise to the nearest point. The
// curves between are fitted again from the knots that moved (draw.ts).
import { IDENTITY, applyToPoint, invert, multiply } from '../model/matrix.ts';
import type { Constraint, Matrix, PieceRef, Point, SymmetryConstraint } from '../model/types.ts';
import { cross, dist, dot, ellipseNearest, fitCircle, fitEllipse, fitLine, intersectLines, lineProject, unit, type Circle, type Ellipse, type Line } from './curves.ts';
import type { BoundaryGraph } from './graph.ts';
import type { SmoothEnds } from './knots.ts';
import { FIT } from './params.ts';
import { between, type ChainWork, type Feature, type Knot, type Piece } from './work.ts';

export const SOLVE = {
  /** Label px: a piece reference's point lies at most this far from a sample of the piece it names. */
  REF_REACH: 3,
  /** Samples next to a corner left out of a constrained piece's fit: the pixels the corner rounds. */
  CORNER_SKIP: FIT.ARC_CORNER_SKIP,
  /** Label px: a knot slides at most this far along a line or arc the fit drew itself to stay on it. */
  SLIDE: 4 * FIT.CORNER_MOVE,
  /** The sine of the least angle at which a knot is moved to where a solved line crosses another line through it (20°). */
  CROSS: Math.sin((20 * Math.PI) / 180),
  /** Least-squares iterations at most. */
  ITERATIONS: 200,
};

/** Constraints that can't be held, or that name what the fit doesn't have; the message is shown to the user as it is. */
export class SolveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SolveError';
  }
}

/** A piece of the fit: piece `i` of chain `c`. */
export interface PieceAt {
  c: number;
  i: number;
}

/** What solving needs besides the fit: the constraints, in the order they are solved in. */
export interface SolveInput {
  constraints: readonly Constraint[];
  /** Labels of shapes no constraint may change: the lettering. */
  fixedLabels?: ReadonlySet<number>;
  /** A shape's name for messages, by label. */
  name?: (label: number) => string;
  /** Whether one shape is painted over another, hiding it there (symmetry.ts). */
  above?: (upper: number, lower: number) => boolean;
}

/** The piece of a chain that holds sample `k`. */
function pieceHolding(cw: ChainWork, k: number): number {
  const K = cw.knots.length;
  if (!K) return 0;
  for (let i = 0; i < cw.pieces.length; i++) {
    const p = cw.knots[i]!.k;
    const q = cw.knots[(i + 1) % K]!.k;
    if (q > p ? k >= p && k < q : k >= p || k < q) return i;
  }
  return cw.pieces.length - 1;
}

/** The samples of a piece, by index into its chain's. */
export function pieceSamples(cw: ChainWork, i: number): number[] {
  if (!cw.knots.length) return cw.samples.map((_, k) => k);
  return between(cw, cw.knots[i]!, cw.knots[(i + 1) % cw.knots.length]!);
}

/** A reference to piece `i` of chain `c`: its regions, and its middle sample in logo coordinates (`m` from map to logo). */
export function pieceRef(g: BoundaryGraph, work: ChainWork[], m: Matrix, c: number, i: number): PieceRef {
  const ch = g.chains[c]!;
  const idx = pieceSamples(work[c]!, i);
  const s = work[c]!.samples[idx.length ? idx[idx.length >> 1]! : 0]!;
  return { labels: [Math.min(ch.left, ch.right), Math.max(ch.left, ch.right)], at: { x: m[0] * s.x + m[2] * s.y + m[4], y: m[1] * s.x + m[3] * s.y + m[5] } };
}

/** The piece a reference names (`m` from map to logo), or a SolveError. */
export function resolvePiece(g: BoundaryGraph, work: ChainWork[], m: Matrix, ref: PieceRef): PieceAt {
  const det = m[0] * m[3] - m[1] * m[2];
  const x = ref.at.x - m[4];
  const y = ref.at.y - m[5];
  const at = { x: (m[3] * x - m[2] * y) / det, y: (-m[1] * x + m[0] * y) / det };
  const [a, b] = ref.labels;
  let best = { c: -1, k: -1, d: Infinity };
  g.chains.forEach((ch, c) => {
    if (!((ch.left === a && ch.right === b) || (ch.left === b && ch.right === a))) return;
    work[c]!.samples.forEach((p, k) => {
      const d = dist(p, at);
      if (d < best.d) best = { c, k, d };
    });
  });
  if (best.c < 0 || best.d > SOLVE.REF_REACH) {
    throw new SolveError(`The outline has changed: there is no edge between ${a ? `shape ${a}` : 'the background'} and shape ${b} at (${ref.at.x.toFixed(1)}, ${ref.at.y.toFixed(1)}).`);
  }
  return { c: best.c, i: pieceHolding(work[best.c]!, best.k) };
}

// ---------------------------------------------------------------------------
// Lines, circles and ellipses as curves through the plane

export type Prim = { kind: 'line'; line: Line } | { kind: 'circle'; circle: Circle } | { kind: 'ellipse'; ellipse: Ellipse };

/** An ellipse's frame at a point: its coordinates along the ellipse's axes. */
function ellipseFrame(E: Ellipse, p: Point): { u: number; v: number; cos: number; sin: number } {
  const cos = Math.cos(E.angle);
  const sin = Math.sin(E.angle);
  return { u: (p.x - E.cx) * cos + (p.y - E.cy) * sin, v: -(p.x - E.cx) * sin + (p.y - E.cy) * cos, cos, sin };
}

/** A point's signed distance from an ellipse: negative inside. */
function ellipseOffset(E: Ellipse, p: Point): number {
  const { u, v } = ellipseFrame(E, p);
  const d = dist(p, ellipseNearest(E, p));
  return (u / E.rx) ** 2 + (v / E.ry) ** 2 < 1 ? -d : d;
}

/** A curve's implicit function at p, zero on it, and its gradient. */
function implicit(P: Prim, p: Point): { f: number; gx: number; gy: number } {
  if (P.kind === 'line') {
    const L = P.line;
    return { f: -(p.x - L.cx) * L.dy + (p.y - L.cy) * L.dx, gx: -L.dy, gy: L.dx };
  }
  if (P.kind === 'circle') {
    const C = P.circle;
    const d = Math.hypot(p.x - C.cx, p.y - C.cy) || 1e-12;
    return { f: d - C.r, gx: (p.x - C.cx) / d, gy: (p.y - C.cy) / d };
  }
  const E = P.ellipse;
  const { u, v, cos, sin } = ellipseFrame(E, p);
  const q = Math.hypot(u / E.rx, v / E.ry) || 1e-12;
  const s = Math.sqrt(E.rx * E.ry);
  const du = (s * u) / (E.rx * E.rx * q);
  const dv = (s * v) / (E.ry * E.ry * q);
  return { f: s * (q - 1), gx: du * cos - dv * sin, gy: du * sin + dv * cos };
}

/** The point of a curve nearest p. */
export function project(P: Prim, p: Point): Point {
  if (P.kind === 'line') return lineProject(P.line, p);
  if (P.kind === 'circle') {
    const C = P.circle;
    const d = Math.hypot(p.x - C.cx, p.y - C.cy) || 1;
    return { x: C.cx + ((p.x - C.cx) * C.r) / d, y: C.cy + ((p.y - C.cy) * C.r) / d };
  }
  return ellipseNearest(P.ellipse, p);
}

/** Where two curves cross near p (Newton from p), or null where they don't, or only far off. */
function cross2(A: Prim, B: Prim, p: Point, reach: number): Point | null {
  let x = p;
  for (let it = 0; it < 60; it++) {
    const a = implicit(A, x);
    const b = implicit(B, x);
    const det = a.gx * b.gy - a.gy * b.gx;
    if (Math.abs(det) < 1e-9) return null;
    const dx = (-a.f * b.gy + b.f * a.gy) / det;
    const dy = (-a.gx * b.f + b.gx * a.f) / det;
    x = { x: x.x + dx, y: x.y + dy };
    if (dist(x, p) > reach) return null;
    if (Math.hypot(dx, dy) < 1e-13 * (1 + Math.abs(x.x) + Math.abs(x.y))) break;
  }
  // Settled onto both, as closely as floating point allows.
  return Math.abs(implicit(A, x).f) < 1e-7 && Math.abs(implicit(B, x).f) < 1e-7 ? x : null;
}

/** A curve's direction at p, on it. */
function tangentOf(P: Prim, p: Point): Point {
  const { gx, gy } = implicit(P, p);
  return unit({ x: -gy, y: gx });
}


// ---------------------------------------------------------------------------
// Isometries: matrices with an orthogonal linear part

/** A matrix within floating point's reach of the identity. */
function nearIdentity(t: Matrix): boolean {
  return Math.abs(t[0] - 1) < 1e-9 && Math.abs(t[1]) < 1e-9 && Math.abs(t[2]) < 1e-9 && Math.abs(t[3] - 1) < 1e-9 && Math.abs(t[4]) < 1e-6 && Math.abs(t[5]) < 1e-6;
}

/** A line, circle or ellipse mapped by an isometry. */
export function mapPrim(t: Matrix, P: Prim): Prim {
  if (nearIdentity(t) && t.every((v, i) => v === IDENTITY[i])) return P;
  if (P.kind === 'line') {
    const L = P.line;
    const c = applyToPoint(t, { x: L.cx, y: L.cy });
    return { kind: 'line', line: { cx: c.x, cy: c.y, dx: t[0] * L.dx + t[2] * L.dy, dy: t[1] * L.dx + t[3] * L.dy } };
  }
  if (P.kind === 'circle') {
    const c = applyToPoint(t, { x: P.circle.cx, y: P.circle.cy });
    return { kind: 'circle', circle: { cx: c.x, cy: c.y, r: P.circle.r } };
  }
  const E = P.ellipse;
  const c = applyToPoint(t, { x: E.cx, y: E.cy });
  let angle = Math.atan2(t[1] * Math.cos(E.angle) + t[3] * Math.sin(E.angle), t[0] * Math.cos(E.angle) + t[2] * Math.sin(E.angle));
  while (angle > Math.PI / 2) angle -= Math.PI;
  while (angle <= -Math.PI / 2) angle += Math.PI;
  return { kind: 'ellipse', ellipse: { cx: c.x, cy: c.y, rx: E.rx, ry: E.ry, angle } };
}

/** Degrees modulo 180, multiples of 45 made exact. */
function m180(v: number): number {
  let a = ((v % 180) + 180) % 180;
  const q = Math.round(a / 45) * 45;
  if (Math.abs(a - q) < 1e-7) a = q % 180;
  return a;
}

/** What an isometry does to directions: θ ↦ s θ + t (degrees, modulo 180). */
function dirMap(t: Matrix): { s: 1 | -1; t: number } {
  const s = t[0] * t[3] - t[1] * t[2] < 0 ? -1 : 1;
  // A turn by φ takes direction 0 to φ; a mirror across ψ takes 0 to 2ψ.
  return { s, t: m180((Math.atan2(t[1], t[0]) * 180) / Math.PI) };
}

/** The points an isometry leaves where they are: all, a line, a point, or none (a shift). */
type Fixed = { kind: 'plane' } | { kind: 'line'; at: Point; dir: Point } | { kind: 'point'; at: Point } | { kind: 'none' };

function fixedOf(t: Matrix): Fixed {
  if (nearIdentity(t)) return { kind: 'plane' };
  const det = t[0] * t[3] - t[1] * t[2];
  if (det < 0) {
    // A mirror: the line through e/2 along the direction it keeps.
    const ang = Math.atan2(t[1], t[0]) / 2;
    return { kind: 'line', at: { x: t[4] / 2, y: t[5] / 2 }, dir: { x: Math.cos(ang), y: Math.sin(ang) } };
  }
  // A turn: (I − L) c = e.
  const a = 1 - t[0];
  const b = -t[2];
  const c = -t[1];
  const d = 1 - t[3];
  const D = a * d - b * c;
  if (Math.abs(D) < 1e-12) return { kind: 'none' };
  return { kind: 'point', at: { x: (d * t[4] - b * t[5]) / D, y: (-c * t[4] + a * t[5]) / D } };
}

/** Where two sets of fixed points meet; null where they don't. */
function meet(a: Fixed, b: Fixed): Fixed | null {
  if (a.kind === 'none' || b.kind === 'none') return null;
  if (a.kind === 'plane') return b;
  if (b.kind === 'plane') return a;
  const onLine = (p: Point, L: { at: Point; dir: Point }) => Math.abs(-(p.x - L.at.x) * L.dir.y + (p.y - L.at.y) * L.dir.x) < 1e-6;
  if (a.kind === 'point') return b.kind === 'point' ? (dist(a.at, b.at) < 1e-6 ? a : null) : onLine(a.at, b) ? a : null;
  if (b.kind === 'point') return onLine(b.at, a) ? b : null;
  const x = intersectLines({ cx: a.at.x, cy: a.at.y, dx: a.dir.x, dy: a.dir.y }, { cx: b.at.x, cy: b.at.y, dx: b.dir.x, dy: b.dir.y });
  if (x) return { kind: 'point', at: x };
  return onLine(b.at, a) ? a : null;
}

// ---------------------------------------------------------------------------
// Union-find over isometries: each member is its root mapped by one

class IsoTies {
  private readonly parent = new Map<string, string>();
  private readonly toParent = new Map<string, Matrix>();
  /** Each root's isometries that leave it as it is, in its own frame. */
  readonly invariant = new Map<string, Matrix[]>();

  add(x: string): void {
    if (!this.parent.has(x)) {
      this.parent.set(x, x);
      this.toParent.set(x, IDENTITY);
    }
  }

  /** x's root, and the isometry taking the root onto x. */
  find(x: string): { root: string; T: Matrix } {
    this.add(x);
    let T = IDENTITY;
    let r = x;
    while (this.parent.get(r) !== r) {
      T = multiply(T, this.toParent.get(r)!);
      r = this.parent.get(r)!;
    }
    return { root: r, T };
  }

  /** Ties b to T applied to a. Where they are tied already, the root keeps the isometry the loop makes. */
  union(a: string, b: string, T: Matrix = IDENTITY): void {
    const A = this.find(a);
    const B = this.find(b);
    const V = multiply(invert(B.T), multiply(T, A.T));
    if (A.root === B.root) {
      if (!nearIdentity(V)) this.invariant.set(A.root, [...(this.invariant.get(A.root) ?? []), V]);
      return;
    }
    this.parent.set(B.root, A.root);
    this.toParent.set(B.root, V);
    const carried = (this.invariant.get(B.root) ?? []).map((W) => multiply(invert(V), multiply(W, V)));
    if (carried.length) this.invariant.set(A.root, [...(this.invariant.get(A.root) ?? []), ...carried]);
    this.invariant.delete(B.root);
  }
}

// ---------------------------------------------------------------------------
// Union-find over directions: each member's direction s θ + t from its root's θ (degrees, modulo 180)

class AngleTies {
  private readonly parent = new Map<string, string>();
  private readonly map = new Map<string, { s: 1 | -1; t: number }>();
  /** Each root's allowed directions, where they are held to some; none where free. */
  readonly options = new Map<string, number[]>();

  add(x: string): void {
    if (!this.parent.has(x)) {
      this.parent.set(x, x);
      this.map.set(x, { s: 1, t: 0 });
    }
  }

  find(x: string): { root: string; s: 1 | -1; t: number } {
    this.add(x);
    let s: 1 | -1 = 1;
    let t = 0;
    let r = x;
    while (this.parent.get(r) !== r) {
      const m = this.map.get(r)!;
      // dir(x) = s·dir(r) + t, dir(r) = m.s·dir(p) + m.t.
      t = m180(s * m.t + t);
      s = (s * m.s) as 1 | -1;
      r = this.parent.get(r)!;
    }
    return { root: r, s, t };
  }

  /** dir(b) = s·dir(a) + t; false where that can't hold with what holds already. */
  union(a: string, b: string, s: 1 | -1, t: number): boolean {
    const A = this.find(a);
    const B = this.find(b);
    // dir(rB) = sB(s(sA dir(rA) + tA) + t − tB).
    const S = (B.s * s * A.s) as 1 | -1;
    const T = m180(B.s * (s * A.t + t - B.t));
    if (A.root === B.root) {
      if (S === 1) return T === 0;
      // dir = −dir + T: dir is T/2 or T/2 + 90.
      return this.restrict(A.root, [m180(T / 2), m180(T / 2 + 90)]);
    }
    this.parent.set(B.root, A.root);
    this.map.set(B.root, { s: S, t: T });
    const had = this.options.get(B.root);
    this.options.delete(B.root);
    // dir(rA) = S(dir(rB) − T).
    return had ? this.restrict(A.root, had.map((v) => m180(S * (v - T)))) : true;
  }

  /** dir(x) is one of `angles`; false where none of them can hold. */
  restrict(x: string, angles: number[]): boolean {
    const { root, s, t } = this.find(x);
    const mine = [...new Set(angles.map((v) => m180(s * (v - t))))];
    const had = this.options.get(root);
    const next = had ? had.filter((v) => mine.includes(v)) : mine;
    this.options.set(root, next.sort((p, q) => p - q));
    return next.length > 0;
  }
}

/** Directions held exactly: each multiple of 45 degrees as an exact unit vector. */
const EXACT: Record<number, Point> = { 0: { x: 1, y: 0 }, 45: { x: Math.SQRT1_2, y: Math.SQRT1_2 }, 90: { x: 0, y: 1 }, 135: { x: -Math.SQRT1_2, y: Math.SQRT1_2 } };

/** A direction at s θ + t from the unit vector at θ, exact where θ is: t is a multiple of 90. */
function dirOf(base: Point, s: 1 | -1, t: number): Point {
  const v = s === 1 ? base : { x: base.x, y: -base.y };
  return t === 90 ? { x: -v.y, y: v.x } : v;
}

/** The vector a direction at s θ + t takes back to θ (the inverse of dirOf). */
function turnBack(v: Point, s: 1 | -1, t: number): Point {
  const w = t === 90 ? { x: v.y, y: -v.x } : v;
  return s === 1 ? w : { x: w.x, y: -w.y };
}

// ---------------------------------------------------------------------------
// Least squares

/** One curve's part in a least-squares problem: its samples, and each one's offset from it with the offset's gradient in the parameters it reads. */
interface Term {
  pts: Point[];
  deps: number[];
  /** The offset of p, given the parameters; fills `grad` (one per dep) when given. */
  offset(x: Float64Array, p: Point, grad: Float64Array | null): number;
}

/** Levenberg–Marquardt on the terms' squared offsets, from x, in place. */
function leastSquares(x: Float64Array, terms: Term[]): void {
  const n = x.length;
  const cost = (v: Float64Array) => {
    let s = 0;
    for (const t of terms) for (const p of t.pts) s += t.offset(v, p, null) ** 2;
    return s;
  };
  let lambda = 1e-3;
  let c0 = cost(x);
  for (let it = 0; it < SOLVE.ITERATIONS; it++) {
    const A = new Float64Array(n * n);
    const b = new Float64Array(n);
    for (const t of terms) {
      const grad = new Float64Array(t.deps.length);
      for (const p of t.pts) {
        const r = t.offset(x, p, grad);
        t.deps.forEach((i, a) => {
          b[i]! += grad[a]! * r;
          t.deps.forEach((j, c) => (A[i * n + j]! += grad[a]! * grad[c]!));
        });
      }
    }
    let moved = false;
    for (;;) {
      const M = Float64Array.from(A);
      for (let i = 0; i < n; i++) M[i * n + i]! += lambda * (A[i * n + i]! || 1);
      const step = solveLinear(M, b.map((v) => -v), n);
      const next = x.map((v, i) => v + step[i]!);
      const c1 = cost(next);
      if (c1 < c0) {
        const size = Math.max(...step.map(Math.abs));
        x.set(next);
        const settled = size < 1e-12 * (1 + Math.max(...x.map(Math.abs))) || c0 - c1 < 1e-15 * c0;
        c0 = c1;
        lambda = Math.max(lambda / 3, 1e-15);
        moved = !settled;
        break;
      }
      lambda *= 4;
      if (lambda > 1e12) break;
    }
    if (!moved) return;
  }
}

/** Solves M x = b (n×n, row-major) by Gaussian elimination with partial pivoting. */
function solveLinear(M: Float64Array, b: Float64Array, n: number): Float64Array {
  const a = Float64Array.from(M);
  const y = Float64Array.from(b);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r * n + i]!) > Math.abs(a[p * n + i]!)) p = r;
    if (p !== i) {
      for (let c = 0; c < n; c++) [a[i * n + c], a[p * n + c]] = [a[p * n + c]!, a[i * n + c]!];
      [y[i], y[p]] = [y[p]!, y[i]!];
    }
    const d = a[i * n + i]! || 1e-300;
    for (let r = i + 1; r < n; r++) {
      const f = a[r * n + i]! / d;
      if (!f) continue;
      for (let c = i; c < n; c++) a[r * n + c]! -= f * a[i * n + c]!;
      y[r]! -= f * y[i]!;
    }
  }
  const out = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i]!;
    for (let c = i + 1; c < n; c++) s -= a[i * n + c]! * out[c]!;
    out[i] = s / (a[i * n + i]! || 1e-300);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Solving

const key = (p: PieceAt) => `${p.c}:${p.i}`;
const unkey = (k: string): PieceAt => {
  const [c, i] = k.split(':').map(Number);
  return { c: c!, i: i! };
};
const byPiece = (a: string, b: string) => {
  const p = unkey(a);
  const q = unkey(b);
  return p.c - q.c || p.i - q.i;
};

type Shape = 'line' | 'circle' | 'ellipse';
const SHAPE_WORDS: Record<Shape, string> = { line: 'a straight line', circle: 'an arc', ellipse: 'an arc of an ellipse' };

/** A constrained line, circle or ellipse: the pieces on it, each that curve mapped by an isometry, their samples brought into its frame, and what it is solved to. */
interface Solved {
  shape: Shape;
  pieces: { key: string; T: Matrix }[];
  pts: Point[];
  /** Isometries that leave it as it is. */
  invariant: Matrix[];
  prim?: Prim;
}

/** A piece a constraint names: the piece `key` mapped by T (the identity, or a symmetry's map of the piece drawn once). */
export interface SolvePiece {
  key: string;
  T: Matrix;
}

/** A constraint on pieces (not a symmetry). */
export type PieceConstraint = Exclude<Constraint, SymmetryConstraint>;

/** What solving holds a fit to: constraints on pieces, pieces that are lines, arcs or ellipses besides, and ties between pieces through isometries. */
export interface SolveProblem {
  constraints: { constraint: PieceConstraint; pieces: SolvePiece[] }[];
  /** More pieces to hold on their own line, circle or ellipse, each the shape it is drawn as. */
  more?: string[];
  /** Pieces whose line, circle or ellipse is another's mapped by T: b = T(a) (a = b for one that T leaves as it is). */
  ties?: { a: string; b: string; T: Matrix }[];
  /** Junctions whose knots stay on a line (a symmetry's), sliding along it. */
  rails?: Map<number, Line>;
}

/**
 * Holds a fit to its constraints (see the top of this file), in place: the
 * constrained pieces lie on their solved lines, circles and ellipses, and
 * their knots on them. The fit's knots must be placed (positionKnots).
 * Returns the chains whose drawing changed, to be drawn again.
 */
export function applyConstraints(g: BoundaryGraph, work: ChainWork[], features: Feature[], smooth: SmoothEnds, m: Matrix, input: SolveInput): Set<number> {
  const name = input.name ?? ((l: number) => (l ? `shape ${l}` : 'the background'));
  const pieceConstraints = input.constraints.filter((c): c is PieceConstraint => c.kind !== 'mirror' && c.kind !== 'turn');
  const problem: SolveProblem = {
    constraints: pieceConstraints.map((constraint) => ({ constraint, pieces: constraint.pieces.map((r) => ({ key: key(resolvePiece(g, work, m, r)), T: IDENTITY })) })),
  };
  checkLettering(g, problem, input, name);
  return solveProblem(g, work, features, smooth, problem);
}

/** Refuses constraints that name a piece of lettering. */
export function checkLettering(g: BoundaryGraph, problem: SolveProblem, input: SolveInput, name: (label: number) => string): void {
  for (const { pieces } of problem.constraints) {
    for (const p of pieces) {
      const ch = g.chains[unkey(p.key).c]!;
      const fixed = [ch.left, ch.right].find((l) => input.fixedLabels?.has(l));
      if (fixed !== undefined) throw new SolveError(`${cap(name(fixed))} is lettering, which suggestions leave as it is.`);
    }
  }
}

/** Solves a problem on a fit, in place (applyConstraints). Returns the chains whose drawing changed. */
export function solveProblem(g: BoundaryGraph, work: ChainWork[], features: Feature[], smooth: SmoothEnds, problem: SolveProblem): Set<number> {
  const pieceOf = (k: string) => work[unkey(k).c]!.pieces[unkey(k).i]!;

  // Pieces on one curve: those a line, circle or ellipse constraint joins, every piece of a run or circle one of them draws, and pieces tied through isometries.
  const same = new IsoTies();
  const shapeOf = new Map<string, Shape>();
  const want = (k: string, s: Shape) => {
    const had = shapeOf.get(k);
    if (had && had !== s) throw new SolveError(`One stretch of outline can’t be both ${SHAPE_WORDS[had]} and ${SHAPE_WORDS[s]}.`);
    shapeOf.set(k, s);
  };
  const featurePieces = new Map<number, string[]>();
  work.forEach((cw, c) => cw.pieces.forEach((p, i) => p.kind === 'feature' && featurePieces.set(p.feature, [...(featurePieces.get(p.feature) ?? []), key({ c, i })])));
  const all = new Set<string>();
  const named = [...problem.constraints.flatMap((c) => c.pieces.map((p) => p.key)), ...(problem.more ?? []), ...(problem.ties ?? []).flatMap((t) => [t.a, t.b])];
  for (const k of named) {
    all.add(k);
    const p = pieceOf(k);
    if (p.kind === 'feature') for (const o of featurePieces.get(p.feature)!) all.add(o);
  }
  const sorted = [...all].sort(byPiece);
  for (const k of sorted) {
    same.add(k);
    const p = pieceOf(k);
    if (p.kind === 'feature') same.union(featurePieces.get(p.feature)![0]!, k);
  }
  for (const t of problem.ties ?? []) same.union(t.a, t.b, t.T);
  problem.constraints.forEach(({ constraint: con, pieces }) => {
    if (con.kind !== 'line' && con.kind !== 'circle' && con.kind !== 'ellipse') return;
    for (const p of pieces) {
      // The pieces as named are one curve: T_p(prim(p.key)) = T_0(prim(p0.key)).
      same.union(pieces[0]!.key, p.key, multiply(invert(p.T), pieces[0]!.T));
      want(p.key, con.kind);
    }
  });
  // The curves, each with its pieces in chain order.
  const members = new Map<string, string[]>();
  for (const k of sorted) {
    const { root } = same.find(k);
    members.set(root, [...(members.get(root) ?? []), k]);
  }
  const curves: Solved[] = [];
  const curveOf = new Map<string, number>();
  for (const [root, pieces] of [...members].sort((a, b) => byPiece(a[1][0]!, b[1][0]!))) {
    const wanted = new Set(pieces.map((k) => shapeOf.get(k)).filter((s): s is Shape => !!s));
    if (wanted.size > 1) throw new SolveError(`One stretch of outline can’t be both ${[...wanted].map((s) => SHAPE_WORDS[s]).join(' and ')}.`);
    let shape = [...wanted][0];
    if (!shape) {
      const kinds = new Set(pieces.map((k) => drawnShape(pieceOf(k))));
      if (kinds.size !== 1 || kinds.has(null)) throw new SolveError('A stretch drawn as curves has to be made a line, an arc or an ellipse before it can be held to anything else.');
      shape = [...kinds][0]!;
    }
    const placed = pieces.map((k) => ({ key: k, T: same.find(k).T }));
    const pts: Point[] = [];
    // Each piece's samples, brought into the curve's own frame.
    const back = (T: Matrix, ps: Point[]) => (T.every((v, i) => v === IDENTITY[i]) ? ps : ps.map((p) => applyToPoint(invert(T), p)));
    for (const { key: k, T } of placed) pts.push(...back(T, fitSamples(work[unkey(k).c]!, unkey(k).i)));
    // Too few to fit: a line through its ends, where it has no samples of its own.
    if (pts.length < 2) for (const { key: k, T } of placed) pts.push(...back(T, ends(work[unkey(k).c]!, unkey(k).i)));
    if (shape !== 'line' && pts.length < 6) throw new SolveError(`A stretch of outline this short can’t be made ${SHAPE_WORDS[shape]}.`);
    pieces.forEach((k) => curveOf.set(k, curves.length));
    curves.push({ shape, pieces: placed, pts, invariant: same.invariant.get(root) ?? [] });
  }

  // Directions, radii and centres tied together: the ties first, then the directions lines are held to.
  const directions = new AngleTies();
  const radii = new IsoTies();
  const centres = new IsoTies();
  const at = (p: SolvePiece) => {
    const n = curveOf.get(p.key)!;
    const T = multiply(p.T, curves[n]!.pieces.find((x) => x.key === p.key)!.T);
    return { n, T, d: dirMap(T) };
  };
  const need = (ns: number[], ok: Shape[], what: string) => {
    for (const n of ns) if (!ok.includes(curves[n]!.shape)) throw new SolveError(`Only ${what} can be held to that, and one of these is ${SHAPE_WORDS[curves[n]!.shape]}.`);
  };
  problem.constraints.forEach(({ constraint: con, pieces }) => {
    const ps = pieces.map(at);
    const ns = [...new Set(ps.map((p) => p.n))];
    const id = (n: number) => String(n);
    if (con.kind === 'parallel' || con.kind === 'perpendicular' || con.kind === 'direction') need(ns, ['line'], 'lines');
    if (con.kind === 'perpendicular' && (ps.length !== 2 || (ps[0]!.n === ps[1]!.n && ps[0]!.d.s === ps[1]!.d.s && ps[0]!.d.t === ps[1]!.d.t))) throw new SolveError('A right angle is between two different lines.');
    if (con.kind === 'parallel' || con.kind === 'perpendicular') {
      const a = ps[0]!;
      for (const b of ps.slice(1)) {
        // s_b dir(n_b) + t_b = s_a dir(n_a) + t_a (+ 90): dir(n_b) = s_b (s_a dir(n_a) + t_a + turn − t_b).
        const turn = con.kind === 'perpendicular' ? 90 : 0;
        if (!directions.union(id(a.n), id(b.n), (b.d.s * a.d.s) as 1 | -1, m180(b.d.s * (a.d.t + turn - b.d.t)))) throw new SolveError('These lines can’t be both parallel and at a right angle.');
      }
    } else if (con.kind === 'direction') {
      for (const p of ps) if (!directions.restrict(id(p.n), [m180(p.d.s * (con.angle - p.d.t))])) throw new SolveError('These lines can’t run in both of those directions at once.');
    } else if (con.kind === 'radius') {
      need(ns, ['circle'], 'arcs and circles');
      for (const n of ns) radii.union(id(ns[0]!), id(n));
    } else if (con.kind === 'centre') {
      need(ns, ['circle', 'ellipse'], 'arcs, circles and ellipses');
      // T_p(centre(n_p)) = T_a(centre(n_a)): centre(n_p) = T_p⁻¹ T_a centre(n_a).
      const a = ps[0]!;
      for (const p of ps) centres.union(id(a.n), id(p.n), multiply(invert(p.T), a.T));
    }
  });
  // What a curve's own symmetries ask: a line along or across a mirror's line, or through a turn's centre; a centre on the mirror's line, or at the turn's centre.
  curves.forEach((cv, n) => {
    for (const U of cv.invariant) {
      const d = dirMap(U);
      if (cv.shape === 'line') {
        if (d.s === -1 && !directions.restrict(String(n), [m180(d.t / 2), m180(d.t / 2 + 90)])) throw new SolveError('These lines can’t run in both of those directions at once.');
        if (d.s === 1 && d.t !== 0) throw new SolveError('A straight line can’t be turned a quarter turn onto itself.');
      } else {
        centres.union(String(n), String(n), U);
        if (cv.shape === 'ellipse' && d.s === 1 && d.t === 90) throw new SolveError('Only a circle can be turned a quarter turn onto itself.');
      }
    }
  });

  solveLines(curves, directions);
  solveRound(curves, radii, centres);
  return place(g, work, features, smooth, curves, problem.rails);
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** The shape a piece is drawn as, or null for curves. */
function drawnShape(p: Piece): Shape | null {
  if (p.kind === 'ellipse') return 'ellipse';
  // A stub of a few pixel edges between corners is a line with no fitted line of its own (knots.ts).
  if (p.line || p.kind === 'line') return 'line';
  if (p.circle && p.kind !== 'curve') return 'circle';
  return null;
}

/** A piece's ends: its knots, or its first and last samples. */
function ends(cw: ChainWork, i: number): Point[] {
  if (!cw.knots.length) return [cw.samples[0]!, cw.samples[cw.samples.length - 1]!];
  return [cw.knots[i]!.pos, cw.knots[(i + 1) % cw.knots.length]!.pos];
}

/** A piece's samples a curve is fitted to: without its fades, where it has more, and the few a corner rounds at either end. */
function fitSamples(cw: ChainWork, i: number): Point[] {
  let idx = pieceSamples(cw, i);
  const hard = idx.filter((k) => !cw.fade[k]);
  if (hard.length >= 3) idx = hard;
  if (cw.knots.length) {
    const K = cw.knots.length;
    const skip = Math.min(SOLVE.CORNER_SKIP, Math.floor((idx.length - 3) / 2));
    if (skip > 0) {
      const lo = cw.knots[i]!.corner ? skip : 0;
      const hi = cw.knots[(i + 1) % K]!.corner ? skip : 0;
      idx = idx.slice(lo, idx.length - hi);
    }
  }
  return idx.map((k) => cw.samples[k]!);
}

/** Where a line is held through a point: a half turn's centre, or along a mirror's line when it runs along it. */
function lineAnchor(cv: Solved, angle: number): Point | null {
  let at: Point | null = null;
  for (const U of cv.invariant) {
    const d = dirMap(U);
    const f = fixedOf(U);
    let p: Point | null = null;
    if (d.s === 1 && f.kind === 'point') p = f.at;
    else if (f.kind === 'line' && m180((Math.atan2(f.dir.y, f.dir.x) * 180) / Math.PI) === angle) p = f.at;
    if (!p) continue;
    if (at && Math.abs(-(p.x - at.x) * Math.sin((angle * Math.PI) / 180) + (p.y - at.y) * Math.cos((angle * Math.PI) / 180)) > 1e-6) {
      throw new SolveError('A straight line can’t lie on both of those lines.');
    }
    at ??= p;
  }
  return at;
}

const centroid = (pts: Point[]) => ({ x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length });

/**
 * Each line through its own samples' centre (or the point a symmetry holds
 * it through), in the direction its tied set best fits, or the one it is
 * held to; of two a mirror allows, the one that fits best.
 */
function solveLines(curves: Solved[], directions: AngleTies): void {
  const lines = curves.map((c, n) => ({ c, n })).filter(({ c }) => c.shape === 'line');
  const sets = new Map<string, { n: number; s: 1 | -1; t: number }[]>();
  for (const { n } of lines) {
    const { root, s, t } = directions.find(String(n));
    sets.set(root, [...(sets.get(root) ?? []), { n, s, t }]);
  }
  for (const [root, list] of sets) {
    const options = directions.options.get(root);
    // The lines at a held direction θ (exact), and how far their samples lie off them.
    const at = (theta: number) => {
      let cost = 0;
      const out = list.map(({ n, s, t }) => {
        const a = m180(s * theta + t);
        const d = EXACT[a] ?? { x: Math.cos((a * Math.PI) / 180), y: Math.sin((a * Math.PI) / 180) };
        const pts = curves[n]!.pts;
        const c = lineAnchor(curves[n]!, a) ?? centroid(pts);
        for (const p of pts) cost += (-(p.x - c.x) * d.y + (p.y - c.y) * d.x) ** 2;
        return { n, line: { cx: c.x, cy: c.y, dx: d.x, dy: d.y } };
      });
      return { out, cost };
    };
    let chosen: { n: number; line: Line }[];
    if (options) {
      let best: ReturnType<typeof at> | null = null;
      for (const theta of options) {
        const r = at(theta);
        if (!best || r.cost < best.cost) best = r;
      }
      chosen = best!.out;
    } else {
      let base: Point;
      const anchorOf = (n: number) => lineAnchor(curves[n]!, -1) ?? centroid(curves[n]!.pts);
      if (list.length === 1 && !curves[list[0]!.n]!.invariant.length) {
        const L = fitLine(curves[list[0]!.n]!.pts);
        base = { x: L.dx, y: L.dy };
      } else {
        let sxx = 0;
        let syy = 0;
        let sxy = 0;
        for (const { n, s, t } of list) {
          const pts = curves[n]!.pts;
          const c = anchorOf(n);
          for (const p of pts) {
            // Turned back by the line's map from the set's direction.
            const v = turnBack({ x: p.x - c.x, y: p.y - c.y }, s, t);
            sxx += v.x * v.x;
            syy += v.y * v.y;
            sxy += v.x * v.y;
          }
        }
        const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
        base = { x: Math.cos(th), y: Math.sin(th) };
      }
      chosen = list.map(({ n, s, t }) => {
        const d = dirOf(base, s, t);
        const c = anchorOf(n);
        return { n, line: { cx: c.x, cy: c.y, dx: d.x, dy: d.y } };
      });
    }
    for (const { n, line } of chosen) curves[n]!.prim = { kind: 'line', line };
  }
}

/** The circles and ellipses, by least squares, with each tied radius and centre one value, and each centre where its symmetries hold it. */
function solveRound(curves: Solved[], radii: IsoTies, centres: IsoTies): void {
  const round = curves.map((c, n) => ({ c, n })).filter(({ c }) => c.shape !== 'line');
  if (!round.length) return;
  // Starting values: each curve fitted alone.
  const start = new Map<number, Prim>();
  for (const { c, n } of round) {
    if (c.shape === 'circle') start.set(n, { kind: 'circle', circle: fitCircle(c.pts) });
    else {
      const E = fitEllipse(c.pts);
      if (!E) throw new SolveError('These stretches of outline don’t lie on one ellipse.');
      start.set(n, { kind: 'ellipse', ellipse: E });
    }
  }
  const groups = (list: { n: number }[], ties: IsoTies) => {
    const out = new Map<string, number[]>();
    for (const { n } of list) {
      const { root } = ties.find(String(n));
      out.set(root, [...(out.get(root) ?? []), n]);
    }
    return out;
  };
  const centreOf = (P: Prim) => (P.kind === 'circle' ? { x: P.circle.cx, y: P.circle.cy } : P.kind === 'ellipse' ? { x: P.ellipse.cx, y: P.ellipse.cy } : { x: 0, y: 0 });
  // The parameters: each tied set of centres' point (free, along a line, or fixed), a radius for each tied set of radii, and each ellipse's own axes and turn.
  const x: number[] = [];
  const centreAt = new Map<string, { i: number; fixed: Fixed }>();
  for (const [root, ns] of groups(round, centres)) {
    let fixed: Fixed | null = { kind: 'plane' };
    for (const U of centres.invariant.get(root) ?? []) fixed = fixed && meet(fixed, fixedOf(U));
    if (!fixed || fixed.kind === 'none') throw new SolveError('These arcs can’t have one centre where their symmetries put it.');
    // Each member's centre in the root's frame, averaged.
    const own = ns.map((n) => applyToPoint(invert(centres.find(String(n)).T), centreOf(start.get(n)!)));
    const mean = { x: own.reduce((a, p) => a + p.x, 0) / own.length, y: own.reduce((a, p) => a + p.y, 0) / own.length };
    centreAt.set(root, { i: x.length, fixed });
    if (fixed.kind === 'plane') x.push(mean.x, mean.y);
    else if (fixed.kind === 'line') x.push((mean.x - fixed.at.x) * fixed.dir.x + (mean.y - fixed.at.y) * fixed.dir.y);
  }
  const radiusAt = new Map<string, number>();
  for (const [root, ns] of groups(round.filter(({ c }) => c.shape === 'circle'), radii)) {
    radiusAt.set(root, x.length);
    x.push(ns.reduce((a, n) => a + (start.get(n) as { circle: Circle }).circle.r, 0) / ns.length);
  }
  // An ellipse a mirror leaves as it is has an axis along the mirror's line or across it: the one nearer its own fit.
  const heldAngle = new Map<number, number>();
  const axesAt = new Map<number, number>();
  for (const { c, n } of round) {
    if (c.shape !== 'ellipse') continue;
    const E = (start.get(n) as { ellipse: Ellipse }).ellipse;
    const mirror = c.invariant.find((U) => dirMap(U).s === -1);
    if (mirror) {
      const psi = (dirMap(mirror).t / 2) * (Math.PI / 180);
      const options = [psi, psi + Math.PI / 2];
      const off = (a: number) => Math.abs(Math.sin(a - E.angle));
      heldAngle.set(n, off(options[0]!) <= off(options[1]!) ? options[0]! : options[1]!);
    }
    axesAt.set(n, x.length);
    x.push(E.rx, E.ry, heldAngle.get(n) ?? E.angle);
  }
  /** A curve's centre from the parameters, and its gradient (2×k, row-major) in the parameters it reads. */
  const centreParams = (n: number) => {
    const { root, T } = centres.find(String(n));
    const { i, fixed } = centreAt.get(root)!;
    const deps = fixed.kind === 'plane' ? [i, i + 1] : fixed.kind === 'line' ? [i] : [];
    const at = (v: Float64Array): Point => {
      const q = fixed.kind === 'plane' ? { x: v[i]!, y: v[i + 1]! } : fixed.kind === 'line' ? { x: fixed.at.x + fixed.dir.x * v[i]!, y: fixed.at.y + fixed.dir.y * v[i]! } : fixed.kind === 'point' ? fixed.at : { x: 0, y: 0 };
      return applyToPoint(T, q);
    };
    // d(centre)/d(param): T's linear part times the point's own derivative.
    const jac = fixed.kind === 'plane' ? [T[0], T[2], T[1], T[3]] : fixed.kind === 'line' ? [T[0] * fixed.dir.x + T[2] * fixed.dir.y, T[1] * fixed.dir.x + T[3] * fixed.dir.y] : [];
    return { deps, at, jac };
  };
  const terms: Term[] = round.map(({ c, n }) => {
    const C = centreParams(n);
    if (c.shape === 'circle') {
      const ri = radiusAt.get(radii.find(String(n)).root)!;
      const k = C.deps.length;
      return {
        pts: c.pts,
        deps: [...C.deps, ri],
        offset: (v, p, grad) => {
          const q = C.at(v);
          const dx = p.x - q.x;
          const dy = p.y - q.y;
          const d = Math.hypot(dx, dy) || 1e-12;
          if (grad) {
            // −unit(p − c) · d(centre)/d(param).
            for (let a = 0; a < k; a++) grad[a] = -((dx / d) * C.jac[a]! + (dy / d) * C.jac[k + a]!);
            grad[k] = -1;
          }
          return d - v[ri]!;
        },
      };
    }
    const ai = axesAt.get(n)!;
    const held = heldAngle.has(n);
    const deps = [...C.deps, ai, ai + 1, ...(held ? [] : [ai + 2])];
    const at = (v: Float64Array): Ellipse => {
      const q = C.at(v);
      return { cx: q.x, cy: q.y, rx: Math.abs(v[ai]!), ry: Math.abs(v[ai + 1]!), angle: v[ai + 2]! };
    };
    return {
      pts: c.pts,
      deps,
      offset: (v, p, grad) => {
        const f = ellipseOffset(at(v), p);
        if (grad) {
          const w = Float64Array.from(v);
          deps.forEach((i, a) => {
            const h = 1e-6 * Math.max(1, Math.abs(v[i]!));
            w[i] = v[i]! + h;
            const up = ellipseOffset(at(w), p);
            w[i] = v[i]! - h;
            const down = ellipseOffset(at(w), p);
            w[i] = v[i]!;
            grad[a] = (up - down) / (2 * h);
          });
        }
        return f;
      },
    };
  });
  const v = Float64Array.from(x);
  if (v.length) leastSquares(v, terms);
  for (const { c, n } of round) {
    const q = centreParams(n).at(v);
    if (c.shape === 'circle') {
      const ri = radiusAt.get(radii.find(String(n)).root)!;
      c.prim = { kind: 'circle', circle: { cx: q.x, cy: q.y, r: Math.abs(v[ri]!) } };
      continue;
    }
    const ai = axesAt.get(n)!;
    let rx = Math.abs(v[ai]!);
    let ry = Math.abs(v[ai + 1]!);
    let angle = v[ai + 2]!;
    // The x-axis the longer, turned less than a quarter turn either way, as fitEllipse gives it.
    if (rx < ry) {
      [rx, ry] = [ry, rx];
      angle += Math.PI / 2;
    }
    while (angle > Math.PI / 2) angle -= Math.PI;
    while (angle <= -Math.PI / 2) angle += Math.PI;
    c.prim = { kind: 'ellipse', ellipse: { cx: q.x, cy: q.y, rx, ry, angle } };
  }
}

/**
 * The constrained pieces on their curves (each mapped as tied), and the knots
 * at their ends moved onto them (see the top of this file), with the
 * directions curves leave them in. A knot at a junction with a rail stays on
 * it. Returns the chains whose drawing changed.
 */
function place(g: BoundaryGraph, work: ChainWork[], features: Feature[], smooth: SmoothEnds, curves: Solved[], rails?: Map<number, Line>): Set<number> {
  const dirty = new Set<number>();
  // Each piece's own line, circle or ellipse, and which curve and image it is.
  const primOf = new Map<Piece, { prim: Prim; id: string }>();
  curves.forEach((cv, n) => {
    // Pieces the same image of the curve draw one run; each image its own.
    const images: Matrix[] = [];
    const imageOf = (T: Matrix) => {
      const i = images.findIndex((U) => nearIdentity(multiply(invert(U), T)));
      if (i >= 0) return i;
      images.push(T);
      return images.length - 1;
    };
    const runOf = new Map<number, number>();
    if (cv.prim!.kind === 'line') {
      const byImage = new Map<number, string[]>();
      for (const { key: k, T } of cv.pieces) byImage.set(imageOf(T), [...(byImage.get(imageOf(T)) ?? []), k]);
      for (const [img, ks] of byImage) {
        if (ks.length < 2) continue;
        // A run of several lines is drawn as one line.
        const feature = ks.map((k) => work[unkey(k).c]!.pieces[unkey(k).i]!).find((p) => p.kind === 'feature' && p.line)?.feature;
        runOf.set(img, img === 0 && feature !== undefined ? feature : features.length + n + curves.length * img);
      }
    }
    for (const { key: k, T } of cv.pieces) {
      const { c, i } = unkey(k);
      const piece = work[c]!.pieces[i]!;
      const feature = piece.kind === 'feature' ? features[piece.feature] : undefined;
      const P = mapPrim(T, cv.prim!);
      if (P.kind === 'line') {
        piece.kind = feature?.kind === 'line' ? 'feature' : 'line';
        piece.line = P.line;
        piece.circle = null;
        delete piece.ellipse;
      } else if (P.kind === 'circle') {
        piece.kind = feature?.kind === 'circle' ? 'feature' : 'arc';
        piece.line = null;
        piece.circle = P.circle;
        delete piece.ellipse;
      } else {
        piece.kind = 'ellipse';
        piece.line = null;
        piece.circle = null;
        piece.ellipse = P.ellipse;
      }
      piece.fixed = n;
      const img = imageOf(T);
      const run = runOf.get(img);
      if (run !== undefined) piece.run = run;
      primOf.set(piece, { prim: P, id: `${n}:${img}` });
      dirty.add(c);
    }
  });

  // What meets at each knot: at a junction, every chain's piece that ends there.
  interface Meeting {
    at: Point;
    fixed: Map<string, Prim>;
    free: Prim[];
    through: Point | null;
    knots: { c: number; knot: Knot; fixed: Prim | undefined }[];
  }
  const meetings = new Map<string, Meeting>();
  work.forEach((cw, c) => {
    const K = cw.knots.length;
    const closed = g.chains[c]!.closed;
    cw.knots.forEach((knot, i) => {
      const id = knot.junction >= 0 ? `j${knot.junction}` : `k${c}:${i}`;
      const e: Meeting = meetings.get(id) ?? { at: knot.pos, fixed: new Map(), free: [], through: null, knots: [] };
      meetings.set(id, e);
      const before = closed || i > 0 ? cw.pieces[(i - 1 + K) % K] : undefined;
      const after = i < cw.pieces.length ? cw.pieces[i] : undefined;
      let own: Prim | undefined;
      for (const piece of [before, after]) {
        if (!piece) continue;
        const f = primOf.get(piece);
        if (f) {
          own ??= f.prim;
          if (!e.fixed.has(f.id)) e.fixed.set(f.id, f.prim);
        } else if (piece.line) e.free.push({ kind: 'line', line: piece.line });
        else if (piece.circle && piece.kind !== 'curve') e.free.push({ kind: 'circle', circle: piece.circle });
        else if (!knot.corner && knot.tangent) e.through = knot.tangent;
      }
      e.knots.push({ c, knot, fixed: own });
    });
  });
  for (const [id, e] of meetings) {
    const rail = id.startsWith('j') ? rails?.get(Number(id.slice(1))) : undefined;
    if (!e.fixed.size) continue;
    const prims = [...e.fixed.values()];
    let to: Point | null = null;
    // How far the knot may move to where they cross: further the further they moved from it.
    const reach = SOLVE.SLIDE + 2 * Math.max(...prims.map((P) => dist(e.at, project(P, e.at))));
    if (rail) {
      // On a symmetry's line: where the curve crosses it.
      to = cross2(prims[0]!, { kind: 'line', line: rail }, e.at, reach) ?? lineProject(rail, project(prims[0]!, e.at));
    } else if (prims.length >= 2) {
      // Where two cross; where they don't near it (arcs either side of a cusp's point, or the two
      // sides of a band that meet at its tip), halfway between them, joined to each by a straight step (draw.ts).
      to = cross2(prims[0]!, prims[1]!, e.at, reach);
      if (!to) {
        const a = project(prims[0]!, e.at);
        const b = project(prims[1]!, e.at);
        to = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }
    } else {
      const P = prims[0]!;
      const along = e.through ? [{ kind: 'line' as const, line: { cx: e.at.x, cy: e.at.y, dx: e.through.x, dy: e.through.y } }] : [];
      // Two lines that run nearly one way cross anywhere along them: not there. (A line and an arc that meet nearly so touch, where they cross.)
      const across = (F: Prim) => P.kind !== 'line' || F.kind !== 'line' || Math.abs(cross(tangentOf(P, e.at), tangentOf(F, e.at))) >= SOLVE.CROSS;
      for (const F of [...e.free, ...along]) {
        if (!across(F)) continue;
        to = cross2(P, F, e.at, SOLVE.SLIDE);
        if (to) break;
      }
      to ??= project(P, e.at);
    }
    for (const { c, knot, fixed } of e.knots) {
      if (knot.pos.x !== to.x || knot.pos.y !== to.y) dirty.add(c);
      knot.pos = to;
      // A curve leaves a constrained piece in its direction.
      if (fixed !== undefined && !knot.corner && knot.tangent) {
        const t = tangentOf(fixed, to);
        knot.tangent = dot(t, knot.tangent) >= 0 ? t : { x: -t.x, y: -t.y };
        dirty.add(c);
      }
    }
  }
  // Where an outline passes a junction smoothly, a curve on the far side of it from a constrained piece leaves in the same direction.
  const endKnot = (k: string): { c: number; knot: Knot } | undefined => {
    const [c, which] = k.split(':');
    const ks = work[Number(c)]!.knots;
    const knot = which === 'start' ? ks[0] : ks[ks.length - 1];
    return knot && knot.junction >= 0 ? { c: Number(c), knot } : undefined;
  };
  const besideFixed = (c: number, knot: Knot) => {
    const cw = work[c]!;
    const i = cw.knots.indexOf(knot);
    const K = cw.knots.length;
    const closed = g.chains[c]!.closed;
    return [closed || i > 0 ? cw.pieces[(i - 1 + K) % K] : undefined, i < cw.pieces.length ? cw.pieces[i] : undefined].some((p) => p?.fixed !== undefined);
  };
  for (const { a, b, flip } of smooth.pairs) {
    const A = endKnot(a);
    const B = endKnot(b);
    if (!A || !B || A.knot.corner || B.knot.corner || !A.knot.tangent || !B.knot.tangent) continue;
    const fa = besideFixed(A.c, A.knot);
    const fb = besideFixed(B.c, B.knot);
    if (fa === fb) continue;
    const [from, to] = fa ? [A, B] : [B, A];
    to.knot.tangent = flip ? { x: -from.knot.tangent!.x, y: -from.knot.tangent!.y } : from.knot.tangent;
    dirty.add(to.c);
  }
  return dirty;
}
