// Corners (upliftsecurity/logo-rewind#7): rounded corners made arcs. A
// corner constraint names pieces, each a rounded corner between two straight
// stretches; every one is made an arc of one radius that meets the straight
// stretch either side without a bend. That stretch is the line the outline
// carries on along past the corner's end, where it passes smoothly into one;
// where the corner's own piece runs straight on to a sharp corner (Kansei's
// stem, whose top-left curve runs on along the top edge), that straight tail
// is split off as a line of its own. Each line stays as it is drawn, through
// its far end; the arc's ends slide along the lines to where it touches them.
// The radius is the one that best fits every corner's own samples at once.
import { dist, dot, fitCubic, scale, unit, type Circle, type Line } from './curves.ts';
import type { BoundaryGraph } from './graph.ts';
import { FIT } from './params.ts';
import { SolveError, pieceSamples, unkey, type SolvePiece } from './solve.ts';
import { between, type ChainWork, type Knot, type Piece } from './work.ts';

export const CORNER = {
  /** Label px: a corner's own straight tail keeps this close to its line. */
  TAIL: FIT.TOLERANCE,
  /** Samples: a straight tail at least this long. */
  MIN_TAIL: FIT.MIN_SPAN,
  /** The sine of the least angle a corner turns through (10°): less, and the stretches either side run on as one. */
  TURN: Math.sin((10 * Math.PI) / 180),
  /** Rounds of fitting the radius and the tails' lines, each from the samples the last one says are its. */
  ROUNDS: 4,
  /** Px: the least step the ends of a corner that isn't a circle's move by, finding where its curve best follows it. */
  STEP: 0.25,
};

/** The ways a corner's two ends move together: each alone, either way, and both, the same way or opposite. */
const WAYS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const;

/** Where a corner's arc touches a straight stretch: the line, its far end (which stays, unless another corner moves it), and the corner's own samples on it where that stretch is the corner's own tail. */
interface Side {
  line: Line;
  far: Point;
  /** Where the stretch is the next piece: its knots, far and near, and the way from one to the other before solving. */
  knots?: { far: Knot; near: Knot; way: Point };
  /** The tail's samples, by index into the chain's, from the far end in; null where the stretch is the next piece. */
  tail: number[] | null;
}

type Point = { x: number; y: number };

/** One rounded corner as solving works on it. */
interface Corner {
  c: number;
  piece: Piece;
  start: Knot;
  end: Knot;
  /** At its start and its end. */
  sides: [Side, Side];
  /** The piece's samples, by index into the chain's, in order. */
  idx: number[];
  /** Those the arc is fitted to. */
  arc: Point[];
  /** Solved: the corner of the two lines, the way the centre lies from it per unit radius, and the way along each line from it. */
  V?: Point;
  d?: Point;
  u?: [Point, Point];
  /** The distance from V to where the arc touches either line, per unit radius. */
  t?: number;
  /** Solved: the radius. */
  r?: number;
}

/** Whether a piece is drawn as one straight segment between its knots (draw.ts). */
const straight = (p: Piece) => (p.fixed !== undefined ? !!p.line && p.kind !== 'ellipse' : (p.kind === 'feature' || p.kind === 'line' || p.kind === 'arc') && (!!p.line || p.kind === 'line'));

/** The line through `far` that best fits points: the way the points spread from it most. */
function lineThrough(far: Point, pts: Point[]): Line {
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of pts) {
    sxx += (p.x - far.x) ** 2;
    syy += (p.y - far.y) ** 2;
    sxy += (p.x - far.x) * (p.y - far.y);
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { cx: far.x, cy: far.y, dx: Math.cos(th), dy: Math.sin(th) };
}

const off = (L: Line, p: Point) => Math.abs(-(p.x - L.cx) * L.dy + (p.y - L.cy) * L.dx);

/**
 * Holds each corner constraint's pieces as arcs of one radius meeting the
 * straight stretch either side without a bend, in place (see the top of this
 * file). Runs after the rest of solving, on the knots it placed. Returns the
 * chains to draw again.
 */
export function holdCorners(g: BoundaryGraph, work: ChainWork[], sets: SolvePiece[][]): Set<number> {
  const dirty = new Set<number>();
  const seen = new Set<string>();
  // Every corner is found before any is changed: splitting a tail off shifts the pieces after it.
  const all = sets.map((set) => {
    const keys = [...new Set(set.map((p) => p.key))];
    return keys.map((k) => {
      if (seen.has(k)) throw new SolveError('One corner can’t be rounded with two radii.');
      seen.add(k);
      const { c, i } = unkey(k);
      return cornerAt(g, work, c, i);
    });
  });
  for (const corners of all) {
    if (!corners.length) continue;
    solveCorners(work, corners);
    for (const cn of corners) {
      apply(work, cn);
      dirty.add(cn.c);
    }
  }
  // A line between two corners, each moving one of its ends along it, still runs the way it did.
  for (const cn of all.flat()) {
    for (const sd of cn.sides) {
      if (!sd.knots) continue;
      const { far, near, way } = sd.knots;
      if (dot({ x: near.pos.x - far.pos.x, y: near.pos.y - far.pos.y }, way) <= 0) throw new SolveError('These corners can’t be rounded with one radius: a straight stretch between two is too short.');
    }
  }
  return dirty;
}

/**
 * Piece `i` of chain `c` as a rounded corner, measured as holdCorners would
 * make it on its own, without changing the fit: its radius, how far it turns
 * (degrees), and how far its own samples lie at most off its arc (`off`) and
 * its tails off their lines. Null where it isn't a rounded corner holdCorners
 * can make an arc.
 */
export function measureCorner(g: BoundaryGraph, work: ChainWork[], c: number, i: number): { r: number; turn: number; off: number } | null {
  try {
    const cn = cornerAt(g, work, c, i);
    solveCorners(work, [cn]);
    const r = cn.r!;
    const centre = { x: cn.V!.x + cn.d!.x * r, y: cn.V!.y + cn.d!.y * r };
    const turn = 180 - (2 * Math.asin(1 / Math.hypot(cn.d!.x, cn.d!.y)) * 180) / Math.PI;
    const cw = work[c]!;
    let off = 0;
    for (const p of cn.arc) off = Math.max(off, Math.abs(dist(p, centre) - r));
    for (const sd of cn.sides) for (const k of sd.tail ?? []) off = Math.max(off, (() => {
      const p = cw.samples[k]!;
      return Math.abs(-(p.x - sd.line.cx) * sd.line.dy + (p.y - sd.line.cy) * sd.line.dx);
    })());
    return { r, turn, off };
  } catch (e) {
    if (e instanceof SolveError) return null;
    throw e;
  }
}

/**
 * Where the fit draws a rounded corner between two lines as curves (a curve
 * piece whose knots the outline passes smoothly, a line beyond each, no other
 * shape meeting it there), on an edge against the background or a boundary
 * all round one of the two shapes it parts, each line ends where one curve,
 * leaving it along it, follows the corner to the other line: where the arc
 * that best fits the corner touches it, as holdCorners would make it on its
 * own, or, where the corner isn't a circle's, as a squarer one, where that
 * curve follows the corner closest. A straight run holds every sample within
 * #1's 2 px of its line, so it reaches on into the corner as far as the
 * outline takes to leave it by that much, its end lying up to 2 px off the
 * outline. A curve leaving there in the line's direction has to cut across
 * the corner to reach the outline, its handles far shorter than a round
 * corner's. Each line is cut back to where the curve leaves it, or carried
 * on to there where it ends short, so the corner stays one curve that leaves
 * each line along it from a point on the outline. Only where one curve does:
 * every sample near the corner lies within its tolerance of each line up to
 * its end and of the curve between. Elsewhere, as where the corner needs more
 * than one curve, it stays as it is.
 */
export function touchRoundedCorners(g: BoundaryGraph, work: ChainWork[]): void {
  for (let c = 0; c < work.length; c++) {
    const cw = work[c]!;
    const K = cw.knots.length;
    const ch = g.chains[c]!;
    const closed = ch.closed;
    // Between two shapes, only on a boundary all round one of them: elsewhere the shape below carries on under the one above
    // from where the boundary's lines end (stack.ts), and from a line cut back short of the run's end it would turn off the run
    // the measuring tools read where they read an anchor.
    if (!closed && ch.left !== 0 && ch.right !== 0) continue;
    for (let i = 0; i < cw.pieces.length; i++) {
      const piece = cw.pieces[i]!;
      if (piece.kind !== 'curve' || piece.fixed !== undefined || (!closed && (i === 0 || i === cw.pieces.length - 1))) continue;
      const ends = [cw.knots[i]!, cw.knots[(i + 1) % K]!] as const;
      if (ends.some((k) => k.corner || k.junction >= 0 || k.tip) || !straight(cw.pieces[(i - 1 + K) % K]!) || !straight(cw.pieces[(i + 1) % K]!)) continue;
      // Each line's own samples, from its far knot in, and from the corner's end knot out.
      const lines = [between(cw, cw.knots[(i - 1 + K) % K]!, ends[0]), between(cw, ends[1], cw.knots[(i + 2) % K]!)] as const;
      if (lines.some((line) => line.length < 2)) continue;
      const n = cw.samples.length;
      // The corner's own samples, from one end knot to the other.
      const own = [...new Set([ends[0].k, ...pieceSamples(cw, i), ends[1].k].map((k) => ((k % n) + n) % n))];
      let cn: Corner;
      try {
        cn = cornerAt(g, work, c, i);
        // The arc is fitted to the samples between where it touches the lines, those the lines hold among them.
        cn.idx = [...lines[0], ...own, ...lines[1]];
        solveCorners(work, [cn]);
      } catch (e) {
        if (e instanceof SolveError) continue;
        throw e;
      }
      const V = cn.V!;
      const u = cn.u!;
      const P = (k: number) => cw.samples[k]!;
      const at = (s: number, d: number) => ({ x: V.x + u[s]!.x * d, y: V.y + u[s]!.y * d });
      const past = (p: Point, s: number, reach: number[]) => dot({ x: p.x - V.x, y: p.y - V.y }, u[s]!) > reach[s]!;
      // With each line ending `reach` from V along it, how far the samples near the corner lie at most from what draws them, as
      // a share of their tolerance: each line up to its end, and one curve between, leaving each line along it.
      const offBy = (reach: number[]): number => {
        const near = [...lines[0].filter((k) => !past(P(k), 0, reach)), ...own, ...lines[1].filter((k) => !past(P(k), 1, reach))];
        let a = 0;
        while (a < near.length && past(P(near[a]!), 0, reach)) a++;
        let b = near.length;
        while (b > a && past(P(near[b - 1]!), 1, reach)) b--;
        if (b - a < 2) return Infinity;
        let worst = 0;
        near.forEach((k, j) => {
          if (j < a || j >= b) worst = Math.max(worst, off(cn.sides[j < a ? 0 : 1]!.line, P(k)) / cw.tol[k]!);
        });
        const mid = near.slice(a, b);
        return Math.max(worst, fitCubic(mid.map(P), at(0, reach[0]!), at(1, reach[1]!), scale(u[0]!, -1), scale(u[1]!, -1), mid.map((k) => cw.tol[k]!)).error);
      };
      // At first where the arc touches each line. Where the curve doesn't keep within tolerance from there, as on a corner squarer
      // than a circle's, the ends move along the lines, both or one, a step at a time while the curve keeps closer, the step
      // halving until it keeps within tolerance.
      const reach = [cn.t! * cn.r!, cn.t! * cn.r!];
      const longest = cn.sides.map((sd) => dist(V, sd.far));
      let worst = offBy(reach);
      for (let step = reach[0]! / 2; worst > 1 && step >= CORNER.STEP; step /= 2) {
        for (let moved = true; moved; ) {
          moved = false;
          for (const [a, b] of WAYS) {
            const next = [reach[0]! + a * step, reach[1]! + b * step];
            if (next.some((d, s) => !(d > 0 && d < longest[s]!))) continue;
            const e = offBy(next);
            if (e < worst) {
              worst = e;
              reach.splice(0, 2, ...next);
              moved = true;
            }
          }
        }
      }
      if (worst > 1) continue;
      // Each line ends there, cut back or carried on, keeping a sample of its own; the curve keeps one too.
      ends.forEach((knot, s) => {
        const to = at(s, reach[s]!);
        knot.k = nearest(cw, s === 0 ? [...lines[0].slice(1), ...own.slice(0, -2)] : [...own.slice(2), ...lines[1].slice(0, -1)], to);
        knot.pos = to;
      });
    }
  }
}

/** Corner piece `i` of chain `c`, the straight stretches either side found. */
function cornerAt(g: BoundaryGraph, work: ChainWork[], c: number, i: number): Corner {
  const cw = work[c]!;
  const K = cw.knots.length;
  const closed = g.chains[c]!.closed;
  if (!K) throw new SolveError('A whole closed outline can’t be made a rounded corner.');
  const piece = cw.pieces[i]!;
  if (piece.fixed !== undefined) throw new SolveError('A rounded corner made an arc can’t be held to anything else as well.');
  const start = cw.knots[i]!;
  const end = cw.knots[(i + 1) % K]!;
  const idx = pieceSamples(cw, i);
  const before = closed || i > 0 ? cw.pieces[(i - 1 + K) % K] : undefined;
  const after = closed || i < cw.pieces.length - 1 ? cw.pieces[(i + 1) % K] : undefined;
  const side = (atStart: boolean): Side => {
    const knot = atStart ? start : end;
    const next = atStart ? before : after;
    if (!knot.corner && next && straight(next)) {
      // The line the outline passes smoothly into: as drawn, from its far knot to this one.
      if (knot.junction >= 0) throw new SolveError('A rounded corner can’t be made an arc where another shape’s edge meets it.');
      const farKnot = atStart ? cw.knots[(i - 1 + K) % K]! : cw.knots[(i + 2) % K]!;
      const far = farKnot.pos;
      const way = unit({ x: knot.pos.x - far.x, y: knot.pos.y - far.y });
      const line: Line = next.fixed !== undefined ? { ...next.line! } : { cx: far.x, cy: far.y, dx: way.x, dy: way.y };
      return { line, far, tail: null, knots: { far: farKnot, near: knot, way } };
    }
    // The piece's own straight tail, from the knot in, as long as it keeps to a line through the knot.
    const order = atStart ? idx : [...idx].reverse();
    let n = 0;
    for (let m = CORNER.MIN_TAIL; m <= order.length - CORNER.MIN_TAIL; m++) {
      const pts = order.slice(0, m).map((k) => cw.samples[k]!);
      const L = lineThrough(knot.pos, pts);
      if (pts.some((p) => off(L, p) > CORNER.TAIL)) break;
      n = m;
    }
    if (!n) throw new SolveError('A rounded corner has to lie between two straight stretches to be made an arc that meets them without a bend.');
    const tail = order.slice(0, n);
    return { line: lineThrough(knot.pos, tail.map((k) => cw.samples[k]!)), far: knot.pos, tail };
  };
  const sides: [Side, Side] = [side(true), side(false)];
  const used = new Set([...(sides[0].tail ?? []), ...(sides[1].tail ?? [])]);
  const arc = idx.filter((k) => !used.has(k) && !cw.fade[k]).map((k) => cw.samples[k]!);
  return { c, piece, start, end, sides, idx, arc };
}

/** Each corner's lines, where they meet, and one radius for all: fitted in rounds, each corner's samples shared out between its arc and its tails as the last round left them. */
function solveCorners(work: ChainWork[], corners: Corner[]): void {
  let r = 0;
  for (let round = 0; round < CORNER.ROUNDS; round++) {
    for (const cn of corners) frame(cn);
    r = fitRadius(corners, r);
    if (!(r > 0)) throw new SolveError('These corners can’t be rounded with one radius.');
    // The samples past where the arc touches a tail are the tail's; those within it, the arc's.
    for (const cn of corners) {
      const cw = work[cn.c]!;
      const at = cn.u!.map((u) => ({ x: cn.V!.x + u.x * cn.t! * r, y: cn.V!.y + u.y * cn.t! * r }));
      const beyond = (k: number, s: 0 | 1) => {
        const p = cw.samples[k]!;
        return dot({ x: p.x - at[s]!.x, y: p.y - at[s]!.y }, cn.u![s]!) > 0;
      };
      cn.sides.forEach((sd, s) => {
        if (!sd.tail) return;
        const tail = cn.idx.filter((k) => beyond(k, s as 0 | 1));
        if (tail.length >= 2) sd.tail = tail;
        sd.line = lineThrough(sd.far, sd.tail.map((k) => cw.samples[k]!));
      });
      const arc = cn.idx.filter((k) => !beyond(k, 0) && !beyond(k, 1) && !cw.fade[k]).map((k) => cw.samples[k]!);
      if (arc.length >= 3) cn.arc = arc;
    }
  }
  for (const cn of corners) frame(cn);
  r = fitRadius(corners, r);
  for (const cn of corners) {
    // The arc touches each line short of its far end.
    for (const sd of cn.sides) if (cn.t! * r >= dist(cn.V!, sd.far)) throw new SolveError('These corners can’t be rounded with one radius: a straight stretch beside one is too short.');
    cn.r = r;
  }
}

/** A corner's two lines: where they meet, the way along each from there to its far end, and the way the centre lies, per unit radius. */
function frame(cn: Corner): void {
  const [a, b] = cn.sides;
  const den = a.line.dx * b.line.dy - a.line.dy * b.line.dx;
  if (Math.abs(den) < CORNER.TURN) throw new SolveError('A rounded corner has to turn between two straight stretches to be made an arc.');
  const t = ((b.line.cx - a.line.cx) * b.line.dy - (b.line.cy - a.line.cy) * b.line.dx) / den;
  const V = { x: a.line.cx + a.line.dx * t, y: a.line.cy + a.line.dy * t };
  const way = (sd: Side) => {
    const u = { x: sd.line.dx, y: sd.line.dy };
    return dot({ x: sd.far.x - V.x, y: sd.far.y - V.y }, u) >= 0 ? u : { x: -u.x, y: -u.y };
  };
  const u: [Point, Point] = [way(a), way(b)];
  // Half the angle between the lines, φ: the centre lies 1/sin φ along the bisector per unit radius, and touches each line 1/tan φ from V.
  const cos2 = Math.max(-1, Math.min(1, dot(u[0], u[1])));
  const phi = Math.acos(cos2) / 2;
  if (Math.sin(phi) < 1e-6) throw new SolveError('A rounded corner has to turn between two straight stretches to be made an arc.');
  const bis = unit({ x: u[0].x + u[1].x, y: u[0].y + u[1].y });
  cn.V = V;
  cn.u = u;
  cn.d = { x: bis.x / Math.sin(phi), y: bis.y / Math.sin(phi) };
  cn.t = 1 / Math.tan(phi);
}

/** The radius that best fits every corner's arc samples, the centre of each moving along its bisector with it (Gauss–Newton). */
function fitRadius(corners: Corner[], r0: number): number {
  let r = r0;
  if (!(r > 0)) {
    // Start from the mean of the radii whose circles, touching both lines, pass through each sample.
    let sum = 0;
    let n = 0;
    for (const cn of corners) {
      for (const p of cn.arc) {
        // The radius whose circle passes through p, nearest: |p − V − r d| = r.
        const q = { x: p.x - cn.V!.x, y: p.y - cn.V!.y };
        const dd = dot(cn.d!, cn.d!) - 1;
        const qd = dot(q, cn.d!);
        const qq = dot(q, q);
        // (dd) r² − 2 qd r + qq = 0: of the two circles touching both lines through p, the one p lies on between its centre and V.
        const disc = qd * qd - dd * qq;
        if (disc < 0 || dd <= 0) continue;
        const root = (qd + Math.sqrt(disc)) / dd;
        if (root > 0) {
          sum += root;
          n++;
        }
      }
    }
    r = n ? sum / n : 1;
  }
  for (let it = 0; it < 50; it++) {
    let num = 0;
    let den = 0;
    for (const cn of corners) {
      for (const p of cn.arc) {
        const q = { x: p.x - cn.V!.x - cn.d!.x * r, y: p.y - cn.V!.y - cn.d!.y * r };
        const l = Math.hypot(q.x, q.y) || 1e-12;
        const e = l - r;
        const J = -dot(q, cn.d!) / l - 1;
        num += e * J;
        den += J * J;
      }
    }
    if (!den) break;
    const step = num / den;
    r -= step;
    if (Math.abs(step) < 1e-13 * Math.max(1, r)) break;
  }
  return r;
}

/** The nearest of a chain's samples to p, of those given. */
function nearest(cw: ChainWork, idx: number[], p: Point): number {
  let best = idx[0]!;
  let bd = Infinity;
  for (const k of idx) {
    const d = dist(cw.samples[k]!, p);
    if (d < bd) {
      bd = d;
      best = k;
    }
  }
  return best;
}

/** A corner made its arc, in place: its knots where the arc touches its lines, each tail a line piece of its own. */
function apply(work: ChainWork[], cn: Corner): void {
  const cw = work[cn.c]!;
  const r = cn.r!;
  const C: Circle = { cx: cn.V!.x + cn.d!.x * r, cy: cn.V!.y + cn.d!.y * r, r };
  const touch = cn.u!.map((u) => ({ x: cn.V!.x + u.x * cn.t! * r, y: cn.V!.y + u.y * cn.t! * r }));
  // The outline's way at each end, in the chain's order: into the corner at its start, out at its end.
  const way = [{ x: -cn.u![0].x, y: -cn.u![0].y }, cn.u![1]];
  cn.piece.kind = 'arc';
  cn.piece.line = null;
  cn.piece.circle = C;
  delete cn.piece.ellipse;
  delete cn.piece.run;
  cn.piece.fixed = -1;
  const ends = [cn.start, cn.end];
  cn.sides.forEach((sd, s) => {
    const knot = ends[s]!;
    if (!sd.tail) {
      knot.pos = touch[s]!;
      knot.tangent = way[s]!;
      knot.corner = false;
      knot.exact = true;
      return;
    }
    // A new knot where the arc touches the tail, and the tail a line from it to the far knot.
    const at = nearest(cw, cn.idx, touch[s]!);
    const kn: Knot = { k: at, junction: -1, corner: false, tangent: way[s]!, exact: true, pos: touch[s]! };
    const tail: Piece = { kind: 'line', feature: -1, line: sd.line, circle: null, fixed: -1 };
    const i = cw.pieces.indexOf(cn.piece);
    if (s === 0) {
      // far knot (the piece's start), tail, new knot, arc.
      cw.knots.splice(i + 1, 0, kn);
      cw.pieces.splice(i, 0, tail);
    } else {
      // arc, new knot, tail, far knot (the piece's end).
      cw.knots.splice(i + 1, 0, kn);
      cw.pieces.splice(i + 1, 0, tail);
    }
  });
}
