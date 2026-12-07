// Scratch ring diagnosis for #110: not for commit.
import { appendFileSync, readFileSync } from 'node:fs';
import { test } from 'vitest';
import { createCanvas } from '@napi-rs/canvas';
import { SEGMENT, cropToLogo, type Color, type RgbaImage } from '../src/index.ts';
import { imageToLab } from '../src/measure/color-math.ts';
import { HARD_EDGE, hardEdges } from '../src/measure/hard-edges.ts';
import { gaussianBlur } from '../src/measure/raster-ops.ts';
import { cleanUp } from '../src/separate/cleanup.ts';
import { joinPieces } from './scratch-join-dbg.ts';
import { renumberByArea, segmentRegions } from '../src/separate/segment.ts';

function stages(frame: RgbaImage, background: Color, enlargement: number) {
  const { width: w, height: h } = frame;
  const lab = imageToLab(frame);
  const k = Math.max(1, enlargement / SEGMENT.EDGE_ENLARGEMENT);
  const { band } = hardEdges(lab, w, h, { MIN_SHARPNESS: SEGMENT.EDGE_SHARPNESS, FINE_SIGMA: HARD_EDGE.FINE_SIGMA * k, COARSE_SIGMA: HARD_EDGE.COARSE_SIGMA * k, MIN_GRADIENT: HARD_EDGE.MIN_GRADIENT / k });
  const smooth = gaussianBlur(lab, w, h, 3, 1);
  const regions = segmentRegions(lab, smooth, band, w, h, background);
  cleanUp(lab, regions.labels, w, h, background);
  return { lab, cleaned: renumberByArea(regions.labels).labels };
}

function ring(o: { R: number; t: number; bandH: number; off: number; angle: number }): RgbaImage {
  const S = 1000, c = S / 2;
  const cv = createCanvas(S, S); const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = '#1b2a4a'; ctx.lineWidth = o.t; ctx.beginPath(); ctx.arc(c, c, o.R, 0, 2 * Math.PI); ctx.stroke();
  ctx.save(); ctx.translate(c, c); ctx.rotate(o.angle * Math.PI / 180);
  ctx.fillStyle = '#c62828'; ctx.fillRect(-o.R - 120, o.off - o.bandH / 2, 2 * o.R + 240, o.bandH); ctx.restore();
  return { width: S, height: S, data: new Uint8ClampedArray(ctx.getImageData(0, 0, S, S).data) };
}

test('rings', { timeout: 3_600_000 }, () => {
  const out = process.env.GH110_OUT ?? '/tmp/gh110-rings.txt';
  const cases = readFileSync(process.env.GH110_CASES ?? '/home/kansei/LogoRewind-scratch/gh85/rings/cases.txt', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  cases.forEach((o, k) => {
    if (process.env.GH110_SHARD && k % 2 !== Number(process.env.GH110_SHARD)) return;
    const { image, background, crop } = cropToLogo(ring(o));
    const W = image.width, H = image.height;
    const { lab, cleaned } = stages(image, background, crop.scale);
    const why: string[] = [];
    (globalThis as any).__cross = (m: string) => ((globalThis as any).__lastCross = m);
    (globalThis as any).__circ = (m: string) => appendFileSync(out + '.circ', JSON.stringify(o) + ' crop ' + crop.scale.toFixed(3) + ' ' + crop.originX.toFixed(0) + ',' + crop.originY.toFixed(0) + ' ' + m + '\n');
    (globalThis as any).__why = (t: string, a: number, b: number, r: string) => why.push(`${Math.min(a, b)}-${Math.max(a, b)}|${t}|${r}`);
    (globalThis as any).__jlog = (r: any) => why.push(`${Math.min(r.a, r.b)}-${Math.max(r.a, r.b)}|band|J ${r.type} ${r.ok ? 'OK' : 'NO'} ${r.why} pa=${r.pa} pb=${r.pb} ea=${r.ea} eb=${r.eb} ${r.j3 ?? ''} ${r.width ?? ''} ${r.course ?? ''} ${r.bridge ?? ''} ${r.sides ?? ''}`);
    const joined = joinPieces(lab, cleaned, W, H, SEGMENT.MIN_REGION * W * H);
    (globalThis as any).__why = undefined;
    const navyOf = (labels: Int32Array) => {
      const m = new Map<number, number>();
      for (let i = 0; i < labels.length; i++) {
        const l = labels[i]!; if (!l) continue;
        const [r, g, b] = [image.data[i * 4]!, image.data[i * 4 + 1]!, image.data[i * 4 + 2]!];
        if (r < 60 && g < 70 && b > 50 && b < 110) m.set(l, (m.get(l) ?? 0) + 1);
      }
      return [...m].filter(([, n]) => n > 300);
    };
    const post = navyOf(joined);
    let line = `${JSON.stringify(o)} navy ${post.length}`;
    if (post.length > 1) {
      const pre = navyOf(cleaned).map(([l]) => l);
      for (let a = 0; a < pre.length; a++) for (let b = a + 1; b < pre.length; b++) {
        const key = `${Math.min(pre[a]!, pre[b]!)}-${Math.max(pre[a]!, pre[b]!)}|`;
        const rs = [...new Set(why.filter((w) => w.startsWith(key)).map((w) => w.slice(key.length)))];
        const main = rs.filter((r) => r.startsWith("band|"));
        line += `\n   ${pre[a]}-${pre[b]}: ${(main.length ? main : rs).slice(0, 10).join(' ;; ')}`;
      }
    }
    appendFileSync(out, line + '\n');
  });
});
