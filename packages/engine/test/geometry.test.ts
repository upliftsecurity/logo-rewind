import { describe, expect, it } from 'vitest';
import {
  applyToPoint,
  arcToCenter,
  invert,
  localBounds,
  multiply,
  parsePathData,
  parseTransform,
  rotation,
  transformEllipse,
  transformGeometry,
  type Bounds,
  type Geometry,
} from '../src/index.ts';

const path = (d: string): Geometry => ({ kind: 'path', fillRule: 'nonzero', contours: parsePathData(d) });

function expectBounds(actual: Bounds | null, expected: Bounds, digits = 9): void {
  expect(actual).not.toBeNull();
  expect(actual!.x).toBeCloseTo(expected.x, digits);
  expect(actual!.y).toBeCloseTo(expected.y, digits);
  expect(actual!.width).toBeCloseTo(expected.width, digits);
  expect(actual!.height).toBeCloseTo(expected.height, digits);
}

describe('localBounds', () => {
  it('finds the turning points of cubics, not just their end points', () => {
    // A symmetric cubic bulging up to y = -75 at t = 0.5.
    expectBounds(localBounds(path('M0 0 C0 -100 100 -100 100 0')), { x: 0, y: -75, width: 100, height: 75 });
  });

  it('finds the extremes of arcs', () => {
    // Half circle of radius 50 from (0,0) to (100,0), going over the top (sweep 1 from left to right).
    expectBounds(localBounds(path('M0 0 A50 50 0 0 1 100 0')), { x: 0, y: -50, width: 100, height: 50 });
    // The other half goes underneath.
    expectBounds(localBounds(path('M0 0 A50 50 0 0 0 100 0')), { x: 0, y: 0, width: 100, height: 50 });
    // A rotated ellipse: radii 20 and 10 at 45 degrees, centred on (0,0); half extent sqrt((400 + 100) / 2).
    const e = Math.sqrt(250);
    expectBounds(localBounds(path('M-14.142135623730951 -14.142135623730951 A20 10 45 1 1 14.142135623730951 14.142135623730951 A20 10 45 1 1 -14.142135623730951 -14.142135623730951')), {
      x: -e,
      y: -e,
      width: 2 * e,
      height: 2 * e,
    });
  });

  it('scales up arc radii too small to reach the end point, as SVG does', () => {
    const c = arcToCenter({ x: 0, y: 0 }, { kind: 'arc', rx: 1, ry: 1, rotation: 0, largeArc: false, sweep: true, to: { x: 10, y: 0 } });
    expect(c!.rx).toBeCloseTo(5, 12);
    expect(c!.cx).toBeCloseTo(5, 12);
    expect(c!.cy).toBeCloseTo(0, 12);
    expect(Math.abs(c!.sweepAngle)).toBeCloseTo(Math.PI, 12);
  });

  it('uses the unrotated box of typed shapes', () => {
    expect(localBounds({ kind: 'rect', x: 1, y: 2, width: 3, height: 4, rotation: 30 })).toEqual({ x: 1, y: 2, width: 3, height: 4 });
    expect(localBounds({ kind: 'circle', cx: 5, cy: 5, r: 2 })).toEqual({ x: 3, y: 3, width: 4, height: 4 });
  });
});

describe('matrices and transforms', () => {
  it('parses transform lists in order', () => {
    const m = parseTransform('translate(10 20) scale(2) rotate(90)');
    const p = applyToPoint(m, { x: 1, y: 0 });
    expect(p.x).toBeCloseTo(10, 12);
    expect(p.y).toBeCloseTo(22, 12);
    expect(parseTransform('matrix(1,0,0,1,-0,5)')).toEqual([1, 0, 0, 1, -0, 5]);
    expect(() => parseTransform('wobble(3)')).toThrow();
  });

  it('inverts', () => {
    const m = multiply(rotation(33, 4, 5), [2, 0, 0, 3, 7, -1]);
    const p = applyToPoint(invert(m), applyToPoint(m, { x: 3, y: -8 }));
    expect(p.x).toBeCloseTo(3, 12);
    expect(p.y).toBeCloseTo(-8, 12);
  });

  it('keeps an ellipse\'s radii in place under rotation and scaling', () => {
    expect(transformEllipse([1, 0, 0, 1, 5, 5], 10, 30, 0)).toEqual({ rx: 10, ry: 30, rotation: 0 });
    const r = transformEllipse(rotation(90), 10, 30, 0);
    expect(r.rx).toBeCloseTo(10, 12);
    expect(r.ry).toBeCloseTo(30, 12);
    expect(r.rotation).toBeCloseTo(90, 12);
  });

  it('finds the new axes under a skew', () => {
    // A unit circle under skewX(45) has axes of length (1 ± sqrt(5)) / 2 · ... check via area: product of radii = |det|.
    const e = transformEllipse([1, 0, 1, 1, 0, 0], 1, 1, 0);
    expect(e.rx * e.ry).toBeCloseTo(1, 12);
    expect(e.rx).toBeCloseTo((1 + Math.sqrt(5)) / 2, 12);
  });

  it('keeps shape types where the transform allows', () => {
    const circle: Geometry = { kind: 'circle', cx: 0, cy: 0, r: 5 };
    expect(transformGeometry(circle, [2, 0, 0, 2, 1, 1])).toEqual({ kind: 'circle', cx: 1, cy: 1, r: 10 });
    expect(transformGeometry(circle, [2, 0, 0, -2, 0, 0])).toMatchObject({ kind: 'circle', r: 10 });
    expect(transformGeometry(circle, [2, 0, 0, 1, 0, 0])).toEqual({ kind: 'ellipse', cx: 0, cy: 0, rx: 10, ry: 5, rotation: 0 });

    const rect: Geometry = { kind: 'rect', x: 0, y: 0, width: 10, height: 4, rotation: 0 };
    expect(transformGeometry(rect, [1, 0, 0, 1, 5, 6])).toEqual({ kind: 'rect', x: 5, y: 6, width: 10, height: 4, rotation: 0 });
    const turned = transformGeometry(rect, rotation(30, 5, 2));
    expect(turned).toMatchObject({ kind: 'rect', width: 10, height: 4 });
    if (turned.kind === 'rect') {
      expect(turned.rotation).toBeCloseTo(30, 12);
      expect(turned.x).toBeCloseTo(0, 12);
      expect(turned.y).toBeCloseTo(0, 12);
    }
    // A skewed rectangle is no longer a rectangle.
    expect(transformGeometry(rect, [1, 0, 0.5, 1, 0, 0]).kind).toBe('path');
  });

  it('flips arc sweep under a reflection', () => {
    const g = transformGeometry(path('M0 0 A5 5 0 0 1 10 0'), [-1, 0, 0, 1, 0, 0]);
    expect(g.kind === 'path' && g.contours[0]!.segments[0]).toMatchObject({ kind: 'arc', sweep: false, to: { x: -10, y: 0 } });
  });
});
