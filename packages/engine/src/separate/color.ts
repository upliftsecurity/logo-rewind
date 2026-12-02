// Colour conversions separation needs beyond the measuring tools' colour maths.
import type { Color } from '../model/types.ts';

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
