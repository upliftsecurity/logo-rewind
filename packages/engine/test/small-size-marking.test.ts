// Candidate marking (docs/SMALL-SIZES.md, "Refinement"): at sizes the
// measuring frame can't decide alone, deciding only the marked candidates
// gives the same warnings as deciding everything. The brute force in windows
// at the largest sizes is in small-size-windows.test.ts, so the two run side
// by side.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { svgToDocument } from '../src/index.ts';
import { check, warningsIn } from './small-size-helpers.ts';
import { FIXTURE_SIDES, FULL, VERSIONS, glowCases, inWindows, listedCases, outlinesMarkAll, windowed } from './small-size-cases.ts';

describe('candidate marking', () => {
  for (const [side, label] of [
    [1024, '512@2x'],
    [512, '512@1x and 256@2x'],
  ] as const) {
    it(`at ${label}: a slit and a bar within a frame pixel of a large shape warn thin and gap, and outline marking alone marks them`, { timeout: 900_000 }, async () => {
      const cases = listedCases(side).slice(0, -glowCases.length);
      for (const { doc, windows, first } of windowed(side, cases.map(([, b]) => b))) {
        for (const version of VERSIONS) {
          const views = await check(doc, side, { density: 1, versions: [version] });
          windows.forEach((w, i) => {
            const kinds = new Set(warningsIn(views[0]!, w).map((x) => x.kind));
            expect([...kinds].sort(), `${cases[first + i]![0]} (${version})`).toEqual(['gap', 'thin']);
          });
          const { decided, unmarked } = await outlinesMarkAll(doc, side, version, windows);
          expect(decided).toBeGreaterThan(0);
          expect(unmarked, version).toBe(0);
        }
      }
    });
  }

  for (const [side, label] of [
    [48, '48@1x'],
    [1024, '512@2x'],
  ] as const) {
    it(`at ${label}: thin parts and gaps beside paint under 0.5 and over it warn`, { timeout: 900_000 }, async () => {
      for (const { doc, windows, first } of windowed(side, glowCases.map(([, b]) => b))) {
        const views = await check(doc, side, { versions: VERSIONS });
        for (const view of views) {
          windows.forEach((w, i) => {
            const name = glowCases[first + i]![0];
            const want = name.includes('slit') ? 'gap' : 'thin';
            // The flat version of the radial glow is a flat colour at 0.2: the bar inside it is still thin.
            expect(warningsIn(view, w).map((x) => x.kind), `${name} (${view.version})`).toContain(want);
          });
        }
      }
    });
  }
});

describe('brute force: deciding everything gives the same warnings as deciding the candidates', () => {
  for (const [side, label] of [
    [48, '48@1x'],
    [128, '64@2x'],
  ] as const) {
    it(`at ${label}, for the listed cases`, { timeout: 1_800_000 }, async () => {
      for (const { doc, windows } of windowed(side, listedCases(side).map(([, b]) => b))) {
        const marked = await check(doc, side, { versions: VERSIONS });
        const all = await check(doc, side, { versions: VERSIONS, refine: 'all' });
        expect(inWindows(marked, windows)).toEqual(inWindows(all, windows));
      }
    });
  }

  const ROOT = path.resolve(import.meta.dirname, '../../..');
  const vtracer = path.join(ROOT, 'experiments/phase-0/fixtures/vtracer');
  const fixtures = ['concept-a-lotus', 'concept-b-knot', 'concept-c-kansei', 'concept-d-kansei-eye', 'concept-e-kansei-orbit'];
  describe.skipIf(!fs.existsSync(vtracer))('on the fixtures', () => {
    for (const id of fixtures) {
      it(`${id}, at 48@1x${FULL ? ' and 64@2x' : ''}`, { timeout: 1_800_000 }, async () => {
        const doc = svgToDocument(fs.readFileSync(path.join(vtracer, `${id}.svg`), 'utf8')).document;
        for (const side of FIXTURE_SIDES) {
          const marked = await check(doc, side, { versions: VERSIONS });
          const all = await check(doc, side, { versions: VERSIONS, refine: 'all' });
          const whole = [{ x: 0, y: 0, width: side, height: side }];
          expect(inWindows(marked, whole), `${id} at ${side} device px`).toEqual(inWindows(all, whole));
        }
      });
    }
  });
});
