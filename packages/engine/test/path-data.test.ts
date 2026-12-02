import { describe, expect, it } from 'vitest';
import { PathDataError, formatPathData, parsePathData, type Contour } from '../src/index.ts';

const line = (x: number, y: number) => ({ kind: 'line', to: { x, y } });

describe('parsePathData', () => {
  it('reads absolute and relative lines, H and V', () => {
    expect(parsePathData('M10 10 L20 10 l0 10 H5 h-2 V0 v3 Z')).toEqual<Contour[]>([
      {
        start: { x: 10, y: 10 },
        segments: [line(20, 10), line(20, 20), line(5, 20), line(3, 20), line(3, 0), line(3, 3)] as Contour['segments'],
        closed: true,
      },
    ]);
  });

  it('treats extra pairs after M as lines, relative after m', () => {
    expect(parsePathData('M0 0 10 0 10 10')[0]!.segments).toEqual([line(10, 0), line(10, 10)]);
    expect(parsePathData('m5 5 10 0 0 10')[0]!.segments).toEqual([line(15, 5), line(15, 15)]);
  });

  it('starts a subpath after Z at the previous start', () => {
    const cs = parsePathData('M10 10 L20 10 Z l5 5');
    expect(cs).toHaveLength(2);
    expect(cs[1]).toEqual({ start: { x: 10, y: 10 }, segments: [line(15, 15)], closed: false });
    expect(parsePathData('M10 10 L20 20 Z m1 1')[1]!.start).toEqual({ x: 11, y: 11 });
  });

  it('reads compact numbers the way tracers write them', () => {
    const [c] = parsePathData('M419.32,34.71c1.47,0,2.95,.01,4.43,.01c-.31,3.15-.62,6.29-.94,9.44');
    expect(c!.segments[0]).toEqual({ kind: 'cubic', c1: { x: 420.79, y: 34.71 }, c2: { x: 422.27, y: 34.72 }, to: { x: 423.75, y: 34.72 } });
    expect(parsePathData('M1.5.5L1e2-1e-1')[0]).toEqual({ start: { x: 1.5, y: 0.5 }, segments: [line(100, -0.1)], closed: false });
  });

  it('expands S and T by reflecting the previous control point', () => {
    const [c] = parsePathData('M0 0 C10 0 20 10 20 20 S30 40 40 40');
    expect(c!.segments[1]).toEqual({ kind: 'cubic', c1: { x: 20, y: 30 }, c2: { x: 30, y: 40 }, to: { x: 40, y: 40 } });
    // S after a non-cubic uses the current point as its first control point.
    expect(parsePathData('M0 0 L10 0 S20 10 20 20')[0]!.segments[1]).toEqual({
      kind: 'cubic',
      c1: { x: 10, y: 0 },
      c2: { x: 20, y: 10 },
      to: { x: 20, y: 20 },
    });
  });

  it('raises quadratics to exact cubics', () => {
    const [c] = parsePathData('M0 0 Q30 30 60 0 T120 0');
    expect(c!.segments[0]).toEqual({ kind: 'cubic', c1: { x: 20, y: 20 }, c2: { x: 40, y: 20 }, to: { x: 60, y: 0 } });
    // T reflects Q's control point (30,30) about (60,0) to (90,-30).
    expect(c!.segments[1]).toEqual({ kind: 'cubic', c1: { x: 80, y: -20 }, c2: { x: 100, y: -20 }, to: { x: 120, y: 0 } });
  });

  it('reads arcs, including flags written without separators', () => {
    expect(parsePathData('M0 0 a5 5 0 01 10 0')[0]!.segments[0]).toEqual({
      kind: 'arc',
      rx: 5,
      ry: 5,
      rotation: 0,
      largeArc: false,
      sweep: true,
      to: { x: 10, y: 0 },
    });
    expect(parsePathData('M0 0 A5 5 0 1110 0')[0]!.segments[0]).toMatchObject({ largeArc: true, sweep: true, to: { x: 10, y: 0 } });
  });

  it('follows SVG for degenerate arcs: zero radius is a line, zero length is dropped', () => {
    expect(parsePathData('M0 0 A0 5 0 0 1 10 0')[0]!.segments).toEqual([line(10, 0)]);
    expect(parsePathData('M0 0 A5 5 0 0 1 0 0 L1 1')[0]!.segments).toEqual([line(1, 1)]);
    expect(parsePathData('M0 0 A-5 -6 0 0 1 10 0')[0]!.segments[0]).toMatchObject({ rx: 5, ry: 6 });
  });

  it('rejects malformed data', () => {
    expect(() => parsePathData('L10 10')).toThrow(PathDataError);
    expect(() => parsePathData('M10')).toThrow(PathDataError);
    expect(() => parsePathData('M0 0 X5')).toThrow(PathDataError);
    expect(() => parsePathData('M0 0 A5 5 0 2 1 10 0')).toThrow(PathDataError);
  });

  it('formats what it parses back to the same contours', () => {
    const d = 'M0 0 L10 0 C10 5 5 10 0 10 A5 5 0 0 1 -5 5 Z M20 20 L30 30';
    const contours = parsePathData(d);
    expect(formatPathData(contours)).toBe(d);
    expect(parsePathData(formatPathData(contours))).toEqual(contours);
  });
});
