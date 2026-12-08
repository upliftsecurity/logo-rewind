// Drawing: each boundary as segments (lines, arcs, and the fewest cubic
// Béziers within tolerance between them), then each shape's outlines from
// its boundaries.
import { STRAIGHT_RUN } from '../measure/outline.ts';
import type { ArcSegment, Contour, Point, Segment } from '../model/types.ts';
import { circleProject, cross, cubicAt, dist, dot, ellipseAt, fitCubic, lineAlong, lineOffset, midTangent, scale, sub, toSegment, unit, type Circle, type Ellipse } from './curves.ts';
import type { BoundaryGraph, ChainUse } from './graph.ts';
import { DEG, FIT, angleBetween } from './params.ts';
import { project, type Prim } from './solve.ts';
import { between, type ChainWork, type Drawn, type Knot } from './work.ts';

/** A boundary or other stretch of outline drawn as segments from its start, each tagged with the run it draws, if any. */
export interface ChainDrawing {
  start: Point;
  segs: Drawn[];
}

/** Label px: a knot this close to a solved line, arc or ellipse lies on it; further, a straight step joins them. */
const ON_SOLVED = 1e-9;

/** The segments drawing a chain's piece `i` drawn as curves, given in place of fitting it; null to fit it. */
export type GivenPieces = (i: number) => Drawn[] | null;

/** A chain drawn as segments from its first knot, each tagged with the run it draws, if any; pieces drawn as curves as `given` has them, where it does. */
export function drawChain(g: BoundaryGraph, cw: ChainWork, c: number, given?: GivenPieces): ChainDrawing {
  const chain = g.chains[c]!;
  if (!cw.knots.length && cw.pieces[0]!.ellipse) {
    // A whole ellipse: two half arcs from the end of its long axis.
    const E = cw.pieces[0]!.ellipse;
    const s = cw.samples;
    const p0 = ellipseAt(E, 0);
    const p1 = ellipseAt(E, Math.PI);
    const sweep = cross(sub(s[0]!, { x: E.cx, y: E.cy }), sub(s[Math.min(s.length - 1, 3)]!, s[0]!)) > 0;
    const arc = (to: Point): Segment => ({ kind: 'arc', rx: E.rx, ry: E.ry, rotation: (E.angle * 180) / Math.PI, largeArc: false, sweep, to });
    return { start: p0, segs: [{ seg: arc(p1), line: -1 }, { seg: arc(p0), line: -1 }] };
  }
  const C = wholeCircle(chain.closed, cw);
  if (C) {
    // A whole circle: two half arcs, from its first knot where it has knots.
    const s = cw.samples;
    const p0 = circleProject(C, cw.knots.length ? cw.knots[0]!.pos : s[0]!);
    const p1 = { x: 2 * C.cx - p0.x, y: 2 * C.cy - p0.y };
    // Which way the chain runs round the circle.
    const sweep = cross(sub(s[0]!, { x: C.cx, y: C.cy }), sub(s[Math.min(s.length - 1, 3)]!, s[0]!)) > 0;
    const arc = (to: Point): Segment => ({ kind: 'arc', rx: C.r, ry: C.r, rotation: 0, largeArc: false, sweep, to });
    return { start: p0, segs: [{ seg: arc(p1), line: -1 }, { seg: arc(p0), line: -1 }] };
  }
  const K = cw.knots.length;
  const segs: Drawn[] = [];
  const count = chain.closed ? K : K - 1;
  for (let i = 0; i < count; i++) segs.push(...drawPiece(g, cw, c, i, given));
  return { start: cw.knots[0]!.pos, segs };
}

/**
 * The circle a chain is drawn as whole: its one piece where it has no knots
 * and isn't an ellipse; a closed chain's every piece a solved arc of one
 * circle (solve.ts), since an arc from a knot round to itself would draw
 * nothing; else null.
 */
function wholeCircle(closed: boolean, cw: ChainWork): Circle | null {
  if (!cw.knots.length) return cw.pieces[0]!.circle;
  const C = cw.pieces[0]!.circle;
  const on = (p: (typeof cw.pieces)[number]) => p.fixed !== undefined && p.kind !== 'ellipse' && !p.line && !!p.circle && p.circle.cx === C!.cx && p.circle.cy === C!.cy && p.circle.r === C!.r;
  return closed && C && cw.pieces.every(on) ? C : null;
}

/** Piece `i` of a chain with knots drawn as segments from its first knot to its second, each tagged with the run it draws, if any; drawn as curves as `given` has it, where it does. */
export function drawPiece(g: BoundaryGraph, cw: ChainWork, c: number, i: number, given?: GivenPieces): Drawn[] {
  const chain = g.chains[c]!;
  const K = cw.knots.length;
  const segs: Drawn[] = [];
  const count = chain.closed ? K : K - 1;
  const p = cw.knots[i]!;
  const q = cw.knots[(i + 1) % K]!;
  const piece = cw.pieces[i]!;
  const idx = between(cw, p, q);
  if (piece.fixed !== undefined) {
    // A solved line, arc or ellipse (solve.ts) keeps to itself exactly: where a knot lies off it, a straight step joins them.
    const P: Prim = piece.kind === 'ellipse' && piece.ellipse ? { kind: 'ellipse', ellipse: piece.ellipse } : piece.line ? { kind: 'line', line: piece.line } : { kind: 'circle', circle: piece.circle! };
    const a = project(P, p.pos);
    const b = project(P, q.pos);
    const stepIn = dist(a, p.pos) > ON_SOLVED;
    const stepOut = dist(b, q.pos) > ON_SOLVED;
    const from = stepIn ? a : p.pos;
    const to = stepOut ? b : q.pos;
    const mid = idx.length ? cw.samples[idx[idx.length >> 1]!]! : q.pos;
    if (stepIn) segs.push({ seg: { kind: 'line', to: a }, line: -1 });
    if (P.kind === 'line') segs.push({ seg: { kind: 'line', to }, line: piece.run ?? (piece.kind === 'feature' ? piece.feature : -1) });
    else segs.push({ seg: P.kind === 'circle' ? arcThrough(P.circle, from, mid, to) : ellipseThrough(P.ellipse, from, mid, to), line: -1 });
    if (stepOut) segs.push({ seg: { kind: 'line', to: q.pos }, line: -1 });
    return segs;
  }
  if (piece.kind === 'feature' || piece.kind === 'line' || piece.kind === 'arc') {
    if (piece.line || piece.kind === 'line') {
      segs.push({ seg: { kind: 'line', to: q.pos }, line: piece.run ?? (piece.kind === 'feature' ? piece.feature : -1) });
      return segs;
    }
    // An arc keeps to its own circle: where a knot lies off it (two arcs
    // that pass either side of a cusp's point, say), a short straight step
    // joins the arc's end to the knot.
    const C = piece.circle!;
    const mid = idx.length ? cw.samples[idx[idx.length >> 1]!]! : q.pos;
    const a = circleProject(C, p.pos);
    const b = circleProject(C, q.pos);
    if (dist(a, p.pos) > FIT.ARC_STEP) segs.push({ seg: { kind: 'line', to: a }, line: -1 });
    segs.push({ seg: arcThrough(C, dist(a, p.pos) > FIT.ARC_STEP ? a : p.pos, mid, dist(b, q.pos) > FIT.ARC_STEP ? b : q.pos), line: -1 });
    if (dist(b, q.pos) > FIT.ARC_STEP) segs.push({ seg: { kind: 'line', to: q.pos }, line: -1 });
    return segs;
  }
  const pre = given?.(i);
  if (pre) {
    segs.push(...pre);
    return segs;
  }
  // Where a knot moved off its pixel to where lines meet, the few pixel
  // edges around its old place belong to that corner, not to the curve; at
  // a sharp corner's point, those that round it off (TIP_SKIP).
  const origin = (k: Knot) => (k.junction >= 0 ? g.junctions[k.junction]! : cw.samples[Math.round(k.k)]!);
  const debris = (k: Knot, at: number) => {
    if (cw.held?.[at]) return false;
    if (k.tip) return true;
    const o = origin(k);
    const moved = dist(o, k.pos);
    return moved >= 0.5 && dist(cw.samples[at]!, o) <= moved + 1;
  };
  let lo = 0;
  let hi = idx.length;
  while (lo < (p.tip ? p.tip[1] : 3) && hi - lo > 4 && debris(p, idx[lo]!)) lo++;
  while (idx.length - hi < (q.tip ? q.tip[0] : 3) && hi - lo > 4 && debris(q, idx[hi - 1]!)) hi--;
  const kept = idx.slice(lo, hi);
  const pts = kept.map((k) => cw.samples[k]!);
  const tol = kept.map((k) => cw.tol[k]!);
  // A straight run holds the outline within its own tolerance up to its
  // end, so a curve carrying on smoothly from one may too for its first few
  // samples, easing onto the outline from however far the run's end lies off it.
  const before = cw.pieces[(i - 1 + K) % K];
  const after = cw.pieces[(i + 1) % K];
  const R = FIT.RUN_EASE;
  // A sample solving holds closely keeps its own tolerance.
  const ease = (k: Knot, j: number) => Math.max(STRAIGHT_RUN.TOLERANCE, (dist(origin(k), k.pos) + 0.5) * (1 - j / R));
  const held = kept.map((k) => !!cw.held?.[k]);
  if (!p.corner && before?.line && (chain.closed || i > 0)) for (let j = 0; j < Math.min(R, tol.length); j++) if (!held[j]) tol[j] = Math.max(tol[j]!, ease(p, j));
  if (!q.corner && after?.line && (chain.closed || i < count - 1)) for (let j = 0; j < Math.min(R, tol.length); j++) if (!held[tol.length - 1 - j]) tol[tol.length - 1 - j] = Math.max(tol[tol.length - 1 - j]!, ease(q, j));
  for (const seg of fitGap(pts, tol, p.pos, q.pos, p.tangent, q.tangent)) segs.push({ seg, line: -1 });
  return segs;
}

/** The arc of a circle from p0 to p1 that passes by `mid`. */
function arcThrough(C: Circle, p0: Point, mid: Point, p1: Point): ArcSegment {
  const a0 = Math.atan2(p0.y - C.cy, p0.x - C.cx);
  const am = Math.atan2(mid.y - C.cy, mid.x - C.cx);
  const a1 = Math.atan2(p1.y - C.cy, p1.x - C.cx);
  const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  // Positive sweep (increasing angle) when mid lies on the way from a0 to a1 going up.
  const up = norm(am - a0) <= norm(a1 - a0);
  const sweepAngle = up ? norm(a1 - a0) : 2 * Math.PI - norm(a1 - a0);
  return { kind: 'arc', rx: C.r, ry: C.r, rotation: 0, largeArc: sweepAngle > Math.PI, sweep: up, to: p1 };
}

/** The arc of an ellipse from p0 to p1 (both on it) that passes by `mid`. */
function ellipseThrough(E: Ellipse, p0: Point, mid: Point, p1: Point): ArcSegment {
  const cos = Math.cos(E.angle);
  const sin = Math.sin(E.angle);
  // Each point's angle on the unit circle the ellipse is stretched from.
  const param = (p: Point) => {
    const u = (p.x - E.cx) * cos + (p.y - E.cy) * sin;
    const v = -(p.x - E.cx) * sin + (p.y - E.cy) * cos;
    return Math.atan2(v / E.ry, u / E.rx);
  };
  const a0 = param(p0);
  const am = param(mid);
  const a1 = param(p1);
  const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const up = norm(am - a0) <= norm(a1 - a0);
  const sweepAngle = up ? norm(a1 - a0) : 2 * Math.PI - norm(a1 - a0);
  return { kind: 'arc', rx: E.rx, ry: E.ry, rotation: (E.angle * 180) / Math.PI, largeArc: sweepAngle > Math.PI, sweep: up, to: p1 };
}

/**
 * The fewest segments from p0 to p1 within tolerance of the points between:
 * one line or cubic when it fits, else the longest cubic that fits from p0,
 * then the rest the same way, with the last split moved to share the end
 * evenly. Each leaves where the last arrived, in its direction, so they join
 * smoothly; t0 and t1 hold the directions at the ends (null where the
 * outline turns a corner).
 */
export function fitGap(pts: Point[], tol: number[], p0: Point, p1: Point, t0: Point | null, t1: Point | null): Segment[] {
  const n = pts.length;
  // A split at sample m: the outline passes through it in its own direction there.
  // Directions chosen at splits, where they differ from the outline's own.
  const turned = new Map<number, Point>();
  const P = (m: number) => (m < 0 ? p0 : m >= n ? p1 : pts[m]!);
  const T = (m: number) => (m < 0 ? t0 : m >= n ? t1 : (turned.get(m) ?? tangentAt(pts, m)));
  const seg = (a: number, b: number, force = false) => trySegment(pts.slice(a + 1, b), tol.slice(a + 1, b), P(a), P(b), T(a), T(b), force);
  const splits: number[] = [-1];
  for (let guard = 0; guard < 10000; guard++) {
    const s = splits[splits.length - 1]!;
    if (seg(s, n)) break;
    if (n - s - 1 < 3) break;
    // The furthest split m such that the stretch from s fits.
    let good = s + 1;
    let bad = -1;
    let step = 2;
    while (good + step < n - 1) {
      if (seg(s, good + step)) {
        good += step;
        step *= 2;
      } else {
        bad = good + step;
        break;
      }
    }
    if (bad < 0) bad = n - 1;
    while (bad - good > 1) {
      const mid = (good + bad) >> 1;
      if (seg(s, mid)) good = mid;
      else bad = mid;
    }
    splits.push(good);
  }
  splits.push(n);
  // Share the last two stretches evenly: the split nearest their middle where
  // both fit, the outline's direction there free to turn a little.
  if (splits.length >= 3) {
    const a = splits[splits.length - 3]!;
    const b = splits[splits.length - 1]!;
    const old = splits[splits.length - 2]!;
    const mid = (a + b) >> 1;
    const both = (m: number): Point | null => {
      const base = tangentAt(pts, m);
      for (const deg of [0, 4, -4, 8, -8, 12, -12]) {
        const c = Math.cos(deg * DEG);
        const sn = Math.sin(deg * DEG);
        const t = { x: base.x * c - base.y * sn, y: base.x * sn + base.y * c };
        if (
          bestSegment(pts.slice(a + 1, m), tol.slice(a + 1, m), P(a), P(m), T(a), t).error <= 1 &&
          bestSegment(pts.slice(m + 1, b), tol.slice(m + 1, b), P(m), P(b), t, T(b)).error <= 1
        ) {
          return t;
        }
      }
      return null;
    };
    // Candidates from the middle toward the greedy split, at most 8.
    const tries = new Set<number>();
    for (let i = 0; i < 8; i++) tries.add(Math.round(mid + ((old - mid) * i) / 8));
    for (const m of [...tries].filter((m) => m > a && m < b && m !== old)) {
      const t = both(m);
      if (t) {
        splits[splits.length - 2] = m;
        turned.set(m, t);
        break;
      }
    }
  }
  const out: Segment[] = [];
  for (let i = 0; i + 1 < splits.length; i++) out.push(seg(splits[i]!, splits[i + 1]!, true)!);
  return out;
}

function tangentAt(pts: Point[], m: number): Point {
  const R = FIT.TANGENT_REACH;
  const a = Math.max(0, m - R);
  const b = Math.min(pts.length - 1, m + R);
  const r = Math.min(m - a, b - m);
  if (r >= 2) return midTangent(pts.slice(m - r, m + r + 1));
  return unit(sub(pts[b]!, pts[a]!));
}

/**
 * The line or cubic from p0 to p1 closest to the points, leaving and arriving
 * in the given directions (each null where free), and its error: the
 * largest distance of a point from it, as a share of that point's
 * tolerance. A line when one fits within tolerance and the directions allow.
 */
function bestSegment(pts: Point[], tol: number[], p0: Point, p1: Point, t0: Point | null, t1: Point | null): { seg: Segment; error: number } {
  const chord = sub(p1, p0);
  const len = Math.hypot(chord.x, chord.y);
  if (len < 1e-9) return { seg: { kind: 'line', to: p1 }, error: pts.length ? Infinity : 0 };
  const straight = (t: Point | null) => !t || angleBetween(t, chord) <= 0.5 * DEG;
  if (straight(t0) && straight(t1)) {
    const L = { cx: p0.x, cy: p0.y, dx: chord.x / len, dy: chord.y / len };
    if (pts.every((p, i) => Math.abs(lineOffset(L, p)) <= tol[i]! && lineAlong(L, p) >= -tol[i]! && lineAlong(L, p) <= len + tol[i]!)) {
      return { seg: { kind: 'line', to: p1 }, error: 0 };
    }
  }
  if (!pts.length) {
    const a = t0 ?? unit(chord);
    const b = t1 ?? unit(chord);
    return { seg: { kind: 'cubic', c1: { x: p0.x + (a.x * len) / 3, y: p0.y + (a.y * len) / 3 }, c2: { x: p1.x - (b.x * len) / 3, y: p1.y - (b.y * len) / 3 }, to: p1 }, error: 0 };
  }
  let fit = fitCubic(pts, p0, p1, t0, t1 ? scale(t1, -1) : null, tol);
  // An end left free to turn may come out turned back on the outline, so the
  // curve passes its end and loops back to it: there it leaves or arrives in
  // the outline's own direction instead.
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  const backAtStart = !t0 && dot(sub(fit.cubic.c1, p0), sub(first, p0)) < 0;
  const backAtEnd = !t1 && dot(sub(p1, fit.cubic.c2), sub(p1, last)) < 0;
  if (backAtStart || backAtEnd) {
    const a = backAtStart && dist(first, p0) > 1e-9 ? unit(sub(first, p0)) : t0;
    const b = backAtEnd && dist(last, p1) > 1e-9 ? unit(sub(last, p1)) : t1 ? scale(t1, -1) : null;
    fit = fitCubic(pts, p0, p1, a, b, tol);
  }
  return { seg: { kind: 'cubic', c1: fit.cubic.c1, c2: fit.cubic.c2, to: p1 }, error: fit.error };
}

/** bestSegment when it fits within tolerance and keeps to the outline all the way, else null; `force` returns it regardless. */
function trySegment(pts: Point[], tol: number[], p0: Point, p1: Point, t0: Point | null, t1: Point | null, force = false): Segment | null {
  const { seg, error } = bestSegment(pts, tol, p0, p1, t0, t1);
  return force || (error <= 1 && keepsTo(p0, seg, pts, p1, tol)) ? seg : null;
}

/** Points along a curve at which keepsTo looks. */
const KEEP_SAMPLES = 32;

/**
 * Whether a curve from p0 lies within tolerance of the outline it was fitted
 * to (p0, its points, p1, joined) all the way along, and half a pixel more for
 * the corners of the pixel edges between them: one can pass near every point
 * and still loop out beyond them, as where it has to leave a straight run's
 * end in the run's direction but the outline turns there.
 */
function keepsTo(p0: Point, seg: Segment, pts: Point[], p1: Point, tol: number[]): boolean {
  if (seg.kind !== 'cubic') return true;
  const poly = [p0, ...pts, p1];
  let limit = FIT.TOLERANCE;
  for (const t of tol) limit = Math.max(limit, t);
  limit += 0.5;
  const last = poly.length - 2;
  for (let i = 1; i < KEEP_SAMPLES; i++) {
    const q = cubicAt({ p0, c1: seg.c1, c2: seg.c2, p3: seg.to }, i / KEEP_SAMPLES);
    // Outward from the piece of the outline as far along as the point is along the curve.
    const guess = Math.round((i / KEEP_SAMPLES) * last);
    let near = false;
    for (let r = 0; !near && (guess - r >= 0 || guess + r <= last); r++) {
      if (guess + r <= last && toSegment(q, poly[guess + r]!, poly[guess + r + 1]!) <= limit) near = true;
      else if (r > 0 && guess - r >= 0 && toSegment(q, poly[guess - r]!, poly[guess - r + 1]!) <= limit) near = true;
    }
    if (!near) return false;
  }
  return true;
}

/** A drawing run the way a use of its chain runs it. */
export function orient(d: ChainDrawing, reversed: boolean): ChainDrawing {
  return reversed ? reverseDrawn(d.start, d.segs) : d;
}

function reverseDrawn(start: Point, segs: Drawn[]): ChainDrawing {
  const ends = [start, ...segs.map((d) => d.seg.to)];
  const out: Drawn[] = [];
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i]!.seg;
    const to = ends[i]!;
    const seg: Segment =
      s.kind === 'line' ? { kind: 'line', to } : s.kind === 'cubic' ? { kind: 'cubic', c1: s.c2, c2: s.c1, to } : { ...s, sweep: !s.sweep, to };
    out.push({ seg, line: segs[i]!.line });
  }
  return { start: ends[ends.length - 1]!, segs: out };
}

/** One outline of a shape from its chains' drawings, a run that passes a junction joined into one line. */
export function assemble(loop: ChainUse[], drawn: ChainDrawing[]): Contour {
  return assembleDrawn(loop.map((u) => orient(drawn[u.chain]!, u.reversed)));
}

/** Label px: two lines of one run join where the point between them lies on the joined line no further than this beyond its end (onJoined). */
const JOIN_STEP = 2;

/**
 * Whether point p, where two lines of one run meet, lies on the line from a
 * to b: between them, or beyond an end by no more than JOIN_STEP, where two
 * junctions on the run land a little apart in the wrong order (as where a
 * shape's point touches a straight edge), so the outline steps back along
 * the line and on again.
 */
function onJoined(p: Point, a: Point, b: Point): boolean {
  if (toSegment(p, a, b) < 1e-6) return true;
  const len = dist(a, b);
  if (len < 1e-9) return false;
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const t = (p.x - a.x) * u.x + (p.y - a.y) * u.y;
  const across = Math.abs((p.x - a.x) * u.y - (p.y - a.y) * u.x);
  return across < 1e-6 && t >= -JOIN_STEP && t <= len + JOIN_STEP;
}

/** One closed outline from drawings that follow on from each other, a run that passes a junction joined into one line. */
export function assembleDrawn(pieces: ChainDrawing[]): Contour {
  const segs: Drawn[] = [];
  let start: Point | null = null;
  let at: Point | null = null;
  for (const d of pieces) {
    if (!start) start = at = d.start;
    // A line of no length, such as a stub inside a point where lines meet (meetingPoints), draws nothing.
    for (const x of d.segs) {
      if (x.seg.kind === 'line' && dist(x.seg.to, at!) < 1e-9) continue;
      segs.push(x);
      at = x.seg.to;
    }
  }
  if (!segs.length) return { start: start!, segments: [], closed: true };
  // A straight run that passes a junction is one line: join lines of one run.
  const joined: Drawn[] = [];
  const ends = [start!, ...segs.map((d) => d.seg.to)];
  const from: Point[] = [];
  segs.forEach((d, i) => {
    const last = joined[joined.length - 1];
    // Join only where the point between them lies on the joined line, or on it a little beyond its end (onJoined).
    if (last && d.line >= 0 && last.line === d.line && d.seg.kind === 'line' && last.seg.kind === 'line' && onJoined(ends[i]!, from[from.length - 1]!, d.seg.to)) {
      joined[joined.length - 1] = d;
    } else {
      joined.push(d);
      from.push(ends[i]!);
    }
  });
  const m = joined.length;
  const a = joined[0]!;
  const z = joined[m - 1]!;
  if (m > 2 && a.line >= 0 && a.line === z.line && a.seg.kind === 'line' && z.seg.kind === 'line' && onJoined(start!, joined[m - 2]!.seg.to, a.seg.to)) {
    // The run passes the outline's start: start where it starts instead (only where the start lies on the joined line).
    return { start: joined[m - 2]!.seg.to, segments: [a.seg, ...joined.slice(1, m - 1).map((d) => d.seg)], closed: true };
  }
  return { start: start!, segments: joined.map((d) => d.seg), closed: true };
}
