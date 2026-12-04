// Drawn stretches of outline as data (upliftsecurity/logo-rewind#7): the
// point at a place along one, cutting one there, the place on one nearest a
// point, and mapping one by an isometry, as symmetry (symmetry.ts) draws a
// stretch once and every copy of it from that drawing.
import { arcToCenter, pointOnCenterArc, type CenterArc } from '../model/geometry.ts';
import type { ArcSegment, Matrix, Point, Segment } from '../model/types.ts';
import { cubicAt, dist } from './curves.ts';
import type { ChainDrawing } from './draw.ts';
import type { Drawn } from './work.ts';

/** A place along a drawing: segment i, at t from its start (0) to its end (1). */
export interface Place {
  i: number;
  t: number;
}

/** The point a segment from `from` reaches at t. */
export function segPoint(from: Point, s: Segment, t: number): Point {
  if (t <= 0) return from;
  if (t >= 1) return s.to;
  if (s.kind === 'line') return { x: from.x + (s.to.x - from.x) * t, y: from.y + (s.to.y - from.y) * t };
  if (s.kind === 'cubic') return cubicAt({ p0: from, c1: s.c1, c2: s.c2, p3: s.to }, t);
  const c = arcToCenter(from, s);
  if (!c) return { x: from.x + (s.to.x - from.x) * t, y: from.y + (s.to.y - from.y) * t };
  return pointOnCenterArc(c, c.startAngle + c.sweepAngle * t);
}

/** A segment from `from` cut at t: the stretch up to there and the rest. */
export function segSplit(from: Point, s: Segment, t: number): [Segment, Segment] {
  const p = segPoint(from, s, t);
  if (s.kind === 'line') return [{ kind: 'line', to: p }, { kind: 'line', to: s.to }];
  if (s.kind === 'cubic') {
    const lerp = (a: Point, b: Point) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    const ab = lerp(from, s.c1);
    const bc = lerp(s.c1, s.c2);
    const cd = lerp(s.c2, s.to);
    const abc = lerp(ab, bc);
    const bcd = lerp(bc, cd);
    return [
      { kind: 'cubic', c1: ab, c2: abc, to: p },
      { kind: 'cubic', c1: bcd, c2: cd, to: s.to },
    ];
  }
  const c = arcToCenter(from, s);
  if (!c) return [{ kind: 'line', to: p }, { kind: 'line', to: s.to }];
  const part = (sweep: number, to: Point): ArcSegment => ({ kind: 'arc', rx: c.rx, ry: c.ry, rotation: s.rotation, largeArc: Math.abs(sweep) > Math.PI, sweep: s.sweep, to });
  return [part(c.sweepAngle * t, p), part(c.sweepAngle * (1 - t), s.to)];
}

/** The ends of a drawing's segments: its start, then each segment's end. */
export function endsOf(d: ChainDrawing): Point[] {
  return [d.start, ...d.segs.map((x) => x.seg.to)];
}

/** The point at a place along a drawing. */
export function pointAt(d: ChainDrawing, at: Place): Point {
  const ends = endsOf(d);
  return segPoint(ends[at.i]!, d.segs[at.i]!.seg, at.t);
}

/** Whether place a comes before place b along a drawing. */
export const before = (a: Place, b: Place) => a.i < b.i || (a.i === b.i && a.t < b.t);

/** The stretch of a drawing from place a to place b, a before b. */
export function stretch(d: ChainDrawing, a: Place, b: Place): ChainDrawing {
  const ends = endsOf(d);
  const out: Drawn[] = [];
  // A place at a segment's very end is the next one's start.
  if (a.t >= 1 && a.i < b.i) a = { i: a.i + 1, t: 0 };
  const start = segPoint(ends[a.i]!, d.segs[a.i]!.seg, a.t);
  for (let i = a.i; i <= b.i; i++) {
    const x = d.segs[i]!;
    let from = ends[i]!;
    let seg = x.seg;
    let t0 = 0;
    if (i === a.i && a.t > 0) {
      seg = segSplit(from, seg, a.t)[1];
      from = start;
      t0 = a.t;
    }
    if (i === b.i) {
      if (b.t >= 1) {
        out.push({ seg, line: x.line });
      } else if (b.t > t0) {
        // The rest of the cut segment, cut again where b lies along what is left.
        out.push({ seg: segSplit(from, seg, (b.t - t0) / (1 - t0))[0], line: x.line });
      }
      break;
    }
    out.push({ seg, line: x.line });
  }
  return { start, segs: out };
}

/** How many points along a segment the nearest-place search tries before refining. */
function tries(from: Point, s: Segment): number {
  const len = s.kind === 'line' ? dist(from, s.to) : s.kind === 'cubic' ? dist(from, s.c1) + dist(s.c1, s.c2) + dist(s.c2, s.to) : arcLength(from, s);
  return Math.max(8, Math.min(256, Math.ceil(len / 2)));
}

function arcLength(from: Point, s: ArcSegment): number {
  const c: CenterArc | null = arcToCenter(from, s);
  return c ? Math.abs(c.sweepAngle) * Math.max(c.rx, c.ry) : dist(from, s.to);
}

/** The place on a segment nearest q, and its distance. */
export function nearestOnSegment(from: Point, s: Segment, q: Point): { t: number; p: Point; d: number } {
  if (s.kind === 'line') {
    const ab = { x: s.to.x - from.x, y: s.to.y - from.y };
    const l2 = ab.x * ab.x + ab.y * ab.y;
    const t = l2 ? Math.max(0, Math.min(1, ((q.x - from.x) * ab.x + (q.y - from.y) * ab.y) / l2)) : 0;
    const p = segPoint(from, s, t);
    return { t, p, d: dist(p, q) };
  }
  // An arc's centre found once; on a circle, the nearest place exactly.
  let at = (t: number) => segPoint(from, s, t);
  if (s.kind === 'arc') {
    const c = arcToCenter(from, s);
    if (c) {
      at = (t: number) => (t <= 0 ? from : t >= 1 ? s.to : pointOnCenterArc(c, c.startAngle + c.sweepAngle * t));
      if (c.rx === c.ry) return nearestOnCircleArc(from, s.to, c, q);
    }
  }
  const n = tries(from, s);
  let best = { t: 0, p: from, d: dist(from, q) };
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    const p = at(t);
    const d = dist(p, q);
    if (d < best.d) best = { t, p, d };
  }
  // Golden-section refinement either side of the best try.
  let lo = Math.max(0, best.t - 1 / n);
  let hi = Math.min(1, best.t + 1 / n);
  const g = (Math.sqrt(5) - 1) / 2;
  for (let it = 0; it < 40; it++) {
    const a = hi - g * (hi - lo);
    const b = lo + g * (hi - lo);
    if (dist(at(a), q) < dist(at(b), q)) hi = b;
    else lo = a;
  }
  const t = (lo + hi) / 2;
  const p = at(t);
  const d = dist(p, q);
  return d < best.d ? { t, p, d } : best;
}

/** The place on a circular arc (centre form c, from `from` to `to`) nearest q: where the ray from its centre through q meets it, or else an end. */
function nearestOnCircleArc(from: Point, to: Point, c: CenterArc, q: Point): { t: number; p: Point; d: number } {
  const ends = [
    { t: 0, p: from, d: dist(from, q) },
    { t: 1, p: to, d: dist(to, q) },
  ];
  let best = ends[0]!.d <= ends[1]!.d ? ends[0]! : ends[1]!;
  if (q.x === c.cx && q.y === c.cy) return best;
  // The angle along the arc's own sweep from its start to q's direction.
  const turn = 2 * Math.PI;
  const a = Math.atan2(q.y - c.cy, q.x - c.cx) - (c.rotation * Math.PI) / 180;
  const ahead = ((((a - c.startAngle) * Math.sign(c.sweepAngle || 1)) % turn) + turn) % turn;
  const t = ahead / Math.abs(c.sweepAngle);
  if (t > 0 && t < 1) {
    const p = pointOnCenterArc(c, c.startAngle + c.sweepAngle * t);
    const d = dist(p, q);
    if (d < best.d) best = { t, p, d };
  }
  return best;
}

/** The place on a drawing nearest q, within `reach` of it (or null), and its distance. */
export function nearestPlace(d: ChainDrawing, q: Point, reach = Infinity): { at: Place; p: Point; d: number } | null {
  const ends = endsOf(d);
  let best: { at: Place; p: Point; d: number } | null = null;
  d.segs.forEach((x, i) => {
    const from = ends[i]!;
    const s = x.seg;
    // A segment lies within its control points' box (an arc's, within its ends' box grown by its radius).
    const pts = s.kind === 'cubic' ? [from, s.c1, s.c2, s.to] : [from, s.to];
    const grow = s.kind === 'arc' ? Math.max(s.rx, s.ry) : 0;
    const lim = Math.min(reach, best?.d ?? Infinity);
    if (q.x < Math.min(...pts.map((p) => p.x)) - grow - lim || q.x > Math.max(...pts.map((p) => p.x)) + grow + lim) return;
    if (q.y < Math.min(...pts.map((p) => p.y)) - grow - lim || q.y > Math.max(...pts.map((p) => p.y)) + grow + lim) return;
    const r = nearestOnSegment(from, s, q);
    if (r.d <= reach && (!best || r.d < best.d)) best = { at: { i, t: r.t }, p: r.p, d: r.d };
  });
  return best;
}

/** A point mapped by a matrix. */
const mapPoint = (m: Matrix, p: Point): Point => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

/**
 * A drawing mapped by an isometry (an orthogonal linear part and a shift):
 * points mapped, an arc's axes turned with it, and its sweep reversed by a mirror.
 */
export function mapDrawing(m: Matrix, d: ChainDrawing, line: (id: number) => number = (id) => id): ChainDrawing {
  const mirror = m[0] * m[3] - m[1] * m[2] < 0;
  const segs = d.segs.map(({ seg, line: id }): Drawn => {
    const to = mapPoint(m, seg.to);
    let out: Segment;
    if (seg.kind === 'line') out = { kind: 'line', to };
    else if (seg.kind === 'cubic') out = { kind: 'cubic', c1: mapPoint(m, seg.c1), c2: mapPoint(m, seg.c2), to };
    else {
      const phi = (seg.rotation * Math.PI) / 180;
      const ax = { x: m[0] * Math.cos(phi) + m[2] * Math.sin(phi), y: m[1] * Math.cos(phi) + m[3] * Math.sin(phi) };
      let rotation = (Math.atan2(ax.y, ax.x) * 180) / Math.PI;
      // A circle's rotation is nothing; keep it 0.
      if (seg.rx === seg.ry) rotation = seg.rotation;
      out = { kind: 'arc', rx: seg.rx, ry: seg.ry, rotation, largeArc: seg.largeArc, sweep: mirror ? !seg.sweep : seg.sweep, to };
    }
    return { seg: out, line: id >= 0 ? line(id) : id };
  });
  return { start: mapPoint(m, d.start), segs };
}

/** Drawings joined end to end into one (each starting where the last ended). */
export function joinDrawings(parts: ChainDrawing[]): ChainDrawing {
  return { start: parts[0]!.start, segs: parts.flatMap((p) => p.segs) };
}

/**
 * A drawing without the segments that end where they start, within `eps`
 * (a stretch cut at a segment's very end leaves one; SVG drops an arc that
 * does), keeping at least one segment.
 */
export function withoutEmpty(d: ChainDrawing, eps = 1e-6): ChainDrawing {
  let at = d.start;
  const segs = d.segs.filter((x) => {
    if (dist(at, x.seg.to) <= eps) return false;
    at = x.seg.to;
    return true;
  });
  return segs.length ? { start: d.start, segs } : d;
}
