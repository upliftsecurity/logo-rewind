// Widths, gaps, corners and placement (#7, pull request 3) on hand-made
// label maps: bands and gaps held one width, along lines and circles exactly
// and along curves within a tenth of a pixel, and from a side made an ellipse
// all along the other side (pull request 4); rounded corners made arcs of
// one radius meeting the outline either side without a bend; a centre moved
// onto a line or onto a band's middle; shapes centred on others, lettering
// included; a missing gap cut; each refused where it can't hold; and the set
// depending only on itself, written as SVG and validated.
import { describe, expect, it } from 'vitest';
import {
  SolveError,
  acceptSuggestion,
  arcToCenter,
  documentToSvg,
  fitShapes,
  revertSuggestion,
  shapeBounds,
  solveAndStack,
  solveShapes,
  svgToDocument,
  typedToPath,
  validateDocument,
  type AcceptedSuggestion,
  type Constraint,
  type LabelLayer,
  type LogoDocument,
  type PieceRef,
  type Point,
  type Segment,
  type Shape,
} from '../src/index.ts';
import { arcWays, checkArcWays } from '../src/fit/solve.ts';
import { fitView } from '../src/suggest/view.ts';
import type { ChainWork, Knot, Piece } from '../src/fit/work.ts';

/** Label maps 1100 px square: the label contract wants at least 1000 px across the logo. */
const SIZE = 1100;

function labelMap(at: (x: number, y: number) => number): LabelLayer {
  const data = new Uint16Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) data[y * SIZE + x] = at(x + 0.5, y + 0.5);
  return { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: SIZE, height: SIZE }, width: SIZE, height: SIZE, data };
}

const black = { kind: 'solid' as const, color: { r: 0, g: 0, b: 0 }, opacity: 1 };

/** A traced document over the map, fitted: one shape per label, painted in label order. */
function fitted(layer: LabelLayer): LogoDocument {
  const labels = [...new Set(layer.data)].filter((l) => l !== 0).sort((a, b) => a - b);
  const shapes: Shape[] = labels.map((l) => ({ id: `shape-${l}`, order: l, geometry: { kind: 'rect', x: 0, y: 0, width: 10, height: 10, rotation: 0 }, paint: black, flat: black, labelId: l }));
  const doc = fitShapes({ version: 'traced', width: SIZE, height: SIZE, background: { r: 255, g: 255, b: 255 }, layers: [layer], gradients: [], shapes, regions: [] });
  return { ...doc, version: 'fitted', regions: [] };
}

const ref = (labels: [number, number], x: number, y: number): PieceRef => ({ labels, at: { x, y } });
const suggestion = (id: string, label: string, ...constraints: Constraint[]): AcceptedSuggestion => ({ id, label, constraints });
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Every segment of a shape's outline, with where it starts and the contour it is in. */
function segmentsOf(doc: LogoDocument, label: number): { from: Point; seg: Segment; contour: number; k: number }[] {
  const g = typedToPath(doc.shapes.find((s) => s.labelId === label)!.geometry);
  return g.contours.flatMap((c, contour) => {
    let at = c.start;
    return c.segments.map((seg, k) => {
      const from = at;
      at = seg.to;
      return { from, seg, contour, k };
    });
  });
}

/** Points along a segment, n steps apart. */
function along(from: Point, seg: Segment, n = 64): Point[] {
  const arc = seg.kind === 'arc' ? arcToCenter(from, seg) : null;
  return Array.from({ length: n + 1 }, (_, k) => {
    const t = k / n;
    if (seg.kind === 'cubic') {
      const u = 1 - t;
      return { x: u * u * u * from.x + 3 * u * u * t * seg.c1.x + 3 * u * t * t * seg.c2.x + t * t * t * seg.to.x, y: u * u * u * from.y + 3 * u * u * t * seg.c1.y + 3 * u * t * t * seg.c2.y + t * t * t * seg.to.y };
    }
    if (arc) {
      const a = arc.startAngle + arc.sweepAngle * t;
      return { x: arc.cx + arc.rx * Math.cos(a), y: arc.cy + arc.ry * Math.sin(a) };
    }
    return { x: from.x + (seg.to.x - from.x) * t, y: from.y + (seg.to.y - from.y) * t };
  });
}

/** The segment of a kind on a shape's outline nearest a point. */
function nearest(doc: LogoDocument, label: number, p: Point, kind: Segment['kind']) {
  const segs = segmentsOf(doc, label).filter((s) => s.seg.kind === kind);
  return segs.map((s) => ({ s, d: Math.min(...along(s.from, s.seg).map((q) => dist(q, p))) })).sort((a, b) => a.d - b.d)[0]!.s;
}

/** A line segment's way and how far a point lies from its line (signed). */
function lineOf(s: { from: Point; seg: Segment }) {
  const l = dist(s.from, s.seg.to);
  const u = { x: (s.seg.to.x - s.from.x) / l, y: (s.seg.to.y - s.from.y) / l };
  return { u, off: (p: Point) => u.x * (p.y - s.from.y) - u.y * (p.x - s.from.x) };
}

/** How far a point lies from a polyline. */
const polylineDistance = (p: Point) => (pts: Point[]) => {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i]!, pts[i + 1]!];
    const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2)) : 0;
    best = Math.min(best, dist({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, p));
  }
  return best;
};

/** Every number in two values, side by side: the largest difference. */
function maxDiff(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b);
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    const u = a as unknown as ArrayLike<number>;
    const v = b as unknown as ArrayLike<number>;
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b) || u.length !== v.length) return Infinity;
    let m = 0;
    for (let i = 0; i < u.length; i++) m = Math.max(m, Math.abs(u[i]! - v[i]!));
    return m;
  }
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return a === b ? 0 : Infinity;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length || ka.some((k) => !kb.includes(k))) return Infinity;
  return Math.max(0, ...ka.map((k) => maxDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])));
}
const withoutVersion = (d: LogoDocument) => ({ ...d, version: '' });

/** Pairs of labels with pixels beside each other on a map, lower first. */
function touching(labels: LabelLayer): string[] {
  const { width: w, height: h, data } = labels;
  const out = new Set<string>();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      for (const j of [x + 1 < w ? k + 1 : -1, y + 1 < h ? k + w : -1]) {
        const [a, b] = [data[k]!, j >= 0 ? data[j]! : 0];
        if (a && b && a !== b) out.add(a < b ? `${a}:${b}` : `${b}:${a}`);
      }
    }
  }
  return [...out].sort();
}

// ---------------------------------------------------------------------------
// The first map: two bands of straight sides a little out of parallel and of
// two widths; a band between two waves; a ring whose hole is off centre; a
// box with two rounded corners of 30 and 34 px; a stem whose top-left corner
// is rounded (90 px) and runs on straight along its top to a sharp corner;
// and a long bar, so the logo is wide enough to measure straight runs on.

const inBand = (x: number, y: number) => y >= 100 && y < 400 && x >= 100 + (y - 100) * 0.01 && x < 140 + (y - 100) * 0.016;
const inBand2 = (x: number, y: number) => y >= 100 && y < 400 && x >= 200 && x < 243 + (y - 100) * 0.004;
const inWave = (x: number, y: number) => x >= 350 && x < 750 && y >= 150 + 40 * Math.sin((x - 350) / 90) && y < 186 + 40 * Math.sin((x - 350) / 90) + (x - 350) * 0.004;
const inRing = (x: number, y: number) => Math.hypot(x - 900, y - 220) <= 110 && Math.hypot(x - 902, y - 221) > 80;
const inRounded = (x: number, y: number) => {
  if (x < 150 || x >= 450 || y < 500 || y >= 750) return false;
  if (x < 180 && y < 530) return Math.hypot(x - 180, y - 530) <= 30;
  if (x >= 416 && y < 534) return Math.hypot(x - 416, y - 534) <= 34;
  return true;
};
const inStem = (x: number, y: number) => {
  if (x < 600 || x >= 740 || y < 500 || y >= 900) return false;
  if (x < 690 && y < 590) return Math.hypot(x - 690, y - 590) <= 90;
  return true;
};
const inBar = (x: number, y: number) => x >= 30 && x < 1070 && y >= 1000 && y < 1040;
const scene = labelMap((x, y) => (inBand(x, y) ? 1 : inWave(x, y) ? 2 : inRing(x, y) ? 3 : inRounded(x, y) ? 4 : inStem(x, y) ? 5 : inBand2(x, y) ? 6 : inBar(x, y) ? 7 : 0));
const base = fitted(scene);

const BAND_LEFT = ref([0, 1], 101.5, 250);
const BAND_RIGHT = ref([0, 1], 142, 251.5);
const BAND2_LEFT = ref([0, 6], 200, 250.5);
const BAND2_RIGHT = ref([0, 6], 244, 250.5);
const WAVE_TOP = ref([0, 2], 453, 186.5);
const WAVE_BOTTOM = ref([0, 2], 558, 216.5);
const RING_OUT = ref([0, 3], 900, 110.5);
const RING_IN = ref([0, 3], 902, 141.5);
const BOX_RIGHT = ref([0, 4], 441, 510.5);
const BOX_LEFT = ref([0, 4], 161.5, 506);
const STEM_CORNER = ref([0, 5], 647.5, 511);

const lines = suggestion('a-lines', 'Gave 2 bands one width', { kind: 'width', pieces: [BAND_LEFT, BAND_RIGHT, BAND2_LEFT, BAND2_RIGHT] });
// The fit draws the ring's edges as ellipses: the suggestion makes them circles too.
const ring = suggestion('b-ring', 'Gave a ring one width', { kind: 'circle', pieces: [RING_OUT] }, { kind: 'circle', pieces: [RING_IN] }, { kind: 'width', pieces: [RING_OUT, RING_IN] });
const wave = suggestion('c-wave', 'Gave a band one width', { kind: 'width', pieces: [WAVE_TOP, WAVE_BOTTOM] });
const corners = suggestion('d-corners', 'Made 2 corners arcs of one radius', { kind: 'corner', pieces: [BOX_LEFT, BOX_RIGHT] });
const stem = suggestion('e-stem', 'Made a corner an arc', { kind: 'corner', pieces: [STEM_CORNER] });

describe('widths', { timeout: 120_000 }, () => {
  it('holds bands of straight sides one width apart, their sides parallel, exactly', () => {
    const doc = solveShapes(base, [lines]);
    const widths = [
      [1, BAND_LEFT, BAND_RIGHT],
      [6, BAND2_LEFT, BAND2_RIGHT],
    ].map(([label, a, b]) => {
      const A = lineOf(nearest(doc, label as number, (a as PieceRef).at, 'line'));
      const B = nearest(doc, label as number, (b as PieceRef).at, 'line');
      const [p, q] = [Math.abs(A.off(B.from)), Math.abs(A.off(B.seg.to))];
      expect(Math.abs(p - q)).toBeLessThan(1e-9);
      return p;
    });
    expect(Math.abs(widths[0]! - widths[1]!)).toBeLessThan(1e-9);
    // Between the two bands' widths on the map (40 to 43 and 43 to 44 px).
    expect(widths[0]).toBeGreaterThan(40);
    expect(widths[0]).toBeLessThan(44);
  });

  it('holds a ring’s two circles one centre and one width apart, exactly', () => {
    const doc = solveShapes(base, [ring]);
    const arcs = segmentsOf(doc, 3).filter((s) => s.seg.kind === 'arc').map((s) => arcToCenter(s.from, s.seg as Extract<Segment, { kind: 'arc' }>)!);
    const outer = arcs.filter((a) => a.rx > 95);
    const inner = arcs.filter((a) => a.rx < 95);
    expect(outer.length).toBeGreaterThan(0);
    expect(inner.length).toBeGreaterThan(0);
    // Read back from half arcs' ends, whose centres floating point holds to about a millionth of a pixel.
    for (const a of [...outer, ...inner]) expect(Math.hypot(a.cx - outer[0]!.cx, a.cy - outer[0]!.cy)).toBeLessThan(1e-4);
    // Its width as the ring measures, about 30 px, the hole's centre 2 px off the ring's.
    expect(Math.abs(outer[0]!.rx - inner[0]!.rx - 30)).toBeLessThan(1.5);
  });

  it('holds a band between two waves one width apart within a tenth of a pixel, where they face', () => {
    const s = solveAndStack(base, [wave]);
    expect(s.held.length).toBeGreaterThan(0);
    const w = s.held[0]!.width;
    // About 36 px down, less across where the waves slope.
    expect(w).toBeGreaterThan(33);
    expect(w).toBeLessThan(38);
    // The outline, followed closely.
    const outline = segmentsOf(s.cut, 2).map((x) => along(x.from, x.seg, 1024));
    const off = (p: Point) => Math.min(...outline.map(polylineDistance(p)));
    let held = 0;
    for (const h of s.held) {
      expect(h.of).toBe(wave.constraints[0]);
      for (const p of h.pts.filter((_, i) => i % 5 === 0)) {
        // Each held point lies on the outline, and the other side's the width away.
        expect(off(p)).toBeLessThan(0.05);
        expect(Math.abs(Math.min(...h.other.map((q) => dist(p, q))) - w)).toBeLessThan(0.05);
        held++;
      }
    }
    expect(held).toBeGreaterThan(50);
  });

  it('holds a band one width from a side made an ellipse all along its other side, a straight stretch of it following too', () => {
    // An elliptical band about 30 px wide, its hole cut straight along the bottom and 12 px wider at the upper left.
    const e = (x: number, y: number, rx: number, ry: number) => ((x - 550) / rx) ** 2 + ((y - 480) / ry) ** 2;
    const wider = (x: number, y: number) => {
      const a = Math.atan2(y - 480, x - 550);
      return a < -Math.PI / 2 ? 12 * Math.sin(2 * (a + Math.PI)) : 0;
    };
    const inHole = (x: number, y: number) => y < 615 && e(x, y, 390 + wider(x, y), 140 + wider(x, y)) < 1;
    const doc = fitted(labelMap((x, y) => (e(x, y, 420, 170) < 1 && !inHole(x, y) ? 1 : inBar(x, y) ? 7 : 0)));
    const v = fitView(doc)!;
    const outer = v.pieces.filter((p) => p.labels.includes(1) && p.pts.every((q) => e(q.x, q.y, 420, 170) > 0.9));
    const hole = v.pieces.filter((p) => p.labels.includes(1) && !outer.includes(p));
    // The fit draws the outer edge as an ellipse, the hole's straight cut as a line and the rest of it as a curve.
    expect(outer.map((p) => p.piece.kind)).toEqual(['ellipse']);
    expect(hole.map((p) => p.piece.kind).sort()).toEqual(['curve', 'feature']);
    const held = suggestion('i', 'Made the band one ellipse', { kind: 'ellipse', pieces: [outer[0]!.ref] }, { kind: 'width', pieces: hole.flatMap((p) => [outer[0]!.ref, p.ref]) });
    const s = solveAndStack(doc, [held]);
    // Each of the hole's pieces held from end to end, where it lay off the width on the fit too, and each point held the width
    // from the ellipse.
    hole.forEach((p, i) => expect(s.held.filter((h) => h.pair === i).reduce((n, h) => n + h.pts.length, 0)).toBe(Math.round(p.length / v.scale)));
    for (const h of s.held) for (const p of h.pts) expect(Math.abs(Math.min(...h.other.map((q) => dist(p, q))) - h.width)).toBeLessThan(0.05);
    // A straight side something else keeps straight can't follow the ellipse.
    expect(() => solveShapes(doc, [held, suggestion('j', 'Made an edge one straight line', { kind: 'line', pieces: [hole.find((p) => p.piece.kind === 'feature')!.ref] })])).toThrow(/An ellipse and a line or an arc/);
  });

  it('refuses sides that can’t be one width apart, or don’t face each other', () => {
    expect(() => solveShapes(base, [suggestion('f', 'Gave a band one width', { kind: 'width', pieces: [BAND_LEFT] })])).toThrow(/in pairs/);
    expect(() => solveShapes(base, [suggestion('g', 'Gave a band one width', { kind: 'width', pieces: [BAND_LEFT, ref([0, 7], 500, 1000)] })])).toThrow(/face each other/);
    // A line and a circle a width apart all along: not both.
    expect(() => solveShapes(base, [ring, suggestion('h', 'Gave a band one width', { kind: 'width', pieces: [RING_OUT, ref([0, 7], 500, 1000)] })])).toThrow(SolveError);
  });
});

describe('corners', { timeout: 120_000 }, () => {
  it('makes rounded corners arcs of one radius meeting the lines either side without a bend', () => {
    const doc = solveShapes(base, [corners]);
    const radii = [BOX_LEFT, BOX_RIGHT].map((r) => {
      const s = nearest(doc, 4, r.at, 'arc');
      const a = arcToCenter(s.from, s.seg as Extract<Segment, { kind: 'arc' }>)!;
      expect(a.rx).toBe(a.ry);
      // Its neighbours are lines its centre lies a radius from.
      const segs = segmentsOf(doc, 4).filter((x) => x.contour === s.contour);
      for (const n of [segs[(s.k - 1 + segs.length) % segs.length]!, segs[(s.k + 1) % segs.length]!]) {
        expect(n.seg.kind).toBe('line');
        expect(Math.abs(Math.abs(lineOf(n).off({ x: a.cx, y: a.cy })) - a.rx)).toBeLessThan(1e-9);
      }
      return a.rx;
    });
    expect(Math.abs(radii[0]! - radii[1]!)).toBeLessThan(1e-9);
    // Between the two the map has.
    expect(radii[0]).toBeGreaterThan(29);
    expect(radii[0]).toBeLessThan(35);
  });

  it('splits a straight tail off a rounded corner that runs on to a sharp one', () => {
    const doc = solveShapes(base, [stem]);
    const s = nearest(doc, 5, STEM_CORNER.at, 'arc');
    const a = arcToCenter(s.from, s.seg as Extract<Segment, { kind: 'arc' }>)!;
    expect(Math.abs(a.rx - 90)).toBeLessThan(2);
    const segs = segmentsOf(doc, 5).filter((x) => x.contour === s.contour);
    const [before, after] = [segs[(s.k - 1 + segs.length) % segs.length]!, segs[(s.k + 1) % segs.length]!];
    // The left side, and the top's tail: lines the arc meets without a bend.
    for (const n of [before, after]) {
      expect(n.seg.kind).toBe('line');
      expect(Math.abs(Math.abs(lineOf(n).off({ x: a.cx, y: a.cy })) - a.rx)).toBeLessThan(1e-9);
    }
    // The tail runs on to the sharp corner at the stem's top right.
    const tailEnd = [after.from, after.seg.to].sort((p, q) => q.x - p.x)[0]!;
    expect(dist(tailEnd, { x: 740, y: 500 })).toBeLessThan(1);
    expect(Math.abs(after.from.y - after.seg.to.y)).toBeLessThan(1);
  });

  it('refuses a corner on a whole closed outline, or one held to anything else', () => {
    expect(() => solveShapes(base, [suggestion('i', 'Made a corner an arc', { kind: 'corner', pieces: [RING_OUT] })])).toThrow(/whole closed outline/);
    expect(() => solveShapes(base, [corners, suggestion('j', 'Made a corner an arc', { kind: 'circle', pieces: [BOX_LEFT] })])).toThrow(/held to anything else/);
  });

  it('still refuses an arc’s end moved past its other end where a corner before it splits a tail off, moving it along its chain', () => {
    // A chain: a corner drawn as a curve along y = 0 from x = 200 to 100, then an arc round (0, 0) from (100, 0) through (0, 100) to (−100, 0).
    const round = (deg: number) => ({ x: 100 * Math.cos((deg * Math.PI) / 180), y: 100 * Math.sin((deg * Math.PI) / 180) });
    const samples = [...Array.from({ length: 10 }, (_, j) => ({ x: 195 - 10 * j, y: 0 })), ...Array.from({ length: 18 }, (_, j) => round(5 + 10 * j))];
    const knot = (k: number, pos: Point): Knot => ({ k, junction: -1, corner: true, tangent: null, pos });
    const corner: Piece = { kind: 'curve', feature: -1, line: null, circle: null };
    const arc: Piece = { kind: 'arc', feature: -1, line: null, circle: { cx: 0, cy: 0, r: 100 } };
    const n = samples.length;
    const cw: ChainWork = { samples, tol: new Float64Array(n).fill(0.5), fade: new Uint8Array(n), owner: new Int32Array(n).fill(-1), knots: [knot(-0.5, { x: 200, y: 0 }), knot(9.5, round(0)), knot(27.5, round(180))], pieces: [corner, arc] };
    const ways = arcWays([cw]);
    expect([...ways.keys()]).toEqual([arc]);
    // The corner splits its straight tail off before it, as corners.ts does: the arc is the third piece now.
    cw.knots.splice(1, 0, knot(4.5, { x: 150, y: 0 }));
    cw.pieces.splice(0, 0, { kind: 'line', feature: -1, line: { cx: 150, cy: 0, dx: 1, dy: 0 }, circle: null, fixed: -1 });
    expect(() => checkArcWays(ways)).not.toThrow();
    // The arc's end moved back past its middle, so it would run the other way round.
    cw.knots[3]!.pos = round(60);
    expect(() => checkArcWays(ways)).toThrow(/arc past its other end/);
  });
});

// ---------------------------------------------------------------------------
// The second map: a band of straight sides a little out of parallel, a ring
// over it whose centre lies 8 px below its middle, a disc, and a bar of
// lettering under the disc, its middle 70 px right of the disc's centre.

const top = (x: number) => 300 + 0.01 * (x - 50);
const bottom = (x: number) => 331 + 0.012 * (x - 50);
const inBandH = (x: number, y: number) => x >= 50 && x < 1060 && y >= top(x) && y < bottom(x);
const inRing2 = (x: number, y: number) => Math.hypot(x - 500, y - 328) <= 40 && Math.hypot(x - 500, y - 328) > 25;
const scene2 = labelMap((x, y) => (inRing2(x, y) ? 2 : inBandH(x, y) ? 1 : Math.hypot(x - 330, y - 700) <= 60 ? 3 : x >= 150 && x < 650 && y >= 850 && y < 880 ? 4 : 0));
const base2 = fitted(scene2);
const lettered2: LogoDocument = { ...base2, regions: [{ id: 'lettering-1', flags: ['lettering'], shapeIds: ['shape-4'], labelIds: [4] }] };

const TOP = ref([0, 1], 258.5, 302);
const BOTTOM = ref([0, 1], 256.5, 333);
const RING2_OUT = ref([0, 2], 501.5, 288);
const RING2_IN = ref([0, 2], 499.5, 353);
const DISC = ref([0, 3], 337.5, 760);

/** A circle's centre on a shape's outline, from its arc nearest a point. */
function centreNear(doc: LogoDocument, label: number, p: Point): Point {
  const s = nearest(doc, label, p, 'arc');
  const a = arcToCenter(s.from, s.seg as Extract<Segment, { kind: 'arc' }>)!;
  return { x: a.cx, y: a.cy };
}

describe('a centre moved onto a line or curve', { timeout: 120_000 }, () => {
  it('moves a ring’s centre onto a line', () => {
    const doc = solveShapes(base2, [suggestion('j', 'Moved a ring onto a line', { kind: 'on', pieces: [RING2_OUT, RING2_IN], onto: [TOP] })]);
    const c = centreNear(doc, 2, RING2_OUT.at);
    expect(dist(c, centreNear(doc, 2, RING2_IN.at))).toBeLessThan(1e-6);
    expect(Math.abs(lineOf(nearest(doc, 1, TOP.at, 'line')).off(c))).toBeLessThan(1e-9);
  });

  it('moves a ring’s centre onto the middle of a band held one width', () => {
    const on = suggestion('k', 'Moved a ring onto a band', { kind: 'width', pieces: [TOP, BOTTOM] }, { kind: 'on', pieces: [RING2_OUT, RING2_IN], onto: [TOP, BOTTOM] });
    const doc = solveShapes(base2, [on]);
    const c = centreNear(doc, 2, RING2_OUT.at);
    const [a, b] = [lineOf(nearest(doc, 1, TOP.at, 'line')), lineOf(nearest(doc, 1, BOTTOM.at, 'line'))];
    expect(Math.abs(Math.abs(a.off(c)) - Math.abs(b.off(c)))).toBeLessThan(1e-9);
    // Its centre was 8 px below the middle.
    expect(dist(c, { x: 500, y: 328 })).toBeGreaterThan(6);
  });

  it('refuses a centre moved onto a band’s middle that no width holds', () => {
    expect(() => solveShapes(base2, [suggestion('l', 'Moved a ring onto a band', { kind: 'on', pieces: [RING2_OUT], onto: [TOP, BOTTOM] })])).toThrow(/one width apart/);
  });
});

describe('centring', { timeout: 120_000 }, () => {
  /** The middle of shapes' outlines' box. */
  const middle = (doc: LogoDocument, labels: number[]) => {
    const bs = labels.map((l) => shapeBounds(doc.shapes.find((s) => s.labelId === l)!.geometry)!);
    return { x: (Math.min(...bs.map((b) => b.x)) + Math.max(...bs.map((b) => b.x + b.width))) / 2, y: (Math.min(...bs.map((b) => b.y)) + Math.max(...bs.map((b) => b.y + b.height))) / 2 };
  };

  it('moves shapes across, as they are, until they are centred on lettering, which stays', () => {
    const doc = solveShapes(lettered2, [suggestion('m', 'Centred a disc over the lettering', { kind: 'centred', axis: 'vertical', shapes: [3], onto: [4] })]);
    expect(Math.abs(middle(doc, [3]).x - middle(doc, [4]).x)).toBeLessThan(1e-9);
    expect(doc.shapes[3]).toEqual(lettered2.shapes[3]);
    // Moved, not changed: the same outline 70 px to the right.
    const before = lettered2.shapes[2]!.geometry;
    const after = doc.shapes[2]!.geometry;
    expect(after.kind).toBe(before.kind);
    if (before.kind === 'circle' && after.kind === 'circle') {
      expect(after.cx - before.cx).toBeGreaterThan(60);
      expect(after.r).toBe(before.r);
      expect(after.cy).toBe(before.cy);
    }
  });

  it('centres on an arc’s centre', () => {
    const doc = solveShapes(lettered2, [suggestion('n', 'Centred a disc', { kind: 'centred', axis: 'vertical', shapes: [3], onto: [4], pieces: [DISC] })]);
    expect(Math.abs(centreNear(doc, 3, { x: 407.5, y: 760 }).x - middle(doc, [4]).x)).toBeLessThan(1e-9);
  });

  it('refuses to move lettering, or a shape without the shapes it touches', () => {
    expect(() => solveShapes(lettered2, [suggestion('o', 'Centred lettering', { kind: 'centred', axis: 'vertical', shapes: [4], onto: [3] })])).toThrow(/lettering/);
    expect(() => solveShapes(lettered2, [suggestion('p', 'Centred a ring', { kind: 'centred', axis: 'vertical', shapes: [2], onto: [4] })])).toThrow(/touches/);
    // Up onto the lettering's middle, the disc would touch it.
    expect(() => solveShapes(lettered2, [suggestion('q', 'Centred a disc', { kind: 'centred', axis: 'horizontal', shapes: [3], onto: [4] })])).toThrow(/touch/);
  });
});

// ---------------------------------------------------------------------------
// The third map: a bar, and a band passing in front of it with a 15 px gap
// above and none below.

const inBar3 = (x: number, y: number) => x >= 500 && x < 560 && y >= 100 && y < 900 && !(y >= 465 && y < 480);
const inBand3 = (x: number, y: number) => x >= 50 && x < 1060 && y >= 480 && y < 510;
const scene3 = labelMap((x, y) => (inBand3(x, y) ? 2 : inBar3(x, y) ? 1 : 0));
const base3 = fitted(scene3);
const gap = suggestion('r-gap', 'Cut a gap under a band', { kind: 'missing-gap', front: 2, behind: 1, pieces: [ref([0, 1], 529.5, 465), ref([0, 2], 530, 480)] });

describe('a missing gap', { timeout: 120_000 }, () => {
  it('cuts a gap as wide as the one opposite, parting the two shapes there', () => {
    expect(touching(scene3)).toEqual(['1:2']);
    const s = solveAndStack(base3, [gap]);
    expect(touching(s.labels)).toEqual([]);
    // The band carried on across the bar at its width, and the bar 15 px below it.
    const at = (x: number, y: number) => s.labels.data[y * SIZE + x];
    expect([at(530, 495), at(530, 505), at(530, 515), at(530, 523), at(530, 530)]).toEqual([2, 2, 0, 0, 1]);
    // Both gaps held one width: the bar's edges follow the band's, the band stays as it was.
    expect(s.held.length).toBeGreaterThanOrEqual(2);
    expect(new Set(s.held.map((h) => h.pair))).toEqual(new Set([0, 1]));
    for (const h of s.held) {
      expect(Math.abs(h.width - 15)).toBeLessThan(0.5);
      for (const p of h.pts) expect(Math.abs(Math.min(...h.other.map((q) => dist(p, q))) - h.width)).toBeLessThan(0.05);
    }
    const band = (d: LogoDocument) => d.shapes.find((sh) => sh.labelId === 2)!.geometry;
    expect(maxDiff(shapeBounds(band(s.cut)), { x: 50, y: 480, width: 1010, height: 30 })).toBeLessThan(0.5);
  });

  it('leaves the boundaries away from the gap as fitted: a wave on the bar below it, between two sharp corners', () => {
    const inBar4 = (x: number, y: number) => {
      if (y < 100 || y >= 900 || (y >= 465 && y < 480)) return false;
      const left = y >= 650 && y < 850 ? 490 - 8 * Math.sin(((y - 650) / 200) * 2 * Math.PI) : 500;
      return x >= left && x < 560;
    };
    const base4 = fitted(labelMap((x, y) => (inBand3(x, y) ? 2 : inBar4(x, y) ? 1 : 0)));
    const wave = (d: LogoDocument) => segmentsOf(d, 1).flatMap(({ from, seg }) => along(from, seg)).filter((p) => p.y > 655 && p.y < 845 && p.x < 500);
    const before = wave(solveAndStack(base4, []).cut);
    const after = wave(solveAndStack(base4, [{ ...gap, id: 'r-gap-4' }]).cut);
    expect(after.length).toBeGreaterThan(50);
    expect(Math.max(...after.map((p) => polylineDistance(p)(before)))).toBeLessThan(1e-9);
  });

  it('refuses a missing gap named by the wrong edges, or between shapes the wrong way up', () => {
    expect(() => solveShapes(base3, [suggestion('s', 'Cut a gap', { ...gap.constraints[0]!, front: 1, behind: 2 } as Constraint)])).toThrow(/doesn’t pass in front|gap there is/);
    expect(() => solveShapes(base3, [suggestion('t', 'Cut a gap', { kind: 'missing-gap', front: 2, behind: 1, pieces: [ref([0, 1], 529.5, 465), ref([0, 1], 560, 300)] })])).toThrow(/gap there is/);
  });
});

describe('the set', { timeout: 300_000 }, () => {
  it('depends only on itself: accepting A, B and C, then reverting B, gives A and C', () => {
    let doc = base;
    for (const s of [wave, corners, lines]) doc = acceptSuggestion(doc, s);
    const reverted = revertSuggestion(doc, corners.id);
    const direct = acceptSuggestion(acceptSuggestion(base, lines), wave);
    expect(maxDiff(withoutVersion(reverted), withoutVersion(direct))).toBeLessThanOrEqual(1e-9);
  });

  it('writes every new kind as SVG and reads it back exactly, and validates it', () => {
    const on = suggestion('u-on', 'Moved a ring onto a line', { kind: 'on', pieces: [RING2_OUT, RING2_IN], onto: [TOP] });
    const centred = suggestion('v-centred', 'Centred a disc', { kind: 'centred', axis: 'vertical', shapes: [3], onto: [4], pieces: [DISC] });
    for (const [doc, set] of [
      [base, [lines, corners, stem, wave]],
      [lettered2, [on, centred]],
      [base3, [gap]],
    ] as const) {
      const solved = solveShapes(doc, set);
      expect(validateDocument(solved)).toEqual([]);
      const back = svgToDocument(documentToSvg(solved));
      expect(back.warnings).toEqual([]);
      expect(back.document.accepted).toEqual(solved.accepted);
      expect(maxDiff(back.document, solved)).toBe(0);
    }
    const bad = (c: unknown) => validateDocument({ ...base, accepted: [{ id: 'x', label: 'x', constraints: [c as Constraint] }] }).join();
    expect(bad({ kind: 'width', pieces: [BAND_LEFT] })).toMatch(/in pairs/);
    expect(bad({ kind: 'on', pieces: [RING2_OUT], onto: [] })).toMatch(/onto one piece/);
    expect(bad({ kind: 'centred', axis: 'sideways', shapes: [3], onto: [4] })).toMatch(/vertical or horizontal/);
    expect(bad({ kind: 'centred', axis: 'vertical', shapes: [3], onto: [3] })).toMatch(/more than once/);
    expect(bad({ kind: 'missing-gap', front: 2, behind: 2, pieces: [ref([0, 2], 1, 1), ref([0, 2], 1, 1)] })).toMatch(/two shapes/);
    expect(bad({ kind: 'missing-gap', front: 2, behind: 1, pieces: [ref([0, 2], 1, 1), ref([0, 1], 1, 1)] })).toMatch(/gap there is/);
  });
});
