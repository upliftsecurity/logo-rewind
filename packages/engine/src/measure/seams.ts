// Seams: lines of background between shapes that touch (#6). Each edge is
// anti-aliased on its own, so where two shapes only meet, about a quarter of
// the background shows along their shared boundary; stacking a lower shape
// under the upper one removes it. Two measures, at a given size across the
// logo's longer side, of the shapes drawn with no background:
//
// - Inside the logo: the most background any pixel lying wholly inside the
//   logo shows. Inside is the shape-label map shrunk by SEAMS.INSET, so a
//   pixel the logo's own outline passes through is never judged, and the
//   shapes' outlines taken together (drawn as one path, which has no edge
//   where two shapes meet), so a corner the fit draws sharp where the map's
//   pixels round it isn't taken for a seam. Pixels within SEAMS.JUNCTION of
//   where three regions meet are reported apart: there a continuation may
//   have to stop short of the shared boundary's end.
// - Along shared boundaries: at tab sizes few pixels lie wholly inside a logo
//   of thin strokes, so the drawing is compared with the same drawing made
//   SEAMS.SUPERSAMPLE times as large and averaged down, where no seam can
//   show. In the pixels the label map's shared boundaries pass through, how
//   much more covered the drawing is (negative: less, a line of background;
//   positive: more, a continuation showing), averaged along every shared
//   boundary and over placements of the logo spread evenly across a pixel by
//   a low-discrepancy sequence. A single placement can move the figure by
//   ten points, and a regular grid lines up with the renderer's own
//   sub-pixel sampling. The average is signed, so a gap closed in one place
//   raises it as much as darkening added in another; each site's own
//   average over the placements is also summed by its sign, the gap share
//   and the darkening share, which judge the two apart.
//
// Both read only how covered each pixel is, so each shape whose paint hides
// what lies under it is drawn in one solid colour (coverageDrawing).
import { arcToCenter, pointOnCenterArc } from '../model/geometry.ts';
import { paintIsOpaque } from '../model/paint.ts';
import { typedToPath } from '../model/transform-geometry.ts';
import type { Bounds, Contour, LabelLayer, LogoDocument, Point, Segment } from '../model/types.ts';
import type { Rasterizer } from '../raster/rasterizer.ts';
import { squaredDistance } from '../small/distance.ts';
import { viewSvg } from './render.ts';
import { withoutGlows } from '../model/glow.ts';

export const SEAMS = {
  /** Share of the logo's longer side the label map is shrunk by to find pixels inside the logo: 2 px at the 1024 scale. */
  INSET: 2 / 1024,
  /**
   * Share of the logo's longer side round each point where three regions
   * meet within which the inside measure reports apart: 6 px at the 1024
   * scale. There a continuation keeps clear of the shape above's other edge,
   * or can't cross a straight run of the shape below without an anchor point
   * on it, and the line of background two cut shapes leave can stay.
   */
  JUNCTION: 6 / 1024,
  /** The reference drawing is made this many times as large and averaged down. */
  SUPERSAMPLE: 16,
  /** Placements of the logo across a pixel. */
  PLACEMENTS: 256,
};

const BLACK = { kind: 'solid' as const, color: { r: 0, g: 0, b: 0 }, opacity: 1 };

/**
 * The document as the seam measures draw it, with no background: each shape
 * whose paint hides what lies under it in solid black, any other and the
 * glows as painted. Their colours don't change how covered a pixel is, but
 * the renderer's path for them can: Skia rounds a gradient's edge pixels
 * differently on x64 and on ARM64, by enough to move the knot's seams along
 * shared boundaries at 16 px by 0.15 points. Drawn in solid black, the
 * knot's figures there were the same on both (#130).
 */
export function coverageDrawing(doc: LogoDocument): LogoDocument {
  return { ...doc, background: null, shapes: doc.shapes.map((s) => (paintIsOpaque(doc, s.paint) ? { ...s, paint: BLACK } : s)) };
}

/** The logo's extent in label pixels: its labelled pixels' box. */
function labelBox(labels: LabelLayer): { x0: number; y0: number; x1: number; y1: number } | null {
  const { width: w, height: h, data } = labels;
  let x0 = w;
  let y0 = h;
  let x1 = 0;
  let y1 = 0;
  for (let i = 0; i < w * h; i++) {
    if (!data[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x + 1 > x1) x1 = x + 1;
    if (y + 1 > y1) y1 = y + 1;
  }
  return x1 > x0 ? { x0, y0, x1, y1 } : null;
}

/** Label pixels to logo coordinates. */
function toLogo(labels: LabelLayer): (x: number, y: number) => { x: number; y: number } {
  const { bounds: b, width: w, height: h } = labels;
  return (x, y) => ({ x: b.x + (x * b.width) / w, y: b.y + (y * b.height) / h });
}

/**
 * The area of the logo to draw so that its longer side spans `size` pixels,
 * the logo's top left `ox`, `oy` pixels into the first one; and the drawing's
 * size, a pixel wider and taller than the logo needs.
 */
export function seamView(labels: LabelLayer, size: number, ox = 0, oy = 0): { area: Bounds; width: number; height: number; scale: number; box: { x0: number; y0: number; x1: number; y1: number } } {
  const box = labelBox(labels);
  if (!box) throw new Error('The shape-label map has no shapes to draw.');
  const logo = toLogo(labels);
  const a = logo(box.x0, box.y0);
  const b = logo(box.x1, box.y1);
  const scale = size / Math.max(b.x - a.x, b.y - a.y);
  const width = Math.ceil((b.x - a.x) * scale + ox) + 1;
  const height = Math.ceil((b.y - a.y) * scale + oy) + 1;
  return { area: { x: a.x - ox / scale, y: a.y - oy / scale, width: width / scale, height: height / scale }, width, height, scale, box };
}

/** Points along a contour: its ends and, on curves, 8 points between. */
function contourPoints(c: Contour): Point[] {
  const pts: Point[] = [c.start];
  let at = c.start;
  for (const s of c.segments) {
    if (s.kind === 'cubic') {
      for (let k = 1; k < 8; k++) {
        const t = k / 8;
        const u = 1 - t;
        pts.push({ x: u * u * u * at.x + 3 * u * u * t * s.c1.x + 3 * u * t * t * s.c2.x + t * t * t * s.to.x, y: u * u * u * at.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t * t * t * s.to.y });
      }
    } else if (s.kind === 'arc') {
      const a = arcToCenter(at, s);
      if (a) for (let k = 1; k < 8; k++) pts.push(pointOnCenterArc(a, a.startAngle + (a.sweepAngle * k) / 8));
    }
    pts.push(s.to);
    at = s.to;
  }
  return pts;
}

/** Twice a contour's signed area (positive runs clockwise, y down). */
function signedArea(c: Contour): number {
  const p = contourPoints(c);
  let a = 0;
  for (let i = 0; i < p.length; i++) a += p[i]!.x * p[(i + 1) % p.length]!.y - p[(i + 1) % p.length]!.x * p[i]!.y;
  return a;
}

/** A contour run the other way. */
function reversed(c: Contour): Contour {
  const ends = [c.start, ...c.segments.map((s) => s.to)];
  const segments: Segment[] = [];
  for (let i = c.segments.length - 1; i >= 0; i--) {
    const s = c.segments[i]!;
    const to = ends[i]!;
    segments.push(s.kind === 'line' ? { kind: 'line', to } : s.kind === 'cubic' ? { kind: 'cubic', c1: s.c2, c2: s.c1, to } : { ...s, sweep: !s.sweep, to });
  }
  return { start: ends[ends.length - 1]!, segments, closed: c.closed };
}

/**
 * The document's shapes as one black path: each shape's contours, turned
 * so its largest runs clockwise, all in one nonzero path. Drawn, it has no
 * edge where two shapes meet, so it covers a pixel wholly inside the shapes
 * taken together.
 */
export function asOne(doc: LogoDocument): LogoDocument {
  const contours: Contour[] = [];
  for (const shape of doc.shapes) {
    const g = shape.geometry.kind === 'path' ? shape.geometry : typedToPath(shape.geometry);
    if (g.kind !== 'path' || !g.contours.length) continue;
    const areas = g.contours.map(signedArea);
    const largest = areas.reduce((m, a, i) => (Math.abs(a) > Math.abs(areas[m]!) ? i : m), 0);
    contours.push(...(areas[largest]! < 0 ? g.contours.map(reversed) : g.contours));
  }
  const black = { kind: 'solid' as const, color: { r: 0, g: 0, b: 0 }, opacity: 1 };
  return { ...withoutGlows(doc), background: null, gradients: [], shapes: [{ id: 'logo', order: 0, geometry: { kind: 'path', contours, fillRule: 'nonzero' }, paint: black, flat: black }] };
}

export interface InsideSeam {
  /** Pixels across the logo's longer side. */
  size: number;
  /** Pixels lying wholly inside the logo, beyond SEAMS.JUNCTION of where three regions meet. */
  judged: number;
  /** The most background (0 to 1) any of them shows. */
  worst: number;
  /** Pixels lying wholly inside the logo within SEAMS.JUNCTION of where three regions meet. */
  nearJunctions: number;
  /** The most background any of those shows. */
  worstNearJunctions: number;
}

/**
 * How much background shows in the pixels lying wholly inside the logo, drawn
 * at `size` with no background. The shapes taken together are `outline`'s:
 * by default the document's own; for stacked shapes, the same shapes cut at
 * their shared boundaries, which cover the same, with no outline lying inside
 * a shape for the renderer to round.
 */
export async function seamsInside(doc: LogoDocument, labels: LabelLayer, size: number, rasterizer: Rasterizer, outline: LogoDocument = doc): Promise<InsideSeam> {
  const { width: w, height: h, data } = labels;
  const view = seamView(labels, size);
  // Inside: labelled pixels further than the inset from the background.
  const bg = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) bg[i] = data[i] ? 0 : 1;
  const d2 = squaredDistance(bg, w, h);
  const inset = SEAMS.INSET * Math.max(view.box.x1 - view.box.x0, view.box.y1 - view.box.y0);
  const inner = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[y * w + x] !== 0 && d2[y * w + x]! > (inset + 0.5) ** 2;
  // Near junctions: label pixels within SEAMS.JUNCTION of a pixel corner where three or more regions meet.
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : data[y * w + x]!);
  const corner = new Uint8Array(w * h);
  for (let y = 0; y <= h; y++) {
    for (let x = 0; x <= w; x++) {
      const four = new Set([at(x - 1, y - 1), at(x, y - 1), at(x - 1, y), at(x, y)]);
      if (four.size < 3) continue;
      for (const [cx, cy] of [[x - 1, y - 1], [x, y - 1], [x - 1, y], [x, y]] as const) if (cx >= 0 && cy >= 0 && cx < w && cy < h) corner[cy * w + cx] = 1;
    }
  }
  const j2 = squaredDistance(corner, w, h);
  const reach = SEAMS.JUNCTION * Math.max(view.box.x1 - view.box.x0, view.box.y1 - view.box.y0);
  const nearJunction = (x: number, y: number) => j2[y * w + x]! <= reach * reach;
  const img = await rasterizer.rasterize(viewSvg(coverageDrawing(doc), view.area), view.width, view.height);
  const one = await rasterizer.rasterize(viewSvg(asOne(outline), view.area), view.width, view.height);
  // Drawn pixel (i, j) in label pixels.
  const px = (labels.width / labels.bounds.width) / view.scale;
  const py = (labels.height / labels.bounds.height) / view.scale;
  const lx = (i: number) => view.box.x0 + i * px;
  const ly = (j: number) => view.box.y0 + j * py;
  let judged = 0;
  let worst = 0;
  let nearJunctions = 0;
  let worstNearJunctions = 0;
  for (let j = 0; j < view.height; j++) {
    for (let i = 0; i < view.width; i++) {
      let ok = one.data[(j * view.width + i) * 4 + 3] === 255;
      let near = false;
      for (let y = Math.floor(ly(j)); y < Math.ceil(ly(j + 1)) && ok; y++) {
        for (let x = Math.floor(lx(i)); x < Math.ceil(lx(i + 1)) && ok; x++) {
          if (!inner(x, y)) ok = false;
          else if (nearJunction(x, y)) near = true;
        }
      }
      if (!ok) continue;
      const background = 1 - img.data[(j * view.width + i) * 4 + 3]! / 255;
      if (near) {
        nearJunctions++;
        worstNearJunctions = Math.max(worstNearJunctions, background);
      } else {
        judged++;
        worst = Math.max(worst, background);
      }
    }
  }
  return { size, judged, worst, nearJunctions, worstNearJunctions };
}

/** The label map's shared boundaries: the midpoints of pixel edges between two shapes, in label pixels. */
export function sharedBoundarySites(labels: LabelLayer): { x: number; y: number }[] {
  const { width: w, height: h, data } = labels;
  const sites: { x: number; y: number }[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = data[y * w + x]!;
      if (!p) continue;
      if (x + 1 < w && data[y * w + x + 1] && data[y * w + x + 1] !== p) sites.push({ x: x + 1, y: y + 0.5 });
      if (y + 1 < h && data[(y + 1) * w + x] && data[(y + 1) * w + x] !== p) sites.push({ x: x + 0.5, y: y + 1 });
    }
  }
  return sites;
}

export interface BoundarySeam {
  size: number;
  /** Pixel edges between two shapes on the label map. */
  sites: number;
  placements: number;
  /** How much more covered the drawing is than its supersampled reference, averaged (−1 to 1); negative is a line of background. */
  mean: number;
  /** The sites less covered than the reference, by how much, over all sites (0 to 1): each site averaged over the placements first. */
  gaps: number;
  /** The sites more covered than the reference, by how much, over all sites (0 to 1), likewise. `mean` is `darkening − gaps`, to rounding. */
  darkening: number;
}

/** The R2 low-discrepancy sequence's nth point (Roberts), from `start`: placements that fill a pixel evenly at every count. */
export function placement(n: number, start: [number, number] = [0, 0]): [number, number] {
  const g = 1.32471795724474602596;
  return [(start[0] + n / g) % 1, (start[1] + n / (g * g)) % 1];
}

/**
 * How much more covered the pixels the shared boundaries pass through are,
 * drawn at `size` with no background, than the same drawing made
 * SEAMS.SUPERSAMPLE times as large and averaged down: averaged along all of
 * them and over `placements` placements of the logo across a pixel, from
 * `start` in the sequence; and that average's two sides, the gap share and
 * the darkening share. Null when the logo has no shared boundaries.
 */
export async function seamsAlongBoundaries(
  doc: LogoDocument,
  labels: LabelLayer,
  size: number,
  rasterizer: Rasterizer,
  options: { placements?: number; start?: [number, number] } = {},
): Promise<BoundarySeam | null> {
  const sites = sharedBoundarySites(labels);
  if (!sites.length) return null;
  const N = options.placements ?? SEAMS.PLACEMENTS;
  const k = SEAMS.SUPERSAMPLE;
  const drawn = coverageDrawing(doc);
  let sum = 0;
  const each = new Float64Array(sites.length);
  for (let n = 1; n <= N; n++) {
    const [ox, oy] = placement(n, options.start);
    const view = seamView(labels, size, ox, oy);
    const svg = viewSvg(drawn, view.area);
    const d = await rasterizer.rasterize(svg, view.width, view.height);
    const r = await rasterizer.rasterize(svg, view.width * k, view.height * k);
    const W = view.width;
    const ref = new Float64Array(W * view.height);
    for (let y = 0; y < view.height * k; y++) {
      const row = Math.floor(y / k) * W;
      for (let x = 0; x < W * k; x++) ref[row + Math.floor(x / k)]! += r.data[(y * W * k + x) * 4 + 3]!;
    }
    // A site's drawn pixel.
    const sx = (view.scale * labels.bounds.width) / labels.width;
    const sy = (view.scale * labels.bounds.height) / labels.height;
    let s = 0;
    sites.forEach((p, q) => {
      const i = Math.min(W - 1, Math.floor((p.x - view.box.x0) * sx + ox));
      const j = Math.min(view.height - 1, Math.floor((p.y - view.box.y0) * sy + oy));
      const v = d.data[(j * W + i) * 4 + 3]! / 255 - ref[j * W + i]! / (255 * k * k);
      s += v;
      each[q]! += v;
    });
    sum += s / sites.length;
  }
  let gaps = 0;
  let darkening = 0;
  for (const v of each) {
    if (v < 0) gaps -= v;
    else darkening += v;
  }
  const n = sites.length * N;
  return { size, sites: sites.length, placements: N, mean: sum / N, gaps: gaps / n, darkening: darkening / n };
}
