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
  intersectLineCircle,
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

/** Samples where an outline turns a corner: a chain's, or a closed loop's. */
export function corners(cw: Pick<ChainWork, 'samples' | 'fade'>, closed: boolean): number[] {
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

/** Whether a chain is one of the few pixel edges between two junctions that may be part of one point where lines meet (meetingPoints). */
function isStub(g: BoundaryGraph, work: ChainWork[], c: number): boolean {
  const ch = g.chains[c]!;
  return !ch.closed && ch.from !== ch.to && work[c]!.samples.length <= FIT.TIP_MAX_SKIP;
}

/**
 * Where straight edges meet at one point that the map's pixels split into
 * several junctions a few pixel edges apart: there, by junction. The map
 * loses the ends of points narrower than a few pixels (FIT.TIP_WIDTH), so
 * where several shapes' narrow points meet, as where five flat facets meet,
 * the map has a cluster of junctions joined by stubs of a few pixel edges,
 * each edge running into a different one of them, and no point where they
 * all meet. A cluster is one point when every boundary leaving it runs into
 * it along a line feature, three or more of them, and those lines pass
 * within FIT.TOLERANCE of one point, where they meet as nearly as they can
 * (on any line drawn on other boundaries too, as positionKnots keeps it): no
 * further from each junction than the narrowest point between two of them
 * may have lost, as cornerTip reaches. Its stubs then draw nothing, and each
 * line runs to the point.
 */
export function meetingPoints(g: BoundaryGraph, work: ChainWork[], features: Feature[]): Map<number, Point> {
  const root = g.junctions.map((_, j) => j);
  const find = (j: number): number => (root[j] === j ? j : (root[j] = find(root[j]!)));
  g.chains.forEach((ch, c) => {
    if (isStub(g, work, c)) root[find(ch.from)] = find(ch.to);
  });
  const clusters = new Map<number, number[]>();
  g.junctions.forEach((_, j) => {
    const r = find(j);
    const js = clusters.get(r);
    if (js) js.push(j);
    else clusters.set(r, [j]);
  });
  // The chains each line feature holds samples on: a line drawn on several boundaries must keep every junction it ends at on it.
  const chainsOf = new Map<number, Set<number>>();
  work.forEach((cw, c) => cw.owner.forEach((f) => f >= 0 && chainsOf.set(f, (chainsOf.get(f) ?? new Set()).add(c))));
  const out = new Map<number, Point>();
  for (const [r, js] of clusters) {
    if (js.length < 2) continue;
    // The line each boundary leaving the cluster runs into it along: the feature holding a sample within CORNER_SNAP of its end.
    const ends: number[] = [];
    let lines = true;
    g.chains.forEach((ch, c) => {
      if (ch.closed || isStub(g, work, c)) return;
      const owner = work[c]!.owner;
      const n = owner.length;
      for (const [j, last] of [[ch.from, false], [ch.to, true]] as const) {
        if (find(j) !== r) continue;
        let f = -1;
        for (let d = 0; d <= FIT.CORNER_SNAP && d < n && f < 0; d++) f = owner[last ? n - 1 - d : d]!;
        if (f < 0 || features[f]!.kind !== 'line') lines = false;
        else if (!ends.includes(f)) ends.push(f);
      }
    });
    // Any two lines meet somewhere: only three or more that pass near one point say the cluster is one.
    if (!lines || ends.length < 3) continue;
    const ls = ends.map((f) => features[f]!.line!);
    const pinned = ends.filter((f) => chainsOf.get(f)!.size > 1).map((f) => features[f]!.line!);
    const X = meetNearest(ls, pinned);
    if (!X || ls.some((L) => Math.abs(lineOffset(L, X)) > FIT.TOLERANCE)) continue;
    // The narrowest angle between two of the lines, each from X along its body (its centre lies among the points it was fitted to).
    const ways = ls.map((L) => Math.atan2(L.cy - X.y, L.cx - X.x)).sort((a, b) => a - b);
    const narrowest = Math.min(...ways.map((a, i) => (i ? a - ways[i - 1]! : a + 2 * Math.PI - ways[ways.length - 1]!)));
    const reach = Math.min(FIT.TIP_REACH, FIT.TIP_WIDTH / (2 * Math.tan(Math.max(narrowest, 1e-9) / 2)) + FIT.CORNER_MOVE);
    if (js.some((j) => dist(g.junctions[j]!, X) > reach)) continue;
    for (const j of js) out.set(j, X);
  }
  return out;
}

/** Whether line L touches circle C: it passes the circle's centre at its radius, within FIT.TOLERANCE. */
export function touchesCircle(L: Line, C: Circle): boolean {
  return Math.abs(Math.abs(lineOffset(L, { x: C.cx, y: C.cy })) - C.r) <= FIT.TOLERANCE;
}

/** The circle feature holding sample `r`, where `r` lies on a boundary between two shapes and line L touches that circle (touchesCircle); else −1. */
export function touchedCircle(g: BoundaryGraph, work: ChainWork[], features: Feature[], L: Line, r: { chain: number; k: number }): number {
  const o = work[r.chain]!.owner[r.k]!;
  const ch = g.chains[r.chain]!;
  if (o < 0 || features[o]!.kind !== 'circle' || !ch.left || !ch.right) return -1;
  return touchesCircle(L, features[o]!.circle!) ? o : -1;
}

/**
 * Where a shape's straight side touches another shape's circle: there, by
 * junction, and the boundaries between them that draw nothing (`chains`).
 * The map gives the two shapes a boundary along the stretch where the side
 * and the circle lie within a pixel or two of each other, ending at two
 * junctions where both meet the background. Where that boundary lies on a
 * circle feature, and at each of its junctions the circle's shape meets the
 * background on that circle and the side's shape meets it on one line
 * feature, the same at both, that touches the circle (touchesCircle) and
 * runs on along the side past each junction for FIT.MIN_SPAN samples, the
 * boundary and its junctions within a run's tolerance of both the line and
 * the circle, and the point where they touch between the junctions, the
 * two junctions are that point where the line touches the circle: the line is
 * moved across onto it, and the boundary between them draws nothing. So the
 * circle is drawn whole and the side as one line. Junctions already one
 * point where lines meet (`taken`) are left as they are, as is a line that
 * touches a second circle.
 */
export function touchPoints(g: BoundaryGraph, work: ChainWork[], features: Feature[], taken: ReadonlyMap<number, Point>): { meets: Map<number, Point>; chains: Set<number> } {
  const at = new Map<number, number[]>();
  g.chains.forEach((ch, c) => {
    if (!ch.closed) for (const j of new Set([ch.from, ch.to])) at.set(j, [...(at.get(j) ?? []), c]);
  });
  // The feature holding a chain's samples within CORNER_SNAP of its end at junction j.
  const endOwner = (c: number, j: number) => {
    const owner = work[c]!.owner;
    const n = owner.length;
    const last = g.chains[c]!.to === j;
    for (let d = 0; d <= FIT.CORNER_SNAP && d < n; d++) {
      const f = owner[last ? n - 1 - d : d]!;
      if (f >= 0) return f;
    }
    return -1;
  };
  // How many samples feature f holds on from chain c's end at junction j, from the first it holds.
  const heldFrom = (c: number, j: number, f: number) => {
    const owner = work[c]!.owner;
    const n = owner.length;
    const last = g.chains[c]!.to === j;
    let d = 0;
    while (d < n && owner[last ? n - 1 - d : d] !== f) d++;
    let m = 0;
    while (d + m < n && owner[last ? n - 1 - d - m : d + m] === f) m++;
    return m;
  };
  const joins = (c: number, a: number, b: number) => {
    const ch = g.chains[c]!;
    return (ch.left === a && ch.right === b) || (ch.left === b && ch.right === a);
  };
  // The line feature the side's shape meets the background on at both of chain c's junctions, the circle's shape meeting it on circle fc; else −1.
  const sideLine = (c: number, round: number, side: number, fc: number) => {
    let fl = -1;
    for (const j of [g.chains[c]!.from, g.chains[c]!.to]) {
      const others = (at.get(j) ?? []).filter((d) => d !== c);
      const a = others.filter((d) => joins(d, round, 0));
      const b = others.filter((d) => joins(d, side, 0));
      const l = b.length === 1 ? endOwner(b[0]!, j) : -1;
      if (others.length !== 2 || a.length !== 1 || endOwner(a[0]!, j) !== fc || l < 0 || features[l]!.kind !== 'line' || (fl >= 0 && l !== fl)) return -1;
      // The side runs on along its line past the junction.
      if (heldFrom(b[0]!, j, l) < FIT.MIN_SPAN) return -1;
      fl = l;
    }
    return fl;
  };
  const meets = new Map<number, Point>();
  const chains = new Set<number>();
  const moved = new Set<number>();
  g.chains.forEach((ch, c) => {
    if (ch.closed || ch.from === ch.to || !ch.left || !ch.right || taken.has(ch.from) || taken.has(ch.to) || meets.has(ch.from) || meets.has(ch.to)) return;
    const owners = new Map<number, number>();
    for (const f of work[c]!.owner) if (f >= 0) owners.set(f, (owners.get(f) ?? 0) + 1);
    const [fc, held] = [...owners].sort((a, b) => b[1] - a[1])[0] ?? [-1, 0];
    if (fc < 0 || features[fc]!.kind !== 'circle' || 2 * held < work[c]!.owner.length) return;
    const C = features[fc]!.circle!;
    // The point a line touches the circle at: from the circle's centre toward the line, along its normal, out to the circle.
    const touch = (L: Line) => {
      const s = lineOffset(L, { x: C.cx, y: C.cy }) > 0 ? -1 : 1;
      return { x: C.cx - s * L.dy * C.r, y: C.cy + s * L.dx * C.r };
    };
    // The boundary and its junctions lie within a run's tolerance of both the line and the circle, and the point the line touches the circle at lies between the junctions.
    const near = (L: Line, p: Point) => Math.abs(lineOffset(L, p)) <= STRAIGHT_RUN.TOLERANCE + 0.5 && Math.abs(circleOffset(C, p)) <= STRAIGHT_RUN.TOLERANCE + 0.5;
    const touches = (l: number) => {
      const L = features[l]!.line!;
      const ends = [g.junctions[ch.from]!, g.junctions[ch.to]!].map((p) => lineAlong(L, p));
      const t = lineAlong(L, touch(L));
      return touchesCircle(L, C) && t > Math.min(...ends) && t < Math.max(...ends) && [g.junctions[ch.from]!, g.junctions[ch.to]!, ...work[c]!.samples].every((p) => near(L, p));
    };
    const fl = [sideLine(c, ch.left, ch.right, fc), sideLine(c, ch.right, ch.left, fc)].find((l) => l >= 0 && !moved.has(l) && touches(l));
    if (fl === undefined) return;
    const L = features[fl]!.line!;
    const n = { x: -L.dy, y: L.dx };
    const T = touch(L);
    const d = lineOffset(L, T);
    features[fl] = { ...features[fl]!, line: { ...L, cx: L.cx + d * n.x, cy: L.cy + d * n.y } };
    moved.add(fl);
    meets.set(ch.from, T);
    meets.set(ch.to, T);
    chains.add(c);
  });
  return { meets, chains };
}

/**
 * The point nearest a set of lines, by least squares, on those of them that
 * must keep it (`pinned`): where two pinned ones cross, the first two that
 * do; on the one pinned line, nearest the rest; else nearest all. Null where
 * the lines don't fix a point, all nearly in line.
 */
function meetNearest(lines: Line[], pinned: Line[]): Point | null {
  const normal = (L: Line) => ({ x: -L.dy, y: L.dx });
  if (pinned.length >= 2) {
    for (let i = 0; i < pinned.length; i++) for (let j = i + 1; j < pinned.length; j++) {
      const x = intersectLines(pinned[i]!, pinned[j]!);
      if (x) return x;
    }
  }
  if (pinned.length >= 1) {
    // Along the pinned line from its centre, t minimising the others' squared offsets.
    const P = pinned[0]!;
    let num = 0;
    let den = 0;
    for (const L of lines) {
      if (L === P) continue;
      const nn = normal(L);
      const a = nn.x * P.dx + nn.y * P.dy;
      num += a * lineOffset(L, { x: P.cx, y: P.cy });
      den += a * a;
    }
    if (den < 1e-6) return null;
    const t = -num / den;
    return { x: P.cx + P.dx * t, y: P.cy + P.dy * t };
  }
  // Normal equations: the sum of each line's normal times its offset at the point is zero.
  let a = 0, b = 0, d = 0, e = 0, f = 0;
  for (const L of lines) {
    const nn = normal(L);
    const k = nn.x * L.cx + nn.y * L.cy;
    a += nn.x * nn.x;
    b += nn.x * nn.y;
    d += nn.y * nn.y;
    e += nn.x * k;
    f += nn.y * k;
  }
  const det = a * d - b * b;
  if (det < 1e-6) return null;
  return { x: (d * e - b * f) / det, y: (a * f - b * e) / det };
}

/**
 * The knots along a chain and the pieces between them: its ends (junctions),
 * its corners, and the ends of the features on it, a feature's ends carried
 * to a corner or junction close by; `meets`, where junctions are one point
 * where lines meet (meetingPoints) or where a side touches a circle
 * (touchPoints, whose boundaries drawing nothing are `points`).
 */
export function placeKnots(g: BoundaryGraph, work: ChainWork[], features: Feature[], smooth: SmoothEnds, c: number, meets: ReadonlyMap<number, Point> = new Map(), points: ReadonlySet<number> = new Set()): void {
  const chain = g.chains[c]!;
  const cw = work[c]!;
  const n = cw.samples.length;
  const closed = chain.closed;
  const mod = (i: number) => (closed ? ((i % n) + n) % n : i);
  if ((isStub(g, work, c) || points.has(c)) && meets.has(chain.from) && meets.get(chain.from) === meets.get(chain.to)) {
    // A stub inside a point where lines meet, or a boundary where a side touches a circle (touchPoints): it draws nothing there.
    const X = meets.get(chain.from)!;
    cw.knots = [
      { k: -0.5, junction: chain.from, corner: true, tangent: null, pos: X },
      { k: n - 0.5, junction: chain.to, corner: true, tangent: null, pos: X },
    ];
    cw.pieces = [{ kind: 'line', feature: -1, line: null, circle: null }];
    return;
  }
  // Feature spans: maximal stretches of one owner; on a closed chain one may run past sample 0 (b ≥ n).
  // `held`: how many samples the feature holds there.
  let spans: { a: number; b: number; f: number; held: number }[] = [];
  for (let i = 0; i < n; ) {
    const f = cw.owner[i]!;
    let j = i;
    while (j + 1 < n && cw.owner[j + 1] === f) j++;
    if (f >= 0) spans.push({ a: i, b: j, f, held: j - i + 1 });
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
      spans = [...spans.slice(1, -1), { a: last.a, b: first.b + n, f: first.f, held: first.held + last.held }];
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
  const found = corners(cw, closed);
  const near = (i: number, k: number) => (closed ? Math.min(Math.abs(mod(i) - mod(k)), n - Math.abs(mod(i) - mod(k))) : Math.abs(i - k));
  for (const sp of spans) {
    const ca = found.filter((i) => near(i, sp.a) <= FIT.CORNER_SNAP).sort((x, y) => near(x, sp.a) - near(y, sp.a))[0];
    const cb = found.filter((i) => near(i, sp.b) <= FIT.CORNER_SNAP).sort((x, y) => near(x, sp.b) - near(y, sp.b))[0];
    if (ca !== undefined) sp.a = closed ? sp.a + signedNear(ca, sp.a, n) : ca;
    if (cb !== undefined) sp.b = closed ? sp.b + signedNear(cb, sp.b, n) : cb;
    if (!closed) {
      // Carried to a junction near its end only if the junction lies on it.
      // (a pixel further where it already reaches the junction's last pixel edge).
      const onIt = (j: number, reaches: boolean) => {
        const F = features[sp.f]!;
        const J = meets.get(j) ?? g.junctions[j]!;
        const off = F.line ? Math.abs(lineOffset(F.line, J)) : Math.abs(circleOffset(F.circle!, J));
        return off <= STRAIGHT_RUN.TOLERANCE + (reaches ? 1 : 0);
      };
      if (sp.a <= FIT.CORNER_SNAP && onIt(chain.from, sp.a === 0)) sp.a = -0.5;
      if (sp.b >= n - 1 - FIT.CORNER_SNAP && onIt(chain.to, sp.b === n - 1)) sp.b = n - 0.5;
    }
  }
  // A span that another feature's span reaches across, once carried to a
  // junction or corner, is that feature's: past a corner that turns little,
  // the outline stays within tolerance of the line beyond it for a few
  // samples, which the run matched first holds. (Between junctions, where no
  // span runs past sample 0.)
  if (!closed) spans = spans.filter((sp) => !spans.some((o) => o.f !== sp.f && o.held > sp.held && o.a <= sp.a && o.b >= sp.b));
  // Creases: two features a few samples apart, lines or circles, meet at a
  // corner, where a sharp corner fits the outline between them. A fade has no
  // corners otherwise, and a join that turns little, such as a round part's
  // into a wide straight-sided part, may have none either; but #1's straight
  // runs and circles that meet can only be drawn to a corner: a curve joining
  // two runs would lie along each for over half its length, and a piece
  // between a circle's arc and a run would lie along the circle. A run and a
  // circle meet where the run's line crosses the circle, or, where it only
  // touches it (passing within TOLERANCE of it), smoothly at the tangent
  // point; either may lie back along the stretch the outline follows both of
  // them, which the feature matched first holds.
  const pairs = spans.map((p, i) => [p, spans[i + 1]] as const).filter((x) => !!x[1]) as [typeof spans[number], typeof spans[number]][];
  if (closed && spans.length > 1) pairs.push([spans[spans.length - 1]!, spans[0]!]);
  for (const [p, q] of pairs) {
    const A = features[p.f]!;
    const B = features[q.f]!;
    if (p.f === q.f || p.b < 0 || q.a > n - 1 || p.b > (closed ? 3 * n : n - 1) || q.a < 0) continue;
    let qa = q.a;
    while (qa <= p.b) qa += closed ? n : Infinity;
    const gap = qa - p.b - 1;
    if (!Number.isFinite(gap) || gap > FIT.CREASE_GAP) continue;
    const end = cw.samples[mod(p.b)]!;
    const tol = (k: number) => Math.max(cw.tol[mod(k)]!, STRAIGHT_RUN.TOLERANCE);
    let X: Point | null;
    let smoothly = false;
    // The samples the join may be at: between the features' ends, and, beside
    // a circle, back along either one while the outline stays on the other too.
    let lo = p.b;
    let hi = qa;
    if (A.line && B.line) {
      // Where the lines meet; for lines nearly in line, halfway between their ends.
      X = intersectLines(A.line, B.line);
      if (!X || dist(X, end) > FIT.CORNER_MOVE + gap) {
        const e1 = lineProject(A.line, end);
        const e2 = lineProject(B.line, cw.samples[mod(qa)]!);
        X = { x: (e1.x + e2.x) / 2, y: (e1.y + e2.y) / 2 };
      }
    } else {
      const offOf = (F: Feature, k: number) => Math.abs(F.line ? lineOffset(F.line, cw.samples[mod(k)]!) : circleOffset(F.circle!, cw.samples[mod(k)]!));
      while (lo - 1 > p.a && offOf(B, lo - 1) <= tol(lo - 1)) lo--;
      while (hi + 1 < q.b + (qa - q.a) && offOf(A, hi + 1) <= tol(hi + 1)) hi++;
      const [L, C] = A.line ? [A.line, B.circle!] : B.line ? [B.line, A.circle!] : [null, null];
      X = !L || !C ? intersectCircles(A.circle!, B.circle!, end) : intersectLineCircle(L, C, end);
      if (L && C && !X && Math.abs(lineOffset(L, { x: C.cx, y: C.cy })) <= C.r + CIRCLE.TOLERANCE) {
        X = lineProject(L, { x: C.cx, y: C.cy });
        smoothly = true;
      }
    }
    if (!X) continue;
    const corner = X;
    let best = p.b;
    for (let k = lo; k <= hi; k++) if (dist(cw.samples[mod(k)]!, corner) < dist(cw.samples[mod(best)]!, corner)) best = k;
    if (dist(cw.samples[mod(best)]!, corner) > FIT.CORNER_MOVE) continue;
    // Each feature's side of the corner, from where it lies 6 samples back to the corner, or from the boundary's end where that is nearer.
    const side = (F: Feature, k: number) => {
      const at = cw.samples[closed ? mod(k) : Math.min(Math.max(k, 0), n - 1)]!;
      const e = F.line ? lineProject(F.line, at) : circleProject(F.circle!, at);
      return (pt: Point) => (F.line ? toSegment(pt, e, corner) : offArc(F.circle!, e, corner, pt));
    };
    const offA = side(A, Math.min(p.b, best) - 6);
    const offB = side(B, Math.max(qa, best) + 6);
    // The outline between their ends, within the tolerance the features themselves keep.
    let ok = true;
    for (let k = p.b + 1; k < qa && ok; k++) if (Math.min(offA(cw.samples[mod(k)]!), offB(cw.samples[mod(k)]!)) > tol(k)) ok = false;
    if (!ok) continue;
    p.b = best;
    q.a = closed ? mod(best) : best;
    if (closed && q.a > q.b) q.b += n;
    if (!smoothly) found.push(mod(best));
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

/** How far a point lies from the shorter arc of circle C from a to b (both on it). */
function offArc(C: Circle, a: Point, b: Point, p: Point): number {
  const c = { x: C.cx, y: C.cy };
  const turn = (u: Point, v: Point) => Math.atan2(u.x * v.y - u.y * v.x, dot(u, v));
  const ab = turn(sub(a, c), sub(b, c));
  const ap = turn(sub(a, c), sub(p, c));
  const onIt = Math.sign(ap) === Math.sign(ab) && Math.abs(ap) <= Math.abs(ab);
  return onIt ? Math.abs(circleOffset(C, p)) : Math.min(dist(p, a), dist(p, b));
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
 * So is a round part round it (Feature.part), on one circle across all its pieces.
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
      const found: { pieces: Piece[]; pts: Point[] }[] = [];
      const parts = new Map<number, { pieces: Piece[]; pts: Point[]; fits: boolean }>();
      work.forEach((cw, c) => {
        const ch = g.chains[c]!;
        if ((ch.right !== label && ch.left !== label) || !cw.knots.length) return;
        cw.pieces.forEach((piece, i) => {
          const p = cw.knots[i]!;
          const q = cw.knots[(i + 1) % cw.knots.length]!;
          const idx = between(cw, p, q);
          if (piece.kind === 'feature' && features[piece.feature]!.part) {
            const e = parts.get(piece.feature) ?? { pieces: [], pts: [], fits: true };
            parts.set(piece.feature, e);
            e.pieces.push(piece);
            e.pts.push(...idx.map((k) => cw.samples[k]!));
            e.fits &&= !!concentricFit(cw, idx, H);
            return;
          }
          if ((piece.kind !== 'arc' && piece.kind !== 'curve') || !p.corner || !q.corner) return;
          const C = concentricFit(cw, idx, H);
          if (C) found.push({ pieces: [piece], pts: idx.map((k) => cw.samples[k]!) });
        });
      });
      for (const e of parts.values()) if (e.fits) found.push(e);
      if (!found.length) continue;
      // One radius for all of them, where it still fits each.
      const all = found.flatMap((f) => f.pts);
      const R = all.reduce((a, p) => a + Math.hypot(p.x - H.cx, p.y - H.cy), 0) / all.length;
      const shared = { cx: H.cx, cy: H.cy, r: R };
      const common = found.every((f) => f.pts.every((p) => Math.abs(circleOffset(shared, p)) <= CIRCLE.TOLERANCE));
      for (const f of found) {
        const r = common ? R : f.pts.reduce((a, p) => a + Math.hypot(p.x - H.cx, p.y - H.cy), 0) / f.pts.length;
        for (const piece of f.pieces) {
          if (piece.kind !== 'feature') piece.kind = 'arc';
          piece.circle = { cx: H.cx, cy: H.cy, r };
        }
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
 * is placed once for every chain that meets there; one that is part of a
 * point where lines meet (`meets`, meetingPoints) at that point.
 */
export function positionKnots(g: BoundaryGraph, work: ChainWork[], labels?: ArrayLike<number>, meets: ReadonlyMap<number, Point> = new Map()): void {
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
  // A line on both sides of a junction passes through it: the junction lies
  // on that line first. Then a line drawn in pieces on several boundaries: its
  // pieces join into one line in a shape's outline only where each knot
  // between them lies on it (assembleDrawn), so a junction it ends at that
  // place() puts off it tilts its last piece off the others. A line drawn in
  // one piece stays one line whichever way its end moves.
  const sides = new Map<string, number>();
  const pieces = new Map<string, number>();
  for (const cw of work) {
    cw.pieces.forEach((piece, i) => {
      if (piece.kind !== 'feature' || !piece.line || !cw.knots.length) return;
      pieces.set(`f${piece.feature}`, (pieces.get(`f${piece.feature}`) ?? 0) + 1);
      for (const k of [cw.knots[i]!, cw.knots[(i + 1) % cw.knots.length]!]) {
        if (k.junction >= 0) sides.set(`${k.junction}:f${piece.feature}`, (sides.get(`${k.junction}:f${piece.feature}`) ?? 0) + 1);
      }
    });
  }
  const rank = (j: number, id: string) => ((sides.get(`${j}:${id}`) ?? 0) >= 2 ? 2 : (pieces.get(id) ?? 0) >= 2 ? 1 : 0);
  for (const [j, e] of atJunction) e.lines.sort((a, b) => rank(j, b.id) - rank(j, a.id));
  const placed = new Map<number, Point>(meets);
  for (const [j, e] of atJunction) {
    const J = g.junctions[j]!;
    if (!meets.has(j)) placed.set(j, place(J, e.lines.map((l) => l.line), e.circles, e.through));
  }
  work.forEach((cw, c) => {
    // A sharp corner's point may move out only over the region on the far
    // side of its boundary: the background, or the shape its point lies on.
    const ch = g.chains[c]!;
    const clear = (a: Point, b: Point, inward: Point) => !labels || clearBetween(a, b, inward, labels, g.width, g.height, ch.left, ch.right);
    joinBluntEnds(cw, clear);
    const K = cw.knots.length;
    cw.knots.forEach((k, i) => {
      if (k.junction >= 0) {
        k.pos = placed.get(k.junction) ?? g.junctions[k.junction]!;
        return;
      }
      if (k.tip) return;
      const before = cw.pieces[(i - 1 + K) % K];
      const after = cw.pieces[i];
      // A sharp corner's point where its sides meet: the map's pixels round it off, and lose a narrow point's end.
      const tip = k.corner ? cornerTip(cw, i, i, clear) : null;
      if (tip) {
        k.pos = tip.pos;
        k.tip = tip.skip;
        return;
      }
      // #1's runs first: where two lines nearly in line meet, the knot stays on the run.
      const lines = [before, after]
        .filter((p): p is Piece => !!p && !!p.line)
        .sort((p, q) => Number(q.kind === 'feature') - Number(p.kind === 'feature'))
        .map((p) => p.line!);
      const circles = [before, after].filter((p): p is Piece => !!p && !!p.circle && !p.line).map((p) => p.circle!);
      k.pos = place(cw.samples[k.k]!, lines, circles);
    });
  });
}

/**
 * Whether the straight way out from the map's end of a sharp point, `a`, to
 * where its sides meet, `b`, lies wholly in the region outside the corner (label px):
 * the label of `l` and `r` that the angle between its sides, `inward` from
 * `a`, doesn't hold; past the first TIP_CLEAR_FROM px, a pixel either side.
 * A point the map lost lies beyond the map's end of it, in the region round
 * it; a corner whose sides meet back along the outline, or past another
 * region, is no such point.
 */
function clearBetween(a: Point, b: Point, inward: Point, labels: ArrayLike<number>, w: number, h: number, l: number, r: number): boolean {
  const at = (x: number, y: number) => {
    const px = Math.floor(x);
    const py = Math.floor(y);
    return px < 0 || py < 0 || px >= w || py >= h ? 0 : labels[py * w + px]!;
  };
  const inside = at(a.x + inward.x * TIP_CLEAR_FROM, a.y + inward.y * TIP_CLEAR_FROM);
  if (inside !== l && inside !== r) return false;
  const outside = inside === l ? r : l;
  const len = dist(a, b);
  const n = Math.ceil(len / 0.5);
  for (let s = 0; s <= n; s++) {
    const t = (len * s) / Math.max(1, n);
    if (t < TIP_CLEAR_FROM) continue;
    const x = a.x + ((b.x - a.x) * t) / len;
    const y = a.y + ((b.y - a.y) * t) / len;
    // On the region outside, and a pixel either side on it or on the corner's own.
    if (at(x, y) !== outside) return false;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const v = at(x + dx, y + dy);
        if (v !== outside && v !== inside) return false;
      }
    }
  }
  return true;
}

/** Label px from the map's end of a point within which the way out to where its sides meet may pass its own pixels (clearBetween). */
const TIP_CLEAR_FROM = 2;

/**
 * Where the map cuts a narrow point off square, the two corners either side
 * of the cut (no more than TIP_MAX_SKIP samples apart) are one sharp corner,
 * where its sides meet (cornerTip): one knot there, the cut's samples among
 * those that round it off.
 */
function joinBluntEnds(cw: ChainWork, clear: (a: Point, b: Point, inward: Point) => boolean): void {
  for (let i = 0; i < cw.knots.length && cw.knots.length >= 3; i++) {
    const K = cw.knots.length;
    const j = (i + 1) % K;
    const p = cw.knots[i]!;
    const q = cw.knots[j]!;
    if (p.junction >= 0 || q.junction >= 0 || !p.corner || !q.corner || p.tip || q.tip) continue;
    const cut = between(cw, p, q).length;
    if (cut > FIT.TIP_MAX_SKIP || cw.pieces[i]!.kind === 'feature') continue;
    const tip = cornerTip(cw, i, j, clear);
    if (!tip) continue;
    // One knot where they meet: the first, unless the second starts a closed chain's drawing.
    if (j !== 0) {
      p.pos = tip.pos;
      p.tip = [tip.skip[0], cut + 1 + tip.skip[1]];
      cw.knots.splice(j, 1);
      cw.pieces.splice(i, 1);
    } else {
      q.pos = tip.pos;
      q.tip = [tip.skip[0] + 1 + cut, tip.skip[1]];
      cw.knots.splice(i, 1);
      cw.pieces.splice(i, 1);
    }
  }
}

/**
 * Where the sides of a sharp corner meet: the side before knot `i` and the
 * side after knot `j` (the same knot, or the next where the map cuts the
 * corner off square). When they meet ahead of it at TIP_ANGLE or sharper
 * (beside an arc, under WIDE_CORNER), further than CORNER_MOVE from it but
 * within the length its sides take to part TIP_WIDTH (and CORNER_MOVE more),
 * up to TIP_REACH and no further than either side was read along; under
 * WIDE_CORNER, where its samples follow both sides until the point is no
 * wider than TIP_WIDTH (endWidth), and from WIDE_CORNER up, between sides
 * drawn as lines or arcs; with the way out to there clear (`clear`): there,
 * with how many samples of each side round it off. Else null, and place()
 * puts it as it puts any corner. The
 * map's pixels round a sharp corner off, and lose the end of a narrow point
 * where it is thinner than a few pixels, so the point lies beyond them,
 * where its sides lead.
 */
function cornerTip(cw: ChainWork, i: number, j: number, clear: (a: Point, b: Point, inward: Point) => boolean): { pos: Point; skip: [number, number] } | null {
  const K = cw.knots.length;
  const ki = cw.knots[i]!;
  const kj = cw.knots[j]!;
  const before = cw.pieces[(i - 1 + K) % K];
  const after = cw.pieces[j];
  if (!before || !after || before.ellipse || after.ellipse) return null;
  const ai = cw.samples[ki.k]!;
  const aj = cw.samples[kj.k]!;
  // Each side's samples from the corner outward, and the corner's own (with any cut between two corners).
  const sideA = between(cw, cw.knots[(i - 1 + K) % K]!, ki).reverse();
  const sideB = between(cw, kj, cw.knots[(j + 1) % K]!);
  const ends = i === j ? [ki.k] : [ki.k, ...between(cw, ki, kj), kj.k];
  const a = sideTowards(cw, before, sideA, ai);
  const b = sideTowards(cw, after, sideB, aj);
  if (!a || !b) return null;
  const at = { x: (ai.x + aj.x) / 2, y: (ai.y + aj.y) / 2 };
  const X = meet(a, b, at);
  if (!X) return null;
  // The angle inside the corner: between the sides as they leave it.
  const da = a.circle ? arcDirection(a, X) : a.d;
  const db = b.circle ? arcDirection(b, X) : b.d;
  const inside = angleBetween(da, db);
  // Beside an arc only a sharp corner moves: a wide one stays on the arc where its pixels put it, where the arc's own pixels end.
  if (inside > (a.circle || b.circle ? WIDE_CORNER : FIT.TIP_ANGLE) * DEG) return null;
  // The corner's samples, and up to `span` of its sides' either side (samples are about a pixel apart).
  const nearCorner = (span: number) => [...sideA.slice(0, span).reverse(), ...ends, ...sideB.slice(0, span)].map((q) => cw.samples[q]!);
  // How far it lies from the corner: from the corner's own sample, or on a
  // wide corner (WIDE_CORNER or more) from the outline within TIP_REACH of
  // it, since the corner's own sample is only where the pixels turn most,
  // which there may be some way along from where its sides meet.
  const off = inside >= WIDE_CORNER * DEG ? Math.min(...nearCorner(FIT.TIP_REACH).map((q) => dist(X, q))) : dist(X, at);
  const reach = Math.min(FIT.TIP_REACH, a.length, b.length, FIT.TIP_WIDTH / (2 * Math.tan(inside / 2)) + FIT.CORNER_MOVE);
  // Within CORNER_MOVE of its pixel, a corner is left to place(): only a point the pixels cut short moves out.
  if (off > reach || dist(X, at) <= FIT.CORNER_MOVE) return null;
  if (inside >= WIDE_CORNER * DEG) {
    // A wide corner moves only between sides drawn as lines or arcs: a line read off curves need not lead into the corner.
    if (!(before.line || before.circle) || !(after.line || after.circle)) return null;
    // Where the map's outline turns where they meet, the corner is there:
    // past a corner that turns little, one side's pixels stay near the other
    // side's line for some way, and its knot can fall that far along. The
    // outline passes there, and its samples past there follow the other side.
    const near = [...sideA.slice(0, FIT.TIP_REACH), ...ends, ...sideB.slice(0, FIT.TIP_REACH)];
    const onOther = near.every((q) => {
      const p = cw.samples[q]!;
      if (dot(sub(p, X), da) > 0 && offSide(b, p) > cw.tol[q]!) return false;
      return !(dot(sub(p, X), db) > 0 && offSide(a, p) > cw.tol[q]!);
    });
    if (off <= cw.tol[ki.k]! && onOther) return { pos: X, skip: [a.skip, b.skip] };
  } else if (Math.max(endWidth(cw, a, X, inside, [...sideA.slice(0, a.skip).reverse(), ...ends, ...sideB]), endWidth(cw, b, X, inside, [...sideB.slice(0, b.skip).reverse(), ...[...ends].reverse(), ...sideA])) > FIT.TIP_WIDTH) {
    // The map loses a narrow point's end only where the point is narrower
    // than TIP_WIDTH, so its pixel edges follow each side until the point is
    // that narrow. An end the map keeps, rounded or cut off square wider than
    // that, or a curved side running into a corner its pixels already place,
    // leaves its side where the point is wider: there the corner stays.
    return null;
  }
  // Into the angle between the sides, from the corner.
  const inward = unit({ x: -(da.x + db.x), y: -(da.y + db.y) });
  // The way out starts at the map's end of the point. Under WIDE_CORNER,
  // that is the sample within TIP_MAX_SKIP of the corner furthest out from
  // it: a narrow point's pixels can run on past where they turn most. A
  // wider corner has no such end, and the samples beside it may lie further
  // out along its outline, so its way out starts at the corner.
  const out = scale(inward, -1);
  const from = inside < WIDE_CORNER * DEG ? nearCorner(FIT.TIP_MAX_SKIP).reduce((p, q) => (dot(sub(q, at), out) > dot(sub(p, at), out) ? q : p), at) : at;
  return clear(from, X, inward) ? { pos: X, skip: [a.skip, b.skip] } : null;
}

/**
 * How wide a point is, by its sides, where its samples leave side `s` (px):
 * `walk` runs from where the side was read toward the corner, through it and
 * on along the other side. The first sample further from the side than its
 * tolerance is where the map's outline leaves it; X is where the sides meet,
 * and `inside` the angle between them. 0 where none leaves.
 */
function endWidth(cw: ChainWork, s: Side, X: Point, inside: number, walk: number[]): number {
  for (const q of walk) {
    const p = cw.samples[q]!;
    if (offSide(s, p) <= cw.tol[q]!) continue;
    // How far back from X along the side it leaves.
    const d = s.circle ? dist(X, p) : Math.max(0, dot(sub(X, p), s.d));
    return 2 * d * Math.sin(inside / 2);
  }
  return 0;
}

/** How far a point lies off a side's line or circle (px). */
function offSide(s: Side, p: Point): number {
  return s.circle ? Math.abs(dist(p, { x: s.circle.cx, y: s.circle.cy }) - s.circle.r) : Math.abs((p.x - s.o.x) * s.d.y - (p.y - s.o.y) * s.d.x);
}

/** Degrees: a corner this wide or wider is placed within reach of its outline, not of its own sample (cornerTip). */
const WIDE_CORNER = 90;

/** A side of a sharp corner (sideTowards): a line through `o` along `d` toward the corner, or the circle of an arc, whose direction toward the corner at `o` is `d`. */
interface Side {
  o: Point;
  d: Point;
  circle?: Circle;
  skip: number;
  length: number;
}

/** An arc side's direction toward the corner at point X on its circle: the way it runs at its near end, carried round the circle. */
function arcDirection(s: Side, X: Point): Point {
  const C = s.circle!;
  const r0 = sub(s.o, { x: C.cx, y: C.cy });
  const turn = Math.sign(r0.x * s.d.y - r0.y * s.d.x) || 1;
  const rx = sub(X, { x: C.cx, y: C.cy });
  return unit({ x: -rx.y * turn, y: rx.x * turn });
}

/** Where two sides of a corner meet ahead of both (a line's ahead of where it was read; an arc's nearest the corner); null where they don't. */
function meet(a: Side, b: Side, at: Point): Point | null {
  if (!a.circle && !b.circle) {
    const X = intersectLines({ cx: a.o.x, cy: a.o.y, dx: a.d.x, dy: a.d.y }, { cx: b.o.x, cy: b.o.y, dx: b.d.x, dy: b.d.y });
    return X && dot(sub(X, a.o), a.d) > 0 && dot(sub(X, b.o), b.d) > 0 ? X : null;
  }
  if (a.circle && b.circle) return intersectCircles(a.circle, b.circle, at);
  const [L, A] = a.circle ? [b, a] : [a, b];
  const Cc = A.circle!;
  const t0 = dot(sub({ x: Cc.cx, y: Cc.cy }, L.o), L.d);
  const foot = { x: L.o.x + L.d.x * t0, y: L.o.y + L.d.y * t0 };
  const h2 = Cc.r * Cc.r - dot(sub(foot, { x: Cc.cx, y: Cc.cy }), sub(foot, { x: Cc.cx, y: Cc.cy }));
  if (h2 < 0) return null;
  const h = Math.sqrt(h2);
  const roots = [t0 - h, t0 + h].filter((t) => t > 0).map((t) => ({ x: L.o.x + L.d.x * t, y: L.o.y + L.d.y * t }));
  if (!roots.length) return null;
  return roots.reduce((p, q) => (dist(q, at) < dist(p, at) ? q : p));
}

/**
 * One side of a sharp corner leading to it (Side): a point on it, its
 * direction toward the corner, how many of its samples nearest the corner
 * round it off, and how long a stretch of it it was read along. `idx` are
 * the side's samples from the corner outward; `at` is the corner's own
 * sample. A side drawn as a line is that line, and one drawn as an arc its
 * circle. One drawn as curves is read off the longest stretch of its samples
 * (TIP_MIN_EVIDENCE to TIP_EVIDENCE) that lies within tolerance of one line,
 * starting TIP_SKIP from the corner, or a further TIP_SKIP at a time, up to
 * TIP_MAX_SKIP, where that finds a longer one: the samples before it round
 * the corner off.
 */
function sideTowards(cw: ChainWork, piece: Piece, idx: number[], at: Point): Side | null {
  const extent = (pts: Point[]) => (pts.length ? dist(pts[0]!, pts[pts.length - 1]!) : 0);
  if (piece.line) {
    const L = piece.line;
    const o = { x: L.cx, y: L.cy };
    const d = { x: L.dx, y: L.dy };
    const ts = idx.map((q) => lineAlong(L, cw.samples[q]!));
    return { o, d: dot(d, sub(at, o)) >= 0 ? d : scale(d, -1), skip: 0, length: ts.length ? Math.max(...ts) - Math.min(...ts) : 0 };
  }
  if (piece.circle) {
    if (idx.length < 2) return null;
    const C = piece.circle;
    const o = circleProject(C, cw.samples[idx[0]!]!);
    const r = sub(o, { x: C.cx, y: C.cy });
    const t = unit({ x: -r.y, y: r.x });
    const toward = sub(cw.samples[idx[0]!]!, cw.samples[idx[Math.min(idx.length - 1, 4)]!]!);
    return { o, d: dot(t, toward) >= 0 ? t : scale(t, -1), circle: C, skip: 0, length: extent(idx.map((q) => cw.samples[q]!)) };
  }
  let best: { L: Line; m: number; S: number } | null = null;
  for (let S = FIT.TIP_SKIP; S <= FIT.TIP_MAX_SKIP && idx.length >= S + FIT.TIP_MIN_EVIDENCE; S += FIT.TIP_SKIP) {
    for (let m = FIT.TIP_MIN_EVIDENCE; ; m *= 2) {
      const mm = Math.min(m, FIT.TIP_EVIDENCE, idx.length - S);
      if (best && mm <= best.m) {
        if (mm < m || mm === FIT.TIP_EVIDENCE) break;
        continue;
      }
      const span = idx.slice(S, S + mm);
      const L = fitLine(span.map((q) => cw.samples[q]!));
      if (!span.every((q) => Math.abs(lineOffset(L, cw.samples[q]!)) <= cw.tol[q]!)) break;
      best = { L, m: mm, S };
      if (mm < m || mm === FIT.TIP_EVIDENCE) break;
    }
  }
  if (!best) return null;
  const near = cw.samples[idx[best.S]!]!;
  const far = cw.samples[idx[best.S + best.m - 1]!]!;
  const o = lineProject(best.L, near);
  const d = { x: best.L.dx, y: best.L.dy };
  return { o, d: dot(d, sub(near, far)) >= 0 ? d : scale(d, -1), skip: best.S, length: dist(o, lineProject(best.L, far)) };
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
    // Where the first line meets the next that crosses it: a line nearly in
    // line with the first, such as one straight edge seen as two runs from the
    // shapes either side of the junction, says nothing about where along it
    // the junction lies.
    const k = lines.findIndex((l, i) => i > 0 && intersectLines(lines[0]!, l) !== null);
    const x = k > 0 ? intersectLines(lines[0]!, lines[k]!) : null;
    // The pixels round a sharp corner off, so the sharper it is, the further
    // its tip lies from them: the angle inside the corner is between the
    // lines' bodies (each line's centre lies among the points it was fitted to).
    if (x) {
      const inside = angleBetween(sub({ x: lines[0]!.cx, y: lines[0]!.cy }, x), sub({ x: lines[k]!.cx, y: lines[k]!.cy }, x));
      const reach = Math.min(4 * FIT.CORNER_MOVE, FIT.CORNER_MOVE / Math.max(Math.sin(inside / 2), 1e-9));
      if (dist(x, at) <= reach) return x;
    }
    // Lines all nearly in line: on the first (a run, where one is).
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
