// Hand-made logos for the measuring tools' tests: a document drawn as the
// "original" image and as a shape-label map, so results can be scored
// against known answers.
import { NodeRasterizer } from '@logo-rewind/raster-node';
import {
  compositeOver,
  documentToSvg,
  type Color,
  type Geometry,
  type ImageLayer,
  type LabelLayer,
  type LogoDocument,
  type Paint,
  type Shape,
} from '../src/index.ts';

export const rasterizer = new NodeRasterizer();

export function solid(r: number, g: number, b: number, opacity = 1): Paint & { kind: 'solid' } {
  return { kind: 'solid', color: { r, g, b }, opacity };
}

export function shape(id: string, order: number, geometry: Geometry, paint: Paint, labelId?: number): Shape {
  const flat = paint.kind === 'solid' ? paint : solid(0, 0, 0);
  return labelId === undefined ? { id, order, geometry, paint, flat } : { id, order, geometry, paint, flat, labelId };
}

export function logo(width: number, height: number, shapes: Shape[], background: Color | null = { r: 255, g: 255, b: 255 }): LogoDocument {
  return { version: 'v-1', width, height, background, layers: [], gradients: [], shapes, regions: [] };
}

/** The document drawn at `pw` × `ph` pixels as an original image over its background (or transparent). */
export async function drawOriginal(doc: LogoDocument, pw: number, ph: number): Promise<ImageLayer> {
  const img = await rasterizer.rasterize(documentToSvg(doc), pw, ph);
  return {
    kind: 'image',
    id: 'source',
    bounds: { x: 0, y: 0, width: doc.width, height: doc.height },
    image: doc.background ? compositeOver(img, doc.background) : img,
  };
}

/**
 * The document's shape-label map at `pw` × `ph` pixels: each pixel takes the
 * label of the topmost shape covering at least half of it.
 */
export async function drawLabels(doc: LogoDocument, pw: number, ph: number): Promise<LabelLayer> {
  const data = new Uint16Array(pw * ph);
  for (const s of [...doc.shapes].sort((a, b) => a.order - b.order)) {
    if (s.labelId === undefined) continue;
    const alone: LogoDocument = { ...doc, gradients: [], shapes: [{ ...s, paint: solid(0, 0, 0), flat: solid(0, 0, 0) }] };
    const img = await rasterizer.rasterize(documentToSvg(alone), pw, ph);
    for (let i = 0; i < pw * ph; i++) if (img.data[i * 4 + 3]! >= 128) data[i] = s.labelId;
  }
  return { kind: 'labels', id: 'labels', bounds: { x: 0, y: 0, width: doc.width, height: doc.height }, width: pw, height: ph, data };
}

/** A ring (annulus) as a path of two circles, filled even-odd. */
export function ring(cx: number, cy: number, outer: number, inner: number): Geometry {
  const circle = (r: number) => ({
    start: { x: cx + r, y: cy },
    segments: [
      { kind: 'arc' as const, rx: r, ry: r, rotation: 0, largeArc: false, sweep: true, to: { x: cx - r, y: cy } },
      { kind: 'arc' as const, rx: r, ry: r, rotation: 0, largeArc: false, sweep: true, to: { x: cx + r, y: cy } },
    ],
    closed: true,
  });
  return { kind: 'path', fillRule: 'evenodd', contours: [circle(outer), circle(inner)] };
}
