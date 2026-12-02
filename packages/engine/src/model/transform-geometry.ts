import type { Contour, Geometry, Matrix, PathGeometry, Segment } from './types.ts';
import { applyToPoint, determinant, isIdentity, multiply } from './matrix.ts';
import { geometryTransform } from './geometry.ts';

const DEG = 180 / Math.PI;

/**
 * The ellipse that the linear part of `m` makes of an ellipse with radii rx,
 * ry rotated by `rotation` degrees. When the ellipse's axes stay
 * perpendicular (any rotation, uniform or axis-aligned scaling), each axis
 * keeps its radius; otherwise a closed-form 2×2 SVD finds the new axes,
 * largest first.
 */
export function transformEllipse(m: Matrix, rx: number, ry: number, rotation: number): { rx: number; ry: number; rotation: number } {
  const t = rotation / DEG;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  // L = M · R(t) · diag(rx, ry), columns (l11, l21), (l12, l22)
  const l11 = (m[0] * cos + m[2] * sin) * rx;
  const l21 = (m[1] * cos + m[3] * sin) * rx;
  const l12 = (-m[0] * sin + m[2] * cos) * ry;
  const l22 = (-m[1] * sin + m[3] * cos) * ry;
  const n1 = Math.hypot(l11, l21);
  const n2 = Math.hypot(l12, l22);
  if (Math.abs(l11 * l12 + l21 * l22) <= 1e-12 * n1 * n2) {
    return { rx: n1, ry: n2, rotation: Math.atan2(l21, l11) * DEG };
  }
  const e = (l11 + l22) / 2;
  const f = (l11 - l22) / 2;
  const g = (l21 + l12) / 2;
  const h = (l21 - l12) / 2;
  const q = Math.hypot(e, h);
  const r = Math.hypot(f, g);
  const a1 = Math.atan2(g, f);
  const a2 = Math.atan2(h, e);
  return { rx: q + r, ry: Math.abs(q - r), rotation: ((a2 + a1) / 2) * DEG };
}

function transformSegment(m: Matrix, s: Segment, flips: boolean): Segment {
  switch (s.kind) {
    case 'line':
      return { kind: 'line', to: applyToPoint(m, s.to) };
    case 'cubic':
      return { kind: 'cubic', c1: applyToPoint(m, s.c1), c2: applyToPoint(m, s.c2), to: applyToPoint(m, s.to) };
    case 'arc': {
      const e = transformEllipse(m, s.rx, s.ry, s.rotation);
      return {
        kind: 'arc',
        rx: e.rx,
        ry: e.ry,
        rotation: e.rotation,
        largeArc: s.largeArc,
        sweep: flips ? !s.sweep : s.sweep,
        to: applyToPoint(m, s.to),
      };
    }
  }
}

function transformContours(m: Matrix, contours: Contour[]): Contour[] {
  const flips = determinant(m) < 0;
  return contours.map((c) => ({
    start: applyToPoint(m, c.start),
    segments: c.segments.map((s) => transformSegment(m, s, flips)),
    closed: c.closed,
  }));
}

/** A typed shape (ignoring its rotation) as a path. */
export function typedToPath(g: Geometry): PathGeometry {
  switch (g.kind) {
    case 'path':
      return g;
    case 'circle':
    case 'ellipse': {
      const rx = g.kind === 'circle' ? g.r : g.rx;
      const ry = g.kind === 'circle' ? g.r : g.ry;
      const arc = (x: number, y: number): Segment => ({ kind: 'arc', rx, ry, rotation: 0, largeArc: false, sweep: true, to: { x, y } });
      return {
        kind: 'path',
        fillRule: 'nonzero',
        contours: [
          {
            start: { x: g.cx + rx, y: g.cy },
            segments: [arc(g.cx, g.cy + ry), arc(g.cx - rx, g.cy), arc(g.cx, g.cy - ry), arc(g.cx + rx, g.cy)],
            closed: true,
          },
        ],
      };
    }
    case 'rect': {
      const { x, y, width: w, height: h } = g;
      const line = (px: number, py: number): Segment => ({ kind: 'line', to: { x: px, y: py } });
      return {
        kind: 'path',
        fillRule: 'nonzero',
        contours: [{ start: { x, y }, segments: [line(x + w, y), line(x + w, y + h), line(x, y + h)], closed: true }],
      };
    }
    case 'roundedRect': {
      const { x, y, width: w, height: h, rx, ry } = g;
      const line = (px: number, py: number): Segment => ({ kind: 'line', to: { x: px, y: py } });
      const arc = (px: number, py: number): Segment => ({ kind: 'arc', rx, ry, rotation: 0, largeArc: false, sweep: true, to: { x: px, y: py } });
      return {
        kind: 'path',
        fillRule: 'nonzero',
        contours: [
          {
            start: { x: x + rx, y },
            segments: [
              line(x + w - rx, y),
              arc(x + w, y + ry),
              line(x + w, y + h - ry),
              arc(x + w - rx, y + h),
              line(x + rx, y + h),
              arc(x, y + h - ry),
              line(x, y + ry),
              arc(x + rx, y),
            ],
            closed: true,
          },
        ],
      };
    }
  }
}

/** True for rotation plus uniform scale (no reflection, no skew). */
function isSimilarity(m: Matrix): boolean {
  const eps = 1e-12 * Math.max(1, Math.abs(m[0]), Math.abs(m[1]));
  return Math.abs(m[0] - m[3]) <= eps && Math.abs(m[1] + m[2]) <= eps && (m[0] !== 0 || m[1] !== 0);
}

/**
 * Applies a transform to geometry, keeping its type where the result is
 * still that type: a circle stays a circle under rotation, uniform scale and
 * reflection (otherwise it becomes an ellipse); an ellipse stays an ellipse;
 * a rectangle stays a rectangle under rotation and uniform scale, or under
 * axis-aligned scaling. Anything else becomes a path.
 */
export function transformGeometry(g: Geometry, m: Matrix): Geometry {
  if (isIdentity(m)) return g;
  // Fold the shape's own rotation into the transform, then work on it unrotated.
  const full = multiply(m, geometryTransform(g));
  switch (g.kind) {
    case 'path':
      return { kind: 'path', fillRule: g.fillRule, contours: transformContours(m, g.contours) };
    case 'circle':
    case 'ellipse': {
      const c = applyToPoint(full, { x: g.cx, y: g.cy });
      const rx = g.kind === 'circle' ? g.r : g.rx;
      const ry = g.kind === 'circle' ? g.r : g.ry;
      const scale = Math.sqrt(Math.abs(determinant(full)));
      if (g.kind === 'circle' && (isSimilarity(full) || isSimilarity([full[0], full[1], -full[2], -full[3], 0, 0]))) {
        return { kind: 'circle', cx: c.x, cy: c.y, r: g.r * scale };
      }
      const e = transformEllipse(full, rx, ry, 0);
      return { kind: 'ellipse', cx: c.x, cy: c.y, rx: e.rx, ry: e.ry, rotation: e.rotation };
    }
    case 'rect':
    case 'roundedRect': {
      const cx = g.x + g.width / 2;
      const cy = g.y + g.height / 2;
      let width: number;
      let height: number;
      let rotation: number;
      let scale: number;
      if (full[1] === 0 && full[2] === 0) {
        width = g.width * Math.abs(full[0]);
        height = g.height * Math.abs(full[3]);
        rotation = 0;
        scale = Math.abs(full[0]);
        if (g.kind === 'roundedRect' && Math.abs(full[0]) !== Math.abs(full[3])) {
          // Corners scale on each axis separately; still a rounded rectangle.
          const c = applyToPoint(full, { x: cx, y: cy });
          return {
            kind: 'roundedRect',
            x: c.x - width / 2,
            y: c.y - height / 2,
            width,
            height,
            rx: g.rx * Math.abs(full[0]),
            ry: g.ry * Math.abs(full[3]),
            rotation: 0,
          };
        }
      } else if (isSimilarity(full)) {
        scale = Math.hypot(full[0], full[1]);
        width = g.width * scale;
        height = g.height * scale;
        rotation = Math.atan2(full[1], full[0]) * DEG;
      } else {
        return transformGeometry(typedToPath({ ...g, rotation: 0 }), full);
      }
      const c = applyToPoint(full, { x: cx, y: cy });
      const base = { x: c.x - width / 2, y: c.y - height / 2, width, height, rotation };
      return g.kind === 'rect' ? { kind: 'rect', ...base } : { kind: 'roundedRect', ...base, rx: g.rx * scale, ry: g.ry * scale };
    }
  }
}
