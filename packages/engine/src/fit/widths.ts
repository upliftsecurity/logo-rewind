// Widths (upliftsecurity/logo-rewind#7): bands and gaps of one width. A
// width constraint names pieces in pairs, each pair the two sides of a band
// or a gap; every pair is held one width apart, the width the pairs measure
// on the fit, their stretches facing each other averaged. Two lines are held
// parallel and two circles concentric that far apart, exactly (solve.ts).
// Where a side is drawn as curves, the samples of its stretch that faces the
// other side move onto the line, circle or ellipse the other side lies on,
// carried out by the width, or, where both are curves, onto their middle
// line carried out by half the width either way, and the curves are fitted
// again through them closely: the two keep the width within a tenth of a
// pixel. Toward an ellipse a side is held all along: the band one of whose
// sides is made an ellipse keeps its width, where the fit had it narrower too.
// Where a middle line runs on from a stretch held to a line or circle, it
// starts on that one carried out by half the width (runOn), so a band's
// curves carry on from its straight sides without a step (#70).
import { applyToPoint, invert, multiply } from '../model/matrix.ts';
import type { Constraint, Matrix, Point } from '../model/types.ts';
import { cross, dist, dot, unit, type Line } from './curves.ts';
import { drawChain, drawPiece, type ChainDrawing } from './draw.ts';
import { segPoint } from './drawing.ts';
import type { BoundaryGraph } from './graph.ts';
import { carryEase, implicitOf, pieceSamples, project, targetOf, type Prim, type SolvePiece, type Target } from './solve.ts';
import type { ChainWork, Knot } from './work.ts';

export const WIDTH = {
  /** Label px between the points a drawing is followed by. */
  STEP: 0.25,
  /** Label px: the tolerance a held sample is drawn within. */
  HELD: 0.02,
  /** A side faces the other where it lies within this share of the width of it, or NEAR_MIN, whichever is more (facingNear). */
  NEAR: 0.2,
  /** Radians: a side faces the other only where the two run within this of one way. */
  TURN: (30 * Math.PI) / 180,
  /** Label px: see NEAR. */
  NEAR_MIN: 1,
  /** Label px: the baseline a middle line's direction is read over, either way. */
  BASELINE: 2,
  /** Sine of the least angle a boundary meets a side at, for the side's knot to slide along it. */
  ACROSS: 0.2,
  /** Past a held stretch's end, the samples ease back onto their own over at least this many times as far as its last sample moved. */
  EASE: 5,
  /** A band's middle line runs on from a stretch held to a line or circle, easing back onto its own over at least this many times as far as it lay from it (runOn). */
  RUN_ON: 30,
};

const sameAt = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

/**
 * Piece `i` of chain `c` (its work `cw`) as it is drawn where solving reads
 * it, where that isn't as its work draws it (keptPieces in gaps.ts); null
 * where it is.
 */
export type DrawnPieces = (c: number, cw: ChainWork, i: number) => ChainDrawing | null;

/** Piece `i` of a chain's drawing, from its knot `i` to the next; as `drawn` has it, given it. */
export function pieceDrawing(g: BoundaryGraph, cw: ChainWork, c: number, i: number, drawn?: DrawnPieces): ChainDrawing {
  const other = drawn?.(c, cw, i);
  if (other) return other;
  // A whole circle or ellipse is one piece; so is a closed chain's one piece from its one knot round to it.
  if (!cw.knots.length || (g.chains[c]!.closed && cw.knots.length === 1)) return drawChain(g, cw, c);
  return { start: cw.knots[i]!.pos, segs: drawPiece(g, cw, c, i) };
}

/** A chain's drawing (`d`, drawChain's from `cw`) split into its pieces: the segments between its knots, in order. */
export function splitPieces(cw: ChainWork, d: ChainDrawing): ChainDrawing[] {
  const K = cw.knots.length;
  if (!K) return [d];
  const out: ChainDrawing[] = [{ start: d.start, segs: [] }];
  let p = 0;
  for (const s of d.segs) {
    out[p]!.segs.push(s);
    if (sameAt(s.seg.to, cw.knots[(p + 1) % K]!.pos) && p < cw.pieces.length - 1) {
      p++;
      out.push({ start: s.seg.to, segs: [] });
    }
  }
  while (out.length < cw.pieces.length) out.push({ start: cw.knots[out.length]!.pos, segs: [] });
  return out;
}

/** Points along a drawing about `step` apart, from its start to its end. */
export function followDrawing(d: ChainDrawing, step = WIDTH.STEP): Point[] {
  const out: Point[] = [d.start];
  let from = d.start;
  for (const { seg } of d.segs) {
    // The segment's length, roughly, from 16 chords.
    let len = 0;
    let prev = from;
    for (let k = 1; k <= 16; k++) {
      const p = segPoint(from, seg, k / 16);
      len += dist(prev, p);
      prev = p;
    }
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 1; k <= n; k++) out.push(segPoint(from, seg, k / n));
    from = seg.to;
  }
  return out;
}

/** The nearest point of a polyline to q: where, how far, along which segment and how far along it, and whether it lies inside the polyline rather than at an end. */
export interface Nearest {
  p: Point;
  d: number;
  s: number;
  t: number;
  inside: boolean;
}

/** A polyline with each run of its segments boxed, to find the nearest point quickly. */
export class Polyline {
  private readonly boxes: { i0: number; i1: number; x0: number; y0: number; x1: number; y1: number }[] = [];

  readonly pts: readonly Point[];

  constructor(pts: readonly Point[]) {
    this.pts = pts;
    const RUN = 32;
    for (let i0 = 0; i0 < pts.length - 1; i0 += RUN) {
      const i1 = Math.min(pts.length - 1, i0 + RUN);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = i0; i <= i1; i++) [x0, y0, x1, y1] = [Math.min(x0, pts[i]!.x), Math.min(y0, pts[i]!.y), Math.max(x1, pts[i]!.x), Math.max(y1, pts[i]!.y)];
      this.boxes.push({ i0, i1, x0, y0, x1, y1 });
    }
  }

  nearest(q: Point): Nearest | null {
    const { pts } = this;
    if (pts.length === 1) return { p: pts[0]!, d: dist(pts[0]!, q), s: 0, t: 0, inside: false };
    let best: Nearest | null = null;
    const order = this.boxes.map((b) => ({ b, d: Math.hypot(Math.max(b.x0 - q.x, 0, q.x - b.x1), Math.max(b.y0 - q.y, 0, q.y - b.y1)) })).sort((a, b) => a.d - b.d);
    for (const { b, d } of order) {
      if (best && d > best.d) break;
      for (let i = b.i0; i < b.i1; i++) {
        const a = pts[i]!;
        const e = pts[i + 1]!;
        const l2 = (e.x - a.x) ** 2 + (e.y - a.y) ** 2;
        const t = l2 ? Math.max(0, Math.min(1, ((q.x - a.x) * (e.x - a.x) + (q.y - a.y) * (e.y - a.y)) / l2)) : 0;
        const p = { x: a.x + (e.x - a.x) * t, y: a.y + (e.y - a.y) * t };
        const dd = dist(p, q);
        if (!best || dd < best.d) best = { p, d: dd, s: i, t, inside: true };
      }
    }
    if (best) best.inside = !((best.s === 0 && best.t <= 0) || (best.s === pts.length - 2 && best.t >= 1));
    return best;
  }

  /** The direction along the polyline at a place on it, read over `base` points either way. */
  direction(s: number, base: number): Point {
    const { pts } = this;
    const a = pts[Math.max(0, s - base)]!;
    const b = pts[Math.min(pts.length - 1, s + 1 + base)]!;
    return unit({ x: b.x - a.x, y: b.y - a.y });
  }
}

/** One side of a pair as solving left it, in the plane the pair lies in: its piece, the isometry it lies there by, and its line, circle or ellipse if it is one. */
export interface Side {
  piece: SolvePiece;
  c: number;
  i: number;
  prim: Prim | null;
  /** Its drawing followed, in the plane the pair lies in. */
  pts: Point[];
}

/** How far apart two sides are where they face each other: their points' distances from each other, within facingNear of the middle one, averaged; and how long those stretches are. */
export function measurePair(a: Point[], b: Point[]): { mean: number; length: number } | null {
  const B = new Polyline(b);
  const A = new Polyline(a);
  const turn = Math.sin(WIDTH.TURN);
  // Each point's distance from the other side, where its nearest point lies inside it and the two run within WIDTH.TURN of one way there.
  const near = (from: Polyline, to: Polyline) =>
    from.pts.flatMap((p, i) => {
      const n = to.nearest(p);
      if (!n?.inside) return [];
      return Math.abs(cross(from.direction(Math.min(i, from.pts.length - 2), 4), to.direction(n.s, 4))) <= turn ? [n.d] : [];
    });
  const sorted = [...near(A, B), ...near(B, A)].sort((x, y) => x - y);
  if (!sorted.length) return null;
  const mid = sorted[sorted.length >> 1]!;
  const facing = sorted.filter((d) => Math.abs(d - mid) <= facingNear(mid));
  if (!facing.length) return null;
  return { mean: facing.reduce((s, d) => s + d, 0) / facing.length, length: (facing.length * WIDTH.STEP) / 2 };
}

/** A prim's offset at p: its implicit function's value, signed (lines and circles exactly their distance). */
function signedOffset(P: Prim, p: Point): number {
  const q = project(P, p);
  const g = implicitOf(P, q);
  const n = unit({ x: g.gx, y: g.gy });
  return dot({ x: p.x - q.x, y: p.y - q.y }, n);
}

/** The unit normal of a prim at a point on it, the way its implicit function grows. */
function primNormal(P: Prim, q: Point): Point {
  const g = implicitOf(P, q);
  return unit({ x: g.gx, y: g.gy });
}

/** The parameter of a target's point nearest p, near the one its own start gives: sampled either way, then narrowed (golden section). */
function nearestOnTarget(T: Target, p: Point): number {
  const t0 = T.start(p);
  const SPAN = 0.6;
  const N = 48;
  let best = t0;
  let bd = dist(T.at(t0), p);
  for (let k = -N; k <= N; k++) {
    const t = t0 + (SPAN * k) / N;
    const d = dist(T.at(t), p);
    if (d < bd) [best, bd] = [t, d];
  }
  let lo = best - SPAN / N;
  let hi = best + SPAN / N;
  const g = (Math.sqrt(5) - 1) / 2;
  for (let it = 0; it < 60; it++) {
    const a = hi - g * (hi - lo);
    const b = lo + g * (hi - lo);
    if (dist(T.at(a), p) < dist(T.at(b), p)) hi = b;
    else lo = a;
  }
  return (lo + hi) / 2;
}

/** How far from the width a side may lie on the fit and still face the other across it (facing). */
export function facingNear(w: number): number {
  return Math.max(WIDTH.NEAR_MIN, WIDTH.NEAR * w);
}

/**
 * A stretch a width holds, in the plane its pair lies in: its points (one run
 * of samples held), the other side it is held the width from (its line, circle
 * or ellipse as drawn, or the points its own runs are held to, run after run),
 * that width, and the constraint and pair (its index among the constraint's
 * pairs) holding it.
 */
export interface HeldStretch {
  pts: Point[];
  other: Point[];
  width: number;
  of: Constraint;
  pair: number;
}

/** Where a sample of one side goes to lie the width from the other: its target, how far from the width it lies now, and the other side's direction there. */
type Toward = (p: Point) => { to: Point; off: number; d: number; along: Point; past?: boolean } | null;

/**
 * Holds the pairs with a side drawn as curves one width `w` apart (see the
 * top of this file), in place. A sample of such a side faces a side it is
 * paired with where its nearest point on that side lies inside it, not at an
 * end, the two run the same way there within WIDTH.TURN, and it lies within
 * facingNear(w) of the width from it; of several, the one it lies nearest the
 * width from. Facing samples move onto that side's line, circle or ellipse
 * carried out by the width, or, where both sides are curves, onto their
 * middle line carried out by half of it, and are held closely; a few beyond
 * move part of the way, less the further they are. Toward an ellipse a sample
 * faces it however far it lies from the width, past the end of the stretch
 * it is paired with too (a stretch it faces before one it faces past its
 * end), and keeps to the side of it most of its side lies on. The knots at a
 * side's ends move where its held stretch reaches them, along the boundary
 * that meets the side there, or a symmetry's line (`rails`, by junction)
 * they stay on: a width's worth at most, twice that toward an ellipse.
 * Returns the chains to draw again, and the stretches held.
 */
export function holdCurveWidths(g: BoundaryGraph, work: ChainWork[], pairs: { a: Side; b: Side; follow?: 'a' | 'b'; pair: number }[], w: number, of: Constraint, rails?: ReadonlyMap<number, Line>): { dirty: Set<number>; held: HeldStretch[] } {
  const dirty = new Set<number>();
  const held: HeldStretch[] = [];
  const near = facingNear(w);
  const blend = Math.max(10, Math.round(w / 2));
  const turn = Math.sin(WIDTH.TURN);
  // Each side drawn as curves, by its piece, with a way toward each side it is paired with.
  const sides = new Map<string, { side: Side; toward: { other: Side; toward: Toward; middle: Point[] | null; whole: boolean }[] }>();
  const keyOf = (s: Side) => `${s.piece.key}|${s.piece.T.join(',')}`;
  // The pair each side and the side it faces make.
  const pairOf = new Map<Side, Map<Side, number>>();
  let pair = 0;
  // `whole`: held wherever it faces the other side, however far from the width it lies (toward an ellipse).
  const add = (side: Side, other: Side, toward: Toward, middle: Point[] | null, whole = false) => {
    const k = keyOf(side);
    const e = sides.get(k) ?? sides.set(k, { side, toward: [] }).get(k)!;
    e.toward.push({ other, toward, middle, whole });
    (pairOf.get(e.side) ?? pairOf.set(e.side, new Map()).get(e.side)!).set(other, pair);
  };
  const base = Math.max(1, Math.round(WIDTH.BASELINE / WIDTH.STEP));
  // Toward a side's line, circle or ellipse carried out by the width: its nearest point on the curve that far out (an ellipse's isn't its nearest point on the ellipse carried out, where it turns tightly).
  // Toward an ellipse, the side `from` keeps to one side of it all along, the one most of its points lie on: an ellipse can move
  // past where a few of them lay.
  const towardPrim = (P: Side, from?: Side): Toward => {
    const line = new Polyline(P.pts);
    const out = new Map<number, Target>();
    const keep = from && P.prim!.kind === 'ellipse' ? Math.sign(from.pts.reduce((t, p) => t + Math.sign(signedOffset(P.prim!, p)), 0)) || 1 : 0;
    return (p) => {
      // Toward an ellipse, wherever it faces it: past the end of the stretch it is paired with, the ellipse runs on.
      const n = line.nearest(p);
      if (!n?.inside && !keep) return null;
      const q = project(P.prim!, p);
      const s = signedOffset(P.prim!, p);
      const N = primNormal(P.prim!, q);
      if (P.prim!.kind !== 'ellipse') return { to: { x: q.x + N.x * Math.sign(s) * w, y: q.y + N.y * Math.sign(s) * w }, off: Math.abs(Math.abs(s) - w), d: Math.abs(s), along: { x: -N.y, y: N.x } };
      const side = keep || Math.sign(s) || 1;
      const T = out.get(side) ?? out.set(side, targetOf(P.prim!, side * w)).get(side)!;
      const t = nearestOnTarget(T, p);
      const to = T.at(t);
      const a = T.at(t - 1e-4);
      const b = T.at(t + 1e-4);
      return { to, off: dist(p, to), d: Math.abs(s), along: unit({ x: b.x - a.x, y: b.y - a.y }), ...(n?.inside ? {} : { past: true }) };
    };
  };
  // Toward a side as drawn, carried out by the width.
  const towardDrawn = (P: Side): Toward => {
    const line = new Polyline(P.pts);
    return (p) => {
      const n = line.nearest(p);
      if (!n?.inside) return null;
      const t = line.direction(n.s, base);
      const N = { x: -t.y, y: t.x };
      const s = dot({ x: p.x - n.p.x, y: p.y - n.p.y }, N) >= 0 ? 1 : -1;
      return { to: { x: n.p.x + N.x * s * w, y: n.p.y + N.y * s * w }, off: Math.abs(n.d - w), d: n.d, along: t };
    };
  };
  // A pair that is another's image under a symmetry (the same pieces, drawn once, mapped by other isometries) is held once, as that one is.
  const seen = new Map<string, { pair: number; T: Matrix }>();
  const images: { of: number; pair: number; M: Matrix }[] = [];
  const sig = (x: Side, y: Side, f?: string) => `${x.piece.key}|${y.piece.key}|${f ?? ''}|${multiply(invert(x.piece.T), y.piece.T).map((v) => v.toFixed(6)).join(',')}`;
  // Each side drawn as curves held to a line, circle or ellipse, with that one.
  const heldToPrim = pairs.flatMap(({ a, b }) => (!a.prim === !b.prim ? [] : [a.prim ? { X: b, Q: a } : { X: a, Q: b }]));
  for (const { a, b, follow, pair: j } of pairs) {
    const key = sig(a, b, follow);
    const had = seen.get(key) ?? seen.get(sig(b, a, follow === 'a' ? 'b' : follow === 'b' ? 'a' : undefined));
    if (had) {
      images.push({ of: had.pair, pair: j, M: multiply(a.piece.T, invert(had.T)) });
      continue;
    }
    seen.set(key, { pair: j, T: a.piece.T });
    pair = j;
    if (a.prim && b.prim) continue;
    const [C, P] = follow === 'a' ? [a, b] : [b, a];
    if (follow && !C.prim) {
      // One side follows the other, which stays as it is: drawn as curves from now on.
      const piece = work[C.c]!.pieces[C.i]!;
      if (piece.kind !== 'curve') {
        piece.kind = 'curve';
        piece.line = null;
        piece.circle = null;
        delete piece.ellipse;
        delete piece.run;
      }
      add(C, P, P.prim ? towardPrim(P, C) : towardDrawn(P), null, P.prim?.kind === 'ellipse');
      continue;
    }
    if (a.prim || b.prim) {
      const [Q, D] = a.prim ? [a, b] : [b, a];
      add(D, Q, towardPrim(Q, D), null, Q.prim!.kind === 'ellipse');
      continue;
    }
    // Both curves: the middle line, halfway from each point of a to the nearest of b where they face.
    const B = new Polyline(b.pts);
    const A = new Polyline(a.pts);
    const mids = a.pts
      .map((p, i) => ({ p, i, n: B.nearest(p) }))
      .filter((x) => x.n?.inside && Math.abs(x.n.d - w) <= near && Math.abs(cross(A.direction(Math.min(x.i, a.pts.length - 2), 4), B.direction(x.n.s, 4))) <= turn)
      .map(({ p, n }) => ({ x: (p.x + n!.p.x) / 2, y: (p.y + n!.p.y) / 2 }));
    if (mids.length < 2) continue;
    // A sample faces the middle line as the two sides lie, and moves out from it where it runs on from a stretch held to a line or circle.
    const M = new Polyline(mids);
    const R = new Polyline(runOn(mids, [a, b], heldToPrim, w, near));
    const toward: Toward = (p) => {
      const n = M.nearest(p);
      if (!n?.inside) return null;
      const t = M.direction(n.s, base);
      const N = { x: -t.y, y: t.x };
      const s = dot({ x: p.x - n.p.x, y: p.y - n.p.y }, N) >= 0 ? 1 : -1;
      const [r0, r1] = [R.pts[n.s]!, R.pts[n.s + 1]!];
      const at = { x: r0.x + (r1.x - r0.x) * n.t, y: r0.y + (r1.y - r0.y) * n.t };
      const u = R.direction(n.s, base);
      const V = { x: -u.y, y: u.x };
      return { to: { x: at.x + (V.x * s * w) / 2, y: at.y + (V.y * s * w) / 2 }, off: Math.abs(2 * n.d - w), d: 2 * n.d, along: t };
    };
    add(a, b, toward, mids);
    add(b, a, toward, mids);
  }
  // Each side's samples onto the side they face, and the held stretches for each side they face.
  const targetsOf = new Map<string, Map<Side, Point[][]>>();
  for (const [k, { side, toward }] of sides) {
    const cw = work[side.c]!;
    const T = side.piece.T;
    const Ti = invert(T);
    const own = new Polyline(side.pts);
    const idx = pieceSamples(cw, side.i);
    // A side's direction is read over `look` points of its drawing either way.
    const look = 4;
    const found = idx.map((kk) => {
      const p = applyToPoint(T, cw.samples[kk]!);
      const n = own.nearest(p);
      const dir = n ? own.direction(n.s, look) : null;
      // Toward each side it is paired with, where it lies inside it; the nearest of those it faces.
      const each = new Map<Side, { to: Point; off: number; d: number }>();
      let best: { to: Point; off: number; d: number; past?: boolean; other: Side } | null = null;
      for (const { other, toward: f } of toward) {
        const o = f(p);
        if (!o) continue;
        each.set(other, o);
        if (dir && Math.abs(cross(dir, o.along)) > turn) continue;
        // A side it faces where that lies, before one it faces past its end (on the ellipse it runs on along).
        if (!best || (best.past && !o.past) || (!best.past === !o.past && o.d < best.d)) best = { ...o, other };
      }
      // Within `look` of the piece's ends, where its direction is read across the knot there.
      const end = !n || n.s < look || n.s + 1 + look > side.pts.length - 1;
      return { k: kk, o: best, each, end };
    });
    // Toward an ellipse, a side is held all along where it faces it: the ellipse made of a band's side, the band keeps its width there.
    const whole = new Set(toward.filter((t) => t.whole).map((t) => t.other));
    const facing = found.map((x) => !!x.o && (x.o.off <= near || whole.has(x.o.other)));
    // Next to a knot, the side's direction is read partly beyond it, round any
    // corner there: a sample that faces the side the samples beyond it face
    // but for its direction faces it, so a held stretch that runs up to the
    // knot reaches it.
    for (const [from, step] of [[0, 1], [found.length - 1, -1]] as const) {
      let j = from;
      while (j >= 0 && j < found.length && !facing[j] && found[j]!.end) j += step;
      if (j !== from && j >= 0 && j < found.length && facing[j]) {
        const other = found[j]!.o!.other;
        for (let i = j - step; i !== from - step; i -= step) {
          const o = found[i]!.each.get(other);
          if (!o || (o.off > near && !whole.has(other))) break;
          found[i]!.o = { ...o, other };
          facing[i] = true;
        }
      }
    }
    if (!facing.some(Boolean)) continue;
    cw.held ??= new Uint8Array(cw.samples.length);
    // Each run of facing samples held from one side, apart.
    const targets = new Map<Side, Point[][]>();
    const all: Point[] = [];
    // Facing samples onto their targets. The rest carried along smoothly:
    // between two held stretches, by what moved either end, in proportion;
    // past a held stretch's end, by what moved its last sample, less the
    // further they are, over WIDTH.EASE times that far or `blend` samples.
    const move = found.map(({ k: kk, o }, j) => {
      if (!facing[j]) return null;
      const to = applyToPoint(Ti, o!.to);
      const q = cw.samples[kk]!;
      return { x: to.x - q.x, y: to.y - q.y };
    });
    const heldAt = move.map((m, j) => (m ? j : -1)).filter((j) => j >= 0);
    const ease = (t: number) => t * t * (3 - 2 * t);
    let along = 0;
    for (let j = 1; j < found.length; j++) along += dist(cw.samples[found[j]!.k]!, cw.samples[found[j - 1]!.k]!);
    const spacing = Math.max(1e-9, along / Math.max(1, found.length - 1));
    const next = found.map(({ k: kk, o }, j) => {
      const q = cw.samples[kk]!;
      if (facing[j]) return applyToPoint(Ti, o!.to);
      const after = heldAt.find((h) => h > j);
      const before = [...heldAt].reverse().find((h) => h < j);
      if (before !== undefined && after !== undefined && after - before <= 2 * blend) {
        const f = (j - before) / (after - before);
        const [u, v] = [move[before]!, move[after]!];
        return { x: q.x + u.x + (v.x - u.x) * f, y: q.y + u.y + (v.y - u.y) * f };
      }
      const h = before === undefined ? after! : after === undefined ? before : j - before <= after - j ? before : after;
      const d = move[h]!;
      const reach = Math.max(blend, Math.ceil((WIDTH.EASE * Math.hypot(d.x, d.y)) / spacing));
      const gap = Math.abs(j - h);
      if (gap >= reach) return q;
      const f = 1 - ease(gap / reach);
      return { x: q.x + d.x * f, y: q.y + d.y * f };
    });
    found.forEach(({ k: kk, o }, j) => {
      cw.samples[kk] = next[j]!;
      if (!facing[j]) return;
      cw.tol[kk] = WIDTH.HELD;
      cw.held![kk] = 1;
      const runs = targets.get(o!.other) ?? targets.set(o!.other, []).get(o!.other)!;
      if (j > 0 && facing[j - 1] && found[j - 1]!.o!.other === o!.other) runs[runs.length - 1]!.push(o!.to);
      else runs.push([o!.to]);
      all.push(o!.to);
    });
    dirty.add(side.c);
    targetsOf.set(k, targets);
    // The knots the held stretch reaches: onto the side where it now lies.
    const K = cw.knots.length;
    if (!K) continue;
    const target = new Polyline(all);
    const ends: { knot: Knot; first: boolean; other: Side }[] = [];
    if (facing[0]) ends.push({ knot: cw.knots[side.i]!, first: true, other: found[0]!.o!.other });
    if (facing[facing.length - 1]) ends.push({ knot: cw.knots[(side.i + 1) % K]!, first: false, other: found[found.length - 1]!.o!.other });
    for (const { knot, first, other } of ends) {
      const at = applyToPoint(T, knot.pos);
      // Held all along toward an ellipse, a side can move further: its knot slides up to twice the width.
      const to = slideOnto(g, work, side, knot, at, target, other, w, first, knot.junction >= 0 ? rails?.get(knot.junction) : undefined, whole.has(other) ? 2 * w : w);
      if (!to) continue;
      const pos = applyToPoint(Ti, to);
      moveKnot(work, side.c, knot, pos, dirty);
      // Samples the held stretch carried beyond the knot's new place, as one
      // beside a junction can be, lie evenly between it and the first sample
      // ahead of it: the side leaves the knot forward.
      const n = target.nearest(to);
      if (n) {
        const d = target.direction(n.s, look);
        const inward = first ? d : { x: -d.x, y: -d.y };
        const step = first ? 1 : -1;
        const from = first ? 0 : found.length - 1;
        let j = from;
        for (; j >= 0 && j < found.length; j += step) {
          const p = applyToPoint(T, cw.samples[found[j]!.k]!);
          if (dot({ x: p.x - to.x, y: p.y - to.y }, inward) >= 0) break;
        }
        if (j !== from && j >= 0 && j < found.length) {
          const ahead = cw.samples[found[j]!.k]!;
          const m = Math.abs(j - from);
          for (let i = 0; i < m; i++) {
            const f = (i + 1) / (m + 1);
            cw.samples[found[from + i * step]!.k] = { x: pos.x + (ahead.x - pos.x) * f, y: pos.y + (ahead.y - pos.y) * f };
          }
        }
      }
      // The curve leaves the knot along the side it now lies on.
      if (n && !knot.corner && knot.tangent) {
        const d = target.direction(n.s, 4);
        const back = unit({ x: Ti[0] * d.x + Ti[2] * d.y, y: Ti[1] * d.x + Ti[3] * d.y });
        knot.tangent = dot(back, knot.tangent) >= 0 ? back : { x: -back.x, y: -back.y };
      }
    }
  }
  // Each held stretch with the side it is held from: a line, circle or ellipse as drawn, or that side's own held stretch.
  for (const [k, targets] of targetsOf) {
    const side = sides.get(k)!.side;
    for (const [other, runs] of targets) {
      const theirs = other.prim ? null : targetsOf.get(keyOf(other));
      const back = theirs ? [...theirs.values()].flat(2) : other.pts;
      for (const pts of runs) held.push({ pts, other: back, width: w, of, pair: pairOf.get(side)!.get(other)! });
    }
  }
  for (const { of: from, pair: j, M } of images) {
    for (const h of held.filter((x) => x.pair === from)) held.push({ ...h, pts: h.pts.map((p) => applyToPoint(M, p)), other: h.other.map((p) => applyToPoint(M, p)), pair: j });
  }
  return { dirty, held };
}

/**
 * A band's middle line (`mids`, in order, between `sides`) where it runs on
 * from a stretch of one of its sides held to a line or circle (`held`: each
 * side X held the width from the line or circle Q): at that end it lies on
 * Q carried out by half the width, so both sides run on from that stretch
 * without a step or a turn, easing back onto its own over twice the width,
 * or WIDTH.RUN_ON times as far as it lay from it there, whichever is further
 * (#70).
 */
function runOn(mids: Point[], sides: readonly Side[], held: readonly { X: Side; Q: Side }[], w: number, near: number): Point[] {
  const key = (s: Side) => `${s.piece.key}|${s.piece.T.join(',')}`;
  const mine = held.filter(({ X, Q }) => Q.prim && Q.prim.kind !== 'ellipse' && sides.some((s) => key(s) === key(X)));
  if (!mine.length || mids.length < 2) return mids;
  const along = [0];
  for (let j = 1; j < mids.length; j++) along.push(along[j - 1]! + dist(mids[j - 1]!, mids[j]!));
  // Where it runs on from both ends at once, each end's pull counts by how much of it reaches the point.
  const pulls = mids.map(() => ({ x: 0, y: 0, f: 0 }));
  for (const e of [0, mids.length - 1]) {
    const m = mids[e]!;
    let best: { onto: (p: Point) => Point; off: number } | null = null;
    for (const { X, Q } of mine) {
      const P = Q.prim!;
      const line = new Polyline(Q.pts);
      // Where X faces Q, the middle of the two: Q carried out by half the width toward X.
      const facing = X.pts.filter((p) => line.nearest(p)?.inside && Math.abs(Math.abs(signedOffset(P, p)) - w) <= near);
      const side = Math.sign(facing.reduce((t, p) => t + signedOffset(P, p), 0)) || 1;
      const onto = (p: Point) => {
        const q = project(P, p);
        const n = primNormal(P, q);
        return { x: q.x + (n.x * side * w) / 2, y: q.y + (n.y * side * w) / 2 };
      };
      const n = facing.length ? new Polyline(facing.map(onto)).nearest(m) : null;
      const off = dist(m, onto(m));
      if (n && n.d <= w && off <= near && (!best || off < best.off)) best = { onto, off };
    }
    if (best) {
      const reach = Math.max(2 * w, WIDTH.RUN_ON * best.off);
      for (let j = 0; j < mids.length; j++) {
        const f = carryEase(Math.abs(along[j]! - along[e]!) / reach);
        if (f > 0) {
          const to = best.onto(mids[j]!);
          pulls[j] = { x: pulls[j]!.x + (to.x - mids[j]!.x) * f, y: pulls[j]!.y + (to.y - mids[j]!.y) * f, f: pulls[j]!.f + f };
        }
      }
    }
  }
  return mids.map((p, j) => {
    const { x, y, f } = pulls[j]!;
    return f > 0 ? { x: p.x + x / Math.max(1, f), y: p.y + y / Math.max(1, f) } : p;
  });
}

/** Every knot at a knot's place (all the chains' ends at its junction, or itself) moved to pos. */
function moveKnot(work: ChainWork[], c: number, knot: Knot, pos: Point, dirty: Set<number>): void {
  if (knot.junction < 0) {
    knot.pos = pos;
    dirty.add(c);
    return;
  }
  work.forEach((cw, d) => {
    for (const k of cw.knots) {
      if (k.junction !== knot.junction) continue;
      k.pos = pos;
      dirty.add(d);
    }
  });
}

/**
 * Where a knot at the end of a moved stretch goes: along the boundary that
 * meets the side there most squarely (the next piece of its chain, or
 * another chain at its junction), to where that crosses the moved side; or,
 * with none that meets it squarely, onto the moved side's nearest point. A
 * knot on a symmetry's line (`rail`) slides along that, and stays on it. It
 * slides `reach` at most (the width, by default).
 */
function slideOnto(g: BoundaryGraph, work: ChainWork[], side: Side, knot: Knot, at: Point, target: Polyline, other: Side, w: number, first: boolean, rail?: Line, reach = w): Point | null {
  const tn = target.nearest(at);
  if (!tn) return null;
  const along = target.direction(tn.s, 4);
  // The directions boundaries leave the knot in, in the pair's plane.
  const T = side.piece.T;
  const dirs: Point[] = [];
  const lin = (v: Point) => ({ x: T[0] * v.x + T[2] * v.y, y: T[1] * v.x + T[3] * v.y });
  const leave = (cw: ChainWork, c: number, i: number, fromStart: boolean) => {
    const d = i < cw.pieces.length ? pieceDrawing(g, cw, c, i) : undefined;
    if (!d) return;
    const pts = followDrawing(d, 1);
    if (pts.length < 2) return;
    const p0 = fromStart ? pts[0]! : pts[pts.length - 1]!;
    const p1 = fromStart ? pts[Math.min(pts.length - 1, 3)]! : pts[Math.max(0, pts.length - 4)]!;
    dirs.push(unit(lin({ x: p1.x - p0.x, y: p1.y - p0.y })));
  };
  const cw = work[side.c]!;
  const K = cw.knots.length;
  const closed = g.chains[side.c]!.closed;
  if (knot.junction < 0 || (closed && K > 0)) {
    const j = cw.knots.indexOf(knot);
    const i = first ? (j - 1 + K) % K : j;
    if (i !== side.i && i < cw.pieces.length && (closed || (first ? j > 0 : j < cw.pieces.length))) leave(cw, side.c, i, !first);
  }
  if (knot.junction >= 0) {
    work.forEach((o, c) => {
      if (c === side.c || c === other.c) return;
      o.knots.forEach((k, j) => {
        if (k.junction !== knot.junction) return;
        if (j === 0) leave(o, c, 0, true);
        if (j === o.knots.length - 1 && !g.chains[c]!.closed) leave(o, c, o.pieces.length - 1, false);
      });
    });
  }
  let best: Point | null = null;
  let bestCross = WIDTH.ACROSS;
  for (const d of dirs) {
    const s = Math.abs(cross(d, along));
    if (s > bestCross) [best, bestCross] = [d, s];
  }
  // On a rail, along it; where it doesn't cross the moved side, at the rail's point nearest the side's.
  const onRail = rail ? unit(lin({ x: rail.dx, y: rail.dy })) : null;
  if (onRail) best = onRail;
  const fallback = onRail ? { x: at.x + onRail.x * dot({ x: tn.p.x - at.x, y: tn.p.y - at.y }, onRail), y: at.y + onRail.y * dot({ x: tn.p.x - at.x, y: tn.p.y - at.y }, onRail) } : tn.p;
  if (!best) return tn.p;
  // Where the line from the knot along that direction crosses the moved side.
  let hit: Point | null = null;
  let hitT = Infinity;
  const pts = target.pts;
  // The moved side carried on straight a little past its ends, so a knot just beyond them still finds it.
  const ext = [extend(pts[1] ?? pts[0]!, pts[0]!, 3 * w), ...pts, extend(pts[pts.length - 2] ?? pts[pts.length - 1]!, pts[pts.length - 1]!, 3 * w)];
  for (let i = 0; i + 1 < ext.length; i++) {
    const p = ext[i]!;
    const q = ext[i + 1]!;
    const e = { x: q.x - p.x, y: q.y - p.y };
    const den = cross(best, e);
    if (Math.abs(den) < 1e-12) continue;
    const r = { x: p.x - at.x, y: p.y - at.y };
    const t = cross(r, e) / den;
    const u = cross(r, best) / den;
    if (u < 0 || u > 1) continue;
    if (Math.abs(t) < Math.abs(hitT)) [hit, hitT] = [{ x: at.x + best.x * t, y: at.y + best.y * t }, t];
  }
  return hit && Math.abs(hitT) <= reach ? hit : fallback;
}

const extend = (from: Point, to: Point, by: number): Point => {
  const d = unit({ x: to.x - from.x, y: to.y - from.y });
  return { x: to.x + d.x * by, y: to.y + d.y * by };
};
