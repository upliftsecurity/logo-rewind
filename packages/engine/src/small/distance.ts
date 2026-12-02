// Exact Euclidean distance transforms and connected components for the
// small-size analysis. Distances follow Meijster, Roerdink and Hesselink, "A
// general algorithm for computing distance transforms in linear time" (2000):
// a scan down each column, then the lower envelope of parabolas along each
// row. Pixels beyond the image are never seeds.

/** The squared distance given to pixels with no seed at all. */
export const FAR = 1e15;

/**
 * For every pixel, the squared distance (centre to centre) to the nearest
 * pixel where `seed` is set; FAR when there is none. With `nearest`, also
 * the index of that pixel (-1 when none).
 */
export function squaredDistance(seed: Uint8Array, w: number, h: number, nearest?: Int32Array): Float64Array {
  // Phase 1: distance to the nearest seed in the same column (FAR-ish when none).
  const big = w + h;
  const g = new Int32Array(w * h);
  const row = nearest ? new Int32Array(w * h) : null;
  for (let x = 0; x < w; x++) {
    let last = -big;
    for (let y = 0; y < h; y++) {
      const i = y * w + x;
      if (seed[i]) last = y;
      g[i] = y - last;
      if (row) row[i] = last;
    }
    last = h + big;
    for (let y = h - 1; y >= 0; y--) {
      const i = y * w + x;
      if (seed[i]) last = y;
      if (last - y < g[i]!) {
        g[i] = last - y;
        if (row) row[i] = last;
      }
    }
  }
  // Phase 2: along each row, the lower envelope of parabolas (x - u)² + g(u)².
  const out = new Float64Array(w * h);
  const s = new Int32Array(w);
  const t = new Int32Array(w);
  const gg = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    for (let u = 0; u < w; u++) {
      const v = g[base + u]!;
      gg[u] = v >= big ? FAR : v * v;
    }
    let q = 0;
    s[0] = 0;
    t[0] = 0;
    for (let u = 1; u < w; u++) {
      const gu = gg[u]!;
      while (q >= 0) {
        const tq = t[q]!;
        const sq = s[q]!;
        const a = tq - sq;
        const b = tq - u;
        if (a * a + gg[sq]! <= b * b + gu) break;
        q--;
      }
      if (q < 0) {
        q = 0;
        s[0] = u;
      } else {
        const sq = s[q]!;
        const sep = 1 + Math.floor((u * u - sq * sq + gu - gg[sq]!) / (2 * (u - sq)));
        if (sep < w) {
          q++;
          s[q] = u;
          t[q] = sep;
        }
      }
    }
    for (let u = w - 1; u >= 0; u--) {
      const i = s[q]!;
      const gi = gg[i]!;
      const d = gi >= FAR ? FAR : (u - i) * (u - i) + gi;
      out[base + u] = d;
      if (nearest) nearest[base + u] = d >= FAR ? -1 : row![base + i]! * w + i;
      if (u === t[q]) q--;
    }
  }
  return out;
}

/** Distance (px) from each pixel of `mask` to the nearest pixel outside it; 0 outside. Beyond the image counts as inside. */
export function insideDistances(mask: Uint8Array, w: number, h: number): Float64Array {
  const outside = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) outside[i] = mask[i] ? 0 : 1;
  const d = squaredDistance(outside, w, h);
  for (let i = 0; i < w * h; i++) d[i] = mask[i] ? Math.sqrt(d[i]!) : 0;
  return d;
}

/** 8-connected components of a mask: a label per pixel (0 off the mask), each label's size, and whether it meets the image's edge. */
export function components(mask: Uint8Array, w: number, h: number): { labels: Int32Array; sizes: Int32Array; border: Uint8Array } {
  // Two passes with union-find over provisional labels.
  const labels = new Int32Array(w * h);
  let parent = new Int32Array(1024);
  let next = 1;
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]!]!;
      a = parent[a]!;
    }
    return a;
  };
  const union = (a: number, b: number): number => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return ra;
    const lo = ra < rb ? ra : rb;
    parent[ra] = lo;
    parent[rb] = lo;
    return lo;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      let l = 0;
      // Already-labelled neighbours: left, and the three above.
      if (x > 0 && labels[i - 1]) l = labels[i - 1]!;
      if (y > 0) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const n = labels[i - w + dx]!;
          if (n) l = l ? union(l, n) : n;
        }
      }
      if (!l) {
        if (next >= parent.length) {
          const grown = new Int32Array(parent.length * 2);
          grown.set(parent);
          parent = grown;
        }
        parent[next] = next;
        l = next++;
      }
      labels[i] = l;
    }
  }
  // Resolve to compact labels.
  const compact = new Int32Array(next);
  let count = 0;
  for (let l = 1; l < next; l++) {
    const r = find(l);
    if (r === l) compact[l] = ++count;
  }
  const sizes = new Int32Array(count + 1);
  const border = new Uint8Array(count + 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!labels[i]) continue;
      const c = compact[find(labels[i]!)]!;
      labels[i] = c;
      sizes[c]!++;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border[c] = 1;
    }
  }
  return { labels, sizes, border };
}
