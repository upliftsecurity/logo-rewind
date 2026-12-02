// Raster utilities over plain typed arrays: connected components, distance
// transforms, blurs and simple morphology.

/** Label connected components of `mask` (truthy = in). Returns { labels, sizes, boxes }. Label 0 = outside. */
export function components(mask, w, h, { conn8 = true, sameValue = false } = {}) {
  const labels = new Int32Array(w * h);
  const sizes = [0], boxes = [null];
  const stack = new Int32Array(w * h);
  let next = 1;
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || labels[start]) continue;
    const v = mask[start];
    let sp = 0, size = 0;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    stack[sp++] = start; labels[start] = next;
    while (sp) {
      const i = stack[--sp];
      size++;
      const x = i % w, y = (i - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          if (!conn8 && dx && dy) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const j = ny * w + nx;
          if (!mask[j] || labels[j]) continue;
          if (sameValue && mask[j] !== v) continue;
          labels[j] = next; stack[sp++] = j;
        }
      }
    }
    sizes.push(size); boxes.push([x0, y0, x1, y1]);
    next++;
  }
  return { labels, sizes, boxes, count: next - 1 };
}

/**
 * Exact Euclidean distance transform (Felzenszwalb & Huttenlocher).
 * Returns, for every pixel, the distance to the nearest pixel where `seed` is truthy.
 */
export function distanceTransform(seed, w, h) {
  const INF = 1e20;
  const d = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = seed[i] ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n), out = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const pass = (len) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      out[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = d[y * w + x];
    pass(h);
    for (let y = 0; y < h; y++) d[y * w + x] = out[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = d[y * w + x];
    pass(w);
    for (let x = 0; x < w; x++) d[y * w + x] = Math.sqrt(out[x]);
  }
  return d;
}

/** Gaussian blur of an interleaved float buffer with `ch` channels. */
export function gaussianBlur(src, w, h, ch, sigma) {
  if (sigma <= 0) return Float32Array.from(src);
  const r = Math.ceil(sigma * 3);
  const k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(w * h * ch), out = new Float32Array(w * h * ch);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < ch; c++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) {
      const xx = Math.min(w - 1, Math.max(0, x + i));
      acc += src[(y * w + xx) * ch + c] * k[i + r];
    }
    tmp[(y * w + x) * ch + c] = acc;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < ch; c++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) {
      const yy = Math.min(h - 1, Math.max(0, y + i));
      acc += tmp[(yy * w + x) * ch + c] * k[i + r];
    }
    out[(y * w + x) * ch + c] = acc;
  }
  return out;
}

/** 3x3 majority (mode) filter over integer labels; ties keep the centre label. */
export function modeFilter(labels, w, h) {
  const out = Int32Array.from(labels);
  const counts = new Map();
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    counts.clear();
    let best = labels[y * w + x], bestN = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const l = labels[(y + dy) * w + x + dx];
      const n = (counts.get(l) || 0) + 1;
      counts.set(l, n);
    }
    bestN = counts.get(best);
    for (const [l, n] of counts) if (n > bestN) { best = l; bestN = n; }
    out[y * w + x] = best;
  }
  return out;
}

/** Binary erosion by a disc of radius r (via the distance transform). */
export function erode(mask, w, h, r) {
  const outside = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) outside[i] = mask[i] ? 0 : 1;
  const d = distanceTransform(outside, w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = mask[i] && d[i] > r ? 1 : 0;
  return out;
}

/** Binary dilation by a disc of radius r. */
export function dilate(mask, w, h, r) {
  const d = distanceTransform(mask, w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = d[i] <= r ? 1 : 0;
  return out;
}

/** Pixels of `mask` that touch a pixel outside it (4-neighbourhood). */
export function boundary(mask, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!mask[i]) continue;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 ||
      !mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w]) out[i] = 1;
  }
  return out;
}
