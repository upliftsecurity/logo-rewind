// Accepting suggestions on the test logos (#7, pull requests 1 and 2):
// hand-written suggestions for each logo, one of every kind of constraint
// solving holds among them, symmetries included, and how closely a solved
// document holds each, measured on its own outlines (symmetries' in
// symmetry.ts). The Node tests and the browser tests share them.
import { SEAMS, arcToCenter, placement, seamView, sharedBoundarySites, typedToPath, viewSvg, type AcceptedSuggestion, type BoundarySeam, type CentredConstraint, type Constraint, type MissingGapConstraint, type OnConstraint, type PaintConstraint, type LabelLayer, type LogoDocument, type PieceRef, type Point, type Rasterizer, type Segment, type SymmetryConstraint } from '@logo-rewind/engine';
import { movedRef } from './placement.ts';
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

/**
 * Device px: at a tab size where the shared boundary left to judge is
 * shorter than this in all (sharedBoundaryLength), its seam shares are one
 * pixel's anti-aliasing against the supersampled ideal, not a seam. That size
 * is judged by the per-pixel guard alone (solvedPixelsChange), not by
 * solvedSeamPasses (#7, decided 2026-12-04).
 */
export const SEAM_JUDGED_LENGTH = 2;

/** How long a frame's shared boundaries are in all, in device px at `size`: each pixel edge between two shapes as seamView scales the frame. */
export function sharedBoundaryLength(frame: LabelLayer, size: number): number {
  const view = seamView(frame, size);
  const sx = (view.scale * frame.bounds.width) / frame.width;
  const sy = (view.scale * frame.bounds.height) / frame.height;
  // An edge between two pixels side by side runs down; one between two pixels one above the other runs across.
  return sharedBoundarySites(frame).reduce((n, p) => n + (Number.isInteger(p.x) ? sy : sx), 0);
}

/** How a tab size with `length` device px of shared boundary left to judge is judged: by solvedSeamPasses, or by the per-pixel guard alone (SEAM_JUDGED_LENGTH). */
export function seamJudgedBy(length: number): 'routes' | 'guard' {
  return length < SEAM_JUDGED_LENGTH ? 'guard' : 'routes';
}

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
 * `unsolved`, at worst: both drawn at `size` with no background, each shape
 * in its own paint, and the pixel averaged over `placements` placements
 * across a pixel, as seamsAlongBoundaries places them. The shares a seam
 * measure averages along every boundary can hide one place that changed
 * much; this finds it.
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
 * The orbit's outer edge round its left end: as far as moving the lower-left
 * ring's centre onto the orbit needs. Right round, it runs into the
 * upper-right ring, whose centre lies off the orbit (the manifest's 16 px),
 * and held to the ellipse there it would meet the ring past where the band's
 * inner edge does, unless that ring's centre moves onto the orbit too.
 */
const ORBIT_OUTER_LEFT = [at(0, 3, 194.5, 456), at(0, 3, 339, 582.5), at(0, 3, 630.5, 492), at(0, 3, 479.5, 546)];

/** The orbit's whole outer edge. */
const ORBIT_OUTER = [...ORBIT_OUTER_LEFT, at(0, 3, 897.5, 342)];

/** The orbit's band: its outer edge and its inner edge, round its left end. */
const ORBIT_BAND = [at(0, 3, 194.5, 456), at(0, 3, 218.5, 458)];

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
    id: 'eye-4',
    label: 'Gave the lines of the mark one width',
    // The K's outline along its stem's side and top and its arm's top, the eye's lids, and the iris.
    constraints: [
      {
        kind: 'width',
        pieces: [
          ...[at(0, 1, 280, 325.5), at(0, 1, 299, 195.5), at(0, 1, 344.5, 33), at(0, 1, 344.5, 52), at(0, 1, 777.5, 33), at(0, 1, 757.5, 52)],
          ...[at(0, 2, 576.5, 230), at(0, 2, 521.5, 247), at(0, 2, 562.5, 445), at(0, 2, 540.5, 428), at(0, 8, 541.5, 405), at(0, 8, 544.5, 386)],
        ],
      },
    ],
  },
  { id: 'eye-5', label: 'Centred the iris on the wordmark', constraints: [{ kind: 'centred', axis: 'vertical', shapes: [1, 2, 8], onto: [3, 4, 5, 6, 7, 9], pieces: [at(0, 8, 541.5, 405)] }] },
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
    { id: 'lotus-2', label: 'Made the wings’ rounded corners arcs of one radius', constraints: [{ kind: 'corner', pieces: [at(0, 1, 214.5, 521), at(0, 1, 33, 823.5), at(0, 2, 867.5, 522), at(0, 2, 1038.5, 830)] }] },
    { id: 'lotus-3', label: 'Made the petals’ inner edges vertical', constraints: [{ kind: 'direction', angle: 90, pieces: [at(0, 4, 589, 136.5), at(0, 5, 485, 156.5)] }] },
    { id: 'lotus-sym-1', label: 'Made the petals mirror images', constraints: [{ kind: 'mirror', axis: 'vertical', shapes: [[[5], [4]]] }] },
    { id: 'lotus-sym-2', label: 'Made the wings mirror images', constraints: [{ kind: 'mirror', axis: 'vertical', shapes: [[[1], [2]]] }] },
    { id: 'lotus-sym-3', label: 'Made the flame symmetric', constraints: [{ kind: 'mirror', axis: 'vertical', shapes: [[[3]]] }] },
    { id: 'lotus-sym-4', label: 'Made the keel symmetric', constraints: [{ kind: 'mirror', axis: 'vertical', shapes: [[[6]]] }] },
    {
      id: 'lotus-paint',
      label: 'Painted the petals and the wings as mirror images, and the flame, the keel and the glow symmetric',
      constraints: [
        { kind: 'paint', axes: ['vertical'], shapes: [4, 5] },
        { kind: 'paint', axes: ['vertical'], shapes: [1, 2] },
        { kind: 'paint', axes: ['vertical'], shapes: [3] },
        { kind: 'paint', axes: ['vertical'], shapes: [6] },
        { kind: 'paint', axes: ['vertical'], shapes: [1, 2, 3, 6], glow: true },
      ],
    },
  ],
  'concept-b-knot': [
    { id: 'knot-1', label: 'Gave the loops’ outer arcs one radius', constraints: [{ kind: 'radius', pieces: [at(0, 2, 153, 142.5), at(0, 1, 935, 142.5), at(0, 4, 128, 862.5), at(0, 3, 934, 889.5)] }] },
    { id: 'knot-2', label: 'Gave the star’s arcs one radius', constraints: [{ kind: 'radius', pieces: [at(0, 8, 580, 482.5), at(0, 8, 580, 549.5), at(0, 8, 510, 549.5), at(0, 8, 509, 481.5)] }] },
    { id: 'knot-3', label: 'Made an edge of arm-bottom run at 45°', constraints: [{ kind: 'direction', angle: 45, pieces: [at(0, 6, 357.5, 693)] }] },
    { id: 'knot-4', label: 'Made 2 loops’ edges parallel', constraints: [{ kind: 'parallel', pieces: [at(0, 2, 106.5, 442), at(0, 3, 976.5, 583)] }] },
    { id: 'knot-5', label: 'Made 2 loops’ edges meet at a right angle', constraints: [{ kind: 'perpendicular', pieces: [at(0, 1, 838, 588.5), at(0, 3, 976.5, 583)] }] },
    {
      id: 'knot-6',
      label: 'Gave every band one width',
      // The arms' sides, and each loop's inner edge against its outer edges: the side it runs on from, its arc, and the side
      // it runs on into. It conflicts with the half turn and with knot-7 (HAND_CONFLICTS).
      constraints: [
        {
          kind: 'width',
          pieces: [
            ...[at(0, 5, 702.5, 310), at(0, 5, 632, 379.5), at(0, 6, 455, 649.5), at(0, 6, 357.5, 693), at(0, 7, 341.5, 353), at(0, 7, 416, 419.5)],
            ...[at(0, 2, 467.5, 100), at(0, 2, 242.5, 176), at(0, 2, 153, 142.5), at(0, 2, 242.5, 176), at(0, 2, 106.5, 442), at(0, 2, 242.5, 176)],
            ...[at(0, 1, 621.5, 100), at(0, 1, 848, 176), at(0, 1, 935, 142.5), at(0, 1, 848, 176), at(0, 1, 982.5, 443.5), at(0, 1, 848, 176)],
            ...[at(0, 3, 620.5, 932), at(0, 3, 906, 799.5), at(0, 3, 934, 889.5), at(0, 3, 906, 799.5), at(0, 3, 976.5, 583), at(0, 3, 906, 799.5)],
            ...[at(0, 4, 410.5, 963.5), at(0, 4, 206, 828), at(0, 4, 128, 862.5), at(0, 4, 206, 828), at(0, 4, 132, 563), at(0, 4, 206, 828)],
          ],
        },
      ],
    },
    // The arms alone hold one width with the half turn.
    { id: 'knot-7', label: 'Gave the arms one width', constraints: [{ kind: 'width', pieces: [at(0, 5, 702.5, 310), at(0, 5, 632, 379.5), at(0, 6, 455, 649.5), at(0, 6, 357.5, 693), at(0, 7, 341.5, 353), at(0, 7, 416, 419.5)] }] },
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
    { id: 'kansei-2', label: 'Made mark-stem’s top-left corner an arc', constraints: [{ kind: 'corner', pieces: [at(0, 1, 337.5, 60)] }] },
    { id: 'kansei-3', label: 'Made the mark’s feet horizontal', constraints: [{ kind: 'direction', angle: 0, pieces: [at(0, 1, 316.5, 537), at(0, 3, 741.5, 537)] }] },
    // The gaps between the stem and the arms face each other only at their tips: the arms' gap alone.
    { id: 'kansei-4', label: 'Gave the gap between the mark’s arms one width', constraints: [{ kind: 'width', pieces: [at(0, 2, 691, 248.5), at(0, 3, 615.5, 302)] }] },
    { id: 'kansei-5', label: 'Centred the mark over the wordmark', constraints: [{ kind: 'centred', axis: 'vertical', shapes: [1, 2, 3], onto: [4, 5, 6, 7, 8, 10, 11] }] },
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
      label: 'Made the orbit’s outer edge one ellipse, the upper-right ring centred on the orbit',
      // Right round, the ellipse holds only with the upper-right ring's centre on the orbit (see ORBIT_OUTER_LEFT): on the
      // middle of its band, its inner edge held one width from the outer.
      constraints: [
        { kind: 'ellipse', pieces: ORBIT_OUTER },
        { kind: 'width', pieces: ORBIT_BAND },
        { kind: 'on', pieces: [at(0, 3, 779, 191.5), at(0, 3, 822.5, 216)], onto: ORBIT_BAND },
      ],
    },
    {
      id: 'orbit-5',
      label: 'Gave the orbit’s right end and the rings one width',
      constraints: [{ kind: 'width', pieces: [at(0, 3, 897.5, 342), at(0, 3, 895, 318.5), at(0, 3, 263.5, 615), at(0, 3, 265.5, 596), at(0, 3, 779, 191.5), at(0, 3, 822.5, 216)] }],
    },
    {
      id: 'orbit-6',
      label: 'Moved the lower-left ring’s centre onto the orbit',
      // Onto the middle of the orbit's band: its outer edge one ellipse, its inner edge held one width from it.
      constraints: [
        { kind: 'ellipse', pieces: ORBIT_OUTER_LEFT },
        { kind: 'width', pieces: ORBIT_BAND },
        { kind: 'on', pieces: [at(0, 3, 263.5, 615), at(0, 3, 260.5, 538), at(0, 3, 265.5, 596)], onto: ORBIT_BAND },
      ],
    },
    { id: 'orbit-7', label: 'Cut a gap under the orbit where it crosses the K’s stem', constraints: [{ kind: 'missing-gap', front: 3, behind: 1, pieces: [at(0, 1, 397.5, 538), at(0, 3, 397.5, 553)] }] },
    {
      id: 'orbit-8',
      label: 'Centred the circle over the wordmark',
      constraints: [
        { kind: 'circle', pieces: [at(0, 2, 373.5, 80), at(0, 2, 694.5, 718)] },
        { kind: 'centred', axis: 'vertical', shapes: [1, 2, 3], onto: [4, 5, 6, 7, 8, 9], pieces: [at(0, 2, 373.5, 80)] },
      ],
    },
  ],
};

/**
 * Pairs of hand-written suggestions that can't both hold, by logo: with the
 * first accepted, accepting the second stops, saying why (#7's Conflicts).
 * The knot's width on every band holds on its own, but not with the half
 * turn, which keeps hook-right's and loop-bottom-left's ends as fitted where
 * their inner edges end, nor with the arms' own width.
 */
export const HAND_CONFLICTS: Record<string, [string, string][]> = {
  'concept-b-knot': [
    ['knot-6', 'knot-sym-1'],
    ['knot-6', 'knot-7'],
  ],
};

/** A logo's hand-written suggestions that hold together: all of them but the first of each conflicting pair (HAND_CONFLICTS). */
export function handTogether(id: string): AcceptedSuggestion[] {
  const out = new Set((HAND_CONFLICTS[id] ?? []).map(([a]) => a));
  return HAND_SUGGESTIONS[id]!.filter((a) => !out.has(a.id));
}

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
function nearest(doc: LogoDocument, given: PieceRef, kind: 'line' | 'arc'): Placed {
  const ref = movedRef(doc, given);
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
export function constraintMiss(cut: LogoDocument, c: Exclude<Constraint, SymmetryConstraint | CentredConstraint | MissingGapConstraint | OnConstraint | PaintConstraint>): number {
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
 * Degrees: fitted again, the outline near a line's moved end may turn more
 * sharply than it did on the fit by up to this much, as fitting the curve
 * beyond within the 2 px a straight run's end lets it keep to leaves it free
 * to (#66; the engine's band test allows the same).
 */
export const REFIT_TURN = 1;

/** A closed contour as points along it, and where each segment starts among them. */
function flatten(start: Point, segs: readonly Segment[]): { pts: Point[]; starts: number[] } {
  const pts: Point[] = [start];
  const starts: number[] = [];
  let from = start;
  for (const seg of segs) {
    starts.push(pts.length - 1);
    const arc = seg.kind === 'arc' ? arcToCenter(from, seg) : null;
    for (let k = 1; k <= 400; k++) {
      const t = k / 400;
      const u = 1 - t;
      if (seg.kind === 'cubic') pts.push({ x: u * u * u * from.x + 3 * u * u * t * seg.c1.x + 3 * u * t * t * seg.c2.x + t * t * t * seg.to.x, y: u * u * u * from.y + 3 * u * u * t * seg.c1.y + 3 * u * t * t * seg.c2.y + t * t * t * seg.to.y });
      else if (arc) {
        const a = arc.startAngle + arc.sweepAngle * t;
        const r = (arc.rotation * Math.PI) / 180;
        const [x, y] = [arc.rx * Math.cos(a), arc.ry * Math.sin(a)];
        pts.push({ x: arc.cx + x * Math.cos(r) - y * Math.sin(r), y: arc.cy + x * Math.sin(r) + y * Math.cos(r) });
      } else pts.push({ x: from.x + (seg.to.x - from.x) * t, y: from.y + (seg.to.y - from.y) * t });
    }
    from = seg.to;
  }
  return { pts, starts };
}

/** The point `s` px along a closed contour's points from point i, back where s is negative. */
function alongContour(pts: Point[], i: number, s: number): Point {
  const n = pts.length - 1;
  const way = s < 0 ? -1 : 1;
  let left = Math.abs(s);
  for (let j = i; ; ) {
    const k = (j + way + n) % n;
    const d = Math.hypot(pts[k]!.x - pts[j]!.x, pts[k]!.y - pts[j]!.y);
    if (d >= left) return { x: pts[j]!.x + ((pts[k]!.x - pts[j]!.x) * left) / d, y: pts[j]!.y + ((pts[k]!.y - pts[j]!.y) * left) / d };
    left -= d;
    j = k;
  }
}

/**
 * Where a shape's outline runs from a line into a cubic, or from a cubic
 * into a line, nearest a point: the line's end, and the sharpest turn the
 * outline makes there, in degrees, between successive 2 px stretches within
 * 12 px of it either way (#66).
 */
export function turnIntoCurve(doc: LogoDocument, label: number, near: Point): { at: Point; turn: number } {
  const shape = doc.shapes.find((s) => s.labelId === label);
  const g = shape ? typedToPath(shape.geometry) : null;
  let best: { at: Point; turn: number } | null = null;
  for (const c of g?.kind === 'path' ? g.contours : []) {
    const segs: Segment[] = [...c.segments];
    const last = segs[segs.length - 1]!.to;
    if (last.x !== c.start.x || last.y !== c.start.y) segs.push({ kind: 'line', to: c.start });
    const { pts, starts } = flatten(c.start, segs);
    segs.forEach((seg, i) => {
      if (seg.kind !== 'line') return;
      const ends: [number, Segment][] = [
        [starts[(i + 1) % segs.length]!, segs[(i + 1) % segs.length]!],
        [starts[i]!, segs[(i - 1 + segs.length) % segs.length]!],
      ];
      for (const [k, other] of ends) {
        const at = pts[k]!;
        if (other.kind !== 'cubic' || (best && Math.hypot(at.x - near.x, at.y - near.y) >= Math.hypot(best.at.x - near.x, best.at.y - near.y))) continue;
        const ps: Point[] = [];
        for (let s = -12; s <= 12; s += 2) ps.push(alongContour(pts, k, s));
        let turn = 0;
        for (let j = 0; j + 2 < ps.length; j++) {
          const a = Math.atan2(ps[j + 1]!.y - ps[j]!.y, ps[j + 1]!.x - ps[j]!.x);
          const b = Math.atan2(ps[j + 2]!.y - ps[j + 1]!.y, ps[j + 2]!.x - ps[j + 1]!.x);
          turn = Math.max(turn, Math.abs(((((b - a) * 180) / Math.PI + 540) % 360) - 180));
        }
        best = { at, turn };
      }
    });
  }
  if (!best) throw new Error(`No line runs into a curve near (${near.x}, ${near.y})`);
  return best;
}

/**
 * The sharpest turn a shape's outline makes from its point nearest `from`
 * to its point nearest `to`, the shorter way round: in degrees, between
 * successive 2 px stretches (#70).
 */
export function sharpestTurn(doc: LogoDocument, label: number, from: Point, to: Point): number {
  const shape = doc.shapes.find((s) => s.labelId === label);
  const g = shape ? typedToPath(shape.geometry) : null;
  const nearest = (pts: Point[], q: Point) => pts.reduce((b, p, i) => (Math.hypot(p.x - q.x, p.y - q.y) < Math.hypot(pts[b]!.x - q.x, pts[b]!.y - q.y) ? i : b), 0);
  let best: { pts: Point[]; i: number; d: number } | null = null;
  for (const c of g?.kind === 'path' ? g.contours : []) {
    const segs: Segment[] = [...c.segments];
    const last = segs[segs.length - 1]!.to;
    if (last.x !== c.start.x || last.y !== c.start.y) segs.push({ kind: 'line', to: c.start });
    const { pts } = flatten(c.start, segs);
    const i = nearest(pts, from);
    const d = Math.hypot(pts[i]!.x - from.x, pts[i]!.y - from.y);
    if (!best || d < best.d) best = { pts, i, d };
  }
  if (!best) throw new Error(`Shape ${label} has no outline near (${from.x}, ${from.y})`);
  const { pts, i } = best;
  const n = pts.length - 1;
  const j = nearest(pts, to) % n;
  // How far round from i to j going forward, and the whole way round.
  let ahead = 0;
  let round = 0;
  let there = false;
  for (let k = 0; k < n; k++) {
    there ||= (i + k) % n === j;
    const step = Math.hypot(pts[(i + k + 1) % n]!.x - pts[(i + k) % n]!.x, pts[(i + k + 1) % n]!.y - pts[(i + k) % n]!.y);
    if (!there) ahead += step;
    round += step;
  }
  const [way, length] = ahead <= round - ahead ? [1, ahead] : [-1, round - ahead];
  const ps: Point[] = [];
  for (let s = 0; s <= length; s += 2) ps.push(alongContour(pts, i, way * s));
  let turn = 0;
  for (let k = 0; k + 2 < ps.length; k++) {
    const a = Math.atan2(ps[k + 1]!.y - ps[k]!.y, ps[k + 1]!.x - ps[k]!.x);
    const b = Math.atan2(ps[k + 2]!.y - ps[k + 1]!.y, ps[k + 2]!.x - ps[k + 1]!.x);
    turn = Math.max(turn, Math.abs(((((b - a) * 180) / Math.PI + 540) % 360) - 180));
  }
  return turn;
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

/**
 * Label px: where the solved map has two shapes side by side within this of
 * a boundary between them on the frame, they still share it, moved: centring
 * moves shapes by whole pixels (the orbit's K and orbit 2 px, with all its
 * suggestions), and most other suggestions move outlines by less. Where one
 * moves a contact further, the frame's boundary there isn't judged: the
 * orbit's inner edge, held one width from its outer ellipse up to the K,
 * meets it about 5 px higher, and the lowest pixel they shared is the K's.
 */
export const PARTED_NEAR = 4;

/**
 * A frame without the shared boundaries a missing gap parts: between the two
 * shapes it names (`parted`, by label), where the solved map has them side by
 * side nowhere within PARTED_NEAR (the gap cut on purpose, or what of the
 * front shape was cut off beyond it, now the shape behind's), the shape
 * behind's pixel is background in the frame too, so that isn't judged a seam.
 */
export function withoutParted(frame: LabelLayer, solved: LabelLayer, parted: readonly { front: number; behind: number }[]): LabelLayer {
  if (!parted.length) return frame;
  const { width: w, height: h } = frame;
  const data = Uint16Array.from(frame.data);
  let changed = false;
  const R = PARTED_NEAR;
  // Each pixel's right and lower neighbours.
  const beside = (k: number, x: number, y: number) => [x + 1 < w ? k + 1 : -1, y + 1 < h ? k + w : -1].filter((n) => n >= 0);
  const pairs = (map: Uint16Array, k: number, n: number, a: number, b: number) => (map[k] === a && map[n] === b) || (map[k] === b && map[n] === a);
  for (const { front, behind } of parted) {
    // Where the solved map has the two side by side, as a summed-area table of the pixels either side.
    const sum = new Int32Array((w + 1) * (h + 1));
    const mark = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = y * w + x;
        for (const n of beside(k, x, y)) if (pairs(solved.data, k, n, front, behind)) mark[k] = mark[n] = 1;
      }
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sum[(y + 1) * (w + 1) + x + 1] = mark[y * w + x]! + sum[y * (w + 1) + x + 1]! + sum[(y + 1) * (w + 1) + x]! - sum[y * (w + 1) + x]!;
    const near = (x: number, y: number) => {
      const [x0, y0, x1, y1] = [Math.max(0, x - R), Math.max(0, y - R), Math.min(w, x + R + 1), Math.min(h, y + R + 1)];
      return sum[y1 * (w + 1) + x1]! - sum[y0 * (w + 1) + x1]! - sum[y1 * (w + 1) + x0]! + sum[y0 * (w + 1) + x0]! > 0;
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = y * w + x;
        for (const n of beside(k, x, y)) {
          if (!pairs(frame.data, k, n, front, behind) || near(x, y)) continue;
          data[frame.data[k] === behind ? k : n] = 0;
          changed = true;
        }
      }
    }
  }
  return changed ? { ...frame, data } : frame;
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
