// The boundaries of a shape-label map: every line of pixel edges between two
// regions (two shapes, or a shape and the background), split where three or
// more regions meet. Each boundary is fitted once, and the shapes on its two
// sides both draw it, so shapes that touch share their outline exactly.
import type { Point } from '../model/types.ts';

/** One boundary: pixel corners in order, with one region on each side. */
export interface Chain {
  /** Pixel corners, in order. A closed chain doesn't repeat its first corner. */
  corners: Point[];
  closed: boolean;
  /** The region on the chain's right as it runs (y down), and on its left. 0 is the background. */
  right: number;
  left: number;
  /** The junctions it starts and ends at (indices into `junctions`), or -1 on a closed chain. */
  from: number;
  to: number;
}

/** One chain of an outline, run so that the outline's region is on its right. */
export interface ChainUse {
  chain: number;
  reversed: boolean;
}

export interface BoundaryGraph {
  width: number;
  height: number;
  chains: Chain[];
  /** Pixel corners where three or more regions meet, or where one region's pixels touch only diagonally. */
  junctions: Point[];
  /** Each shape's outlines, outer and holes, each a closed loop of chains with the shape on their right. */
  outlines: Map<number, ChainUse[][]>;
}

// Directions: 0 east, 1 south, 2 west, 3 north (y down).
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

/**
 * The boundaries of a label map `w` × `h`, in label pixels (pixel (x, y)
 * covers x..x+1, y..y+1). Outside the map is background.
 */
export function boundaryGraph(data: ArrayLike<number>, w: number, h: number): BoundaryGraph {
  const W = w + 1;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : data[y * w + x]!);
  // Each corner's boundary edges, as a 4-bit set of directions leaving it.
  const dirs = new Uint8Array(W * (h + 1));
  for (let y = 0; y <= h; y++) {
    for (let x = 0; x <= w; x++) {
      const nw = at(x - 1, y - 1);
      const ne = at(x, y - 1);
      const sw = at(x - 1, y);
      const se = at(x, y);
      let d = 0;
      if (ne !== se) d |= 1; // east: between (x, y-1) and (x, y)
      if (sw !== se) d |= 2; // south: between (x-1, y) and (x, y)
      if (nw !== sw) d |= 4; // west
      if (nw !== ne) d |= 8; // north
      dirs[y * W + x] = d;
    }
  }
  const degree = (v: number) => {
    const d = dirs[v]!;
    return (d & 1) + ((d >> 1) & 1) + ((d >> 2) & 1) + ((d >> 3) & 1);
  };
  // The region on the right of the edge leaving corner (x, y) in direction d.
  const rightOf = (x: number, y: number, d: number) => (d === 0 ? at(x, y) : d === 1 ? at(x - 1, y) : d === 2 ? at(x - 1, y - 1) : at(x, y - 1));
  const leftOf = (x: number, y: number, d: number) => (d === 0 ? at(x, y - 1) : d === 1 ? at(x, y) : d === 2 ? at(x - 1, y) : at(x - 1, y - 1));

  // Edge ids: corner v, direction d (east or south only, the edge's canonical form).
  const edgeId = (v: number, d: number): number => {
    if (d === 0) return v * 2;
    if (d === 1) return v * 2 + 1;
    if (d === 2) return (v - 1) * 2;
    return (v - W) * 2 + 1;
  };
  const used = new Uint8Array(W * (h + 1) * 2);
  const junctionAt = new Int32Array(W * (h + 1)).fill(-1);
  const junctions: Point[] = [];
  const isJunction = (v: number) => degree(v) > 2;
  for (let v = 0; v < dirs.length; v++) {
    if (isJunction(v)) {
      junctionAt[v] = junctions.length;
      junctions.push({ x: v % W, y: Math.floor(v / W) });
    }
  }

  const chains: Chain[] = [];
  // Every chain's edges in order, to link outlines: the chain an edge starts, by edge id and direction.
  const chainStart = new Map<number, { chain: number; reversed: boolean }>();
  const walk = (v0: number, d0: number, closedStart: boolean) => {
    const corners: Point[] = [{ x: v0 % W, y: Math.floor(v0 / W) }];
    const right = rightOf(v0 % W, Math.floor(v0 / W), d0);
    const left = leftOf(v0 % W, Math.floor(v0 / W), d0);
    let v = v0;
    let d = d0;
    let lastDir = d0;
    for (;;) {
      used[edgeId(v, d)] = 1;
      v = v + DX[d]! + DY[d]! * W;
      lastDir = d;
      if (v === v0 && closedStart) break;
      corners.push({ x: v % W, y: Math.floor(v / W) });
      if (isJunction(v)) break;
      // The one other edge at a degree-2 corner.
      const back = (d + 2) % 4;
      const m = dirs[v]! & ~(1 << back);
      d = m & 1 ? 0 : m & 2 ? 1 : m & 4 ? 2 : 3;
    }
    const id = chains.length;
    const closed = closedStart;
    chains.push({ corners, closed, right, left, from: closed ? -1 : junctionAt[v0]!, to: closed ? -1 : junctionAt[v]! });
    chainStart.set(v0 * 4 + d0, { chain: id, reversed: false });
    chainStart.set(v * 4 + ((lastDir + 2) % 4), { chain: id, reversed: true });
  };
  for (let v = 0; v < dirs.length; v++) {
    if (!isJunction(v)) continue;
    for (let d = 0; d < 4; d++) if (dirs[v]! & (1 << d) && !used[edgeId(v, d)]) walk(v, d, false);
  }
  for (let v = 0; v < dirs.length; v++) {
    if (!dirs[v]) continue;
    for (let d = 0; d < 2; d++) if (dirs[v]! & (1 << d) && !used[edgeId(v, d)]) walk(v, d, true);
  }

  // Each shape's outlines: from each chain end, the next chain with the shape on its right.
  const outlines = new Map<number, ChainUse[][]>();
  const seen = new Set<string>();
  const lastDirOf = (c: Chain, reversed: boolean): number => {
    const k = c.corners;
    const n = k.length;
    if (!reversed) return c.closed ? dirOf(k[n - 1]!, k[0]!) : dirOf(k[n - 2]!, k[n - 1]!);
    return dirOf(k[1]!, k[0]!);
  };
  chains.forEach((c, id) => {
    for (const reversed of [false, true]) {
      const label = reversed ? c.left : c.right;
      if (label === 0 || seen.has(`${id}:${reversed}`)) continue;
      const loop: ChainUse[] = [];
      let cur: ChainUse = { chain: id, reversed };
      for (;;) {
        seen.add(`${cur.chain}:${cur.reversed}`);
        loop.push(cur);
        const ch = chains[cur.chain]!;
        if (ch.closed) break;
        const end = cur.reversed ? ch.corners[0]! : ch.corners[ch.corners.length - 1]!;
        const v = end.y * W + end.x;
        const din = lastDirOf(ch, cur.reversed);
        // Leaving directions with the shape on the right; where two do, turn right, keeping diagonal pixels apart.
        const options: number[] = [];
        for (let d = 0; d < 4; d++) if (dirs[v]! & (1 << d) && d !== (din + 2) % 4 && rightOf(end.x, end.y, d) === label) options.push(d);
        const d = options.length === 1 ? options[0]! : options.includes((din + 1) % 4) ? (din + 1) % 4 : options[0]!;
        const next = chainStart.get(v * 4 + d);
        if (!next) throw new Error(`Fitting went wrong: shape ${label}'s outline stops at (${end.x}, ${end.y}).`);
        if (next.chain === id && next.reversed === reversed) break;
        if (seen.has(`${next.chain}:${next.reversed}`)) throw new Error(`Fitting went wrong: shape ${label}'s outline runs into itself at (${end.x}, ${end.y}).`);
        cur = next;
      }
      if (!outlines.has(label)) outlines.set(label, []);
      outlines.get(label)!.push(loop);
    }
  });
  return { width: w, height: h, chains, junctions, outlines };
}

function dirOf(a: Point, b: Point): number {
  if (b.x > a.x) return 0;
  if (b.y > a.y) return 1;
  if (b.x < a.x) return 2;
  return 3;
}

/**
 * The outlines of a group of shapes taken as one: closed loops of the chains
 * between a shape of the group and anything else (another shape or the
 * background), each run with the group on its right. Chains between two of
 * its shapes are left out, so the loops have no edge where two of them meet.
 * Where two of the group's chains leave a corner, the loop turns right, as a
 * shape's own outline does, keeping pixels that touch only diagonally apart.
 */
export function groupLoops(g: BoundaryGraph, group: ReadonlySet<number>): ChainUse[][] {
  const uses: ChainUse[] = [];
  g.chains.forEach((c, chain) => {
    if (group.has(c.right) && !group.has(c.left)) uses.push({ chain, reversed: false });
    else if (group.has(c.left) && !group.has(c.right)) uses.push({ chain, reversed: true });
  });
  // The uses leaving each junction.
  const leaving = new Map<number, ChainUse[]>();
  for (const u of uses) {
    const c = g.chains[u.chain]!;
    if (c.closed) continue;
    const at = u.reversed ? c.to : c.from;
    leaving.set(at, [...(leaving.get(at) ?? []), u]);
  }
  const loops: ChainUse[][] = [];
  const seen = new Set<ChainUse>();
  for (const first of uses) {
    if (seen.has(first)) continue;
    const loop: ChainUse[] = [];
    for (let cur = first; ; ) {
      seen.add(cur);
      loop.push(cur);
      const c = g.chains[cur.chain]!;
      if (c.closed) break;
      const k = cornersOf(c, cur.reversed);
      const din = dirOf(k[k.length - 2]!, k[k.length - 1]!);
      const options = (leaving.get(cur.reversed ? c.from : c.to) ?? []).map((u) => {
        const n = cornersOf(g.chains[u.chain]!, u.reversed);
        return { u, d: dirOf(n[0]!, n[1]!) };
      });
      options.sort((a, b) => a.d - b.d);
      const next = (options.length === 1 ? options[0] : (options.find((o) => o.d === (din + 1) % 4) ?? options[0]))?.u;
      if (!next) throw new Error('Fitting went wrong: a group of shapes’ outline stops at a junction.');
      if (next === first) break;
      if (seen.has(next)) throw new Error('Fitting went wrong: a group of shapes’ outline runs into itself.');
      cur = next;
    }
    loops.push(loop);
  }
  return loops;
}

/** The chain's pixel corners in the order a use runs them. */
export function cornersOf(chain: Chain, reversed: boolean): Point[] {
  return reversed ? chain.corners.slice().reverse() : chain.corners;
}

/** Midpoints of the chain's pixel edges, in its own order: the positions fitting follows. */
export function edgeMidpoints(chain: Chain): Point[] {
  const k = chain.corners;
  const n = chain.closed ? k.length : k.length - 1;
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const a = k[i]!;
    const b = k[(i + 1) % k.length]!;
    out.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }
  return out;
}
