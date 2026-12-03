// Tracing the test logos (#5, "Done when"): each separated and corrected as
// phase 2's tests do, then traced, and measured against the original next to
// the shape-label map drawn pixel for pixel.
import { NodeRasterizer, loadTracer } from '@logo-rewind/raster-node';
import { describe, expect, test } from 'vitest';
import { documentToSvg, shapeId, svgToDocument, traceStep, validateDocument, type LogoDocument, type OverlayReport } from '@logo-rewind/engine';
import { fixtureIds } from '../src/node.ts';
import { separationLabels } from '../src/separation.ts';
import { TRACE_BEHIND, TRACE_MEETS_TARGET, TRACE_TIME_SHARE, measureTrace } from '../src/trace.ts';
import { TIMED_ROUNDS, corrected, digest, fastestRuns, timed } from './separated.ts';

const rasterizer = new NodeRasterizer();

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
function measured(id: string): Promise<{ trace: OverlayReport; pixels: OverlayReport }> {
  let r = reports.get(id);
  if (!r) {
    r = measureTrace(trace(id).doc, rasterizer);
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
    expect(t.edges.within2Share, 'edges within 2 px').toBeGreaterThanOrEqual(p.edges.within2Share - TRACE_BEHIND);
    expect(t.edges.within4Share, 'edges within 4 px').toBeGreaterThanOrEqual(p.edges.within4Share - TRACE_BEHIND);
    expect(t.falseEdges.share, 'false edges').toBeLessThanOrEqual(p.falseEdges.share + TRACE_BEHIND);
    for (const s of t.shapes.filter((q) => q.iouJudged)) expect(s.iou, `shape ${s.labelId}`).toBeGreaterThanOrEqual(0.98);
    expect(t.unmatchedElements).toEqual([]);
  });

  test.each(TRACE_MEETS_TARGET)("%s: where the map meets the umbrella's overlay target, the trace meets it too", async (id) => {
    const { trace: t, pixels: p } = await measured(id);
    expect(p.pass, 'the map itself').toBe(true);
    expect({ edges: t.edges.pass, falseEdges: t.falseEdges.pass, shapes: t.shapes.every((s) => s.iouPass !== false) }).toEqual({ edges: true, falseEdges: true, shapes: true });
  });

  test.each(ids)(`%s: tracing, VTracer's loading included, takes at most ${TRACE_TIME_SHARE * 100}% of the time separating takes, each the fastest of ${TIMED_ROUNDS} runs`, (id) => {
    const input = corrected(id);
    const { step, separating } = fastestRuns(id, trace(id).ms, () => timed(() => traceStep(loadTracer()).run(input, {})));
    expect(step, `tracing ${Math.round(step)} ms, separating ${Math.round(separating)} ms`).toBeLessThanOrEqual(TRACE_TIME_SHARE * separating);
  });

  test.each(ids)('%s: the trace reads back exactly from its SVG form, shapes, labels and layers', (id) => {
    const { doc } = trace(id);
    const { document, warnings } = svgToDocument(documentToSvg(doc));
    expect(warnings).toEqual([]);
    expect(digest(document)).toStrictEqual(digest(doc));
  });
});
