// Fitting the test logos (#6, "Done when", pull request 1): each separated
// and corrected as phase 2's tests do, traced as phase 3's do, then fitted,
// and measured against the original next to the shape-label map drawn pixel
// for pixel.
import { NodeRasterizer, loadTracer } from '@logo-rewind/raster-node';
import { describe, expect, test } from 'vitest';
import {
  POINT_TARGET,
  baselinePoints,
  checkRealGeometry,
  countPoints,
  documentToSvg,
  fitStep,
  ownGradientToLogoSpace,
  svgToDocument,
  traceStep,
  validateDocument,
  type LogoDocument,
  type OverlayReport,
  type Paint,
  type Shape,
} from '@logo-rewind/engine';
import { FIT_BEHIND, FIT_TIME_SHARE, circularArcs, fittedShape, wholeCircle } from '../src/fit.ts';
import { fixtureIds } from '../src/node.ts';
import { separationLabels } from '../src/separation.ts';
import { TRACE_MEETS_TARGET, measureTrace } from '../src/trace.ts';
import { corrected, digest, separation } from './separated.ts';

const rasterizer = new NodeRasterizer();
const tracer = loadTracer();

interface Fitted {
  traced: LogoDocument;
  doc: LogoDocument;
  /** How long the fit step took, ms. */
  ms: number;
}

const fitted = new Map<string, Fitted>();
function fit(id: string): Fitted {
  let f = fitted.get(id);
  if (!f) {
    const traced = { ...traceStep(tracer).run(corrected(id), {}), version: `${id}-traced` };
    const t0 = performance.now();
    const doc = fitStep.run(traced, {});
    f = { traced, doc: { ...doc, version: `${id}-fitted` }, ms: performance.now() - t0 };
    fitted.set(id, f);
  }
  return f;
}

const reports = new Map<string, Promise<{ trace: OverlayReport; pixels: OverlayReport }>>();
function measured(id: string): Promise<{ trace: OverlayReport; pixels: OverlayReport }> {
  let r = reports.get(id);
  if (!r) {
    r = measureTrace(fit(id).doc, rasterizer);
    reports.set(id, r);
  }
  return r;
}

/** A shape's paint as it draws in logo coordinates: an own gradient placed by its shape's box. */
function paintInLogo(s: Shape): unknown {
  const p: Paint = s.paint;
  if (p.kind !== 'gradient') return p;
  const g = ownGradientToLogoSpace(s.geometry, p.gradient);
  return { ...g, transform: (g.transform ?? [1, 0, 0, 1, 0, 0]).map((v) => Number(v.toFixed(6))) };
}

/** The manifests' circles and arcs, fixture by fixture (#6's Done when). */
const CIRCLES_AND_ARCS: Record<string, (doc: LogoDocument, id: string) => void> = {
  'concept-c-kansei': (doc, id) => {
    expect(fittedShape(doc, separation(id).manifest, 'letter-i-dot').geometry.kind, "the i's dot").toBe('circle');
  },
  'concept-d-kansei-eye': (doc, id) => iris(doc, id),
  'concept-d-kansei-eye-transparent': (doc, id) => iris(doc, id),
  'concept-e-kansei-orbit': (doc, id) => {
    const g = fittedShape(doc, separation(id).manifest, 'orbit').geometry;
    if (g.kind !== 'path') throw new Error('The orbit should be a path');
    // The two small rings' holes: whole circles inside the orbit shape.
    const holes = g.contours.map((_, k) => ({ k, c: wholeCircle(g, k) })).filter((h) => h.c && h.c.r < 40);
    expect(holes, "the rings' holes").toHaveLength(2);
    // Each ring's outer edge: arcs of a circle with its hole's centre (SVG's endpoint arcs give it back to 1/10,000 px).
    const arcs = circularArcs(g);
    for (const { k, c } of holes) {
      const outer = arcs.filter((a) => a.contour !== k && Math.hypot(a.cx - c!.cx, a.cy - c!.cy) < 1e-4 && a.r > c!.r);
      expect(outer.length, `arcs round the hole at (${c!.cx.toFixed(0)}, ${c!.cy.toFixed(0)})`).toBeGreaterThan(0);
    }
  },
  'concept-b-knot': (doc, id) => {
    const m = separation(id).manifest;
    // Each loop's outer edge, about 409 px in radius, is one arc where its edge is hard.
    for (const loop of ['loop-top-left', 'loop-bottom-right', 'loop-bottom-left', 'hook-right']) {
      const big = circularArcs(fittedShape(doc, m, loop).geometry).filter((a) => a.r > 350 && a.r < 470);
      expect(big, `${loop}'s outer arc`).toHaveLength(1);
    }
    // Each of the star's four sides is one arc, about 109 px in radius.
    const sides = circularArcs(fittedShape(doc, m, 'star').geometry).filter((a) => a.r > 90 && a.r < 130);
    expect(sides, "the star's sides").toHaveLength(4);
  },
};

function iris(doc: LogoDocument, id: string): void {
  const g = fittedShape(doc, separation(id).manifest, 'iris').geometry;
  if (g.kind !== 'path') throw new Error('The iris should be a path, its outline and its hole');
  expect(g.contours).toHaveLength(2);
  const [outer, hole] = [wholeCircle(g, 0), wholeCircle(g, 1)];
  expect(outer, "the iris's outline").not.toBeNull();
  expect(hole, "the iris's hole").not.toBeNull();
}

describe('fitting the test logos', { timeout: 600_000 }, () => {
  const ids = fixtureIds();

  test.each(ids)('%s: every shape keeps its id, order, label, flat colour and paint, and the layers, gradients and regions stay', (id) => {
    const { traced, doc } = fit(id);
    expect(validateDocument(doc)).toEqual([]);
    expect(doc.shapes.map((s) => [s.id, s.order, s.labelId, s.flat])).toEqual(traced.shapes.map((s) => [s.id, s.order, s.labelId, s.flat]));
    expect(doc.shapes.map(paintInLogo)).toEqual(traced.shapes.map(paintInLogo));
    expect(doc.layers.length).toBe(traced.layers.length);
    doc.layers.forEach((l, i) => expect(l).toBe(traced.layers[i]));
    expect(doc.gradients).toEqual(traced.gradients);
    expect(doc.regions).toEqual(traced.regions);
  });

  test.each(ids)(`%s: at most ${POINT_TARGET.MAX_SHARE * 100}% of the point baseline`, (id) => {
    const { doc } = fit(id);
    const baseline = baselinePoints(separationLabels(doc), doc.background, tracer);
    expect(countPoints(doc).total).toBeLessThanOrEqual(POINT_TARGET.MAX_SHARE * baseline);
  });

  test.each(ids)('%s: real geometry: every straight run one line, every circle arcs of one', (id) => {
    const { doc } = fit(id);
    const report = checkRealGeometry(doc, separationLabels(doc));
    expect(report.straightRuns.filter((r) => !r.pass)).toEqual([]);
    expect(report.circles.filter((c) => !c.pass)).toEqual([]);
  });

  test.each(Object.keys(CIRCLES_AND_ARCS))("%s: the manifest's circles and arcs", (id) => {
    CIRCLES_AND_ARCS[id]!(fit(id).doc, id);
  });

  test.each(ids)('%s: measured against the original, within half a point of the map drawn pixel for pixel; every shape judged by IoU reaches 0.98', async (id) => {
    const { trace: t, pixels: p } = await measured(id);
    expect(t.edges.within2Share, 'edges within 2 px').toBeGreaterThanOrEqual(p.edges.within2Share - FIT_BEHIND);
    expect(t.edges.within4Share, 'edges within 4 px').toBeGreaterThanOrEqual(p.edges.within4Share - FIT_BEHIND);
    expect(t.falseEdges.share, 'false edges').toBeLessThanOrEqual(p.falseEdges.share + FIT_BEHIND);
    for (const s of t.shapes.filter((q) => q.iouJudged)) expect(s.iou, `shape ${s.labelId}`).toBeGreaterThanOrEqual(0.98);
    expect(t.unmatchedElements).toEqual([]);
  });

  test.each(TRACE_MEETS_TARGET)("%s: the umbrella's whole overlay target", async (id) => {
    const { trace: t } = await measured(id);
    expect({ edges: t.edges.pass, falseEdges: t.falseEdges.pass, shapes: t.shapes.every((s) => s.iouPass !== false) }).toEqual({ edges: true, falseEdges: true, shapes: true });
  });

  test.each(ids)('%s: the fit reads back exactly from its SVG form', (id) => {
    const { doc } = fit(id);
    const { document, warnings } = svgToDocument(documentToSvg(doc));
    expect(warnings).toEqual([]);
    expect(digest(document)).toStrictEqual(digest(doc));
  });

  test.each(ids)(`%s: fitting takes at most ${FIT_TIME_SHARE * 100}% of the time separating takes`, (id) => {
    expect(fit(id).ms).toBeLessThanOrEqual(FIT_TIME_SHARE * separation(id).ms);
  });
});
