// The umbrella's "uses real geometry" check: every straight run of the
// original's outlines is drawn by one straight segment with no anchor points
// between its ends (or, where it visibly bows, by one curve, #91), and every
// circle by one circle or at most four arcs, as is a circle's round part that
// runs on into another part (#84). The anchors that count are those
// on the segment drawing the run, and the run must not be split between
// pieces; another shape's corner touching the run doesn't count (#6).
import type { Geometry, LabelLayer, LogoDocument, Point, Segment } from '../model/types.ts';
import { arcToCenter, geometryTransform, pointOnCenterArc } from '../model/geometry.ts';
import { multiply } from '../model/matrix.ts';
import { transformGeometry, typedToPath } from '../model/transform-geometry.ts';
import { frameFromLabels, frameMatrix, labelsOnFrame, type Frame } from './frame.ts';
import { CIRCLE, STRAIGHT_RUN, across, along, circleBin, circleBins, intoPart, offCurve, outlineCircle, roundParts, straightRuns, traceOutlines, type Circle, type Line, type RoundPart } from './outline.ts';

export const REAL_GEOMETRY = {
  /** px: a result segment or anchor this close to a run's line (or a circle) lies on it. */
  BAND: 2,
  /** px: anchors this close to a run's ends belong to its corners, not to the run (phase 0's value). */
  END_MARGIN: 6,
  /**
   * px: how far a point of the map's outline can lie off the edge it follows,
   * half a pixel's step. A run ends at such a point, so where the segment past
   * a run's corner leaves the band is taken this much wider (checkRun). On
   * made-up corners turning 11° to 19°, the run's last point lay up to 0.33 px
   * further off the run's line than the edge drawn exactly.
   */
  OUTLINE_STEP: 0.5,
  /**
   * Degrees: an anchor where the drawing turns less than this is smooth, as
   * where a rounded corner leaves a straight side along it (checkRun). A
   * smooth join drawn so turns not at all but for rounding; the slightest
   * corners the run's corner rule was first made for turn 11°.
   */
  SMOOTH_TURN: 1,
  /** Share of a segment's length that must lie on a run or circle for the segment to count as drawing it; a segment that covers this share of a run counts too. */
  ON_SHARE: 0.5,
  /** Share of a run's or circle's length the result must draw; an outline that goes less far round its circle is no circle (CIRCLE.MIN_COVERAGE). */
  MIN_COVERAGE: CIRCLE.MIN_COVERAGE,
  /**
   * px: a run visibly bows when its middle stands this far off the line
   * between its ends (StraightRun.bow), and may then be drawn as one curve:
   * the smallest offset a drawing at the frame's 1,024 px shows. Under it, a
   * line strays from the run's outline by under 2/3 px, so a line and a
   * curve look the same (#91).
   */
  VISIBLE_BOW: 1,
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
  /** Its direction where it leaves its start and where it arrives at its end, each a unit vector. */
  ends: [Point, Point];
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

/** A segment's direction where it leaves `from` and where it arrives at its end, each a unit vector. */
function segmentEnds(from: Point, seg: Segment): [Point, Point] {
  const unit = (a: Point, b: Point): Point => {
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  };
  if (seg.kind === 'cubic') {
    const lift = Math.hypot(seg.c1.x - from.x, seg.c1.y - from.y) > 1e-9 ? seg.c1 : seg.c2;
    const land = Math.hypot(seg.to.x - seg.c2.x, seg.to.y - seg.c2.y) > 1e-9 ? seg.c2 : seg.c1;
    return [unit(from, lift), unit(land, seg.to)];
  }
  const c = seg.kind === 'arc' ? arcToCenter(from, seg) : null;
  if (!c) return [unit(from, seg.to), unit(from, seg.to)];
  // Along the arc a hair from each end.
  const e = 1e-6 * Math.sign(c.sweepAngle);
  const end = c.startAngle + c.sweepAngle;
  return [unit(from, pointOnCenterArc(c, c.startAngle + e)), unit(pointOnCenterArc(c, end - e), seg.to)];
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
        segments.push({ shapeId: shape.id, shapeKind: g.kind, kind: seg.kind, samples: sampleSegment(at, seg), ends: segmentEnds(at, seg) });
        at = seg.to;
      });
    }
  }
  return { segments, anchors, contours };
}

/** A straight run on the frame: its line, its extent along it, how far it bows and its own curve (StraightRun.bow, .curve). */
export interface MeasuredRun {
  line: Line;
  t0: number;
  t1: number;
  bow: number;
  curve: readonly [Point, Point, Point];
}

export interface StraightRunCheck {
  from: Point;
  to: Point;
  length: number;
  /** px: how far its middle stands off the line between its ends; at VISIBLE_BOW or more, one curve may draw it. */
  bow: number;
  /** Its own curve, at its start, middle and end (StraightRun.curve). */
  curve: readonly [Point, Point, Point];
  /**
   * Result anchor points that break the run: on it, away from its ends (a
   * corner its segment ends at, which the search's run takes in past a slight
   * turn, is one of its ends), and on the outline of the run's segment (the
   * result segment drawing most of it), where that segment doesn't draw the
   * run on both sides of them, or where their own outline carries on along
   * the run on both sides of them. At each, the run is drawn in two pieces.
   */
  anchorsInside: number;
  /**
   * Result anchor points on the run, away from its ends, on another shape's
   * outline where it turns off the run, that the run's segment draws
   * straight across: another shape's corner touching the run, which doesn't
   * break it.
   */
  cornersTouching: number;
  /** Kinds of the result segments drawing the run: lines, or, where it visibly bows, any. */
  segmentKinds: Segment['kind'][];
  /** Share of the run's length (away from its ends) the run's segment draws on its own. */
  coverage: number;
  pass: boolean;
}

export interface CircleCheck {
  cx: number;
  cy: number;
  r: number;
  /** Degrees: how far round its circle it goes: 360 for a whole circle, less for a round part (RoundPart) or a cut circle's arcs added up (CutCircle). */
  sweep: number;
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

/** Whether two runs are one: in line within `band` and 2°, overlapping by more than half the shorter. */
export function sameRun(a: { line: Line; t0: number; t1: number }, b: { line: Line; t0: number; t1: number }, band: number): boolean {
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

/**
 * A circle other parts cut into arcs, such as a round window's inner edge that
 * its cross cuts into four: the circle, and each arc of it the outlines have,
 * placed on it as a round part is (RoundPart.start, .turn).
 */
export interface CutCircle extends Circle {
  arcs: { start: number; turn: number }[];
}

/** A circle to check: a whole circle, a round part of one, or one cut into arcs. */
export type MeasuredCircle = Circle | RoundPart | CutCircle;

/** The stretches of its circle a measured circle has: null for a whole one. */
function stretchesOf(c: MeasuredCircle): readonly { start: number; turn: number }[] | null {
  return 'arcs' in c ? c.arcs : 'turn' in c ? [c] : null;
}

/** Radians: how far round its circle a measured circle goes, its arcs added up. */
function sweepOf(c: MeasuredCircle): number {
  const stretches = stretchesOf(c);
  return stretches ? stretches.reduce((t, s) => t + Math.abs(s.turn), 0) : 2 * Math.PI;
}

/**
 * Adds a circle to a list of them, once: one within `band` of another, in
 * centre and radius, is one circle seen from two shapes (or a round part of
 * it), listed as whichever goes further round.
 */
export function addCircle(circles: MeasuredCircle[], c: MeasuredCircle, band: number): void {
  const k = circles.findIndex((d) => Math.hypot(d.cx - c.cx, d.cy - c.cy) <= band && Math.abs(d.r - c.r) <= band);
  if (k < 0) circles.push(c);
  else if (sweepOf(c) > sweepOf(circles[k]!)) circles[k] = c;
}

/** The straight runs, circles and round parts of a label map's outlines, on the frame, each listed once. */
export function outlineFeatures(
  labels: Uint16Array,
  w: number,
  h: number,
  options: RealGeometryOptions = {},
): { runs: MeasuredRun[]; circles: MeasuredCircle[] } {
  const L = limitsOf(options);
  const band = L.g.BAND;
  const ids = [...new Set(labels)].filter((l) => l !== 0);
  const runs: MeasuredRun[] = [];
  const circles: MeasuredCircle[] = [];
  for (const l of ids) {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) mask[i] = labels[i] === l ? 1 : 0;
    for (const outline of traceOutlines(mask, w, h)) {
      const c = outlineCircle(outline, L.circle);
      if (c) addCircle(circles, c, band);
      else {
        const own = straightRuns(outline, L.run);
        for (const part of roundParts(outline, L.circle, own)) addCircle(circles, part, band);
        for (const run of own) {
          const r = { line: run.line, t0: run.t0, t1: run.t1, bow: run.bow, curve: run.curve };
          // One run seen from two shapes is listed once, as the longer: a
          // shape's long edge with a short one standing on part of it is checked whole.
          const k = runs.findIndex((q) => sameRun(q, r, band));
          if (k < 0) runs.push(r);
          else if (r.t1 - r.t0 > runs[k]!.t1 - runs[k]!.t0) runs[k] = r;
        }
      }
    }
  }
  return { runs, circles };
}

/** A result segment drawing a run: whose it is, where along the run it lies, and how much of the run it draws. */
interface RunPiece {
  /** The segment's index in the drawing. */
  seg: number;
  shapeId: string;
  kind: Segment['kind'];
  lo: number;
  hi: number;
  coverage: number;
  /** The 1 px bins along the run it draws (checkRunNear). */
  bins: Uint8Array;
}

/**
 * A run's check. A run is judged along its line, within BAND of it. One that
 * visibly bows and fails there is judged along its own curve instead, within
 * BAND of that, as a curve drawing it follows the curve up to 2 px off the
 * line. Only then: a thin sliver's far side can lie within BAND of a bowed
 * run's curve though not of its line, and would break a run its line draws whole.
 */
function checkRun(run: MeasuredRun, drawn: Drawn, g: typeof REAL_GEOMETRY): { check: StraightRunCheck; own: number | undefined } {
  const alongLine = checkRunNear(run, drawn, g, (p) => Math.abs(across(run.line, p)) <= g.BAND);
  if (run.bow < g.VISIBLE_BOW || alongLine.check.pass) return alongLine;
  return checkRunNear(run, drawn, g, (p) => Math.abs(offCurve(run.line, run.curve, p)) <= g.BAND);
}

/** A run's check, with `near` saying which points lie on it, away from where along it they lie; and the segment drawing most of it (`own`). */
function checkRunNear(run: MeasuredRun, drawn: Drawn, g: typeof REAL_GEOMETRY, near: (p: Point) => boolean): { check: StraightRunCheck; own: number | undefined } {
  const { line, t0, t1 } = run;
  const m = g.END_MARGIN;
  const onLine = (p: Point) => {
    const t = along(line, p);
    return near(p) && t >= t0 - g.BAND && t <= t1 + g.BAND;
  };
  // The segments that draw the run: at least ON_SHARE of each lies on it, or
  // it covers at least ON_SHARE of the run, as a line drawn along the whole
  // of a straight edge does a run the search reports as part of that edge.
  // Coverage is counted in 1 px bins between the run's end margins.
  const inner = Math.max(1, Math.ceil(t1 - t0 - 2 * m));
  const pieces: RunPiece[] = [];
  const pieceOf = new Map<number, RunPiece>();
  for (const [i, seg] of drawn.segments.entries()) {
    const ts = seg.samples.filter(onLine).map((p) => along(line, p));
    if (ts.length < 2) continue;
    const covered = new Uint8Array(inner);
    let lo = Infinity;
    let hi = -Infinity;
    // Each bin a sample on the run lies in, and those between two neighbouring
    // samples on it: a curve's samples, about 1 px apart on average, spread
    // further where it moves faster.
    const bin = (t: number) => Math.floor(t - (t0 + m));
    let last: number | null = null;
    for (const p of seg.samples) {
      if (!onLine(p)) {
        last = null;
        continue;
      }
      const t = along(line, p);
      lo = Math.min(lo, t);
      hi = Math.max(hi, t);
      const [a, b] = last === null ? [bin(t), bin(t)] : [Math.min(bin(last), bin(t)), Math.max(bin(last), bin(t))];
      for (let k = Math.max(0, a); k <= Math.min(inner - 1, b); k++) covered[k] = 1;
      last = t;
    }
    let c = 0;
    for (const v of covered) c += v;
    if (ts.length < g.ON_SHARE * seg.samples.length && c / inner < g.ON_SHARE) continue;
    const piece = { seg: i, shapeId: seg.shapeId, kind: seg.kind, lo, hi, coverage: c / inner, bins: covered };
    pieces.push(piece);
    pieceOf.set(i, piece);
  }
  // #1 asks for one segment per run: the run's segment is the one drawing most of it.
  const own = pieces.reduce<RunPiece | undefined>((best, p) => (!best || p.coverage > best.coverage ? p : best), undefined);
  // An anchor where the run's segment ends and the outline turns off the run
  // is the run's corner, though the search reported the run's end past it:
  // past a corner that turns little, the next side stays within the band for
  // some way, and past a rounded corner that leaves the run along it, the
  // corner's own curve does. It is the corner when the segment on its other
  // side leaves the band (OUTLINE_STEP wider) no nearer it than the run's
  // reported end lies: a piece drawn almost in line with the run never leaves
  // it, and a corner drawn short of where the edge turns leaves it too soon.
  // Where the drawing turns nowhere at the anchor (SMOOTH_TURN), the band is
  // taken OUTLINE_STEP wider again: a curve leaving the run along it parts
  // from the run's line so slowly that a fraction of a pixel across moves
  // where it leaves the band several pixels along, and a curve fitted to the
  // outline's pixel steps can lie as far to one side of the edge as they do.
  const isCorner = (a: DrawnAnchor) => {
    if (!own) return false;
    const c = drawn.contours[a.contour]!;
    const n = c.segments.length;
    const before = a.index > 0 ? c.segments[a.index - 1] : c.closed ? c.segments[n - 1] : undefined;
    const after = a.index < n ? c.segments[a.index] : undefined;
    const other = before === own.seg ? after : after === own.seg ? before : undefined;
    if (other === undefined) return false;
    // The other segment's samples, from the anchor outward.
    const s = drawn.segments[other]!.samples;
    const out = other === after ? s : [...s].reverse();
    const [arrive, leave] = [drawn.segments[before!]!.ends[1], drawn.segments[after!]!.ends[0]];
    const smooth = arrive.x * leave.x + arrive.y * leave.y >= Math.cos((g.SMOOTH_TURN * Math.PI) / 180);
    const edge = g.BAND + g.OUTLINE_STEP * (smooth ? 2 : 1);
    for (let i = 1; i < out.length; i++) {
      const d = Math.abs(across(line, out[i]!));
      if (d <= edge) continue;
      // Where it crosses the band's edge, between this sample and the last.
      const d0 = Math.abs(across(line, out[i - 1]!));
      const f = d0 < edge ? (edge - d0) / (d - d0) : 0;
      const leaves = along(line, out[i - 1]!) + f * (along(line, out[i]!) - along(line, out[i - 1]!));
      return leaves > along(line, a.at) ? t1 <= leaves : t0 >= leaves;
    }
    return false;
  };
  const onRun = drawn.anchors.filter((a) => {
    const t = along(line, a.at);
    return near(a.at) && t > t0 + m && t < t1 - m && !isCorner(a);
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
  // Coverage is counted up to a corner the run's segment ends at (isCorner):
  // past it, the next side draws the run's last stretch within its band.
  let coverage = 0;
  if (own) {
    const bins = Uint8Array.from(own.bins);
    for (const a of drawn.anchors) {
      if (!isCorner(a)) continue;
      const t = along(line, a.at);
      const k = Math.floor(t - (t0 + m));
      if (t >= (own.lo + own.hi) / 2) bins.fill(1, Math.max(0, k));
      else bins.fill(1, 0, Math.max(0, k + 1));
    }
    coverage = bins.reduce((n, v) => n + v, 0) / inner;
  }
  const segmentKinds = [...new Set(pieces.map((p) => p.kind))].sort();
  // #1: one line, or, where the run visibly bows, one curve; one segment either way.
  const kindsOk = run.bow >= g.VISIBLE_BOW || segmentKinds.every((k) => k === 'line');
  const pt = (t: number): Point => ({ x: line.cx + line.dx * t, y: line.cy + line.dy * t });
  const check = {
    from: pt(t0),
    to: pt(t1),
    length: t1 - t0,
    bow: run.bow,
    curve: run.curve,
    anchorsInside,
    cornersTouching,
    segmentKinds,
    coverage,
    pass: anchorsInside === 0 && segmentKinds.length > 0 && kindsOk && coverage >= g.MIN_COVERAGE,
  };
  return { check, own: own?.seg };
}

/**
 * A circle's check. A round part is judged on its own stretch of the circle,
 * and a cut circle on its arcs: the segments drawing it are those with
 * ON_SHARE of their samples on the circle within those stretches, and its
 * coverage is counted there, END_MARGIN px at each end left out, where it
 * joins the next part (as a run's corners are). Arcs per shape are counted
 * over the whole circle, so a cut circle's arcs are all one circle's.
 */
function checkCircle(c: MeasuredCircle, drawn: Drawn, g: typeof REAL_GEOMETRY, sides: ReadonlySet<number> = new Set()): CircleCheck {
  const sweep = sweepOf(c);
  const stretches = stretchesOf(c);
  const within = (a: number, margin: number) => !stretches || stretches.some((s) => intoPart(s, a) >= margin && intoPart(s, a) <= Math.abs(s.turn) - margin);
  const angle = (p: Point) => Math.atan2(p.y - c.cy, p.x - c.cx);
  const margin = stretches ? g.END_MARGIN / c.r : 0;
  const near = (p: Point) => Math.abs(Math.hypot(p.x - c.cx, p.y - c.cy) - c.r) <= g.BAND && within(angle(p), 0);
  // Segments are sampled about 1 px apart, so a small circle drawn whole fills every bin.
  const bins = circleBins(c.r);
  const counted = Array.from({ length: bins }, (_, b) => within(-Math.PI + (2 * Math.PI * (b + 0.5)) / bins, margin));
  const covered = new Uint8Array(bins);
  const drawnBy = new Set<string>();
  const arcs = new Map<string, number>();
  let ok = true;
  for (const seg of drawn.segments.filter((_, i) => !sides.has(i))) {
    const on = seg.samples.filter(near);
    if (on.length < 2 || on.length < g.ON_SHARE * seg.samples.length) continue;
    drawnBy.add(`${seg.shapeKind}/${seg.kind}`);
    if (seg.kind !== 'arc') ok = false;
    else arcs.set(seg.shapeId, (arcs.get(seg.shapeId) ?? 0) + 1);
    for (const p of on) covered[circleBin(c, p, bins)] = 1;
  }
  let n = 0;
  let of = 0;
  covered.forEach((v, b) => {
    if (counted[b]) {
      n += v;
      of++;
    }
  });
  const coverage = n / of;
  const arcsPerShape = Math.max(0, ...arcs.values());
  return {
    cx: c.cx,
    cy: c.cy,
    r: c.r,
    sweep: (sweep * 180) / Math.PI,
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
 * and circles found some other way, such as along the original's own edges,
 * and on circles cut into arcs (CutCircle), which checkRealGeometry's own
 * search doesn't find.
 */
export function checkFeatures(
  result: LogoDocument,
  labels: LabelLayer,
  features: { runs: readonly MeasuredRun[]; circles: readonly MeasuredCircle[] },
  options: RealGeometryOptions = {},
): RealGeometryReport {
  const drawn = drawnOnFrame(result, frameFromLabels(labels));
  const g = limitsOf(options).g;
  const runs = features.runs.map((r) => checkRun(r, drawn, g));
  const straight = runs.map((r) => r.check);
  // The line each run is drawn by (its own segment) is a straight side: where it touches a circle, within the band along it, it doesn't draw that circle.
  const sides = new Set(runs.flatMap((r) => (r.own !== undefined && drawn.segments[r.own]!.kind === 'line' ? [r.own] : [])));
  const circles = features.circles.map((c) => checkCircle(c, drawn, g, sides));
  return { straightRuns: straight, circles, pass: straight.every((r) => r.pass) && circles.every((c) => c.pass) };
}
