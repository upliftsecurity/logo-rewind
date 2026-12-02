import { describe, expect, it } from 'vitest';
import { hardEdges, rgbToLab } from '../src/index.ts';
import { findSites, longestStretch, nearestDistances } from '../src/measure/sites.ts';

/** A grey image whose columns step from `lo` to `hi` over a linear ramp `ramp` px wide, centred at x = 40. */
function rampImage(ramp: number, lo: [number, number, number], hi: [number, number, number]) {
  const w = 80;
  const h = 20;
  const lab = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = x + 0.5 - 40;
      const t = ramp === 0 ? (c < 0 ? 0 : 1) : Math.min(1, Math.max(0, c / ramp + 0.5));
      const rgb = lo.map((v, i) => Math.round(v + (hi[i]! - v) * t)) as [number, number, number];
      lab.set(rgbToLab(...rgb), (y * w + x) * 3);
    }
  }
  return { lab, w, h };
}

function hardColumns(img: { lab: Float32Array; w: number; h: number }): number[] {
  const e = hardEdges(img.lab, img.w, img.h);
  const cols: number[] = [];
  for (let x = 0; x < img.w; x++) if (e.band[10 * img.w + x]) cols.push(x);
  return cols;
}

describe('hard edges', () => {
  it('keeps a sharp step of low contrast', () => {
    // About 12 ΔE (CIE76): a step a person sees as a clear edge.
    const step = rampImage(0, [120, 120, 120], [150, 150, 150]);
    const cols = hardColumns(step);
    expect(cols.length).toBeGreaterThan(0);
    expect(cols.every((x) => Math.abs(x - 39.5) <= 2)).toBe(true);
  });

  it('drops a steep ramp of high contrast 5 px wide: a fade, not an edge', () => {
    expect(hardColumns(rampImage(5, [40, 40, 40], [200, 200, 200]))).toEqual([]);
    expect(hardColumns(rampImage(4, [40, 40, 40], [200, 200, 200]))).toEqual([]);
  });

  it('keeps an anti-aliased step up to 3 px wide', () => {
    expect(hardColumns(rampImage(2, [40, 40, 40], [200, 200, 200])).length).toBeGreaterThan(0);
    expect(hardColumns(rampImage(3, [40, 40, 40], [200, 200, 200])).length).toBeGreaterThan(0);
  });

  it('ignores changes too small to see', () => {
    expect(hardColumns(rampImage(0, [120, 120, 120], [126, 126, 126]))).toEqual([]);
  });
});

describe('edge sites', () => {
  it('weights a diagonal staircase by its Euclidean length', () => {
    // A 45° boundary across a 60 x 60 image, and an axis-aligned one.
    const w = 60;
    const diag = new Uint8Array(w * w);
    const straight = new Uint8Array(w * w);
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        diag[y * w + x] = x > y ? 1 : 0;
        straight[y * w + x] = x >= 30 ? 1 : 0;
      }
    }
    const meanWeight = (s: ReturnType<typeof findSites>) => {
      let t = 0;
      let n = 0;
      for (let k = 0; k < s.count; k++) {
        const x = s.gx[k]! / 2;
        const y = s.gy[k]! / 2;
        if (x > 10 && x < 50 && y > 10 && y < 50) {
          t += s.weight[k]!;
          n++;
        }
      }
      return t / n;
    };
    expect(meanWeight(findSites(straight, w, w))).toBe(1);
    // A 45° staircase has √2 sites per px of length, so each stands for 1/√2 px.
    expect(meanWeight(findSites(diag, w, w))).toBeCloseTo(Math.SQRT1_2, 3);
  });

  it('finds exact nearest distances', () => {
    const d = nearestDistances([0, 10, 100.5], [0, 0, 7], [3, 10, 100], [4, 1, 7]);
    expect(Array.from(d)).toEqual([5, 1, 0.5]);
    expect(Array.from(nearestDistances([1], [1], [], []))).toEqual([Infinity]);
  });

  it('measures the longest connected stretch', () => {
    const w = 40;
    const ids = new Uint8Array(w * w);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) ids[y * w + x] = x >= 20 ? 1 : 0;
    const s = findSites(ids, w, w);
    const xs = Array.from(s.gx, (v) => v / 2);
    const ys = Array.from(s.gy, (v) => v / 2);
    // Sites in rows 5–14 and 20–24: the longer run is 10 px.
    const far = (k: number) => (ys[k]! > 5 && ys[k]! < 15) || (ys[k]! > 20 && ys[k]! < 25);
    expect(longestStretch(xs, ys, s.weight, far)).toBeCloseTo(10, 6);
    // Centre-line points 3 px apart join only with a longer reach.
    expect(longestStretch([0, 3, 6], [0, 0, 0], [3, 3, 3], () => true)).toBe(3);
    expect(longestStretch([0, 3, 6], [0, 0, 0], [3, 3, 3], () => true, 4.5)).toBe(9);
  });
});
