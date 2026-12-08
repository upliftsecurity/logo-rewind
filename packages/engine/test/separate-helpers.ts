// Test images for separation, with their ground truth: synthetic shapes,
// their JPEG versions, and phase 0's fixtures.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas';
import jpeg from 'jpeg-js';
import { decodePng, deltaE2000, rgbToLab, type Color, type RgbaImage } from '../src/index.ts';
import { labToRgb } from '../src/separate/color.ts';

export const PHASE0 = fileURLToPath(new URL('../../../experiments/phase-0/', import.meta.url));

type RGB = [number, number, number];

/** The generators' random numbers: the C library's LCG, as the prototypes used, so images match theirs exactly. */
export function lcg(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}

/** A normal deviate (Box–Muller) from `rnd`. */
export function gauss(rnd: () => number): number {
  return Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
}

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ---------------------------------------------------------------------------
// A band crossing a bar (520 × 360, white background, noise sigma 1, 4 × 4
// supersampling): the band cuts the bar (with and without a knockout margin),
// or is see-through over it at 20–80%; and two squares of one colour apart.

export const CROSS_BG: RGB = [254, 254, 254];
const NAVY: RGB = [12, 42, 90];
const TEAL: RGB = [20, 180, 170];
const inBar = (x: number, y: number) => x >= 60 && x <= 460 && y >= 150 && y <= 200;
// The band: 18 px wide through (260, 175), at 70 degrees.
const bandD = (x: number, y: number) => {
  const th = (70 * Math.PI) / 180;
  return (x - 260) * Math.sin(th) - (y - 175) * Math.cos(th);
};
const inBand = (x: number, y: number) => Math.abs(bandD(x, y)) <= 9 && y >= 30 && y <= 330;
const inMargin = (x: number, y: number, m: number) => Math.abs(bandD(x, y)) <= 9 + m && y >= 30 && y <= 330;

export const SEE_THROUGH = Array.from({ length: 13 }, (_, k) => 20 + 5 * k);

/** Every crossing case, by name: cut, cut-margin, two-squares, st-20 … st-80. Drawn in this order from one random sequence. */
export function crossingImages(): Map<string, RgbaImage> {
  const cases: [string, (x: number, y: number) => RGB][] = [
    ['cut', (x, y) => (inBand(x, y) ? TEAL : inBar(x, y) ? NAVY : CROSS_BG)],
    ['cut-margin', (x, y) => (inBand(x, y) ? TEAL : inMargin(x, y, 6) ? CROSS_BG : inBar(x, y) ? NAVY : CROSS_BG)],
    ['two-squares', (x, y) => ((x >= 120 && x <= 240 && y >= 120 && y <= 240) || (x >= 280 && x <= 400 && y >= 120 && y <= 240) ? NAVY : CROSS_BG)],
  ];
  for (const a of SEE_THROUGH) {
    cases.push([`st-${a}`, (x, y) => (inBand(x, y) ? (inBar(x, y) ? mix(NAVY, TEAL, a / 100) : TEAL) : inBar(x, y) ? NAVY : CROSS_BG)]);
  }
  const W = 520;
  const H = 360;
  const rnd = lcg(3);
  const out = new Map<string, RgbaImage>();
  for (const [name, paint] of cases) {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const acc = [0, 0, 0];
        for (let sy = 0; sy < 4; sy++) {
          for (let sx = 0; sx < 4; sx++) {
            const c = paint(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4);
            for (let k = 0; k < 3; k++) acc[k]! += c[k]! / 16;
          }
        }
        const i = y * W + x;
        for (let k = 0; k < 3; k++) data[i * 4 + k] = acc[k]! + gauss(rnd);
        data[i * 4 + 3] = 255;
      }
    }
    out.set(name, { width: W, height: H, data });
  }
  return out;
}

/**
 * The band cutting the bar with no background: transparent, the shapes
 * anti-aliased into it by their coverage (4 × 4 supersampling), colour
 * noise sigma 1.
 */
export function transparentCrossing(): RgbaImage {
  const W = 520;
  const H = 360;
  const rnd = lcg(5);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const acc = [0, 0, 0];
      let cover = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const px = x + (sx + 0.5) / 4;
          const py = y + (sy + 0.5) / 4;
          const c = inBand(px, py) ? TEAL : inBar(px, py) ? NAVY : null;
          if (!c) continue;
          cover++;
          for (let k = 0; k < 3; k++) acc[k]! += c[k]!;
        }
      }
      const i = y * W + x;
      if (!cover) continue;
      for (let k = 0; k < 3; k++) data[i * 4 + k] = acc[k]! / cover + gauss(rnd);
      data[i * 4 + 3] = Math.round((255 * cover) / 16);
    }
  }
  return { width: W, height: H, data };
}

// ---------------------------------------------------------------------------
// Two touching squares, red and blue, on white, as a canvas draws them: at
// 300 × 200 each is 90 × 100 px and they meet at x = 150. `width` scales the
// whole picture (3:2), and `shift` moves both squares right and down by a
// fraction of a pixel, which anti-aliases every edge.

export const SQUARES = { red: [224, 48, 48] as RGB, blue: [48, 80, 224] as RGB };

export interface InputBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function touchingSquares(width: number, shift = 0): { image: RgbaImage; red: InputBox; blue: InputBox } {
  const height = Math.round((width * 2) / 3);
  const k = width / 300;
  const red = { x: 60 * k + shift, y: 50 * k + shift, width: 90 * k, height: 100 * k };
  const blue = { ...red, x: 150 * k + shift };
  const c = createCanvas(width, height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  for (const [box, colour] of [
    [red, SQUARES.red],
    [blue, SQUARES.blue],
  ] as const) {
    ctx.fillStyle = `rgb(${colour.join(',')})`;
    ctx.fillRect(box.x, box.y, box.width, box.height);
  }
  const { data } = ctx.getImageData(0, 0, width, height);
  return { image: { width, height, data: Uint8ClampedArray.from(data) }, red, blue };
}

// ---------------------------------------------------------------------------
// A glow fading into the background (600 × 600, near-black background, noise
// sigma 1): a disc of radius 60, opaque, whose opacity falls off outside it
// as a Gaussian of the distance from its edge.

export const GLOW_BG: RGB = [2, 3, 2];

export function fadingGlow(sigma: number, colour: RGB): { image: RgbaImage; opacity: (x: number, y: number) => number } {
  const size = 600;
  const r0 = 60;
  const c = size / 2;
  const opacity = (x: number, y: number) => {
    const r = Math.hypot(x + 0.5 - c, y + 0.5 - c);
    return r <= r0 ? 1 : Math.exp(-((r - r0) ** 2) / (2 * sigma * sigma));
  };
  const rnd = lcg(1);
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const a = opacity(x, y);
      const i = (y * size + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = GLOW_BG[k]! + a * (colour[k]! - GLOW_BG[k]!) + gauss(rnd);
      data[i + 3] = 255;
    }
  }
  return { image: { width: size, height: size, data }, opacity };
}

// ---------------------------------------------------------------------------
// Two flat squares side by side (480 × 280, near-black background, noise
// sigma 1, 4 × 4 supersampling), blue and red, sharing an edge. 'shared': one
// peach glow lies over both, centred on the shared edge (sigma 60, peak 0.8).
// 'own': each square has a highlight of its own instead, in its own colour
// and place, so no glow is shared.

export const GLOW_PAIR_BG: RGB = [10, 10, 20];
export const GLOW_PAIR = { left: [60, 80, 200] as RGB, right: [200, 80, 60] as RGB, glow: [255, 190, 150] as RGB };

export function glowPair(kind: 'shared' | 'own'): { image: RgbaImage; shapeAt: (x: number, y: number) => 0 | 1 | 2; glow: (x: number, y: number) => number } {
  const W = 480;
  const H = 280;
  const shapeAt = (x: number, y: number) => (y < 40 || y >= 240 ? 0 : x >= 40 && x < 240 ? 1 : x >= 240 && x < 440 ? 2 : 0);
  const glow = (x: number, y: number) => (shapeAt(x, y) ? 0.8 * Math.exp(-((x - 240) ** 2 + (y - 140) ** 2) / (2 * 60 * 60)) : 0);
  const paint = (x: number, y: number): RGB => {
    const s = shapeAt(x, y);
    if (!s) return GLOW_PAIR_BG;
    const base = s === 1 ? GLOW_PAIR.left : GLOW_PAIR.right;
    if (kind === 'shared') return mix(base, GLOW_PAIR.glow, glow(x, y));
    const [hx, hy, colour]: [number, number, RGB] = s === 1 ? [120, 100, [160, 220, 255]] : [360, 180, [255, 230, 120]];
    return mix(base, colour, 0.8 * Math.exp(-((x - hx) ** 2 + (y - hy) ** 2) / 5000));
  };
  const rnd = lcg(kind === 'shared' ? 11 : 12);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const acc = [0, 0, 0];
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const c = paint(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4);
          for (let k = 0; k < 3; k++) acc[k]! += c[k]! / 16;
        }
      }
      const i = y * W + x;
      for (let k = 0; k < 3; k++) data[i * 4 + k] = acc[k]! + gauss(rnd);
      data[i * 4 + 3] = 255;
    }
  }
  return { image: { width: W, height: H, data }, shapeAt, glow };
}

// ---------------------------------------------------------------------------
// Effects v1 doesn't rebuild. An ellipse (420 × 320, light background) filled
// with a fine pattern, a 2 px checker of ±20 per channel (texture), or with
// detail at several scales (photo-like); and a disc on a dark background
// (600 × 600) with small four-point stars around and over it (sparkles).

function filledEllipse(fill: (x: number, y: number, rnd: () => number) => RGB): RgbaImage {
  const W = 420;
  const H = 320;
  const rnd = lcg(9);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5 - 210) / 170;
      const v = (y + 0.5 - 160) / 120;
      data.set([...(u * u + v * v <= 1 ? fill(x, y, rnd) : [250, 250, 250]), 255], (y * W + x) * 4);
    }
  }
  return { width: W, height: H, data };
}

export function texturedImage(): RgbaImage {
  return filledEllipse((x, y) => [120, 60, 160].map((v) => v + (((x >> 1) + (y >> 1)) & 1 ? 20 : -20)) as RGB);
}

export function photoLikeImage(): RgbaImage {
  return filledEllipse((x, y, rnd) => {
    let s = 0;
    for (const f of [0.02, 0.07, 0.2, 0.5]) s += (Math.sin(x * f * 6.1 + Math.cos(y * f * 3.7) * 2) * Math.cos(y * f * 5.3 + x * f)) / (1 + f * 4);
    return [120 + 60 * s + (rnd() - 0.5) * 30, 100 + 40 * s, 90 - 50 * s];
  });
}

export function sparklesImage(count: number): RgbaImage {
  const S = 600;
  const data = new Uint8ClampedArray(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const x = i % S;
    const y = (i - x) / S;
    data.set(Math.hypot(x - 300, y - 300) < 150 ? [70, 90, 200, 255] : [8, 10, 20, 255], i * 4);
  }
  const rnd = lcg(4);
  for (let k = 0; k < count; k++) {
    const cx = 40 + rnd() * 520;
    const cy = 40 + rnd() * 520;
    const r = 2 + rnd() * 3;
    for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y++) {
      for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x++) {
        const dx = Math.abs(x + 0.5 - cx);
        const dy = Math.abs(y + 0.5 - cy);
        const a = 1 - (Math.sqrt(dx) * Math.sqrt(dy)) / 1.2 - Math.hypot(dx, dy) / (r + 1);
        if (a <= 0) continue;
        const i = (y * S + x) * 4;
        for (let c = 0; c < 3; c++) data[i + c] = data[i + c]! + a * (255 - data[i + c]!);
      }
    }
  }
  return { width: S, height: S, data };
}

// ---------------------------------------------------------------------------
// Paint kinds: one ellipse (420 × 320, light background, noise sigma 1)
// painted flat, with 2- and 3-colour straight, circular and oval gradients,
// and shaded in two directions at once (a saddle); and a V-shaped band whose
// wings curl up, light at its tips and its point and dark between, fading
// along ovals centred below it (band3).

export const PAINT_BG: RGB = [250, 250, 250];
export const PAINT_CASES = ['flat', 'linear2', 'linear3', 'radial2', 'radial3', 'oval2', 'oval3', 'saddle', 'band3'] as const;
export type PaintCase = (typeof PAINT_CASES)[number];

/** Each paint case, drawn in order from one random sequence, with its true label map. */
export function paintImages(): Map<PaintCase, { image: RgbaImage; truth: Int32Array }> {
  const W = 420;
  const H = 320;
  const lerp = (a: RGB, b: RGB, u: number) => mix(a, b, Math.max(0, Math.min(1, u)));
  const stops3 = (a: RGB, m: RGB, b: RGB, u: number) => (u < 0.5 ? lerp(a, m, u * 2) : lerp(m, b, (u - 0.5) * 2));
  const A: RGB = [30, 60, 160];
  const B: RGB = [240, 120, 60];
  const M: RGB = [90, 200, 120];
  const cx = 210;
  const cy = 160;
  const ax = 180;
  const ay = 130;
  const oval = (x: number, y: number) => {
    const dx = x - 190;
    const dy = y - 150;
    const c = Math.cos(0.5);
    const s = Math.sin(0.5);
    return Math.hypot(dx * c + dy * s, (-dx * s + dy * c) / 0.45) / 340;
  };
  const paints: Record<PaintCase, (x: number, y: number) => RGB> = {
    flat: () => A,
    linear2: (x, y) => lerp(A, B, (x * 0.8 + y * 0.6 - 100) / 330),
    linear3: (x, y) => stops3(A, M, B, (x * 0.8 + y * 0.6 - 100) / 330),
    radial2: (x, y) => lerp(A, B, Math.hypot(x - 170, y - 140) / 260),
    radial3: (x, y) => stops3(A, M, B, Math.hypot(x - 170, y - 140) / 260),
    oval2: (x, y) => lerp(A, B, oval(x, y)),
    oval3: (x, y) => stops3(A, M, B, oval(x, y)),
    saddle: (x, y) => lerp(A, B, 0.5 + 0.9 * ((x - cx) / ax) * ((y - cy) / ay)),
    band3: (x, y) => stops3([170, 180, 250], [90, 40, 200], [250, 180, 200], (Math.hypot(x - 210, (y - 450) / 1.7) - 80) / 195),
  };
  const shapes: Partial<Record<PaintCase, (x: number, y: number) => boolean>> = {
    band3: (x, y) => x >= 30 && x <= 390 && Math.abs(y - (290 - 0.005 * (x - 210) ** 2)) < 22,
  };
  const rnd = lcg(7);
  const out = new Map<PaintCase, { image: RgbaImage; truth: Int32Array }>();
  for (const name of PAINT_CASES) {
    const data = new Uint8ClampedArray(W * H * 4);
    const truth = new Int32Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const inside = shapes[name] ? shapes[name](x, y) : ((x - cx) / ax) ** 2 + ((y - cy) / ay) ** 2 <= 1;
        const c = inside ? paints[name](x, y) : PAINT_BG;
        for (let k = 0; k < 3; k++) data[i * 4 + k] = c[k]! + gauss(rnd);
        data[i * 4 + 3] = 255;
        truth[i] = inside ? 1 : 0;
      }
    }
    out.set(name, { image: { width: W, height: H, data }, truth });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Hue pairs: two lavender petals meet a centre wedge of the same lightness,
// its hue turned until CIEDE2000 = d (1024 × 1024, drawn by Skia).

export const HUE_BG = '#03060f';
const PETAL = rgbToLab(165, 160, 245);

function centreFor(d: number): Color {
  const [L, a, b] = PETAL;
  const C = Math.hypot(a, b);
  const h0 = Math.atan2(b, a);
  let lo = 0;
  let hi = 2;
  for (let k = 0; k < 60; k++) {
    const m = (lo + hi) / 2;
    if (deltaE2000(L, a, b, L, C * Math.cos(h0 + m), C * Math.sin(h0 + m)) < d) lo = m;
    else hi = m;
  }
  return labToRgb(L, C * Math.cos(h0 + lo), C * Math.sin(h0 + lo));
}

const hex = (c: Color) => `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** The hue pair d apart, drawn by Skia. */
export function huePair(d: number): RgbaImage {
  const cv = createCanvas(1024, 1024);
  const g = cv.getContext('2d');
  g.fillStyle = HUE_BG;
  g.fillRect(0, 0, 1024, 1024);
  g.fillStyle = hex(labToRgb(...PETAL));
  g.beginPath();
  g.moveTo(40, 800);
  g.lineTo(210, 520);
  g.lineTo(440, 790);
  g.quadraticCurveTo(520, 900, 512, 1000);
  g.quadraticCurveTo(420, 900, 300, 880);
  g.closePath();
  g.fill();
  g.beginPath();
  g.moveTo(984, 800);
  g.lineTo(814, 520);
  g.lineTo(584, 790);
  g.quadraticCurveTo(504, 900, 512, 1000);
  g.quadraticCurveTo(604, 900, 724, 880);
  g.closePath();
  g.fill();
  g.fillStyle = hex(centreFor(d));
  g.beginPath();
  g.moveTo(440, 790);
  g.quadraticCurveTo(520, 900, 512, 1000);
  g.quadraticCurveTo(504, 900, 584, 790);
  g.lineTo(512, 720);
  g.closePath();
  g.fill();
  const data = g.getImageData(0, 0, 1024, 1024).data;
  return { width: 1024, height: 1024, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}

// ---------------------------------------------------------------------------
// Made-up logos, drawn with a canvas (anti-aliased) on white, then finished:
// edges softened or not, and noise of sigma 1 unless said otherwise.

/** How a made-up logo is finished: edges softened by a blur of sigma `soft` px, then noise of sigma `noise`. */
export interface Finish {
  soft?: number;
  noise?: number;
}

/** Draws on a white canvas of `size` px square, then softens its edges and adds noise. */
function drawn(size: number, paint: (ctx: SKRSContext2D) => void, seed: number, finish: Finish = {}): RgbaImage {
  const { soft = 0, noise = 1 } = finish;
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  paint(ctx);
  let data = Uint8ClampedArray.from(ctx.getImageData(0, 0, size, size).data);
  if (soft > 0) data = blurred(data, size, soft);
  const rnd = lcg(seed);
  for (let i = 0; i < size * size; i++) for (let k = 0; k < 3; k++) data[i * 4 + k] = data[i * 4 + k]! + noise * gauss(rnd);
  return { width: size, height: size, data };
}

/** A Gaussian blur of sigma `sigma` px, across then down, of a square RGBA image `size` px across. */
function blurred(data: Uint8ClampedArray<ArrayBuffer>, size: number, sigma: number): Uint8ClampedArray<ArrayBuffer> {
  const r = Math.ceil(3 * sigma);
  const kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const total = kernel.reduce((a, b) => a + b, 0);
  const pass = (src: Uint8ClampedArray<ArrayBuffer>, dx: number, dy: number) => {
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        for (let c = 0; c < 4; c++) {
          let v = 0;
          for (let k = -r; k <= r; k++) {
            const sx = Math.min(size - 1, Math.max(0, x + k * dx));
            const sy = Math.min(size - 1, Math.max(0, y + k * dy));
            v += src[(sy * size + sx) * 4 + c]! * kernel[k + r]!;
          }
          out[(y * size + x) * 4 + c] = v / total;
        }
      }
    }
    return out;
  };
  return pass(pass(data, 1, 0), 0, 1);
}

// ---------------------------------------------------------------------------
// Four parallel stripes, rising to the right, across a navy shield, with a
// lock (a shackle and a body) over the middle two. 1000 px square.

export interface ShieldLayout {
  /** The lock's colour; the background's (white) makes it an opening in the shield. */
  lock: string;
  /** The stripes' angle, degrees. */
  angle: number;
  /** Stripe width and the navy gap between stripes, px. */
  width: number;
  gap: number;
  /** The lock's body. */
  lockW: number;
  lockH: number;
  /** A navy keyhole in the body. */
  keyhole: boolean;
  /** How far the stripes are moved down, px. */
  dy: number;
}

export const SHIELD_LAYOUT: ShieldLayout = { lock: '#ffffff', angle: 35, width: 70, gap: 70, lockW: 220, lockH: 170, keyhole: false, dy: 0 };

export function stripedShield(layout: Partial<ShieldLayout> = {}): { image: RgbaImage; stripeAt: (x: number, y: number) => number } {
  const o = { ...SHIELD_LAYOUT, ...layout };
  const offset = (k: number) => (k - 1.5) * (o.width + o.gap) - o.width / 2;
  const image = drawn(
    1000,
    (ctx) => {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(180, 140);
      ctx.lineTo(820, 140);
      ctx.lineTo(820, 520);
      ctx.quadraticCurveTo(800, 780, 500, 900);
      ctx.quadraticCurveTo(200, 780, 180, 520);
      ctx.closePath();
      ctx.fillStyle = '#1b2a4a';
      ctx.fill();
      ctx.clip();
      ctx.translate(500, 520 + o.dy);
      ctx.rotate((-o.angle * Math.PI) / 180);
      ctx.fillStyle = '#f2b81c';
      for (let k = 0; k < 4; k++) ctx.fillRect(-800, offset(k), 1600, o.width);
      ctx.restore();
      const top = 575 - o.lockH / 2;
      ctx.fillStyle = o.lock;
      ctx.strokeStyle = o.lock;
      ctx.lineWidth = 34;
      ctx.beginPath();
      ctx.arc(500, top - 40, 70, Math.PI, 0);
      ctx.lineTo(570, top + 10);
      ctx.moveTo(430, top - 40);
      ctx.lineTo(430, top + 10);
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(500 - o.lockW / 2, top, o.lockW, o.lockH, 18);
      ctx.fill();
      if (o.keyhole) {
        ctx.fillStyle = '#1b2a4a';
        ctx.beginPath();
        ctx.arc(500, top + o.lockH * 0.4, 22, 0, 2 * Math.PI);
        ctx.fill();
        ctx.fillRect(488, top + o.lockH * 0.4, 24, 60);
      }
    },
    21,
  );
  // Which stripe (1–4, top first) an image point lies in, at least 4 px in
  // from its sides; 0 for none. The lock and the shield's outline aren't
  // checked: pass only points the stripe's colour shows at.
  const th = (o.angle * Math.PI) / 180;
  const stripeAt = (x: number, y: number) => {
    const v = (x - 500) * Math.sin(th) + (y - 520 - o.dy) * Math.cos(th);
    for (let k = 0; k < 4; k++) if (v >= offset(k) + 4 && v <= offset(k) + o.width - 4) return k + 1;
    return 0;
  };
  return { image, stripeAt };
}

// ---------------------------------------------------------------------------
// Two wings of one colour beside a spire, 1000 px square: a violet kite (the
// spire) from (500, 160) down to (500, 880), 260 px wide at y 560, and either
// side of it, mirrored, a periwinkle band `width` px wide: from its upper end
// up and out 260 px at 45 degrees from a round corner at (200, 560), and from
// the corner down and in at `lower` degrees below level toward the spire. A
// white margin `gap` px wide round the spire cuts each wing's lower end
// parallel to the spire's side.

export interface WingsLayout {
  width: number;
  gap: number;
  /** The wings' lower arms, degrees below level. */
  lower: number;
}

export const WING_CORNER = { x: 200, y: 560 };

export function wingedSpire(layout: WingsLayout): RgbaImage {
  const o = layout;
  const kite = (m: number) => {
    const k = Math.hypot(130, 400) / 130;
    const kb = Math.hypot(130, 320) / 130;
    return (ctx: SKRSContext2D, fill: string) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(500, 160 - m * k);
      ctx.lineTo(630 + m * 1.2, 560);
      ctx.lineTo(500, 880 + m * kb);
      ctx.lineTo(370 - m * 1.2, 560);
      ctx.closePath();
      ctx.fill();
    };
  };
  return drawn(
    1000,
    (ctx) => {
      const t = (o.lower * Math.PI) / 180;
      const u = Math.PI / 4;
      for (const s of [-1, 1]) {
        const cx = 500 + s * (500 - WING_CORNER.x);
        const len = (500 - WING_CORNER.x) / Math.cos(t);
        ctx.strokeStyle = '#6f7df0';
        ctx.lineWidth = o.width;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'butt';
        ctx.beginPath();
        ctx.moveTo(cx - s * 260 * Math.cos(u), WING_CORNER.y - 260 * Math.sin(u));
        ctx.lineTo(cx, WING_CORNER.y);
        ctx.lineTo(cx - s * len * Math.cos(t), WING_CORNER.y + len * Math.sin(t));
        ctx.stroke();
      }
      kite(o.gap)(ctx, '#ffffff');
      kite(0)(ctx, '#5b2bd6');
    },
    25,
  );
}

// ---------------------------------------------------------------------------
// Two bands of near colours meeting under a ribbon, 1000 px square: a band
// 110 px wide falling to the left from (620, 250) to (470, 725), violet to
// pink top to bottom, and, in front of it, a band 80 px wide falling to the
// right from (300, 250) to (500, 725), blue-violet to lilac along it, which
// crosses the first's lower part. A teal ribbon 90 px tall, centred at
// `ribbonY`, lies across both lower down. Their flat colours lie within the
// joining step's same-colour limit, but where they touch their colours
// differ: a hard edge.

export const RIBBON_BANDS = { back: { x: 610, y: 300 }, front: { x: 310, y: 300 } };

export function bandsUnderRibbon(ribbonY: number): RgbaImage {
  return drawn(
    1000,
    (ctx) => {
      const band = (from: [number, number], to: [number, number], width: number, fade: ReturnType<SKRSContext2D['createLinearGradient']>) => {
        ctx.strokeStyle = fade;
        ctx.lineWidth = width;
        ctx.lineCap = 'butt';
        ctx.beginPath();
        ctx.moveTo(...from);
        ctx.lineTo(...to);
        ctx.stroke();
      };
      const back = ctx.createLinearGradient(0, 250, 0, 760);
      back.addColorStop(0, '#7a3ce0');
      back.addColorStop(1, '#e060c8');
      band([620, 250], [470, 725], 110, back);
      const front = ctx.createLinearGradient(300, 250, 470, 760);
      front.addColorStop(0, '#5048f0');
      front.addColorStop(1, '#c070ec');
      band([300, 250], [500, 725], 80, front);
      ctx.fillStyle = '#2aa6a0';
      ctx.fillRect(120, ribbonY - 45, 760, 90);
    },
    27,
  );
}

// ---------------------------------------------------------------------------
// A half sun (radius 260, flat side down at y = 560) sitting just above a
// horizon line, 1000 px square: the line's top edge runs `gap` px below the
// sun's flat side at the middle and curves down 60 px more at its ends,
// 420 px either side; it is 30 px thick. Under the sun's width, the strip
// between the sun and the line is the background's white, so it seeds the
// background only where it is wide enough. With a glow, a soft glow spreads
// behind it all, the strip cut out of it.

export const SUNRISE = { cx: 500, base: 560, gap: 6, sag: 60, half: 420, thick: 30, sun: 260, glow: 480 };

export interface SunriseOptions extends Finish {
  glow?: boolean;
  /** The strip's height at the middle, px. */
  gap?: number;
}

/** The horizon line's top edge at x. */
export function horizonTop(x: number, gap: number = SUNRISE.gap): number {
  const { cx, base, sag, half } = SUNRISE;
  return base + gap + sag * ((x - cx) / half) ** 2;
}

export function sunrise(options: SunriseOptions = {}): RgbaImage {
  const { glow = true, gap = SUNRISE.gap, ...finish } = options;
  const { cx, base, half, sun, thick } = SUNRISE;
  const top = (x: number) => horizonTop(x, gap);
  const along = (n: number, from: number, to: number) => Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n);
  return drawn(
    1000,
    (ctx) => {
      if (glow) {
        const g = ctx.createRadialGradient(cx, base, 0, cx, base, SUNRISE.glow);
        g.addColorStop(0, '#ffd98a');
        g.addColorStop(0.35, '#ffd98acc');
        g.addColorStop(1, '#ffd98a00');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 1000, 1000);
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(cx - sun, base - 3);
      ctx.lineTo(cx + sun, base - 3);
      for (const x of along(200, cx + sun, cx - sun)) ctx.lineTo(x, top(x) + 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#f08a24';
      ctx.beginPath();
      ctx.arc(cx, base, sun, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#7a2e8e';
      ctx.beginPath();
      const xs = along(400, cx - half, cx + half);
      xs.forEach((x, i) => (i ? ctx.lineTo(x, top(x)) : ctx.moveTo(x, top(x))));
      for (const x of [...xs].reverse()) ctx.lineTo(x, top(x) + thick);
      ctx.closePath();
      ctx.fill();
    },
    22,
    finish,
  );
}

// ---------------------------------------------------------------------------
// A navy disc (radius 260) at the middle of a 1000 px square, inside a
// hairline ring (radius 470, 1 px, a pale violet) that stands out from the
// white background but is too faint and thin to be a shape.

export function ringedMark(): RgbaImage {
  return drawn(
    1000,
    (ctx) => {
      ctx.fillStyle = '#2f5d8a';
      ctx.beginPath();
      ctx.arc(500, 500, 260, 0, 2 * Math.PI);
      ctx.fill();
      ctx.strokeStyle = '#c9c0dc';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(500, 500, 470, 0, 2 * Math.PI);
      ctx.stroke();
    },
    23,
  );
}

// ---------------------------------------------------------------------------
// A candle, 1000 px square: a solid flat-topped body (cx ± half, from top
// down to bottom), a wick and a two-colour flame on it, and a soft round
// glow behind the flame and the body's top that fades into the white
// background: pale at its middle, so pale there that it is too faint to
// seed a shape, turning to a stronger colour further out. The body runs on
// below the glow.

export interface CandleOptions {
  body: string;
  /** The glow's colour at its middle and further out. */
  glowIn: string;
  glowOut: string;
  /** The glow's middle and radius, px. */
  glowY: number;
  glowR: number;
  top: number;
  half: number;
  bottom: number;
}

export const CANDLE: CandleOptions = { body: '#f2e0b6', glowIn: '#fff7e6', glowOut: '#ff7043', glowY: 470, glowR: 340, top: 520, half: 160, bottom: 900 };
const CANDLE_CX = 500;

type CandlePart = 'body' | 'wick' | 'flame' | 'flameInner';

/** Draws one part of the candle in `fill`. */
function candlePart(ctx: SKRSContext2D, c: CandleOptions, part: CandlePart, fill: string): void {
  ctx.fillStyle = fill;
  if (part === 'body') ctx.fillRect(CANDLE_CX - c.half, c.top, 2 * c.half, c.bottom - c.top);
  else if (part === 'wick') ctx.fillRect(CANDLE_CX - 5, c.top - 30, 10, 32);
  else {
    // A teardrop, point up.
    const [tip, base, w] = part === 'flame' ? [c.top - 230, c.top - 25, 70] : [c.top - 160, c.top - 35, 38];
    ctx.beginPath();
    ctx.moveTo(CANDLE_CX, tip);
    ctx.bezierCurveTo(CANDLE_CX + w * 0.4, tip + (base - tip) * 0.35, CANDLE_CX + w, base - w * 0.9, CANDLE_CX, base);
    ctx.bezierCurveTo(CANDLE_CX - w, base - w * 0.9, CANDLE_CX - w * 0.4, tip + (base - tip) * 0.35, CANDLE_CX, tip);
    ctx.fill();
  }
}

export function candle(options: Partial<CandleOptions> = {}): RgbaImage {
  const c = { ...CANDLE, ...options };
  const alpha = (hex: string, a: number) => hex + Math.round(a * 255).toString(16).padStart(2, '0');
  return drawn(
    1000,
    (ctx) => {
      const g = ctx.createRadialGradient(CANDLE_CX, c.glowY, 0, CANDLE_CX, c.glowY, c.glowR);
      g.addColorStop(0, c.glowIn);
      g.addColorStop(0.3, alpha(c.glowIn, 0.95));
      g.addColorStop(0.6, alpha(c.glowOut, 0.6));
      g.addColorStop(1, alpha(c.glowOut, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 1000, 1000);
      candlePart(ctx, c, 'body', c.body);
      candlePart(ctx, c, 'wick', '#4a2e1c');
      candlePart(ctx, c, 'flame', '#f28a1e');
      candlePart(ctx, c, 'flameInner', '#ffd23a');
    },
    24,
  );
}

/** Where the candle draws a part on the image, 1000 × 1000: 1 where it covers at least half a pixel. Each flame covers the flame inside it. */
export function candleMask(part: CandlePart, options: Partial<CandleOptions> = {}): Uint8Array {
  const canvas = createCanvas(1000, 1000);
  const ctx = canvas.getContext('2d');
  candlePart(ctx, { ...CANDLE, ...options }, part, '#000000');
  const { data } = ctx.getImageData(0, 0, 1000, 1000);
  return Uint8Array.from({ length: 1000 * 1000 }, (_, i) => (data[i * 4 + 3]! >= 128 ? 1 : 0));
}

// A solid blue bar with a small round knob on a short narrow neck at the
// middle of its top, like a node on a line or the ball of an antenna.

export interface KnobOptions {
  /** The neck's width and the knob's radius, px. */
  neck: number;
  radius: number;
}

const KNOB = { cx: 500, top: 400, neckLength: 14 };

/** The knob's middle on the image, 1000 × 1000. */
export function knobCentre(o: KnobOptions): { x: number; y: number } {
  return { x: KNOB.cx, y: KNOB.top - KNOB.neckLength - o.radius + 2 };
}

export function knobbedBar(o: KnobOptions): RgbaImage {
  return drawn(
    1000,
    (ctx) => {
      ctx.fillStyle = '#2a6fdb';
      ctx.fillRect(100, KNOB.top, 800, 500);
      ctx.fillRect(KNOB.cx - o.neck / 2, KNOB.top - KNOB.neckLength, o.neck, KNOB.neckLength + 1);
      const c = knobCentre(o);
      ctx.beginPath();
      ctx.arc(c.x, c.y, o.radius, 0, 2 * Math.PI);
      ctx.fill();
    },
    7,
  );
}

// ---------------------------------------------------------------------------
// JPEG at quality 75: 4:2:0 written by Skia (@napi-rs/canvas, libjpeg-turbo,
// the same code Chrome uses) and 4:4:4 written by jpeg-js; both read back by
// Skia.

export type Sampling = '4:2:0' | '4:4:4';

/** The chroma subsampling a baseline or progressive JPEG's header declares. */
export function jpegSampling(bytes: Uint8Array): Sampling | 'other' {
  for (let i = 2; i + 9 < bytes.length; ) {
    if (bytes[i] !== 0xff) return 'other';
    const marker = bytes[i + 1]!;
    const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const n = bytes[i + 9]!;
      const factors: number[] = [];
      for (let c = 0; c < n; c++) factors.push(bytes[i + 11 + c * 3]!);
      if (factors.length !== 3) return 'other';
      if (factors[0] === 0x22 && factors[1] === 0x11 && factors[2] === 0x11) return '4:2:0';
      if (factors.every((f) => f === 0x11)) return '4:4:4';
      return 'other';
    }
    i += 2 + len;
  }
  return 'other';
}

/** Encodes an opaque image as JPEG quality 75 with the given chroma sampling. */
export async function encodeJpeg(img: RgbaImage, sampling: Sampling): Promise<Uint8Array> {
  if (sampling === '4:4:4') {
    return jpeg.encode({ width: img.width, height: img.height, data: Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength) }, 75).data;
  }
  const cv = createCanvas(img.width, img.height);
  const g = cv.getContext('2d');
  const id = g.createImageData(img.width, img.height);
  id.data.set(img.data);
  g.putImageData(id, 0, 0);
  return await cv.encode('jpeg', 75);
}

/** Decodes a JPEG the way Chrome does (Skia). */
export async function decodeJpeg(bytes: Uint8Array): Promise<RgbaImage> {
  const im = await loadImage(Buffer.from(bytes));
  const cv = createCanvas(im.width, im.height);
  const g = cv.getContext('2d');
  g.drawImage(im, 0, 0);
  const data = g.getImageData(0, 0, im.width, im.height).data;
  return { width: im.width, height: im.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}

/** The image through JPEG q75 and back, after checking the file declares the sampling asked for. */
export async function viaJpeg(img: RgbaImage, sampling: Sampling): Promise<RgbaImage> {
  const bytes = await encodeJpeg(img, sampling);
  const declared = jpegSampling(bytes);
  if (declared !== sampling) throw new Error(`The JPEG declares ${declared} sampling, not ${sampling}`);
  return decodeJpeg(bytes);
}

// ---------------------------------------------------------------------------
// Phase 0's fixtures.

export const FIXTURES = [
  { id: 'concept-a-lotus', background: { r: 1, g: 6, b: 18 } },
  { id: 'concept-b-knot', background: { r: 2, g: 3, b: 2 } },
  { id: 'concept-c-kansei', background: { r: 250, g: 248, b: 249 } },
] as const;

export function readPngFile(path: string): RgbaImage {
  return decodePng(readFileSync(path));
}

/** Phase 0's label colour for shape k (golden-angle hues). */
function labelColour(k: number): RGB {
  const hue = (k * 137.508) % 360;
  const s = 0.75;
  const l = 0.55;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((v) => Math.round((v + m) * 255)) as RGB;
}

/** Phase 0's split of a fixture as label ids (its labels.png colours each shape by its id). */
export function phase0Labels(id: string): Int32Array {
  const meta = JSON.parse(readFileSync(`${PHASE0}fixtures/separation/${id}.json`, 'utf8')) as { shapes: { id: number }[] };
  const img = readPngFile(`${PHASE0}fixtures/separation/${id}.labels.png`);
  const byColour = new Map<number, number>();
  for (const s of meta.shapes) {
    const [r, g, b] = labelColour(s.id);
    byColour.set((r << 16) | (g << 8) | b, s.id);
  }
  const out = new Int32Array(img.width * img.height);
  for (let i = 0; i < out.length; i++) {
    out[i] = byColour.get((img.data[i * 4]! << 16) | (img.data[i * 4 + 1]! << 8) | img.data[i * 4 + 2]!) ?? 0;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Comparing splits.

/** Pixel count per label (0 left out). */
export function areas(labels: Int32Array): Map<number, number> {
  const m = new Map<number, number>();
  for (const l of labels) if (l) m.set(l, (m.get(l) ?? 0) + 1);
  return m;
}

/**
 * Matches the labels of `b` to those of `a` one to one, each to the label it
 * overlaps most. Returns each `a` label's IoU with its match, or null when
 * the match isn't one to one (two labels of `a` take the same label of `b`,
 * or the counts differ).
 */
export function matchRegions(a: Int32Array, b: Int32Array): Map<number, number> | null {
  const areaA = areas(a);
  const areaB = areas(b);
  if (areaA.size !== areaB.size) return null;
  const overlap = new Map<string, number>();
  for (let i = 0; i < a.length; i++) {
    if (!a[i] || !b[i]) continue;
    const k = `${a[i]}-${b[i]}`;
    overlap.set(k, (overlap.get(k) ?? 0) + 1);
  }
  const iou = new Map<number, number>();
  const taken = new Set<number>();
  for (const [la, sa] of areaA) {
    let best = 0;
    let bestLabel = -1;
    for (const [lb, sb] of areaB) {
      const o = overlap.get(`${la}-${lb}`) ?? 0;
      const v = o / (sa + sb - o);
      if (v > best) {
        best = v;
        bestLabel = lb;
      }
    }
    if (bestLabel < 0 || taken.has(bestLabel)) return null;
    taken.add(bestLabel);
    iou.set(la, best);
  }
  return iou;
}
