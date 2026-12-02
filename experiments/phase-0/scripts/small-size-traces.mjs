// Phase 0's crop, quantize and VTracer steps on SMALL_SIZE_INPUTS, the logos
// added after the phase 0 run (see config.mjs). Writes fixtures/prepared,
// fixtures/quantized and fixtures/vtracer files for them, exactly as
// `npm run crop`, `quantize` and `trace` write them for INPUTS, and nothing
// else: no other tracer, no separation, no measurements.
import fs from 'node:fs';
import { SMALL_SIZE_INPUTS, p } from '../config.mjs';
import { readPng, writePng } from '../lib/image.mjs';
import { prepare } from './prepare.mjs';
import { quantize } from './quantize.mjs';
import { traceVtracer, loadQuantized } from './trace.mjs';

for (const input of SMALL_SIZE_INPUTS) {
  const id = input.id;
  const { img, meta } = prepare(input);
  writePng(p('fixtures/prepared', `${id}.png`), img, { opaque: true });
  fs.writeFileSync(p('fixtures/prepared', `${id}.json`), JSON.stringify(meta, null, 2) + '\n');

  const q = quantize(readPng(p('fixtures/prepared', `${id}.png`)), meta.background, input.paletteSize);
  writePng(p('fixtures/quantized', `${id}.png`), q.img, { opaque: true });
  fs.writeFileSync(p('fixtures/quantized', `${id}.json`), JSON.stringify({ id, ...q.meta }, null, 2) + '\n');

  const svg = traceVtracer(loadQuantized(id));
  fs.writeFileSync(p('fixtures/vtracer', `${id}.svg`), svg);
  console.log(id, meta.background, `${meta.frame.width}x${meta.frame.height}`, 'k=' + q.meta.k, `${(svg.length / 1024).toFixed(0)} KB`);
}
