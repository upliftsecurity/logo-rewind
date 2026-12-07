// The original's straight runs and circles (#11): its hard-edge centre lines
// chained, runs and circles found on them by real geometry's rules, and each
// one the separation's map lacks checked on the result directly.
import { describe, expect, it } from 'vitest';
import { checkRealGeometry, frameFromLabels, type LogoDocument, type Point } from '@logo-rewind/engine';
import { carryOn, chainPixels, edgeFeatures, matchFeatures, sameCircle } from '../src/edge-features.ts';
import { WHITE, drawLabels, drawOriginal, logo, rect, ring, shape, solid } from './helpers.ts';

/** A mask w × h with the listed pixels set. */
function mask(w: number, h: number, pixels: [number, number][]): Uint8Array {
  const m = new Uint8Array(w * h);
  for (const [x, y] of pixels) m[y * w + x] = 1;
  return m;
}

describe('chaining centre lines', () => {
  it('chains a loop with no junction as one closed path, and a line end to end', () => {
    const square: [number, number][] = [];
    for (let k = 0; k < 6; k++) square.push([2 + k, 2], [2 + k, 7], [2, 2 + k], [7, 2 + k]);
    const loops = chainPixels(mask(10, 10, square), 10, 10);
    expect(loops).toHaveLength(1);
    expect(loops[0]!.closed).toBe(true);
    expect(loops[0]!.path).toHaveLength(20);
    // A diagonal step joins at a corner only where no side neighbour already does.
    const line = chainPixels(mask(10, 10, [[1, 1], [2, 1], [3, 2], [4, 2], [5, 3]]), 10, 10);
    expect(line).toEqual([{ path: [11, 12, 23, 24, 35], closed: false }]);
  });

  it('splits at a junction, then carries a straight line on through it', () => {
    const w = 21;
    const pixels: [number, number][] = [];
    for (let x = 0; x < 21; x++) pixels.push([x, 10]);
    for (let y = 0; y < 10; y++) pixels.push([10, y]);
    const paths = chainPixels(mask(w, 21, pixels), w, 21);
    expect(paths).toHaveLength(3);
    const at = (i: number): Point => ({ x: i % w, y: Math.floor(i / w) });
    const lines = carryOn(paths.map((p) => ({ pts: p.path.map(at), closed: p.closed, ends: [p.path[0]!, p.path[p.path.length - 1]!] as [number, number] })));
    const lengths = lines.map((l) => l.pts.length).sort((a, b) => a - b);
    // The bar runs on through the junction; the stem stops at it.
    expect(lengths).toEqual([11, 21]);
    const bar = lines.find((l) => l.pts.length === 21)!;
    expect(bar.pts.every((p) => p.y === 10)).toBe(true);
  });
});

/** A square and a ring, 1,300 px across: the logo spans 1,050 px, so its map keeps to the label contract. */
function reference(sides = 0) {
  return logo(1300, [shape('square', 1, rect(100, 100, 500, 500), solid(20, 40, 120), 1), shape('ring', 2, ring(900, 350, 250, 180, sides), solid(200, 60, 20), 2)]);
}

describe("the original's runs and circles", { timeout: 120_000 }, () => {
  it("finds the square's four sides and the ring's two circles, as real geometry does on the map", async () => {
    const doc = reference();
    const [original, labels] = await Promise.all([drawOriginal(doc), drawLabels(doc)]);
    const found = edgeFeatures(frameFromLabels(labels), original, [WHITE]);
    expect(found.runs).toHaveLength(4);
    for (const r of found.runs) expect(r.length).toBeGreaterThan(450);
    const onMap = checkRealGeometry(doc, labels).circles;
    expect(found.circles).toHaveLength(2);
    for (const c of found.circles) expect(onMap.some((m) => sameCircle(c, m))).toBe(true);
    const match = matchFeatures(found, checkRealGeometry(doc, labels), doc, labels);
    expect({ unfound: match.unfound, missed: match.missed }).toEqual({ unfound: 0, missed: 0 });
  });

  it("finds a keyhole's round end along the original's edges, as real geometry does on the map", async () => {
    // A circle of radius 300 with a slot 240 px wide running down from it, sharp where they join.
    const [cx, cy, r, half] = [650, 450, 300, 120];
    const join = cy + Math.sqrt(r * r - half * half);
    const doc: LogoDocument = logo(1300, [
      shape(
        'keyhole',
        1,
        {
          kind: 'path',
          fillRule: 'nonzero',
          contours: [
            {
              start: { x: cx + half, y: join },
              segments: [
                { kind: 'arc', rx: r, ry: r, rotation: 0, largeArc: true, sweep: false, to: { x: cx - half, y: join } },
                { kind: 'line', to: { x: cx - half, y: 1200 } },
                { kind: 'line', to: { x: cx + half, y: 1200 } },
              ],
              closed: true,
            },
          ],
        },
        solid(20, 40, 120),
        1,
      ),
    ]);
    const [original, labels] = await Promise.all([drawOriginal(doc), drawLabels(doc)]);
    const found = edgeFeatures(frameFromLabels(labels), original, [WHITE]);
    expect(found.circles).toHaveLength(1);
    const part = found.circles[0]!;
    if (!('turn' in part)) throw new Error('Expected a round part, not a whole circle');
    // The slot takes 2 asin(120 / 300) = 47 degrees of the circle.
    expect(Math.abs((Math.abs(part.turn) * 180) / Math.PI - 312.8)).toBeLessThan(2);
    const onMap = checkRealGeometry(doc, labels);
    expect(onMap.circles.filter((m) => m.sweep < 360 && sameCircle(part, m))).toHaveLength(1);
    expect(matchFeatures(found, onMap, doc, labels)).toMatchObject({ unfound: 0, missed: 0 });
  });

  // A stroke w px wide, as a letter's stem, its square end's corners rounded rc px as a soft image rounds them; 25 px
  // above its end an arm 34 px thick leaves its right side square. Its end is half a circle at most, so no round part.
  it.each([
    { w: 20, rc: 7 },
    { w: 22, rc: 5 },
    { w: 24, rc: 3 },
  ])("finds no round part at a stroke's square end, $w px wide, its corners rounded $rc px", async ({ w, rc }) => {
    const [x0, bottom, h, arm] = [200, 1180, 25, 34];
    const line = (x: number, y: number) => ({ kind: 'line' as const, to: { x, y } });
    const corner = (x: number, y: number) => ({ kind: 'arc' as const, rx: rc, ry: rc, rotation: 0, largeArc: false, sweep: false, to: { x, y } });
    const stem = [line(x0, bottom - rc), corner(x0 + rc, bottom), line(x0 + w - rc, bottom), corner(x0 + w, bottom - rc), line(x0 + w, bottom - h)];
    const side = [line(x0 + w + 600, bottom - h), line(x0 + w + 600, bottom - h - arm), line(x0 + w, bottom - h - arm), line(x0 + w, 100)];
    const doc: LogoDocument = logo(1300, [
      shape('k', 1, { kind: 'path', fillRule: 'nonzero', contours: [{ start: { x: x0, y: 100 }, segments: [...stem, ...side], closed: true }] }, solid(20, 40, 120), 1),
      shape('dot', 2, rect(1150, 100, 40, 40), solid(20, 40, 120), 2),
    ]);
    const [original, labels] = await Promise.all([drawOriginal(doc), drawLabels(doc)]);
    expect(edgeFeatures(frameFromLabels(labels), original, [WHITE]).circles).toEqual([]);
    expect(checkRealGeometry(doc, labels).circles).toEqual([]);
  });

  it('checks on the result a circle the map lacks: drawn with arcs it passes, drawn with lines it is missed', async () => {
    const exact = reference();
    // The map's ring is a 12-sided polygon, 5 px off round: real geometry finds no circle on it.
    const coarse = reference(12);
    const [original, labels] = await Promise.all([drawOriginal(exact), drawLabels(coarse)]);
    const found = edgeFeatures(frameFromLabels(labels), original, [WHITE]);
    expect(checkRealGeometry(exact, labels).circles).toEqual([]);
    const drawnRound = matchFeatures(found, checkRealGeometry(exact, labels), exact, labels);
    expect(drawnRound.circles.map((c) => [c.found, c.drawn])).toEqual([
      [false, true],
      [false, true],
    ]);
    expect(drawnRound.missed).toBe(0);
    const drawnFlat = matchFeatures(found, checkRealGeometry(coarse, labels), coarse, labels);
    expect(drawnFlat.circles.map((c) => c.drawn)).toEqual([false, false]);
    expect(drawnFlat.missed).toBe(2);
  });
});
