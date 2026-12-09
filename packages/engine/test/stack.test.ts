// Stacking (#6) on hand-made label maps: where two shapes share a boundary,
// the lower one carries on under the upper, only under it, and only where the
// upper's paint hides it; a straight run stays one line; a glow that fades out
// either side of the shapes above it goes straight across under them.
import { describe, expect, it } from 'vitest';
import {
  OUTLINE,
  STACK,
  arcToCenter,
  checkRealGeometry,
  fitAndStack,
  pointOnCenterArc,
  typedToPath,
  type Contour,
  type EdgesLayer,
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

/** A traced document over the map: one shape per label, painted in `order` (default: by label), each a placeholder the fit replaces; with separation's outline marks where given. */
function traced(layer: LabelLayer, order: Record<number, number> = {}, opacity: Record<number, number> = {}, outlines?: EdgesLayer): LogoDocument {
  const labels = [...new Set(layer.data)].filter((l) => l !== 0).sort((a, b) => a - b);
  const shapes: Shape[] = labels.map((l) => ({
    id: `shape-${l}`,
    order: order[l] ?? l,
    geometry: { kind: 'rect', x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    paint: solid(opacity[l]),
    flat: solid(opacity[l]),
    labelId: l,
  }));
  return { version: 'traced', width: SIZE, height: SIZE, background: { r: 255, g: 255, b: 255 }, layers: outlines ? [layer, outlines] : [layer], gradients: [], shapes, regions: [] };
}

/** Separation's outline marks for a map: a shape's pixel beside the background only is a fade where `fades` says so, any other outline pixel a hard edge. */
function outlinesOf(layer: LabelLayer, fades: (label: number) => boolean): EdgesLayer {
  const { width: w, height: h, data } = layer;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = data[y * w + x]!;
      const others = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].map(([nx, ny]) => (nx! < 0 || ny! < 0 || nx! >= w || ny! >= h ? 0 : data[ny! * w + nx!]!)).filter((m) => m !== l);
      if (l && others.length) out[y * w + x] = fades(l) && others.every((m) => m === 0) ? OUTLINE.FADE : OUTLINE.HARD;
    }
  }
  return { kind: 'edges', id: 'outlines', bounds: layer.bounds, width: w, height: h, data: out };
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

// The wave with shape 2 a band 30 px wide along it, the background beyond: how far shape 1 may reach under it steps from pixel to pixel.
const waveBand = labelMap((x, y) => (y < 50 || y > 1050 || x < 50 || x > 1050 ? 0 : x < wave(y) ? 1 : x < wave(y) + 30 ? 2 : 0));

// A block standing on a bar: the bar's top is one straight edge, part of it shared with the block above.
const bar = (x: number, y: number) => x >= 50 && x < 1060 && y >= 500 && y < 700;
const block = (x: number, y: number) => x >= 300 && x < 800 && y >= 300 && y < 500;
const blockOnBar = labelMap((x, y) => (bar(x, y) ? 1 : block(x, y) ? 2 : 0));

// A badge under three slanted bars and a disc over the middle one, with a speck of the badge left inside the disc.
const inBadge = (x: number, y: number) => {
  if (x < 50 || x > 1050 || y < 50 || y > 1050) return false;
  return Math.hypot(x - Math.min(Math.max(x, 130), 970), y - Math.min(Math.max(y, 130), 970)) <= 80;
};
const slant = (-35 * Math.PI) / 180;
const inSlantedBar = (cx: number, cy: number, len: number, x: number, y: number) =>
  Math.abs((x - cx) * Math.cos(slant) + (y - cy) * Math.sin(slant)) <= len / 2 && Math.abs(-(x - cx) * Math.sin(slant) + (y - cy) * Math.cos(slant)) <= 40;
const badge = labelMap((x, y) => {
  if (Math.abs(x - 600) <= 6 && Math.abs(y - 520) <= 6) return 1;
  if (Math.hypot(x - 550, y - 550) <= 110) return 5;
  if (inSlantedBar(470, 330, 380, x, y)) return 2;
  if (inSlantedBar(550, 550, 560, x, y)) return 3;
  if (inSlantedBar(630, 770, 380, x, y)) return 4;
  return inBadge(x, y) ? 1 : 0;
});
// A plate with a spike `foot` px wide rising 350 px from its top edge, under a disc painted above it on its bottom edge.
const spiked = (foot: number) =>
  labelMap((x, y) => {
    if (Math.hypot(x - 550, y - 900) <= 100) return 2;
    if (x >= 300 && x < 800 && y >= 500 && y < 900) return 1;
    return y >= 150 && y < 500 && Math.abs(x - 550) < (foot * (y - 150)) / 700 ? 1 : 0;
  });
// The badge and bars with a hole through the middle bar and the badge, in the background's colour, in place of the disc.
const holed = labelMap((x, y) => (Math.hypot(x - 550, y - 550) <= 110 ? 0 : inSlantedBar(470, 330, 380, x, y) ? 2 : inSlantedBar(550, 550, 560, x, y) ? 3 : inSlantedBar(630, 770, 380, x, y) ? 4 : inBadge(x, y) ? 1 : 0));
// A bar under three plus signs and a disc on its top edge, over a plate painted below it.
const plus = (cx: number, cy: number, x: number, y: number) => (Math.abs(x - cx) <= 50 && Math.abs(y - cy) <= 15) || (Math.abs(x - cx) <= 15 && Math.abs(y - cy) <= 50);
const barUnderDisc = labelMap((x, y) => {
  if (Math.hypot(x - 820, y - 400) <= 90) return 6;
  if (x >= 150 && x < 940 && y >= 400 && y < 700) return plus(300, 550, x, y) ? 3 : plus(480, 550, x, y) ? 4 : plus(660, 550, x, y) ? 5 : 2;
  return inBadge(x, y) ? 1 : 0;
});
// A shape under one painted above it on its left, whose lower edge slants down to meet it, their top edges in line: where the shape may
// reach under that one ends a little under a pixel below the shape's top-left corner. With `third`, a third shape painted above it lies on
// its top edge from a pixel to its left, so a little under a pixel of its own outline lies between where it reaches under the two. An eye
// painted above it lies inside it: drawn as one region, it covers the eye whole; carried on boundary by boundary, it would keep a hole there.
const cornerUnder = (third: boolean) =>
  labelMap((x, y) => {
    if (y > 1000 || x < 150 || x > 900) return 0;
    if (Math.hypot(x - 720, y - 650) <= 40) return 4;
    if (y < 300) return third && y >= 250 && x >= 544 ? 3 : 0;
    if (x >= 545) return 1;
    return y < 864.3 - 1.2 * (545 - x) ? 2 : 0;
  });
// A shape under one painted above it on its left, their shared edge straight and upright down to where both meet the background: the
// upper shape's lower edge slants up and away from it, `wedge` degrees from the shared edge, the lower shape's down and away, `lower` px
// down for each px across. `mirrored` swaps left and right, so the shape's outline comes to the shared edge where it went from it. The
// shared edge leans `tilt` px across from its top down to y 860, and the corner where the three meet lies `dy` px further down.
type RunToCorner = { wedge: number; lower: number; mirrored: boolean; tilt?: number; dy?: number };
/** Where runToCorner's shared edge lies across at height y, map px. */
const runEdgeAt = ({ mirrored, tilt = 0 }: RunToCorner, y: number) => {
  const x = 545 + (tilt * (y - 200)) / 660;
  return mirrored ? SIZE - x : x;
};
const runToCorner = (c: RunToCorner) =>
  labelMap((mx, y) => {
    const x = c.mirrored ? SIZE - mx : mx;
    if (x < 40 || x > 1060 || y < 200 || y > 1000) return 0;
    const edge = runEdgeAt({ ...c, mirrored: false }, y);
    const corner = 860 + (c.dy ?? 0);
    if (x >= edge) return y < corner + c.lower * (x - edge) ? 1 : 0;
    return edge - x < Math.tan((c.wedge * Math.PI) / 180) * (corner - y) ? 2 : 0;
  });
// A glow behind a candle: a disc (1) round the candle's flame (3), its wick (4) and the top of its body (2), which runs on below the disc.
// The disc's edge meets the body's sides at y 782.
const glowBehind = labelMap((x, y) => {
  if (Math.hypot((x - 550) / 50, (y - 330) / 110) <= 1) return 3;
  if (x >= 544 && x < 556 && y >= 440 && y < 500) return 4;
  if (x >= 380 && x < 720 && y >= 500 && y < 1060) return 2;
  return Math.hypot(x - 550, y - 420) <= 400 ? 1 : 0;
});
// A smaller glow, higher up, whose edge meets the body's top at y 500: a straight line between there would run along that top.
const glowAbove = labelMap((x, y) => {
  if (Math.hypot((x - 550) / 50, (y - 330) / 110) <= 1) return 3;
  if (x >= 544 && x < 556 && y >= 440 && y < 500) return 4;
  if (x >= 380 && x < 720 && y >= 500 && y < 1060) return 2;
  return Math.hypot(x - 550, y - 300) <= 260 ? 1 : 0;
});
// A glow (1) under a band (2) that arches up between its ends: a straight line from end to end would run through the glow.
const arch = (x: number) => 400 + 0.0008 * (x - 550) ** 2;
const glowUnderArch = labelMap((x, y) => (Math.hypot(x - 550, y - 450) > 400 || y < arch(x) ? 0 : y < arch(x) + 30 ? 2 : 1));
/** A path's straight segments, with where each starts. */
const linesOf = (g: Geometry) =>
  g.kind !== 'path'
    ? []
    : g.contours.flatMap((c) => c.segments.flatMap((s, i) => (s.kind === 'line' ? [{ from: i ? c.segments[i - 1]!.to : c.start, to: s.to }] : [])));

/** A path's points: its segments, contour by contour. */
const pointsOf = (g: Geometry) => (g.kind === 'path' ? g.contours.reduce((n, c) => n + c.segments.length, 0) : 0);
/** A path's widest contour: its outer outline. */
const outerOf = (contours: Contour[]) => {
  const width = (c: Contour) => Math.max(...c.segments.map((g) => g.to.x)) - Math.min(...c.segments.map((g) => g.to.x));
  return contours.reduce((a, b) => (width(b) > width(a) ? b : a));
};

/** Whether contours drawn as polylines cover point p, by the nonzero rule. */
function inside(lines: Point[][], p: Point): boolean {
  let w = 0;
  for (const pts of lines) {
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

/** How far p lies from contours drawn as polylines. */
function fromLines(lines: Point[][], p: Point): number {
  let d = Infinity;
  for (const pts of lines) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2)) : 0;
      d = Math.min(d, Math.hypot(p.x - a.x - t * (b.x - a.x), p.y - a.y - t * (b.y - a.y)));
    }
  }
  return d;
}

/**
 * A stacked shape's continuations cover what it covers less its cut shape,
 * on the points given (by default every 6 px) away from the outlines, and
 * their outlines lie within 2 px of a shape painted above it everywhere:
 * none runs along an edge of the shape that shows, where the renderer would
 * have to cancel two drawings of one edge exactly.
 */
function expectContinuations(s: ReturnType<typeof fitAndStack>, layer: LabelLayer, label: number, points = grid(50, 50, 1050, 1050, 6)): void {
  const shape = s.cut.shapes.find((x) => x.labelId === label)!;
  const stacked = polylines(geometryOf(s.stacked, label));
  const cut = polylines(geometryOf(s.cut, label));
  const gains = polylines(s.pieces.shapes.find((x) => x.id === `${shape.id}-continuations`)!.geometry);
  for (const p of points) {
    const was = inside(cut, p);
    const gained = inside(gains, p);
    if (inside(stacked, p) !== (was || gained) || (was && gained)) {
      expect(Math.min(fromLines(stacked, p), fromLines(cut, p), fromLines(gains, p)), `(${p.x}, ${p.y})`).toBeLessThan(0.05);
    }
  }
  const above = new Set(s.cut.shapes.filter((x) => x.order > shape.order && x.labelId !== undefined).map((x) => x.labelId!));
  for (const p of gains.flat()) {
    let near = false;
    for (let y = Math.floor(p.y - 2); y <= Math.floor(p.y + 2) && !near; y++) {
      for (let x = Math.floor(p.x - 2); x <= Math.floor(p.x + 2) && !near; x++) near = above.has(layer.data[y * SIZE + x]!);
    }
    expect(near, `(${p.x.toFixed(2)}, ${p.y.toFixed(2)})`).toBe(true);
  }
}

describe('stacking', { timeout: 120_000 }, () => {
  // `most`: the points the lower shape takes at most. How far it may reach steps from pixel to pixel, and lines inside it follow each step
  // that bends away from them, in 60 points or more. Drawn as one region, its edge under the shape above runs in curves inside it, following
  // few: under the wide shape above, where a 16 px icon's pixel sets how far, and under the thin one, where its share does.
  it.each([
    { name: 'a shape above wider than it may reach', layer: waves, most: 21 },
    { name: 'a thin shape above', layer: waveBand, most: 21 },
  ])('carries the lower shape on under the upper one, only under it and no further than a 16 px icon\'s pixel, in at most $most points: $name', ({ layer, most }) => {
    const s = fitAndStack(traced(layer));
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
    expect(pointsOf(lower)).toBeLessThanOrEqual(most);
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

  it('draws a shape under several others as one region: no holes repeating their outlines, no specks', () => {
    const s = fitAndStack(traced(badge));
    expect(s.notes).toEqual([]);
    expect(checkRealGeometry(s.stacked, badge).pass).toBe(true);
    const cut = geometryOf(s.cut, 1);
    const stacked = geometryOf(s.stacked, 1);
    if (cut.kind !== 'path' || stacked.kind !== 'path') throw new Error('The badge is a path');
    // Cut, it has a hole for each bar, one for the middle bar and the disc together, and the speck.
    expect(cut.contours).toHaveLength(5);
    // Stacked, it is its outer outline as fitted, and nothing more.
    expect(stacked.contours).toEqual([outerOf(cut.contours)]);
    expect(pointsOf(stacked)).toBeLessThan(pointsOf(cut));
    for (const p of [{ x: 470, y: 330 }, { x: 550, y: 550 }, { x: 630, y: 770 }, { x: 600, y: 520 }]) expect(covers(stacked, p), `(${p.x}, ${p.y})`).toBe(true);
    expectContinuations(s, badge, 1);
    // The middle bar, split by the disc, is drawn boundary by boundary, in two outlines of few points.
    const middle = geometryOf(s.stacked, 3);
    if (middle.kind !== 'path') throw new Error('The middle bar is a path');
    expect(middle.contours).toHaveLength(2);
    for (const c of middle.contours) expect(c.segments.length).toBeLessThanOrEqual(24);
  });

  it('stacks a shape whose own outline comes to a point under 10 degrees as it stacks one with a wider point', () => {
    // The spike's point: 6.5 degrees, and 19.5. Boundary by boundary, the sharper took 34 points.
    const sharp = fitAndStack(traced(spiked(40)));
    const wide = fitAndStack(traced(spiked(120)));
    expect(sharp.notes).toEqual([]);
    expect(wide.notes).toEqual([]);
    const plate = geometryOf(sharp.stacked, 1);
    if (plate.kind !== 'path') throw new Error('The plate is a path');
    // The spike drawn to its point, two lines meeting there, and the plate carried on under the disc.
    expect(plate.contours).toHaveLength(1);
    const ends = [plate.contours[0]!.start, ...plate.contours[0]!.segments.map((g) => g.to)];
    expect(ends.some((p) => Math.abs(p.x - 550) < 1 && Math.abs(p.y - 150) < 1)).toBe(true);
    expect(covers(plate, { x: 550, y: 850 })).toBe(true);
    expect(pointsOf(plate)).toBeLessThanOrEqual(pointsOf(geometryOf(wide.stacked, 1)));
  });

  it('keeps one hole where the background shows through a shape under others, carried on under them', () => {
    const s = fitAndStack(traced(holed));
    expect(s.notes).toEqual([]);
    expect(checkRealGeometry(s.stacked, holed).pass).toBe(true);
    const cut = geometryOf(s.cut, 1);
    const stacked = geometryOf(s.stacked, 1);
    if (cut.kind !== 'path' || stacked.kind !== 'path') throw new Error('The badge is a path');
    // Cut, it has a hole for each outer bar and one for the middle bar and the hole together.
    expect(cut.contours).toHaveLength(4);
    // Stacked, its outer outline as fitted and the one hole. Boundary by boundary it took over four times the cut's points, in eleven outlines.
    expect(stacked.contours).toHaveLength(2);
    expect(stacked.contours).toContainEqual(outerOf(cut.contours));
    expect(pointsOf(stacked)).toBeLessThanOrEqual(2 * pointsOf(cut));
    let carried = 0;
    for (const p of grid(60, 60, 1040, 1040, 6)) {
      const was = covers(cut, p);
      const is = covers(stacked, p);
      if (was) expect(is, `(${p.x}, ${p.y})`).toBe(true);
      if (is && !was) {
        carried++;
        // Whatever it gains lies under the bars or on its own pixels, never where the background shows.
        expect(holed.data[Math.floor(p.y) * SIZE + Math.floor(p.x)], `(${p.x}, ${p.y})`).not.toBe(0);
      }
    }
    expect(carried).toBeGreaterThan(1000);
    // Under the outer bars whole; under the middle bar up to the hole.
    for (const p of [{ x: 470, y: 330 }, { x: 630, y: 770 }, { x: 738, y: 418 }, { x: 362, y: 682 }]) expect(covers(stacked, p), `(${p.x}, ${p.y})`).toBe(true);
    expect(covers(stacked, { x: 550, y: 550 })).toBe(false);
    expectContinuations(s, holed, 1);
  });

  it('drawn as one region, meets its own outline at an anchor point where it would leave a piece of it under a pixel, and draws that outline as fitted', () => {
    for (const third of [false, true]) {
      const layer = cornerUnder(third);
      const s = fitAndStack(traced(layer));
      expect(s.notes).toEqual([]);
      const stacked = geometryOf(s.stacked, 1);
      if (stacked.kind !== 'path') throw new Error('The stacked shape is a path');
      // Drawn as one region: one outline round all it covers, the eye's too.
      expect(stacked.contours).toHaveLength(1);
      // No line under a pixel, which the measuring tools would read as drawing whatever edge it lies along.
      for (const c of stacked.contours) {
        let at = c.start;
        for (const g of c.segments) {
          expect(Math.hypot(g.to.x - at.x, g.to.y - at.y), `from (${at.x.toFixed(2)}, ${at.y.toFixed(2)})`).toBeGreaterThanOrEqual(1);
          at = g.to;
        }
      }
      // The cut shape with its continuations every half pixel round the corner, the shape's top edge drawn from the corner on.
      expectContinuations(s, layer, 1, grid(530, 290, 800, 320, 0.5));
    }
  });

  it('carries on under the shape above from where their shared straight edge meets the background, so the two never only touch there, in mirror image and with the edge a fraction of a pixel off', () => {
    // `sweep` rows, more of the same, run only with LR_SLOW_TESTS=1.
    const rows: (RunToCorner & { sweep?: boolean })[] = [
      { wedge: 45, lower: 1, mirrored: false },
      { wedge: 50, lower: 1, mirrored: false },
      { wedge: 52, lower: 1, mirrored: true },
      { wedge: 55, lower: 0.6, mirrored: true },
      { wedge: 50, lower: 1, mirrored: true },
      { wedge: 45, lower: 0.6, mirrored: true },
      { wedge: 52, lower: 1, mirrored: true, tilt: -0.501 },
      { wedge: 52, lower: 1, mirrored: true, dy: 0.3 },
      { wedge: 40, lower: 1, mirrored: true, sweep: true },
      { wedge: 45, lower: 1, mirrored: true, sweep: true },
      { wedge: 47, lower: 1, mirrored: true, sweep: true },
      { wedge: 50, lower: 1.6, mirrored: true, sweep: true },
      { wedge: 55, lower: 1.6, mirrored: true, sweep: true },
      { wedge: 52, lower: 1, mirrored: true, tilt: 0.501, sweep: true },
      { wedge: 52, lower: 1, mirrored: true, dy: -0.3, sweep: true },
    ];
    for (const c of rows.filter((x) => !x.sweep || process.env.LR_SLOW_TESTS === '1')) {
      const name = JSON.stringify(c);
      const layer = runToCorner(c);
      const s = fitAndStack(traced(layer));
      expect(s.notes, name).toEqual([]);
      expect(checkRealGeometry(s.stacked, layer).pass, name).toBe(true);
      const stacked = geometryOf(s.stacked, 1);
      if (stacked.kind !== 'path') throw new Error('The stacked shape is a path');
      // Drawn as one region, in one outline, wherever the shared edge falls within a pixel.
      expect(stacked.contours, name).toHaveLength(1);
      // Its outline at the corner where the three meet, and the point it runs to or from there along the shared edge's side.
      const cy = 860 + (c.dy ?? 0);
      const edge = runEdgeAt(c, cy);
      const corner = { x: edge, y: cy };
      const near = stacked.contours.flatMap((ct) => {
        const pts = ct.segments.map((g) => g.to);
        return pts.map((p, i) => ({ p, up: [pts[(i + pts.length - 1) % pts.length]!, pts[(i + 1) % pts.length]!].reduce((a, b) => (b.y < a.y ? b : a)) }));
      });
      const at = near.reduce((a, b) => (Math.hypot(b.p.x - corner.x, b.p.y - corner.y) < Math.hypot(a.p.x - corner.x, a.p.y - corner.y) ? b : a));
      expect(Math.hypot(at.p.x - corner.x, at.p.y - corner.y), name).toBeLessThan(1.5);
      // It leaves the shared edge there, straight to a point beyond the measuring tools' 2 px of it, not a few px up the edge.
      expect(Math.abs(at.up.x - edge), name).toBeGreaterThan(2);
      // So from a few px up, half a pixel into the shape above, it is under it all along the edge: no sliver where the two only touch.
      for (let h = 3; h <= 30; h += 0.5) {
        const y = cy - h;
        expect(covers(stacked, { x: runEdgeAt(c, y) + (c.mirrored ? 0.5 : -0.5), y }), `${name} ${h} px up`).toBe(true);
      }
      expectContinuations(s, layer, 1, grid(edge - 30, 820, edge + 30, 870, 0.5));
    }
  });

  it('draws no circle the measuring tools read in lines: a shape whose outline would is carried on boundary by boundary', () => {
    const s = fitAndStack(traced(barUnderDisc));
    const check = checkRealGeometry(s.stacked, barUnderDisc);
    // The disc's circle, drawn by arcs alone, by the disc and by whatever runs along it under the disc.
    expect(check.circles).toHaveLength(1);
    expect(check.circles[0]!.drawnBy.every((k) => k.endsWith('/arc'))).toBe(true);
    expect(check.pass).toBe(true);
    // The bar keeps a hole for each plus sign: it is carried on boundary by boundary, not drawn as one region.
    const bar = geometryOf(s.stacked, 2);
    if (bar.kind !== 'path') throw new Error('The bar is a path');
    expect(bar.contours).toHaveLength(4);
  });

  it.each([
    { name: 'its sides', layer: glowBehind, meets: 782, inside: [{ x: 550, y: 700 }, { x: 400, y: 770 }] },
    { name: 'its top', layer: glowAbove, meets: 500, inside: [{ x: 550, y: 503 }, { x: 400, y: 502 }] },
  ])('draws a glow that fades out either side of the shapes above it as its fade and one segment across under them: meeting the body at $name', ({ layer, meets, inside }) => {
    const s = fitAndStack(traced(layer, {}, {}, outlinesOf(layer, (l) => l === 1)));
    expect(checkRealGeometry(s.stacked, layer).pass).toBe(true);
    const cut = geometryOf(s.cut, 1);
    const stacked = geometryOf(s.stacked, 1);
    if (cut.kind !== 'path' || stacked.kind !== 'path') throw new Error('The glow is a path');
    // One outline: its fade as fitted, and one segment under the body between where the fade meets its sides.
    expect(stacked.contours).toHaveLength(1);
    const c = stacked.contours[0]!;
    // Its middle lies under the body, clear of where the body meets anything else.
    const under = c.segments.filter((g, i) => {
      const from = i ? c.segments[i - 1]!.to : c.start;
      if (g.kind === 'arc' || ![from, g.to].every((p) => Math.abs(p.y - meets) < 3) || Math.abs(g.to.x - from.x) < 250) return false;
      const mid = g.kind === 'line' ? (from.y + g.to.y) / 2 : (from.y + 3 * g.c1.y + 3 * g.c2.y + g.to.y) / 8;
      return mid > meets + STACK.MARGIN;
    });
    expect(under).toHaveLength(1);
    expect(pointsOf(stacked)).toBeLessThan(pointsOf(cut));
    // It covers the flame and the wick whole, and the body a little way below where the fade meets it, but not the body's foot.
    for (const p of [{ x: 550, y: 330 }, { x: 550, y: 230 }, { x: 550, y: 470 }, ...inside]) expect(covers(stacked, p), `(${p.x}, ${p.y})`).toBe(true);
    for (const p of [{ x: 550, y: 1000 }, { x: 400, y: 1040 }]) expect(covers(stacked, p), `(${p.x}, ${p.y})`).toBe(false);
    expectContinuations(s, layer, 1);
  });

  it.each([
    { name: 'its outline beside the background is a hard edge', layer: glowBehind, fades: false },
    { name: 'the line would run through it', layer: glowUnderArch, fades: true },
  ])('carries a glow on under the shapes above as any other shape where $name', ({ layer, fades }) => {
    const s = fitAndStack(traced(layer, {}, {}, outlinesOf(layer, (l) => fades && l === 1)));
    expect(linesOf(geometryOf(s.stacked, 1)).filter((l) => Math.hypot(l.to.x - l.from.x, l.to.y - l.from.y) > 300)).toEqual([]);
  });

  it('carries the shape painted below on: the painting order decides', () => {
    const s = fitAndStack(traced(blockOnBar, { 1: 2, 2: 1 }));
    expect(geometryOf(s.stacked, 1)).toEqual(geometryOf(s.cut, 1));
    expect(covers(geometryOf(s.stacked, 2), { x: 550, y: 503 })).toBe(true);
    expect(covers(geometryOf(s.cut, 2), { x: 550, y: 503 })).toBe(false);
  });
});
