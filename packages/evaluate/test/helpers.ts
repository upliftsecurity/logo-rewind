// Hand-made logos for the evaluation's tests: a document drawn as the original
// image and as a shape-label map, so the checks can be tried on known answers.
import { NodeRasterizer } from '@logo-rewind/raster-node';
import {
  SEPARATION_LAYERS,
  SOURCE_LAYER_ID,
  compositeOver,
  documentToSvg,
  type Color,
  type Geometry,
  type ImageLayer,
  type LabelLayer,
  type LogoDocument,
  type Paint,
  type Point,
  type Shape,
} from '@logo-rewind/engine';

export const rasterizer = new NodeRasterizer();

export const WHITE: Color = { r: 255, g: 255, b: 255 };

export function solid(r: number, g: number, b: number): Paint & { kind: 'solid' } {
  return { kind: 'solid', color: { r, g, b }, opacity: 1 };
}

export function shape(id: string, order: number, geometry: Geometry, paint: Paint, labelId?: number): Shape {
  const flat = paint.kind === 'solid' ? paint : solid(0, 0, 0);
  return labelId === undefined ? { id, order, geometry, paint, flat } : { id, order, geometry, paint, flat, labelId };
}

export function logo(size: number, shapes: Shape[], background: Color | null = WHITE): LogoDocument {
  return { version: 'v-1', width: size, height: size, background, layers: [], gradients: [], shapes, regions: [] };
}

export function rect(x: number, y: number, width: number, height: number): Geometry {
  return { kind: 'rect', x, y, width, height, rotation: 0 };
}

/** An outline round (cx, cy), `rho(a)` from it at angle a, drawn with `n` sides, as one contour of a path. */
export function polar(cx: number, cy: number, rho: (a: number) => number, n = 720) {
  const at = (k: number): Point => {
    const a = (2 * Math.PI * k) / n;
    return { x: cx + rho(a) * Math.cos(a), y: cy + rho(a) * Math.sin(a) };
  };
  return { start: at(0), segments: Array.from({ length: n - 1 }, (_, k) => ({ kind: 'line' as const, to: at(k + 1) })), closed: true };
}

/** Contours filled even-odd as one shape. */
export function contours(...cs: ReturnType<typeof polar>[]): Geometry {
  return { kind: 'path', fillRule: 'evenodd', contours: cs };
}

/** A circle with `n` sides, or exact (arcs) when `n` is 0, as one contour of a path. */
function round(cx: number, cy: number, r: number, n: number) {
  if (n === 0) {
    return {
      start: { x: cx + r, y: cy },
      segments: [
        { kind: 'arc' as const, rx: r, ry: r, rotation: 0, largeArc: false, sweep: true, to: { x: cx - r, y: cy } },
        { kind: 'arc' as const, rx: r, ry: r, rotation: 0, largeArc: false, sweep: true, to: { x: cx + r, y: cy } },
      ],
      closed: true,
    };
  }
  return polar(cx, cy, () => r, n);
}

/** A ring (annulus) filled even-odd: exact, or its two circles drawn as `n`-sided polygons. */
export function ring(cx: number, cy: number, outer: number, inner: number, n = 0): Geometry {
  return { kind: 'path', fillRule: 'evenodd', contours: [round(cx, cy, outer, n), round(cx, cy, inner, n)] };
}

/**
 * A round window, filled even-odd: a disc of radius `outer`, its inner circle
 * of radius `inner` cut into openings by `spokes` arms 2h wide running out from
 * its centre, the first along the x axis. Each opening runs from where two
 * arms' sides meet, out along one to the circle, round it with one arc, and
 * back along the other.
 */
export function window(cx: number, cy: number, outer: number, inner: number, h: number, spokes = 4): Geometry {
  const gap = (2 * Math.PI) / spokes;
  const off = Math.asin(h / inner);
  const at = (rad: number, a: number): Point => ({ x: cx + rad * Math.cos(a), y: cy + rad * Math.sin(a) });
  const openings = Array.from({ length: spokes }, (_, k) => {
    const [a0, a1] = [k * gap + off, (k + 1) * gap - off];
    return {
      start: at(h / Math.sin(gap / 2), (k + 0.5) * gap),
      segments: [
        { kind: 'line' as const, to: at(inner, a0) },
        { kind: 'arc' as const, rx: inner, ry: inner, rotation: 0, largeArc: a1 - a0 > Math.PI, sweep: true, to: at(inner, a1) },
      ],
      closed: true,
    };
  });
  return { kind: 'path', fillRule: 'evenodd', contours: [round(cx, cy, outer, 0), ...openings] };
}

/** The document drawn as an original image over its background. */
export async function drawOriginal(doc: LogoDocument): Promise<ImageLayer> {
  const img = await rasterizer.rasterize(documentToSvg(doc), doc.width, doc.height);
  return { kind: 'image', id: SOURCE_LAYER_ID, bounds: { x: 0, y: 0, width: doc.width, height: doc.height }, image: doc.background ? compositeOver(img, doc.background) : img };
}

/** The document's shape-label map, one pixel per unit: each pixel takes the label of the topmost shape covering at least half of it. */
export async function drawLabels(doc: LogoDocument): Promise<LabelLayer> {
  const { width: w, height: h } = doc;
  const data = new Uint16Array(w * h);
  for (const s of [...doc.shapes].sort((a, b) => a.order - b.order)) {
    if (s.labelId === undefined) continue;
    const alone: LogoDocument = { ...doc, gradients: [], shapes: [{ ...s, paint: solid(0, 0, 0), flat: solid(0, 0, 0) }] };
    const img = await rasterizer.rasterize(documentToSvg(alone), w, h);
    for (let i = 0; i < w * h; i++) if (img.data[i * 4 + 3]! >= 128) data[i] = s.labelId;
  }
  return { kind: 'labels', id: SEPARATION_LAYERS.labels, bounds: { x: 0, y: 0, width: w, height: h }, width: w, height: h, data };
}
