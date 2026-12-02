// Paint kinds and fits on synthetic shapes, through the whole split.
import { describe, expect, test } from 'vitest';
import { labelPaints, splitShapes } from '../src/index.ts';
import { PAINT_BG, PAINT_CASES, paintImages } from './separate-helpers.ts';

const bg = { r: PAINT_BG[0], g: PAINT_BG[1], b: PAINT_BG[2] };

describe('paint kinds', { timeout: 300_000 }, () => {
  const images = paintImages();

  test.each(PAINT_CASES.filter((c) => c !== 'saddle'))('%s comes out as one shape, fitted within p95 2', (name) => {
    const { image } = images.get(name)!;
    const { labels, count } = splitShapes(image, bg);
    expect(count).toBe(1);
    const [paint] = labelPaints(image, labels, count);
    if (name === 'flat') {
      expect(paint!.kind).toBe('solid');
      expect(paint!.fit.kind).toBe('solid');
    } else {
      expect(paint!.kind).toBe('fade');
      expect(paint!.fit.kind).not.toBe('solid');
    }
    expect(paint!.fitP95).toBeLessThanOrEqual(2);
    expect(paint!.fitMean).toBeLessThanOrEqual(paint!.fitP95);
  });

  test('shading in two directions at once (a saddle) is complex', () => {
    const { image } = images.get('saddle')!;
    const { labels, count } = splitShapes(image, bg);
    expect(count).toBe(1);
    const [paint] = labelPaints(image, labels, count);
    expect(paint!.kind).toBe('complex');
    expect(paint!.fitP95).toBeGreaterThan(10);
  });

  test("an oval fade's kept fit is a turned, squashed circular gradient", () => {
    const { image } = images.get('oval2')!;
    const { labels, count } = splitShapes(image, bg);
    const [paint] = labelPaints(image, labels, count);
    const fit = paint!.fit;
    expect(fit.kind).toBe('radial');
    if (fit.kind !== 'radial') return;
    // The synthetic: centre (190, 150), turned 0.5 rad, squashed 0.45.
    const [a, b, c, d, e, f] = fit.transform!;
    expect(Math.hypot(a, b)).toBeCloseTo(1, 6);
    expect(Math.hypot(c, d)).toBeCloseTo(0.45, 1);
    expect(Math.atan2(b, a)).toBeCloseTo(0.5, 1);
    expect(e).toBeCloseTo(190, -1);
    expect(f).toBeCloseTo(150, -1);
  });
});
