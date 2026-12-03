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
import type { Constraint, LineAngle, Matrix, PieceRef, Point } from '../model/types.ts';
import { dist, dot, ellipseNearest, fitCircle, fitEllipse, fitLine, lineProject, unit, type Circle, type Ellipse, type Line } from './curves.ts';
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
// Union-find, with an angle from each member to its root where it ties directions

class Ties {
  private readonly parent = new Map<string, string>();
  /** Degrees from a member's direction to its parent's, modulo 180. */
  private readonly turn = new Map<string, number>();

  add(x: string): void {
    if (!this.parent.has(x)) {
      this.parent.set(x, x);
      this.turn.set(x, 0);
    }
  }

  find(x: string): { root: string; turn: number } {
    this.add(x);
    let turn = 0;
    let r = x;
    while (this.parent.get(r) !== r) {
      turn += this.turn.get(r)!;
      r = this.parent.get(r)!;
    }
    return { root: r, turn: ((turn % 180) + 180) % 180 };
  }

  /** Ties b to a, b's direction `turn` degrees from a's; false where they are tied otherwise already. */
  union(a: string, b: string, turn = 0): boolean {
    const A = this.find(a);
    const B = this.find(b);
    if (A.root === B.root) return (((B.turn - A.turn - turn) % 180) + 180) % 180 === 0;
    this.parent.set(B.root, A.root);
    this.turn.set(B.root, A.turn + turn - B.turn);
    return true;
  }
}

/** A direction in degrees modulo 180 as an exact unit vector where it is one of LineAngle's. */
const EXACT: Record<LineAngle, Point> = { 0: { x: 1, y: 0 }, 45: { x: Math.SQRT1_2, y: Math.SQRT1_2 }, 90: { x: 0, y: 1 }, 135: { x: -Math.SQRT1_2, y: Math.SQRT1_2 } };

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

/** A constrained line, circle or ellipse: the pieces on it, their samples, and what it is solved to. */
interface Solved {
  shape: Shape;
  pieces: string[];
  pts: Point[];
  prim?: Prim;
}

/**
 * Holds a fit to its constraints (see the top of this file), in place: the
 * constrained pieces lie on their solved lines, circles and ellipses, and
 * their knots on them. The fit's knots must be placed (positionKnots).
 * Returns the chains whose drawing changed, to be drawn again.
 */
export function applyConstraints(g: BoundaryGraph, work: ChainWork[], features: Feature[], smooth: SmoothEnds, m: Matrix, input: SolveInput): Set<number> {
  const name = input.name ?? ((l: number) => (l ? `shape ${l}` : 'the background'));
  const refs = input.constraints.map((c) => c.pieces.map((r) => resolvePiece(g, work, m, r)));
  const pieceOf = (k: string) => work[unkey(k).c]!.pieces[unkey(k).i]!;
  const labelsOf = (k: string) => {
    const ch = g.chains[unkey(k).c]!;
    return [ch.left, ch.right];
  };
  for (const ps of refs) {
    for (const p of ps) {
      const fixed = labelsOf(key(p)).find((l) => input.fixedLabels?.has(l));
      if (fixed !== undefined) throw new SolveError(`${cap(name(fixed))} is lettering, which suggestions leave as it is.`);
    }
  }

  // Pieces on one curve: those a line, circle or ellipse constraint joins, and every piece of a run or circle one of them draws.
  const same = new Ties();
  const shapeOf = new Map<string, Shape>();
  const want = (k: string, s: Shape) => {
    const had = shapeOf.get(k);
    if (had && had !== s) throw new SolveError(`One stretch of outline can’t be both ${SHAPE_WORDS[had]} and ${SHAPE_WORDS[s]}.`);
    shapeOf.set(k, s);
  };
  const featurePieces = new Map<number, string[]>();
  work.forEach((cw, c) => cw.pieces.forEach((p, i) => p.kind === 'feature' && featurePieces.set(p.feature, [...(featurePieces.get(p.feature) ?? []), key({ c, i })])));
  const all = new Set<string>();
  for (const k of refs.flat().map(key)) {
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
  input.constraints.forEach((con, n) => {
    if (con.kind !== 'line' && con.kind !== 'circle' && con.kind !== 'ellipse') return;
    const ks = refs[n]!.map(key);
    for (const k of ks) {
      same.union(ks[0]!, k);
      want(k, con.kind);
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
  for (const pieces of [...members.values()].sort((a, b) => byPiece(a[0]!, b[0]!))) {
    const wanted = new Set(pieces.map((k) => shapeOf.get(k)).filter((s): s is Shape => !!s));
    if (wanted.size > 1) throw new SolveError(`One stretch of outline can’t be both ${[...wanted].map((s) => SHAPE_WORDS[s]).join(' and ')}.`);
    let shape = [...wanted][0];
    if (!shape) {
      const kinds = new Set(pieces.map((k) => drawnShape(pieceOf(k))));
      if (kinds.size !== 1 || kinds.has(null)) throw new SolveError('A stretch drawn as curves has to be made a line, an arc or an ellipse before it can be held to anything else.');
      shape = [...kinds][0]!;
    }
    const pts: Point[] = [];
    for (const k of pieces) pts.push(...fitSamples(work[unkey(k).c]!, unkey(k).i));
    // Too few to fit: a line through its ends, where it has no samples of its own.
    if (pts.length < 2) for (const k of pieces) pts.push(...ends(work[unkey(k).c]!, unkey(k).i));
    if (shape !== 'line' && pts.length < 6) throw new SolveError(`A stretch of outline this short can’t be made ${SHAPE_WORDS[shape]}.`);
    pieces.forEach((k) => curveOf.set(k, curves.length));
    curves.push({ shape, pieces, pts });
  }

  // Directions, radii and centres tied together: the ties first, then the directions lines are held to.
  const directions = new Ties();
  const radii = new Ties();
  const centres = new Ties();
  const curvesOf = (n: number) => [...new Set(refs[n]!.map((p) => curveOf.get(key(p))!))];
  const need = (cs: number[], ok: Shape[], what: string) => {
    for (const c of cs) if (!ok.includes(curves[c]!.shape)) throw new SolveError(`Only ${what} can be held to that, and one of these is ${SHAPE_WORDS[curves[c]!.shape]}.`);
  };
  input.constraints.forEach((con, n) => {
    const cs = curvesOf(n);
    const id = (c: number) => String(c);
    if (con.kind === 'parallel' || con.kind === 'perpendicular' || con.kind === 'direction') need(cs, ['line'], 'lines');
    if (con.kind === 'perpendicular' && cs.length !== 2) throw new SolveError('A right angle is between two different lines.');
    if (con.kind === 'parallel' || con.kind === 'perpendicular') {
      for (const c of cs.slice(1)) {
        if (!directions.union(id(cs[0]!), id(c), con.kind === 'perpendicular' ? 90 : 0)) throw new SolveError('These lines can’t be both parallel and at a right angle.');
      }
    } else if (con.kind === 'radius') {
      need(cs, ['circle'], 'arcs and circles');
      for (const c of cs) radii.union(id(cs[0]!), id(c));
    } else if (con.kind === 'centre') {
      need(cs, ['circle', 'ellipse'], 'arcs, circles and ellipses');
      for (const c of cs) centres.union(id(cs[0]!), id(c));
    }
  });
  const fixedAngle = new Map<string, LineAngle>();
  input.constraints.forEach((con, n) => {
    if (con.kind !== 'direction') return;
    for (const c of curvesOf(n)) {
      const { root, turn } = directions.find(String(c));
      const a = ((((con.angle - turn) % 180) + 180) % 180) as LineAngle;
      const had = fixedAngle.get(root);
      if (had !== undefined && had !== a) throw new SolveError('These lines can’t run in both of those directions at once.');
      fixedAngle.set(root, a);
    }
  });

  solveLines(curves, directions, fixedAngle);
  solveRound(curves, radii, centres);
  return place(g, work, features, smooth, curves);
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

/** Each line through its own samples' centre, in the direction its tied set best fits, or the one it is held to. */
function solveLines(curves: Solved[], directions: Ties, fixedAngle: Map<string, LineAngle>): void {
  const lines = curves.map((c, n) => ({ c, n })).filter(({ c }) => c.shape === 'line');
  const centre = (pts: Point[]) => ({ x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length });
  // Each tied set's direction, from all its lines' samples, each turned back by its angle from the set's.
  const sets = new Map<string, { n: number; turn: number }[]>();
  for (const { n } of lines) {
    const { root, turn } = directions.find(String(n));
    sets.set(root, [...(sets.get(root) ?? []), { n, turn }]);
  }
  for (const [root, list] of sets) {
    const fixed = fixedAngle.get(root);
    let base: Point;
    if (fixed !== undefined) base = EXACT[fixed];
    else if (list.length === 1) {
      const L = fitLine(curves[list[0]!.n]!.pts);
      base = { x: L.dx, y: L.dy };
    } else {
      let sxx = 0;
      let syy = 0;
      let sxy = 0;
      for (const { n, turn } of list) {
        const pts = curves[n]!.pts;
        const c = centre(pts);
        for (const p of pts) {
          let dx = p.x - c.x;
          let dy = p.y - c.y;
          // Turned back by the line's angle from the set's: 0 or 90 degrees.
          if (turn === 90) [dx, dy] = [dy, -dx];
          sxx += dx * dx;
          syy += dy * dy;
          sxy += dx * dy;
        }
      }
      const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      base = { x: Math.cos(th), y: Math.sin(th) };
    }
    for (const { n, turn } of list) {
      const d = turn === 90 ? { x: -base.y, y: base.x } : base;
      const c = centre(curves[n]!.pts);
      curves[n]!.prim = { kind: 'line', line: { cx: c.x, cy: c.y, dx: d.x, dy: d.y } };
    }
  }
}

/** The circles and ellipses, by least squares, with each tied radius and centre one value. */
function solveRound(curves: Solved[], radii: Ties, centres: Ties): void {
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
  // The parameters: a centre for each tied set of centres, a radius for each tied set of radii, and each ellipse's own axes and turn.
  const x: number[] = [];
  const centreAt = new Map<string, number>();
  const radiusAt = new Map<string, number>();
  const groups = (list: { n: number }[], ties: Ties) => {
    const out = new Map<string, number[]>();
    for (const { n } of list) {
      const { root } = ties.find(String(n));
      out.set(root, [...(out.get(root) ?? []), n]);
    }
    return out;
  };
  const centreOf = (P: Prim) => (P.kind === 'circle' ? { x: P.circle.cx, y: P.circle.cy } : P.kind === 'ellipse' ? { x: P.ellipse.cx, y: P.ellipse.cy } : { x: 0, y: 0 });
  for (const [root, ns] of groups(round, centres)) {
    centreAt.set(root, x.length);
    x.push(ns.reduce((a, n) => a + centreOf(start.get(n)!).x, 0) / ns.length, ns.reduce((a, n) => a + centreOf(start.get(n)!).y, 0) / ns.length);
  }
  for (const [root, ns] of groups(round.filter(({ c }) => c.shape === 'circle'), radii)) {
    radiusAt.set(root, x.length);
    x.push(ns.reduce((a, n) => a + (start.get(n) as { circle: Circle }).circle.r, 0) / ns.length);
  }
  const axesAt = new Map<number, number>();
  for (const { c, n } of round) {
    if (c.shape !== 'ellipse') continue;
    const E = (start.get(n) as { ellipse: Ellipse }).ellipse;
    axesAt.set(n, x.length);
    x.push(E.rx, E.ry, E.angle);
  }
  const terms: Term[] = round.map(({ c, n }) => {
    const ci = centreAt.get(centres.find(String(n)).root)!;
    if (c.shape === 'circle') {
      const ri = radiusAt.get(radii.find(String(n)).root)!;
      return {
        pts: c.pts,
        deps: [ci, ci + 1, ri],
        offset: (v, p, grad) => {
          const dx = p.x - v[ci]!;
          const dy = p.y - v[ci + 1]!;
          const d = Math.hypot(dx, dy) || 1e-12;
          if (grad) {
            grad[0] = -dx / d;
            grad[1] = -dy / d;
            grad[2] = -1;
          }
          return d - v[ri]!;
        },
      };
    }
    const ai = axesAt.get(n)!;
    const deps = [ci, ci + 1, ai, ai + 1, ai + 2];
    const at = (v: Float64Array): Ellipse => ({ cx: v[ci]!, cy: v[ci + 1]!, rx: Math.abs(v[ai]!), ry: Math.abs(v[ai + 1]!), angle: v[ai + 2]! });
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
  leastSquares(v, terms);
  for (const { c, n } of round) {
    const ci = centreAt.get(centres.find(String(n)).root)!;
    if (c.shape === 'circle') {
      const ri = radiusAt.get(radii.find(String(n)).root)!;
      c.prim = { kind: 'circle', circle: { cx: v[ci]!, cy: v[ci + 1]!, r: Math.abs(v[ri]!) } };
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
    c.prim = { kind: 'ellipse', ellipse: { cx: v[ci]!, cy: v[ci + 1]!, rx, ry, angle } };
  }
}

/**
 * The constrained pieces on their curves, and the knots at their ends moved
 * onto them (see the top of this file), with the directions curves leave
 * them in. Returns the chains whose drawing changed.
 */
function place(g: BoundaryGraph, work: ChainWork[], features: Feature[], smooth: SmoothEnds, curves: Solved[]): Set<number> {
  const dirty = new Set<number>();
  curves.forEach((cv, n) => {
    const P = cv.prim!;
    // A run of several lines is drawn as one line.
    const run = P.kind === 'line' && cv.pieces.length > 1 ? (cv.pieces.map((k) => work[unkey(k).c]!.pieces[unkey(k).i]!).find((p) => p.kind === 'feature' && p.line)?.feature ?? features.length + n) : undefined;
    for (const k of cv.pieces) {
      const { c, i } = unkey(k);
      const piece = work[c]!.pieces[i]!;
      const feature = piece.kind === 'feature' ? features[piece.feature] : undefined;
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
      if (run !== undefined) piece.run = run;
      dirty.add(c);
    }
  });

  // What meets at each knot: at a junction, every chain's piece that ends there.
  interface Meeting {
    at: Point;
    fixed: number[];
    free: Prim[];
    through: Point | null;
    knots: { c: number; knot: Knot; fixed: number | undefined }[];
  }
  const meetings = new Map<string, Meeting>();
  work.forEach((cw, c) => {
    const K = cw.knots.length;
    const closed = g.chains[c]!.closed;
    cw.knots.forEach((knot, i) => {
      const id = knot.junction >= 0 ? `j${knot.junction}` : `k${c}:${i}`;
      const e = meetings.get(id) ?? { at: knot.pos, fixed: [], free: [], through: null, knots: [] };
      meetings.set(id, e);
      const before = closed || i > 0 ? cw.pieces[(i - 1 + K) % K] : undefined;
      const after = i < cw.pieces.length ? cw.pieces[i] : undefined;
      let own: number | undefined;
      for (const piece of [before, after]) {
        if (!piece) continue;
        if (piece.fixed !== undefined) {
          own ??= piece.fixed;
          if (!e.fixed.includes(piece.fixed)) e.fixed.push(piece.fixed);
        } else if (piece.line) e.free.push({ kind: 'line', line: piece.line });
        else if (piece.circle && piece.kind !== 'curve') e.free.push({ kind: 'circle', circle: piece.circle });
        else if (!knot.corner && knot.tangent) e.through = knot.tangent;
      }
      e.knots.push({ c, knot, fixed: own });
    });
  });
  for (const e of meetings.values()) {
    if (!e.fixed.length) continue;
    const prims = e.fixed.map((n) => curves[n]!.prim!);
    let to: Point | null = null;
    // How far the knot may move to where they cross: further the further they moved from it.
    const reach = SOLVE.SLIDE + 2 * Math.max(...prims.map((P) => dist(e.at, project(P, e.at))));
    if (prims.length >= 2) {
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
      for (const F of [...e.free, ...along]) {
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
        const t = tangentOf(curves[fixed]!.prim!, to);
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
