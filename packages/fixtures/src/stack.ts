// Stacking the test logos (#6, "Done when", pull request 2): the seam
// limits, and whether the stacked shapes' continuations stay hidden: drawn
// at a size, the stacked shapes against the same fitted shapes cut at their
// shared boundaries, everywhere more than one pixel from a shared boundary.
// The Node tests and the browser tests share them.
import { arcToCenter, pointOnCenterArc, seamView, typedToPath, viewSvg, type LabelLayer, type LogoDocument, type Point, type Rasterizer } from '@logo-rewind/engine';

/** No pixel lying wholly inside the logo shows more than this much background. */
export const INSIDE_SEAM = 0.05;
/** Near where three regions meet (SEAMS.JUNCTION), no more than two shapes cut at a shared boundary leave: a quarter, and the renderer's own rounding. */
export const JUNCTION_SEAM = 0.27;
/** Along shared boundaries at tab sizes, the drawing is neither less nor more covered than its supersampled reference by more than this. */
export const BOUNDARY_SEAM = 0.018;
/** With a glow drawn, judged as BOUNDARY_SEAM is with it left out: a guard against the glow's share of the edge growing (#13, decided 2026-12-03). */
export const GLOW_BOUNDARY_SEAM = 0.02;
/** A continuation is hidden when the stacked and cut drawings differ by at most this in every channel and in alpha (of 255). */
export const HIDDEN = 1;
/** The sizes (px across the logo's longer side) the inside and hidden checks draw at. */
export const SEAM_SIZES = [16, 32, 512, 2048];
/** The tab sizes the shared-boundary check draws at. */
export const TAB_SIZES = [16, 32];
/**
 * Between the sizes the continuations stay hidden at, a continuation reaching
 * more than about two fifths of the way across a thin shape above can tint
 * that shape's far edge pixel (#6, decided 2026-12-03): no more than this, of
 * 255, at TINT_SIZES.
 */
export const TINT = 40;
/** The sizes the tint is swept at, px across the logo's longer side. */
export const TINT_SIZES = [20, 24, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 256, 320, 384, 448];

/** Points along every contour of a shape, at most `step` apart, in logo coordinates. */
export function outlinePoints(doc: LogoDocument, shapeIndex: number, step: number): Point[][] {
  const g = doc.shapes[shapeIndex]!.geometry;
  const path = g.kind === 'path' ? g : typedToPath(g);
  if (path.kind !== 'path') return [];
  return path.contours.map((c) => {
    const pts: Point[] = [c.start];
    let at = c.start;
    for (const s of c.segments) {
      const arc = s.kind === 'arc' ? arcToCenter(at, s) : null;
      const len =
        s.kind === 'cubic'
          ? Math.hypot(s.c1.x - at.x, s.c1.y - at.y) + Math.hypot(s.c2.x - s.c1.x, s.c2.y - s.c1.y) + Math.hypot(s.to.x - s.c2.x, s.to.y - s.c2.y)
          : arc
            ? Math.abs(arc.sweepAngle) * Math.max(arc.rx, arc.ry)
            : Math.hypot(s.to.x - at.x, s.to.y - at.y);
      const n = Math.max(1, Math.ceil(len / step));
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        if (s.kind === 'cubic') {
          const u = 1 - t;
          pts.push({
            x: u * u * u * at.x + 3 * u * u * t * s.c1.x + 3 * u * t * t * s.c2.x + t * t * t * s.to.x,
            y: u * u * u * at.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t * t * t * s.to.y,
          });
        } else if (arc) pts.push(pointOnCenterArc(arc, arc.startAngle + arc.sweepAngle * t));
        else pts.push({ x: at.x + (s.to.x - at.x) * t, y: at.y + (s.to.y - at.y) * t });
      }
      at = s.to;
    }
    return pts;
  });
}

/**
 * The shared boundaries of a document of cut shapes: points along each
 * shape's outline (at most `step` apart) that lie on another shape's
 * outline, within `near`. In logo coordinates.
 */
export function sharedBoundaryPoints(doc: LogoDocument, step = 0.25, near = 0.02): Point[] {
  const outlines = doc.shapes.map((_, i) => outlinePoints(doc, i, step));
  // Every outline's pieces in a grid, to find the nearest of another shape's.
  const cell = 2;
  const grid = new Map<string, { shape: number; a: Point; b: Point }[]>();
  outlines.forEach((contours, shape) => {
    for (const pts of contours) {
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i]!;
        const b = pts[i + 1]!;
        for (let gx = Math.floor(Math.min(a.x, b.x) / cell); gx <= Math.floor(Math.max(a.x, b.x) / cell); gx++) {
          for (let gy = Math.floor(Math.min(a.y, b.y) / cell); gy <= Math.floor(Math.max(a.y, b.y) / cell); gy++) {
            const key = `${gx},${gy}`;
            if (!grid.has(key)) grid.set(key, []);
            grid.get(key)!.push({ shape, a, b });
          }
        }
      }
    }
  });
  const toPiece = (p: Point, a: Point, b: Point) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
  };
  const out: Point[] = [];
  outlines.forEach((contours, shape) => {
    for (const pts of contours) {
      for (const p of pts) {
        const pieces = grid.get(`${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`) ?? [];
        if (pieces.some((q) => q.shape !== shape && toPiece(p, q.a, q.b) <= near)) out.push(p);
      }
    }
  });
  return out;
}

/** Whether point p lies inside contours drawn as polylines, by the nonzero rule. */
function inside(contours: Point[][], p: Point): boolean {
  let w = 0;
  for (const pts of contours) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const side = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y);
      if (a.y <= p.y) {
        if (b.y > p.y && side > 0) w++;
      } else if (b.y <= p.y && side < 0) w--;
    }
  }
  return w !== 0;
}

/** How far point p lies from contours drawn as polylines. */
function fromOutline(contours: Point[][], p: Point): number {
  let d = Infinity;
  for (const pts of contours) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
      d = Math.min(d, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
    }
  }
  return d;
}

/**
 * Where the stacked shape `id` covers a different region from the same cut
 * shape and its continuations together, on points every half pixel over the
 * continuations' box and a pixel round it, leaving out points within 0.05 px
 * of an outline. Empty when they cover the same.
 */
export function sameRegion(stacked: LogoDocument, cut: LogoDocument, pieces: LogoDocument, id: string): Point[] {
  const index = (doc: LogoDocument, sid: string) => doc.shapes.findIndex((s) => s.id === sid);
  const one = outlinePoints(stacked, index(stacked, id), 0.25);
  const two = outlinePoints(cut, index(cut, id), 0.25);
  const three = outlinePoints(pieces, index(pieces, `${id}-continuations`), 0.25);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const pts of three) for (const p of pts) [x0, y0, x1, y1] = [Math.min(x0, p.x), Math.min(y0, p.y), Math.max(x1, p.x), Math.max(y1, p.y)];
  const out: Point[] = [];
  for (let y = y0 - 1; y <= y1 + 1; y += 0.5) {
    for (let x = x0 - 1; x <= x1 + 1; x += 0.5) {
      const p = { x, y };
      if (inside(one, p) === (inside(two, p) || inside(three, p))) continue;
      if (Math.min(fromOutline(one, p), fromOutline(two, p), fromOutline(three, p)) < 0.05) continue;
      out.push(p);
    }
  }
  return out;
}

export interface Hidden {
  size: number;
  /** Pixels compared: those more than one pixel from every shared boundary. */
  judged: number;
  /** The largest difference in any channel or alpha, of 255 (colour premultiplied by alpha). */
  worst: number;
  /** Where it is, in logo coordinates. */
  at: Point | null;
}

/**
 * The stacked shapes against the same shapes cut at their shared boundaries,
 * drawn with no background at `size` px across the logo's longer side:
 * the largest difference everywhere more than one pixel from a shared
 * boundary (a pixel no point of which lies within one pixel of one).
 */
export async function continuationsShow(pieces: LogoDocument, cut: LogoDocument, labels: LabelLayer, size: number, rasterizer: Rasterizer): Promise<Hidden> {
  const view = seamView(labels, size);
  const { width: W, height: H, area, scale } = view;
  const draw = (doc: LogoDocument) => rasterizer.rasterize(viewSvg({ ...doc, background: null }, area), W, H);
  const [s, c] = await Promise.all([draw(pieces), draw(cut)]);
  // Pixels within one pixel of a shared boundary are left out.
  const near = new Uint8Array(W * H);
  const step = Math.min(0.25, 0.25 / scale);
  for (const p of sharedBoundaryPoints(cut, step)) {
    const x = (p.x - area.x) * scale;
    const y = (p.y - area.y) * scale;
    for (let j = Math.floor(y) - 2; j <= Math.floor(y) + 2; j++) {
      for (let i = Math.floor(x) - 2; i <= Math.floor(x) + 2; i++) {
        if (i < 0 || j < 0 || i >= W || j >= H) continue;
        const dx = Math.max(i - x, 0, x - (i + 1));
        const dy = Math.max(j - y, 0, y - (j + 1));
        if (dx * dx + dy * dy <= 1 + 1e-9) near[j * W + i] = 1;
      }
    }
  }
  let judged = 0;
  let worst = 0;
  let at: Point | null = null;
  for (let k = 0; k < W * H; k++) {
    if (near[k]) continue;
    judged++;
    const as = s.data[k * 4 + 3]!;
    const ac = c.data[k * 4 + 3]!;
    let d = Math.abs(as - ac);
    for (let ch = 0; ch < 3; ch++) d = Math.max(d, Math.abs((s.data[k * 4 + ch]! * as) / 255 - (c.data[k * 4 + ch]! * ac) / 255));
    if (d > worst) {
      worst = d;
      at = { x: area.x + ((k % W) + 0.5) / scale, y: area.y + (Math.floor(k / W) + 0.5) / scale };
    }
  }
  return { size, judged, worst, at };
}
