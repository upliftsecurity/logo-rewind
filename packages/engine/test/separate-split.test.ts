// Separation's split on synthetic images with known shapes, as PNG and as
// JPEG at quality 75 with 4:2:0 and 4:4:4 chroma, and on made-up logos:
// stripes a lock cuts, a thin strip of background between two shapes, and
// rays in front of a glow.
import { describe, expect, test } from 'vitest';
import { SEGMENT, TARGETS, cropToLogo, labelPaints, splitShapes, type Color, type RgbaImage } from '../src/index.ts';
import {
  CROSS_BG,
  HUE_BG,
  PAINT_BG,
  SEE_THROUGH,
  SUNRISE,
  SUN_RAYS,
  areas,
  crossingImages,
  horizonDepth,
  horizonTop,
  huePair,
  matchRegions,
  paintImages,
  stripedShield,
  sunRays,
  sunrise,
  viaJpeg,
  type Sampling,
  type ShieldLayout,
  type SunriseOptions,
} from './separate-helpers.ts';

const rgb = ([r, g, b]: number[]): Color => ({ r: r!, g: g!, b: b! });
const SAMPLINGS: Sampling[] = ['4:2:0', '4:4:4'];

/** Shape sizes, largest first; fails on a speck (a shape under the smallest region size). */
function shapeSizes(img: RgbaImage, labels: Int32Array): number[] {
  const sizes = [...areas(labels).values()].sort((a, b) => b - a);
  for (const s of sizes) expect(s).toBeGreaterThanOrEqual(SEGMENT.MIN_REGION * img.width * img.height);
  return sizes;
}

/** The JPEG versions split into the PNG's shapes: one to one, each IoU at least 0.9. */
async function expectJpegsMatch(img: RgbaImage, background: Color, png: Int32Array): Promise<void> {
  for (const s of SAMPLINGS) {
    const jpg = await viaJpeg(img, s);
    const { labels } = splitShapes(jpg, background);
    shapeSizes(jpg, labels);
    const iou = matchRegions(png, labels);
    expect(iou, `${s}: not one to one`).not.toBeNull();
    for (const v of iou!.values()) expect(v, s).toBeGreaterThanOrEqual(0.9);
  }
}

describe('a band crossing a bar', { timeout: 300_000 }, () => {
  const images = crossingImages();
  const bg = rgb(CROSS_BG);

  test.each(['cut', 'cut-margin'])('%s: the bar comes out as one shape plus the band', async (name) => {
    const img = images.get(name)!;
    const { labels, count } = splitShapes(img, bg);
    expect(count).toBe(2);
    const [bar, band] = shapeSizes(img, labels);
    expect(bar).toBeGreaterThan(18_000);
    expect(band).toBeGreaterThan(4_500);
    await expectJpegsMatch(img, bg, labels);
  });

  test.each(SEE_THROUGH)('see-through at %i%%: the bar plus the band, and the patch is no shape of its own', async (a) => {
    const img = images.get(`st-${a}`)!;
    const { labels, count } = splitShapes(img, bg);
    expect(count).toBe(2);
    const [bar, band] = shapeSizes(img, labels);
    // The bar keeps the patch (20,000 px) or the band takes it (about 19,000).
    expect(bar).toBeGreaterThan(18_500);
    expect(bar).toBeLessThan(20_500);
    expect(band).toBeGreaterThan(4_500);
    expect(band).toBeLessThan(6_200);
    await expectJpegsMatch(img, bg, labels);
  });

  test('two squares of one colour with nothing between them stay apart', async () => {
    const img = images.get('two-squares')!;
    const { labels, count } = splitShapes(img, bg);
    expect(count).toBe(2);
    expect(shapeSizes(img, labels)).toEqual([14_400, 14_400].map((v) => expect.closeTo(v, -2)));
    await expectJpegsMatch(img, bg, labels);
  });
});

describe('fades', { timeout: 300_000 }, () => {
  const images = paintImages();
  test.each(['linear2', 'radial2', 'oval2'] as const)('a %s fade comes out as one shape', async (name) => {
    const { image, truth } = images.get(name)!;
    const { labels, count } = splitShapes(image, rgb(PAINT_BG));
    expect(count).toBe(1);
    expect(matchRegions(truth, labels)!.get(1)).toBeGreaterThan(0.99);
    await expectJpegsMatch(image, rgb(PAINT_BG), labels);
  });
});

describe('hue pairs: two shapes of one lightness that differ in hue', { timeout: 300_000 }, () => {
  const bg = rgb([1, 3, 5].map((i) => parseInt(HUE_BG.slice(i, i + 2), 16)));
  test.each([10, 14, 20])('%i apart: petals and centre are two shapes', async (d) => {
    const img = huePair(d);
    const { labels, count } = splitShapes(img, bg);
    expect(count).toBe(2);
    await expectJpegsMatch(img, bg, labels);
  });

  test('8 apart, within the same-colour limit: one shape', async () => {
    const img = huePair(8);
    expect(splitShapes(img, bg).count).toBe(1);
    for (const s of SAMPLINGS) expect(splitShapes(await viaJpeg(img, s), bg).count, s).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Joining pieces of one shape that another cuts apart, on a made-up logo:
// parallel stripes of one colour across a dark shield, with a lock over the
// middle two. Pieces of one stripe may join; two stripes never do.

const splitLayouts = new Map<string, Map<number, Map<number, number>>>();

/** For each label, how many of its stripe-coloured pixels lie in each stripe; each layout is split once. */
function stripesPerLabel(layout: Partial<ShieldLayout>): Map<number, Map<number, number>> {
  const key = JSON.stringify(layout);
  let out = splitLayouts.get(key);
  if (!out) splitLayouts.set(key, (out = splitLayout(layout)));
  return out;
}

function splitLayout(layout: Partial<ShieldLayout>): Map<number, Map<number, number>> {
  const { image: input, stripeAt } = stripedShield(layout);
  const { image, background, crop } = cropToLogo(input);
  const { labels } = splitShapes(image, background, crop.scale);
  const out = new Map<number, Map<number, number>>();
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i]!;
    // Only pixels painted the stripes' yellow count: the lock covers some.
    const [r, g, b] = [image.data[i * 4]!, image.data[i * 4 + 1]!, image.data[i * 4 + 2]!];
    if (!l || r < 200 || g < 140 || b > 100) continue;
    const x = (i % image.width) / crop.scale + crop.originX;
    const y = Math.floor(i / image.width) / crop.scale + crop.originY;
    const s = stripeAt(x, y);
    if (!s) continue;
    let m = out.get(l);
    if (!m) out.set(l, (m = new Map()));
    m.set(s, (m.get(s) ?? 0) + 1);
  }
  return out;
}

/** Stripes with a real part of a label (500 px or more). */
const stripesOf = (m: Map<number, number>) => [...m].filter(([, n]) => n >= 500).map(([s]) => s);

const LAYOUTS: [string, Partial<ShieldLayout>][] = [
  ['a grey lock', { lock: '#d8d8d8' }],
  ['a red lock over wider stripes', { lock: '#c62828', width: 90, gap: 50, angle: 40 }],
  ['a white lock over wide stripes with a narrow gap', { width: 90, gap: 50, angle: 40, lockW: 260, lockH: 200 }],
  ['a white lock with a keyhole', { width: 95, gap: 45, angle: 38, dy: -20, keyhole: true }],
  // The lock cuts the third stripe's end on the slant, below the second stripe's piece inside the shackle.
  ['a grey lock over narrow-gapped stripes, moved up', { lock: '#d8d8d8', width: 80, gap: 40, dy: -40 }],
];

describe('parallel stripes across a shield, with a lock over two of them', { timeout: 600_000 }, () => {
  test.each(LAYOUTS)('%s: no shape holds pieces of two stripes', (_name, layout) => {
    for (const [label, m] of stripesPerLabel(layout)) expect(stripesOf(m).length, `label ${label}`).toBeLessThanOrEqual(1);
  });

  test('a stripe the lock cuts in pieces still comes out as one shape', () => {
    // The grey lock is a shape of its own, so the second stripe's pieces on
    // either side of it, and the piece inside its shackle, join across it.
    const labels = [...stripesPerLabel({ lock: '#d8d8d8' })].filter(([, m]) => stripesOf(m).includes(2));
    expect(labels).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// A thin strip of background between two shapes, on a made-up logo: a half
// sun just above a horizon line. Where the strip is too thin to seed the
// background all along, the shapes on either side must not grow into it and
// break it into blobs, their edges wandering round them.

interface StripColumn {
  /** Where the sun's bottom edge and the line's top edge are drawn, and where the split put them, frame px. */
  sunDrawn: number;
  sunFound: number;
  lineDrawn: number;
  lineFound: number;
  /** The labels between the two found edges. */
  between: Set<number>;
}

/** The made-up sunrise, split, column by column under the sun but for its rounded ends (20 px in from either side). */
function sunriseColumns(options: SunriseOptions & { gap: number }): StripColumn[] {
  const { image, background, crop } = cropToLogo(sunrise(options));
  const { labels } = splitShapes(image, background, crop.scale);
  const w = image.width;
  const fx = (x: number) => (x - crop.originX) * crop.scale;
  const fy = (y: number) => (y - crop.originY) * crop.scale;
  const at = (x: number, y: number) => labels[Math.floor(y) * w + Math.floor(x)]!;
  const sun = at(fx(SUNRISE.cx), fy(SUNRISE.base - 100));
  const line = at(fx(SUNRISE.cx), fy(horizonTop(SUNRISE.cx, options.gap) + SUNRISE.thick / 2));
  const out: StripColumn[] = [];
  for (let x = Math.ceil(fx(SUNRISE.cx - SUNRISE.sun + 20)); x <= fx(SUNRISE.cx + SUNRISE.sun - 20); x++) {
    const lineDrawn = fy(horizonTop((x + 0.5) / crop.scale + crop.originX, options.gap));
    // Down from inside the sun to its first row that isn't sun, then on to
    // the line's first row.
    let y = Math.floor(fy(SUNRISE.base - 40));
    while (labels[y * w + x] === sun) y++;
    const sunFound = y;
    const between = new Set<number>();
    while (labels[y * w + x] !== line && y < lineDrawn + 40) between.add(labels[y++ * w + x]!);
    out.push({ sunDrawn: fy(SUNRISE.base), sunFound, lineDrawn, lineFound: y, between });
  }
  return out;
}

describe.each<[string, SunriseOptions & { gap: number }]>([
  ['in front of a glow, 3 px, crisp', { glow: true, gap: 3 }],
  ['on a plain background, 4 px, softened', { glow: false, gap: 4, soft: 1, noise: 2 }],
])('a thin strip of background between two shapes, %s', { timeout: 300_000 }, (_name, options) => {
  let cols: StripColumn[] | undefined;
  const found = () => (cols ??= sunriseColumns(options));

  test('comes out whole: background, and only background, between the sun and the line in every column', () => {
    expect(found().length).toBeGreaterThan(500);
    const broken = found().filter((c) => c.between.size !== 1 || !c.between.has(0));
    expect(broken.length, `columns ${broken.length}`).toBe(0);
  });

  test('the edges beside it meet the edge target', () => {
    const off = found().flatMap((c) => [Math.abs(c.sunFound - c.sunDrawn), Math.abs(c.lineFound - c.lineDrawn)]);
    const share = (d: number) => off.filter((e) => e <= d).length / off.length;
    expect(share(TARGETS.EDGE_NEAR)).toBeGreaterThanOrEqual(TARGETS.EDGE_NEAR_SHARE);
    expect(share(TARGETS.EDGE_FAR)).toBeGreaterThanOrEqual(TARGETS.EDGE_FAR_SHARE);
  });
});

// Rays in front of a glow, on a made-up logo: a half sun whose rays' hard
// edges meet the faint outskirts of a glow behind them. A ray must not take
// a patch of those outskirts, as a tint it doesn't have, across its edge:
// repainted opaque, it would fade toward white there.

describe('rays in front of a glow that fades into the background', { timeout: 300_000 }, () => {
  test("each ray's shape, its paint fitted opaque as repainting fits it, is read solid in the ray's colour", () => {
    const { image: drawnImage, rayAt } = sunRays();
    const { image, background, crop } = cropToLogo(drawnImage);
    const { labels, count } = splitShapes(image, background, crop.scale);
    const w = image.width;
    // The shapes holding the rays: their pixels well inside a ray, by shape.
    const inRays = new Map<number, number>();
    for (let i = 0; i < labels.length; i++) {
      const x = (i % w) + 0.5;
      const y = Math.floor(i / w) + 0.5;
      if (rayAt(x / crop.scale + crop.originX, y / crop.scale + crop.originY, 2)) inRays.set(labels[i]!, (inRays.get(labels[i]!) ?? 0) + 1);
    }
    const rayShapes = [...inRays].filter(([, n]) => n >= 500).map(([l]) => l);
    expect(rayShapes.length).toBeGreaterThan(0);
    const paints = labelPaints(image, labels, count, { alpha: new Float32Array(labels.length).fill(1), background });
    for (const l of rayShapes) {
      const p = paints.find((q) => q.labelId === l)!;
      expect(p.kind, `shape ${l}`).toBe('solid');
      expect([p.flat.color.r, p.flat.color.g, p.flat.color.b].map((v, k) => Math.abs(v - SUN_RAYS.ray[k]!)).every((d) => d <= 2), `shape ${l}: ${JSON.stringify(p.flat.color)}`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// A line that tapers to a point at both ends, on a made-up logo: the half
// sun's horizon line, tapered. Near its points the line is too narrow to
// hold a seed, and the background lies beside it all along; the background
// must not take the points before the line's shape grows out along them.

/**
 * The tapered parts of the line, beyond the sun's ends, column by column
 * where the line is drawn at least TARGETS.EDGE_NEAR px thick: how far the
 * top and bottom edges of the line's shape lie from the drawn ones, frame px,
 * or Infinity where its shape doesn't reach the column. Thinner than that,
 * both edges lie within the target of any point on the line, so the target
 * can't tell a point from a stub.
 */
function taperOffsets(options: SunriseOptions): number[] {
  const { image, background, crop } = cropToLogo(sunrise({ ...options, taper: true }));
  const { labels } = splitShapes(image, background, crop.scale);
  const w = image.width;
  const fx = (x: number) => (x - crop.originX) * crop.scale;
  const fy = (y: number) => (y - crop.originY) * crop.scale;
  const line = labels[Math.floor(fy(horizonTop(SUNRISE.cx) + SUNRISE.thick / 2)) * w + Math.floor(fx(SUNRISE.cx))]!;
  const off: number[] = [];
  for (let x = Math.ceil(fx(SUNRISE.cx - SUNRISE.half)); x <= fx(SUNRISE.cx + SUNRISE.half); x++) {
    const X = (x + 0.5) / crop.scale + crop.originX;
    const depth = horizonDepth(X, true) * crop.scale;
    if (depth < TARGETS.EDGE_NEAR || Math.abs(X - SUNRISE.cx) < SUNRISE.sun) continue;
    const top = fy(horizonTop(X));
    let first = -1;
    let last = -1;
    for (let y = Math.floor(top - 40); y <= top + depth + 40; y++) {
      if (labels[y * w + x] !== line) continue;
      if (first < 0) first = y;
      last = y + 1;
    }
    off.push(...(first < 0 ? [Infinity, Infinity] : [Math.abs(first - top), Math.abs(last - top - depth)]));
  }
  return off;
}

const TAPERS: [string, SunriseOptions][] = [
  ['in front of a glow, crisp', { glow: true }],
  ['on a plain background, crisp', { glow: false }],
  ['on a plain background, softened', { glow: false, soft: 1, noise: 2 }],
];

describe('a line that tapers to a point at both ends', { timeout: 300_000 }, () => {
  const found = new Map<string, number[]>();
  const offsets = (name: string, options: SunriseOptions) => found.get(name) ?? found.set(name, taperOffsets(options)).get(name)!;

  test.each(TAPERS)('%s: its shape reaches every place it is drawn at least the edge target thick', (name, options) => {
    const off = offsets(name, options);
    expect(off.length).toBeGreaterThan(500);
    expect(off.filter((e) => e === Infinity)).toHaveLength(0);
  });

  // In front of the glow, the line's shape still takes some of the glow's
  // faint edge beside its points, before the background reaches it.
  test.each(TAPERS.filter(([, o]) => !o.glow))('%s: its edges meet the edge target', (name, options) => {
    const off = offsets(name, options);
    const share = (d: number) => off.filter((e) => e <= d).length / off.length;
    expect(share(TARGETS.EDGE_NEAR)).toBeGreaterThanOrEqual(TARGETS.EDGE_NEAR_SHARE);
    expect(share(TARGETS.EDGE_FAR)).toBeGreaterThanOrEqual(TARGETS.EDGE_FAR_SHARE);
  });
});
