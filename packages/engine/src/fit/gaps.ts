// Missing gaps (upliftsecurity/logo-rewind#7): where a shape passes in front
// of another with a gap on one side and none on the other, the gap is cut on
// the other side too, into the shape-label map, before the boundaries are
// fitted, so the parted shapes are fitted and stacked as any others. The
// constraint names the gap there is by its two sides. Where they face each
// other is the crossing. Across it, the shape in front is carried on at its
// own width, measured beside the crossing, from its edge along the gap: the
// pixels of the shape behind within that width become the front shape's.
// Past them, a gap as wide as the one there is: the pixels there become
// background. Whatever of the front shape is cut off beyond the new gap goes
// to the shape behind. The two gaps are then held to one width, as a width
// constraint holds a gap's (widths.ts), the shape behind's edge following the
// front shape's in each, so the front shape stays as the rest of solving
// leaves it.
import { applyToPoint, invert } from '../model/matrix.ts';
import type { Constraint, Matrix, MissingGapConstraint, PieceRef, Point } from '../model/types.ts';
import { dist, dot, unit } from './curves.ts';
import { orient, type ChainDrawing, type GivenPieces } from './draw.ts';
import { boundaryGraph, edgeMidpoints, type BoundaryGraph } from './graph.ts';
import { SOLVE, SolveError, type SolveInput } from './solve.ts';
import { Polyline, splitPieces, type DrawnPieces } from './widths.ts';
import { between, type ChainWork } from './work.ts';

export const GAP = {
  /** A side faces the other where its nearest point there lies within this share of the gap's width at the named point, either way. */
  FACING: 0.5,
  /** Where a side faces the other, the cosine of the most its nearest point there lies off straight across (30°). */
  ACROSS: Math.cos((30 * Math.PI) / 180),
  /** Label px beside the crossing, either way, over which the front shape's own width is measured. */
  BESIDE: 40,
  /** Label px the cut reaches past the shape behind, either way along the crossing: the pixel its edge passes. */
  MARGIN: 1.5,
  /** Label px between the points a ray across the front shape is followed by. */
  STEP: 0.25,
};

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** What cutting missing gaps gives: the map, the width constraints holding each new gap to its old one, and their pieces that follow the other side of their pair: the edges on the shape behind. */
export interface CutGaps {
  data: Uint16Array;
  widths: Constraint[];
  follows: Map<Constraint, ReadonlySet<number>>;
}

/**
 * The label map with each missing gap cut into it (see the top of this file),
 * in label pixels; `m` places them in logo coordinates, where the constraints'
 * pieces are named. Returns the map as it is where there are none.
 */
export function cutMissingGaps(data: Uint16Array, w: number, h: number, m: Matrix, input: SolveInput): CutGaps {
  const cons = input.constraints.filter((c): c is MissingGapConstraint => c.kind === 'missing-gap');
  if (!cons.length) return { data, widths: [], follows: new Map() };
  const name = input.name ?? ((l: number) => (l ? `shape ${l}` : 'the background'));
  const out = Uint16Array.from(data);
  const widths: Constraint[] = [];
  const follows = new Map<Constraint, ReadonlySet<number>>();
  const toMap = invert(m);
  for (const con of cons) {
    const { front, behind } = con;
    for (const l of [front, behind]) {
      if (!l || !data.includes(l)) throw new SolveError(`The outline has changed: there is no ${name(l)}.`);
      if (input.fixedLabels?.has(l)) throw new SolveError(`${cap(name(l))} is lettering, which suggestions leave as it is.`);
    }
    if (front === behind) throw new SolveError('A missing gap lies between two shapes.');
    if (input.above && !input.above(front, behind)) throw new SolveError(`${cap(name(front))} doesn’t pass in front of ${name(behind)}.`);
    const same = (r: PieceRef, l: number) => Math.min(...r.labels) === 0 && Math.max(...r.labels) === l;
    if (con.pieces.length !== 2 || !same(con.pieces[0], behind) || !same(con.pieces[1], front)) throw new SolveError('A missing gap is named by the gap there is: its edge on the shape behind, then its edge on the shape in front.');
    // The map as earlier cuts left it.
    const g = boundaryGraph(out, w, h);
    const side = (r: PieceRef) => {
      const at = applyToPoint(toMap, r.at);
      let best = { c: -1, k: -1, d: Infinity };
      g.chains.forEach((ch, c) => {
        if (Math.min(ch.left, ch.right) !== 0 || Math.max(ch.left, ch.right) !== Math.max(...r.labels)) return;
        edgeMidpoints(ch).forEach((p, k) => {
          const d = dist(p, at);
          if (d < best.d) best = { c, k, d };
        });
      });
      if (best.c < 0 || best.d > SOLVE.REF_REACH) throw new SolveError(`The outline has changed: there is no edge between the background and ${name(Math.max(...r.labels))} at (${r.at.x.toFixed(1)}, ${r.at.y.toFixed(1)}).`);
      return { pts: edgeMidpoints(g.chains[best.c]!), closed: g.chains[best.c]!.closed, k: best.k };
    };
    const B = side(con.pieces[0]);
    const F = side(con.pieces[1]);
    const bLine = new Polyline(B.closed ? [...B.pts, B.pts[0]!] : B.pts);
    const n = F.pts.length;
    const at = (k: number) => F.pts[((k % n) + n) % n]!;
    const inF = (k: number) => F.closed || (k >= 0 && k < n);
    // The front edge's way across, at a sample: its normal over a few samples either side, toward the other side.
    const normalAt = (k: number, toward: Point) => {
      const a = at(inF(k - 4) ? k - 4 : k);
      const b = at(inF(k + 4) ? k + 4 : k);
      const t = unit({ x: b.x - a.x, y: b.y - a.y });
      const nrm = { x: -t.y, y: t.x };
      return dot(nrm, toward) < 0 ? { x: -nrm.x, y: -nrm.y } : nrm;
    };
    // Where the sides face each other: from the named point both ways, while the gap keeps near its width there, straight across.
    const g0 = bLine.nearest(at(F.k))!.d;
    const facing = (k: number) => {
      const q = bLine.nearest(at(k))!;
      if (Math.abs(q.d - g0) > GAP.FACING * g0) return false;
      const v = unit({ x: q.p.x - at(k).x, y: q.p.y - at(k).y });
      return dot(v, normalAt(k, v)) >= GAP.ACROSS;
    };
    if (!facing(F.k)) throw new SolveError('These two edges don’t face each other across a gap.');
    let i0 = F.k;
    let i1 = F.k;
    while (inF(i0 - 1) && i1 - i0 < n - 1 && facing(i0 - 1)) i0--;
    while (inF(i1 + 1) && i1 - i0 < n - 1 && facing(i1 + 1)) i1++;
    if (i1 - i0 < 3) throw new SolveError('These two edges face each other too briefly to be a gap.');
    // The gap's width, the median across where they face, and the way across it from the front shape.
    const ds: number[] = [];
    let nx = 0;
    let ny = 0;
    for (let k = i0; k <= i1; k++) {
      const q = bLine.nearest(at(k))!;
      ds.push(q.d);
      nx += q.p.x - at(k).x;
      ny += q.p.y - at(k).y;
    }
    ds.sort((a, b) => a - b);
    const gw = ds[ds.length >> 1]!;
    const toGap = unit({ x: nx, y: ny });
    // The front shape's own width beside the crossing: across it from its edge, the way the edge's normal points into it, to the background.
    const label = (p: Point) => {
      const x = Math.floor(p.x);
      const y = Math.floor(p.y);
      return x < 0 || y < 0 || x >= w || y >= h ? 0 : out[y * w + x]!;
    };
    const across: number[] = [];
    const reach = Math.ceil(GAP.BESIDE);
    for (const k of [...Array.from({ length: reach }, (_, j) => i0 - 1 - j), ...Array.from({ length: reach }, (_, j) => i1 + 1 + j)]) {
      if (!inF(k - 4) || !inF(k + 4)) continue;
      const p = at(k);
      const d = normalAt(k, { x: -toGap.x, y: -toGap.y });
      let t = GAP.STEP;
      while (t < 4 * GAP.BESIDE && label({ x: p.x + d.x * t, y: p.y + d.y * t }) === front) t += GAP.STEP;
      if (t > GAP.STEP && label({ x: p.x + d.x * t, y: p.y + d.y * t }) === 0) across.push(t - GAP.STEP / 2);
    }
    if (across.length < 3) throw new SolveError(`${cap(name(front))} has no width of its own beside the crossing to be carried on across ${name(behind)} at.`);
    across.sort((a, b) => a - b);
    const wb = across[across.length >> 1]!;
    // The front shape's edge, through where the sides face and well past it.
    const pad = Math.ceil(2 * (wb + gw));
    const ks = Array.from({ length: i1 - i0 + 1 + 2 * pad }, (_, j) => i0 - pad + j).filter(inF);
    const edge = new Polyline(ks.map(at));
    const lengths = [0];
    for (let j = 1; j < edge.pts.length; j++) lengths.push(lengths[j - 1]! + dist(edge.pts[j - 1]!, edge.pts[j]!));
    const along = (q: { s: number; t: number }) => lengths[q.s]! + q.t * (lengths[q.s + 1]! - lengths[q.s]!);
    const sMin = lengths[ks.indexOf(i0)]! - (wb + gw);
    const sMax = lengths[ks.indexOf(i1)]! + (wb + gw);
    // Each pixel near there: how far along the edge, and how far into the front shape (or, negative, into the gap).
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of edge.pts) [x0, y0, x1, y1] = [Math.min(x0, p.x), Math.min(y0, p.y), Math.max(x1, p.x), Math.max(y1, p.y)];
    const R = Math.ceil(wb + gw + 3);
    const bx0 = Math.max(0, Math.floor(x0) - R);
    const by0 = Math.max(0, Math.floor(y0) - R);
    const bx1 = Math.min(w - 1, Math.ceil(x1) + R);
    const by1 = Math.min(h - 1, Math.ceil(y1) + R);
    const near = new Map<number, { s: number; t: number }>();
    for (let y = by0; y <= by1; y++) {
      for (let x = bx0; x <= bx1; x++) {
        const c = { x: x + 0.5, y: y + 0.5 };
        const q = edge.nearest(c)!;
        const s = along(q);
        if (s < sMin || s > sMax) continue;
        near.set(y * w + x, { s, t: dot({ x: c.x - q.p.x, y: c.y - q.p.y }, toGap) < 0 ? q.d : -q.d });
      }
    }
    // The crossing: how far along the edge the shape behind lies across the front shape's band and the new gap.
    let c0 = Infinity;
    let c1 = -Infinity;
    for (const [k, { s, t }] of near) {
      if (out[k] === behind && t > 0 && t <= wb + gw) [c0, c1] = [Math.min(c0, s), Math.max(c1, s)];
    }
    if (c0 > c1) throw new SolveError(`${cap(name(front))} has a gap on both sides where it crosses ${name(behind)} there already.`);
    c0 -= GAP.MARGIN;
    c1 += GAP.MARGIN;
    for (const [k, { s, t }] of near) {
      if (s < c0 || s > c1) continue;
      if (out[k] === behind && t > 0 && t <= wb) out[k] = front;
      else if ((out[k] === behind || out[k] === front) && t > wb && t <= wb + gw) out[k] = 0;
    }
    // Pieces of the front shape the new gap cut off from its band go to the shape behind (or the background, where they aren't beside it):
    // those beside the shape behind or the cut, with nothing on the band, and no larger than the crossing.
    const most = Math.ceil((c1 - c0 + 2 * (wb + gw)) * 2 * (wb + gw));
    const seen = new Uint8Array(w * h);
    for (const [k0] of near) {
      if (out[k0] !== front || seen[k0] || near.get(k0)!.t <= wb) continue;
      const comp: number[] = [];
      const stack = [k0];
      seen[k0] = 1;
      let off = true;
      let beside = false;
      let besideBehind = false;
      while (stack.length && comp.length <= most) {
        const k = stack.pop()!;
        comp.push(k);
        const at = near.get(k);
        if (at && at.t <= wb) off = false;
        const x = k % w;
        for (const j of [x > 0 ? k - 1 : -1, x + 1 < w ? k + 1 : -1, k - w, k + w]) {
          if (j < 0 || j >= w * h) continue;
          if (out[j] === behind) besideBehind = true;
          if (out[j] !== data[j]) beside = true;
          if (out[j] === front && !seen[j]) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
      if (off && !stack.length && (beside || besideBehind)) for (const k of comp) out[k] = besideBehind ? behind : 0;
    }
    // The new gap's sides, through the middle of the crossing, and the old one's, held to one width.
    const sMid = (c0 + c1) / 2;
    const j = lengths.findIndex((l) => l >= sMid);
    const mid = edge.pts[Math.max(0, j)]!;
    const toLogo = (t: number) => applyToPoint(m, { x: mid.x - toGap.x * t, y: mid.y - toGap.y * t });
    const held: Constraint = {
      kind: 'width',
      pieces: [con.pieces[0], con.pieces[1], { labels: [0, front], at: toLogo(wb) }, { labels: [0, behind], at: toLogo(wb + gw) }],
    };
    widths.push(held);
    // The shape behind's edges follow the front shape's, which stays as the rest of solving leaves it.
    follows.set(held, new Set([0, 3]));
  }
  return { data: out, widths, follows };
}

/**
 * The boundaries cutting missing gaps leaves as they were, drawn as the map
 * uncut fits them (`g0`, `work0`, its drawing `drawn0`): a piece of the cut
 * map's fit (`g`, `work`) drawn as curves, between knots where the uncut fit
 * has them, with the same samples and tolerances, its neighbours as
 * straight, is drawn as the uncut fit draws it, so long as solving leaves it
 * as it was. Cutting a gap can join boundaries into one that runs the other
 * way round, and a curve is fitted from its first knot. Returns a chain's
 * pieces so, for solving to read (`pieces`), and those pieces for drawChain
 * to draw the chain with (`given`, from `work` as it is), none where there
 * are none.
 */
export function keptPieces(g0: BoundaryGraph, work0: ChainWork[], drawn0: ChainDrawing[], g: BoundaryGraph, work: ChainWork[]): { pieces: DrawnPieces; given: (c: number) => GivenPieces | undefined } {
  const fixed = (v: number) => v.toFixed(9);
  const at = (p: Point) => `${fixed(p.x)},${fixed(p.y)}`;
  // A direction up to its sign.
  const way = (t: Point | null | undefined) => {
    if (!t) return '-';
    const s = t.x < 0 || (t.x === 0 && t.y < 0) ? -1 : 1;
    return `${fixed(s * t.x)},${fixed(s * t.y)}`;
  };
  // A piece drawn as curves, either way along it; null for any other.
  const keys = (gr: BoundaryGraph, ws: ChainWork[], c: number, i: number): { fwd: string; rev: string } | null => {
    const cw = ws[c]!;
    const piece = cw.pieces[i]!;
    const K = cw.knots.length;
    if (!K || piece.kind !== 'curve' || piece.fixed !== undefined) return null;
    const closed = gr.chains[c]!.closed;
    const [p, q] = [cw.knots[i]!, cw.knots[(i + 1) % K]!];
    const knot = (k: typeof p) => [at(k.pos), k.corner ? 'C' : '-', way(k.tangent), k.junction >= 0 ? at(gr.junctions[k.junction]!) : at(cw.samples[Math.round(k.k)]!)].join(' ');
    const straight = (j: number, has: boolean) => (has && cw.pieces[(j + K) % K]?.line ? 'L' : '-');
    const before = straight(i - 1, closed || i > 0);
    const after = straight(i + 1, closed || i < cw.pieces.length - 1);
    const samples = between(cw, p, q).map((k) => `${at(cw.samples[k]!)}:${cw.tol[k]}`);
    return {
      fwd: [knot(p), knot(q), before, after, ...samples].join('|'),
      rev: [knot(q), knot(p), after, before, ...samples.reverse()].join('|'),
    };
  };
  const uncut = new Map<string, { c: number; i: number }>();
  work0.forEach((cw, c) =>
    cw.pieces.forEach((_, i) => {
      const k = keys(g0, work0, c, i);
      if (k) uncut.set(k.fwd, { c, i });
    }),
  );
  // Each cut piece's key as fitted, and the uncut piece it is, which way round.
  const asFitted = work.map((cw, c) =>
    cw.pieces.map((_, i) => {
      const k = keys(g, work, c, i);
      const same = k ? (uncut.get(k.fwd) ?? null) : null;
      const back = k && !same ? (uncut.get(k.rev) ?? null) : null;
      return k && (same || back) ? { fwd: k.fwd, piece: (same ?? back)!, reversed: !same } : null;
    }),
  );
  const parts0 = new Map<number, ChainDrawing[]>();
  // Piece i of chain c as the uncut fit draws it, where it is kept as it was.
  const keptAs = (c: number, i: number): ChainDrawing | null => {
    const f = asFitted[c]?.[i];
    if (!f || keys(g, work, c, i)?.fwd !== f.fwd) return null;
    if (!parts0.has(f.piece.c)) parts0.set(f.piece.c, splitPieces(work0[f.piece.c]!, drawn0[f.piece.c]!));
    return orient(parts0.get(f.piece.c)![f.piece.i]!, f.reversed);
  };
  // A piece of the cut fit's chain (by its work, so not another's, as symmetry.ts's atoms are) kept as uncut.
  const pieces: DrawnPieces = (c, cw, i) => (cw === work[c] ? keptAs(c, i) : null);
  return { pieces, given: (c) => (asFitted[c]?.some(Boolean) ? (i) => keptAs(c, i)?.segs ?? null : undefined) };
}
