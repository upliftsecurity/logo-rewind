// Fitting the test logos (#6, "Done when", pull request 1): each separated
// and corrected as phase 2's tests do, traced as phase 3's do, then fitted,
// and measured against the original next to the shape-label map drawn pixel
// for pixel.
import { NodeRasterizer, loadTracer } from '@logo-rewind/raster-node';
import { describe, expect, test } from 'vitest';
import {
  LETTERING_FLAG,
  POINT_TARGET,
  StepRegistry,
  arcToCenter,
  baselinePoints,
  checkRealGeometry,
  countPoints,
  documentToSvg,
  fitStep,
  flagLetteringStep,
  ownGradientToLogoSpace,
  svgToDocument,
  traceStep,
  unflagLetteringStep,
  validateDocument,
  type LogoDocument,
  type OverlayReport,
  type Paint,
  type Segment,
  type Shape,
} from '@logo-rewind/engine';
import { ARC_ALONG_EDGE, FIT_BEHIND, FIT_TIME_SHARE, circularArcs, edgeOnCircle, fittedShape, wholeCircle } from '../src/fit.ts';
import { fixtureIds } from '../src/node.ts';
import { separationLabels } from '../src/separation.ts';
import { TRACE_MEETS_TARGET, measureTrace } from '../src/trace.ts';
import { TIMED_ROUNDS, corrected, digest, fastestRuns, separation, timed } from './separated.ts';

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

/**
 * A shape's paint as it draws in logo coordinates: an own gradient placed by
 * its shape's box. As expected (`near`), the gradient's transform need only
 * match to 6 decimal places, as its last bits differ between x64 and ARM64
 * (#77).
 */
function paintInLogo(s: Shape, near = false): unknown {
  const p: Paint = s.paint;
  if (p.kind !== 'gradient') return p;
  const g = ownGradientToLogoSpace(s.geometry, p.gradient);
  const transform = g.transform ?? [1, 0, 0, 1, 0, 0];
  return { ...g, transform: near ? transform.map((v) => expect.closeTo(v, 6)) : transform };
}

/** The manifests' circles and arcs, fixture by fixture (#6's Done when). */
const CIRCLES_AND_ARCS: Record<string, (doc: LogoDocument, id: string) => void> = {
  'concept-c-kansei': (doc, id) => {
    expect(fittedShape(doc, separation(id).manifest, 'letter-i-dot').geometry.kind, "the i's dot").toBe('circle');
  },
  'concept-d-kansei-eye': (doc, id) => iris(doc, id),
  'concept-d-kansei-eye-transparent': (doc, id) => iris(doc, id),
  'concept-e-kansei-orbit': (doc, id) => {
    const orbit = fittedShape(doc, separation(id).manifest, 'orbit');
    const g = orbit.geometry;
    if (g.kind !== 'path') throw new Error('The orbit should be a path');
    // The two small rings' holes: whole circles inside the orbit shape.
    const holes = g.contours.map((_, k) => ({ k, c: wholeCircle(g, k) })).filter((h) => h.c && h.c.r < 40);
    expect(holes, "the rings' holes").toHaveLength(2);
    // Each ring's outer edge: arcs of a circle with its hole's centre (SVG's endpoint arcs give it back to 1/10,000 px).
    const arcs = circularArcs(g);
    for (const { k, c } of holes) {
      const ring = `the ring round (${c!.cx.toFixed(0)}, ${c!.cy.toFixed(0)})`;
      const outer = arcs.filter((a) => a.contour !== k && Math.hypot(a.cx - c!.cx, a.cy - c!.cy) < 1e-4 && a.r > c!.r);
      expect(outer.length, `${ring}: arcs round its hole`).toBeGreaterThan(0);
      const r = outer[0]!.r;
      expect(outer.filter((a) => Math.abs(a.r - r) > 1e-4), `${ring}: arcs of one circle`).toEqual([]);
      // Every stretch of the outer edge on that circle is one of those arcs, and they lie along it.
      const edge = edgeOnCircle(doc, orbit.labelId!, { cx: c!.cx, cy: c!.cy, r }, outer, false);
      expect(edge.undrawn, `${ring}: its outer edge, where the arcs don't draw it (degrees)`).toEqual([]);
      expect(edge.alongEdge, `${ring}: its arcs along its outer edge`).toBeGreaterThanOrEqual(ARC_ALONG_EDGE);
    }
  },
  'concept-b-knot': (doc, id) => {
    const m = separation(id).manifest;
    // Each loop's outer edge, about 409 px in radius, is one arc where its
    // edge is hard: every stretch of it on that arc's circle that the edges
    // layer marks hard is that arc, and the arc lies along it.
    for (const loop of ['loop-top-left', 'loop-bottom-right', 'loop-bottom-left', 'hook-right']) {
      const shape = fittedShape(doc, m, loop);
      const big = circularArcs(shape.geometry).filter((a) => a.r > 350 && a.r < 470);
      expect(big, `${loop}'s outer arc`).toHaveLength(1);
      const edge = edgeOnCircle(doc, shape.labelId!, big[0]!, big, true);
      expect(edge.undrawn, `${loop}'s hard outer edge, where its arc doesn't draw it (degrees)`).toEqual([]);
      expect(edge.alongEdge, `${loop}'s arc along its hard outer edge`).toBeGreaterThanOrEqual(ARC_ALONG_EDGE);
    }
    // Each of the star's four sides is one arc, about 109 px in radius.
    const sides = circularArcs(fittedShape(doc, m, 'star').geometry).filter((a) => a.r > 90 && a.r < 130);
    expect(sides, "the star's sides").toHaveLength(4);
  },
};

/**
 * A copy of a fitted document in which the nth circular arc of a shape whose
 * radius `pick` picks keeps its first `keep` share and draws the rest of its
 * circle as cubics.
 */
function partlyCubic(doc: LogoDocument, labelId: number, pick: (r: number) => boolean, n: number, keep: number): LogoDocument {
  const out = structuredClone(doc);
  const g = out.shapes.find((s) => s.labelId === labelId)!.geometry;
  if (g.kind !== 'path') throw new Error('The arcs to redraw lie on a path');
  let seen = 0;
  for (const c of g.contours) {
    let at = c.start;
    for (const [i, s] of c.segments.entries()) {
      const a = s.kind === 'arc' ? arcToCenter(at, s) : null;
      if (s.kind === 'arc' && a && Math.abs(a.rx - a.ry) < 1e-6 && pick(a.rx) && seen++ === n) {
        const p = (t: number) => ({ x: a.cx + a.rx * Math.cos(t), y: a.cy + a.rx * Math.sin(t) });
        const middle = Math.atan2(at.y - a.cy, at.x - a.cx) + a.sweepAngle * keep;
        const segs: Segment[] = keep > 0 ? [{ ...s, largeArc: Math.abs(a.sweepAngle * keep) > Math.PI, to: p(middle) }] : [];
        // The rest in cubics of at most 45 degrees, each within a thousandth of the circle.
        const pieces = Math.ceil(Math.abs(a.sweepAngle * (1 - keep)) / (Math.PI / 4));
        const d = (a.sweepAngle * (1 - keep)) / pieces;
        const k = (4 / 3) * Math.tan(d / 4) * a.rx;
        for (let j = 0; j < pieces; j++) {
          const [ta, tb] = [middle + d * j, middle + d * (j + 1)];
          const [from, to] = [p(ta), j === pieces - 1 ? s.to : p(tb)];
          segs.push({ kind: 'cubic', c1: { x: from.x - k * Math.sin(ta), y: from.y + k * Math.cos(ta) }, c2: { x: to.x + k * Math.sin(tb), y: to.y - k * Math.cos(tb) }, to });
        }
        c.segments.splice(i, 1, ...segs);
        return out;
      }
      at = s.to;
    }
  }
  throw new Error(`Shape ${labelId} has no arc ${n} to redraw`);
}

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

  test.each(ids)('%s: every shape keeps its id, order, label, flat colour and paint, and the layers, gradients and regions other than lettering stay', (id) => {
    const { traced, doc } = fit(id);
    expect(validateDocument(doc)).toEqual([]);
    expect(doc.shapes.map((s) => [s.id, s.order, s.labelId, s.flat])).toEqual(traced.shapes.map((s) => [s.id, s.order, s.labelId, s.flat]));
    expect(doc.shapes.map((s) => paintInLogo(s))).toEqual(traced.shapes.map((s) => paintInLogo(s, true)));
    expect(doc.layers.length).toBe(traced.layers.length);
    doc.layers.forEach((l, i) => expect(l).toBe(traced.layers[i]));
    expect(doc.gradients).toEqual(traced.gradients);
    expect(traced.regions.filter((r) => r.flags.includes(LETTERING_FLAG))).toEqual([]);
    expect(doc.regions.filter((r) => !r.flags.includes(LETTERING_FLAG))).toEqual(traced.regions);
  });

  test.each(ids)("%s: the shapes flagged as lettering are the manifest's letters, one line of them", (id) => {
    const { doc } = fit(id);
    const { manifest } = separation(id);
    const lines = doc.regions.filter((r) => r.flags.includes(LETTERING_FLAG));
    const letters = (manifest.lettering?.shapes ?? []).map((name) => fittedShape(doc, manifest, name).id);
    expect(lines.flatMap((r) => r.shapeIds).sort()).toEqual([...new Set(letters)].sort());
    expect(lines).toHaveLength(manifest.hasLettering ? 1 : 0);
  });

  test("flagging and unflagging lettering by hand are steps that replay: Kansei's i-dot taken out of its line and put back", () => {
    const id = 'concept-c-kansei';
    const { doc } = fit(id);
    const dot = fittedShape(doc, separation(id).manifest, 'letter-i-dot');
    const [line] = doc.regions.filter((r) => r.flags.includes(LETTERING_FLAG));
    const steps = new StepRegistry().register(flagLetteringStep).register(unflagLetteringStep);
    const out = steps.apply('unflag-lettering', { shapes: [dot.id] }, doc, `${id}-unflagged`);
    expect(out.document.regions.find((r) => r.id === line!.id)!.shapeIds).toEqual(line!.shapeIds.filter((s) => s !== dot.id));
    const back = steps.apply('flag-lettering', { shapes: [dot.id] }, out.document, `${id}-flagged`);
    expect(back.document.regions).toEqual(doc.regions);
    expect(steps.label(back.step.kind, back.step.params, back.document)).toBe(`Flagged shape ${dot.labelId} as lettering`);
    expect(steps.replay(out.step, doc).regions).toEqual(out.document.regions);
    expect(steps.replay(back.step, out.document).regions).toEqual(doc.regions);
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

  test("the manifest's circles and arcs fail where a stretch of a ring's outer edge, or of a loop's hard outer edge, is drawn with curves", () => {
    const orbit = 'concept-e-kansei-orbit';
    const ring = fittedShape(fit(orbit).doc, separation(orbit).manifest, 'orbit').labelId!;
    const ringArc = (r: number) => r > 30 && r < 60;
    // The rings' three outer arcs: the upper ring has one, the lower two.
    for (const n of [0, 1, 2]) {
      expect(() => CIRCLES_AND_ARCS[orbit]!(partlyCubic(fit(orbit).doc, ring, ringArc, n, 0.6), orbit), `ring arc ${n}, its end in curves`).toThrow(/draw it/);
    }
    const lower = circularArcs(fit(orbit).doc.shapes.find((s) => s.labelId === ring)!.geometry).filter((a) => ringArc(a.r));
    const twin = lower.findIndex((a, i) => lower.some((b, j) => j !== i && Math.hypot(a.cx - b.cx, a.cy - b.cy) < 1e-4));
    expect(() => CIRCLES_AND_ARCS[orbit]!(partlyCubic(fit(orbit).doc, ring, ringArc, twin, 0), orbit), 'one of the lower ring’s two arcs, all in curves').toThrow(/draw it/);
    const knot = 'concept-b-knot';
    for (const loop of ['loop-top-left', 'loop-bottom-right', 'loop-bottom-left', 'hook-right']) {
      const label = fittedShape(fit(knot).doc, separation(knot).manifest, loop).labelId!;
      const redrawn = partlyCubic(fit(knot).doc, label, (r) => r > 350 && r < 470, 0, 0.6);
      expect(() => CIRCLES_AND_ARCS[knot]!(redrawn, knot), `${loop}, its arc's end in curves`).toThrow(/draw it/);
    }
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

  test.each(ids)(`%s: fitting takes at most ${FIT_TIME_SHARE * 100}% of the time separating takes, each the fastest of ${TIMED_ROUNDS} runs`, (id) => {
    const { traced, ms } = fit(id);
    const { step, separating } = fastestRuns(id, ms, () => timed(() => fitStep.run(traced, {})));
    expect(step, `fitting ${Math.round(step)} ms, separating ${Math.round(separating)} ms`).toBeLessThanOrEqual(FIT_TIME_SHARE * separating);
  });
});
