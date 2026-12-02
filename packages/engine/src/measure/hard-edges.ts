// Hard edges: where colour steps from one value to another within a few
// pixels, as opposed to a fade, where it changes slowly. Phase 0's two-scale
// test: the colour gradient of a step is much steeper after a fine blur
// (sigma 1) than after a coarse one (sigma 3), while a fade looks about as
// steep at both. Results and originals go through the same detector.
import { gaussianBlurPlane } from './raster-ops.ts';

export const HARD_EDGE = {
  FINE_SIGMA: 1,
  COARSE_SIGMA: 3,
  /** CIE76 per pixel at the fine scale: about a 7–9 ΔE step. */
  MIN_GRADIENT: 2.5,
  /**
   * Fine-to-coarse gradient ratio a step must reach. Measured across a grey
   * step: about 2.5 for a clean step, 2.1 for a linear ramp 3 px wide, 1.85
   * at 4 px and 1.7 at 5 px, so ramps of 4 px or more are fades. Phase 0
   * used 1.5, which let ramps up to about 6 px count as hard.
   */
  MIN_SHARPNESS: 2.0,
};

export interface HardEdges {
  /** 1 where the pixel is on a hard edge (a band 2–3 px wide). */
  band: Uint8Array;
  /** 1 on the band's centre line (local maxima across the edge), 1 px wide. */
  thin: Uint8Array;
  /**
   * For centre-line pixels, where the edge's ridge lies relative to the
   * pixel's centre (a parabola through the gradient across the edge), in
   * pixels; 0 elsewhere.
   */
  offsetX: Float32Array;
  offsetY: Float32Array;
  /** For centre-line pixels, the unit direction across the edge; 0 elsewhere. */
  acrossX: Float32Array;
  acrossY: Float32Array;
}

/** Gradient magnitude of three blurred colour planes (central differences, one-sided at the border). */
function magnitude(planes: Float32Array[], w: number, h: number): Float32Array {
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const up = Math.max(0, y - 1) * w;
    const down = Math.min(h - 1, y + 1) * w;
    const dyScale = y > 0 && y < h - 1 ? 0.5 : h > 1 ? 1 : 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const l = y * w + Math.max(0, x - 1);
      const r = y * w + Math.min(w - 1, x + 1);
      const dxScale = x > 0 && x < w - 1 ? 0.5 : w > 1 ? 1 : 0;
      let s = 0;
      for (const p of planes) {
        const gx = (p[r]! - p[l]!) * dxScale;
        const gy = (p[down + x]! - p[up + x]!) * dyScale;
        s += gx * gx + gy * gy;
      }
      g[i] = Math.sqrt(s);
    }
  }
  return g;
}

/** Unit direction of the strongest colour change at a pixel (the structure tensor's main axis). */
function direction(planes: Float32Array[], w: number, h: number, x: number, y: number): [number, number] {
  const l = y * w + Math.max(0, x - 1);
  const r = y * w + Math.min(w - 1, x + 1);
  const u = Math.max(0, y - 1) * w + x;
  const d = Math.min(h - 1, y + 1) * w + x;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of planes) {
    const gx = p[r]! - p[l]!;
    const gy = p[d]! - p[u]!;
    sxx += gx * gx;
    syy += gy * gy;
    sxy += gx * gy;
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return [Math.cos(theta), Math.sin(theta)];
}

/**
 * Finds hard edges in an image given as CIELAB triples per pixel (opaque:
 * composite it over its background first).
 */
export function hardEdges(lab: Float32Array, w: number, h: number, options: Partial<typeof HARD_EDGE> = {}): HardEdges {
  const o = { ...HARD_EDGE, ...options };
  const planes = [0, 1, 2].map((c) => {
    const p = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) p[i] = lab[i * 3 + c]!;
    return p;
  });
  const finePlanes = planes.map((p) => gaussianBlurPlane(p, w, h, o.FINE_SIGMA));
  const fine = magnitude(finePlanes, w, h);
  const coarse = magnitude(
    planes.map((p) => gaussianBlurPlane(p, w, h, o.COARSE_SIGMA)),
    w,
    h,
  );
  const band = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const g = fine[i]!;
    if (g > o.MIN_GRADIENT && g > o.MIN_SHARPNESS * coarse[i]!) band[i] = 1;
  }
  const thin = new Uint8Array(w * h);
  const offsetX = new Float32Array(w * h);
  const offsetY = new Float32Array(w * h);
  const acrossX = new Float32Array(w * h);
  const acrossY = new Float32Array(w * h);
  const at = (xx: number, yy: number) => fine[Math.min(h - 1, Math.max(0, yy)) * w + Math.min(w - 1, Math.max(0, xx))]!;
  const sample = (sx: number, sy: number) => {
    const x0 = Math.floor(sx);
    const y0 = Math.floor(sy);
    const fx = sx - x0;
    const fy = sy - y0;
    return (
      at(x0, y0) * (1 - fx) * (1 - fy) + at(x0 + 1, y0) * fx * (1 - fy) + at(x0, y0 + 1) * (1 - fx) * fy + at(x0 + 1, y0 + 1) * fx * fy
    );
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!band[i]) continue;
      const [ddx, ddy] = direction(finePlanes, w, h, x, y);
      const v = fine[i]!;
      const ahead = sample(x + ddx, y + ddy);
      const behind = sample(x - ddx, y - ddy);
      if (v >= ahead && v > behind) {
        thin[i] = 1;
        const curve = behind - 2 * v + ahead;
        const t = curve < 0 ? Math.max(-0.5, Math.min(0.5, (behind - ahead) / (2 * curve))) : 0;
        offsetX[i] = t * ddx;
        offsetY[i] = t * ddy;
        acrossX[i] = ddx;
        acrossY[i] = ddy;
      }
    }
  }
  return { band, thin, offsetX, offsetY, acrossX, acrossY };
}
