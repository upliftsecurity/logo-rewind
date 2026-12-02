// Grayscale morphology by an octagon, from running minimums and maximums
// along lines (van Herk, Gil and Werman), so its cost doesn't grow with the
// octagon's size.

/** The line directions a filter runs along: across, down, and the two diagonals. */
type Direction = readonly [dx: number, dy: number];
const ACROSS: Direction = [1, 0];
const DOWN: Direction = [0, 1];
const DIAGONAL: Direction = [1, 1];
const ANTIDIAGONAL: Direction = [1, -1];

/** Each line of the image in one direction, as the pixel indexes along it. */
function* lines(w: number, h: number, [dx, dy]: Direction): Generator<number[]> {
  const starts: Array<[number, number]> = [];
  if (dy === 0) for (let y = 0; y < h; y++) starts.push([0, y]);
  else if (dx === 0) for (let x = 0; x < w; x++) starts.push([x, 0]);
  else if (dy === 1) {
    for (let y = h - 1; y > 0; y--) starts.push([0, y]);
    for (let x = 0; x < w; x++) starts.push([x, 0]);
  } else {
    for (let y = 0; y < h - 1; y++) starts.push([0, y]);
    for (let x = 0; x < w; x++) starts.push([x, h - 1]);
  }
  for (let [x, y] of starts) {
    const line: number[] = [];
    while (x >= 0 && y >= 0 && x < w && y < h) {
      line.push(y * w + x);
      x += dx;
      y += dy;
    }
    yield line;
  }
}

/**
 * Running minimum (or maximum) over 2r + 1 pixels along every line in one
 * direction; pixels beyond the image count as `outside`.
 */
function lineFilter(src: Float32Array, w: number, h: number, dir: Direction, r: number, max: boolean, outside: number): Float32Array {
  const out = new Float32Array(src.length);
  if (r <= 0) {
    out.set(src);
    return out;
  }
  const pick = max ? Math.max : Math.min;
  const k = 2 * r + 1;
  for (const line of lines(w, h, dir)) {
    const n = line.length;
    // The line padded by r on each side, in blocks of k: g runs forward and
    // h backward within each block, and any window of k is one g and one h.
    const len = n + 2 * r;
    const blocks = Math.ceil(len / k) * k;
    const f = new Float32Array(blocks).fill(outside);
    for (let i = 0; i < n; i++) f[i + r] = src[line[i]!]!;
    const g = new Float32Array(blocks);
    const hb = new Float32Array(blocks);
    for (let i = 0; i < blocks; i++) g[i] = i % k === 0 ? f[i]! : pick(g[i - 1]!, f[i]!);
    for (let i = blocks - 1; i >= 0; i--) hb[i] = i % k === k - 1 || i === blocks - 1 ? f[i]! : pick(hb[i + 1]!, f[i]!);
    for (let i = 0; i < n; i++) out[line[i]!] = pick(hb[i]!, g[i + 2 * r]!);
  }
  return out;
}

/** The 5-pixel cross: each pixel and its four neighbours. */
function crossFilter(src: Float32Array, w: number, h: number, max: boolean, outside: number): Float32Array {
  const out = new Float32Array(src.length);
  const pick = max ? Math.max : Math.min;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = src[i]!;
      v = pick(v, x > 0 ? src[i - 1]! : outside);
      v = pick(v, x < w - 1 ? src[i + 1]! : outside);
      v = pick(v, y > 0 ? src[i - w]! : outside);
      v = pick(v, y < h - 1 ? src[i + w]! : outside);
      out[i] = v;
    }
  }
  return out;
}

/**
 * The octagon a filter of `radius` uses: a square of half-side a summed with
 * a diamond of radius 2m + 1 (or none), {|x|, |y| ≤ a + b, |x| + |y| ≤ 2a + b}.
 * It contains the disc of `radius`: a + b ≥ radius and 2a + b ≥ radius·√2.
 */
export function octagon(radius: number): { square: number; diagonal: number; cross: boolean } {
  if (radius <= 0) return { square: 0, diagonal: 0, cross: false };
  const a = Math.ceil(radius * (Math.SQRT2 - 1) - 1e-9);
  const b = Math.max(0, Math.ceil(radius - a - 1e-9), Math.ceil(radius * Math.SQRT2 - 2 * a - 1e-9));
  if (b === 0) return { square: a, diagonal: 0, cross: false };
  return { square: a, diagonal: Math.max(0, Math.ceil((b - 1) / 2)), cross: true };
}

/** Erosion (minimum) or dilation (maximum) by the octagon holding the disc of `radius`. */
export function octagonFilter(src: Float32Array, w: number, h: number, radius: number, max: boolean, outside: number): Float32Array {
  const o = octagon(radius);
  let v = lineFilter(src, w, h, ACROSS, o.square, max, outside);
  v = lineFilter(v, w, h, DOWN, o.square, max, outside);
  if (o.diagonal) {
    v = lineFilter(v, w, h, DIAGONAL, o.diagonal, max, outside);
    v = lineFilter(v, w, h, ANTIDIAGONAL, o.diagonal, max, outside);
  }
  if (o.cross) v = crossFilter(v, w, h, max, outside);
  return v;
}

/** Grayscale opening (erosion, then dilation) by the octagon holding the disc of `radius`. */
export function openOctagon(src: Float32Array, w: number, h: number, radius: number, outside: number): Float32Array {
  return octagonFilter(octagonFilter(src, w, h, radius, false, outside), w, h, radius, true, outside);
}

/** Grayscale closing (dilation, then erosion) by the octagon holding the disc of `radius`. */
export function closeOctagon(src: Float32Array, w: number, h: number, radius: number, outside: number): Float32Array {
  return octagonFilter(octagonFilter(src, w, h, radius, true, outside), w, h, radius, false, outside);
}
