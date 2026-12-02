// Tracing the test logos (#5, "Done when"): what a trace is measured
// against, the shape-label map drawn pixel for pixel, and how far behind it
// the trace may fall. The Node tests and the browser tests share them.
import {
  SOURCE_LAYER_ID,
  measureOverlay,
  ownGradientFromLogoSpace,
  ownGradientToLogoSpace,
  type Contour,
  type ImageLayer,
  type LabelLayer,
  type LogoDocument,
  type OverlayReport,
  type Paint,
  type PathGeometry,
  type Rasterizer,
  type Shape,
} from '@logo-rewind/engine';
import { separationLabels } from './separation.ts';

/** How far (share of edge length) the trace may fall behind the map drawn pixel for pixel. */
export const TRACE_BEHIND = 0.003;
/** Logos whose map itself meets the umbrella's overlay target, so the trace must too. */
export const TRACE_MEETS_TARGET: readonly string[] = ['concept-c-kansei', 'concept-d-kansei-eye', 'concept-d-kansei-eye-transparent', 'concept-e-kansei-orbit'];
/** The trace step, its first run included, may take this share of separation's time. */
export const TRACE_TIME_SHARE = 0.25;

/**
 * The outlines of a mask along its pixels' edges, as closed loops of pixel
 * corners with the corners between two edges in line left out.
 */
function pixelOutlines(mask: Uint8Array, w: number, h: number): [number, number][][] {
  const W = w + 1;
  const out = new Map<number, number[]>();
  const add = (a: number, b: number) => out.set(a, [...(out.get(a) ?? []), b]);
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!inside(x, y)) continue;
      if (!inside(x, y - 1)) add(y * W + x, y * W + x + 1);
      if (!inside(x + 1, y)) add(y * W + x + 1, (y + 1) * W + x + 1);
      if (!inside(x, y + 1)) add((y + 1) * W + x + 1, (y + 1) * W + x);
      if (!inside(x - 1, y)) add((y + 1) * W + x, y * W + x);
    }
  }
  const loops: [number, number][][] = [];
  for (const [first, ends] of out) {
    while (ends.length) {
      const corners: number[] = [first];
      let at = ends.pop()!;
      while (at !== first) {
        corners.push(at);
        at = out.get(at)!.pop()!;
      }
      const pts = corners.map((c): [number, number] => [c % W, Math.floor(c / W)]);
      loops.push(
        pts.filter((p, i) => {
          const a = pts[(i + pts.length - 1) % pts.length]!;
          const b = pts[(i + 1) % pts.length]!;
          return (p[0] - a[0]) * (b[1] - p[1]) !== (p[1] - a[1]) * (b[0] - p[0]);
        }),
      );
    }
  }
  return loops;
}

/**
 * The label map drawn pixel for pixel: one even-odd path per label, along its
 * pixels' edges, painted as the traced shape of its label is.
 */
export function pixelShapes(layer: LabelLayer, traced: readonly Shape[]): Shape[] {
  const { width: w, height: h, bounds } = layer;
  const sx = bounds.width / w;
  const sy = bounds.height / h;
  const labels = [...new Set(layer.data)].filter((l) => l !== 0).sort((a, b) => a - b);
  return labels.map((label) => {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < mask.length; i++) mask[i] = layer.data[i] === label ? 1 : 0;
    const contours: Contour[] = pixelOutlines(mask, w, h).map((loop) => {
      const [p0, ...rest] = loop.map(([x, y]) => ({ x: bounds.x + x * sx, y: bounds.y + y * sy }));
      return { start: p0!, segments: rest.map((to) => ({ kind: 'line' as const, to })), closed: true };
    });
    const geometry: PathGeometry = { kind: 'path', contours, fillRule: 'evenodd' };
    const twin = traced.find((t) => t.labelId === label)!;
    const paint: Paint =
      twin.paint.kind === 'gradient' ? { kind: 'gradient', gradient: ownGradientFromLogoSpace(geometry, ownGradientToLogoSpace(twin.geometry, twin.paint.gradient)) } : twin.paint;
    return { id: `pixels-${label}`, order: label, geometry, paint, flat: twin.flat, labelId: label };
  });
}

/** A traced document and the same document with its map drawn pixel for pixel, each measured against the original (colour left to phase 4b). */
export async function measureTrace(doc: LogoDocument, rasterizer: Rasterizer): Promise<{ trace: OverlayReport; pixels: OverlayReport }> {
  const labels = separationLabels(doc);
  const original = doc.layers.find((l) => l.id === SOURCE_LAYER_ID) as ImageLayer;
  const measure = (result: LogoDocument) => measureOverlay({ result, original, labels, background: doc.background, rasterizer, colorJudgedLabels: [] });
  const [trace, pixels] = await Promise.all([measure(doc), measure({ ...doc, shapes: pixelShapes(labels, doc.shapes) })]);
  return { trace, pixels };
}
