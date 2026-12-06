// Symmetry (upliftsecurity/logo-rewind#7): mirror images and half and
// quarter turns held exactly. Each symmetry maps groups of shapes onto each
// other (SymmetryShapes). Its line or centre is the one the shapes' boundaries
// best fit; symmetries about nearly the same line or centre share it. The
// boundaries a symmetry pairs are drawn once, in one part of the plane (a
// half, a quarter or an eighth of it about the line or centre), from the
// pixels of every copy mapped onto that part and averaged, and every copy is
// that drawing mapped back: mirror images point for point. Where a copy is
// cut off by another shape's line, its drawing is cut there too. Boundaries
// with no partner keep their own fit, their ends moved onto the outline that
// moved: the boundary between two shapes that together are one shape's image
// (the crease), a shape's boundary along another shape's straight run (the
// eye's end on the K's line), the edges of shapes painted over a symmetric
// shape, and a stretch whose copy lies further than REACH away or meets other
// shapes (where the knot's bands darken into the background, separated
// differently on each half).
import { IDENTITY, applyToPoint } from '../model/matrix.ts';
import type { Matrix, PieceRef, Point, SymmetryConstraint } from '../model/types.ts';
import { dist, type Line } from './curves.ts';
import { drawChain, fitGap, orient, type ChainDrawing } from './draw.ts';
import { before, endsOf, joinDrawings, mapDrawing, nearestPlace, pointAt, segPoint, stretch, withoutEmpty, type Place } from './drawing.ts';
import type { BoundaryGraph } from './graph.ts';
import type { SmoothEnds } from './knots.ts';
import { SolveError, checkLettering, isPieceConstraint, pieceSamples, resolvePiece, solveProblem, unkey, type SolveInput, type SolvePiece, type SolveProblem } from './solve.ts';
import { Polyline, followDrawing, measurePair, pieceDrawing, type HeldStretch } from './widths.ts';
import type { ChainWork, Feature, Knot, Piece } from './work.ts';

export const SYMMETRY = {
  /** Label px: symmetries whose lines or centres lie this close share one. */
  SHARE: 2,
  /** Label px: a point's image this far or further from the boundary it maps to has no partner there. */
  REACH: 24,
  /** Label px: a corner whose copies have no corner this close is drawn smooth; a copy reaching this little past an atom's end still counts. */
  CORNER: 8,
  /** Iterations of fitting the line or centre at most. */
  ITERATIONS: 60,
  /** A fading pixel edge's weight beside a hard one, where copies are averaged. */
  FADE_WEIGHT: 0.05,
  /** Samples: a boundary's stretch across a symmetry's line shorter than this is counted on the side it came from. */
  MIN_RUN: 6,
  /** Degrees: a copy is turned at most this much onto the stretch it is averaged with. */
  MAX_TURN: 10,
  /** Label px: a copy's end that crosses a line of the wedge this close to where the stretch's end crosses it is the same crossing, and matched to it. */
  ANCHOR: 2,
};

// ---------------------------------------------------------------------------
// The square's symmetries

/** A linear map that is one of the square's 8 symmetries, [a, b, c, d]: x' = a x + c y, y' = b x + d y. */
export type Lin = readonly [number, number, number, number];
export const IDENTITY_LIN: Lin = [1, 0, 0, 1];
export const linMul = (p: Lin, q: Lin): Lin => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3]];
/** The inverse: an orthogonal map's transpose. */
export const linInv = (l: Lin): Lin => [l[0], l[2], l[1], l[3]];
export const linKey = (l: Lin) => l.join(',');
/** −1 for a mirror, 1 for a turn. */
export const linDet = (l: Lin) => l[0] * l[3] - l[1] * l[2];
export const linApply = (l: Lin, v: Point): Point => ({ x: l[0] * v.x + l[2] * v.y, y: l[1] * v.x + l[3] * v.y });

const LIN = {
  vertical: [-1, 0, 0, 1] as Lin,
  horizontal: [1, 0, 0, -1] as Lin,
  half: [-1, 0, 0, -1] as Lin,
  /** A quarter turn clockwise on screen (y down): right of the centre goes below it. */
  quarter: [0, 1, -1, 0] as Lin,
};

/** The isometry with linear part l about c, p ↦ l(p − c) + c, as a matrix. */
export function about(l: Lin, c: Point): Matrix {
  return [l[0], l[1], l[2], l[3], c.x - (l[0] * c.x + l[2] * c.y), c.y - (l[1] * c.x + l[3] * c.y)];
}

export const isoApply = (t: Matrix, p: Point): Point => ({ x: t[0] * p.x + t[2] * p.y + t[4], y: t[1] * p.x + t[3] * p.y + t[5] });

/** The angle in degrees modulo 180 of a mirror's line, or null for a turn. */
export function mirrorAngle(l: Lin): number | null {
  if (linDet(l) > 0) return null;
  // The line is the direction v with l v = v.
  if (l[0] === 1) return 0;
  if (l[0] === -1) return 90;
  return l[1] === 1 ? 45 : 135;
}

// ---------------------------------------------------------------------------
// The symmetries asked for

/** One symmetry as the constraint gives it: its map's linear part, its groups of shapes, and each group's image. */
export interface Generator {
  /** Which of the symmetry constraints, in the order given. */
  index: number;
  lin: Lin;
  /** Groups of shapes, by label. */
  groups: number[][];
  /** Each group's image under lin, by index into groups. */
  image: number[];
  /** The centre's coordinates it fixes: a vertical mirror x, a horizontal one y, a turn both. */
  fixes: [boolean, boolean];
}

export function generatorOf(c: SymmetryConstraint, index: number): Generator {
  const lin = c.kind === 'mirror' ? LIN[c.axis] : c.angle === 180 ? LIN.half : LIN.quarter;
  const groups: number[][] = [];
  const image: number[] = [];
  for (const orbit of c.shapes) {
    const first = groups.length;
    orbit.forEach((group, i) => {
      groups.push([...group].sort((a, b) => a - b));
      image.push(first + ((i + 1) % orbit.length));
    });
  }
  const fixes: [boolean, boolean] = c.kind === 'mirror' ? [c.axis === 'vertical', c.axis === 'horizontal'] : [true, true];
  return { index, lin, groups, image, fixes };
}

/** A generator's own maps other than the identity: its powers, each with the image of each group. */
function powers(gen: Generator): { lin: Lin; image: number[] }[] {
  const out: { lin: Lin; image: number[] }[] = [];
  let lin = gen.lin;
  let image = gen.image;
  while (linKey(lin) !== linKey(IDENTITY_LIN)) {
    out.push({ lin, image });
    lin = linMul(gen.lin, lin);
    image = image.map((g) => gen.image[g]!);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Which boundaries a symmetry pairs

/** A boundary's part: 'pair', paired by the symmetry; the rest have no partner: 'crease', between two shapes of one group; 'run', a shape's edge along another shape's straight run; 'under', a shape's edge where a shape outside the symmetry is painted over it; 'none', no shape of the symmetry on either side. */
export type Role = 'pair' | 'crease' | 'run' | 'under' | 'none';

/** Each label's class: its group's index, or −1 for the background and shapes outside the symmetry. */
export type ClassOf = (label: number) => number;

/** The class pair of a chain: its two sides' classes, the lower first. */
export const pairKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/**
 * Each chain's role (Role) under classes `cls`; `above(upper, lower)` tells a
 * shape painted over another, hiding it.
 */
export function roles(g: BoundaryGraph, work: ChainWork[], features: Feature[], cls: ClassOf, above?: (upper: number, lower: number) => boolean): Role[] {
  // The chains each feature's pieces lie on, and the junctions at their ends.
  const featureChains = new Map<number, Set<number>>();
  work.forEach((cw, c) => cw.pieces.forEach((p) => p.kind === 'feature' && (featureChains.get(p.feature) ?? featureChains.set(p.feature, new Set()).get(p.feature)!).add(c)));
  return g.chains.map((ch, c) => {
    const a = cls(ch.left);
    const b = cls(ch.right);
    if (a < 0 && b < 0) return 'none';
    if (a >= 0 && b >= 0) return a === b ? 'crease' : 'pair';
    const [inside, outside] = a >= 0 ? [ch.left, ch.right] : [ch.right, ch.left];
    if (outside !== 0 && above?.(outside, inside)) return 'under';
    // Along a straight run of the shape outside that carries on past both of the chain's ends.
    const ps = work[c]!.pieces;
    const f = ps[0]?.kind === 'feature' ? ps[0].feature : -1;
    if (!ch.closed && f >= 0 && features[f]!.kind === 'line' && ps.every((p) => p.kind === 'feature' && p.feature === f)) {
      const others = [...featureChains.get(f)!].filter((o) => o !== c && (g.chains[o]!.left === outside || g.chains[o]!.right === outside));
      const at = (j: number) => others.some((o) => g.chains[o]!.from === j || g.chains[o]!.to === j);
      if (at(ch.from) && at(ch.to)) return 'run';
    }
    return 'pair';
  });
}

/** Each junction's paired chain ends: how many, and the chain ends, as `chain:start|end`. */
export function pairedEnds(g: BoundaryGraph, role: Role[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  g.chains.forEach((ch, c) => {
    if (role[c] !== 'pair' || ch.closed) return;
    (out.get(ch.from) ?? out.set(ch.from, []).get(ch.from)!).push(`${c}:start`);
    (out.get(ch.to) ?? out.set(ch.to, []).get(ch.to)!).push(`${c}:end`);
  });
  return out;
}

// ---------------------------------------------------------------------------
// Nearest boundary samples, by class pair

interface Hit {
  chain: number;
  k: number;
  p: Point;
  d: number;
}

/** Samples of the paired chains in a grid, by class pair, to find the nearest one of a pair to a point. */
export class SampleIndex {
  private readonly cells = new Map<string, Map<number, Hit[]>>();
  private readonly size: number;
  constructor(size: number, g: BoundaryGraph, work: ChainWork[], role: Role[], cls: ClassOf, keep: (chain: number, k: number) => boolean = () => true) {
    this.size = size;
    g.chains.forEach((ch, c) => {
      if (role[c] !== 'pair') return;
      const key = pairKey(cls(ch.left), cls(ch.right));
      const grid = this.cells.get(key) ?? this.cells.set(key, new Map()).get(key)!;
      work[c]!.samples.forEach((p, k) => {
        if (!keep(c, k)) return;
        const cell = this.cell(p.x, p.y);
        (grid.get(cell) ?? grid.set(cell, []).get(cell)!).push({ chain: c, k, p, d: 0 });
      });
    });
  }
  private cell(x: number, y: number): number {
    return Math.floor(x / this.size) * 65536 + Math.floor(y / this.size);
  }
  /** The nearest sample of class pair `key` to q within `reach`, or null. */
  nearest(q: Point, key: string, reach: number): Hit | null {
    const grid = this.cells.get(key);
    if (!grid) return null;
    const cx = Math.floor(q.x / this.size);
    const cy = Math.floor(q.y / this.size);
    let best = null as Hit | null;
    const rings = Math.ceil(reach / this.size) + 1;
    for (let r = 0; r <= rings; r++) {
      for (let x = cx - r; x <= cx + r; x++) {
        for (let y = cy - r; y <= cy + r; y++) {
          if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
          for (const h of grid.get(x * 65536 + y) ?? []) {
            const d = dist(h.p, q);
            if (d < reach && (!best || d < best.d)) best = { ...h, d };
          }
        }
      }
      // Nothing nearer can lie further out than the ring just searched.
      if (best && best.d <= r * this.size) break;
    }
    return best;
  }
}

// ---------------------------------------------------------------------------
// The line or centre

/** Each label's area and centroid in label px, from its outlines. */
export function areas(g: BoundaryGraph): Map<number, { area: number; cx: number; cy: number }> {
  const out = new Map<number, { area: number; cx: number; cy: number }>();
  for (const [label, loops] of g.outlines) {
    let A = 0;
    let X = 0;
    let Y = 0;
    for (const loop of loops) {
      const pts: Point[] = [];
      for (const u of loop) {
        const k = g.chains[u.chain]!.corners;
        const run = u.reversed ? k.slice().reverse() : k;
        pts.push(...(g.chains[u.chain]!.closed ? run : run.slice(0, -1)));
      }
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i]!;
        const q = pts[(i + 1) % pts.length]!;
        const cr = p.x * q.y - q.x * p.y;
        A += cr;
        X += (p.x + q.x) * cr;
        Y += (p.y + q.y) * cr;
      }
    }
    if (A) out.set(label, { area: Math.abs(A) / 2, cx: X / (3 * A), cy: Y / (3 * A) });
  }
  return out;
}

/** What fitting the line or centre reads from one symmetry: its maps, the chains it pairs, and their samples in an index. */
interface Paired {
  gen: Generator;
  maps: { lin: Lin; image: number[] }[];
  cls: ClassOf;
  role: Role[];
  index: SampleIndex;
  /** Samples a fit is read from: hard ones of paired chains, not at an end no other paired chain carries on from. */
  use: (chain: number, k: number) => boolean;
}

function paired(g: BoundaryGraph, work: ChainWork[], features: Feature[], gen: Generator, above?: (upper: number, lower: number) => boolean): Paired {
  const groupOf = new Map<number, number>();
  gen.groups.forEach((grp, i) => grp.forEach((l) => groupOf.set(l, i)));
  const cls: ClassOf = (l) => groupOf.get(l) ?? -1;
  const role = roles(g, work, features, cls, above);
  const ends = pairedEnds(g, role);
  // A paired chain's end where no other paired chain carries on: a few samples there have no exact partner.
  const loose = (chain: number, k: number) => {
    const ch = g.chains[chain]!;
    if (ch.closed) return false;
    const n = work[chain]!.samples.length;
    return (k < 3 && ends.get(ch.from)!.length === 1) || (k >= n - 3 && ends.get(ch.to)!.length === 1);
  };
  const use = (chain: number, k: number) => role[chain] === 'pair' && !work[chain]!.fade[k] && !loose(chain, k);
  return { gen, maps: powers(gen), cls, role, index: new SampleIndex(8, g, work, role, cls, (c, k) => !loose(c, k)), use };
}

/**
 * The centre that best fits the symmetries' boundaries, from `start`: each
 * paired sample's image as near as it can be to the nearest sample of the
 * boundary it maps to (least squares, the pairs found again each time).
 * Coordinates no symmetry fixes stay as they start.
 */
function fitCentre(g: BoundaryGraph, work: ChainWork[], sets: Paired[], start: Point): Point {
  let c = start;
  for (let it = 0; it < SYMMETRY.ITERATIONS; it++) {
    let a = { x: 0, y: 0 };
    let b = { x: 0, y: 0 };
    for (const s of sets) {
      const n = normal(g, work, s, c);
      a = { x: a.x + n.a.x, y: a.y + n.a.y };
      b = { x: b.x + n.b.x, y: b.y + n.b.y };
    }
    const next = { x: a.x > 0 ? -b.x / a.x : c.x, y: a.y > 0 ? -b.y / a.y : c.y };
    const moved = dist(next, c);
    c = next;
    if (moved < 1e-9) break;
  }
  return c;
}

/**
 * One symmetry's normal equations for its centre at c, each coordinate on its
 * own: with M = I − L, each pair's residual is M c + (L p − q), and Mᵀ M is
 * diagonal for the square's symmetries. Returns its diagonal `a` and Mᵀ r summed, `b`.
 */
function normal(g: BoundaryGraph, work: ChainWork[], s: Paired, c: Point): { a: Point; b: Point } {
  let axx = 0;
  let ayy = 0;
  let bx = 0;
  let by = 0;
  for (const { lin, image } of s.maps) {
    const T = about(lin, c);
    const m = [1 - lin[0], -lin[1], -lin[2], 1 - lin[3]];
    g.chains.forEach((ch, chain) => {
      if (s.role[chain] !== 'pair') return;
      const key = pairKey(mapClass(image, s.cls(ch.left)), mapClass(image, s.cls(ch.right)));
      work[chain]!.samples.forEach((p, k) => {
        if (!s.use(chain, k)) return;
        const q = s.index.nearest(isoApply(T, p), key, SYMMETRY.REACH);
        if (!q) return;
        const r = { x: lin[0] * p.x + lin[2] * p.y - q.p.x, y: lin[1] * p.x + lin[3] * p.y - q.p.y };
        axx += m[0]! * m[0]! + m[1]! * m[1]!;
        ayy += m[2]! * m[2]! + m[3]! * m[3]!;
        bx += m[0]! * r.x + m[1]! * r.y;
        by += m[2]! * r.x + m[3]! * r.y;
      });
    });
  }
  return { a: { x: axx, y: ayy }, b: { x: bx, y: by } };
}

const mapClass = (image: number[], cl: number) => (cl < 0 ? cl : image[cl]!);

/** Where the symmetries lie: each one's centre, and which of them share each coordinate. */
export interface Centres {
  /** Each symmetry's centre. A coordinate it doesn't fix is its shapes' centroid's. */
  centre: Point[];
  /** Each symmetry's share of the x and y coordinates: symmetries with one index share it; −1 where it doesn't fix it. */
  share: [number, number][];
}

/**
 * Each symmetry's line or centre fitted on its own; then, coordinate by
 * coordinate, symmetries whose lines or centres lie within SHARE of each
 * other's share it, fitted together.
 */
export function fitCentres(g: BoundaryGraph, work: ChainWork[], features: Feature[], gens: Generator[], above?: (upper: number, lower: number) => boolean): Centres {
  const area = areas(g);
  const sets = gens.map((gen) => paired(g, work, features, gen, above));
  // Starting from the centroid of the shapes' area: their union is symmetric.
  const startOf = (gen: Generator) => {
    let A = 0;
    let X = 0;
    let Y = 0;
    for (const l of gen.groups.flat()) {
      const a = area.get(l);
      if (!a) continue;
      A += a.area;
      X += a.area * a.cx;
      Y += a.area * a.cy;
    }
    return A ? { x: X / A, y: Y / A } : { x: g.width / 2, y: g.height / 2 };
  };
  const start = gens.map(startOf);
  const solo = gens.map((_, i) => fitCentre(g, work, [sets[i]!], start[i]!));
  // Coordinate by coordinate, those within SHARE of each other share it.
  const share: [number, number][] = gens.map(() => [-1, -1]);
  for (const d of [0, 1] as const) {
    const at = (i: number) => (d ? solo[i]!.y : solo[i]!.x);
    const fixing = gens.map((_, i) => i).filter((i) => gens[i]!.fixes[d]).sort((a, b) => at(a) - at(b) || a - b);
    let id = -1;
    fixing.forEach((i, n) => {
      if (n === 0 || at(i) - at(fixing[n - 1]!) > SYMMETRY.SHARE) id++;
      share[i]![d] = id;
    });
  }
  const clusters = (d: 0 | 1) => new Set(share.map((s) => s[d]).filter((v) => v >= 0)).size;
  if (clusters(0) === gens.filter((x) => x.fixes[0]).length && clusters(1) === gens.filter((x) => x.fixes[1]).length) {
    return { centre: gens.map((gen, i) => ({ x: gen.fixes[0] ? solo[i]!.x : start[i]!.x, y: gen.fixes[1] ? solo[i]!.y : start[i]!.y })), share };
  }
  // Fitted together: every symmetry's pairs at once, each shared coordinate one value.
  const centre = fitShared(g, work, sets, share, gens.map((gen, i) => ({ x: gen.fixes[0] ? solo[i]!.x : start[i]!.x, y: gen.fixes[1] ? solo[i]!.y : start[i]!.y })));
  return { centre, share };
}

/** fitCentre for several symmetries at once, each coordinate one value among those that share it. */
function fitShared(g: BoundaryGraph, work: ChainWork[], sets: Paired[], share: [number, number][], start: Point[]): Point[] {
  const ids = (d: 0 | 1) => [...new Set(share.map((s) => s[d]).filter((v) => v >= 0))];
  const value = (d: 0 | 1) => new Map(ids(d).map((id) => {
    const members = share.map((s, i) => (s[d] === id ? i : -1)).filter((i) => i >= 0);
    return [id, members.reduce((s, i) => s + (d ? start[i]!.y : start[i]!.x), 0) / members.length];
  }));
  const xs = value(0);
  const ys = value(1);
  const centreOf = (i: number) => ({ x: share[i]![0] >= 0 ? xs.get(share[i]![0])! : start[i]!.x, y: share[i]![1] >= 0 ? ys.get(share[i]![1])! : start[i]!.y });
  for (let it = 0; it < SYMMETRY.ITERATIONS; it++) {
    const acc = { x: new Map<number, [number, number]>(), y: new Map<number, [number, number]>() };
    sets.forEach((s, i) => {
      const { a, b } = normal(g, work, s, centreOf(i));
      if (share[i]![0] >= 0) {
        const v = acc.x.get(share[i]![0]) ?? [0, 0];
        acc.x.set(share[i]![0], [v[0] + a.x, v[1] + b.x]);
      }
      if (share[i]![1] >= 0) {
        const v = acc.y.get(share[i]![1]) ?? [0, 0];
        acc.y.set(share[i]![1], [v[0] + a.y, v[1] + b.y]);
      }
    });
    let moved = 0;
    for (const [id, [a, b]] of acc.x) if (a > 0) moved = Math.max(moved, Math.abs(-b / a - xs.get(id)!)), xs.set(id, -b / a);
    for (const [id, [a, b]] of acc.y) if (a > 0) moved = Math.max(moved, Math.abs(-b / a - ys.get(id)!)), ys.set(id, -b / a);
    if (moved < 1e-9) break;
  }
  return sets.map((_, i) => centreOf(i));
}

// ---------------------------------------------------------------------------
// Units: shapes a group of symmetries maps onto each other

/** One of a unit's maps: its linear part, the map about the unit's centre, and each group's image. */
export interface Element {
  lin: Lin;
  iso: Matrix;
  inv: Matrix;
  /** Each group's image, by index into Unit.groups (−1 for groups outside the unit). */
  image: number[];
}

/** Boundaries a group of symmetries maps onto each other, and the group: its maps, the identity first. */
export interface Unit {
  elements: Element[];
  centre: Point;
  /** The paired chains it draws. */
  chains: number[];
}

/** The symmetries' shapes, each label's group, and each chain's role, over every symmetry at once. */
export interface Symmetries {
  groups: number[][];
  cls: ClassOf;
  role: Role[];
  units: Unit[];
}

/**
 * The units of a set of symmetries (see the top of this file): the paired
 * chains, in pieces that touch, each with the symmetries that map all its
 * shapes (a quarter turn on the knot's star alone doesn't move the knot), and
 * the group they make about their shared centre. Throws a SolveError
 * where symmetries that move the same shapes can't hold together.
 */
export function symmetryUnits(g: BoundaryGraph, work: ChainWork[], features: Feature[], gens: Generator[], centres: Centres, above?: (upper: number, lower: number) => boolean, name: (label: number) => string = (l) => `shape ${l}`): Symmetries {
  // One list of groups for every symmetry.
  const groups: number[][] = [];
  const groupOf = new Map<number, number>();
  const local = gens.map((gen) =>
    gen.groups.map((grp) => {
      const key = grp.join(' ');
      const at = groupOf.get(grp[0]!);
      if (at !== undefined) {
        if (groups[at]!.join(' ') !== key) throw new SolveError(`Two symmetries take ${name(grp[0]!)} with different shapes.`);
        return at;
      }
      for (const l of grp) if (groupOf.has(l)) throw new SolveError(`Two symmetries take ${name(l)} with different shapes.`);
      groups.push(grp);
      grp.forEach((l) => groupOf.set(l, groups.length - 1));
      return groups.length - 1;
    }),
  );
  const cls: ClassOf = (l) => groupOf.get(l) ?? -1;
  const role = roles(g, work, features, cls, above);

  // Paired chains that touch, in pieces.
  const parent = g.chains.map((_, c) => c);
  const find = (c: number): number => (parent[c] === c ? c : (parent[c] = find(parent[c]!)));
  const atJunction = new Map<number, number>();
  g.chains.forEach((ch, c) => {
    if (role[c] !== 'pair' || ch.closed) return;
    for (const j of [ch.from, ch.to]) {
      const other = atJunction.get(j);
      if (other === undefined) atJunction.set(j, c);
      else parent[find(c)] = find(other);
    }
  });
  const pieces = new Map<number, number[]>();
  g.chains.forEach((_, c) => role[c] === 'pair' && (pieces.get(find(c)) ?? pieces.set(find(c), []).get(find(c))!).push(c));

  // Symmetries of one map about one line or centre act as one, each on its own shapes.
  const merged: { lin: Lin; fixes: [boolean, boolean]; share: [number, number]; centre: Point; image: number[] }[] = [];
  gens.forEach((gen, i) => {
    const share = centres.share[i]!;
    let m = merged.find((x) => linKey(x.lin) === linKey(gen.lin) && x.share[0] === share[0] && x.share[1] === share[1]);
    if (!m) merged.push((m = { lin: gen.lin, fixes: gen.fixes, share, centre: centres.centre[i]!, image: groups.map(() => -1) }));
    local[i]!.forEach((grp, at) => {
      const to = local[i]![gen.image[at]!]!;
      if (m.image[grp]! >= 0 && m.image[grp] !== to) throw new SolveError(`Two symmetries take ${name(groups[grp]![0]!)} to different places.`);
      m.image[grp] = to;
    });
  });
  // Each piece's symmetries: those that map every group it has.
  const unitsBy = new Map<string, { gens: number[]; chains: number[] }>();
  for (const chains of pieces.values()) {
    const has = new Set<number>();
    for (const c of chains) for (const l of [g.chains[c]!.left, g.chains[c]!.right]) if (cls(l) >= 0) has.add(cls(l));
    const applies = merged.map((_, i) => i).filter((i) => [...has].every((grp) => merged[i]!.image[grp]! >= 0));
    if (!applies.length) {
      const labels = [...has].flatMap((grp) => groups[grp]!);
      throw new SolveError(`No one symmetry takes all of ${labels.map(name).join(', ')}, which touch.`);
    }
    const key = applies.join(',');
    const u = unitsBy.get(key) ?? unitsBy.set(key, { gens: applies, chains: [] }).get(key)!;
    u.chains.push(...chains);
  }

  const area = areas(g);
  const units: Unit[] = [];
  for (const { gens: applies, chains } of unitsBy.values()) {
    // One centre: each coordinate shared by every symmetry that fixes it.
    const coord = (d: 0 | 1) => {
      const fixing = applies.filter((i) => merged[i]!.fixes[d]);
      if (fixing.some((i) => merged[i]!.share[d] !== merged[fixing[0]!]!.share[d])) {
        throw new SolveError(`Symmetries about different ${d ? 'horizontal' : 'vertical'} lines take ${groups[cls(g.chains[chains[0]!]!.left) >= 0 ? cls(g.chains[chains[0]!]!.left) : cls(g.chains[chains[0]!]!.right)]!.map(name).join(', ')}.`);
      }
      if (fixing.length) return d ? merged[fixing[0]!]!.centre.y : merged[fixing[0]!]!.centre.x;
      // Not fixed: the centroid of the unit's shapes, where its pieces are cut.
      let A = 0;
      let S = 0;
      const labels = new Set(chains.flatMap((c) => [g.chains[c]!.left, g.chains[c]!.right]).filter((l) => cls(l) >= 0));
      for (const l of labels) {
        const a = area.get(l);
        if (a) (A += a.area), (S += a.area * (d ? a.cy : a.cx));
      }
      return A ? S / A : d ? g.height / 2 : g.width / 2;
    };
    const centre = { x: coord(0), y: coord(1) };
    // The group: every product of the symmetries, each group's image.
    const gensHere = applies.map((i) => merged[i]!);
    const elements = new Map<string, { lin: Lin; image: number[] }>([[linKey(IDENTITY_LIN), { lin: IDENTITY_LIN, image: groups.map((_, i) => i) }]]);
    const queue = [...elements.values()];
    while (queue.length) {
      const e = queue.shift()!;
      for (const gen of gensHere) {
        const lin = linMul(gen.lin, e.lin);
        const image = e.image.map((grp) => (grp < 0 ? -1 : gen.image[grp]!));
        const had = elements.get(linKey(lin));
        if (had) {
          if (had.image.some((v, i) => v !== image[i] && v >= 0 && image[i]! >= 0)) throw new SolveError('These symmetries can’t hold at once: together they take one shape to two different places.');
          continue;
        }
        elements.set(linKey(lin), { lin, image });
        queue.push({ lin, image });
      }
    }
    units.push({
      centre,
      chains: chains.sort((a, b) => a - b),
      elements: [...elements.values()].map(({ lin, image }) => ({ lin, image, iso: about(lin, centre), inv: about(linInv(lin), centre) })),
    });
  }
  return { groups, cls, role, units };
}

// ---------------------------------------------------------------------------
// The part of the plane drawn once

/** Degrees clockwise on screen from +x, in [0, 360). */
const angleOf = (v: Point) => {
  const a = (Math.atan2(v.y, v.x) * 180) / Math.PI;
  return a < 0 ? a + 360 : a;
};
const norm360 = (a: number) => ((a % 360) + 360) % 360;

/** The wedge about the unit's centre drawn once: angles a0 to a0 + width, the start ray included. */
export interface Wedge {
  a0: number;
  width: number;
}

/** Whether a point lies in the wedge. */
export function inWedge(w: Wedge, c: Point, p: Point): boolean {
  return norm360(angleOf({ x: p.x - c.x, y: p.y - c.y }) - w.a0) < w.width;
}

/** The element whose image of the wedge holds p: the one g with g⁻¹(p) in it. */
export function domainOf(u: Unit, w: Wedge, p: Point): number {
  const v = { x: p.x - u.centre.x, y: p.y - u.centre.y };
  for (let i = 0; i < u.elements.length; i++) {
    const back = linApply(linInv(u.elements[i]!.lin), v);
    if (norm360(angleOf(back) - w.a0) < w.width) return i;
  }
  return 0;
}

/**
 * The wedge a unit is drawn from: of those it can be (wedges), the one with
 * no end of a path cut off by another shape's line in it, whose rays pass
 * furthest from the junctions where three paired boundaries meet and from
 * corners, and then with the most of the boundaries' hard samples.
 */
export function chooseWedge(g: BoundaryGraph, work: ChainWork[], u: Unit, paths: Path[], ends: Map<number, string[]>): Wedge {
  const c = u.centre;
  const joints = [...ends].filter(([, l]) => l.length >= 3).map(([j]) => g.junctions[j]!);
  // Where a path is cut off: a little way along it from that end, past any wavering across a line.
  const reach = 2 * SYMMETRY.MIN_RUN;
  const loose = paths.flatMap((p) => {
    const n = p.samples.length;
    const out: Point[] = [];
    if (!p.closed && ends.get(p.from)?.length === 1) out.push(p.samples[Math.min(n - 1, reach)]!.p);
    if (!p.closed && ends.get(p.to)?.length === 1) out.push(p.samples[Math.max(0, n - 1 - reach)]!.p);
    return out;
  });
  const corners = u.chains.flatMap((ch) => work[ch]!.knots.filter((k) => k.corner && k.junction < 0).map((k) => k.pos));
  const hard = u.chains.flatMap((ch) => work[ch]!.samples.filter((_, k) => !work[ch]!.fade[k]));
  const toRay = (w: Wedge, ray: 0 | 1, p: Point) => {
    const d = rayDir(w, ray);
    const along = (p.x - c.x) * d.x + (p.y - c.y) * d.y;
    return along <= 0 ? dist(p, c) : Math.abs(-(p.x - c.x) * d.y + (p.y - c.y) * d.x);
  };
  let best: { w: Wedge; score: number } | null = null;
  for (const w of wedges(u)) {
    const clear = Math.min(30, ...[...joints, ...corners].map((p) => Math.min(toRay(w, 0, p), toRay(w, 1, p))));
    const score = -1000 * loose.filter((p) => inWedge(w, c, p)).length + clear + 1e-4 * hard.filter((p) => inWedge(w, c, p)).length;
    if (!best || score > best.score + 1e-9) best = { w, score };
  }
  return best!.w;
}

/** The wedges a group can draw from: between two neighbouring mirror lines; for turns alone, any start. */
export function wedges(u: Unit): Wedge[] {
  const width = 360 / u.elements.length;
  const mirrors = u.elements.map((e) => mirrorAngle(e.lin)).filter((a): a is number => a !== null);
  if (mirrors.length) {
    const axes = new Set(mirrors.flatMap((a) => [a, a + 180]));
    return [...axes].filter((a) => axes.has(norm360(a + width))).sort((a, b) => a - b).map((a0) => ({ a0, width }));
  }
  const out: Wedge[] = [];
  for (let a0 = 0; a0 < 360; a0 += 5) out.push({ a0, width });
  return out;
}

// ---------------------------------------------------------------------------
// Paths: paired chains joined where only two of them meet

/** A path's sample: its point, chain and index in the chain's own samples. */
export interface PathSample {
  p: Point;
  chain: number;
  k: number;
}

/** Paired chains run end to end through junctions where nothing else paired meets. */
export interface Path {
  uses: { chain: number; reversed: boolean }[];
  closed: boolean;
  /** The junctions it starts and ends at; −1 when closed. */
  from: number;
  to: number;
  samples: PathSample[];
  /** Where each use's samples start, by index into samples. */
  starts: number[];
}

/** The unit's paths, and each junction's paired chain ends. */
export function pathsOf(g: BoundaryGraph, work: ChainWork[], u: Unit, role: Role[]): { paths: Path[]; ends: Map<number, string[]> } {
  const mine = new Set(u.chains);
  const ends = pairedEnds(g, role.map((r, c) => (mine.has(c) ? r : 'none')));
  const used = new Set<number>();
  const paths: Path[] = [];
  const walk = (first: { chain: number; reversed: boolean }, from: number, loop: boolean) => {
    const uses: Path['uses'] = [];
    let cur = first;
    let to = -1;
    for (;;) {
      used.add(cur.chain);
      uses.push(cur);
      const ch = g.chains[cur.chain]!;
      if (ch.closed) break;
      const j = cur.reversed ? ch.from : ch.to;
      const here = ends.get(j)!;
      if (here.length !== 2) {
        to = j;
        break;
      }
      const other = here.find((e) => e !== `${cur.chain}:${cur.reversed ? 'start' : 'end'}`)!;
      const [c, which] = other.split(':');
      const next = { chain: Number(c), reversed: which === 'end' };
      if (used.has(next.chain)) {
        to = loop ? -1 : j;
        break;
      }
      cur = next;
    }
    const samples: PathSample[] = [];
    const starts: number[] = [];
    for (const use of uses) {
      starts.push(samples.length);
      const s = work[use.chain]!.samples;
      const n = s.length;
      for (let i = 0; i < n; i++) {
        const k = use.reversed ? n - 1 - i : i;
        samples.push({ p: s[k]!, chain: use.chain, k });
      }
    }
    paths.push({ uses, closed: loop || g.chains[first.chain]!.closed, from: loop ? -1 : from, to: loop ? -1 : to, samples, starts });
  };
  // Paths from each junction where other than two paired chains meet.
  for (const [j, list] of [...ends].sort((a, b) => a[0] - b[0])) {
    if (list.length === 2) continue;
    for (const e of list) {
      const [c, which] = e.split(':');
      if (used.has(Number(c))) continue;
      walk({ chain: Number(c), reversed: which === 'end' }, j, false);
    }
  }
  // The rest are loops: closed chains, or chains joined in a ring.
  for (const c of u.chains) if (!used.has(c)) walk({ chain: c, reversed: false }, -1, true);
  return { paths, ends };
}

/** Where a path crosses from one element's image of the wedge to another's. */
export interface Crossing {
  /** Index of the last sample before it. */
  i: number;
  /** The point it crosses at, on the line between the two images. */
  at: Point;
  /** Whether it is at a corner that is its own copy across the line. */
  corner: boolean;
}

/** A stretch of a path in one element's image of the wedge. */
export interface Run {
  path: number;
  element: number;
  /** Its samples, i0 to i1 inclusive, by index into the path's (wrapping on a closed path). */
  i0: number;
  i1: number;
  /** What it starts and ends at: a junction, or a crossing. */
  start: { junction: number } | { crossing: Crossing };
  end: { junction: number } | { crossing: Crossing };
}

/** A ray of the wedge as a line through the centre. */
const rayDir = (w: Wedge, ray: 0 | 1): Point => {
  const a = ((w.a0 + (ray ? w.width : 0)) * Math.PI) / 180;
  // Exact for the mirror lines' directions.
  const r = (v: number) => (Math.abs(v) < 1e-12 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-12 ? Math.sign(v) : v);
  return { x: r(Math.cos(a)), y: r(Math.sin(a)) };
};

/**
 * The point on a wedge's ray where the segment from a (in the wedge) to b
 * (outside it) crosses it, exactly on the ray: the centre plus a multiple of
 * its direction.
 */
export function rayCrossing(w: Wedge, c: Point, ray: 0 | 1, a: Point, b: Point): Point {
  const d = rayDir(w, ray);
  // Signed distances from the ray's line.
  const fa = -(a.x - c.x) * d.y + (a.y - c.y) * d.x;
  const fb = -(b.x - c.x) * d.y + (b.y - c.y) * d.x;
  const t = fa === fb ? 0.5 : fa / (fa - fb);
  const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  const s = Math.max(0, (q.x - c.x) * d.x + (q.y - c.y) * d.y);
  return onRay(w, c, ray, s);
}

/** The point at distance s along a wedge's ray, exactly on it: on a vertical or horizontal ray one coordinate is the centre's. */
export function onRay(w: Wedge, c: Point, ray: 0 | 1, s: number): Point {
  const d = rayDir(w, ray);
  return { x: d.x === 0 ? c.x : c.x + d.x * s, y: d.y === 0 ? c.y : c.y + d.y * s };
}

/**
 * Each path cut where it crosses from one element's image of the wedge to
 * another's. A stretch shorter than MIN_RUN between two of one image counts
 * as that image's, so a boundary that wavers across a mirror line crosses it once.
 */
export function runsOf(u: Unit, w: Wedge, paths: Path[], work: ChainWork[]): Run[] {
  const runs: Run[] = [];
  const isCorner = (s: PathSample) => work[s.chain]!.knots.some((k) => k.corner && k.junction < 0 && k.k === s.k);
  const corners = paths.flatMap((p) => p.samples.filter(isCorner));
  paths.forEach((path, pi) => {
    const n = path.samples.length;
    const dom = path.samples.map((s) => domainOf(u, w, s.p));
    // Absorb short stretches between two of one image.
    const stretches = () => {
      const out: { e: number; from: number; len: number }[] = [];
      for (let i = 0; i < n; i++) {
        if (out.length && out[out.length - 1]!.e === dom[i]) out[out.length - 1]!.len++;
        else out.push({ e: dom[i]!, from: i, len: 1 });
      }
      if (path.closed && out.length > 1 && out[0]!.e === out[out.length - 1]!.e) {
        const last = out.pop()!;
        out[0] = { e: last.e, from: last.from, len: last.len + out[0]!.len };
      }
      return out;
    };
    for (let guard = 0; guard < n; guard++) {
      const st = stretches();
      const m = st.length;
      // A short stretch between two of one image, or at an open path's end.
      const short = st.findIndex((s, i) => {
        if (s.len >= SYMMETRY.MIN_RUN || m < 2) return false;
        const prev = path.closed ? st[(i - 1 + m) % m] : st[i - 1];
        const next = path.closed ? st[(i + 1) % m] : st[i + 1];
        return (m > 2 && !!prev && !!next && prev.e === next.e) || (!path.closed && (!prev || !next));
      });
      if (short < 0) break;
      const s = st[short]!;
      const e = (path.closed ? st[(short - 1 + m) % m] : (st[short - 1] ?? st[short + 1]))!.e;
      for (let i = 0; i < s.len; i++) dom[(s.from + i) % n] = e;
    }
    // Where a path crosses a mirror's line near a corner that is its own copy (no other corner lies nearer its image, within 2 REACH), it crosses at that corner, on the line.
    const at = new Map<number, Point>();
    {
      const st0 = stretches();
      for (let idx = 0; idx < st0.length; idx++) {
        if (!path.closed && idx === st0.length - 1) break;
        const s = st0[idx]!;
        const t = st0[(idx + 1) % st0.length]!;
        const b = (s.from + s.len - 1) % n;
        const lin = linMul(u.elements[t.e]!.lin, linInv(u.elements[s.e]!.lin));
        if (mirrorAngle(lin) === null) continue;
        const M = about(lin, u.centre);
        let best: { i: number; off: number } | null = null;
        for (let off = -4 * SYMMETRY.CORNER; off <= 4 * SYMMETRY.CORNER; off++) {
          const raw = b + off;
          if (!path.closed && (raw < 0 || raw >= n)) continue;
          const i = ((raw % n) + n) % n;
          const ps = path.samples[i]!;
          if (!isCorner(ps)) continue;
          const image = isoApply(M, ps.p);
          const self = dist(image, ps.p);
          if (self > 2 * SYMMETRY.REACH || corners.some((c) => c !== ps && dist(image, c.p) < self)) continue;
          if (!best || Math.abs(off) < Math.abs(best.off)) best = { i, off };
        }
        if (!best) continue;
        // The stretch either side ends at the corner.
        if (best.off < 0) for (let k = best.off + 1; k <= 0; k++) dom[(((b + k) % n) + n) % n] = t.e;
        else for (let k = 1; k <= best.off; k++) dom[(b + k) % n] = s.e;
        const p = path.samples[best.i]!.p;
        const q = isoApply(M, p);
        at.set(best.i, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
      }
    }
    const st = stretches();
    if (st.length === 1 && path.closed) {
      runs.push({ path: pi, element: st[0]!.e, i0: 0, i1: n - 1, start: { junction: -1 }, end: { junction: -1 } });
      return;
    }
    // Crossings between stretches, on the wedge's ray, seen from the image before.
    const crossingAfter = (i: number): Crossing => {
      const e = dom[i]!;
      const inv = u.elements[e]!.inv;
      const a = isoApply(inv, path.samples[i]!.p);
      const b = isoApply(inv, path.samples[(i + 1) % n]!.p);
      // The ray it leaves by: the one whose side b lies beyond.
      const side = (ray: 0 | 1) => {
        const d = rayDir(w, ray);
        const f = -(b.x - u.centre.x) * d.y + (b.y - u.centre.y) * d.x;
        return ray === 0 ? f < 0 : f > 0;
      };
      const ray: 0 | 1 = side(0) && !side(1) ? 0 : !side(0) && side(1) ? 1 : norm360(angleOf({ x: b.x - u.centre.x, y: b.y - u.centre.y }) - w.a0) > 180 + w.width / 2 ? 0 : 1;
      return { i, at: at.get(i) ?? isoApply(u.elements[e]!.iso, rayCrossing(w, u.centre, ray, a, b)), corner: at.has(i) };
    };
    st.forEach((s, idx) => {
      const i0 = s.from;
      const i1 = (s.from + s.len - 1) % n;
      const first = idx === 0 && !path.closed;
      const last = idx === st.length - 1 && !path.closed;
      const prev = st[(idx - 1 + st.length) % st.length]!;
      const startCross = crossingAfter((prev.from + prev.len - 1) % n);
      runs.push({
        path: pi,
        element: s.e,
        i0,
        i1,
        start: first ? { junction: path.from } : { crossing: startCross },
        end: last ? { junction: path.to } : { crossing: crossingAfter(i1) },
      });
    });
  });
  return runs;
}

// ---------------------------------------------------------------------------
// Atoms: the stretches in the wedge, each drawn once from every copy's pixels

/** A unit's boundaries cut into the stretches drawn once and the rest, mapped from them. */
export interface Layout {
  unit: Unit;
  wedge: Wedge;
  paths: Path[];
  runs: Run[];
  /** Each junction's paired chain ends. */
  ends: Map<number, string[]>;
}

export function layoutOf(g: BoundaryGraph, work: ChainWork[], u: Unit, role: Role[]): Layout {
  const { paths, ends } = pathsOf(g, work, u, role);
  const wedge = chooseWedge(g, work, u, paths, ends);
  return { unit: u, wedge, paths, runs: runsOf(u, wedge, paths, work), ends };
}

/** A sample of a stretch drawn once, averaged with its copies: where, whether only fades were averaged, how many copies (itself included), and which elements' copies. */
export interface MeanSample {
  p: Point;
  fade: boolean;
  copies: number;
  by: number[];
}

/** A turn and a shift, p ↦ R(p − from) + to, R turning by the angle whose cosine and sine are given. */
interface Rigid {
  from: Point;
  to: Point;
  cos: number;
  sin: number;
}
const rigidApply = (A: Rigid, p: Point): Point => {
  const x = p.x - A.from.x;
  const y = p.y - A.from.y;
  return { x: A.cos * x - A.sin * y + A.to.x, y: A.sin * x + A.cos * y + A.to.y };
};
/** The turn and shift that best take points a onto points b, weighted, by least squares. */
function rigidFit(a: Point[], b: Point[], w: number[]): Rigid {
  let W = 0;
  const ca = { x: 0, y: 0 };
  const cb = { x: 0, y: 0 };
  a.forEach((p, i) => {
    W += w[i]!;
    ca.x += p.x * w[i]!;
    ca.y += p.y * w[i]!;
    cb.x += b[i]!.x * w[i]!;
    cb.y += b[i]!.y * w[i]!;
  });
  const from = { x: ca.x / W, y: ca.y / W };
  const to = { x: cb.x / W, y: cb.y / W };
  let dot = 0;
  let cross = 0;
  a.forEach((p, i) => {
    const u = { x: p.x - from.x, y: p.y - from.y };
    const v = { x: b[i]!.x - to.x, y: b[i]!.y - to.y };
    dot += w[i]! * (u.x * v.x + u.y * v.y);
    cross += w[i]! * (u.x * v.y - u.y * v.x);
  });
  const l = Math.hypot(dot, cross) || 1;
  return { from, to, cos: dot / l, sin: cross / l };
}

/**
 * Each stretch drawn once (a run in the wedge), its samples averaged with
 * each copy's matching point, mapped into the wedge. A copy is matched to
 * the stretch it lies along (most of its samples nearest it) in order: from
 * the end of the copy nearer the stretch's start, each sample of the stretch
 * to the nearest point a little way on along the copy, so a match never runs
 * back or jumps across a sharp point to the copy's other side. The copy is
 * first turned and shifted onto the stretch as well as it fits (at most
 * MAX_TURN), so copies of a shape drawn a little turned, as the eye's tilted
 * lids, match tip to tip; a copy that shares both the stretch's ends is
 * matched by share of length. Past a copy's end, and further than REACH from
 * it, a sample has no match in it; where a copy's matches end inside the
 * stretch, as where it is cut off by another shape's line, it weighs less
 * over the last 2 REACH samples it matches, so the average doesn't jump
 * there. Fades weigh little beside hard edges. Returns, by run index, the
 * averaged samples.
 */
export function meanSamples(g: BoundaryGraph, work: ChainWork[], sym: Symmetries, lay: Layout): Map<number, MeanSample[]> {
  const { unit: u, paths, runs } = lay;
  const keyOf = (s: PathSample, image: number[]) => pairKey(mapClass(image, sym.cls(g.chains[s.chain]!.left)), mapClass(image, sym.cls(g.chains[s.chain]!.right)));
  const invImage = u.elements.map((e) => u.elements.find((f) => linKey(f.lin) === linKey(linInv(e.lin)))!.image);
  const samplesOf = (r: Run) => {
    const path = paths[r.path]!;
    const n = path.samples.length;
    const len = (r.i1 - r.i0 + n) % n + 1;
    return Array.from({ length: len }, (_, s) => path.samples[(r.i0 + s) % n]!);
  };
  // The stretches drawn once, their samples, and each sample's class pair.
  const reps = runs.map((r, ri) => ({ r, ri })).filter(({ r }) => r.element === 0);
  const repPts = new Map(reps.map(({ ri, r }) => [ri, samplesOf(r)]));
  // The stretches' samples by class pair, in cells REACH wide: the nearest within REACH lies in the 3 × 3 cells around.
  const cell = (cx: number, cy: number, key: string) => `${cx},${cy},${key}`;
  const repCells = new Map<string, { ri: number; order: number; s: number; p: Point }[]>();
  [...repPts].forEach(([ri, ps], order) =>
    ps.forEach((x, s) => {
      const c = cell(Math.floor(x.p.x / SYMMETRY.REACH), Math.floor(x.p.y / SYMMETRY.REACH), keyOf(x, u.elements[0]!.image));
      (repCells.get(c) ?? repCells.set(c, []).get(c)!).push({ ri, order, s, p: x.p });
    }),
  );
  const nearestRep = (q: Point, key: string) => {
    let best = null as { ri: number; order: number; s: number; d: number } | null;
    const cx = Math.floor(q.x / SYMMETRY.REACH);
    const cy = Math.floor(q.y / SYMMETRY.REACH);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const x of repCells.get(cell(cx + dx, cy + dy, key)) ?? []) {
          const d = dist(x.p, q);
          // The first of equals in stretch and sample order, as a search of them all in that order finds.
          if (d <= SYMMETRY.REACH && (!best || d < best.d || (d === best.d && (x.order < best.order || (x.order === best.order && x.s < best.s))))) best = { ri: x.ri, order: x.order, s: x.s, d };
        }
      }
    }
    return best;
  };
  /** Each sample of a stretch matched in order along a copy P: the copy's segment, the share along it, and how far; null where none. */
  const walk = (P: Point[], rep: PathSample[]) => {
    const m = P.length;
    const found: ({ k: number; t: number; d: number } | null)[] = rep.map(() => null);
    // Where the copy starts along the stretch: its first point's nearest sample.
    let j = 0;
    const W = 12;
    for (let s = 0; s < rep.length; s++) {
      const q = rep[s]!.p;
      let best: { k: number; t: number; d: number } | null = null;
      for (let k = Math.max(0, j - 1); k < Math.min(m - 1, j + W); k++) {
        const a = P[k]!;
        const b = P[k + 1]!;
        const ab = { x: b.x - a.x, y: b.y - a.y };
        const l2 = ab.x * ab.x + ab.y * ab.y;
        const t = l2 ? Math.max(0, Math.min(1, ((q.x - a.x) * ab.x + (q.y - a.y) * ab.y) / l2)) : 0;
        const d = dist({ x: a.x + ab.x * t, y: a.y + ab.y * t }, q);
        if (!best || d < best.d) best = { k, t, d };
      }
      if (!best) continue;
      // Before the copy's start or past its end: no match there.
      const before = best.k === 0 && best.t === 0;
      const after = best.k === m - 2 && best.t === 1;
      if ((before || after) && best.d > 1) {
        if (after) break;
        continue;
      }
      if (best.d > SYMMETRY.REACH) continue;
      j = best.k;
      found[s] = best;
    }
    return found;
  };
  /** Each sample of a stretch matched to the point as far along a copy P, by share of length, as it is along the stretch; none further than REACH. */
  const alongBoth = (P: Point[], rep: PathSample[]) => {
    const cum = (ps: Point[]) => ps.reduce<number[]>((acc, p, i) => (acc.push(i ? acc[i - 1]! + dist(ps[i - 1]!, p) : 0), acc), []);
    const R = cum(rep.map((x) => x.p));
    const C = cum(P);
    const scale = R[R.length - 1]! > 0 ? C[C.length - 1]! / R[R.length - 1]! : 0;
    let k = 0;
    return rep.map((x, s) => {
      const u = R[s]! * scale;
      while (k < P.length - 2 && C[k + 1]! < u) k++;
      const l = C[k + 1]! - C[k]!;
      const t = l > 0 ? Math.max(0, Math.min(1, (u - C[k]!) / l)) : 0;
      const d = dist(pointAlong(P, { k, t }), x.p);
      return d <= SYMMETRY.REACH || s === 0 || s === rep.length - 1 ? { k, t, d } : null;
    });
  };
  const pointAlong = (P: Point[], f: { k: number; t: number }): Point => {
    const a = P[f.k]!;
    const b = P[f.k + 1]!;
    return { x: a.x + (b.x - a.x) * f.t, y: a.y + (b.y - a.y) * f.t };
  };
  // Each sample's matches: for each element, the point, its fade and its weight's share, the nearer where two copies match it.
  type Match = { p: Point; fade: boolean; d: number; taper: number };
  const matches = new Map<number, Map<number, Match>[]>(reps.map(({ ri }) => [ri, repPts.get(ri)!.map(() => new Map())]));
  runs.forEach((r) => {
    if (r.element === 0) return;
    const e = u.elements[r.element]!;
    const copy = samplesOf(r);
    const pts = copy.map((x) => isoApply(e.inv, x.p));
    // The stretch it lies along: where most of its samples lie nearest.
    const votes = new Map<number, number>();
    for (let k = 0; k < copy.length; k += 3) {
      const hit = nearestRep(pts[k]!, keyOf(copy[k]!, invImage[r.element]!));
      if (hit) votes.set(hit.ri, (votes.get(hit.ri) ?? 0) + 1);
    }
    const ri = [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
    if (ri === undefined || pts.length < 2) return;
    const rep = repPts.get(ri)!;
    // Run the copy the way the stretch runs.
    const fwd = dist(rep[0]!.p, pts[0]!) + dist(rep[rep.length - 1]!.p, pts[pts.length - 1]!) <= dist(rep[0]!.p, pts[pts.length - 1]!) + dist(rep[rep.length - 1]!.p, pts[0]!);
    const order = fwd ? pts.map((_, k) => k) : pts.map((_, k) => pts.length - 1 - k);
    const P = order.map((k) => pts[k]!);
    const F = order.map((k) => !!work[copy[k]!.chain]!.fade[copy[k]!.k]);
    const fadeAt = (f: { k: number; t: number }) => (f.t < 0.5 ? F[f.k]! : F[f.k + 1]!);
    // Ends where the copy and the stretch cross one line at one point (the eye's right point, seen from either lid), or each at a corner that is its own copy across it, near each other (the eye's two inner points): matched to each other.
    const rr = runs[ri]!;
    const same = (x: Run['start'], y: Run['start']) => {
      if (!('crossing' in x) || !('crossing' in y)) return false;
      const d = dist(isoApply(e.inv, x.crossing.at), y.crossing.at);
      return d <= SYMMETRY.ANCHOR || (x.crossing.corner && y.crossing.corner && d <= SYMMETRY.REACH);
    };
    const anchors = { start: same(fwd ? r.start : r.end, rr.start), end: same(fwd ? r.end : r.start, rr.end) };
    const anchor = (found: ({ k: number; t: number; d: number } | null)[], Q: Point[]) => {
      const m = Q.length;
      if (anchors.start) found[0] = { k: 0, t: 0, d: dist(Q[0]!, rep[0]!.p) };
      if (anchors.end) found[rep.length - 1] = { k: m - 2, t: 1, d: dist(Q[m - 1]!, rep[rep.length - 1]!.p) };
      return found;
    };
    // Turned and shifted onto the stretch, its anchored ends weighing as much as a quarter of its matches, and matched again, a few times;
    // a copy that shares both the stretch's ends is matched by the share of its length instead, end to end.
    let found = anchors.start && anchors.end ? alongBoth(P, rep) : anchor(walk(P, rep), P);
    for (let round = 0; round < 3 && !(anchors.start && anchors.end); round++) {
      const a: Point[] = [];
      const b: Point[] = [];
      const w: number[] = [];
      found.forEach((f, s) => {
        if (!f) return;
        a.push(pointAlong(P, f));
        b.push(rep[s]!.p);
        w.push(fadeAt(f) ? SYMMETRY.FADE_WEIGHT : 1);
      });
      if (a.length < SYMMETRY.MIN_RUN) break;
      const heavy = Math.max(1, a.length / 4);
      if (anchors.start) w[0] = heavy;
      if (anchors.end) w[w.length - 1] = heavy;
      const A = rigidFit(a, b, w);
      if (Math.abs(Math.atan2(A.sin, A.cos)) > (SYMMETRY.MAX_TURN * Math.PI) / 180) break;
      const turned = P.map((p) => rigidApply(A, p));
      found = anchor(walk(turned, rep), turned);
    }
    // Where the copy's matches end inside the stretch, it weighs less over its last 2 REACH samples, so the average doesn't jump where it ends.
    const first = found.findIndex((f) => f);
    const last = found.length - 1 - [...found].reverse().findIndex((f) => f);
    const L = 2 * SYMMETRY.REACH;
    const out = matches.get(ri)!;
    found.forEach((f, s) => {
      if (!f) return;
      const taper = Math.min(1, first > 0 ? (s - first + 1) / L : 1, last < rep.length - 1 ? (last - s + 1) / L : 1);
      const had = out[s]!.get(r.element);
      if (!had || f.d < had.d) out[s]!.set(r.element, { p: pointAlong(P, f), fade: fadeAt(f), d: f.d, taper });
    });
  });
  const out = new Map<number, MeanSample[]>();
  for (const { ri } of reps) {
    const rep = repPts.get(ri)!;
    out.set(
      ri,
      rep.map((ps, s) => {
        const own = !!work[ps.chain]!.fade[ps.k];
        const w0 = own ? SYMMETRY.FADE_WEIGHT : 1;
        const here = [...matches.get(ri)![s]!].sort((a, b) => a[0] - b[0]);
        let x = ps.p.x * w0;
        let y = ps.p.y * w0;
        let W = w0;
        let hard = !own;
        const by: number[] = [];
        for (const [e, hit] of here) {
          const w = (hit.fade ? SYMMETRY.FADE_WEIGHT : 1) * hit.taper;
          x += hit.p.x * w;
          y += hit.p.y * w;
          W += w;
          hard ||= !hit.fade;
          by.push(e);
        }
        return { p: { x: x / W, y: y / W }, fade: !hard, copies: by.length + 1, by };
      }),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Solving with symmetries

/** A stretch drawn once, as a chain of its own in the extended fit. */
interface Atom {
  unit: number;
  /** Its chain in the extended fit. */
  chain: number;
  /** The fit's chain it is a stretch of, and whether it runs that chain backwards. */
  source: number;
  reversed: boolean;
  /** Its class pair (the source chain's). */
  key: string;
  /** The path it is a stretch of, by index into its unit's layout. */
  path: number;
  /** Each end: a junction of the fit, or a crossing (a junction of the extended fit) with the element on its far side. */
  ends: ({ junction: number } | { crossing: number; at: Point; far: number })[];
}

/** What symmetry hands back to fitting: each chain's drawing where it changed, by chain. */
export interface SymmetricFit {
  drawn: Map<number, ChainDrawing>;
  /** Chains whose knots solving moved, to be drawn again from the fit's work (not in `drawn`). */
  dirty: Set<number>;
  /** Where a symmetry pairs a boundary with nothing, so it keeps its own fit: the parts of chains drawn between their copies, the parts of the wedge's drawing no copy is drawn from, and the chains with no copy anywhere along them. */
  own: { parts: ChainDrawing[]; chains: Set<number> };
  /** The stretches widths hold (widths.ts), in the plane their pairs lie in. */
  held: HeldStretch[];
}

/** The tangent of a polyline near an index, from a few points either side. */
function polyTangent(pts: Point[], i: number): Point {
  const a = pts[Math.max(0, i - 3)]!;
  const b = pts[Math.min(pts.length - 1, i + 3)]!;
  return unitOf({ x: b.x - a.x, y: b.y - a.y });
}
const unitOf = (v: Point): Point => {
  const l = Math.hypot(v.x, v.y);
  return l ? { x: v.x / l, y: v.y / l } : { x: 1, y: 0 };
};

/**
 * Holds a fit to its constraints with symmetries among them (see the top of
 * this file): every symmetric stretch drawn once, solved with the other
 * constraints at once, and every copy mapped from it. Returns the chains
 * drawn anew and those to draw again.
 */
export function applySymmetry(g: BoundaryGraph, work: ChainWork[], features: Feature[], smooth: SmoothEnds, m: Matrix, input: SolveInput): SymmetricFit {
  const name = input.name ?? ((l: number) => (l ? `shape ${l}` : 'the background'));
  const symCons = input.constraints.filter((c): c is SymmetryConstraint => c.kind === 'mirror' || c.kind === 'turn');
  for (const c of symCons) {
    for (const l of c.shapes.flat(2)) if (input.fixedLabels?.has(l)) throw new SolveError(`${cap(name(l))} is lettering, which suggestions leave as it is.`);
    for (const l of c.shapes.flat(2)) if (!g.outlines.has(l)) throw new SolveError(`The outline has changed: there is no ${name(l)}.`);
  }
  const gens = symCons.map(generatorOf);
  const centres = fitCentres(g, work, features, gens, input.above);
  const sym = symmetryUnits(g, work, features, gens, centres, input.above, name);
  const layouts = sym.units.map((u) => layoutOf(g, work, u, sym.role));
  const means = layouts.map((lay) => meanSamples(g, work, sym, lay));
  const unitOfChain = new Map<number, number>();
  sym.units.forEach((u, ui) => u.chains.forEach((c) => unitOfChain.set(c, ui)));

  // The extended fit: the fit's chains, the unit chains emptied (drawn from atoms instead), then the atoms.
  const chains = [...g.chains];
  const junctions = [...g.junctions];
  const ext: ChainWork[] = work.map((cw, c) => (unitOfChain.has(c) ? { ...cw, knots: [], pieces: [] } : cw));
  const atoms: Atom[] = [];
  const rails = new Map<number, Line>();
  // Corners of the unit chains, to match an atom's corners with its copies'.
  // A junction only two of them pass is one where the outline turns there (they leave it less than 150° apart): the L's corner, whose half turn ends the boundary between two shapes.
  const cornersOf = new Map<number, Point[]>();
  const giveWayOf = new Map<number, Point[]>();
  sym.units.forEach((u, ui) => {
    const leaving = new Map<number, Point[]>();
    for (const c of u.chains) {
      const ch = g.chains[c]!;
      const s = work[c]!.samples;
      if (ch.closed || s.length < 2) continue;
      const k = Math.min(4, s.length - 1);
      for (const [j, from, to] of [[ch.from, s[0]!, s[k]!], [ch.to, s[s.length - 1]!, s[s.length - 1 - k]!]] as const) {
        const l = dist(from, to) || 1;
        (leaving.get(j) ?? leaving.set(j, []).get(j)!).push({ x: (to.x - from.x) / l, y: (to.y - from.y) / l });
      }
    }
    const turns = [...leaving].filter(([, v]) => v.length === 2 && v[0]!.x * v[1]!.x + v[0]!.y * v[1]!.y > Math.cos((150 * Math.PI) / 180)).map(([j]) => g.junctions[j]!);
    cornersOf.set(ui, [...u.chains.flatMap((c) => work[c]!.knots.filter((k) => k.corner && k.junction < 0).map((k) => k.pos)), ...turns]);
    // Where a line or arc gives way to a curve, smoothly.
    giveWayOf.set(ui, u.chains.flatMap((c) => work[c]!.knots.filter((k, i) => !k.corner && k.junction < 0 && givesWay(work[c]!, i)).map((k) => k.pos)));
  });

  layouts.forEach((lay, ui) => {
    const u = lay.unit;
    const runsOfPath = new Map<number, number[]>();
    lay.runs.forEach((r, ri) => runsOfPath.set(r.path, [...(runsOfPath.get(r.path) ?? []), ri]));
    lay.runs.forEach((r, ri) => {
      if (r.element !== 0) return;
      const path = lay.paths[r.path]!;
      const n = path.samples.length;
      const mean = means[ui]!.get(ri)!;
      const len = mean.length;
      // The runs either side, for the element beyond a crossing.
      const mine = runsOfPath.get(r.path)!;
      const at = mine.indexOf(ri);
      const prev = lay.runs[mine[(at - 1 + mine.length) % mine.length]!]!;
      const next = lay.runs[mine[(at + 1) % mine.length]!]!;
      // Split where the path passes from one chain to the next.
      const pieces: { from: number; to: number }[] = [];
      let from = 0;
      for (let s = 1; s < len; s++) {
        const a = path.samples[(r.i0 + s - 1) % n]!;
        const b = path.samples[(r.i0 + s) % n]!;
        if (a.chain !== b.chain) {
          pieces.push({ from, to: s - 1 });
          from = s;
        }
      }
      pieces.push({ from, to: len - 1 });
      const wholeLoop = path.closed && 'junction' in r.start && r.start.junction < 0;
      pieces.forEach((span, si) => {
        const first = path.samples[(r.i0 + span.from) % n]!;
        const c = first.chain;
        const use = path.uses.find((x) => x.chain === c)!;
        const ch = g.chains[c]!;
        const startEnd = si === 0 && !wholeLoop ? r.start : { junction: use.reversed ? ch.to : ch.from };
        const endEnd = si === pieces.length - 1 && !wholeLoop ? r.end : { junction: use.reversed ? ch.from : ch.to };
        const toEnd = (e: Run['start'], far: Run): Atom['ends'][number] => {
          if ('junction' in e) return { junction: e.junction };
          junctions.push(e.crossing.at);
          return { crossing: junctions.length - 1, at: e.crossing.at, far: far.element };
        };
        const ends: Atom['ends'] = wholeLoop && pieces.length === 1 && ch.closed ? [] : [toEnd(startEnd, prev), toEnd(endEnd, next)];
        const ms = mean.slice(span.from, span.to + 1);
        const ks = ms.map((_, s) => path.samples[(r.i0 + span.from + s) % n]!.k);
        const atom = buildAtom(g, work, u, c, use.reversed, ks, ms, ends, cornersOf.get(ui)!, giveWayOf.get(ui)!, lay.wedge, (j) => lay.ends.get(j)?.length === 2);
        const index = chains.length;
        chains.push({ corners: [], closed: !ends.length, right: use.reversed ? ch.left : ch.right, left: use.reversed ? ch.right : ch.left, from: ends.length ? endJunction(ends[0]!) : -1, to: ends.length ? endJunction(ends[1]!) : -1 });
        ext.push(atom);
        atoms.push({ unit: ui, chain: index, source: c, reversed: use.reversed, key: pairKey(sym.cls(ch.left), sym.cls(ch.right)), path: r.path, ends });
        for (const e of ends) if ('crossing' in e) rails.set(e.crossing, railOf(u, lay.wedge, e.at));
      });
    });
  });
  // Across a turn's ray, a crossing and the one its element maps it from are one point: the earlier atom's, mapped.
  const partnerOf = new Map<string, { atom: Atom; end: number; element: number }>();
  for (const a of atoms) {
    a.ends.forEach((e, i) => {
      if (!('crossing' in e)) return;
      const u = layouts[a.unit]!.unit;
      const el = u.elements[e.far]!;
      const back = isoApply(el.inv, e.at);
      let best: { atom: Atom; end: number; d: number } | null = null;
      for (const b of atoms) {
        if (b.unit !== a.unit) continue;
        b.ends.forEach((f, k) => {
          if (!('crossing' in f)) return;
          const d = dist(f.at, back);
          if (d <= SYMMETRY.REACH / 2 && (!best || d < best.d)) best = { atom: b, end: k, d };
        });
      }
      if (best) partnerOf.set(`${a.chain}:${i}`, { atom: (best as { atom: Atom }).atom, end: (best as { end: number }).end, element: e.far });
    });
  }
  for (const a of atoms) {
    a.ends.forEach((e, i) => {
      const p = partnerOf.get(`${a.chain}:${i}`);
      if (!('crossing' in e) || !p || p.atom === a || p.atom.chain < a.chain) return;
      // This atom's crossing leads: its partner's sits at its map back, leaving in its direction mapped back.
      const u = layouts[a.unit]!.unit;
      const el = u.elements[p.element]!;
      const mine = i === 0 ? ext[a.chain]!.knots[0]! : ext[a.chain]!.knots[ext[a.chain]!.knots.length - 1]!;
      const ks = ext[p.atom.chain]!.knots;
      const theirs = p.end === 0 ? ks[0]! : ks[ks.length - 1]!;
      theirs.pos = isoApply(el.inv, mine.pos);
      theirs.corner = mine.corner;
      if (mine.tangent) {
        // Leaving this atom's end runs on into the partner's map: forward from its start, back along it from its end.
        const t = linApply(linInv(el.lin), mine.tangent);
        const out = i === 1 ? t : { x: -t.x, y: -t.y };
        theirs.tangent = p.end === 0 ? out : { x: -out.x, y: -out.y };
      } else theirs.tangent = null;
      const f = p.atom.ends[p.end]!;
      if ('crossing' in f) {
        junctions[f.crossing] = theirs.pos;
        p.atom.ends[p.end] = { ...f, at: theirs.pos };
      }
    });
  }
  const G: BoundaryGraph = { ...g, chains, junctions };
  return finishSymmetry(G, g, work, ext, features, smooth, m, input, sym, layouts, atoms, rails, unitOfChain, name, partnerOf);
}

const endJunction = (e: Atom['ends'][number]) => ('junction' in e ? e.junction : e.crossing);
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** The line of the wedge's ray a crossing lies on. */
function railOf(u: Unit, w: Wedge, at: Point): Line {
  const a = norm360(angleOf({ x: at.x - u.centre.x, y: at.y - u.centre.y }) - w.a0);
  const ray: 0 | 1 = Math.min(a, 360 - a) <= Math.abs(a - w.width) ? 0 : 1;
  const d = rayDir(w, ray);
  return { cx: u.centre.x, cy: u.centre.y, dx: d.x, dy: d.y };
}

/**
 * An atom's work: its averaged samples, and its knots and pieces from its
 * chain's (cut where it crosses a line of the wedge). A corner its copies
 * don't all have is drawn smooth, and a smooth knot between two curves goes;
 * a corner its copies have sits where they average.
 */
function buildAtom(g: BoundaryGraph, work: ChainWork[], u: Unit, c: number, reversed: boolean, ks: number[], ms: MeanSample[], ends: Atom['ends'], corners: Point[], giveWay: Point[], w: Wedge, sliding: (j: number) => boolean): ChainWork {
  const ch = g.chains[c]!;
  const cw = work[c]!;
  const N = cw.samples.length;
  const n = ms.length;
  const pts = ms.map((s) => s.p);
  const samples = pts;
  const tol = Float64Array.from(ks.map((k) => cw.tol[k]!));
  const fade = Uint8Array.from(ms.map((s) => (s.fade ? 1 : 0)));
  const owner = new Int32Array(n).fill(-1);
  // The atom index of a chain index, or null outside the atom.
  const toAtom = (k: number): number => {
    let j = reversed ? ks[0]! - k : k - ks[0]!;
    if (ch.closed) j = ((j % N) + N) % N;
    return j;
  };
  const copyPiece = (k: number): Piece => {
    const p = cw.pieces[pieceAt(cw, k)]!;
    return { kind: p.kind, feature: p.feature, line: p.line, circle: p.circle, ...(p.ellipse ? { ellipse: p.ellipse } : {}) };
  };
  if (!ends.length) {
    // A whole closed chain in the wedge: its own knots and pieces.
    const knots: Knot[] = cw.knots.map((k) => ({ ...k, k: toAtom(k.k), tangent: k.tangent && reversed ? { x: -k.tangent.x, y: -k.tangent.y } : k.tangent, pos: k.pos }));
    const order = knots.map((_, i) => i).sort((a, b) => knots[a]!.k - knots[b]!.k);
    const K = cw.knots.length;
    // Piece i runs from knot i to knot i + 1; backwards, from knot i + 1 to i.
    const pieces = order.map((i) => ({ ...cw.pieces[reversed ? (i - 1 + K) % K : i]! }));
    return { samples, tol, fade, owner, knots: order.map((i) => knots[i]!), pieces: K ? pieces : cw.pieces.map((p) => ({ ...p })) };
  }
  // End knots.
  const endKnot = (e: Atom['ends'][number], atStart: boolean): Knot => {
    const k = atStart ? -0.5 : n - 0.5;
    if ('junction' in e) {
      // The chain's own knot at that end, run the atom's way.
      const own = (atStart !== reversed ? cw.knots[0] : cw.knots[cw.knots.length - 1])!;
      const t = own.tangent && reversed ? { x: -own.tangent.x, y: -own.tangent.y } : own.tangent;
      return { k, junction: e.junction, corner: own.corner, tangent: t, ...(own.exact ? { exact: true } : {}), pos: g.junctions[e.junction]! };
    }
    // A crossing: across a mirror's line, the outline crosses it square, on it.
    const along = polyTangent(pts, atStart ? 0 : n - 1);
    const rail = railOf(u, w, e.at);
    const mirror = u.elements.some((el) => {
      const a = mirrorAngle(el.lin);
      return a !== null && Math.abs(Math.sin(((a - (Math.atan2(rail.dy, rail.dx) * 180) / Math.PI) * Math.PI) / 180)) < 1e-9;
    });
    let pos = e.at;
    let tangent = along;
    if (mirror) {
      const end = pts[atStart ? 0 : n - 1]!;
      const s = (end.x - rail.cx) * rail.dx + (end.y - rail.cy) * rail.dy;
      pos = { x: rail.dx === 0 ? rail.cx : rail.cx + rail.dx * s, y: rail.dy === 0 ? rail.cy : rail.cy + rail.dy * s };
      const across = { x: -rail.dy, y: rail.dx };
      tangent = across.x * along.x + across.y * along.y >= 0 ? across : { x: -across.x, y: -across.y };
    }
    return { k, junction: e.crossing, corner: false, tangent, exact: mirror, pos };
  };
  const start = endKnot(ends[0]!, true);
  const end = endKnot(ends[1]!, false);
  // Own knots inside.
  let inner: Knot[] = cw.knots
    .filter((k) => k.junction < 0)
    .map((k) => ({ ...k, k: toAtom(k.k), tangent: k.tangent && reversed ? { x: -k.tangent.x, y: -k.tangent.y } : k.tangent }))
    .filter((k) => k.k >= 0 && k.k <= n - 1)
    .sort((a, b) => a.k - b.k);
  // A knot at or next to a crossing is the crossing's: a corner there makes the crossing a corner.
  for (const [e, kn, near] of [[ends[0]!, start, 0], [ends[1]!, end, n - 1]] as const) {
    if (!('crossing' in e)) continue;
    for (let i = inner.length - 1; i >= 0; i--) {
      const k = inner[i]!;
      if (Math.abs(k.k - near) > 2 && !(k.corner && Math.abs(k.k - near) <= SYMMETRY.CORNER && dist(k.pos, kn.pos) <= SYMMETRY.CORNER)) continue;
      if (k.corner) {
        kn.corner = true;
        kn.tangent = null;
      }
      inner.splice(i, 1);
    }
  }
  // Nor a knot next to a junction.
  inner = inner.filter((k) => k.k >= 1 && k.k <= n - 2);
  // Corners: kept where every copy has one, at their average; else smooth.
  const matched = (pos: Point, j: number): Point[] | null => {
    const out: Point[] = [];
    for (const e of ms[Math.max(0, Math.min(n - 1, Math.round(j)))]!.by) {
      const inv = u.elements[e]!.inv;
      const hit = corners.map((p) => isoApply(inv, p)).find((p) => dist(p, pos) <= SYMMETRY.CORNER);
      if (!hit) return null;
      out.push(hit);
    }
    return out;
  };
  for (const k of inner) {
    if (!k.corner) continue;
    const m = matched(k.pos, k.k);
    if (!m) {
      k.corner = false;
      k.tangent = polyTangent(pts, Math.round(k.k));
    } else if (m.length) {
      k.pos = { x: (k.pos.x + m.reduce((a, p) => a + p.x, 0)) / (m.length + 1), y: (k.pos.y + m.reduce((a, p) => a + p.y, 0)) / (m.length + 1) };
    }
  }
  // A junction only two paired chains pass, with no such junction on every copy: smooth.
  for (const [e, kn, j] of [[ends[0]!, start, 0], [ends[1]!, end, n - 1]] as const) {
    if (!('junction' in e) || !sliding(e.junction) || !kn.corner) continue;
    const m = matched(kn.pos, j);
    if (!m || !m.length) {
      kn.corner = false;
      kn.tangent = polyTangent(pts, j);
    }
  }
  const knots = [start, ...inner, end];
  let pieces: Piece[] = [];
  for (let i = 0; i + 1 < knots.length; i++) {
    const mid = Math.max(0, Math.min(n - 1, Math.round((Math.max(0, knots[i]!.k) + Math.min(n - 1, knots[i + 1]!.k)) / 2)));
    pieces.push(copyPiece(ks[mid]!));
  }
  // Where a line or arc gives way to a curve: where every copy has such a place on the averaged samples (within a
  // corner's rounding of them, between the knots either side), at the average of where they lie along them; so a line
  // one side runs down further than the other's doesn't carry its length to both (the lotus's flame's bottom).
  const straight = (p: Piece) => p.kind !== 'curve';
  const nearestSample = (q: Point, lo: number, hi: number) => {
    let m = -1;
    for (let k = lo; k <= hi; k++) if (m < 0 || dist(pts[k]!, q) < dist(pts[m]!, q)) m = k;
    return m;
  };
  for (let i = 1; i + 1 < knots.length; i++) {
    const kn = knots[i]!;
    if (kn.corner || kn.junction >= 0 || straight(pieces[i - 1]!) === straight(pieces[i]!)) continue;
    const lo = Math.max(0, Math.floor(knots[i - 1]!.k) + 2);
    const hi = Math.min(n - 1, Math.ceil(knots[i + 1]!.k) - 2);
    if (hi < lo) continue;
    const j = Math.max(0, Math.min(n - 1, Math.round(kn.k)));
    const along: number[] = [];
    for (const e of ms[j]!.by) {
      const inv = u.elements[e]!.inv;
      let best = -1;
      for (const p of giveWay) {
        const q = isoApply(inv, p);
        const m = nearestSample(q, Math.max(0, lo - 1), Math.min(n - 1, hi + 1));
        // On the averaged samples, between the knots either side (not past them, where the nearest sample is an end).
        if (m < lo || m > hi || dist(pts[m]!, q) > SYMMETRY.CORNER) continue;
        if (best < 0 || Math.abs(m - kn.k) < Math.abs(best - kn.k)) best = m;
      }
      if (best < 0) break;
      along.push(best);
    }
    if (!along.length || along.length < ms[j]!.by.length) continue;
    const m = Math.round((kn.k + along.reduce((a, x) => a + x, 0)) / (along.length + 1));
    knots[i] = { ...kn, k: m, pos: pts[m]!, tangent: polyTangent(pts, m) };
  }
  // A smooth knot between two curves goes, unless it ends a curve that must stay one (a straight run that bows).
  for (let i = knots.length - 2; i >= 1; i--) {
    const k = knots[i]!;
    if (k.corner || k.junction >= 0 || pieces[i - 1]!.kind !== 'curve' || pieces[i]!.kind !== 'curve' || pieces[i - 1]!.whole || pieces[i]!.whole) continue;
    knots.splice(i, 1);
    pieces.splice(i, 1);
  }
  if (!pieces.length) pieces = [copyPiece(ks[n >> 1]!)];
  return { samples, tol, fade, owner, knots, pieces };
}

/** Whether a chain's pieces either side of its knot i differ: a line or arc one side, a curve the other. */
function givesWay(cw: ChainWork, i: number): boolean {
  const K = cw.knots.length;
  const before = cw.pieces[(i - 1 + K) % K];
  const after = cw.pieces[i];
  return !!before && !!after && (before.kind === 'curve') !== (after.kind === 'curve');
}

/** The piece of a chain that holds sample k. */
function pieceAt(cw: ChainWork, k: number): number {
  const K = cw.knots.length;
  if (!K) return 0;
  for (let i = 0; i < cw.pieces.length; i++) {
    const p = cw.knots[i]!.k;
    const q = cw.knots[(i + 1) % K]!.k;
    if (q > p ? k >= p && k < q : k >= p || k < q) return i;
  }
  return cw.pieces.length - 1;
}

/**
 * The rest of applySymmetry: the atoms' junctions placed (a junction the
 * copies share where they average; one only two paired chains pass, carried
 * with the outline it lies on, onto another shape's line through it), the
 * whole set solved at once, the atoms drawn, and every chain of the units
 * drawn from their copies.
 */
function finishSymmetry(
  G: BoundaryGraph,
  g: BoundaryGraph,
  work: ChainWork[],
  ext: ChainWork[],
  features: Feature[],
  smooth: SmoothEnds,
  m: Matrix,
  input: SolveInput,
  sym: Symmetries,
  layouts: Layout[],
  atoms: Atom[],
  rails: Map<number, Line>,
  unitOfChain: Map<number, number>,
  name: (label: number) => string,
  partners: Map<string, { atom: Atom; end: number; element: number }>,
): SymmetricFit {
  // Each junction of a unit: where it lies in its element's image of the wedge.
  const elementAt = new Map<number, { unit: number; element: number }>();
  layouts.forEach((lay, ui) =>
    lay.runs.forEach((r) => {
      const path = lay.paths[r.path]!;
      for (const e of [r.start, r.end]) if ('junction' in e && e.junction >= 0) elementAt.set(e.junction, { unit: ui, element: r.element });
      // Junctions passed inside a run.
      const n = path.samples.length;
      const len = (r.i1 - r.i0 + n) % n;
      for (let s = 0; s < len; s++) {
        const a = path.samples[(r.i0 + s) % n]!;
        const b = path.samples[(r.i0 + s + 1) % n]!;
        if (a.chain === b.chain) continue;
        const ch = g.chains[a.chain]!;
        const use = path.uses.find((x) => x.chain === a.chain)!;
        elementAt.set(use.reversed ? ch.from : ch.to, { unit: ui, element: r.element });
      }
    }),
  );
  // Junctions three or more paired chains meet at, matched with their copies in the wedge: the same classes of shape meet there, and of those the nearest.
  const structural = (ui: number, j: number) => (layouts[ui]!.ends.get(j)?.length ?? 0) >= 3;
  const around = new Map<number, number[]>();
  g.chains.forEach((ch) => {
    if (ch.closed) return;
    for (const j of [ch.from, ch.to]) for (const l of [ch.left, ch.right]) (around.get(j) ?? around.set(j, []).get(j)!).push(l);
  });
  const signature = (j: number, image: number[]) => [...new Set(around.get(j) ?? [])].map((l) => mapClass(image, sym.cls(l))).sort((a, b) => a - b).join(',');
  const repOf = new Map<number, { j0: number; element: number }>();
  const placed = new Map<number, Point>();
  layouts.forEach((lay, ui) => {
    const u = lay.unit;
    const inWedgeJ = [...lay.ends.keys()].filter((j) => structural(ui, j) && elementAt.get(j)?.element === 0);
    const sums = new Map<number, { x: number; y: number; n: number; on: Element[] }>(inWedgeJ.map((j) => [j, { x: g.junctions[j]!.x, y: g.junctions[j]!.y, n: 1, on: [] }]));
    for (const j of lay.ends.keys()) {
      const at = elementAt.get(j);
      if (!structural(ui, j) || !at || at.element === 0) continue;
      const e = u.elements[at.element]!;
      const back = isoApply(e.inv, g.junctions[j]!);
      const invImage = u.elements.find((f) => linKey(f.lin) === linKey(linInv(e.lin)))!.image;
      const sig = signature(j, invImage);
      let best: { j0: number; d: number } | null = null;
      for (const j0 of inWedgeJ) {
        const d = dist(back, g.junctions[j0]!);
        if (signature(j0, u.elements[0]!.image) === sig && d <= 3 * SYMMETRY.REACH && (!best || d < best.d)) best = { j0, d };
      }
      if (!best) continue;
      repOf.set(j, { j0: best.j0, element: at.element });
      const s = sums.get(best.j0)!;
      sums.set(best.j0, { ...s, x: s.x + back.x, y: s.y + back.y, n: s.n + 1 });
    }
    for (const j0 of inWedgeJ) {
      const s = sums.get(j0)!;
      let p = { x: s.x / s.n, y: s.y / s.n };
      // One its own copy under some element lies on that element's line or centre.
      for (const e of u.elements.slice(1)) {
        if (dist(isoApply(e.iso, g.junctions[j0]!), g.junctions[j0]!) > SYMMETRY.REACH / 2) continue;
        const a = mirrorAngle(e.lin);
        if (a === null) p = u.centre;
        else if (a === 90) p = { x: u.centre.x, y: p.y };
        else if (a === 0) p = { x: p.x, y: u.centre.y };
        else {
          const d = a === 45 ? { x: Math.SQRT1_2, y: Math.SQRT1_2 } : { x: -Math.SQRT1_2, y: Math.SQRT1_2 };
          const t = (p.x - u.centre.x) * d.x + (p.y - u.centre.y) * d.y;
          p = { x: u.centre.x + d.x * t, y: u.centre.y + d.y * t };
        }
      }
      placed.set(j0, p);
    }
  });
  // Junctions in the wedge only two paired chains pass: moved as the averaged outline either side moved, then onto another shape's line through them.
  const atomsAt = new Map<number, { atom: Atom; atStart: boolean }[]>();
  for (const a of atoms) a.ends.forEach((e, i) => 'junction' in e && (atomsAt.get(e.junction) ?? atomsAt.set(e.junction, []).get(e.junction)!).push({ atom: a, atStart: i === 0 }));
  for (const [j, list] of atomsAt) {
    if (placed.has(j)) continue;
    let dx = 0;
    let dy = 0;
    for (const { atom, atStart } of list) {
      const cw = ext[atom.chain]!;
      const i = atStart ? 0 : cw.samples.length - 1;
      const src = work[atom.source]!;
      const k = atStart !== atom.reversed ? 0 : src.samples.length - 1;
      dx += cw.samples[i]!.x - src.samples[k]!.x;
      dy += cw.samples[i]!.y - src.samples[k]!.y;
    }
    let p = { x: g.junctions[j]!.x + dx / list.length, y: g.junctions[j]!.y + dy / list.length };
    const line = lineAt(g, ext, j, unitOfChain);
    if (line) {
      // Where that line crosses the averaged outline near the junction.
      const near = [...list].sort((a, b) => Number(a.atStart) - Number(b.atStart)).flatMap(({ atom, atStart }) => {
        const s = ext[atom.chain]!.samples;
        return atStart ? s.slice(0, 6) : s.slice(-6);
      });
      const x = crossPolyline(line, near, p);
      if (x) p = x;
    }
    placed.set(j, p);
  }
  for (const [j, p] of placed) for (const cw of ext) for (const k of cw.knots) if (k.junction === j) k.pos = p;

  // The problem: the other constraints' pieces, each on its atom where a unit draws it; every atom's lines and arcs; ties across the wedge's lines.
  const atomOfChain = new Map<number, Atom[]>();
  for (const a of atoms) atomOfChain.set(a.source, [...(atomOfChain.get(a.source) ?? []), a]);
  const atomKeyOf = (a: Atom, j: number) => `${a.chain}:${pieceAt(ext[a.chain]!, j)}`;
  // Each unit's atom samples in cells REACH wide, in atom and sample order: the nearest within REACH lies in the 3 × 3 cells around.
  const cellOf = (p: Point) => `${Math.floor(p.x / SYMMETRY.REACH)},${Math.floor(p.y / SYMMETRY.REACH)}`;
  const atomCells = new Map<number, Map<string, { a: Atom; ai: number; j: number; q: Point }[]>>();
  atoms.forEach((a, ai) => {
    const cells = atomCells.get(a.unit) ?? atomCells.set(a.unit, new Map()).get(a.unit)!;
    ext[a.chain]!.samples.forEach((q, j) => {
      const key = cellOf(q);
      (cells.get(key) ?? cells.set(key, []).get(key)!).push({ a, ai, j, q });
    });
  });
  // A piece a constraint names: the atom piece most of its samples map back onto, with the map from the atom to it.
  const onAtoms = (c: number, i: number): SolvePiece[] => {
    const ui = unitOfChain.get(c)!;
    const lay = layouts[ui]!;
    const u = lay.unit;
    const cells = atomCells.get(ui) ?? new Map();
    const votes = new Map<string, { piece: SolvePiece; n: number }>();
    for (const k of pieceSamples(work[c]!, i)) {
      const p = work[c]!.samples[k]!;
      const el = domainOf(u, lay.wedge, p);
      const back = isoApply(u.elements[el]!.inv, p);
      let best: { a: Atom; ai: number; j: number; d: number } | null = null;
      const cx = Math.floor(back.x / SYMMETRY.REACH);
      const cy = Math.floor(back.y / SYMMETRY.REACH);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const s of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
            const d = dist(s.q, back);
            // The first of equals in atom and sample order, as a search of them all in that order finds.
            if (!best || d < best.d || (d === best.d && (s.ai < best.ai || (s.ai === best.ai && s.j < best.j)))) best = { a: s.a, ai: s.ai, j: s.j, d };
          }
        }
      }
      if (!best || (best as { d: number }).d > SYMMETRY.REACH) continue;
      const b = best as { a: Atom; j: number };
      const key = atomKeyOf(b.a, b.j);
      const v = votes.get(`${key}|${el}`) ?? votes.set(`${key}|${el}`, { piece: { key, T: u.elements[el]!.iso }, n: 0 }).get(`${key}|${el}`)!;
      v.n++;
    }
    const most = [...votes.values()].sort((a, b) => b.n - a.n)[0];
    if (!most) throw new SolveError('The outline has changed: a piece a suggestion names isn’t on its shape’s symmetric outline.');
    return [most.piece];
  };
  const pieceCons = input.constraints.filter(isPieceConstraint);
  const onPieces = (refs: PieceRef[]): SolvePiece[] =>
    refs.flatMap((r) => {
      const at = resolvePiece(g, work, m, r);
      return unitOfChain.has(at.c) ? onAtoms(at.c, at.i) : [{ key: `${at.c}:${at.i}`, T: IDENTITY }];
    });
  const problem: SolveProblem = {
    constraints: pieceCons.map((constraint) => ({
      constraint,
      pieces: onPieces(constraint.pieces),
      ...(constraint.kind === 'on' ? { onto: onPieces(constraint.onto) } : {}),
      ...(input.follows?.has(constraint) ? { follow: input.follows.get(constraint)! } : {}),
    })),
    more: atoms.flatMap((a) => ext[a.chain]!.pieces.map((p, i) => (drawnShapeOf(p) ? `${a.chain}:${i}` : '')).filter(Boolean)),
    ties: [],
    rails,
    ...(input.drawnPieces ? { drawnPieces: input.drawnPieces } : {}),
  };
  // A width's pair whose sides, each drawn from the copy most of it lies in, face each other less there than drawn from one copy: both drawn from that copy.
  const unitOfAtom = new Map(atoms.map((a) => [a.chain, a.unit]));
  const facingLength = (a: SolvePiece, b: SolvePiece) => {
    const pts = (p: SolvePiece) => {
      const { c, i } = unkey(p.key);
      return followDrawing(pieceDrawing(G, ext[c]!, c, i, input.drawnPieces), 0.5).map((q) => applyToPoint(p.T, q));
    };
    return measurePair(pts(a), pts(b))?.length ?? 0;
  };
  for (const pc of problem.constraints) {
    if (pc.constraint.kind !== 'width') continue;
    for (let j = 0; j + 1 < pc.pieces.length; j += 2) {
      const [a, b] = [pc.pieces[j]!, pc.pieces[j + 1]!];
      const u = unitOfAtom.get(unkey(a.key).c);
      if (u === undefined || u !== unitOfAtom.get(unkey(b.key).c) || a.T.every((v, k) => v === b.T[k])) continue;
      const options = [
        [a, { key: b.key, T: a.T }],
        [{ key: a.key, T: b.T }, b],
      ] as const;
      const best = options.map((o) => ({ o, l: facingLength(o[0], o[1]) })).sort((x, y) => y.l - x.l)[0]!;
      if (best.l > facingLength(a, b)) [pc.pieces[j], pc.pieces[j + 1]] = [best.o[0], best.o[1]];
    }
  }
  checkLettering(G, problem, input, name);
  // Across each crossing, the piece beyond is the element's map of the atom piece that ends where the crossing maps back to.
  for (const a of atoms) {
    a.ends.forEach((e, i) => {
      if (!('crossing' in e)) return;
      const p = partners.get(`${a.chain}:${i}`);
      const kn = i === 0 ? ext[a.chain]!.knots[0]! : ext[a.chain]!.knots[ext[a.chain]!.knots.length - 1]!;
      // At a corner the piece beyond is another, not this one carried on.
      if (!p || kn.corner) return;
      const el = layouts[a.unit]!.unit.elements[p.element]!;
      const b = p.atom;
      const k = p.end;
      const pa = ext[a.chain]!.pieces[i === 0 ? 0 : ext[a.chain]!.pieces.length - 1]!;
      const pb = ext[b.chain]!.pieces[k === 0 ? 0 : ext[b.chain]!.pieces.length - 1]!;
      const sa = drawnShapeOf(pa);
      if (!sa || sa !== drawnShapeOf(pb)) return;
      problem.ties!.push({ a: `${b.chain}:${k === 0 ? 0 : ext[b.chain]!.pieces.length - 1}`, b: `${a.chain}:${i === 0 ? 0 : ext[a.chain]!.pieces.length - 1}`, T: el.iso });
    });
  }
  // The atoms as drawn before the constraints besides the symmetries moved them, where there are any.
  const unsolved = problem.constraints.length ? new Map(atoms.map((a) => [a, drawChain(G, ext[a.chain]!, a.chain)])) : null;
  const { dirty, held } = solveProblem(G, ext, features, smooth, problem);
  // Checking only (SolveInput's checkOnly): the symmetries and the constraints held with them are read and tied, nothing drawn.
  if (input.checkOnly) return { drawn: new Map(), dirty: new Set(), own: { parts: [], chains: new Set() }, held: [] };
  // A crossing's two ends are one point: where solving moved one onto a solved line or arc and the other's piece is a curve, the curve's end goes with it, leaving in its direction.
  for (const a of atoms) {
    a.ends.forEach((e, i) => {
      const p = partners.get(`${a.chain}:${i}`);
      if (!('crossing' in e) || !p || p.atom === a || p.atom.chain < a.chain) return;
      const el = layouts[a.unit]!.unit.elements[p.element]!;
      const endOf = (chain: number, end: number) => {
        const cw = ext[chain]!;
        const K = cw.knots.length;
        return end === 0 ? { knot: cw.knots[0]!, piece: cw.pieces[0]!, other: cw.knots[1]!, end } : { knot: cw.knots[K - 1]!, piece: cw.pieces[cw.pieces.length - 1]!, other: cw.knots[K - 2]!, end };
      };
      const mine = endOf(a.chain, i);
      const theirs = endOf(p.atom.chain, p.end);
      if ((mine.piece.fixed !== undefined) === (theirs.piece.fixed !== undefined) || mine.knot.corner || !mine.other || !theirs.other) return;
      // `to` is `from` mapped by `map` (theirs is mine mapped back by the element).
      const [from, to, lin, map] = mine.piece.fixed !== undefined ? [mine, theirs, linInv(el.lin), el.inv] : [theirs, mine, el.lin, el.iso];
      to.knot.pos = isoApply(map, from.knot.pos);
      // The way out of `from`'s atom there: along its line, or round its circle, away from its other knot.
      const P = from.piece;
      let out: Point | null = null;
      if (P.line) out = unitOf({ x: P.line.dx, y: P.line.dy });
      else if (P.circle) out = unitOf({ x: -(from.knot.pos.y - P.circle.cy), y: from.knot.pos.x - P.circle.cx });
      if (!out) return;
      if (out.x * (from.knot.pos.x - from.other.pos.x) + out.y * (from.knot.pos.y - from.other.pos.y) < 0) out = { x: -out.x, y: -out.y };
      // Across the crossing the outline carries on: `to`'s way out is back into `from`'s map.
      const o = linApply(lin, out);
      to.knot.tangent = to.end === 1 ? { x: -o.x, y: -o.y } : o;
      dirty.add(a.chain).add(p.atom.chain);
    });
  }
  reachLines(g, ext, layouts, atoms, elementAt, unitOfChain, name);
  const drawnAtoms = new Map(atoms.map((a) => [a, drawChain(G, ext[a.chain]!, a.chain)]));
  return { ...drawUnits(g, work, ext, unsolved, sym, layouts, atoms, drawnAtoms, repOf, unitOfChain, dirty), held };
}

/**
 * Where a path is cut off by another shape's line (a shape's end on another
 * shape's line, as the eye's on the K's), its copy from the wedge has to
 * reach that line, or the end would leave it: where the atom's point on a
 * mirror's line (the eye's right point) maps short of the line, it moves
 * along the mirror's line until its copy lies on it. Throws a SolveError
 * where that is further than CORNER.
 */
function reachLines(g: BoundaryGraph, ext: ChainWork[], layouts: Layout[], atoms: Atom[], elementAt: Map<number, { unit: number; element: number }>, unitOfChain: Map<number, number>, name: (label: number) => string): void {
  layouts.forEach((lay, ui) => {
    const u = lay.unit;
    for (const [j, list] of lay.ends) {
      if (list.length !== 1) continue;
      const line = lineAt(g, ext, j, unitOfChain);
      const at = elementAt.get(j);
      if (!line || !at) continue;
      const el = u.elements[at.element]!;
      const L = mapLine(el.inv, line);
      const back = isoApply(el.inv, g.junctions[j]!);
      // The atoms' points on a mirror's line near where the end maps back: corners at crossings.
      let best: { knot: Knot; rail: Line; d: number } | null = null;
      for (const a of atoms) {
        if (a.unit !== ui) continue;
        const ks = ext[a.chain]!.knots;
        a.ends.forEach((e, i) => {
          if (!('crossing' in e)) return;
          const kn = i === 0 ? ks[0]! : ks[ks.length - 1]!;
          if (!kn.corner) return;
          const d = dist(kn.pos, back);
          if (d <= SYMMETRY.REACH && (!best || d < best.d)) best = { knot: kn, rail: railOf(u, lay.wedge, e.at), d };
        });
      }
      if (!best) continue;
      const { knot, rail } = best as { knot: Knot; rail: Line };
      // Does the line pass the point already, on the side away from the outline? Then the outline crosses it.
      const off = (p: Point) => -(p.x - L.cx) * L.dy + (p.y - L.cy) * L.dx;
      const inside = off(isoApply(el.inv, g.junctions[j]!)) ;
      void inside;
      const den = rail.dx * L.dy - rail.dy * L.dx;
      if (Math.abs(den) < 1e-9) continue;
      // Where the rail meets the line.
      const t = ((L.cx - rail.cx) * L.dy - (L.cy - rail.cy) * L.dx) / den;
      const x = { x: rail.dy === 0 ? rail.cx + rail.dx * t : rail.dx === 0 ? rail.cx : rail.cx + rail.dx * t, y: rail.dx === 0 ? rail.cy + rail.dy * t : rail.dy === 0 ? rail.cy : rail.cy + rail.dy * t };
      // The point lies on the outline's side of the line when the line would cut the outline before it: nothing to do.
      const centreSide = off({ x: rail.cx, y: rail.cy });
      if (Math.sign(off(knot.pos)) !== Math.sign(centreSide) || off(knot.pos) === 0) continue;
      if (dist(x, knot.pos) > SYMMETRY.CORNER) {
        throw new SolveError(`That would take ${name(g.chains[Number(list[0]!.split(':')[0])]!.left || g.chains[Number(list[0]!.split(':')[0])]!.right)}’s end off the line it ends on.`);
      }
      for (const cw of ext) for (const k of cw.knots) if (k.pos === knot.pos || (k.pos.x === knot.pos.x && k.pos.y === knot.pos.y)) k.pos = x;
    }
  });
}

/** The shape a piece is drawn as (solve.ts's drawnShape), or null for curves. */
function drawnShapeOf(p: Piece): 'line' | 'circle' | 'ellipse' | null {
  if (p.kind === 'ellipse') return 'ellipse';
  if (p.line || p.kind === 'line') return 'line';
  if (p.circle && p.kind !== 'curve') return 'circle';
  return null;
}

/** The line of a chain outside the units that ends at junction j, if one ends there on a line. */
function lineAt(g: BoundaryGraph, work: ChainWork[], j: number, unitOfChain: Map<number, number>): Line | null {
  for (let c = 0; c < g.chains.length; c++) {
    const ch = g.chains[c]!;
    if (unitOfChain.has(c) || ch.closed || (ch.from !== j && ch.to !== j)) continue;
    const cw = work[c]!;
    if (!cw.pieces.length) continue;
    const piece = ch.from === j ? cw.pieces[0]! : cw.pieces[cw.pieces.length - 1]!;
    if (piece.line) return piece.line;
  }
  return null;
}

/** Where a line crosses a polyline, nearest `near`; null where it doesn't. */
function crossPolyline(L: Line, pts: Point[], near: Point): Point | null {
  let best: Point | null = null;
  const off = (p: Point) => -(p.x - L.cx) * L.dy + (p.y - L.cy) * L.dx;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const fa = off(a);
    const fb = off(b);
    if (fa * fb > 0 || fa === fb) continue;
    const t = fa / (fa - fb);
    const x = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (!best || dist(x, near) < dist(best, near)) best = x;
  }
  return best;
}

/** Where a line crosses a drawing, nearest `near` and within `reach` of it; null where it doesn't. */
function crossDrawing(d: ChainDrawing, L: Line, near: Point, reach: number): { at: Place; p: Point } | null {
  const ends = endsOf(d);
  const off = (p: Point) => -(p.x - L.cx) * L.dy + (p.y - L.cy) * L.dx;
  let best: { at: Place; p: Point } | null = null;
  d.segs.forEach((x, i) => {
    const from = ends[i]!;
    const n = 64;
    let t0 = 0;
    let f0 = off(from);
    for (let k = 1; k <= n; k++) {
      const t1 = k / n;
      const p1 = segPoint(from, x.seg, t1);
      const f1 = off(p1);
      if (f0 === 0 || f0 * f1 < 0) {
        // Bisect.
        let lo = t0;
        let hi = t1;
        let flo = f0;
        for (let it = 0; it < 60; it++) {
          const mid = (lo + hi) / 2;
          const fm = off(segPoint(from, x.seg, mid));
          if (flo * fm <= 0) hi = mid;
          else {
            lo = mid;
            flo = fm;
          }
        }
        const t = (lo + hi) / 2;
        const p = segPoint(from, x.seg, t);
        if (dist(p, near) <= reach && (!best || dist(p, near) < dist(best.p, near))) best = { at: { i, t }, p };
      }
      t0 = t1;
      f0 = f1;
    }
  });
  return best;
}

/** A drawing's direction at a place: the way it runs there. */
function directionAt(d: ChainDrawing, at: Place): Point {
  const a = pointAt(d, { i: at.i, t: Math.max(0, at.t - 1e-4) });
  const b = pointAt(d, { i: at.i, t: Math.min(1, at.t + 1e-4) });
  return unitOf({ x: b.x - a.x, y: b.y - a.y });
}

/**
 * Every chain of the units drawn from the atoms' drawings mapped by each
 * element (see the top of this file), and the junctions they meet at placed:
 * a stretch of a chain the atoms' copies run along is a copy's stretch
 * exactly; a stretch with no copy nearby is fitted to its own pixels between
 * them. Chains outside the units that end at a moved junction are drawn again.
 * `unsolved` holds the atoms as drawn before solving moved them to hold the
 * constraints besides the symmetries, where there are any.
 */
function drawUnits(
  g: BoundaryGraph,
  work: ChainWork[],
  ext: ChainWork[],
  unsolved: Map<Atom, ChainDrawing> | null,
  sym: Symmetries,
  layouts: Layout[],
  atoms: Atom[],
  drawnAtoms: Map<Atom, ChainDrawing>,
  repOf: Map<number, { j0: number; element: number }>,
  unitOfChain: Map<number, number>,
  dirty: Set<number>,
): Omit<SymmetricFit, 'held'> {
  const out = new Map<number, ChainDrawing>();
  const ownFit: SymmetricFit['own'] = { parts: [], chains: new Set() };
  // The places along each atom a copy outside the wedge is drawn from.
  const used = new Map<Atom, [Place, Place][]>();
  const use = (e: number, atom: Atom, a: Place, b: Place) => {
    if (e) (used.get(atom) ?? used.set(atom, []).get(atom)!).push(before(b, a) ? [b, a] : [a, b]);
  };
  // Each element's class pair map back into the wedge.
  const keyBack = (u: Unit, e: number, c: number) => {
    const inv = u.elements.find((f) => linKey(f.lin) === linKey(linInv(u.elements[e]!.lin)))!;
    const ch = g.chains[c]!;
    return pairKey(mapClass(inv.image, sym.cls(ch.left)), mapClass(inv.image, sym.cls(ch.right)));
  };
  // Each path sample's element, by chain and index.
  const elementOf = new Map<string, number>();
  layouts.forEach((lay) =>
    lay.runs.forEach((r) => {
      const path = lay.paths[r.path]!;
      const n = path.samples.length;
      const len = (r.i1 - r.i0 + n) % n + 1;
      for (let s = 0; s < len; s++) {
        const ps = path.samples[(r.i0 + s) % n]!;
        elementOf.set(`${ps.chain}:${ps.k}`, r.element);
      }
    }),
  );
  // Where solving moved the atoms to hold other constraints (a width carries
  // a side across by the width, a line turns), each unit chain's samples move
  // with them: the point of the atoms as drawn before nearest each, within
  // REACH, by how far that point lies from the atom as solved. So whether a
  // sample has a copy is judged as the symmetry alone judges it, and a
  // stretch with none is fitted where solving put the copies round it.
  const shifts = new Map<Atom, { before: Polyline; by: Point[] | null }>();
  for (const a of unsolved ? atoms : []) {
    const was = followDrawing(unsolved!.get(a)!, 0.5);
    const now = new Polyline(followDrawing(drawnAtoms.get(a)!, 0.25));
    const by = was.map((p) => {
      const n = now.nearest(p)!;
      return { x: n.p.x - p.x, y: n.p.y - p.y };
    });
    shifts.set(a, { before: new Polyline(was), by: by.some((v) => Math.hypot(v.x, v.y) > 1e-9) ? by : null });
  }
  if ([...shifts.values()].some((x) => x.by)) {
    for (const [c, ui] of unitOfChain) {
      const lay = layouts[ui]!;
      const u = lay.unit;
      const cw = work[c]!;
      cw.samples = cw.samples.map((s, k) => {
        const e = elementOf.get(`${c}:${k}`) ?? domainOf(u, lay.wedge, s);
        const el = u.elements[e]!;
        const key = keyBack(u, e, c);
        const q = isoApply(el.inv, s);
        let best: { d: number; by: Point } | null = null;
        for (const a of atoms) {
          if (a.unit === ui && a.key === key) {
            const { before: was, by } = shifts.get(a)!;
            const n = was.nearest(q);
            if (n && n.d <= SYMMETRY.REACH && (!best || n.d < best.d)) {
              const [u0, u1] = by ? [by[n.s]!, by[Math.min(n.s + 1, by.length - 1)]!] : [{ x: 0, y: 0 }, { x: 0, y: 0 }];
              best = { d: n.d, by: { x: u0.x + (u1.x - u0.x) * n.t, y: u0.y + (u1.y - u0.y) * n.t } };
            }
          }
        }
        if (!best || (!best.by.x && !best.by.y)) return s;
        const v = linApply(el.lin, best.by);
        return { x: s.x + v.x, y: s.y + v.y };
      });
    }
  }
  /** The nearest place on an atom of the unit, of class pair `key` (and of rep path `path`, where given), to q in the wedge. */
  const nearestAtom = (ui: number, key: string, q: Point, reach: number, paths?: Set<number>) => {
    let best: { atom: Atom; at: Place; p: Point; d: number } | null = null;
    for (const a of atoms) {
      if (a.unit !== ui || a.key !== key || (paths && !paths.has(a.path))) continue;
      const d = drawnAtoms.get(a)!;
      const hit = nearestPlace(d, q, Math.min(reach, best?.d ?? Infinity));
      if (!hit) continue;
      // Past an atom's end it has no copy there, unless within a corner's rounding of it.
      const atEnd = (hit.at.i === 0 && hit.at.t === 0) || (hit.at.i === d.segs.length - 1 && hit.at.t === 1);
      if (atEnd && hit.d > SYMMETRY.CORNER) continue;
      if (!best || hit.d < best.d) best = { atom: a, ...hit };
    }
    return best;
  };

  // Junction positions.
  const pos = new Map<number, Point>();
  for (const a of atoms) {
    const ks = ext[a.chain]!.knots;
    a.ends.forEach((e, i) => 'junction' in e && pos.set(e.junction, (i === 0 ? ks[0] : ks[ks.length - 1])!.pos));
  }
  const junctionsOfUnits = new Set<number>();
  for (const c of unitOfChain.keys()) if (!g.chains[c]!.closed) junctionsOfUnits.add(g.chains[c]!.from).add(g.chains[c]!.to);
  for (const j of junctionsOfUnits) {
    if (pos.has(j)) continue;
    const r = repOf.get(j);
    const chainsHere = [...unitOfChain.keys()].filter((c) => g.chains[c]!.from === j || g.chains[c]!.to === j);
    const ui = unitOfChain.get(chainsHere[0]!)!;
    const u = layouts[ui]!.unit;
    if (r && pos.has(r.j0)) {
      pos.set(j, isoApply(u.elements[r.element]!.iso, pos.get(r.j0)!));
      continue;
    }
    const c0 = chainsHere[0]!;
    const k0 = g.chains[c0]!.from === j ? 0 : work[c0]!.samples.length - 1;
    const e = elementOf.get(`${c0}:${k0}`) ?? 0;
    const el = u.elements[e]!;
    const back = isoApply(el.inv, g.junctions[j]!);
    // Where the wedge has a junction within REACH at which the same boundaries meet: its copy, so the
    // copy borders the same shapes along the same stretches (the lotus's flame meets either petal at its tip).
    const keys = [...new Set(chainsHere.map((c) => keyBack(u, e, c)))].sort().join(' ');
    const meets = new Map<number, Set<string>>();
    for (const a of atoms) if (a.unit === ui) for (const end of a.ends) if ('junction' in end && pos.has(end.junction)) (meets.get(end.junction) ?? meets.set(end.junction, new Set()).get(end.junction)!).add(a.key);
    let twin: { j0: number; d: number } | null = null;
    for (const [j0, ks] of meets) {
      const d = dist(back, g.junctions[j0]!);
      if (d <= SYMMETRY.REACH && [...ks].sort().join(' ') === keys && (!twin || d < twin.d)) twin = { j0, d };
    }
    if (twin) {
      pos.set(j, isoApply(el.iso, pos.get(twin.j0)!));
      continue;
    }
    // Else slid onto the copies' outline: where another shape's line through it crosses that, or else its nearest point.
    let best: { atom: Atom; at: Place; p: Point; d: number } | null = null;
    for (const c of chainsHere) {
      const hit = nearestAtom(ui, keyBack(u, e, c), back, SYMMETRY.REACH);
      if (hit && (!best || hit.d < best.d)) best = hit;
    }
    if (!best) continue;
    let p = best.p;
    const line = lineAt(g, ext, j, unitOfChain);
    if (line) {
      const L = mapLine(el.inv, line);
      const x = crossDrawing(drawnAtoms.get(best.atom)!, L, best.p, SYMMETRY.REACH);
      if (x) p = x.p;
    }
    pos.set(j, isoApply(el.iso, p));
  }

  // Each path's copy under each element is a copy of the paths in the wedge its samples lie nearest: each the nearest for at least a third as many as the most often nearest is.
  // (One path can be the copy of two, where junctions part a boundary on one side and not the other: the knot's loop-bottom-right's edge, outside and inside.)
  const pathOfChain = new Map<number, number>();
  layouts.forEach((lay) => lay.paths.forEach((p, pi) => p.uses.forEach((x) => pathOfChain.set(x.chain, pi))));
  const affinity = new Map<string, Set<number>>();
  {
    const votes = new Map<string, Map<number, number>>();
    for (const [c, ui] of unitOfChain) {
      const lay = layouts[ui]!;
      const u = lay.unit;
      work[c]!.samples.forEach((s, k) => {
        if (k % 4) return;
        const e = elementOf.get(`${c}:${k}`) ?? domainOf(u, lay.wedge, s);
        const hit = nearestAtom(ui, keyBack(u, e, c), isoApply(u.elements[e]!.inv, s), SYMMETRY.REACH);
        if (!hit) return;
        const id = `${ui}:${pathOfChain.get(c)}:${e}`;
        const v = votes.get(id) ?? votes.set(id, new Map()).get(id)!;
        v.set(hit.atom.path, (v.get(hit.atom.path) ?? 0) + 1);
      });
    }
    for (const [id, v] of votes) {
      const most = Math.max(...v.values());
      affinity.set(id, new Set([...v].filter(([, n]) => 3 * n >= most).map(([path]) => path)));
    }
  }
  // Stretches of one copy along a unit chain.
  interface Stretch {
    e: number;
    atom: Atom;
    k0: number;
    k1: number;
    a: Place;
    b: Place;
  }
  const copiesAlong = (c: number, ui: number, ownFrom: { start: boolean; end: boolean } = { start: false, end: false }): Stretch[] => {
    const lay = layouts[ui]!;
    const u = lay.unit;
    const ch = g.chains[c]!;
    const cw = work[c]!;
    const n = cw.samples.length;
    type Cover = { e: number; atom: Atom; at: Place; p: Point; d: number } | null;
    // Each sample on the nearest copy, keeping to the copy the sample before was on unless another is clearly nearer.
    let prevCover: { e: number; atom: Atom } | null = null;
    const cover: Cover[] = cw.samples.map((s, k) => {
      const e = elementOf.get(`${c}:${k}`) ?? domainOf(u, lay.wedge, s);
      const q = isoApply(u.elements[e]!.inv, s);
      let hit = nearestAtom(ui, keyBack(u, e, c), q, SYMMETRY.REACH, affinity.get(`${ui}:${pathOfChain.get(c)}:${e}`));
      if (hit && prevCover && prevCover.e === e && prevCover.atom !== hit.atom) {
        const d = drawnAtoms.get(prevCover.atom)!;
        const keep = nearestPlace(d, q, hit.d + 2);
        const atEnd = keep && ((keep.at.i === 0 && keep.at.t === 0) || (keep.at.i === d.segs.length - 1 && keep.at.t === 1));
        if (keep && (!atEnd || keep.d <= SYMMETRY.CORNER)) hit = { atom: prevCover.atom, ...keep };
      }
      prevCover = hit ? { e, atom: hit.atom } : null;
      return hit ? { e, atom: hit.atom, at: hit.at, p: isoApply(u.elements[e]!.iso, hit.p), d: hit.d } : null;
    });
    // From an end that keeps its own fit, its own samples until a copy lies within the fit's tolerance of them (at most 2 REACH).
    const ownEnd = (ks: number[]) => {
      const from = cw.samples[ks[0]!]!;
      for (const k of ks) {
        const cv = cover[k];
        if (dist(cw.samples[k]!, from) > 2 * SYMMETRY.REACH || (cv && cv.d <= cw.tol[k]!)) return;
        cover[k] = null;
      }
    };
    if (ownFrom.start) ownEnd([...Array(n).keys()]);
    if (ownFrom.end) ownEnd([...Array(n).keys()].reverse());
    const stretches: Stretch[] = [];
    for (let k = 0; k < n; k++) {
      const cv = cover[k];
      if (!cv) continue;
      const last = stretches[stretches.length - 1];
      if (last && last.e === cv.e && last.atom === cv.atom && last.k1 >= k - 3) {
        // Round a loop drawn whole, past where its drawing starts: one stretch ends there and the next begins.
        const N = drawnAtoms.get(cv.atom)!.segs.length;
        const step = cv.at.i + cv.at.t - (last.b.i + last.b.t);
        if (!cv.atom.ends.length && Math.abs(step) > N / 2) {
          const start = { i: 0, t: 0 };
          const end = { i: N - 1, t: 1 };
          last.b = step < 0 ? end : start;
          stretches.push({ e: cv.e, atom: cv.atom, k0: k, k1: k, a: step < 0 ? start : end, b: cv.at });
          continue;
        }
        last.k1 = k;
        last.b = cv.at;
      } else stretches.push({ e: cv.e, atom: cv.atom, k0: k, k1: k, a: cv.at, b: cv.at });
    }
    // Round a closed chain, the last stretch and the first may be one.
    if (ch.closed && stretches.length > 1) {
      const s = stretches[stretches.length - 1]!;
      const t = stretches[0]!;
      if (s.e === t.e && s.atom === t.atom && s.k1 >= n - 4 && t.k0 <= 3 && !before(s.b, s.a) === !before(t.b, t.a)) {
        stretches[0] = { ...t, k0: s.k0 - n, a: s.a };
        stretches.pop();
      }
    }
    return stretches;
  };
  const along = new Map([...unitOfChain].map(([c, ui]) => [c, copiesAlong(c, ui)]));
  // A chain with no copy anywhere along it keeps its own fit, as a chain outside the units does, and so do its
  // junctions outside the wedge: where the halves were parted differently, the knot's dark ends, neither is the other's copy.
  // The other boundaries there keep their own fit from them too, until their copies agree with it, rather than bend from it to where their copies meet.
  const ofAtoms = new Set(atoms.flatMap((a) => a.ends.flatMap((e) => ('junction' in e ? [e.junction] : []))));
  const own = new Set<number>();
  for (const [c, st] of along) {
    const ch = g.chains[c]!;
    if (st.length || ch.closed) continue;
    for (const j of [ch.from, ch.to]) if (!ofAtoms.has(j)) own.add(j);
  }
  for (const j of own) pos.set(j, g.junctions[j]!);
  for (const [c, ui] of unitOfChain) {
    const ch = g.chains[c]!;
    if (!ch.closed && (own.has(ch.from) || own.has(ch.to))) along.set(c, copiesAlong(c, ui, { start: own.has(ch.from), end: own.has(ch.to) }));
  }

  // Each unit chain from the copies.
  for (const [c, ui] of unitOfChain) {
    const lay = layouts[ui]!;
    const u = lay.unit;
    const ch = g.chains[c]!;
    const cw = work[c]!;
    const n = cw.samples.length;
    const stretches = along.get(c)!;
    if (!stretches.length) {
      ownFit.chains.add(c);
      continue;
    }
    const startPos = ch.closed ? null : pos.get(ch.from) ?? g.junctions[ch.from]!;
    const endPos = ch.closed ? null : pos.get(ch.to) ?? g.junctions[ch.to]!;
    // A stretch's ends pulled to the atom's own ends where the copies meet there, and to the chain's junctions.
    const atomEnd = (s: Stretch, atEnd: boolean): Place => {
      const d = drawnAtoms.get(s.atom)!;
      const forward = !before(s.b, s.a);
      const toward = atEnd === forward;
      return toward ? { i: d.segs.length - 1, t: 1 } : { i: 0, t: 0 };
    };
    const world = (s: Stretch, at: Place) => isoApply(u.elements[s.e]!.iso, pointAt(drawnAtoms.get(s.atom)!, at));
    /** The ends a stretch may leave by (atEnd) or come in by: the one it runs toward, or either for one of a single place. */
    const endsFor = (s: Stretch, atEnd: boolean): Place[] => {
      const d = drawnAtoms.get(s.atom)!;
      if (s.a.i === s.b.i && s.a.t === s.b.t) return [{ i: 0, t: 0 }, { i: d.segs.length - 1, t: 1 }];
      return [atomEnd(s, atEnd)];
    };
    /** Where two stretches meet at their atoms' ends, the ends there. */
    const meeting = (s: Stretch, t: Stretch): [Place, Place] | null => {
      for (const pa of endsFor(s, true)) for (const pb of endsFor(t, false)) if (dist(world(s, pa), world(t, pb)) < 1e-6 * (1 + dist(world(s, pa), u.centre))) return [pa, pb];
      return null;
    };
    for (let i = 0; i + 1 < stretches.length; i++) {
      const s = stretches[i]!;
      const t = stretches[i + 1]!;
      const m = meeting(s, t);
      if (m) {
        s.b = m[0];
        t.a = m[1];
      }
    }
    // A chain's end on its stretch's atom; or on the atom that carries on from it, with a stretch of that atom added.
    const onAtom = (s: Stretch, p: Point | null, atStart: boolean) => {
      if (!p) return;
      const back = isoApply(u.elements[s.e]!.inv, p);
      const tol = 1e-6 * (1 + dist(back, u.centre));
      const hit = nearestPlace(drawnAtoms.get(s.atom)!, back, tol);
      if (hit) {
        if (atStart) s.a = hit.at;
        else s.b = hit.at;
        return;
      }
      const joint = atomEnd(s, !atStart);
      const jp = world(s, joint);
      for (const a of atoms) {
        if (a.unit !== ui || a === s.atom) continue;
        const d = drawnAtoms.get(a)!;
        const on = nearestPlace(d, back, tol);
        if (!on) continue;
        const ends2: Place[] = [{ i: 0, t: 0 }, { i: d.segs.length - 1, t: 1 }];
        const from = ends2.find((x) => dist(isoApply(u.elements[s.e]!.iso, pointAt(d, x)), jp) < 1e-6 * (1 + dist(jp, u.centre)));
        if (!from) continue;
        if (atStart) {
          s.a = joint;
          stretches.unshift({ e: s.e, atom: a, k0: s.k0, k1: s.k0, a: on.at, b: from });
        } else {
          s.b = joint;
          stretches.push({ e: s.e, atom: a, k0: s.k1, k1: s.k1, a: from, b: on.at });
        }
        return;
      }
    };
    if (stretches[0]!.k0 <= 3) onAtom(stretches[0]!, startPos, true);
    if (stretches[stretches.length - 1]!.k1 >= n - 4) onAtom(stretches[stretches.length - 1]!, endPos, false);
    if (ch.closed && stretches.length > 1) {
      const s = stretches[stretches.length - 1]!;
      const t = stretches[0]!;
      const m = meeting(s, t);
      if (m) {
        s.b = m[0];
        t.a = m[1];
      }
    }
    // A closed chain that is a copy of a closed chain drawn whole in the wedge: that drawing mapped, run the chain's way round.
    if (ch.closed && !stretches[0]!.atom.ends.length && stretches.every((s) => s.atom === stretches[0]!.atom && s.e === stretches[0]!.e)) {
      const s = stretches[0]!;
      const whole = drawnAtoms.get(s.atom)!;
      use(s.e, s.atom, { i: 0, t: 0 }, { i: whole.segs.length - 1, t: 1 });
      const mapped = mapDrawing(u.elements[s.e]!.iso, whole, (id) => (s.e ? id + s.e * 1_000_000 : id));
      const area = (pts: Point[]) => pts.reduce((sum, p, i) => sum + p.x * pts[(i + 1) % pts.length]!.y - pts[(i + 1) % pts.length]!.x * p.y, 0);
      out.set(c, area(endsOf(mapped)) * area(cw.samples) < 0 ? orient(mapped, true) : mapped);
      continue;
    }
    // Drawn: each stretch a copy's, with the gaps between fitted to the chain's own samples.
    for (const s of stretches) use(s.e, s.atom, s.a, s.b);
    const parts: ChainDrawing[] = [];
    const piece = (s: Stretch) => {
      const d = drawnAtoms.get(s.atom)!;
      const fwd = !before(s.b, s.a);
      const part = fwd ? stretch(d, s.a, s.b) : orient(stretch(d, s.b, s.a), true);
      return mapDrawing(u.elements[s.e]!.iso, part, (id) => (s.e ? id + s.e * 1_000_000 : id));
    };
    const tangentAt = (s: Stretch, atEnd: boolean) => {
      const d = drawnAtoms.get(s.atom)!;
      const at = atEnd ? s.b : s.a;
      const t = directionAt(d, at);
      const fwd = !before(s.b, s.a);
      const v = linApply(u.elements[s.e]!.lin, t);
      return fwd ? v : { x: -v.x, y: -v.y };
    };
    const gap = (from: Point, to: Point, k0: number, k1: number, t0: Point | null, t1: Point | null): ChainDrawing => {
      const idx: number[] = [];
      for (let k = k0; k <= k1; k++) idx.push(((k % n) + n) % n);
      const segs = fitGap(idx.map((k) => cw.samples[k]!), idx.map((k) => cw.tol[k]!), from, to, t0, t1);
      const part = { start: from, segs: segs.map((seg) => ({ seg, line: -1 })) };
      if (segs.length) ownFit.parts.push(part);
      return part;
    };
    let at = startPos ?? world(stretches[0]!, stretches[0]!.a);
    let lastK = -1;
    let lastT: Point | null = null;
    stretches.forEach((s) => {
      const p = piece(s);
      if (dist(p.start, at) > 1e-6) parts.push(gap(at, p.start, lastK + 1, s.k0 - 1, lastT, tangentAt(s, false)));
      parts.push(p);
      at = endsOf(p)[p.segs.length]!;
      lastK = s.k1;
      lastT = tangentAt(s, true);
    });
    if (endPos && dist(at, endPos) > 1e-6) parts.push(gap(at, endPos, lastK + 1, n - 1, lastT, null));
    if (ch.closed && dist(at, parts[0]!.start) > 1e-6) parts.push(gap(at, parts[0]!.start, lastK + 1, stretches[0]!.k0 - 1 + n, lastT, tangentAt(stretches[0]!, false)));
    const drawn = joinDrawings(parts.filter((x) => x.segs.length));
    out.set(c, withoutEmpty(startPos ? { ...drawn, start: startPos } : drawn));
  }

  // Chains outside the units, and those in them drawn as fitted, that end at a moved junction: their knots there move too.
  g.chains.forEach((ch, c) => {
    if (out.has(c) || ch.closed) return;
    const cw = work[c]!;
    for (const k of cw.knots) {
      const p = k.junction >= 0 ? pos.get(k.junction) : undefined;
      if (!p || (p.x === k.pos.x && p.y === k.pos.y)) continue;
      k.pos = p;
      dirty.add(c);
    }
  });
  for (const c of out.keys()) dirty.delete(c);
  // Each atom's drawing where no copy is drawn from it: the wedge's chain there pairs with nothing.
  for (const a of atoms) {
    const d = drawnAtoms.get(a)!;
    if (!d.segs.length) continue;
    const spans = (used.get(a) ?? []).sort((x, y) => (before(x[0], y[0]) ? -1 : before(y[0], x[0]) ? 1 : 0));
    let at: Place = { i: 0, t: 0 };
    for (const [from, to] of [...spans, [{ i: d.segs.length - 1, t: 1 }, { i: d.segs.length - 1, t: 1 }] as [Place, Place]]) {
      if (before(at, from) && dist(pointAt(d, at), pointAt(d, from)) > 1e-6) ownFit.parts.push(stretch(d, at, from));
      if (before(at, to)) at = to;
    }
  }
  return { drawn: out, dirty: new Set([...dirty].filter((c) => c < g.chains.length)), own: ownFit };
}

/** A line mapped by an isometry. */
function mapLine(t: Matrix, L: Line): Line {
  const c = isoApply(t, { x: L.cx, y: L.cy });
  return { cx: c.x, cy: c.y, dx: t[0] * L.dx + t[2] * L.dy, dy: t[1] * L.dx + t[3] * L.dy };
}
