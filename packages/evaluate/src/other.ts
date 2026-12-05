// Another tool's result, an SVG of the original image's size, placed in the
// logo coordinates of v1's separation so the same tools measure it against the
// same reference (#11, "Compared with Vectorizer.AI").
import {
  SOURCE_LAYER_ID,
  deltaE2000,
  multiply,
  rgbToLab,
  svgToDocument,
  transformGeometry,
  type Color,
  type ImageLayer,
  type LogoDocument,
  type Matrix,
} from '@logo-rewind/engine';

/** ΔE2000 under which a shape's paint is the background's, for counting points: the baseline's own rule (phase 0, MEASURING.md "Points"). */
export const BASELINE_BACKGROUND_DELTA_E = 5;

export interface PlacedResult {
  document: LogoDocument;
  /** What the SVG reader left out, with why. */
  warnings: string[];
  /** Shapes painted within 5 ΔE2000 of the background: left out of the point count, as the baseline leaves them out. */
  backgroundShapes: string[];
}

/** Whether a shape's paint is one opaque colour within `limit` ΔE2000 of `background`. */
function paintedAsBackground(doc: LogoDocument, id: string, background: Color | null, limit: number): boolean {
  if (!background) return false;
  const s = doc.shapes.find((x) => x.id === id)!;
  if (s.paint.kind !== 'solid') return false;
  const c = s.paint.color;
  return deltaE2000(...rgbToLab(c.r, c.g, c.b), ...rgbToLab(background.r, background.g, background.b)) < limit;
}

/**
 * An SVG drawn over the original image's pixels (its width and height the
 * image's, or in proportion), placed where the separated document puts the
 * image.
 */
export function placeResult(svg: string, separated: LogoDocument): PlacedResult {
  const { document, warnings } = svgToDocument(svg, { version: 'other' });
  const source = separated.layers.find((l) => l.id === SOURCE_LAYER_ID) as ImageLayer;
  const sx = source.bounds.width / document.width;
  const sy = source.bounds.height / document.height;
  if (Math.abs(sx / sy - 1) > 0.01) throw new Error(`The SVG is ${document.width} × ${document.height}, not in proportion to the image's ${source.image.width} × ${source.image.height}`);
  const m: Matrix = [sx, 0, 0, sy, source.bounds.x, source.bounds.y];
  const placed: LogoDocument = {
    ...separated,
    version: 'other',
    regions: [],
    gradients: document.gradients.map((g) => ({ ...g, gradient: { ...g.gradient, transform: multiply(m, g.gradient.transform ?? [1, 0, 0, 1, 0, 0]) } })),
    shapes: document.shapes.map((s) => ({ ...s, geometry: transformGeometry(s.geometry, m) })),
  };
  delete (placed as { glows?: unknown }).glows;
  const backgroundShapes = placed.shapes.filter((s) => paintedAsBackground(placed, s.id, separated.background, BASELINE_BACKGROUND_DELTA_E)).map((s) => s.id);
  return { document: placed, warnings, backgroundShapes };
}
