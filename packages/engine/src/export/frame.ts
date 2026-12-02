// How an exported logo is framed: the box the clean SVGs' viewBox shows, and
// the square each favicon draws (docs/EXPORT.md, "Framing").
import type { Bounds, Geometry, LogoDocument, Point, Segment } from '../model/types.ts';
import { arcToCenter, geometryTransform, localBounds, pointOnCenterArc } from '../model/geometry.ts';
import { transformGeometry, typedToPath } from '../model/transform-geometry.ts';

export const ICON_FRAME = {
  /** Share of an app icon's side spanned by the central circle the logo stays inside (Android's maskable safe zone). */
  APP_CIRCLE: 0.8,
  /** Document units: the most outline length between two points sampled when finding how far the logo reaches. */
  REACH_STEP: 0.5,
};

/** 'tab': the .ico and the SVG favicon. 'app': the Apple touch icon and the 192 and 512 px PNGs. */
export type IconKind = 'tab' | 'app';

export interface IconFrame {
  /** The square of the document the icon shows, in document units. */
  viewBox: Bounds;
  /** The icon's side, in px. */
  size: number;
}

/** The geometry's outline in document coordinates, its own rotation applied. */
function outlineInDocument(g: Geometry): Geometry {
  return transformGeometry(typedToPath(g), geometryTransform(g));
}

/** The geometry's exact bounding box in document coordinates, its own rotation applied. Null for an empty path. */
export function shapeBounds(g: Geometry): Bounds | null {
  if (g.kind === 'path' || g.kind === 'circle' || g.rotation === 0) return localBounds(g);
  return localBounds(outlineInDocument(g));
}

// Float noise (a bound at 99.999999999) must not push the box out a whole unit.
const SNAP = 1e-9;

/**
 * The logo's box: every shape's exact outline bounds together, rounded out to
 * whole document units. The clean SVGs' viewBox and every icon frame on it.
 * Null when the document has no shapes with an outline.
 */
export function logoBounds(doc: LogoDocument): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const shape of doc.shapes) {
    const b = shapeBounds(shape.geometry);
    if (!b) continue;
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  if (minX > maxX) return null;
  const x = Math.floor(minX + SNAP);
  const y = Math.floor(minY + SNAP);
  return { x, y, width: Math.ceil(maxX - SNAP) - x, height: Math.ceil(maxY - SNAP) - y };
}

/**
 * Points along a segment no more than `step` of outline apart. A cubic's
 * speed is at most 3 times its longest control leg, and an arc's at most its
 * larger radius, so that many pieces per unit of t (or angle) is enough.
 */
function samplePoints(from: Point, seg: Segment, step: number, visit: (p: Point) => void): void {
  if (seg.kind === 'line') {
    // Distance from a point is convex along a line: its ends hold the maximum.
    visit(seg.to);
    return;
  }
  if (seg.kind === 'cubic') {
    const leg = Math.max(
      Math.hypot(seg.c1.x - from.x, seg.c1.y - from.y),
      Math.hypot(seg.c2.x - seg.c1.x, seg.c2.y - seg.c1.y),
      Math.hypot(seg.to.x - seg.c2.x, seg.to.y - seg.c2.y),
    );
    const k = Math.max(1, Math.ceil((3 * leg) / step));
    for (let i = 1; i <= k; i++) {
      const t = i / k;
      const mt = 1 - t;
      const a = mt * mt * mt;
      const b = 3 * mt * mt * t;
      const c = 3 * mt * t * t;
      const d = t * t * t;
      visit({ x: a * from.x + b * seg.c1.x + c * seg.c2.x + d * seg.to.x, y: a * from.y + b * seg.c1.y + c * seg.c2.y + d * seg.to.y });
    }
    return;
  }
  const arc = arcToCenter(from, seg);
  if (!arc) {
    visit(seg.to);
    return;
  }
  const k = Math.max(1, Math.ceil((Math.abs(arc.sweepAngle) * Math.max(arc.rx, arc.ry)) / step));
  for (let i = 1; i <= k; i++) visit(pointOnCenterArc(arc, arc.startAngle + (arc.sweepAngle * i) / k));
}

/**
 * How far the logo reaches from `centre`: no point of any shape's outline is
 * further away. Curves are sampled at most ICON_FRAME.REACH_STEP of outline
 * apart and half a step is added, so the result never falls short of the true
 * reach and exceeds it by at most one step. 0 for a document with no shapes.
 */
export function logoReach(doc: LogoDocument, centre: Point): number {
  const step = ICON_FRAME.REACH_STEP;
  let far = -1;
  const visit = (p: Point): void => {
    far = Math.max(far, Math.hypot(p.x - centre.x, p.y - centre.y));
  };
  for (const shape of doc.shapes) {
    const outline = outlineInDocument(shape.geometry);
    if (outline.kind !== 'path') throw new Error('A path stays a path under any transform');
    for (const contour of outline.contours) {
      visit(contour.start);
      let at = contour.start;
      for (const seg of contour.segments) {
        samplePoints(at, seg, step, visit);
        at = seg.to;
      }
    }
  }
  return far < 0 ? 0 : far + step / 2;
}

/**
 * The square of the document an icon `size` px across shows, centred on the
 * logo's box. A tab icon runs edge to edge along the box's longer side. An app
 * icon keeps the whole logo inside its central circle ICON_FRAME.APP_CIRCLE of
 * its side across. Null when the document has no shapes with an outline.
 */
export function iconFrame(doc: LogoDocument, size: number, kind: IconKind): IconFrame | null {
  if (!Number.isInteger(size) || size < 1) throw new RangeError(`An icon is a whole number of px across, not ${size}`);
  const box = logoBounds(doc);
  if (!box) return null;
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const side = kind === 'tab' ? Math.max(box.width, box.height) : (2 * logoReach(doc, centre)) / ICON_FRAME.APP_CIRCLE;
  return { viewBox: { x: centre.x - side / 2, y: centre.y - side / 2, width: side, height: side }, size };
}
