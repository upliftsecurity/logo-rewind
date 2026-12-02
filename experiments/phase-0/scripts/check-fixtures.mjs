// Regenerate every checked-in fixture in memory and compare it with the file
// on disk: images by their pixels (so a different zlib can't fail the check),
// JSON by value, SVG by text. Exits non-zero on any difference.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { INPUTS, SMALL_SIZE_INPUTS, p } from '../config.mjs';
import { readPng } from '../lib/image.mjs';
import { prepare } from './prepare.mjs';
import { quantize } from './quantize.mjs';
import { separate } from './separate.mjs';
import { traceVtracer, loadQuantized } from './trace.mjs';

let failures = 0;
function check(name, fn) {
  try { fn(); console.log(`ok   ${name}`); } catch (e) { failures++; console.log(`FAIL ${name}: ${e.message.split('\n')[0]}`); }
}
const samePixels = (file, img) => {
  const disk = readPng(p(file));
  assert.equal(`${disk.width}x${disk.height}`, `${img.width}x${img.height}`);
  assert.ok(Buffer.compare(Buffer.from(disk.data), Buffer.from(img.data)) === 0, 'pixels differ');
};
const sameJson = (file, value) => assert.deepEqual(JSON.parse(fs.readFileSync(p(file), 'utf8')), JSON.parse(JSON.stringify(value)));
const sameText = (file, text) => assert.ok(fs.readFileSync(p(file), 'utf8') === text, 'text differs');

for (const input of INPUTS) {
  const id = input.id;
  const prep = prepare(input);
  check(`prepared/${id}.png`, () => samePixels(`fixtures/prepared/${id}.png`, prep.img));
  check(`prepared/${id}.json`, () => sameJson(`fixtures/prepared/${id}.json`, prep.meta));
  const q = quantize(readPng(p('fixtures/prepared', `${id}.png`)), prep.meta.background, input.paletteSize);
  check(`quantized/${id}.png`, () => samePixels(`fixtures/quantized/${id}.png`, q.img));
  check(`quantized/${id}.json`, () => sameJson(`fixtures/quantized/${id}.json`, { id, ...q.meta }));
  const s = separate(input);
  check(`separation/${id}.labels.png`, () => samePixels(`fixtures/separation/${id}.labels.png`, s.labelImg));
  check(`separation/${id}.repaint.png`, () => samePixels(`fixtures/separation/${id}.repaint.png`, s.repaint));
  check(`separation/${id}.json`, () => sameJson(`fixtures/separation/${id}.json`, s.meta));
  check(`vtracer/${id}.labels.svg`, () => sameText(`fixtures/vtracer/${id}.labels.svg`, s.traced));
  check(`vtracer/${id}.labels-cutout-simplify.svg`, () => sameText(`fixtures/vtracer/${id}.labels-cutout-simplify.svg`, s.tracedSimplified));
  check(`vtracer/${id}.svg`, () => sameText(`fixtures/vtracer/${id}.svg`, traceVtracer(loadQuantized(id))));
}
// The logos added for phase 7: crop, quantize and VTracer only.
for (const input of SMALL_SIZE_INPUTS) {
  const id = input.id;
  const prep = prepare(input);
  check(`prepared/${id}.png`, () => samePixels(`fixtures/prepared/${id}.png`, prep.img));
  check(`prepared/${id}.json`, () => sameJson(`fixtures/prepared/${id}.json`, prep.meta));
  const q = quantize(readPng(p('fixtures/prepared', `${id}.png`)), prep.meta.background, input.paletteSize);
  check(`quantized/${id}.png`, () => samePixels(`fixtures/quantized/${id}.png`, q.img));
  check(`quantized/${id}.json`, () => sameJson(`fixtures/quantized/${id}.json`, { id, ...q.meta }));
  check(`vtracer/${id}.svg`, () => sameText(`fixtures/vtracer/${id}.svg`, traceVtracer(loadQuantized(id))));
}
if (failures) { console.log(`${failures} fixture(s) differ`); process.exit(1); }
console.log('all fixtures reproduce');
