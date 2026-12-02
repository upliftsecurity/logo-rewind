// Where shading decides which shape is on top. A shape that darkens to the
// background colour toward another shape's hard edge loses its own outline
// along that edge: it passes under the other shape, and the split can't
// see where it ends. From each stretch of outline that fades into the
// background, look along the direction the shape darkens; when that runs
// head on into another shape's hard edge, the pair is warned about, with the
// stretches where it happens.
import type { Bounds, Color, RgbaImage, ShadingOrderWarning } from '../model/types.ts';
import { deltaE76, imageToLab, rgbToLab } from '../measure/color-math.ts';
import { gaussianBlurPlane } from '../measure/raster-ops.ts';
import { OUTLINE } from './matte.ts';

export const ORDER = {
  /** Px of smoothing for the direction a shape darkens in. */
  SIGMA: 4,
  /** How far to look, in px. */
  REACH: 160,
  /** The look must be within this many degrees of the other edge's inward normal. */
  FACING: 35,
  /** Px of facing outline a pair of shapes needs to be warned about. */
  MIN_STRETCH: 25,
  /** Facing outline pixels up to this far apart are one place. */
  RUN_GAP: 6,
};

/** The outward normal of shape `l`'s outline near (x, y), from a 7 × 7 window. */
function outwardNormal(labels: Int32Array, w: number, h: number, x: number, y: number, l: number): [number, number] {
  let sx = 0;
  let sy = 0;
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      if (labels[ny * w + nx] === l) {
        sx -= dx;
        sy -= dy;
      }
    }
  }
  const len = Math.hypot(sx, sy) || 1;
  return [sx / len, sy / len];
}

/** Boxes around runs of `pixels`, where pixels up to RUN_GAP px apart are one run. */
function runs(pixels: number[], w: number): Bounds[] {
  const set = new Set(pixels);
  const seen = new Set<number>();
  const out: Bounds[] = [];
  const g = ORDER.RUN_GAP;
  for (const p of pixels) {
    if (seen.has(p)) continue;
    seen.add(p);
    const stack = [p];
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      for (let dy = -g; dy <= g; dy++) {
        for (let dx = -g; dx <= g; dx++) {
          if (x + dx < 0 || x + dx >= w) continue;
          const j = (y + dy) * w + x + dx;
          if (set.has(j) && !seen.has(j)) {
            seen.add(j);
            stack.push(j);
          }
        }
      }
    }
    out.push({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 });
  }
  return out;
}

/**
 * The shading-order warnings for a separated frame: `labels` its shapes,
 * `edges` its outline marks, `nearHard` the pixels near a hard edge, and
 * `background` the colour shapes darken toward.
 */
export function shadingOrder(frame: RgbaImage, labels: Int32Array, edges: Uint8Array, nearHard: Uint8Array, background: Color): ShadingOrderWarning[] {
  const { width: w, height: h } = frame;
  const lab = imageToLab(frame);
  const bg = rgbToLab(background.r, background.g, background.b);
  const distance = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) distance[i] = deltaE76(lab[i * 3]!, lab[i * 3 + 1]!, lab[i * 3 + 2]!, bg[0], bg[1], bg[2]);
  const smooth = gaussianBlurPlane(distance, w, h, ORDER.SIGMA);
  const at = (x: number, y: number) => smooth[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))]!;
  const cosFacing = Math.cos((ORDER.FACING * Math.PI) / 180);
  const hits = new Map<string, number[]>();
  for (let i = 0; i < w * h; i++) {
    if (edges[i] !== OUTLINE.FADE) continue;
    const l = labels[i]!;
    const x = i % w;
    const y = (i - x) / w;
    if (![i - 1, i + 1, i - w, i + w].some((j, k) => (k < 2 ? (k === 0 ? x > 0 : x < w - 1) : k === 2 ? y > 0 : y < h - 1) && labels[j] === 0)) continue;
    // The direction the shape darkens in: down the distance from the background.
    const gx = (at(x + 1, y) - at(x - 1, y)) / 2;
    const gy = (at(x, y + 1) - at(x, y - 1)) / 2;
    const g = Math.hypot(gx, gy);
    if (g < 1e-3) continue;
    const rx = -gx / g;
    const ry = -gy / g;
    for (let t = 1; t <= ORDER.REACH; t++) {
      const px = Math.round(x + rx * t);
      const py = Math.round(y + ry * t);
      if (px < 0 || py < 0 || px >= w || py >= h) break;
      const other = labels[py * w + px]!;
      if (other === l || other === 0) continue;
      if (!nearHard[py * w + px]) break;
      const [nx, ny] = outwardNormal(labels, w, h, px, py, other);
      if (-(rx * nx + ry * ny) >= cosFacing) {
        const key = `${l} ${other}`;
        if (!hits.has(key)) hits.set(key, []);
        hits.get(key)!.push(i);
      }
      break;
    }
  }
  const out: ShadingOrderWarning[] = [];
  for (const [key, pixels] of hits) {
    if (pixels.length < ORDER.MIN_STRETCH) continue;
    const [a, b] = key.split(' ').map(Number) as [number, number];
    out.push({ kind: 'shading-order', labelIds: [a, b], places: runs(pixels, w) });
  }
  return out.sort((p, q) => p.labelIds[0] - q.labelIds[0] || p.labelIds[1] - q.labelIds[1]);
}
