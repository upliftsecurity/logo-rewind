// @logo-rewind/evaluate: phase 9's evaluation (#11). Runs v1 with no help on
// a folder of logos and their notes, scores each result on every automatic
// target in #1, and writes the material the owner judges and times from.
// First, so Node's engine is set up before any of the package's loops run.
import './node-flags.ts';
export { EDGE_FEATURES, carryOn, chainPixels, edgeFeatures, edgeLines, matchFeatures, runBetween, sameCircle, sameRun, type EdgeFeatureMatch, type EdgeFeatures, type EdgeRun } from './edge-features.ts';
export { JUDGED_SIZES, ownerGuide, smallSizeMaterial, type ViewWarnings } from './material.ts';
export { BASELINE_BACKGROUND_DELTA_E, placeResult, type PlacedResult } from './other.ts';
export { loadHeldOut, parseEvaluationManifest, validateEvaluationManifest, type EvaluationManifest, type HeldOutLogo, type NotedCircle } from './notes.ts';
export { V1_STEPS, runV1, type V1Run, type V1Step } from './run.ts';
export { colourJudgedLabels, prepare, score, type ColourJudging, type NotedCircleScore, type Prepared, type Reference, type Score, type ScoreOptions, type Verdicts } from './score.ts';
export { detail, summaryTable, type Scored } from './scorecard.ts';
export { WATERMARK, watermarkEffect, watermarkShapes, type WatermarkCircle, type WatermarkEffect, type WatermarkFeature, type WatermarkRun } from './watermark.ts';
export { checkSeparation, largestInsideDistance, overBar, shapeOnOriginal, shapeSize, type NotedShapeCheck, type SeparationCheck, type ShapeSize } from './separation-check.ts';
