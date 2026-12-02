// Deterministic k-means in CIELAB with k-means++ seeding.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** points: Float32Array of L,a,b triples. Returns Float64Array of k centres. */
export function kmeans(points, k, { iterations = 40, seed = 1 } = {}) {
  const n = points.length / 3;
  const rand = mulberry32(seed);
  const centers = new Float64Array(k * 3);
  const d2 = new Float64Array(n).fill(Infinity);
  // k-means++ seeding
  let first = Math.floor(rand() * n);
  centers.set(points.subarray(first * 3, first * 3 + 3), 0);
  for (let c = 1; c < k; c++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const dl = points[i * 3] - centers[(c - 1) * 3], da = points[i * 3 + 1] - centers[(c - 1) * 3 + 1], db = points[i * 3 + 2] - centers[(c - 1) * 3 + 2];
      const d = dl * dl + da * da + db * db;
      if (d < d2[i]) d2[i] = d;
      sum += d2[i];
    }
    let target = rand() * sum, pick = n - 1;
    for (let i = 0; i < n; i++) { target -= d2[i]; if (target <= 0) { pick = i; break; } }
    centers.set(points.subarray(pick * 3, pick * 3 + 3), c * 3);
  }
  const assign = new Int32Array(n);
  for (let it = 0; it < iterations; it++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      const c = nearest(centers, k, points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
      if (c !== assign[i]) { assign[i] = c; moved++; }
    }
    const acc = new Float64Array(k * 4);
    for (let i = 0; i < n; i++) {
      const c = assign[i];
      acc[c * 4] += points[i * 3]; acc[c * 4 + 1] += points[i * 3 + 1]; acc[c * 4 + 2] += points[i * 3 + 2]; acc[c * 4 + 3]++;
    }
    for (let c = 0; c < k; c++) if (acc[c * 4 + 3]) {
      centers[c * 3] = acc[c * 4] / acc[c * 4 + 3];
      centers[c * 3 + 1] = acc[c * 4 + 1] / acc[c * 4 + 3];
      centers[c * 3 + 2] = acc[c * 4 + 2] / acc[c * 4 + 3];
    }
    if (it > 0 && moved === 0) break;
  }
  return centers;
}

export function nearest(centers, k, L, a, b) {
  let best = 0, bestD = Infinity;
  for (let c = 0; c < k; c++) {
    const dl = L - centers[c * 3], da = a - centers[c * 3 + 1], db = b - centers[c * 3 + 2];
    const d = dl * dl + da * da + db * db;
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}
