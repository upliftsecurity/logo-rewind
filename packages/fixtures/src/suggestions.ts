// Finding suggestions on the test logos (#7, pull request 4): every
// relationship each manifest lists, and how the suggestions found on the logo
// as phase 4b leaves it cover it: matched by kind and shapes, already holding
// exactly, or one no suggestion covers (lettering, and the order and contacts
// that stay). The Node tests and the browser tests share it.
import type { Constraint, ConstraintKind, PieceRef } from '@logo-rewind/engine';

/** At most this many suggestions on a logo match none of its manifest's relationships. */
export const FOUND_OTHERS = 3;

/** A suggestion that covers a relationship: it holds a constraint of this kind and changes these shapes (the manifest's ids), others besides. */
export interface FoundAs {
  kind: ConstraintKind;
  shapes: string[];
  /** For centring: the shapes it centres them on, others besides. */
  onto?: string[];
  /** For mirrored paint: the glow over these shapes, not the shapes' own paint. */
  glow?: true;
}

/** One relationship of a manifest (`relationship`, its index in the manifest's list, and a name), or one clause of it, and how it is covered. */
export type Relationship = { relationship: number; name: string } & (
  | { found: FoundAs[] }
  /** Already holds exactly on the logo as phase 4b leaves it: each constraint within SOLVED_EXACT (constraintMiss). */
  | { holds: Constraint[] }
  /** No suggestion covers it: relationships among letters (and Kansei's i-dot), and the order and contacts that stay; or it says what no suggestion does (`never`), which its own test checks. */
  | { left: 'lettering' | 'order' | 'never' }
);

const at = (a: number, b: number, x: number, y: number): PieceRef => ({ labels: [a, b], at: { x, y } });

const EYE: Relationship[] = [
  { relationship: 0, name: 'Every line of the mark one width', found: [{ kind: 'width', shapes: ['k-outline', 'eye', 'iris'] }] },
  { relationship: 1, name: 'The stem outline a rectangle', found: [{ kind: 'direction', shapes: ['k-outline'] }] },
  // The K's outline on the eye logos, as phase 4 fits it: its top and bottom edges are #1's runs, already in line and level.
  {
    relationship: 1,
    name: 'The tops of the stem and the upper arm on one horizontal line, the bottoms of the stem and the leg on another',
    holds: [
      { kind: 'line', pieces: [at(0, 1, 344.5, 33), at(0, 1, 777.5, 33)] },
      { kind: 'direction', angle: 0, pieces: [at(0, 1, 344.5, 33), at(0, 1, 777.5, 33)] },
      { kind: 'line', pieces: [at(0, 1, 344.5, 616), at(0, 1, 738.5, 616)] },
      { kind: 'direction', angle: 0, pieces: [at(0, 1, 344.5, 616), at(0, 1, 738.5, 616)] },
    ],
  },
  { relationship: 2, name: 'The arms straight, parallel and at 45°', found: [{ kind: 'direction', shapes: ['k-outline'] }] },
  { relationship: 3, name: 'The stem and both arms bands of one width', found: [{ kind: 'width', shapes: ['k-outline'] }] },
  { relationship: 4, name: 'The iris a circle', holds: [{ kind: 'circle', pieces: [at(0, 8, 541.5, 405)] }, { kind: 'circle', pieces: [at(0, 8, 544.5, 386)] }] },
  // The eye made symmetric, its middle is its centre.
  { relationship: 4, name: 'The iris centred on the eye', found: [{ kind: 'centred', shapes: ['iris'], onto: ['eye'] }, { kind: 'centre', shapes: ['iris'] }, { kind: 'mirror', shapes: ['eye'] }] },
  { relationship: 5, name: 'The eye symmetric across a horizontal and a vertical line', found: [{ kind: 'mirror', shapes: ['eye'] }] },
  { relationship: 6, name: 'The eye’s left point on the stem outline’s inner line', left: 'order' },
  { relationship: 7, name: 'The eye over the K', left: 'order' },
  // No suggestion centres the K's outline on it: centring takes the iris's centre.
  { relationship: 8, name: 'The K’s outline not centred on the wordmark', left: 'never' },
  { relationship: 8, name: 'The iris centred on the wordmark', found: [{ kind: 'centred', shapes: ['iris'], onto: ['letter-K', 'letter-A', 'letter-N', 'letter-S', 'letter-E', 'letter-I'] }] },
  { relationship: 9, name: 'The wordmark’s baseline, cap height and stroke width', left: 'lettering' },
];

/** Every relationship of each logo's manifest, by logo. */
export const RELATIONSHIPS: Record<string, Relationship[]> = {
  'concept-a-lotus': [
    { relationship: 0, name: 'Mirror symmetry about one vertical line', found: [{ kind: 'mirror', shapes: ['petal-left', 'petal-right'] }, { kind: 'mirror', shapes: ['wing-left', 'wing-right'] }, { kind: 'mirror', shapes: ['flame'] }, { kind: 'mirror', shapes: ['keel'] }] },
    { relationship: 1, name: 'The petals mirror images', found: [{ kind: 'mirror', shapes: ['petal-left', 'petal-right'] }] },
    { relationship: 1, name: 'The wings mirror images', found: [{ kind: 'mirror', shapes: ['wing-left', 'wing-right'] }] },
    { relationship: 1, name: 'The flame symmetric', found: [{ kind: 'mirror', shapes: ['flame'] }] },
    { relationship: 1, name: 'The keel symmetric', found: [{ kind: 'mirror', shapes: ['keel'] }] },
    { relationship: 2, name: 'The petals’ inner edges vertical, as far from the line', found: [{ kind: 'direction', shapes: ['petal-left', 'petal-right'] }, { kind: 'mirror', shapes: ['petal-left', 'petal-right'] }] },
    { relationship: 3, name: 'Petal-right’s outer edge one straight line', found: [{ kind: 'line', shapes: ['petal-right'] }] },
    // Phase 4 draws each with one line.
    { relationship: 3, name: 'Petal-left’s outer edge, and the wings’ outer edges, straight lines', holds: [{ kind: 'line', pieces: [at(0, 5, 402, 178.5)] }, { kind: 'line', pieces: [at(0, 1, 119, 667.5)] }, { kind: 'line', pieces: [at(0, 1, 207.5, 878)] }, { kind: 'line', pieces: [at(0, 2, 958.5, 673)] }, { kind: 'line', pieces: [at(0, 2, 844.5, 883)] }] },
    { relationship: 4, name: 'The wings’ rounded corners one radius', found: [{ kind: 'corner', shapes: ['wing-left', 'wing-right'] }] },
    { relationship: 5, name: 'The flame’s tip and the wings’ lower point on the line', found: [{ kind: 'mirror', shapes: ['flame'] }, { kind: 'mirror', shapes: ['wing-left', 'wing-right'] }] },
    // Mirror images painted as such: each shape's description reads "Mirror image of" its partner, painted as it is.
    { relationship: 1, name: 'The petals painted as mirror images', found: [{ kind: 'paint', shapes: ['petal-left', 'petal-right'] }] },
    { relationship: 1, name: 'The wings painted as mirror images', found: [{ kind: 'paint', shapes: ['wing-left', 'wing-right'] }] },
    { relationship: 1, name: 'The flame painted symmetric', found: [{ kind: 'paint', shapes: ['flame'] }] },
    { relationship: 1, name: 'The keel painted symmetric', found: [{ kind: 'paint', shapes: ['keel'] }] },
    { relationship: 0, name: 'The centre glow symmetric about the line', found: [{ kind: 'paint', shapes: ['wing-left', 'wing-right', 'flame', 'keel'], glow: true }] },
  ],
  'concept-b-knot': [
    { relationship: 0, name: 'The half turn about the star’s centre', found: [{ kind: 'turn', shapes: ['loop-top-left', 'loop-bottom-right', 'arm-top', 'arm-bottom', 'hook-right', 'loop-bottom-left', 'arm-left', 'star'] }] },
    // No suggestion mirrors or quarter-turns the knot but the star on its own.
    { relationship: 1, name: 'Not square, not mirror-symmetric', left: 'never' },
    { relationship: 2, name: 'The loops’ outer arcs one radius', found: [{ kind: 'radius', shapes: ['loop-top-left', 'hook-right', 'loop-bottom-right', 'loop-bottom-left'] }] },
    // Matched by kind and shapes: the bands found are the arms, hook-right's long side and each loop along its outer arc. Along
    // a loop's straight sides its hole is round, 94 to 190 px across from them, so no band of a steady width is there to hold.
    { relationship: 3, name: 'Every band one width', found: [{ kind: 'width', shapes: ['loop-top-left', 'hook-right', 'loop-bottom-right', 'loop-bottom-left', 'arm-top', 'arm-bottom', 'arm-left'] }] },
    { relationship: 4, name: 'The arms at 45°, each parallel to its image', found: [{ kind: 'direction', shapes: ['arm-top', 'arm-bottom', 'arm-left', 'hook-right'] }] },
    { relationship: 5, name: 'The star centred in the knot', found: [{ kind: 'turn', shapes: ['star', 'hook-right'] }] },
    { relationship: 5, name: 'The star’s points on the vertical and horizontal lines, its quarter turn and mirror', found: [{ kind: 'turn', shapes: ['star'] }, { kind: 'mirror', shapes: ['star'] }] },
    { relationship: 5, name: 'The star’s sides arcs of one radius', found: [{ kind: 'radius', shapes: ['star'] }] },
    { relationship: 6, name: 'The weave', left: 'order' },
  ],
  'concept-c-kansei': [
    { relationship: 0, name: 'The i’s dot a circle', left: 'lettering' },
    // The stem's top edge runs on from its rounded corner in one curve: what holds it level is the arm's top edge with its own feet.
    { relationship: 1, name: 'The top edge one horizontal line', found: [{ kind: 'direction', shapes: ['mark-stem', 'mark-arm-upper'] }] },
    { relationship: 1, name: 'The bottom edge one horizontal line', found: [{ kind: 'direction', shapes: ['mark-stem', 'mark-arm-lower'] }, { kind: 'line', shapes: ['mark-stem', 'mark-arm-lower'] }] },
    { relationship: 2, name: 'The stem’s left edge vertical', found: [{ kind: 'direction', shapes: ['mark-stem'] }] },
    { relationship: 2, name: 'The stem’s top-left corner an arc', found: [{ kind: 'corner', shapes: ['mark-stem'] }] },
    { relationship: 3, name: 'The gaps between the mark’s pieces one width', found: [{ kind: 'width', shapes: ['mark-arm-upper', 'mark-arm-lower'] }] },
    { relationship: 4, name: 'The mark centred over the wordmark', found: [{ kind: 'centred', shapes: ['mark-stem', 'mark-arm-upper', 'mark-arm-lower'], onto: ['letter-K', 'letter-a', 'letter-n', 'letter-s', 'letter-e', 'letter-i-stem', 'letter-i-dot'] }] },
    { relationship: 5, name: 'The letters’ baseline and x-height', left: 'lettering' },
    { relationship: 6, name: 'The stems of K, n and i one width', left: 'lettering' },
  ],
  'concept-d-kansei-eye': EYE,
  'concept-d-kansei-eye-transparent': EYE,
  'concept-e-kansei-orbit': [
    { relationship: 0, name: 'The circle’s arcs one circle', found: [{ kind: 'circle', shapes: ['circle'] }] },
    { relationship: 1, name: 'The circle broken where the orbit passes, the orbit never touching it', left: 'order' },
    { relationship: 2, name: 'The orbit one ellipse', found: [{ kind: 'ellipse', shapes: ['orbit'] }] },
    { relationship: 2, name: 'The orbit centred on the circle', found: [{ kind: 'centre', shapes: ['orbit', 'circle'] }] },
    { relationship: 3, name: 'The rings one size', found: [{ kind: 'radius', shapes: ['orbit'] }] },
    { relationship: 3, name: 'The rings’ centres on the orbit', found: [{ kind: 'on', shapes: ['orbit'] }] },
    { relationship: 4, name: 'The orbit and the rings one width', found: [{ kind: 'width', shapes: ['orbit'] }] },
    { relationship: 5, name: 'The orbit behind the K at the upper left', left: 'order' },
    { relationship: 6, name: 'A gap on both sides where the orbit crosses the K’s stem', found: [{ kind: 'missing-gap', shapes: ['orbit', 'k'] }] },
    // Phase 4 fits the stem's sides as #1's runs, already vertical.
    { relationship: 7, name: 'The K’s stem vertical', holds: [{ kind: 'direction', angle: 90, pieces: [at(0, 1, 375, 271.5), at(0, 1, 419, 292.5)] }] },
    { relationship: 8, name: 'The wordmark centred under the circle', found: [{ kind: 'centred', shapes: ['circle'], onto: ['letter-K', 'letter-A', 'letter-N', 'letter-S', 'letter-E', 'letter-I'] }] },
    { relationship: 9, name: 'The wordmark’s baseline, cap height and stroke width', left: 'lettering' },
  ],
};

/** What `covers` reads of a suggestion to match it: the kinds of its constraints and the shapes it changes, by label. */
export interface SuggestionLike {
  constraints: readonly Constraint[];
  shapes: readonly number[];
}

/** Whether a suggestion covers what a relationship is found as: a constraint of the kind, and every shape among those it changes. */
export function covers(s: SuggestionLike, f: FoundAs, labelOf: (shape: string) => number): boolean {
  const onto = (c: Constraint) => !f.onto || (c.kind === 'centred' && f.onto.every((id) => c.onto.includes(labelOf(id))));
  const glow = (c: Constraint) => c.kind !== 'paint' || !!c.glow === !!f.glow;
  return s.constraints.some((c) => c.kind === f.kind && onto(c) && glow(c)) && f.shapes.every((id) => s.shapes.includes(labelOf(id)));
}
