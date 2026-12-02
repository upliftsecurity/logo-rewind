// #9's Done when: the small-size check against the owner's notes on each
// fixture's VTracer version (fixtures/logos/*/manifest.json,
// smallSizeProblems), at 16 and 32 px, standard density, on the backgrounds
// the notes were made on. Every noted problem with warnings must be flagged,
// and at most MAX_FALSE warnings per logo may be false.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkSmallSizes, svgToDocument, type Color, type SmallSizeView, type SmallSizeWarning } from '../src/index.ts';
import { rasterizer } from './measure-helpers.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const PHASE0 = process.env.LR_PHASE0_DIR ?? path.join(ROOT, 'experiments/phase-0');
const present = fs.existsSync(path.join(PHASE0, 'fixtures/prepared'));

/** The backgrounds the notes were made on (fixtures/logos/README.md, "Small-size notes"). */
const NOTE_BACKGROUNDS = { light: { r: 255, g: 255, b: 255 }, dark: { r: 17, g: 17, b: 17 } } as const satisfies Record<string, Color>;
const SIZES = [16, 32] as const;
const MAX_FALSE = 2;

type Kind = SmallSizeWarning['kind'];
interface Problem {
  sizes: number[];
  backgrounds: Array<keyof typeof NOTE_BACKGROUNDS>;
  warnings: Kind[];
  points?: Array<[number, number]>;
  shapes?: string[];
  note: string;
}
interface Manifest {
  shapes: Array<{ id: string; points: Array<[number, number]> }>;
  smallSizeProblems: { svg: string; problems: Problem[] } | { sameAs: string } | null;
}
interface Prepared {
  scale: number;
  sourceLogoBox: { x: number; y: number };
  logoBox: { x: number; y: number };
}

const fixtures = fs
  .readdirSync(path.join(ROOT, 'fixtures/logos'))
  .filter((id) => fs.existsSync(path.join(ROOT, 'fixtures/logos', id, 'manifest.json')))
  .map((id) => ({ id, manifest: JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/logos', id, 'manifest.json'), 'utf8')) as Manifest }))
  // A fixture sharing another's notes is the same VTracer drawing: it is checked once, as that one.
  .filter(({ manifest }) => manifest.smallSizeProblems !== null && 'problems' in manifest.smallSizeProblems);

/** Whether a warning covers a pixel: the pixel, or one of the 8 around it, is in its place. */
function covers(w: SmallSizeWarning, side: number, [x, y]: [number, number]): boolean {
  const place = new Set(w.pixels);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx;
      const yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < side && yy < side && place.has(yy * side + xx)) return true;
    }
  }
  return false;
}

describe.skipIf(!present)('small-size check against the owner notes (#9, Done when)', () => {
  for (const { id, manifest } of fixtures) {
    it(`${id}: flags every noted problem, with at most ${MAX_FALSE} false warnings`, { timeout: 600_000 }, async () => {
      const notes = manifest.smallSizeProblems as { svg: string; problems: Problem[] };
      const prep = JSON.parse(fs.readFileSync(path.join(PHASE0, 'fixtures/prepared', `${id}.json`), 'utf8')) as Prepared;
      const doc = svgToDocument(fs.readFileSync(path.join(ROOT, notes.svg), 'utf8')).document;
      const report = await checkSmallSizes(doc, {
        rasterizer,
        sizes: SIZES,
        densities: [1],
        backgrounds: [NOTE_BACKGROUNDS.light, NOTE_BACKGROUNDS.dark],
      });
      const frame = report.frame!;
      const shapePoints = new Map(manifest.shapes.map((s) => [s.id, s.points]));
      // A point in source.png, through phase 0's crop, then onto the preview's pixels.
      const pixelOf = ([sx, sy]: [number, number], side: number): [number, number] => {
        const x = prep.logoBox.x + (sx + 0.5 - prep.sourceLogoBox.x) * prep.scale;
        const y = prep.logoBox.y + (sy + 0.5 - prep.sourceLogoBox.y) * prep.scale;
        return [Math.floor(((x - frame.x) / frame.width) * side), Math.floor(((y - frame.y) / frame.height) * side)];
      };
      const pointsOf = (p: Problem) => [...(p.points ?? []), ...(p.shapes ?? []).flatMap((s) => shapePoints.get(s) ?? [])];
      const backgroundName = (v: SmallSizeView) => (v.background.r === 255 ? 'light' : 'dark');
      const missed: string[] = [];
      const falseWarnings: string[] = [];
      for (const view of report.views) {
        const bg = backgroundName(view);
        const noted = notes.problems.filter((p) => p.sizes.includes(view.size) && p.backgrounds.includes(bg));
        for (const p of noted) {
          if (!p.warnings.length) continue;
          for (const point of pointsOf(p)) {
            const px = pixelOf(point, view.side);
            if (!view.warnings.some((w) => p.warnings.includes(w.kind) && covers(w, view.side, px))) {
              missed.push(`| ${view.version} | ${view.size} ${bg} | ${p.warnings.join(', ')} | source ${point.join(', ')}, px ${px.join(', ')} | ${p.note} |`);
            }
          }
        }
        for (const w of view.warnings) {
          if (w.borderline) continue;
          const isNoted = noted.some((p) => p.warnings.includes(w.kind) && pointsOf(p).some((pt) => covers(w, view.side, pixelOf(pt, view.side))));
          if (!isNoted) {
            const at = w.pixels.slice(0, 3).map((q) => `${q % view.side}, ${Math.floor(q / view.side)}`);
            falseWarnings.push(`| ${view.version} | ${view.size} ${bg} | ${w.kind} | px ${at.join('; ')}${w.pixels.length > 3 ? '; …' : ''} | ${w.message} |`);
          }
        }
      }
      // Each version is judged on its own: at most MAX_FALSE false warnings in it.
      const falseIn = (version: string) => falseWarnings.filter((row) => row.startsWith(`| ${version} |`)).length;
      const table = [
        `${id}: ${missed.length} missed points, ${falseWarnings.length} false warnings`,
        ...(missed.length ? ['Missed:', '| Version | Size, background | Kinds | Point | Note |', ...missed] : []),
        ...(falseWarnings.length ? ['False:', '| Version | Size, background | Kind | Where | Warning |', ...falseWarnings] : []),
      ].join('\n');
      expect(missed, table).toEqual([]);
      expect(Math.max(falseIn('gradient'), falseIn('flat')), table).toBeLessThanOrEqual(MAX_FALSE);
    });
  }
});
