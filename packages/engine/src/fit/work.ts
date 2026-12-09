// What fitting works on: each boundary's samples, the features on it, and
// the knots and pieces it is drawn by.
import type { Point, Segment } from '../model/types.ts';
import type { Circle, Ellipse, Line } from './curves.ts';

/** One of #1's straight runs or circles, as the measuring tools find them, fitted once across the boundaries it covers. */
export interface Feature {
  kind: 'line' | 'circle';
  line: Line | null;
  circle: Circle | null;
  /** A circle's round part that runs on into another part (roundParts), not a whole outline. */
  part?: boolean;
}

/** A point where pieces meet along a chain, at sample `k` (or −0.5 / n − 0.5 at the chain's ends). */
export interface Knot {
  k: number;
  junction: number;
  corner: boolean;
  /** The outline's direction there, in the chain's order; null where it may turn. */
  tangent: Point | null;
  /** The direction is a line's or circle's own, not one read off the pixels. */
  exact?: boolean;
  pos: Point;
  /** A sharp corner placed where its sides meet (positionKnots): how many samples before it and after it round it off, left out of the curves. */
  tip?: [number, number];
}

/** What draws the stretch between two knots, or a whole closed boundary with no knots. */
export interface Piece {
  kind: 'feature' | 'line' | 'arc' | 'curve' | 'ellipse';
  feature: number;
  line: Line | null;
  circle: Circle | null;
  ellipse?: Ellipse;
  /** Set by solving (solve.ts): the constrained line, circle or ellipse the piece lies on, which its knots move onto; −1 for a rounded corner's arc and the tail split off beside it (corners.ts). */
  fixed?: number;
  /** The straight run a line draws, so the lines of one run join into one; a feature's own by default. */
  run?: number;
}

/** One boundary as fitting works on it: its samples (pixel-edge midpoints), and the knots and pieces it is drawn by. */
export interface ChainWork {
  samples: Point[];
  /** Fit tolerance at each sample. */
  tol: Float64Array;
  fade: Uint8Array;
  /** The feature each sample lies on, or −1. */
  owner: Int32Array;
  /** Samples solving holds the outline to closely (a width's, widths.ts): drawn within their own tolerance up to the knots, none left out. */
  held?: Uint8Array;
  knots: Knot[];
  pieces: Piece[];
}

/** A segment and the line feature it draws, if any, so collinear lines can join across junctions. */
export interface Drawn {
  seg: Segment;
  line: number;
}

export interface Ref {
  chain: number;
  k: number;
}

/**
 * Whether piece `i` of a boundary draws nothing: a line whose knots are one
 * point, as a stub inside a point where lines meet (meetingPoints) or a
 * boundary where a side touches a circle (touchPoints) is.
 */
export function drawsNothing(cw: ChainWork, i: number): boolean {
  const piece = cw.pieces[i];
  if (!cw.knots.length || !piece || piece.kind !== 'line' || piece.feature >= 0) return false;
  const p = cw.knots[i]!.pos;
  const q = cw.knots[(i + 1) % cw.knots.length]!.pos;
  return Math.hypot(p.x - q.x, p.y - q.y) < 1e-9;
}

/** The sample indices strictly between two knots, wrapping on a closed chain. */
export function between(cw: ChainWork, p: Knot, q: Knot): number[] {
  const n = cw.samples.length;
  const out: number[] = [];
  const start = Math.floor(p.k) + 1;
  let end = Math.ceil(q.k) - 1;
  if (q.k <= p.k) end += n;
  for (let i = start; i <= end; i++) out.push(i % n);
  return out;
}
