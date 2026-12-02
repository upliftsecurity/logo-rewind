// The cases and tools shared by the candidate-marking tests
// (small-size-marking.test.ts and small-size-windows.test.ts): hand-made and
// random cases laid out in windows, and the comparisons between them.
import {
  SMALL_SIZE,
  type Bounds,
  type Gradient,
  type GradientStop,
  type LogoDocument,
  type SmallSizeVersion,
  type SmallSizeView,
  type SmallSizeWarning,
} from '../src/index.ts';
import { analyzeSmallSize, smallSizeContext } from '../src/small/check.ts';
import { markOutlines, markingScale } from '../src/small/marking.ts';
import { BLACK, Layout, grey, solidPaint, warningsIn } from './small-size-helpers.ts';
import { rasterizer } from './measure-helpers.ts';

/**
 * The full run (LR_SMALL_SIZE_FULL=1): the listed cases at every eighth of a
 * frame px, 200 random cases per size, and the test logos at 64@2x too. It
 * takes about 45 minutes, so a plain run takes fewer cases at every size: the
 * listed cases at every other eighth, 10 random cases per size, and the test
 * logos at 48@1x only.
 */
export const FULL = process.env.LR_SMALL_SIZE_FULL === '1';
export const RANDOM_CASES = Number(process.env.LR_SMALL_SIZE_RANDOM ?? (FULL ? 200 : 10));
export const FIXTURE_SIDES = FULL ? [48, 128] : [48];

export const F = SMALL_SIZE.FRAME;
export const VERSIONS: SmallSizeVersion[] = ['gradient', 'flat'];

/** The thin and gap warnings in each window, compared as plain values. */
export function inWindows(views: SmallSizeView[], windows: Bounds[]): Array<Array<Pick<SmallSizeWarning, 'kind' | 'pixels' | 'borderline' | 'width'>>> {
  const out = [];
  for (const view of views) {
    for (const w of windows) out.push(warningsIn(view, w).map(({ kind, pixels, borderline, width }) => ({ kind, pixels, borderline, ...(width === undefined ? {} : { width }) })));
  }
  return out;
}

/** Every thin and gap pixel the analysis decides inside `windows`, as frame pixels, must be marked by the outlines alone. */
export async function outlinesMarkAll(doc: LogoDocument, side: number, version: SmallSizeVersion, windows: Bounds[]): Promise<{ decided: number; unmarked: number }> {
  const a = (await analyzeSmallSize(doc, side, version, rasterizer, windows))!;
  const ctx = (await smallSizeContext(doc, version, rasterizer))!;
  const marks = markOutlines(ctx, F, markingScale(F, side, a.scale));
  const perFrame = a.scale / (F / side);
  let unmarked = 0;
  for (const k of a.collector.keys) {
    const fx = Math.floor(a.collector.x(k) / perFrame);
    const fy = Math.floor(a.collector.y(k) / perFrame);
    if (!marks[fy * F + fx]) unmarked++;
  }
  return { decided: a.collector.keys.length, unmarked };
}

// ---------------------------------------------------------------------------
// Cases

export type Build = (L: Layout, x: number, y: number) => void;

/** A slit then a bar beside a large shape's straight edge, all within `within` target px of it. */
export const besideEdge =
  (slit: number, bar: number, offset: number): Build =>
  (L, x, y) => {
    const edge = x + 6 + offset;
    L.rect(x + 1, y + 2, edge - x - 1, 12);
    L.rect(edge + slit, y + 2, bar, 12);
  };

/** The same along a curve: a disc, then a ring around it. */
export const besideCurve =
  (slit: number, bar: number, offset: number): Build =>
  (L, x, y) => {
    const r = 5 + offset;
    L.circle(x + 8, y + 8, r);
    L.ring(x + 8, y + 8, r + slit + bar, bar);
  };

/** The slit as a notch in the shape's own outline, leaving a bar of the shape beyond it. */
export const notched =
  (slit: number, bar: number, offset: number): Build =>
  (L, x, y) => {
    const e = x + 7 + offset;
    L.polygon([
      [
        [x + 1, y + 2],
        [e - bar - slit, y + 2],
        [e - bar - slit, y + 12],
        [e - bar, y + 12],
        [e - bar, y + 2],
        [e, y + 2],
        [e, y + 14],
        [x + 1, y + 14],
      ],
    ]);
  };

/** The glow cases: a thin bar in a glow under 0.5, a slit between shapes at 0.8, a faint bar lifting a 0.45 glow over 0.5. */
export const glowCases: Array<[string, Build]> = [
  [
    'a 0.5 px bar inside a flat glow at 0.3',
    (L, x, y) => {
      L.rect(x + 2, y + 2, 12, 12, solidPaint(BLACK, 0.3));
      L.rect(x + 7.7, y + 4, 0.5, 8);
    },
  ],
  [
    'a 0.5 px bar inside a radial glow fading to 0',
    (L, x, y) => {
      const id = `glow-${x}-${y}`;
      const glow = L.gradient(id, { kind: 'radial', cx: x + 8, cy: y + 8, r: 6, stops: [{ offset: 0, color: BLACK, opacity: 0.45 }, { offset: 1, color: BLACK, opacity: 0 }] });
      L.add({ kind: 'rect', x: (x + 2) * L.unit, y: (y + 2) * L.unit, width: 12 * L.unit, height: 12 * L.unit, rotation: 0 }, glow, solidPaint(BLACK, 0.2));
      L.rect(x + 7.7, y + 4, 0.5, 8);
    },
  ],
  [
    'a 0.5 px slit between shapes at opacity 0.8',
    (L, x, y) => {
      L.rect(x + 3, y + 3, 4.5, 10, solidPaint(BLACK, 0.8));
      L.rect(x + 8, y + 3, 4.5, 10, solidPaint(BLACK, 0.8));
    },
  ],
  [
    'a faint 0.5 px bar lifting a 0.45 glow over 0.5',
    (L, x, y) => {
      L.rect(x + 2, y + 2, 12, 12, solidPaint(BLACK, 0.45));
      L.rect(x + 7.7, y + 4, 0.5, 8, solidPaint(BLACK, 0.1));
    },
  ],
];

/**
 * The listed cases at one side: each shape at every eighth of a frame px from
 * the large shape's edge. A plain run takes every other eighth, and at 1024
 * device px the two pairs take turns at them.
 */
export function listedCases(side: number): Array<[string, Build]> {
  const pairs: Array<[number, number]> = side >= 1024 ? [[0.3, 0.4], [0.1, 0.2]] : [[0.2, 0.3]];
  const cases: Array<[string, Build]> = [];
  for (const [p, [slit, bar]] of pairs.entries()) {
    const step = FULL ? 1 : 2 * pairs.length;
    for (let k = FULL ? 0 : 2 * p; k < 8; k += step) {
      const offset = (k / 8) * (side / F); // k/8 of a frame px, in target px
      cases.push([`slit ${slit}, bar ${bar} beside an edge, offset ${k}/8`, besideEdge(slit, bar, offset)]);
      cases.push([`slit ${slit}, bar ${bar} beside a curve, offset ${k}/8`, besideCurve(slit, bar, offset)]);
      cases.push([`slit ${slit} as a notch, bar ${bar}, offset ${k}/8`, notched(slit, bar, offset)]);
    }
  }
  return [...cases, ...glowCases];
}

// A small seeded random number generator, so the cases are the same each run.
export function generator(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** A turned polygon: `pts` about (cx, cy) by `angle` radians. */
export function turned(pts: Array<[number, number]>, cx: number, cy: number, angle: number): Array<[number, number]> {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return pts.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
}

export const KINDS = ['bar', 'slit', 'notch', 'speck', 'hole', 'corner', 'bend', 'steep fade', 'gentle fade'] as const;

/** One random item of a kind, centred near (cx, cy), staying within 6 target px of it. */
export function randomItem(L: Layout, rnd: () => number, kind: (typeof KINDS)[number], cx: number, cy: number, id: string): void {
  const angle = rnd() * Math.PI;
  const width = 0.05 + rnd() * 1.5;
  const shade = rnd() < 0.7 ? BLACK : grey(Math.floor(rnd() * 140));
  switch (kind) {
    case 'bar': {
      const len = 1 + rnd() * 7;
      L.polygon([turned([[cx - len / 2, cy - width / 2], [cx + len / 2, cy - width / 2], [cx + len / 2, cy + width / 2], [cx - len / 2, cy + width / 2]], cx, cy, angle)], solidPaint(shade));
      return;
    }
    case 'slit': {
      const len = 2 + rnd() * 6;
      L.polygon([turned([[cx - 3 - width / 2, cy - len / 2], [cx - width / 2, cy - len / 2], [cx - width / 2, cy + len / 2], [cx - 3 - width / 2, cy + len / 2]], cx, cy, angle)], solidPaint(shade));
      L.polygon([turned([[cx + width / 2, cy - len / 2], [cx + 3 + width / 2, cy - len / 2], [cx + 3 + width / 2, cy + len / 2], [cx + width / 2, cy + len / 2]], cx, cy, angle)], solidPaint(shade));
      return;
    }
    case 'notch': {
      const depth = 0.5 + rnd() * 4.5;
      L.polygon([
        turned(
          [
            [cx - 4, cy - 4],
            [cx - width / 2, cy - 4],
            [cx - width / 2, cy - 4 + depth],
            [cx + width / 2, cy - 4 + depth],
            [cx + width / 2, cy - 4],
            [cx + 4, cy - 4],
            [cx + 4, cy + 4],
            [cx - 4, cy + 4],
          ],
          cx,
          cy,
          angle,
        ),
      ], solidPaint(shade));
      return;
    }
    case 'speck':
      L.circle(cx, cy, 0.05 + rnd() * 0.75, solidPaint(shade));
      return;
    case 'hole': {
      const r = 1 + rnd() * 2.5;
      L.ring(cx, cy, r, Math.min(r - 0.05, 0.3 + rnd() * r), solidPaint(shade)); // a hole of radius 0.05 px and up
      return;
    }
    case 'corner': {
      const apex = ((5 + rnd() * 85) * Math.PI) / 180;
      const len = 3 + rnd() * 3;
      L.polygon([turned([[cx, cy], [cx + len * Math.cos(apex / 2), cy + len * Math.sin(apex / 2)], [cx + len * Math.cos(apex / 2), cy - len * Math.sin(apex / 2)]], cx, cy, angle)], solidPaint(shade));
      return;
    }
    case 'bend': {
      const r = 0.3 + rnd() * 2;
      L.ring(cx, cy, r, Math.min(r - 0.02, 0.1 + rnd() * r), solidPaint(shade));
      return;
    }
    case 'steep fade':
    case 'gentle fade': {
      const steep = kind === 'steep fade';
      const mid = 0.2 + rnd() * 0.6;
      const spread = steep ? rnd() * 0.05 : 0.3 + rnd() * 0.4;
      const a = rnd() < 0.5 ? 1 : 0.3 + rnd() * 0.7;
      const stops: GradientStop[] = [
        { offset: Math.max(0, mid - spread / 2), color: shade, opacity: a },
        { offset: Math.min(1, mid + spread / 2), color: shade, opacity: rnd() < 0.5 ? 0 : a * rnd() },
      ];
      const g: Gradient =
        rnd() < 0.5
          ? { kind: 'linear', x1: cx - 4 * Math.cos(angle), y1: cy - 4 * Math.sin(angle), x2: cx + 4 * Math.cos(angle), y2: cy + 4 * Math.sin(angle), stops }
          : { kind: 'radial', cx, cy, r: 2 + rnd() * 4, stops };
      const paint = L.gradient(`${kind.replace(' ', '-')}-${id}`, g);
      const s = 3 + rnd() * 3;
      L.add({ kind: 'rect', x: (cx - s) * L.unit, y: (cy - s) * L.unit, width: 2 * s * L.unit, height: 2 * s * L.unit, rotation: 0 }, paint, solidPaint(shade, a));
      return;
    }
  }
}

/**
 * Cases laid out in windows 16 target px across with 8 px of nothing between
 * them, from the frame's top left: as many documents as they need.
 */
export function windowed(side: number, builds: Build[]): Array<{ doc: LogoDocument; windows: Bounds[]; first: number }> {
  const perRow = Math.floor((side - 8) / 24);
  const perDoc = perRow * perRow;
  const out = [];
  for (let first = 0; first < builds.length; first += perDoc) {
    const L = new Layout(side);
    const windows: Bounds[] = [];
    builds.slice(first, first + perDoc).forEach((build, i) => {
      const x = 8 + (i % perRow) * 24;
      const y = 8 + Math.floor(i / perRow) * 24;
      build(L, x, y);
      windows.push({ x, y, width: 16, height: 16 });
    });
    out.push({ doc: L.document(), windows, first });
  }
  return out;
}

/** The random cases at one side: `count` of them, each one item or two close together. */
export function randomCases(count: number, seed: number): Build[] {
  const rnd = generator(seed);
  const out: Build[] = [];
  for (let i = 0; i < count; i++) {
    const first = KINDS[Math.floor(rnd() * KINDS.length)]!;
    const second = rnd() < 0.4 ? KINDS[Math.floor(rnd() * KINDS.length)]! : null;
    const dx = (rnd() - 0.5) * 6;
    const dy = (rnd() - 0.5) * 6;
    const local = rnd() * 2 ** 32;
    out.push((L, x, y) => {
      const r = generator(local);
      randomItem(L, r, first, x + 8, y + 8, `${i}a`);
      if (second) randomItem(L, r, second, x + 8 + dx / 2, y + 8 + dy / 2, `${i}b`);
    });
  }
  return out;
}
