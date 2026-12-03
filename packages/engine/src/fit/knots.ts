// Knots and pieces: where each boundary's drawing changes from one segment
// to the next (its ends, its corners, the ends of its lines and arcs), what
// draws each stretch between them, and where each knot sits.
import { CIRCLE, STRAIGHT_RUN } from '../measure/outline.ts';
import type { Point } from '../model/types.ts';
import {
  circleOffset,
  circleProject,
  dist,
  dot,
  ellipseDistance,
  endTangent,
  fitEllipse,
  fitCircle,
  fitLine,
  intersectCircles,
  intersectLines,
  lineAlong,
  lineOffset,
  lineProject,
  midTangent,
  scale,
  sub,
  sweepThrough,
  toSegment,
  unit,
  type Circle,
  type Line,
} from './curves.ts';
import type { BoundaryGraph, ChainUse } from './graph.ts';
import { DEG, FIT, angleBetween } from './params.ts';
import { between, type ChainWork, type Feature, type Knot, type Piece } from './work.ts';

/**
 * Directions at chain ends, by `${chain}:start` / `${chain}:end`, in the
 * chain's order; `pairs` are the two ends an outline passes between, whose
 * directions agree (or are opposite, where `flip`).
 */
export interface SmoothEnds {
  ends: Map<string, Point>;
  pairs: { a: string; b: string; flip: boolean }[];
}

/**
 * Where a shape's outline passes a junction turning less than SMOOTH_ANGLE
 * (an edge another shape meets), the two boundaries it passes between leave
 * the junction in one direction, read from the pixel edges either side.
 */
export function smoothJunctions(g: BoundaryGraph, work: ChainWork[]): SmoothEnds {
  const ends = new Map<string, Point>();
  const pairs: SmoothEnds['pairs'] = [];
  const R = FIT.TANGENT_REACH;
  const useSamples = (u: ChainUse) => {
    const s = work[u.chain]!.samples;
    return u.reversed ? s.slice().reverse() : s;
  };
  for (const loops of g.outlines.values()) {
    for (const loop of loops) {
      if (loop.length === 1 && g.chains[loop[0]!.chain]!.closed) continue;
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i]!;
        const b = loop[(i + 1) % loop.length]!;
        const ca = g.chains[a.chain]!;
        const J = a.reversed ? ca.corners[0]! : ca.corners[ca.corners.length - 1]!;
        const sa = useSamples(a);
        const sb = useSamples(b);
        if (sa.length < 2 || sb.length < 2) continue;
        const before = sa.slice(-R);
        const after = sb.slice(0, R);
        const tin = endTangent([...before, J], true);
        const tout = endTangent([J, ...after], false);
        if (angleBetween(tin, tout) >= FIT.SMOOTH_ANGLE * DEG) continue;
        const pts = [...before.slice(-Math.min(before.length, after.length)), J, ...after.slice(0, Math.min(before.length, after.length))];
        const t = midTangent(pts);
        const set = (u: ChainUse, atEnd: boolean) => {
          // atEnd: the use's end; in chain order that is the chain's end unless reversed.
          const chainEnd = atEnd !== u.reversed;
          const key = `${u.chain}:${chainEnd ? 'end' : 'start'}`;
          if (!ends.has(key)) ends.set(key, u.reversed ? scale(t, -1) : t);
          return key;
        };
        pairs.push({ a: set(a, true), b: set(b, false), flip: a.reversed !== b.reversed });
      }
    }
  }
  return { ends, pairs };
}

/** Samples where a chain's outline turns a corner. */
function corners(cw: ChainWork, closed: boolean): number[] {
  const s = cw.samples;
  const n = s.length;
  const R = FIT.CORNER_REACH;
  if (n < 2 * R + 1) return [];
  // Light smoothing, so a pixel staircase doesn't read as turning.
  const sm: Point[] = [];
  for (let i = 0; i < n; i++) {
    let x = 0;
    let y = 0;
    let wsum = 0;
    for (let d = -2; d <= 2; d++) {
      let j = i + d;
      if (closed) j = (j + n) % n;
      else if (j < 0 || j >= n) continue;
      const wt = Math.exp(-(d * d) / 2);
      x += s[j]!.x * wt;
      y += s[j]!.y * wt;
      wsum += wt;
    }
    sm.push({ x: x / wsum, y: y / wsum });
  }
  const at = (i: number) => (closed ? sm[((i % n) + n) % n]! : sm[i]!);
  const valid = (i: number, r: number) => closed || (i - r >= 0 && i + r < n);
  const turn = (i: number, r: number) => angleBetween(sub(at(i), at(i - r)), sub(at(i + r), at(i)));
  const t1 = new Float64Array(n);
  for (let i = 0; i < n; i++) t1[i] = valid(i, R) ? turn(i, R) : 0;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (t1[i]! < FIT.CORNER_ANGLE * DEG) continue;
    if (cw.fade[i]) continue;
    let isMax = true;
    for (let d = -R; d <= R && isMax; d++) {
      if (!d) continue;
      const j = closed ? (((i + d) % n) + n) % n : i + d;
      if (j < 0 || j >= n) continue;
      if (t1[j]! > t1[i]! || (t1[j]! === t1[i]! && d < 0)) isMax = false;
    }
    if (!isMax) continue;
    // A curve turns about twice as much over twice the reach; a corner, about
    // the same. A turn as big as CORNER_TURN within twice the reach is a
    // corner however the pixels round it.
    if (valid(i, 2 * R)) {
      const t2 = turn(i, 2 * R);
      if (t1[i]! < FIT.CORNER_SHARPNESS * t2 && t2 < FIT.CORNER_TURN * DEG) continue;
    }
    out.push(i);
  }
  return out;
}

/**
 * The knots along a chain and the pieces between them: its ends (junctions),
 * its corners, and the ends of the features on it, a feature's ends carried
 * to a corner or junction close by.
 */
export function placeKnots(g: BoundaryGraph, work: ChainWork[], features: Feature[], smooth: SmoothEnds, c: number): void {
  const chain = g.chains[c]!;
  const cw = work[c]!;
  const n = cw.samples.length;
  const closed = chain.closed;
  const mod = (i: number) => (closed ? ((i % n) + n) % n : i);
  // Feature spans: maximal stretches of one owner; on a closed chain one may run past sample 0 (b ≥ n).
  let spans: { a: number; b: number; f: number }[] = [];
  for (let i = 0; i < n; ) {
    const f = cw.owner[i]!;
    let j = i;
    while (j + 1 < n && cw.owner[j + 1] === f) j++;
    if (f >= 0) spans.push({ a: i, b: j, f });
    i = j + 1;
  }
  // A few samples of a run spilling past a junction aren't a line of their own.
  spans = spans.filter((sp) => sp.b - sp.a + 1 >= FIT.MIN_SPAN || sp.b - sp.a + 1 === n);
  if (closed && spans.length === 1 && spans[0]!.a === 0 && spans[0]!.b === n - 1) {
    // A whole closed boundary on one feature: a circle.
    cw.knots = [];
    cw.pieces = [{ kind: 'feature', feature: spans[0]!.f, line: null, circle: features[spans[0]!.f]!.circle }];
    return;
  }
  if (closed && spans.length > 1) {
    const first = spans[0]!;
    const last = spans[spans.length - 1]!;
    if (first.a === 0 && last.b === n - 1 && first.f === last.f) {
      spans = [...spans.slice(1, -1), { a: last.a, b: first.b + n, f: first.f }];
    }
  }
  const featureTangent = (f: number, k: number): Point => {
    const F = features[f]!;
    const i = Math.max(0, Math.min(closed ? n * 2 : n - 1, Math.round(k)));
    const ahead = cw.samples[mod(Math.min(closed ? i + 1 : n - 1, i + 1))]!;
    const behind = cw.samples[mod(Math.max(closed ? i - 1 : 0, i - 1))]!;
    const along = sub(ahead, behind);
    if (F.kind === 'line') {
      const d = { x: F.line!.dx, y: F.line!.dy };
      return dot(d, along) >= 0 ? d : scale(d, -1);
    }
    const C = F.circle!;
    const r = sub(cw.samples[mod(i)]!, { x: C.cx, y: C.cy });
    const t = unit({ x: -r.y, y: r.x });
    return dot(t, along) >= 0 ? t : scale(t, -1);
  };

  // Corners: a span that ends near one is carried to it (or cut back to it);
  // corners inside a span are the span's own.
  const SNAP = 6;
  const found = corners(cw, closed);
  const near = (i: number, k: number) => (closed ? Math.min(Math.abs(mod(i) - mod(k)), n - Math.abs(mod(i) - mod(k))) : Math.abs(i - k));
  for (const sp of spans) {
    const ca = found.filter((i) => near(i, sp.a) <= SNAP).sort((x, y) => near(x, sp.a) - near(y, sp.a))[0];
    const cb = found.filter((i) => near(i, sp.b) <= SNAP).sort((x, y) => near(x, sp.b) - near(y, sp.b))[0];
    if (ca !== undefined) sp.a = closed ? sp.a + signedNear(ca, sp.a, n) : ca;
    if (cb !== undefined) sp.b = closed ? sp.b + signedNear(cb, sp.b, n) : cb;
    if (!closed) {
      // Carried to a junction near its end only if the junction lies on it.
      // (a pixel further where it already reaches the junction's last pixel edge).
      const onIt = (j: number, reaches: boolean) => {
        const F = features[sp.f]!;
        const J = g.junctions[j]!;
        const off = F.line ? Math.abs(lineOffset(F.line, J)) : Math.abs(circleOffset(F.circle!, J));
        return off <= STRAIGHT_RUN.TOLERANCE + (reaches ? 1 : 0);
      };
      if (sp.a <= SNAP && onIt(chain.from, sp.a === 0)) sp.a = -0.5;
      if (sp.b >= n - 1 - SNAP && onIt(chain.to, sp.b === n - 1)) sp.b = n - 0.5;
    }
  }
  // Creases: two lines a few samples apart meet at a corner, where a sharp
  // corner fits the outline between them. A fade has no corners otherwise,
  // but #1's straight runs that meet can only be drawn to a corner: a curve
  // joining them would lie along each for over half its length.
  const pairs = spans.map((p, i) => [p, spans[i + 1]] as const).filter((x) => !!x[1]) as [typeof spans[number], typeof spans[number]][];
  if (closed && spans.length > 1) pairs.push([spans[spans.length - 1]!, spans[0]!]);
  for (const [p, q] of pairs) {
    const A = features[p.f]!;
    const B = features[q.f]!;
    if (A.kind !== 'line' || B.kind !== 'line' || p.f === q.f || p.b < 0 || q.a > n - 1 || p.b > (closed ? 3 * n : n - 1) || q.a < 0) continue;
    let qa = q.a;
    while (qa <= p.b) qa += closed ? n : Infinity;
    const gap = qa - p.b - 1;
    if (!Number.isFinite(gap) || gap > FIT.CREASE_GAP) continue;
    // Where the lines meet; for lines nearly in line, halfway between their ends.
    let X = intersectLines(A.line!, B.line!);
    const mid = () => {
      const e1 = lineProject(A.line!, cw.samples[mod(p.b)]!);
      const e2 = lineProject(B.line!, cw.samples[mod(qa)]!);
      return { x: (e1.x + e2.x) / 2, y: (e1.y + e2.y) / 2 };
    };
    if (!X || dist(X, cw.samples[mod(p.b)]!) > FIT.CORNER_MOVE + gap) X = mid();
    let best = p.b;
    for (let k = p.b; k <= qa; k++) if (dist(cw.samples[mod(k)]!, X) < dist(cw.samples[mod(best)]!, X)) best = k;
    if (dist(cw.samples[mod(best)]!, X) > FIT.CORNER_MOVE) continue;
    const e1 = lineProject(A.line!, cw.samples[mod(p.b - 6)]!);
    const e2 = lineProject(B.line!, cw.samples[mod(qa + 6)]!);
    // The outline between the lines' ends, within the tolerance the lines themselves keep.
    let ok = true;
    for (let k = p.b + 1; k < qa && ok; k++) {
      const pt = cw.samples[mod(k)]!;
      if (Math.min(toSegment(pt, e1, X), toSegment(pt, X, e2)) > Math.max(cw.tol[mod(k)]!, STRAIGHT_RUN.TOLERANCE)) ok = false;
    }
    if (!ok) continue;
    p.b = best;
    q.a = closed ? mod(best) : best;
    if (closed && q.a > q.b) q.b += n;
    found.push(mod(best));
  }
  spans = spans.filter((sp) => sp.b > sp.a);
  const inSpan = (i: number) => spans.some((sp) => (closed ? [i, i + n].some((k) => k >= sp.a && k <= sp.b) : i >= sp.a && i <= sp.b));

  const knots: (Knot & { opens: number; closes: number })[] = [];
  if (!closed) {
    knots.push({ k: -0.5, junction: chain.from, corner: !smooth.ends.has(`${c}:start`), tangent: smooth.ends.get(`${c}:start`) ?? null, pos: g.junctions[chain.from]!, opens: -1, closes: -1 });
    knots.push({ k: n - 0.5, junction: chain.to, corner: !smooth.ends.has(`${c}:end`), tangent: smooth.ends.get(`${c}:end`) ?? null, pos: g.junctions[chain.to]!, opens: -1, closes: -1 });
  }
  const knotAt = (k: number) => knots.find((q) => q.k === k);
  spans.forEach((sp, s) => {
    const ka = closed ? mod(sp.a) : sp.a;
    const kb = closed ? mod(sp.b) : sp.b;
    const cornerA = found.some((i) => near(i, sp.a) === 0);
    const cornerB = found.some((i) => near(i, sp.b) === 0);
    let A = knotAt(ka);
    if (!A) knots.push((A = { k: ka, junction: -1, corner: cornerA, tangent: cornerA ? null : featureTangent(sp.f, sp.a), pos: cw.samples[mod(ka)]!, opens: -1, closes: -1 }));
    else if (A.junction >= 0 && !A.corner) {
      A.tangent = featureTangent(sp.f, Math.max(0, sp.a));
      A.exact = true;
    }
    A.opens = s;
    let B = knotAt(kb);
    if (!B) knots.push((B = { k: kb, junction: -1, corner: cornerB, tangent: cornerB ? null : featureTangent(sp.f, sp.b), pos: cw.samples[mod(kb)]!, opens: -1, closes: -1 }));
    else if (B.junction >= 0 && !B.corner) {
      B.tangent = featureTangent(sp.f, Math.min(n - 1, sp.b));
      B.exact = true;
    }
    B.closes = s;
  });
  for (const i of found) {
    if (inSpan(i)) continue;
    const k = knots.find((q) => near(q.k, i) <= 3);
    if (k) {
      k.corner = true;
      k.tangent = null;
      continue;
    }
    knots.push({ k: i, junction: -1, corner: true, tangent: null, pos: cw.samples[i]!, opens: -1, closes: -1 });
  }
  knots.sort((p, q) => p.k - q.k);
  if (closed && knots.length === 0) {
    // A smooth closed boundary: an ellipse, where one fits it...
    const E = fitEllipse(cw.samples);
    if (E && E.ry >= CIRCLE.MIN_RADIUS / 2 && cw.samples.every((p, i) => ellipseDistance(E, p) <= cw.tol[i]!)) {
      cw.knots = [];
      cw.pieces = [{ kind: 'ellipse', feature: -1, line: null, circle: null, ellipse: E }];
      return;
    }
    // ...or else curves, starting where it turns most.
    let best = 0;
    let bestTurn = -1;
    const R = FIT.TANGENT_REACH;
    for (let i = 0; i < n; i += 1) {
      const a = cw.samples[(i - R + n) % n]!;
      const p = cw.samples[i]!;
      const b = cw.samples[(i + R) % n]!;
      const t = angleBetween(sub(p, a), sub(b, p));
      if (t > bestTurn) [bestTurn, best] = [t, i];
    }
    const win: Point[] = [];
    for (let d = -R; d <= R; d++) win.push(cw.samples[(best + d + n) % n]!);
    knots.push({ k: best, junction: -1, corner: false, tangent: midTangent(win), pos: cw.samples[best]!, opens: -1, closes: -1 });
  }
  cw.knots = knots;
  const count = closed ? knots.length : knots.length - 1;
  cw.pieces = [];
  for (let i = 0; i < count; i++) {
    const p = knots[i]!;
    const q = knots[(i + 1) % knots.length]!;
    const f = p.opens >= 0 && p.opens === q.closes ? spans[p.opens]!.f : -1;
    cw.pieces.push(f >= 0 ? { kind: 'feature', feature: f, line: features[f]!.line, circle: features[f]!.circle } : { kind: 'curve', feature: -1, line: null, circle: null });
  }
}

/** How far sample i lies from sample k round a closed chain of n, signed the short way. */
function signedNear(i: number, k: number, n: number): number {
  let d = (((i - k) % n) + n) % n;
  if (d > n / 2) d -= n;
  return d;
}

/** Where an outline passes smoothly from a line or circle onto a curve, the curve leaves in the line's own direction. */
export function alignSmoothPairs(work: ChainWork[], smooth: SmoothEnds): void {
  const endKnot = (key: string): Knot | undefined => {
    const [c, which] = key.split(':');
    const ks = work[Number(c)]!.knots;
    const k = which === 'start' ? ks[0] : ks[ks.length - 1];
    return k && k.junction >= 0 ? k : undefined;
  };
  for (const { a, b, flip } of smooth.pairs) {
    const A = endKnot(a);
    const B = endKnot(b);
    if (!A || !B || A.corner || B.corner || !A.tangent || !B.tangent || A.exact === B.exact) continue;
    const [from, to] = A.exact ? [A, B] : [B, A];
    to.tangent = flip ? scale(from.tangent!, -1) : from.tangent;
  }
}

/** Stretches between two corners that are straight, or circular, become one line or one arc. */
export function classifyPieces(work: ChainWork[]): void {
  for (const cw of work) {
    if (!cw.knots.length) continue;
    const knots: Knot[] = [];
    const pieces: Piece[] = [];
    const count = cw.pieces.length;
    for (let i = 0; i < count; i++) {
      const piece = cw.pieces[i]!;
      const p = cw.knots[i]!;
      const q = cw.knots[(i + 1) % cw.knots.length]!;
      knots.push(p);
      pieces.push(piece);
      if (piece.kind !== 'curve') continue;
      const idx = between(cw, p, q);
      // A stub of a couple of pixel edges is a straight step between corners,
      // except in a fade, which has none.
      const fading = idx.some((k) => cw.fade[k]) || [p, q].some((k) => k.junction < 0 && cw.fade[Math.round(k.k) % cw.samples.length]);
      if (idx.length < 3 && !fading) {
        piece.kind = 'line';
        for (const k of [p, q]) {
          k.corner = true;
          k.tangent = null;
        }
        continue;
      }
      const pts = idx.map((k) => cw.samples[k]!);
      if (p.corner && q.corner) {
        const L = fitLine(pts);
        if (idx.every((k, j) => Math.abs(lineOffset(L, pts[j]!)) <= cw.tol[k]!)) {
          piece.kind = 'line';
          piece.line = L;
          continue;
        }
        const C = arcFit(cw, idx, true);
        if (C) {
          piece.kind = 'arc';
          piece.circle = C;
          continue;
        }
      }
      // Where the outline fades at either end, its hard middle may be one arc,
      // joined smoothly to the curves of the fades either side.
      let h0 = 0;
      let h1 = idx.length - 1;
      while (h0 <= h1 && cw.fade[idx[h0]!]) h0++;
      while (h1 >= h0 && cw.fade[idx[h1]!]) h1--;
      if (h0 === 0 && h1 === idx.length - 1) continue;
      if (h1 - h0 < 8 || idx.slice(h0, h1 + 1).some((k) => cw.fade[k])) continue;
      const core = idx.slice(h0, h1 + 1);
      const C = arcFit(cw, core, false);
      if (!C) continue;
      const tangentAtSample = (k: number, ahead: number) => {
        const r = sub(cw.samples[k]!, { x: C.cx, y: C.cy });
        const t = unit({ x: -r.y, y: r.x });
        return dot(t, sub(cw.samples[ahead]!, cw.samples[k]!)) >= 0 ? t : scale(t, -1);
      };
      const before = h0 > 0;
      const after = h1 < idx.length - 1;
      // The arc meets a knot at either end with no fade between only where the outline turns a corner there.
      if ((!before && !p.corner) || (!after && !q.corner)) continue;
      const k0 = core[0]!;
      const k1 = core[core.length - 1]!;
      pieces.pop();
      if (before) {
        pieces.push({ kind: 'curve', feature: -1, line: null, circle: null });
        knots.push({ k: k0, junction: -1, corner: false, tangent: tangentAtSample(k0, core[1]!), pos: cw.samples[k0]! });
      }
      pieces.push({ kind: 'arc', feature: -1, line: null, circle: C });
      if (after) {
        knots.push({ k: k1, junction: -1, corner: false, tangent: tangentAtSample(k1, idx[h1 + 1]!), pos: cw.samples[k1]! });
        pieces.push({ kind: 'curve', feature: -1, line: null, circle: null });
      }
    }
    if (cw.pieces.length < cw.knots.length) knots.push(cw.knots[cw.knots.length - 1]!);
    cw.knots = knots;
    cw.pieces = pieces;
  }
}

/**
 * A circle the samples fit as #1's circles are fitted (within 2 px, and,
 * between corners, the few pixel edges each corner rounds aside), closely on
 * average, turning far enough to be an arc; or null.
 */
function arcFit(cw: ChainWork, idx: number[], betweenCorners: boolean): Circle | null {
  if (idx.length < 8) return null;
  const pts = idx.map((k) => cw.samples[k]!);
  const C = fitCircle(pts);
  const off = pts.map((p) => circleOffset(C, p));
  const skip = betweenCorners ? Math.min(FIT.ARC_CORNER_SKIP, Math.floor(pts.length / 4)) : 0;
  const inner = off.slice(skip, off.length - skip);
  const rms = Math.sqrt(off.reduce((a, o) => a + o * o, 0) / off.length);
  const turn = Math.abs(sweepThrough(C, pts));
  const ok =
    C.r <= FIT.MAX_ARC_RADIUS &&
    C.r >= CIRCLE.MIN_RADIUS &&
    turn >= FIT.MIN_ARC_TURN * DEG &&
    rms <= FIT.ARC_RMS &&
    inner.every((o, j) => Math.abs(o) <= Math.max(cw.tol[idx[j + skip]!]!, CIRCLE.TOLERANCE));
  return ok ? C : null;
}

/**
 * A shape's arcs around one of its whole circles (a ring's outer edge round
 * its hole) are drawn about that circle's centre, where a circle there fits
 * them as an arc must; arcs round one centre share one radius where they can.
 */
export function concentricArcs(g: BoundaryGraph, work: ChainWork[], features: Feature[]): void {
  const circlesOf = new Map<number, Circle[]>();
  work.forEach((cw, c) => {
    const piece = cw.pieces[0];
    if (cw.knots.length || !piece || piece.kind !== 'feature' || !features[piece.feature]!.circle) return;
    const ch = g.chains[c]!;
    for (const l of [ch.right, ch.left]) if (l) circlesOf.set(l, [...(circlesOf.get(l) ?? []), features[piece.feature]!.circle!]);
  });
  for (const [label, holes] of circlesOf) {
    for (const H of holes) {
      const found: { piece: Piece; pts: Point[] }[] = [];
      work.forEach((cw, c) => {
        const ch = g.chains[c]!;
        if ((ch.right !== label && ch.left !== label) || !cw.knots.length) return;
        cw.pieces.forEach((piece, i) => {
          if (piece.kind !== 'arc' && piece.kind !== 'curve') return;
          const p = cw.knots[i]!;
          const q = cw.knots[(i + 1) % cw.knots.length]!;
          if (!p.corner || !q.corner) return;
          const idx = between(cw, p, q);
          const C = concentricFit(cw, idx, H);
          if (C) found.push({ piece, pts: idx.map((k) => cw.samples[k]!) });
        });
      });
      if (!found.length) continue;
      // One radius for all of them, where it still fits each.
      const all = found.flatMap((f) => f.pts);
      const R = all.reduce((a, p) => a + Math.hypot(p.x - H.cx, p.y - H.cy), 0) / all.length;
      const shared = { cx: H.cx, cy: H.cy, r: R };
      const common = found.every((f) => f.pts.every((p) => Math.abs(circleOffset(shared, p)) <= CIRCLE.TOLERANCE));
      for (const f of found) {
        const r = common ? R : f.pts.reduce((a, p) => a + Math.hypot(p.x - H.cx, p.y - H.cy), 0) / f.pts.length;
        f.piece.kind = 'arc';
        f.piece.circle = { cx: H.cx, cy: H.cy, r };
      }
    }
  }
}

/** A circle about `H`'s centre that the samples fit as an arc must (see arcFit), other than `H` itself; or null. */
function concentricFit(cw: ChainWork, idx: number[], H: Circle): Circle | null {
  if (idx.length < 8) return null;
  const pts = idx.map((k) => cw.samples[k]!);
  const d = pts.map((p) => Math.hypot(p.x - H.cx, p.y - H.cy));
  const r = d.reduce((a, b) => a + b, 0) / d.length;
  if (Math.abs(r - H.r) <= CIRCLE.TOLERANCE) return null;
  const C = { cx: H.cx, cy: H.cy, r };
  const off = d.map((v) => v - r);
  const skip = Math.min(FIT.ARC_CORNER_SKIP, Math.floor(pts.length / 4));
  const rms = Math.sqrt(off.reduce((a, o) => a + o * o, 0) / off.length);
  const ok =
    Math.abs(sweepThrough(C, pts)) >= FIT.MIN_ARC_TURN * DEG &&
    rms <= FIT.ARC_RMS &&
    off.slice(skip, off.length - skip).every((o, j) => Math.abs(o) <= Math.max(cw.tol[idx[j + skip]!]!, CIRCLE.TOLERANCE));
  return ok ? C : null;
}

/**
 * Where each knot sits: where the lines either side of a corner meet, on a
 * line or circle a knot ends, or else at its sample or junction. A junction
 * is placed once for every chain that meets there.
 */
export function positionKnots(g: BoundaryGraph, work: ChainWork[]): void {
  // What meets at each junction: lines, circles, and the direction of any
  // outline that passes through it smoothly.
  const atJunction = new Map<number, { lines: { id: string; line: Line }[]; circles: Circle[]; through: Point | null }>();
  let unnamed = 0;
  const note = (j: number, piece: Piece, k: Knot) => {
    const e = atJunction.get(j) ?? { lines: [], circles: [], through: null };
    atJunction.set(j, e);
    const line = piece.line;
    const id = piece.kind === 'feature' ? `f${piece.feature}` : `l${unnamed++}`;
    if (line && !e.lines.some((l) => l.id === id)) e.lines[piece.kind === 'feature' ? 'unshift' : 'push']({ id, line });
    else if (piece.circle && !line) e.circles.push(piece.circle);
    if (!line && !piece.circle && !k.corner && k.tangent) e.through = k.tangent;
  };
  for (const cw of work) {
    cw.pieces.forEach((piece, i) => {
      if (!cw.knots.length) return;
      const p = cw.knots[i]!;
      const q = cw.knots[(i + 1) % cw.knots.length]!;
      if (p.junction >= 0) note(p.junction, piece, p);
      if (q.junction >= 0) note(q.junction, piece, q);
    });
  }
  // A line on both sides of a junction passes through it: the junction lies on that line first.
  const sides = new Map<string, number>();
  for (const cw of work) {
    cw.pieces.forEach((piece, i) => {
      if (piece.kind !== 'feature' || !piece.line || !cw.knots.length) return;
      for (const k of [cw.knots[i]!, cw.knots[(i + 1) % cw.knots.length]!]) {
        if (k.junction >= 0) sides.set(`${k.junction}:f${piece.feature}`, (sides.get(`${k.junction}:f${piece.feature}`) ?? 0) + 1);
      }
    });
  }
  for (const [j, e] of atJunction) e.lines.sort((a, b) => Number((sides.get(`${j}:${b.id}`) ?? 0) >= 2) - Number((sides.get(`${j}:${a.id}`) ?? 0) >= 2));
  const placed = new Map<number, Point>();
  for (const [j, e] of atJunction) {
    const J = g.junctions[j]!;
    placed.set(j, place(J, e.lines.map((l) => l.line), e.circles, e.through));
  }
  for (const cw of work) {
    const K = cw.knots.length;
    cw.knots.forEach((k, i) => {
      if (k.junction >= 0) {
        k.pos = placed.get(k.junction) ?? g.junctions[k.junction]!;
        return;
      }
      const before = cw.pieces[(i - 1 + K) % K];
      const after = cw.pieces[i];
      // #1's runs first: where two lines nearly in line meet, the knot stays on the run.
      const lines = [before, after]
        .filter((p): p is Piece => !!p && !!p.line)
        .sort((p, q) => Number(q.kind === 'feature') - Number(p.kind === 'feature'))
        .map((p) => p.line!);
      const circles = [before, after].filter((p): p is Piece => !!p && !!p.circle && !p.line).map((p) => p.circle!);
      k.pos = place(cw.samples[k.k]!, lines, circles);
    });
  }
}

/**
 * Where a knot sits: where the lines (and circles) either side of it meet,
 * or on the one it ends, or else where it is. `through` is the direction of
 * an outline passing smoothly through a junction.
 */
function place(at: Point, lines: Line[], circles: Circle[], through: Point | null = null): Point {
  if (lines.length === 1 && through) {
    // A line ending on a smooth outline: slide along that outline to the line.
    const x = intersectLines(lines[0]!, { cx: at.x, cy: at.y, dx: through.x, dy: through.y });
    const phi = Math.acos(Math.min(1, Math.abs(lines[0]!.dx * through.x + lines[0]!.dy * through.y)));
    if (x && phi >= 15 * DEG && dist(x, at) <= Math.min(4 * FIT.CORNER_MOVE, FIT.CORNER_MOVE / Math.sin(phi))) return x;
  }
  if (lines.length >= 2) {
    const x = intersectLines(lines[0]!, lines[1]!);
    // The pixels round a sharp corner off, so the sharper it is, the further
    // its tip lies from them: the angle inside the corner is between the
    // lines' bodies (each line's centre lies among the points it was fitted to).
    if (x) {
      const inside = angleBetween(sub({ x: lines[0]!.cx, y: lines[0]!.cy }, x), sub({ x: lines[1]!.cx, y: lines[1]!.cy }, x));
      const reach = Math.min(4 * FIT.CORNER_MOVE, FIT.CORNER_MOVE / Math.max(Math.sin(inside / 2), 1e-9));
      if (dist(x, at) <= reach) return x;
    }
    // Lines nearly in line: on the first (a run, where one is).
    if (!x) return lineProject(lines[0]!, at);
  }
  if (lines.length >= 1) {
    const p = lineProject(lines[0]!, at);
    if (circles.length) {
      // Where the line meets the circle, nearest the knot.
      const C = circles[0]!;
      const L = lines[0]!;
      const t0 = lineAlong(L, { x: C.cx, y: C.cy });
      const foot = { x: L.cx + L.dx * t0, y: L.cy + L.dy * t0 };
      const d = dist(foot, { x: C.cx, y: C.cy });
      if (d < C.r) {
        const h = Math.sqrt(C.r * C.r - d * d);
        const a = { x: foot.x + L.dx * h, y: foot.y + L.dy * h };
        const b = { x: foot.x - L.dx * h, y: foot.y - L.dy * h };
        const x = dist(a, at) < dist(b, at) ? a : b;
        // The shallower the crossing, the further it may lie from the pixels.
        const r = sub(x, { x: C.cx, y: C.cy });
        const phi = Math.acos(Math.min(1, Math.abs(L.dx * r.x + L.dy * r.y) / (Math.hypot(r.x, r.y) || 1)));
        const across = Math.PI / 2 - phi;
        const reach = across >= 15 * DEG ? Math.min(4 * FIT.CORNER_MOVE, FIT.CORNER_MOVE / Math.sin(across)) : FIT.CORNER_MOVE;
        if (dist(x, at) <= reach) return x;
      }
    }
    return p;
  }
  if (circles.length >= 2) {
    // Where two arcs meet, on both; at a cusp, where they are nearly tangent,
    // the crossing moves far for little reason: halfway between them instead.
    const x = intersectCircles(circles[0]!, circles[1]!, at);
    if (x && dist(x, at) <= FIT.CORNER_MOVE) return x;
    const a = circleProject(circles[0]!, at);
    const b = circleProject(circles[1]!, at);
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };

  }
  if (circles.length) return circleProject(circles[0]!, at);
  return at;
}
