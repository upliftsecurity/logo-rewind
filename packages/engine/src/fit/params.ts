// Fitting's tolerances and limits (upliftsecurity/logo-rewind#6). Sizes are
// in label pixels: the fixtures' maps are made at the measuring frame's
// scale, 1024 px across the logo's longer side.
import type { Point } from '../model/types.ts';
import { dot, unit } from './curves.ts';

export const FIT = {
  /** Label px: a hard edge is drawn within this of its pixel edges' midpoints. */
  TOLERANCE: 1,
  /** Label px: a fade, within this. */
  FADE_TOLERANCE: 2,
  /** Pieces of a shape, and holes in one, of at most this many pixels are left out, as tracing leaves them out. */
  SPECK: 16,
  /** Label px: a straight run's line, fitted without its ends, stays this close to the run's own line or is that line. */
  RUN_DRIFT: 1.5,
  /** Label px at each end of a straight run left out of its line's fit: the pixels its corners round. */
  RUN_CORE: 5,
  /** Samples: a curve carrying on smoothly from a straight run keeps to the run's tolerance for this many samples. */
  RUN_EASE: 10,
  /** Samples each side over which an outline's turn is measured, to find corners. */
  CORNER_REACH: 4,
  /** Degrees: an outline turning this much within CORNER_REACH samples each side has a corner... */
  CORNER_ANGLE: 35,
  /** ...if it turns at least this share of what it turns over twice the reach: a curve turns half... */
  CORNER_SHARPNESS: 0.7,
  /** ...or this many degrees over twice the reach. */
  CORNER_TURN: 90,
  /** Samples: a feature ending this close to a corner, or to a junction on its line or circle, is carried to it. */
  CORNER_SNAP: 6,
  /** Degrees: where three regions meet, a shape whose outline turns less than this passes through smoothly. */
  SMOOTH_ANGLE: 12,
  /** Samples each side used to find an outline's direction. */
  TANGENT_REACH: 6,
  /** Samples: fewer of a line or circle than this on a boundary are left to the curves either side. */
  MIN_SPAN: 6,
  /** Samples: two lines this close meet at a crease, where a sharp corner fits the outline between them within tolerance. */
  CREASE_GAP: 12,
  /** Label px: a corner moves at most this far to where the lines either side of it meet. */
  CORNER_MOVE: 3,
  /** A stretch between corners is one arc when a circle fits it, of radius at most this many label px... */
  MAX_ARC_RADIUS: 4000,
  /** ...turning at least this many degrees, with the points this close to it on average (label px). */
  MIN_ARC_TURN: 20,
  ARC_RMS: 0.75,
  /** Label px: an arc's end further than this from a knot is joined to it by a straight step. */
  ARC_STEP: 1.5,
  /** Samples at each end of a stretch left out of the arc test: the pixels a corner rounds. */
  ARC_CORNER_SKIP: 3,
  /** Samples next to a sharp corner that the map's pixels round off: left out of reading its sides, and of the curves either side once its point is placed... */
  TIP_SKIP: 4,
  /** ...or up to this many, where a side reads straight for longer from further out. */
  TIP_MAX_SKIP: 16,
  /** Samples of each side, at most, a sharp corner's side is read from: as many as lie along one line. */
  TIP_EVIDENCE: 128,
  /** Fewest samples a side is read from. */
  TIP_MIN_EVIDENCE: 8,
  /** Degrees: corners this sharp or sharper have their point placed where their sides meet. */
  TIP_ANGLE: 170,
  /**
   * Label px: a point narrower than this may be lost from the map, since
   * separation seeds a shape only off its hard edges. The ends maps lose
   * measure 4.3 to 6.1 px across where the outline leaves the point's sides;
   * ends kept 9 to 10 px across measure from 8.2 px. A corner moves only
   * where its outline follows its sides until the point is this narrow, and
   * out by up to the length its sides take to part this far (and
   * CORNER_MOVE)...
   */
  TIP_WIDTH: 7,
  /** ...but never further than this, nor further than its sides were read along. */
  TIP_REACH: 60,
};

export class FitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FitError';
  }
}

export const DEG = Math.PI / 180;
export const angleBetween = (a: Point, b: Point) => Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b)))));
