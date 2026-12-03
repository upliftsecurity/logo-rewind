// Which pixels the shapes cover, from their outlines: a pixel is covered when
// its centre lies inside the outline by the shape's fill rule, and a centre
// on the outline itself counts on one side only, so two shapes that share a
// boundary don't both cover the pixels along it. Repainting fits each
// shape's paint where it shows, and finds the shapes others carry on under.
import { arcToCenter, geometryTransform, pointOnCenterArc } from '../model/geometry.ts';
import { transformGeometry, typedToPath } from '../model/transform-geometry.ts';
import type { Geometry, LogoDocument, Point } from '../model/types.ts';

/** Curves are followed by straight lines to within this many logo px. */
const FLATNESS = 0.01;

/**
 * A shape's outline as closed polylines, and whether it fills by the evenodd
 * rule. A curve is cut into equal steps either way it runs, so a boundary two
 * shapes share, drawn by each in its own direction, becomes the same points.
 */
function polylines(g: Geometry): { loops: Point[][]; evenOdd: boolean } {
  const path = transformGeometry(typedToPath(g), geometryTransform(g));
  if (path.kind !== 'path') throw new Error('A typed shape turned into a path stays a path');
  const loops: Point[][] = [];
  for (const c of path.contours) {
    const pts: Point[] = [c.start];
    let at = c.start;
    for (const s of c.segments) {
      if (s.kind === 'cubic') {
        // A cubic's second derivative is at most 6 times its control polygon's
        // largest second difference; n equal steps leave at most an eighth of
        // that over n² between the curve and its chords.
        const d = Math.max(Math.hypot(at.x - 2 * s.c1.x + s.c2.x, at.y - 2 * s.c1.y + s.c2.y), Math.hypot(s.c1.x - 2 * s.c2.x + s.to.x, s.c1.y - 2 * s.c2.y + s.to.y));
        const n = Math.max(1, Math.ceil(Math.sqrt((0.75 * d) / FLATNESS)));
        for (let k = 1; k < n; k++) {
          const t = k / n;
          const u = 1 - t;
          pts.push({
            x: u * u * u * at.x + 3 * u * u * t * s.c1.x + 3 * u * t * t * s.c2.x + t * t * t * s.to.x,
            y: u * u * u * at.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t * t * t * s.to.y,
          });
        }
      } else if (s.kind === 'arc') {
        const a = arcToCenter(at, s);
        if (a) {
          const r = Math.max(a.rx, a.ry);
          const step = r > FLATNESS ? 2 * Math.acos(1 - FLATNESS / r) : Math.PI / 2;
          const n = Math.max(1, Math.ceil(Math.abs(a.sweepAngle) / step));
          for (let k = 1; k < n; k++) pts.push(pointOnCenterArc(a, a.startAngle + (a.sweepAngle * k) / n));
        }
      }
      pts.push(s.to);
      at = s.to;
    }
    if (pts.length >= 3) loops.push(pts);
  }
  return { loops, evenOdd: path.fillRule === 'evenodd' };
}

/** The pixels of a w × h grid one shape covers, in the box (x0, y0, bw, bh). */
export interface ShapeCover {
  x0: number;
  y0: number;
  bw: number;
  bh: number;
  /** 1 where the shape covers the pixel, row by row over the box. */
  data: Uint8Array;
}

/** The pixels of a w × h grid (one per logo px) whose centres lie inside a geometry. */
export function coverOf(g: Geometry, w: number, h: number): ShapeCover {
  const { loops, evenOdd } = polylines(g);
  let ya = Infinity;
  let yb = -Infinity;
  let xa = Infinity;
  let xb = -Infinity;
  for (const loop of loops) {
    for (const p of loop) {
      ya = Math.min(ya, p.y);
      yb = Math.max(yb, p.y);
      xa = Math.min(xa, p.x);
      xb = Math.max(xb, p.x);
    }
  }
  const x0 = Math.max(0, Math.floor(xa));
  const y0 = Math.max(0, Math.floor(ya));
  const bw = Math.max(0, Math.min(w, Math.ceil(xb) + 1) - x0);
  const bh = Math.max(0, Math.min(h, Math.ceil(yb) + 1) - y0);
  const data = new Uint8Array(bw * bh);
  const crossings: { x: number; w: number }[] = [];
  for (let y = y0; y < y0 + bh; y++) {
    // Each row's pixel centres: an edge crosses the row when one end lies on
    // or above it and the other below.
    const cy = y + 0.5;
    crossings.length = 0;
    for (const loop of loops) {
      for (let i = 0; i < loop.length; i++) {
        const a = loop[i]!;
        const b = loop[(i + 1) % loop.length]!;
        if (a.y <= cy === b.y <= cy) continue;
        crossings.push({ x: a.x + ((cy - a.y) * (b.x - a.x)) / (b.y - a.y), w: b.y > a.y ? 1 : -1 });
      }
    }
    crossings.sort((p, q) => p.x - q.x);
    let wind = 0;
    for (let c = 0; c + 1 < crossings.length; c++) {
      wind += crossings[c]!.w;
      if (evenOdd ? (c + 1) % 2 === 0 : wind === 0) continue;
      // Centres x + 0.5 from this crossing up to, not including, the next.
      const from = Math.max(x0, Math.ceil(crossings[c]!.x - 0.5));
      const to = Math.min(x0 + bw, Math.ceil(crossings[c + 1]!.x - 0.5));
      for (let x = from; x < to; x++) data[(y - y0) * bw + x - x0] = 1;
    }
  }
  return { x0, y0, bw, bh, data };
}

/** What the shapes cover on a w × h grid, painted in order. */
export interface Cover {
  /** The shape painted on top at each pixel, as its index in the document's shapes; −1 where none covers it. */
  top: Int32Array;
  /** 1 where a shape painted below the one on top covers the pixel too: something lies under it there. */
  under: Uint8Array;
}

/** What a document's shapes cover on a w × h grid of logo px, each painted in its order over those below. */
export function coverShapes(doc: LogoDocument, w: number, h: number): Cover {
  const top = new Int32Array(w * h).fill(-1);
  const under = new Uint8Array(w * h);
  const byOrder = doc.shapes.map((s, k) => ({ s, k })).sort((a, b) => a.s.order - b.s.order);
  for (const { s, k } of byOrder) {
    const c = coverOf(s.geometry, w, h);
    for (let y = 0; y < c.bh; y++) {
      for (let x = 0; x < c.bw; x++) {
        if (!c.data[y * c.bw + x]) continue;
        const i = (c.y0 + y) * w + c.x0 + x;
        under[i] = top[i]! >= 0 ? 1 : 0;
        top[i] = k;
      }
    }
  }
  return { top, under };
}
