// Scratch diagnosis for #110: not for commit.
import { appendFileSync } from 'node:fs';
import { test } from 'vitest';
import { SEGMENT, cropToLogo, type Color, type RgbaImage } from '../src/index.ts';
import { imageToLab } from '../src/measure/color-math.ts';
import { HARD_EDGE, hardEdges } from '../src/measure/hard-edges.ts';
import { gaussianBlur } from '../src/measure/raster-ops.ts';
import { cleanUp } from '../src/separate/cleanup.ts';
import { joinPieces } from './scratch-join-dbg.ts';
import { renumberByArea, segmentRegions } from '../src/separate/segment.ts';
import { stripedShield, type ShieldLayout } from './separate-helpers.ts';

function stages(frame: RgbaImage, background: Color, enlargement: number) {
  const { width: w, height: h } = frame;
  const lab = imageToLab(frame);
  const k = Math.max(1, enlargement / SEGMENT.EDGE_ENLARGEMENT);
  const { band } = hardEdges(lab, w, h, { MIN_SHARPNESS: SEGMENT.EDGE_SHARPNESS, FINE_SIGMA: HARD_EDGE.FINE_SIGMA * k, COARSE_SIGMA: HARD_EDGE.COARSE_SIGMA * k, MIN_GRADIENT: HARD_EDGE.MIN_GRADIENT / k });
  const smooth = gaussianBlur(lab, w, h, 3, 1);
  const regions = segmentRegions(lab, smooth, band, w, h, background);
  cleanUp(lab, regions.labels, w, h, background);
  const cleaned = renumberByArea(regions.labels);
  return { lab, cleaned: cleaned.labels, count: cleaned.count };
}

function run(k: number, layout: Partial<ShieldLayout>, out: string) {
  const { image: input, stripeAt } = stripedShield(layout);
  const { image, background, crop } = cropToLogo(input);
  const W = image.width;
  const H = image.height;
  const { lab, cleaned } = stages(image, background, crop.scale);
  const stripeOf = (labels: Int32Array) => {
    const m = new Map<number, Map<number, number>>();
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i]!;
      const [r, g, b] = [image.data[i * 4]!, image.data[i * 4 + 1]!, image.data[i * 4 + 2]!];
      if (!l || r < 200 || g < 140 || b > 100) continue;
      const s = stripeAt((i % W) / crop.scale + crop.originX, Math.floor(i / W) / crop.scale + crop.originY);
      if (!s) continue;
      let q = m.get(l);
      if (!q) m.set(l, (q = new Map()));
      q.set(s, (q.get(s) ?? 0) + 1);
    }
    return m;
  };
  const pre = stripeOf(cleaned);
  const why: string[] = [];
  (globalThis as any).__cross = (m: string) => ((globalThis as any).__lastCross = m);
  (globalThis as any).__why = (t: string, a: number, b: number, r: string) => why.push(`${Math.min(a, b)}-${Math.max(a, b)}|${t}|${r}`);
  (globalThis as any).__jlog = (r: any) => why.push(`${Math.min(r.a, r.b)}-${Math.max(r.a, r.b)}|band|J ${r.type} ${r.ok ? 'OK' : 'NO'} ${r.why} pa=${r.pa} pb=${r.pb} ea=${r.ea} eb=${r.eb} ${r.j3 ?? ''} ${r.width ?? ''} ${r.course ?? ''} ${r.bridge ?? ''} ${r.sides ?? ''}`);
  const joined = joinPieces(lab, cleaned, W, H, SEGMENT.MIN_REGION * W * H);
  (globalThis as any).__why = undefined;
  // Post label of each cleaned piece.
  const postOf = new Map<number, number>();
  for (let i = 0; i < cleaned.length; i++) if (cleaned[i]) postOf.set(cleaned[i]!, joined[i]!);
  const lines: string[] = [];
  for (let s = 1; s <= 4; s++) {
    const ps = [...pre].filter(([, m]) => (m.get(s) ?? 0) >= 100).map(([l, m]) => ({ l, n: m.get(s)!, post: postOf.get(l)! }));
    const posts = new Set(ps.filter((p) => p.n >= 500).map((p) => p.post));
    if (posts.size <= 1) continue;
    lines.push(`  s${s}: ${ps.map((p) => `${p.l}(${p.n}→${p.post})`).join(' ')}`);
    for (let a = 0; a < ps.length; a++)
      for (let b = a + 1; b < ps.length; b++) {
        if (ps[a]!.post === ps[b]!.post) continue;
        const key = `${Math.min(ps[a]!.l, ps[b]!.l)}-${Math.max(ps[a]!.l, ps[b]!.l)}|`;
        const rs = why.filter((w) => w.startsWith(key)).map((w) => w.slice(key.length));
        const all = [...new Set(rs)];
        const pre = /^(straight\|pre|corner\|pre|corner\|uncovered|arc\|(fit|radial|sweep|deg)|stub\|ahead)/;
        const main = all.filter((r) => !pre.test(r));
        const uniq = main.length ? main : all.map((r) => 'PRE ' + r);
        lines.push(`    ${ps[a]!.l}-${ps[b]!.l}: ${uniq.length ? uniq.slice(0, 12).join(' ;; ') + (uniq.length > 12 ? ` ;; (+${uniq.length - 12})` : '') : 'NO CANDIDATE'}`);
      }
  }
  if (process.env.GH110_RATIOS) {
    const tag = (l: number) => { const m = pre.get(l); if (!m) return 'o'; const top = [...m].sort((p, q) => q[1] - p[1])[0]!; return top[1] >= 100 ? `s${top[0]}` : 'o'; };
    const rl = why.filter((w) => /\|band\|X\d+ (ratio|OK|corridor|not past)/.test(w)).map((w) => { const [pair, , r] = w.split('|'); const [a, b] = pair!.split('-').map(Number); return `${k} ${a}:${tag(a!)} ${b}:${tag(b!)} ${r}`; });
    appendFileSync(process.env.GH110_RATIOS, rl.join('\n') + (rl.length ? '\n' : ''));
  }
  const post = stripeOf(joined);
  const per = new Map<number, number>();
  for (const [, m] of post) for (const [st, n] of m) if (n >= 500) per.set(st, (per.get(st) ?? 0) + 1);
  const bad = [...post].filter(([, m]) => [...m].filter(([, n]) => n >= 500).length > 1).map(([l, m]) => `${l}:${[...m].filter(([, n]) => n >= 500).map(([s2, n]) => `s${s2}=${n}`).join('+')}`);
  appendFileSync(out, `#${k} ${JSON.stringify(layout)} [${[1, 2, 3, 4].map((st) => `s${st}:${per.get(st) ?? 0}`).join(' ')}] ${bad.length ? 'JOINED ' + bad.join(' ') : 'ok'} scale=${crop.scale.toFixed(3)}\n${lines.join('\n')}\n`);
}

const CASES: Partial<ShieldLayout>[] = [];
for (const lock of ['#ffffff', '#d8d8d8'])
  for (const angle of [25, 30, 35, 40, 45])
    for (const [width, gap] of [[70, 70], [90, 50], [80, 40], [100, 40]])
      for (const dy of [-40, -20, 0, 20]) CASES.push({ lock, angle, width: width!, gap: gap!, dy });

test('diagnose', { timeout: 3_600_000 }, () => {
  const only = process.env.GH110_ONLY ? process.env.GH110_ONLY.split(',').map(Number) : null;
  CASES.forEach((c, k) => {
    if (only && !only.includes(k)) return;
    if (!only && process.env.GH110_SHARD && k % 4 !== Number(process.env.GH110_SHARD)) return;
    run(k, c, process.env.GH110_OUT ?? '/tmp/gh110.txt');
  });
});
