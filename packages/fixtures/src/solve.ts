// Accepting suggestions on the test logos (#7, pull requests 1 and 2):
// hand-written suggestions for each logo, one of every kind of constraint
// solving holds among them, symmetries included, and how closely a solved
// document holds each, measured on its own outlines (symmetries' in
// symmetry.ts). The Node tests and the browser tests share them.
import { SEAMS, arcToCenter, placement, seamView, sharedBoundarySites, typedToPath, viewSvg, type AcceptedSuggestion, type BoundarySeam, type Constraint, type LabelLayer, type LogoDocument, type PieceRef, type Point, type Rasterizer, type Segment, type SymmetryConstraint } from '@logo-rewind/engine';
import { TINT } from './stack.ts';

/** Logo px: an accepted relationship holds within this on every boundary it constrains. */
export const SOLVED_EXACT = 0.001;
/** Accepting a suggestion, or reverting one, takes at most this share of the time separating the logo takes. */
export const SOLVE_TIME_SHARE = 1;
/**
 * Along shared boundaries at tab sizes, with and without a glow, a solved
 * logo's seam share is within #6's limit (#13's with a glow drawn), or at most
 * this much more than the same logo unsolved: 0.05 percentage points. Both
 * are measured in one frame (framedTogether), and the baseline is always the
 * unsolved fit, never an earlier solved state. The same drawing measured in a
 * frame a few pixels larger differs by up to 0.17 points, more than those
 * limits leave the lotus, and stacking again after a fix that moves outlines
 * swings it as much; the fitted and repainted logos are still judged by the
 * limits alone (#7, decided 2026-12-03).
 */
export function solvedSeamCeiling(limit: number, unsolved: number): number {
  return Math.max(limit, Math.abs(unsolved) + SOLVED_BOUNDARY_SEAM);
}

/** The allowance solvedSeamCeiling gives over the unsolved fit. */
export const SOLVED_BOUNDARY_SEAM = 0.0005;

/**
 * The allowance each side of the seam share gets over the unsolved fit's
 * when the two are judged apart (solvedSeamPasses): 0.17 percentage points,
 * as much as the same drawing measures differently in a frame a few pixels
 * larger, or stacked again after outlines move by less than a pixel (#7,
 * decided 2026-12-04).
 */
export const SOLVED_SIDE_SEAM = 0.0017;

/** What solvedSeamPasses reads of a seam measure along shared boundaries. */
export type SeamSides = Pick<BoundarySeam, 'mean' | 'gaps' | 'darkening'>;

/**
 * How a solved logo's seams along shared boundaries, at one size with or
 * without a glow, pass against the same logo unsolved in the same frame:
 * `signed` where the signed share is within solvedSeamCeiling; else `split`
 * where each side is within #6's limit (#13's with a glow drawn) or at most
 * SOLVED_SIDE_SEAM more than the unsolved fit's same side, the gap share
 * and the darkening share; else null. The signed share nets the two, so a
 * solve that closes a gap raises it as much as one that adds darkening;
 * judged apart, a closed gap counts for the solve, not against it. A logo
 * that passes by `split` must also pass solvedPixelsChange (#7, decided
 * 2026-12-04).
 */
export function solvedSeamPasses(limit: number, unsolved: SeamSides, solved: SeamSides): 'signed' | 'split' | null {
  if (Math.abs(solved.mean) <= solvedSeamCeiling(limit, unsolved.mean)) return 'signed';
  const side = (was: number, now: number) => now <= Math.max(limit, was + SOLVED_SIDE_SEAM);
  if (side(unsolved.gaps, solved.gaps) && side(unsolved.darkening, solved.darkening)) return 'split';
  return null;
}

/**
 * Of 255: no pixel a shared boundary passes through, averaged over the
 * placements, is darker or more see-through solved than unsolved by more
 * than this (solvedPixelsChange): #6's tint guard.
 */
export const SOLVED_PIXEL_CHANGE = TINT;

/** The most any shared boundary's pixel changes for the worse from one drawing to another, of 255, and where. */
export interface PixelChange {
  /** How much darker, drawn over white: its luminance (Rec. 709) less. */
  darker: number;
  darkerAt: Point | null;
  /** How much more see-through: its alpha less. */
  seeThrough: number;
  seeThroughAt: Point | null;
}

/**
 * How much darker, or more see-through, the pixel each site on the shared
 * boundaries of `frame` lies in (sharedBoundarySites) is in `solved` than in
 * `unsolved`, at worst: both drawn at `size` with no background and the
 * pixel averaged over `placements` placements across a pixel, as
 * seamsAlongBoundaries draws them. The shares a seam measure averages along
 * every boundary can hide one place that changed much; this finds it.
 * Averaged over the placements as the shares are, since at one placement
 * the renderer's own coverage of a pixel several edges cross is off by a
 * tenth either way (#7, decided 2026-12-04).
 */
export async function solvedPixelsChange(unsolved: LogoDocument, solved: LogoDocument, frame: LabelLayer, size: number, rasterizer: Rasterizer, placements = SEAMS.PLACEMENTS): Promise<PixelChange> {
  const sites = sharedBoundarySites(frame);
  const drawings = [unsolved, solved].map((d) => ({ d: { ...d, background: null }, alpha: new Float64Array(sites.length), light: new Float64Array(sites.length) }));
  for (let n = 1; n <= placements; n++) {
    const [ox, oy] = placement(n);
    const view = seamView(frame, size, ox, oy);
    const W = view.width;
    const sx = (view.scale * frame.bounds.width) / frame.width;
    const sy = (view.scale * frame.bounds.height) / frame.height;
    for (const x of drawings) {
      const { data } = await rasterizer.rasterize(viewSvg(x.d, view.area), W, view.height);
      sites.forEach((p, q) => {
        const i = Math.min(W - 1, Math.floor((p.x - view.box.x0) * sx + ox));
        const j = Math.min(view.height - 1, Math.floor((p.y - view.box.y0) * sy + oy));
        const k = j * W + i;
        x.alpha[q]! += data[k * 4 + 3]! / placements;
        x.light[q]! += overWhite(data, k) / placements;
      });
    }
  }
  const out: PixelChange = { darker: 0, darkerAt: null, seeThrough: 0, seeThroughAt: null };
  const where = (q: number) => ({ x: frame.bounds.x + (sites[q]!.x * frame.bounds.width) / frame.width, y: frame.bounds.y + (sites[q]!.y * frame.bounds.height) / frame.height });
  const [u, s] = drawings as [(typeof drawings)[0], (typeof drawings)[0]];
  sites.forEach((_, q) => {
    if (u.alpha[q]! - s.alpha[q]! > out.seeThrough) [out.seeThrough, out.seeThroughAt] = [u.alpha[q]! - s.alpha[q]!, where(q)];
    if (u.light[q]! - s.light[q]! > out.darker) [out.darker, out.darkerAt] = [u.light[q]! - s.light[q]!, where(q)];
  });
  return out;
}

/** A straight-alpha pixel's luminance drawn over white, of 255. */
function overWhite(d: Uint8ClampedArray | Uint8Array, k: number): number {
  const a = d[k * 4 + 3]! / 255;
  const ch = (c: number) => d[k * 4 + c]! * a + 255 * (1 - a);
  return 0.2126 * ch(0) + 0.7152 * ch(1) + 0.0722 * ch(2);
}

const at = (a: number, b: number, x: number, y: number): PieceRef => ({ labels: [a, b], at: { x, y } });

/**
 * Hand-written suggestions for each test logo, by its id: the pieces each
 * names, by the labels either side and a point on the logo's fit as phase 4
 * makes it from the corrected separation, and the shapes each symmetry maps
 * onto each other, by label. Symmetries are the manifests' (the knot's star
 * on its own, as #7 has it), last. Each can be accepted on its own, and all
 * of a logo's together.
 */
const EYE: AcceptedSuggestion[] = [
  { id: 'eye-1', label: 'Gave the iris’s circles one centre', constraints: [{ kind: 'centre', pieces: [at(0, 8, 541.5, 405), at(0, 8, 544.5, 386)] }] },
  { id: 'eye-2', label: 'Made the K’s upper arm’s edges parallel', constraints: [{ kind: 'parallel', pieces: [at(0, 1, 600.5, 139), at(0, 1, 581.5, 132)] }] },
  { id: 'eye-3', label: 'Made the K’s stem’s sides vertical', constraints: [{ kind: 'direction', angle: 90, pieces: [at(0, 1, 280, 325.5), at(0, 1, 299, 195.5)] }] },
  {
    id: 'eye-sym',
    label: 'Made the eye symmetric',
    constraints: [
      { kind: 'mirror', axis: 'vertical', shapes: [[[2]]] },
      { kind: 'mirror', axis: 'horizontal', shapes: [[[2]]] },
    ],
  },
];

export const HAND_SUGGESTIONS: Record<string, AcceptedSuggestion[]> = {
  'concept-a-lotus': [
    { id: 'lotus-1', label: 'Made petal-right’s outer edge one straight line', constraints: [{ kind: 'line', pieces: [at(0, 4, 644.5, 129), at(0, 4, 730.5, 283)] }] },
    {
      id: 'lotus-2',
      label: 'Made the wings’ top corners arcs of one radius',
      constraints: [
        { kind: 'circle', pieces: [at(0, 1, 214.5, 521)] },
        { kind: 'circle', pieces: [at(0, 2, 867.5, 522)] },
        { kind: 'radius', pieces: [at(0, 1, 214.5, 521), at(0, 2, 867.5, 522)] },
      ],
    },
    { id: 'lotus-3', label: 'Made the petals’ inner edges vertical', constraints: [{ kind: 'direction', angle: 90, pieces: [at(0, 4, 589, 136.5), at(0, 5, 485, 156.5)] }] },
    { id: 'lotus-sym-1', label: 'Made the petals mirror images', constraints: [{ kind: 'mirror', axis: 'vertical', shapes: [[[5], [4]]] }] },
    { id: 'lotus-sym-2', label: 'Made the wings mirror images', constraints: [{ kind: 'mirror', axis: 'vertical', shapes: [[[1], [2]]] }] },
    { id: 'lotus-sym-3', label: 'Made the flame symmetric', constraints: [{ kind: 'mirror', axis: 'vertical', shapes: [[[3]]] }] },
    { id: 'lotus-sym-4', label: 'Made the keel symmetric', constraints: [{ kind: 'mirror', axis: 'vertical', shapes: [[[6]]] }] },
  ],
  'concept-b-knot': [
    { id: 'knot-1', label: 'Gave the loops’ outer arcs one radius', constraints: [{ kind: 'radius', pieces: [at(0, 2, 153, 142.5), at(0, 1, 935, 142.5), at(0, 4, 128, 862.5), at(0, 3, 934, 889.5)] }] },
    { id: 'knot-2', label: 'Gave the star’s arcs one radius', constraints: [{ kind: 'radius', pieces: [at(0, 8, 580, 482.5), at(0, 8, 580, 549.5), at(0, 8, 510, 549.5), at(0, 8, 509, 481.5)] }] },
    { id: 'knot-3', label: 'Made an edge of arm-bottom run at 45°', constraints: [{ kind: 'direction', angle: 45, pieces: [at(0, 6, 357.5, 693)] }] },
    { id: 'knot-4', label: 'Made 2 loops’ edges parallel', constraints: [{ kind: 'parallel', pieces: [at(0, 2, 106.5, 442), at(0, 3, 976.5, 583)] }] },
    { id: 'knot-5', label: 'Made 2 loops’ edges meet at a right angle', constraints: [{ kind: 'perpendicular', pieces: [at(0, 1, 838, 588.5), at(0, 3, 976.5, 583)] }] },
    {
      id: 'knot-sym-1',
      label: 'Made the knot the same under a half turn',
      // Hook-right's image is loop-bottom-left and arm-left together.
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
  'concept-c-kansei': [
    { id: 'kansei-1', label: 'Made mark-stem’s sides vertical', constraints: [{ kind: 'direction', angle: 90, pieces: [at(0, 1, 471, 115.5), at(0, 1, 271, 343.5)] }] },
    { id: 'kansei-2', label: 'Made mark-stem’s top-left corner an arc', constraints: [{ kind: 'circle', pieces: [at(0, 1, 337.5, 60)] }] },
    { id: 'kansei-3', label: 'Made the mark’s feet horizontal', constraints: [{ kind: 'direction', angle: 0, pieces: [at(0, 1, 316.5, 537), at(0, 3, 741.5, 537)] }] },
  ],
  'concept-d-kansei-eye': EYE,
  // The same logo on a transparent background: its pieces lie within a pixel of the eye's.
  'concept-d-kansei-eye-transparent': EYE,
  'concept-e-kansei-orbit': [
    { id: 'orbit-1', label: 'Made the circle’s outer edges arcs of one circle', constraints: [{ kind: 'circle', pieces: [at(0, 2, 373.5, 80), at(0, 2, 694.5, 718)] }] },
    { id: 'orbit-2', label: 'Made the circle’s inner edges arcs of one circle', constraints: [{ kind: 'circle', pieces: [at(0, 2, 395, 91.5), at(0, 2, 674.5, 704)] }] },
    { id: 'orbit-3', label: 'Gave a ring’s edges one centre', constraints: [{ kind: 'centre', pieces: [at(0, 3, 779, 191.5), at(0, 3, 822.5, 216)] }] },
    {
      id: 'orbit-4',
      label: 'Made the orbit’s outer edge arcs of one ellipse',
      constraints: [{ kind: 'ellipse', pieces: [at(0, 3, 194.5, 456), at(0, 3, 339, 582.5), at(0, 3, 897.5, 342), at(0, 3, 630.5, 492), at(0, 3, 479.5, 546)] }],
    },
  ],
};

interface Placed {
  from: Point;
  seg: Segment;
}

/** Every segment of a shape's outline, with where it starts. */
function segmentsOf(doc: LogoDocument, label: number): Placed[] {
  const shape = doc.shapes.find((s) => s.labelId === label);
  if (!shape) return [];
  const g = typedToPath(shape.geometry);
  if (g.kind !== 'path') return [];
  return g.contours.flatMap((c) => {
    let from = c.start;
    return c.segments.map((seg) => {
      const out = { from, seg };
      from = seg.to;
      return out;
    });
  });
}

/** How far a point lies from a segment, followed in 64 steps. */
function distance(p: Point, s: Placed): number {
  const pts: Point[] = [s.from];
  const arc = s.seg.kind === 'arc' ? arcToCenter(s.from, s.seg) : null;
  for (let k = 1; k <= 64; k++) {
    const t = k / 64;
    if (s.seg.kind === 'line') pts.push({ x: s.from.x + (s.seg.to.x - s.from.x) * t, y: s.from.y + (s.seg.to.y - s.from.y) * t });
    else if (s.seg.kind === 'cubic') {
      const u = 1 - t;
      const { c1, c2, to } = s.seg;
      pts.push({ x: u * u * u * s.from.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * to.x, y: u * u * u * s.from.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * to.y });
    } else if (arc) {
      const a = arc.startAngle + arc.sweepAngle * t;
      const phi = (arc.rotation * Math.PI) / 180;
      const x = arc.rx * Math.cos(a);
      const y = arc.ry * Math.sin(a);
      pts.push({ x: arc.cx + x * Math.cos(phi) - y * Math.sin(phi), y: arc.cy + x * Math.sin(phi) + y * Math.cos(phi) });
    }
  }
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2)) : 0;
    best = Math.min(best, Math.hypot(a.x + (b.x - a.x) * t - p.x, a.y + (b.y - a.y) * t - p.y));
  }
  return best;
}

/** The segment of the kind given nearest a piece's point, on the shapes either side of it. */
function nearest(doc: LogoDocument, ref: PieceRef, kind: 'line' | 'arc'): Placed {
  const segs = ref.labels.filter((l) => l !== 0).flatMap((l) => segmentsOf(doc, l)).filter((s) => s.seg.kind === kind);
  const best = segs.map((s) => ({ s, d: distance(ref.at, s) })).sort((a, b) => a.d - b.d)[0];
  if (!best) throw new Error(`No ${kind} near (${ref.at.x}, ${ref.at.y})`);
  return best.s;
}

const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const along = (s: Placed): Point => ({ x: s.seg.to.x - s.from.x, y: s.seg.to.y - s.from.y });
const unit = (v: Point): Point => {
  const l = Math.hypot(v.x, v.y);
  return { x: v.x / l, y: v.y / l };
};
const centreOf = (s: Placed) => arcToCenter(s.from, s.seg as Extract<Segment, { kind: 'arc' }>)!;

/**
 * How far a solved document's cut outlines are from holding a constraint
 * exactly, in logo px: the most any of the segments drawing its pieces lies
 * off the line, direction, circle or ellipse it holds them to.
 */
export function constraintMiss(cut: LogoDocument, c: Exclude<Constraint, SymmetryConstraint>): number {
  if (c.kind === 'direction' || c.kind === 'parallel' || c.kind === 'perpendicular' || c.kind === 'line') {
    const lines = c.pieces.map((p) => nearest(cut, p, 'line'));
    if (c.kind === 'direction') {
      const a = (c.angle * Math.PI) / 180;
      const t = { x: Math.cos(a), y: Math.sin(a) };
      return Math.max(...lines.map((s) => Math.abs(cross(along(s), t))));
    }
    const u = unit(along(lines[0]!));
    if (c.kind === 'parallel') return Math.max(...lines.map((s) => Math.abs(cross(along(s), u))));
    if (c.kind === 'perpendicular') {
      const v = along(lines[1]!);
      return Math.abs(v.x * u.x + v.y * u.y);
    }
    // One line: every end on the line through the first.
    const o = lines[0]!.from;
    return Math.max(...lines.flatMap((s) => [s.from, s.seg.to]).map((p) => Math.abs(cross({ x: p.x - o.x, y: p.y - o.y }, u))));
  }
  const arcs = c.pieces.map((p) => centreOf(nearest(cut, p, 'arc')));
  const first = arcs[0]!;
  const centre = Math.max(...arcs.map((a) => Math.hypot(a.cx - first.cx, a.cy - first.cy)));
  const radius = Math.max(...arcs.map((a) => Math.max(Math.abs(a.rx - first.rx), Math.abs(a.ry - first.ry))));
  if (c.kind === 'centre') return centre;
  if (c.kind === 'radius') return Math.max(...arcs.map((a) => Math.abs(a.rx - a.ry)), radius);
  if (c.kind === 'circle') return Math.max(centre, radius, ...arcs.map((a) => Math.abs(a.rx - a.ry)));
  // An ellipse: one centre, axes and turn (as px at the end of its longer axis).
  const turn = Math.max(...arcs.map((a) => Math.abs(((((a.rotation - first.rotation) % 180) + 270) % 180) - 90) * (Math.PI / 180) * Math.max(a.rx, a.ry)));
  return Math.max(centre, radius, turn);
}

/**
 * The unsolved fit's label map, its frame widened to hold a solved logo's:
 * where the solved map has a shape beyond the unsolved map's box, a pixel at
 * each corner of the box holding both, of a label beside it or any, so the
 * frame grows and the shared boundaries stay the unsolved fit's.
 */
export function framedTogether(unsolved: LabelLayer, solved: LabelLayer): LabelLayer {
  const { width: w, height: h } = unsolved;
  const box = (l: LabelLayer) => {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (l.data[y * w + x]) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    return { x0, y0, x1, y1 };
  };
  const a = box(unsolved);
  const b = box(solved);
  const both = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
  if (both.x0 === a.x0 && both.y0 === a.y0 && both.x1 === a.x1 && both.y1 === a.y1) return unsolved;
  const data = Uint16Array.from(unsolved.data);
  const any = data.find((v) => v !== 0)!;
  for (const [x, y] of [[both.x0, both.y0], [both.x1, both.y1]] as const) {
    if (data[y * w + x]) continue;
    // A label beside it, so the pixel adds no boundary between two shapes.
    const beside = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].map(([i, j]) => (i! >= 0 && j! >= 0 && i! < w && j! < h ? data[j! * w + i!]! : 0)).find((v) => v !== 0);
    data[y * w + x] = beside ?? any;
  }
  return { ...unsolved, data };
}

/** Pairs of shapes (`a:b`, labels, the lower first) with pixels beside each other on a label map. */
export function touchingShapes(labels: LabelLayer): Set<string> {
  const { width: w, height: h, data } = labels;
  const pairs = new Set<string>();
  const pair = (a: number, b: number) => a && b && a !== b && pairs.add(a < b ? `${a}:${b}` : `${b}:${a}`);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (x + 1 < w) pair(data[k]!, data[k + 1]!);
      if (y + 1 < h) pair(data[k]!, data[k + w]!);
    }
  }
  return pairs;
}
