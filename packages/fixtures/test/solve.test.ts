// Accepting suggestions on the knot and the kansei logo (#7), checked as
// solved.ts says; that each test logo is checked in one of the solve test
// files (#69); and, on hand-made label maps, how a solved logo's
// shared-boundary seams are judged.
import { existsSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { LabelLayer, LogoDocument } from '@logo-rewind/engine';
import { fixtureIds } from '../src/node.ts';
import { SEAM_JUDGED_LENGTH, SOLVED_BOUNDARY_SEAM, SOLVED_PIXEL_CHANGE, SOLVED_SIDE_SEAM, seamJudgedBy, sharedBoundaryLength, solvedPixelsChange, solvedSeamCeiling, solvedSeamPasses } from '../src/solve.ts';
import { BOUNDARY_SEAM, GLOW_BOUNDARY_SEAM } from '../src/stack.ts';
import { SOLVE_FILES, acceptingSuggestionsOn, rasterizer } from './solved.ts';

acceptingSuggestionsOn(SOLVE_FILES.solve);

test('each test logo is checked in one of the solve test files, and each of those is there', () => {
  expect(Object.values(SOLVE_FILES).flat().sort()).toEqual(fixtureIds().sort());
  for (const name of Object.keys(SOLVE_FILES)) expect(existsSync(new URL(`./${name}.test.ts`, import.meta.url)), name).toBe(true);
});

describe('judging a solved logo’s shared-boundary seams', () => {
  test(`a solved logo's shared-boundary seams may reach #6's limit, or ${SOLVED_BOUNDARY_SEAM * 100} points past the unsolved fit's where that is already near or past it`, () => {
    expect(SOLVED_BOUNDARY_SEAM).toBe(0.0005);
    expect(solvedSeamCeiling(BOUNDARY_SEAM, 0.01)).toBe(BOUNDARY_SEAM);
    expect(solvedSeamCeiling(BOUNDARY_SEAM, -0.01)).toBe(BOUNDARY_SEAM);
    expect(solvedSeamCeiling(GLOW_BOUNDARY_SEAM, 0.01985)).toBeCloseTo(0.02035, 12);
    expect(solvedSeamCeiling(BOUNDARY_SEAM, -0.0179)).toBeCloseTo(0.0184, 12);
  });

  test(`each side of a solved logo's shared-boundary seam share, judged apart, may reach #6's limit, or ${SOLVED_SIDE_SEAM * 100} points past the unsolved fit's same side`, () => {
    expect(SOLVED_SIDE_SEAM).toBe(0.0017);
    const unsolved = { mean: -0.015, gaps: 0.017, darkening: 0.002 };
    expect(solvedSeamPasses(BOUNDARY_SEAM, unsolved, { mean: -0.0181, gaps: 0.0186, darkening: 0.0005 })).toBe('split');
    expect(solvedSeamPasses(BOUNDARY_SEAM, unsolved, { mean: -0.0183, gaps: 0.0188, darkening: 0.0005 })).toBeNull();
  });

  test(`a solved logo's shared-boundary seams pass on the signed share, or on its gap and darkening shares each within their own ceilings`, () => {
    const unsolved = { mean: 0.0187, gaps: 0.0019, darkening: 0.0206 };
    // Within the signed ceiling, however the sides moved.
    expect(solvedSeamPasses(GLOW_BOUNDARY_SEAM, unsolved, { mean: 0.0199, gaps: 0.03, darkening: 0.0499 })).toBe('signed');
    expect(solvedSeamPasses(BOUNDARY_SEAM, unsolved, { mean: -0.0175, gaps: 0.0175, darkening: 0 })).toBe('signed');
    // Past it only because a gap closed, with no more darkening than the unsolved fit's and 0.17 points.
    expect(solvedSeamPasses(GLOW_BOUNDARY_SEAM, unsolved, { mean: 0.0213, gaps: 0.0009, darkening: 0.0222 })).toBe('split');
    // Past it, with the darkening side past its own ceiling too.
    expect(solvedSeamPasses(GLOW_BOUNDARY_SEAM, unsolved, { mean: 0.0215, gaps: 0.0009, darkening: 0.0224 })).toBeNull();
    // Past it, with the gap side past its own ceiling (#6's limit).
    expect(solvedSeamPasses(BOUNDARY_SEAM, { mean: 0.001, gaps: 0.002, darkening: 0.003 }, { mean: -0.0185, gaps: 0.0186, darkening: 0.0001 })).toBeNull();
  });

  test(`a tab size with less than ${SEAM_JUDGED_LENGTH} device px of shared boundary left to judge is judged by the per-pixel guard alone, and one with more by the routes`, () => {
    expect(SEAM_JUDGED_LENGTH).toBe(2);
    const SIZE = 1024;
    // Two squares 400 px apart side to side, side by side along `edge` px: drawn 800 px across at 16 px, a fiftieth of a pixel each.
    const map = (edge: number): LabelLayer => {
      const data = new Uint16Array(SIZE * SIZE);
      for (let y = 300; y < 700; y++) for (let x = 100; x < 900; x++) if (x < 500 || x >= 524 || y < 300 + edge) data[y * SIZE + x] = x < 512 ? 1 : 2;
      return { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: SIZE, height: SIZE }, width: SIZE, height: SIZE, data };
    };
    const under = sharedBoundaryLength(map(99), 16);
    const over = sharedBoundaryLength(map(101), 16);
    expect(under).toBeCloseTo(99 / 50, 9);
    expect(over).toBeCloseTo(101 / 50, 9);
    expect(seamJudgedBy(under)).toBe('guard');
    expect(seamJudgedBy(over)).toBe('routes');
    expect(seamJudgedBy(SEAM_JUDGED_LENGTH)).toBe('routes');
    // At 32 px, the shorter is long enough to judge.
    expect(seamJudgedBy(sharedBoundaryLength(map(99), 32))).toBe('routes');
  });

  test(`no pixel a shared boundary passes through, averaged over the placements, may be more than ${SOLVED_PIXEL_CHANGE} of 255 darker or more see-through solved: a strip of background opened between two squares is found`, async () => {
    expect(SOLVED_PIXEL_CHANGE).toBe(40);
    const SIZE = 1024;
    const data = new Uint16Array(SIZE * SIZE);
    for (let y = 300; y < 700; y++) for (let x = 100; x < 900; x++) data[y * SIZE + x] = x < 512 ? 1 : 2;
    const labels: LabelLayer = { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: SIZE, height: SIZE }, width: SIZE, height: SIZE, data };
    const paint = (r: number, b: number) => ({ kind: 'solid' as const, color: { r, g: 40, b }, opacity: 1 });
    // The left square carried 40 px under the right one; or cut `gap` px short of it.
    const pair = (left: number, gap: number): LogoDocument => ({
      version: 'v-1', width: SIZE, height: SIZE, background: null, layers: [], gradients: [], regions: [],
      shapes: [
        { id: 'left', order: 1, labelId: 1, geometry: { kind: 'rect', x: 100, y: 300, width: left - gap, height: 400, rotation: 0 }, paint: paint(200, 40), flat: paint(200, 40) },
        { id: 'right', order: 2, labelId: 2, geometry: { kind: 'rect', x: 512, y: 300, width: 388, height: 400, rotation: 0 }, paint: paint(40, 200), flat: paint(40, 200) },
      ],
    });
    const unsolved = pair(452, 0);
    const same = await solvedPixelsChange(unsolved, unsolved, labels, 16, rasterizer, 32);
    expect([same.darker, same.seeThrough]).toEqual([0, 0]);
    // Half a pixel of background at 16 px (64 px a pixel) between them.
    const opened = await solvedPixelsChange(unsolved, pair(412, 32), labels, 16, rasterizer, 32);
    expect(opened.seeThrough).toBeGreaterThan(SOLVED_PIXEL_CHANGE);
    expect(Math.abs(opened.seeThroughAt!.x - 512)).toBeLessThan(1);
  });
});
