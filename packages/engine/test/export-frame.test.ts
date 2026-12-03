import { NodeRasterizer } from '@logo-rewind/raster-node';
import { describe, expect, it } from 'vitest';
import {
  ICON_FRAME,
  iconFrame,
  logoBounds,
  logoReach,
  parsePathData,
  shapeBounds,
  withoutGlows,
  type Bounds,
  type Geometry,
  type LogoDocument,
  type RgbaImage,
  type Shape,
} from '../src/index.ts';
import { viewSvg } from '../src/measure/render.ts';
import { sampleDocument } from './sample-document.ts';

const BLACK = { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 } as const;
const path = (d: string): Geometry => ({ kind: 'path', fillRule: 'nonzero', contours: parsePathData(d) });

function docOf(...geometries: Geometry[]): LogoDocument {
  const shapes: Shape[] = geometries.map((geometry, i) => ({ id: `s${i}`, order: i, geometry, paint: BLACK, flat: BLACK }));
  return { version: 'v', width: 1088, height: 1088, background: null, layers: [], gradients: [], shapes, regions: [] };
}

/** The document with every shape painted solid black, so coverage alone decides each pixel's alpha. */
function silhouettes(doc: LogoDocument): LogoDocument {
  return { ...withoutGlows(doc), layers: [], gradients: [], shapes: doc.shapes.map((s) => ({ ...s, paint: BLACK, flat: BLACK })) };
}

function expectBounds(actual: Bounds | null, expected: Bounds, digits = 9): void {
  expect(actual).not.toBeNull();
  expect(actual!.x).toBeCloseTo(expected.x, digits);
  expect(actual!.y).toBeCloseTo(expected.y, digits);
  expect(actual!.width).toBeCloseTo(expected.width, digits);
  expect(actual!.height).toBeCloseTo(expected.height, digits);
}

/** Every pixel with any coverage, as pixel centres. */
function litPixels(img: RgbaImage): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) if (img.data[(y * img.width + x) * 4 + 3]! > 0) out.push({ x: x + 0.5, y: y + 0.5 });
  }
  return out;
}

function extent(values: number[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

/**
 * A logo whose every outline fills something, so its drawing reaches its box
 * and its reach: each typed kind turned, and a path with a cubic bulge and
 * an arc. Wider than tall.
 */
function filledLogo(): LogoDocument {
  return docOf(
    { kind: 'ellipse', cx: 300, cy: 260, rx: 120, ry: 30, rotation: 25 },
    { kind: 'rect', x: 120, y: 180, width: 90, height: 40, rotation: -40 },
    { kind: 'roundedRect', x: 420, y: 200, width: 80, height: 120, rx: 20, ry: 10, rotation: 15 },
    { kind: 'circle', cx: 520, cy: 160, r: 35 },
    path('M200 300 C200 420 330 420 330 330 A60 40 30 0 0 200 300 Z'),
  );
}

describe('shapeBounds', () => {
  it('turns an ellipse and a rectangle before boxing them', () => {
    // Radii 20 and 10 at 45°: half extent sqrt((400 + 100) / 2) on each axis.
    const e = Math.sqrt(250);
    expectBounds(shapeBounds({ kind: 'ellipse', cx: 100, cy: 50, rx: 20, ry: 10, rotation: 45 }), { x: 100 - e, y: 50 - e, width: 2 * e, height: 2 * e });
    // 40 × 20 at 30°: half extents 20 cos 30 + 10 sin 30 and 20 sin 30 + 10 cos 30.
    const hx = 20 * Math.cos(Math.PI / 6) + 10 * Math.sin(Math.PI / 6);
    const hy = 20 * Math.sin(Math.PI / 6) + 10 * Math.cos(Math.PI / 6);
    expectBounds(shapeBounds({ kind: 'rect', x: 30, y: 40, width: 40, height: 20, rotation: 30 }), { x: 50 - hx, y: 50 - hy, width: 2 * hx, height: 2 * hy });
  });

  it('boxes a turned rounded rectangle by its rounded corners, not its square ones', () => {
    // 100 × 100 with radius 50 is a circle of radius 50 whatever the turn.
    expectBounds(shapeBounds({ kind: 'roundedRect', x: 0, y: 0, width: 100, height: 100, rx: 50, ry: 50, rotation: 30 }), { x: 0, y: 0, width: 100, height: 100 });
  });

  it('leaves unturned shapes and paths at their own bounds', () => {
    expectBounds(shapeBounds({ kind: 'rect', x: 1, y: 2, width: 3, height: 4, rotation: 0 }), { x: 1, y: 2, width: 3, height: 4 });
    expectBounds(shapeBounds({ kind: 'circle', cx: 5, cy: 5, r: 2 }), { x: 3, y: 3, width: 4, height: 4 });
    expectBounds(shapeBounds(path('M0 0 C0 -100 100 -100 100 0')), { x: 0, y: -75, width: 100, height: 75 });
  });
});

describe('logoBounds', () => {
  it('rounds the shapes’ box out to whole document units', () => {
    const doc = docOf({ kind: 'circle', cx: 50.4, cy: 60, r: 10 }, { kind: 'rect', x: 70.2, y: 20.9, width: 20.1, height: 10, rotation: 0 });
    expect(logoBounds(doc)).toEqual({ x: 40, y: 20, width: 51, height: 50 });
  });

  it('keeps a bound that lands on a whole unit through float noise', () => {
    // A 100 × 50 rectangle turned 90° about (50, 25): exactly 25..75 by -25..75, give or take 1e-14.
    const doc = docOf({ kind: 'rect', x: 0, y: 0, width: 100, height: 50, rotation: 90 });
    expect(logoBounds(doc)).toEqual({ x: 25, y: -25, width: 50, height: 100 });
  });

  it('is null without an outline', () => {
    expect(logoBounds(docOf())).toBeNull();
    expect(logoBounds(docOf({ kind: 'path', fillRule: 'nonzero', contours: [] }))).toBeNull();
  });

  it('holds everything the shapes draw, and they reach each side of it', async () => {
    for (const doc of [silhouettes(sampleDocument()), filledLogo()]) {
      const box = logoBounds(doc)!;
      // Draw a margin of 10 units around the box at 2 px per unit; nothing lands in the margin.
      const pad = 10;
      const scale = 2;
      const area = { x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad };
      const img = await new NodeRasterizer().rasterize(viewSvg(doc, area), area.width * scale, area.height * scale);
      const lit = litPixels(img);
      expect(lit.length).toBeGreaterThan(0);
      const xs = extent(lit.map((p) => p.x / scale - pad));
      const ys = extent(lit.map((p) => p.y / scale - pad));
      expect(xs.min).toBeGreaterThan(0);
      expect(xs.max).toBeLessThan(box.width);
      expect(ys.min).toBeGreaterThan(0);
      expect(ys.max).toBeLessThan(box.height);
      if (doc.shapes.length === 5) {
        // Filled outlines reach within a unit (rounding) and a pixel (its centre) of each side.
        const slack = 1 + 1 / scale;
        expect(xs.min).toBeLessThan(slack);
        expect(xs.max).toBeGreaterThan(box.width - slack);
        expect(ys.min).toBeLessThan(slack);
        expect(ys.max).toBeGreaterThan(box.height - slack);
      }
    }
  });
});

describe('logoReach', () => {
  const step = ICON_FRAME.REACH_STEP;

  it('reaches a circle’s far side and a rectangle’s far corner, never short of them', () => {
    const circle = logoReach(docOf({ kind: 'circle', cx: 30, cy: 40, r: 10 }), { x: 0, y: 0 });
    expect(circle).toBeGreaterThanOrEqual(60);
    expect(circle).toBeLessThanOrEqual(60 + step);
    const rect = logoReach(docOf({ kind: 'rect', x: -10, y: -10, width: 20, height: 20, rotation: 45 }), { x: 0, y: 0 });
    expect(rect).toBeGreaterThanOrEqual(Math.SQRT2 * 10);
    expect(rect).toBeLessThanOrEqual(Math.SQRT2 * 10 + step);
  });

  it('follows a turned ellipse and a cubic’s bulge', () => {
    const ellipse = logoReach(docOf({ kind: 'ellipse', cx: 0, cy: 0, rx: 80, ry: 10, rotation: 60 }), { x: 0, y: 0 });
    expect(ellipse).toBeGreaterThanOrEqual(80);
    expect(ellipse).toBeLessThanOrEqual(80 + step);
    // The bulge peaks at (50, -75), 75 from (50, 0), well past either end point.
    const bulge = logoReach(docOf(path('M0 0 C0 -100 100 -100 100 0 Z')), { x: 50, y: 0 });
    expect(bulge).toBeGreaterThanOrEqual(75);
    expect(bulge).toBeLessThanOrEqual(75 + step);
  });

  it('is 0 with no shapes', () => {
    expect(logoReach(docOf(), { x: 0, y: 0 })).toBe(0);
  });
});

describe('iconFrame', () => {
  it('runs a tab icon edge to edge along the longer side, centred on the logo', () => {
    const doc = docOf({ kind: 'rect', x: 10, y: 20, width: 200, height: 100, rotation: 0 });
    expect(iconFrame(doc, 16, 'tab')).toEqual({ viewBox: { x: 10, y: -30, width: 200, height: 200 }, size: 16 });
  });

  it('lets a round logo fill an app icon’s central circle and keeps a square one’s corners inside it', () => {
    const round = iconFrame(docOf({ kind: 'circle', cx: 100, cy: 100, r: 50 }), 512, 'app')!;
    expect(round.viewBox.x + round.viewBox.width / 2).toBe(100);
    expect(round.viewBox.y + round.viewBox.height / 2).toBe(100);
    // The logo spans 100 of the side: 80% of it, less the reach's half-step allowance.
    expect(100 / round.viewBox.width).toBeCloseTo(ICON_FRAME.APP_CIRCLE, 2);
    expect(100 / round.viewBox.width).toBeLessThanOrEqual(ICON_FRAME.APP_CIRCLE);
    const square = iconFrame(docOf({ kind: 'rect', x: 0, y: 0, width: 100, height: 100, rotation: 0 }), 512, 'app')!;
    expect(100 / square.viewBox.width).toBeCloseTo(ICON_FRAME.APP_CIRCLE / Math.SQRT2, 2);
  });

  it('is null without an outline and refuses a size that isn’t whole px', () => {
    expect(iconFrame(docOf(), 32, 'tab')).toBeNull();
    const doc = docOf({ kind: 'circle', cx: 0, cy: 0, r: 1 });
    expect(() => iconFrame(doc, 0, 'tab')).toThrow(RangeError);
    expect(() => iconFrame(doc, 15.5, 'app')).toThrow(RangeError);
  });

  it('draws every part of the logo inside an app icon’s central circle', async () => {
    const doc = filledLogo();
    const size = 512;
    const frame = iconFrame(doc, size, 'app')!;
    const img = await new NodeRasterizer().rasterize(viewSvg(doc, frame.viewBox), size, size);
    const lit = litPixels(img);
    expect(lit.length).toBeGreaterThan(0);
    // A pixel lights when the outline merely touches it: allow its half-diagonal.
    const limit = (ICON_FRAME.APP_CIRCLE * size) / 2 + Math.SQRT1_2;
    const far = Math.max(...lit.map((p) => Math.hypot(p.x - size / 2, p.y - size / 2)));
    expect(far).toBeLessThanOrEqual(limit);
    // And the logo does reach out to the circle, not well inside it.
    expect(far).toBeGreaterThan(limit - 2);
  });

  it('draws a tab icon touching both edges along the logo’s longer side', async () => {
    const doc = filledLogo();
    const size = 64;
    const frame = iconFrame(doc, size, 'tab')!;
    const box = logoBounds(doc)!;
    expect(box.width).toBeGreaterThan(box.height);
    const img = await new NodeRasterizer().rasterize(viewSvg(doc, frame.viewBox), size, size);
    const xs = extent(litPixels(img).map((p) => p.x));
    // Rounding the box out to whole units can leave up to one unit empty at each end.
    const unit = size / frame.viewBox.width;
    expect(xs.min).toBeLessThan(0.5 + unit);
    expect(xs.max).toBeGreaterThan(size - 0.5 - unit);
  });
});
