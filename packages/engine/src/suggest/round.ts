// Circles (upliftsecurity/logo-rewind#7): arcs and circles of nearly one
// radius made one, circles of nearly one centre given one, curves a circle
// fits closely made arcs of it, and edges a little out of round made one
// exact circle (upliftsecurity/logo-rewind#84).
import type { Constraint, Point } from '../model/types.ts';
import { ellipseNearest, fitCircle, fitConcentric, fitEllipse, type Circle, type Ellipse } from '../fit/curves.ts';
import { pieceSamples } from '../fit/solve.ts';
import { drawsNothing } from '../fit/work.ts';
import { CIRCLE } from '../measure/outline.ts';
import { REAL_GEOMETRY } from '../measure/real-geometry.ts';
import type { FoundBand, WidthGroup } from './sizes.ts';
import { FIND, cap, count, placeKey, px, shapeWords, shapesOf, toLogo, uniq, type FitView, type Found, type FoundPiece } from './view.ts';

export const ROUND = {
  /** Arcs and circles whose radii differ by at most this share of the larger are suggested as one radius. */
  RADIUS: 0.025,
  /** Logo px: circles whose centres lie this close are suggested as one centre. */
  CENTRE: 3,
  /** Logo px: a hole's circle this close to sharing its ring's centre makes them a ring (radii paired so). */
  RING: 3,
  /** Logo px: a curve at least this long... */
  MIN_CURVE: 100,
  /** ...turning at least this many degrees about the circle that best fits it... */
  MIN_TURN: 60,
  /** ...whose samples lie this close to that circle, on average (root mean square), as a share of its radius, is suggested as an arc. */
  CURVE_RMS: 0.007,
  /** Curves of one shape whose circles' radii differ by at most this share, and centres lie within this share of the radius, are one circle... */
  SAME_CIRCLE: 0.1,
  /** ...where one circle fits them all this closely (root mean square, a share of its radius). */
  JOINT_RMS: 0.02,
  /** Logo px: pieces of one boundary whose samples (their ends aside) lie this close to one ellipse on average (root mean square), each... */
  ELLIPSE: 4.5,
  /** ...all of them this close... */
  ELLIPSE_ALL: 2.5,
  /** ...this share of their samples within ELLIPSE_NEAR of it... */
  ELLIPSE_WITHIN: 0.8,
  ELLIPSE_NEAR: 2.5,
  /** ...and every sample within this, are suggested as arcs of it (the orbit leaves its ellipse by 11 px near its ends)... */
  ELLIPSE_MAX: 12,
  /** ...where they go at least this far round it (degrees)... */
  ELLIPSE_ROUND: 180,
  /** ...and it is at least this much longer than wide: rounder, it is a circle's (a whole edge so is offered as one: edgeCircles). */
  ELLIPSE_LONG: 1.15,
  /** Runs of bands along one boundary at most whose sides are each tried as an ellipse. */
  ELLIPSE_RUNS: 6,
  /** Logo px: a circle centred this close to an ellipse's centre is suggested centred on it with it. */
  ELLIPSE_CENTRE: 8,
};

/** One circle of the fit: the arcs and circles drawn on it. */
interface FoundCircle {
  circle: Circle;
  pieces: FoundPiece[];
}

/**
 * Curves of a shape made arcs of one circle (curveArcs): the pieces, the
 * circle they lie nearest, and what making them arcs holds (`constraints`,
 * where they are a band's side the other side's curves made a circle of the
 * same centre too, the band one width), the shapes that changes and how far
 * off they are.
 */
export interface BrokenCircle {
  pieces: FoundPiece[];
  C: Circle;
  constraints: Constraint[];
  shapes: number[];
  off: number;
  /** Whether they are a band's side, held with the other. */
  banded: boolean;
}

/** The fit's arcs and circles, by the circle they lie on, in logo coordinates. */
function circlesOf(view: FitView): FoundCircle[] {
  const scale = Math.sqrt(Math.abs(view.m[0] * view.m[3] - view.m[1] * view.m[2]));
  const by = new Map<string, FoundCircle>();
  for (const p of view.pieces) {
    const C = p.piece.circle;
    if (!C || p.piece.line || (p.piece.kind !== 'arc' && p.piece.kind !== 'feature')) continue;
    const k = `${C.cx},${C.cy},${C.r}`;
    const c = toLogo(view.m, { x: C.cx, y: C.cy });
    const had = by.get(k);
    if (had) had.pieces.push(p);
    else by.set(k, { circle: { cx: c.x, cy: c.y, r: C.r * scale }, pieces: [p] });
  }
  return [...by.values()];
}

/** Groups of items joined the nearest first, each join only where `fits` holds of the whole group. */
function joinNearest<T>(items: T[], apart: (a: T, b: T) => number, fits: (g: T[]) => boolean): T[][] {
  let groups = items.map((x) => [x]);
  for (;;) {
    let best: { i: number; j: number; d: number } | null = null;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const g = [...groups[i]!, ...groups[j]!];
        if (!fits(g)) continue;
        const d = Math.max(...groups[i]!.flatMap((a) => groups[j]!.map((b) => apart(a, b))));
        if (!best || d < best.d) best = { i, j, d };
      }
    }
    if (!best) return groups;
    const joined = [...groups[best.i]!, ...groups[best.j]!];
    groups = [...groups.filter((_, k) => k !== best!.i && k !== best!.j), joined];
  }
}

const centreApart = (a: Circle, b: Circle) => Math.hypot(a.cx - b.cx, a.cy - b.cy);
const keyOf = (prefix: string, ps: FoundPiece[]) => `${prefix}-${ps.map((p) => placeKey(p.ref.at)).join('-')}`;

/** Arcs and circles of nearly one radius made one; circles of nearly one centre given one; edges a little out of round made one circle; curves nearly arcs made arcs. */
export function findRound(view: FitView, corners: ReadonlySet<FoundPiece>, bands: readonly FoundBand[], widths: (held: ReadonlySet<FoundBand>) => WidthGroup[], sides: readonly FoundBand[] = bands): { found: Found[]; held: Set<FoundBand>; circles: BrokenCircle[] } {
  const circles = circlesOf(view);
  // An edge made one circle is one suggestion: no other curve or ellipse suggestion names its pieces.
  const edges = edgeCircles(view, corners, bands);
  const rest: FitView = { ...view, pieces: view.pieces.filter((p) => !edges.taken.has(p)) };
  const arcs = curveArcs(rest, corners, bands);
  const ovals = ellipses(rest, corners, bands, circles, arcs.circles, widths(new Set([...edges.held, ...arcs.held])), sides);
  return { found: [...radii(circles), ...centres(circles), ...edges.found, ...arcs.found, ...ovals.found], held: new Set([...edges.held, ...arcs.held, ...ovals.held]), circles: arcs.circles };
}

/** A whole edge of the fit: one closed loop of an outline (a shape's outer edge or a hole's), the pieces drawing it, and the shapes whose outline it is (two where it parts two shapes all round). */
interface Edge {
  pieces: FoundPiece[];
  owners: number[];
}

/** Every closed loop of the shapes' outlines, each once, whose every piece suggestions may name (pieces with no samples of their own, and pieces that draw nothing, aside). */
function edgesOf(view: FitView): Edge[] {
  const named = new Map(view.pieces.map((p) => [`${p.c}:${p.i}`, p]));
  const byChains = new Map<string, { pieces: (FoundPiece | undefined)[]; owners: number[] }>();
  for (const [label, loops] of view.g.outlines) {
    for (const loop of loops) {
      const chains = uniq(loop.map((u) => u.chain));
      const had = byChains.get(chains.join(','));
      if (had) had.owners.push(label);
      else byChains.set(chains.join(','), { pieces: chains.flatMap((c) => view.work[c]!.pieces.flatMap((_, i) => (pieceSamples(view.work[c]!, i).length && !drawsNothing(view.work[c]!, i) ? [named.get(`${c}:${i}`)] : []))), owners: [label] });
    }
  }
  return [...byChains.values()].filter((e): e is Edge => e.pieces.length > 0 && e.pieces.every((p) => !!p));
}

/** Whether the fit draws an edge as one circle already: every piece an arc of it. */
function oneCircle(e: Edge): boolean {
  const on = new Set(e.pieces.map((p) => (p.piece.circle && !p.piece.line && (p.piece.kind === 'arc' || p.piece.kind === 'feature') ? `${p.piece.circle.cx},${p.piece.circle.cy},${p.piece.circle.r}` : null)));
  return on.size === 1 && !on.has(null);
}

/**
 * An edge a little out of round (`tol`: #1's CIRCLE.TOLERANCE in logo px;
 * `frame`: measuring-frame px per logo px): every point within `tol` of the
 * circle that best fits it and half a pixel more (the map's outline steps
 * from pixel to pixel, lying up to REAL_GEOMETRY.OUTLINE_STEP off the edge it
 * follows, so an edge within #1's tolerance can lie that much further off on
 * the map), or within `tol` of the ellipse that best fits it, that ellipse
 * less than ELLIPSE_LONG longer than wide; either at least CIRCLE.MIN_RADIUS
 * across its narrower half. That circle and how far off it the edge lies;
 * null for any other edge. An edge the fit draws as one circle already is
 * never asked about.
 */
function ovalEdge(e: Edge, tol: number, frame: number): { C: Circle; pts: Point[]; off: number } | null {
  const pts = e.pieces.flatMap((p) => p.pts);
  const C = fitCircle(pts);
  const off = pts.reduce((m, p) => Math.max(m, Math.abs(Math.hypot(p.x - C.cx, p.y - C.cy) - C.r)), 0);
  if (off <= tol + REAL_GEOMETRY.OUTLINE_STEP / frame) return C.r * frame >= CIRCLE.MIN_RADIUS ? { C, pts, off } : null;
  const E = fitEllipse(pts);
  if (!E || Math.min(E.rx, E.ry) * frame < CIRCLE.MIN_RADIUS || Math.max(E.rx, E.ry) >= ROUND.ELLIPSE_LONG * Math.min(E.rx, E.ry)) return null;
  return pts.every((p) => offEllipse(E, p) <= tol) ? { C, pts, off } : null;
}

/**
 * Edges a little out of round made one exact circle: a whole closed loop of
 * an outline that the fit draws by pieces other than one circle, a little out
 * of round (ovalEdge): within #1's tolerance of a circle, half a pixel more
 * for the map's pixel step, or of an ellipse rounder than ellipses() makes
 * one, so a circle's. Made-up
 * designed near-round edges of radius 100 to 300 px (rounded squares,
 * superellipses, discs with a flat or a notch) lie further off any ellipse
 * than that and aren't offered; a small one just past #1's line can be (a
 * disc of radius 35 px with a flat 8% of it deep).
 * Nor is an edge with a rounded corner
 * (`corners`) or one of #1's straight runs on it. Where such an edge is a
 * side of a band across its shape (`bands`) whose other side is one other
 * such edge, or one edge the fit draws as one circle already, the two are one
 * suggestion, made circles of one centre so the band keeps one width all
 * round (a ring); where the other side is anything else, neither is offered,
 * as that would leave the band uneven. Returns the suggestions, the bands
 * they hold, and the pieces they name.
 */
function edgeCircles(view: FitView, corners: ReadonlySet<FoundPiece>, bands: readonly FoundBand[]): { found: Found[]; held: Set<FoundBand>; taken: Set<FoundPiece> } {
  const found: Found[] = [];
  const held = new Set<FoundBand>();
  const taken = new Set<FoundPiece>();
  const frame = view.frame;
  if (frame === null) return { found, held, taken };
  const edges = edgesOf(view).filter((e) => !e.pieces.some((p) => corners.has(p) || (p.piece.kind === 'feature' && p.piece.line)));
  // The edges offered, then those drawn as one circle, which are only ever a ring's other edge.
  const ovals = edges
    .filter((e) => !oneCircle(e))
    .flatMap((e) => {
      const o = ovalEdge(e, CIRCLE.TOLERANCE / frame, frame);
      return o ? [{ ...e, ...o }] : [];
    });
  const offered = ovals.length;
  for (const e of edges.filter(oneCircle)) {
    const pts = e.pieces.flatMap((p) => p.pts);
    const C = fitCircle(pts);
    ovals.push({ ...e, C, pts, off: pts.reduce((m, p) => Math.max(m, Math.abs(Math.hypot(p.x - C.cx, p.y - C.cy) - C.r)), 0) });
  }
  const edgeOf = new Map(ovals.flatMap((e, n) => e.pieces.map((p) => [p, n] as const)));
  const across = bands.filter((b) => b.across !== 0);
  // Each edge's bands across its shape, and the edges on their other sides (−1 for a side no such edge has); a band
  // across the edge itself (a disc's diameter) is its own.
  const bandsOf = (n: number) => across.filter((b) => edgeOf.get(b.a) === n || edgeOf.get(b.b) === n);
  const othersOf = (n: number) => new Set(bandsOf(n).map((b) => edgeOf.get(edgeOf.get(b.a) === n ? b.b : b.a) ?? -1).filter((m) => m !== n));
  const done = new Set<number>();
  ovals.forEach((e, n) => {
    if (n >= offered || done.has(n)) return;
    done.add(n);
    const others = [...othersOf(n)];
    const m = others.length === 1 && others[0]! >= 0 && !done.has(others[0]!) && [...othersOf(others[0]!)].every((k) => k === n) ? others[0]! : null;
    // A band's side whose other side is no such edge: made a circle, it would leave the band uneven.
    if (others.length && m === null) return;
    const f = m === null ? null : ovals[m]!;
    if (m !== null) done.add(m);
    for (const b of [...bandsOf(n), ...(m === null ? [] : bandsOf(m))]) held.add(b);
    for (const p of [...e.pieces, ...(f?.pieces ?? [])]) taken.add(p);
    const shapes = uniq([...e.pieces, ...(f?.pieces ?? [])].flatMap(shapesOf));
    if (!f) {
      const whose = e.owners.length === 1 ? `shape ${e.owners[0]}'s edge` : `the edge between ${shapeWords(uniq(e.owners))}`;
      found.push({
        key: keyOf('edge', [e.pieces[0]!]),
        kind: 'round',
        constraints: [{ kind: 'circle', pieces: e.pieces.map((p) => p.ref) }],
        shapes,
        off: e.off,
        circles: [e.C],
        description: `${cap(e.owners.length === 1 ? `the edge of shape ${e.owners[0]}` : whose)} lies within ${px(e.off)} of a circle: make it one exact circle?`,
        label: `Made ${whose} one circle`,
      });
      return;
    }
    // The outer edge first; how far both lie off two circles of one centre.
    const [outer, inner] = e.C.r >= f.C.r ? [e, f] : [f, e];
    const ring = fitConcentric([outer.pts, inner.pts]);
    const off = Math.max(...[outer, inner].map((x, j) => x.pts.reduce((d, p) => Math.max(d, Math.abs(Math.hypot(p.x - ring.cx, p.y - ring.cy) - ring.radii[j]!)), 0)));
    const shape = bandsOf(n)[0]!.across;
    found.push({
      key: keyOf('ring', [outer.pieces[0]!, inner.pieces[0]!]),
      kind: 'round',
      constraints: [
        { kind: 'circle', pieces: outer.pieces.map((p) => p.ref) },
        { kind: 'circle', pieces: inner.pieces.map((p) => p.ref) },
        { kind: 'centre', pieces: [outer.pieces[0]!.ref, inner.pieces[0]!.ref] },
      ],
      shapes,
      off,
      circles: ring.radii.map((r) => ({ cx: ring.cx, cy: ring.cy, r })),
      description: `Both edges of shape ${shape}'s ring lie within ${px(off)} of two circles of one centre: make them exact circles, the ring keeping its width?`,
      label: `Made shape ${shape}'s ring two circles of one centre`,
    });
  });
  return { found, held, taken };
}

/**
 * Arcs and circles whose radii differ by at most RADIUS made one radius:
 * each group of them, where they differ at all. Two groups whose circles
 * pair off as rings (each of one sharing its centre with one of the other)
 * are one suggestion: the rings made one size.
 */
function radii(circles: FoundCircle[]): Found[] {
  const spread = (g: FoundCircle[]) => {
    const rs = g.map((c) => c.circle.r);
    return (Math.max(...rs) - Math.min(...rs)) / Math.max(...rs);
  };
  const groups = joinNearest(circles, (a, b) => Math.abs(a.circle.r - b.circle.r), (g) => spread(g) <= ROUND.RADIUS).filter((g) => g.length > 1 && Math.max(...g.map((c) => c.circle.r)) - Math.min(...g.map((c) => c.circle.r)) > FIND.HOLDS);
  // Groups that pair off as rings.
  const ringed = new Set<number>();
  const sets: FoundCircle[][][] = [];
  groups.forEach((a, i) => {
    if (ringed.has(i)) return;
    const j = groups.findIndex((b, j) => j !== i && !ringed.has(j) && b.length === a.length && a.every((x) => b.some((y) => centreApart(x.circle, y.circle) <= ROUND.RING)));
    if (j >= 0) ringed.add(j);
    ringed.add(i);
    sets.push(j >= 0 ? [a, groups[j]!] : [a]);
  });
  return sets.map((set) => {
    const all = set.flat();
    const shapes = uniq(all.flatMap((c) => c.pieces.flatMap(shapesOf)));
    const pct = Math.round(Math.max(...set.map(spread)) * 100);
    const off = Math.max(...set.map((g) => Math.max(...g.map((c) => c.circle.r)) - Math.min(...g.map((c) => c.circle.r))));
    const differ = pct >= 1 ? `differ by ${pct}%` : `differ by ${px(off)}`;
    const ring = set.length > 1;
    const n = set[0]!.length;
    return {
      key: keyOf('radius', all.map((c) => c.pieces[0]!)),
      kind: 'sizes',
      constraints: set.map((g) => ({ kind: 'radius', pieces: g.map((c) => c.pieces[0]!.ref) })),
      shapes,
      off,
      description: ring ? `${cap(count(n, 'ring'))} of ${shapeWords(shapes)} differ in size by ${px(off)}: make them one size?` : `${cap(count(n, 'arc'))} of ${shapeWords(shapes)} ${differ} in radius: make them one radius?`,
      label: ring ? `Made ${count(n, 'ring')} one size` : `Gave ${count(n, 'arc')} one radius`,
    };
  });
}

/** Circles whose centres lie within CENTRE of each other given one centre: each group, where they don't share it already. */
function centres(circles: FoundCircle[]): Found[] {
  const groups = joinNearest(circles, (a, b) => centreApart(a.circle, b.circle), (g) => g.every((a) => g.every((b) => centreApart(a.circle, b.circle) <= ROUND.CENTRE)));
  const out: Found[] = [];
  for (const g of groups) {
    if (g.length < 2) continue;
    const off = Math.max(...g.flatMap((a) => g.map((b) => centreApart(a.circle, b.circle))));
    if (off <= FIND.HOLDS) continue;
    const shapes = uniq(g.flatMap((c) => c.pieces.flatMap(shapesOf)));
    out.push({
      key: keyOf('centre', g.map((c) => c.pieces[0]!)),
      kind: 'round',
      constraints: [{ kind: 'centre', pieces: g.map((c) => c.pieces[0]!.ref) }],
      shapes,
      off,
      description: `${cap(count(g.length, 'circle'))} of ${shapeWords(shapes)} have centres ${px(off)} apart: give them one centre?`,
      label: `Gave ${count(g.length, 'circle')} one centre`,
    });
  }
  return out;
}

/** How closely a circle fits points: root mean square of their distances off it. */
const rmsOff = (C: Circle, pts: Point[]) => Math.sqrt(pts.reduce((s, p) => s + (Math.hypot(p.x - C.cx, p.y - C.cy) - C.r) ** 2, 0) / pts.length);

/** Degrees a run of points turns about a centre, from its first to its last by way of its middle. */
function turnAbout(C: Circle, pts: Point[]): number {
  const a = (p: Point) => Math.atan2(p.y - C.cy, p.x - C.cx);
  const d = (x: number) => ((x + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
  const [p0, p1, p2] = [pts[0]!, pts[pts.length >> 1]!, pts[pts.length - 1]!];
  return (Math.abs(d(a(p1) - a(p0)) + d(a(p2) - a(p1))) * 180) / Math.PI;
}

/**
 * Curves a circle fits closely made arcs: curves at least MIN_CURVE long,
 * turning MIN_TURN about the circle that best fits them, within CURVE_RMS of
 * it. Curves of one shape that lie on nearly one circle (as the orbit's
 * circle, broken where the orbit passes: within SAME_CIRCLE of one another,
 * and JOINT_RMS of the circle through them all) are made arcs of one; where
 * each is a side of a band (`bands`), the curves on the other side, one such
 * group too, are made arcs of a circle of the same centre, the band one
 * width all round; where the other side is no one circle, neither is
 * offered. The other curves of a shape made arcs, but a band's sides, are one
 * suggestion. Rounded corners (`corners`) are made arcs as corners are.
 * Returns the suggestions, the bands they hold, and the broken circles with
 * all making them arcs holds (centring and ellipses hold them so too).
 */
function curveArcs(view: FitView, corners: ReadonlySet<FoundPiece>, bands: readonly FoundBand[]): { found: Found[]; held: Set<FoundBand>; circles: BrokenCircle[] } {
  const curves = view.pieces
    .filter((p) => p.piece.kind === 'curve' && p.length >= ROUND.MIN_CURVE && !corners.has(p))
    .map((p) => ({ p, C: fitCircle(p.pts) }))
    .filter(({ p, C }) => turnAbout(C, p.pts) >= ROUND.MIN_TURN && rmsOff(C, p.pts) <= ROUND.CURVE_RMS * C.r);
  const groups = joinNearest(
    curves,
    (a, b) => centreApart(a.C, b.C),
    (g) => {
      if (g.length === 1) return true;
      if (new Set(g.map((x) => x.p.labels.join(':'))).size > 1) return false;
      const r = Math.max(...g.map((x) => x.C.r));
      if (g.some((a) => g.some((b) => Math.abs(a.C.r - b.C.r) > ROUND.SAME_CIRCLE * r || centreApart(a.C, b.C) > ROUND.SAME_CIRCLE * r))) return false;
      const pts = g.flatMap((x) => x.p.pts);
      const C = fitCircle(pts);
      return rmsOff(C, pts) <= ROUND.JOINT_RMS * C.r;
    },
  );
  const jointRms = (g: typeof curves) => {
    const pts = g.flatMap((x) => x.p.pts);
    return rmsOff(fitCircle(pts), pts) / fitCircle(pts).r;
  };
  const found: Found[] = [];
  const held = new Set<FoundBand>();
  const circles: BrokenCircle[] = [];
  const used = new Set<(typeof groups)[number]>();
  // Broken circles first, the better fitting side of a band before the other.
  const multi = groups.filter((g) => g.length > 1).sort((a, b) => jointRms(a) - jointRms(b));
  // How far off one circle a group's curves lie, their ends (where a side turns into the end of its band) aside.
  const offOf = (g: typeof curves) => {
    const pts = g.flatMap((x) => core(x.p));
    const C = fitCircle(pts);
    return Math.max(...pts.map((p) => Math.abs(Math.hypot(p.x - C.cx, p.y - C.cy) - C.r)));
  };
  for (const g of multi) {
    if (used.has(g)) continue;
    used.add(g);
    // Each piece's band: where every one is a band's side, the other sides are made a circle too, the band one width.
    const sides = g.map((x) => bands.find((b) => b.across !== 0 && (b.a === x.p || b.b === x.p)));
    const banded = sides.every((b) => !!b) ? (sides as FoundBand[]) : [];
    const others = new Set(banded.map((b, i) => (b.a === g[i]!.p ? b.b : b.a)));
    const other = banded.length ? multi.find((h) => h !== g && !used.has(h) && h.length === others.size && h.every((x) => others.has(x.p))) : undefined;
    // A band's side whose other side is no one circle: made an arc, it would leave the band uneven.
    if (banded.length && !other) continue;
    if (other) used.add(other);
    for (const b of banded) held.add(b);
    const C = fitCircle(g.flatMap((x) => x.p.pts));
    const both = other ? [...g, ...other] : g;
    const constraints: Constraint[] = [
      { kind: 'circle', pieces: g.map((x) => x.p.ref) },
      ...(other ? [{ kind: 'circle' as const, pieces: other.map((x) => x.p.ref) }, { kind: 'width' as const, pieces: banded.flatMap((b, i) => (b.a === g[i]!.p ? [b.a.ref, b.b.ref] : [b.b.ref, b.a.ref])) }] : []),
    ];
    const off = Math.max(offOf(g), other ? offOf(other) : 0);
    const shapes = uniq(both.flatMap((x) => shapesOf(x.p)));
    circles.push({ pieces: g.map((x) => x.p), C, constraints, shapes, off, banded: !!other });
    const n = both.length;
    found.push({
      key: keyOf('circle', g.map((x) => x.p)),
      kind: 'round',
      constraints,
      shapes,
      off,
      description: other
        ? `${cap(count(n, 'curve'))} of ${shapeWords(shapes)}, either side of its band, lie within ${px(off)} of two circles of one centre: make them arcs of them, the band keeping its width?`
        : `${cap(count(n, 'curve'))} of ${shapeWords(shapes)} lie within ${px(off)} of one circle: make them arcs of it?`,
      label: other ? `Made ${count(n, 'curve')} arcs of two circles of one centre` : `Made ${count(n, 'curve')} arcs of one circle`,
    });
  }
  // Each shape's other curves nearly arcs, one suggestion; not a band's side, which its band holds to the other side.
  const sides = new Set(bands.filter((b) => b.across !== 0).flatMap((b) => [b.a, b.b]));
  const byShape = new Map<string, (typeof curves)[number][]>();
  for (const g of groups) if (g.length === 1 && !used.has(g) && !sides.has(g[0]!.p)) byShape.set(g[0]!.p.labels.join(':'), [...(byShape.get(g[0]!.p.labels.join(':')) ?? []), g[0]!]);
  for (const g of byShape.values()) {
    const shapes = uniq(g.flatMap((x) => shapesOf(x.p)));
    const off = Math.max(...g.flatMap((x) => x.p.pts.map((p) => Math.abs(Math.hypot(p.x - x.C.cx, p.y - x.C.cy) - x.C.r))));
    const n = g.length;
    found.push({
      key: keyOf('arcs', g.map((x) => x.p)),
      kind: 'round',
      constraints: g.map((x) => ({ kind: 'circle' as const, pieces: [x.p.ref] })),
      shapes,
      off,
      description: n === 1 ? `A curve of ${shapeWords(shapes)} lies within ${px(off)} of a circle: make it an arc?` : `${cap(count(n, 'curve'))} of ${shapeWords(shapes)} each lie within ${px(off)} of a circle: make them arcs?`,
      label: n === 1 ? 'Made a curve an arc' : `Made ${count(n, 'curve')} arcs`,
    });
  }
  return { found, held, circles };
}

/** How far a point lies from an ellipse. */
const offEllipse = (E: Ellipse, p: Point) => {
  const q = ellipseNearest(E, p);
  return Math.hypot(q.x - p.x, q.y - p.y);
};

/** A piece's samples, its ends (the tenth at each) aside: where it turns into what it meets. */
const core = (p: FoundPiece) => p.pts.slice(Math.floor(p.pts.length / 10), p.pts.length - Math.floor(p.pts.length / 10));

/** Whether a piece lies on an ellipse: within ELLIPSE of it on average, ELLIPSE_MAX at most (ELLIPSE_ALL for all of them is checked after). */
function onEllipse(E: Ellipse, p: FoundPiece): boolean {
  const ds = core(p).map((q) => offEllipse(E, q));
  return Math.max(...ds) <= ROUND.ELLIPSE_MAX && Math.sqrt(ds.reduce((s, d) => s + d * d, 0) / ds.length) <= ROUND.ELLIPSE;
}

/**
 * Pieces of one boundary that lie on nearly one ellipse (onEllipse each,
 * all within ELLIPSE_ALL on average with ELLIPSE_WITHIN of their samples
 * within ELLIPSE_NEAR, their ends aside; going ELLIPSE_ROUND round it,
 * ELLIPSE_LONG longer than wide; one side of a band, never both) made arcs of it:
 * the orbit's inner edge. Tried on a boundary's curves and lines: where they
 * are bands' sides, on each choice of side for each run of bands, with the
 * pieces no band has that lie on the ellipse too. Every band (`sides`, a
 * missing gap's edges among them) one of them is a side of keeps its width,
 * its other side following the ellipse all along (widths.ts): as the group of
 * bands made one width (`groups`) that holds all of them any group holds
 * does it, where one does, the rest each at its own width; else all of them
 * at one. Circles of the shape that sit on the band (rings, their centres
 * within their radius of its middle, a hole drawn as a whole circle in
 * another) are moved onto it; and a broken circle (`arcs`) centred near the
 * ellipse's centre is centred on it, made circles as making it arcs does.
 */
function ellipses(view: FitView, corners: ReadonlySet<FoundPiece>, bands: readonly FoundBand[], circles: FoundCircle[], arcs: BrokenCircle[], groups: WidthGroup[], sides: readonly FoundBand[]): { found: Found[]; held: Set<FoundBand> } {
  const found: Found[] = [];
  const held = new Set<FoundBand>();
  // Whether a band's side lies outside its other side about a centre; null for a piece no band has.
  const across = bands.filter((b) => b.across !== 0);
  const reach = (c: Ellipse, p: FoundPiece) => p.pts.reduce((t, q) => t + Math.hypot(q.x - c.cx, q.y - c.cy), 0) / p.pts.length;
  const outerOf = (c: Ellipse, p: FoundPiece): boolean | null => {
    const b = across.find((x) => x.a === p || x.b === p);
    return b ? reach(c, p) > reach(c, b.a === p ? b.b : b.a) : null;
  };
  const offAll = (E: Ellipse, p: FoundPiece) => Math.sqrt(core(p).reduce((t, q) => t + offEllipse(E, q) ** 2, 0) / core(p).length);
  const byBoundary = new Map<string, FoundPiece[]>();
  for (const p of view.pieces) {
    if (corners.has(p) || p.length < 60 || (p.piece.circle && !p.piece.line) || p.piece.kind === 'arc') continue;
    byBoundary.set(p.labels.join(':'), [...(byBoundary.get(p.labels.join(':')) ?? []), p]);
  }
  for (const all of byBoundary.values()) {
    const left = [...all].sort((a, b) => b.length - a.length);
    // An ellipse at a time, the next from what the last leaves.
    const sets: { E: Ellipse; on: FoundPiece[] }[] = [];
    // The pieces an ellipse fitted to them all holds closely enough, going far enough round it; null where not.
    const accept = (on: FoundPiece[]): { E: Ellipse; on: FoundPiece[] } | null => {
      const E = on.length >= 3 ? fitEllipse(on.flatMap(core)) : null;
      if (!E || Math.max(E.rx, E.ry) < ROUND.ELLIPSE_LONG * Math.min(E.rx, E.ry) || !on.every((p) => onEllipse(E, p))) return null;
      const ds = on.flatMap(core).map((q) => offEllipse(E, q));
      if (Math.sqrt(ds.reduce((t, d) => t + d * d, 0) / ds.length) > ROUND.ELLIPSE_ALL || ds.filter((d) => d <= ROUND.ELLIPSE_NEAR).length < ROUND.ELLIPSE_WITHIN * ds.length) return null;
      // How far round it they go, in 10° steps.
      const steps = new Set(
        on.flatMap(core).map((q) => {
          const u = (q.x - E.cx) * Math.cos(E.angle) + (q.y - E.cy) * Math.sin(E.angle);
          const v = -(q.x - E.cx) * Math.sin(E.angle) + (q.y - E.cy) * Math.cos(E.angle);
          return Math.floor(((Math.atan2(v / E.ry, u / E.rx) * 180) / Math.PI + 360) / 10) % 36;
        }),
      );
      return steps.size * 10 >= ROUND.ELLIPSE_ROUND ? { E, on } : null;
    };
    // The bands among these pieces in runs, each run's pieces on one side or the other (two colours).
    const colour = new Map<FoundPiece, { run: number; side: number }>();
    const inBands = across.filter((b) => left.includes(b.a) && left.includes(b.b));
    let runs = 0;
    for (const b of inBands) {
      if (colour.has(b.a)) continue;
      colour.set(b.a, { run: runs, side: 0 });
      for (let grew = true; grew; ) {
        grew = false;
        for (const x of inBands) {
          const known = colour.get(x.a) ?? colour.get(x.b);
          if (!known || known.run !== runs || (colour.has(x.a) && colour.has(x.b))) continue;
          colour.set(colour.has(x.a) ? x.b : x.a, { run: runs, side: 1 - known.side });
          grew = true;
        }
      }
      runs++;
    }
    // Each choice of side for each run (a few runs at most), the pieces no band has that lie on its ellipse with them.
    if (runs <= ROUND.ELLIPSE_RUNS) {
      const free = left.filter((p) => !colour.has(p));
      for (let pick = 0; pick < 1 << runs; pick++) {
        const sided = left.filter((p) => colour.has(p) && colour.get(p)!.side === ((pick >> colour.get(p)!.run) & 1));
        const E = fitEllipse((sided.length >= 3 ? sided : left).flatMap(core));
        const ok = E ? accept([...sided, ...free.filter((p) => onEllipse(E, p))]) : null;
        if (ok && !sets.some((x) => x.on.length === ok.on.length && x.on.every((p) => ok.on.includes(p)))) sets.push(ok);
      }
    }
    // The best fitting first (root mean square); two ellipses that are a band's sides: that one, the other held to it.
    const fitOf = (x: { E: Ellipse; on: FoundPiece[] }) => Math.max(...x.on.flatMap(core).map((q) => offEllipse(x.E, q)));
    const rmsOf = (x: { E: Ellipse; on: FoundPiece[] }) => {
      const ds = x.on.flatMap(core).map((q) => offEllipse(x.E, q));
      return Math.sqrt(ds.reduce((t, d) => t + d * d, 0) / ds.length);
    };
    const taken = new Set<(typeof sets)[number]>();
    for (const set of [...sets].sort((a, b) => rmsOf(a) - rmsOf(b))) {
      if (taken.has(set)) continue;
      taken.add(set);
      // Sets that share a piece with it are other choices of the same edge.
      for (const other of sets) if (other.on.some((p) => set.on.includes(p))) taken.add(other);
      // Every band it makes a side of (`sides`, a missing gap's edges too) keeps its width, its other side following the
      // ellipse all along (widths.ts): as the group of bands made one width that holds those of them any group holds does it,
      // where one does, the two one width; the rest, or all where no group does, each keeping its own.
      const banded = sides.filter((b) => b.across !== 0 && set.on.includes(b.a) !== set.on.includes(b.b));
      const grouped = (b: FoundBand) => groups.some((gr) => gr.bands.includes(b));
      const group = groups.find((gr) => banded.some((b) => gr.bands.includes(b)) && banded.every((b) => gr.bands.includes(b) || !grouped(b)));
      for (const band of banded) {
        for (const other of sets) if (other !== set && (other.on.includes(band.a) || other.on.includes(band.b))) taken.add(other);
        if (!group && bands.includes(band)) held.add(band);
      }
      const own = banded.filter((b) => !group?.bands.includes(b));
      const pairs = own.map((b) => (set.on.includes(b.a) ? [b.a, b.b] : [b.b, b.a]));
      const band = banded.sort((x, y) => y.a.length + y.b.length - (x.a.length + x.b.length))[0];
      const side = band ? (set.on.includes(band.a) ? [band.a, band.b] : [band.b, band.a]) : null;
      const constraints: Constraint[] = [{ kind: 'ellipse', pieces: set.on.map((p) => p.ref) }];
      // With a group, each band besides it at its own width; else the band, all of it, at one.
      if (group) constraints.push(...group.found.constraints, ...pairs.map((pr): Constraint => ({ kind: 'width', pieces: pr.map((p) => p.ref) })));
      else if (pairs.length) constraints.push({ kind: 'width', pieces: pairs.flatMap((pr) => pr.map((p) => p.ref)) });
      const shape = shapesOf(set.on[0]!);
      // Rings of the shape on the band: concentric circles, centred within their radius of its middle.
      let rings = 0;
      if (side && band) {
        const ofShape = circles.filter((c) => c.pieces.some((p) => p.labels.includes(shape[0]!)));
        // A ring: a hole drawn as one whole circle, and the circle round it.
        for (const c of ofShape.filter((d) => d.pieces.length === 1 && view.g.chains[d.pieces[0]!.c]!.closed)) {
          const ring = ofShape.filter((d) => centreApart(c.circle, d.circle) <= ROUND.RING);
          if (ring.length < 2) continue;
          const r = Math.max(...ring.map((d) => d.circle.r));
          const centre = { x: c.circle.cx, y: c.circle.cy };
          if (Math.abs(offEllipse(set.E, centre) - band.width / 2) > r) continue;
          constraints.push({ kind: 'on', pieces: ring.map((d) => d.pieces[0]!.ref), onto: side.map((p) => p.ref) });
          rings++;
        }
      }
      // A broken circle centred near it, centred on it.
      const centred = arcs.find((a) => Math.hypot(a.C.cx - set.E.cx, a.C.cy - set.E.cy) <= ROUND.ELLIPSE_CENTRE);
      if (centred) constraints.push(...centred.constraints, { kind: 'centre', pieces: [set.on[0]!.ref, centred.pieces[0]!.ref] });
      const off = Math.max(fitOf(set), centred?.off ?? 0, group?.found.off ?? 0);
      const shapes = uniq([...set.on.flatMap(shapesOf), ...(centred?.shapes ?? []), ...(group?.found.shapes ?? [])]);
      // "5 stretches of shape 3 lie within 9.1 px of one ellipse, and 4 curves of shape 2 within 10 px of two circles near its
      // centre: make them arcs of these, the circles centred on the ellipse, shape 2's band keeping its width, 9 bands of shape 3
      // made one width, and 2 rings centred on shape 3's band?"
      const curves = centred ? centred.constraints.reduce((n, c) => n + (c.kind === 'circle' ? c.pieces.length : 0), 0) : 0;
      const circle = centred?.banded ? 'two circles' : 'a circle';
      const also = centred ? `, and ${count(curves, 'curve')} of ${shapeWords(centred.shapes)} within ${px(centred.off)} of ${circle} near its centre` : '';
      const circleBand = centred?.banded ? `${shapeWords(centred.shapes)}'s band keeping its width` : '';
      const others = pairs.length ? (pairs.length === 1 ? 'one more band keeping its width' : `${pairs.length} more bands each keeping its width`) : '';
      const ownBand = group ? `${count(group.bands.length, 'band')} of ${shapeWords(group.found.shapes)} made one width${others ? `, ${others}` : ''}` : pairs.length ? `${centred ? `${shapeWords(shape)}'s band` : 'the band'} keeping its width` : '';
      const extras = [centred ? `the ${centred.banded ? 'circles' : 'circle'} centred on the ellipse` : '', circleBand, ownBand, rings ? `${count(rings, 'ring')} centred on ${centred ? `${shapeWords(shape)}'s band` : 'the band'}` : ''].filter(Boolean);
      found.push({
        key: keyOf('ellipse', set.on),
        kind: 'round',
        constraints,
        shapes,
        off,
        description: `${cap(count(set.on.length, 'stretch', 'stretches'))} of ${shapeWords(shape)} lie within ${px(fitOf(set))} of one ellipse${also}: make them arcs of ${centred ? 'these' : 'it'}${extras.length ? `, ${extras.slice(0, -1).join(', ')}${extras.length > 1 ? ', and ' : ''}${extras[extras.length - 1]}` : ''}?`,
        label: `Made ${shapeWords(shape)} one ellipse`,
      });
    }
  }
  return { found, held };
}
