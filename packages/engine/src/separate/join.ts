// Joining pieces of one shape that another shape cuts apart, and moving
// see-through patches to the shape on top.
//
// A piece's ends come from its skeleton. Two pieces of the same colour and
// stroke width join when an end of each lines up with the other across a gap
// that another shape crosses:
//   straight: the ends face each other along one line (or one piece is a
//             short stub that the other's end line meets);
//   cut:      both pieces meet the same other shape with a face about one
//             stroke wide, on opposite sides of it, lined up across it;
//   corner:   the ends' lines meet at a point another shape covers (on it, or
//             inside an outline it closes, like an eye's white);
//   arc:      the ends lie on one circle (a broken ring), fitted to an end
//             whose run curves.
// Pieces that touch each other are never joined. The bridge (the line,
// corner path or arc between the ends) must cross
// another shape and no third piece of the same colour, so letters that only
// share a colour stay apart. For straight and cut joins the crossing shape
// must also run on past the stroke on both sides, and, where it has a
// direction there, run across the stroke, not alongside it: a band crossing
// over it. A cut piece with a direction near its face must run on along the
// line between the faces. Where a piece runs in a direction near its end,
// the other piece lies on its line. So a straight or cut join leaves apart
// two stripes that only pass on either side of a shape, each meeting it
// along its length, or whose ends a slanted cut turns toward each other.
//
// See-through patch: where a band crosses a stroke in a colour between the
// two (the band drawn see-through over it), those pixels are the band.
import { deltaE2000 } from '../measure/color-math.ts';
import { components, distanceTransform, erode } from '../measure/raster-ops.ts';

export const JOIN = {
  /** Flat colours this close (CIEDE2000) count as the same. */
  COLOUR_DE: 8,
  /** Stroke widths within this ratio. */
  WIDTH_RATIO: 1.6,
  /** Skeleton spurs shorter than this many stroke widths are pruned. */
  PRUNE: 1.2,
  /** An end's direction is fitted over this many widths of skeleton (at least 14 px). */
  BACK: 2.5,
  /** How far a straight or corner bridge reaches from each end, in px. */
  REACH: 220,
  /** Straight: each end within this angle of the other's reverse direction, in degrees. */
  STRAIGHT_DEG: 20,
  /** Straight: each end's line passes within this many widths of the other end. */
  LATERAL: 0.8,
  /** Corner: the ends' lines meet at no less than this angle (and no more than 180 minus it). */
  CORNER_DEG: 25,
  /** Arc: the end's skeleton fits a circle within this many widths RMS. */
  ARC_FIT: 0.15,
  /**
   * Arc: ... and curves: a straight line's RMS error is at least this many
   * times the circle's. A guess inside a wide gap: on the orbit test logo
   * the broken circle's ends fit a circle 4.8 to 9.5 times better than a
   * line; the straight ends of made-up wings beside a central spire, which
   * an arc joined, fit it 1.4 to 3.6 times worse.
   */
  CURVED: 2,
  /** Arc: the other end lies within this many widths of that circle. */
  ARC_RADIAL: 0.8,
  /** Arc: the other end's direction within this angle of the circle's, in degrees. */
  ARC_DEG: 25,
  /** Arc: at most this many degrees of arc between the ends. */
  ARC_SWEEP: 110,
  /** A knockout margin around a crossing shape is at most this wide, in px. */
  MARGIN: 12,
  /** Corner: share of each stroke's hidden run, end to corner, under or inside the crossing shape. */
  HIDDEN: 0.75,
  /** Share of the bridge that must lie on a shape of another colour. */
  OCCLUDER: 0.15,
  /** Share of the bridge allowed on a third piece of the same colour. */
  BLOCKER: 0.04,
  /** See-through: a mixed pixel is over this CIEDE2000 from the crossed shape's colour, */
  MIX_DE: 5,
  /** ... within this CIE76 of the line between the two colours, */
  MIX_PERP: 10,
  /** ... and covers over this share of the crossed shape's pixels in the corridor, in a run reaching across it. */
  MIX_SHARE: 0.25,
  /** A piece less elongated than this (or with no skeleton end) is a stub. */
  STUB_ASPECT: 2,
  /**
   * Pixels near a place have a direction there when their positions vary at
   * least this many times as much along their principal axis as across it:
   * a patch about twice as long as it is wide.
   */
  ELONGATED: 4,
  /** A crossing shape with a direction where it crosses runs across the stroke at no less than this angle, in degrees. */
  CROSS_DEG: 30,
  /** Cut: a piece with a direction near its face runs on within this angle of the line between the faces, in degrees. */
  CUT_DEG: 30,
  /** Cut: a piece's direction near its face is taken over this many stroke widths from it. */
  CUT_REACH: 3,
  /** A piece runs in a direction near an end when its pixels there are at least this many times as long as they are wide. */
  RUNS: 1.5,
};

type Vec = [number, number];
type Lab3 = [number, number, number];

interface Circle {
  cx: number;
  cy: number;
  R: number;
  rms: number;
}

/** One end of a piece: its point, outward direction and stroke width there. */
export interface End {
  piece: number;
  p: Vec;
  d: Vec;
  width: number;
  circle: Circle | null;
}

/** A region as a piece of a shape: its flat colour, stroke width, skeleton ends, box and elongation. */
export interface Piece {
  id: number;
  lab: Lab3;
  width: number;
  ends: End[];
  box: [number, number, number, number];
  aspect: number;
}

export interface Join {
  type: 'straight' | 'cut' | 'corner' | 'arc';
  a: End;
  b: End;
  ok: boolean;
  /** The shapes of another colour the bridge crosses. */
  occluders: number[];
}

const deg = (r: number) => (r * 180) / Math.PI;
const angle = (a: Vec, b: Vec) =>
  deg(Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(a[0], a[1]) * Math.hypot(b[0], b[1]) || 1)))));
const sortedNumbers = (a: number[]) => Float64Array.from(a).sort();
const median = (a: number[]) => sortedNumbers(a)[a.length >> 1]!;
const labDE = (u: Lab3, v: Lab3) => deltaE2000(u[0], u[1], u[2], v[0], v[1], v[2]);
/** The angle between two lines, whichever way each points: 0 to 90 degrees. */
const lineAngle = (a: Vec, b: Vec) => {
  const t = angle(a, b);
  return Math.min(t, 180 - t);
};

/**
 * The direction of some points: their principal axis, and how elongated they
 * are, the ratio of their positions' variance along it to that across it.
 * Null for fewer than 10 points.
 */
function principalAxis(pts: Vec[]): { d: Vec; ratio: number } | null {
  if (pts.length < 10) return null;
  let mx = 0;
  let my = 0;
  for (const [x, y] of pts) {
    mx += x;
    my += y;
  }
  mx /= pts.length;
  my /= pts.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const [x, y] of pts) {
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
    sxy += (x - mx) * (y - my);
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const tr = (sxx + syy) / 2;
  const det = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy);
  return { d: [Math.cos(th), Math.sin(th)], ratio: (tr + det) / Math.max(1e-9, tr - det) };
}

/** The 5th-to-95th-percentile spread of some points along unit vector u. */
function spreadAlong(pts: Vec[], u: Vec): number {
  const v = sortedNumbers(pts.map(([x, y]) => x * u[0] + y * u[1]));
  return v[Math.floor(0.95 * v.length)]! - v[Math.floor(0.05 * v.length)]!;
}

/**
 * The direction some points run in: the one across which they are
 * narrowest, their 5th-to-95th-percentile spread taken every 5 degrees and
 * then every degree about the least. With that spread (width) and the spread
 * along it (length). Null for fewer than 10 points. Over 4,000 points, every
 * k-th is taken.
 */
function narrowest(all: Vec[]): { d: Vec; width: number; length: number } | null {
  if (all.length < 10) return null;
  const k = Math.ceil(all.length / 4000);
  const pts = k > 1 ? all.filter((_, i) => i % k === 0) : all;
  const across = (t: number): Vec => [-Math.sin((t * Math.PI) / 180), Math.cos((t * Math.PI) / 180)];
  let best = 0;
  let least = Infinity;
  const tryAt = (t: number) => {
    const w = spreadAlong(pts, across(t));
    if (w < least) {
      least = w;
      best = t;
    }
  };
  for (let t = 0; t < 180; t += 5) tryAt(t);
  const coarse = best;
  for (let t = coarse - 4; t <= coarse + 4; t++) if (t !== coarse) tryAt(t);
  const d: Vec = [Math.cos((best * Math.PI) / 180), Math.sin((best * Math.PI) / 180)];
  return { d, width: least, length: spreadAlong(pts, d) };
}

/**
 * Zhang–Suen thinning of a mask, on a copy. Only pixels beside the
 * background can be deleted, so each pass looks only at those: the pixels it
 * kept from the pass before, and the neighbours of the ones it deleted.
 */
export function thin(mask: Uint8Array, w: number, h: number): Uint8Array {
  const m = Uint8Array.from(mask);
  const P = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : m[y * w + x]!);
  const queued = new Uint8Array(w * h);
  let border: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!m[y * w + x]) continue;
      if (!(P(x, y - 1) && P(x + 1, y - 1) && P(x + 1, y) && P(x + 1, y + 1) && P(x, y + 1) && P(x - 1, y + 1) && P(x - 1, y) && P(x - 1, y - 1))) {
        border.push(y * w + x);
        queued[y * w + x] = 1;
      }
    }
  }
  const del: number[] = [];
  for (let changed = true; changed; ) {
    changed = false;
    for (const step of [0, 1]) {
      del.length = 0;
      for (const i of border) {
        const x = i % w;
        const y = (i - x) / w;
        const p2 = P(x, y - 1);
        const p3 = P(x + 1, y - 1);
        const p4 = P(x + 1, y);
        const p5 = P(x + 1, y + 1);
        const p6 = P(x, y + 1);
        const p7 = P(x - 1, y + 1);
        const p8 = P(x - 1, y);
        const p9 = P(x - 1, y - 1);
        const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (B < 2 || B > 6) continue;
        const seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
        let A = 0;
        for (let k = 0; k < 8; k++) if (!seq[k] && seq[k + 1]) A++;
        if (A !== 1) continue;
        if (step === 0 ? p2 * p4 * p6 || p4 * p6 * p8 : p2 * p4 * p8 || p2 * p6 * p8) continue;
        del.push(i);
      }
      if (!del.length) continue;
      changed = true;
      for (const i of del) m[i] = 0;
      const next: number[] = [];
      for (const i of border) {
        if (m[i]) next.push(i);
        else queued[i] = 0;
      }
      for (const i of del) {
        const x = i % w;
        const y = (i - x) / w;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const j = ny * w + nx;
            if (m[j] && !queued[j]) {
              queued[j] = 1;
              next.push(j);
            }
          }
        }
      }
      border = next;
    }
  }
  return m;
}

const N8: Vec[] = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];
const N4: Vec[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function neighbours(sk: Uint8Array, w: number, h: number, i: number): number[] {
  const x = i % w;
  const y = (i - x) / w;
  const out: number[] = [];
  for (const [dx, dy] of N8) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < w && ny < h && sk[ny * w + nx]) out.push(ny * w + nx);
  }
  return out;
}

/** Neighbours split into groups that touch each other, so a staircase isn't read as a junction. */
function touchingGroups(list: number[], w: number): number[][] {
  const g = list.map((i) => [i]);
  const touch = (i: number, j: number) => Math.abs((i % w) - (j % w)) <= 1 && Math.abs(Math.floor(i / w) - Math.floor(j / w)) <= 1;
  for (let merged = true; merged; ) {
    merged = false;
    outer: for (let a = 0; a < g.length; a++) {
      for (let b = a + 1; b < g.length; b++) {
        if (g[a]!.some((i) => g[b]!.some((j) => touch(i, j)))) {
          g[a]!.push(...g[b]!);
          g.splice(b, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return g;
}

function isEnd(sk: Uint8Array, w: number, h: number, i: number): boolean {
  const nb = neighbours(sk, w, h, i);
  return nb.length >= 1 && nb.length <= 2 && touchingGroups(nb, w).length === 1;
}

/** Walks from an end along the skeleton until a junction or `max` pixels. */
function walk(sk: Uint8Array, w: number, h: number, start: number, max: number): { path: number[]; junction: boolean } {
  const path = [start];
  const seen = new Set(path);
  let cur = start;
  let prev = start;
  while (path.length < max) {
    const nb = neighbours(sk, w, h, cur).filter((j) => !seen.has(j));
    if (!nb.length) return { path, junction: false };
    const g = touchingGroups(nb, w);
    if (g.length > 1) return { path, junction: true };
    const px = prev % w;
    const py = Math.floor(prev / w);
    let next = g[0]![0]!;
    let best = -1;
    for (const j of g[0]!) {
      seen.add(j);
      const d = Math.hypot((j % w) - px, Math.floor(j / w) - py);
      if (d > best) {
        best = d;
        next = j;
      }
    }
    prev = cur;
    cur = next;
    path.push(cur);
  }
  return { path, junction: false };
}

/** Kåsa's least-squares circle fit. */
function circleFit(pts: Vec[]): Circle | null {
  const n = pts.length;
  let sx = 0;
  let sy = 0;
  for (const [x, y] of pts) {
    sx += x;
    sy += y;
  }
  const mx = sx / n;
  const my = sy / n;
  let Suu = 0;
  let Svv = 0;
  let Suv = 0;
  let Suuu = 0;
  let Svvv = 0;
  let Suvv = 0;
  let Svuu = 0;
  for (const [x, y] of pts) {
    const u = x - mx;
    const v = y - my;
    Suu += u * u;
    Svv += v * v;
    Suv += u * v;
    Suuu += u * u * u;
    Svvv += v * v * v;
    Suvv += u * v * v;
    Svuu += v * u * u;
  }
  const det = Suu * Svv - Suv * Suv;
  if (Math.abs(det) < 1e-9) return null;
  const a = 0.5 * (Suuu + Suvv);
  const b = 0.5 * (Svvv + Svuu);
  const uc = (a * Svv - b * Suv) / det;
  const vc = (b * Suu - a * Suv) / det;
  const cx = uc + mx;
  const cy = vc + my;
  const R = Math.sqrt(uc * uc + vc * vc + (Suu + Svv) / n);
  let e = 0;
  for (const [x, y] of pts) e += (Math.hypot(x - cx, y - cy) - R) ** 2;
  return { cx, cy, R, rms: Math.sqrt(e / n) };
}

/** The RMS distance of some points from their principal axis: a straight line's least-squares error. */
function lineRms(pts: Vec[]): number {
  let mx = 0;
  let my = 0;
  for (const [x, y] of pts) {
    mx += x;
    my += y;
  }
  mx /= pts.length;
  my /= pts.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const [x, y] of pts) {
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
    sxy += (x - mx) * (y - my);
  }
  const tr = (sxx + syy) / 2;
  const det = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy);
  return Math.sqrt(Math.max(0, tr - det) / pts.length);
}

/** Median colour of a region's inside, eroded 2 px when enough is left. */
function flatLab(mask: Uint8Array, w: number, h: number, x0: number, y0: number, W: number, lab: Float32Array): Lab3 {
  let inner = erode(mask, w, h, 2);
  let m = 0;
  for (const v of inner) m += v;
  if (m < 30) inner = mask;
  const L: number[] = [];
  const A: number[] = [];
  const B: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!inner[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    const g = (y + y0) * W + x + x0;
    L.push(lab[g * 3]!);
    A.push(lab[g * 3 + 1]!);
    B.push(lab[g * 3 + 2]!);
  }
  return [median(L), median(A), median(B)];
}

/** The pixels of `label` in a box grown by 2 px, as a mask. */
export function regionMask(labels: Int32Array, W: number, H: number, label: number): { mask: Uint8Array; box: [number, number, number, number] } | null {
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  for (let i = 0; i < W * H; i++) {
    if (labels[i] !== label) continue;
    const x = i % W;
    const y = (i - x) / W;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  x0 -= 2;
  y0 -= 2;
  x1 += 2;
  y1 += 2;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = x + x0;
      const gy = y + y0;
      mask[y * w + x] = gx >= 0 && gy >= 0 && gx < W && gy < H && labels[gy * W + gx] === label ? 1 : 0;
    }
  }
  return { mask, box: [x0, y0, x1, y1] };
}

/**
 * Each region's flat colour (median CIELAB of its inside). With `opaque`,
 * only its opaque inside counts, when it has one.
 */
export function flatColours(lab: Float32Array, labels: Int32Array, W: number, H: number, ids: number[], opaque?: Uint8Array): Map<number, Lab3> {
  const out = new Map<number, Lab3>();
  for (const l of ids) {
    const r = regionMask(labels, W, H, l);
    if (!r) continue;
    const [x0, y0, x1, y1] = r.box;
    const w = x1 - x0 + 1;
    let mask = r.mask;
    if (opaque) {
      const solid = new Uint8Array(mask.length);
      let n = 0;
      for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const x = (i % w) + x0;
        const y = Math.floor(i / w) + y0;
        if (opaque[y * W + x]) {
          solid[i] = 1;
          n++;
        }
      }
      if (n) mask = solid;
    }
    out.set(l, flatLab(mask, w, y1 - y0 + 1, x0, y0, W, lab));
  }
  return out;
}

/** Each region as a piece: flat colour, stroke width, skeleton ends (spurs pruned), box and elongation. */
export function pieces(lab: Float32Array, labels: Int32Array, W: number, H: number, ids: number[]): Map<number, Piece> {
  const out = new Map<number, Piece>();
  for (const l of ids) {
    const r = regionMask(labels, W, H, l);
    if (!r) continue;
    const { mask, box } = r;
    const [x0, y0, x1, y1] = box;
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const inv = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) inv[i] = mask[i] ? 0 : 1;
    const dt = distanceTransform(inv, w, h);
    const colour = flatLab(mask, w, h, x0, y0, W, lab);
    const sk = thin(mask, w, h);
    // Width: the median of twice the distance to the outline along the
    // skeleton, leaving out isolated skeleton dots (the skeletons of stray
    // pixels, which would pull it down to 2).
    const skW: number[] = [];
    for (let i = 0; i < w * h; i++) if (sk[i] && neighbours(sk, w, h, i).length) skW.push(2 * dt[i]!);
    const width = skW.length ? median(skW) : 1;
    for (let round = 0; round < 3; round++) {
      let pruned = false;
      for (let i = 0; i < w * h; i++) {
        if (!sk[i] || !isEnd(sk, w, h, i)) continue;
        const { path, junction } = walk(sk, w, h, i, Math.ceil(JOIN.PRUNE * width));
        if (junction) {
          for (const j of path.slice(0, -1)) sk[j] = 0;
          pruned = true;
        }
      }
      if (!pruned) break;
    }
    const ends: End[] = [];
    const back = Math.max(14, Math.round(JOIN.BACK * width));
    for (let i = 0; i < w * h; i++) {
      if (!sk[i] || !isEnd(sk, w, h, i)) continue;
      const { path } = walk(sk, w, h, i, Math.max(back, 6 * width));
      if (path.length < Math.min(back, 10)) continue;
      const pts: Vec[] = path.map((j) => [(j % w) + x0, Math.floor(j / w) + y0]);
      // Direction: the principal axis of the stretch just behind the end,
      // skipping the last 0.75 widths (a slanted cut bends the skeleton
      // toward its sharp corner), pointing out of the end.
      const skip = path.length >= back + Math.round(0.75 * width) ? Math.round(0.75 * width) : 0;
      const near = pts.slice(skip, skip + back);
      let mx = 0;
      let my = 0;
      for (const [x, y] of near) {
        mx += x;
        my += y;
      }
      mx /= near.length;
      my /= near.length;
      let sxx = 0;
      let syy = 0;
      let sxy = 0;
      for (const [x, y] of near) {
        sxx += (x - mx) ** 2;
        syy += (y - my) ** 2;
        sxy += (x - mx) * (y - my);
      }
      const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      let d: Vec = [Math.cos(th), Math.sin(th)];
      const [ex, ey] = pts[0]!;
      if ((ex - mx) * d[0] + (ey - my) * d[1] < 0) d = [-d[0], -d[1]];
      const endWidth = 2 * sortedNumbers(path.slice(0, back).map((j) => dt[j]!))[Math.min(back, path.length) >> 1]!;
      // The end point: on the fitted line, level with the skeleton's end, plus the half-width there.
      const along = (ex - mx) * d[0] + (ey - my) * d[1] + dt[i]!;
      // A circle only where the skeleton curves: Kåsa's fit returns a circle
      // for a straight stretch too, often with more error than a line, and
      // an arc join would read such an end as part of a ring.
      const circle = circleFit(pts);
      const curved = circle && circle.rms * JOIN.CURVED <= lineRms(pts) ? circle : null;
      ends.push({ piece: l, p: [mx + d[0] * along, my + d[1] * along], d, width: endWidth, circle: curved });
    }
    // Elongation: the square root of the ratio of the pixel spread's two axes.
    let n = 0;
    let mxp = 0;
    let myp = 0;
    for (let i = 0; i < w * h; i++) {
      if (!mask[i]) continue;
      n++;
      mxp += i % w;
      myp += Math.floor(i / w);
    }
    mxp /= n;
    myp /= n;
    let cxx = 0;
    let cyy = 0;
    let cxy = 0;
    for (let i = 0; i < w * h; i++) {
      if (!mask[i]) continue;
      const dx = (i % w) - mxp;
      const dy = Math.floor(i / w) - myp;
      cxx += dx * dx;
      cyy += dy * dy;
      cxy += dx * dy;
    }
    const tr = (cxx + cyy) / 2;
    const det = Math.sqrt(((cxx - cyy) / 2) ** 2 + cxy * cxy);
    const aspect = Math.sqrt((tr + det) / Math.max(1e-9, tr - det));
    out.set(l, { id: l, lab: colour, width, ends, box, aspect });
  }
  return out;
}

/** Pixels inside outlines a region closes (its holes). */
function holes(labels: Int32Array, W: number, H: number, l: number, box: Piece['box']): Set<number> {
  const [x0, y0, x1, y1] = box;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const free = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = x + x0;
      const gy = y + y0;
      free[y * w + x] = gx >= 0 && gy >= 0 && gx < W && gy < H && labels[gy * W + gx] === l ? 0 : 1;
    }
  }
  const cl = components(free, w, h, false).labels;
  const touches = new Set<number>();
  for (let x = 0; x < w; x++) {
    touches.add(cl[x]!);
    touches.add(cl[(h - 1) * w + x]!);
  }
  for (let y = 0; y < h; y++) {
    touches.add(cl[y * w]!);
    touches.add(cl[y * w + w - 1]!);
  }
  const s = new Set<number>();
  for (let i = 0; i < w * h; i++) {
    if (!cl[i] || touches.has(cl[i]!)) continue;
    const x = i % w;
    const y = (i - x) / w;
    s.add((y + y0) * W + x + x0);
  }
  return s;
}

/** Labels along a polyline, sampled every px. */
function bridgeCounts(labels: Int32Array, W: number, H: number, pts: Vec[]): { counts: Map<number, number>; n: number } {
  const counts = new Map<number, number>();
  let n = 0;
  for (let k = 1; k < pts.length; k++) {
    const [ax, ay] = pts[k - 1]!;
    const [bx, by] = pts[k]!;
    const L = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)));
    for (let s = 0; s < L; s++) {
      const x = Math.round(ax + ((bx - ax) * s) / L);
      const y = Math.round(ay + ((by - ay) * s) / L);
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const l = labels[y * W + x]!;
      counts.set(l, (counts.get(l) ?? 0) + 1);
      n++;
    }
  }
  return { counts, n };
}

interface Judged {
  ok: boolean;
  occluders: number[];
  mainOccluder: number | undefined;
}

type SameColour = (a: number, b: number) => boolean;
type Crosses = (c: number, mid: Vec, strokeDir: Vec, width: number, facePx?: number[]) => boolean;
type LinedUp = (A: End, B: End, width: number) => boolean;

/** Each piece's pixels, as indices. */
function piecePixels(labels: Int32Array, P: Map<number, Piece>): Map<number, number[]> {
  const px = new Map<number, number[]>();
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i]!;
    if (!l || !P.has(l)) continue;
    let list = px.get(l);
    if (!list) px.set(l, (list = []));
    list.push(i);
  }
  return px;
}

/** One key for a pair of labels, whichever order they come in. */
const pairKey = (a: number, b: number) => (a < b ? a * 65536 + b : b * 65536 + a);

/** The pairs of labels that touch, side by side, as pairKey keys; background (0) left out. */
function touchingPairs(labels: Int32Array, W: number, H: number): Set<number> {
  const out = new Set<number>();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const a = labels[i]!;
      if (!a) continue;
      const r = x + 1 < W ? labels[i + 1]! : 0;
      const d = y + 1 < H ? labels[i + W]! : 0;
      if (r && r !== a) out.add(pairKey(a, r));
      if (d && d !== a) out.add(pairKey(a, d));
    }
  }
  return out;
}

/** Every candidate join between the pieces of `ids`, each with whether it holds. */
export function findJoins(lab: Float32Array, labels: Int32Array, W: number, H: number, ids: number[]): { pieces: Map<number, Piece>; joins: Join[] } {
  const P = pieces(lab, labels, W, H, ids);
  const px = piecePixels(labels, P);
  const sameCache = new Map<number, boolean>();
  const same: SameColour = (a, b) => {
    const key = a * 65536 + b;
    let v = sameCache.get(key);
    if (v === undefined) sameCache.set(key, (v = labDE(P.get(a)!.lab, P.get(b)!.lab) <= JOIN.COLOUR_DE));
    return v;
  };
  const holeCache = new Map<number, Set<number>>();
  const holesOf = (k: number) => {
    let s = holeCache.get(k);
    if (!s) holeCache.set(k, (s = holes(labels, W, H, k, P.get(k)!.box)));
    return s;
  };
  // A shape of another colour than `colourOf` on (x, y), or closing an outline around it.
  const coveredBy = (x: number, y: number, colourOf: number): number => {
    const i = Math.round(y) * W + Math.round(x);
    const l = labels[i]!;
    if (l && P.has(l) && !same(l, colourOf)) return l;
    for (const [k, pc] of P) {
      if (same(k, colourOf)) continue;
      const [x0, y0, x1, y1] = pc.box;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      if (holesOf(k).has(i)) return k;
    }
    return 0;
  };
  const judge = (A: End, B: End, pts: Vec[]): Judged => {
    const { counts, n } = bridgeCounts(labels, W, H, pts);
    let occ = 0;
    let block = 0;
    const occluders = new Map<number, number>();
    for (const [l, c] of counts) {
      if (!l || l === A.piece || l === B.piece || !P.has(l)) continue;
      if (same(l, A.piece)) block += c;
      else {
        occ += c;
        occluders.set(l, c);
      }
    }
    const mainOccluder = [...occluders].sort((p, q) => q[1] - p[1])[0]?.[0];
    return { ok: occ / n >= JOIN.OCCLUDER && block / n <= JOIN.BLOCKER, occluders: [...occluders.keys()], mainOccluder };
  };
  // Distance to C's colour family: C and every piece of its colour.
  const famCache = new Map<number, Float64Array>();
  const famDist = (c: number) => {
    let d = famCache.get(c);
    if (!d) {
      // Which pieces are of C's colour, once per piece rather than per pixel.
      const family = new Set<number>();
      for (const k of P.keys()) if (same(k, c)) family.add(k);
      const m = new Uint8Array(W * H);
      for (let i = 0; i < W * H; i++) if (labels[i] && family.has(labels[i]!)) m[i] = 1;
      famCache.set(c, (d = distanceTransform(m, W, H)));
    }
    return d;
  };
  // Does C cross the stroke at `mid`: C itself runs across the stroke there,
  // where it has a direction, and its family runs on past the stroke on both
  // sides, along the family's direction there. A shape running alongside
  // the stroke, such as a field between two stripes, doesn't cross it.
  const crosses: Crosses = (c, mid, strokeDir, wd, facePx) => {
    const fd = famDist(c);
    const R = Math.max(30, 1.5 * wd);
    let mx = 0;
    let my = 0;
    const pts: Vec[] = [];
    const own: Vec[] = [];
    for (let y = Math.max(0, Math.floor(mid[1] - R)); y <= Math.min(H - 1, mid[1] + R); y++) {
      for (let x = Math.max(0, Math.floor(mid[0] - R)); x <= Math.min(W - 1, mid[0] + R); x++) {
        if (fd[y * W + x] !== 0 || Math.hypot(x - mid[0], y - mid[1]) > R) continue;
        pts.push([x, y]);
        if (labels[y * W + x] === c) own.push([x, y]);
        mx += x;
        my += y;
      }
    }
    if (pts.length < 10) return false;
    const ownAxis = principalAxis(own);
    if (ownAxis && ownAxis.ratio >= JOIN.ELONGATED && lineAngle(ownAxis.d, strokeDir) < JOIN.CROSS_DEG) return false;
    mx /= pts.length;
    my /= pts.length;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (const [x, y] of pts) {
      sxx += (x - mx) ** 2;
      syy += (y - my) ** 2;
      sxy += (x - mx) * (y - my);
    }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const dc: Vec = [Math.cos(th), Math.sin(th)];
    const sin = Math.abs(strokeDir[0] * dc[1] - strokeDir[1] * dc[0]);
    // How far the stroke reaches along C: from its cut faces when known, else its width.
    let lo = -wd / 2 / Math.max(0.3, sin);
    let hi = -lo;
    if (facePx && facePx.length) {
      const t = facePx.map((i) => ((i % W) - mid[0]) * dc[0] + (Math.floor(i / W) - mid[1]) * dc[1]).sort((p, q) => p - q);
      lo = t[Math.floor(0.05 * t.length)]!;
      hi = t[Math.floor(0.95 * t.length)]!;
    }
    const e = Math.max(6, 0.25 * wd);
    const at = (t: number) => {
      const x = Math.round(mid[0] + t * dc[0]);
      const y = Math.round(mid[1] + t * dc[1]);
      return x < 0 || y < 0 || x >= W || y >= H ? Infinity : fd[y * W + x]!;
    };
    return at(hi + e) <= JOIN.MARGIN && at(lo - e) <= JOIN.MARGIN;
  };
  // Share of a stroke's hidden run, end to corner, that C's family covers or encloses.
  const hidden = (c: number, E: End, t: number) => {
    const fd = famDist(c);
    const hs = holesOf(c);
    const perp: Vec = [-E.d[1], E.d[0]];
    let n = 0;
    let cov = 0;
    for (let s = 0; s <= t; s += 2) {
      for (const o of [-0.35, 0, 0.35]) {
        const x = Math.round(E.p[0] + s * E.d[0] + o * E.width * perp[0]);
        const y = Math.round(E.p[1] + s * E.d[1] + o * E.width * perp[1]);
        n++;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = y * W + x;
        if (fd[i] === 0 || hs.has(i)) cov++;
      }
    }
    return n ? cov / n : 0;
  };
  // A piece's pixels within r of a point.
  const nearPx = (piece: number, at: Vec, r: number): Vec[] => {
    const out: Vec[] = [];
    for (const i of px.get(piece)!) {
      const x = i % W;
      const y = (i - x) / W;
      if (Math.hypot(x - at[0], y - at[1]) <= r) out.push([x, y]);
    }
    return out;
  };
  // The middle of some points across direction u: halfway between their 5th and 95th percentiles.
  const middle = (pts: Vec[], u: Vec) => {
    const v = sortedNumbers(pts.map(([x, y]) => x * u[0] + y * u[1]));
    return (v[Math.floor(0.05 * v.length)]! + v[Math.floor(0.95 * v.length)]!) / 2;
  };
  // Where E's piece runs in a direction near E, F's piece lies on its line:
  // across that direction, the middle of F's piece within a width of F is at
  // most LATERAL widths from the middle of E's piece within CUT_REACH widths
  // of E, plus a tenth of the distance between the ends, as a straight
  // join's end lines must pass.
  // A slanted cut bends a skeleton end toward its sharp corner, so the end's
  // own direction can point at the next stripe over; the direction E's
  // pixels within CUT_REACH widths are narrowest across says where the
  // stroke runs, since every pixel of a straight stroke lies in its band,
  // whatever cuts its outline. The width is the pieces' stroke width when
  // that is more than the ends' (a slanted cut also narrows a skeleton end).
  const onLine = (E: End, F: End, endWidth: number): boolean => {
    const wd = Math.max(endWidth, P.get(E.piece)!.width, P.get(F.piece)!.width);
    const e = nearPx(E.piece, E.p, JOIN.CUT_REACH * wd);
    const run = narrowest(e);
    if (!run || run.length < JOIN.RUNS * run.width) return true;
    const u: Vec = [-run.d[1], run.d[0]];
    const f = nearPx(F.piece, F.p, wd);
    if (f.length < 10) return true;
    const L = Math.hypot(F.p[0] - E.p[0], F.p[1] - E.p[1]);
    return Math.abs(middle(e, u) - middle(f, u)) <= JOIN.LATERAL * wd + 0.1 * L;
  };
  const linedUp: LinedUp = (A, B, wd) => onLine(A, B, wd) && onLine(B, A, wd);

  const ends = [...P.values()].flatMap((p) => p.ends);
  const joins: Join[] = [];
  for (let a = 0; a < ends.length; a++) {
    for (let b = a + 1; b < ends.length; b++) {
      const A = ends[a]!;
      const B = ends[b]!;
      if (A.piece === B.piece || !same(A.piece, B.piece)) continue;
      if (Math.max(A.width, B.width) / Math.max(1, Math.min(A.width, B.width)) > JOIN.WIDTH_RATIO) continue;
      const wd = Math.max(A.width, B.width);
      const v: Vec = [B.p[0] - A.p[0], B.p[1] - A.p[1]];
      const L = Math.hypot(v[0], v[1]);
      // Straight: the ends point at each other, each ahead of the other, and
      // each one's line passes close to the other end.
      const ahead = v[0] * A.d[0] + v[1] * A.d[1] > -0.5 * wd && -(v[0] * B.d[0] + v[1] * B.d[1]) > -0.5 * wd;
      if (L <= 2 * JOIN.REACH && ahead && angle(A.d, [-B.d[0], -B.d[1]]) <= JOIN.STRAIGHT_DEG) {
        const latA = Math.abs(A.d[0] * v[1] - A.d[1] * v[0]);
        const latB = Math.abs(B.d[0] * v[1] - B.d[1] * v[0]);
        if (latA <= JOIN.LATERAL * wd + 0.1 * L && latB <= JOIN.LATERAL * wd + 0.1 * L) {
          const j = judge(A, B, [A.p, B.p]);
          if (j.ok) j.ok = crosses(j.mainOccluder!, [(A.p[0] + B.p[0]) / 2, (A.p[1] + B.p[1]) / 2], [v[0] / L, v[1] / L], wd);
          if (j.ok) j.ok = linedUp(A, B, wd);
          joins.push({ type: 'straight', a: A, b: B, ok: j.ok, occluders: j.occluders });
          continue;
        }
      }
      // Corner.
      const den = A.d[0] * B.d[1] - A.d[1] * B.d[0];
      if (Math.abs(den) > 1e-6) {
        const tA = (v[0] * B.d[1] - v[1] * B.d[0]) / den;
        const tB = (v[0] * A.d[1] - v[1] * A.d[0]) / den;
        const meet = 180 - angle(A.d, B.d);
        if (tA > 0 && tB > 0 && tA <= JOIN.REACH && tB <= JOIN.REACH && meet >= JOIN.CORNER_DEG && meet <= 180 - JOIN.CORNER_DEG) {
          const X: Vec = [A.p[0] + tA * A.d[0], A.p[1] + tA * A.d[1]];
          const cov = X[0] >= 0 && X[1] >= 0 && X[0] < W && X[1] < H ? coveredBy(X[0], X[1], A.piece) : 0;
          if (cov) {
            const j = judge(A, B, [A.p, X, B.p]);
            if (Math.min(hidden(cov, A, tA), hidden(cov, B, tB)) < JOIN.HIDDEN) j.ok = false;
            joins.push({ type: 'corner', a: A, b: B, ok: j.ok, occluders: j.occluders });
            if (j.ok) continue;
          }
        }
      }
      // Arc.
      for (const [E, F] of [
        [A, B],
        [B, A],
      ] as [End, End][]) {
        const c = E.circle;
        if (!c || c.rms > JOIN.ARC_FIT * wd || c.R < 3 * wd || c.R > 3000) continue;
        if (Math.abs(Math.hypot(F.p[0] - c.cx, F.p[1] - c.cy) - c.R) > JOIN.ARC_RADIAL * wd) continue;
        // The sweep from E to F in E's direction, and the tangent at F.
        const aE = Math.atan2(E.p[1] - c.cy, E.p[0] - c.cx);
        const aF = Math.atan2(F.p[1] - c.cy, F.p[0] - c.cx);
        const sense = -Math.sin(aE) * E.d[0] + Math.cos(aE) * E.d[1] >= 0 ? 1 : -1;
        let sweep = sense * (aF - aE);
        while (sweep < 0) sweep += 2 * Math.PI;
        while (sweep >= 2 * Math.PI) sweep -= 2 * Math.PI;
        if (deg(sweep) > JOIN.ARC_SWEEP) continue;
        const backToE: Vec = [Math.sin(aF) * sense, -Math.cos(aF) * sense];
        if (angle(F.d, backToE) > JOIN.ARC_DEG) continue;
        const pts: Vec[] = [];
        for (let s = 0; s <= 40; s++) {
          const t = aE + (sense * sweep * s) / 40;
          pts.push([c.cx + c.R * Math.cos(t), c.cy + c.R * Math.sin(t)]);
        }
        const j = judge(A, B, pts);
        joins.push({ type: 'arc', a: E, b: F, ok: j.ok, occluders: j.occluders });
        break;
      }
    }
  }
  joins.push(...stubJoins(W, P, px, ends, same, judge, crosses, linedUp));
  joins.push(...cutFaces(labels, W, H, P, px, same, crosses, linedUp));
  // Pieces that touch were parted by an edge between them, not cut apart by
  // another shape: they are two shapes, however alike their colours.
  const touching = touchingPairs(labels, W, H);
  for (const j of joins) if (j.ok && touching.has(pairKey(j.a.piece, j.b.piece))) j.ok = false;
  return { pieces: P, joins };
}

/**
 * Stubs: a piece less than twice as long as it is wide, or one whose skeleton
 * gives no end (a short, blocky foot of a stroke that a band cuts off, whose
 * short skeleton noise breaks or tilts), met by another piece's end line.
 * Its width across that line stands in for an end's; every other test is the
 * straight join's.
 */
function stubJoins(
  W: number,
  P: Map<number, Piece>,
  px: Map<number, number[]>,
  ends: End[],
  same: SameColour,
  judge: (A: End, B: End, pts: Vec[]) => Judged,
  crosses: Crosses,
  linedUp: LinedUp,
): Join[] {
  const out: Join[] = [];
  for (const B of P.values()) {
    if (B.ends.length && B.aspect >= JOIN.STUB_ASPECT) continue;
    const bid = B.id;
    const bpx = px.get(bid)!;
    if (bpx.length < 10) continue;
    for (const A of ends) {
      if (A.piece === bid || !same(A.piece, bid)) continue;
      const ts: number[] = [];
      const ls: number[] = [];
      let ahead = 0;
      for (const i of bpx) {
        const vx = (i % W) - A.p[0];
        const vy = Math.floor(i / W) - A.p[1];
        const t = vx * A.d[0] + vy * A.d[1];
        if (t > 0) ahead++;
        ts.push(t);
        ls.push(-vx * A.d[1] + vy * A.d[0]);
      }
      if (ahead < 0.9 * bpx.length) continue;
      const sl = sortedNumbers(ls);
      const lo = sl[Math.floor(0.05 * sl.length)]!;
      const hi = sl[Math.floor(0.95 * sl.length)]!;
      const wB = hi - lo;
      const mid = (lo + hi) / 2;
      const wd = Math.max(A.width, wB);
      if (wd / Math.max(1, Math.min(A.width, wB)) > JOIN.WIDTH_RATIO || Math.abs(mid) > JOIN.LATERAL * wd) continue;
      // The stub's face: the 5th percentile of its distance along the line,
      // over its central half (noise pixels can stick out ahead of it).
      const central: number[] = [];
      for (let k = 0; k < ts.length; k++) if (Math.abs(ls[k]! - mid) <= wB / 4) central.push(ts[k]!);
      if (central.length < 10) continue;
      const L = sortedNumbers(central)[Math.floor(0.05 * central.length)]!;
      if (!(L <= 2 * JOIN.REACH)) continue;
      // Its end: the middle of that face.
      const Bend: End = {
        piece: bid,
        p: [A.p[0] + L * A.d[0] - mid * A.d[1], A.p[1] + L * A.d[1] + mid * A.d[0]],
        d: [-A.d[0], -A.d[1]],
        width: wB,
        circle: null,
      };
      const j = judge(A, Bend, [A.p, Bend.p]);
      if (j.ok) j.ok = crosses(j.mainOccluder!, [(A.p[0] + Bend.p[0]) / 2, (A.p[1] + Bend.p[1]) / 2], A.d, wd);
      if (j.ok) j.ok = linedUp(A, Bend, wd);
      out.push({ type: 'straight', a: A, b: Bend, ok: j.ok, occluders: j.occluders });
    }
  }
  return out;
}

/**
 * Cut faces: two pieces of one colour that each meet one other shape C (or
 * its knockout margin) with a face about one stroke wide, on opposite sides
 * of C, lined up across it, with nothing between them but C and narrow
 * margins: a stroke that C crosses, however short the pieces are.
 */
function cutFaces(
  labels: Int32Array,
  W: number,
  H: number,
  P: Map<number, Piece>,
  px: Map<number, number[]>,
  same: SameColour,
  crosses: Crosses,
  linedUp: LinedUp,
): Join[] {
  // Whether a pixel is within MARGIN of piece c: a distance transform over
  // c's box grown by MARGIN + 1, since no pixel outside it is that close.
  const nearCache = new Map<number, (i: number) => boolean>();
  const nearTo = (c: number) => {
    let near = nearCache.get(c);
    if (!near) {
      const g = JOIN.MARGIN + 1;
      const [bx0, by0, bx1, by1] = P.get(c)!.box;
      const x0 = Math.max(0, bx0 - g);
      const y0 = Math.max(0, by0 - g);
      const ww = Math.min(W - 1, bx1 + g) - x0 + 1;
      const hh = Math.min(H - 1, by1 + g) - y0 + 1;
      const m = new Uint8Array(ww * hh);
      for (const i of px.get(c)!) m[(Math.floor(i / W) - y0) * ww + (i % W) - x0] = 1;
      const d = distanceTransform(m, ww, hh);
      near = (i: number) => {
        const x = (i % W) - x0;
        const y = Math.floor(i / W) - y0;
        return x >= 0 && y >= 0 && x < ww && y < hh && d[y * ww + x]! <= JOIN.MARGIN;
      };
      nearCache.set(c, near);
    }
    return near;
  };
  // Pieces whose boxes are more than MARGIN apart have no pixels within MARGIN of each other.
  const apart = (p: Piece, q: Piece) => {
    const [a0, b0, a1, b1] = p.box;
    const [c0, d0, c1, d1] = q.box;
    return c0 - a1 > JOIN.MARGIN || a0 - c1 > JOIN.MARGIN || d0 - b1 > JOIN.MARGIN || b0 - d1 > JOIN.MARGIN;
  };
  const ids = [...P.keys()];
  const out: Join[] = [];
  for (let a = 0; a < ids.length; a++) {
    for (let b = a + 1; b < ids.length; b++) {
      const A = P.get(ids[a]!)!;
      const B = P.get(ids[b]!)!;
      if (!same(A.id, B.id)) continue;
      if (Math.max(A.width, B.width) / Math.max(1, Math.min(A.width, B.width)) > JOIN.WIDTH_RATIO) continue;
      for (const c of ids) {
        if (c === A.id || c === B.id || same(c, A.id)) continue;
        // A face needs pixels within MARGIN of C: skip C when either piece has none (as the zone check below would).
        const C = P.get(c)!;
        if ((apart(A, C) && A.width > 0) || (apart(B, C) && B.width > 0)) continue;
        const near = nearTo(c);
        const zA = px.get(A.id)!.filter(near);
        const zB = px.get(B.id)!.filter(near);
        if (zA.length < 2 * A.width || zB.length < 2 * B.width) continue;
        const centre = (z: number[]): Vec => {
          let x = 0;
          let y = 0;
          for (const i of z) {
            x += i % W;
            y += Math.floor(i / W);
          }
          return [x / z.length, y / z.length];
        };
        const cA = centre(zA);
        const cB = centre(zB);
        const D = Math.hypot(cB[0] - cA[0], cB[1] - cA[1]);
        if (D < 1) continue;
        const n: Vec = [(cB[0] - cA[0]) / D, (cB[1] - cA[1]) / D];
        const u: Vec = [-n[1], n[0]];
        // What lies between the faces.
        const { counts, n: total } = bridgeCounts(labels, W, H, [cA, cB]);
        let onC = 0;
        let bg = 0;
        let block = 0;
        for (const [l, k] of counts) {
          if (l === c) onC += k;
          else if (!l) bg += k;
          else if (l !== A.id && l !== B.id && P.has(l) && same(l, A.id)) block += k;
        }
        if (onC / total < 0.3 || block / total > JOIN.BLOCKER || bg > 2 * JOIN.MARGIN + 4) continue;
        // Faces: each zone's spread across n, lined up and about a stroke wide.
        const span = (z: number[]): Vec => {
          const v = z.map((i) => (i % W) * u[0] + Math.floor(i / W) * u[1]).sort((p, q) => p - q);
          return [v[Math.floor(0.05 * v.length)]!, v[Math.floor(0.95 * v.length)]!];
        };
        const fA = span(zA);
        const fB = span(zB);
        const lenA = fA[1] - fA[0];
        const lenB = fB[1] - fB[0];
        const overlap = Math.min(fA[1], fB[1]) - Math.max(fA[0], fB[0]);
        const faceOk = (len: number, X: Piece) => len >= 0.5 * X.width && len <= 2 * X.width + JOIN.MARGIN;
        // Each piece, where it has a direction near its face, runs on along
        // the line between the faces: two strokes that only pass on either
        // side of C, each meeting it along its length, are not one stroke C cuts.
        const runsOn = (X: Piece, at: Vec) => {
          const R = JOIN.CUT_REACH * X.width;
          const near: Vec[] = [];
          for (const i of px.get(X.id)!) {
            const x = i % W;
            const y = (i - x) / W;
            if (Math.hypot(x - at[0], y - at[1]) <= R) near.push([x, y]);
          }
          const a = principalAxis(near);
          return !a || a.ratio < JOIN.ELONGATED || lineAngle(a.d, n) <= JOIN.CUT_DEG;
        };
        const a: End = { piece: A.id, p: cA, d: n, width: A.width, circle: null };
        const b: End = { piece: B.id, p: cB, d: [-n[0], -n[1]], width: B.width, circle: null };
        const wd = Math.max(A.width, B.width);
        let ok = overlap >= 0.5 * Math.min(lenA, lenB) && faceOk(lenA, A) && faceOk(lenB, B) && runsOn(A, cA) && runsOn(B, cB);
        if (ok) ok = crosses(c, [(cA[0] + cB[0]) / 2, (cA[1] + cB[1]) / 2], n, wd, zA.concat(zB));
        if (ok) ok = linedUp(a, b, wd);
        out.push({ type: 'cut', a, b, ok, occluders: [c] });
      }
    }
  }
  return out;
}

/** A see-through patch: pixels of shape `over` that are the band `band` seen over it. */
export interface Patch {
  band: number;
  over: number;
  pixels: Set<number>;
}

/** Whether `p` lies between colours `from` and `to`: away from `from`, near the line to `to`, 10–90% along it. */
function mixed(p: Lab3, from: Lab3, to: Lab3): { mixed: boolean; t: number } {
  if (labDE(p, from) <= JOIN.MIX_DE) return { mixed: false, t: 0 };
  const e = [to[0] - from[0], to[1] - from[1], to[2] - from[2]] as Lab3;
  const q = [p[0] - from[0], p[1] - from[1], p[2] - from[2]] as Lab3;
  const t = (q[0] * e[0] + q[1] * e[1] + q[2] * e[2]) / (e[0] ** 2 + e[1] ** 2 + e[2] ** 2);
  const perp = Math.hypot(q[0] - t * e[0], q[1] - t * e[1], q[2] - t * e[2]);
  return { mixed: t > 0.1 && t < 0.9 && perp <= JOIN.MIX_PERP, t };
}

/**
 * See-through patches: for each straight or cut join that holds, the crossed
 * shape's pixels in the corridor (the bridge, as wide as the band). When over
 * MIX_SHARE of them are a mix of the two colours, the run of mixed pixels of
 * that shape that reaches from one band piece to the other is the band seen
 * over it.
 */
export function seeThrough(lab: Float32Array, labels: Int32Array, W: number, H: number, P: Map<number, Piece>, joins: Join[]): Patch[] {
  const out: Patch[] = [];
  const at = (i: number): Lab3 => [lab[i * 3]!, lab[i * 3 + 1]!, lab[i * 3 + 2]!];
  for (const f of joins) {
    if ((f.type !== 'straight' && f.type !== 'cut') || !f.ok) continue;
    const band = P.get(f.a.piece)!;
    for (const c of f.occluders) {
      const C = P.get(c)!;
      const isMix = (i: number) => mixed(at(i), C.lab, band.lab).mixed;
      const [ax, ay] = f.a.p;
      const [bx, by] = f.b.p;
      const L = Math.hypot(bx - ax, by - ay);
      const ux = (bx - ax) / L;
      const uy = (by - ay) / L;
      const half = Math.max(f.a.width, f.b.width) / 2;
      let inC = 0;
      const seeds: number[] = [];
      for (let y = Math.floor(Math.min(ay, by) - half - 2); y <= Math.max(ay, by) + half + 2; y++) {
        for (let x = Math.floor(Math.min(ax, bx) - half - 2); x <= Math.max(ax, bx) + half + 2; x++) {
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const s = (x - ax) * ux + (y - ay) * uy;
          const d = Math.abs(-(x - ax) * uy + (y - ay) * ux);
          if (s < 0 || s > L || d > half) continue;
          const i = y * W + x;
          if (labels[i] !== c) continue;
          inC++;
          if (isMix(i)) seeds.push(i);
        }
      }
      if (!inC || seeds.length / inC < JOIN.MIX_SHARE) continue;
      // Grow through C's mixed pixels; keep the largest run touching both band pieces.
      const seen = new Set<number>();
      let best: Set<number> | null = null;
      for (const s0 of seeds) {
        if (seen.has(s0)) continue;
        const comp = new Set([s0]);
        const stack = [s0];
        let touchA = false;
        let touchB = false;
        seen.add(s0);
        while (stack.length) {
          const i = stack.pop()!;
          const x = i % W;
          const y = (i - x) / W;
          for (const [dx, dy] of N4) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const j = ny * W + nx;
            if (labels[j] === f.a.piece) touchA = true;
            if (labels[j] === f.b.piece) touchB = true;
            if (seen.has(j) || labels[j] !== c || !isMix(j)) continue;
            seen.add(j);
            comp.add(j);
            stack.push(j);
          }
        }
        if (touchA && touchB && (!best || comp.size > best.size)) best = comp;
      }
      if (best) out.push({ band: f.a.piece, over: c, pixels: best });
    }
  }
  return out;
}

/**
 * A see-through patch that the split left as a region of its own: its flat
 * colour is mixed between the colours of two shapes (seeThrough's test) and it
 * touches at least two pieces of each. It goes to the pieces of the colour it
 * is closer to (ties to the larger total area), and they become one region:
 * the state the split leaves at other opacities, which seeThrough then moves
 * to the other shape. Changes `labels`; returns the groups merged, each
 * merged into its first id.
 */
export function ownPatches(lab: Float32Array, labels: Int32Array, W: number, H: number, ids: number[]): number[][] {
  const colours = flatColours(lab, labels, W, H, ids);
  const touch = new Map(ids.map((i) => [i, new Set<number>()]));
  const area = new Map(ids.map((i) => [i, 0]));
  const link = (a: number, b: number) => {
    if (a && b && a !== b) {
      touch.get(a)?.add(b);
      touch.get(b)?.add(a);
    }
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const a = labels[i]!;
      if (!a) continue;
      area.set(a, (area.get(a) ?? 0) + 1);
      if (x + 1 < W) link(a, labels[i + 1]!);
      if (y + 1 < H) link(a, labels[i + W]!);
    }
  }
  const same = (u: Lab3, v: Lab3) => labDE(u, v) <= JOIN.COLOUR_DE;
  const merged: number[][] = [];
  const gone = new Set<number>();
  for (const p of ids) {
    const pc = colours.get(p);
    if (!pc || gone.has(p)) continue;
    const nb = [...touch.get(p)!].filter((q) => colours.has(q) && !gone.has(q) && !same(colours.get(q)!, pc));
    let hit: { fx: number[]; fy: number[]; dX: number; dY: number } | null = null;
    for (const x of nb) {
      for (const y of nb) {
        if (hit || x >= y) continue;
        const X = colours.get(x)!;
        const Y = colours.get(y)!;
        if (same(X, Y)) continue;
        const fx = nb.filter((q) => same(colours.get(q)!, X));
        const fy = nb.filter((q) => same(colours.get(q)!, Y));
        if (fx.length < 2 || fy.length < 2) continue;
        const dX = labDE(pc, X);
        const dY = labDE(pc, Y);
        if (dX <= JOIN.MIX_DE || dY <= JOIN.MIX_DE) continue;
        if (!mixed(pc, X, Y).mixed) continue;
        hit = { fx, fy, dX, dY };
      }
    }
    if (!hit) continue;
    const total = (f: number[]) => f.reduce((s, i) => s + area.get(i)!, 0);
    const toX = hit.dX < hit.dY || (hit.dX === hit.dY && total(hit.fx) >= total(hit.fy));
    const into = toX ? hit.fx : hit.fy;
    const keep = into[0]!;
    const group = new Set([p, ...into]);
    for (let i = 0; i < labels.length; i++) if (group.has(labels[i]!)) labels[i] = keep;
    for (const i of into) if (i !== keep) gone.add(i);
    gone.add(p);
    merged.push([keep, p, ...into.filter((i) => i !== keep)]);
  }
  return merged;
}

/**
 * Moves see-through patches to their band. The crossed shape can be left
 * with specks (noise pixels that weren't mixed enough to move): each of its
 * pieces under `minArea` px joins the neighbour it shares the most boundary
 * with. Changes `labels`.
 */
export function movePatches(labels: Int32Array, W: number, H: number, patches: Patch[], minArea: number): void {
  const over = new Set<number>();
  for (const s of patches) {
    for (const i of s.pixels) labels[i] = s.band;
    over.add(s.over);
  }
  for (const c of over) {
    const m = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) if (labels[i] === c) m[i] = 1;
    const cc = components(m, W, H, false);
    const small = new Set<number>();
    for (let k = 1; k <= cc.count; k++) if (cc.sizes[k]! < minArea) small.add(k);
    if (!small.size) continue;
    const border = new Map<number, Map<number, number>>();
    for (let i = 0; i < W * H; i++) {
      const k = cc.labels[i]!;
      if (!small.has(k)) continue;
      const x = i % W;
      const y = (i - x) / W;
      for (const [dx, dy] of N4) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const l = labels[ny * W + nx]!;
        if (l === c) continue;
        let b = border.get(k);
        if (!b) border.set(k, (b = new Map()));
        b.set(l, (b.get(l) ?? 0) + 1);
      }
    }
    const target = new Map<number, number>();
    for (const [k, b] of border) target.set(k, [...b].sort((p, q) => q[1] - p[1])[0]![0]);
    for (let i = 0; i < W * H; i++) {
      const t = target.get(cc.labels[i]!);
      if (t !== undefined && small.has(cc.labels[i]!)) labels[i] = t;
    }
  }
}

/**
 * Joins the pieces of each shape: own-region patches first, then joins, then
 * see-through patches move to their band (and joins are found again, since
 * the band's pieces now touch). Returns the labels with each joined shape
 * under one label (renumbering is the caller's).
 */
export function joinPieces(lab: Float32Array, labels: Int32Array, W: number, H: number, minArea: number): Int32Array {
  const out = Int32Array.from(labels);
  let max = 0;
  for (const l of out) if (l > max) max = l;
  const ids = Array.from({ length: max }, (_, k) => k + 1);
  const own = ownPatches(lab, out, W, H, ids);
  let { pieces: P, joins } = findJoins(lab, out, W, H, ids);
  const first = joins.filter((j) => j.ok);
  const patches = seeThrough(lab, out, W, H, P, joins);
  movePatches(out, W, H, patches, minArea);
  if (patches.length) ({ pieces: P, joins } = findJoins(lab, out, W, H, ids));
  const all = joins.filter((j) => j.ok).concat(first);
  const parent = new Int32Array(max + 1).map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  for (const group of own) for (const i of group) parent[find(i)] = find(group[0]!);
  for (const j of all) parent[find(j.a.piece)] = find(j.b.piece);
  for (let i = 0; i < out.length; i++) if (out[i]) out[i] = find(out[i]!);
  return out;
}
