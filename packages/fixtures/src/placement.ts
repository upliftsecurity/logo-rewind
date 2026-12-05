// Widths, gaps, corners and placement on the test logos (#7, pull request
// 3): how closely a solved document holds each, measured on its own cut
// outlines (and, for a width along curves, on the stretches solving says it
// holds), as the hand-written suggestions (HAND_SUGGESTIONS) name them.
import { arcToCenter, pointOnCenterArc, shapeBounds, typedToPath, type CenterArc, type CentredConstraint, type Constraint, type LabelLayer, type MissingGapConstraint, type OnConstraint, type LogoDocument, type PieceRef, type Point, type Segment, type SolveAndStack } from '@logo-rewind/engine';

/** Logo px: a width along curves holds within this (#7); everything else within SOLVED_EXACT. */
export const SOLVED_WIDTH = 0.1;

/** A constraint that names its pieces and nothing else: a width's or a corner's. */
type PiecesOnly = { kind: string; pieces: PieceRef[] };

/** Logo px between the points an outline is followed by, to measure a width on it. */
const STEP = 0.1;

interface Placed {
  from: Point;
  seg: Segment;
}

/** Each contour of a shape's outline as its segments, with where each starts. */
function contoursOf(doc: LogoDocument, label: number): Placed[][] {
  const shape = doc.shapes.find((s) => s.labelId === label);
  if (!shape) return [];
  const g = typedToPath(shape.geometry);
  return g.contours.map((c) => {
    let from = c.start;
    return c.segments.map((seg) => {
      const out = { from, seg };
      from = seg.to;
      return out;
    });
  });
}

/** Points along a segment, `n` steps apart, from its start to its end. */
function along(s: Placed, n: number): Point[] {
  const pts: Point[] = [];
  const arc = s.seg.kind === 'arc' ? arcToCenter(s.from, s.seg) : null;
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    if (s.seg.kind === 'cubic') {
      const u = 1 - t;
      const { c1, c2, to } = s.seg;
      pts.push({ x: u * u * u * s.from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x, y: u * u * u * s.from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y });
    } else if (arc) pts.push(pointOnCenterArc(arc, arc.startAngle + arc.sweepAngle * t));
    else pts.push({ x: s.from.x + (s.seg.to.x - s.from.x) * t, y: s.from.y + (s.seg.to.y - s.from.y) * t });
  }
  return pts;
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const unit = (v: Point): Point => {
  const l = Math.hypot(v.x, v.y);
  return { x: v.x / l, y: v.y / l };
};

/** The nearest point of a polyline to p, whether it lies inside it rather than at an end, and the segment it lies on. */
function nearestOn(pts: readonly Point[], p: Point): { p: Point; d: number; inside: boolean; i: number } {
  let best = { p: pts[0]!, d: dist(pts[0]!, p), inside: false, i: 0 };
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2)) : 0;
    const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    const d = dist(q, p);
    if (d < best.d) best = { p: q, d, inside: (t > 0 || i > 0) && (t < 1 || i + 2 < pts.length), i };
  }
  return best;
}

/**
 * Where to look for pieces on a solved document, by the document: a ring an
 * 'on' constraint moved onto a band by about its width would be found by its
 * hole where its outer edge was (ringMoves).
 */
const moves = new WeakMap<LogoDocument, (r: PieceRef) => PieceRef>();

/** Pieces looked for on `doc` where `move` says they went. */
export function lookMoved(doc: LogoDocument, move: (r: PieceRef) => PieceRef): void {
  moves.set(doc, move);
}

/** A piece reference as a solved document has it (lookMoved), or as given. */
export const movedRef = (doc: LogoDocument, r: PieceRef): PieceRef => moves.get(doc)?.(r) ?? r;

/**
 * Where an accepted set's 'on' constraints moved rings: a reference to a
 * piece of the unsolved document that is a circle round a moved ring's
 * centre, shifted as far as that centre moved; others as they are.
 */
export function ringMoves(unsolved: LogoDocument, s: SolveAndStack, set: readonly { constraints: readonly Constraint[] }[]): (r: PieceRef) => PieceRef {
  const shifts = set.flatMap((a) =>
    a.constraints.flatMap((c) => {
      if (c.kind !== 'on') return [];
      const from = centreOf(nearestSegment(unsolved, c.pieces[0]!, 'arc').s);
      const to = centreOf(nearestSegment(s.cut, c.pieces[0]!, 'arc').s);
      return [{ at: { x: from.cx, y: from.cy }, by: { x: to.cx - from.cx, y: to.cy - from.cy } }];
    }),
  );
  const seen = new Map<string, PieceRef>();
  return (r) => {
    if (!shifts.length) return r;
    const key = `${r.labels.join(':')}@${r.at.x},${r.at.y}`;
    let out = seen.get(key);
    if (!out) {
      const { s: seg } = nearestSegment(unsolved, r);
      const c = seg.seg.kind === 'arc' ? centreOf(seg) : null;
      const shift = c && Math.abs(c.rx - c.ry) < 1e-6 ? shifts.find((x) => dist(x.at, { x: c.cx, y: c.cy }) < 0.5) : undefined;
      out = shift ? { ...r, at: { x: r.at.x + shift.by.x, y: r.at.y + shift.by.y } } : r;
      seen.set(key, out);
    }
    return out;
  };
}

/** The segment of a shape's outline either side of a piece nearest its point, with its contour and place in it. */
function nearestSegment(doc: LogoDocument, given: PieceRef, kind?: Segment['kind']): { s: Placed; contour: Placed[]; k: number } {
  const ref = movedRef(doc, given);
  let best: { s: Placed; contour: Placed[]; k: number; d: number } | null = null;
  for (const l of ref.labels.filter((l) => l !== 0)) {
    for (const contour of contoursOf(doc, l)) {
      contour.forEach((s, k) => {
        if (kind && s.seg.kind !== kind) return;
        const d = nearestOn(along(s, 64), ref.at).d;
        if (!best || d < best.d) best = { s, contour, k, d };
      });
    }
  }
  if (!best) throw new Error(`No segment near (${ref.at.x}, ${ref.at.y})`);
  return best;
}

const centreOf = (s: Placed): CenterArc => arcToCenter(s.from, s.seg as Extract<Segment, { kind: 'arc' }>)!;

/** How far a point lies from an arc's whole circle or ellipse. */
function offCurve(a: CenterArc, p: Point): number {
  const at = (t: number) => pointOnCenterArc(a, t);
  let t0 = 0;
  let best = Infinity;
  const N = 1440;
  for (let k = 0; k < N; k++) {
    const d = dist(at((2 * Math.PI * k) / N), p);
    if (d < best) [best, t0] = [d, (2 * Math.PI * k) / N];
  }
  // Golden-section search either side of the nearest sample.
  let lo = t0 - (2 * Math.PI) / N;
  let hi = t0 + (2 * Math.PI) / N;
  const g = (Math.sqrt(5) - 1) / 2;
  for (let it = 0; it < 80; it++) {
    const a1 = hi - g * (hi - lo);
    const a2 = lo + g * (hi - lo);
    if (dist(at(a1), p) < dist(at(a2), p)) hi = a2;
    else lo = a1;
  }
  return dist(at((lo + hi) / 2), p);
}

/** Whether two piece references name the same piece. */
const sameRef = (a: PieceRef, b: PieceRef) => a.labels[0] === b.labels[0] && a.labels[1] === b.labels[1] && a.at.x === b.at.x && a.at.y === b.at.y;

/** Radians: the band's outline opposite a side faces it where it runs within this of the side's way (as widths.ts has it). */
const FACING = (30 * Math.PI) / 180;

/** Logo px between the points a side made an arc is followed by, to measure its band across. */
const ACROSS_STEP = 0.5;

/** How closely bands keep their width along sides made arcs or an ellipse: the most they are off it, and the share of those sides measured. */
export interface BandAlong {
  miss: number;
  share: number;
  /** Points along the sides followed. */
  n: number;
}

/**
 * Along each side of the pairs of a suggestion's widths (`widths`, each with
 * the width solving holds it to) that the suggestion makes an arc or an
 * ellipse (`round`: the pieces its circle and ellipse constraints name), but
 * not both sides of a pair (those are concentric, as widthMiss has it), how
 * closely the band keeps its width: from each point of the side's cut arcs on
 * its circle or ellipse, a band's width away from where they meet anything
 * else, straight across the band to its outline opposite, where that runs
 * within FACING of the side's way and has past it what the other side has;
 * off the nearest of the widths. A band that keeps its width only where
 * solving held it, as the side moved, is off it along the rest.
 */
export function bandAlong(s: SolveAndStack, widths: readonly { c: PiecesOnly; width: number }[], round: readonly PieceRef[]): BandAlong {
  let miss = 0;
  let measured = 0;
  let n = 0;
  const L = s.labels;
  const sx = L.width / L.bounds.width;
  const labelAt = (p: Point) => {
    const i = Math.floor((p.x - L.bounds.x) * sx);
    const j = Math.floor((p.y - L.bounds.y) * sx);
    return i < 0 || j < 0 || i >= L.width || j >= L.height ? -1 : L.data[j * L.width + i]!;
  };
  const turn = Math.sin(FACING);
  const ws = widths.map((w) => w.width);
  const same = (a: CenterArc, b: CenterArc) => Math.abs(a.cx - b.cx) < 1e-4 && Math.abs(a.cy - b.cy) < 1e-4 && Math.abs(a.rx - b.rx) < 1e-4 && Math.abs(a.ry - b.ry) < 1e-4;
  const followed = (p: Placed, k: number) => along(p, Math.max(1, Math.ceil(dist(p.from, p.seg.to) / ACROSS_STEP))).slice(k ? 1 : 0);
  const done = new Set<Placed>();
  for (const { c } of widths) {
    for (const [a, b] of pairsOf(c.pieces)) {
      const ia = round.some((r) => sameRef(r, a));
      const ib = round.some((r) => sameRef(r, b));
      if (ia === ib) continue;
      const band = a.labels.find((l) => l !== 0 && b.labels.includes(l));
      if (band === undefined) continue;
      const past = (ia ? b : a).labels.find((l) => l !== band) ?? 0;
      const { s: seg, contour } = nearestSegment(s.cut, ia ? a : b, 'arc');
      const prim = centreOf(seg);
      // The side's runs of arcs on its circle or ellipse, round the contour, each followed once.
      const on = contour.map((x) => x.seg.kind === 'arc' && same(centreOf(x), prim));
      const start = on.findIndex((x, k) => x && !on[(k - 1 + on.length) % on.length]);
      const runs: Placed[][] = [];
      if (on.every(Boolean)) runs.push(contour);
      else if (start >= 0) {
        for (let k = 0; k < contour.length; k++) {
          const at = (start + k) % contour.length;
          if (!on[at]) continue;
          if (!on[(at - 1 + contour.length) % contour.length] || !runs.length) runs.push([]);
          runs[runs.length - 1]!.push(contour[at]!);
        }
      }
      const outlines = contoursOf(s.cut, band).map((ct) => ct.flatMap(followed));
      const reach = Math.max(...ws);
      for (const run of runs) {
        if (done.has(run[0]!)) continue;
        done.add(run[0]!);
        const pts = run.flatMap(followed);
        let walked = 0;
        const at = pts.map((p, k) => (walked += k ? dist(p, pts[k - 1]!) : 0));
        for (let k = 1; k + 1 < pts.length; k++) {
          if (at[k]! < reach || at[pts.length - 1]! - at[k]! < reach) continue;
          n++;
          const p = pts[k]!;
          const t = unit({ x: pts[k + 1]!.x - pts[k - 1]!.x, y: pts[k + 1]!.y - pts[k - 1]!.y });
          const nrm = { x: -t.y, y: t.x };
          const into = labelAt({ x: p.x + nrm.x * 2, y: p.y + nrm.y * 2 }) === band ? nrm : { x: -nrm.x, y: -nrm.y };
          // The nearest crossing of the band's outlines straight across, and the way the outline runs there.
          let best: { d: number; e: Point } | null = null;
          for (const o of outlines) {
            for (let i = 0; i + 1 < o.length; i++) {
              const q = o[i]!;
              const e = { x: o[i + 1]!.x - q.x, y: o[i + 1]!.y - q.y };
              const den = cross(into, e);
              if (Math.abs(den) < 1e-12) continue;
              const r = { x: q.x - p.x, y: q.y - p.y };
              const d = cross(r, e) / den;
              const u = cross(r, into) / den;
              if (u < 0 || u > 1 || d < 0.5 || d > 3 * reach) continue;
              if (!best || d < best.d) best = { d, e };
            }
          }
          if (!best || Math.abs(cross(t, unit(best.e))) > turn) continue;
          // Its own other side: past it lies what lies past that side (the background, for a band's).
          if (labelAt({ x: p.x + into.x * (best.d + 1.5), y: p.y + into.y * (best.d + 1.5) }) !== past) continue;
          measured++;
          miss = Math.max(miss, Math.min(...ws.map((w) => Math.abs(best!.d - w))));
        }
      }
    }
  }
  return { miss, share: n ? measured / n : 1, n };
}

/** The width a solved document holds a width constraint to, and how far its pairs are from it: exactly where both sides are lines or circles, along curves where they aren't. */
export interface WidthMiss {
  width: number;
  /** Logo px: lines out of parallel, circles off one centre, and their widths off the width. */
  exact: number;
  /** Logo px: along curves, the drawn outline's distance from the other side's off the width, where solving holds it. */
  curves: number;
  /** Pairs with a side drawn as curves that solving holds nowhere. */
  unheld: number[];
}

/**
 * How closely a solved document holds a width constraint `c`: each pair
 * of lines parallel, the width apart; each pair of circles concentric, their
 * radii the width apart; and each pair with a side drawn as curves, along
 * the stretches solving holds (`s.held`), the cut outline there that far from
 * the other side's, but where a symmetry keeps the fit (`s.own`), as its own
 * check leaves out. `held` defaults to the stretches `c` holds.
 */
export function widthMiss(s: SolveAndStack, c: PiecesOnly, held = s.held.filter((h) => h.of === c)): WidthMiss {
  const exactWidths: number[] = [];
  let exact = 0;
  let curves = 0;
  const unheld: number[] = [];
  const width = held[0]?.width;
  const kept = keptPoints(s.own);
  for (let j = 0; j + 1 < c.pieces.length; j += 2) {
    const A = nearestSegment(s.cut, c.pieces[j]!).s;
    const B = nearestSegment(s.cut, c.pieces[j + 1]!).s;
    if (A.seg.kind === 'line' && B.seg.kind === 'line') {
      const u = unit({ x: A.seg.to.x - A.from.x, y: A.seg.to.y - A.from.y });
      const off = (p: Point) => cross(u, { x: p.x - A.from.x, y: p.y - A.from.y });
      const [p, q] = [off(B.from), off(B.seg.to)];
      exact = Math.max(exact, Math.abs(Math.abs(p) - Math.abs(q)));
      exactWidths.push((Math.abs(p) + Math.abs(q)) / 2);
      continue;
    }
    if (A.seg.kind === 'arc' && B.seg.kind === 'arc') {
      let a = centreOf(A);
      let b = centreOf(B);
      // Both found on one circle: a ring moved onto a band by about its width lies with its hole where its outer edge
      // was. Its two sides are the two circles round that centre.
      if (Math.abs(a.rx - b.rx) < 1e-9 && dist({ x: a.cx, y: a.cy }, { x: b.cx, y: b.cy }) < 1e-9) {
        const round = c.pieces[j]!.labels.filter((l) => l !== 0).flatMap((l) => contoursOf(s.cut, l).flat()).filter((x) => x.seg.kind === 'arc').map(centreOf).filter((x) => Math.abs(x.rx - x.ry) < 1e-9 && dist({ x: x.cx, y: x.cy }, { x: a.cx, y: a.cy }) < 1e-6);
        const other = round.find((x) => Math.abs(x.rx - a.rx) > 1e-6);
        if (other) [a, b] = [a, other];
      }
      if (Math.abs(a.rx - a.ry) < 1e-9 && Math.abs(b.rx - b.ry) < 1e-9) {
        exact = Math.max(exact, dist({ x: a.cx, y: a.cy }, { x: b.cx, y: b.cy }));
        exactWidths.push(Math.abs(a.rx - b.rx));
        continue;
      }
    }
    const mine = held.filter((h) => h.pair === j / 2);
    if (!mine.length) unheld.push(j / 2);
    for (const h of mine) curves = Math.max(curves, heldMiss(s.cut, c.pieces[j]!, c.pieces[j + 1]!, h, kept));
  }
  const w = width ?? exactWidths[0] ?? NaN;
  for (const x of exactWidths) exact = Math.max(exact, Math.abs(x - w));
  return { width: w, exact, curves, unheld };
}

/**
 * Along a held stretch, the cut outline's distance from the other side's
 * cut outline, off the width it is held to, at most: each side the outline
 * of the shapes either side of its piece, followed where it lies alongside
 * the held points (or the other side's), within half a pixel of them, but
 * where a symmetry keeps the fit (`kept`, SolveAndStack's `own`).
 */
function heldMiss(cut: LogoDocument, ra: PieceRef, rb: PieceRef, h: SolveAndStack['held'][number], kept: Point[][]): number {
  // The shapes' outlines, each point with the way the outline runs there.
  const outline = (labels: readonly number[]) =>
    labels
      .filter((l) => l !== 0)
      .flatMap((l) => contoursOf(cut, l))
      .flatMap((contour) =>
        contour.flatMap((s) => {
          const pts = along(s, Math.max(1, Math.ceil(dist(s.from, s.seg.to) / STEP)));
          return pts.map((p, i) => ({ p, t: unit({ x: pts[Math.min(i + 1, pts.length - 1)]!.x - pts[Math.max(i - 1, 0)]!.x, y: pts[Math.min(i + 1, pts.length - 1)]!.y - pts[Math.max(i - 1, 0)]!.y }) }));
        }),
      );
  // Those running alongside a stretch, within half a pixel of it: not past its ends, nor across it where another boundary meets it.
  const near = (pts: { p: Point; t: Point }[], to: readonly Point[]) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of to) [x0, y0, x1, y1] = [Math.min(x0, p.x), Math.min(y0, p.y), Math.max(x1, p.x), Math.max(y1, p.y)];
    return pts
      .filter(({ p, t }) => {
        if (p.x < x0 - 1 || p.x > x1 + 1 || p.y < y0 - 1 || p.y > y1 + 1) return false;
        // A run of a sample or two: the outline where it passes them.
        if (to.length < 3) return to.some((q) => dist(q, p) <= 2 * STEP);
        const n = nearestOn(to, p);
        if (!n.inside || n.d > 0.5) return false;
        const a = to[Math.max(0, n.i - 3)]!;
        const b = to[Math.min(to.length - 1, n.i + 4)]!;
        return Math.abs(cross(t, unit({ x: b.x - a.x, y: b.y - a.y }))) <= ALONGSIDE;
      })
      .map(({ p }) => p);
  };
  // Which of the pair the held stretch lies on: the one whose shapes' outline passes its points; and the other side's, alongside any of its runs.
  const sides = [ra, rb].map((r) => near(outline(r.labels), h.pts));
  const runs = runsOf(h.other);
  const other = [ra, rb].map((r) => {
    const pts = outline(r.labels);
    return runs.flatMap((run) => near(pts, run));
  });
  const [mine, theirs] = sides[0]!.length >= sides[1]!.length ? [sides[0]!, other[1]!] : [sides[1]!, other[0]!];
  if (mine.length < 2 || theirs.length < 2) return Infinity;
  // The other side's outline points in order along it.
  const order = theirs.map((p) => ({ p, t: nearestIndex(h.other, p) })).sort((a, b) => a.t - b.t).map((x) => x.p);
  let worst = 0;
  for (const p of mine) {
    // Where a symmetry keeps the fit, it keeps it whatever the width.
    if (kept.some((k) => nearestOn(k, p).d <= KEPT)) continue;
    const n = nearestOn(order, p);
    if (!n.inside) continue;
    worst = Math.max(worst, Math.abs(n.d - h.width));
  }
  return worst;
}

/** Logo px: an outline point this close to a stretch solving keeps as fitted (`own`) lies on it. */
const KEPT = 0.01;

/** The stretches solving keeps as fitted, each followed closely. */
function keptPoints(own: SolveAndStack['own']): Point[][] {
  if (!own) return [];
  return typedToPath(own).contours.map((c) => {
    let from = c.start;
    return c.segments.flatMap((seg, i) => {
      const s = { from, seg };
      from = seg.to;
      const pts = along(s, Math.max(1, Math.ceil(dist(s.from, seg.to) / STEP)));
      return i ? pts.slice(1) : pts;
    });
  });
}

/** Logo px: points of a held stretch's other side further apart than this belong to separate runs. */
const RUN_GAP = 3;

/** A polyline split where its points jump further than RUN_GAP, each run of at least two points. */
function runsOf(pts: readonly Point[]): Point[][] {
  const out: Point[][] = [];
  let run: Point[] = [];
  for (const p of pts) {
    if (run.length && dist(run[run.length - 1]!, p) > RUN_GAP) {
      if (run.length >= 2) out.push(run);
      run = [];
    }
    run.push(p);
  }
  if (run.length >= 2) out.push(run);
  return out;
}

/** The sine of the most an outline turns from a held stretch and still runs alongside it (15°). */
const ALONGSIDE = Math.sin((15 * Math.PI) / 180);

/** Where along a polyline a point lies nearest, as its fractional point index. */
function nearestIndex(pts: readonly Point[], p: Point): number {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2)) : 0;
    const d = dist({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, p);
    if (d < bd) [bd, best] = [d, i + t];
  }
  return best;
}

/**
 * How far a solved document's rounded corners are from arcs of one radius
 * meeting the outline either side without a bend, in logo px: radii off the
 * first's, and each arc's centre off the radius from the line either side
 * (or, beside a curve, the two out of one direction there, as px along the
 * radius).
 */
export function cornerMiss(cut: LogoDocument, c: PiecesOnly): number {
  const arcs = c.pieces.map((r) => nearestSegment(cut, r, 'arc'));
  const r0 = centreOf(arcs[0]!.s).rx;
  let miss = 0;
  for (const { s, contour, k } of arcs) {
    const a = centreOf(s);
    miss = Math.max(miss, Math.abs(a.rx - r0), Math.abs(a.ry - a.rx));
    const C = { x: a.cx, y: a.cy };
    for (const [n, at] of [[contour[(k - 1 + contour.length) % contour.length]!, s.from], [contour[(k + 1) % contour.length]!, s.seg.to]] as const) {
      if (n.seg.kind === 'line') {
        const u = unit({ x: n.seg.to.x - n.from.x, y: n.seg.to.y - n.from.y });
        miss = Math.max(miss, Math.abs(Math.abs(cross(u, { x: C.x - n.from.x, y: C.y - n.from.y })) - a.rx));
      } else {
        // The neighbour's direction where it meets the arc against the arc's, there.
        const pts = along(n, 256);
        const end = dist(pts[0]!, at) < dist(pts[pts.length - 1]!, at) ? [pts[0]!, pts[1]!] : [pts[pts.length - 1]!, pts[pts.length - 2]!];
        const t = unit({ x: end[1]!.x - end[0]!.x, y: end[1]!.y - end[0]!.y });
        const radial = unit({ x: at.x - C.x, y: at.y - C.y });
        miss = Math.max(miss, Math.abs(t.x * radial.x + t.y * radial.y) * a.rx);
      }
    }
  }
  return miss;
}

/**
 * How far a solved document's 'on' constraint is from holding, in logo px:
 * its arcs off one centre, and that centre off the line, circle or ellipse it
 * moves onto, or off the middle of the band or gap: half the width (`s.held`'s,
 * for the width the set holds them to) from its side drawn as a line, arc or
 * ellipse.
 */
export function onMiss(s: SolveAndStack, c: OnConstraint): number {
  const centres = c.pieces.map((r) => centreOf(nearestSegment(s.cut, r, 'arc').s));
  const P = { x: centres[0]!.cx, y: centres[0]!.cy };
  let miss = Math.max(...centres.map((a) => dist({ x: a.cx, y: a.cy }, P)));
  const offPrim = (r: PieceRef) => {
    const { s: seg } = nearestSegment(s.cut, r);
    if (seg.seg.kind === 'line') {
      const u = unit({ x: seg.seg.to.x - seg.from.x, y: seg.seg.to.y - seg.from.y });
      return Math.abs(cross(u, { x: P.x - seg.from.x, y: P.y - seg.from.y }));
    }
    if (seg.seg.kind === 'arc') return offCurve(centreOf(seg), P);
    return null;
  };
  if (c.onto.length === 1) return Math.max(miss, offPrim(c.onto[0]!) ?? Infinity);
  const [a, b] = c.onto as [PieceRef, PieceRef];
  const width = s.held.find((h) => h.of.kind === 'width' && pairsOf((h.of as PiecesOnly).pieces).some(([x, y]) => (sameRef(x, a) && sameRef(y, b)) || (sameRef(x, b) && sameRef(y, a))))?.width;
  const off = offPrim(a) ?? offPrim(b);
  if (width === undefined || off === null) return Infinity;
  return Math.max(miss, Math.abs(off - width / 2));
}

const pairsOf = (ps: readonly PieceRef[]) => Array.from({ length: ps.length >> 1 }, (_, j) => [ps[2 * j]!, ps[2 * j + 1]!] as const);

/** The middle of the box of shapes' outlines, by label. */
function boxCentre(doc: LogoDocument, labels: readonly number[]): Point {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of labels) {
    const b = shapeBounds(doc.shapes.find((sh) => sh.labelId === l)!.geometry)!;
    [x0, y0, x1, y1] = [Math.min(x0, b.x), Math.min(y0, b.y), Math.max(x1, b.x + b.width), Math.max(y1, b.y + b.height)];
  }
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

/**
 * How far a solved document's centring is from holding, in logo px, across
 * its line: the centre of the shapes it moves (their box's, or their named
 * arc's) off the centre line of the shapes it centres them on.
 */
export function centredMiss(cut: LogoDocument, c: CentredConstraint): number {
  const own = c.pieces?.length ? (({ cx, cy }) => ({ x: cx, y: cy }))(centreOf(nearestSegment(cut, c.pieces[0]!, 'arc').s)) : boxCentre(cut, c.shapes);
  const onto = boxCentre(cut, c.onto);
  return c.axis === 'vertical' ? Math.abs(own.x - onto.x) : Math.abs(own.y - onto.y);
}

/** Logo px about a missing gap's sides within which the shapes it parts mustn't touch. */
const GAP_REACH = 60;

/**
 * How a solved document holds a missing gap: the widths of the gap there
 * was and the one cut (WidthMiss, solving's own width constraint for them),
 * and how many pixel edges the two shapes still share near it on the label
 * map solved.
 */
export function missingGapMiss(s: SolveAndStack, c: MissingGapConstraint): WidthMiss & { touching: number } {
  const ps = (h: SolveAndStack['held'][number]) => (h.of as PiecesOnly).pieces;
  const own = s.held.find((h) => h.of.kind === 'width' && ps(h).length === 4 && sameRef(ps(h)[0]!, c.pieces[0]) && sameRef(ps(h)[1]!, c.pieces[1]));
  if (!own) return { width: NaN, exact: 0, curves: Infinity, unheld: [0, 1], touching: Infinity };
  const of = own.of as PiecesOnly;
  return { ...widthMiss(s, of, s.held.filter((h) => h.of === of)), touching: touchingNear(s.labels, c.front, c.behind, c.pieces.map((p) => p.at)) };
}

/** Pixel edges between two shapes on a label map within GAP_REACH of the middle of the points (logo px). */
function touchingNear(labels: LabelLayer, a: number, b: number, at: Point[]): number {
  const { width: w, height: h, data, bounds } = labels;
  const sx = w / bounds.width;
  const sy = h / bounds.height;
  const cx = (at.reduce((t, p) => t + p.x, 0) / at.length - bounds.x) * sx;
  const cy = (at.reduce((t, p) => t + p.y, 0) / at.length - bounds.y) * sy;
  let n = 0;
  for (let y = Math.max(0, Math.floor(cy - GAP_REACH * sy)); y < Math.min(h, Math.ceil(cy + GAP_REACH * sy)); y++) {
    for (let x = Math.max(0, Math.floor(cx - GAP_REACH * sx)); x < Math.min(w, Math.ceil(cx + GAP_REACH * sx)); x++) {
      const k = y * w + x;
      const pair = (j: number) => (data[k] === a && data[j] === b) || (data[k] === b && data[j] === a);
      if (x + 1 < w && pair(k + 1)) n++;
      if (y + 1 < h && pair(k + w)) n++;
    }
  }
  return n;
}

/** One way a solved document can miss a constraint: by how much, the most it may, and what. */
export interface Miss {
  miss: number;
  within: number;
  what: string;
}

/**
 * How closely a solved document holds one of the constraints this pull
 * request adds (widths, corners, centres moved onto a line or curve,
 * centring and missing gaps), each way it can miss, with what it may miss by:
 * SOLVED_EXACT, but SOLVED_WIDTH for a width along curves. Null for the
 * other kinds (constraintMiss, symmetryMiss).
 */
export function placementMiss(s: SolveAndStack, c: Constraint, exact: number): Miss[] | null {
  if (c.kind === 'width') {
    const m = widthMiss(s, c);
    return [
      { miss: m.exact, within: exact, what: `lines and circles ${m.width.toFixed(4)} px apart` },
      { miss: m.curves, within: SOLVED_WIDTH, what: `along curves ${m.width.toFixed(4)} px apart` },
      { miss: m.unheld.length, within: 0, what: `pairs held nowhere: ${m.unheld.join(', ')}` },
    ];
  }
  if (c.kind === 'corner') return [{ miss: cornerMiss(s.cut, c), within: exact, what: 'arcs of one radius meeting the outline either side without a bend' }];
  if (c.kind === 'on') return [{ miss: onMiss(s, c), within: exact, what: 'a centre on its line or curve' }];
  if (c.kind === 'centred') return [{ miss: centredMiss(s.cut, c), within: exact, what: 'centred' }];
  if (c.kind === 'missing-gap') {
    const m = missingGapMiss(s, c);
    return [
      { miss: m.exact, within: exact, what: `gaps ${m.width.toFixed(4)} px wide, between lines` },
      { miss: m.curves, within: SOLVED_WIDTH, what: `gaps ${m.width.toFixed(4)} px wide, along curves` },
      { miss: m.unheld.length, within: 0, what: `gaps held nowhere: ${m.unheld.join(', ')}` },
      { miss: m.touching, within: 0, what: 'pixel edges the two shapes still share at the crossing' },
    ];
  }
  return null;
}
