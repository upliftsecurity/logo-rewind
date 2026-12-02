// @logo-rewind/fixtures: the manifest format of the test logos in
// fixtures/logos, and the corrections each needs after separation. Node code
// reads them with @logo-rewind/fixtures/node.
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
