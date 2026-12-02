// The point counter: how many anchor points a document's outlines use, by
// phase 0's rules, so results compare with phase 0's counts.
import type { Geometry, LogoDocument } from '../model/types.ts';

/**
 * Anchor points of one shape. A path counts its subpaths' starts and every
 * segment's end, but a closed subpath whose last segment returns to its start
 * (within 1e-6) counts that point once. Whole shapes count as the points an editor shows:
 * circle and ellipse 4, rectangle 4, rounded rectangle 8.
 */
export function countGeometryPoints(g: Geometry): number {
  switch (g.kind) {
    case 'circle':
    case 'ellipse':
    case 'rect':
      return 4;
    case 'roundedRect':
      return 8;
    case 'path': {
      let n = 0;
      for (const c of g.contours) {
        n += 1 + c.segments.length;
        const last = c.segments[c.segments.length - 1];
        if (c.closed && last && Math.hypot(last.to.x - c.start.x, last.to.y - c.start.y) < 1e-6) n--;
      }
      return n;
    }
  }
}

export interface PointCount {
  total: number;
  shapes: { id: string; points: number }[];
}

export function countPoints(doc: LogoDocument): PointCount {
  const shapes = doc.shapes.map((s) => ({ id: s.id, points: countGeometryPoints(s.geometry) }));
  return { total: shapes.reduce((a, s) => a + s.points, 0), shapes };
}
