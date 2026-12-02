// Separation: from the opened image to shapes and their paint, as a step.
//
// 1. Crop to the logo at the measuring scale (crop.ts). An image with
//    transparency is laid over a stand-in background colour far from its own.
// 2. Split along hard edges, with the leak split (segment.ts).
// 3. Clean-ups: slivers and edge blends join a neighbour (cleanup.ts).
// 4. Join pieces another shape cuts apart, and move see-through patches to
//    the shape on top (join.ts).
// 5. How see-through each shape is, and each outline marked hard or fade
//    (matte.ts).
// 6. Per shape: its flat colour, and its paint fit and kind (paint.ts).
// 7. Warnings: where shading decides which shape is on top (order.ts), and
//    texture or sparkles (effects.ts).
//
// The result is a document cropped to the logo: logo coordinates are the
// separation frame's pixels. The opened image stays as the source layer,
// placed where it falls in the frame, which records the crop.
import type { Color, EdgesLayer, ImageLayer, LabelLayer, LabelPaint, LogoDocument, RgbaImage } from '../model/types.ts';
import type { StepKind } from '../model/step.ts';
import { hasTransparency } from '../image/image.ts';
import { SOURCE_LAYER_ID } from '../image/prepare.ts';
import { compositeOver, imageToLab } from '../measure/color-math.ts';
import { hardEdges } from '../measure/hard-edges.ts';
import { gaussianBlur } from '../measure/raster-ops.ts';
import { cleanUp } from './cleanup.ts';
import { labToRgb } from './color.ts';
import { boxesInFrame, cropToLogo, cropTransparent, standInBackground, type Crop } from './crop.ts';
import { findEffects } from './effects.ts';
import { flatColours, joinPieces } from './join.ts';
import { matteShapes, nearHardEdges, outlineMarks } from './matte.ts';
import { shadingOrder } from './order.ts';
import { fitPaint, type PaintMatte } from './paint.ts';
import { SEGMENT, renumberByArea, segmentRegions } from './segment.ts';

/** Layer ids in a separated document. */
export const SEPARATION_LAYERS = {
  /** The shape-label map, with each label's paint. */
  labels: 'shapes',
  /** The logo's own colours on the frame, background taken out; alpha is how see-through each shape is. */
  paintSamples: 'paint-samples',
  /** Each shape's outline, marked hard edge or fade. */
  edges: 'outlines',
};

/** The flat colour comes from a shape's inside at least this opaque, when it has one. */
export const FLAT_MIN_OPACITY = 0.9;

/**
 * Splits an opaque frame (already cropped and scaled) into shapes: labels
 * 1..count by falling area, 0 for background. `band` marks hard edges.
 */
export function splitShapes(frame: RgbaImage, background: Color): { labels: Int32Array; count: number; band: Uint8Array } {
  const { width: w, height: h } = frame;
  const lab = imageToLab(frame);
  const { band } = hardEdges(lab, w, h, { MIN_SHARPNESS: SEGMENT.EDGE_SHARPNESS });
  const smooth = gaussianBlur(lab, w, h, 3, 1);
  const regions = segmentRegions(lab, smooth, band, w, h, background);
  cleanUp(lab, regions.labels, w, h, background);
  const cleaned = renumberByArea(regions.labels);
  const joined = joinPieces(lab, cleaned.labels, w, h, SEGMENT.MIN_REGION * w * h);
  return { ...renumberByArea(joined), band };
}

/**
 * Each label's flat colour, paint kind and kept fit. With a matte, the flat
 * colour comes from the shape's opaque inside, and fits are judged drawn at
 * the shape's opacity.
 */
export function labelPaints(frame: RgbaImage, labels: Int32Array, count: number, matte?: PaintMatte): LabelPaint[] {
  const ids = Array.from({ length: count }, (_, k) => k + 1);
  let opaque: Uint8Array | undefined;
  if (matte) {
    opaque = new Uint8Array(labels.length);
    for (let i = 0; i < labels.length; i++) opaque[i] = matte.alpha[i]! >= FLAT_MIN_OPACITY ? 1 : 0;
  }
  const flats = flatColours(imageToLab(frame), labels, frame.width, frame.height, ids, opaque);
  return ids.map((l) => {
    const c = flats.get(l)!;
    const flat = labToRgb(c[0], c[1], c[2]);
    const f = fitPaint(frame, labels, l, flat, matte);
    return {
      labelId: l,
      flat: { kind: 'solid', color: flat, opacity: 1 },
      kind: f.kind,
      fit: f.fit,
      fitMean: f.mean,
      fitP95: f.p95,
    };
  });
}

export class SeparateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeparateError';
  }
}

/**
 * Separates a document's source image into shapes and their paint. Returns a
 * new document (same version id: a step gives it its own) cropped to the
 * logo, holding the source image, the paint samples, the shape-label map
 * with each label's paint and separation's warnings, and the outlines marked
 * hard or fade; it has no
 * shapes yet (tracing makes them). An image with transparency keeps it: the
 * document has no background colour, and the paint samples keep its alpha.
 */
export function separate(doc: LogoDocument): LogoDocument {
  const source = doc.layers.find((l): l is ImageLayer => l.id === SOURCE_LAYER_ID && l.kind === 'image');
  if (!source) throw new SeparateError(`The document has no "${SOURCE_LAYER_ID}" image layer to separate`);
  const transparent = hasTransparency(source.image);
  let frame: RgbaImage;
  let background: Color;
  let crop: Crop;
  let given: Float32Array | undefined;
  let colours: RgbaImage;
  let specks: Crop['box'][];
  if (transparent) {
    const cut = cropTransparent(source.image);
    background = standInBackground(cut.image);
    frame = compositeOver(cut.image, background);
    crop = cut.crop;
    specks = cut.specks;
    colours = cut.image;
    given = new Float32Array(frame.width * frame.height);
    for (let i = 0; i < given.length; i++) given[i] = cut.image.data[i * 4 + 3]! / 255;
  } else {
    ({ image: frame, background, crop, specks } = cropToLogo(source.image));
    colours = frame;
  }
  const { width: w, height: h } = frame;
  const { labels, count, band } = splitShapes(frame, background);
  if (count > 65535) throw new SeparateError(`The image split into ${count} shapes, more than a label map holds`);
  const nearHard = nearHardEdges(band, w, h);
  const alpha = matteShapes(frame, background, labels, count, nearHard, given);
  const paints = labelPaints(frame, labels, count, { alpha, background });
  const samples = paintSamples(colours, background, labels, alpha, transparent);
  const edges = outlineMarks(labels, w, h, nearHard);
  const edgesLayer: EdgesLayer = { kind: 'edges', id: SEPARATION_LAYERS.edges, bounds: { x: 0, y: 0, width: w, height: h }, width: w, height: h, data: edges };
  const warnings = [...shadingOrder(frame, labels, edges, nearHard, background), ...findEffects(frame, labels, boxesInFrame(specks, crop))];
  const labelLayer: LabelLayer = {
    kind: 'labels',
    id: SEPARATION_LAYERS.labels,
    bounds: { x: 0, y: 0, width: w, height: h },
    width: w,
    height: h,
    data: Uint16Array.from(labels),
    paints,
    warnings,
  };
  return {
    version: doc.version,
    width: w,
    height: h,
    background: transparent ? null : background,
    layers: [
      { ...source, bounds: sourceBounds(source.image, crop) },
      { kind: 'image', id: SEPARATION_LAYERS.paintSamples, role: 'paint', bounds: { x: 0, y: 0, width: w, height: h }, image: samples },
      labelLayer,
      edgesLayer,
    ],
    gradients: [],
    shapes: [],
    regions: [],
  };
}

/**
 * The logo's own colours: each shape pixel with the background taken out
 * (from an image with transparency, its own colour) and its opacity as
 * alpha; background pixels are transparent.
 */
function paintSamples(colours: RgbaImage, background: Color, labels: Int32Array, alpha: Float32Array, transparent: boolean): RgbaImage {
  const { width: w, height: h } = colours;
  const data = new Uint8ClampedArray(w * h * 4);
  const bg = [background.r, background.g, background.b];
  for (let i = 0; i < w * h; i++) {
    const a = labels[i] ? alpha[i]! : 0;
    for (let c = 0; c < 3; c++) {
      const v = colours.data[i * 4 + c]!;
      data[i * 4 + c] = transparent || a >= 1 || a <= 0 ? v : bg[c]! + (v - bg[c]!) / a;
    }
    data[i * 4 + 3] = Math.round(a * 255);
  }
  return { width: w, height: h, data };
}

/** Where the whole source image lies in the frame. */
function sourceBounds(image: RgbaImage, crop: Crop): ImageLayer['bounds'] {
  return {
    x: -crop.originX * crop.scale,
    y: -crop.originY * crop.scale,
    width: image.width * crop.scale,
    height: image.height * crop.scale,
  };
}

/** Separation as a timeline step. It takes no settings. */
export const separateStep: StepKind<Record<string, never>> = {
  kind: 'separate',
  run: (input) => separate(input),
  label: (_params, output) => {
    const labels = output.layers.find((l): l is LabelLayer => l.kind === 'labels' && l.id === SEPARATION_LAYERS.labels);
    const n = labels?.paints?.length ?? 0;
    return `Separated into ${n} ${n === 1 ? 'shape' : 'shapes'}`;
  },
};
