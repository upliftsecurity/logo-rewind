// Candidate marking at the largest sizes (docs/SMALL-SIZES.md, "Refinement"):
// deciding whole windows round hand-made and random cases gives the same
// warnings as deciding only the marked candidates. Apart from
// small-size-marking.test.ts so the two run side by side.
import { describe, expect, it } from 'vitest';
import { check } from './small-size-helpers.ts';
import { RANDOM_CASES, VERSIONS, inWindows, listedCases, randomCases, windowed } from './small-size-cases.ts';

describe('brute force in windows: deciding everything gives the same warnings as deciding the candidates', () => {
  for (const [side, label, seed] of [
    [256, '128@2x (and 256@1x)', 1],
    [512, '256@2x and 512@1x', 2],
    [1024, '512@2x', 3],
  ] as const) {
    it(`at ${label}, in windows: the listed cases and ${RANDOM_CASES} random ones`, { timeout: 3_600_000 }, async () => {
      const builds = [...listedCases(side).map(([, b]) => b), ...randomCases(RANDOM_CASES, seed)];
      for (const { doc, windows, first: start } of windowed(side, builds)) {
        const marked = await check(doc, side, { versions: VERSIONS });
        const refined = await check(doc, side, { versions: VERSIONS, refine: windows });
        const a = inWindows(marked, windows);
        const b = inWindows(refined, windows);
        const differ = a.flatMap((x, i) => (JSON.stringify(x) === JSON.stringify(b[i]) ? [] : [`window ${start + (i % windows.length)} (${i < windows.length ? 'gradient' : 'flat'})`]));
        expect(differ).toEqual([]);
      }
    });
  }
});
