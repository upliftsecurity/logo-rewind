// Separation: from the opened image to shapes and their paint, as a step.
//
// 1. Crop to the logo at the measuring scale (crop.ts).
// 2. Split along hard edges, with the leak split (segment.ts).
// 3. Clean-ups: slivers and edge blends join a neighbour (cleanup.ts).
// 4. Join pieces another shape cuts apart, and move see-through patches to
//    the shape on top (join.ts).
// 5. Per shape: its flat colour, and its paint fit and kind (paint.ts).
//
// The result is a document cropped to the logo: logo coordinates are the
// separation frame's pixels. The opened image stays as the source layer,
// placed where it falls in the frame, which records the crop.
import type { Color, ImageLayer, LabelLayer, LabelPaint, LogoDocument, RgbaImage } from '../model/types.ts';
import type { StepKind } from '../model/step.ts';
import { hasTransparency } from '../image/image.ts';
import { SOURCE_LAYER_ID } from '../image/prepare.ts';
import { imageToLab } from '../measure/color-math.ts';
import { hardEdges } from '../measure/hard-edges.ts';
import { gaussianBlur } from '../measure/raster-ops.ts';
import { cleanUp } from './cleanup.ts';
import { labToRgb } from './color.ts';
import { cropToLogo, type Crop } from './crop.ts';
import { flatColours, joinPieces } from './join.ts';
import { fitPaint } from './paint.ts';
import { SEGMENT, renumberByArea, segmentRegions } from './segment.ts';

/** Layer ids in a separated document. */
export const SEPARATION_LAYERS = {
  /** The shape-label map, with each label's paint. */
  labels: 'shapes',
  /** The logo's own pixels on the frame, background left out. */
  paintSamples: 'paint-samples',
};

/**
 * Splits an opaque frame (already cropped and scaled) into shapes: labels
 * 1..count by falling area, 0 for background.
 */
export function splitShapes(frame: RgbaImage, background: Color): { labels: Int32Array; count: number } {
  const { width: w, height: h } = frame;
  const lab = imageToLab(frame);
  const { band } = hardEdges(lab, w, h, { MIN_SHARPNESS: SEGMENT.EDGE_SHARPNESS });
  const smooth = gaussianBlur(lab, w, h, 3, 1);
  const regions = segmentRegions(lab, smooth, band, w, h, background);
  cleanUp(lab, regions.labels, w, h, background);
  const cleaned = renumberByArea(regions.labels);
  const joined = joinPieces(lab, cleaned.labels, w, h, SEGMENT.MIN_REGION * w * h);
  return renumberByArea(joined);
}

/** Each label's flat colour, paint kind and kept fit. */
export function labelPaints(frame: RgbaImage, labels: Int32Array, count: number): LabelPaint[] {
  const ids = Array.from({ length: count }, (_, k) => k + 1);
  const flats = flatColours(imageToLab(frame), labels, frame.width, frame.height, ids);
  return ids.map((l) => {
    const c = flats.get(l)!;
    const flat = labToRgb(c[0], c[1], c[2]);
    const f = fitPaint(frame, labels, l, flat);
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
 * logo, holding the source image, the paint samples and the shape-label map
 * with each label's paint; it has no shapes yet (tracing makes them).
 */
export function separate(doc: LogoDocument): LogoDocument {
  const source = doc.layers.find((l): l is ImageLayer => l.id === SOURCE_LAYER_ID && l.kind === 'image');
  if (!source) throw new SeparateError(`The document has no "${SOURCE_LAYER_ID}" image layer to separate`);
  if (hasTransparency(source.image)) throw new SeparateError('Images with transparency cannot be separated yet');
  const { image: frame, background, crop } = cropToLogo(source.image);
  const { width: w, height: h } = frame;
  const { labels, count } = splitShapes(frame, background);
  if (count > 65535) throw new SeparateError(`The image split into ${count} shapes, more than a label map holds`);
  const paints = labelPaints(frame, labels, count);
  const samples = new Uint8ClampedArray(frame.data);
  for (let i = 0; i < w * h; i++) if (!labels[i]) samples[i * 4 + 3] = 0;
  const labelLayer: LabelLayer = {
    kind: 'labels',
    id: SEPARATION_LAYERS.labels,
    bounds: { x: 0, y: 0, width: w, height: h },
    width: w,
    height: h,
    data: Uint16Array.from(labels),
    paints,
  };
  return {
    version: doc.version,
    width: w,
    height: h,
    background,
    layers: [
      { ...source, bounds: sourceBounds(source.image, crop) },
      { kind: 'image', id: SEPARATION_LAYERS.paintSamples, bounds: { x: 0, y: 0, width: w, height: h }, image: { width: w, height: h, data: samples } },
      labelLayer,
    ],
    gradients: [],
    shapes: [],
    regions: [],
  };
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
};
