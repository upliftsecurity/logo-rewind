// Separation's split on synthetic images with known shapes, as PNG and as
// JPEG at quality 75 with 4:2:0 and 4:4:4 chroma.
import { describe, expect, test } from 'vitest';
import { SEGMENT, splitShapes, type Color, type RgbaImage } from '../src/index.ts';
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
  viaJpeg,
  type Sampling,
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
