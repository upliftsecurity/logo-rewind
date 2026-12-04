// Drawn stretches of outline as data (#7, pull request 2, fit/drawing.ts):
// a stretch cut where a segment ends leaves no empty segment behind, and the
// nearest place on a circular arc is exact.
import { describe, expect, it } from 'vitest';
import { nearestOnSegment, segPoint, stretch, withoutEmpty } from '../src/fit/drawing.ts';
import type { ChainDrawing } from '../src/fit/draw.ts';
import type { ArcSegment, Point } from '../src/index.ts';

const arc = (to: Point, r: number, largeArc = false, sweep = true, rotation = 0): ArcSegment => ({ kind: 'arc', rx: r, ry: r, rotation, largeArc, sweep, to });

describe('drawn stretches', () => {
  // A line, then a quarter circle.
  const d: ChainDrawing = { start: { x: 0, y: 0 }, segs: [{ seg: { kind: 'line', to: { x: 10, y: 0 } }, line: 3 }, { seg: arc({ x: 20, y: 10 }, 10), line: -1 }] };

  it('cut where a segment ends, starts with the next segment, not an empty one', () => {
    const s = stretch(d, { i: 0, t: 1 }, { i: 1, t: 0.5 });
    expect(s.start).toEqual({ x: 10, y: 0 });
    expect(s.segs).toHaveLength(1);
    expect(s.segs[0]!.seg.kind).toBe('arc');
    expect(s.segs[0]!.seg.to.x).toBeCloseTo(10 + 10 * Math.SQRT1_2, 12);
  });

  it('drops segments that end where they start, keeping the rest as they are', () => {
    const empty: ChainDrawing = { start: { x: 0, y: 0 }, segs: [{ seg: arc({ x: 0, y: 0 }, 5), line: -1 }, ...d.segs, { seg: { kind: 'line', to: { x: 20, y: 10 } }, line: -1 }] };
    expect(withoutEmpty(empty)).toEqual(d);
  });
});

describe('the nearest place on a segment', () => {
  it('on a circular arc, is where the ray from its centre meets it, or an end: no further than any of 4000 places along it', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 300; i++) {
      const from = { x: rnd() * 100, y: rnd() * 100 };
      const r = 5 + rnd() * 80;
      const s = arc({ x: from.x + (rnd() - 0.5) * 1.9 * r, y: from.y + (rnd() - 0.5) * 1.9 * r }, r, rnd() < 0.5, rnd() < 0.5, rnd() < 0.5 ? 0 : rnd() * 90);
      const q = { x: rnd() * 200 - 50, y: rnd() * 200 - 50 };
      const got = nearestOnSegment(from, s, q);
      let best = Infinity;
      for (let k = 0; k <= 4000; k++) {
        const p = segPoint(from, s, k / 4000);
        best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
      }
      expect(got.d).toBeLessThanOrEqual(best + 1e-9);
      // The place and the point agree.
      const p = segPoint(from, s, got.t);
      expect(Math.hypot(p.x - got.p.x, p.y - got.p.y)).toBeLessThanOrEqual(1e-9);
    }
  });
});
