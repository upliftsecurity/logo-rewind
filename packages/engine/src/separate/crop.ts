// Cropping an opened image to its logo, at the measuring scale: the logo's
// longer side becomes SEPARATE_FRAME.LOGO_SIZE px, with SEPARATE_FRAME.MARGIN
// px of background around it, so separation's pixel settings mean the same on
// every image. Hard edges are the exception: a step is about one opened-image
// px wide however large the logo is, so on a much enlarged image separation
// looks for them at a coarser scale (splitShapes). Phase 0's crop
// (experiments/phase-0/scripts/prepare.mjs).
//
// The logo's box takes in every pixel that stands out from the background.
// Where separation gives so many of the faint outermost of them to the
// background, such as a glow's far reach, that its shapes span too few px,
// it crops again to the box its shapes fill (see separate.ts).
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
  /** Separation crops again, to the box its shapes fill, at most this many times (see separate.ts). */
  RECROPS: 2,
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

/** The logo's box, and the boxes of the specks left out of it, in input px. */
interface Found {
  box: Crop['box'] | null;
  specks: Crop['box'][];
}

/** The box around every pixel far from the background, specks left out; null when there are none. */
export function logoBox(img: RgbaImage, background: Color): Crop['box'] | null {
  return findLogo(img, background).box;
}

function findLogo(img: RgbaImage, background: Color): Found {
  const { width: w, height: h, data } = img;
  const bg = rgbToLab(background.r, background.g, background.b);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const lab = rgbToLab(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
    mask[i] = deltaE76(lab[0], lab[1], lab[2], bg[0], bg[1], bg[2]) > SEPARATE_FRAME.LOGO_DELTA_E ? 1 : 0;
  }
  return boxOf(mask, w, h);
}

/** The box around every pixel with any opacity, specks left out; null when there are none. */
export function opaqueBox(img: RgbaImage): Crop['box'] | null {
  return findOpaque(img).box;
}

function findOpaque(img: RgbaImage): Found {
  const { width: w, height: h, data } = img;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = data[i * 4 + 3]! > 0 ? 1 : 0;
  return boxOf(mask, w, h);
}

/** The box around a mask's pixels, leaving out pieces under MIN_SPECK of the image, and those pieces' boxes. */
function boxOf(mask: Uint8Array, w: number, h: number): Found {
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
  const specks: Crop['box'][] = [];
  for (let l = 1; l <= cc.count; l++) {
    const b = l * 4;
    if (cc.sizes[l]! < minSize) {
      specks.push({ x: box[b]!, y: box[b + 1]!, width: box[b + 2]! - box[b]! + 1, height: box[b + 3]! - box[b + 1]! + 1 });
      continue;
    }
    x0 = Math.min(x0, box[b]!);
    y0 = Math.min(y0, box[b + 1]!);
    x1 = Math.max(x1, box[b + 2]!);
    y1 = Math.max(y1, box[b + 3]!);
  }
  return { box: x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }, specks };
}

/** Boxes in input px, placed in the frame. */
export function boxesInFrame(boxes: Crop['box'][], crop: Crop): Crop['box'][] {
  return boxes.map((b) => ({
    x: (b.x - crop.originX) * crop.scale,
    y: (b.y - crop.originY) * crop.scale,
    width: b.width * crop.scale,
    height: b.height * crop.scale,
  }));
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

/**
 * The input rectangle resampled as resampleRect does, keeping transparency:
 * colour is filtered premultiplied by alpha, and past the image is
 * transparent.
 */
export function resampleRgbaRect(
  img: RgbaImage,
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
  const tmp = new Float32Array(outW * img.height * 4);
  for (let sy = 0; sy < img.height; sy++) {
    for (let ox = 0; ox < outW; ox++) {
      const { index, weight } = xt[ox]!;
      const ti = (sy * outW + ox) * 4;
      for (let k = 0; k < index.length; k++) {
        const sx = index[k]!;
        if (sx < 0) continue;
        const si = (sy * img.width + sx) * 4;
        const a = (src[si + 3]! / 255) * weight[k]!;
        tmp[ti]! += src[si]! * a;
        tmp[ti + 1]! += src[si + 1]! * a;
        tmp[ti + 2]! += src[si + 2]! * a;
        tmp[ti + 3]! += a;
      }
    }
  }
  const out = createImage(outW, outH);
  for (let oy = 0; oy < outH; oy++) {
    const { index, weight } = yt[oy]!;
    for (let ox = 0; ox < outW; ox++) {
      const v = [0, 0, 0, 0];
      for (let k = 0; k < index.length; k++) {
        const sy = index[k]!;
        if (sy < 0) continue;
        const ti = (sy * outW + ox) * 4;
        for (let c = 0; c < 4; c++) v[c]! += tmp[ti + c]! * weight[k]!;
      }
      const a = Math.max(0, Math.min(1, v[3]!));
      const oi = (oy * outW + ox) * 4;
      out.data[oi + 3] = Math.round(a * 255);
      if (a > 0) for (let c = 0; c < 3; c++) out.data[oi + c] = Math.round(Math.max(0, Math.min(a * 255, v[c]!)) / a);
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
 * so the logo's longer side is LOGO_SIZE px; and the specks left out of the
 * box, in input px. `logo`, when given, is the box to crop to instead, in
 * input px. Throws NoLogoError when nothing stands out from the background.
 */
export function cropToLogo(img: RgbaImage, logo?: Crop['box']): { image: RgbaImage; background: Color; crop: Crop; specks: Crop['box'][] } {
  const background = borderBackground(img);
  const found = findLogo(img, background);
  const { specks } = found;
  const box = logo ?? found.box;
  if (!box) throw new NoLogoError();
  const { LOGO_SIZE, MARGIN } = SEPARATE_FRAME;
  const scale = LOGO_SIZE / Math.max(box.width, box.height);
  const outW = Math.round(box.width * scale) + 2 * MARGIN;
  const outH = Math.round(box.height * scale) + 2 * MARGIN;
  const originX = box.x - MARGIN / scale;
  const originY = box.y - MARGIN / scale;
  const image = resampleRect(img, background, originX, originY, outW / scale, outH / scale, outW, outH);
  return { image, background, crop: { box, scale, margin: MARGIN, originX, originY }, specks };
}

/**
 * The separation frame for an image with transparency: the box around every
 * pixel with any opacity (or `logo`, when given), cropped and scaled as
 * cropToLogo does, with its transparency kept; and the specks left out of the
 * box, in input px. Throws NoLogoError when every pixel is transparent.
 */
export function cropTransparent(img: RgbaImage, logo?: Crop['box']): { image: RgbaImage; crop: Crop; specks: Crop['box'][] } {
  const found = findOpaque(img);
  const { specks } = found;
  const box = logo ?? found.box;
  if (!box) throw new NoLogoError();
  const { LOGO_SIZE, MARGIN } = SEPARATE_FRAME;
  const scale = LOGO_SIZE / Math.max(box.width, box.height);
  const outW = Math.round(box.width * scale) + 2 * MARGIN;
  const outH = Math.round(box.height * scale) + 2 * MARGIN;
  const originX = box.x - MARGIN / scale;
  const originY = box.y - MARGIN / scale;
  const image = resampleRgbaRect(img, originX, originY, outW / scale, outH / scale, outW, outH);
  return { image, crop: { box, scale, margin: MARGIN, originX, originY }, specks };
}

/** Colours a stand-in background may take, for an image with transparency. */
const STAND_INS: Color[] = [
  { r: 0, g: 0, b: 0 },
  { r: 255, g: 255, b: 255 },
  { r: 128, g: 128, b: 128 },
  { r: 255, g: 0, b: 0 },
  { r: 0, g: 255, b: 0 },
  { r: 0, g: 0, b: 255 },
  { r: 0, g: 255, b: 255 },
  { r: 255, g: 0, b: 255 },
  { r: 255, g: 255, b: 0 },
];

/**
 * A background colour to lay an image with transparency over, so it can be
 * separated like an opaque one: of STAND_INS, the one furthest (CIE76) from
 * all but the nearest 1% of the image's mostly opaque pixels.
 */
export function standInBackground(img: RgbaImage): Color {
  const labs: number[] = [];
  const d = img.data;
  const step = Math.max(1, Math.floor((img.width * img.height) / 200_000));
  for (let i = 0; i < img.width * img.height; i += step) {
    if (d[i * 4 + 3]! < 128) continue;
    labs.push(...rgbToLab(d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!));
  }
  if (!labs.length) return STAND_INS[0]!;
  let best = STAND_INS[0]!;
  let bestDistance = -1;
  for (const c of STAND_INS) {
    const k = rgbToLab(c.r, c.g, c.b);
    const ds = new Float64Array(labs.length / 3);
    for (let j = 0; j < ds.length; j++) ds[j] = deltaE76(labs[j * 3]!, labs[j * 3 + 1]!, labs[j * 3 + 2]!, k[0], k[1], k[2]);
    ds.sort();
    const near = ds[Math.floor(0.01 * ds.length)]!;
    if (near > bestDistance) {
      best = c;
      bestDistance = near;
    }
  }
  return best;
}
