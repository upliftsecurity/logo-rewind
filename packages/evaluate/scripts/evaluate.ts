// Runs phase 9's evaluation (#11) on a folder of held-out logos:
//
//   node packages/evaluate/scripts/evaluate.ts <held-out dir> <out dir> [--only id,id] [--other name=dir] [--watermark name=#rrggbb] [--no-material]
//
// Each <id>.png in the folder needs its manifest in manifests/<id>.json. For
// each logo it runs v1 with no help, scores the result, writes the small-size
// material under <out>/<id>/, and scores each other tool's <dir>/<id>.svg
// where there is one. --watermark names the colour a tool's test watermark
// paints its letters: that tool's targets are reported as spoiled, with why,
// and only the runs and circles clear of it are judged. The scorecard goes to <out>/scorecard.md
// and every number to <out>/<id>/score-<tool>.json. Keep both folders outside
// the repository: the logos and anything drawn from them stay out of it.
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { findSuggestions } from '@logo-rewind/engine';
import { NodeRasterizer, loadTracer } from '@logo-rewind/raster-node';
import { detail, loadHeldOut, ownerGuide, placeResult, prepare, runV1, score, smallSizeMaterial, summaryTable, watermarkEffect, watermarkShapes, type Scored } from '../src/index.ts';

const args = process.argv.slice(2);
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--only', '--other', '--watermark'].includes(args[i - 1]!)));
const flag = (name: string) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]!] : []));
if (positional.length !== 2) {
  console.error('Usage: evaluate.ts <held-out dir> <out dir> [--only id,id] [--other name=dir] [--watermark name=#rrggbb] [--no-material]');
  process.exit(2);
}
const [heldOut, out] = positional.map((p) => resolve(p)) as [string, string];
const repo = resolve(import.meta.dirname, '../../..');
if (out.startsWith(repo + '/') || heldOut.startsWith(repo + '/')) {
  console.error('Keep the held-out logos and everything made from them outside the repository.');
  process.exit(2);
}
const only = flag('--only').flatMap((s) => s.split(','));
const others = flag('--other').map((s) => {
  const [name, dir] = s.split('=');
  return { name: name!, dir: resolve(dir!) };
});
const watermarks = new Map(
  flag('--watermark').map((s) => {
    const [name, colour] = s.split('=');
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colour ?? '');
    if (!m) {
      console.error(`--watermark wants name=#rrggbb, not ${s}`);
      process.exit(2);
    }
    return [name!, { r: parseInt(m[1]!, 16), g: parseInt(m[2]!, 16), b: parseInt(m[3]!, 16) }] as const;
  }),
);
const material = !args.includes('--no-material');

const rasterizer = new NodeRasterizer();
const tracer = loadTracer();
const scored: Scored[] = [];
const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);

/** A score as JSON, without the frame's pixel arrays. */
const asJson = (value: unknown) => JSON.stringify(value, (_, v) => (ArrayBuffer.isView(v) ? `[${(v as Uint8Array).length} values]` : v), 2);

const logos = loadHeldOut(heldOut, only.length ? only : undefined);
if (material) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'README.md'), ownerGuide(logos.map((l) => l.id)));
}
for (const logo of logos) {
  const dir = join(out, logo.id);
  mkdirSync(dir, { recursive: true });
  log(`${logo.id}: running v1`);
  const run = runV1(logo.image, logo.id, tracer);
  log(`${logo.id}: ${Object.entries(run.ms).map(([k, v]) => `${k} ${(v / 1000).toFixed(1)} s`).join(', ')}`);
  const prepared = prepare({ separated: run.after.separate, manifest: logo.manifest });
  const v1 = await score(run.after.repaint, prepared, rasterizer, tracer, { suggestions: findSuggestions(run.after.repaint) });
  writeFileSync(join(dir, 'score-v1.json'), asJson({ ms: run.ms, ...v1 }));
  scored.push({ id: logo.id, tool: 'v1', score: v1 });
  log(`${logo.id}: v1 scored ${JSON.stringify(v1.verdicts)}`);
  if (material) {
    const views = await smallSizeMaterial(run.after.repaint, logo.id, join(dir, 'small-sizes'), rasterizer);
    writeFileSync(join(dir, 'small-sizes', 'warnings.json'), asJson(views));
    log(`${logo.id}: material written, ${views.reduce((n, v) => n + v.warnings.length, 0)} small-size warnings across ${views.length} views`);
  }
  for (const other of others) {
    const file = join(other.dir, `${logo.id}.svg`);
    if (!existsSync(file)) continue;
    const placed = placeResult(readFileSync(file, 'utf8'), run.after.separate);
    const s = await score(placed.document, prepared, rasterizer, tracer, { uncounted: placed.backgroundShapes });
    const colour = watermarks.get(other.name);
    const watermark = colour && (await watermarkEffect(placed.document, watermarkShapes(placed.document, colour), colour, s, rasterizer));
    writeFileSync(join(dir, `score-${other.name}.json`), asJson({ readerWarnings: placed.warnings, backgroundShapes: placed.backgroundShapes, watermark, ...s }));
    scored.push({ id: logo.id, tool: other.name, score: s, ...(watermark ? { watermark } : {}) });
    log(`${logo.id}: ${other.name} scored ${watermark ? `spoiled by its watermark; clear of it: ${watermark.runs.filter((x) => !x.crossed).length} runs, ${watermark.circles.filter((x) => !x.crossed).length} circles` : JSON.stringify(s.verdicts)}`);
  }
}

writeFileSync(join(out, 'scorecard.md'), `${summaryTable(scored)}\n\n${scored.map(detail).join('\n\n')}\n`);
log(`scorecard: ${join(out, 'scorecard.md')}`);
