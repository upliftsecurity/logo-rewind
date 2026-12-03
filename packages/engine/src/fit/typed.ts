// Whole shapes: an outline that is one circle, ellipse, rectangle or rounded
// rectangle becomes that typed shape, which an editor shows and edits as such.
import { arcToCenter, pointOnCenterArc } from '../model/geometry.ts';
import type { Contour, Geometry, Point } from '../model/types.ts';
import { STRAIGHT_RUN } from '../measure/outline.ts';
import { fitLine, type Line } from './curves.ts';

/** How closely two arcs must agree to be arcs of one circle or ellipse, and a solved outline must lie on a box to be drawn as one. */
const SAME = 1e-6;

/**
 * The typed shape a fitted outline is, or null.
 *
 * A circle or an ellipse when its one contour is arcs of one, all the way
 * round: it draws exactly what the arcs do, so a boundary it shares with
 * another shape stays shared. A rectangle or rounded rectangle when the
 * outline's own points (`samples`) lie within a straight run's tolerance
 * (or their own, if looser: `tol`) of one and its straight sides are four
 * lines at right angles (square corners in a fade, `fades`, only where the
 * fit found them); only for a shape
 * that touches no other (`alone`), since it redraws the outline. An outline
 * solving moved (`solved`) is one only where it lies on it, so the box holds
 * every constraint the outline does.
 */
export function typedShape(contours: Contour[], alone: boolean, samples: Point[], tol: number[], fades: boolean, solved = false): Geometry | null {
  if (contours.length !== 1) return null;
  const c = contours[0]!;
  return ellipseOf(c) ?? (alone ? boxOf(c, samples, tol, fades, solved) : null);
}

/** Points along a contour: each segment's ends and three points between. */
function pointsAlong(c: Contour): Point[] {
  const out: Point[] = [c.start];
  let at = c.start;
  for (const s of c.segments) {
    for (const t of [0.25, 0.5, 0.75]) {
      if (s.kind === 'line') out.push({ x: at.x + (s.to.x - at.x) * t, y: at.y + (s.to.y - at.y) * t });
      else if (s.kind === 'cubic') {
        const u = 1 - t;
        out.push({
          x: u * u * u * at.x + 3 * u * u * t * s.c1.x + 3 * u * t * t * s.c2.x + t * t * t * s.to.x,
          y: u * u * u * at.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t * t * t * s.to.y,
        });
      } else {
        const a = arcToCenter(at, s);
        if (a) out.push(pointOnCenterArc(a, a.startAngle + a.sweepAngle * t));
      }
    }
    out.push(s.to);
    at = s.to;
  }
  return out;
}

function ellipseOf(c: Contour): Geometry | null {
  if (!c.segments.length || !c.segments.every((s) => s.kind === 'arc')) return null;
  let at = c.start;
  let first: { cx: number; cy: number; rx: number; ry: number; rotation: number } | null = null;
  let sweep = 0;
  for (const s of c.segments) {
    if (s.kind !== 'arc') return null;
    const a = arcToCenter(at, s);
    if (!a) return null;
    const scale = Math.max(1, a.rx);
    if (!first) first = { cx: a.cx, cy: a.cy, rx: a.rx, ry: a.ry, rotation: a.rotation };
    else if (
      Math.hypot(a.cx - first.cx, a.cy - first.cy) > SAME * scale ||
      Math.abs(a.rx - first.rx) > SAME * scale ||
      Math.abs(a.ry - first.ry) > SAME * scale ||
      (Math.abs(a.rx - a.ry) > SAME * scale && Math.abs(a.rotation - first.rotation) > 1e-9)
    ) {
      return null;
    }
    sweep += a.sweepAngle;
    at = s.to;
  }
  if (!first || Math.hypot(at.x - c.start.x, at.y - c.start.y) > SAME * Math.max(1, first.rx)) return null;
  if (Math.abs(Math.abs(sweep) - 2 * Math.PI) > 1e-6) return null;
  const { cx, cy, rx, ry, rotation } = first;
  if (Math.abs(rx - ry) <= SAME * Math.max(1, rx)) return { kind: 'circle', cx, cy, r: rx };
  return { kind: 'ellipse', cx, cy, rx, ry, rotation };
}

/** Signed distance from a point (in the box's own axes, from its centre) to a rounded box. */
function boxDistance(u: number, v: number, hw: number, hh: number, r: number): number {
  const qx = Math.abs(u) - (hw - r);
  const qy = Math.abs(v) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/**
 * A rectangle or rounded rectangle through the samples. The fitted contour's
 * four longest lines, #1's straight runs, give its turn and its sides; its
 * corner radius is the one that keeps the furthest sample nearest. Every
 * sample lies as close to it as a straight run's lie to their line. For an
 * outline solving moved (`solved`), the outline's own points stand in for
 * the samples, and every one lies on it.
 */
function boxOf(c: Contour, samples: Point[], tol: number[], fades: boolean, solved: boolean): Geometry | null {
  const lines: { line: Line; length: number }[] = [];
  let at = c.start;
  for (const s of c.segments) {
    if (s.kind === 'line') lines.push({ line: fitLine([at, s.to]), length: Math.hypot(s.to.x - at.x, s.to.y - at.y) });
    at = s.to;
  }
  // Four sides, and at most two segments round each corner.
  if (lines.length < 4 || c.segments.length > 12 || samples.length < 8) return null;
  lines.sort((a, b) => b.length - a.length);
  const sides = lines.slice(0, 4);
  // Two pairs of parallel sides at right angles.
  const angles = sides.map(({ line }) => (((Math.atan2(line.dy, line.dx) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)));
  const ref = angles[0]!;
  const off = (a: number) => {
    let d = a - ref;
    if (d > Math.PI / 4) d -= Math.PI / 2;
    if (d < -Math.PI / 4) d += Math.PI / 2;
    return d;
  };
  if (angles.some((a) => Math.abs(off(a)) > (1 * Math.PI) / 180)) return null;
  const turn = ref + angles.reduce((s, a) => s + off(a), 0) / 4;
  const ux = Math.cos(turn);
  const uy = Math.sin(turn);
  // Solved, the outline's own points, which needn't keep to the pixels, judged as lying on it.
  const judged = solved ? pointsAlong(c) : samples;
  const local = judged.map((p) => ({ u: p.x * ux + p.y * uy, v: -p.x * uy + p.y * ux }));
  // Each side where its line lies: two across the box's turn, two along it.
  const across: number[] = [];
  const along: number[] = [];
  for (const { line } of sides) {
    const u = line.cx * ux + line.cy * uy;
    const v = -line.cx * uy + line.cy * ux;
    if (Math.abs(line.dx * ux + line.dy * uy) > 0.5) along.push(v);
    else across.push(u);
  }
  if (across.length !== 2 || along.length !== 2) return null;
  const [u0, u1] = across.sort((a, b) => a - b) as [number, number];
  const [v0, v1] = along.sort((a, b) => a - b) as [number, number];
  const hw = (u1 - u0) / 2;
  const hh = (v1 - v0) / 2;
  if (hw <= 0 || hh <= 0) return null;
  const cu = (u0 + u1) / 2;
  const cv = (v0 + v1) / 2;
  const on = SAME * Math.max(1, hw, hh);
  const worst = (r: number) => {
    let w = 0;
    local.forEach((p, i) => (w = Math.max(w, Math.abs(boxDistance(p.u - cu, p.v - cv, hw, hh, r)) / (solved ? on : Math.max(tol[i]!, STRAIGHT_RUN.TOLERANCE)))));
    return w;
  };
  // Golden-section search for the corner radius.
  let a = 0;
  let b = Math.min(hw, hh);
  const g = (Math.sqrt(5) - 1) / 2;
  let x1 = b - g * (b - a);
  let x2 = a + g * (b - a);
  let f1 = worst(x1);
  let f2 = worst(x2);
  for (let it = 0; it < 40; it++) {
    if (f1 <= f2) {
      b = x2;
      x2 = x1;
      f2 = f1;
      x1 = b - g * (b - a);
      f1 = worst(x1);
    } else {
      a = x1;
      x1 = x2;
      f1 = f2;
      x2 = a + g * (b - a);
      f2 = worst(x2);
    }
  }
  let r = (a + b) / 2;
  // Square corners where the outline's fit found them so (four lines meeting
  // at corners), or, where it doesn't fade, where they fit as well.
  const sharp = c.segments.length === 4 && lines.length === 4;
  if (sharp || (!fades && worst(0) <= 1 && worst(0) <= worst(r) + 0.05)) r = 0;
  if (fades && !sharp && r < 0.5) return null;
  if (worst(r) > 1) return null;
  const cx = cu * ux - cv * uy;
  const cy = cu * uy + cv * ux;
  // Keep the turn within an eighth of a turn: a quarter turn swaps width and height.
  let rotation = (turn * 180) / Math.PI;
  let width = 2 * hw;
  let height = 2 * hh;
  while (rotation > 45) {
    rotation -= 90;
    [width, height] = [height, width];
  }
  while (rotation <= -45) {
    rotation += 90;
    [width, height] = [height, width];
  }
  if (Math.abs(rotation) < 1e-9) rotation = 0;
  const box = { x: cx - width / 2, y: cy - height / 2, width, height, rotation };
  // A radius under half a pixel draws as a square corner.
  return r < 0.5 ? { kind: 'rect', ...box } : { kind: 'roundedRect', ...box, rx: r, ry: r };
}
