// #98's diagnosis: the edge-features test's drawings in many processes, compared.
import { execFileSync } from 'node:child_process';
import { cpus } from 'node:os';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'vitest';
import { compositeOver, hardEdges, imageToLab, frameFromLabels } from '@logo-rewind/engine';
import { edgeFeatures } from '../src/edge-features.ts';
import { WHITE, drawLabels, logo, rect, ring, shape, solid } from './helpers.ts';

const say = (s: string) => process.stdout.write(`DIAG ${s}\n`);
it('diagnoses #98', { timeout: 1_500_000 }, async () => {
  say(`arch ${process.arch} node ${process.version} cpu ${cpus()[0]?.model} x${cpus().length} platform ${process.platform}`);
  const dir = mkdtempSync(join(tmpdir(), 'diag98-'));
  const child = join(import.meta.dirname, 'diag98-child.ts');
  const tally = new Map<string, number>();
  for (let k = 0; k < Number(process.env.DIAG_RUNS ?? 30); k++) {
    const line = execFileSync(process.execPath, [child, dir], { encoding: 'utf8', maxBuffer: 1 << 24 }).trim().split('\n').pop()!;
    say(`run ${k} ${line}`);
    for (const s of JSON.parse(line) as { step: string; orig: string; labels: string; circles: unknown[]; lines: string }[]) {
      const key = `${s.step} orig ${s.orig} labels ${s.labels} circles ${s.circles.length} lines ${s.lines}`;
      tally.set(key, (tally.get(key) ?? 0) + 1);
    }
  }
  for (const [key, n] of tally) say(`tally ${n} x ${key}`);
  // Every distinct original against the most common one.
  const files = readdirSync(dir).filter((f) => f.startsWith('orig-'));
  const counts = files.map((f) => [...tally].filter(([key]) => key.includes(f.slice(5, 17))).reduce((a, [, n]) => a + n, 0));
  const ref = files[counts.indexOf(Math.max(...counts))]!;
  const a = readFileSync(join(dir, ref));
  const W = 1300;
  const labels = await drawLabels(logo(1300, [shape('square', 1, rect(100, 100, 500, 500), solid(20, 40, 120), 1), shape('ring', 2, ring(900, 350, 250, 180, 12), solid(200, 60, 20), 2)]));
  const f = frameFromLabels(labels);
  const thinOf = (buf: Buffer) => hardEdges(imageToLab(compositeOver({ width: W, height: W, data: new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength) }, WHITE)), W, W).thin;
  const thinA = thinOf(a);
  for (const file of files) {
    const b = readFileSync(join(dir, file));
    let n = 0;
    let max = 0;
    let x0 = W, y0 = W, x1 = -1, y1 = -1;
    const sample: string[] = [];
    for (let i = 0; i < a.length; i++) {
      const d = Math.abs(a[i]! - b[i]!);
      if (!d) continue;
      n++;
      max = Math.max(max, d);
      const p = i >> 2, x = p % W, y = (p / W) | 0;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      if (sample.length < 30) sample.push(`(${x},${y},c${i & 3}:${a[i]}->${b[i]})`);
    }
    const img = { kind: 'image' as const, id: 'source', bounds: { x: 0, y: 0, width: W, height: W }, image: { width: W, height: W, data: new Uint8ClampedArray(b.buffer, b.byteOffset, b.byteLength) } };
    const found = edgeFeatures(f, img, [WHITE]);
    const thinB = thinOf(b);
    const thinDiff: string[] = [];
    let tn = 0;
    for (let i = 0; i < thinA.length; i++) if (thinA[i] !== thinB[i]) { tn++; if (thinDiff.length < 40) thinDiff.push(`(${i % W},${(i / W) | 0}:${thinA[i]}->${thinB[i]})`); }
    say(`image ${file}${file === ref ? ' (reference)' : ''}: bytes differing ${n}, max ${max}, box ${x0},${y0}-${x1},${y1}; circles ${found.circles.length} [${found.circles.map((c) => `${c.cx.toFixed(2)},${c.cy.toFixed(2)},${c.r.toFixed(2)}`).join(' ')}]; lines ${found.lines.map((l) => `${l.pts.length}${l.closed ? 'c' : 'o'}`).join(' ')}; thin pixels differing ${tn}`);
    if (n) say(`  sample ${sample.join(' ')}`);
    if (tn) say(`  thin ${thinDiff.join(' ')}`);
  }
});
