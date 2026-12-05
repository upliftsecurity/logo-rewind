// Symmetry (upliftsecurity/logo-rewind#7): two shapes that are mirror
// images, a shape symmetric with itself (every mirror and turn it has, as one
// suggestion), and shapes a half turn maps onto each other, a shape onto two
// together included (the knot's hook onto a loop and an arm). Measured on the
// fit's boundaries as each shape's outline: every point mapped by the
// symmetry, against the outline of the shapes it maps onto, about the line
// or centre the outlines best fit; the shapes are suggested where the points
// lie close on average and nearly all have a partner.
import type { Point, SymmetryConstraint, SymmetryShapes } from '../model/types.ts';
import { areas } from '../fit/symmetry.ts';
import { cap, px, roundShapes, shapeWords, toLogo, uniq, type FitView, type Found } from './view.ts';

export const SYM = {
  /** Logo px: a point whose image has no outline this close pairs with nothing. */
  REACH: 32,
  /** Logo px: shapes are suggested symmetric when their points lie this close to their images' outlines on average... */
  MEAN: 5.5,
  /** ...and at most this share of them pair with nothing. */
  UNPAIRED: 0.05,
  /** Logo px²: shapes smaller than this aren't suggested symmetric on their own. */
  MIN_AREA: 400,
  /** Two shapes are tried as mirror images or turned copies when the smaller has at least this share of the larger's area... */
  PAIR_AREA: 0.8,
  /** ...and, for a mirror, their centres lie across its line within this share of the larger's size (the root of its area). */
  PAIR_ACROSS: 0.15,
  /** Two shapes together are tried as one shape's image when their area is within this share of it. */
  GROUP_AREA: 0.15,
  /** Logo px: symmetries about lines or centres this close are about one. */
  SHARE: 4,
  /** Logo px: shapes whose every point lies this close to its image's outline, measured on the fit's samples, are symmetric as drawn, not suggested. */
  AS_DRAWN: 0.1,
};

type Lin = readonly [number, number, number, number];
/** A symmetry's linear part [a, b, c, d]: x' = a x + c y, y' = b x + d y (y down). */
const LIN: Record<string, Lin> = { v: [-1, 0, 0, 1], h: [1, 0, 0, -1], t180: [-1, 0, 0, -1], t90: [0, 1, -1, 0] };
export type SymKind = keyof typeof LIN;

const mapAbout = (L: Lin, c: Point, p: Point): Point => ({ x: L[0] * (p.x - c.x) + L[2] * (p.y - c.y) + c.x, y: L[1] * (p.x - c.x) + L[3] * (p.y - c.y) + c.y });

/** A boundary sample of a shape: where (logo coordinates), and the region on its other side. */
interface BSample {
  p: Point;
  label: number;
  other: number;
}

/** Points in a grid, to find the nearest. */
class Grid {
  private readonly cells = new Map<number, Point[]>();
  private static readonly SIZE = 8;
  constructor(pts: Point[]) {
    for (const p of pts) {
      const k = Math.floor(p.x / Grid.SIZE) * 65536 + Math.floor(p.y / Grid.SIZE);
      (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(p);
    }
  }
  /** The nearest point within `reach`, and how far; null for none. */
  nearest(q: Point, reach: number): { p: Point; d: number } | null {
    let best: { p: Point; d: number } | null = null;
    const r = Math.ceil(reach / Grid.SIZE);
    const cx = Math.floor(q.x / Grid.SIZE);
    const cy = Math.floor(q.y / Grid.SIZE);
    for (let x = cx - r; x <= cx + r; x++) {
      for (let y = cy - r; y <= cy + r; y++) {
        for (const p of this.cells.get(x * 65536 + y) ?? []) {
          const d = Math.hypot(p.x - q.x, p.y - q.y);
          if (d <= reach && (!best || d < best.d)) best = { p, d };
        }
      }
    }
    return best;
  }
  /** The nearest within `reach`, looking close first. */
  near(q: Point, reach: number): { p: Point; d: number } | null {
    return this.nearest(q, Math.min(reach, Grid.SIZE)) ?? (reach > Grid.SIZE ? this.nearest(q, reach) : null);
  }
}

/** How closely shapes hold a symmetry, measured on the fit's boundaries. */
export interface SymMeasure {
  centre: Point;
  /** The farthest any point lies from its image's outline, of those with a partner, logo px. */
  worst: number;
  mean: number;
  /** The share of points whose image has no outline within REACH. */
  unpaired: number;
}

/** What measuring symmetries reads off the fit: each shape's boundary samples, area and centroid, in logo coordinates. */
export interface SymFit {
  samples: Map<number, BSample[]>;
  shapes: Map<number, { area: number; c: Point }>;
  order: ReadonlyMap<number, number>;
}

export function symFit(view: FitView): SymFit {
  const samples = new Map<number, BSample[]>();
  view.g.chains.forEach((ch, c) => {
    const pts = view.work[c]!.samples.map((p) => toLogo(view.m, p));
    for (const [label, other] of [
      [ch.left, ch.right],
      [ch.right, ch.left],
    ] as const) {
      if (!label) continue;
      const list = samples.get(label) ?? samples.set(label, []).get(label)!;
      for (const p of pts) list.push({ p, label, other });
    }
  });
  const shapes = new Map<number, { area: number; c: Point }>();
  const s2 = view.scale * view.scale;
  for (const [l, a] of areas(view.g)) if (l) shapes.set(l, { area: a.area * s2, c: toLogo(view.m, { x: a.cx, y: a.cy }) });
  return { samples, shapes, order: view.order };
}

/** How closely the shapes in `orbits` hold symmetry `kind` about the centre their outlines best fit, from `start` (or about `start` where `fixed`). */
export function measureSym(fit: SymFit, kind: SymKind, orbits: SymmetryShapes, start: Point, fixed = false): SymMeasure {
  const L = LIN[kind]!;
  const all = new Set(orbits.flat(2));
  // Each group's judged points, and the grid of its image's outline.
  const pairs = orbits.flatMap((orbit) =>
    orbit.map((group, i) => {
      const G = new Set(group);
      const H = new Set(orbit[(i + 1) % orbit.length]!);
      const outline = (S: Set<number>) => [...S].flatMap((l) => fit.samples.get(l) ?? []).filter((s) => !S.has(s.other));
      // Where a shape outside the symmetry is painted over one of these, the point isn't judged.
      const judged = outline(G).filter((s) => !(s.other !== 0 && !all.has(s.other) && (fit.order.get(s.other) ?? -1) > (fit.order.get(s.label) ?? -1)));
      return { judged: judged.map((s) => s.p), grid: new Grid(outline(H).map((s) => s.p)) };
    }),
  );
  let c = { ...start };
  const fixes = kind === 'v' ? [true, false] : kind === 'h' ? [false, true] : [true, true];
  // J = I − L, constant: the centre moves by −(JᵀJ)⁻¹ Jᵀ mean(r) over the points within reach.
  const J = [1 - L[0], -L[1], -L[2], 1 - L[3]] as const;
  if (!fixed) {
    for (const reach of [SYM.REACH, 16, 8, 4, 4, 2, 2]) {
      let rx = 0, ry = 0, n = 0;
      for (const { judged, grid } of pairs) {
        for (let k = 0; k < judged.length; k += 2) {
          const q = mapAbout(L, c, judged[k]!);
          const hit = grid.near(q, reach);
          if (!hit) continue;
          rx += q.x - hit.p.x;
          ry += q.y - hit.p.y;
          n++;
        }
      }
      if (!n) break;
      rx /= n;
      ry /= n;
      // Jᵀ r, and JᵀJ for the coordinates the symmetry fixes.
      const g0 = fixes[0] ? J[0] * rx + J[1] * ry : 0;
      const g1 = fixes[1] ? J[2] * rx + J[3] * ry : 0;
      const a00 = fixes[0] ? J[0] * J[0] + J[1] * J[1] : 1;
      const a11 = fixes[1] ? J[2] * J[2] + J[3] * J[3] : 1;
      const a01 = fixes[0] && fixes[1] ? J[0] * J[2] + J[1] * J[3] : 0;
      const det = a00 * a11 - a01 * a01;
      c = { x: c.x - (a11 * g0 - a01 * g1) / det, y: c.y - (a00 * g1 - a01 * g0) / det };
    }
  }
  let worst = 0, sum = 0, n = 0, none = 0;
  for (const { judged, grid } of pairs) {
    for (const p of judged) {
      const hit = grid.near(mapAbout(L, c, p), SYM.REACH);
      if (!hit) {
        none++;
        continue;
      }
      worst = Math.max(worst, hit.d);
      sum += hit.d;
      n++;
    }
  }
  const total = n + none;
  return { centre: c, worst, mean: n ? sum / n : Infinity, unpaired: total ? none / total : 1 };
}

const holds = (m: SymMeasure) => m.mean <= SYM.MEAN && m.unpaired <= SYM.UNPAIRED;
/** Whether shapes are symmetric as drawn already: every point within AS_DRAWN of its image's outline. */
const asDrawn = (m: SymMeasure) => m.worst <= SYM.AS_DRAWN && m.unpaired === 0;

const NAMES: Record<SymKind, string> = { v: 'a vertical line', h: 'a horizontal line', t180: 'a half turn', t90: 'a quarter turn' };

/** A found symmetry: its constraints' kind, the orbits, and how closely they hold. */
export interface FoundSym {
  kind: SymKind;
  orbits: SymmetryShapes;
  m: SymMeasure;
}

const constraintOf = (kind: SymKind, orbits: SymmetryShapes): SymmetryConstraint =>
  kind === 'v' || kind === 'h' ? { kind: 'mirror', axis: kind === 'v' ? 'vertical' : 'horizontal', shapes: orbits } : { kind: 'turn', angle: kind === 't90' ? 90 : 180, shapes: orbits };

/** Whether two centres are one for a symmetry: the coordinates it fixes within SHARE. */
const sameCentre = (kind: SymKind, a: Point, b: Point) => (kind === 'v' ? Math.abs(a.x - b.x) : kind === 'h' ? Math.abs(a.y - b.y) : Math.hypot(a.x - b.x, a.y - b.y)) <= SYM.SHARE;

/**
 * The symmetries the fit holds, those it holds as drawn included: pairs of
 * shapes mirror images across a vertical or horizontal line, each under the
 * symmetry it holds best of a mirror and a half turn; shapes a half turn maps
 * onto each other about one centre, a shape onto two that touch included; and
 * each shape symmetric with itself, with every mirror and turn it has, a shape
 * in a pair or turn left out. A round shape (roundShapes) is in none.
 */
export interface FitSymmetries {
  /** Pairs of mirror images, each across its own line. */
  mirrored: FoundSym[];
  turns: FoundSym[];
  selves: { a: number; kinds: FoundSym[] }[];
}

/** The fit's symmetries (FitSymmetries). */
export function symmetriesOf(view: FitView): FitSymmetries {
  const fit = symFit(view);
  const round = new Map([...roundShapes(view)].map(([l, r]) => [l, r.c]));
  const labels = [...fit.shapes.keys()].filter((l) => !view.lettering.has(l) && fit.shapes.get(l)!.area >= SYM.MIN_AREA).sort((a, b) => a - b);
  const size = (l: number) => Math.sqrt(fit.shapes.get(l)!.area);
  const cOf = (l: number) => fit.shapes.get(l)!.c;
  const touching = new Set(view.g.chains.map((ch) => `${Math.min(ch.left, ch.right)}:${Math.max(ch.left, ch.right)}`));

  // Pairs.
  const pairs: FoundSym[] = [];
  for (const a of labels) {
    for (const b of labels) {
      if (b <= a || round.has(a) || round.has(b)) continue;
      const [A, B] = [fit.shapes.get(a)!, fit.shapes.get(b)!];
      if (Math.min(A.area, B.area) < SYM.PAIR_AREA * Math.max(A.area, B.area)) continue;
      const s = Math.max(size(a), size(b));
      const mid = { x: (A.c.x + B.c.x) / 2, y: (A.c.y + B.c.y) / 2 };
      // The symmetry they hold best, of those they hold.
      let best: FoundSym | null = null;
      for (const kind of ['v', 'h', 't180'] as const) {
        if (kind === 'v' && Math.abs(A.c.y - B.c.y) > SYM.PAIR_ACROSS * s) continue;
        if (kind === 'h' && Math.abs(A.c.x - B.c.x) > SYM.PAIR_ACROSS * s) continue;
        const orbits = [[[a], [b]]];
        const m = measureSym(fit, kind, orbits, mid);
        if (holds(m) && (!best || m.mean < best.m.mean)) best = { kind, orbits, m };
      }
      if (best) pairs.push(best);
    }
  }
  // Half turns: the pairs about one centre, with shapes about it that pair with two together, and shapes symmetric about it.
  const turns: FoundSym[] = [];
  for (const p of pairs.filter((x) => x.kind === 't180')) {
    const t = turns.find((x) => sameCentre('t180', x.m.centre, p.m.centre));
    if (t) t.orbits.push(...p.orbits);
    else turns.push({ kind: 't180', orbits: [...p.orbits], m: p.m });
  }
  for (const t of turns) {
    const inOrbit = () => new Set(t.orbits.flat(2));
    for (const a of labels) {
      if (inOrbit().has(a) || round.has(a)) continue;
      const image = { x: 2 * t.m.centre.x - cOf(a).x, y: 2 * t.m.centre.y - cOf(a).y };
      // Two shapes that touch, together as big as a, their centroid at a's image.
      let best: { group: number[]; m: SymMeasure } | null = null;
      for (const b of labels) {
        for (const c of labels) {
          if (c <= b || b === a || c === a || inOrbit().has(b) || inOrbit().has(c) || !touching.has(`${b}:${c}`)) continue;
          const area = fit.shapes.get(b)!.area + fit.shapes.get(c)!.area;
          if (Math.abs(area - fit.shapes.get(a)!.area) > SYM.GROUP_AREA * fit.shapes.get(a)!.area) continue;
          const cc = { x: (cOf(b).x * fit.shapes.get(b)!.area + cOf(c).x * fit.shapes.get(c)!.area) / area, y: (cOf(b).y * fit.shapes.get(b)!.area + cOf(c).y * fit.shapes.get(c)!.area) / area };
          if (Math.hypot(cc.x - image.x, cc.y - image.y) > SYM.PAIR_ACROSS * size(a)) continue;
          const m = measureSym(fit, 't180', [[[a], [b, c]]], t.m.centre, true);
          if (holds(m) && (!best || m.mean < best.m.mean)) best = { group: [b, c], m };
        }
      }
      if (best) t.orbits.push([[a], best.group]);
    }
    for (const a of labels) {
      if (inOrbit().has(a)) continue;
      if (Math.hypot(cOf(a).x - t.m.centre.x, cOf(a).y - t.m.centre.y) > SYM.SHARE * 4) continue;
      if (round.has(a) || holds(measureSym(fit, 't180', [[[a]]], t.m.centre, true))) t.orbits.push([[a]]);
    }
    t.m = measureSym(fit, 't180', t.orbits, t.m.centre);
  }
  const mirrored = pairs.filter((p) => p.kind !== 't180' && !turns.some((t) => t.orbits.flat(2).some((l) => p.orbits.flat(2).includes(l))));
  // Shapes a pair or a turn maps onto others: symmetric with themselves only with it.
  const taken = new Set([...turns, ...mirrored].flatMap((x) => x.orbits.filter((o) => o.length > 1).flat(2)));

  // Each shape symmetric with itself.
  const selves: { a: number; kinds: FoundSym[] }[] = [];
  for (const a of labels) {
    if (taken.has(a) || round.has(a)) continue;
    const has = new Map<SymKind, FoundSym>();
    for (const kind of ['v', 'h', 't180', 't90'] as const) {
      const m = measureSym(fit, kind, [[[a]]], cOf(a));
      if (holds(m)) has.set(kind, { kind, orbits: [[[a]]], m });
    }
    // Only symmetries that make a group: a quarter turn with its half turn, two mirrors with the half turn they make.
    if (has.has('t90') && !has.has('t180')) has.delete('t90');
    if (has.has('v') && has.has('h') && !has.has('t180')) has.delete(has.get('v')!.m.mean <= has.get('h')!.m.mean ? 'h' : 'v');
    // A quarter turn with a mirror is every mirror; else the mirrors, or the half turn alone.
    const kinds = has.has('t90') ? [has.get('t90')!, ...(has.get('v') ?? has.get('h') ? [has.get('v') ?? has.get('h')!] : [])] : has.has('v') || has.has('h') ? [...['v', 'h'].filter((k) => has.has(k as SymKind)).map((k) => has.get(k as SymKind)!)] : has.has('t180') ? [has.get('t180')!] : [];
    if (kinds.length) selves.push({ a, kinds });
  }
  return { mirrored, turns, selves };
}

/**
 * The fit's symmetries as suggestions (see the top of this file): each pair of
 * mirror images a suggestion; the shapes a half turn maps onto each other
 * about one centre one suggestion; and each shape symmetric with itself,
 * every mirror and turn it has, one suggestion. Those the fit holds as drawn
 * aren't suggested. A round shape (roundShapes) is symmetric about any line
 * through its centre: it is centred in the shape round it instead
 * (placement.ts).
 */
export function findSymmetry(view: FitView, { mirrored, turns, selves }: FitSymmetries = symmetriesOf(view)): Found[] {
  const out: Found[] = [];
  const keyOf = (kind: string, ls: number[]) => `${kind}-${ls.join('-')}`;
  for (const p of mirrored) {
    if (asDrawn(p.m)) continue;
    const [a, b] = p.orbits[0]!.flat();
    const shapes = [a!, b!];
    out.push({
      key: keyOf(`mirror-${p.kind}`, shapes),
      kind: 'symmetry',
      constraints: [constraintOf(p.kind, p.orbits)],
      shapes,
      off: p.m.worst,
      description: `${cap(shapeWords(shapes))} mirror each other across ${NAMES[p.kind]}, to within ${px(p.m.worst)}: make them exact mirror images?`,
      label: `Made ${shapeWords(shapes)} mirror images`,
    });
  }
  for (const t of turns) {
    if (asDrawn(t.m)) continue;
    const shapes = uniq(t.orbits.flat(2));
    out.push({
      key: keyOf('turn-180', shapes),
      kind: 'symmetry',
      constraints: [constraintOf('t180', t.orbits)],
      shapes,
      off: t.m.worst,
      description: `${cap(shapeWords(shapes))} are the same under a half turn, to within ${px(t.m.worst)}: make them exactly so?`,
      label: `Made ${shapeWords(shapes)} the same under a half turn`,
    });
  }
  for (const { a, kinds } of selves) {
    if (kinds.every((k) => asDrawn(k.m))) continue;
    const orbits = [[[a]]];
    const shapes = [a];
    const worst = Math.max(...kinds.map((k) => k.m.worst));
    // "under a quarter turn and across a vertical line", "across a vertical and a horizontal line".
    const turns = kinds.filter((k) => k.kind === 't180' || k.kind === 't90').map((k) => `under ${NAMES[k.kind]}`);
    const lines = kinds.filter((k) => k.kind === 'v' || k.kind === 'h').map((k) => (k.kind === 'v' ? 'a vertical' : 'a horizontal'));
    const how = [...turns, ...(lines.length ? [`across ${lines.join(' and ')} line`] : [])].join(' and ');
    out.push({
      key: keyOf(`symmetric-${kinds.map((k) => k.kind).join('-')}`, shapes),
      kind: 'symmetry',
      constraints: kinds.map((k) => constraintOf(k.kind, orbits)),
      shapes,
      off: worst,
      description: `${cap(shapeWords([a]))} is symmetric ${how}, to within ${px(worst)}: make it exactly symmetric?`,
      label: `Made ${shapeWords([a])} symmetric`,
    });
  }
  return out;
}
