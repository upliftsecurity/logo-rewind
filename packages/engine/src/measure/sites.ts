// Edge sites: the boundary between two 4-neighbouring pixels with different
// ids (labels or elements), placed midway between their centres. Positions
// are kept doubled (frame point (x, y) is stored as (2x, 2y)), so they are
// whole numbers: pixel centres are at odd coordinates and sites at one odd
// and one even coordinate.

export interface Sites {
  /** Number of sites. */
  count: number;
  /** Doubled frame coordinates of each site. */
  gx: Int32Array;
  gy: Int32Array;
  /** The two pixels the site separates (left/top first). */
  p: Int32Array;
  q: Int32Array;
  /**
   * Edge length each site stands for, in frame px: 1 / (|nx| + |ny|) for the
   * boundary's local normal n, so a diagonal staircase counts its Euclidean
   * length rather than its number of steps.
   */
  weight: Float64Array;
}

const NORMAL_RADIUS = 3;
const NORMAL_SIGMA = 1.5;

/** Every site of an id raster. */
export function findSites(ids: ArrayLike<number>, w: number, h: number): Sites {
  const gx: number[] = [];
  const gy: number[] = [];
  const p: number[] = [];
  const q: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x + 1 < w && ids[i] !== ids[i + 1]) {
        gx.push(2 * x + 2);
        gy.push(2 * y + 1);
        p.push(i);
        q.push(i + 1);
      }
      if (y + 1 < h && ids[i] !== ids[i + w]) {
        gx.push(2 * x + 1);
        gy.push(2 * y + 2);
        p.push(i);
        q.push(i + w);
      }
    }
  }
  const n = gx.length;
  const sites: Sites = {
    count: n,
    gx: Int32Array.from(gx),
    gy: Int32Array.from(gy),
    p: Int32Array.from(p),
    q: Int32Array.from(q),
    weight: new Float64Array(n),
  };
  // Local normal: the Gaussian-weighted first moment of the two sides' pixels
  // around the site (+1 for the p side's id, -1 for the q side's).
  const R = NORMAL_RADIUS;
  for (let k = 0; k < n; k++) {
    const a = ids[sites.p[k]!];
    const b = ids[sites.q[k]!];
    const cx = sites.gx[k]! / 2;
    const cy = sites.gy[k]! / 2;
    let mx = 0;
    let my = 0;
    const x0 = Math.floor(cx - R);
    const y0 = Math.floor(cy - R);
    for (let y = Math.max(0, y0); y <= Math.min(h - 1, y0 + 2 * R); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(w - 1, x0 + 2 * R); x++) {
        const v = ids[y * w + x];
        const s = v === a ? 1 : v === b ? -1 : 0;
        if (!s) continue;
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const wgt = s * Math.exp(-(dx * dx + dy * dy) / (2 * NORMAL_SIGMA * NORMAL_SIGMA));
        mx += wgt * dx;
        my += wgt * dy;
      }
    }
    const len = Math.hypot(mx, my);
    sites.weight[k] = len > 1e-9 ? len / (Math.abs(mx) + Math.abs(my)) : 1;
  }
  return sites;
}

/** Keeps the sites for which `keep(k)` is true. */
export function filterSites(s: Sites, keep: (k: number) => boolean): Sites {
  const idx: number[] = [];
  for (let k = 0; k < s.count; k++) if (keep(k)) idx.push(k);
  const pick = <T extends Int32Array | Float64Array>(arr: T, make: (n: number) => T): T => {
    const out = make(idx.length);
    idx.forEach((k, j) => {
      out[j] = arr[k]!;
    });
    return out;
  };
  return {
    count: idx.length,
    gx: pick(s.gx, (n) => new Int32Array(n)),
    gy: pick(s.gy, (n) => new Int32Array(n)),
    p: pick(s.p, (n) => new Int32Array(n)),
    q: pick(s.q, (n) => new Int32Array(n)),
    weight: pick(s.weight, (n) => new Float64Array(n)),
  };
}

export function totalWeight(s: Sites): number {
  let t = 0;
  for (let k = 0; k < s.count; k++) t += s.weight[k]!;
  return t;
}

/**
 * The longest connected stretch, by edge length, of the points `far` marks.
 * Points connect when they are within `reach` px of each other, which joins
 * neighbours along a line of sites or of centre-line pixels (at most √2 px
 * apart).
 */
export function longestStretch(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  lengths: ArrayLike<number>,
  far: (k: number) => boolean,
  reach = 1.5,
): number {
  const idx: number[] = [];
  for (let k = 0; k < xs.length; k++) if (far(k)) idx.push(k);
  if (!idx.length) return 0;
  // Bucket the far points by cells of `reach` px.
  const cells = new Map<string, number[]>();
  const key = (cx: number, cy: number) => `${cx},${cy}`;
  for (const k of idx) {
    const c = key(Math.floor(xs[k]! / reach), Math.floor(ys[k]! / reach));
    const list = cells.get(c);
    if (list) list.push(k);
    else cells.set(c, [k]);
  }
  const seen = new Set<number>();
  let longest = 0;
  for (const k0 of idx) {
    if (seen.has(k0)) continue;
    seen.add(k0);
    const stack = [k0];
    let length = 0;
    while (stack.length) {
      const k = stack.pop()!;
      length += lengths[k]!;
      const cx = Math.floor(xs[k]! / reach);
      const cy = Math.floor(ys[k]! / reach);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          for (const j of cells.get(key(cx + dx, cy + dy)) ?? []) {
            if (seen.has(j) || Math.hypot(xs[j]! - xs[k]!, ys[j]! - ys[k]!) > reach) continue;
            seen.add(j);
            stack.push(j);
          }
        }
      }
    }
    if (length > longest) longest = length;
  }
  return longest;
}

/**
 * For each query point, the exact distance to the nearest seed point
 * (Infinity when there are no seeds). Seeds are bucketed on a grid of 4 px
 * cells, searched outward ring by ring.
 */
export function nearestDistances(qx: ArrayLike<number>, qy: ArrayLike<number>, sx: ArrayLike<number>, sy: ArrayLike<number>): Float64Array {
  const nq = qx.length;
  const ns = sx.length;
  const out = new Float64Array(nq).fill(Infinity);
  if (!ns) return out;
  const C = 4;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < ns; i++) {
    minX = Math.min(minX, sx[i]!);
    minY = Math.min(minY, sy[i]!);
    maxX = Math.max(maxX, sx[i]!);
    maxY = Math.max(maxY, sy[i]!);
  }
  const cw = Math.floor((maxX - minX) / C) + 1;
  const ch = Math.floor((maxY - minY) / C) + 1;
  const cellOf = (x: number, y: number) => Math.floor((y - minY) / C) * cw + Math.floor((x - minX) / C);
  const start = new Int32Array(cw * ch + 1);
  for (let i = 0; i < ns; i++) start[cellOf(sx[i]!, sy[i]!) + 1]!++;
  for (let c = 0; c < cw * ch; c++) start[c + 1]! += start[c]!;
  const fill = start.slice(0, cw * ch);
  const order = new Int32Array(ns);
  for (let i = 0; i < ns; i++) order[fill[cellOf(sx[i]!, sy[i]!)]!++] = i;
  for (let k = 0; k < nq; k++) {
    const x = qx[k]!;
    const y = qy[k]!;
    const cx = Math.floor((x - minX) / C);
    const cy = Math.floor((y - minY) / C);
    const maxRing = Math.max(Math.abs(cx), Math.abs(cx - (cw - 1)), Math.abs(cy), Math.abs(cy - (ch - 1)));
    let best = Infinity;
    for (let r = 0; r <= maxRing; r++) {
      for (let gy = cy - r; gy <= cy + r; gy++) {
        if (gy < 0 || gy >= ch) continue;
        const edgeRow = gy === cy - r || gy === cy + r;
        for (let gx = cx - r; gx <= cx + r; gx += edgeRow ? 1 : 2 * r || 1) {
          if (gx < 0 || gx >= cw) continue;
          const c = gy * cw + gx;
          for (let j = start[c]!; j < start[c + 1]!; j++) {
            const i = order[j]!;
            const d = (sx[i]! - x) ** 2 + (sy[i]! - y) ** 2;
            if (d < best) best = d;
          }
        }
      }
      if (best <= (r * C) ** 2) break;
    }
    out[k] = Math.sqrt(best);
  }
  return out;
}

/** Frame coordinates of the sites, as two arrays. */
export function sitePositions(s: Sites): { x: Float64Array; y: Float64Array } {
  const x = new Float64Array(s.count);
  const y = new Float64Array(s.count);
  for (let k = 0; k < s.count; k++) {
    x[k] = s.gx[k]! / 2;
    y[k] = s.gy[k]! / 2;
  }
  return { x, y };
}
