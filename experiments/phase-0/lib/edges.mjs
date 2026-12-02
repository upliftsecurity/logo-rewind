// Hard edges: places where the colour changes within a few pixels, as
// opposed to fades, where it changes slowly. A step in colour looks about
// twice as steep at a fine scale (sigma 1) as at a coarse one (sigma 3); a
// fade looks the same at both. Both images and renders go through the same
// detector, so measurements compare like with like.
import { imageToLab } from './color.mjs';
import { gaussianBlur } from './raster.mjs';

export const EDGE = {
  FINE_SIGMA: 1,
  COARSE_SIGMA: 3,
  MIN_GRADIENT: 2.5, // CIE76 per px at the fine scale (a step of roughly 7-9 dE)
  MIN_SHARPNESS: 1.5, // fine / coarse gradient ratio
};

function gradient(lab, w, h) {
  const g = new Float32Array(w * h), gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const xl = Math.max(0, x - 1), xr = Math.min(w - 1, x + 1), yu = Math.max(0, y - 1), yd = Math.min(h - 1, y + 1);
    let sxx = 0, syy = 0, sxy = 0;
    for (let c = 0; c < 3; c++) {
      const dx = (lab[(y * w + xr) * 3 + c] - lab[(y * w + xl) * 3 + c]) / (xr - xl);
      const dy = (lab[(yd * w + x) * 3 + c] - lab[(yu * w + x) * 3 + c]) / (yd - yu);
      sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
    }
    const i = y * w + x;
    g[i] = Math.sqrt(sxx + syy);
    // Dominant direction of the colour change (structure tensor), for thinning.
    const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    gx[i] = Math.cos(theta); gy[i] = Math.sin(theta);
  }
  return { g, gx, gy };
}

/**
 * Returns { band, thin, g }: `band` marks every pixel on a hard edge (2-3 px
 * wide, used as a barrier between shapes); `thin` is the 1 px centre line
 * (local maxima across the edge), used to measure edge distances.
 */
export function hardEdges(img, opts = {}) {
  const o = { ...EDGE, ...opts };
  const { width: w, height: h } = img;
  const lab = opts.lab ?? imageToLab(img);
  const smooth = gaussianBlur(lab, w, h, 3, o.FINE_SIGMA);
  const fine = gradient(smooth, w, h);
  const coarse = gradient(gaussianBlur(lab, w, h, 3, o.COARSE_SIGMA), w, h);
  const band = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (fine.g[i] > o.MIN_GRADIENT && fine.g[i] > o.MIN_SHARPNESS * coarse.g[i]) band[i] = 1;
  }
  const thin = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (!band[i]) continue;
    const dx = fine.gx[i], dy = fine.gy[i];
    const sample = (sx, sy) => {
      const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
      const at = (xx, yy) => fine.g[Math.min(h - 1, Math.max(0, yy)) * w + Math.min(w - 1, Math.max(0, xx))];
      return at(x0, y0) * (1 - fx) * (1 - fy) + at(x0 + 1, y0) * fx * (1 - fy) + at(x0, y0 + 1) * (1 - fx) * fy + at(x0 + 1, y0 + 1) * fx * fy;
    };
    const v = fine.g[i];
    if (v >= sample(x + dx, y + dy) && v > sample(x - dx, y - dy)) thin[i] = 1;
  }
  return { band, thin, g: fine.g, lab, smooth };
}
