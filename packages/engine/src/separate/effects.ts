// Effects v1 doesn't rebuild: texture or photo-like detail inside the shapes,
// and sparkles, small bright points too small to be shapes. Sparkles around
// the logo are specks the crop left out; those inside it are points much
// lighter than everything around them.
import type { Bounds, RgbaImage, SparklesWarning, TextureWarning } from '../model/types.ts';
import { deltaE76, imageToLab } from '../measure/color-math.ts';
import { components, distanceTransform, gaussianBlur, gaussianBlurPlane } from '../measure/raster-ops.ts';

export const EFFECTS = {
  /** Fine detail is a pixel's CIE76 distance from its surroundings blurred at this sigma, in px. */
  DETAIL_SIGMA: 2,
  /** Only pixels at least this far inside a shape count, in px: an outline is detail too. */
  EDGE_CLEARANCE: 4,
  /** A pixel is textured when its fine detail is over this. */
  TEXTURE_LEVEL: 4,
  /** The warning fires when this share of the shapes' pixels (away from edges) is textured. */
  TEXTURE_SHARE: 0.2,
  /** A sparkle's pixels are at least this much lighter (CIELAB L) than their surroundings... */
  SPARKLE_LIFT: 15,
  /** ... blurred at this sigma, in px. */
  SPARKLE_SIGMA: 4,
  /** A sparkle fits in a box this many px across... */
  SPARKLE_SIZE: 16,
  /** ... is at least this many px across each way... */
  SPARKLE_MIN_SIDE: 2,
  /** ... and stands alone: this share of the ring RING px around its box is SPARKLE_LIFT darker than its brightest pixel. */
  SPARKLE_RING: 3,
  SPARKLE_ALONE: 0.8,
  /** The warning fires on this many sparkles or more. */
  SPARKLE_COUNT: 8,
};

/**
 * The effects a separated frame relies on: `labels` its shapes (0
 * background), and `specks` the boxes of the specks the crop left out, in
 * frame px.
 */
export function findEffects(frame: RgbaImage, labels: Int32Array, specks: Bounds[]): (TextureWarning | SparklesWarning)[] {
  const { width: w, height: h } = frame;
  const lab = imageToLab(frame);
  const out: (TextureWarning | SparklesWarning)[] = [];

  // Texture: fine detail over much of the shapes, away from their edges.
  const blur = gaussianBlur(lab, w, h, 3, EFFECTS.DETAIL_SIGMA);
  // Distance from the nearest pixel of another label (or the background).
  const outline = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const x = i % w;
    const l = labels[i]!;
    if (!l || (x > 0 && labels[i - 1] !== l) || (x < w - 1 && labels[i + 1] !== l) || (i >= w && labels[i - w] !== l) || (i < w * (h - 1) && labels[i + w] !== l)) outline[i] = 1;
  }
  const fromEdge = distanceTransform(outline, w, h);
  let n = 0;
  let textured = 0;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let i = 0; i < w * h; i++) {
    if (!labels[i] || fromEdge[i]! <= EFFECTS.EDGE_CLEARANCE) continue;
    n++;
    const d = deltaE76(lab[i * 3]!, lab[i * 3 + 1]!, lab[i * 3 + 2]!, blur[i * 3]!, blur[i * 3 + 1]!, blur[i * 3 + 2]!);
    if (d <= EFFECTS.TEXTURE_LEVEL) continue;
    textured++;
    const x = i % w;
    const y = (i - x) / w;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const share = n ? textured / n : 0;
  if (share >= EFFECTS.TEXTURE_SHARE) {
    out.push({ kind: 'texture', share, places: [{ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }] });
  }

  // Sparkles: small bright blobs.
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = lab[i * 3]!;
  const around = gaussianBlurPlane(L, w, h, EFFECTS.SPARKLE_SIGMA);
  const bright = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) bright[i] = L[i]! - around[i]! >= EFFECTS.SPARKLE_LIFT ? 1 : 0;
  const cc = components(bright, w, h, true);
  const boxes = new Int32Array((cc.count + 1) * 4);
  for (let c = 1; c <= cc.count; c++) boxes.set([w, h, -1, -1], c * 4);
  for (let i = 0; i < w * h; i++) {
    const c = cc.labels[i]!;
    if (!c) continue;
    const x = i % w;
    const y = (i - x) / w;
    const b = c * 4;
    if (x < boxes[b]!) boxes[b] = x;
    if (y < boxes[b + 1]!) boxes[b + 1] = y;
    if (x > boxes[b + 2]!) boxes[b + 2] = x;
    if (y > boxes[b + 3]!) boxes[b + 3] = y;
  }
  const peak = new Float32Array(cc.count + 1);
  for (let i = 0; i < w * h; i++) {
    const c = cc.labels[i]!;
    if (c && L[i]! > peak[c]!) peak[c] = L[i]!;
  }
  const isSparkle = (bw: number, bh: number) => Math.min(bw, bh) >= EFFECTS.SPARKLE_MIN_SIDE && Math.max(bw, bh) <= EFFECTS.SPARKLE_SIZE;
  // Specks wholly outside the frame; those inside it are judged with its pixels.
  const sparkles = specks.filter((b) => (b.x + b.width <= 0 || b.y + b.height <= 0 || b.x >= w || b.y >= h) && isSparkle(b.width, b.height));
  const r = EFFECTS.SPARKLE_RING;
  for (let c = 1; c <= cc.count; c++) {
    const b = c * 4;
    const bx0 = boxes[b]!;
    const by0 = boxes[b + 1]!;
    const bw = boxes[b + 2]! - bx0 + 1;
    const bh = boxes[b + 3]! - by0 + 1;
    if (!isSparkle(bw, bh)) continue;
    let ring = 0;
    let dark = 0;
    for (let y = by0 - r; y < by0 + bh + r; y++) {
      for (let x = bx0 - r; x < bx0 + bw + r; x++) {
        if (x >= bx0 - r + 1 && x < bx0 + bw + r - 1 && y > by0 - r && y < by0 + bh + r - 1) continue;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        ring++;
        if (L[y * w + x]! <= peak[c]! - EFFECTS.SPARKLE_LIFT) dark++;
      }
    }
    if (!ring || dark / ring < EFFECTS.SPARKLE_ALONE) continue;
    sparkles.push({ x: bx0, y: by0, width: bw, height: bh });
  }
  if (sparkles.length >= EFFECTS.SPARKLE_COUNT) out.push({ kind: 'sparkles', count: sparkles.length, places: sparkles });
  return out;
}
