// Split an image into shapes along its hard edges. Fades stay inside one
// shape; the paint is fitted separately (lib/paint.mjs).
import { components } from './raster.mjs';
import { hardEdges } from './edges.mjs';
import { rgbToLab, deltaE76 } from './color.mjs';
import { parseHex } from './image.mjs';

export const SEGMENT = {
  MIN_REGION: 0.0002, // regions smaller than this share of the image dissolve into their neighbours
  BG_NEAR: 6, // CIE76 from the background colour: surely background
  BG_FAR: 12, // CIE76 from the background colour: surely part of the logo
};

/**
 * Returns { labels, regions, edges } where labels[i] is 0 for background and
 * 1..n for shapes, and regions[k-1] describes shape k.
 *
 * 1. Pixels close to the background colour seed the background.
 * 2. Pixels far from it, and not on a hard edge, form shape seeds: connected
 *    areas of them, so a hard edge separates two shapes.
 * 3. Everything in between (hard edges, anti-aliasing, the faint end of a
 *    fade) joins the neighbouring seed whose mean colour is closest.
 */
export function segment(img, bgHex, opts = {}) {
  const o = { ...SEGMENT, ...opts };
  const { width: w, height: h } = img;
  const edges = opts.edges ?? hardEdges(img);
  const lab = edges.lab;
  const smooth = edges.smooth ?? lab;
  const bgLab = rgbToLab(...parseHex(bgHex));
  const labels = new Int32Array(w * h).fill(-1);
  const fgSeed = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const d = deltaE76(smooth[i * 3], smooth[i * 3 + 1], smooth[i * 3 + 2], ...bgLab);
    if (d < o.BG_NEAR) labels[i] = 0;
    else if (d > o.BG_FAR && !edges.band[i]) fgSeed[i] = 1;
  }
  const cc = components(fgSeed, w, h, { conn8: false });
  const minArea = o.MIN_REGION * w * h;
  const keep = new Int32Array(cc.count + 1);
  let n = 0;
  for (let l = 1; l <= cc.count; l++) if (cc.sizes[l] >= minArea) keep[l] = ++n;
  for (let i = 0; i < w * h; i++) if (cc.labels[i] && keep[cc.labels[i]]) labels[i] = keep[cc.labels[i]];
  // Mean colour of each seed (Lab); the background's is its colour.
  const sum = new Float64Array((n + 1) * 4);
  for (let i = 0; i < w * h; i++) {
    const l = labels[i];
    if (l <= 0) continue;
    sum[l * 4] += lab[i * 3]; sum[l * 4 + 1] += lab[i * 3 + 1]; sum[l * 4 + 2] += lab[i * 3 + 2]; sum[l * 4 + 3]++;
  }
  const means = [bgLab];
  for (let l = 1; l <= n; l++) means.push([sum[l * 4] / sum[l * 4 + 3], sum[l * 4 + 1] / sum[l * 4 + 3], sum[l * 4 + 2] / sum[l * 4 + 3]]);
  growInto(labels, w, h, (i, l) => deltaE76(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2], ...means[l]));
  // Renumber shapes 1..m by descending area.
  const area = new Float64Array(n + 1);
  for (let i = 0; i < w * h; i++) area[labels[i]]++;
  const shapes = [];
  for (let l = 1; l <= n; l++) if (area[l] > 0) shapes.push(l);
  shapes.sort((a, b) => area[b] - area[a] || a - b);
  const remap = new Int32Array(n + 1);
  shapes.forEach((l, k) => { remap[l] = k + 1; });
  const out = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = remap[labels[i]];
  const regions = shapes.map((l, k) => regionInfo(out, w, h, k + 1));
  return { labels: out, regions, edges };
}

/** Grow labelled pixels (>= 0) into unlabelled ones (-1), choosing by cost(i, label). */
export function growInto(labels, w, h, cost) {
  for (let round = 0; round < 10000; round++) {
    const assign = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (labels[i] >= 0) continue;
      let best = -1, bestC = Infinity;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const l = labels[ny * w + nx];
        if (l < 0) continue;
        const c = cost(i, l);
        if (c < bestC) { bestC = c; best = l; }
      }
      if (best >= 0) assign.push(i, best);
    }
    if (!assign.length) break;
    for (let k = 0; k < assign.length; k += 2) labels[assign[k]] = assign[k + 1];
  }
}

export function regionInfo(labels, w, h, l) {
  let area = 0, x0 = w, y0 = h, x1 = -1, y1 = -1, sx = 0, sy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (labels[y * w + x] !== l) continue;
    area++; sx += x; sy += y;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return { id: l, area, bbox: [x0, y0, x1, y1], centroid: [sx / area, sy / area] };
}
