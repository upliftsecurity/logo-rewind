// How see-through each shape is, and where its outline fades out.
//
// An opaque image only shows a shape over the background, so its opacity is
// read from colour: a pixel is the background plus a share a of the way
// toward the shape's own colour C, p = B + a (C − B). A shape keeps that
// opacity only where it really fades out, in the basin reached from a soft
// stretch of its outline, and its region runs out there to opacity 0.1.
// An image with transparency already has its opacity: its alpha is kept as
// it is.
import type { Color, RgbaImage } from '../model/types.ts';
import { dilate } from '../measure/raster-ops.ts';

export const MATTE = {
  /** 8-bit RGB distance from the background before a pixel's direction is trusted. */
  MIN_DIRECTION: 24,
  /** Directions are binned by their unit vector's components, rounded to 1/BINS. */
  BINS: 10,
  /** Bins whose directions are this close, in degrees, share the strongest colour. */
  SHARE_ANGLE: 12,
  /** A bin's own colour is this quantile of its pixels' distances from the background. */
  QUANTILE: 0.99,
  /** Pixels a bin needs to set its own colour. */
  MIN_BIN: 30,
  /** Background px around a shape whose opacity is read with the shape's. */
  RING: 12,
  /** Outline px this close to a hard edge are never a fade. */
  HARD_NEAR: 2,
  /** A soft outline pixel is at most this opaque. */
  SOFT_MAX: 0.25,
  /** A soft stretch of outline has at least this many px. */
  MIN_STRETCH: 10,
  /** Going inward, a fade basin's opacity may drop by at most this per step. */
  STEP_DROP: 0.03,
  /** ... and rise by at most this: a fade rises gently, an edge jumps. */
  STEP_RISE: 0.1,
  /** A fade basin stops at this opacity. */
  OPAQUE: 0.97,
  /** A shape's region runs out to this opacity where it fades. */
  REGION_MIN: 0.1,
};

/** What an outline pixel is, in an edges layer. */
export const OUTLINE = { NONE: 0, HARD: 1, FADE: 2 } as const;

const N4 = [1, 0, -1, 0, 0, 1, 0, -1];

/**
 * Raw opacity of every pixel in `zone`: the projection of p − B onto the
 * direction of its colour from the background, divided by the furthest
 * distance pixels in that direction reach. Faint pixels take the direction of
 * the nearest pixel far enough to trust. Pixels outside the zone stay 0.
 */
export function rawOpacity(img: RgbaImage, background: Color, zone: Uint8Array, out: Float32Array): void {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const bg = [background.r, background.g, background.b];
  const bin = new Int32Array(n).fill(-1);
  const keys = new Map<string, number>();
  const sums: number[][] = [];
  const mags: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (!zone[i]) continue;
    const x = data[i * 4]! - bg[0]!;
    const y = data[i * 4 + 1]! - bg[1]!;
    const z = data[i * 4 + 2]! - bg[2]!;
    const m = Math.hypot(x, y, z);
    if (m < MATTE.MIN_DIRECTION) continue;
    const key = `${Math.round((x / m) * MATTE.BINS)},${Math.round((y / m) * MATTE.BINS)},${Math.round((z / m) * MATTE.BINS)}`;
    let b = keys.get(key);
    if (b === undefined) {
      b = sums.length;
      keys.set(key, b);
      sums.push([0, 0, 0]);
      mags.push([]);
    }
    sums[b]![0]! += x / m;
    sums[b]![1]! += y / m;
    sums[b]![2]! += z / m;
    mags[b]!.push(m);
    bin[i] = b;
  }
  if (!sums.length) return;
  const units = sums.map((s) => {
    const l = Math.hypot(s[0]!, s[1]!, s[2]!) || 1;
    return [s[0]! / l, s[1]! / l, s[2]! / l];
  });
  const own = mags.map((m) => {
    if (m.length < MATTE.MIN_BIN) return 0;
    const s = Float64Array.from(m).sort();
    return s[Math.min(s.length - 1, Math.floor(MATTE.QUANTILE * s.length))]!;
  });
  const cosShare = Math.cos((MATTE.SHARE_ANGLE * Math.PI) / 180);
  const reach = units.map((u, b) => {
    let best = own[b]!;
    let nearest = 0;
    let nearestCos = -2;
    units.forEach((v, c) => {
      if (!own[c]) return;
      const cs = u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
      if (cs >= cosShare && own[c]! > best) best = own[c]!;
      if (cs > nearestCos) {
        nearestCos = cs;
        nearest = own[c]!;
      }
    });
    return best || nearest || Math.max(...mags[b]!);
  });
  // Faint pixels take the direction of the nearest trusted one, breadth first.
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++) if (bin[i]! >= 0) queue[tail++] = i;
  while (head < tail) {
    const i = queue[head++]!;
    const x = i % w;
    const y = (i - x) / w;
    for (let k = 0; k < 8; k += 2) {
      const nx = x + N4[k]!;
      const ny = y + N4[k + 1]!;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (!zone[j] || bin[j]! >= 0) continue;
      bin[j] = bin[i]!;
      queue[tail++] = j;
    }
  }
  for (let i = 0; i < n; i++) {
    const b = bin[i]!;
    if (!zone[i] || b < 0) continue;
    const u = units[b]!;
    const proj = (data[i * 4]! - bg[0]!) * u[0]! + (data[i * 4 + 1]! - bg[1]!) * u[1]! + (data[i * 4 + 2]! - bg[2]!) * u[2]!;
    out[i] = Math.max(0, Math.min(1, proj / reach[b]!));
  }
}

/** A box around `label`'s pixels, grown by `grow` and clipped to the frame; null when it has none. */
function labelBox(labels: Int32Array, w: number, h: number, label: number, grow: number): [number, number, number, number] | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let i = 0; i < w * h; i++) {
    if (labels[i] !== label) continue;
    const x = i % w;
    const y = (i - x) / w;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  return [Math.max(0, x0 - grow), Math.max(0, y0 - grow), Math.min(w - 1, x1 + grow), Math.min(h - 1, y1 + grow)];
}

/**
 * The soft stretches of a shape's outline: its pixels beside the background,
 * away from hard edges and at most SOFT_MAX opaque, in 8-connected runs of
 * MIN_STRETCH px or more.
 */
function softStretches(local: Int32Array, w: number, h: number, nearHard: Uint8Array, alpha: Float32Array): Int32Array {
  const soft = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (local[i] !== 1 || nearHard[i] || alpha[i]! > MATTE.SOFT_MAX) continue;
    const x = i % w;
    const y = (i - x) / w;
    for (let k = 0; k < 8; k += 2) {
      const nx = x + N4[k]!;
      const ny = y + N4[k + 1]!;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && local[ny * w + nx] === 0) {
        soft[i] = 1;
        break;
      }
    }
  }
  const out: number[] = [];
  const seen = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!soft[i] || seen[i]) continue;
    const run = [i];
    seen[i] = 1;
    for (let k = 0; k < run.length; k++) {
      const c = run[k]!;
      const x = c % w;
      const y = (c - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (soft[j] && !seen[j]) {
            seen[j] = 1;
            run.push(j);
          }
        }
      }
    }
    if (run.length >= MATTE.MIN_STRETCH) out.push(...run);
  }
  return Int32Array.from(out);
}

/**
 * Each shape's opacity, and its region run out where it fades. `labels` (0
 * background, 1..count shapes) is changed in place: background pixels a
 * shape fades into, down to REGION_MIN, join it. `nearHard` marks pixels
 * within HARD_NEAR of a hard edge. With `given` (an image with transparency:
 * its own alpha, 0..1) the shapes keep that opacity; without it, it is read
 * from colour and kept only in fade basins. Background pixels get 0.
 */
export function matteShapes(
  img: RgbaImage,
  background: Color,
  labels: Int32Array,
  count: number,
  nearHard: Uint8Array,
  given?: Float32Array,
): Float32Array {
  const { width: W, height: H } = img;
  const alpha = new Float32Array(W * H);
  for (let l = 1; l <= count; l++) {
    const box = labelBox(labels, W, H, l, MATTE.RING);
    if (!box) continue;
    const [x0, y0, x1, y1] = box;
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    // The shape (1), background (0) and anything else (-1), cut to its box.
    const local = new Int32Array(w * h);
    const mask = new Uint8Array(w * h);
    const hard = new Uint8Array(w * h);
    const crop: RgbaImage = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const g = (y + y0) * W + x + x0;
        const v = labels[g]!;
        local[y * w + x] = v === l ? 1 : v === 0 ? 0 : -1;
        mask[y * w + x] = v === l ? 1 : 0;
        hard[y * w + x] = nearHard[g]!;
        crop.data.set(img.data.subarray(g * 4, g * 4 + 4), (y * w + x) * 4);
      }
    }
    const ring = dilate(mask, w, h, MATTE.RING);
    const zone = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) zone[i] = local[i] === 1 || (local[i] === 0 && ring[i]) ? 1 : 0;
    const raw = new Float32Array(w * h);
    if (given) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * w + x] = given[(y + y0) * W + x + x0]!;
    } else {
      rawOpacity(crop, background, zone, raw);
    }
    const seeds = softStretches(local, w, h, hard, raw);
    // Run the region out into the background it fades into.
    const basin = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;
    for (const i of seeds) {
      basin[i] = 1;
      queue[tail++] = i;
    }
    while (head < tail) {
      const i = queue[head++]!;
      const x = i % w;
      const y = (i - x) / w;
      for (let k = 0; k < 8; k += 2) {
        const nx = x + N4[k]!;
        const ny = y + N4[k + 1]!;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (basin[j] || local[j] !== 0 || !zone[j] || hard[j] || raw[j]! < MATTE.REGION_MIN) continue;
        basin[j] = 1;
        local[j] = 1;
        queue[tail++] = j;
      }
    }
    if (!given) {
      // Climb inward from the soft stretches while opacity doesn't drop.
      head = 0;
      tail = 0;
      for (const i of seeds) queue[tail++] = i;
      while (head < tail) {
        const i = queue[head++]!;
        if (raw[i]! >= MATTE.OPAQUE) continue;
        const x = i % w;
        const y = (i - x) / w;
        for (let k = 0; k < 8; k += 2) {
          const nx = x + N4[k]!;
          const ny = y + N4[k + 1]!;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (basin[j] || local[j] !== 1 || raw[j]! < raw[i]! - MATTE.STEP_DROP || raw[j]! > raw[i]! + MATTE.STEP_RISE) continue;
          basin[j] = 1;
          queue[tail++] = j;
        }
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (local[i] !== 1) continue;
        const g = (y + y0) * W + x + x0;
        labels[g] = l;
        alpha[g] = given || basin[i] ? raw[i]! : 1;
      }
    }
  }
  return alpha;
}

/**
 * Each shape's outline, marked: a shape pixel beside another label (or the
 * frame's edge) is HARD within HARD_NEAR of a hard edge, otherwise FADE.
 */
export function outlineMarks(labels: Int32Array, w: number, h: number, nearHard: Uint8Array): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const l = labels[i]!;
    if (!l) continue;
    const x = i % w;
    const y = (i - x) / w;
    for (let k = 0; k < 8; k += 2) {
      const nx = x + N4[k]!;
      const ny = y + N4[k + 1]!;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h || labels[ny * w + nx] !== l) {
        out[i] = nearHard[i] ? OUTLINE.HARD : OUTLINE.FADE;
        break;
      }
    }
  }
  return out;
}

/** Pixels within HARD_NEAR of the hard-edge band. */
export function nearHardEdges(band: Uint8Array, w: number, h: number): Uint8Array {
  return dilate(band, w, h, MATTE.HARD_NEAR);
}
