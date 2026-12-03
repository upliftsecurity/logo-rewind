// Stacking the test logos (#6, "Done when", pull request 2): each separated
// and corrected as phase 2's tests do, traced as phase 3's do, then fitted
// and stacked, drawn with no background: no line of background inside the
// logo, none at tab sizes, the continuations hidden, and between the sizes
// they are hidden at, no more than a faint tint on a far edge.
import { NodeRasterizer, loadTracer } from '@logo-rewind/raster-node';
import { describe, expect, test } from 'vitest';
import { fitAndStack, seamsAlongBoundaries, seamsInside, traceStep, type FitAndStack, type LogoDocument } from '@logo-rewind/engine';
import { fixtureIds } from '../src/node.ts';
import { separationLabels } from '../src/separation.ts';
import { BOUNDARY_SEAM, HIDDEN, INSIDE_SEAM, JUNCTION_SEAM, SEAM_SIZES, TINT, TINT_SIZES, TAB_SIZES, continuationsShow, sameRegion } from '../src/stack.ts';
import { corrected } from './separated.ts';

const rasterizer = new NodeRasterizer();
const tracer = loadTracer();

const stacked = new Map<string, FitAndStack>();
function stack(id: string): FitAndStack {
  let s = stacked.get(id);
  if (!s) {
    s = fitAndStack({ ...traceStep(tracer).run(corrected(id), {}), version: `${id}-traced` });
    stacked.set(id, s);
  }
  return s;
}

/** Fixtures whose shapes share boundaries: Kansei's touch nowhere. */
const SHARING = fixtureIds().filter((id) => id !== 'concept-c-kansei');

describe('stacking the test logos', { timeout: 900_000 }, () => {
  const ids = fixtureIds();

  test.each(ids)('%s: every continuation is drawn, and the stacked shapes are the cut shapes with their continuations', (id) => {
    const s = stack(id);
    expect(s.notes).toEqual([]);
    for (const shape of s.pieces.shapes.filter((p) => p.id.endsWith('-continuations'))) {
      const own = shape.id.slice(0, -'-continuations'.length);
      expect(sameRegion(s.stacked, s.cut, s.pieces, own), own).toEqual([]);
    }
  });

  test.each(ids)(`%s: no pixel lying wholly inside the logo shows more than ${INSIDE_SEAM * 100}% background, at ${SEAM_SIZES.join(', ')} px; near where three regions meet, no more than ${JUNCTION_SEAM * 100}%`, async (id) => {
    const s = stack(id);
    const labels = separationLabels(s.stacked);
    for (const size of SEAM_SIZES) {
      const seam = await seamsInside(s.stacked, labels, size, rasterizer, s.cut);
      expect(seam.worst, `${size} px (${seam.judged} pixels judged)`).toBeLessThanOrEqual(INSIDE_SEAM);
      expect(seam.worstNearJunctions, `${size} px near junctions (${seam.nearJunctions} pixels judged)`).toBeLessThanOrEqual(JUNCTION_SEAM);
    }
  });

  test.each(SHARING)(`%s: along shared boundaries at ${TAB_SIZES.join(' and ')} px, neither less nor more covered than drawn finely by over ${BOUNDARY_SEAM * 100}%`, async (id) => {
    const s = stack(id);
    const labels = separationLabels(s.stacked);
    for (const size of TAB_SIZES) {
      const seam = (await seamsAlongBoundaries(s.stacked, labels, size, rasterizer))!;
      expect(Math.abs(seam.mean), `${size} px: ${(seam.mean * 100).toFixed(2)}%`).toBeLessThanOrEqual(BOUNDARY_SEAM);
    }
  });

  test.each(ids)(`%s: the continuations stay hidden, within ${HIDDEN} in 255 of the cut shapes beyond a pixel of a shared boundary, at ${SEAM_SIZES.join(', ')} px`, async (id) => {
    const s = stack(id);
    const labels = separationLabels(s.stacked);
    for (const size of SEAM_SIZES) {
      const h = await continuationsShow(s.pieces, s.cut, labels, size, rasterizer);
      expect(h.worst, `${size} px${h.at ? ` at (${h.at.x.toFixed(0)}, ${h.at.y.toFixed(0)})` : ''}`).toBeLessThanOrEqual(HIDDEN);
    }
  });

  test.each(ids)(`%s: between those sizes, at ${TINT_SIZES.join(', ')} px, a continuation tints a far edge by no more than ${TINT} in 255`, async (id) => {
    const s = stack(id);
    const labels = separationLabels(s.stacked);
    for (const size of TINT_SIZES) {
      const h = await continuationsShow(s.pieces, s.cut, labels, size, rasterizer);
      expect(h.worst, `${size} px${h.at ? ` at (${h.at.x.toFixed(0)}, ${h.at.y.toFixed(0)})` : ''}`).toBeLessThanOrEqual(TINT);
    }
  });

  test('cut at their shared boundaries, the shapes leave the lines of background these checks find', async () => {
    const lotus = stack('concept-a-lotus');
    const labels = separationLabels(lotus.cut);
    expect((await seamsInside(lotus.cut, labels, 512, rasterizer)).worst).toBeGreaterThan(INSIDE_SEAM);
    expect((await seamsAlongBoundaries(lotus.cut, labels, 16, rasterizer, { placements: 32 }))!.mean).toBeLessThan(-BOUNDARY_SEAM);
  });

  test('a continuation that shows past the shape above it is found', async () => {
    const orbit = stack('concept-e-kansei-orbit');
    // The K's continuations, moved 40 px along the orbit's band so they stick out of it.
    const moved: LogoDocument = {
      ...orbit.pieces,
      shapes: orbit.pieces.shapes.map((s) =>
        s.id.endsWith('-continuations') && s.geometry.kind === 'path'
          ? { ...s, geometry: { ...s.geometry, contours: s.geometry.contours.map((c) => ({ ...c, start: { x: c.start.x + 40, y: c.start.y }, segments: c.segments.map((g) => shift(g, 40)) })) } }
          : s,
      ),
    };
    expect((await continuationsShow(moved, orbit.cut, separationLabels(orbit.cut), 512, rasterizer)).worst).toBeGreaterThan(HIDDEN);
  });
});

function shift<T extends { to: { x: number; y: number } }>(seg: T, dx: number): T {
  const out = { ...seg, to: { x: seg.to.x + dx, y: seg.to.y } } as T & { c1?: { x: number; y: number }; c2?: { x: number; y: number } };
  if (out.c1) out.c1 = { x: out.c1.x + dx, y: out.c1.y };
  if (out.c2) out.c2 = { x: out.c2.x + dx, y: out.c2.y };
  return out;
}
