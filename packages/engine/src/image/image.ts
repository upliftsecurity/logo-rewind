import type { RgbaImage } from '../model/types.ts';

export function createImage(width: number, height: number, fill?: [number, number, number, number]): RgbaImage {
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0)) {
    throw new Error(`Image size must be positive integers, not ${width}x${height}`);
  }
  const data = new Uint8ClampedArray(width * height * 4);
  if (fill) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = fill[0];
      data[i + 1] = fill[1];
      data[i + 2] = fill[2];
      data[i + 3] = fill[3];
    }
  }
  return { width, height, data };
}

/** True when any pixel is less than fully opaque. */
export function hasTransparency(image: RgbaImage): boolean {
  const d = image.data;
  for (let i = 3; i < d.length; i += 4) if (d[i]! < 255) return true;
  return false;
}

/**
 * Resizes by area averaging: each output pixel is the average of the input
 * area it covers, weighted by how much of each input pixel falls inside it.
 * Colour is averaged premultiplied by alpha, so transparent pixels don't
 * darken or tint the edges of opaque ones. Meant for shrinking.
 */
export function resizeArea(src: RgbaImage, width: number, height: number): RgbaImage {
  const out = createImage(width, height);
  const sx = src.width / width;
  const sy = src.height / height;
  // Per output column: the input columns it covers and their weights.
  const cols = spans(src.width, width, sx);
  const rows = spans(src.height, height, sy);
  const s = src.data;
  for (let oy = 0; oy < height; oy++) {
    const ry = rows[oy]!;
    for (let ox = 0; ox < width; ox++) {
      const rx = cols[ox]!;
      let r = 0;
      let g = 0;
      let b = 0;
      let alpha = 0;
      let area = 0;
      for (let j = 0; j < ry.index.length; j++) {
        const wy = ry.weight[j]!;
        const rowBase = ry.index[j]! * src.width;
        for (let i = 0; i < rx.index.length; i++) {
          const w = wy * rx.weight[i]!;
          const p = (rowBase + rx.index[i]!) * 4;
          const a = s[p + 3]! * w;
          r += s[p]! * a;
          g += s[p + 1]! * a;
          b += s[p + 2]! * a;
          alpha += a;
          area += w;
        }
      }
      const o = (oy * width + ox) * 4;
      if (alpha > 0) {
        out.data[o] = r / alpha;
        out.data[o + 1] = g / alpha;
        out.data[o + 2] = b / alpha;
      }
      out.data[o + 3] = alpha / area;
    }
  }
  return out;
}

interface Span {
  index: number[];
  weight: number[];
}

function spans(srcSize: number, outSize: number, scale: number): Span[] {
  const result: Span[] = [];
  for (let o = 0; o < outSize; o++) {
    const start = o * scale;
    const end = Math.min(srcSize, (o + 1) * scale);
    const index: number[] = [];
    const weight: number[] = [];
    for (let i = Math.floor(start); i < Math.ceil(end); i++) {
      const w = Math.min(end, i + 1) - Math.max(start, i);
      if (w > 1e-12) {
        index.push(i);
        weight.push(w);
      }
    }
    result.push({ index, weight });
  }
  return result;
}
