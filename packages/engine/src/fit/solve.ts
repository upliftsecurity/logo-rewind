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
// itself, to where it crosses that; otherwise to the nearest point. A curve
// beside a knot that moved carries the move along its outline, easing back
// onto its own pixels, and is fitted again from the knot (draw.ts).
import { IDENTITY, applyToPoint, invert, multiply } from '../model/matrix.ts';
import type { CentredConstraint, Constraint, Matrix, MissingGapConstraint, PaintConstraint, PieceRef, Point, SymmetryConstraint } from '../model/types.ts';
import { holdCorners } from './corners.ts';
import { cross, dist, dot, ellipseAt, ellipseNearest, fitCircle, fitEllipse, fitLine, intersectLines, lineProject, unit, type Circle, type Ellipse, type Line } from './curves.ts';
import type { BoundaryGraph } from './graph.ts';
import type { SmoothEnds } from './knots.ts';
import { FIT } from './params.ts';
import type { ChainDrawing } from './draw.ts';
import { followDrawing, holdCurveWidths, measurePair, pieceDrawing, type DrawnPieces, type HeldStretch, type Side } from './widths.ts';
import { between, type ChainWork, type Feature, type Knot, type Piece } from './work.ts';

export const SOLVE = {
  /** Label px: a piece reference's point lies at most this far from a sample of the piece it names. */
  REF_REACH: 3,
  /** Samples next to a corner left out of a constrained piece's fit: the pixels the corner rounds. */
  CORNER_SKIP: FIT.ARC_CORNER_SKIP,
  /** Label px: a knot slides this far along a line or arc the fit drew itself to stay on it, and twice as far as its solved curve moved from it besides. */
  SLIDE: 4 * FIT.CORNER_MOVE,
  /** The sine of the least angle at which a knot is moved to where a solved line crosses another line through it (20°). */
  CROSS: Math.sin((20 * Math.PI) / 180),
  /** A curve beside a knot solving moved carries the move back onto its own pixels over this many times as far as the knot moved (carryMoves). */
  CARRY: 30,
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
  /** Pieces of a width constraint that follow the other side of their pair, which stays as it is, by the constraint and the piece's index in it: a missing gap's edges on the shape behind (gaps.ts). */
  follows?: ReadonlyMap<Constraint, ReadonlySet<number>>;
  /** Pieces drawn otherwise than their chain's work draws them, as the solved drawing will draw them: where missing gaps were cut, the pieces drawn as the map uncut fits them (keptPieces in gaps.ts). */
  drawnPieces?: DrawnPieces;
  /** Only check that the constraints on pieces can hold together, as solving would before it fits anything: throw its SolveError, or return with the fit unchanged (finding conflicts, suggest/conflicts.ts). */
  checkOnly?: boolean;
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
export function implicitOf(P: Prim, p: Point): { f: number; gx: number; gy: number } {
  return implicit(P, p);
}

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

// ---------------------------------------------------------------------------
// Union-find over values one sign and shift from their root's: v(x) = a v(root) + b, a ±1

class AffineTies {
  private readonly parent = new Map<string, string>();
  private readonly map = new Map<string, { a: 1 | -1; b: number }>();
  /** Roots whose value a loop of ties fixes. */
  readonly fixed = new Map<string, number>();

  find(x: string): { root: string; a: 1 | -1; b: number } {
    if (!this.parent.has(x)) {
      this.parent.set(x, x);
      this.map.set(x, { a: 1, b: 0 });
    }
    let a: 1 | -1 = 1;
    let b = 0;
    let r = x;
    while (this.parent.get(r) !== r) {
      const m = this.map.get(r)!;
      // v(x) = a v(r) + b, v(r) = m.a v(p) + m.b.
      b = a * m.b + b;
      a = (a * m.a) as 1 | -1;
      r = this.parent.get(r)!;
    }
    return { root: r, a, b };
  }

  /** v(y) = a v(x) + b; false where that can't hold with what holds already. */
  union(x: string, y: string, a: 1 | -1, b: number, eps = 1e-9): boolean {
    const X = this.find(x);
    const Y = this.find(y);
    // Y.a v(rY) + Y.b = a (X.a v(rX) + X.b) + b: v(rY) = Y.a (a X.a v(rX) + a X.b + b − Y.b).
    const A = (Y.a * a * X.a) as 1 | -1;
    const B = Y.a * (a * X.b + b - Y.b);
    if (X.root === Y.root) {
      if (A === 1) return Math.abs(B) <= eps * (1 + Math.abs(b));
      // v = −v + B: v = B / 2.
      return this.fix(X.root, B / 2, eps);
    }
    this.parent.set(Y.root, X.root);
    this.map.set(Y.root, { a: A, b: B });
    const had = this.fixed.get(Y.root);
    this.fixed.delete(Y.root);
    // v(rX) = A (v(rY) − B).
    return had === undefined ? true : this.fix(X.root, A * (had - B), eps);
  }

  /** Fixes a root's value; false where another is fixed already. */
  fix(root: string, v: number, eps = 1e-9): boolean {
    const had = this.fixed.get(root);
    if (had !== undefined) return Math.abs(had - v) <= eps * (1 + Math.abs(v));
    this.fixed.set(root, v);
    return true;
  }
}

/** Union-find over values a shift from their root's: v(x) = v(root) + off (radii, a band's sides a width apart). */
class OffsetTies {
  private readonly parent = new Map<string, string>();
  private readonly shift = new Map<string, number>();

  find(x: string): { root: string; off: number } {
    if (!this.parent.has(x)) {
      this.parent.set(x, x);
      this.shift.set(x, 0);
    }
    let off = 0;
    let r = x;
    while (this.parent.get(r) !== r) {
      off += this.shift.get(r)!;
      r = this.parent.get(r)!;
    }
    return { root: r, off };
  }

  /** v(y) = v(x) + d; false where that can't hold with what holds already. */
  union(x: string, y: string, d = 0): boolean {
    const X = this.find(x);
    const Y = this.find(y);
    // v(rY) + Y.off = v(rX) + X.off + d.
    const s = X.off + d - Y.off;
    if (X.root === Y.root) return Math.abs(s) <= 1e-9 * (1 + Math.abs(d));
    this.parent.set(Y.root, X.root);
    this.shift.set(Y.root, s);
    return true;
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
export const unkey = (k: string): PieceAt => {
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

/** A constraint on pieces (not a symmetry, a centring or a missing gap, which hold whole shapes and the map, nor a mirrored paint, which holds paint). */
export type PieceConstraint = Exclude<Constraint, SymmetryConstraint | CentredConstraint | MissingGapConstraint | PaintConstraint>;

/** Whether a constraint holds pieces (PieceConstraint). */
export const isPieceConstraint = (c: Constraint): c is PieceConstraint => c.kind !== 'mirror' && c.kind !== 'turn' && c.kind !== 'centred' && c.kind !== 'missing-gap' && c.kind !== 'paint';

/** What solving holds a fit to: constraints on pieces, pieces that are lines, arcs or ellipses besides, and ties between pieces through isometries. */
export interface SolveProblem {
  /** Each constraint with the pieces it names, an 'on' constraint's line or curve's (`onto`), and a width's pieces that follow the other side of their pair (SolveInput's `follows`). */
  constraints: { constraint: PieceConstraint; pieces: SolvePiece[]; onto?: SolvePiece[]; follow?: ReadonlySet<number> }[];
  /** More pieces to hold on their own line, circle or ellipse, each the shape it is drawn as. */
  more?: string[];
  /** Pieces whose line, circle or ellipse is another's mapped by T: b = T(a) (a = b for one that T leaves as it is). */
  ties?: { a: string; b: string; T: Matrix }[];
  /** Junctions whose knots stay on a line (a symmetry's), sliding along it. */
  rails?: Map<number, Line>;
  /** SolveInput's `drawnPieces`. */
  drawnPieces?: DrawnPieces;
  /** SolveInput's `checkOnly`. */
  checkOnly?: boolean;
}

/**
 * Holds a fit to its constraints (see the top of this file), in place: the
 * constrained pieces lie on their solved lines, circles and ellipses, and
 * their knots on them. The fit's knots must be placed (positionKnots).
 * Returns the chains whose drawing changed, to be drawn again, and the
 * stretches widths hold.
 */
export function applyConstraints(g: BoundaryGraph, work: ChainWork[], features: Feature[], smooth: SmoothEnds, m: Matrix, input: SolveInput): Solution {
  const name = input.name ?? ((l: number) => (l ? `shape ${l}` : 'the background'));
  const pieceConstraints = input.constraints.filter(isPieceConstraint);
  const resolve = (r: PieceRef): SolvePiece => ({ key: key(resolvePiece(g, work, m, r)), T: IDENTITY });
  const problem: SolveProblem = {
    constraints: pieceConstraints.map((constraint) => ({
      constraint,
      pieces: constraint.pieces.map(resolve),
      ...(constraint.kind === 'on' ? { onto: constraint.onto.map(resolve) } : {}),
      ...(input.follows?.has(constraint) ? { follow: input.follows.get(constraint)! } : {}),
    })),
    ...(input.drawnPieces ? { drawnPieces: input.drawnPieces } : {}),
    ...(input.checkOnly ? { checkOnly: true } : {}),
  };
  checkLettering(g, problem, input, name);
  return solveProblem(g, work, features, smooth, problem);
}

/** Refuses constraints that name a piece of lettering. */
export function checkLettering(g: BoundaryGraph, problem: SolveProblem, input: SolveInput, name: (label: number) => string): void {
  for (const { pieces, onto } of problem.constraints) {
    for (const p of [...pieces, ...(onto ?? [])]) {
      const ch = g.chains[unkey(p.key).c]!;
      const fixed = [ch.left, ch.right].find((l) => input.fixedLabels?.has(l));
      if (fixed !== undefined) throw new SolveError(`${cap(name(fixed))} is lettering, which suggestions leave as it is.`);
    }
  }
}

/** What solving changed: the chains whose drawing changed, and the stretches widths hold (widths.ts), in the plane their pairs lie in. */
export interface Solution {
  dirty: Set<number>;
  held: HeldStretch[];
}

/** Solves a problem on a fit, in place (applyConstraints). */
export function solveProblem(g: BoundaryGraph, work: ChainWork[], features: Feature[], smooth: SmoothEnds, problem: SolveProblem): Solution {
  const pieceOf = (k: string) => work[unkey(k).c]!.pieces[unkey(k).i]!;
  const ways = arcWays(work);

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
  // Arcs the fit draws round one circle (a ring's outer edge either side of a band it meets: concentricArcs) are one circle.
  const circleOf = (p: Piece) => (p.kind === 'arc' && p.circle ? `${p.circle.cx},${p.circle.cy},${p.circle.r}` : null);
  const arcsOn = new Map<string, string[]>();
  work.forEach((cw, c) =>
    cw.pieces.forEach((p, i) => {
      const id = circleOf(p);
      if (id) arcsOn.set(id, [...(arcsOn.get(id) ?? []), key({ c, i })]);
    }),
  );
  const all = new Set<string>();
  // Pieces a constraint makes a line, an arc or an ellipse.
  const shaped = new Set(problem.constraints.filter(({ constraint: c }) => c.kind === 'line' || c.kind === 'circle' || c.kind === 'ellipse').flatMap((c) => c.pieces.map((p) => p.key)));
  // A width's side drawn as curves keeps to the other side (widths.ts), and a corner is drawn after (corners.ts): neither is a curve of its own here.
  const own = (k: string) => shaped.has(k) || drawnShape(pieceOf(k)) !== null;
  // A width's side paired with an ellipse, drawn as a line or an arc that no constraint makes one, follows the ellipse,
  // drawn as curves (widths.ts): no line or arc is one width from an ellipse all along.
  const ellipsed = new Set(problem.constraints.flatMap(({ constraint: c, pieces }) => (c.kind === 'ellipse' ? pieces.map((p) => p.key) : [])));
  if (ellipsed.size) {
    problem = {
      ...problem,
      constraints: problem.constraints.map((c) => {
        if (c.constraint.kind !== 'width') return c;
        const follow = new Set(c.follow ?? []);
        c.pieces.forEach((p, j) => {
          const other = c.pieces[j % 2 ? j - 1 : j + 1];
          if (other && ellipsed.has(other.key) && !shaped.has(p.key) && drawnShape(pieceOf(p.key)) !== null) follow.add(j);
        });
        return follow.size ? { ...c, follow } : c;
      }),
    };
  }
  // Checking only, the widths are left unmeasured: one apart for every band.
  const widths = problem.checkOnly ? problem.constraints.map(() => 1) : measureWidths(g, work, problem);
  const named = [
    ...problem.constraints.flatMap(({ constraint: c, pieces, onto, follow }) => {
      if (c.kind === 'corner') return [];
      // A side that follows the other is drawn as curves, whatever it was.
      if (c.kind === 'width') return pieces.map((p) => p.key).filter((k, j) => own(k) && !follow?.has(j));
      return [...pieces, ...(onto ?? [])].map((p) => p.key).filter((k) => c.kind !== 'on' || own(k));
    }),
    ...(problem.more ?? []),
    ...(problem.ties ?? []).flatMap((t) => [t.a, t.b]),
  ];
  for (const k of named) {
    all.add(k);
    const p = pieceOf(k);
    if (p.kind === 'feature') for (const o of featurePieces.get(p.feature)!) all.add(o);
    const on = circleOf(p);
    if (on) for (const o of arcsOn.get(on)!) all.add(o);
  }
  const sorted = [...all].sort(byPiece);
  for (const k of sorted) {
    same.add(k);
    const p = pieceOf(k);
    if (p.kind === 'feature') same.union(featurePieces.get(p.feature)![0]!, k);
    const on = circleOf(p);
    if (on) same.union(arcsOn.get(on)![0]!, k);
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
  const radii = new OffsetTies();
  const centres = new IsoTies();
  const at = (p: SolvePiece) => {
    const n = curveOf.get(p.key)!;
    const T = multiply(p.T, curves[n]!.pieces.find((x) => x.key === p.key)!.T);
    return { n, T, d: dirMap(T) };
  };
  const need = (ns: number[], ok: Shape[], what: string) => {
    for (const n of ns) if (!ok.includes(curves[n]!.shape)) throw new SolveError(`Only ${what} can be held to that, and one of these is ${SHAPE_WORDS[curves[n]!.shape]}.`);
  };
  // Pairs of lines a width apart, and centres moved onto targets.
  const linePairs: { a: ReturnType<typeof at>; b: ReturnType<typeof at>; w: number }[] = [];
  const ons: { ci: number; n: number }[] = [];
  problem.constraints.forEach(({ constraint: con, pieces }, ci) => {
    if (con.kind === 'corner') return;
    const id = (n: number) => String(n);
    if (con.kind === 'width') {
      const w = widths[ci]!;
      for (let j = 0; j + 1 < pieces.length; j += 2) {
        const [pa, pb] = [pieces[j]!, pieces[j + 1]!];
        if (!curveOf.has(pa.key) || !curveOf.has(pb.key)) {
          // A side drawn as curves keeps to the other side after (widths.ts): but not to an ellipse's own width-wide twin.
          continue;
        }
        const a = at(pa);
        const b = at(pb);
        const sa = curves[a.n]!.shape;
        const sb = curves[b.n]!.shape;
        if (a.n === b.n) throw new SolveError('A band’s two sides can’t lie on one line or circle.');
        if (sa === 'ellipse' || sb === 'ellipse') throw new SolveError(sa === sb ? 'Two ellipses can’t be one width apart all along.' : 'An ellipse and a line or an arc can’t be one width apart all along.');
        if (sa !== sb) throw new SolveError('A straight side and a round one can’t be one width apart all along.');
        if (sa === 'line') {
          if (!directions.union(id(a.n), id(b.n), (b.d.s * a.d.s) as 1 | -1, m180(b.d.s * (a.d.t - b.d.t)))) throw new SolveError('These lines can’t be both parallel and at a right angle.');
          linePairs.push({ a, b, w });
        } else {
          // One centre, and radii a width apart, the outer the one further out on the fit.
          centres.union(id(a.n), id(b.n), multiply(invert(b.T), a.T));
          const s = Math.sign(fitCircle(curves[b.n]!.pts).r - fitCircle(curves[a.n]!.pts).r) || 1;
          if (!radii.union(id(a.n), id(b.n), s * w)) throw new SolveError('These circles can’t be those widths apart at once.');
        }
      }
      return;
    }
    const ps = pieces.map(at);
    const ns = [...new Set(ps.map((p) => p.n))];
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
      for (const n of ns) if (!radii.union(id(ns[0]!), id(n))) throw new SolveError('These circles can’t have one radius and be a band’s two sides at once.');
    } else if (con.kind === 'centre' || con.kind === 'on') {
      need(ns, ['circle', 'ellipse'], 'arcs, circles and ellipses');
      // T_p(centre(n_p)) = T_a(centre(n_a)): centre(n_p) = T_p⁻¹ T_a centre(n_a).
      const a = ps[0]!;
      for (const p of ps) centres.union(id(a.n), id(p.n), multiply(invert(p.T), a.T));
      if (con.kind === 'on') {
        if (ps.some((p) => !nearIdentity(p.T))) throw new SolveError('A centre can’t be moved onto a line or curve where a symmetry draws it from another.');
        ons.push({ ci, n: a.n });
      }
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

  // Checking only: every constraint has been read and tied as solving holds it, nothing fitted yet.
  if (problem.checkOnly) return { dirty: new Set(), held: [] };
  solveLines(curves, directions);
  holdLineWidths(curves, linePairs);
  solveRound(
    curves,
    radii,
    centres,
    ons.map(({ ci, n }) => ({ n, target: () => ontoTarget(g, work, problem, ci, curveOf, curves, widths) })),
  );
  // A width's sides drawn as curves: moved knots carry them with their band (carryKept), and widths.ts keeps them to the other side next.
  const keptToWidth = new Set<Piece>();
  problem.constraints.forEach(({ constraint: con, pieces }) => {
    if (con.kind !== 'width') return;
    for (let j = 0; j + 1 < pieces.length; j += 2) {
      const pair = [pieces[j]!, pieces[j + 1]!];
      if (pair.every((p) => curveOf.has(p.key))) continue;
      for (const p of pair) if (!curveOf.has(p.key)) keptToWidth.add(pieceOf(p.key));
    }
  });
  // The pieces a width pairs each piece with, where both lie as drawn, not as a symmetry's image of them.
  const partners = new Map<Piece, Set<Piece>>();
  problem.constraints.forEach(({ constraint: con, pieces }) => {
    if (con.kind !== 'width') return;
    for (let j = 0; j + 1 < pieces.length; j += 2) {
      const [p, q] = [pieces[j]!, pieces[j + 1]!];
      if ([p, q].every((x) => x.T.every((v, k) => v === IDENTITY[k]))) {
        const [a, b] = [pieceOf(p.key), pieceOf(q.key)];
        (partners.get(a) ?? partners.set(a, new Set()).get(a)!).add(b);
        (partners.get(b) ?? partners.set(b, new Set()).get(b)!).add(a);
      }
    }
  });
  const dirty = place(g, work, features, smooth, curves, keptToWidth, partners, problem.rails);
  // Sides drawn as curves keep the width to the other side; then corners.
  const held: HeldStretch[] = [];
  problem.constraints.forEach(({ constraint: con, pieces, follow }, ci) => {
    if (con.kind !== 'width') return;
    const pairs: { a: Side; b: Side; follow?: 'a' | 'b'; pair: number }[] = [];
    for (let j = 0; j + 1 < pieces.length; j += 2) {
      if (curveOf.has(pieces[j]!.key) && curveOf.has(pieces[j + 1]!.key)) continue;
      const which = follow?.has(j) ? 'a' : follow?.has(j + 1) ? 'b' : undefined;
      pairs.push({ a: sideOf(g, work, pieces[j]!, problem.drawnPieces), b: sideOf(g, work, pieces[j + 1]!, problem.drawnPieces), pair: j / 2, ...(which ? { follow: which } : {}) });
    }
    const r = holdCurveWidths(g, work, pairs, widths[ci]!, con, problem.rails);
    for (const c of r.dirty) dirty.add(c);
    held.push(...r.held);
  });
  for (const c of holdCorners(g, work, problem.constraints.filter(({ constraint: c }) => c.kind === 'corner').map(({ pieces }) => pieces))) dirty.add(c);
  // An arc kept on its own circle or ellipse whose ends solving moved past each other would run the other way round it.
  checkArcWays(ways);
  return { dirty, held };
}

/**
 * Which way round its circle or ellipse a piece drawn as an arc runs from
 * its first knot to its second: the way that passes the sample in its
 * middle, as draw.ts draws it. Null for a piece drawn otherwise.
 */
function arcWay(cw: ChainWork, i: number): boolean | null {
  const piece = cw.pieces[i]!;
  const K = cw.knots.length;
  if (!K || piece.line || (piece.fixed === undefined && piece.kind !== 'feature' && piece.kind !== 'arc')) return null;
  const E = piece.fixed !== undefined && piece.kind === 'ellipse' ? piece.ellipse : undefined;
  const C = piece.circle;
  if (!E && !C) return null;
  const p = cw.knots[i]!;
  const q = cw.knots[(i + 1) % K]!;
  const idx = between(cw, p, q);
  if (!idx.length) return null;
  const mid = cw.samples[idx[idx.length >> 1]!]!;
  const angle = (v: Point) => {
    if (!E) return Math.atan2(v.y - C!.cy, v.x - C!.cx);
    const cos = Math.cos(E.angle);
    const sin = Math.sin(E.angle);
    return Math.atan2((-(v.x - E.cx) * sin + (v.y - E.cy) * cos) / E.ry, ((v.x - E.cx) * cos + (v.y - E.cy) * sin) / E.rx);
  };
  const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return norm(angle(mid) - angle(p.pos)) <= norm(angle(q.pos) - angle(p.pos));
}

/** The circle or ellipse a piece is drawn on, as one string. */
function arcOn(piece: Piece): string {
  return JSON.stringify(piece.kind === 'ellipse' && piece.ellipse ? piece.ellipse : piece.circle);
}

/** A piece drawn as an arc before solving: its chain's work, which way round it runs (arcWay), and the circle or ellipse it runs round (arcOn). */
export interface ArcWay {
  cw: ChainWork;
  way: boolean;
  on: string;
}

/**
 * Each piece drawn as an arc, before solving moves anything. Kept by the
 * piece itself, not its place in its chain: rounded corners split straight
 * tails off beside them (corners.ts), which moves the pieces after them along.
 */
export function arcWays(work: ChainWork[]): Map<Piece, ArcWay> {
  const out = new Map<Piece, ArcWay>();
  for (const cw of work) {
    cw.pieces.forEach((piece, i) => {
      const way = arcWay(cw, i);
      if (way !== null) out.set(piece, { cw, way, on: arcOn(piece) });
    });
  }
  return out;
}

/** Throws where an arc `ways` recorded keeps its circle or ellipse but now runs the other way round it: solving moved one of its ends past the other. */
export function checkArcWays(ways: ReadonlyMap<Piece, ArcWay>): void {
  for (const [piece, { cw, way, on }] of ways) {
    const i = cw.pieces.indexOf(piece);
    if (i >= 0 && arcOn(piece) === on && arcWay(cw, i) === !way) throw new SolveError('That would move one end of an arc past its other end, and the outline would cross itself.');
  }
}

/** A width pair's side as solving left it, in the plane its piece lies in by T: its line, circle or ellipse where solving holds it to one, and its drawing (as `drawn` has it). */
function sideOf(g: BoundaryGraph, work: ChainWork[], piece: SolvePiece, drawn?: DrawnPieces): Side {
  const { c, i } = unkey(piece.key);
  const p = work[c]!.pieces[i]!;
  const own: Prim | null = p.fixed === undefined ? null : p.kind === 'ellipse' && p.ellipse ? { kind: 'ellipse', ellipse: p.ellipse } : p.line ? { kind: 'line', line: p.line } : p.circle ? { kind: 'circle', circle: p.circle } : null;
  const plain = piece.T.every((v, k) => v === IDENTITY[k]);
  const pts = followDrawing(pieceDrawing(g, work[c]!, c, i, drawn)).map((q) => (plain ? q : applyToPoint(piece.T, q)));
  return { piece, c, i, prim: own && mapPrim(piece.T, own), pts };
}

/**
 * The width each width constraint holds its pairs to (NaN for the rest): the
 * average distance between each pair's sides where they face each other, on
 * the fit as it is, over all the pairs, each as long as its stretch.
 */
function measureWidths(g: BoundaryGraph, work: ChainWork[], problem: SolveProblem): number[] {
  const drawings = new Map<string, ChainDrawing>();
  const pts = (p: SolvePiece) => {
    const { c, i } = unkey(p.key);
    if (!drawings.has(p.key)) drawings.set(p.key, pieceDrawing(g, work[c]!, c, i, problem.drawnPieces));
    const plain = p.T.every((v, k) => v === IDENTITY[k]);
    return followDrawing(drawings.get(p.key)!, 0.5).map((q) => (plain ? q : applyToPoint(p.T, q)));
  };
  return problem.constraints.map(({ constraint: con, pieces }) => {
    if (con.kind !== 'width') return NaN;
    if (pieces.length < 2 || pieces.length % 2) throw new SolveError('A width holds pieces in pairs, each a band’s or a gap’s two sides.');
    let sum = 0;
    let len = 0;
    for (let j = 0; j + 1 < pieces.length; j += 2) {
      const m = measurePair(pts(pieces[j]!), pts(pieces[j + 1]!));
      if (!m) throw new SolveError('These two stretches of outline don’t face each other across a band or a gap.');
      sum += m.mean * m.length;
      len += m.length;
    }
    return sum / len;
  });
}

/**
 * Lines a width apart (linePairs): each pair's lines, parallel already, moved
 * across their direction as little as their samples allow, together, so the
 * second lies the width from the first on the side it lies on in the fit. A
 * line a symmetry holds through a point stays there.
 */
function holdLineWidths(curves: Solved[], pairs: { a: { n: number; T: Matrix }; b: { n: number; T: Matrix }; w: number }[]): void {
  if (!pairs.length) return;
  // Each line's position across its own direction (its normal's way), as solved.
  const nrm = (n: number) => {
    const L = (curves[n]!.prim as { line: Line }).line;
    return { x: -L.dy, y: L.dx };
  };
  const pos = (n: number) => {
    const L = (curves[n]!.prim as { line: Line }).line;
    const N = nrm(n);
    return L.cx * N.x + L.cy * N.y;
  };
  const lin = (T: Matrix, v: Point) => ({ x: T[0] * v.x + T[2] * v.y, y: T[1] * v.x + T[3] * v.y });
  const ties = new AffineTies();
  for (const { a, b, w } of pairs) {
    // In the plane: a's line at P_a = pos_a + t_a·N_a along N_a, b's at σ (pos_b + t_b·N_b) along it.
    const Na = lin(a.T, nrm(a.n));
    const Nb = lin(b.T, nrm(b.n));
    const sigma = (dot(Na, Nb) < 0 ? -1 : 1) as 1 | -1;
    const ta = a.T[4] * Na.x + a.T[5] * Na.y;
    const tb = b.T[4] * Nb.x + b.T[5] * Nb.y;
    const s = Math.sign(sigma * (pos(b.n) + tb) - (pos(a.n) + ta)) || 1;
    // σ (pos_b + t_b) − (pos_a + t_a) = s w: pos_b = σ pos_a + σ (t_a + s w) − t_b.
    if (!ties.union(String(a.n), String(b.n), sigma, sigma * (ta + s * w) - tb, 1e-9)) throw new SolveError('These lines can’t be those widths apart at once.');
  }
  // Each tied set: where its lines best fit their samples, or where a symmetry holds one.
  const members = new Map<string, number[]>();
  const lines = new Set(pairs.flatMap(({ a, b }) => [a.n, b.n]));
  for (const n of lines) {
    const { root } = ties.find(String(n));
    members.set(root, [...(members.get(root) ?? []), n]);
  }
  for (const [root, ns] of members) {
    let v = ties.fixed.get(root);
    for (const n of ns) {
      const angle = m180((Math.atan2((curves[n]!.prim as { line: Line }).line.dy, (curves[n]!.prim as { line: Line }).line.dx) * 180) / Math.PI);
      if (!lineAnchor(curves[n]!, angle)) continue;
      const { a, b } = ties.find(String(n));
      const held = a * (pos(n) - b);
      if (v !== undefined && Math.abs(v - held) > 1e-6) throw new SolveError('A symmetry holds these lines where they can’t be that width apart.');
      v = held;
    }
    if (v === undefined) {
      let num = 0;
      let den = 0;
      for (const n of ns) {
        const { a, b } = ties.find(String(n));
        const W = curves[n]!.pts.length;
        num += W * a * (pos(n) - b);
        den += W;
      }
      v = num / den;
    }
    for (const n of ns) {
      const { a, b } = ties.find(String(n));
      const shift = a * v + b - pos(n);
      const L = (curves[n]!.prim as { line: Line }).line;
      const N = nrm(n);
      curves[n]!.prim = { kind: 'line', line: { ...L, cx: L.cx + N.x * shift, cy: L.cy + N.y * shift } };
    }
  }
}

/**
 * The line or curve an 'on' constraint's centre moves onto, once the curves
 * it lies on are solved: its one piece's line, circle or ellipse; or, for two
 * pieces, a band's or gap's two sides held one width apart, the line or curve
 * halfway between them: half the width from the side that is a line, circle
 * or ellipse.
 */
function ontoTarget(g: BoundaryGraph, work: ChainWork[], problem: SolveProblem, ci: number, curveOf: Map<string, number>, curves: Solved[], widths: number[]): Target {
  const onto = problem.constraints[ci]!.onto ?? [];
  const primOf = (p: SolvePiece): Prim | null => {
    const n = curveOf.get(p.key);
    if (n === undefined || !curves[n]!.prim) return null;
    if (!nearIdentity(p.T)) throw new SolveError('A centre can’t be moved onto a line or curve where a symmetry draws it from another.');
    const T = curves[n]!.pieces.find((x) => x.key === p.key)!.T;
    return mapPrim(T, curves[n]!.prim!);
  };
  if (onto.length === 1) {
    const P = primOf(onto[0]!);
    if (!P) throw new SolveError('A centre can be moved onto a line, an arc or an ellipse, not onto a stretch drawn as curves.');
    return targetOf(P);
  }
  if (onto.length !== 2) throw new SolveError('A centre moves onto one line or curve, or onto the middle of a band or a gap.');
  const [a, b] = onto as [SolvePiece, SolvePiece];
  const w = problem.constraints.map(({ constraint: c, pieces }, j) => {
    if (c.kind !== 'width') return NaN;
    for (let k = 0; k + 1 < pieces.length; k += 2) {
      const [x, y] = [pieces[k]!.key, pieces[k + 1]!.key];
      if ((x === a.key && y === b.key) || (x === b.key && y === a.key)) return widths[j]!;
    }
    return NaN;
  }).find((v) => !Number.isNaN(v));
  if (w === undefined) throw new SolveError('A centre can be moved onto the middle of a band or a gap only where its two sides are held one width apart.');
  const Pa = primOf(a);
  const Pb = primOf(b);
  const [P, other] = Pa ? [Pa, b] : Pb ? [Pb, a] : [null, a];
  if (!P) throw new SolveError('A centre can be moved onto the middle of a band only where one of its sides is a line, an arc or an ellipse.');
  // Which way the other side lies from it.
  const { c, i } = unkey(other.key);
  const mid = pieceSamples(work[c]!, i);
  const q = work[c]!.samples[mid[mid.length >> 1]!]!;
  const s = Math.sign(implicit(P, q).f) || 1;
  return targetOf(P, (s * w) / 2);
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

/** A line, circle or ellipse a centre moves onto ('on'): its points by one parameter, and the parameter of its point nearest p. */
export interface Target {
  at(t: number): Point;
  start(p: Point): number;
}

/** A target: a line, circle or ellipse, or the curve `off` from one along its normal (an ellipse's, as its normal turns). */
export function targetOf(P: Prim, off = 0): Target {
  if (P.kind === 'line') {
    const L = P.line;
    return {
      at: (t) => ({ x: L.cx + L.dx * t - L.dy * off, y: L.cy + L.dy * t + L.dx * off }),
      start: (p) => (p.x - L.cx) * L.dx + (p.y - L.cy) * L.dy,
    };
  }
  if (P.kind === 'circle') {
    const C = P.circle;
    return {
      at: (t) => ({ x: C.cx + (C.r + off) * Math.cos(t), y: C.cy + (C.r + off) * Math.sin(t) }),
      start: (p) => Math.atan2(p.y - C.cy, p.x - C.cx),
    };
  }
  const E = P.ellipse;
  const cos = Math.cos(E.angle);
  const sin = Math.sin(E.angle);
  return {
    at: (t) => {
      const p = ellipseAt(E, t);
      // The outward normal: the ellipse's gradient there.
      const u = E.ry * Math.cos(t);
      const v = E.rx * Math.sin(t);
      const l = Math.hypot(u, v) || 1;
      return { x: p.x + ((u * cos - v * sin) / l) * off, y: p.y + ((u * sin + v * cos) / l) * off };
    },
    start: (p) => {
      const q = ellipseNearest(E, p);
      const u = (q.x - E.cx) * cos + (q.y - E.cy) * sin;
      const v = -(q.x - E.cx) * sin + (q.y - E.cy) * cos;
      return Math.atan2(v / E.ry, u / E.rx);
    },
  };
}

/** A centre held onto a target: the curve whose centre it is, and the target, made once the curves it lies on are solved. */
interface OnSpec {
  n: number;
  target: () => Target;
}

/**
 * The circles and ellipses, by least squares, with each tied radius one
 * value (less a width, for a band's other side) and each tied centre one
 * point, where its symmetries hold it: those whose centre moves onto a line
 * or curve after the rest, the curve as solved (`ons`).
 */
function solveRound(curves: Solved[], radii: OffsetTies, centres: IsoTies, ons: OnSpec[] = []): void {
  const round = curves.map((c, n) => ({ c, n })).filter(({ c }) => c.shape !== 'line');
  if (!round.length) return;
  const ontoRoots = new Map(ons.map((o) => [centres.find(String(o.n)).root, o]));
  // Those solved after the rest: each centre moved onto a target, with every curve sharing its centre or a radius with one.
  const late = new Set<number>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const { c, n } of round) {
      if (late.has(n)) continue;
      const root = centres.find(String(n)).root;
      const rr = c.shape === 'circle' ? radii.find(String(n)).root : null;
      if (ontoRoots.has(root) || [...late].some((m) => centres.find(String(m)).root === root || (rr !== null && curves[m]!.shape === 'circle' && radii.find(String(m)).root === rr))) {
        late.add(n);
        grew = true;
      }
    }
  }
  solveRoundSet(curves, round.filter(({ n }) => !late.has(n)), radii, centres, new Map());
  if (!late.size) return;
  const targets = new Map([...ontoRoots].map(([root, o]) => [root, o.target()]));
  solveRoundSet(curves, round.filter(({ n }) => late.has(n)), radii, centres, targets);
}

function solveRoundSet(curves: Solved[], round: { c: Solved; n: number }[], radii: OffsetTies, centres: IsoTies, targets: Map<string, Target>): void {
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
  const groups = (list: { n: number }[], root: (n: number) => string) => {
    const out = new Map<string, number[]>();
    for (const { n } of list) {
      const r = root(n);
      out.set(r, [...(out.get(r) ?? []), n]);
    }
    return out;
  };
  const centreOf = (P: Prim) => (P.kind === 'circle' ? { x: P.circle.cx, y: P.circle.cy } : P.kind === 'ellipse' ? { x: P.ellipse.cx, y: P.ellipse.cy } : { x: 0, y: 0 });
  // The parameters: each tied set of centres' point (free, along a line, fixed, or along a target), a radius for each tied set of radii, and each ellipse's own axes and turn.
  type Held = Fixed | { kind: 'onto'; target: Target };
  const x: number[] = [];
  const centreAt = new Map<string, { i: number; fixed: Held }>();
  for (const [root, ns] of groups(round, (n) => centres.find(String(n)).root)) {
    let fixed: Fixed | null = { kind: 'plane' };
    for (const U of centres.invariant.get(root) ?? []) fixed = fixed && meet(fixed, fixedOf(U));
    if (!fixed || fixed.kind === 'none') throw new SolveError('These arcs can’t have one centre where their symmetries put it.');
    // Each member's centre in the root's frame, averaged.
    const own = ns.map((n) => applyToPoint(invert(centres.find(String(n)).T), centreOf(start.get(n)!)));
    const mean = { x: own.reduce((a, p) => a + p.x, 0) / own.length, y: own.reduce((a, p) => a + p.y, 0) / own.length };
    const target = targets.get(root);
    if (target && fixed.kind !== 'plane') throw new SolveError('A centre a symmetry holds can’t be moved onto a line or curve as well.');
    const held: Held = target ? { kind: 'onto', target } : fixed;
    centreAt.set(root, { i: x.length, fixed: held });
    if (held.kind === 'plane') x.push(mean.x, mean.y);
    else if (held.kind === 'line') x.push((mean.x - held.at.x) * held.dir.x + (mean.y - held.at.y) * held.dir.y);
    else if (held.kind === 'onto') x.push(held.target.start(mean));
  }
  const radiusAt = new Map<string, number>();
  for (const [root, ns] of groups(
    round.filter(({ c }) => c.shape === 'circle'),
    (n) => radii.find(String(n)).root,
  )) {
    radiusAt.set(root, x.length);
    x.push(ns.reduce((a, n) => a + (start.get(n) as { circle: Circle }).circle.r - radii.find(String(n)).off, 0) / ns.length);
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
    const deps = fixed.kind === 'plane' ? [i, i + 1] : fixed.kind === 'line' || fixed.kind === 'onto' ? [i] : [];
    const own = (v: Float64Array): Point =>
      fixed.kind === 'plane' ? { x: v[i]!, y: v[i + 1]! } : fixed.kind === 'line' ? { x: fixed.at.x + fixed.dir.x * v[i]!, y: fixed.at.y + fixed.dir.y * v[i]! } : fixed.kind === 'point' ? fixed.at : fixed.kind === 'onto' ? fixed.target.at(v[i]!) : { x: 0, y: 0 };
    const at = (v: Float64Array): Point => applyToPoint(T, own(v));
    // d(centre)/d(param): T's linear part times the point's own derivative.
    const jac = (v: Float64Array): number[] => {
      if (fixed.kind === 'plane') return [T[0], T[2], T[1], T[3]];
      let d: Point | null = null;
      if (fixed.kind === 'line') d = fixed.dir;
      else if (fixed.kind === 'onto') {
        const h = 1e-6 * Math.max(1, Math.abs(v[i]!));
        const a = fixed.target.at(v[i]! - h);
        const b = fixed.target.at(v[i]! + h);
        d = { x: (b.x - a.x) / (2 * h), y: (b.y - a.y) / (2 * h) };
      }
      return d ? [T[0] * d.x + T[2] * d.y, T[1] * d.x + T[3] * d.y] : [];
    };
    return { deps, at, jac };
  };
  const terms: Term[] = round.map(({ c, n }) => {
    const C = centreParams(n);
    if (c.shape === 'circle') {
      const ri = radiusAt.get(radii.find(String(n)).root)!;
      const off = radii.find(String(n)).off;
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
            const J = C.jac(v);
            // −unit(p − c) · d(centre)/d(param).
            for (let a = 0; a < k; a++) grad[a] = -((dx / d) * J[a]! + (dy / d) * J[k + a]!);
            grad[k] = -1;
          }
          return d - (v[ri]! + off);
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
      const r = v[ri]! + radii.find(String(n)).off;
      if (!(r > 0)) throw new SolveError('A circle that much narrower than the other side of its band would have no size.');
      c.prim = { kind: 'circle', circle: { cx: q.x, cy: q.y, r } };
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
 * directions curves leave them in, and the curves beside a knot that moved
 * carried with it (carryMoves), a width's sides drawn as curves with their
 * band (carryKept). A knot at a junction with a rail stays on it. Returns
 * the chains whose drawing changed.
 */
function place(g: BoundaryGraph, work: ChainWork[], features: Feature[], smooth: SmoothEnds, curves: Solved[], keptToWidth: ReadonlySet<Piece>, partners: ReadonlyMap<Piece, ReadonlySet<Piece>>, rails?: Map<number, Line>): Set<number> {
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
  // The knots that moved, by chain: where each was, and the direction it had there.
  const moved = new Map<number, Map<Knot, { from: Point; tangent: Point | null }>>();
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
      // As far as two solved ones may: a curve moved far from the knot crosses what it meets there that much further off.
      for (const F of [...e.free, ...along]) {
        if (!across(F)) continue;
        to = cross2(P, F, e.at, reach);
        if (to) break;
      }
      to ??= project(P, e.at);
    }
    for (const { c, knot, fixed } of e.knots) {
      if (knot.pos.x !== to.x || knot.pos.y !== to.y) {
        dirty.add(c);
        // Where the outline passes smoothly, the curve beyond goes with it; at a corner it may turn as it will.
        if (!knot.corner && knot.tangent) (moved.get(c) ?? moved.set(c, new Map()).get(c)!).set(knot, { from: knot.pos, tangent: knot.tangent });
      }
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
  for (const [c, moves] of moved) carryMoves(g, work[c]!, c, moves, keptToWidth);
  carryKept(g, work, moved, keptToWidth, partners);
  return dirty;
}

/** A moved knot's outline as it moves it: how far the knot moved, and where a point near it goes. */
interface Rigid {
  by: number;
  at: (p: Point) => Point;
}

/** A knot's move as solving moved it: from where it was to where it is, turned as its direction turned. */
function rigidMove(knot: Knot, from: Point, tangent: Point | null): Rigid {
  const t = knot.tangent;
  const turn = tangent && t && dot(tangent, t) > 0 ? Math.atan2(cross(tangent, t), dot(tangent, t)) : 0;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  return {
    by: dist(from, knot.pos),
    at: (p) => ({ x: knot.pos.x + cos * (p.x - from.x) - sin * (p.y - from.y), y: knot.pos.y + sin * (p.x - from.x) + cos * (p.y - from.y) }),
  };
}

/** How much of a knot's move carries a curve `t` of the way to where none does: all at the knot, easing so that at both ends the outline keeps its direction and how it bends. */
export const carryEase = (t: number) => (t >= 1 ? 0 : 1 - t * t * t * (10 - 15 * t + 6 * t * t));

/**
 * The sides a width holds as curves (`keptToWidth`) that run on from a line
 * or circle solving moved, carried with the line's or circle's moved end:
 * the side, and the sides a width pairs with it or with the line or circle
 * (`partners`), so a band's two sides move together. Each sample moves as
 * carryMoves moves a curve, all of the knot's move where the knot was and
 * none SOLVE.CARRY times as far as it moved, but by how far it lies from
 * where the knot was, not how far along its own outline, so the side across
 * the band from the knot moves as the side the knot ends does. Where several
 * such knots reach a sample, it moves as they move it on average, each
 * counted by how much of its move reaches it. The band keeps the width it
 * had as it moves, and widths.ts holds it to the width from there: a band
 * whose straight sides solving turned runs on from them into its curves as
 * it ran on from them on the fit (#70). Such a knot's own sample moves with
 * it.
 */
function carryKept(g: BoundaryGraph, work: ChainWork[], moved: ReadonlyMap<number, ReadonlyMap<Knot, { from: Point; tangent: Point | null }>>, keptToWidth: ReadonlySet<Piece>, partners: ReadonlyMap<Piece, ReadonlySet<Piece>>): void {
  const knots: { from: Point; rigid: Rigid; carries: Set<Piece> }[] = [];
  for (const [c, moves] of moved) {
    const cw = work[c]!;
    const K = cw.knots.length;
    const closed = g.chains[c]!.closed;
    for (const [knot, { from, tangent }] of moves) {
      const i = cw.knots.indexOf(knot);
      const ends = [closed || i > 0 ? cw.pieces[(i - 1 + K) % K] : undefined, i < cw.pieces.length ? cw.pieces[i] : undefined];
      const kept = ends.find((p) => p && keptToWidth.has(p));
      const solved = ends.find((p) => p?.fixed !== undefined && p.fixed >= 0);
      if (kept && solved) {
        const rigid = rigidMove(knot, from, tangent);
        knots.push({ from, rigid, carries: new Set([kept, ...(partners.get(kept) ?? []), ...(partners.get(solved) ?? [])].filter((p) => keptToWidth.has(p))) });
        if (knot.junction < 0 && Number.isInteger(knot.k)) cw.samples[knot.k] = rigid.at(cw.samples[knot.k]!);
      }
    }
  }
  if (!knots.length) return;
  work.forEach((cw, c) => {
    const K = cw.knots.length;
    const count = g.chains[c]!.closed ? K : K - 1;
    const shift = new Map<number, Point>();
    for (let i = 0; i < count; i++) {
      const by = knots.filter((k) => k.carries.has(cw.pieces[i]!));
      for (const k of by.length ? between(cw, cw.knots[i]!, cw.knots[(i + 1) % K]!) : []) {
        const at = cw.samples[k]!;
        let [x, y, sum] = [0, 0, 0];
        for (const { from, rigid } of by) {
          const f = carryEase(dist(at, from) / (SOLVE.CARRY * rigid.by));
          if (f > 0) {
            const to = rigid.at(at);
            [x, y, sum] = [x + (to.x - at.x) * f, y + (to.y - at.y) * f, sum + f];
          }
        }
        if (sum > 0) shift.set(k, { x: x / Math.max(1, sum), y: y / Math.max(1, sum) });
      }
    }
    for (const [k, d] of shift) cw.samples[k] = { x: cw.samples[k]!.x + d.x, y: cw.samples[k]!.y + d.y };
  });
}

/**
 * A chain's pieces drawn as curves, carried with the knots at their ends
 * that solving moved (place): near a knot, the outline moved as the knot
 * moved and turned as its direction turned, all of that at the knot and
 * none SOLVE.CARRY times as far along the outline as the knot moved, or at
 * the piece's far end where that is nearer, easing smoothly between; and the
 * knot's own sample moved with it. Fitted again from them (draw.ts), the
 * curve leaves the knot as it left it on the fit, without a sharp turn back
 * to the pixels the knot left. A width's side drawn as curves
 * (`keptToWidth`) isn't carried here: carried alone, it would move off the
 * width, out of what the width holds; carryKept carries it with its band.
 */
function carryMoves(g: BoundaryGraph, cw: ChainWork, c: number, moves: ReadonlyMap<Knot, { from: Point; tangent: Point | null }>, keptToWidth: ReadonlySet<Piece>): void {
  const K = cw.knots.length;
  const count = g.chains[c]!.closed ? K : K - 1;
  // Each moved knot's outline as it moves it.
  const rigid = new Map<Knot, Rigid>();
  for (const [knot, { from, tangent }] of moves) rigid.set(knot, rigidMove(knot, from, tangent));
  const shift = new Map<number, Point>();
  const add = (k: number, knot: Knot, f: number) => {
    if (f <= 0) return;
    const p = cw.samples[k]!;
    const to = rigid.get(knot)!.at(p);
    const had = shift.get(k) ?? { x: 0, y: 0 };
    shift.set(k, { x: had.x + (to.x - p.x) * f, y: had.y + (to.y - p.y) * f });
  };
  const carried = new Set<Knot>();
  for (let i = 0; i < count; i++) {
    const piece = cw.pieces[i]!;
    if (piece.fixed !== undefined || drawnShape(piece) !== null || keptToWidth.has(piece)) continue;
    const p = cw.knots[i]!;
    const q = cw.knots[(i + 1) % K]!;
    if (!moves.has(p) && !moves.has(q)) continue;
    const idx = between(cw, p, q);
    // How far along the outline each sample lies from where p was.
    const along: number[] = [];
    let s = 0;
    let last = moves.get(p)?.from ?? p.pos;
    for (const k of idx) {
      s += dist(last, cw.samples[k]!);
      along.push(s);
      last = cw.samples[k]!;
    }
    const total = s + dist(last, moves.get(q)?.from ?? q.pos);
    const ends: [Knot, (j: number) => number][] = [
      [p, (j) => along[j]!],
      [q, (j) => total - along[j]!],
    ];
    for (const [knot, from] of ends) {
      if (!moves.has(knot)) continue;
      carried.add(knot);
      const reach = Math.min(total, SOLVE.CARRY * rigid.get(knot)!.by);
      if (reach > 0) idx.forEach((k, j) => add(k, knot, carryEase(from(j) / reach)));
    }
  }
  // A knot's own sample, where it has one, is where its outline starts from (draw.ts).
  for (const knot of carried) if (knot.junction < 0 && Number.isInteger(knot.k)) add(knot.k, knot, 1);
  for (const [k, d] of shift) cw.samples[k] = { x: cw.samples[k]!.x + d.x, y: cw.samples[k]!.y + d.y };
}
