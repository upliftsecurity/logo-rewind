// Fitting the test logos (#6, "Done when"): how far the fit may fall behind
// the shape-label map drawn pixel for pixel, how long it may take, and the
// manifests' circles and arcs it must draw. The Node tests and the browser
// tests share them.
import { SEPARATION_LAYERS, arcToCenter, type EdgesLayer, type Geometry, type LogoDocument } from '@logo-rewind/engine';
import type { FixtureManifest } from './manifest.ts';
import { labelAt, separationLabels } from './separation.ts';

/** How far (share of edge length) the fit may fall behind the map drawn pixel for pixel: half a percentage point. */
export const FIT_BEHIND = 0.005;
/** Fitting may take this share of separation's time. */
export const FIT_TIME_SHARE = 0.5;

/** One circular arc of a fitted outline. */
export interface FittedArc {
  contour: number;
  cx: number;
  cy: number;
  r: number;
  /** Where it starts, radians about its centre. */
  start: number;
  /** Signed, radians. */
  sweep: number;
}

/** The circular arcs of a geometry's contours (a typed circle is one contour of arcs). */
export function circularArcs(g: Geometry): FittedArc[] {
  if (g.kind === 'circle') return [{ contour: 0, cx: g.cx, cy: g.cy, r: g.r, start: 0, sweep: 2 * Math.PI }];
  if (g.kind !== 'path') return [];
  const out: FittedArc[] = [];
  g.contours.forEach((c, contour) => {
    let at = c.start;
    for (const s of c.segments) {
      if (s.kind === 'arc') {
        const a = arcToCenter(at, s);
        if (a && Math.abs(a.rx - a.ry) < 1e-6) out.push({ contour, cx: a.cx, cy: a.cy, r: a.rx, start: Math.atan2(at.y - a.cy, at.x - a.cx), sweep: a.sweepAngle });
      }
      at = s.to;
    }
  });
  return out;
}

/** Whether a contour of a path is drawn wholly by arcs of one circle, all the way round; that circle, or null. */
export function wholeCircle(g: Geometry, contour: number): { cx: number; cy: number; r: number } | null {
  if (g.kind === 'circle') return contour === 0 ? { cx: g.cx, cy: g.cy, r: g.r } : null;
  if (g.kind !== 'path') return null;
  const c = g.contours[contour];
  if (!c || !c.segments.every((s) => s.kind === 'arc')) return null;
  const arcs = circularArcs({ ...g, contours: [c] });
  if (arcs.length !== c.segments.length) return null;
  const [a] = arcs;
  if (!a || arcs.some((b) => Math.hypot(b.cx - a.cx, b.cy - a.cy) > 1e-6 * a.r || Math.abs(b.r - a.r) > 1e-6 * a.r)) return null;
  const sweep = arcs.reduce((s, b) => s + b.sweep, 0);
  return Math.abs(Math.abs(sweep) - 2 * Math.PI) < 1e-6 ? { cx: a.cx, cy: a.cy, r: a.r } : null;
}

/** The fitted shape a manifest shape became: the shape of the label under its first point. */
export function fittedShape(doc: LogoDocument, manifest: FixtureManifest, shapeId: string) {
  const m = manifest.shapes.find((s) => s.id === shapeId);
  if (!m) throw new Error(`The manifest has no shape ${shapeId}`);
  const label = labelAt(doc, m.points[0]!);
  const shape = doc.shapes.find((s) => s.labelId === label);
  if (!shape) throw new Error(`No fitted shape has label ${label} (${shapeId})`);
  return shape;
}

/** Label px: an outline pixel this close to a circle lies on it. */
export const ON_CIRCLE = 2;
/** Label px: outline pixels on a circle this close past the ends of arcs drawing it belong to the corner or join there. */
export const ARC_END_MARGIN = 2;
/** Label px: arcs are checked against the outline in stretches this long. */
const ARC_BIN = 2;
/** Share of the arcs drawing a circle's edge that must lie along it on the map. */
export const ARC_ALONG_EDGE = 0.9;

/** How a shape's outline on the shape-label map lies on a circle that arcs of it draw. */
export interface EdgeOnCircle {
  /** The outline's pixels on the circle that the arcs don't draw: their angles about its centre, degrees. */
  undrawn: number[];
  /** Share of the arcs' length along which the outline lies on the circle. */
  alongEdge: number;
}

/**
 * Where a shape's outline on the shape-label map lies on a circle (in logo
 * coordinates), against arcs of that circle: which of its pixels on the
 * circle the arcs leave undrawn, and how much of the arcs' length lies along
 * it. With `hardOnly`, only outline pixels the edges layer marks hard count,
 * not fades.
 */
export function edgeOnCircle(
  doc: LogoDocument,
  labelId: number,
  circle: { cx: number; cy: number; r: number },
  arcs: FittedArc[],
  hardOnly: boolean,
): EdgeOnCircle {
  const L = separationLabels(doc);
  const edges = doc.layers.find((l): l is EdgesLayer => l.kind === 'edges' && l.id === SEPARATION_LAYERS.edges);
  const { width: w, height: h, bounds, data } = L;
  const px = bounds.width / w;
  const mark = (x: number, y: number): number => {
    if (!edges) return 0;
    const lx = bounds.x + (x + 0.5) * px;
    const ly = bounds.y + ((y + 0.5) * bounds.height) / h;
    const ex = Math.floor(((lx - edges.bounds.x) * edges.width) / edges.bounds.width);
    const ey = Math.floor(((ly - edges.bounds.y) * edges.height) / edges.bounds.height);
    return ex < 0 || ey < 0 || ex >= edges.width || ey >= edges.height ? 0 : edges.data[ey * edges.width + ex]!;
  };
  const other = (x: number, y: number) => x < 0 || y < 0 || x >= w || y >= h || data[y * w + x] !== labelId;
  // Each arc in stretches ARC_BIN long, marked where an outline pixel on the circle lies.
  const along = arcs.map((a) => new Uint8Array(Math.max(1, Math.ceil((Math.abs(a.sweep) * circle.r) / (ARC_BIN * px)))));
  // How far round an arc an angle lies from its start, radians.
  const into = (a: FittedArc, t: number) => ((((t - a.start) * Math.sign(a.sweep)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const undrawn: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[y * w + x] !== labelId || !(other(x - 1, y) || other(x + 1, y) || other(x, y - 1) || other(x, y + 1))) continue;
      const lx = bounds.x + (x + 0.5) * px;
      const ly = bounds.y + ((y + 0.5) * bounds.height) / h;
      if (Math.abs(Math.hypot(lx - circle.cx, ly - circle.cy) - circle.r) > ON_CIRCLE * px) continue;
      if (hardOnly && mark(x, y) !== 1) continue;
      const t = Math.atan2(ly - circle.cy, lx - circle.cx);
      let drawn = false;
      arcs.forEach((a, k) => {
        const d = into(a, t);
        const m = (ARC_END_MARGIN * px) / circle.r;
        if (d <= Math.abs(a.sweep)) along[k]![Math.min(along[k]!.length - 1, Math.floor((d / Math.abs(a.sweep)) * along[k]!.length))] = 1;
        if (d <= Math.abs(a.sweep) + m || d >= 2 * Math.PI - m) drawn = true;
      });
      if (!drawn) undrawn.push((t * 180) / Math.PI);
    }
  }
  const bins = along.reduce((n, b) => n + b.length, 0);
  const marked = along.reduce((n, b) => n + b.reduce((m, v) => m + v, 0), 0);
  return { undrawn, alongEdge: bins ? marked / bins : 0 };
}
