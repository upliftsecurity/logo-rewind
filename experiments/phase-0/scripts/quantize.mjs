// Step 2 of the shared starting point: quantize each prepared image to its
// main colours. Writes fixtures/quantized/<id>.png (flat colours) and
// <id>.json (palette, pixel shares, and the error curve used to pick k).
import fs from 'node:fs';
import { INPUTS, QUANT, PREP, p } from '../config.mjs';
import { readPng, writePng, createImage, hex, parseHex } from '../lib/image.mjs';
import { imageToLab, labToRgb, rgbToLab, deltaE2000, deltaE76, srgbToLinear, linearToSrgb8 } from '../lib/color.mjs';
import { gaussianBlur, modeFilter, erode, dilate } from '../lib/raster.mjs';
import { kmeans, nearest } from '../lib/kmeans.mjs';

function sample(lab, w, h, stride) {
  const out = [];
  for (let y = 0; y < h; y += stride) for (let x = 0; x < w; x += stride) {
    const i = (y * w + x) * 3;
    out.push(lab[i], lab[i + 1], lab[i + 2]);
  }
  return Float32Array.from(out);
}

/** Mean CIEDE2000 from each sampled pixel to its nearest centre, over all pixels and over logo pixels only. */
function meanError(points, fg, centers, k) {
  let sum = 0, sumFg = 0, nFg = 0;
  const n = points.length / 3;
  for (let i = 0; i < n; i++) {
    const c = nearest(centers, k, points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
    const d = deltaE2000(points[i * 3], points[i * 3 + 1], points[i * 3 + 2], centers[c * 3], centers[c * 3 + 1], centers[c * 3 + 2]);
    sum += d;
    if (fg[i]) { sumFg += d; nFg++; }
  }
  return { all: sum / n, logo: sumFg / nFg };
}

/**
 * The palette size: the smallest k >= 3 for which one more colour lowers the
 * mean error over the logo's pixels by less than QUANT.ELBOW (relative).
 */
export function pickK(curve) {
  for (let i = 0; i < curve.length - 1; i++) {
    if (curve[i].k < 3) continue;
    if ((curve[i].logoDeltaE - curve[i + 1].logoDeltaE) / curve[i].logoDeltaE < QUANT.ELBOW) return curve[i].k;
  }
  return curve[curve.length - 1].k;
}

/**
 * Reassign thin slivers: pixels of a colour that an opening of
 * QUANT.SLIVER_RADIUS px removes (runs about 3 px wide or less, such as the
 * anti-aliased rim along an edge that happens to match a real colour) take
 * the neighbouring colour closest to their own blurred colour. Returns the
 * number of pixels changed.
 */
function removeSlivers(labels, w, h, k, rgb, blurred) {
  const centers = rgb.map((v) => rgbToLab(...v));
  let changed = 0;
  const thin = new Uint8Array(w * h);
  for (let c = 0; c < k; c++) {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) mask[i] = labels[i] === c ? 1 : 0;
    const opened = dilate(erode(mask, w, h, QUANT.SLIVER_RADIUS), w, h, QUANT.SLIVER_RADIUS);
    for (let i = 0; i < w * h; i++) if (mask[i] && !opened[i]) thin[i] = 1;
  }
  // Grow the surrounding colours into the slivers, nearest first.
  for (let round = 0; round < 8; round++) {
    const next = Int32Array.from(labels);
    let left = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!thin[i]) continue;
      let best = -1, bestD = Infinity;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (thin[j]) continue;
        const l = labels[j];
        const d = deltaE76(blurred[i * 3], blurred[i * 3 + 1], blurred[i * 3 + 2], ...centers[l]);
        if (d < bestD) { bestD = d; best = l; }
      }
      if (best >= 0) { if (next[i] !== best) changed++; next[i] = best; thin[i] = 2; } else left++;
    }
    for (let i = 0; i < w * h; i++) if (thin[i] === 2) thin[i] = 0;
    labels.set(next);
    if (!left) break;
  }
  return changed;
}

function assign(blurred, w, h, rgb) {
  const k = rgb.length;
  const centers = new Float64Array(k * 3);
  rgb.forEach((v, c) => centers.set(rgbToLab(...v), c * 3));
  let labels = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) labels[i] = nearest(centers, k, blurred[i * 3], blurred[i * 3 + 1], blurred[i * 3 + 2]);
  for (let pass = 0; pass < QUANT.MODE_FILTER_PASSES; pass++) labels = modeFilter(labels, w, h);
  return labels;
}

/**
 * Index of a palette colour that is an edge blend, or -1. A blend is within
 * QUANT.BLEND_DELTA_E of a linear-light mix of two other palette colours, and
 * fewer than QUANT.BLEND_CORE of its pixels survive an erosion of
 * QUANT.BLEND_ERODE px (it has no body, only edges).
 */
function findEdgeBlend(labels, w, h, rgb) {
  const k = rgb.length;
  const lin = rgb.map((c) => c.map(srgbToLinear));
  let worst = -1, worstCore = Infinity;
  for (let c = 0; c < k; c++) {
    let isMix = false;
    for (let i = 0; i < k && !isMix; i++) for (let j = i + 1; j < k && !isMix; j++) {
      if (i === c || j === c) continue;
      const d = [0, 1, 2].map((q) => lin[j][q] - lin[i][q]);
      const dd = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
      if (!dd) continue;
      const t = Math.max(0.05, Math.min(0.95, [0, 1, 2].reduce((s, q) => s + (lin[c][q] - lin[i][q]) * d[q], 0) / dd));
      const mix = [0, 1, 2].map((q) => linearToSrgb8(lin[i][q] + t * d[q]));
      if (deltaE2000(...rgbToLab(...rgb[c]), ...rgbToLab(...mix)) < QUANT.BLEND_DELTA_E) isMix = true;
    }
    if (!isMix) continue;
    const mask = new Uint8Array(w * h);
    let n = 0;
    for (let i = 0; i < w * h; i++) if (labels[i] === c) { mask[i] = 1; n++; }
    const core = erode(mask, w, h, QUANT.BLEND_ERODE);
    let m = 0;
    for (let i = 0; i < w * h; i++) m += core[i];
    const frac = n ? m / n : 0;
    if (frac < QUANT.BLEND_CORE && frac < worstCore) { worst = c; worstCore = frac; }
  }
  return worst;
}

export function quantize(img, bgHex, kOverride) {
  const { width: w, height: h } = img;
  const lab = imageToLab(img);
  const pts = sample(lab, w, h, QUANT.SAMPLE_STRIDE);
  const bgLab = rgbToLab(...parseHex(bgHex));
  const fg = new Uint8Array(pts.length / 3);
  for (let i = 0; i < fg.length; i++) fg[i] = deltaE76(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2], ...bgLab) > PREP.FG_DELTA_E ? 1 : 0;
  const curve = [];
  for (let kk = 2; kk <= 12; kk++) {
    const c = kmeans(pts, kk, { iterations: QUANT.ITERATIONS, seed: QUANT.SEED });
    const e = meanError(pts, fg, c, kk);
    curve.push({ k: kk, meanDeltaE: Number(e.all.toFixed(2)), logoDeltaE: Number(e.logo.toFixed(2)) });
  }
  const k = kOverride ?? pickK(curve);
  const centers = kmeans(pts, k, { iterations: QUANT.ITERATIONS, seed: QUANT.SEED });
  // Snap centres to displayable sRGB.
  let rgb = [];
  for (let c = 0; c < k; c++) rgb.push(labToRgb(centers[c * 3], centers[c * 3 + 1], centers[c * 3 + 2]));
  const blurred = gaussianBlur(lab, w, h, 3, QUANT.PRE_BLUR_SIGMA);
  let labels = assign(blurred, w, h, rgb);
  // Drop edge-blend colours: a cluster that is a mix of two others and lives
  // only in thin bands is anti-aliasing along an edge, not a main colour.
  const dropped = [];
  for (;;) {
    const blend = findEdgeBlend(labels, w, h, rgb);
    if (blend < 0) break;
    dropped.push(hex(rgb[blend]));
    rgb = rgb.filter((_, i) => i !== blend);
    labels = assign(blurred, w, h, rgb);
  }
  const kFinal = rgb.length;
  const slivers = removeSlivers(labels, w, h, kFinal, rgb, blurred);
  // Order the palette by pixel share, largest first (the background comes first).
  const counts = new Array(kFinal).fill(0);
  for (let i = 0; i < w * h; i++) counts[labels[i]]++;
  const order = [...counts.keys()].sort((a, b) => counts[b] - counts[a] || a - b);
  const remap = new Int32Array(kFinal);
  order.forEach((old, idx) => { remap[old] = idx; });
  const palette = order.map((old) => rgb[old]);
  const out = createImage(w, h, [0, 0, 0, 255]);
  const finalLabels = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const l = remap[labels[i]];
    finalLabels[i] = l;
    out.data[i * 4] = palette[l][0]; out.data[i * 4 + 1] = palette[l][1]; out.data[i * 4 + 2] = palette[l][2];
  }
  // Error of the quantized image against the prepared original, per pixel.
  let errSum = 0;
  for (let i = 0; i < w * h; i++) {
    const l = finalLabels[i];
    errSum += deltaE2000(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2], ...rgbToLab(...palette[l]));
  }
  return {
    img: out,
    labels: finalLabels,
    meta: {
      k: kFinal,
      elbowK: k,
      droppedEdgeBlends: dropped,
      sliverPixelsReassigned: slivers,
      palette: palette.map((c, i) => ({ index: i, hex: hex(c), share: Number((counts[order[i]] / (w * h)).toFixed(4)) })),
      meanDeltaEToOriginal: Number((errSum / (w * h)).toFixed(2)),
      errorCurve: curve,
      settings: { ...QUANT },
    },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const input of INPUTS) {
    const img = readPng(p('fixtures/prepared', `${input.id}.png`));
    const prep = JSON.parse(fs.readFileSync(p('fixtures/prepared', `${input.id}.json`), 'utf8'));
    const { img: q, meta } = quantize(img, prep.background, input.paletteSize);
    writePng(p('fixtures/quantized', `${input.id}.png`), q, { opaque: true });
    fs.writeFileSync(p('fixtures/quantized', `${input.id}.json`), JSON.stringify({ id: input.id, ...meta }, null, 2) + '\n');
    console.log(input.id, 'k=' + meta.k, 'elbow', meta.elbowK, 'dropped', meta.droppedEdgeBlends.join(','), 'slivers', meta.sliverPixelsReassigned, meta.palette.map((c) => `${c.hex}:${c.share}`).join(' '), 'meanΔE', meta.meanDeltaEToOriginal);
    console.log('  logo curve', meta.errorCurve.map((c) => `${c.k}:${c.logoDeltaE}`).join(' '));
  }
}
