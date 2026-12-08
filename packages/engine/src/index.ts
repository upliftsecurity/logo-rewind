// @logo-rewind/engine: the document model, SVG reading and writing, image
// input, measurements, separating an image into shapes and their paint, and
// the timeline of versions. No UI, no DOM, no Canvas: it takes RGBA pixel
// buffers and returns the model or SVG.

export type * from './model/types.ts';
export { colorToHex, colorsEqual, isValidColor, parseCssColor, type ParsedColor } from './model/color.ts';
export { IDENTITY, applyToPoint, determinant, invert, isIdentity, multiply, rotation, scaling, translation } from './model/matrix.ts';
export { arcToCenter, geometryTransform, localBounds, pointOnCenterArc, rotationCenter, type CenterArc } from './model/geometry.ts';
export { transformEllipse, transformGeometry, typedToPath } from './model/transform-geometry.ts';
export { boxToLogo, gradientInShapeSpace, moveGradient, ownGradientFromLogoSpace, ownGradientToLogoSpace } from './model/gradient.ts';
export { flatVersion } from './model/flat.ts';
export { glowsByTopShape, withoutGlows } from './model/glow.ts';
export {
  ID_PATTERN,
  InvalidDocumentError,
  assertValidDocument,
  ownGradientElementId,
  validateDocument,
} from './model/validate.ts';
export { StepRegistry, labelFromKind, type JsonValue, type Step, type StepKind } from './model/step.ts';

export { createImage, hasTransparency, resizeArea } from './image/image.ts';
export { SOURCE_LAYER_ID, WORKING_SIZE, createDocument, prepareImage, type PreparedImage } from './image/prepare.ts';
export { decodeLabelPng, decodePng, encodeLabelPng, encodePng } from './image/png.ts';

export { documentToSvg } from './svg/write.ts';
export { SvgReadError, svgToDocument, type ReadOptions, type ReadResult } from './svg/read.ts';
export { PathDataError, formatNumber, formatPathData, parsePathData } from './svg/path-data.ts';
export { formatMatrix, parseTransform } from './svg/transform.ts';
export { XmlError, parseXml, writeXml, type XmlElement, type XmlNode } from './svg/xml.ts';
export { FORMAT_VERSION, LR_NAMESPACE } from './svg/namespace.ts';

export type { Rasterizer } from './raster/rasterizer.ts';
export { sizeSvg } from './raster/size-svg.ts';

export {
  MIN_GRAPHIC_CONTRAST,
  TAB_BACKGROUND_DARK,
  TAB_BACKGROUND_LIGHT,
  compositeColor,
  compositeOver,
  contrastRatio,
  deltaE2000,
  deltaE76,
  imageToLab,
  labToRgb,
  relativeLuminance,
  rgbToLab,
  type Lab,
} from './measure/color-math.ts';
export { HARD_EDGE, hardEdges, type HardEdges } from './measure/hard-edges.ts';
export { FRAME, LabelContractError, frameFromLabels, frameMatrix, labelsOnFrame, logoToFrame, type Frame } from './measure/frame.ts';
export { elementRaster, frameSvg, renderOnFrame, viewSvg } from './measure/render.ts';
export {
  TARGETS,
  measureOverlay,
  type ColorReport,
  type EdgeReport,
  type FalseEdgeReport,
  type OverlayInput,
  type OverlayReport,
  type ShapeReport,
  type Targets,
} from './measure/overlay.ts';
export {
  REAL_GEOMETRY,
  addCircle,
  checkFeatures,
  checkRealGeometry,
  type CircleCheck,
  type CutCircle,
  type MeasuredCircle,
  type MeasuredRun,
  type RealGeometryOptions,
  type RealGeometryReport,
  type StraightRunCheck,
} from './measure/real-geometry.ts';
export { CIRCLE, STRAIGHT_RUN, across, along, fitCircle, fitLine, growStretch, outlineCircle, roundParts, roundSeed, steadyBow, straightRuns, traceOutlines, type Circle, type Line, type RoundPart } from './measure/outline.ts';
export { countGeometryPoints, countPoints, type PointCount } from './measure/points.ts';
export { POINT_TARGET, measureResult, type MeasureInput, type MeasureReport, type PointReport } from './measure/measure.ts';
export { SEAMS, placement, seamView, seamsAlongBoundaries, seamsInside, sharedBoundarySites, type BoundarySeam, type InsideSeam } from './measure/seams.ts';
export { symmetryMiss, type SymmetryMiss, type Unpaired } from './measure/symmetry.ts';

export { FLAT_MIN_OPACITY, SEPARATION_LAYERS, SeparateError, labelPaints, separate, separateStep, shapePaints, splitShapes, type GlowOver } from './separate/separate.ts';
export { CorrectionError, mergeShapes, mergeShapesStep, splitShape, splitShapeStep, type MergeParams, type SplitParams } from './separate/correct.ts';
export { NoLogoError, SEPARATE_FRAME, cropToLogo, cropTransparent, standInBackground, type Crop } from './separate/crop.ts';
export { MATTE, OUTLINE, matteShapes, outlineMarks } from './separate/matte.ts';
export { ORDER, shadingOrder } from './separate/order.ts';
export { EFFECTS, findEffects } from './separate/effects.ts';
export { GLOW, findGlows, glowLayer, glowOpacity, glowPairs, type FoundGlow, type GlowPart, type PairTest } from './separate/glow.ts';
export { SEGMENT } from './separate/segment.ts';
export { CLEANUP, cleanUp } from './separate/cleanup.ts';
export { JOIN } from './separate/join.ts';
export { PAINT, fitPaint, fittedOpacity, gradientAt, gradientRgbaAt, type FitOptions, type FitResult, type PaintFit, type PaintGlow, type PaintMatte } from './separate/paint.ts';

export {
  MAX_TRACE_SHAPES,
  TRACE,
  TraceError,
  baselinePoints,
  createTracer,
  labelImage,
  labelImageColor,
  phase0LabelColor,
  shapeId,
  traceShapes,
  traceStep,
  tracedLabels,
  type LabelImage,
  type Tracer,
} from './trace/trace.ts';
export { VTRACER_VERSION, VtracerLoadError, type WasmModule } from './trace/vtracer-wasm.ts';
export { FIT, FitError, fitAndStack, fitShapes, fitStep, groupOutlines, type FitAndStack } from './fit/fit.ts';
export { STACK } from './fit/stack.ts';
export { SOLVE, SolveError } from './fit/solve.ts';
export {
  acceptSuggestion,
  acceptSuggestionStep,
  revertSuggestion,
  revertSuggestionStep,
  solveAndStack,
  solveShapes,
  type AcceptSuggestionParams,
  type SolveAndStack,
  type RevertSuggestionParams,
} from './suggest/accept.ts';
export { FIND, findSuggestions, type Suggestion, type SuggestionKind } from './suggest/find.ts';
export { MIRRORED, flipOf, fromBox, regionPoints, toBox } from './suggest/paint.ts';
export { REPAINT, RepaintError, chooseFill, chooseGradient, repaintAndReport, repaintShapes, repaintStep, type GlowRepaint, type PaintReading, type Repainted, type ShapeRepaint } from './repaint/repaint.ts';
export {
  PaintByHandError,
  paintGradient,
  paintGradientStep,
  paintSolid,
  paintSolidStep,
  setFlatColor,
  setFlatColorStep,
  type FlatColorParams,
  type PaintByHandParams,
} from './repaint/by-hand.ts';
export { GLOW_PAINT, fitGlow, type FittedGlow, type GlowInput, type GlowShape } from './repaint/glow.ts';
export { coverOf, coverShapes, type Cover, type ShapeCover } from './repaint/cover.ts';
export {
  LETTERING,
  LETTERING_FLAG,
  LetteringError,
  findLettering,
  flagLettering,
  flagLetteringStep,
  unflagLettering,
  unflagLetteringStep,
  type LetteringParams,
} from './fit/lettering.ts';

export { ICON_FRAME, iconFrame, logoBounds, logoReach, shapeBounds, type IconFrame, type IconKind } from './export/frame.ts';
export { ExportError, SVG_EXPORT, exportSvg, type SvgExportOptions, type SvgVersion } from './export/svg.ts';
export {
  TAB_COLORS,
  needsVariant,
  paintKey,
  suggestVariant,
  tabBackground,
  tabColors,
  type ModeCheck,
  type TabColor,
  type TabMode,
} from './export/tab-colors.ts';
export {
  FAVICON,
  FAVICON_FILES,
  drawIcon,
  faviconSet,
  faviconSnippet,
  type AppIconSize,
  type FaviconFile,
  type FaviconOptions,
  type FaviconSet,
  type TabPaint,
} from './export/favicon.ts';
export { encodeIco, type IcoImage } from './export/ico.ts';
export { crc32, encodeZip, type ZipEntry } from './export/zip.ts';

export {
  SMALL_SIZE,
  SMALL_SIZES,
  SMALL_SIZE_DENSITIES,
  SmallSizeChecker,
  checkSmallSizes,
  tabBackgrounds,
  type Refinement,
  type SmallSizeOptions,
  type SmallSizeReport,
  type SmallSizeVersion,
  type SmallSizeView,
  type SmallSizeWarning,
  type SmallSizeWarningKind,
} from './small/check.ts';
export { BACKGROUND_DELTA_E, backgroundColor } from './small/backdrop.ts';

export { OPEN_STEP, Timeline, type OpenedImage, type TimelineOptions } from './timeline/timeline.ts';
export {
  MemoryStore,
  TimelineStoreError,
  type TimelineRecord,
  type TimelineStore,
  type TimelineSummary,
  type VersionEntry,
  type VersionRecord,
} from './timeline/store.ts';
export { CappedStore, HistoryCapError, saveSizeBound, type CapOptions } from './timeline/capped-store.ts';
export { PixelIds, type PixelArray, type PixelRef, type StoredDocument, type StoredPixels, type StoredValue } from './timeline/snapshot.ts';
export { labelColor, shapeMap, sourcePlacement, versionPicture, type LabelMap, type PictureContent, type PictureShape, type VersionPicture } from './timeline/picture.ts';
