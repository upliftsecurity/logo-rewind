// @logo-rewind/fixtures: the manifest format of the test logos in
// fixtures/logos, the corrections each needs after separation, and what a
// trace of each is measured against. Node code reads them with
// @logo-rewind/fixtures/node.
export {
  PAINT_KINDS,
  SMALL_SIZE_NOTE_BACKGROUNDS,
  SMALL_SIZE_NOTE_SIZES,
  SMALL_SIZE_ORIGINS,
  SMALL_SIZE_WARNINGS,
  TRAITS,
  InvalidManifestError,
  colorJudgedShapes,
  parseManifest,
  validateManifest,
  type DerivedFrom,
  type FixtureGlow,
  type FixtureManifest,
  type FixtureShape,
  type Lettering,
  type PaintKind,
  type Point,
  type SmallSizeNoteBackground,
  type SmallSizeNoteSize,
  type SmallSizeNotes,
  type SmallSizeOrigin,
  type SmallSizeProblem,
  type SmallSizeSameAs,
  type SmallSizeWarning,
  type Trait,
} from './manifest.ts';
export { SEPARATION_CORRECTIONS, framePoint, labelAt, separationLabels } from './separation.ts';
export { TRACE_BEHIND, TRACE_MEETS_TARGET, TRACE_TIME_SHARE, measureTrace, pixelShapes } from './trace.ts';
export { ARC_ALONG_EDGE, FIT_BEHIND, FIT_TIME_SHARE, circularArcs, edgeOnCircle, fittedShape, wholeCircle, type EdgeOnCircle, type FittedArc } from './fit.ts';
export { BOUNDARY_SEAM, HIDDEN, INSIDE_SEAM, JUNCTION_SEAM, SEAM_SIZES, TAB_SIZES, TINT, TINT_SIZES, continuationsShow, sameRegion, sharedBoundaryPoints, type Hidden } from './stack.ts';
export { SOLVE_TIME_SHARE } from './solve.ts';
export { REPAINT_TIME_SHARE, colorJudgedLabels, complexLabels, glowLabels, measureRepaint, opaquePaint, withPaintOf } from './repaint.ts';
