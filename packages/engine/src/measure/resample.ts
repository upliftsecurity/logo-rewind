// Resampling an image or a label map onto the measurement frame's pixel grid.
// A grid mapping is affine per axis: input pixel coordinate u (pixel i spans
// [i, i + 1)) lands at frame coordinate f = scale · u + offset.
import type { RgbaImage } from '../model/types.ts';
import { createImage } from '../image/image.ts';

export interface AxisMap {
  /** Frame pixels per input pixel. */
  scale: number;
  /** Frame coordinate of the input's left (or top) edge. */
  offset: number;
}

interface Span {
  index: number[];
  weight: number[];
  /** The output pixel's extent in input pixels, including any part outside the input. */
  area: number;
  /** The part of `area` inside the input. */
  covered: number;
}

/** For each output pixel along one axis: the input pixels it covers and by how much. */
function areaSpans(inSize: number, outSize: number, map: AxisMap): Span[] {
  const spans: Span[] = [];
  for (let o = 0; o < outSize; o++) {
    const start = (o - map.offset) / map.scale;
    const end = (o + 1 - map.offset) / map.scale;
    const index: number[] = [];
    const weight: number[] = [];
    for (let i = Math.max(0, Math.floor(start)); i < Math.min(inSize, Math.ceil(end)); i++) {
      const w = Math.min(end, i + 1) - Math.max(start, i);
      if (w > 1e-12) {
        index.push(i);
        weight.push(w);
      }
    }
    let covered = 0;
    for (const w of weight) covered += w;
    spans.push({ index, weight, area: end - start, covered });
  }
  return spans;
}

/**
 * Shrinks (or moves) an image onto the frame grid by area averaging,
 * premultiplied by alpha. Frame pixels outside the input are transparent.
 */
function resampleArea(src: RgbaImage, x: AxisMap, y: AxisMap, width: number, height: number): RgbaImage {
  const out = createImage(width, height);
  const cols = areaSpans(src.width, width, x);
  const rows = areaSpans(src.height, height, y);
  const s = src.data;
  for (let oy = 0; oy < height; oy++) {
    const ry = rows[oy]!;
    for (let ox = 0; ox < width; ox++) {
      const rx = cols[ox]!;
      let r = 0;
      let g = 0;
      let b = 0;
      let alpha = 0;
      for (let j = 0; j < ry.index.length; j++) {
        const wy = ry.weight[j]!;
        const base = ry.index[j]! * src.width;
        for (let i = 0; i < rx.index.length; i++) {
          const w = wy * rx.weight[i]!;
          const p = (base + rx.index[i]!) * 4;
          const a = s[p + 3]! * w;
          r += s[p]! * a;
          g += s[p + 1]! * a;
          b += s[p + 2]! * a;
          alpha += a;
        }
      }
      const o = (oy * width + ox) * 4;
      if (alpha > 0) {
        out.data[o] = r / alpha;
        out.data[o + 1] = g / alpha;
        out.data[o + 2] = b / alpha;
      }
      out.data[o + 3] = alpha / (rx.area * ry.area);
    }
  }
  return out;
}

/** Mitchell–Netravali cubic with B = C = 1/3. */
function mitchell(t: number): number {
  const x = Math.abs(t);
  if (x < 1) return (7 * x * x * x - 12 * x * x + 16 / 3) / 6;
  if (x < 2) return ((-7 / 3) * x * x * x + 12 * x * x - 20 * x + 32 / 3) / 6;
  return 0;
}

interface Taps {
  index: Int32Array;
  weight: Float64Array;
  inside: boolean;
}

function cubicTaps(inSize: number, outSize: number, map: AxisMap): Taps[] {
  const taps: Taps[] = [];
  for (let o = 0; o < outSize; o++) {
    const u = (o + 0.5 - map.offset) / map.scale; // continuous input coordinate of the pixel centre
    const inside = u >= 0 && u < inSize;
    const c = u - 0.5; // in pixel-centre units
    const i0 = Math.floor(c) - 1;
    const index = new Int32Array(4);
    const weight = new Float64Array(4);
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      const i = i0 + k;
      index[k] = Math.min(inSize - 1, Math.max(0, i));
      weight[k] = mitchell(c - i);
      sum += weight[k]!;
    }
    for (let k = 0; k < 4; k++) weight[k] = weight[k]! / sum;
    taps.push({ index, weight, inside });
  }
  return taps;
}

/**
 * Enlarges an image onto the frame grid with the Mitchell–Netravali cubic
 * (B = C = 1/3), premultiplied by alpha. Frame pixels whose centre falls
 * outside the input are transparent.
 */
function resampleCubic(src: RgbaImage, x: AxisMap, y: AxisMap, width: number, height: number): RgbaImage {
  const out = createImage(width, height);
  const cols = cubicTaps(src.width, width, x);
  const rows = cubicTaps(src.height, height, y);
  const s = src.data;
  // Rows first: every input row resampled to the output's columns, premultiplied.
  const tmp = new Float32Array(src.height * width * 4);
  for (let v = 0; v < src.height; v++) {
    const base = v * src.width;
    for (let ox = 0; ox < width; ox++) {
      const tx = cols[ox]!;
      if (!tx.inside) continue;
      let r = 0;
      let g = 0;
      let b = 0;
      let alpha = 0;
      for (let i = 0; i < 4; i++) {
        const w = tx.weight[i]!;
        const p = (base + tx.index[i]!) * 4;
        const a = s[p + 3]! * w;
        r += s[p]! * a;
        g += s[p + 1]! * a;
        b += s[p + 2]! * a;
        alpha += a;
      }
      const t = (v * width + ox) * 4;
      tmp[t] = r;
      tmp[t + 1] = g;
      tmp[t + 2] = b;
      tmp[t + 3] = alpha;
    }
  }
  // Then columns.
  for (let oy = 0; oy < height; oy++) {
    const ty = rows[oy]!;
    if (!ty.inside) continue;
    for (let ox = 0; ox < width; ox++) {
      if (!cols[ox]!.inside) continue;
      let r = 0;
      let g = 0;
      let b = 0;
      let alpha = 0;
      for (let j = 0; j < 4; j++) {
        const w = ty.weight[j]!;
        const t = (ty.index[j]! * width + ox) * 4;
        r += tmp[t]! * w;
        g += tmp[t + 1]! * w;
        b += tmp[t + 2]! * w;
        alpha += tmp[t + 3]! * w;
      }
      const o = (oy * width + ox) * 4;
      if (alpha > 1e-9) {
        out.data[o] = r / alpha;
        out.data[o + 1] = g / alpha;
        out.data[o + 2] = b / alpha;
      }
      out.data[o + 3] = alpha;
    }
  }
  return out;
}

/**
 * Puts an image on the frame grid: enlarged by the Mitchell cubic when the
 * frame is finer than the image, shrunk by area averaging otherwise.
 */
export function resampleImage(src: RgbaImage, x: AxisMap, y: AxisMap, width: number, height: number): RgbaImage {
  if (x.scale > 1 || y.scale > 1) return resampleCubic(src, x, y, width, height);
  return resampleArea(src, x, y, width, height);
}

/**
 * Puts a label map on the frame grid: each frame pixel takes the label
 * covering most of its area (ties go to the lower label; area outside the map
 * counts as background, 0). The frame may be finer than the map by at most
 * `maxScale` frame pixels per map pixel; by default it may not be finer at all.
 */
export function resampleLabels(
  data: Uint16Array,
  inW: number,
  inH: number,
  x: AxisMap,
  y: AxisMap,
  width: number,
  height: number,
  maxScale = 1,
): Uint16Array {
  if (x.scale > maxScale + 1e-9 || y.scale > maxScale + 1e-9) {
    throw new Error(`Label maps can be enlarged onto the frame by at most ${maxScale}x`);
  }
  const cols = areaSpans(inW, width, x);
  const rows = areaSpans(inH, height, y);
  const out = new Uint16Array(width * height);
  const ids: number[] = [];
  const weights: number[] = [];
  for (let oy = 0; oy < height; oy++) {
    const ry = rows[oy]!;
    for (let ox = 0; ox < width; ox++) {
      const rx = cols[ox]!;
      const full = rx.area - rx.covered <= 1e-12 && ry.area - ry.covered <= 1e-12;
      // Most frame pixels lie inside one shape: no vote needed.
      if (full && ry.index.length && rx.index.length) {
        const first = data[ry.index[0]! * inW + rx.index[0]!]!;
        let same = true;
        for (let j = 0; j < ry.index.length && same; j++) {
          const base = ry.index[j]! * inW;
          for (let i = 0; i < rx.index.length; i++) {
            if (data[base + rx.index[i]!] !== first) {
              same = false;
              break;
            }
          }
        }
        if (same) {
          out[oy * width + ox] = first;
          continue;
        }
      }
      ids.length = 0;
      weights.length = 0;
      let covered = 0;
      for (let j = 0; j < ry.index.length; j++) {
        const wy = ry.weight[j]!;
        const base = ry.index[j]! * inW;
        for (let i = 0; i < rx.index.length; i++) {
          const w = wy * rx.weight[i]!;
          const l = data[base + rx.index[i]!]!;
          covered += w;
          const k = ids.indexOf(l);
          if (k < 0) {
            ids.push(l);
            weights.push(w);
          } else weights[k] = weights[k]! + w;
        }
      }
      const outsideArea = rx.area * ry.area - covered;
      if (outsideArea > 1e-12) {
        const k = ids.indexOf(0);
        if (k < 0) {
          ids.push(0);
          weights.push(outsideArea);
        } else weights[k] = weights[k]! + outsideArea;
      }
      let best = 0;
      let bestW = -1;
      for (let k = 0; k < ids.length; k++) {
        const w = weights[k]!;
        const l = ids[k]!;
        if (w > bestW + 1e-12 || (Math.abs(w - bestW) <= 1e-12 && l < best)) {
          best = l;
          bestW = w;
        }
      }
      out[oy * width + ox] = best;
    }
  }
  return out;
}
