// The evaluation run end to end on a test logo (#11): v1 with no help, every
// automatic target scored, and the owner's material written. Kansei's wordmark K comes out of
// separation in two pieces without the correction the fixtures' tests make,
// which the check against the notes reports. On made-up logos, a noted
// circle drawn a little out of round counts where v1 offers to make it one
// exact circle, one a cross cuts into four arcs is found from them, and each
// noted circle is matched with the circle found nearest it.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findSuggestions, type Geometry } from '@logo-rewind/engine';
import { loadFixture } from '@logo-rewind/fixtures/node';
import { labelAt } from '@logo-rewind/fixtures';
import { NodeRasterizer, loadTracer } from '@logo-rewind/raster-node';
import { V1_STEPS, colourJudgedLabels, detail, prepare, runV1, score, smallSizeMaterial, summaryTable, type EvaluationManifest } from '../src/index.ts';
import { contours, drawOriginal, logo, polar, shape, solid, window } from './helpers.ts';

const rasterizer = new NodeRasterizer();
const tracer = loadTracer();
const id = 'concept-c-kansei';
const fixture = loadFixture(id);
const manifest: EvaluationManifest = {
  ...fixture.manifest,
  circles: [{ id: 'i-dot', shape: 'letter-i-dot', description: "The i's dot.", centre: [502, 392], radius: 11 }],
};
const run = runV1(fixture.image, id, tracer);
const prepared = prepare({ separated: run.after.separate, manifest });
const scored = score(run.after.repaint, prepared, rasterizer, tracer);
const out = mkdtempSync(join(tmpdir(), 'evaluate-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('the evaluation on a test logo', { timeout: 900_000 }, () => {
  it("runs the app's four steps on the opened image, in order", () => {
    expect(V1_STEPS).toEqual(['separate', 'trace', 'fit', 'repaint']);
    expect(V1_STEPS.map((k) => run.after[k].version)).toEqual(V1_STEPS.map((k) => `${id}-${k}`));
    expect(run.after.repaint.shapes.length).toBeGreaterThan(0);
    expect(run.after.repaint.shapes.every((s) => s.labelId !== undefined)).toBe(true);
  });

  it('scores every automatic target, and the scorecard names each', async () => {
    const s = await scored;
    expect(Object.keys(s.verdicts).sort()).toEqual(['colour', 'edges', 'falseEdges', 'points', 'realGeometry', 'shapes']);
    expect(s.report.points.baseline).toBeGreaterThan(0);
    expect(s.verdicts.points).toBe(true);
    // The notes call every shape solid or a simple fade, so every label is judged for colour.
    expect(s.colour.judged.length).toBe(prepared.labels.paints!.length);
    expect(s.colour).toMatchObject({ undetermined: [], leftOut: [] });
    expect(s.labelSize.enlarged).toBe(1);
    const card = `${summaryTable([{ id, score: s }])}\n${detail({ id, score: s })}`;
    for (const target of ['Points', 'Real geometry', 'Shapes', 'Edges', 'False edges', 'Colour']) expect(card).toContain(target);
  });

  it('judges colour on every label but complex shading in the notes, and reports undetermined and unclaimed ones', () => {
    const labelOf = (shape: string) => prepared.labels.paints!.find((p) => p.labelId === labelAt(run.after.separate, manifest.shapes.find((x) => x.id === shape)!.points[0]!))!.labelId;
    const notes = (paint: Record<string, 'complex-shading' | 'undetermined'>, drop: string[] = []): EvaluationManifest => ({
      ...manifest,
      shapes: manifest.shapes.filter((x) => !drop.includes(x.id)).map((x) => (paint[x.id] ? { ...x, paint: paint[x.id]!, paintNote: 'For the test.' } : x)),
    });
    const c = colourJudgedLabels({ separated: run.after.separate, manifest: notes({ 'mark-stem': 'complex-shading', 'letter-a': 'undetermined' }, ['letter-n']) });
    expect(c.leftOut).toEqual([{ label: labelOf('mark-stem'), reason: 'the notes call its shape complex shading' }]);
    expect(c.judged).not.toContain(labelOf('mark-stem'));
    expect(c.undetermined).toEqual([labelOf('letter-a')]);
    expect(c.unclaimed).toEqual([labelOf('letter-n')]);
    expect(c.judged).toEqual(expect.arrayContaining([labelOf('letter-a'), labelOf('letter-n')]));
  });

  it("reports the wordmark K split in two, and finds and checks the i's dot the notes list", async () => {
    const s = await scored;
    const k = s.separation.shapes.find((x) => x.shape === 'letter-K')!;
    expect(k).toMatchObject({ pieces: 2, joinedWith: [], droppedPoints: [], fails: false });
    expect(s.separation.pass).toBe(true);
    expect(s.notedCircles).toEqual([expect.objectContaining({ id: 'i-dot', status: 'found-on-map', pass: true })]);
    // Frame positions map back to the image's pixels: the noted centre is the middle of pixel (502, 392).
    const { noted } = s.notedCircles[0]!;
    expect(noted.cx * s.toImage.scale + s.toImage.x).toBeCloseTo(502.5, 6);
    expect(noted.cy * s.toImage.scale + s.toImage.y).toBeCloseTo(392.5, 6);
  });

  it("draws every straight run as one line: on the map, the K's stem among them, where its arm's point touches it, and the one on the original's edges that the map's run search passes over", async () => {
    const s = await scored;
    expect(s.report.realGeometry.straightRuns.length).toBeGreaterThan(0);
    expect(s.report.realGeometry.straightRuns.filter((r) => !r.pass)).toEqual([]);
    expect(s.features.runs.filter((r) => !r.found).map((r) => r.drawn)).toEqual([true]);
  });

  it("writes the owner's material: the small-size views with their warnings", async () => {
    const views = await smallSizeMaterial(run.after.repaint, id, join(out, 'small-sizes'), rasterizer);
    // 16 and 32 px, at 1x and 2x, on light and dark, in both versions.
    expect(views).toHaveLength(16);
    expect(new Set(views.map((v) => v.size))).toEqual(new Set([16, 32]));
    for (const v of views) expect(existsSync(join(out, 'small-sizes', v.file))).toBe(true);
    expect(readFileSync(join(out, 'small-sizes', 'index.html'), 'utf8')).toContain('readable at 16 px and at 32 px');
  });
});

describe('a noted circle drawn a little out of round, on a made-up logo', { timeout: 300_000 }, () => {
  // Four discs on white, 1254 px square as the held-out logos are, each noted as a circle: one exact; one out of
  // round, an oval's swing of 3 px with a 1 px three-lobed wobble on it; a ring whose two edges are out of round so;
  // and one drawn 21% longer than high, an ellipse rather than a circle.
  const wobbly = (r: number, swing: number, lobe: number) => (a: number) => r + swing * Math.cos(2 * a + 0.4) + lobe * Math.sin(3 * a);
  const S = 1254;
  const drawn = logo(S, [
    shape('exact', 1, { kind: 'circle', cx: 290, cy: 290, r: 170 }, solid(30, 60, 200)),
    shape('lopsided', 2, contours(polar(960, 290, wobbly(170, 3, 1))), solid(200, 40, 40)),
    shape('ring', 3, contours(polar(290, 960, wobbly(170, 2.6, 1.2)), polar(290, 960, wobbly(120, 2.6, 1.2))), solid(30, 150, 60)),
    shape('oval', 4, contours(polar(960, 960, (a) => 1 / Math.hypot(Math.cos(a) / 170, Math.sin(a) / 140))), solid(230, 140, 20)),
  ]);
  const noted = (id: string, x: number, y: number) => ({ id, paint: 'solid' as const, description: `The ${id} disc.`, points: [[x, y] as [number, number]] });
  const notes: EvaluationManifest = {
    id: 'made-up-rounds',
    width: S,
    height: S,
    background: '#ffffff',
    shapes: [noted('exact', 290, 290), noted('lopsided', 960, 290), noted('ring', 290, 815), noted('oval', 960, 960)],
    sharedGlows: [],
    hasLettering: false,
    relationships: [],
    traits: [],
    smallSizeProblems: null,
    circles: [
      { id: 'exact', shape: 'exact', description: 'A disc.', centre: [290, 290], radius: 170 },
      { id: 'lopsided', shape: 'lopsided', description: 'A disc, drawn a little out of round.', centre: [960, 290], radius: 170 },
      { id: 'ring-outer', shape: 'ring', description: "The ring's outer edge, drawn a little out of round.", centre: [290, 960], radius: 170 },
      { id: 'ring-inner', shape: 'ring', description: "The ring's inner edge, drawn a little out of round.", centre: [290, 960], radius: 120 },
      { id: 'oval', shape: 'oval', description: 'A disc, drawn 21% longer than high.', centre: [960, 960], radius: 155 },
    ],
  };
  const made = (async () => {
    const v1 = runV1((await drawOriginal(drawn)).image, notes.id, tracer);
    return { result: v1.after.repaint, separated: v1.after.separate, suggestions: findSuggestions(v1.after.repaint) };
  })();

  it('counts one as met where v1 offers to make its edge, or its ring, exact circles, and the scorecard says which', async () => {
    const { result, separated, suggestions } = await made;
    const s = await score(result, prepare({ separated, manifest: notes }), rasterizer, tracer, { suggestions });
    expect(s.notedCircles.map((c) => [c.id, c.status, c.pass])).toEqual([
      ['exact', 'found-on-map', true],
      ['lopsided', 'offered', true],
      ['ring-outer', 'offered', true],
      ['ring-inner', 'offered', true],
      // v1 draws it as an ellipse, and offers no circle for it: it stays a gap.
      ['oval', 'not-found', null],
    ]);
    const [, lopsided, outer, inner] = s.notedCircles;
    expect(lopsided!.suggestion!.id).toMatch(/^edge-/);
    // One suggestion makes both of the ring's edges circles of one centre.
    expect(outer!.suggestion!.id).toMatch(/^ring-/);
    expect(inner!.suggestion).toEqual(outer!.suggestion);
    // Further off a circle than #1's 2 px, which is why neither the map nor the original's edges find them.
    for (const c of [lopsided!, outer!]) expect(c.suggestion!.off).toBeGreaterThan(2);
    expect(s.verdicts.realGeometry).toBe(false);
    expect(summaryTable([{ id: notes.id, score: s }])).toContain('1 of 5 noted circles found and drawn with arcs, 3 offered as one exact circle');
    const card = detail({ id: notes.id, score: s });
    expect(card).toContain(`lopsided offered as one exact circle: no outline there lies within 2 px of a circle, whole, as a round part or cut into two to four arcs, and v1 offers to make its edge one, which lies within ${lopsided!.suggestion!.off.toFixed(1)} px of it (suggestion ${lopsided!.suggestion!.id})`);
    expect(card).toContain('oval **not found**: no outline there lies within 2 px of a circle, whole, as a round part or cut into two to four arcs, and v1 offers no exact circle for it');
  });

  it('meets the real-geometry target by those offers, and misses it without them', async () => {
    const { result, separated, suggestions } = await made;
    const prepared = prepare({ separated, manifest: { ...notes, circles: notes.circles.filter((c) => c.id !== 'oval') } });
    const offered = await score(result, prepared, rasterizer, tracer, { suggestions });
    const none = await score(result, prepared, rasterizer, tracer);
    expect([offered.offers, none.offers]).toEqual([true, false]);
    expect(offered.verdicts.realGeometry).toBe(true);
    expect(none.verdicts.realGeometry).toBe(false);
    expect(none.notedCircles.map((c) => c.status)).toEqual(['found-on-map', 'not-found', 'not-found', 'not-found']);
    // Scored without offers, its card says nothing of what v1 offers.
    const card = detail({ id: notes.id, score: none });
    expect(card).toContain('lopsided **not found**: no outline there lies within 2 px of a circle, whole, as a round part or cut into two to four arcs;');
    expect(card).not.toContain('v1 offers');
  });
});

describe('noted circles a cross cuts into arcs, or a thin ring holds close together, on a made-up logo', { timeout: 300_000 }, () => {
  // A round window, its inner circle cut into four openings by a cross 44 px wide, and a ring 20 px thick, round
  // inside and drawn out of round outside, as the out-of-round disc above is. Each edge is noted as a circle.
  const S = 1254;
  const wobbly = (a: number) => 170 + 3 * Math.cos(2 * a + 0.4) + Math.sin(3 * a);
  const drawn = logo(S, [
    shape('window', 1, window(330, 627, 230, 180, 22), solid(30, 110, 60)),
    shape('ring', 2, contours(polar(930, 627, wobbly), polar(930, 627, () => 150)), solid(200, 150, 30)),
  ]);
  const noted = (id: string, x: number, y: number) => ({ id, paint: 'solid' as const, description: `The ${id}.`, points: [[x, y] as [number, number]] });
  const notes: EvaluationManifest = {
    id: 'made-up-windows',
    width: S,
    height: S,
    background: '#ffffff',
    shapes: [noted('window', 330, 422), noted('ring', 930, 467)],
    sharedGlows: [],
    hasLettering: false,
    relationships: [],
    traits: [],
    smallSizeProblems: null,
    circles: [
      { id: 'window-outer', shape: 'window', description: "The window's outer edge.", centre: [330, 627], radius: 230 },
      { id: 'window-inner', shape: 'window', description: "The window's inner edge, its cross cutting it into four.", centre: [330, 627], radius: 180 },
      { id: 'ring-outer', shape: 'ring', description: "The ring's outer edge, drawn a little out of round.", centre: [930, 627], radius: 170 },
      { id: 'ring-inner', shape: 'ring', description: "The ring's inner edge.", centre: [930, 627], radius: 150 },
    ],
  };
  const made = (async () => {
    const v1 = runV1((await drawOriginal(drawn)).image, notes.id, tracer);
    const result = v1.after.repaint;
    const prepared = prepare({ separated: v1.after.separate, manifest: notes });
    return { result, prepared, scored: await score(result, prepared, rasterizer, tracer, { suggestions: findSuggestions(result) }) };
  })();

  it('finds the circle the cross cuts from its four arcs: met where v1 draws them as arcs of one circle, not met drawn with lines', async () => {
    const { result, prepared, scored: s } = await made;
    const inner = s.notedCircles.find((c) => c.id === 'window-inner')!;
    expect(inner).toMatchObject({ status: 'found-on-map', arcs: 4, pass: true });
    // Real geometry on the map finds the window's outer edge and the ring's inner one, but not this circle.
    expect(s.report.realGeometry.circles.some((c) => Math.abs(c.r - inner.noted.r) < 10)).toBe(false);
    expect(detail({ id: notes.id, score: s })).toContain('window-inner found on the separation, cut into 4 arcs, drawn with arcs');
    // The same result with each opening's arc drawn as a line: the openings are the contours with straight sides.
    const flat = structuredClone(result);
    for (const shape of flat.shapes) {
      if (shape.geometry.kind !== 'path') continue;
      for (const contour of shape.geometry.contours) {
        if (contour.segments.some((seg) => seg.kind === 'line')) contour.segments = contour.segments.map((seg) => (seg.kind === 'arc' ? { kind: 'line', to: seg.to } : seg));
      }
    }
    const drawnFlat = await score(flat, prepared, rasterizer, tracer);
    expect(drawnFlat.notedCircles.find((c) => c.id === 'window-inner')).toMatchObject({ status: 'found-on-map', arcs: 4, pass: false });
  });

  it("matches the ring's inner edge with its own circle, and its outer edge, which no circle is found for, with v1's offer to make the ring exact circles", async () => {
    const { scored: s } = await made;
    expect(s.notedCircles.map((c) => [c.id, c.status, c.pass])).toEqual([
      ['window-outer', 'found-on-map', true],
      ['window-inner', 'found-on-map', true],
      // Within a sixth of its radius and 4 px of the inner edge's circle, 20 px inside it; the inner edge, nearer, takes that circle.
      ['ring-outer', 'offered', true],
      ['ring-inner', 'found-on-map', true],
    ]);
    // One suggestion makes both of the ring's edges circles of one centre; the inner edge's circle, already matched, stands for no other.
    const outer = s.notedCircles.find((c) => c.id === 'ring-outer')!;
    expect(outer.suggestion!.id).toMatch(/^ring-/);
    expect(detail({ id: notes.id, score: s })).toContain(
      `ring-outer offered as one exact circle: no outline there lies within 2 px of a circle, whole, as a round part or cut into two to four arcs, but for ring-inner's circle, which lies nearer that one, and v1 offers to make its edge one, which lies within ${outer.suggestion!.off.toFixed(1)} px of it (suggestion ${outer.suggestion!.id})`,
    );
  });
});

describe('narrow wedges fanning out from one point, on a made-up logo', { timeout: 300_000 }, () => {
  // Seven wedges 13 to 23 degrees across meeting at one point at the logo's foot, where the background meets them all. The map
  // loses their narrow points there, and splits the point into several junctions joined by edges a few pixels long.
  const S = 1254;
  const at = (deg: number): [number, number] => [620 + 820 * Math.cos((deg * Math.PI) / 180), 1080 + 820 * Math.sin((deg * Math.PI) / 180)];
  const cuts = [205, 228, 241, 262, 279, 301, 318, 336];
  const paints = [solid(24, 44, 112), solid(244, 182, 44), solid(18, 150, 146), solid(232, 96, 72), solid(120, 50, 120), solid(244, 182, 44), solid(24, 44, 112)];
  const wedges = cuts.slice(0, -1).map((a, i) => ({ id: `w${i}`, pts: [[620, 1080], at(a), at(cuts[i + 1]!)] as [number, number][], paint: paints[i]! }));
  const drawn = logo(
    S,
    wedges.map((w, i) => shape(w.id, i + 1, { kind: 'path', fillRule: 'nonzero', contours: [{ start: { x: 620, y: 1080 }, segments: w.pts.slice(1).map(([x, y]) => ({ kind: 'line' as const, to: { x, y } })), closed: true }] }, w.paint)),
  );
  const middle = (pts: [number, number][]): [number, number] => [pts.reduce((s, p) => s + p[0], 0) / 3, pts.reduce((s, p) => s + p[1], 0) / 3];
  const notes: EvaluationManifest = {
    id: 'made-up-fan',
    width: S,
    height: S,
    background: '#ffffff',
    shapes: wedges.map((w) => ({ id: w.id, paint: 'solid' as const, description: `The wedge ${w.id}.`, points: [middle(w.pts)] })),
    sharedGlows: [],
    hasLettering: false,
    relationships: [],
    traits: [],
    smallSizeProblems: null,
    circles: [],
  };
  const made = (async () => {
    const v1 = runV1((await drawOriginal(drawn)).image, notes.id, tracer);
    return { v1, scored: await score(v1.after.repaint, prepare({ separated: v1.after.separate, manifest: notes }), rasterizer, tracer) };
  })();

  it('draws every straight run as one line, the wedges meeting at their one point', async () => {
    const { scored: s } = await made;
    expect(s.report.realGeometry.straightRuns).toHaveLength(16);
    expect(s.report.realGeometry.straightRuns.filter((r) => !r.pass)).toEqual([]);
  });

  it('carries the wedge under the two beside it on under them as one region from the point', async () => {
    const { v1 } = await made;
    // w2: the separation numbers it before w1 and w3, so it is painted below both and carries on under them.
    const label = labelAt(v1.after.separate, middle(wedges[2]!.pts));
    const g = v1.after.repaint.shapes.find((x) => x.labelId === label)!.geometry;
    expect(g.kind).toBe('path');
    if (g.kind === 'path') expect(g.contours).toHaveLength(1);
  });
});

describe('noted circles that squares touch, on a made-up logo', { timeout: 300_000 }, () => {
  // Two discs of radius 150, one exact and one out of round by a four-lobed wobble of 1.6 px, each with a 40 px square
  // either side whose side touches it at its middle. The map gives each square and its disc a boundary all along that
  // side, which is too short to be a straight run.
  const S = 1254;
  const wob = (a: number) => 150 + 1.6 * Math.sin(4 * a + 0.3);
  const square = (x: number, y: number): Geometry => ({ kind: 'rect', x, y, width: 40, height: 40, rotation: 0 });
  const drawn = logo(S, [
    shape('exact', 1, { kind: 'circle', cx: 330, cy: 627, r: 150 }, solid(200, 60, 50)),
    shape('wobbly', 2, contours(polar(924, 627, wob)), solid(40, 80, 190)),
    shape('a', 3, square(140, 607), solid(60, 160, 90)),
    shape('b', 4, square(480, 607), solid(60, 160, 90)),
    shape('c', 5, square(734, 607), solid(60, 160, 90)),
    shape('d', 6, square(1074, 607), solid(60, 160, 90)),
  ]);
  const noted = (id: string, x: number, y: number) => ({ id, paint: 'solid' as const, description: `The ${id} shape.`, points: [[x, y] as [number, number]] });
  const notes: EvaluationManifest = {
    id: 'made-up-touched',
    width: S,
    height: S,
    background: '#ffffff',
    shapes: [noted('exact', 330, 627), noted('wobbly', 924, 627), noted('a', 160, 627), noted('b', 500, 627), noted('c', 754, 627), noted('d', 1094, 627)],
    sharedGlows: [],
    hasLettering: false,
    relationships: [],
    traits: [],
    smallSizeProblems: null,
    circles: [
      { id: 'exact', shape: 'exact', description: 'A disc two squares touch.', centre: [330, 627], radius: 150 },
      { id: 'wobbly', shape: 'wobbly', description: 'A disc two squares touch, drawn a little out of round.', centre: [924, 627], radius: 150 },
    ],
  };
  const made = (async () => {
    const v1 = runV1((await drawOriginal(drawn)).image, notes.id, tracer);
    return { v1, scored: await score(v1.after.repaint, prepare({ separated: v1.after.separate, manifest: notes }), rasterizer, tracer, { suggestions: findSuggestions(v1.after.repaint) }) };
  })();

  it('draws each with arcs of one circle, the squares still meeting it, and meets the real-geometry target', async () => {
    const { v1, scored: s } = await made;
    expect(s.notedCircles.map((c) => [c.id, c.pass])).toEqual([
      ['exact', true],
      ['wobbly', true],
    ]);
    expect(s.verdicts).toMatchObject({ realGeometry: true, shapes: true, edges: true });
    // Each disc's own outline is arcs alone; its continuations under the squares are outlines of their own.
    for (const [x, y] of [[330, 627], [924, 627]] as const) {
      const g = v1.after.repaint.shapes.find((sh) => sh.labelId === labelAt(v1.after.separate, [x, y]))!.geometry;
      expect(g.kind === 'circle' || (g.kind === 'path' && g.contours[0]!.segments.every((seg) => seg.kind === 'arc'))).toBe(true);
    }
  });
});

describe("noted circles' round parts that the map takes just past 2 px, on a made-up logo", { timeout: 300_000 }, () => {
  // Two keyholes: a round head out of round by a lobed wobble of 1.2 px, within 2 px of its circle on the image, running on
  // into a slot that widens below it. The map's pixel steps take each head just past 2 px of its circle.
  const S = 1254;
  const keyhole = (cx: number, cy: number, r: number, half: number, foot: number, k: number): Geometry => {
    const a0 = Math.asin(half / r);
    const pts = Array.from({ length: 721 }, (_, i) => {
      const a = Math.PI / 2 + a0 + (2 * Math.PI - 2 * a0) * (i / 720);
      const rr = r + 1.2 * Math.sin(k * a + 0.3);
      return { x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) };
    });
    pts.push({ x: cx - half * 1.6, y: cy + foot }, { x: cx + half * 1.6, y: cy + foot });
    return { kind: 'path', fillRule: 'nonzero', contours: [{ start: pts[0]!, segments: pts.slice(1).map((p) => ({ kind: 'line' as const, to: p })), closed: true }] };
  };
  const drawn = logo(S, [shape('big', 1, keyhole(380, 450, 220, 70, 560, 3), solid(40, 60, 140)), shape('small', 2, keyhole(930, 520, 110, 36, 330, 5), solid(150, 50, 40))]);
  const noted = (id: string, x: number, y: number) => ({ id, paint: 'solid' as const, description: `The ${id} keyhole.`, points: [[x, y] as [number, number]] });
  const notes: EvaluationManifest = {
    id: 'made-up-keyholes',
    width: S,
    height: S,
    background: '#ffffff',
    shapes: [noted('big', 380, 450), noted('small', 930, 520)],
    sharedGlows: [],
    hasLettering: false,
    relationships: [],
    traits: [],
    smallSizeProblems: null,
    circles: [
      { id: 'big', shape: 'big', description: "The big keyhole's round head.", centre: [380, 450], radius: 220 },
      { id: 'small', shape: 'small', description: "The small keyhole's round head.", centre: [930, 520], radius: 110 },
    ],
  };
  const made = (async () => {
    const v1 = runV1((await drawOriginal(drawn)).image, notes.id, tracer);
    return score(v1.after.repaint, prepare({ separated: v1.after.separate, manifest: notes }), rasterizer, tracer, { suggestions: findSuggestions(v1.after.repaint) });
  })();

  it("draws each head as an arc, as the original's own edges find it, and meets the real-geometry target", async () => {
    const s = await made;
    expect(s.notedCircles.map((c) => [c.id, c.status, c.pass])).toEqual([
      ['big', 'found-on-original', true],
      ['small', 'found-on-original', true],
    ]);
    expect(s.verdicts).toMatchObject({ realGeometry: true, shapes: true, edges: true });
  });
});
