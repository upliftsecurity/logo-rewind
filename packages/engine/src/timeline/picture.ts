// What a version looks like, for the timeline and for comparing versions:
// its shapes once it has any, with their flat version beside them; before
// that, its shape-label map with each shape in its flat colour; before that,
// the opened image.
import type { Bounds, Color, FillRule, ImageLayer, LabelLayer, LogoDocument, Matrix, RgbaImage, SeparationWarning, Shape } from '../model/types.ts';
import { shapeBounds } from '../export/frame.ts';
import { LETTERING_FLAG } from '../fit/lettering.ts';
import { flatVersion } from '../model/flat.ts';
import { SOURCE_LAYER_ID } from '../image/prepare.ts';
import { solidInFlat } from '../repaint/by-hand.ts';
import { REPAINT } from '../repaint/repaint.ts';
import { geometryTransform } from '../model/geometry.ts';
import { transformGeometry, typedToPath } from '../model/transform-geometry.ts';
import { SEPARATION_LAYERS } from '../separate/separate.ts';
import { formatPathData } from '../svg/path-data.ts';
import { documentToSvg } from '../svg/write.ts';

export type PictureContent =
  /**
   * The shapes as SVG with no raster layers or regions, drawn to fill the
   * logo's coordinate space, and how many there are; `flatSvg` is the same
   * for its flat version (flatVersion), each shape in its one flat colour.
   * `shapes` are their outlines, back to front, so a viewer can tell which
   * shape is under a point (the frontmost whose outline holds it) and mark
   * shapes; `lettering` is the shapes of each region flagged lettering, and
   * `complexShading` the shapes repainting flagged as complex shading, by id.
   */
  | { kind: 'shapes'; svg: string; flatSvg: string; count: number; shapes: PictureShape[]; lettering: string[][]; complexShading: string[] }
  /**
   * The shape-label map: each shape in its flat colour, the background in the
   * document's background colour. `labels` is the map itself, the same size
   * as `image`, so a viewer can tell which shape is where; `warnings` are
   * separation's, in logo coordinates.
   */
  | { kind: 'shape-map'; image: RgbaImage; bounds: Bounds; labels: LabelMap; warnings: SeparationWarning[] }
  /** The opened image. */
  | { kind: 'image'; image: RgbaImage; bounds: Bounds }
  /** Nothing to show: no shapes, label map or source image. */
  | { kind: 'empty' };

/** A shape as a viewer picks and marks it. */
export interface PictureShape {
  id: string;
  /** Its number in the shape-label map, or null if it has none. */
  label: number | null;
  /** Its outline as SVG path data in logo coordinates, its own rotation applied, and the rule that fills it. */
  d: string;
  fillRule: FillRule;
  /** Its outline's bounding box in logo coordinates; null for an empty outline. */
  box: Bounds | null;
  /** Its flat colour, the one it has in the flat version. */
  flat: Color;
  /**
   * How it is painted: 'flat', solid in its flat colour; 'gradient', with a
   * gradient of its own; 'other', solid in another colour, or with a gradient
   * it shares.
   */
  paint: 'flat' | 'gradient' | 'other';
  /** Whether it has a gradient of its own to be painted with by hand: the one it is painted with, or the one repainting fitted it. */
  hasGradient: boolean;
}

/** A shape-label map's numbers: 0 for background, one number per shape. */
export interface LabelMap {
  width: number;
  height: number;
  data: Uint16Array;
}

export interface VersionPicture {
  /** The size of the version's logo coordinate space. */
  width: number;
  height: number;
  /** What to draw behind the content: the document's background colour, or null for none. */
  background: Color | null;
  /**
   * From the version's logo coordinates to the opened image's pixels, read
   * from where the `source` layer is placed; null if it has no source layer.
   * Drawing two versions through their placements lines them up.
   */
  placement: Matrix | null;
  /** What to draw, and where in logo coordinates; `shapes` fill the whole space. */
  content: PictureContent;
}

/** What a version shows; see the module comment. */
export function versionPicture(doc: LogoDocument): VersionPicture {
  const base = { width: doc.width, height: doc.height, background: doc.background, placement: sourcePlacement(doc) };
  if (doc.shapes.length > 0) {
    const shown = { ...doc, layers: [], regions: [] };
    const svg = documentToSvg(shown);
    const flatSvg = documentToSvg(flatVersion(shown));
    const shapes = [...doc.shapes].sort((a, b) => a.order - b.order).map(pictureShape);
    const lettering = doc.regions.filter((r) => r.flags.includes(LETTERING_FLAG)).map((r) => [...r.shapeIds]);
    const complexShading = [...new Set(doc.regions.filter((r) => r.flags.includes(REPAINT.COMPLEX)).flatMap((r) => r.shapeIds))];
    return { ...base, content: { kind: 'shapes', svg, flatSvg, count: doc.shapes.length, shapes, lettering, complexShading } };
  }
  const labels = shapeMapLayer(doc);
  if (labels) {
    const { width, height, data, bounds } = labels;
    const map = { width, height, data };
    return { ...base, content: { kind: 'shape-map', image: shapeMap(labels, doc.background), bounds, labels: map, warnings: labels.warnings ?? [] } };
  }
  const source = sourceLayer(doc);
  if (source) return { ...base, content: { kind: 'image', image: source.image, bounds: source.bounds } };
  return { ...base, content: { kind: 'empty' } };
}

function pictureShape(s: Shape): PictureShape {
  const g = s.geometry;
  const outline = g.kind === 'path' ? g : transformGeometry(typedToPath(g), geometryTransform(g));
  const contours = outline.kind === 'path' ? outline.contours : [];
  return {
    id: s.id,
    label: s.labelId ?? null,
    d: formatPathData(contours),
    fillRule: outline.kind === 'path' ? outline.fillRule : 'nonzero',
    box: shapeBounds(g),
    flat: { ...s.flat.color },
    paint: solidInFlat(s) ? 'flat' : s.paint.kind === 'gradient' ? 'gradient' : 'other',
    hasGradient: s.paint.kind === 'gradient' || s.fitted !== undefined,
  };
}

function sourceLayer(doc: LogoDocument): ImageLayer | undefined {
  return doc.layers.find((l): l is ImageLayer => l.kind === 'image' && l.id === SOURCE_LAYER_ID);
}

/** Separation's label map if there is one, otherwise the first label map. */
function shapeMapLayer(doc: LogoDocument): LabelLayer | undefined {
  const maps = doc.layers.filter((l): l is LabelLayer => l.kind === 'labels');
  return maps.find((l) => l.id === SEPARATION_LAYERS.labels) ?? maps[0];
}

/**
 * The matrix from a version's logo coordinates to the opened image's
 * pixels. The `source` layer holds the opened image at its bounds, so a
 * point (x, y) is at ((x - bx) · W / bw, (y - by) · H / bh) in an image of
 * W × H pixels placed at bx, by, bw, bh. Null without a source layer.
 */
export function sourcePlacement(doc: LogoDocument): Matrix | null {
  const source = sourceLayer(doc);
  if (!source) return null;
  const { x, y, width, height } = source.bounds;
  const sx = source.image.width / width;
  const sy = source.image.height / height;
  return [sx, 0, 0, sy, 0 - x * sx, 0 - y * sy];
}

/**
 * A distinct colour for a label with no flat colour of its own: hues spread
 * by the golden angle, so neighbouring labels differ.
 */
export function labelColor(label: number): Color {
  const h = (label * 137.508) % 360;
  const s = 0.65;
  const l = 0.55;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return { r: f(0), g: f(8), b: f(4) };
}

/**
 * A label map as RGBA: each label in its paint's flat colour (a distinct
 * colour for a label without one), label 0 in the background colour, or
 * transparent when there is none.
 */
export function shapeMap(layer: LabelLayer, background: Color | null): RgbaImage {
  const { width, height, data } = layer;
  let max = 0;
  for (const label of data) if (label > max) max = label;
  const table = new Uint8ClampedArray((max + 1) * 4);
  const set = (label: number, c: Color, opacity: number) => table.set([c.r, c.g, c.b, Math.round(opacity * 255)], label * 4);
  if (background) set(0, background, 1);
  for (let label = 1; label <= max; label++) set(label, labelColor(label), 1);
  for (const p of layer.paints ?? []) if (p.labelId <= max) set(p.labelId, p.flat.color, p.flat.opacity);
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i++) {
    const t = data[i]! * 4;
    out[i * 4] = table[t]!;
    out[i * 4 + 1] = table[t + 1]!;
    out[i * 4 + 2] = table[t + 2]!;
    out[i * 4 + 3] = table[t + 3]!;
  }
  return { width, height, data: out };
}
