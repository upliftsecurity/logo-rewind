// The umbrella's "uses real geometry" check: every straight run of the
// original's outlines is drawn by one straight segment with no anchor points
// between its ends, and every circle by one circle or at most four arcs. The
// anchors that count are those on the segment drawing the run, and the run
// must not be split between pieces; another shape's corner touching the run
// doesn't count (#6).
import type { Geometry, LabelLayer, LogoDocument, Point, Segment } from '../model/types.ts';
import { arcToCenter, geometryTransform, pointOnCenterArc } from '../model/geometry.ts';
import { multiply } from '../model/matrix.ts';
import { transformGeometry, typedToPath } from '../model/transform-geometry.ts';
import { frameFromLabels, frameMatrix, labelsOnFrame, type Frame } from './frame.ts';
import { CIRCLE, STRAIGHT_RUN, across, along, outlineCircle, straightRuns, traceOutlines, type Circle, type Line } from './outline.ts';

export const REAL_GEOMETRY = {
  /** px: a result segment or anchor this close to a run's line (or a circle) lies on it. */
  BAND: 2,
  /** px: anchors this close to a run's ends belong to its corners, not to the run (phase 0's value). */
  END_MARGIN: 6,
  /** Share of a segment's length that must lie on a run or circle for the segment to count as drawing it. */
  ON_SHARE: 0.5,
  /** Share of a run's or circle's length the result must draw. */
  MIN_COVERAGE: 0.9,
  /** Most arcs one element may use for one circle. */
  MAX_ARCS: 4,
};

/** Changes to the limits checkRealGeometry uses; the rest stay at their defaults. */
export interface RealGeometryOptions {
  limits?: Partial<typeof REAL_GEOMETRY>;
  /** What counts as a straight run. */
  straightRun?: Partial<typeof STRAIGHT_RUN>;
  /** What counts as a circle. */
  circle?: Partial<typeof CIRCLE>;
}

interface Limits {
  g: typeof REAL_GEOMETRY;
  run: typeof STRAIGHT_RUN;
  circle: typeof CIRCLE;
}

function limitsOf(o: RealGeometryOptions): Limits {
  return { g: { ...REAL_GEOMETRY, ...o.limits }, run: { ...STRAIGHT_RUN, ...o.straightRun }, circle: { ...CIRCLE, ...o.circle } };
}

/** One drawn segment of a result shape, in frame pixels. */
interface DrawnSegment {
  shapeId: string;
  /** The shape's own kind (circle, rect, path...). */
  shapeKind: Geometry['kind'];
  kind: Segment['kind'];
  samples: Point[];
}

/** An anchor point, the shape whose outline it lies on, and where it sits in its contour. */
interface DrawnAnchor {
  at: Point;
  shapeId: string;
  /** Index into Drawn.contours. */
  contour: number;
  /** The anchor sits between the contour's segments index - 1 and index (wrapping round a closed contour). */
  index: number;
}

/** One contour: its segments' indexes into Drawn.segments, in order. */
interface DrawnContour {
  segments: number[];
  closed: boolean;
}

interface Drawn {
  segments: DrawnSegment[];
  anchors: DrawnAnchor[];
  contours: DrawnContour[];
}

function sampleSegment(from: Point, seg: Segment): Point[] {
  const pts: Point[] = [];
  if (seg.kind === 'line') {
    const len = Math.hypot(seg.to.x - from.x, seg.to.y - from.y);
    const k = Math.max(1, Math.ceil(len));
    for (let i = 0; i <= k; i++) pts.push({ x: from.x + ((seg.to.x - from.x) * i) / k, y: from.y + ((seg.to.y - from.y) * i) / k });
    return pts;
  }
  if (seg.kind === 'cubic') {
    const poly =
      Math.hypot(seg.c1.x - from.x, seg.c1.y - from.y) +
      Math.hypot(seg.c2.x - seg.c1.x, seg.c2.y - seg.c1.y) +
      Math.hypot(seg.to.x - seg.c2.x, seg.to.y - seg.c2.y);
    const k = Math.max(1, Math.ceil(poly));
    for (let i = 0; i <= k; i++) {
      const t = i / k;
      const mt = 1 - t;
      const a = mt * mt * mt;
      const b = 3 * mt * mt * t;
      const c = 3 * mt * t * t;
      const d = t * t * t;
      pts.push({ x: a * from.x + b * seg.c1.x + c * seg.c2.x + d * seg.to.x, y: a * from.y + b * seg.c1.y + c * seg.c2.y + d * seg.to.y });
    }
    return pts;
  }
  const c = arcToCenter(from, seg);
  if (!c) return sampleSegment(from, { kind: 'line', to: seg.to });
  const k = Math.max(1, Math.ceil(Math.abs(c.sweepAngle) * Math.max(c.rx, c.ry)));
  for (let i = 0; i <= k; i++) pts.push(pointOnCenterArc(c, c.startAngle + (c.sweepAngle * i) / k));
  return pts;
}

/** Every shape's outline as segments and anchor points, in frame pixels. */
function drawnOnFrame(doc: LogoDocument, f: Frame): Drawn {
  const segments: DrawnSegment[] = [];
  const anchors: DrawnAnchor[] = [];
  const contours: DrawnContour[] = [];
  const toFrame = frameMatrix(f);
  for (const shape of doc.shapes) {
    const g = shape.geometry;
    const path = transformGeometry(typedToPath(g), multiply(toFrame, geometryTransform(g)));
    if (path.kind !== 'path') throw new Error('A path stays a path under any transform');
    for (const contour of path.contours) {
      let at = contour.start;
      const segs = [...contour.segments];
      const last = segs[segs.length - 1];
      const ends = last ? last.to : contour.start;
      // SVG's Z, unless the last segment already returns to the start (as the point counter judges it).
      if (contour.closed && Math.hypot(ends.x - contour.start.x, ends.y - contour.start.y) >= 1e-6) {
        segs.push({ kind: 'line', to: contour.start });
      }
      const n = segs.length;
      const k = contours.length;
      const drawnContour: DrawnContour = { segments: [], closed: contour.closed };
      contours.push(drawnContour);
      anchors.push({ at: contour.start, shapeId: shape.id, contour: k, index: 0 });
      segs.forEach((seg, i) => {
        const closesContour = contour.closed && i === n - 1;
        if (!closesContour) anchors.push({ at: seg.to, shapeId: shape.id, contour: k, index: i + 1 });
        drawnContour.segments.push(segments.length);
        segments.push({ shapeId: shape.id, shapeKind: g.kind, kind: seg.kind, samples: sampleSegment(at, seg) });
        at = seg.to;
      });
    }
  }
  return { segments, anchors, contours };
}

export interface StraightRunCheck {
  from: Point;
  to: Point;
  length: number;
  /**
   * Result anchor points that break the run: on it, away from its ends, and
   * on the outline of the run's segment (the result segment drawing most of
   * it), where that segment doesn't draw the run on both sides of them, or
   * where their own outline carries on along the run on both sides of them.
   * At each, the run is drawn in two pieces.
   */
  anchorsInside: number;
  /**
   * Result anchor points on the run, away from its ends, on another shape's
   * outline where it turns off the run, that the run's segment draws
   * straight across: another shape's corner touching the run, which doesn't
   * break it.
   */
  cornersTouching: number;
  /** Kinds of the result segments drawing the run. */
  segmentKinds: Segment['kind'][];
  /** Share of the run's length (away from its ends) the run's segment draws on its own. */
  coverage: number;
  pass: boolean;
}

export interface CircleCheck {
  cx: number;
  cy: number;
  r: number;
  /** Kinds of the result shapes and segments drawing the circle, as "shape kind/segment kind". */
  drawnBy: string[];
  /** Most arcs one result shape uses for this circle. */
  arcsPerShape: number;
  coverage: number;
  pass: boolean;
}

export interface RealGeometryReport {
  straightRuns: StraightRunCheck[];
  circles: CircleCheck[];
  pass: boolean;
}

function sameRun(a: { line: Line; t0: number; t1: number }, b: { line: Line; t0: number; t1: number }, band: number): boolean {
  const cos = Math.abs(a.line.dx * b.line.dx + a.line.dy * b.line.dy);
  if (cos < Math.cos((2 * Math.PI) / 180)) return false;
  const mb = { x: b.line.cx, y: b.line.cy };
  if (Math.abs(across(a.line, mb)) > band) return false;
  const b0 = along(a.line, { x: b.line.cx + b.line.dx * b.t0, y: b.line.cy + b.line.dy * b.t0 });
  const b1 = along(a.line, { x: b.line.cx + b.line.dx * b.t1, y: b.line.cy + b.line.dy * b.t1 });
  const lo = Math.max(a.t0, Math.min(b0, b1));
  const hi = Math.min(a.t1, Math.max(b0, b1));
  return hi - lo > 0.5 * Math.min(a.t1 - a.t0, b.t1 - b.t0);
}

/** The straight runs and circles of a label map's outlines, on the frame, each listed once. */
export function outlineFeatures(
  labels: Uint16Array,
  w: number,
  h: number,
  options: RealGeometryOptions = {},
): { runs: { line: Line; t0: number; t1: number }[]; circles: Circle[] } {
  const L = limitsOf(options);
  const band = L.g.BAND;
  const ids = [...new Set(labels)].filter((l) => l !== 0);
  const runs: { line: Line; t0: number; t1: number }[] = [];
  const circles: Circle[] = [];
  for (const l of ids) {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) mask[i] = labels[i] === l ? 1 : 0;
    for (const outline of traceOutlines(mask, w, h)) {
      const c = outlineCircle(outline, L.circle);
      if (c) {
        if (!circles.some((d) => Math.hypot(d.cx - c.cx, d.cy - c.cy) <= band && Math.abs(d.r - c.r) <= band)) {
          circles.push(c);
        }
        continue;
      }
      for (const run of straightRuns(outline, L.run)) {
        const r = { line: run.line, t0: run.t0, t1: run.t1 };
        // One run seen from two shapes is listed once, as the longer: a
        // shape's long edge with a short one standing on part of it is checked whole.
        const k = runs.findIndex((q) => sameRun(q, r, band));
        if (k < 0) runs.push(r);
        else if (r.t1 - r.t0 > runs[k]!.t1 - runs[k]!.t0) runs[k] = r;
      }
    }
  }
  return { runs, circles };
}

/** A result segment drawing a run: whose it is, where along the run it lies, and how much of the run it draws. */
interface RunPiece {
  shapeId: string;
  kind: Segment['kind'];
  lo: number;
  hi: number;
  coverage: number;
}

function checkRun(run: { line: Line; t0: number; t1: number }, drawn: Drawn, g: typeof REAL_GEOMETRY): StraightRunCheck {
  const { line, t0, t1 } = run;
  const m = g.END_MARGIN;
  const onLine = (p: Point) => {
    const t = along(line, p);
    return Math.abs(across(line, p)) <= g.BAND && t >= t0 - g.BAND && t <= t1 + g.BAND;
  };
  // The segments that draw the run: at least ON_SHARE of each lies on it.
  // Coverage is counted in 1 px bins between the run's end margins.
  const inner = Math.max(1, Math.ceil(t1 - t0 - 2 * m));
  const pieces: RunPiece[] = [];
  const pieceOf = new Map<number, RunPiece>();
  for (const [i, seg] of drawn.segments.entries()) {
    const ts = seg.samples.filter(onLine).map((p) => along(line, p));
    if (ts.length < 2 || ts.length < g.ON_SHARE * seg.samples.length) continue;
    const covered = new Uint8Array(inner);
    let lo = Infinity;
    let hi = -Infinity;
    for (const t of ts) {
      lo = Math.min(lo, t);
      hi = Math.max(hi, t);
      const b = Math.floor(t - (t0 + m));
      if (b >= 0 && b < inner) covered[b] = 1;
    }
    let c = 0;
    for (const v of covered) c += v;
    const piece = { shapeId: seg.shapeId, kind: seg.kind, lo, hi, coverage: c / inner };
    pieces.push(piece);
    pieceOf.set(i, piece);
  }
  // #1 asks for one segment per run: the run's segment is the one drawing most of it.
  const own = pieces.reduce<RunPiece | undefined>((best, p) => (!best || p.coverage > best.coverage ? p : best), undefined);
  const onRun = drawn.anchors.filter(({ at }) => {
    const t = along(line, at);
    return Math.abs(across(line, at)) <= g.BAND && t > t0 + m && t < t1 - m;
  });
  // Whether an anchor's own outline carries on along the run on both sides
  // of it: the unbroken chain of its contour's segments drawing the run,
  // either way from the anchor, reaches past it both ways.
  const carriesOn = (a: DrawnAnchor, t: number) => {
    const c = drawn.contours[a.contour]!;
    const n = c.segments.length;
    let lo = Infinity;
    let hi = -Infinity;
    const walk = (from: number, step: number) => {
      for (let s = 0, k = from; s < n; s++, k += step) {
        if (k < 0 || k >= n) {
          if (!c.closed) return;
          k = (k + n) % n;
        }
        const p = pieceOf.get(c.segments[k]!);
        if (!p) return;
        lo = Math.min(lo, p.lo);
        hi = Math.max(hi, p.hi);
      }
    };
    walk(a.index - 1, -1);
    walk(a.index, 1);
    return lo < t - g.BAND && hi > t + g.BAND;
  };
  // An anchor breaks the run when it is on the outline the run's segment
  // belongs to; where that segment doesn't draw the run on both sides of it,
  // so the run is two pieces there; or where its own outline carries on
  // along the run on both sides, so that outline draws the run in two
  // pieces. Another shape's corner, where its outline turns off the run, that
  // the run's segment draws straight across only touches the run.
  const breaks = (a: DrawnAnchor) => {
    if (!own || a.shapeId === own.shapeId) return true;
    const t = along(line, a.at);
    return !(own.lo < t - g.BAND && own.hi > t + g.BAND) || carriesOn(a, t);
  };
  const anchorsInside = onRun.filter(breaks).length;
  const cornersTouching = onRun.length - anchorsInside;
  const coverage = own?.coverage ?? 0;
  const segmentKinds = [...new Set(pieces.map((p) => p.kind))].sort();
  const pt = (t: number): Point => ({ x: line.cx + line.dx * t, y: line.cy + line.dy * t });
  return {
    from: pt(t0),
    to: pt(t1),
    length: t1 - t0,
    anchorsInside,
    cornersTouching,
    segmentKinds,
    coverage,
    pass: anchorsInside === 0 && segmentKinds.length > 0 && segmentKinds.every((k) => k === 'line') && coverage >= g.MIN_COVERAGE,
  };
}

function checkCircle(c: Circle, drawn: Drawn, g: typeof REAL_GEOMETRY): CircleCheck {
  const near = (p: Point) => Math.abs(Math.hypot(p.x - c.cx, p.y - c.cy) - c.r) <= g.BAND;
  // One bin per degree, but none shorter than 1 px of the circle: segments
  // are sampled about 1 px apart, so a small circle drawn whole fills every bin.
  const bins = Math.max(8, Math.min(360, Math.floor(2 * Math.PI * c.r)));
  const covered = new Uint8Array(bins);
  const drawnBy = new Set<string>();
  const arcs = new Map<string, number>();
  let ok = true;
  for (const seg of drawn.segments) {
    const on = seg.samples.filter(near);
    if (on.length < 2 || on.length < g.ON_SHARE * seg.samples.length) continue;
    drawnBy.add(`${seg.shapeKind}/${seg.kind}`);
    if (seg.kind !== 'arc') ok = false;
    else arcs.set(seg.shapeId, (arcs.get(seg.shapeId) ?? 0) + 1);
    for (const p of on) {
      const a = Math.atan2(p.y - c.cy, p.x - c.cx);
      covered[Math.min(bins - 1, Math.floor(((a + Math.PI) / (2 * Math.PI)) * bins))] = 1;
    }
  }
  let n = 0;
  for (const v of covered) n += v;
  const coverage = n / bins;
  const arcsPerShape = Math.max(0, ...arcs.values());
  return {
    cx: c.cx,
    cy: c.cy,
    r: c.r,
    drawnBy: [...drawnBy].sort(),
    arcsPerShape,
    coverage,
    pass: ok && drawnBy.size > 0 && arcsPerShape <= g.MAX_ARCS && coverage >= g.MIN_COVERAGE,
  };
}

/** Checks that the result draws the original's straight runs and circles with real geometry. */
export function checkRealGeometry(result: LogoDocument, labels: LabelLayer, options: RealGeometryOptions = {}): RealGeometryReport {
  const f = frameFromLabels(labels);
  const onFrame = labelsOnFrame(f, labels);
  return checkFeatures(result, labels, outlineFeatures(onFrame, f.width, f.height, options), options);
}

/**
 * Checks that the result draws the given straight runs and circles, on the
 * label map's frame, with real geometry: checkRealGeometry's checks, on runs
 * and circles found some other way, such as along the original's own edges.
 */
export function checkFeatures(
  result: LogoDocument,
  labels: LabelLayer,
  features: { runs: readonly { line: Line; t0: number; t1: number }[]; circles: readonly Circle[] },
  options: RealGeometryOptions = {},
): RealGeometryReport {
  const drawn = drawnOnFrame(result, frameFromLabels(labels));
  const g = limitsOf(options).g;
  const straight = features.runs.map((r) => checkRun(r, drawn, g));
  const circles = features.circles.map((c) => checkCircle(c, drawn, g));
  return { straightRuns: straight, circles, pass: straight.every((r) => r.pass) && circles.every((c) => c.pass) };
}
