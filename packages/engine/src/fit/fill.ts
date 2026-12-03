// Drawing fitted outlines back into a label map: each shape's outlines
// filled (nonzero) at pixel centres, as the map's pixels are read, so a
// solved fit can be stacked on the map its outlines draw (solve.ts).
import { arcToCenter, pointOnCenterArc } from '../model/geometry.ts';
import type { Contour, Point } from '../model/types.ts';
import { cubicAt } from './curves.ts';

/** Label px between the points a curve is followed by. */
const STEP = 0.25;

/** A label map drawn from outlines, and the pairs of shapes (`a:b`, the lower label first) that both fill some pixel. */
export interface FilledOutlines {
  data: Uint16Array;
  overlaps: Set<string>;
}

/** Points along a contour, closed, at most STEP apart along its curves. */
function polygon(c: Contour): Point[] {
  const pts: Point[] = [c.start];
  let at = c.start;
  for (const s of c.segments) {
    if (s.kind === 'line') pts.push(s.to);
    else if (s.kind === 'cubic') {
      const len = Math.hypot(s.c1.x - at.x, s.c1.y - at.y) + Math.hypot(s.c2.x - s.c1.x, s.c2.y - s.c1.y) + Math.hypot(s.to.x - s.c2.x, s.to.y - s.c2.y);
      const n = Math.max(1, Math.ceil(len / STEP));
      for (let k = 1; k <= n; k++) pts.push(k === n ? s.to : cubicAt({ p0: at, c1: s.c1, c2: s.c2, p3: s.to }, k / n));
    } else {
      const arc = arcToCenter(at, s);
      if (!arc) pts.push(s.to);
      else {
        const n = Math.max(1, Math.ceil((Math.abs(arc.sweepAngle) * Math.max(arc.rx, arc.ry)) / STEP));
        for (let k = 1; k <= n; k++) pts.push(k === n ? s.to : pointOnCenterArc(arc, arc.startAngle + (arc.sweepAngle * k) / n));
      }
    }
    at = s.to;
  }
  return pts;
}

/** Each shape's outlines, by label, in map pixels, filled into a w × h map at pixel centres (nonzero). */
export function fillOutlines(outlines: Map<number, Contour[]>, w: number, h: number): FilledOutlines {
  const data = new Uint16Array(w * h);
  const overlaps = new Set<string>();
  for (const [label, contours] of outlines) {
    // Where each row's centre line crosses the outline, and which way.
    const rows = new Map<number, { x: number; wind: number }[]>();
    for (const c of contours) {
      const pts = polygon(c);
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % pts.length]!;
        if (a.y === b.y) continue;
        const [lo, hi] = a.y < b.y ? [a, b] : [b, a];
        const wind = a.y < b.y ? 1 : -1;
        // Rows whose centre y + 0.5 lies in [lo.y, hi.y).
        const y0 = Math.max(0, Math.ceil(lo.y - 0.5));
        const y1 = Math.min(h - 1, Math.ceil(hi.y - 0.5) - 1);
        for (let y = y0; y <= y1; y++) {
          const yc = y + 0.5;
          const x = lo.x + ((yc - lo.y) * (hi.x - lo.x)) / (hi.y - lo.y);
          let row = rows.get(y);
          if (!row) rows.set(y, (row = []));
          row.push({ x, wind });
        }
      }
    }
    for (const [y, row] of rows) {
      row.sort((p, q) => p.x - q.x);
      let wind = 0;
      for (let i = 0; i + 1 < row.length; i++) {
        wind += row[i]!.wind;
        if (!wind) continue;
        // Pixels whose centre x + 0.5 lies in [row[i].x, row[i + 1].x).
        const x0 = Math.max(0, Math.ceil(row[i]!.x - 0.5));
        const x1 = Math.min(w - 1, Math.ceil(row[i + 1]!.x - 0.5) - 1);
        for (let x = x0; x <= x1; x++) {
          const k = y * w + x;
          const had = data[k]!;
          if (had && had !== label) overlaps.add(had < label ? `${had}:${label}` : `${label}:${had}`);
          data[k] = label;
        }
      }
    }
  }
  return { data, overlaps };
}
