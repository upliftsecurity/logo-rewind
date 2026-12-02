// Makes a transparent fixture from an opaque one whose colours are flat.
import type { RgbaImage } from '@logo-rewind/engine';

export type Rgb = [r: number, g: number, b: number];

/** Coverage this close to 0 or 1 is noise, not an edge. */
const SNAP = 0.03;
/** How much closer (in 0–255 channel units) a two-colour mix must come than one colour before it is used. */
const PAIR_GAIN = 4;

const dot = (a: Rgb, b: Rgb) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Removes a flat background from a logo drawn in a few flat colours. Each
 * pixel is read as up to two of `palette` laid over `background`, each with
 * some coverage (least squares). Their total coverage becomes the pixel's
 * alpha, and its colour is un-mixed from the background, so anti-aliased
 * edges keep their smoothness rather than a light or dark fringe, and
 * pixels where two shapes touch stay opaque. Inside a shape the pixel's own
 * colour is kept, noise and all.
 */
export function removeBackground(image: RgbaImage, background: Rgb, palette: readonly Rgb[]): RgbaImage {
  const out = new Uint8ClampedArray(image.data.length);
  const [br, bg, bb] = background;
  const dirs = palette.map(([r, g, b]): Rgb => [r - br, g - bg, b - bb]);
  for (let i = 0; i < image.data.length; i += 4) {
    const c: Rgb = [image.data[i]! - br, image.data[i + 1]! - bg, image.data[i + 2]! - bb];
    let alpha = 0;
    let best = Infinity;
    for (const d of dirs) {
      const a = Math.min(1, Math.max(0, dot(c, d) / dot(d, d)));
      const residual = Math.hypot(c[0] - a * d[0], c[1] - a * d[1], c[2] - a * d[2]);
      if (residual < best) {
        best = residual;
        alpha = a;
      }
    }
    for (let p = 0; p < dirs.length; p++) {
      for (let q = p + 1; q < dirs.length; q++) {
        const d1 = dirs[p]!;
        const d2 = dirs[q]!;
        const a11 = dot(d1, d1);
        const a12 = dot(d1, d2);
        const a22 = dot(d2, d2);
        const det = a11 * a22 - a12 * a12;
        if (Math.abs(det) < 1e-9) continue;
        const r1 = dot(d1, c);
        const r2 = dot(d2, c);
        const x1 = (a22 * r1 - a12 * r2) / det;
        const x2 = (a11 * r2 - a12 * r1) / det;
        if (x1 <= 0 || x2 <= 0) continue;
        const residual = Math.hypot(c[0] - x1 * d1[0] - x2 * d2[0], c[1] - x1 * d1[1] - x2 * d2[1], c[2] - x1 * d1[2] - x2 * d2[2]);
        if (residual < best - PAIR_GAIN) {
          best = residual;
          alpha = Math.min(1, x1 + x2);
        }
      }
    }
    if (alpha > 1 - SNAP) alpha = 1;
    if (alpha < SNAP) continue; // fully transparent: 0, 0, 0, 0
    out[i] = br + c[0] / alpha;
    out[i + 1] = bg + c[1] / alpha;
    out[i + 2] = bb + c[2] / alpha;
    out[i + 3] = Math.round(alpha * 255);
  }
  return { width: image.width, height: image.height, data: out };
}

/** #rrggbb to channels. */
export function hexToRgb(hex: string): Rgb {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`Not a #rrggbb colour: ${hex}`);
  return [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)];
}
