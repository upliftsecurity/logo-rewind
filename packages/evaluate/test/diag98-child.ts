// One process's run of the edge-features test's drawings, for #98's diagnosis.
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { frameFromLabels } from '@logo-rewind/engine';
import { edgeFeatures } from '../src/edge-features.ts';
import { WHITE, drawLabels, drawOriginal, logo, rect, ring, shape, solid } from './helpers.ts';

function reference(sides = 0) {
  return logo(1300, [shape('square', 1, rect(100, 100, 500, 500), solid(20, 40, 120), 1), shape('ring', 2, ring(900, 350, 250, 180, sides), solid(200, 60, 20), 2)]);
}
const dir = process.argv[2]!;
const h = (a: ArrayBufferView) => createHash('sha1').update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength)).digest('hex').slice(0, 12);
const keep = (a: ArrayBufferView, tag: string) => {
  const k = h(a);
  const p = `${dir}/${tag}-${k}.raw`;
  if (!existsSync(p)) writeFileSync(p, new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  return k;
};
const out: Record<string, unknown>[] = [];
for (const [step, sides] of [['t1', 0], ['t2', 12], ['t2b', 12]] as const) {
  const [original, labels] = await Promise.all([drawOriginal(reference()), drawLabels(reference(sides))]);
  const f = frameFromLabels(labels);
  const found = edgeFeatures(f, original, [WHITE]);
  out.push({
    step,
    orig: keep(original.image.data, 'orig'),
    labels: keep(labels.data, 'labels'),
    frame: [f.scale, f.originX, f.originY, f.width, f.height],
    circles: found.circles.map((c) => [c.cx, c.cy, c.r].map((v) => +v.toFixed(3))),
    lines: found.lines.map((l) => `${l.pts.length}${l.closed ? 'c' : 'o'}`).join(' '),
  });
}
console.log(JSON.stringify(out));
