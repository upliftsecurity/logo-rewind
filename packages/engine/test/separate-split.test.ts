// Separation's split on synthetic images with known shapes, as PNG and as
// JPEG at quality 75 with 4:2:0 and 4:4:4 chroma, and on a made-up logo:
// stripes a lock cuts.
import { describe, expect, test } from 'vitest';
import { SEGMENT, cropToLogo, splitShapes, type Color, type RgbaImage } from '../src/index.ts';
import {
  CROSS_BG,
  HUE_BG,
  PAINT_BG,
  SEE_THROUGH,
  areas,
  crossingImages,
  huePair,
  matchRegions,
  paintImages,
  stripedShield,
  viaJpeg,
  type Sampling,
  type ShieldLayout,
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

/** For each label, how many of its stripe-coloured pixels lie in each stripe. */
function stripesPerLabel(layout: Partial<ShieldLayout>): Map<number, Map<number, number>> {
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
];

describe('parallel stripes across a shield, with a lock over two of them', { timeout: 600_000 }, () => {
  test.each(LAYOUTS)('%s: no shape holds pieces of two stripes', (_name, layout) => {
    for (const [label, m] of stripesPerLabel(layout)) expect(stripesOf(m), `label ${label}`).toHaveLength(1);
  });

  test('a stripe the lock cuts in pieces still comes out as one shape', () => {
    // The grey lock is a shape of its own, so the second stripe's pieces on
    // either side of it, and the piece inside its shackle, join across it.
    const labels = [...stripesPerLabel({ lock: '#d8d8d8' })].filter(([, m]) => stripesOf(m).includes(2));
    expect(labels).toHaveLength(1);
  });
});
