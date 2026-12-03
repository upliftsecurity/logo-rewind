// Colour maths for the measuring tools: sRGB to CIELAB (D65), the CIEDE2000
// and CIE76 colour differences, compositing, and WCAG contrast ratio.
import type { Color, RgbaImage } from '../model/types.ts';

const SRGB_TO_LINEAR = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** A gamma-encoded sRGB channel (0–255, may be fractional) as linear light 0–1. */
export function srgbToLinear(v: number): number {
  if (Number.isInteger(v) && v >= 0 && v <= 255) return SRGB_TO_LINEAR[v]!;
  const c = Math.min(255, Math.max(0, v)) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

// D65 white point.
const XN = 0.95047;
const YN = 1.0;
const ZN = 1.08883;
const EPSILON = 216 / 24389;
const KAPPA = 24389 / 27;

function labF(t: number): number {
  return t > EPSILON ? Math.cbrt(t) : (KAPPA * t + 16) / 116;
}

export type Lab = [number, number, number];

/** CIELAB (D65) of an sRGB colour given as 0–255 channels. */
export function rgbToLab(r: number, g: number, b: number): Lab {
  const R = srgbToLinear(r);
  const G = srgbToLinear(g);
  const B = srgbToLinear(b);
  const X = 0.4124564 * R + 0.3575761 * G + 0.1804375 * B;
  const Y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const Z = 0.0193339 * R + 0.119192 * G + 0.9503041 * B;
  const fx = labF(X / XN);
  const fy = labF(Y / YN);
  const fz = labF(Z / ZN);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function labFInverse(f: number): number {
  return f ** 3 > EPSILON ? f ** 3 : (116 * f - 16) / KAPPA;
}

function linearToSrgb(v: number): number {
  return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
}

/**
 * The sRGB colour of a CIELAB (D65) one, as unrounded 0–255 channels: the
 * inverse of rgbToLab. Outside sRGB's gamut a channel falls below 0 or above
 * 255; it isn't clamped, so callers can tell.
 */
export function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116;
  const X = XN * labFInverse(fy + a / 500);
  const Y = YN * labFInverse(fy);
  const Z = ZN * labFInverse(fy - b / 200);
  return [
    linearToSrgb(3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z),
    linearToSrgb(-0.969266 * X + 1.8760108 * Y + 0.041556 * Z),
    linearToSrgb(0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z),
  ];
}

/** L, a, b per pixel of an image, ignoring alpha (composite it first). */
export function imageToLab(img: RgbaImage): Float32Array {
  const n = img.width * img.height;
  const lab = new Float32Array(n * 3);
  // A small direct-mapped cache: logos use few distinct colours.
  const SLOTS = 1 << 16;
  const keys = new Int32Array(SLOTS).fill(-1);
  const values = new Float32Array(SLOTS * 3);
  const d = img.data;
  for (let i = 0; i < n; i++) {
    const r = d[i * 4]!;
    const g = d[i * 4 + 1]!;
    const b = d[i * 4 + 2]!;
    const key = (r << 16) | (g << 8) | b;
    const slot = (Math.imul(key, 0x9e3779b1) >>> 16) & (SLOTS - 1);
    if (keys[slot] !== key) {
      const v = rgbToLab(r, g, b);
      keys[slot] = key;
      values[slot * 3] = v[0];
      values[slot * 3 + 1] = v[1];
      values[slot * 3 + 2] = v[2];
    }
    lab[i * 3] = values[slot * 3]!;
    lab[i * 3 + 1] = values[slot * 3 + 1]!;
    lab[i * 3 + 2] = values[slot * 3 + 2]!;
  }
  return lab;
}

const RAD = Math.PI / 180;
const POW25_7 = 25 ** 7;

/** A hue angle in degrees, 0–360. */
function hueAngle(b: number, ap: number): number {
  if (b === 0 && ap === 0) return 0;
  const h = Math.atan2(b, ap) / RAD;
  return h < 0 ? h + 360 : h;
}

/**
 * CIEDE2000 colour difference with kL = kC = kH = 1, as in Sharma, Wu and
 * Dalal (2005), "The CIEDE2000 color-difference formula: implementation
 * notes, supplementary test data, and mathematical observations".
 */
export function deltaE2000(L1: number, a1: number, b1: number, L2: number, a2: number, b2: number): number {
  // Square roots of sums of squares rather than Math.hypot, which is several times slower; neither can overflow here.
  const C1 = Math.sqrt(a1 * a1 + b1 * b1);
  const C2 = Math.sqrt(a2 * a2 + b2 * b2);
  const Cb7 = ((C1 + C2) / 2) ** 7;
  const G = 0.5 * (1 - Math.sqrt(Cb7 / (Cb7 + POW25_7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.sqrt(a1p * a1p + b1 * b1);
  const C2p = Math.sqrt(a2p * a2p + b2 * b2);
  const h1p = hueAngle(b1, a1p);
  const h2p = hueAngle(b2, a2p);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  const chromaProduct = C1p * C2p;
  let dhp = 0;
  if (chromaProduct !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(chromaProduct) * Math.sin((dhp / 2) * RAD);
  const Lbp = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hbp = h1p + h2p;
  if (chromaProduct !== 0) {
    if (Math.abs(h1p - h2p) > 180) hbp = h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
    else hbp = (h1p + h2p) / 2;
  }
  const T =
    1 -
    0.17 * Math.cos((hbp - 30) * RAD) +
    0.24 * Math.cos(2 * hbp * RAD) +
    0.32 * Math.cos((3 * hbp + 6) * RAD) -
    0.2 * Math.cos((4 * hbp - 63) * RAD);
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Cbp7 = Cbp ** 7;
  const RC = 2 * Math.sqrt(Cbp7 / (Cbp7 + POW25_7));
  const SL = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const SC = 1 + 0.045 * Cbp;
  const SH = 1 + 0.015 * Cbp * T;
  const RT = -Math.sin(2 * dTheta * RAD) * RC;
  return Math.sqrt((dLp / SL) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2 + RT * (dCp / SC) * (dHp / SH));
}

/** CIE76: straight-line distance in CIELAB. */
export function deltaE76(L1: number, a1: number, b1: number, L2: number, a2: number, b2: number): number {
  return Math.hypot(L1 - L2, a1 - a2, b1 - b2);
}

/**
 * Composites an image over an opaque background colour, in gamma-encoded
 * sRGB as browsers do. The result is fully opaque.
 */
export function compositeOver(img: RgbaImage, bg: Color): RgbaImage {
  const out = new Uint8ClampedArray(img.data.length);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]! / 255;
    out[i] = d[i]! * a + bg.r * (1 - a);
    out[i + 1] = d[i + 1]! * a + bg.g * (1 - a);
    out[i + 2] = d[i + 2]! * a + bg.b * (1 - a);
    out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

/** A colour with an opacity, composited over an opaque background (gamma-encoded sRGB). */
export function compositeColor(color: Color, opacity: number, bg: Color): Color {
  const a = Math.min(1, Math.max(0, opacity));
  return {
    r: color.r * a + bg.r * (1 - a),
    g: color.g * a + bg.g * (1 - a),
    b: color.b * a + bg.b * (1 - a),
  };
}

/**
 * WCAG 2.x relative luminance. The sRGB threshold is 0.04045, the sRGB
 * standard's value (WCAG's text has 0.03928, which differs only below
 * channel value 11 and never by more than 0.0001).
 */
export function relativeLuminance(c: Color): number {
  return 0.2126 * srgbToLinear(c.r) + 0.7152 * srgbToLinear(c.g) + 0.0722 * srgbToLinear(c.b);
}

/**
 * WCAG 2.x contrast ratio, 1 to 21, between a colour and an opaque
 * background. A colour with opacity below 1 is first composited over the
 * background, since that is the colour a person sees.
 */
export function contrastRatio(color: Color, background: Color, opacity = 1): number {
  const seen = compositeColor(color, opacity, background);
  const l1 = relativeLuminance(seen);
  const l2 = relativeLuminance(background);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * The two tab backgrounds a small logo is judged on, shared by the small-size
 * check (docs/SMALL-SIZES.md) and the favicons (docs/EXPORT.md). Light is
 * white. Dark is Firefox's dark-theme tab, the lightest of the common dark
 * tabs, so a colour that passes on it passes on darker tabs and pages too.
 */
export const TAB_BACKGROUND_LIGHT = '#ffffff';
export const TAB_BACKGROUND_DARK = '#42414d';

/** The least contrast ratio a graphic needs against its background (WCAG 2.x, 1.4.11 non-text contrast). */
export const MIN_GRAPHIC_CONTRAST = 3;
