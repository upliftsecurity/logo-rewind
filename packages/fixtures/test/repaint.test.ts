// Repainting the test logos (#13, "Done when", pull request 1): each
// separated and corrected as phase 2's tests do, traced as phase 3's do,
// fitted and stacked as phase 4's do, then repainted. Each shape's own
// paint: the colour target on every shape but those a glow lies over (the
// lotus's wings, flame and keel, repainted with their glow), the reading of
// fading out and shading, complex shading, #6's seam checks in the new
// paint, the outlines kept, the SVG round trip, the step and its time.
import { NodeRasterizer, loadTracer } from '@logo-rewind/raster-node';
import { describe, expect, test } from 'vitest';
import {
  REPAINT,
  StepRegistry,
  coverOf,
  documentToSvg,
  fitAndStack,
  flatVersion,
  repaintAndReport,
  repaintStep,
  seamsAlongBoundaries,
  seamsInside,
  svgToDocument,
  traceStep,
  validateDocument,
  type FitAndStack,
  type LogoDocument,
  type OverlayReport,
  type Paint,
  type Repainted,
} from '@logo-rewind/engine';
import { FIT_BEHIND, fittedShape } from '../src/fit.ts';
import { fixtureIds } from '../src/node.ts';
import { REPAINT_TIME_SHARE, colorJudgedLabels, complexLabels, glowLabels, measureRepaint, opaquePaint, withPaintOf } from '../src/repaint.ts';
import { labelAt, separationLabels } from '../src/separation.ts';
import { BOUNDARY_SEAM, HIDDEN, INSIDE_SEAM, JUNCTION_SEAM, SEAM_SIZES, TAB_SIZES, TINT, TINT_SIZES, continuationsShow } from '../src/stack.ts';
import { TRACE_MEETS_TARGET } from '../src/trace.ts';
import { corrected, digest, separation } from './separated.ts';

const rasterizer = new NodeRasterizer();
const tracer = loadTracer();

interface Repaint {
  /** The fit, stacked, with its cut shapes and pieces: what was repainted. */
  stack: FitAndStack;
  fitted: LogoDocument;
  out: Repainted;
  doc: LogoDocument;
  /** How long repainting took, ms. */
  ms: number;
}

const repaints = new Map<string, Repaint>();
function repaint(id: string): Repaint {
  let r = repaints.get(id);
  if (!r) {
    const stack = fitAndStack({ ...traceStep(tracer).run(corrected(id), {}), version: `${id}-traced` });
    const fitted = { ...stack.stacked, version: `${id}-fitted` };
    const t0 = performance.now();
    const out = repaintAndReport(fitted);
    const ms = performance.now() - t0;
    r = { stack, fitted, out, doc: { ...out.doc, version: `${id}-repainted` }, ms };
    repaints.set(id, r);
  }
  return r;
}

const reports = new Map<string, Promise<{ repainted: OverlayReport; pixels: OverlayReport }>>();
/** The repainted logo measured, its colour judged on every shape the target judges but those under a glow. */
function measured(id: string): Promise<{ repainted: OverlayReport; pixels: OverlayReport }> {
  let m = reports.get(id);
  if (!m) {
    const { doc } = repaint(id);
    m = measureRepaint(doc, colorJudgedLabels(doc, separation(id).manifest, glowLabels(doc)), rasterizer);
    reports.set(id, m);
  }
  return m;
}

/** For each shape that carries on under others, by id, the shapes above it whose pixel centres its continuations cover. */
function continuationsUnder(stack: FitAndStack): Map<string, Set<string>> {
  const { width: w, height: h } = stack.cut;
  const covers = new Map(stack.cut.shapes.map((s) => [s.id, coverOf(s.geometry, w, h)]));
  const out = new Map<string, Set<string>>();
  for (const piece of stack.pieces.shapes.filter((s) => s.id.endsWith('-continuations'))) {
    const lower = stack.cut.shapes.find((s) => s.id === piece.id.slice(0, -'-continuations'.length))!;
    const c = coverOf(piece.geometry, w, h);
    const above = new Set<string>();
    for (const upper of stack.cut.shapes.filter((s) => s.order > lower.order)) {
      const u = covers.get(upper.id)!;
      let any = false;
      for (let y = Math.max(c.y0, u.y0); y < Math.min(c.y0 + c.bh, u.y0 + u.bh) && !any; y++) {
        for (let x = Math.max(c.x0, u.x0); x < Math.min(c.x0 + c.bw, u.x0 + u.bw) && !any; x++) any = c.data[(y - c.y0) * c.bw + x - c.x0] === 1 && u.data[(y - u.y0) * u.bw + x - u.x0] === 1;
      }
      if (any) above.add(upper.id);
    }
    out.set(lower.id, above);
  }
  return out;
}

/** Whether a paint hides what lies under it everywhere it draws. */
function opaque(p: Paint): boolean {
  return p.kind === 'solid' ? p.opacity === 1 : p.kind === 'gradient' && p.gradient.stops.every((s) => s.opacity === 1);
}

describe('repainting the test logos', { timeout: 900_000 }, () => {
  const ids = fixtureIds();

  test.each(ids)("%s: every shape the colour target judges meets it, but those a glow lies over", async (id) => {
    const { doc } = repaint(id);
    const { repainted } = await measured(id);
    const judged = repainted.shapes.filter((s) => s.colorJudged);
    expect(judged.length).toBeGreaterThan(0);
    for (const s of judged) {
      expect(s.colorPass, `shape ${s.labelId}: ${s.color ? `${s.color.mean.toFixed(2)} / ${s.color.p95.toFixed(2)}` : 'nothing compared'}`).toBe(true);
    }
    // Only the shapes under a glow, and those the manifest marks as complex shading, are left out.
    const { manifest } = separation(id);
    const left = new Set([...glowLabels(doc), ...manifest.shapes.filter((s) => s.paint === 'complex-shading').map((s) => labelAt(doc, s.points[0]!))]);
    expect(repainted.shapes.filter((s) => !s.colorJudged && !left.has(s.labelId) && !complexLabels(doc).has(s.labelId)).map((s) => s.labelId)).toEqual([]);
  });

  test("the knot's four bands the manifest leaves undetermined each meet the whole colour target, as repainting fits them", async () => {
    const id = 'concept-b-knot';
    const { doc } = repaint(id);
    const { repainted } = await measured(id);
    const { manifest } = separation(id);
    const undetermined = manifest.shapes.filter((s) => s.paint === 'undetermined');
    expect(undetermined.map((s) => s.id).sort()).toEqual(['arm-top', 'loop-bottom-left', 'loop-bottom-right', 'loop-top-left']);
    for (const s of undetermined) {
      const label = labelAt(doc, s.points[0]!);
      expect(complexLabels(doc).has(label), `${s.id} flagged`).toBe(false);
      expect(repainted.shapes.find((r) => r.labelId === label)!.colorPass, s.id).toBe(true);
    }
  });

  test.each(ids)('%s: each shape a shading-order warning names is read as shading and painted opaque; no other is read so', (id) => {
    const { doc, out } = repaint(id);
    const warned = new Set((separationLabels(doc).warnings ?? []).flatMap((w) => (w.kind === 'shading-order' ? w.labelIds : [])));
    for (const r of out.shapes) {
      const shape = doc.shapes.find((s) => s.id === r.shapeId)!;
      expect(r.reading === 'shading', `shape ${r.labelId}`).toBe(warned.has(r.labelId));
      if (warned.has(r.labelId)) expect(opaque(shape.paint), `shape ${r.labelId}'s paint`).toBe(true);
    }
  });

  test("the knot's seven bands are read as shading; its star, named in no warning, is not", () => {
    const id = 'concept-b-knot';
    const { doc, out } = repaint(id);
    const { manifest } = separation(id);
    for (const s of manifest.shapes) {
      const r = out.shapes.find((q) => q.shapeId === fittedShape(doc, manifest, s.id).id)!;
      expect(r.reading === 'shading', s.id).toBe(s.id !== 'star');
    }
  });

  test('the lotus flame, which no shape carries on under, fades out: its paint runs from opaque to transparent', () => {
    const id = 'concept-a-lotus';
    const { doc, out } = repaint(id);
    const flame = fittedShape(doc, separation(id).manifest, 'flame');
    expect(out.shapes.find((r) => r.shapeId === flame.id)!.reading).toBe('fading');
    const p = flame.paint;
    if (p.kind !== 'gradient') throw new Error('The flame should be painted with a gradient');
    const opacities = p.gradient.stops.map((s) => s.opacity);
    expect(Math.max(...opacities)).toBe(1);
    expect(Math.min(...opacities)).toBe(0);
  });

  test.each(ids)('%s: complex shading is flagged where the closest 2–3 stop fill misses the 95th percentile cap, and nowhere the manifest marks solid or a simple fade', (id) => {
    const { doc, out } = repaint(id);
    const { manifest } = separation(id);
    const complex = out.shapes.filter((r) => r.kind === 'complex');
    expect([...complexLabels(doc)].sort()).toEqual(complex.map((r) => r.labelId).sort());
    const region = doc.regions.find((r) => r.flags.includes(REPAINT.COMPLEX));
    expect(region?.shapeIds ?? []).toEqual(complex.map((r) => r.shapeId));
    for (const r of complex) {
      // Its closest fill: no other has a lower 95th percentile, and it is a gradient of 2 or 3 stops.
      expect(r.p95).toBe(Math.min(...r.candidates.map((c) => c.p95)));
      const paint = doc.shapes.find((s) => s.id === r.shapeId)!.paint;
      expect(paint.kind).toBe('gradient');
      if (paint.kind === 'gradient') expect([2, 3]).toContain(paint.gradient.stops.length);
    }
    for (const s of manifest.shapes.filter((q) => q.paint === 'solid' || q.paint === 'simple-fade')) {
      expect(complexLabels(doc).has(labelAt(doc, s.points[0]!)), s.id).toBe(false);
    }
  });

  test("the knot's hook-right is flagged as complex shading", () => {
    const id = 'concept-b-knot';
    const { doc } = repaint(id);
    expect([...complexLabels(doc)]).toEqual([fittedShape(doc, separation(id).manifest, 'hook-right').labelId]);
  });

  test.each(ids)('%s: every shape keeps its outline, id, order, label and flat colour, and the layers, gradients and regions other than complex shading stay', (id) => {
    const { fitted, doc } = repaint(id);
    expect(validateDocument(doc)).toEqual([]);
    expect(doc.shapes.map((s) => [s.id, s.order, s.labelId, s.flat, s.geometry])).toEqual(fitted.shapes.map((s) => [s.id, s.order, s.labelId, s.flat, s.geometry]));
    expect(doc.layers.length).toBe(fitted.layers.length);
    doc.layers.forEach((l, i) => expect(l).toBe(fitted.layers[i]));
    expect(doc.gradients).toEqual(fitted.gradients);
    expect(doc.regions.filter((r) => !r.flags.includes(REPAINT.COMPLEX))).toEqual(fitted.regions);
  });

  test.each(ids)("%s: the flat version has one opaque colour per shape, phase 2's, and no gradient", (id) => {
    const { doc } = repaint(id);
    const flat = flatVersion(doc);
    const paints = separationLabels(doc).paints!;
    expect(flat.gradients).toEqual([]);
    for (const s of flat.shapes) {
      expect(s.paint.kind).toBe('solid');
      if (s.paint.kind === 'solid') expect(s.paint.opacity).toBe(1);
      expect(s.paint).toEqual(paints.find((p) => p.labelId === s.labelId)!.flat);
    }
  });

  test.each(ids)("%s: measured against the original, still within phase 4's overlay: within half a point of the map drawn pixel for pixel, every shape judged by IoU at 0.98", async (id) => {
    const { repainted: t, pixels: p } = await measured(id);
    expect(t.edges.within2Share, 'edges within 2 px').toBeGreaterThanOrEqual(p.edges.within2Share - FIT_BEHIND);
    expect(t.edges.within4Share, 'edges within 4 px').toBeGreaterThanOrEqual(p.edges.within4Share - FIT_BEHIND);
    expect(t.falseEdges.share, 'false edges').toBeLessThanOrEqual(p.falseEdges.share + FIT_BEHIND);
    for (const s of t.shapes.filter((q) => q.iouJudged)) expect(s.iou, `shape ${s.labelId}`).toBeGreaterThanOrEqual(0.98);
    expect(t.unmatchedElements).toEqual([]);
  });

  test.each(TRACE_MEETS_TARGET)("%s: still the umbrella's whole overlay target", async (id) => {
    const { repainted: t } = await measured(id);
    expect({ edges: t.edges.pass, falseEdges: t.falseEdges.pass, shapes: t.shapes.every((s) => s.iouPass !== false) }).toEqual({ edges: true, falseEdges: true, shapes: true });
  });

  test.each(ids)(`%s: with every shape's paint made opaque, no pixel lying wholly inside the logo shows more than ${INSIDE_SEAM * 100}% background at ${SEAM_SIZES.join(', ')} px; near where three regions meet, no more than ${JUNCTION_SEAM * 100}%`, async (id) => {
    const { stack, doc } = repaint(id);
    const labels = separationLabels(doc);
    const shut = opaquePaint(doc);
    for (const size of SEAM_SIZES) {
      const seam = await seamsInside(shut, labels, size, rasterizer, withPaintOf(stack.cut, shut));
      expect(seam.worst, `${size} px (${seam.judged} pixels judged)`).toBeLessThanOrEqual(INSIDE_SEAM);
      expect(seam.worstNearJunctions, `${size} px near junctions (${seam.nearJunctions} pixels judged)`).toBeLessThanOrEqual(JUNCTION_SEAM);
    }
  });

  test.each(ids.filter((id) => id !== 'concept-c-kansei'))(`%s: in the new paint, along shared boundaries at ${TAB_SIZES.join(' and ')} px, neither less nor more covered than drawn finely by over ${BOUNDARY_SEAM * 100}%`, async (id) => {
    const { doc } = repaint(id);
    const labels = separationLabels(doc);
    for (const size of TAB_SIZES) {
      const seam = (await seamsAlongBoundaries(doc, labels, size, rasterizer))!;
      expect(Math.abs(seam.mean), `${size} px: ${(seam.mean * 100).toFixed(2)}%`).toBeLessThanOrEqual(BOUNDARY_SEAM);
    }
  });

  test.each(ids)('%s: every shape a continuation lies under is painted opaque', (id) => {
    const { stack, doc } = repaint(id);
    for (const [lower, uppers] of continuationsUnder(stack)) {
      for (const upper of uppers) expect(opaque(doc.shapes.find((s) => s.id === upper)!.paint), `${upper}, over ${lower}'s continuations`).toBe(true);
    }
  });

  // As #6 checks it: each continuation drawn as a shape of its own just above
  // its shape, over the stretch of the shape's outline it starts inside. A
  // shape that fades out would show there drawn twice, which the logo, its
  // continuations one outline with it, never does; so the shapes that carry
  // on under others are drawn opaque, and the shapes above them in their
  // new paint, which the test above finds opaque.
  test.each(ids)(`%s: in the new paint, the continuations stay hidden, within ${HIDDEN} in 255 at ${SEAM_SIZES.join(', ')} px, and tint a far edge by no more than ${TINT} in 255 at ${TINT_SIZES.join(', ')} px`, async (id) => {
    const { stack, doc } = repaint(id);
    const labels = separationLabels(doc);
    const painted = opaquePaint(doc, new Set(continuationsUnder(stack).keys()));
    const pieces = withPaintOf(stack.pieces, painted);
    const cut = withPaintOf(stack.cut, painted);
    for (const [sizes, limit] of [[SEAM_SIZES, HIDDEN], [TINT_SIZES, TINT]] as const) {
      for (const size of sizes) {
        const h = await continuationsShow(pieces, cut, labels, size, rasterizer);
        expect(h.worst, `${size} px${h.at ? ` at (${h.at.x.toFixed(0)}, ${h.at.y.toFixed(0)})` : ''}`).toBeLessThanOrEqual(limit);
      }
    }
  });

  test.each(ids)('%s: the repainted logo reads back exactly from its SVG form', (id) => {
    const { doc } = repaint(id);
    const { document, warnings } = svgToDocument(documentToSvg(doc));
    expect(warnings).toEqual([]);
    expect(digest(document)).toStrictEqual(digest(doc));
  });

  test("repainting is a step that replays, labelled with the shapes it repainted: the knot's", () => {
    const id = 'concept-b-knot';
    const { fitted, doc } = repaint(id);
    const steps = new StepRegistry().register(repaintStep);
    const out = steps.apply('repaint', {}, fitted, `${id}-repainted-again`);
    expect(digest({ ...out.document, version: doc.version })).toStrictEqual(digest(doc));
    expect(digest(steps.replay(out.step, fitted))).toStrictEqual(digest(out.document));
    expect(steps.label(out.step.kind, out.step.params, out.document)).toBe(`Repainted ${doc.shapes.length} shapes`);
  });

  test.each(ids)(`%s: repainting takes at most ${REPAINT_TIME_SHARE * 100}% of the time separating takes`, (id) => {
    expect(repaint(id).ms).toBeLessThanOrEqual(REPAINT_TIME_SHARE * separation(id).ms);
  });
});
