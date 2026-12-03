// Symmetry on the test logos (#7, pull request 2): hand-written symmetries,
// and how closely a solved document holds one, measured on its cut outlines
// alone: the line or centre is found from the outlines, not taken from the
// solver. The Node tests and the browser tests share them.
import { arcToCenter, pointOnCenterArc, typedToPath, type AcceptedSuggestion, type LogoDocument, type Point, type Segment, type SymmetryConstraint } from '@logo-rewind/engine';

/** Logo px: outline points are sampled this far apart at most. */
const STEP = 0.5;
/** Logo px: two shapes' outlines this close at a point share it there. */
const SHARED = 0.01;

/**
 * Hand-written symmetries for the test logos that have them, by id: the
 * manifests' relationships, each as one suggestion. Each can be accepted on
 * its own, and all of a logo's together, with or without HAND_SUGGESTIONS.
 */
const EYE: AcceptedSuggestion[] = [
  {
    id: 'eye-sym',
    label: 'Made the eye symmetric',
    constraints: [
      { kind: 'mirror', axis: 'vertical', shapes: [[[2]]] },
      { kind: 'mirror', axis: 'horizontal', shapes: [[[2]]] },
    ],
  },
];

export const HAND_SYMMETRIES: Record<string, AcceptedSuggestion[]> = {
  'concept-a-lotus': [
    { id: 'lotus-sym-1', label: 'Made the petals mirror images', constraints: [{ kind: 'mirror', axis: 'vertical', shapes: [[[5], [4]]] }] },
    { id: 'lotus-sym-2', label: 'Made the wings mirror images', constraints: [{ kind: 'mirror', axis: 'vertical', shapes: [[[1], [2]]] }] },
    { id: 'lotus-sym-3', label: 'Made the flame symmetric', constraints: [{ kind: 'mirror', axis: 'vertical', shapes: [[[3]]] }] },
    { id: 'lotus-sym-4', label: 'Made the keel symmetric', constraints: [{ kind: 'mirror', axis: 'vertical', shapes: [[[6]]] }] },
  ],
  'concept-b-knot': [
    {
      id: 'knot-sym-1',
      label: 'Made the knot symmetric under a half turn',
      constraints: [{ kind: 'turn', angle: 180, shapes: [[[2], [3]], [[5], [6]], [[1], [4, 7]], [[8]]] }],
    },
    {
      id: 'knot-sym-2',
      label: 'Made the star symmetric',
      constraints: [
        { kind: 'turn', angle: 90, shapes: [[[8]]] },
        { kind: 'mirror', axis: 'vertical', shapes: [[[8]]] },
      ],
    },
  ],
  'concept-d-kansei-eye': EYE,
  'concept-d-kansei-eye-transparent': EYE,
};

// ---------------------------------------------------------------------------
// Outlines, sampled and searched

interface Placed {
  from: Point;
  seg: Segment;
  /** The shape's label. */
  label: number;
  /** Its point at t in [0, 1]. */
  at: (t: number) => Point;
  box: { x0: number; y0: number; x1: number; y1: number };
}

function placed(from: Point, seg: Segment, label: number): Placed {
  let at: (t: number) => Point;
  if (seg.kind === 'line') at = (t) => ({ x: from.x + (seg.to.x - from.x) * t, y: from.y + (seg.to.y - from.y) * t });
  else if (seg.kind === 'cubic') {
    const { c1, c2, to } = seg;
    at = (t) => {
      const u = 1 - t;
      return { x: u * u * u * from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x, y: u * u * u * from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y };
    };
  } else {
    const arc = arcToCenter(from, seg);
    at = arc ? (t) => pointOnCenterArc(arc, arc.startAngle + arc.sweepAngle * t) : (t) => ({ x: from.x + (seg.to.x - from.x) * t, y: from.y + (seg.to.y - from.y) * t });
  }
  const pts = Array.from({ length: 33 }, (_, k) => at(k / 32));
  const pad = 2;
  const box = { x0: Math.min(...pts.map((p) => p.x)) - pad, y0: Math.min(...pts.map((p) => p.y)) - pad, x1: Math.max(...pts.map((p) => p.x)) + pad, y1: Math.max(...pts.map((p) => p.y)) + pad };
  return { from, seg, label, at, box };
}

/** Every segment of a shape's cut outline. */
function segmentsOf(doc: LogoDocument, label: number): Placed[] {
  const shape = doc.shapes.find((s) => s.labelId === label);
  if (!shape) return [];
  const g = typedToPath(shape.geometry);
  if (g.kind !== 'path') return [];
  return g.contours.flatMap((c) => {
    let from = c.start;
    const out = c.segments.map((seg) => {
      const p = placed(from, seg, label);
      from = seg.to;
      return p;
    });
    // The closing line back to the start.
    if (Math.hypot(from.x - c.start.x, from.y - c.start.y) > 1e-9) out.push(placed(from, { kind: 'line', to: c.start }, label));
    return out;
  });
}

/** The nearest point to q on a segment: where, how far, and the segment's direction there. Every local least of 64 samples is refined, so a curve that doubles back is followed. */
function nearestOn(s: Placed, q: Point): { p: Point; d: number; along: Point } {
  const N = 64;
  const f = (t: number) => {
    const p = s.at(t);
    return (p.x - q.x) ** 2 + (p.y - q.y) ** 2;
  };
  const coarse = Array.from({ length: N + 1 }, (_, k) => f(k / N));
  const r = (Math.sqrt(5) - 1) / 2;
  let t = 0;
  let best = Infinity;
  for (let k = 0; k <= N; k++) {
    if ((k > 0 && coarse[k - 1]! < coarse[k]!) || (k < N && coarse[k + 1]! < coarse[k]!)) continue;
    // Golden-section search either side of the sample.
    let lo = Math.max(0, (k - 1) / N);
    let hi = Math.min(1, (k + 1) / N);
    let a = hi - r * (hi - lo);
    let b = lo + r * (hi - lo);
    let fa = f(a);
    let fb = f(b);
    while (hi - lo > 1e-13) {
      if (fa < fb) {
        hi = b;
        b = a;
        fb = fa;
        a = hi - r * (hi - lo);
        fa = f(a);
      } else {
        lo = a;
        a = b;
        fa = fb;
        b = lo + r * (hi - lo);
        fb = f(b);
      }
    }
    for (const x of [lo, hi, k / N]) {
      const v = f(x);
      if (v < best) [best, t] = [v, x];
    }
  }
  const p = s.at(t);
  const h = 1e-6;
  const p0 = s.at(Math.max(0, t - h));
  const p1 = s.at(Math.min(1, t + h));
  return { p, d: Math.hypot(p.x - q.x, p.y - q.y), along: { x: p1.x - p0.x, y: p1.y - p0.y } };
}

/** Segments in a grid, to find the nearest of some labels' to a point. */
class Outlines {
  private readonly cells = new Map<number, Placed[]>();
  private static readonly SIZE = 16;
  constructor(segs: Placed[]) {
    for (const s of segs) {
      for (let x = Math.floor(s.box.x0 / Outlines.SIZE); x <= Math.floor(s.box.x1 / Outlines.SIZE); x++) {
        for (let y = Math.floor(s.box.y0 / Outlines.SIZE); y <= Math.floor(s.box.y1 / Outlines.SIZE); y++) {
          const k = x * 4096 + y;
          (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(s);
        }
      }
    }
  }
  /** The nearest point on a segment of those `ok` allows, if one lies within `reach` (at most the grid's cell). */
  nearest(q: Point, ok: (s: Placed) => boolean, reach = Outlines.SIZE / 2): { p: Point; d: number; along: Point; label: number } | null {
    const x0 = Math.floor((q.x - reach) / Outlines.SIZE);
    const y0 = Math.floor((q.y - reach) / Outlines.SIZE);
    const seen = new Set<Placed>();
    let best: { p: Point; d: number; along: Point; label: number } | null = null;
    for (let x = x0; x <= Math.floor((q.x + reach) / Outlines.SIZE); x++) {
      for (let y = y0; y <= Math.floor((q.y + reach) / Outlines.SIZE); y++) {
        for (const s of this.cells.get(x * 4096 + y) ?? []) {
          if (seen.has(s) || !ok(s)) continue;
          seen.add(s);
          if (q.x < s.box.x0 - reach || q.x > s.box.x1 + reach || q.y < s.box.y0 - reach || q.y > s.box.y1 + reach) continue;
          const n = nearestOn(s, q);
          if (n.d <= reach && (!best || n.d < best.d)) best = { ...n, label: s.label };
        }
      }
    }
    return best;
  }
}

/** A point of a shape's cut outline: where, and the label on its other side (0, the background). */
interface Sample {
  p: Point;
  label: number;
  other: number;
}

/** A shape's cut outline sampled at most STEP apart, each sample with the shape on its other side. */
function samplesOf(segs: Placed[], all: Outlines): Sample[] {
  const out: Sample[] = [];
  for (const s of segs) {
    let len = 0;
    let prev = s.from;
    for (let k = 1; k <= 32; k++) {
      const p = s.at(k / 32);
      len += Math.hypot(p.x - prev.x, p.y - prev.y);
      prev = p;
    }
    const n = Math.max(1, Math.ceil(len / STEP));
    for (let k = 0; k < n; k++) {
      const p = s.at((k + 0.5) / n);
      const o = all.nearest(p, (x) => x.label !== s.label, SHARED);
      out.push({ p, label: s.label, other: o ? o.label : 0 });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The symmetry's map

/** A symmetry's map about a centre: p ↦ L(p − c) + c, L as [a, b, c, d]: x' = a x + c y, y' = b x + d y. */
function linOf(c: SymmetryConstraint): [number, number, number, number] {
  if (c.kind === 'mirror') return c.axis === 'vertical' ? [-1, 0, 0, 1] : [1, 0, 0, -1];
  // A quarter turn clockwise on screen (y down): right of the centre goes below it.
  return c.angle === 180 ? [-1, 0, 0, -1] : [0, 1, -1, 0];
}

const mapAbout = (L: readonly number[], c: Point, p: Point): Point => ({ x: L[0]! * (p.x - c.x) + L[2]! * (p.y - c.y) + c.x, y: L[1]! * (p.x - c.x) + L[3]! * (p.y - c.y) + c.y });

/** A stretch of a shape's outline off its image's outline by more than allowed: the shapes either side, its ends, length and how far off at most. */
export interface Unpaired {
  between: [number, number];
  from: Point;
  to: Point;
  length: number;
  worst: number;
}

export interface SymmetryMiss {
  /** The line's or centre's position found: a vertical mirror's x, a horizontal mirror's y, a turn's centre. */
  centre: Point;
  /** The farthest any point of a boundary the symmetry pairs lies from its image's outline, px, but those `exempt`. */
  worst: number;
  /** Stretches off by more than `within`, but those `exempt`, along each shape's outline. */
  unpaired: Unpaired[];
  /** How many outline points were judged. */
  judged: number;
  /** Each point judged, and how far its image lies from the outline it maps onto. */
  points: { p: Point; d: number }[];
}

/**
 * How closely a solved document's cut outlines hold a symmetry: each group's
 * outline (its shapes' outlines but where two of its shapes meet, and where a
 * shape outside the symmetry is painted over one of them), mapped by the
 * symmetry, against the outline of the group it maps onto. The line or
 * centre is the one the outlines best fit, from `start` (the box centre of
 * the shapes otherwise). `exempt(p, image, sample)` leaves a point out: one
 * with no partner, such as where a copy is cut off by another shape.
 */
export function symmetryMiss(
  cut: LogoDocument,
  c: SymmetryConstraint,
  within: number,
  exempt: (p: Point, image: Point, other: number) => boolean = () => false,
): SymmetryMiss {
  const order = new Map(cut.shapes.map((s) => [s.labelId, s.order]));
  const labels = new Set(c.shapes.flat(2));
  const segs = new Map([...new Set(cut.shapes.map((s) => s.labelId!).filter((l) => l !== undefined))].map((l) => [l, segmentsOf(cut, l)]));
  const all = new Outlines([...segs.values()].flat());
  // Each group and its image, by the shapes in them.
  const pairs: { group: Set<number>; image: Set<number> }[] = c.shapes.flatMap((orbit) => orbit.map((group, i) => ({ group: new Set(group), image: new Set(orbit[(i + 1) % orbit.length]!) })));
  const outlineOf = (group: Set<number>) =>
    [...group].flatMap((l) => samplesOf(segs.get(l) ?? [], all)).filter((s) => !group.has(s.other) && !(s.other !== 0 && !labels.has(s.other) && order.get(s.other)! > order.get(s.label)!));
  const judged = pairs.map(({ group, image }) => ({ samples: outlineOf(group), image }));
  const L = linOf(c);
  // The centre: the one the outlines best fit, by Gauss–Newton on the distances along the image outline's normal, the points far off left out.
  const pts = judged.flatMap((j) => j.samples.map((s) => s.p));
  let centre = { x: (Math.min(...pts.map((p) => p.x)) + Math.max(...pts.map((p) => p.x))) / 2, y: (Math.min(...pts.map((p) => p.y)) + Math.max(...pts.map((p) => p.y))) / 2 };
  const fixes = c.kind === 'mirror' ? (c.axis === 'vertical' ? [true, false] : [false, true]) : [true, true];
  /** Each point (every `every`th) mapped, and the nearest point of its image's outline; null where exempt. */
  const misses = (every: number) =>
    judged.flatMap(({ samples, image }) =>
      samples
        .filter((_, k) => k % every === 0)
        .map((s) => {
          const q = mapAbout(L, centre, s.p);
          const skip = exempt(s.p, q, s.other);
          return { s, q, skip, hit: skip ? null : all.nearest(q, (x) => image.has(x.label), 32) };
        }),
    );
  for (const reach of [8, 8, 8, 2, 2, 0.5, 0.5, 0.1, 0.1, 0.1, 0.1, 0.1]) {
    // Rows of J = nᵀ(I − L), a 1×2 per point, and the residual along n.
    let a11 = 1e-12, a12 = 0, a22 = 1e-12, b1 = 0, b2 = 0;
    for (const { q, hit, skip } of misses(4)) {
      if (skip || !hit || hit.d > reach) continue;
      const len = Math.hypot(hit.along.x, hit.along.y) || 1;
      const n = { x: -hit.along.y / len, y: hit.along.x / len };
      const r = n.x * (q.x - hit.p.x) + n.y * (q.y - hit.p.y);
      const j1 = fixes[0] ? n.x * (1 - L[0]) - n.y * L[1] : 0;
      const j2 = fixes[1] ? -n.x * L[2] + n.y * (1 - L[3]) : 0;
      a11 += j1 * j1;
      a12 += j1 * j2;
      a22 += j2 * j2;
      b1 -= j1 * r;
      b2 -= j2 * r;
    }
    const det = a11 * a22 - a12 * a12;
    centre = { x: centre.x + (a22 * b1 - a12 * b2) / det, y: centre.y + (a11 * b2 - a12 * b1) / det };
  }
  const final = misses(1);
  let worst = 0;
  const unpaired: Unpaired[] = [];
  let open: Unpaired | null = null;
  let prev: Sample | null = null;
  const points: { p: Point; d: number }[] = [];
  for (const { s, hit, skip } of final) {
    if (skip) continue;
    const d = hit ? hit.d : Infinity;
    points.push({ p: s.p, d });
    worst = Math.max(worst, d);
    const off = d > within;
    const carries = open && prev && prev.label === s.label && prev.other === s.other && Math.hypot(s.p.x - prev.p.x, s.p.y - prev.p.y) <= 2 * STEP + 1e-9;
    if (off && carries) {
      open!.length += Math.hypot(s.p.x - open!.to.x, s.p.y - open!.to.y);
      open!.to = s.p;
      open!.worst = Math.max(open!.worst, d);
    } else if (off) {
      open = { between: [s.label, s.other], from: s.p, to: s.p, length: 0, worst: d };
      unpaired.push(open);
    } else open = null;
    prev = s;
  }
  return { centre, worst, unpaired, judged: points.length, points };
}
