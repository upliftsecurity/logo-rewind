// Separation: from the opened image to shapes and their paint, as a step.
//
// 1. Crop to the logo at the measuring scale (crop.ts). An image with
//    transparency is laid over a stand-in background colour far from its own.
//    Where steps 2 to 5 leave so much of the logo's faint outskirts to the
//    background that its shapes span under FRAME.MIN_LABEL_SIZE px, crop
//    again to the box the shapes fill and run them again.
// 2. Split along hard edges, with the leak split (segment.ts). An image
//    enlarged more than SEGMENT.EDGE_ENLARGEMENT times has its edges looked
//    for at a coarser scale (see splitShapes).
// 3. Clean-ups: slivers and edge blends join a neighbour (cleanup.ts).
// 4. Join pieces another shape cuts apart, and move see-through patches to
//    the shape on top (join.ts).
// 5. How see-through each shape is, and each outline marked hard or fade
//    (matte.ts).
// 6. Glows: paint that runs smoothly across several shapes, kept as a layer
//    of its own (glow.ts).
// 7. Per shape: its flat colour, and its paint fit and kind, under any glow
//    (paint.ts).
// 8. Warnings: where shading decides which shape is on top (order.ts), and
//    texture or sparkles (effects.ts).
//
// The result is a document cropped to the logo: logo coordinates are the
// separation frame's pixels. The opened image stays as the source layer,
// placed where it falls in the frame, which records the crop.
import type { Color, EdgesLayer, ImageLayer, LabelLayer, LabelPaint, LogoDocument, Region, RgbaImage } from '../model/types.ts';
import type { StepKind } from '../model/step.ts';
import { hasTransparency } from '../image/image.ts';
import { SOURCE_LAYER_ID } from '../image/prepare.ts';
import { compositeOver, imageToLab } from '../measure/color-math.ts';
import { FRAME } from '../measure/frame.ts';
import { HARD_EDGE, hardEdges } from '../measure/hard-edges.ts';
import { gaussianBlur } from '../measure/raster-ops.ts';
import { cleanUp } from './cleanup.ts';
import { labToRgb } from './color.ts';
import { SEPARATE_FRAME, boxesInFrame, cropToLogo, cropTransparent, standInBackground, type Crop } from './crop.ts';
import { findEffects } from './effects.ts';
import { findGlows, glowField, glowLayer, type FoundGlow } from './glow.ts';
import { flatColours, joinPieces as mainJoinPieces } from './join.ts';
// Scratch switch (reference branch only): LR_JOIN_PROTO=1 runs the scratch join copy.
const protoJoin = process.env.LR_JOIN_PROTO ? await import('../../test/scratch-join-dbg.ts') : null;
const joinPieces: typeof mainJoinPieces = protoJoin ? protoJoin.joinPieces : mainJoinPieces;
import { matteShapes, nearHardEdges, outlineMarks } from './matte.ts';
import { shadingOrder } from './order.ts';
import { fitPaint, type PaintGlow, type PaintMatte } from './paint.ts';
import { SEGMENT, renumberByArea, segmentRegions } from './segment.ts';

/** Layer ids in a separated document. */
export const SEPARATION_LAYERS = {
  /** The shape-label map, with each label's paint. */
  labels: 'shapes',
  /** The logo's own colours on the frame, background taken out; alpha is how see-through each shape is. */
  paintSamples: 'paint-samples',
  /** Each shape's outline, marked hard edge or fade. */
  edges: 'outlines',
  /** Glow k's own layer (role 'glow') and the region grouping the shapes it lies over: glow-1, glow-2, ... */
  glow: (k: number) => `glow-${k}`,
};

/** The flat colour comes from a shape's inside at least this opaque, when it has one. */
export const FLAT_MIN_OPACITY = 0.9;
/** ... and, under a glow, where the glow is at most this strong, so taking it out at most doubles a pixel's error. */
export const FLAT_MAX_GLOW = 0.5;

/**
 * Splits an opaque frame (already cropped and scaled) into shapes: labels
 * 1..count by falling area, 0 for background. `band` marks hard edges.
 * `enlargement` is frame px per opened-image px. Enlarging spreads a step in
 * the opened image over about that many frame px, so above
 * SEGMENT.EDGE_ENLARGEMENT the edge test's blurs widen, and its least
 * gradient falls, in proportion: an edge is judged as it would be on the
 * image enlarged only that much. Otherwise the step reads as a fade: the
 * blend along an edge seeds a shape of its own, or two shapes run together.
 */
export function splitShapes(frame: RgbaImage, background: Color, enlargement = 1): { labels: Int32Array; count: number; band: Uint8Array } {
  const { width: w, height: h } = frame;
  const lab = imageToLab(frame);
  const k = Math.max(1, enlargement / SEGMENT.EDGE_ENLARGEMENT);
  const { band } = hardEdges(lab, w, h, {
    MIN_SHARPNESS: SEGMENT.EDGE_SHARPNESS,
    FINE_SIGMA: HARD_EDGE.FINE_SIGMA * k,
    COARSE_SIGMA: HARD_EDGE.COARSE_SIGMA * k,
    MIN_GRADIENT: HARD_EDGE.MIN_GRADIENT / k,
  });
  const smooth = gaussianBlur(lab, w, h, 3, 1);
  const regions = segmentRegions(lab, smooth, band, w, h, background);
  cleanUp(lab, regions.labels, w, h, background);
  const cleaned = renumberByArea(regions.labels);
  const joined = joinPieces(lab, cleaned.labels, w, h, SEGMENT.MIN_REGION * w * h);
  return { ...renumberByArea(joined), band };
}

/**
 * Each label's flat colour, paint kind and kept fit, for labels 1..count;
 * see shapePaints.
 */
export function labelPaints(frame: RgbaImage, labels: Int32Array, count: number, matte?: PaintMatte, glows: FoundGlow[] = []): LabelPaint[] {
  const { width: w, height: h } = frame;
  const ids = Array.from({ length: count }, (_, k) => k + 1);
  return shapePaints(
    frame,
    labels,
    ids,
    matte,
    glows.map((g) => ({ labelIds: g.labelIds, color: g.color, opacity: glowField(g, labels, w, h) })),
  );
}

/** A glow as paint fitting needs it: the shapes it lies over, its colour, and its opacity at each frame pixel. */
export interface GlowOver extends PaintGlow {
  labelIds: number[];
  /** The glow region it comes from, when it comes from a document's. */
  regionId?: string;
}

/**
 * The flat colour, paint kind and kept fit of each label in `ids`. With a
 * matte, the flat colour comes from the shape's opaque inside, and fits are
 * judged drawn at the shape's opacity. Under a glow, the flat colour and fit
 * are the shape's own, with the glow taken out (the flat colour from where
 * the glow is at most FLAT_MAX_GLOW strong), and the fit is judged with the
 * glow on top.
 */
export function shapePaints(frame: RgbaImage, labels: Int32Array, ids: number[], matte?: PaintMatte, glows: GlowOver[] = []): LabelPaint[] {
  const { width: w, height: h } = frame;
  let opaque: Uint8Array | undefined;
  if (matte || glows.length) {
    opaque = new Uint8Array(labels.length);
    for (let i = 0; i < labels.length; i++) opaque[i] = !matte || matte.alpha[i]! >= FLAT_MIN_OPACITY ? 1 : 0;
  }
  const glowOf = new Map<number, PaintGlow>();
  let own = frame;
  if (glows.length) {
    own = { width: w, height: h, data: new Uint8ClampedArray(frame.data) };
    for (const g of glows) {
      const { opacity } = g;
      for (const l of g.labelIds) glowOf.set(l, { opacity, color: g.color });
      const G = [g.color.r, g.color.g, g.color.b];
      for (let i = 0; i < w * h; i++) {
        const o = opacity[i]!;
        if (o <= 0) continue;
        for (let c = 0; c < 3; c++) own.data[i * 4 + c] = (frame.data[i * 4 + c]! - o * G[c]!) / (1 - o);
        if (o > FLAT_MAX_GLOW) opaque![i] = 0;
      }
    }
  }
  const flats = flatColours(imageToLab(own), labels, w, h, ids, opaque);
  const base: PaintMatte = matte ?? { alpha: new Float32Array(w * h).fill(1), background: { r: 0, g: 0, b: 0 } };
  return ids.map((l) => {
    const c = flats.get(l)!;
    const flat = labToRgb(c[0], c[1], c[2]);
    const glow = glowOf.get(l);
    const f = fitPaint(frame, labels, l, flat, glow ? { ...base, glow } : matte);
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

/** The frame (cropped to `logo`, in input px, when given), split into shapes, each with its opacity (see separate). */
function shapesAt(image: RgbaImage, transparent: boolean, logo?: Crop['box']) {
  let frame: RgbaImage;
  let background: Color;
  let crop: Crop;
  let given: Float32Array | undefined;
  let colours: RgbaImage;
  let specks: Crop['box'][];
  if (transparent) {
    const cut = cropTransparent(image, logo);
    background = standInBackground(cut.image);
    frame = compositeOver(cut.image, background);
    crop = cut.crop;
    specks = cut.specks;
    colours = cut.image;
    given = new Float32Array(frame.width * frame.height);
    for (let i = 0; i < given.length; i++) given[i] = cut.image.data[i * 4 + 3]! / 255;
  } else {
    ({ image: frame, background, crop, specks } = cropToLogo(image, logo));
    colours = frame;
  }
  const { width: w, height: h } = frame;
  const { labels, count, band } = splitShapes(frame, background, crop.scale);
  if (count > 65535) throw new SeparateError(`The image split into ${count} shapes, more than a label map holds`);
  const nearHard = nearHardEdges(band, w, h);
  const alpha = matteShapes(frame, background, labels, count, nearHard, given);
  return { frame, background, crop, colours, specks, labels, count, nearHard, alpha };
}

/** The box around the labelled pixels, in frame px; null when there are none. */
function labelledBox(labels: Int32Array, w: number, h: number): Crop['box'] | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let i = 0; i < labels.length; i++) {
    if (!labels[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/**
 * Separates a document's source image into shapes and their paint. Returns a
 * new document (same version id: a step gives it its own) cropped to the
 * logo, holding the source image, the paint samples, the shape-label map
 * with each label's paint and separation's warnings, the outlines marked
 * hard or fade, and each glow's own layer with a region naming the shapes it
 * lies over; it has no shapes yet (tracing makes them). An image with
 * transparency keeps it: the document has no background colour, and the
 * paint samples keep its alpha.
 */
export function separate(doc: LogoDocument): LogoDocument {
  const source = doc.layers.find((l): l is ImageLayer => l.id === SOURCE_LAYER_ID && l.kind === 'image');
  if (!source) throw new SeparateError(`The document has no "${SOURCE_LAYER_ID}" image layer to separate`);
  const transparent = hasTransparency(source.image);
  // The shapes must span FRAME.MIN_LABEL_SIZE px for measuring. The crop
  // takes in every pixel that stands out from the background, and the split
  // can give the faintest of them to it, such as a glow's far reach: then
  // crop again to the box the shapes fill, so they span LOGO_SIZE px.
  let shaped = shapesAt(source.image, transparent);
  for (let k = 0; k < SEPARATE_FRAME.RECROPS; k++) {
    const { width: fw, height: fh } = shaped.frame;
    const box = labelledBox(shaped.labels, fw, fh);
    if (!box || Math.max(box.width, box.height) >= FRAME.MIN_LABEL_SIZE) break;
    const { crop: c } = shaped;
    shaped = shapesAt(source.image, transparent, {
      x: c.originX + box.x / c.scale,
      y: c.originY + box.y / c.scale,
      width: box.width / c.scale,
      height: box.height / c.scale,
    });
  }
  const { frame, background, crop, colours, specks, labels, count, nearHard, alpha } = shaped;
  const { width: w, height: h } = frame;
  const glows = findGlows(frame, labels, alpha, background);
  const paints = labelPaints(frame, labels, count, { alpha, background }, glows);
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
      ...glows.map((g, k) => glowLayer(g, labels, w, h, SEPARATION_LAYERS.glow(k + 1))),
    ],
    gradients: [],
    shapes: [],
    regions: glows.map((g, k): Region => {
      const id = SEPARATION_LAYERS.glow(k + 1);
      return { id, flags: ['glow'], shapeIds: [], labelIds: g.labelIds, layerIds: [id] };
    }),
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
