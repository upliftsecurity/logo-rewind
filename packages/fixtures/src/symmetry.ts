// Symmetry on the test logos (#7, pull request 2): where each hand-written
// symmetry (in HAND_SUGGESTIONS) pairs no boundary, so its exactness check
// leaves those points out. The Node tests and the browser tests share them.
import { localBounds, symmetryMiss, typedToPath, type LogoDocument, type Point, type SymmetryConstraint, type SymmetryMiss } from '@logo-rewind/engine';

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const inBox = (b: Box, p: Point) => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;

/** The eye's labels in both eye logos: the K's outline and the eye. */
export const K = 1;
export const EYE = 2;

/**
 * The knot's two places where its bands' ends darken into the background,
 * logo px: at the top, arm-top's end under loop-top-left, and hook-right's
 * beside it; at the left, loop-top-left's end on loop-bottom-left. The
 * separation parts the dark pixels differently on each half there (#7's
 * table: hook-right against loop-bottom-left and arm-left 56.7 px apart), so
 * which shapes meet differs, or the outlines lie further apart than a copy is
 * matched: each half keeps its own fit there, and so does each place's image
 * under the half turn.
 */
export const KNOT_DARK_ENDS: Box[] = [
  { x0: 425, y0: 115, x1: 670, y1: 325 },
  { x0: 165, y0: 435, x1: 250, y1: 520 },
];

/**
 * The points a hand-written symmetry pairs with nothing, by logo, suggestion
 * and constraint (its index in the suggestion), as #7 describes them: true
 * for a point p of the cut outline, given its image and the shape on its
 * other side (0, the background).
 */
export function noPartner(id: string, suggestion: string, index: number, cut: LogoDocument): (p: Point, image: Point, other: number) => boolean {
  if (suggestion === 'eye-sym' && index === 0) {
    // Across the vertical line: the eye's end on the K's line, and the right point's outline whose image lies past that end, where the eye is cut off.
    const eye = cut.shapes.find((s) => s.labelId === EYE)!;
    const end = localBounds(typedToPath(eye.geometry))!.x;
    return (_p, image, other) => other === K || image.x < end + 1e-3;
  }
  if (id === 'concept-b-knot' && suggestion === 'knot-sym-1') return (p, image) => KNOT_DARK_ENDS.some((b) => inBox(b, p) || inBox(b, image));
  return () => false;
}

/** How closely a hand-written symmetry holds on a solved document, but where it pairs nothing (noPartner). */
export function handSymmetryMiss(id: string, suggestion: string, index: number, cut: LogoDocument, c: SymmetryConstraint, within: number): SymmetryMiss {
  return symmetryMiss(cut, c, within, noPartner(id, suggestion, index, cut));
}
