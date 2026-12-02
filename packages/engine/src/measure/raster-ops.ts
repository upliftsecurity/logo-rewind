// Raster operations over plain typed arrays, row by row: distance
// transforms, blurs, morphology and connected components.

type Mask = ArrayLike<number>;

const INF = 1e20;

/**
 * Exact squared Euclidean distance transform along one line (Felzenszwalb and
 * Huttenlocher, "Distance Transforms of Sampled Functions", 2012).
 */
function edt1d(f: Float64Array, len: number, out: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < len; q++) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < len; q++) {
    while (z[k + 1]! < q) k++;
    const d = q - v[k]!;
    out[q] = d * d + f[v[k]!]!;
  }
}

/**
 * For every pixel, the exact Euclidean distance to the nearest pixel where
 * `seed` is non-zero, in pixels (centre to centre). Pixels are infinitely far
 * (about 1e10) when there is no seed at all.
 */
export function distanceTransform(seed: Mask, w: number, h: number): Float64Array {
  const d = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = seed[i] ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const out = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = d[y * w + x]!;
    edt1d(f, h, out, v, z);
    for (let y = 0; y < h; y++) d[y * w + x] = out[y]!;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = d[y * w + x]!;
    edt1d(f, w, out, v, z);
    for (let x = 0; x < w; x++) d[y * w + x] = Math.sqrt(out[x]!);
  }
  return d;
}

/** Distance from each pixel inside `mask` to the nearest pixel outside it (0 outside). */
export function insideDistance(mask: Mask, w: number, h: number): Float64Array {
  const outside = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) outside[i] = mask[i] ? 0 : 1;
  const d = distanceTransform(outside, w, h);
  for (let i = 0; i < w * h; i++) if (!mask[i]) d[i] = 0;
  return d;
}

/** Pixels of `mask` more than `r` px from every pixel outside it (erosion by a disc). */
export function erode(mask: Mask, w: number, h: number, r: number): Uint8Array {
  const d = insideDistance(mask, w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = d[i]! > r ? 1 : 0;
  return out;
}

/** Pixels within `r` px of a pixel of `mask` (dilation by a disc). */
export function dilate(mask: Mask, w: number, h: number, r: number): Uint8Array {
  const d = distanceTransform(mask, w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = d[i]! <= r ? 1 : 0;
  return out;
}

function gaussianKernel(sigma: number): Float64Array {
  const r = Math.ceil(sigma * 3);
  const k = new Float64Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) {
    k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
    sum += k[i + r]!;
  }
  for (let i = 0; i < k.length; i++) k[i] = k[i]! / sum;
  return k;
}

/**
 * Gaussian blur of one plane of floats. The kernel reaches 3 sigma; edges
 * repeat the border pixel.
 */
export function gaussianBlurPlane(src: ArrayLike<number>, w: number, h: number, sigma: number): Float32Array {
  if (sigma <= 0) return Float32Array.from(src);
  const k = gaussianKernel(sigma);
  const r = (k.length - 1) / 2;
  const tmp = new Float32Array(w * h);
  // Rows: the middle without bounds checks, the ends with them.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      if (x >= r && x < w - r) {
        const base = row + x - r;
        for (let i = 0; i < k.length; i++) acc += src[base + i]! * k[i]!;
      } else {
        for (let i = -r; i <= r; i++) acc += src[row + Math.min(w - 1, Math.max(0, x + i))]! * k[i + r]!;
      }
      tmp[row + x] = acc;
    }
  }
  // Columns, a whole row at a time.
  const out = new Float32Array(w * h);
  const acc = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    acc.fill(0);
    for (let i = -r; i <= r; i++) {
      const kv = k[i + r]!;
      const s = Math.min(h - 1, Math.max(0, y + i)) * w;
      for (let x = 0; x < w; x++) acc[x]! += tmp[s + x]! * kv;
    }
    out.set(acc, y * w);
  }
  return out;
}

/** Gaussian blur of an interleaved float buffer with `channels` values per pixel. */
export function gaussianBlur(src: ArrayLike<number>, w: number, h: number, channels: number, sigma: number): Float32Array {
  const out = new Float32Array(w * h * channels);
  const plane = new Float32Array(w * h);
  for (let c = 0; c < channels; c++) {
    for (let i = 0; i < w * h; i++) plane[i] = src[i * channels + c]!;
    const b = gaussianBlurPlane(plane, w, h, sigma);
    for (let i = 0; i < w * h; i++) out[i * channels + c] = b[i]!;
  }
  return out;
}

export interface Components {
  /** Component number per pixel, 0 outside the mask. */
  labels: Int32Array;
  /** Pixel count per component; index 0 is unused. */
  sizes: number[];
  count: number;
}

/** Connected components of the non-zero pixels of `mask`. */
export function components(mask: Mask, w: number, h: number, conn8 = true): Components {
  const labels = new Int32Array(w * h);
  const sizes = [0];
  const stack = new Int32Array(w * h);
  let next = 1;
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || labels[start]) continue;
    let sp = 0;
    let size = 0;
    stack[sp++] = start;
    labels[start] = next;
    while (sp) {
      const i = stack[--sp]!;
      size++;
      const x = i % w;
      const y = (i - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx === 0 && dy === 0) || (!conn8 && dx !== 0 && dy !== 0)) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const j = ny * w + nx;
          if (!mask[j] || labels[j]) continue;
          labels[j] = next;
          stack[sp++] = j;
        }
      }
    }
    sizes.push(size);
    next++;
  }
  return { labels, sizes, count: next - 1 };
}

/** The value at rank ceil(q·n) of an ascending array (nearest-rank percentile); 0 when empty. */
export function nearestRank(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (!n) return 0;
  const rank = Math.max(1, Math.ceil(q * n));
  return sorted[Math.min(n, rank) - 1]!;
}
