// The circles the notes list: a circle other parts cut into arcs, found from
// those arcs on the map's outlines and along the original's edges, and each
// noted circle paired with the found circle nearest it, one to one.
import { describe, expect, it } from 'vitest';
import { frameFromLabels, logoToFrame, type Geometry, type Point } from '@logo-rewind/engine';
import { edgeFeatures } from '../src/edge-features.ts';
import { cutCircles, mapOutlines, pairNearest } from '../src/noted-circles.ts';
import { WHITE, drawLabels, drawOriginal, logo, shape, solid, window } from './helpers.ts';

/** One shape on a logo 1,100 px square, and the cut circles found on its map and along its edges that a circle of radius r round its middle, noted, may be. */
async function cutOn(geometry: Geometry, r: number) {
  const doc = logo(1100, [shape('it', 1, geometry, solid(30, 110, 60), 1)]);
  const [original, labels] = await Promise.all([drawOriginal(doc), drawLabels(doc)]);
  const f = frameFromLabels(labels);
  const at = logoToFrame(f, { x: 550, y: 550 });
  const noted = { cx: at.x, cy: at.y, r: r * f.scale };
  return { noted, map: cutCircles(mapOutlines(labels), noted), original: cutCircles(edgeFeatures(f, original, [WHITE]).lines, noted) };
}

/** A ring from 400 to 510 px round the middle with a gap 60° wide: a C. */
function c(): Geometry {
  const at = (rad: number, deg: number): Point => ({ x: 550 + rad * Math.cos((deg * Math.PI) / 180), y: 550 + rad * Math.sin((deg * Math.PI) / 180) });
  const arc = (rad: number, sweep: boolean, to: Point) => ({ kind: 'arc' as const, rx: rad, ry: rad, rotation: 0, largeArc: true, sweep, to });
  return { kind: 'path', fillRule: 'nonzero', contours: [{ start: at(510, 30), segments: [arc(510, true, at(510, 330)), { kind: 'line', to: at(400, 330) }, arc(400, false, at(400, 30))], closed: true }] };
}

describe('a noted circle other parts cut into arcs', { timeout: 120_000 }, () => {
  // A window 1,020 px across, its inner circle of radius 400 cut by arms 80 px wide.
  it.each([
    { what: 'a cross cuts into four', spokes: 4 },
    { what: 'three arms cut into three', spokes: 3 },
    { what: 'a bar cuts in two', spokes: 2 },
  ])("is found where $what, on the map's outlines and along the original's edges", async ({ spokes }) => {
    const { noted, map, original } = await cutOn(window(550, 550, 510, 400, 40, spokes), 400);
    // Each arc goes round from one arm's side to the next's.
    const sweep = 360 - (spokes * 2 * Math.asin(40 / 400) * 180) / Math.PI;
    for (const found of [map, original]) {
      expect(found).toHaveLength(1);
      const [cut] = found;
      expect(cut!.arcs).toHaveLength(spokes);
      // Measured: centres within 0.07 px, radii within 0.13 px, the arcs' turn within 0.44°.
      expect(Math.hypot(cut!.cx - noted.cx, cut!.cy - noted.cy)).toBeLessThan(0.5);
      expect(Math.abs(cut!.r - noted.r)).toBeLessThan(0.5);
      const turn = (cut!.arcs.reduce((t, a) => t + Math.abs(a.turn), 0) * 180) / Math.PI;
      expect(Math.abs(turn - sweep)).toBeLessThan(1);
    }
  });

  it.each([
    { what: 'six arms cut it into more than four arcs', geometry: () => window(550, 550, 510, 400, 40, 6), r: 400 },
    { what: 'a cross so thick that its arcs go under half way round', geometry: () => window(550, 550, 510, 400, 180), r: 400 },
    { what: "its one gap cuts a C's outer edge once", geometry: c, r: 510 },
  ])('is not found where $what', async ({ geometry, r }) => {
    const { map, original } = await cutOn(geometry(), r);
    expect({ map, original }).toEqual({ map: [], original: [] });
  });
});

describe('pairing noted circles with found ones', () => {
  it('pairs each with the found circle nearest it, nearest pairs first, and lets no found circle stand for two', () => {
    // A thin ring's two edges, noted at radii 292 and 270; the circles found for them at 290 and 270.
    const noted = [
      { cx: 500, cy: 500, r: 292 },
      { cx: 500, cy: 500, r: 270 },
    ];
    const inner = { cx: 500.5, cy: 500, r: 270.4 };
    const outer = { cx: 500, cy: 499.6, r: 290.2 };
    // Whichever is found first, each edge's circle is its own: the inner one lies within the outer noted one's reach too.
    expect(pairNearest(noted, [inner, outer])).toEqual([outer, inner]);
    expect(pairNearest(noted, [outer, inner])).toEqual([outer, inner]);
    // With only the inner edge's found, the inner noted circle, nearer, takes it, in whichever order the notes list them.
    expect(pairNearest(noted, [inner])).toEqual([undefined, inner]);
    expect(pairNearest([...noted].reverse(), [inner])).toEqual([inner, undefined]);
    // A found circle beyond a sixth of the radius and 4 px stands for neither.
    expect(pairNearest(noted, [{ cx: 500, cy: 500, r: 220 }])).toEqual([undefined, undefined]);
  });
});
