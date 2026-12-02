// Fit each shape's paint: a flat colour, or a linear or radial gradient with
// 2 or 3 stops, the gradients SVG can draw. Fits are least squares in
// gamma-encoded sRGB, the space SVG gradients interpolate in, and are judged
// by CIEDE2000 against the original.
import { rgbToLab, deltaE2000 } from './color.mjs';
import { erode } from './raster.mjs';

export const PAINT = {
  INTERIOR_ERODE: 2, // px left out along each shape's edge (as the umbrella's colour target does)
  STRIDE: 2, // fit on every 2nd pixel in each direction
  ANGLE_STEP: 3, // degrees, linear gradient direction search
  RADIAL_GRID: 11, // centre candidates per axis, coarse then fine
  // A richer model must beat a simpler one by at least this much mean dE to be chosen.
  MIN_GAIN: 1.0,
  MIN_GAIN_RELATIVE: 0.15,
};

const COMPLEXITY = { flat: 0, linear2: 1, radial2: 1, linear3: 2, radial3: 2 };

/** Least squares for c ~ basis(t), per channel. basis returns an array of k values. */
function lsq(ts, cs, basis, k) {
  const A = new Float64Array(k * k), B = new Float64Array(k * 3);
  const n = ts.length;
  for (let i = 0; i < n; i++) {
    const f = basis(ts[i]);
    for (let a = 0; a < k; a++) {
      for (let b = 0; b < k; b++) A[a * k + b] += f[a] * f[b];
      for (let c = 0; c < 3; c++) B[a * 3 + c] += f[a] * cs[i * 3 + c];
    }
  }
  const coef = [];
  for (let c = 0; c < 3; c++) coef.push(solve(A, B.filter((_, j) => j % 3 === c), k));
  let sse = 0;
  for (let i = 0; i < n; i++) {
    const f = basis(ts[i]);
    for (let c = 0; c < 3; c++) {
      let v = 0;
      for (let a = 0; a < k; a++) v += coef[c][a] * f[a];
      sse += (v - cs[i * 3 + c]) ** 2;
    }
  }
  return { coef, sse };
}

function solve(Ain, bin, k) {
  const A = Float64Array.from(Ain), b = Float64Array.from(bin);
  for (let i = 0; i < k; i++) A[i * k + i] += 1e-9;
  for (let col = 0; col < k; col++) {
    let piv = col;
    for (let r = col + 1; r < k; r++) if (Math.abs(A[r * k + col]) > Math.abs(A[piv * k + col])) piv = r;
    if (piv !== col) {
      for (let c = 0; c < k; c++) [A[col * k + c], A[piv * k + c]] = [A[piv * k + c], A[col * k + c]];
      [b[col], b[piv]] = [b[piv], b[col]];
    }
    const d = A[col * k + col] || 1e-12;
    for (let r = col + 1; r < k; r++) {
      const m = A[r * k + col] / d;
      for (let c = col; c < k; c++) A[r * k + c] -= m * A[col * k + c];
      b[r] -= m * b[col];
    }
  }
  const x = new Float64Array(k);
  for (let r = k - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < k; c++) s -= A[r * k + c] * x[c];
    x[r] = s / (A[r * k + r] || 1e-12);
  }
  return Array.from(x);
}

const lin2 = (t) => [1, t];
const hinge = (tm) => (t) => [1, t, Math.max(0, t - tm)];

function quantile(arr, q) {
  const s = Float64Array.from(arr).sort();
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

/** Stops (offset 0..1 along [t0, t1]) from a piecewise-linear fit. */
function stopsFrom(coef, t0, t1, tm) {
  const at = (t) => coef.map((c) => Math.max(0, Math.min(255, c[0] + c[1] * t + (c.length > 2 ? c[2] * Math.max(0, t - tm) : 0))));
  const span = t1 - t0 || 1;
  const stops = [{ offset: 0, rgb: at(t0) }];
  if (tm !== undefined) stops.push({ offset: (tm - t0) / span, rgb: at(tm) });
  stops.push({ offset: 1, rgb: at(t1) });
  return stops.map((s) => ({ offset: Number(s.offset.toFixed(4)), rgb: s.rgb.map((v) => Math.round(v)) }));
}

/** Evaluate a paint at a point: returns [r,g,b] 0..255. */
export function paintAt(paint, x, y) {
  if (paint.type === 'flat') return paint.rgb;
  let t;
  if (paint.type.startsWith('linear')) {
    const { x1, y1, x2, y2 } = paint;
    const dx = x2 - x1, dy = y2 - y1;
    t = ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1);
  } else {
    t = Math.hypot(x - paint.cx, y - paint.cy) / (paint.r || 1);
  }
  const s = paint.stops;
  if (t <= s[0].offset) return s[0].rgb;
  for (let k = 1; k < s.length; k++) {
    if (t <= s[k].offset) {
      const u = (t - s[k - 1].offset) / (s[k].offset - s[k - 1].offset || 1);
      return [0, 1, 2].map((c) => s[k - 1].rgb[c] + u * (s[k].rgb[c] - s[k - 1].rgb[c]));
    }
  }
  return s[s.length - 1].rgb;
}

function score(paint, px, labs) {
  const n = px.length / 2;
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const c = paintAt(paint, px[i * 2], px[i * 2 + 1]).map((v) => Math.round(v));
    d[i] = deltaE2000(...rgbToLab(...c), labs[i * 3], labs[i * 3 + 1], labs[i * 3 + 2]);
  }
  let sum = 0;
  for (const v of d) sum += v;
  return { meanDeltaE: sum / n, p95DeltaE: quantile(d, 0.95) };
}

/** Pixels of shape `l` used for fitting: its interior, sampled. */
export function interiorPixels(img, labels, l, { erodePx = PAINT.INTERIOR_ERODE, stride = PAINT.STRIDE } = {}) {
  const { width: w, height: h, data } = img;
  const mask = new Uint8Array(w * h);
  let n = 0;
  for (let i = 0; i < w * h; i++) if (labels[i] === l) { mask[i] = 1; n++; }
  let inner = erodePx > 0 ? erode(mask, w, h, erodePx) : mask;
  let m = 0;
  for (let i = 0; i < w * h; i++) m += inner[i];
  if (m < 50) inner = mask;
  const px = [], cs = [], labs = [];
  for (let y = 0; y < h; y += stride) for (let x = 0; x < w; x += stride) {
    const i = y * w + x;
    if (!inner[i]) continue;
    px.push(x, y);
    cs.push(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    labs.push(...rgbToLab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]));
  }
  return { px: Float64Array.from(px), cs: Float64Array.from(cs), labs: Float64Array.from(labs) };
}

export function fitPaint(img, labels, l, bbox) {
  const { px, cs, labs } = interiorPixels(img, labels, l);
  const n = px.length / 2;
  const candidates = [];
  // Flat
  const mean = [0, 1, 2].map((c) => { let s = 0; for (let i = 0; i < n; i++) s += cs[i * 3 + c]; return Math.round(s / n); });
  candidates.push({ type: 'flat', rgb: mean });
  // Linear: search the direction.
  let best = null;
  const ts = new Float64Array(n);
  for (let deg = 0; deg < 180; deg += PAINT.ANGLE_STEP) {
    const th = deg * Math.PI / 180, ct = Math.cos(th), st = Math.sin(th);
    for (let i = 0; i < n; i++) ts[i] = px[i * 2] * ct + px[i * 2 + 1] * st;
    const r = lsq(ts, cs, lin2, 2);
    if (!best || r.sse < best.sse) best = { deg, ...r };
  }
  for (let deg = best.deg - PAINT.ANGLE_STEP; deg <= best.deg + PAINT.ANGLE_STEP; deg += 0.5) {
    const th = deg * Math.PI / 180, ct = Math.cos(th), st = Math.sin(th);
    for (let i = 0; i < n; i++) ts[i] = px[i * 2] * ct + px[i * 2 + 1] * st;
    const r = lsq(ts, cs, lin2, 2);
    if (r.sse < best.sse) best = { deg, ...r };
  }
  {
    const th = best.deg * Math.PI / 180, ct = Math.cos(th), st = Math.sin(th);
    for (let i = 0; i < n; i++) ts[i] = px[i * 2] * ct + px[i * 2 + 1] * st;
    const t0 = quantile(ts, 0), t1 = quantile(ts, 1);
    const cx = (bbox[0] + bbox[2]) / 2, cy = (bbox[1] + bbox[3]) / 2;
    const proj = cx * ct + cy * st;
    const ends = (a, b) => ({ x1: cx + (a - proj) * ct, y1: cy + (a - proj) * st, x2: cx + (b - proj) * ct, y2: cy + (b - proj) * st });
    candidates.push({ type: 'linear2', ...round(ends(t0, t1)), stops: stopsFrom(best.coef, t0, t1) });
    let b3 = null;
    for (let q = 0.15; q <= 0.86; q += 0.05) {
      const tm = quantile(ts, q);
      const r = lsq(ts, cs, hinge(tm), 3);
      if (!b3 || r.sse < b3.sse) b3 = { tm, ...r };
    }
    candidates.push({ type: 'linear3', ...round(ends(t0, t1)), stops: stopsFrom(b3.coef, t0, t1, b3.tm) });
  }
  // Radial: search the centre on a coarse grid, then a fine one.
  const [bx0, by0, bx1, by1] = bbox;
  const bw = bx1 - bx0, bh = by1 - by0;
  let rb = null;
  const tryCentre = (cx, cy) => {
    for (let i = 0; i < n; i++) ts[i] = Math.hypot(px[i * 2] - cx, px[i * 2 + 1] - cy);
    const r = lsq(ts, cs, lin2, 2);
    if (!rb || r.sse < rb.sse) rb = { cx, cy, ...r };
  };
  const G = PAINT.RADIAL_GRID;
  for (let a = 0; a < G; a++) for (let b = 0; b < G; b++) tryCentre(bx0 - bw / 2 + (2 * bw * a) / (G - 1), by0 - bh / 2 + (2 * bh * b) / (G - 1));
  const sx = (2 * bw) / (G - 1), sy = (2 * bh) / (G - 1);
  const c0 = { ...rb };
  for (let a = 0; a < G; a++) for (let b = 0; b < G; b++) tryCentre(c0.cx - sx + (2 * sx * a) / (G - 1), c0.cy - sy + (2 * sy * b) / (G - 1));
  {
    for (let i = 0; i < n; i++) ts[i] = Math.hypot(px[i * 2] - rb.cx, px[i * 2 + 1] - rb.cy);
    const d0 = quantile(ts, 0), d1 = quantile(ts, 1);
    const radial = (coef, tm) => {
      // Offsets along [0, r] with r = d1; the first stop sits at d0 / r.
      const stops = stopsFrom(coef, d0, d1, tm).map((s) => ({ ...s, offset: Number(((d0 + s.offset * (d1 - d0)) / d1).toFixed(4)) }));
      return { cx: +rb.cx.toFixed(2), cy: +rb.cy.toFixed(2), r: +d1.toFixed(2), stops };
    };
    candidates.push({ type: 'radial2', ...radial(rb.coef) });
    let b3 = null;
    for (let q = 0.15; q <= 0.86; q += 0.05) {
      const tm = quantile(ts, q);
      const r = lsq(ts, cs, hinge(tm), 3);
      if (!b3 || r.sse < b3.sse) b3 = { tm, ...r };
    }
    candidates.push({ type: 'radial3', ...radial(b3.coef, b3.tm) });
  }
  for (const c of candidates) Object.assign(c, score(c, px, labs));
  // Pick: the simplest model unless a richer one is clearly better.
  let chosen = null;
  for (const level of [0, 1, 2]) {
    const best = candidates.filter((c) => COMPLEXITY[c.type] === level).sort((a, b) => a.meanDeltaE - b.meanDeltaE)[0];
    if (!chosen) { chosen = best; continue; }
    const gain = chosen.meanDeltaE - best.meanDeltaE;
    if (gain >= PAINT.MIN_GAIN && gain >= PAINT.MIN_GAIN_RELATIVE * chosen.meanDeltaE) chosen = best;
  }
  const fmt = (c) => ({ ...c, meanDeltaE: +c.meanDeltaE.toFixed(2), p95DeltaE: +c.p95DeltaE.toFixed(2) });
  return { chosen: fmt(chosen), candidates: candidates.map((c) => ({ type: c.type, meanDeltaE: +c.meanDeltaE.toFixed(2), p95DeltaE: +c.p95DeltaE.toFixed(2) })) };
}

function round(o) {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +v.toFixed(2)]));
}

/** SVG gradient element (or null for flat) for a paint, with the given id. */
export function gradientDef(paint, id) {
  const hexOf = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const stops = (paint.stops || []).map((s) => `<stop offset="${s.offset}" stop-color="${hexOf(s.rgb)}"/>`).join('');
  if (paint.type.startsWith('linear')) return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${paint.x1}" y1="${paint.y1}" x2="${paint.x2}" y2="${paint.y2}">${stops}</linearGradient>`;
  if (paint.type.startsWith('radial')) return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${paint.cx}" cy="${paint.cy}" r="${paint.r}">${stops}</radialGradient>`;
  return null;
}

export function paintFill(paint, id) {
  if (paint.type === 'flat') return '#' + paint.rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  return `url(#${id})`;
}
