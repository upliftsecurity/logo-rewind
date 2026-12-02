// Cropping an opened image to its logo, at the measuring scale: the logo's
// longer side becomes SEPARATE_FRAME.LOGO_SIZE px, with SEPARATE_FRAME.MARGIN
// px of background around it, so separation's pixel settings mean the same on
// every image. Phase 0's crop (experiments/phase-0/scripts/prepare.mjs).
import type { Color, RgbaImage } from '../model/types.ts';
import { createImage } from '../image/image.ts';
import { deltaE76, rgbToLab } from '../measure/color-math.ts';
import { components } from '../measure/raster-ops.ts';

export const SEPARATE_FRAME = {
  /** The logo's longer side, in px of the separation frame. */
  LOGO_SIZE: 1024,
  /** Background kept around the logo, in px of the separation frame. */
  MARGIN: 32,
  /** Width of the image border, in input px, whose median is the background colour. */
  BORDER: 8,
  /** A pixel belongs to the logo when it is more than this CIE76 distance from the background. */
  LOGO_DELTA_E: 12,
  /** Specks smaller than this share of the image don't count toward the logo's box. */
  MIN_SPECK: 0.0002,
};

/** Where the logo is in the input, and how the separation frame maps to it. */
export interface Crop {
  /** The logo's box, in input px. */
  box: { x: number; y: number; width: number; height: number };
  /** Frame px per input px. */
  scale: number;
  /** Frame px of background around the logo. */
  margin: number;
  /** The input position of the frame's top left corner: frame x = (input x − originX) · scale. */
  originX: number;
  originY: number;
}

/** The median colour of the image's border, BORDER px wide (alpha ignored). */
export function borderBackground(img: RgbaImage, border: number = SEPARATE_FRAME.BORDER): Color {
  const { width: w, height: h, data } = img;
  const channels: number[][] = [[], [], []];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x >= border && x < w - border && y >= border && y < h - border) continue;
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) channels[c]!.push(data[i + c]!);
    }
  }
  const median = (v: number[]) => Float64Array.from(v).sort()[v.length >> 1]!;
  return { r: median(channels[0]!), g: median(channels[1]!), b: median(channels[2]!) };
}

/** The box around every pixel far from the background, specks left out; null when there are none. */
export function logoBox(img: RgbaImage, background: Color): Crop['box'] | null {
  const { width: w, height: h, data } = img;
  const bg = rgbToLab(background.r, background.g, background.b);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const lab = rgbToLab(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
    mask[i] = deltaE76(lab[0], lab[1], lab[2], bg[0], bg[1], bg[2]) > SEPARATE_FRAME.LOGO_DELTA_E ? 1 : 0;
  }
  const cc = components(mask, w, h, true);
  const box = new Int32Array((cc.count + 1) * 4);
  for (let l = 1; l <= cc.count; l++) box.set([w, h, -1, -1], l * 4);
  for (let i = 0; i < w * h; i++) {
    const l = cc.labels[i]!;
    if (!l) continue;
    const x = i % w;
    const y = (i - x) / w;
    const b = l * 4;
    if (x < box[b]!) box[b] = x;
    if (y < box[b + 1]!) box[b + 1] = y;
    if (x > box[b + 2]!) box[b + 2] = x;
    if (y > box[b + 3]!) box[b + 3] = y;
  }
  const minSize = SEPARATE_FRAME.MIN_SPECK * w * h;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let l = 1; l <= cc.count; l++) {
    if (cc.sizes[l]! < minSize) continue;
    x0 = Math.min(x0, box[l * 4]!);
    y0 = Math.min(y0, box[l * 4 + 1]!);
    x1 = Math.max(x1, box[l * 4 + 2]!);
    y1 = Math.max(y1, box[l * 4 + 3]!);
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** The Mitchell–Netravali filter, B = C = 1/3: little ringing, so hard edges grow no halos. */
function mitchell(t: number): number {
  const B = 1 / 3;
  const C = 1 / 3;
  const x = Math.abs(t);
  if (x < 1) return ((12 - 9 * B - 6 * C) * x ** 3 + (-18 + 12 * B + 6 * C) * x ** 2 + (6 - 2 * B)) / 6;
  if (x < 2) return ((-B - 6 * C) * x ** 3 + (6 * B + 30 * C) * x ** 2 + (-12 * B - 48 * C) * x + (8 * B + 24 * C)) / 6;
  return 0;
}

interface Taps {
  /** Input samples; -1 for one past the image's edge, which is background. */
  index: number[];
  weight: number[];
}

/**
 * Per output sample: input samples and weights. Output pixel i covers input
 * [start + i·step, start + (i + 1)·step).
 */
function axisTaps(inLen: number, outLen: number, start: number, step: number): Taps[] {
  const widen = Math.max(1, step); // the filter widens when shrinking
  const support = 2 * widen;
  const taps: Taps[] = [];
  for (let i = 0; i < outLen; i++) {
    const center = start + (i + 0.5) * step;
    const index: number[] = [];
    const weight: number[] = [];
    let sum = 0;
    for (let s = Math.floor(center - support); s <= Math.ceil(center + support); s++) {
      const wt = mitchell((s + 0.5 - center) / widen);
      if (wt === 0) continue;
      index.push(s >= 0 && s < inLen ? s : -1);
      weight.push(wt);
      sum += wt;
    }
    taps.push({ index, weight: weight.map((v) => v / sum) });
  }
  return taps;
}

/**
 * The input rectangle (x, y, width, height), which may be fractional and reach
 * past the image, resampled to outW × outH opaque pixels. Past the image is
 * background, so a logo that touches the image's edge ends there, as it would
 * on a wider image.
 */
export function resampleRect(
  img: RgbaImage,
  background: Color,
  x: number,
  y: number,
  width: number,
  height: number,
  outW: number,
  outH: number,
): RgbaImage {
  const xt = axisTaps(img.width, outW, x, width / outW);
  const yt = axisTaps(img.height, outH, y, height / outH);
  const src = img.data;
  const bg = [background.r, background.g, background.b];
  // Rows first, into floats.
  const tmp = new Float32Array(outW * img.height * 3);
  for (let sy = 0; sy < img.height; sy++) {
    for (let ox = 0; ox < outW; ox++) {
      const { index, weight } = xt[ox]!;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < index.length; k++) {
        const sx = index[k]!;
        const wt = weight[k]!;
        if (sx < 0) {
          r += bg[0]! * wt;
          g += bg[1]! * wt;
          b += bg[2]! * wt;
          continue;
        }
        const si = (sy * img.width + sx) * 4;
        r += src[si]! * wt;
        g += src[si + 1]! * wt;
        b += src[si + 2]! * wt;
      }
      const ti = (sy * outW + ox) * 3;
      tmp[ti] = r;
      tmp[ti + 1] = g;
      tmp[ti + 2] = b;
    }
  }
  const out = createImage(outW, outH, [0, 0, 0, 255]);
  for (let oy = 0; oy < outH; oy++) {
    const { index, weight } = yt[oy]!;
    for (let ox = 0; ox < outW; ox++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < index.length; k++) {
        const sy = index[k]!;
        const wt = weight[k]!;
        if (sy < 0) {
          // A row past the image is all background, so its filtered value is too.
          r += bg[0]! * wt;
          g += bg[1]! * wt;
          b += bg[2]! * wt;
          continue;
        }
        const ti = (sy * outW + ox) * 3;
        r += tmp[ti]! * wt;
        g += tmp[ti + 1]! * wt;
        b += tmp[ti + 2]! * wt;
      }
      const oi = (oy * outW + ox) * 4;
      out.data[oi] = Math.round(r);
      out.data[oi + 1] = Math.round(g);
      out.data[oi + 2] = Math.round(b);
    }
  }
  return out;
}

export class NoLogoError extends Error {
  constructor() {
    super('No logo was found: every pixel is close to the background colour');
    this.name = 'NoLogoError';
  }
}

/**
 * The separation frame for an opaque image: its background colour, the
 * logo's box, and the image cropped to the logo (plus the margin) and scaled
 * so the logo's longer side is LOGO_SIZE px. Throws NoLogoError when nothing
 * stands out from the background.
 */
export function cropToLogo(img: RgbaImage): { image: RgbaImage; background: Color; crop: Crop } {
  const background = borderBackground(img);
  const box = logoBox(img, background);
  if (!box) throw new NoLogoError();
  const { LOGO_SIZE, MARGIN } = SEPARATE_FRAME;
  const scale = LOGO_SIZE / Math.max(box.width, box.height);
  const outW = Math.round(box.width * scale) + 2 * MARGIN;
  const outH = Math.round(box.height * scale) + 2 * MARGIN;
  const originX = box.x - MARGIN / scale;
  const originY = box.y - MARGIN / scale;
  const image = resampleRect(img, background, originX, originY, outW / scale, outH / scale, outW, outH);
  return { image, background, crop: { box, scale, margin: MARGIN, originX, originY } };
}
