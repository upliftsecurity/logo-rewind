// Clean-ups after the split: regions that are not shapes join a neighbour.
//   Slivers: a region with no part 3 px wide (no pixel 2 px or more from its
//   outside) joins the neighbour it shares the most boundary with.
//   Blends: a region that is only the anti-aliased blend along an edge (over
//   80% of it within 2 px of its outside: a strip up to 4 px wide) whose
//   colour is a mix of two neighbours' colours (phase 0's blend test: within
//   CIEDE2000 5 of a linear-light mix, 5–95% of the way) joins the closer of
//   the two.
// Specks need no step of their own: every region grows from a seed of at
// least the smallest region size.
import type { Color } from '../model/types.ts';
import { deltaE2000, rgbToLab, srgbToLinear } from '../measure/color-math.ts';
import { insideDistance } from '../measure/raster-ops.ts';
import { labToRgb, linearToSrgb8 } from './color.ts';
import { flatColours, regionMask } from './join.ts';

export const CLEANUP = {
  /** A sliver has no pixel this far (px) from its outside: nothing 3 px wide. */
  SLIVER_INSIDE: 2,
  /** A blend's colour is within this CIEDE2000 of a mix of two neighbours' colours. */
  BLEND_DE: 5,
  /** ... and under this share of its pixels lies more than BLEND_DEPTH px from its outside. */
  BLEND_CORE: 0.2,
  BLEND_DEPTH: 2,
};

type Lab3 = [number, number, number];

/** How close `c` comes to a linear-light mix of `a` and `b`, 5–95% of the way (CIEDE2000). */
function distanceToMix(c: Color, a: Color, b: Color): number {
  const la = [srgbToLinear(a.r), srgbToLinear(a.g), srgbToLinear(a.b)];
  const lb = [srgbToLinear(b.r), srgbToLinear(b.g), srgbToLinear(b.b)];
  const lc = [srgbToLinear(c.r), srgbToLinear(c.g), srgbToLinear(c.b)];
  const d = [lb[0]! - la[0]!, lb[1]! - la[1]!, lb[2]! - la[2]!];
  const dd = d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2;
  if (!dd) return Infinity;
  const t = Math.max(0.05, Math.min(0.95, ((lc[0]! - la[0]!) * d[0]! + (lc[1]! - la[1]!) * d[1]! + (lc[2]! - la[2]!) * d[2]!) / dd));
  const mix = [0, 1, 2].map((q) => linearToSrgb8(la[q]! + t * d[q]!)) as [number, number, number];
  const m = rgbToLab(mix[0], mix[1], mix[2]);
  const k = rgbToLab(c.r, c.g, c.b);
  return deltaE2000(k[0], k[1], k[2], m[0], m[1], m[2]);
}

/**
 * Slivers and blends join a neighbour (0, the background, counts as one).
 * Changes `labels`; returns how many regions joined.
 */
export function cleanUp(lab: Float32Array, labels: Int32Array, W: number, H: number, background: Color): number {
  let max = 0;
  for (const l of labels) if (l > max) max = l;
  const ids = Array.from({ length: max }, (_, k) => k + 1);
  const colours = flatColours(lab, labels, W, H, ids);
  const rgb = new Map<number, Color>([[0, background]]);
  for (const [l, c] of colours) rgb.set(l, labToRgb(c[0], c[1], c[2]));
  // Shared boundary (4-neighbour pairs) between every two labels.
  const border = new Map<number, Map<number, number>>();
  const link = (a: number, b: number) => {
    if (a === b) return;
    for (const [p, q] of [
      [a, b],
      [b, a],
    ] as [number, number][]) {
      let m = border.get(p);
      if (!m) border.set(p, (m = new Map()));
      m.set(q, (m.get(q) ?? 0) + 1);
    }
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (x + 1 < W) link(labels[i]!, labels[i + 1]!);
      if (y + 1 < H) link(labels[i]!, labels[i + W]!);
    }
  }
  const target = new Map<number, number>();
  for (const l of colours.keys()) {
    const nb = border.get(l);
    if (!nb || !nb.size) continue;
    const r = regionMask(labels, W, H, l)!;
    const [x0, y0, x1] = r.box;
    const d = insideDistance(r.mask, x1 - x0 + 1, r.mask.length / (x1 - x0 + 1));
    let deepest = 0;
    let core = 0;
    let n = 0;
    for (let i = 0; i < d.length; i++) {
      if (!r.mask[i]) continue;
      n++;
      if (d[i]! > deepest) deepest = d[i]!;
      if (d[i]! > CLEANUP.BLEND_DEPTH) core++;
    }
    if (deepest < CLEANUP.SLIVER_INSIDE) {
      target.set(l, [...nb].sort((p, q) => q[1] - p[1] || p[0] - q[0])[0]![0]);
      continue;
    }
    if (core / n >= CLEANUP.BLEND_CORE) continue;
    const c = rgb.get(l)!;
    const k = colours.get(l)! as Lab3;
    const others = [...nb.keys()].filter((q) => rgb.has(q));
    let best: number | undefined;
    let bestDE = Infinity;
    for (let a = 0; a < others.length; a++) {
      for (let b = a + 1; b < others.length; b++) {
        const A = others[a]!;
        const B = others[b]!;
        if (distanceToMix(c, rgb.get(A)!, rgb.get(B)!) >= CLEANUP.BLEND_DE) continue;
        for (const q of [A, B]) {
          const o = rgb.get(q)!;
          const ol = rgbToLab(o.r, o.g, o.b);
          const de = deltaE2000(k[0], k[1], k[2], ol[0], ol[1], ol[2]);
          if (de < bestDE) {
            bestDE = de;
            best = q;
          }
        }
      }
    }
    if (best !== undefined) target.set(l, best);
  }
  if (!target.size) return 0;
  const parent = Int32Array.from({ length: max + 1 }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  for (const [l, t] of target) parent[find(l)] = find(t);
  for (let i = 0; i < labels.length; i++) if (labels[i]) labels[i] = find(labels[i]!);
  return target.size;
}
