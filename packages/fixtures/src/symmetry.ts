// Symmetry on the test logos (#7, pull request 2): where each hand-written
// symmetry (in HAND_SUGGESTIONS) pairs no boundary, so its exactness check
// leaves those points out.
import { localBounds, symmetryMiss, typedToPath, type Geometry, type LogoDocument, type Point, type SymmetryConstraint, type SymmetryMiss } from '@logo-rewind/engine';

/** The eye's labels in both eye logos: the K's outline and the eye. */
export const K = 1;
export const EYE = 2;

/**
 * The points a hand-written symmetry pairs with nothing that solving draws as
 * a copy, by logo, suggestion and constraint (its index in the suggestion), as
 * #7 describes them: true for a point p of the cut outline, given its image
 * and the shape on its other side (0, the background). The stretches solving
 * keeps as fitted it reports itself (SolveAndStack's `own`).
 */
export function noPartner(id: string, suggestion: string, index: number, cut: LogoDocument): (p: Point, image: Point, other: number) => boolean {
  if (suggestion === 'eye-sym' && index === 0) {
    // Across the vertical line: the eye's end on the K's line, and the right point's outline whose image lies past that end, where the eye is cut off.
    const eye = cut.shapes.find((s) => s.labelId === EYE)!;
    const end = localBounds(typedToPath(eye.geometry))!.x;
    return (_p, image, other) => other === K || image.x < end + 1e-3;
  }
  return () => false;
}

/**
 * Logo px of outline a hand-written symmetry pairs with nothing where solving
 * keeps its own fit (SolveAndStack's `own`), at most: on the knot, where its
 * bands' ends darken into the background, the halves were separated
 * differently (hook-right touches both arms, its image under the half turn,
 * loop-bottom-left with arm-left, neither), and the half turn keeps about
 * 1,470 px of the 10,860 px it judges as fitted; nowhere else (#7, decided
 * 2026-12-04).
 */
export function keptAtMost(id: string, suggestion: string): number {
  return id === 'concept-b-knot' && suggestion === 'knot-sym-1' ? 1500 : 0;
}

/** How closely a hand-written symmetry holds on a solved document, but where it pairs nothing: as #7 describes (noPartner), and the stretches solving kept as fitted (`own`). */
export function handSymmetryMiss(id: string, suggestion: string, index: number, cut: LogoDocument, own: Geometry | null, c: SymmetryConstraint, within: number): SymmetryMiss {
  return symmetryMiss(cut, c, within, noPartner(id, suggestion, index, cut), own);
}
