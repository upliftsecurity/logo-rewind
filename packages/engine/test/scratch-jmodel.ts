// Scratch probe for the separation plan's joining model (J0-J3), not for merge.
// J0: touching pieces of one colour are one region; page colour is split into the open page and enclosed
//     page regions.
// J1: "in front" read from T junctions (a region holding about half a small
//     disc, its boundary straight across it).
// J2: each piece's end shows overlap (a) or knockout (b); the bridge crosses
//     only covers, shapes in front of both pieces, their holes, and (for b) page.
// J3: side edges carry on, end to end (tangents meet ahead inside the cover,
//     or are collinear), with the width checks.
// Switch: LR_J=j2 (J0-J2, today's continuation) or LR_J=j3 (J0-J3), with GH110_BAND=1 GH110_EDGE=1 for the
// band join as a candidate source. J2_SEE=1 also counts a see-through overlap as cover (a');
// J0_NOMERGE=1 keeps touching pieces of one colour apart. Limits read from J1_*, J2_*, J3_* (see JM).
import { components } from '../src/measure/raster-ops.ts';

type Vec = [number, number];

const num = (k: string, d: number) => (process.env[k] !== undefined ? Number(process.env[k]) : d);
export const JM = {
  /** Disc radius for the T reading, px. */
  R: num('J1_R', 8),
  /** The bar's share is within this of one half. */
  HALF: num('J1_HALF', 0.15),
  /** Share of the disc on the wrong side of the bar's best straight edge. */
  MISFIT: num('J1_MISFIT', 0.08),
  /** A stem holds at least this share of the disc. */
  STEM: num('J1_STEM', 0.05),
  /** A junction cluster longer than this (px) is an edge sliver, not a meeting point. */
  LONG: num('J1_LONG', 6),
  /** Local T readings for (a) are looked for within this many end widths of the face (at least 10 px). */
  NEAR: num('J2_NEAR', 1.5),
  /** Share of the bridge allowed on regions not allowed. */
  FOREIGN: num('J2_FOREIGN', 0.04),
  /** Same-colour third pieces on the bridge (judge's blocker). */
  BLOCKER: 0.04,
  /** Two tangents within this angle of straight on are tested as collinear, deg. */
  COLL: num('J3_COLL', 10),
  /** Sharpest turn, deg (180 - CORNER_DEG). */
  TURN: num('J3_TURN', 155),
  /** Share of an unpaired edge's course that must lie under the cover. */
  COURSE: num('J3_COURSE', 0.9),
  /** Width ratio between two two-sided ends. */
  WIDTH_RATIO: 1.6,
};
export const RADII = [5, 8, 12, 16];
/** join.ts's JOIN.MIX_SHARE. */
const SEE_SHARE = 0.25;

export interface Regions {
  R: Int32Array;
  open: number;
  max: number;
  /** The region a shape label belongs to. */
  rid: (label: number) => number;
}

/**
 * J0: each shape is a region: touching pieces of one colour (`same`) are one region, under the smallest label;
 * page colour's connected parts get ids above the labels, the frame-touching part being the open page.
 */
export function regionsOf(labels: Int32Array, W: number, H: number, same?: (a: number, b: number) => boolean): Regions {
  let max = 0;
  for (let i = 0; i < labels.length; i++) if (labels[i]! > max) max = labels[i]!;
  const m = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) m[i] = labels[i] ? 0 : 1;
  const cc = components(m, W, H, false);
  const edge = new Set<number>();
  for (let x = 0; x < W; x++) {
    edge.add(cc.labels[x]!);
    edge.add(cc.labels[(H - 1) * W + x]!);
  }
  for (let y = 0; y < H; y++) {
    edge.add(cc.labels[y * W]!);
    edge.add(cc.labels[y * W + W - 1]!);
  }
  const parent = Int32Array.from({ length: max + 1 }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  if (same && !process.env.J0_NOMERGE) {
    for (let i = 0; i < W * H; i++) {
      const a = labels[i]!;
      if (!a) continue;
      for (const j of [i % W < W - 1 ? i + 1 : -1, i + W < W * H ? i + W : -1]) {
        const b = j >= 0 ? labels[j]! : 0;
        if (!b || b === a || !same(a, b)) continue;
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
      }
    }
  }
  const open = max + 1;
  const R = new Int32Array(W * H);
  for (let i = 0; i < W * H; i++) R[i] = labels[i] ? find(labels[i]!) : edge.has(cc.labels[i]!) ? open : max + 1 + cc.labels[i]!;
  return { R, open, max, rid: (l: number) => find(l) };
}

export interface Reading {
  ids: number[];
  shares: number[];
  /** The region nearest half the disc (not the open page), its share and misfit. */
  best: number;
  bestShare: number;
  misfit: number;
  stems: number[];
  /** The bar when the reading is a T, else 0. */
  bar: number;
}
export interface Junction {
  c: Vec;
  extent: number;
  byR: Reading[];
}

function readAt(reg: Regions, W: number, H: number, c: Vec, r: number): Reading {
  const counts = new Map<number, number>();
  const pts: [number, number, number][] = [];
  for (let y = Math.ceil(c[1] - r); y <= Math.floor(c[1] + r); y++) {
    for (let x = Math.ceil(c[0] - r); x <= Math.floor(c[0] + r); x++) {
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      if ((x - c[0]) ** 2 + (y - c[1]) ** 2 > r * r) continue;
      const id = reg.R[y * W + x]!;
      pts.push([x, y, id]);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  const n = pts.length;
  const ids = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!);
  const shares = ids.map((id) => counts.get(id)! / n);
  let best = 0;
  let bestShare = 0;
  for (let k = 0; k < ids.length; k++) {
    if (ids[k] === reg.open) continue;
    if (!best || Math.abs(shares[k]! - 0.5) < Math.abs(bestShare - 0.5)) {
      best = ids[k]!;
      bestShare = shares[k]!;
    }
  }
  let misfit = 1;
  if (best) {
    let gx = 0;
    let gy = 0;
    const cnt = counts.get(best)!;
    for (const [x, y, id] of pts) {
      if (id !== best) continue;
      gx += x;
      gy += y;
    }
    gx = gx / cnt - c[0];
    gy = gy / cnt - c[1];
    const gl = Math.hypot(gx, gy);
    if (gl > 1e-6) {
      const proj = pts.map(([x, y, id]) => ({ t: ((x - c[0]) * gx + (y - c[1]) * gy) / gl, id }));
      proj.sort((a, b) => b.t - a.t);
      let wrong = 0;
      for (let k = 0; k < cnt; k++) if (proj[k]!.id !== best) wrong++;
      misfit = (2 * wrong) / n;
    }
  }
  const stems = ids.filter((id, k) => id !== best && shares[k]! >= JM.STEM);
  const bar = best && Math.abs(bestShare - 0.5) <= JM.HALF && misfit <= JM.MISFIT && stems.length >= 2 ? best : 0;
  return { ids, shares, best, bestShare, misfit, stems, bar };
}

/** J1: meeting points of three or more regions (3 x 3 windows), clustered, each read at RADII. */
export function junctions(reg: Regions, W: number, H: number): Junction[] {
  const R = reg.R;
  const mark = new Uint8Array(W * H);
  const v = new Int32Array(9);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v[k++] = R[(y + dy) * W + x + dx]!;
      let distinct = 0;
      for (let a = 0; a < 9; a++) {
        let seen = false;
        for (let b = 0; b < a; b++) if (v[b] === v[a]) seen = true;
        if (!seen) distinct++;
      }
      if (distinct >= 3) mark[y * W + x] = 1;
    }
  }
  const cc = components(mark, W, H, true);
  const sx = new Float64Array(cc.count + 1);
  const sy = new Float64Array(cc.count + 1);
  const x0 = new Float64Array(cc.count + 1).fill(Infinity);
  const x1 = new Float64Array(cc.count + 1).fill(-Infinity);
  const y0 = new Float64Array(cc.count + 1).fill(Infinity);
  const y1 = new Float64Array(cc.count + 1).fill(-Infinity);
  for (let i = 0; i < W * H; i++) {
    const k = cc.labels[i]!;
    if (!k) continue;
    const x = i % W;
    const y = (i - x) / W;
    sx[k] += x;
    sy[k] += y;
    if (x < x0[k]!) x0[k] = x;
    if (x > x1[k]!) x1[k] = x;
    if (y < y0[k]!) y0[k] = y;
    if (y > y1[k]!) y1[k] = y;
  }
  const out: Junction[] = [];
  for (let k = 1; k <= cc.count; k++) {
    const c: Vec = [sx[k]! / cc.sizes[k]!, sy[k]! / cc.sizes[k]!];
    const extent = Math.max(x1[k]! - x0[k]!, y1[k]! - y0[k]!);
    out.push({ c, extent, byR: RADII.map((r) => readAt(reg, W, H, c, r)) });
  }
  return out;
}

interface PieceLike {
  width: number;
}
interface EndLike {
  piece: number;
  p: Vec;
  width: number;
}
export interface JCtx {
  labels: Int32Array;
  W: number;
  H: number;
  P: Map<number, PieceLike>;
  px: Map<number, number[]>;
  same: (a: number, b: number) => boolean;
  holesOf: (k: number) => Set<number>;
  crosses: (c: number, mid: Vec, strokeDir: Vec, width: number) => boolean;
  mode: string;
  lab: Float32Array;
  /** Whether pixel `pix` of shape `over` is a mix of its colour and `under`'s (join.ts's see-through test). */
  seen: (pix: number, over: number, under: number) => boolean;
}
export interface Side {
  c: Vec;
  t: Vec;
  n: number;
  spread: number;
}
export interface EndInfo {
  kind: 'a' | 'b' | null;
  face: number;
  cover: number;
  pf: Vec;
  why: string;
}
export type Accept = (type: string, A: EndLike, B: EndLike, path: Vec[], dA: Vec, dB: Vec, cont: () => boolean) => boolean;

const norm = (v: Vec): Vec => {
  const l = Math.hypot(v[0], v[1]);
  return l > 1e-9 ? [v[0] / l, v[1] / l] : [0, 0];
};
const degBetween = (a: Vec, b: Vec) => (Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]))) * 180) / Math.PI;
const cross = (a: Vec, b: Vec) => a[0] * b[1] - a[1] * b[0];
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Points every px along a polyline. */
function samples(path: Vec[]): Vec[] {
  const out: Vec[] = [];
  for (let k = 1; k < path.length; k++) {
    const [ax, ay] = path[k - 1]!;
    const [bx, by] = path[k]!;
    const L = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)));
    for (let s = 0; s < L; s++) out.push([ax + ((bx - ax) * s) / L, ay + ((by - ay) * s) / L]);
  }
  if (path.length) out.push(path[path.length - 1]!);
  return out;
}

export function makeJModel(o: JCtx): { accept: Accept; junctions: Junction[]; reg: Regions } {
  const { W, H, P, px, same, holesOf, crosses } = o;
  const reg = regionsOf(o.labels, W, H, same);
  const rid = reg.rid;
  const R = reg.R;
  const isPage = (r: number) => r > reg.max;
  const J = junctions(reg, W, H);
  const ri = RADII.indexOf(JM.R);
  const reads = J.filter((j) => j.extent <= JM.LONG).map((j) => ({ c: j.c, rd: ri >= 0 ? j.byR[ri]! : readAt(reg, W, H, j.c, JM.R) }));
  const front = new Map<string, number>();
  for (const { rd } of reads) if (rd.bar) for (const s of rd.stems) front.set(`${rd.bar},${s}`, (front.get(`${rd.bar},${s}`) ?? 0) + 1);
  const inFront = (f: number, b: number) => (front.get(`${f},${b}`) ?? 0) > 0 && !(front.get(`${b},${f}`) ?? 0);
  const frontOf = (b: number) => {
    const s = new Set<number>();
    for (const k of front.keys()) {
      const [f, bb] = k.split(',').map(Number);
      if (bb === b && inFront(f!, b)) s.add(f!);
    }
    return s;
  };
  (globalThis as any).__j1?.(J, reg);
  const at = (q: Vec): number => {
    const x = Math.round(q[0]);
    const y = Math.round(q[1]);
    return x < 0 || y < 0 || x >= W || y >= H ? reg.open : R[y * W + x]!;
  };
  const idx = (q: Vec) => Math.round(q[1]) * W + Math.round(q[0]);

  // The region the end face borders, and where the central ray leaves the piece.
  const faceOf = (A: number, p: Vec, d: Vec, w: number): { X: number; pf: Vec } => {
    const perp: Vec = [-d[1], d[0]];
    const votes = new Map<number, number>();
    let pf: Vec = p;
    for (const off of [0, -0.3, 0.3]) {
      let seen = false;
      let last: Vec | null = null;
      for (let t = -2 * w; t <= 2 * w + 60; t += 0.5) {
        const q: Vec = [p[0] + t * d[0] + off * w * perp[0], p[1] + t * d[1] + off * w * perp[1]];
        const r = at(q);
        if (r === rid(A)) {
          seen = true;
          last = q;
        } else if (seen) {
          votes.set(r, (votes.get(r) ?? 0) + 1);
          if (off === 0 && last) pf = last;
          break;
        }
      }
    }
    let X = 0;
    let xn = 0;
    for (const [r, n] of votes) if (n > xn) [X, xn] = [r, n];
    return { X, pf };
  };

  const endCover = (A: number, B: number, p: Vec, d: Vec, w: number, path: Vec[]): EndInfo => {
    const { X, pf } = faceOf(A, p, d, w);
    if (!X) return { kind: null, face: 0, cover: 0, pf, why: 'no face' };
    const why: string[] = [];
    if (X !== reg.open) {
      // (a) Overlap: X is the bar of a T near this end, with A a stem; no local reading the other way.
      const rad = Math.max(10, JM.NEAR * w);
      let yes = 0;
      let no = 0;
      for (const { c, rd } of reads) {
        if (Math.hypot(c[0] - pf[0], c[1] - pf[1]) > rad || !rd.bar) continue;
        if (rd.bar === X && rd.stems.includes(rid(A))) yes++;
        if (rd.bar === rid(A) && rd.stems.includes(X)) no++;
      }
      if (yes && !no) return { kind: 'a', face: X, cover: X, pf, why: `a T${yes}` };
      why.push(`a no T(${yes}/${no})`);
      // (a') See-through: X's pixels just past the face, across the stroke, are a mix of X's colour and A's,
      // over MIX_SHARE of them (join.ts's see-through share): the stroke shows through X, so X crosses it.
      if (!isPage(X) && P.has(X) && process.env.J2_SEE) {
        const perp: Vec = [-d[1], d[0]];
        let nX = 0;
        let nMix = 0;
        for (const off of [-0.4, -0.2, 0, 0.2, 0.4]) {
          let inX = false;
          for (let t = 0; t <= 2 * w + 20; t += 1) {
            const q: Vec = [pf[0] + t * d[0] + off * w * perp[0], pf[1] + t * d[1] + off * w * perp[1]];
            const r = at(q);
            if (r === X) {
              inX = true;
              nX++;
              if (o.seen(idx(q), X, A)) nMix++;
            } else if (inX) break;
          }
        }
        if (nX && nMix / nX >= SEE_SHARE) return { kind: 'a', face: X, cover: X, pf, why: `a see-through ${nMix}/${nX}` };
        why.push(`see ${nMix}/${nX}`);
      }
    }
    if (!isPage(X)) return { kind: null, face: X, cover: 0, pf, why: why.join(' ') + ' face not page' };
    // (b) Knockout: across page colour, then a shape C.
    const S = samples(path);
    let k = 0;
    while (k < S.length && at(S[k]!) === rid(A)) k++;
    let page = 0;
    while (k < S.length && isPage(at(S[k]!))) {
      k++;
      page++;
    }
    if (k >= S.length) return { kind: null, face: X, cover: 0, pf, why: why.join(' ') + ' b no C' };
    const C = at(S[k]!);
    if (C === rid(A) || C === rid(B) || !P.has(C) || same(C, A)) return { kind: null, face: X, cover: 0, pf, why: `${why.join(' ')} b next ${C === rid(B) ? 'B' : C}` };
    let k2 = k;
    while (k2 < S.length && at(S[k2]!) === C) k2++;
    const mid = S[(k + k2 - 1) >> 1]!;
    const dir = norm([S[Math.min(k2, S.length - 1)]![0] - S[k]![0], S[Math.min(k2, S.length - 1)]![1] - S[k]![1]]);
    let touch = false;
    for (const i of px.get(A)!) {
      const x = i % W;
      const y = (i - x) / W;
      if (Math.hypot(x - pf[0], y - pf[1]) > w) continue;
      for (let dy = -1; dy <= 1 && !touch; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < W && ny < H && R[ny * W + nx] === C) touch = true;
        }
      if (touch) break;
    }
    if (touch) return { kind: null, face: X, cover: 0, pf, why: `${why.join(' ')} b C${C} touches` };
    const hs = holesOf(C);
    let inside = 0;
    const apx = px.get(A)!;
    for (const i of apx) if (hs.has(i)) inside++;
    if (inside > 0.5 * apx.length) return { kind: null, face: X, cover: 0, pf, why: `${why.join(' ')} b C${C} encloses` };
    if (!crosses(C, mid, dir[0] || dir[1] ? dir : d, w)) return { kind: null, face: X, cover: 0, pf, why: `${why.join(' ')} b C${C} not across` };
    return { kind: 'b', face: X, cover: C, pf, why: `b C${C} page ${page}` };
  };

  // J3: the side edges of an end. A's boundary pixels near pf are face pixels (bordering the cover for (a);
  // bordering page and facing d for (b)) or not. The face run is the 8-connected run of face pixels nearest pf;
  // walking from it into the other boundary pixels, up to L steps, gives the stretches that run into the face,
  // each meeting it at a corner. The end's side edges are the stretches that run toward the other piece
  // (their tangent, toward the corner, within about 100 degrees of the way to its nearest pixel), at most
  // two, nearest it.
  // Each piece's boundary pixels, for the nearest pixel of a piece to a point.
  const edgeCache = new Map<number, Vec[]>();
  const nearestOf = (piece: number, q: Vec): Vec => {
    let e = edgeCache.get(piece);
    if (!e) {
      e = [];
      for (const i of px.get(piece)!) {
        const x = i % W;
        const y = (i - x) / W;
        const rp = rid(piece);
        if (at([x + 1, y]) !== rp || at([x - 1, y]) !== rp || at([x, y + 1]) !== rp || at([x, y - 1]) !== rp) e.push([x, y]);
      }
      edgeCache.set(piece, e);
    }
    let best: Vec = q;
    let bd = Infinity;
    for (const p of e) {
      const dd = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
      if (dd < bd) [best, bd] = [p, dd];
    }
    return best;
  };
  const endSides = (A: number, pf: Vec, d: Vec, w: number, faceNbr: (r: number) => boolean, kindB: boolean, otherPiece: number) => {
    const Rn = Math.max(60, 4 * w);
    const L = Math.max(8, Math.min(w, 30));
    const face = new Set<number>();
    const other = new Set<number>();
    for (const i of px.get(A)!) {
      const x = i % W;
      const y = (i - x) / W;
      if (Math.abs(x - pf[0]) > Rn || Math.abs(y - pf[1]) > Rn || Math.hypot(x - pf[0], y - pf[1]) > Rn) continue;
      let border = false;
      let fn = false;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as Vec[]) {
        const r = at([x + dx, y + dy]);
        if (r !== rid(A)) {
          border = true;
          if (faceNbr(r)) fn = true;
        }
      }
      if (!border) continue;
      let isFace = fn;
      if (kindB && fn) {
        let nx = 0;
        let ny = 0;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            if ((dx || dy) && at([x + dx, y + dy]) !== rid(A)) {
              nx += dx;
              ny += dy;
            }
          }
        const nl = Math.hypot(nx, ny);
        isFace = nl > 1e-9 && (nx * d[0] + ny * d[1]) / nl >= 0.5;
      }
      (isFace ? face : other).add(i);
    }
    const n8 = (i: number, f: (j: number) => void) => {
      const x = i % W;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if ((!dx && !dy) || x + dx < 0 || x + dx >= W) continue;
          f(i + dy * W + dx);
        }
    };
    // The face run nearest pf.
    let seed = -1;
    let sd = Infinity;
    for (const i of face) {
      const dd = Math.hypot((i % W) - pf[0], Math.floor(i / W) - pf[1]);
      if (dd < sd) [seed, sd] = [i, dd];
    }
    if (seed < 0) return { sides: [] as Side[], nFace: 0, nRun: 0 };
    const run = new Set<number>([seed]);
    const stack = [seed];
    while (stack.length) n8(stack.pop()!, (j) => {
      if (face.has(j) && !run.has(j)) {
        run.add(j);
        stack.push(j);
      }
    });
    // Walk from the run into the other boundary pixels, up to L steps.
    const dist = new Map<number, number>();
    let frontier: number[] = [];
    for (const i of run) n8(i, (j) => {
      if (other.has(j) && !dist.has(j)) {
        dist.set(j, 1);
        frontier.push(j);
      }
    });
    for (let step = 2; step <= L && frontier.length; step++) {
      const next: number[] = [];
      for (const i of frontier) n8(i, (j) => {
        if (other.has(j) && !dist.has(j)) {
          dist.set(j, step);
          next.push(j);
        }
      });
      frontier = next;
    }
    const seen = new Set<number>();
    const found: { side: Side; dist: number }[] = [];
    for (const s0 of dist.keys()) {
      if (seen.has(s0)) continue;
      const comp: number[] = [s0];
      seen.add(s0);
      for (let k = 0; k < comp.length; k++) n8(comp[k]!, (j) => {
        if (dist.has(j) && !seen.has(j)) {
          seen.add(j);
          comp.push(j);
        }
      });
      if (comp.length < 4) continue;
      const pts: Vec[] = comp.map((i) => [i % W, Math.floor(i / W)]);
      const cpts = comp.filter((i) => dist.get(i) === 1).map((i): Vec => [i % W, Math.floor(i / W)]);
      const corner: Vec = [cpts.reduce((t, q) => t + q[0], 0) / cpts.length, cpts.reduce((t, q) => t + q[1], 0) / cpts.length];
      const side = fitSide(pts, corner);
      if (!side) continue;
      const toward = nearestOf(otherPiece, side.c);
      const u = norm([toward[0] - side.c[0], toward[1] - side.c[1]]);
      if (side.t[0] * u[0] + side.t[1] * u[1] < -0.2) continue;
      found.push({ side, dist: Math.hypot(toward[0] - side.c[0], toward[1] - side.c[1]) });
    }
    found.sort((p, q) => p.dist - q.dist);
    return { sides: found.slice(0, 2).map((f) => f.side), nFace: face.size, nRun: run.size };
  };
  // A side's tangent: the principal axis of its stretch, pointing toward the corner where it meets the face.
  const fitSide = (st: Vec[], corner: Vec): Side | null => {
    let mx = 0;
    let my = 0;
    for (const [x, y] of st) {
      mx += x;
      my += y;
    }
    mx /= st.length;
    my /= st.length;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (const [x, y] of st) {
      sxx += (x - mx) ** 2;
      syy += (y - my) ** 2;
      sxy += (x - mx) * (y - my);
    }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    let t: Vec = [Math.cos(th), Math.sin(th)];
    if ((corner[0] - mx) * t[0] + (corner[1] - my) * t[1] < 0) t = [-t[0], -t[1]];
    const al = st.map(([x, y]) => (x - mx) * t[0] + (y - my) * t[1]);
    const spread = Math.max(...al) - Math.min(...al);
    if (spread < 4) return null;
    const s = (corner[0] - mx) * t[0] + (corner[1] - my) * t[1];
    return { c: [mx + s * t[0], my + s * t[1]], t, n: st.length, spread };
  };

  const accept: Accept = (type, A, B, path, dA0, dB0, cont) => {
    const dA = norm(dA0);
    const dB = norm(dB0);
    const wA = Math.max(1, A.width, P.get(A.piece)?.width ?? 0);
    const wB = Math.max(1, B.width, P.get(B.piece)?.width ?? 0);
    const rev = [...path].reverse();
    const ea = endCover(A.piece, B.piece, A.p, dA, wA, path);
    const eb = endCover(B.piece, A.piece, B.p, dB, wB, rev);
    const rec: Record<string, unknown> = {
      type,
      a: A.piece,
      b: B.piece,
      pa: A.p.map(Math.round),
      pb: B.p.map(Math.round),
      ea: `${ea.kind ?? '-'} face ${ea.face} pf ${ea.pf.map(Math.round)} w ${Math.round(wA)} ${ea.why}`,
      eb: `${eb.kind ?? '-'} face ${eb.face} pf ${eb.pf.map(Math.round)} w ${Math.round(wB)} ${eb.why}`,
    };
    const done = (ok: boolean, why: string) => {
      rec.ok = ok;
      rec.why = why;
      (globalThis as any).__jlog?.(rec);
      return ok;
    };
    if (rid(A.piece) === rid(B.piece)) return done(false, 'touching');
    if (!ea.kind || !eb.kind) return done(false, 'J2 end');
    // The bridge crosses only covers, shapes in front of both, their holes, and page for (b).
    const allowed = new Set<number>([ea.cover, eb.cover]);
    for (const f of frontOf(rid(A.piece))) if (inFront(f, rid(B.piece))) allowed.add(f);
    const shapes = [...allowed].filter((r) => r <= reg.max);
    const pageOk = ea.kind === 'b' || eb.kind === 'b';
    const coverAt = (q: Vec, r: number) => allowed.has(r) || (pageOk && isPage(r)) || shapes.some((s) => holesOf(s).has(idx(q)));
    let n = 0;
    let block = 0;
    let foreign = 0;
    const fids = new Map<number, number>();
    for (const q of samples(path)) {
      n++;
      const r = at(q);
      if (r === rid(A.piece) || r === rid(B.piece) || coverAt(q, r)) continue;
      if (r <= reg.max && P.has(r) && same(r, A.piece)) block++;
      else {
        foreign++;
        fids.set(r, (fids.get(r) ?? 0) + 1);
      }
    }
    rec.bridge = `n ${n} block ${block} foreign ${foreign}${fids.size ? ' ' + [...fids].map(([r, c]) => `${r}:${c}`).join(',') : ''} allowed ${[...allowed].join(',')}${pageOk ? '+page' : ''}`;
    if (block / n > JM.BLOCKER) return done(false, 'block');
    if (foreign / n > JM.FOREIGN) return done(false, 'foreign');
    if (o.mode !== 'j3') return done(cont(), 'j2 cont');
    // J3.
    const faceNbrA = (r: number) => (ea.kind === 'a' ? r === ea.cover : isPage(r));
    const faceNbrB = (r: number) => (eb.kind === 'a' ? r === eb.cover : isPage(r));
    const sA = endSides(A.piece, ea.pf, dA, wA, faceNbrA, ea.kind === 'b', B.piece);
    const sB = endSides(B.piece, eb.pf, dB, wB, faceNbrB, eb.kind === 'b', A.piece);
    const fmt = (x: { sides: Side[]; nFace: number; nRun: number }) =>
      `face ${x.nFace}/${x.nRun} ` + x.sides.map((q) => `${q.c.map(Math.round)}>${q.t.map((v) => v.toFixed(2))}`).join(' ');
    rec.sides = `A ${fmt(sA)} | B ${fmt(sB)}`;
    const inCover = (q: Vec) => {
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const qq: Vec = [q[0] + dx, q[1] + dy];
          if (coverAt(qq, at(qq))) return true;
        }
      return false;
    };
    const pairTest = (p: Side, q: Side) => {
      const turn = degBetween(p.t, [-q.t[0], -q.t[1]]);
      const D = Math.hypot(q.c[0] - p.c[0], q.c[1] - p.c[1]);
      if (turn <= JM.COLL) {
        const latP = Math.abs(cross(p.t, [q.c[0] - p.c[0], q.c[1] - p.c[1]]));
        const latQ = Math.abs(cross(q.t, [p.c[0] - q.c[0], p.c[1] - q.c[1]]));
        const lim = 2 + D * Math.tan((JM.COLL * Math.PI) / 180);
        return { ok: latP <= lim && latQ <= lim, M: null as Vec | null, s: `coll turn ${r1(turn)} lat ${r1(latP)}/${r1(latQ)} lim ${r1(lim)}` };
      }
      const den = cross(p.t, q.t);
      if (Math.abs(den) < 1e-9) return { ok: false, M: null, s: `parallel turn ${r1(turn)}` };
      const v: Vec = [q.c[0] - p.c[0], q.c[1] - p.c[1]];
      const s = cross(v, q.t) / den;
      const u = cross(v, p.t) / den;
      const M: Vec = [p.c[0] + s * p.t[0], p.c[1] + s * p.t[1]];
      const ok = s > -2 && u > -2 && turn <= JM.TURN && inCover(M);
      return { ok, M, s: `meet turn ${r1(turn)} s ${r1(s)} u ${r1(u)} M ${M.map(Math.round)} in ${inCover(M)}` };
    };
    type PT = ReturnType<typeof pairTest> & { p: Side; q: Side };
    const test = (p: Side, q: Side): PT => ({ ...pairTest(p, q), p, q });
    // Whether two pairs' courses (corner to corner, straight) cross: then they are out of order.
    const crossed = (x: PT, y: PT) => {
      const o = (a: Vec, b: Vec, c: Vec) => Math.sign(cross([b[0] - a[0], b[1] - a[1]], [c[0] - a[0], c[1] - a[1]]));
      return o(x.p.c, x.q.c, y.p.c) * o(x.p.c, x.q.c, y.q.c) < 0 && o(y.p.c, y.q.c, x.p.c) * o(y.p.c, y.q.c, x.q.c) < 0;
    };
    const notes: string[] = [];
    let chosen: PT[] = [];
    if (sA.sides.length === 2 && sB.sides.length === 2) {
      // Both two-sided: both sides must carry on, in order.
      for (const [i, j] of [
        [0, 0],
        [0, 1],
      ]) {
        const x = test(sA.sides[0]!, sB.sides[j]!);
        const y = test(sA.sides[1]!, sB.sides[1 - j]!);
        notes.push(`[${i}${j}] ${x.s} | ${y.s}${crossed(x, y) ? ' crossed' : ''}`);
        if (x.ok && y.ok && !crossed(x, y)) chosen = [x, y];
      }
      rec.j3 = notes.join('; ');
      if (!chosen.length) return done(false, 'J3 two-sided pairs');
      const widthOf = (q: Side[]) => Math.abs(cross(q[0]!.t, [q[1]!.c[0] - q[0]!.c[0], q[1]!.c[1] - q[0]!.c[1]]));
      const a = widthOf(sA.sides);
      const b = widthOf(sB.sides);
      rec.width = `${r1(a)}/${r1(b)}`;
      if (Math.max(a, b) / Math.max(1, Math.min(a, b)) > JM.WIDTH_RATIO) return done(false, 'J3 width');
      return done(true, 'J3 two-sided');
    }
    if ((sA.sides.length < 2 && sB.sides.length < 2) || !sA.sides.length || !sB.sides.length) {
      if (sA.sides.length && sB.sides.length) notes.push(test(sA.sides[0]!, sB.sides[0]!).s);
      rec.j3 = notes.join('; ');
      return done(false, `J3 sides ${sA.sides.length}/${sB.sides.length}`);
    }
    // One end two-sided (E), the other with one side (F): F's side pairs with one of E's; E's other side's
    // course, the pair's course offset by E's width toward it, stays under the cover.
    const twoA = sA.sides.length === 2;
    const E = twoA ? sA.sides : sB.sides;
    const F = twoA ? sB.sides[0]! : sA.sides[0]!;
    const tries = E.map((e) => test(e, F));
    tries.forEach((t, k) => notes.push(`E${k} ${t.s}`));
    rec.j3 = notes.join('; ');
    const okk = tries.map((t) => t.ok);
    if (!okk[0] && !okk[1]) return done(false, 'J3 no pair');
    const k = okk[0] && okk[1] ? (Math.hypot(tries[0]!.q.c[0] - tries[0]!.p.c[0], tries[0]!.q.c[1] - tries[0]!.p.c[1]) <= Math.hypot(tries[1]!.q.c[0] - tries[1]!.p.c[0], tries[1]!.q.c[1] - tries[1]!.p.c[1]) ? 0 : 1) : okk[0] ? 0 : 1;
    const pr = tries[k]!;
    const U = E[1 - k]!;
    const w2 = Math.abs(cross(pr.p.t, [U.c[0] - pr.p.c[0], U.c[1] - pr.p.c[1]]));
    const poly: Vec[] = pr.M ? [pr.p.c, pr.M, pr.q.c] : [pr.p.c, pr.q.c];
    const v0 = norm([poly[1]![0] - poly[0]![0], poly[1]![1] - poly[0]![1]]);
    const sgn = Math.sign(cross(v0, [U.c[0] - pr.p.c[0], U.c[1] - pr.p.c[1]])) || 1;
    let cn = 0;
    let cok = 0;
    for (let m = 1; m < poly.length; m++) {
      const a = poly[m - 1]!;
      const b = poly[m]!;
      const v = norm([b[0] - a[0], b[1] - a[1]]);
      const off: Vec = [sgn * -v[1] * w2, sgn * v[0] * w2];
      const Lseg = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let s = 2; s <= Lseg - 2; s += 2) {
        const qq: Vec = [a[0] + s * v[0] + off[0], a[1] + s * v[1] + off[1]];
        cn++;
        const r = at(qq);
        if (r === rid(A.piece) || r === rid(B.piece) || coverAt(qq, r)) cok++;
      }
    }
    rec.course = `course ${cok}/${cn}`;
    if (cn && cok / cn < JM.COURSE) return done(false, 'J3 course');
    // F's pixels within 2 w2 of its corner, across its side, no thicker than w2 + 1.
    const oneEnd = twoA ? B : A;
    const nrm: Vec = [-F.t[1], F.t[0]];
    const across: number[] = [];
    for (const i of px.get(oneEnd.piece)!) {
      const x = i % W;
      const y = (i - x) / W;
      if (Math.hypot(x - F.c[0], y - F.c[1]) <= 2 * w2) across.push(x * nrm[0] + y * nrm[1]);
    }
    across.sort((x, y) => x - y);
    const thick = across.length ? across[Math.floor(0.98 * (across.length - 1))]! - across[Math.floor(0.02 * (across.length - 1))]! : 0;
    rec.width = `two ${r1(w2)} one thick ${r1(thick)}`;
    if (thick > w2 + 1) return done(false, 'J3 one-sided thick');
    return done(true, 'J3 one-sided');
  };
  return { accept, junctions: J, reg };
}
