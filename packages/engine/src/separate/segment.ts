// Splitting the separation frame into regions along its hard edges (phase 0's
// split, experiments/phase-0/lib/segment.mjs), plus the leak split.
//
// 1. Pixels close to the background colour seed the background.
// 2. Pixels far from it and off every hard edge seed shapes: one seed per
//    connected area, so a hard edge separates two shapes.
// 3. Seeds that run together through a gap in an edge are split (below).
// 4. Everything else (hard edges, anti-aliasing, the faint end of a fade)
//    joins the neighbouring seed whose mean colour is closest.
// 5. A strip of the background's colour between two shapes holds no seed
//    where it is thin, so step 4 gives it to whichever shape reaches it
//    first, leaving blobs of background along it. Those pixels go back to the
//    background (returnStrips), but for the tip of a wedge of background
//    closing into a corner where the two shapes meet.
//
// The leak split. Where a weak edge meets a much stronger one, or where two
// colours differ mostly in hue, the edge test can drop a few px of the edge,
// and seeds of different colours run together through the gap. JPEG's 4:2:0
// chroma (hue at half resolution) makes such gaps common and up to about
// 4 px wide. So each seed is opened by r = 1, 2 and then 3 px (4-neighbour
// erosion, always from the seed's full extent). If an opening cuts a seed
// into parts, every two parts within R = 2r + 1 px of each other are
// compared a ring back from the cut (R to 2R px from the other part, outside
// the zone 4:2:0's colour blur smears; within R when a part is too thin):
// the colour jump between the two rings, less how much each part's own
// colour changes from its ring out to 2R to 3R. A fade through a narrow waist
// explains its own jump; a leak doesn't. At r = 2 and 3 the jump's hue and
// chroma part must also be over half the limit: 4:2:0 keeps lightness at full
// resolution, so a 2–3 px gap in a pure lightness edge is the image's own. If
// any close pair differs, the seed splits into its groups of matching parts;
// each removed pixel goes to its nearest part, and those within R of another
// group (the cut) grow back by colour. A seed with no differing pair stays whole.
import type { Color } from '../model/types.ts';
import { deltaE2000, deltaE76, rgbToLab } from '../measure/color-math.ts';
import { components } from '../measure/raster-ops.ts';

export const SEGMENT = {
  /** Seeds smaller than this share of the frame are dropped; their pixels join their neighbours. */
  MIN_REGION: 0.0002,
  /** CIE76 from the background colour: surely background. */
  BG_NEAR: 6,
  /** CIE76 from the background colour: surely part of the logo. */
  BG_FAR: 12,
  /**
   * Hard edges: fine (sigma 1) to coarse (sigma 3) gradient ratio. Phase 0's
   * value for splitting shapes; the measuring tools use a stricter one.
   */
  EDGE_SHARPNESS: 1.5,
  /** Hard edges are looked for at the frame's own scale up to this enlargement, and at a coarser scale above it. */
  EDGE_ENLARGEMENT: 2,
  /** Leak split: the openings, in px, in order. */
  LEAK_RADII: [1, 2, 3],
  /** Leak split: a colour jump (CIEDE2000) over this splits a seed; the same-colour limit. */
  LEAK_DE: 8,
  /**
   * Strips: a pixel a shape grew into, between it and another shape, goes
   * back to the background when it is this much closer (CIE76) to the
   * background's colour than to the colour of each shape's nearest seed ...
   */
  STRIP_DE: 10,
  /** ... each seed within this many px, across a hard edge. */
  STRIP_REACH: 10,
};

const median = (a: number[]) => Float64Array.from(a).sort()[a.length >> 1]!;

type Lab3 = [number, number, number];

interface Rings {
  near: number[];
  mid: number[];
  far: number[];
}

/** One pass of the leak split at opening r. Returns the new seeds; marks pixels to grow back in `regrow`. */
function leakPass(
  seeds: Int32Array,
  count: number,
  lab: Float32Array,
  w: number,
  h: number,
  minArea: number,
  r: number,
  maxDE: number,
  needHue: boolean,
  regrow: Uint8Array,
): { seeds: Int32Array; count: number } {
  const out = new Int32Array(w * h);
  const boxes = new Int32Array((count + 1) * 4);
  for (let l = 0; l <= count; l++) boxes.set([w, h, -1, -1], l * 4);
  const sizes = new Int32Array(count + 1);
  for (let i = 0; i < w * h; i++) {
    const l = seeds[i]!;
    if (l <= 0) continue;
    sizes[l]!++;
    const x = i % w;
    const y = (i - x) / w;
    const b = l * 4;
    if (x < boxes[b]!) boxes[b] = x;
    if (y < boxes[b + 1]!) boxes[b + 1] = y;
    if (x > boxes[b + 2]!) boxes[b + 2] = x;
    if (y > boxes[b + 3]!) boxes[b + 3] = y;
  }
  let next = 0;
  for (let l = 1; l <= count; l++) {
    if (!sizes[l]) continue;
    const x0 = boxes[l * 4]!;
    const y0 = boxes[l * 4 + 1]!;
    const bw = boxes[l * 4 + 2]! - x0 + 1;
    const bh = boxes[l * 4 + 3]! - y0 + 1;
    const whole = () => {
      next++;
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) {
          const g = (y + y0) * w + x + x0;
          if (seeds[g] === l) out[g] = next;
        }
      }
    };
    if (sizes[l]! < 2 * minArea) {
      whole();
      continue;
    }
    const mask = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) mask[y * bw + x] = seeds[(y + y0) * w + x + x0] === l ? 1 : 0;
    let er = mask;
    for (let k = 0; k < r; k++) {
      const nx = new Uint8Array(bw * bh);
      for (let y = 1; y < bh - 1; y++) {
        for (let x = 1; x < bw - 1; x++) {
          const i = y * bw + x;
          if (er[i] && er[i - 1] && er[i + 1] && er[i - bw] && er[i + bw]) nx[i] = 1;
        }
      }
      er = nx;
    }
    const sub = components(er, bw, bh, false);
    const big: number[] = [];
    for (let s = 1; s <= sub.count; s++) if (sub.sizes[s]! >= minArea) big.push(s);
    if (big.length < 2) {
      whole();
      continue;
    }
    const isBig = (s: number) => s > 0 && sub.sizes[s]! >= minArea;
    // For every two parts: each one's pixels within R of the other (near),
    // R to 2R from it (mid) and 2R to 3R (far), by chessboard distance.
    const R = 2 * r + 1;
    const rings = new Map<string, Rings>();
    const dist = new Uint8Array(bw * bh);
    for (const b of big) {
      dist.fill(255);
      let frontier: number[] = [];
      for (let i = 0; i < bw * bh; i++) {
        if (sub.labels[i] === b) {
          dist[i] = 0;
          frontier.push(i);
        }
      }
      for (let d = 1; d <= 3 * R && frontier.length; d++) {
        const nextF: number[] = [];
        for (const i of frontier) {
          const x = i % bw;
          const y = (i - x) / bw;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
              const j = ny * bw + nx;
              if (dist[j] !== 255) continue;
              dist[j] = d;
              nextF.push(j);
            }
          }
        }
        frontier = nextF;
      }
      for (let i = 0; i < bw * bh; i++) {
        const a = sub.labels[i]!;
        if (!isBig(a) || a === b || dist[i]! > 3 * R) continue;
        const key = `${a}-${b}`;
        let S = rings.get(key);
        if (!S) rings.set(key, (S = { near: [], mid: [], far: [] }));
        const g = (Math.floor(i / bw) + y0) * w + (i % bw) + x0;
        (dist[i]! <= R ? S.near : dist[i]! <= 2 * R ? S.mid : S.far).push(g);
      }
    }
    const parent = new Map(big.map((s) => [s, s]));
    const find = (x: number): number => {
      const p = parent.get(x)!;
      if (p === x) return x;
      const root = find(p);
      parent.set(x, root);
      return root;
    };
    const med = (px: number[]): Lab3 => [0, 1, 2].map((c) => median(px.map((i) => lab[i * 3 + c]!))) as Lab3;
    const dE = (u: Lab3, v: Lab3) => deltaE2000(u[0], u[1], u[2], v[0], v[1], v[2]);
    let leak = false;
    for (const [key, A] of rings) {
      const [a, b] = key.split('-').map(Number) as [number, number];
      if (a > b) continue;
      const B = rings.get(`${b}-${a}`);
      if (!B || !A.near.length || !B.near.length) continue;
      const ring = A.mid.length >= 10 && B.mid.length >= 10;
      const an = med(ring ? A.mid : A.near);
      const bn = med(ring ? B.mid : B.near);
      const outA = ring ? A.far : A.mid;
      const outB = ring ? B.far : B.mid;
      const across = dE(an, bn);
      const ownChange = (outA.length >= 10 ? dE(an, med(outA)) : 0) + (outB.length >= 10 ? dE(bn, med(outB)) : 0);
      // The hue and chroma part: CIEDE2000 with the lightness made equal.
      const hueChroma = deltaE2000(an[0], an[1], an[2], an[0], bn[1], bn[2]);
      if (across - ownChange > maxDE && (!needHue || hueChroma > maxDE / 2)) leak = true;
      else parent.set(find(a), find(b));
    }
    if (!leak) {
      whole();
      continue;
    }
    // Split: parts keep their group's id, and removed pixels go to the
    // nearest part (breadth first inside the seed).
    const id = new Map<number, number>();
    for (const s of big) if (!id.has(find(s))) id.set(find(s), ++next);
    const own = new Int32Array(bw * bh);
    const queue: number[] = [];
    for (let i = 0; i < bw * bh; i++) {
      const s = sub.labels[i]!;
      if (isBig(s)) {
        own[i] = id.get(find(s))!;
        queue.push(i);
      }
    }
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q]!;
      const x = i % bw;
      const y = (i - x) / bw;
      for (const [dx, dy] of N4) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
        const j = ny * bw + nx;
        if (!mask[j] || own[j]) continue;
        own[j] = own[i]!;
        queue.push(j);
      }
    }
    // Removed pixels within R of a part of another group (the cut) grow back
    // by colour at the end; the rest stay with their part.
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const i = y * bw + x;
        if (!mask[i]) continue;
        const g = (y + y0) * w + x + x0;
        out[g] = own[i]!;
        if (isBig(sub.labels[i]!)) continue;
        let cut = false;
        for (let dy = -R; dy <= R && !cut; dy++) {
          for (let dx = -R; dx <= R; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
            const t = sub.labels[ny * bw + nx]!;
            if (isBig(t) && id.get(find(t)) !== own[i]) {
              cut = true;
              break;
            }
          }
        }
        if (cut) regrow[g] = 1;
      }
    }
  }
  return { seeds: out, count: next };
}

const N4: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** Splits seeds that leak through gaps in hard edges. Returned seeds are -1 where pixels grow back. */
export function splitLeaks(
  seeds: Int32Array,
  count: number,
  lab: Float32Array,
  w: number,
  h: number,
  minArea: number,
): { seeds: Int32Array; count: number } {
  let cur = seeds;
  let n = count;
  const regrow = new Uint8Array(w * h);
  for (const r of SEGMENT.LEAK_RADII) {
    const res = leakPass(cur, n, lab, w, h, minArea, r, SEGMENT.LEAK_DE, r > 1, regrow);
    cur = res.seeds;
    n = res.count;
  }
  for (let i = 0; i < w * h; i++) if (regrow[i]) cur[i] = -1;
  return { seeds: cur, count: n };
}

/**
 * Grows labelled pixels (>= 0) into unlabelled ones (-1), each taking the
 * neighbouring label of least cost. Pixels `walls` marks stay unlabelled.
 */
export function growInto(labels: Int32Array, w: number, h: number, cost: (i: number, label: number) => number, walls?: Uint8Array): void {
  for (;;) {
    const assign: number[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (labels[i]! >= 0 || walls?.[i]) continue;
        let best = -1;
        let bestCost = Infinity;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if ((!dx && !dy) || nx < 0 || nx >= w) continue;
            const l = labels[ny * w + nx]!;
            if (l < 0) continue;
            const c = cost(i, l);
            if (c < bestCost) {
              bestCost = c;
              best = l;
            }
          }
        }
        if (best >= 0) assign.push(i, best);
      }
    }
    if (!assign.length) break;
    for (let k = 0; k < assign.length; k += 2) labels[assign[k]!] = assign[k + 1]!;
  }
}

/** Renumbers labels 1..n by falling area (ties by old label); 0 stays background. */
export function renumberByArea(labels: Int32Array): { labels: Int32Array; count: number } {
  let max = 0;
  for (const l of labels) if (l > max) max = l;
  const area = new Float64Array(max + 1);
  for (const l of labels) area[l]!++;
  const order: number[] = [];
  for (let l = 1; l <= max; l++) if (area[l]! > 0) order.push(l);
  order.sort((a, b) => area[b]! - area[a]! || a - b);
  const remap = new Int32Array(max + 1);
  order.forEach((l, k) => {
    remap[l] = k + 1;
  });
  const out = new Int32Array(labels.length);
  for (let i = 0; i < labels.length; i++) out[i] = remap[labels[i]!]!;
  return { labels: out, count: order.length };
}

/**
 * Splits the frame into regions: labels 1..count by falling area, 0 for
 * background. `lab` is the frame in CIELAB, `smooth` the same blurred at
 * sigma 1, `band` its hard-edge band.
 */
export function segmentRegions(
  lab: Float32Array,
  smooth: Float32Array,
  band: Uint8Array,
  w: number,
  h: number,
  background: Color,
): { labels: Int32Array; count: number } {
  const bg = rgbToLab(background.r, background.g, background.b);
  const labels = new Int32Array(w * h).fill(-1);
  const seed = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const d = deltaE76(smooth[i * 3]!, smooth[i * 3 + 1]!, smooth[i * 3 + 2]!, bg[0], bg[1], bg[2]);
    if (d < SEGMENT.BG_NEAR) labels[i] = 0;
    else if (d > SEGMENT.BG_FAR && !band[i]) seed[i] = 1;
  }
  const cc = components(seed, w, h, false);
  const minArea = SEGMENT.MIN_REGION * w * h;
  const { seeds, count } = splitLeaks(cc.labels, cc.count, lab, w, h, minArea);
  const sizes = new Float64Array(count + 1);
  for (let i = 0; i < w * h; i++) if (seeds[i]! > 0) sizes[seeds[i]!]!++;
  const keep = new Int32Array(count + 1);
  let n = 0;
  for (let l = 1; l <= count; l++) if (sizes[l]! >= minArea) keep[l] = ++n;
  for (let i = 0; i < w * h; i++) if (seeds[i]! > 0 && keep[seeds[i]!]) labels[i] = keep[seeds[i]!]!;
  // Mean colour of each seed; the background's is its colour.
  const sum = new Float64Array((n + 1) * 4);
  for (let i = 0; i < w * h; i++) {
    const l = labels[i]!;
    if (l <= 0) continue;
    sum[l * 4]! += lab[i * 3]!;
    sum[l * 4 + 1]! += lab[i * 3 + 1]!;
    sum[l * 4 + 2]! += lab[i * 3 + 2]!;
    sum[l * 4 + 3]!++;
  }
  const means = new Float64Array((n + 1) * 3);
  means.set(bg, 0);
  for (let l = 1; l <= n; l++) for (let c = 0; c < 3; c++) means[l * 3 + c] = sum[l * 4 + c]! / sum[l * 4 + 3]!;
  const seeded = Int32Array.from(labels);
  const cost = (i: number, l: number) => deltaE76(lab[i * 3]!, lab[i * 3 + 1]!, lab[i * 3 + 2]!, means[l * 3]!, means[l * 3 + 1]!, means[l * 3 + 2]!);
  if (process.env.LR_GROW === 'old') {
    growInto(labels, w, h, cost);
  } else {
    growInto(labels, w, h, cost, band);
    floodBand(labels, lab, band, w, h, cost);
  }
  returnStrips(labels, seeded, lab, smooth, band, means, w, h);
  return renumberByArea(labels);
}

/**
 * Hands out the pixels growing left unlabelled (-1): the hard-edge band and
 * anything reachable only across it. A priority flood, cheapest first: a
 * label enters from the pixels it holds beside them, and each pixel's cost is
 * its CIE76 distance from that label's colour where it entered (the mean of
 * its off-band pixels within SEGMENT.STRIP_REACH px of the entry), kept fixed
 * as the flood goes on. Changes `labels`.
 */
function floodBand(labels: Int32Array, lab: Float32Array, band: Uint8Array, w: number, h: number, seedCost: (i: number, label: number) => number): void {
  const r = SEGMENT.STRIP_REACH;
  const refs: number[] = [];
  const refAt = new Int32Array(w * h).fill(-1);
  // The label's colour around pixel i: its off-band pixels within r px.
  const localRef = (i: number): number => {
    if (refAt[i]! >= 0) return refAt[i]!;
    const l = labels[i]!;
    const x = i % w;
    const y = (i - x) / w;
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    let n = 0;
    for (let qy = Math.max(0, y - r); qy <= Math.min(h - 1, y + r); qy++) {
      for (let qx = Math.max(0, x - r); qx <= Math.min(w - 1, x + r); qx++) {
        const q = qy * w + qx;
        if (labels[q] !== l || band[q]) continue;
        s0 += lab[q * 3]!;
        s1 += lab[q * 3 + 1]!;
        s2 += lab[q * 3 + 2]!;
        n++;
      }
    }
    if (!n) {
      s0 = lab[i * 3]!;
      s1 = lab[i * 3 + 1]!;
      s2 = lab[i * 3 + 2]!;
      n = 1;
    }
    refAt[i] = refs.length / 3;
    refs.push(s0 / n, s1 / n, s2 / n);
    return refAt[i]!;
  };
  // A binary heap of offers: cost, pixel, label, colour.
  const cost: number[] = [];
  const pix: number[] = [];
  const lbl: number[] = [];
  const ref: number[] = [];
  const heap: number[] = [];
  const less = (a: number, b: number) => cost[a]! < cost[b]! || (cost[a] === cost[b] && a < b);
  const push = (j: number, l: number, rf: number) => {
    const e = cost.length;
    cost.push(deltaE76(lab[j * 3]!, lab[j * 3 + 1]!, lab[j * 3 + 2]!, refs[rf * 3]!, refs[rf * 3 + 1]!, refs[rf * 3 + 2]!));
    pix.push(j);
    lbl.push(l);
    ref.push(rf);
    let k = heap.length;
    heap.push(e);
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (!less(heap[k]!, heap[p]!)) break;
      [heap[k], heap[p]] = [heap[p]!, heap[k]!];
      k = p;
    }
  };
  const pop = (): number => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const a = 2 * k + 1;
        const b = a + 1;
        let m = k;
        if (a < heap.length && less(heap[a]!, heap[m]!)) m = a;
        if (b < heap.length && less(heap[b]!, heap[m]!)) m = b;
        if (m === k) break;
        [heap[k], heap[m]] = [heap[m]!, heap[k]!];
        k = m;
      }
    }
    return top;
  };
  const offerAround = (i: number, l: number, rf: number) => {
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if ((!dx && !dy) || nx < 0 || nx >= w) continue;
        const j = ny * w + nx;
        if (labels[j] === -1) push(j, l, rf < 0 ? localRef(i) : rf);
      }
    }
  };
  const hasUnlabelled = (i: number): boolean => {
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && labels[ny * w + nx] === -1) return true;
      }
    return false;
  };
  // The two sides of the edge a pixel lies on: across it in one of four
  // directions, the first labelled pixels within r px each way, of two
  // different labels; the nearest such pair. A pixel with sides goes to one
  // of them, not to a third label flooding along the edge.
  const refOf = new Int32Array(w * h).fill(-1);
  const sideA = new Int32Array(w * h).fill(-1);
  const sideB = new Int32Array(w * h).fill(-1);
  if (process.env.LR_SIDES !== '0') {
    const DIRS: [number, number][] = [
      [1, 0],
      [0, 1],
      [1, 1],
      [1, -1],
    ];
    const first = (x: number, y: number, dx: number, dy: number): [number, number] => {
      for (let k = 1; k <= r; k++) {
        const nx = x + dx * k;
        const ny = y + dy * k;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) return [-1, 0];
        const l = labels[ny * w + nx]!;
        if (l >= 0) return [l, k];
      }
      return [-1, 0];
    };
    for (let i = 0; i < w * h; i++) {
      if (labels[i] !== -1) continue;
      const x = i % w;
      const y = (i - x) / w;
      let best = Infinity;
      for (const [dx, dy] of DIRS) {
        const [a, da] = first(x, y, dx, dy);
        if (a < 0) continue;
        const [b, db] = first(x, y, -dx, -dy);
        if (b < 0 || b === a) continue;
        const d = (da + db) * (dx && dy ? Math.SQRT2 : 1);
        if (d < best) {
          best = d;
          sideA[i] = a;
          sideB[i] = b;
        }
      }
    }
  }
  const keepRow = process.env.LR_KEEPROW === '1';
  const flood = (sided: boolean) => {
    while (heap.length) {
      const e = pop();
      const j = pix[e]!;
      if (labels[j] !== -1) continue;
      const l = lbl[e]!;
      if (sided && sideA[j]! >= 0 && l !== sideA[j] && l !== sideB[j]) continue;
      labels[j] = l;
      refOf[j] = ref[e]!;
      offerAround(j, l, ref[e]!);
    }
  };
  // Between one shape and the background, the edge's pixels go as main
  // grows them: first reach, ties by the seeds' mean colours.
  if (keepRow) {
    const walls = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (labels[i] !== -1) continue;
      const row = sideA[i]! >= 0 && (sideA[i] === 0 || sideB[i] === 0);
      if (!row) walls[i] = 1;
    }
    growInto(labels, w, h, seedCost, walls);
  }
  for (let i = 0; i < w * h; i++) if (labels[i]! >= 0) offerAround(i, labels[i]!, -1);
  flood(true);
  // Pixels neither side reached: flood them from whatever holds them in.
  for (let i = 0; i < w * h; i++) if (labels[i]! >= 0 && hasUnlabelled(i)) offerAround(i, labels[i]!, refOf[i]!);
  flood(false);
}


/**
 * Gives back to the background the pixels a shape grew into (-1 in
 * `seeded`) that lie in a strip between two shapes: within
 * SEGMENT.STRIP_REACH px of a seed of that shape and of another, each across
 * a hard edge (`band`), and SEGMENT.STRIP_DE closer to the background's
 * colour (`means` 0) than to either seed's. The background takes them back
 * where it reaches them through such pixels: the whole strip, from its ends
 * or from the pieces of it that seeded the background. A shape that fades or
 * darkens into the background keeps its faint end, which no hard edge parts
 * from its seeds. Where the two shapes meet each other within
 * SEGMENT.STRIP_REACH px, other than across such pixels, the background
 * between them is a wedge closing into that corner, not a strip, and its
 * pixels there stay with the shapes. Changes `labels`.
 */
function returnStrips(
  labels: Int32Array,
  seeded: Int32Array,
  lab: Float32Array,
  smooth: Float32Array,
  band: Uint8Array,
  means: Float64Array,
  w: number,
  h: number,
): void {
  const r = SEGMENT.STRIP_REACH;
  // Whether a hard edge lies on the line from pixel (x, y) to pixel j, ends left out.
  const edgeBetween = (x: number, y: number, j: number): boolean => {
    const jx = j % w;
    const jy = (j - jx) / w;
    const steps = Math.max(Math.abs(jx - x), Math.abs(jy - y));
    for (let k = 1; k < steps; k++) {
      if (band[Math.round(y + ((jy - y) * k) / steps) * w + Math.round(x + ((jx - x) * k) / steps)]) return true;
    }
    return false;
  };
  // For a pixel a shape grew into, in a strip between that shape and another
  // (above): the other shape's nearest seed; else -1.
  const stripSeed = (i: number): number => {
    const l = labels[i]!;
    const L = lab[i * 3]!;
    const A = lab[i * 3 + 1]!;
    const B = lab[i * 3 + 2]!;
    const toBackground = deltaE76(L, A, B, means[0]!, means[1]!, means[2]!);
    const x = i % w;
    const y = (i - x) / w;
    // The nearest seed of its shape, and of any other shape.
    let own = -1;
    let ownD = Infinity;
    let other = -1;
    let otherD = Infinity;
    for (let dy = -r; dy <= r; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= w) continue;
        const j = ny * w + nx;
        const s = seeded[j]!;
        if (s <= 0) continue;
        const d = dx * dx + dy * dy;
        if (s === l ? d < ownD : d < otherD) {
          if (s === l) [own, ownD] = [j, d];
          else [other, otherD] = [j, d];
        }
      }
    }
    if (own < 0 || other < 0) return -1;
    // Further from both shapes' colours than from the background's, and
    // parted from each by a hard edge: a strip between them.
    for (const j of [own, other]) {
      const toShape = deltaE76(L, A, B, smooth[j * 3]!, smooth[j * 3 + 1]!, smooth[j * 3 + 2]!);
      if (toShape - toBackground <= SEGMENT.STRIP_DE || !edgeBetween(x, y, j)) return -1;
    }
    return other;
  };
  // stripSeed, worked out once per pixel: 0 until then, else the seed + 1, or -1.
  const known = new Int32Array(w * h);
  const inStrip = (i: number): number => {
    if (seeded[i] !== -1 || labels[i]! <= 0) return -1;
    if (!known[i]) {
      const s = stripSeed(i);
      known[i] = s < 0 ? -1 : s + 1;
    }
    return known[i]! < 0 ? -1 : known[i]! - 1;
  };
  // Whether shapes a and b meet within r px of (x, y), pixel by pixel, other
  // than across pixels in a strip.
  const meetNear = (x: number, y: number, a: number, b: number): boolean => {
    for (let qy = Math.max(0, y - r); qy <= Math.min(h - 1, y + r); qy++) {
      for (let qx = Math.max(0, x - r); qx <= Math.min(w - 1, x + r); qx++) {
        const q = qy * w + qx;
        if (labels[q] !== a) continue;
        for (let ny = Math.max(0, qy - 1); ny <= Math.min(h - 1, qy + 1); ny++) {
          for (let nx = Math.max(0, qx - 1); nx <= Math.min(w - 1, qx + 1); nx++) {
            const n = ny * w + nx;
            if (labels[n] === b && inStrip(q) < 0 && inStrip(n) < 0) return true;
          }
        }
      }
    }
    return false;
  };
  const goesBack = (i: number): boolean => {
    const other = inStrip(i);
    if (other < 0) return false;
    const x = i % w;
    return !meetNear(x, (i - x) / w, labels[i]!, seeded[other]!);
  };
  const queue: number[] = [];
  for (let i = 0; i < w * h; i++) if (labels[i] === 0) queue.push(i);
  const tried = new Uint8Array(w * h);
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]!;
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if ((!dx && !dy) || nx < 0 || nx >= w) continue;
        const j = ny * w + nx;
        if (labels[j]! <= 0 || seeded[j] !== -1 || tried[j]) continue;
        tried[j] = 1;
        if (!goesBack(j)) continue;
        labels[j] = 0;
        queue.push(j);
      }
    }
  }
}
