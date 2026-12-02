// Tracing the test logos (#5, "Done when"): each separated and corrected as
// phase 2's tests do, then traced, and measured against the original next to
// the shape-label map drawn pixel for pixel.
import { NodeRasterizer, loadTracer } from '@logo-rewind/raster-node';
import { describe, expect, test } from 'vitest';
import {
  SOURCE_LAYER_ID,
  documentToSvg,
  measureOverlay,
  ownGradientFromLogoSpace,
  ownGradientToLogoSpace,
  shapeId,
  svgToDocument,
  traceStep,
  validateDocument,
  type Contour,
  type ImageLayer,
  type LabelLayer,
  type LogoDocument,
  type OverlayReport,
  type Paint,
  type PathGeometry,
  type Shape,
} from '@logo-rewind/engine';
import { fixtureIds } from '../src/node.ts';
import { separationLabels } from '../src/separation.ts';
import { corrected, digest, separation } from './separated.ts';

const rasterizer = new NodeRasterizer();

/** How far (share of edge length) the trace may fall behind the map drawn pixel for pixel. */
const BEHIND = 0.003;
/** Logos whose map itself meets the umbrella's overlay target, so the trace must too. */
const MEETS_TARGET = ['concept-c-kansei', 'concept-d-kansei-eye', 'concept-d-kansei-eye-transparent', 'concept-e-kansei-orbit'];
/** The trace step, its first run included, may take this share of separation's time. */
const TIME_SHARE = 0.25;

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
function pixelShapes(layer: LabelLayer, traced: readonly Shape[]): Shape[] {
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

interface Traced {
  doc: LogoDocument;
  /** How long the trace step took, VTracer's loading included, ms. */
  ms: number;
}

const traced = new Map<string, Traced>();
function trace(id: string): Traced {
  let t = traced.get(id);
  if (!t) {
    const input = corrected(id);
    const t0 = performance.now();
    const doc = traceStep(loadTracer()).run(input, {});
    t = { doc: { ...doc, version: `${id}-traced` }, ms: performance.now() - t0 };
    traced.set(id, t);
  }
  return t;
}

const reports = new Map<string, Promise<{ trace: OverlayReport; pixels: OverlayReport }>>();
/** The trace and the map drawn pixel for pixel, each measured against the original (colour left to phase 4b). */
function measured(id: string): Promise<{ trace: OverlayReport; pixels: OverlayReport }> {
  let r = reports.get(id);
  if (!r) {
    const { doc } = trace(id);
    const labels = separationLabels(doc);
    const original = doc.layers.find((l) => l.id === SOURCE_LAYER_ID) as ImageLayer;
    const measure = (result: LogoDocument) => measureOverlay({ result, original, labels, background: doc.background, rasterizer, colorJudgedLabels: [] });
    r = Promise.all([measure(doc), measure({ ...doc, shapes: pixelShapes(labels, doc.shapes) })]).then(([trace, pixels]) => ({ trace, pixels }));
    reports.set(id, r);
  }
  return r;
}

describe('tracing the test logos', { timeout: 600_000 }, () => {
  const ids = fixtureIds();

  test.each(ids)('%s: one shape per label, with its label, and none for the background', (id) => {
    const { doc } = trace(id);
    expect(validateDocument(doc)).toEqual([]);
    const labels = [...new Set(separationLabels(doc).data)].filter((l) => l !== 0).sort((a, b) => a - b);
    expect(doc.shapes.map((s) => [s.id, s.labelId])).toEqual(labels.map((l) => [shapeId(l), l]));
  });

  test.each(ids)('%s: measured against the original, within 0.3 of a point of the map drawn pixel for pixel; every shape judged by IoU reaches 0.98', async (id) => {
    const { trace: t, pixels: p } = await measured(id);
    expect(t.edges.within2Share, 'edges within 2 px').toBeGreaterThanOrEqual(p.edges.within2Share - BEHIND);
    expect(t.edges.within4Share, 'edges within 4 px').toBeGreaterThanOrEqual(p.edges.within4Share - BEHIND);
    expect(t.falseEdges.share, 'false edges').toBeLessThanOrEqual(p.falseEdges.share + BEHIND);
    for (const s of t.shapes.filter((q) => q.iouJudged)) expect(s.iou, `shape ${s.labelId}`).toBeGreaterThanOrEqual(0.98);
    expect(t.unmatchedElements).toEqual([]);
  });

  test.each(MEETS_TARGET)("%s: where the map meets the umbrella's overlay target, the trace meets it too", async (id) => {
    const { trace: t, pixels: p } = await measured(id);
    expect(p.pass, 'the map itself').toBe(true);
    expect({ edges: t.edges.pass, falseEdges: t.falseEdges.pass, shapes: t.shapes.every((s) => s.iouPass !== false) }).toEqual({ edges: true, falseEdges: true, shapes: true });
  });

  test.each(ids)(`%s: tracing, VTracer's loading included, takes at most ${TIME_SHARE * 100}% of the time separating takes`, (id) => {
    const { ms } = trace(id);
    expect(ms).toBeLessThanOrEqual(TIME_SHARE * separation(id).ms);
  });

  test.each(ids)('%s: the trace reads back exactly from its SVG form, shapes, labels and layers', (id) => {
    const { doc } = trace(id);
    const { document, warnings } = svgToDocument(documentToSvg(doc));
    expect(warnings).toEqual([]);
    expect(digest(document)).toStrictEqual(digest(doc));
  });
});
