// Sizes (upliftsecurity/logo-rewind#7): rounded corners made arcs of one
// radius, and bands and gaps of nearly one width made one.
import type { Point } from '../model/types.ts';
import { measureCorner } from '../fit/corners.ts';
import { pieceSamples } from '../fit/solve.ts';
import { cap, count, px, shapeWords, shapesOf, uniq, type FitView, type Found, type FoundPiece } from './view.ts';

export const SIZES = {
  /** A rounded corner turns at least this many degrees... */
  CORNER_TURN: 60,
  /** ...with a radius at least this many logo px... */
  CORNER_MIN_RADIUS: 3,
  /** ...and its samples within this many logo px of the arc and lines holdCorners makes of it. */
  CORNER_OFF: 1,
  /** Corners whose radii differ by at most this share of the largest are suggested as one radius. */
  CORNER_SPREAD: 0.25,
};

/** A rounded corner of the fit, measured as solving would make it an arc. */
export interface FoundCorner {
  p: FoundPiece;
  r: number;
  turn: number;
  off: number;
}

/**
 * The fit's rounded corners: curves between two straight stretches (lines
 * either side, or a straight tail of their own) turning at least
 * CORNER_TURN, that solving can make an arc meeting them without a bend.
 * Only on an outline's edge against the background: a corner two shapes share
 * is where they meet.
 */
export function cornersOf(view: FitView): FoundCorner[] {
  const scale = Math.sqrt(Math.abs(view.m[0] * view.m[3] - view.m[1] * view.m[2]));
  const out: FoundCorner[] = [];
  for (const p of view.pieces) {
    if (p.piece.kind !== 'curve' || p.labels[0] !== 0) continue;
    const m = measureCorner(view.g, view.work, p.c, p.i);
    if (!m) continue;
    const r = m.r * scale;
    if (m.turn >= SIZES.CORNER_TURN && r >= SIZES.CORNER_MIN_RADIUS && m.off * scale <= SIZES.CORNER_OFF) out.push({ p, r, turn: m.turn, off: m.off * scale });
  }
  return out;
}

/** Rounded corners made arcs of one radius: each group whose radii differ by at most CORNER_SPREAD, a corner alone made an arc. */
export function findCorners(corners: FoundCorner[]): Found[] {
  let groups = corners.map((c) => [c]);
  const spread = (g: FoundCorner[]) => (Math.max(...g.map((c) => c.r)) - Math.min(...g.map((c) => c.r))) / Math.max(...g.map((c) => c.r));
  for (;;) {
    let best: { i: number; j: number; s: number } | null = null;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const s = spread([...groups[i]!, ...groups[j]!]);
        if (s <= SIZES.CORNER_SPREAD && (!best || s < best.s)) best = { i, j, s };
      }
    }
    if (!best) break;
    const joined = [...groups[best.i]!, ...groups[best.j]!];
    groups = [...groups.filter((_, k) => k !== best!.i && k !== best!.j), joined];
  }
  return groups.map((g) => {
    const shapes = uniq(g.flatMap((c) => shapesOf(c.p)));
    const n = g.length;
    const pct = Math.round(spread(g) * 100);
    return {
      key: `corner-${g.map((c) => `${Math.round(c.p.ref.at.x)}_${Math.round(c.p.ref.at.y)}`).join('-')}`,
      kind: 'sizes' as const,
      constraints: [{ kind: 'corner' as const, pieces: g.map((c) => c.p.ref) }],
      shapes,
      off: Math.max(...g.map((c) => c.off)),
      description:
        n === 1
          ? `A rounded corner of ${shapeWords(shapes)} is drawn as curves: make it an arc?`
          : `${cap(count(n, 'rounded corner'))} of ${shapeWords(shapes)} ${pct >= 1 ? `differ by ${pct}% in radius` : 'are drawn as curves'}: make them arcs of one radius?`,
      label: n === 1 ? 'Made a rounded corner an arc' : `Made ${count(n, 'rounded corner')} arcs of one radius`,
    };
  });
}

export const WIDTHS = {
  /** Label px: the widest band or gap looked for. */
  MAX: 200,
  /** Two pieces are a band's or a gap's sides where they face each other along at least this many times its width... */
  FACING: 2,
  /** ...and this many logo px... */
  FACING_PX: 20,
  /** ...across a band or gap at least this many logo px wide. */
  MIN: 3,
  /** Share of a side's points at each end left out: where the band turns into what it meets. */
  END: 0.1,
  /** A band keeps one width along its sides when the widths across it spread over at most this share of it (the middle 80%)... */
  STEADY: 0.08,
  /** ...or this many logo px. */
  STEADY_PX: 1.5,
  /** Bands, and gaps, whose widths differ by at most this share of the widest are suggested as one width. */
  SPREAD: 0.2,
  /** A piece is held one width from this many others at most: the ones it faces longest. */
  PARTNERS: 2,
};

/** A band or a gap: two pieces facing each other across a shape (`across`, its label) or the background (0), and its width, logo px. */
export interface FoundBand {
  a: FoundPiece;
  b: FoundPiece;
  across: number;
  width: number;
  /** How widely the widths along it spread (the middle 80%), logo px. */
  spread: number;
  /** How far its sides face each other at that width, logo px. */
  facing: number;
  /** Where on `a` and on `b` it is crossed in the middle of where its sides face (samples, label px), and the way across from `a`: a unit vector. */
  from: Point;
  to: Point;
  dir: Point;
}

/**
 * The fit's bands and gaps: pairs of pieces facing each other across a shape
 * or the background at nearly one width (STEADY) along at least FACING times
 * it, found by going straight across from each piece's points on the label map
 * to the outline opposite.
 */
export function bandsOf(view: FitView): FoundBand[] {
  const { data, w, h, g, work, owner } = view;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : data[Math.floor(y) * w + Math.floor(x)]!);
  // Every sample of a piece that may be named, in a grid, to find the piece a way across ends on.
  const SIZE = 4;
  const grid = new Map<number, { p: Point; piece: number }[]>();
  work.forEach((cw, c) =>
    cw.samples.forEach((p, k) => {
      const piece = owner[c]![k]!;
      if (piece < 0) return;
      const key = Math.floor(p.x / SIZE) * 65536 + Math.floor(p.y / SIZE);
      (grid.get(key) ?? grid.set(key, []).get(key)!).push({ p, piece });
    }),
  );
  const nearestPiece = (q: Point, reach: number) => {
    let best = { piece: -1, d: reach, p: q };
    for (let x = Math.floor((q.x - reach) / SIZE); x <= Math.floor((q.x + reach) / SIZE); x++) {
      for (let y = Math.floor((q.y - reach) / SIZE); y <= Math.floor((q.y + reach) / SIZE); y++) {
        for (const s of grid.get(x * 65536 + y) ?? []) {
          const d = Math.hypot(s.p.x - q.x, s.p.y - q.y);
          if (d <= best.d) best = { piece: s.piece, d, p: s.p };
        }
      }
    }
    return best.piece >= 0 ? best : null;
  };
  const found = new Map<string, FoundBand>();
  view.pieces.forEach((P, pi) => {
    const cw = work[P.c]!;
    const idx = pieceSamples(cw, P.i);
    const n = cw.samples.length;
    const closed = g.chains[P.c]!.closed;
    const skip = Math.floor(idx.length * WIDTHS.END);
    const tested = idx.slice(skip, idx.length - skip).filter((_, j) => j % 2 === 0);
    if (tested.length < 4) return;
    // Each side's ways across, in order along the piece: the piece each ends on, and how far.
    const sides = new Map<number, { q: number; d: number; p: Point; to: Point; n: Point }[]>();
    for (const k of tested) {
      const p = cw.samples[k]!;
      const ka = closed ? (k - 3 + n) % n : Math.max(0, k - 3);
      const kb = closed ? (k + 3) % n : Math.min(n - 1, k + 3);
      const t = { x: cw.samples[kb]!.x - cw.samples[ka]!.x, y: cw.samples[kb]!.y - cw.samples[ka]!.y };
      const tl = Math.hypot(t.x, t.y);
      if (!tl) continue;
      for (const s of [1, -1]) {
        const nx = (-t.y / tl) * s;
        const ny = (t.x / tl) * s;
        const side = at(p.x + 0.75 * nx, p.y + 0.75 * ny);
        if (side < 0 || view.lettering.has(side)) continue;
        const list = sides.get(side) ?? sides.set(side, []).get(side)!;
        // Across a shape, on through what is painted over it (the knot's weave), to its own outline.
        const over = (l: number) => side !== 0 && l !== 0 && (view.order.get(l) ?? -1) > (view.order.get(side) ?? -1);
        let hit: Point | null = null;
        for (let d = 1; d <= WIDTHS.MAX; d += 0.5) {
          const q = { x: p.x + nx * d, y: p.y + ny * d };
          const l = at(q.x, q.y);
          if (l < 0) break;
          if (l !== side && !over(l)) {
            hit = q;
            break;
          }
        }
        const q = hit ? nearestPiece(hit, 1.5) : null;
        const own = q && q.piece !== pi && view.pieces[q.piece]!.labels.includes(side);
        list.push(own ? { q: q!.piece, d: Math.hypot(q!.p.x - p.x, q!.p.y - p.y), p, to: q!.p, n: { x: nx, y: ny } } : { q: -1, d: 0, p, to: p, n: { x: nx, y: ny } });
      }
    }
    for (const [across, ways] of sides) {
      // The longest run of ways across to one piece at a steady width.
      const runs = new Map<number, { d: number; p: Point; to: Point; n: Point }[]>();
      for (let i = 0; i < ways.length; i++) {
        const qi = ways[i]!.q;
        if (qi < 0) continue;
        let lo = ways[i]!.d;
        let hi = lo;
        let j = i + 1;
        for (; j < ways.length && ways[j]!.q === qi; j++) {
          const d = ways[j]!.d;
          const [l2, h2] = [Math.min(lo, d), Math.max(hi, d)];
          if ((h2 - l2) * view.scale > Math.max(WIDTHS.STEADY_PX, WIDTHS.STEADY * l2 * view.scale)) break;
          [lo, hi] = [l2, h2];
        }
        if (j - i > (runs.get(qi)?.length ?? 0)) runs.set(qi, ways.slice(i, j));
      }
      for (const [qi, run] of runs) {
        // Every other sample tested: each way across stands for two samples' length.
        const cover = 2 * run.length * view.scale;
        const ds = run.map((x) => x.d).sort((x, y) => x - y);
        const mid = run[run.length >> 1]!;
        const q = (f: number) => ds[Math.min(ds.length - 1, Math.floor(f * ds.length))]!;
        const width = q(0.5) * view.scale;
        const spread = (q(0.9) - q(0.1)) * view.scale;
        if (width < WIDTHS.MIN || cover < Math.max(WIDTHS.FACING_PX, WIDTHS.FACING * width)) continue;
        const key = `${Math.min(pi, qi)}:${Math.max(pi, qi)}:${across}`;
        const had = found.get(key);
        if (!had || had.facing < cover) found.set(key, { a: P, b: view.pieces[qi]!, across, width, spread, facing: cover, from: mid.p, to: mid.to, dir: mid.n });
      }
    }
  });
  return [...found.values()];
}

/** A group of bands or gaps made one width (findWidths): its suggestion, and the bands it holds. */
export interface WidthGroup {
  found: Found;
  bands: FoundBand[];
}

/**
 * Bands of nearly one width made one width (SPREAD), each group of at least
 * two a suggestion; gaps likewise, and a gap between two shapes on its own
 * (Kansei's arms, where they pass closest) made one width where they face.
 * A gap between two shapes that touch elsewhere is left alone: it is where
 * one passes in front of the other, which a missing gap is about. Each piece
 * is held to the PARTNERS pieces it faces longest at most.
 */
export function findWidths(view: FitView, bands: FoundBand[]): WidthGroup[] {
  const out: WidthGroup[] = [];
  // A gap between two shapes that touch elsewhere is where one crosses the other: which shapes touch stays.
  const touch = new Set(view.g.chains.filter((ch) => ch.left && ch.right).map((ch) => `${Math.min(ch.left, ch.right)}:${Math.max(ch.left, ch.right)}`));
  const crossing = (b: FoundBand) => {
    const [x, y] = [shapesOf(b.a)[0], shapesOf(b.b)[0]];
    return b.across === 0 && x !== undefined && y !== undefined && x !== y && touch.has(`${Math.min(x, y)}:${Math.max(x, y)}`);
  };
  // Each piece held to its PARTNERS partners at most, those it faces longest: a side held to many at once moves all along.
  const partners = new Map<FoundPiece, FoundBand[]>();
  for (const b of [...bands].sort((x, y) => y.facing - x.facing)) {
    if ((partners.get(b.a)?.length ?? 0) >= WIDTHS.PARTNERS || (partners.get(b.b)?.length ?? 0) >= WIDTHS.PARTNERS) continue;
    for (const p of [b.a, b.b]) partners.set(p, [...(partners.get(p) ?? []), b]);
  }
  const kept = new Set([...partners.values()].flat());
  for (const gaps of [false, true]) {
    const items = bands.filter((b) => kept.has(b) && (b.across === 0) === gaps && !crossing(b));
    let groups = items.map((b) => [b]);
    const spread = (g: FoundBand[]) => (Math.max(...g.map((b) => b.width)) - Math.min(...g.map((b) => b.width))) / Math.max(...g.map((b) => b.width));
    for (;;) {
      let best: { i: number; j: number; s: number } | null = null;
      for (let i = 0; i < groups.length; i++) {
        for (let j = i + 1; j < groups.length; j++) {
          const s = spread([...groups[i]!, ...groups[j]!]);
          if (s <= WIDTHS.SPREAD && (!best || s < best.s)) best = { i, j, s };
        }
      }
      if (!best) break;
      const joined = [...groups[best.i]!, ...groups[best.j]!];
      groups = [...groups.filter((_, k) => k !== best!.i && k !== best!.j), joined];
    }
    for (const g of groups) {
      const between = uniq(g.flatMap((b) => [...shapesOf(b.a), ...shapesOf(b.b)]));
      if (g.length < 2 && !(gaps && between.length === 2 && shapesOf(g[0]!.a).length === 1 && shapesOf(g[0]!.b).length === 1 && shapesOf(g[0]!.a)[0] !== shapesOf(g[0]!.b)[0])) continue;
      const shapes = uniq(g.flatMap((b) => (gaps ? [...shapesOf(b.a), ...shapesOf(b.b)] : [b.across])));
      const lo = Math.min(...g.map((b) => b.width - b.spread / 2));
      const hi = Math.max(...g.map((b) => b.width + b.spread / 2));
      const what = gaps ? 'gap' : 'band';
      const n = g.length;
      const found: Found = {
        key: `${what}-${g.map((b) => `${Math.round(b.a.ref.at.x)}_${Math.round(b.a.ref.at.y)}`).join('-')}`,
        kind: 'sizes',
        constraints: [{ kind: 'width', pieces: g.flatMap((b) => [b.a.ref, b.b.ref]) }],
        shapes,
        off: (hi - lo) / 2,
        description:
          n === 1
            ? `The gap between ${shapeWords(shapes)} is ${px(lo)} to ${px(hi)} wide where they face each other: make it one width?`
            : `${cap(count(n, what))} ${gaps ? (shapes.length === 1 ? 'in' : 'between') : 'of'} ${shapeWords(shapes)} are ${px(lo)} to ${px(hi)} wide: make them one width?`,
        label: n === 1 ? `Made the gap between ${shapeWords(shapes)} one width` : `Gave ${count(n, what)} one width`,
      };
      out.push({ found, bands: g });
    }
  }
  return out;
}
