// Splitting the separation frame into regions along its hard edges (phase 0's
// split, experiments/phase-0/lib/segment.mjs), plus the leak split.
//
// 1. Pixels close to the background colour seed the background.
// 2. Pixels far from it and off every hard edge seed shapes: one seed per
//    connected area, so a hard edge separates two shapes.
// 3. Seeds that run together through a gap in an edge are split (below).
// 4. A part of a shape a few pixels wide with the background on both sides,
//    such as a tapering tip, a long tail or a hairline stem, lies wholly on
//    the hard edges, so no seed reaches into it, and in step 5 the
//    background, beside it all along, would take it before the shape grows
//    along it. So the pixels along it in the part's own colour, no blend of
//    the background either side, join the seed it runs on from
//    (seedThinParts), but where it starts where two shapes meet, as at a
//    point two shapes share along the line between them: given to one, it
//    would run on along the other's edge.
// 5. Everything else (hard edges, anti-aliasing, the faint end of a fade)
//    joins the neighbouring seed whose mean colour is closest. A solid
//    shape (most of its seed one colour) first grows only up to its hard
//    edges: it takes their blended pixels, but no pixel beyond them, so the
//    pale part of a glow behind it, too faint to seed, waits for the glow or
//    the background to reach it. Its edges are closed over gaps as narrow as
//    those the leak split cuts at. A bit of its seed the closed edge cuts off
//    that runs on past it, through such a gap, is let go; a bit the edge
//    rings all round, such as a knob on a narrow neck, stays. An edge's
//    blurred pixels beside such a pale area go by colour: a solid shape
//    leaves one whose colour is nearer the pale area's than its own, and
//    the shape that grows over the pale area takes it, whichever reaches it
//    first. Then solid shapes grow on past their edges by that rule alone,
//    and everything still left grows as before.
// 6. A strip of the background's colour between two shapes holds no seed
//    where it is thin, so step 5 gives it to whichever shape reaches it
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
import { deltaE2000, deltaE76, labToRgb, rgbToLab, type Lab } from '../measure/color-math.ts';
import { components, dilate, erode, gaussianBlurPlane } from '../measure/raster-ops.ts';
import { distanceToMix } from './color.ts';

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
   * A seed is solid when this share of its pixels lie within LEAK_DE of its
   * mean colour. A guess inside a wide gap: on the six test logos, the
   * shaded shapes' seeds (the lotus's and the knot's) have 9 to 40% of their
   * pixels that close, and every other seed 89 to 100%. Holding all of those
   * others to their edges splits the six as before; holding the shaded ones
   * too moves 664 px on the lotus and 58,556 on the knot. The made-up
   * candles' glows, at 86 to 95%, are held too, and split as they do unheld.
   */
  SOLID_SHARE: 0.65,
  /**
   * Strips: a pixel a shape grew into, between it and another shape, goes
   * back to the background when it is this much closer (CIE76) to the
   * background's colour than to the colour of each shape's nearest seed ...
   */
  STRIP_DE: 10,
  /** ... each seed within this many px, across a hard edge. */
  STRIP_REACH: 10,
  /**
   * Thin parts: the way across a part is the main axis of the colour
   * gradient summed (as a structure tensor) over a Gaussian of this sigma,
   * px, so that at a part's middle, where its two edges' gradients cancel,
   * it takes in both. A guess: it reaches 4 px at twice the sigma, half the
   * widest part the closed edges cover (7 px).
   */
  THIN_SIGMA: 2,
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
const N8: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
const ACROSS_X: [number, number][] = [
  [1, 0],
  [-1, 0],
];
const ACROSS_Y: [number, number][] = [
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

/** Hard edges a label keeps to while it grows, and the pale area beside them. */
export interface GrowWalls {
  /** The hard edges. */
  edge: Uint8Array;
  /** The labels (1) that keep to them. */
  holds: Uint8Array;
  /** For an edge pixel beside a pale area, a pixel of that area (its pale side); else -1. */
  pale: Int32Array;
  /** How far an edge pixel's colour lies from its pale side's (CIE76). */
  toPale: Float32Array;
  /** Whether a label that holds to the edges steps from an edge pixel only onto another; false leaves the pale-side rule alone. */
  step: boolean;
}

/**
 * Grows labelled pixels (>= 0) into unlabelled ones (-1), each taking the
 * neighbouring label of least cost. With `walls`, a label that holds to them
 * steps from a pixel on an edge only onto another on an edge (when
 * `walls.step`): it takes an edge's pixels but nothing beyond. Nor does it
 * take an edge pixel whose colour lies nearer its pale side's than the
 * label's own (its cost), unless the label already holds that pale side:
 * such a pixel waits for the label that grows over the pale area. Pixels
 * nothing else reaches stay unlabelled.
 */
export function growInto(labels: Int32Array, w: number, h: number, cost: (i: number, label: number) => number, walls?: GrowWalls): void {
  for (;;) {
    const assign: number[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (labels[i]! >= 0) continue;
        let best = -1;
        let bestCost = Infinity;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if ((!dx && !dy) || nx < 0 || nx >= w) continue;
            const j = ny * w + nx;
            const l = labels[j]!;
            if (l < 0) continue;
            let c = cost(i, l);
            if (walls && walls.holds[l] === 1) {
              const k = walls.pale[i]!;
              if (walls.step && walls.edge[j] === 1 && walls.edge[i] !== 1) c = Infinity;
              else if (k >= 0 && labels[k] !== l && c > walls.toPale[i]!) c = Infinity;
            }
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
  const edge = closedEdges(band, w, h);
  seedThinParts(labels, lab, smooth, edge, bg, w, h);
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
  const solid = solidWalls(labels, n, lab, means, edge, w, h, minArea);
  const seeded = Int32Array.from(labels);
  const cost = (i: number, l: number) => deltaE76(lab[i * 3]!, lab[i * 3 + 1]!, lab[i * 3 + 2]!, means[l * 3]!, means[l * 3 + 1]!, means[l * 3 + 2]!);
  if (solid) {
    const walls = { ...solid, ...paleSides(solid.edge, seeded, lab, smooth, bg, w, h), step: true };
    growInto(labels, w, h, cost, walls);
    growInto(labels, w, h, cost, { ...walls, step: false });
  }
  growInto(labels, w, h, cost);
  returnStrips(labels, seeded, lab, smooth, band, means, w, h);
  return renumberByArea(labels);
}

/**
 * The hard edges (`band`) closed over gaps as narrow as those the leak
 * split's widest opening cuts a seed at.
 */
function closedEdges(band: Uint8Array, w: number, h: number): Uint8Array {
  const r = Math.max(...SEGMENT.LEAK_RADII);
  const edge = erode(dilate(band, w, h, r), w, h, r);
  for (let i = 0; i < w * h; i++) if (band[i]) edge[i] = 1;
  return edge;
}

/** How far across the closed edges to look for what lies either side: their widest closing, 2r + 1 px for the leak split's widest opening r, and a pixel more. */
function closedReach(): number {
  return 2 * Math.max(...SEGMENT.LEAK_RADII) + 2;
}

/**
 * Seeds the thin parts shapes run on into (the top of this file, step 4).
 * `labels` holds the seeds (1..n, 0 the background, -1 unseeded) and gains
 * the parts; `edge` is the closed hard edges (closedEdges), `bg` the
 * background's colour. A part's core is each unseeded pixel on `edge`,
 * further than SEGMENT.BG_FAR from the background's colour, that, looking
 * both ways across the part (along the main axis of the colour gradient
 * round it; see SEGMENT.THIN_SIGMA), meets the first pixel off `edge` within
 * closedReach() px, each nearer than SEGMENT.BG_FAR to the background's
 * colour; whose colour lies further than the same-colour limit
 * (SEGMENT.LEAK_DE) from every mix of those two (distanceToMix, in linear
 * light or sRGB), so it is no anti-aliased blend; and within that limit of
 * the furthest any pixel between them lies, so it is the part's own colour
 * and not a blend along its sides. A core joins a seed it touches, and
 * another core one already joined, when its colour lies within the
 * same-colour limit of that one's. Each run of joined cores stays only where
 * it reaches closedReach() px or more from its seed, so a pixel or two at a
 * sharp corner is left to step 5; and where no other seed lies within
 * closedReach() - 1 px of its first cores, by way of unseeded pixels, so a
 * point two shapes share is left to step 5 too.
 */
function seedThinParts(labels: Int32Array, lab: Float32Array, smooth: Float32Array, edge: Uint8Array, bg: Lab, w: number, h: number): void {
  const reach = closedReach();
  const toBg = (i: number) => deltaE76(lab[i * 3]!, lab[i * 3 + 1]!, lab[i * 3 + 2]!, bg[0], bg[1], bg[2]);
  // The colour gradient's structure tensor, summed over SEGMENT.THIN_SIGMA.
  const [txx, tyy, txy] = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const l = y * w + Math.max(0, x - 1);
      const r = y * w + Math.min(w - 1, x + 1);
      const u = Math.max(0, y - 1) * w + x;
      const d = Math.min(h - 1, y + 1) * w + x;
      for (let c = 0; c < 3; c++) {
        const gx = smooth[r * 3 + c]! - smooth[l * 3 + c]!;
        const gy = smooth[d * 3 + c]! - smooth[u * 3 + c]!;
        txx[i]! += gx * gx;
        tyy[i]! += gy * gy;
        txy[i]! += gx * gy;
      }
    }
  }
  const [sxx, syy, sxy] = [txx, tyy, txy].map((t) => gaussianBlurPlane(t, w, h, SEGMENT.THIN_SIGMA)) as [Float32Array, Float32Array, Float32Array];
  const colour = (i: number) => {
    const [r, g, b] = labToRgb(lab[i * 3]!, lab[i * 3 + 1]!, lab[i * 3 + 2]!);
    return { r, g, b };
  };
  const core = new Uint8Array(w * h);
  const between: number[] = [];
  const sides: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!edge[i] || labels[i] !== -1 || toBg(i) <= SEGMENT.BG_FAR) continue;
    const x = i % w;
    const y = (i - x) / w;
    const theta = 0.5 * Math.atan2(2 * sxy[i]!, sxx[i]! - syy[i]!);
    const [ux, uy] = [Math.cos(theta), Math.sin(theta)];
    between.length = 0;
    sides.length = 0;
    for (const way of [1, -1]) {
      for (let t = 1; t <= reach; t++) {
        const px = Math.round(x + way * t * ux);
        const py = Math.round(y + way * t * uy);
        if (px < 0 || py < 0 || px >= w || py >= h) break;
        const p = py * w + px;
        if (!edge[p]) {
          sides.push(p);
          break;
        }
        between.push(p);
      }
    }
    if (sides.length < 2 || !sides.every((p) => toBg(p) < SEGMENT.BG_FAR)) continue;
    const [a, b] = [colour(sides[0]!), colour(sides[1]!)];
    const off = distanceToMix(colour(i), a, b, 0, 1, true);
    if (off <= SEGMENT.LEAK_DE) continue;
    let most = off;
    for (const p of between) most = Math.max(most, distanceToMix(colour(p), a, b, 0, 1, true));
    if (off >= most - SEGMENT.LEAK_DE) core[i] = 1;
  }
  // Join cores to the seeds they run on from, breadth first, noting how far from the seed each lies.
  const steps = new Int32Array(w * h);
  const joined: number[] = [];
  const queue: number[] = [];
  for (let i = 0; i < w * h; i++) if (labels[i]! > 0) queue.push(i);
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]!;
    const x = i % w;
    const y = (i - x) / w;
    for (const [dx, dy] of N8) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (!core[j] || labels[j] !== -1) continue;
      if (deltaE2000(lab[i * 3]!, lab[i * 3 + 1]!, lab[i * 3 + 2]!, lab[j * 3]!, lab[j * 3 + 1]!, lab[j * 3 + 2]!) > SEGMENT.LEAK_DE) continue;
      labels[j] = labels[i]!;
      steps[j] = steps[i]! + 1;
      queue.push(j);
      joined.push(j);
    }
  }
  // Whether another seed lies within `reach` - 1 px of a run's first cores, by way of unseeded pixels only: the run then
  // starts where two shapes meet, at a point they share, and given to one it would run on along the other's edge.
  const meetsAnother = (run: number[], l: number): boolean => {
    const dist = new Map<number, number>();
    const queue = run.filter((i) => steps[i] === 1);
    for (const i of queue) dist.set(i, 0);
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q]!;
      const d = dist.get(i)!;
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy] of N8) {
        const nx = x + dx;
        const ny = y + dy;
        const j = ny * w + nx;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h) {
          if (labels[j]! > 0 && !steps[j] && labels[j] !== l) return true;
          if (labels[j] === -1 && !dist.has(j) && d + 1 < reach - 1) {
            dist.set(j, d + 1);
            queue.push(j);
          }
        }
      }
    }
    return false;
  };
  // Each run of joined cores (8-connected, one label) stays where it reaches `reach` px from its seed.
  const seen = new Uint8Array(w * h);
  for (const s of joined) {
    if (seen[s]) continue;
    const run = [s];
    seen[s] = 1;
    let furthest = 0;
    for (let k = 0; k < run.length; k++) {
      const i = run[k]!;
      furthest = Math.max(furthest, steps[i]!);
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy] of N8) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (steps[j]! > 0 && !seen[j] && labels[j] === labels[s]) {
          seen[j] = 1;
          run.push(j);
        }
      }
    }
    if (furthest < reach || meetsAnother(run, labels[s]!)) for (const i of run) labels[i] = -1;
  }
}

/**
 * The hard edges solid shapes keep to while they grow (the top of this file,
 * step 5); null when no seed is solid. A seed is solid when
 * SEGMENT.SOLID_SHARE of its pixels lie within the same-colour limit
 * (SEGMENT.LEAK_DE) of its mean colour (`means`). Its edges are `edge`, the
 * hard edges closed (closedEdges). A piece of
 * a solid seed that the closed band parts from the rest, smaller than
 * `minArea`, poked through a gap in the band when it runs on, off the closed
 * band, into something other than its seed: it is let go (-1 in `labels`).
 * A piece the closed band rings all round, such as a knob on a neck the
 * closing seals, is the shape's own and stays.
 */
function solidWalls(labels: Int32Array, n: number, lab: Float32Array, means: Float64Array, edge: Uint8Array, w: number, h: number, minArea: number): Pick<GrowWalls, 'edge' | 'holds'> | null {
  const total = new Float64Array(n + 1);
  const near = new Float64Array(n + 1);
  for (let i = 0; i < w * h; i++) {
    const l = labels[i]!;
    if (l > 0) {
      total[l]!++;
      if (deltaE2000(lab[i * 3]!, lab[i * 3 + 1]!, lab[i * 3 + 2]!, means[l * 3]!, means[l * 3 + 1]!, means[l * 3 + 2]!) <= SEGMENT.LEAK_DE) near[l]!++;
    }
  }
  const holds = new Uint8Array(n + 1);
  for (let l = 1; l <= n; l++) if (total[l]! > 0 && near[l]! >= SEGMENT.SOLID_SHARE * total[l]!) holds[l] = 1;
  if (!holds.includes(1)) return null;
  const seen = new Uint8Array(w * h);
  for (let s = 0; s < w * h; s++) {
    const l = labels[s]!;
    if (l > 0 && holds[l] && !edge[s] && !seen[s]) {
      // The piece of the seed off the edges that holds pixel s.
      const piece = [s];
      seen[s] = 1;
      let open = false;
      for (let k = 0; k < piece.length; k++) {
        const i = piece[k]!;
        const x = i % w;
        const y = (i - x) / w;
        for (const [dx, dy] of N4) {
          const nx = x + dx;
          const ny = y + dy;
          const j = ny * w + nx;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h && !edge[j]) {
            if (labels[j] !== l) open = true;
            else if (!seen[j]) {
              seen[j] = 1;
              piece.push(j);
            }
          }
        }
      }
      if (open && piece.length < minArea) for (const i of piece) labels[i] = -1;
    }
  }
  return { edge, holds };
}

/**
 * Each unseeded pixel of the hard edges (`edge`) beside a pale area: a pixel
 * of that area (its pale side) and how far its colour lies from it (CIE76).
 * Both ways across the edge, along the axis the colour (`smooth`) changes
 * faster along: the first pixel off the edges within their widest closing,
 * 2r + 1 px for the leak split's widest opening r, and a pixel more. It
 * counts when it and the r pixels behind it are off the edges, unseeded (-1
 * in `seeded`) and at least SEGMENT.BG_NEAR from the background's colour
 * (`bg`): a pale area too faint to seed, not a 1 to 2 px blend toward a
 * seed, nor background its blur with the edge kept from seeding. Looking
 * along the edge instead would find the blend where a slanting edge's band
 * ends, further along it. Of the two ways, the side nearer the pixel in
 * colour; -1 where neither finds one.
 */
function paleSides(
  edge: Uint8Array,
  seeded: Int32Array,
  lab: Float32Array,
  smooth: Float32Array,
  bg: [number, number, number],
  w: number,
  h: number,
): { pale: Int32Array; toPale: Float32Array } {
  const r = Math.max(...SEGMENT.LEAK_RADII);
  const reach = closedReach();
  const pale = new Int32Array(w * h).fill(-1);
  const toPale = new Float32Array(w * h);
  const free = (x: number, y: number) => {
    const k = y * w + x;
    return x >= 0 && y >= 0 && x < w && y < h && !edge[k] && seeded[k] === -1 && deltaE76(lab[k * 3]!, lab[k * 3 + 1]!, lab[k * 3 + 2]!, bg[0], bg[1], bg[2]) >= SEGMENT.BG_NEAR;
  };
  for (let i = 0; i < w * h; i++) {
    if (!edge[i] || seeded[i] !== -1) continue;
    const x = i % w;
    const y = (i - x) / w;
    // The axis across the edge: the one colour changes faster along.
    const left = y * w + Math.max(0, x - 1);
    const right = y * w + Math.min(w - 1, x + 1);
    const up = Math.max(0, y - 1) * w + x;
    const down = Math.min(h - 1, y + 1) * w + x;
    let sxx = 0;
    let syy = 0;
    for (let c = 0; c < 3; c++) {
      sxx += (smooth[right * 3 + c]! - smooth[left * 3 + c]!) ** 2;
      syy += (smooth[down * 3 + c]! - smooth[up * 3 + c]!) ** 2;
    }
    if (!(sxx + syy > 0)) continue;
    let best = Infinity;
    for (const [dx, dy] of sxx >= syy ? ACROSS_X : ACROSS_Y) {
      let s = 1;
      while (s <= reach && x + s * dx >= 0 && y + s * dy >= 0 && x + s * dx < w && y + s * dy < h && edge[(y + s * dy) * w + x + s * dx]) s++;
      if (s > reach) continue;
      let open = true;
      for (let t = 0; t <= r && open; t++) open = free(x + (s + t) * dx, y + (s + t) * dy);
      if (!open) continue;
      const k = (y + s * dy) * w + x + s * dx;
      const d = deltaE76(lab[i * 3]!, lab[i * 3 + 1]!, lab[i * 3 + 2]!, lab[k * 3]!, lab[k * 3 + 1]!, lab[k * 3 + 2]!);
      if (d < best) {
        best = d;
        pale[i] = k;
        toPale[i] = d;
      }
    }
  }
  return { pale, toPale };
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
