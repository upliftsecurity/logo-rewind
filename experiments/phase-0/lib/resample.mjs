// Separable image resampling with a Mitchell-Netravali filter (B = C = 1/3).
// Mitchell has very little ringing, so hard logo edges don't grow halos that
// quantization would then pick up as extra colour bands.
import { createImage } from './image.mjs';

function mitchell(x) {
  const B = 1 / 3, C = 1 / 3;
  x = Math.abs(x);
  if (x < 1) return ((12 - 9 * B - 6 * C) * x ** 3 + (-18 + 12 * B + 6 * C) * x ** 2 + (6 - 2 * B)) / 6;
  if (x < 2) return ((-B - 6 * C) * x ** 3 + (6 * B + 30 * C) * x ** 2 + (-12 * B - 48 * C) * x + (8 * B + 24 * C)) / 6;
  return 0;
}

/**
 * Weights for mapping `outLen` destination samples onto a source axis.
 * Destination pixel i covers source interval [src0 + i*step, src0 + (i+1)*step).
 */
function axisWeights(srcLen, outLen, src0, step) {
  const scale = Math.max(1, step); // widen the filter when downscaling
  const support = 2 * scale;
  const taps = [];
  for (let i = 0; i < outLen; i++) {
    const center = src0 + (i + 0.5) * step; // in source pixel units
    const lo = Math.floor(center - support), hi = Math.ceil(center + support);
    const idx = [], w = [];
    let sum = 0;
    for (let s = lo; s <= hi; s++) {
      const wt = mitchell((s + 0.5 - center) / scale);
      if (wt === 0) continue;
      idx.push(Math.min(srcLen - 1, Math.max(0, s))); // clamp-to-edge
      w.push(wt);
      sum += wt;
    }
    taps.push({ idx, w: w.map((v) => v / sum) });
  }
  return taps;
}

/**
 * Resample the source rectangle (sx, sy, sw, sh) (may be fractional and may
 * extend past the image, which is clamp-to-edge) into an outW x outH image.
 */
export function resampleRect(img, sx, sy, sw, sh, outW, outH) {
  const xt = axisWeights(img.width, outW, sx, sw / outW);
  const yt = axisWeights(img.height, outH, sy, sh / outH);
  // Horizontal pass into a float buffer of size outW x img.height.
  const tmp = new Float32Array(outW * img.height * 3);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < outW; x++) {
      const { idx, w } = xt[x];
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < idx.length; k++) {
        const si = (y * img.width + idx[k]) * 4;
        r += img.data[si] * w[k]; g += img.data[si + 1] * w[k]; b += img.data[si + 2] * w[k];
      }
      const ti = (y * outW + x) * 3;
      tmp[ti] = r; tmp[ti + 1] = g; tmp[ti + 2] = b;
    }
  }
  const out = createImage(outW, outH, [0, 0, 0, 255]);
  for (let y = 0; y < outH; y++) {
    const { idx, w } = yt[y];
    for (let x = 0; x < outW; x++) {
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < idx.length; k++) {
        const ti = (idx[k] * outW + x) * 3;
        r += tmp[ti] * w[k]; g += tmp[ti + 1] * w[k]; b += tmp[ti + 2] * w[k];
      }
      const oi = (y * outW + x) * 4;
      out.data[oi] = Math.max(0, Math.min(255, Math.round(r)));
      out.data[oi + 1] = Math.max(0, Math.min(255, Math.round(g)));
      out.data[oi + 2] = Math.max(0, Math.min(255, Math.round(b)));
      out.data[oi + 3] = 255;
    }
  }
  return out;
}
