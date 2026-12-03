// Stacking (#6) on hand-made label maps: where two shapes share a boundary,
// the lower one carries on under the upper, only under it, and only where the
// upper's paint hides it; a straight run stays one line.
import { describe, expect, it } from 'vitest';
import {
  STACK,
  arcToCenter,
  checkRealGeometry,
  fitAndStack,
  pointOnCenterArc,
  typedToPath,
  type Geometry,
  type LabelLayer,
  type LogoDocument,
  type Point,
  type Shape,
} from '../src/index.ts';

/** Label maps 1100 px square: the label contract wants at least 1000 px across the logo. */
const SIZE = 1100;

function labelMap(at: (x: number, y: number) => number): LabelLayer {
  const data = new Uint16Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) data[y * SIZE + x] = at(x + 0.5, y + 0.5);
  return { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: SIZE, height: SIZE }, width: SIZE, height: SIZE, data };
}

const solid = (opacity = 1) => ({ kind: 'solid' as const, color: { r: 0, g: 0, b: 0 }, opacity });

/** A traced document over the map: one shape per label, painted in `order` (default: by label), each a placeholder the fit replaces. */
function traced(layer: LabelLayer, order: Record<number, number> = {}, opacity: Record<number, number> = {}): LogoDocument {
  const labels = [...new Set(layer.data)].filter((l) => l !== 0).sort((a, b) => a - b);
  const shapes: Shape[] = labels.map((l) => ({
    id: `shape-${l}`,
    order: order[l] ?? l,
    geometry: { kind: 'rect', x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    paint: solid(opacity[l]),
    flat: solid(opacity[l]),
    labelId: l,
  }));
  return { version: 'traced', width: SIZE, height: SIZE, background: { r: 255, g: 255, b: 255 }, layers: [layer], gradients: [], shapes, regions: [] };
}

const geometryOf = (doc: LogoDocument, label: number): Geometry => doc.shapes.find((s) => s.labelId === label)!.geometry;

/** A geometry's contours as fine polylines. */
function polylines(g: Geometry): Point[][] {
  const path = g.kind === 'path' ? g : typedToPath(g);
  if (path.kind !== 'path') return [];
  return path.contours.map((c) => {
    const pts: Point[] = [c.start];
    let at = c.start;
    for (const s of c.segments) {
      const arc = s.kind === 'arc' ? arcToCenter(at, s) : null;
      for (let k = 1; k <= 16; k++) {
        const t = k / 16;
        const u = 1 - t;
        if (s.kind === 'cubic') pts.push({ x: u * u * u * at.x + 3 * u * u * t * s.c1.x + 3 * u * t * t * s.c2.x + t * t * t * s.to.x, y: u * u * u * at.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t * t * t * s.to.y });
        else if (arc) pts.push(pointOnCenterArc(arc, arc.startAngle + arc.sweepAngle * t));
        else if (k === 16) pts.push(s.to);
      }
      at = s.to;
    }
    return pts;
  });
}

/** Whether a geometry covers point p, by the nonzero rule. */
function covers(g: Geometry, p: Point): boolean {
  let w = 0;
  for (const pts of polylines(g)) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const side = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y);
      if (a.y <= p.y) {
        if (b.y > p.y && side > 0) w++;
      } else if (b.y <= p.y && side < 0) w--;
    }
  }
  return w !== 0;
}

/** Points every `step` px over a box. */
function grid(x0: number, y0: number, x1: number, y1: number, step: number): Point[] {
  const out: Point[] = [];
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) out.push({ x: x + 0.25, y: y + 0.25 });
  return out;
}

// A wavy boundary between two shapes: 1 on the left, 2 on the right and painted above it.
const wave = (y: number) => 550 + 60 * Math.sin(y / 90);
const waves = labelMap((x, y) => (y < 50 || y > 1050 || x < 50 || x > 1050 ? 0 : x < wave(y) ? 1 : 2));
/** How far p lies from the wave. */
const fromWave = (p: Point) => {
  let d = Infinity;
  for (let y = p.y - 80; y <= p.y + 80; y += 0.25) d = Math.min(d, Math.hypot(p.x - wave(y), p.y - y));
  return d;
};

// A block standing on a bar: the bar's top is one straight edge, part of it shared with the block above.
const bar = (x: number, y: number) => x >= 50 && x < 1060 && y >= 500 && y < 700;
const block = (x: number, y: number) => x >= 300 && x < 800 && y >= 300 && y < 500;
const blockOnBar = labelMap((x, y) => (bar(x, y) ? 1 : block(x, y) ? 2 : 0));

describe('stacking', { timeout: 120_000 }, () => {
  it('carries the lower shape on under the upper one, only under it and no further than a 16 px icon\'s pixel', () => {
    const s = fitAndStack(traced(waves));
    expect(s.notes).toEqual([]);
    expect(geometryOf(s.stacked, 2)).toEqual(geometryOf(s.cut, 2));
    const lower = geometryOf(s.stacked, 1);
    const cutLower = geometryOf(s.cut, 1);
    const upper = geometryOf(s.cut, 2);
    let carried = 0;
    for (const p of grid(60, 100, 700, 1000, 4)) {
      const was = covers(cutLower, p);
      const is = covers(lower, p);
      // Everything the cut shape covered, it still covers; whatever it gains lies under the shape above.
      if (was) expect(is, `(${p.x}, ${p.y})`).toBe(true);
      if (is && !was) {
        carried++;
        expect(covers(upper, p), `(${p.x}, ${p.y})`).toBe(true);
        expect(fromWave(p)).toBeLessThanOrEqual(STACK.REACH * 1000 + 2);
      }
    }
    expect(carried).toBeGreaterThan(100);
    // Just across the boundary, under the shape above, all the way along it.
    for (let y = 100; y <= 1000; y += 50) expect(covers(lower, { x: wave(y) + 2, y }), `y ${y}`).toBe(true);
    const share = s.depths.get('1:2')!;
    expect(share).toBeGreaterThanOrEqual(0.35);
    expect(share).toBeLessThanOrEqual(1);
  });

  it('keeps a straight run one line, the continuation an outline of its own clear of it', () => {
    const doc = traced(blockOnBar);
    const s = fitAndStack(doc);
    expect(s.notes).toEqual([]);
    expect(checkRealGeometry(s.stacked, blockOnBar).pass).toBe(true);
    const lower = geometryOf(s.stacked, 1);
    const cutLower = geometryOf(s.cut, 1);
    if (lower.kind !== 'path') throw new Error('The stacked bar is a path');
    const cutContours = cutLower.kind === 'path' ? cutLower.contours.length : 1;
    expect(lower.contours.length).toBeGreaterThan(cutContours);
    // The bar's own outline draws its top as one line from end to end.
    const top = lower.contours[0]!;
    const ends = [top.start, ...top.segments.map((g) => g.to)];
    expect(top.segments.some((g, i) => g.kind === 'line' && Math.abs(ends[i]!.y - 500) < 1 && Math.abs(g.to.y - 500) < 1 && Math.abs(ends[i]!.x - g.to.x) > 1000)).toBe(true);
    // Its continuations put no anchor point within the measuring tools' 2 px of the run, away from where the block's edges meet it.
    for (const c of lower.contours.slice(1)) {
      for (const p of [c.start, ...c.segments.map((g) => g.to)]) {
        if (p.x > 306 && p.x < 794) expect(Math.abs(p.y - 500), `(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`).toBeGreaterThan(2);
      }
    }
    // It carries on under the block, clear of the block's other edges.
    expect(covers(lower, { x: 550, y: 497 })).toBe(true);
    expect(covers(lower, { x: 550, y: 500 - STACK.REACH * 1000 - 2 })).toBe(false);
    for (const p of grid(50, 290, 1060, 500, 4)) if (covers(lower, p) && !covers(cutLower, p)) expect(covers(geometryOf(s.cut, 2), p), `(${p.x}, ${p.y})`).toBe(true);
  });

  it('carries on only under shapes whose paint hides it', () => {
    const s = fitAndStack(traced(blockOnBar, {}, { 2: 0.5 }));
    expect(geometryOf(s.stacked, 1)).toEqual(geometryOf(s.cut, 1));
    expect(s.pieces.shapes.some((p) => p.id.endsWith('-continuations'))).toBe(false);
  });

  it('carries the shape painted below on: the painting order decides', () => {
    const s = fitAndStack(traced(blockOnBar, { 1: 2, 2: 1 }));
    expect(geometryOf(s.stacked, 1)).toEqual(geometryOf(s.cut, 1));
    expect(covers(geometryOf(s.stacked, 2), { x: 550, y: 503 })).toBe(true);
    expect(covers(geometryOf(s.cut, 2), { x: 550, y: 503 })).toBe(false);
  });
});
