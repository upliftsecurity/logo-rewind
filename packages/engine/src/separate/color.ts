// Colour conversions separation needs beyond the measuring tools' colour maths.
import type { Color } from '../model/types.ts';
import { deltaE2000, rgbToLab, srgbToLinear } from '../measure/color-math.ts';

/** Linear light 0–1 as a gamma-encoded sRGB channel 0–255, rounded and clamped. */
export function linearToSrgb8(l: number): number {
  const c = l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(c * 255)));
}

// D65 white point, as color-math.ts.
const XN = 0.95047;
const YN = 1.0;
const ZN = 1.08883;

function labFInverse(t: number): number {
  return t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27);
}

/** The sRGB colour nearest a CIELAB (D65) colour, channels clamped to 0–255. */
export function labToRgb(L: number, a: number, b: number): Color {
  const fy = (L + 16) / 116;
  const X = XN * labFInverse(fy + a / 500);
  const Y = YN * labFInverse(fy);
  const Z = ZN * labFInverse(fy - b / 200);
  const R = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  const G = -0.969266 * X + 1.8760108 * Y + 0.041556 * Z;
  const B = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
  return { r: linearToSrgb8(Math.max(0, R)), g: linearToSrgb8(Math.max(0, G)), b: linearToSrgb8(Math.max(0, B)) };
}

/**
 * How close `c` comes to a mix of `a` and `b`, from `lo` to `hi` of the way
 * from a to b (CIEDE2000; a itself when the two are one colour). The mix is
 * made in linear light, as light mixes; with `orSrgb`, also in gamma-encoded
 * sRGB, as most drawing software blends an anti-aliased edge, and the closer
 * of the two counts.
 */
export function distanceToMix(c: Color, a: Color, b: Color, lo: number, hi: number, orSrgb = false): number {
  const k = rgbToLab(c.r, c.g, c.b);
  const nearest = (A: number[], B: number[], C: number[], toSrgb: (v: number) => number) => {
    const d = [B[0]! - A[0]!, B[1]! - A[1]!, B[2]! - A[2]!];
    const dd = d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2;
    const t = dd ? Math.max(lo, Math.min(hi, ((C[0]! - A[0]!) * d[0]! + (C[1]! - A[1]!) * d[1]! + (C[2]! - A[2]!) * d[2]!) / dd)) : lo;
    const m = rgbToLab(toSrgb(A[0]! + t * d[0]!), toSrgb(A[1]! + t * d[1]!), toSrgb(A[2]! + t * d[2]!));
    return deltaE2000(k[0], k[1], k[2], m[0], m[1], m[2]);
  };
  const linear = (x: Color) => [srgbToLinear(x.r), srgbToLinear(x.g), srgbToLinear(x.b)];
  const inLinear = nearest(linear(a), linear(b), linear(c), linearToSrgb8);
  if (!orSrgb) return inLinear;
  return Math.min(inLinear, nearest([a.r, a.g, a.b], [b.r, b.g, b.b], [c.r, c.g, c.b], (v) => v));
}
