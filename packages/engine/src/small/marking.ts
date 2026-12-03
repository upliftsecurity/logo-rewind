// Candidate marking for refinement (docs/SMALL-SIZES.md, "Refinement"): at
// sizes the measuring frame can't decide alone, the frame pixels whose thin
// parts and gaps are decided again at MIN_ANALYSIS per target px.
//
// Two markings, both on the measuring frame:
// - from the outlines, everything outlines bound, without reading the frame:
//   pairs of outline points under d apart, corners, tight bends and steep
//   fades;
// - from the frame, for gentle fades: the grayscale top-hat of its alpha.
import type { Color, Gradient, LogoDocument, Matrix, Paint, Point, Segment } from '../model/types.ts';
import { arcToCenter, geometryTransform, type CenterArc } from '../model/geometry.ts';
import { typedToPath, transformGeometry } from '../model/transform-geometry.ts';
import { ownGradientToLogoSpace } from '../model/gradient.ts';
import { applyToPoint, invert, multiply } from '../model/matrix.ts';
import { distanceTransform } from '../measure/raster-ops.ts';
import { viewSvg } from '../measure/render.ts';
import { isBackgroundLike, paintGradient } from './backdrop.ts';
import { closeOctagon, openOctagon } from './morphology.ts';
import { renderCutOut } from './render.ts';
import type { VersionContext } from './check.ts';
import { withoutGlows } from '../model/glow.ts';

export const MARKING = {
  /** Outline is flattened to within this share of a target px. */
  FLATNESS: 1 / 128,
  /** Two outline points on one subpath are a pair when the outline between them, the shorter way, is over this many times their distance. */
  ARC_RATIO: 1.15,
  /** Corners turning more than this, in degrees, are marked. */
  CORNER: 5,
  /** Steep fades: stops closer than the larger of d and this many frame px. */
  FADE_FRAME_PX: 3,
  /** The top-hat's octagon holds the disc of the limit plus this many frame px across. */
  TOP_HAT_FRAME_PX: 3,
  /** Outline more than this many analysis px inside an opaque shape drawn above bounds nothing drawn. */
  HIDDEN: 2,
};

/** The numbers marking works with at one side, in frame px. */
export interface MarkingScale {
  /** Frame px per target px. */
  perTarget: number;
  /** Frame px per analysis px. */
  perAnalysis: number;
  /** The limit plus 2 analysis px (the raster's own error). */
  d: number;
}

export function markingScale(frame: number, side: number, analysisPerTarget: number): MarkingScale {
  const perTarget = frame / side;
  const perAnalysis = perTarget / analysisPerTarget;
  return { perTarget, perAnalysis, d: perTarget + 2 * perAnalysis };
}

// ---------------------------------------------------------------------------
// Outlines on the frame

interface Polyline {
  shape: number;
  /** x, y pairs, in frame px; closed polylines end where they start. */
  xy: number[];
  closed: boolean;
}

interface OutlineFeatures {
  polylines: Polyline[];
  /** Corners turning more than MARKING.CORNER, and points on bends of radius under d / 2, each with its shape. */
  seeds: Array<Point & { shape: number }>;
}

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const len = (v: Point) => Math.hypot(v.x, v.y);

function cubicAt(p0: Point, c1: Point, c2: Point, p3: Point, t: number): Point {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return { x: a * p0.x + b * c1.x + c * c2.x + d * p3.x, y: a * p0.y + b * c1.y + c * c2.y + d * p3.y };
}

/** A cubic's first and second derivatives at t. */
function cubicDerivatives(p0: Point, c1: Point, c2: Point, p3: Point, t: number): [Point, Point] {
  const mt = 1 - t;
  const d1 = {
    x: 3 * mt * mt * (c1.x - p0.x) + 6 * mt * t * (c2.x - c1.x) + 3 * t * t * (p3.x - c2.x),
    y: 3 * mt * mt * (c1.y - p0.y) + 6 * mt * t * (c2.y - c1.y) + 3 * t * t * (p3.y - c2.y),
  };
  const d2 = {
    x: 6 * mt * (c2.x - 2 * c1.x + p0.x) + 6 * t * (p3.x - 2 * c2.x + c1.x),
    y: 6 * mt * (c2.y - 2 * c1.y + p0.y) + 6 * t * (p3.y - 2 * c2.y + c1.y),
  };
  return [d1, d2];
}

/** Flattens a cubic to within `tol`, by halving until the control points are that close to the chord. */
function flattenCubic(p0: Point, c1: Point, c2: Point, p3: Point, tol: number, out: number[], depth = 0): void {
  const chord = sub(p3, p0);
  const l = len(chord);
  const dist = (p: Point) => (l > 1e-12 ? Math.abs(chord.x * (p.y - p0.y) - chord.y * (p.x - p0.x)) / l : len(sub(p, p0)));
  if (depth >= 24 || Math.max(dist(c1), dist(c2)) * 0.75 <= tol) {
    out.push(p3.x, p3.y);
    return;
  }
  const m = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const p01 = m(p0, c1);
  const p12 = m(c1, c2);
  const p23 = m(c2, p3);
  const p012 = m(p01, p12);
  const p123 = m(p12, p23);
  const mid = m(p012, p123);
  flattenCubic(p0, p01, p012, mid, tol, out, depth + 1);
  flattenCubic(mid, p123, p23, p3, tol, out, depth + 1);
}

function arcPoint(a: CenterArc, angle: number): Point {
  const phi = (a.rotation * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: a.cx + a.rx * c * Math.cos(phi) - a.ry * s * Math.sin(phi),
    y: a.cy + a.rx * c * Math.sin(phi) + a.ry * s * Math.cos(phi),
  };
}

/** The arc's direction of travel at `angle`. */
function arcTangent(a: CenterArc, angle: number): Point {
  const phi = (a.rotation * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = a.sweepAngle >= 0 ? 1 : -1;
  return { x: k * (-a.rx * s * Math.cos(phi) - a.ry * c * Math.sin(phi)), y: k * (-a.rx * s * Math.sin(phi) + a.ry * c * Math.cos(phi)) };
}

/** An ellipse's radius of curvature at parameter `angle`. */
function arcRadius(a: CenterArc, angle: number): number {
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  return (a.rx * a.rx * s * s + a.ry * a.ry * c * c) ** 1.5 / (a.rx * a.ry);
}

/** A segment's directions of travel where it starts and where it ends; null for a segment of no length. */
function segmentTangents(from: Point, seg: Segment): [Point, Point] | null {
  if (seg.kind === 'line') {
    const v = sub(seg.to, from);
    return len(v) > 1e-9 ? [v, v] : null;
  }
  if (seg.kind === 'cubic') {
    const pick = (cands: Point[]) => cands.find((v) => len(v) > 1e-9) ?? null;
    const start = pick([sub(seg.c1, from), sub(seg.c2, from), sub(seg.to, from)]);
    const end = pick([sub(seg.to, seg.c2), sub(seg.to, seg.c1), sub(seg.to, from)]);
    return start && end ? [start, end] : null;
  }
  const arc = arcToCenter(from, seg);
  if (!arc) {
    const v = sub(seg.to, from);
    return len(v) > 1e-9 ? [v, v] : null;
  }
  return [arcTangent(arc, arc.startAngle), arcTangent(arc, arc.startAngle + arc.sweepAngle)];
}

function turnDegrees(a: Point, b: Point): number {
  const cross = a.x * b.y - a.y * b.x;
  const dot = a.x * b.x + a.y * b.y;
  return Math.abs((Math.atan2(cross, dot) * 180) / Math.PI);
}

/** Every shape's outline on the frame, flattened, with its corners and tight bends. */
function outlineFeatures(doc: LogoDocument, toFrame: Matrix, s: MarkingScale): OutlineFeatures {
  const tol = MARKING.FLATNESS * s.perTarget;
  const bendRadius = s.d / 2;
  const polylines: Polyline[] = [];
  const seeds: Array<Point & { shape: number }> = [];
  doc.shapes.forEach((shape, index) => {
    const seed = (p: Point) => seeds.push({ x: p.x, y: p.y, shape: index });
    const path = transformGeometry(typedToPath(shape.geometry), multiply(toFrame, geometryTransform(shape.geometry)));
    if (path.kind !== 'path') throw new Error('A path stays a path under any transform');
    for (const contour of path.contours) {
      const segments: Segment[] = [...contour.segments];
      const last = segments.length ? segments[segments.length - 1]!.to : contour.start;
      if (contour.closed && (last.x !== contour.start.x || last.y !== contour.start.y)) segments.push({ kind: 'line', to: contour.start });
      const xy = [contour.start.x, contour.start.y];
      const tangents: Array<[Point, Point] | null> = [];
      let at = contour.start;
      for (const seg of segments) {
        tangents.push(segmentTangents(at, seg));
        if (seg.kind === 'line') xy.push(seg.to.x, seg.to.y);
        else if (seg.kind === 'cubic') {
          flattenCubic(at, seg.c1, seg.c2, seg.to, tol, xy);
          // Tight bends, and cusps (no speed): sampled finely along the curve.
          const steps = Math.max(8, Math.ceil((len(sub(seg.c1, at)) + len(sub(seg.c2, seg.c1)) + len(sub(seg.to, seg.c2))) / (bendRadius / 4)));
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const [d1, d2] = cubicDerivatives(at, seg.c1, seg.c2, seg.to, t);
            const speed = len(d1);
            const cross = Math.abs(d1.x * d2.y - d1.y * d2.x);
            if (speed < 1e-9 || speed ** 3 < bendRadius * cross) seed(cubicAt(at, seg.c1, seg.c2, seg.to, t));
          }
        } else {
          const arc = arcToCenter(at, seg);
          if (!arc) xy.push(seg.to.x, seg.to.y);
          else {
            const r = Math.max(arc.rx, arc.ry);
            const step = r > tol ? 2 * Math.acos(1 - tol / r) : Math.PI / 4;
            const n = Math.max(1, Math.ceil(Math.abs(arc.sweepAngle) / step));
            for (let i = 1; i <= n; i++) {
              const p = i === n ? seg.to : arcPoint(arc, arc.startAngle + (arc.sweepAngle * i) / n);
              xy.push(p.x, p.y);
            }
            const fine = Math.max(8, Math.ceil((Math.abs(arc.sweepAngle) * r) / (bendRadius / 4)));
            for (let i = 0; i <= fine; i++) {
              const angle = arc.startAngle + (arc.sweepAngle * i) / fine;
              if (arcRadius(arc, angle) < bendRadius) seed(arcPoint(arc, angle));
            }
          }
        }
        at = seg.to;
      }
      // Corners: where one segment's direction of travel turns into the next's.
      const n = tangents.length;
      const ends = segments.map((seg) => seg.to);
      for (let i = 0; i < n; i++) {
        const j = i + 1 < n ? i + 1 : contour.closed ? 0 : -1;
        if (j < 0) break;
        // Skip segments of no length, to the next that has one.
        const a = tangents[i];
        let k = j;
        let b = tangents[k];
        for (let tries = 0; !b && tries < n; tries++) {
          k = k + 1 < n ? k + 1 : contour.closed ? 0 : -1;
          if (k < 0) break;
          b = tangents[k];
        }
        if (a && b && turnDegrees(a[1], b[0]) > MARKING.CORNER) seed(ends[i]!);
      }
      if (!contour.closed && n) {
        // An open subpath's ends are where SVG's fill closes it with a line.
        seed(contour.start);
        seed(ends[n - 1]!);
      }
      polylines.push({ shape: index, xy, closed: contour.closed });
    }
  });
  return { polylines, seeds };
}

// ---------------------------------------------------------------------------
// Outline hidden under opaque shapes drawn above

/** A shape's outline as edges, bucketed by frame row, for winding and distance tests. */
interface EdgeIndex {
  shape: number;
  evenOdd: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  edges: Float64Array;
  rows: Map<number, number[]>;
}

function edgeIndex(shape: number, evenOdd: boolean, polylines: Polyline[]): EdgeIndex {
  const list: number[] = [];
  for (const p of polylines) {
    const xy = p.xy;
    for (let i = 0; i + 3 < xy.length; i += 2) list.push(xy[i]!, xy[i + 1]!, xy[i + 2]!, xy[i + 3]!);
    // SVG fills an open subpath as if closed.
    if (!p.closed && xy.length >= 4) list.push(xy[xy.length - 2]!, xy[xy.length - 1]!, xy[0]!, xy[1]!);
  }
  const edges = new Float64Array(list);
  const rows = new Map<number, number[]>();
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let e = 0; e < edges.length / 4; e++) {
    const ay = edges[e * 4 + 1]!;
    const by = edges[e * 4 + 3]!;
    x0 = Math.min(x0, edges[e * 4]!, edges[e * 4 + 2]!);
    x1 = Math.max(x1, edges[e * 4]!, edges[e * 4 + 2]!);
    y0 = Math.min(y0, ay, by);
    y1 = Math.max(y1, ay, by);
    for (let r = Math.floor(Math.min(ay, by)); r <= Math.floor(Math.max(ay, by)); r++) {
      let bucket = rows.get(r);
      if (!bucket) rows.set(r, (bucket = []));
      bucket.push(e);
    }
  }
  return { shape, evenOdd, x0, y0, x1, y1, edges, rows };
}

/** Whether p is inside the shape and more than `depth` frame px from its outline. */
function deepInside(ix: EdgeIndex, p: Point, depth: number): boolean {
  if (p.x < ix.x0 + depth || p.x > ix.x1 - depth || p.y < ix.y0 + depth || p.y > ix.y1 - depth) return false;
  const e = ix.edges;
  let winding = 0;
  for (const k of ix.rows.get(Math.floor(p.y)) ?? []) {
    const ax = e[k * 4]!;
    const ay = e[k * 4 + 1]!;
    const bx = e[k * 4 + 2]!;
    const by = e[k * 4 + 3]!;
    const cross = (bx - ax) * (p.y - ay) - (p.x - ax) * (by - ay);
    if (ay <= p.y && by > p.y && cross > 0) winding++;
    else if (by <= p.y && ay > p.y && cross < 0) winding--;
  }
  const inside = ix.evenOdd ? (winding & 1) === 1 : winding !== 0;
  if (!inside) return false;
  const seen = new Set<number>();
  for (let r = Math.floor(p.y - depth); r <= Math.floor(p.y + depth); r++) {
    for (const k of ix.rows.get(r) ?? []) {
      if (seen.has(k)) continue;
      seen.add(k);
      const ax = e[k * 4]!;
      const ay = e[k * 4 + 1]!;
      const dx = e[k * 4 + 2]! - ax;
      const dy = e[k * 4 + 3]! - ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.min(1, Math.max(0, ((p.x - ax) * dx + (p.y - ay) * dy) / l2)) : 0;
      if (Math.hypot(ax + t * dx - p.x, ay + t * dy - p.y) <= depth) return false;
    }
  }
  return true;
}

/** Whether a paint draws fully opaque everywhere. */
function opaquePaint(doc: LogoDocument, paint: Paint): boolean {
  const g = paintGradient(doc, paint);
  if (g) return g.stops.every((s) => s.opacity >= 1);
  return paint.kind === 'solid' && paint.opacity >= 1;
}

// ---------------------------------------------------------------------------
// Marking

/** A frame-sized mask with every pixel within `r` frame px of a seed point set. */
function markAround(points: Point[], frame: number, r: number): Uint8Array {
  const seed = new Uint8Array(frame * frame);
  let any = false;
  for (const p of points) {
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    if (x < -r || y < -r || x >= frame + r || y >= frame + r) continue;
    seed[Math.min(frame - 1, Math.max(0, y)) * frame + Math.min(frame - 1, Math.max(0, x))] = 1;
    any = true;
  }
  const out = new Uint8Array(frame * frame);
  if (!any) return out;
  // Seeds pulled in from outside the frame only reach less far, so marking
  // them from the frame's edge marks at least what they would.
  const dist = distanceTransform(seed, frame, frame);
  // A seed pixel's centre is within half a diagonal of its point.
  for (let i = 0; i < out.length; i++) out[i] = dist[i]! <= r + Math.SQRT1_2 ? 1 : 0;
  return out;
}

/** The transform from document units to frame px. */
function frameMatrixOf(ctx: VersionContext, frame: number): Matrix {
  const k = frame / ctx.viewBox.width;
  return [k, 0, 0, k, -ctx.viewBox.x * k, -ctx.viewBox.y * k];
}

/**
 * Marking from the outlines: pairs, corners, tight bends. A pair is two
 * outline points under d apart, on different shapes or subpaths, or on one
 * subpath when the outline between them, the shorter way, is over ARC_RATIO
 * times their distance. Outline more than HIDDEN analysis px inside an
 * opaque shape drawn above is skipped. Every frame pixel within d of a
 * paired point, a corner or a bend is marked: that holds every pixel within
 * d of both points of each pair.
 */
export function markOutlines(ctx: VersionContext, frame: number, s: MarkingScale): Uint8Array {
  const doc = ctx.doc;
  const toFrame = frameMatrixOf(ctx, frame);
  const { polylines, seeds } = outlineFeatures(doc, toFrame, s);
  // Opaque shapes, for hiding the outline of shapes under them.
  const order = doc.shapes.map((sh) => sh.order);
  const byShape = new Map<number, Polyline[]>();
  for (const p of polylines) {
    let list = byShape.get(p.shape);
    if (!list) byShape.set(p.shape, (list = []));
    list.push(p);
  }
  const opaque: EdgeIndex[] = [];
  doc.shapes.forEach((sh, i) => {
    if (!opaquePaint(doc, sh.paint)) return;
    const evenOdd = sh.geometry.kind === 'path' && sh.geometry.fillRule === 'evenodd';
    opaque.push(edgeIndex(i, evenOdd, byShape.get(i) ?? []));
  });
  const depth = MARKING.HIDDEN * s.perAnalysis;
  const hidden = (shape: number, p: Point) => opaque.some((ix) => order[ix.shape]! > order[shape]! && deepInside(ix, p, depth));
  // Points along every outline at most h apart, with their place along it.
  const h = s.d / 4;
  const px: number[] = [];
  const py: number[] = [];
  const pShape: number[] = [];
  const pLine: number[] = [];
  const pAt: number[] = [];
  const lineLength: number[] = [];
  polylines.forEach((pl, li) => {
    const xy = pl.xy;
    let along = 0;
    const visit = (x: number, y: number, at: number) => {
      if (x < -s.d || y < -s.d || x > frame + s.d || y > frame + s.d) return;
      if (hidden(pl.shape, { x, y })) return;
      px.push(x);
      py.push(y);
      pShape.push(pl.shape);
      pLine.push(li);
      pAt.push(at);
    };
    visit(xy[0]!, xy[1]!, 0);
    for (let i = 0; i + 3 < xy.length; i += 2) {
      const ax = xy[i]!;
      const ay = xy[i + 1]!;
      const l = Math.hypot(xy[i + 2]! - ax, xy[i + 3]! - ay);
      const n = Math.max(1, Math.ceil(l / h));
      for (let k = 1; k <= n; k++) visit(ax + ((xy[i + 2]! - ax) * k) / n, ay + ((xy[i + 3]! - ay) * k) / n, along + (l * k) / n);
      along += l;
    }
    lineLength.push(along);
  });
  // Pairs, found through a grid of cells d + h across.
  const reachPair = s.d + h;
  const cell = reachPair;
  const grid = new Map<number, number[]>();
  const cellKey = (cx: number, cy: number) => (cy + 1024) * 65536 + (cx + 1024);
  for (let i = 0; i < px.length; i++) {
    const k = cellKey(Math.floor(px[i]! / cell), Math.floor(py[i]! / cell));
    let list = grid.get(k);
    if (!list) grid.set(k, (list = []));
    list.push(i);
  }
  const paired = new Uint8Array(px.length);
  for (let i = 0; i < px.length; i++) {
    const cx = Math.floor(px[i]! / cell);
    const cy = Math.floor(py[i]! / cell);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const j of grid.get(cellKey(cx + dx, cy + dy)) ?? []) {
          if (j <= i || (paired[i] && paired[j])) continue;
          const dist = Math.hypot(px[j]! - px[i]!, py[j]! - py[i]!);
          if (dist >= reachPair) continue;
          let pair = pShape[i] !== pShape[j] || pLine[i] !== pLine[j];
          if (!pair) {
            let arc = Math.abs(pAt[i]! - pAt[j]!);
            if (polylines[pLine[i]!]!.closed) arc = Math.min(arc, lineLength[pLine[i]!]! - arc);
            pair = arc > MARKING.ARC_RATIO * dist;
          }
          if (pair) {
            paired[i] = 1;
            paired[j] = 1;
          }
        }
      }
    }
  }
  const marks: Point[] = [];
  for (let i = 0; i < px.length; i++) if (paired[i]) marks.push({ x: px[i]!, y: py[i]! });
  // Corners and bends hidden under opaque shapes drawn above bound nothing drawn either.
  for (const p of seeds) if (!hidden(p.shape, p)) marks.push(p);
  return markAround(marks, frame, s.d + h / 2);
}

/** A gradient's offset at a point of the document, and how fast it changes (offset per document unit, at its fastest). */
function gradientField(g: Gradient): { at: (p: Point) => number; steepest: number } {
  const t = g.transform ?? ([1, 0, 0, 1, 0, 0] as Matrix);
  const inv = invert(t);
  // The smallest stretch the transform gives any direction: the fastest change.
  const [a, b, c, d] = t;
  const p = a * a + b * b + c * c + d * d;
  const q = Math.abs(a * d - b * c);
  const sMin = Math.sqrt(Math.max(0, (p - Math.sqrt(Math.max(0, p * p - 4 * q * q))) / 2));
  if (g.kind === 'linear') {
    const dx = g.x2 - g.x1;
    const dy = g.y2 - g.y1;
    const l2 = dx * dx + dy * dy || 1;
    return {
      at: (pt) => {
        const u = applyToPoint(inv, pt);
        return ((u.x - g.x1) * dx + (u.y - g.y1) * dy) / l2;
      },
      steepest: 1 / (Math.sqrt(l2) * (sMin || 1e-12)),
    };
  }
  return {
    at: (pt) => {
      const u = applyToPoint(inv, pt);
      return Math.hypot(u.x - g.cx, u.y - g.cy) / g.r;
    },
    steepest: 1 / (g.r * (sMin || 1e-12)),
  };
}

/**
 * Marking for steep fades: a gradient whose cut-out alpha changes (its stops
 * differ in opacity, or one is background-like and the other not) between two
 * stops closer than the larger of d and FADE_FRAME_PX frame px. Every frame
 * pixel within d of the part of its shape where it changes is marked.
 */
export async function markSteepFades(ctx: VersionContext, frame: number, s: MarkingScale): Promise<Uint8Array> {
  const out = new Uint8Array(frame * frame);
  const doc = ctx.doc;
  const bg: Color | null = ctx.docs.background;
  const k = frame / ctx.viewBox.width;
  const close = Math.max(s.d, MARKING.FADE_FRAME_PX);
  const bands: Point[] = [];
  for (const shape of doc.shapes) {
    let g = paintGradient(doc, shape.paint);
    if (!g) continue;
    if (shape.paint.kind === 'gradient') g = ownGradientToLogoSpace(shape.geometry, g);
    const field = gradientField(g);
    const steep: Array<[number, number]> = [];
    for (let i = 0; i + 1 < g.stops.length; i++) {
      const a = g.stops[i]!;
      const b = g.stops[i + 1]!;
      const changes = a.opacity !== b.opacity || (bg !== null && isBackgroundLike(a.color, bg) !== isBackgroundLike(b.color, bg));
      if (!changes) continue;
      const apart = ((b.offset - a.offset) / field.steepest) * k;
      if (apart < close) steep.push([a.offset, b.offset]);
    }
    if (!steep.length) continue;
    // Where the shape is drawn on the frame.
    const alone: LogoDocument = { ...withoutGlows(doc), gradients: [], shapes: [{ ...shape, paint: { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 } }] };
    const area = { x: ctx.viewBox.x, y: ctx.viewBox.y, width: ctx.viewBox.width, height: ctx.viewBox.height };
    const sil = await ctx.rasterizer.rasterize(viewSvg(alone, area), frame, frame);
    // A pixel holds offsets within half a diagonal's change of its centre's.
    const slack = (field.steepest * Math.SQRT1_2) / k;
    for (let y = 0; y < frame; y++) {
      for (let x = 0; x < frame; x++) {
        if (!sil.data[(y * frame + x) * 4 + 3]) continue;
        const t = field.at({ x: ctx.viewBox.x + (x + 0.5) / k, y: ctx.viewBox.y + (y + 0.5) / k });
        if (steep.some(([o0, o1]) => t >= o0 - slack && t <= o1 + slack)) bands.push({ x: x + 0.5, y: y + 0.5 });
      }
    }
  }
  if (bands.length) out.set(markAround(bands, frame, s.d));
  return out;
}

/**
 * Marking from the frame, for fades: the grayscale top-hat. An opening of the
 * frame's alpha by an octagon holding the disc of the limit plus
 * TOP_HAT_FRAME_PX frame px across removes every part thinner than that, at
 * whatever level it stands out; a pixel the opening lowers by one alpha level
 * or more is marked. Gaps the same, by a closing; outside the frame counts as
 * alpha 0.
 */
export function markTopHat(alpha: Uint8ClampedArray, frame: number, s: MarkingScale): Uint8Array {
  const radius = (s.perTarget + MARKING.TOP_HAT_FRAME_PX) / 2;
  const pad = Math.ceil(radius) + 2;
  const w = frame + 2 * pad;
  const src = new Float32Array(w * w);
  for (let y = 0; y < frame; y++) for (let x = 0; x < frame; x++) src[(y + pad) * w + x + pad] = alpha[y * frame + x]!;
  const opened = openOctagon(src, w, w, radius, 0);
  const closed = closeOctagon(src, w, w, radius, 0);
  const out = new Uint8Array(frame * frame);
  for (let y = 0; y < frame; y++) {
    for (let x = 0; x < frame; x++) {
      const i = (y + pad) * w + x + pad;
      if (src[i]! - opened[i]! >= 1 || closed[i]! - src[i]! >= 1) out[y * frame + x] = 1;
    }
  }
  return out;
}

/** Whether a version draws any gradient, so has fades. */
function hasFades(doc: LogoDocument): boolean {
  return doc.shapes.some((sh) => paintGradient(doc, sh.paint) !== null);
}

/** Every candidate at one side: the union of both markings, on the measuring frame. */
export async function markCandidates(ctx: VersionContext, side: number, frame: number, analysisPerTarget: number): Promise<Uint8Array> {
  const s = markingScale(frame, side, analysisPerTarget);
  const out = markOutlines(ctx, frame, s);
  if (hasFades(ctx.doc)) {
    const fades = await markSteepFades(ctx, frame, s);
    const cut = await renderCutOut(ctx.rasterizer, ctx.docs, ctx.viewBox, frame, frame);
    const alpha = new Uint8ClampedArray(frame * frame);
    for (let i = 0; i < alpha.length; i++) alpha[i] = cut.image.data[i * 4 + 3]!;
    const hat = markTopHat(alpha, frame, s);
    for (let i = 0; i < out.length; i++) out[i] = out[i] || fades[i] || hat[i] ? 1 : 0;
  }
  return out;
}
