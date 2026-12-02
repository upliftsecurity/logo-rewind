import type { ArcSegment, Bounds, Geometry, Matrix, Point, Segment } from './types.ts';
import { IDENTITY, rotation } from './matrix.ts';

/** An elliptical arc in centre form: angles in radians, `rotation` in degrees. */
export interface CenterArc {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  rotation: number;
  startAngle: number;
  /** Signed sweep: positive runs with increasing angle (clockwise on screen). */
  sweepAngle: number;
}

function vectorAngle(ux: number, uy: number, vx: number, vy: number): number {
  return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
}

/**
 * Converts an arc from SVG's endpoint form to centre form, following the SVG
 * implementation notes (radii too small for the endpoints are scaled up).
 * Returns null when SVG draws the arc as a straight line (a zero radius) or
 * draws nothing (equal endpoints).
 */
export function arcToCenter(from: Point, arc: ArcSegment): CenterArc | null {
  const { to } = arc;
  if (from.x === to.x && from.y === to.y) return null;
  let rx = Math.abs(arc.rx);
  let ry = Math.abs(arc.ry);
  if (rx === 0 || ry === 0) return null;
  const phi = (arc.rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (from.x - to.x) / 2;
  const dy = (from.y - to.y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  const sign = arc.largeArc !== arc.sweep ? 1 : -1;
  const coef = sign * Math.sqrt(Math.max(0, num / den));
  const cxp = (coef * rx * y1) / ry;
  const cyp = (-coef * ry * x1) / rx;
  const cx = cos * cxp - sin * cyp + (from.x + to.x) / 2;
  const cy = sin * cxp + cos * cyp + (from.y + to.y) / 2;
  const ux = (x1 - cxp) / rx;
  const uy = (y1 - cyp) / ry;
  const vx = (-x1 - cxp) / rx;
  const vy = (-y1 - cyp) / ry;
  const startAngle = vectorAngle(1, 0, ux, uy);
  let sweepAngle = vectorAngle(ux, uy, vx, vy);
  if (!arc.sweep && sweepAngle > 0) sweepAngle -= 2 * Math.PI;
  if (arc.sweep && sweepAngle < 0) sweepAngle += 2 * Math.PI;
  return { cx, cy, rx, ry, rotation: arc.rotation, startAngle, sweepAngle };
}

export function pointOnCenterArc(a: CenterArc, angle: number): Point {
  const phi = (a.rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const ct = Math.cos(angle);
  const st = Math.sin(angle);
  return {
    x: a.cx + a.rx * cos * ct - a.ry * sin * st,
    y: a.cy + a.rx * sin * ct + a.ry * cos * st,
  };
}

class BoxBuilder {
  minX = Infinity;
  minY = Infinity;
  maxX = -Infinity;
  maxY = -Infinity;
  add(p: Point): void {
    if (p.x < this.minX) this.minX = p.x;
    if (p.y < this.minY) this.minY = p.y;
    if (p.x > this.maxX) this.maxX = p.x;
    if (p.y > this.maxY) this.maxY = p.y;
  }
  bounds(): Bounds | null {
    if (this.minX > this.maxX) return null;
    return { x: this.minX, y: this.minY, width: this.maxX - this.minX, height: this.maxY - this.minY };
  }
}

/** Parameters t in (0, 1) where a cubic's coordinate has a turning point. */
function cubicExtremaT(p0: number, p1: number, p2: number, p3: number): number[] {
  // Derivative / 3: a t² + b t + c
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const ts: number[] = [];
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) ts.push(-c / b);
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      ts.push((-b + sq) / (2 * a), (-b - sq) / (2 * a));
    }
  }
  return ts.filter((t) => t > 0 && t < 1);
}

function cubicAt(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
}

function angleInSweep(angle: number, start: number, sweep: number): boolean {
  const twoPi = 2 * Math.PI;
  if (sweep >= 0) {
    const d = (((angle - start) % twoPi) + twoPi) % twoPi;
    return d <= sweep;
  }
  const d = (((start - angle) % twoPi) + twoPi) % twoPi;
  return d <= -sweep;
}

function addSegment(box: BoxBuilder, from: Point, seg: Segment): void {
  box.add(seg.to);
  if (seg.kind === 'cubic') {
    for (const t of [
      ...cubicExtremaT(from.x, seg.c1.x, seg.c2.x, seg.to.x),
      ...cubicExtremaT(from.y, seg.c1.y, seg.c2.y, seg.to.y),
    ]) {
      box.add(cubicAt(from, seg.c1, seg.c2, seg.to, t));
    }
  } else if (seg.kind === 'arc') {
    const c = arcToCenter(from, seg);
    if (!c) return;
    const phi = (c.rotation * Math.PI) / 180;
    const tx = Math.atan2(-c.ry * Math.sin(phi), c.rx * Math.cos(phi));
    const ty = Math.atan2(c.ry * Math.cos(phi), c.rx * Math.sin(phi));
    for (const t of [tx, tx + Math.PI, ty, ty + Math.PI]) {
      if (angleInSweep(t, c.startAngle, c.sweepAngle)) box.add(pointOnCenterArc(c, t));
    }
  }
}

/**
 * The geometry's bounding box in its own coordinates, before its rotation:
 * the box SVG uses for objectBoundingBox units. Null for an empty path.
 */
export function localBounds(g: Geometry): Bounds | null {
  switch (g.kind) {
    case 'circle':
      return { x: g.cx - g.r, y: g.cy - g.r, width: 2 * g.r, height: 2 * g.r };
    case 'ellipse':
      return { x: g.cx - g.rx, y: g.cy - g.ry, width: 2 * g.rx, height: 2 * g.ry };
    case 'rect':
    case 'roundedRect':
      return { x: g.x, y: g.y, width: g.width, height: g.height };
    case 'path': {
      const box = new BoxBuilder();
      for (const contour of g.contours) {
        box.add(contour.start);
        let at = contour.start;
        for (const seg of contour.segments) {
          addSegment(box, at, seg);
          at = seg.to;
        }
      }
      return box.bounds();
    }
  }
}

/** The centre a typed shape rotates about. */
export function rotationCenter(g: Geometry): Point {
  switch (g.kind) {
    case 'circle':
    case 'ellipse':
      return { x: g.cx, y: g.cy };
    case 'rect':
    case 'roundedRect':
      return { x: g.x + g.width / 2, y: g.y + g.height / 2 };
    case 'path':
      return { x: 0, y: 0 };
  }
}

/** The transform from the geometry's own coordinates to logo coordinates. */
export function geometryTransform(g: Geometry): Matrix {
  if ((g.kind === 'ellipse' || g.kind === 'rect' || g.kind === 'roundedRect') && g.rotation !== 0) {
    const c = rotationCenter(g);
    return rotation(g.rotation, c.x, c.y);
  }
  return IDENTITY;
}
