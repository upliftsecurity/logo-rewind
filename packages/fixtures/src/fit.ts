// Fitting the test logos (#6, "Done when"): how far the fit may fall behind
// the shape-label map drawn pixel for pixel, how long it may take, and the
// manifests' circles and arcs it must draw. The Node tests and the browser
// tests share them.
import { arcToCenter, type Geometry, type LogoDocument } from '@logo-rewind/engine';
import type { FixtureManifest } from './manifest.ts';
import { labelAt } from './separation.ts';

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
  /** Signed, radians. */
  sweep: number;
}

/** The circular arcs of a geometry's contours (a typed circle is one contour of arcs). */
export function circularArcs(g: Geometry): FittedArc[] {
  if (g.kind === 'circle') return [{ contour: 0, cx: g.cx, cy: g.cy, r: g.r, sweep: 2 * Math.PI }];
  if (g.kind !== 'path') return [];
  const out: FittedArc[] = [];
  g.contours.forEach((c, contour) => {
    let at = c.start;
    for (const s of c.segments) {
      if (s.kind === 'arc') {
        const a = arcToCenter(at, s);
        if (a && Math.abs(a.rx - a.ry) < 1e-6) out.push({ contour, cx: a.cx, cy: a.cy, r: a.rx, sweep: a.sweepAngle });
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
