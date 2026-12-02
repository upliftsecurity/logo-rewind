// The measurement frame: the pixel grid every measurement is made on. The
// logo's extent comes from the shape-label map (its labelled pixels); the
// frame scales that extent so its longer side is 1024 px and adds a margin.
import type { Color, ImageLayer, LabelLayer, Matrix, Point, RgbaImage } from '../model/types.ts';
import { compositeOver, imageToLab } from './color-math.ts';
import { hardEdges } from './hard-edges.ts';
import { components, dilate } from './raster-ops.ts';
import { resampleImage, resampleLabels, type AxisMap } from './resample.ts';

export const FRAME = {
  /** The logo's longer side, in frame pixels. */
  LOGO_SIZE: 1024,
  /** Background around the logo, in frame pixels. */
  MARGIN: 32,
  /**
   * The fewest label pixels the label contract accepts across the logo's
   * longer side. Separating a logo gives its faintest outermost pixels to the
   * background, so a map made at LOGO_SIZE comes out a few pixels short.
   */
  MIN_LABEL_SIZE: 1000,
};

/** The most a label map is enlarged onto the frame: 1.024, so no label pixel covers more than 2 frame pixels across. */
const MAX_LABEL_ENLARGEMENT = FRAME.LOGO_SIZE / FRAME.MIN_LABEL_SIZE;

/**
 * The label contract with phase 2: a shape-label map must have at least
 * FRAME.MIN_LABEL_SIZE label pixels across the logo's longer side. A map with
 * FRAME.LOGO_SIZE or more is shrunk onto the frame (by majority); a slightly
 * smaller one is enlarged by at most 2.4%, never into blocks.
 */
export class LabelContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LabelContractError';
  }
}

export interface Frame {
  /** Size in pixels. */
  width: number;
  height: number;
  /** Frame pixels per logo unit. */
  scale: number;
  /** Logo coordinates of the frame's top-left corner. */
  originX: number;
  originY: number;
}

/** The transform from logo coordinates to frame pixels. */
export function frameMatrix(f: Frame): Matrix {
  return [f.scale, 0, 0, f.scale, -f.originX * f.scale, -f.originY * f.scale];
}

export function logoToFrame(f: Frame, p: Point): Point {
  return { x: (p.x - f.originX) * f.scale, y: (p.y - f.originY) * f.scale };
}

function axisMaps(f: Frame, bounds: { x: number; y: number; width: number; height: number }, pw: number, ph: number) {
  const x: AxisMap = { scale: (f.scale * bounds.width) / pw, offset: (bounds.x - f.originX) * f.scale };
  const y: AxisMap = { scale: (f.scale * bounds.height) / ph, offset: (bounds.y - f.originY) * f.scale };
  return { x, y };
}

/**
 * The frame for a shape-label map. Throws LabelContractError for a map with
 * no labelled pixels, or one coarser than the label contract allows.
 */
export function frameFromLabels(layer: LabelLayer): Frame {
  const { width: lw, height: lh, data } = layer;
  let u0 = lw;
  let v0 = lh;
  let u1 = -1;
  let v1 = -1;
  for (let v = 0; v < lh; v++) {
    for (let u = 0; u < lw; u++) {
      if (!data[v * lw + u]) continue;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
  }
  if (u1 < 0) throw new LabelContractError('The shape-label map has no labelled pixels, so there is no logo to measure');
  const sx = layer.bounds.width / lw; // logo units per label pixel
  const sy = layer.bounds.height / lh;
  const x0 = layer.bounds.x + u0 * sx;
  const x1 = layer.bounds.x + (u1 + 1) * sx;
  const y0 = layer.bounds.y + v0 * sy;
  const y1 = layer.bounds.y + (v1 + 1) * sy;
  const longerLabelPx = x1 - x0 >= y1 - y0 ? u1 + 1 - u0 : v1 + 1 - v0;
  if (longerLabelPx < FRAME.MIN_LABEL_SIZE - 1e-6) {
    throw new LabelContractError(
      `The shape-label map has ${Math.round(longerLabelPx)} pixels across the logo's longer side; ` +
        `the label contract needs at least ${FRAME.MIN_LABEL_SIZE}, so the map is enlarged by at most 2.4% for measuring`,
    );
  }
  const scale = FRAME.LOGO_SIZE / Math.max(x1 - x0, y1 - y0);
  return {
    width: Math.ceil((x1 - x0) * scale - 1e-9) + 2 * FRAME.MARGIN,
    height: Math.ceil((y1 - y0) * scale - 1e-9) + 2 * FRAME.MARGIN,
    scale,
    originX: x0 - FRAME.MARGIN / scale,
    originY: y0 - FRAME.MARGIN / scale,
  };
}

/** The label map on the frame grid. */
export function labelsOnFrame(f: Frame, layer: LabelLayer): Uint16Array {
  const { x, y } = axisMaps(f, layer.bounds, layer.width, layer.height);
  return resampleLabels(layer.data, layer.width, layer.height, x, y, f.width, f.height, MAX_LABEL_ENLARGEMENT);
}

/** The backgrounds an image is measured over: its own, or white and black when it is transparent. */
export function measurementBackgrounds(background: Color | null): Color[] {
  return background ? [background] : [WHITE, BLACK];
}

export const WHITE: Color = { r: 255, g: 255, b: 255 };
export const BLACK: Color = { r: 0, g: 0, b: 0 };

/** Where an original image's hard edges are, for looking up frame positions. */
export interface HardEdgeLookup {
  /** Hard-edge band, dilated by about 1 px, on the detector's grid. */
  near: Uint8Array;
  /**
   * Centre lines of hard-edge chains at least MIN_EDGE_CHAIN frame px long,
   * as frame points, placed to a fraction of a detector pixel.
   */
  centreLines: Point[];
  /** Edge length each centre-line point stands for, in frame px. */
  centreLineLengths: number[];
  /**
   * The centre lines followed from point to neighbouring point, with points
   * at most 1 frame px apart, for asking how far a position is from them.
   * On an enlarged original the centre-line points are as far apart as its
   * pixels; between them the line runs on.
   */
  centreLineTrace: Point[];
  isHardAt(frameX: number, frameY: number): boolean;
}

/** Hard-edge chains spanning less than this (frame px) are noise, not edges (phase 0's value). */
export const MIN_EDGE_CHAIN = 20;

/**
 * The pixels of a 1 px centre-line mask that belong to chains spanning at
 * least MIN_EDGE_CHAIN frame px (`scale` frame px per mask px) across or
 * down, as pixel centres, each with the length of line it stands for in mask
 * px: half the distance to each of its neighbours on the line (1 straight,
 * √2 diagonally). Requiring a span rather than a pixel count keeps compact
 * clumps of noise out.
 */
export function centreLinePoints(thin: Uint8Array, w: number, h: number, scale = 1): { points: Point[]; lengths: number[] } {
  const cc = components(thin, w, h, true);
  const box = new Int32Array(4 * (cc.count + 1));
  for (let c = 1; c <= cc.count; c++) box.set([w, h, -1, -1], 4 * c);
  for (let i = 0; i < w * h; i++) {
    const c = cc.labels[i]!;
    if (!c) continue;
    const x = i % w;
    const y = (i - x) / w;
    box[4 * c] = Math.min(box[4 * c]!, x);
    box[4 * c + 1] = Math.min(box[4 * c + 1]!, y);
    box[4 * c + 2] = Math.max(box[4 * c + 2]!, x);
    box[4 * c + 3] = Math.max(box[4 * c + 3]!, y);
  }
  const spans = (c: number) =>
    Math.max(box[4 * c + 2]! - box[4 * c]! + 1, box[4 * c + 3]! - box[4 * c + 1]! + 1) * scale >= MIN_EDGE_CHAIN;
  const points: Point[] = [];
  const lengths: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!thin[i] || !spans(cc.labels[i]!)) continue;
    const x = i % w;
    const y = (i - x) / w;
    const steps: number[] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx || dy) && x + dx >= 0 && y + dy >= 0 && x + dx < w && y + dy < h && thin[(y + dy) * w + x + dx]) {
          steps.push(dx && dy ? Math.SQRT2 : 1);
        }
      }
    }
    // A line's middle has two neighbours; its ends one; a crossing more.
    steps.sort((a, b) => a - b);
    const length = steps.length === 2 ? (steps[0]! + steps[1]!) / 2 : steps.length === 1 ? steps[0]! / 2 + 0.5 : 1;
    points.push({ x: x + 0.5, y: y + 0.5 });
    lengths.push(length);
  }
  return { points, lengths };
}

/** Bilinear sample of an opaque image at a continuous position (pixel centres at i + 0.5). */
function sampleRgb(img: RgbaImage, x: number, y: number): [number, number, number] {
  const { width: w, height: h, data } = img;
  const fx = Math.min(w - 1, Math.max(0, x - 0.5));
  const fy = Math.min(h - 1, Math.max(0, y - 0.5));
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const ax = fx - x0;
  const ay = fy - y0;
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const top = data[(y0 * w + x0) * 4 + c]! * (1 - ax) + data[(y0 * w + x1) * 4 + c]! * ax;
    const bottom = data[(y1 * w + x0) * 4 + c]! * (1 - ax) + data[(y1 * w + x1) * 4 + c]! * ax;
    out[c] = top * (1 - ay) + bottom * ay;
  }
  return out;
}

/** How far to each side of an edge (detector px) its two colours are read. */
const SIDE = 1.5;

/**
 * Where, along the line across an edge through (cx, cy), the colour is
 * halfway between the colours on its two sides: an anti-aliased edge's
 * exact position, since a pixel's colour mixes the two by how much of it
 * each covers. Returns the signed distance from (cx, cy), or null when the
 * two sides don't differ or the halfway point isn't within 1 px.
 */
function halfwayCrossing(img: RgbaImage, cx: number, cy: number, ax: number, ay: number): number | null {
  const a = sampleRgb(img, cx - SIDE * ax, cy - SIDE * ay);
  const b = sampleRgb(img, cx + SIDE * ax, cy + SIDE * ay);
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const dd = d[0]! * d[0]! + d[1]! * d[1]! + d[2]! * d[2]!;
  if (dd < 25) return null;
  const share = (t: number) => {
    const c = sampleRgb(img, cx + t * ax, cy + t * ay);
    return ((c[0] - a[0]) * d[0]! + (c[1] - a[1]) * d[1]! + (c[2] - a[2]) * d[2]!) / dd - 0.5;
  };
  // Search outward from the centre for the nearest crossing, in steps of 1/8 px.
  const step = 0.125;
  let prev = share(0);
  if (prev === 0) return 0;
  for (let k = 1; k * step <= 1; k++) {
    for (const sign of [1, -1]) {
      const t0 = sign * (k - 1) * step;
      const t1 = sign * k * step;
      const v0 = k === 1 ? prev : share(t0);
      const v1 = share(t1);
      if (v0 === 0) return t0;
      if ((v0 < 0) !== (v1 < 0)) return t0 + ((t1 - t0) * v0) / (v0 - v1);
    }
  }
  return null;
}

/** How far from a hard-edge pixel (detector px) a position still counts as on the edge. */
const HARD_NEAR = 1.5;

/** How far (detector px) a centre line is carried on past its end, along the hard-edge band. */
const END_REACH = 3;

/**
 * Centre lines found on an enlarged original, followed between their points:
 * each link between neighbouring points is filled with points at most 1
 * frame px apart. A line also stops a pixel or two short of where it meets
 * another edge, where the gradient turns, which on an enlarged original is
 * many frame px. So each end is carried on in its own direction, in steps of
 * 1 frame px, while the original's hard-edge band goes on, up to END_REACH
 * of its pixels.
 */
function traceLines(
  cells: Point[],
  placed: Point[],
  band: Uint8Array,
  gw: number,
  gh: number,
  toGrid: (fx: number, fy: number) => [number, number],
  framePxPerGridPx: number,
): Point[] {
  const at = new Int32Array(gw * gh).fill(-1);
  cells.forEach((p, k) => {
    at[Math.floor(p.y) * gw + Math.floor(p.x)] = k;
  });
  const neighbours = (k: number): number[] => {
    const gx = Math.floor(cells[k]!.x);
    const gy = Math.floor(cells[k]!.y);
    const out: number[] = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = gx + dx;
        const ny = gy + dy;
        if ((dx || dy) && nx >= 0 && ny >= 0 && nx < gw && ny < gh && at[ny * gw + nx]! >= 0) out.push(at[ny * gw + nx]!);
      }
    }
    return out;
  };
  const trace = placed.slice();
  const between = (a: Point, b: Point) => {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y));
    for (let s = 1; s < steps; s++) trace.push({ x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps });
  };
  cells.forEach((cell, k) => {
    const nb = neighbours(k);
    // Each link once.
    for (const j of nb) if (j > k) between(placed[k]!, placed[j]!);
    if (!nb.length) return;
    // An end: every neighbour lies on the same side.
    const off = nb.map((j) => [cells[j]!.x - cell.x, cells[j]!.y - cell.y] as const);
    for (let i = 0; i < off.length; i++) {
      for (let j = i + 1; j < off.length; j++) if (off[i]![0] * off[j]![0] + off[i]![1] * off[j]![1] <= 0) return;
    }
    // Its direction: away from the points up to 3 steps back along the line.
    const seen = new Set([k]);
    let ring = [k];
    for (let step = 0; step < 3; step++) {
      const next: number[] = [];
      for (const j of ring.flatMap(neighbours)) {
        if (seen.has(j)) continue;
        seen.add(j);
        next.push(j);
      }
      ring = next;
    }
    let cx = 0;
    let cy = 0;
    for (const j of seen) {
      if (j === k) continue;
      cx += placed[j]!.x;
      cy += placed[j]!.y;
    }
    const p = placed[k]!;
    const ux = p.x - cx / (seen.size - 1);
    const uy = p.y - cy / (seen.size - 1);
    const len = Math.hypot(ux, uy);
    if (!len) return;
    for (let t = 1; t <= END_REACH * framePxPerGridPx; t++) {
      const q = { x: p.x + (ux / len) * t, y: p.y + (uy / len) * t };
      const [gx, gy] = toGrid(q.x, q.y);
      const ix = Math.floor(gx);
      const iy = Math.floor(gy);
      if (ix < 0 || iy < 0 || ix >= gw || iy >= gh || !band[iy * gw + ix]) break;
      trace.push(q);
    }
  });
  return trace;
}

/**
 * Finds the original's hard edges. The detector runs at the coarser of the
 * image's own resolution and the frame's: on an enlarged image, a sharp step
 * would be spread over several frame pixels and look like a fade. For a
 * transparent original, an edge is hard if it is hard over either backdrop.
 */
export function originalHardEdges(f: Frame, original: ImageLayer, backgrounds: Color[]): HardEdgeLookup {
  const img = original.image;
  const { x, y } = axisMaps(f, original.bounds, img.width, img.height);
  const native = x.scale > 1 || y.scale > 1;
  let grid: RgbaImage;
  let toGrid: (fx: number, fy: number) => [number, number];
  let fromGrid: (gx: number, gy: number) => Point;
  let framePxPerGridPx: number;
  if (native) {
    // Crop the image to the frame (plus room for the blur) and detect there.
    const pad = 12;
    const ux0 = Math.max(0, Math.floor((0 - x.offset) / x.scale) - pad);
    const ux1 = Math.min(img.width, Math.ceil((f.width - x.offset) / x.scale) + pad);
    const uy0 = Math.max(0, Math.floor((0 - y.offset) / y.scale) - pad);
    const uy1 = Math.min(img.height, Math.ceil((f.height - y.offset) / y.scale) + pad);
    const cw = Math.max(1, ux1 - ux0);
    const ch = Math.max(1, uy1 - uy0);
    const data = new Uint8ClampedArray(cw * ch * 4);
    for (let r = 0; r < ch; r++) {
      const src = ((uy0 + r) * img.width + ux0) * 4;
      data.set(img.data.subarray(src, src + cw * 4), r * cw * 4);
    }
    grid = { width: cw, height: ch, data };
    toGrid = (fx, fy) => [(fx - x.offset) / x.scale - ux0, (fy - y.offset) / y.scale - uy0];
    fromGrid = (gx, gy) => ({ x: (gx + ux0) * x.scale + x.offset, y: (gy + uy0) * y.scale + y.offset });
    framePxPerGridPx = Math.max(x.scale, y.scale);
  } else {
    grid = resampleImage(img, x, y, f.width, f.height);
    toGrid = (fx, fy) => [fx, fy];
    fromGrid = (gx, gy) => ({ x: gx, y: gy });
    framePxPerGridPx = 1;
  }
  const { width: gw, height: gh } = grid;
  const band = new Uint8Array(gw * gh);
  const thin = new Uint8Array(gw * gh);
  const offsetX = new Float32Array(gw * gh);
  const offsetY = new Float32Array(gw * gh);
  for (const bg of backgrounds) {
    const seen = compositeOver(grid, bg);
    const e = hardEdges(imageToLab(seen), gw, gh);
    for (let i = 0; i < gw * gh; i++) {
      band[i] = band[i]! | e.band[i]!;
      if (e.thin[i] && !thin[i]) {
        thin[i] = 1;
        const cx = (i % gw) + 0.5;
        const cy = Math.floor(i / gw) + 0.5;
        const t = halfwayCrossing(seen, cx, cy, e.acrossX[i]!, e.acrossY[i]!);
        offsetX[i] = t === null ? e.offsetX[i]! : t * e.acrossX[i]!;
        offsetY[i] = t === null ? e.offsetY[i]! : t * e.acrossY[i]!;
      }
    }
  }
  const near = dilate(band, gw, gh, HARD_NEAR);
  const isHardAt = (fx: number, fy: number) => {
    const [gx, gy] = toGrid(fx, fy);
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    if (ix < 0 || iy < 0 || ix >= gw || iy >= gh) return false;
    return near[iy * gw + ix] === 1;
  };
  // Centre lines, each placed where the colour across the edge is halfway
  // between its two sides (or, failing that, at the peak of a parabola
  // through the gradient). On an enlarged original they are found at its own
  // resolution, where an edge's gradient has a clear peak; on the enlarged
  // image it can be a flat plateau with no middle to find.
  const found = centreLinePoints(thin, gw, gh, framePxPerGridPx);
  const lines = {
    points: found.points.map((p) => {
      const i = Math.floor(p.y) * gw + Math.floor(p.x);
      return fromGrid(p.x + offsetX[i]!, p.y + offsetY[i]!);
    }),
    lengths: found.lengths.map((l) => l * framePxPerGridPx),
  };
  // On the frame's own grid, neighbouring points are at most √2 px apart and
  // a line's end at most a couple of px short already.
  const trace =
    framePxPerGridPx > 1 ? traceLines(found.points, lines.points, band, gw, gh, toGrid, framePxPerGridPx) : lines.points.slice();
  return {
    near,
    centreLines: lines.points,
    centreLineLengths: lines.lengths,
    centreLineTrace: trace,
    isHardAt,
  };
}

/** How many frame pixels one of the original's pixels spans (the larger of its two axes). */
export function originalEnlargement(f: Frame, original: ImageLayer): number {
  const { x, y } = axisMaps(f, original.bounds, original.image.width, original.image.height);
  return Math.max(x.scale, y.scale);
}

/**
 * An image drawn over the original's area at the original's own pixel size,
 * put on the frame the way the original is, composited over each background:
 * so a result enlarged from few pixels is compared like with like.
 */
export function likeOriginalOnFrame(f: Frame, original: ImageLayer, drawn: RgbaImage, backgrounds: Color[]): RgbaImage[] {
  const { x, y } = axisMaps(f, original.bounds, drawn.width, drawn.height);
  const onFrame = resampleImage(drawn, x, y, f.width, f.height);
  return backgrounds.map((bg) => compositeOver(onFrame, bg));
}

/** The original on the frame grid, composited over each measurement background. */
export function originalOnFrame(f: Frame, original: ImageLayer, backgrounds: Color[]): RgbaImage[] {
  const img = original.image;
  const { x, y } = axisMaps(f, original.bounds, img.width, img.height);
  const onFrame = resampleImage(img, x, y, f.width, f.height);
  return backgrounds.map((bg) => compositeOver(onFrame, bg));
}
