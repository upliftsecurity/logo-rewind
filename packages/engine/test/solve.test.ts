// Accepting suggestions (#7, pull request 1) on hand-made label maps: the
// accepted set solved exactly, whatever order it was built in; conflicts and
// touching shapes refused; lettering left alone; paint following the
// outlines; the steps, the SVG form and validation.
import { describe, expect, it } from 'vitest';
import {
  SolveError,
  StepRegistry,
  acceptSuggestion,
  acceptSuggestionStep,
  arcToCenter,
  documentToSvg,
  fitShapes,
  fitStep,
  localBounds,
  ownGradientToLogoSpace,
  revertSuggestion,
  revertSuggestionStep,
  solveAndStack,
  solveShapes,
  svgToDocument,
  transformGeometry,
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

/** Label maps 1100 px square: the label contract wants at least 1000 px across the logo. */
const SIZE = 1100;

function labelMap(at: (x: number, y: number) => number): LabelLayer {
  const data = new Uint16Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) data[y * SIZE + x] = at(x + 0.5, y + 0.5);
  return { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: SIZE, height: SIZE }, width: SIZE, height: SIZE, data };
}

const black = { kind: 'solid' as const, color: { r: 0, g: 0, b: 0 }, opacity: 1 };

/** A traced document over the map, fitted: one shape per label. */
function fitted(layer: LabelLayer, paint: (label: number) => Shape['paint'] = () => black): LogoDocument {
  const labels = [...new Set(layer.data)].filter((l) => l !== 0).sort((a, b) => a - b);
  const shapes: Shape[] = labels.map((l) => ({
    id: `shape-${l}`,
    order: l,
    geometry: { kind: 'rect', x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    paint: paint(l),
    flat: black,
    labelId: l,
  }));
  const doc = fitShapes({ version: 'traced', width: SIZE, height: SIZE, background: { r: 255, g: 255, b: 255 }, layers: [layer], gradients: [], shapes, regions: [] });
  return { ...doc, version: 'fitted', regions: [] };
}

/** The side of the line from a to b a point lies on: positive to its right (y down). */
const side = (a: Point, b: Point, x: number, y: number) => (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);

// A slab whose sides are a little off vertical and horizontal; two discs of
// nearly one radius; a half ellipse; a half of an ellipse nearly a circle; a
// ring whose hole is a little off its centre.
const slab = [
  { x: 100, y: 100 },
  { x: 400, y: 103 },
  { x: 398, y: 500 },
  { x: 106, y: 500 },
];
const inSlab = (x: number, y: number) => slab.every((a, i) => side(a, slab[(i + 1) % 4]!, x, y) >= 0);
const inHalfEllipse = (x: number, y: number) => x >= 150 && ((x - 150) / 220) ** 2 + ((y - 800) / 160) ** 2 <= 1;
const inBump = (x: number, y: number) => x >= 600 && ((x - 600) / 150) ** 2 + ((y - 560) / 140) ** 2 <= 1;
const inRing = (x: number, y: number) => Math.hypot(x - 520, y - 950) <= 90 && Math.hypot(x - 521.5, y - 950) > 58;
const scene = labelMap((x, y) =>
  inSlab(x, y) ? 1 : Math.hypot(x - 850, y - 220) <= 140 ? 2 : Math.hypot(x - 850, y - 900) <= 143 ? 3 : inHalfEllipse(x, y) ? 4 : inBump(x, y) ? 5 : inRing(x, y) ? 6 : 0,
);

const ref = (labels: [number, number], x: number, y: number): PieceRef => ({ labels, at: { x, y } });
const suggestion = (id: string, label: string, ...constraints: Constraint[]): AcceptedSuggestion => ({ id, label, constraints });

const SLAB_LEFT = ref([0, 1], 103, 300);
const SLAB_RIGHT = ref([0, 1], 399, 300);
const SLAB_TOP = ref([0, 1], 250, 101.5);
const SLAB_BOTTOM = ref([0, 1], 250, 500);
const DISC_A = ref([0, 2], 990, 220);
const DISC_B = ref([0, 3], 993, 900);
const HALF_ELLIPSE = ref([0, 4], 370, 800);
const BUMP = ref([0, 5], 750, 560);
const RING_OUT = ref([0, 6], 610, 950);
const RING_IN = ref([0, 6], 579.5, 950);

const vertical = suggestion('a-vertical', 'Made 2 lines vertical', { kind: 'direction', angle: 90, pieces: [SLAB_LEFT, SLAB_RIGHT] });
// The fit draws each disc as an ellipse, so the suggestion makes each a circle too.
const radius = suggestion(
  'b-radius',
  'Gave 2 circles one radius',
  { kind: 'circle', pieces: [DISC_A] },
  { kind: 'circle', pieces: [DISC_B] },
  { kind: 'radius', pieces: [DISC_A, DISC_B] },
);
const corner = suggestion('c-corner', 'Made a curve an arc', { kind: 'circle', pieces: [BUMP] });
const ellipse = suggestion('d-ellipse', 'Made a curve an arc of an ellipse', { kind: 'ellipse', pieces: [HALF_ELLIPSE] });
const parallel = suggestion('e-parallel', 'Made 2 lines parallel', { kind: 'parallel', pieces: [SLAB_TOP, SLAB_BOTTOM] });
const perpendicular = suggestion('f-perpendicular', 'Made 2 lines meet at a right angle', { kind: 'perpendicular', pieces: [SLAB_LEFT, SLAB_TOP] });
const centre = suggestion('g-centre', 'Gave 2 circles one centre', { kind: 'centre', pieces: [RING_OUT, RING_IN] });

const base = fitted(scene);

/** Every segment of a shape's outline, with where it starts, a closed contour's closing line included. */
function segmentsOf(doc: LogoDocument, label: number): { from: Point; seg: Segment }[] {
  const g = typedToPath(doc.shapes.find((s) => s.labelId === label)!.geometry);
  if (g.kind !== 'path') return [];
  return g.contours.flatMap((c) => {
    let at = c.start;
    const out = c.segments.map((seg) => {
      const from = at;
      at = seg.to;
      return { from, seg };
    });
    if (c.closed && (at.x !== c.start.x || at.y !== c.start.y)) out.push({ from: at, seg: { kind: 'line', to: c.start } });
    return out;
  });
}

/** The line segment of a shape's outline nearest a point. */
function lineNear(doc: LogoDocument, label: number, p: Point): { a: Point; b: Point } {
  const dist = (a: Point, b: Point) => {
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2)));
    return Math.hypot(a.x + (b.x - a.x) * t - p.x, a.y + (b.y - a.y) * t - p.y);
  };
  const lines = segmentsOf(doc, label).filter((s) => s.seg.kind === 'line').map((s) => ({ a: s.from, b: s.seg.to }));
  return lines.sort((u, v) => dist(u.a, u.b) - dist(v.a, v.b))[0]!;
}

/**
 * Degrees: fitted again, the outline near a line's moved end may turn more
 * sharply than it did on the fit by up to this much, as fitting the curve
 * beyond within the 2 px a straight run's end lets it keep to (draw.ts)
 * leaves it free to.
 */
const REFIT_TURN = 1;

/** A closed contour as points along it, and where each segment starts among them. */
function flatten(start: Point, segs: readonly Segment[]): { pts: Point[]; starts: number[] } {
  const pts: Point[] = [start];
  const starts: number[] = [];
  let from = start;
  for (const seg of segs) {
    starts.push(pts.length - 1);
    const arc = seg.kind === 'arc' ? arcToCenter(from, seg) : null;
    for (let k = 1; k <= 400; k++) {
      const t = k / 400;
      const u = 1 - t;
      if (seg.kind === 'cubic') pts.push({ x: u * u * u * from.x + 3 * u * u * t * seg.c1.x + 3 * u * t * t * seg.c2.x + t * t * t * seg.to.x, y: u * u * u * from.y + 3 * u * u * t * seg.c1.y + 3 * u * t * t * seg.c2.y + t * t * t * seg.to.y });
      else if (arc) {
        const a = arc.startAngle + arc.sweepAngle * t;
        const r = (arc.rotation * Math.PI) / 180;
        const [x, y] = [arc.rx * Math.cos(a), arc.ry * Math.sin(a)];
        pts.push({ x: arc.cx + x * Math.cos(r) - y * Math.sin(r), y: arc.cy + x * Math.sin(r) + y * Math.cos(r) });
      } else pts.push({ x: from.x + (seg.to.x - from.x) * t, y: from.y + (seg.to.y - from.y) * t });
    }
    from = seg.to;
  }
  return { pts, starts };
}

/** The point `s` px along a closed contour's points from point i, back where s is negative. */
function alongContour(pts: Point[], i: number, s: number): Point {
  const n = pts.length - 1;
  const way = s < 0 ? -1 : 1;
  let left = Math.abs(s);
  for (let j = i; ; ) {
    const k = (j + way + n) % n;
    const d = Math.hypot(pts[k]!.x - pts[j]!.x, pts[k]!.y - pts[j]!.y);
    if (d >= left) return { x: pts[j]!.x + ((pts[k]!.x - pts[j]!.x) * left) / d, y: pts[j]!.y + ((pts[k]!.y - pts[j]!.y) * left) / d };
    left -= d;
    j = k;
  }
}

/**
 * Where a shape's outline runs from a line 300 px or more long into a cubic,
 * or from a cubic into one, from top to bottom: the line's end, and the
 * sharpest turn the outline makes there, in degrees, between successive
 * 2 px stretches within 12 px of it either way.
 */
function turnsIntoCurves(doc: LogoDocument, label: number): { at: Point; turn: number }[] {
  const g = typedToPath(doc.shapes.find((s) => s.labelId === label)!.geometry);
  if (g.kind !== 'path') return [];
  const out: { at: Point; turn: number }[] = [];
  for (const c of g.contours) {
    const segs: Segment[] = [...c.segments];
    const last = segs[segs.length - 1]!.to;
    if (last.x !== c.start.x || last.y !== c.start.y) segs.push({ kind: 'line', to: c.start });
    const { pts, starts } = flatten(c.start, segs);
    segs.forEach((seg, i) => {
      const from = pts[starts[i]!]!;
      if (seg.kind !== 'line' || Math.hypot(seg.to.x - from.x, seg.to.y - from.y) < 300) return;
      const ends: [number, Segment][] = [
        [starts[(i + 1) % segs.length]!, segs[(i + 1) % segs.length]!],
        [starts[i]!, segs[(i - 1 + segs.length) % segs.length]!],
      ];
      for (const [k, other] of ends) {
        if (other.kind !== 'cubic') continue;
        const ps: Point[] = [];
        for (let s = -12; s <= 12; s += 2) ps.push(alongContour(pts, k, s));
        let turn = 0;
        for (let j = 0; j + 2 < ps.length; j++) {
          const a = Math.atan2(ps[j + 1]!.y - ps[j]!.y, ps[j + 1]!.x - ps[j]!.x);
          const b = Math.atan2(ps[j + 2]!.y - ps[j + 1]!.y, ps[j + 2]!.x - ps[j + 1]!.x);
          turn = Math.max(turn, Math.abs(((((b - a) * 180) / Math.PI + 540) % 360) - 180));
        }
        out.push({ at: pts[k]!, turn });
      }
    });
  }
  return out.sort((a, b) => a.at.y - b.at.y);
}

/** Every number in two values, side by side: the largest difference, and whether they have the same shape. */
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

/** A document as another JavaScript engine might have fitted it: every outline 1e-11 px off this one's fit (#75). */
const fittedElsewhere = (d: LogoDocument): LogoDocument => ({ ...d, shapes: d.shapes.map((s) => ({ ...s, geometry: transformGeometry(s.geometry, [1, 0, 0, 1, 1e-11, 1e-11]) })) });

describe('solving the accepted suggestions', { timeout: 120_000 }, () => {
  it('gives the fit itself with none accepted', () => {
    expect(solveShapes(base, [])).toEqual(base);
  });

  it('makes lines run exactly vertical, parallel, and at a right angle', () => {
    const doc = solveShapes(base, [vertical, parallel, perpendicular]);
    for (const r of [SLAB_LEFT, SLAB_RIGHT]) {
      const { a, b } = lineNear(doc, 1, r.at);
      expect(Math.abs(a.x - b.x)).toBeLessThan(1e-9);
    }
    // Left vertical and top perpendicular to it: the top is horizontal, and so the bottom, parallel to it.
    for (const r of [SLAB_TOP, SLAB_BOTTOM]) {
      const { a, b } = lineNear(doc, 1, r.at);
      expect(Math.abs(a.y - b.y)).toBeLessThan(1e-9);
    }
  });

  it('gives circles one radius, and a ring one centre, exactly', () => {
    const doc = solveShapes(base, [radius, centre]);
    const circle = (label: number) => {
      const g = doc.shapes.find((s) => s.labelId === label)!.geometry;
      if (g.kind !== 'circle') throw new Error(`shape ${label} is a ${g.kind}`);
      return g;
    };
    expect(Math.abs(circle(2).r - circle(3).r)).toBeLessThan(1e-9);
    // Each circle stays on its own pixels.
    expect(Math.abs(circle(2).r - 141.5)).toBeLessThan(1);
    expect(Math.hypot(circle(2).cx - 850, circle(2).cy - 220)).toBeLessThan(0.5);
    expect(Math.hypot(circle(3).cx - 850, circle(3).cy - 900)).toBeLessThan(0.5);
    // The ring's two edges, about one centre, between the two they had.
    const ring = segmentsOf(doc, 6).filter((s) => s.seg.kind === 'arc').map((s) => arcToCenter(s.from, s.seg as Extract<Segment, { kind: 'arc' }>)!);
    expect(ring.length).toBeGreaterThanOrEqual(4);
    // Read back from half arcs' ends, whose centres floating point holds to about a millionth of a pixel.
    for (const a of ring) expect(Math.hypot(a.cx - ring[0]!.cx, a.cy - ring[0]!.cy)).toBeLessThan(1e-4);
    expect(ring[0]!.cx).toBeGreaterThan(520);
    expect(ring[0]!.cx).toBeLessThan(521.5);
  });

  it('draws curves as an arc of a circle, and as an arc of an ellipse', () => {
    const doc = solveShapes(base, [corner, ellipse]);
    const arcs = (label: number) => segmentsOf(doc, label).filter((s) => s.seg.kind === 'arc').map((s) => arcToCenter(s.from, s.seg as Extract<Segment, { kind: 'arc' }>)!);
    for (const label of [4, 5]) expect(segmentsOf(base, label).some((s) => s.seg.kind === 'arc')).toBe(false);
    const c = arcs(5);
    expect(c.length).toBe(1);
    expect(c[0]!.rx).toBe(c[0]!.ry);
    expect(Math.hypot(c[0]!.cx - 600, c[0]!.cy - 560)).toBeLessThan(15);
    expect(Math.abs(c[0]!.rx - 145)).toBeLessThan(10);
    const e = arcs(4);
    expect(e.length).toBe(1);
    expect(Math.abs(Math.max(e[0]!.rx, e[0]!.ry) - 220)).toBeLessThan(1.5);
    expect(Math.abs(Math.min(e[0]!.rx, e[0]!.ry) - 160)).toBeLessThan(1.5);
  });

  it('depends only on the set: accepting A, B and C, then reverting B, gives A and C', () => {
    let doc = base;
    for (const s of [corner, vertical, radius]) doc = acceptSuggestion(doc, s);
    const reverted = revertSuggestion(doc, vertical.id);
    const direct = acceptSuggestion(acceptSuggestion(base, radius), corner);
    expect(reverted.accepted!.map((a) => a.id)).toEqual([radius.id, corner.id].sort());
    expect(maxDiff(withoutVersion(reverted), withoutVersion(direct))).toBeLessThanOrEqual(1e-9);
    // Reverting them all gives back the fit.
    const none = revertSuggestion(revertSuggestion(reverted, radius.id), corner.id);
    expect(none.accepted).toBeUndefined();
    expect(maxDiff(withoutVersion(none), withoutVersion(base))).toBeLessThanOrEqual(1e-9);
  });

  it('refuses constraints that can’t hold together, saying why', () => {
    const horizontal = suggestion('h', 'Made a line horizontal', { kind: 'direction', angle: 0, pieces: [SLAB_LEFT] });
    expect(() => acceptSuggestion(acceptSuggestion(base, vertical), horizontal)).toThrow(/both of those directions/);
    const both = suggestion('i', 'Made 2 lines parallel', { kind: 'parallel', pieces: [SLAB_LEFT, SLAB_TOP] });
    expect(() => solveShapes(base, [perpendicular, both])).toThrow(/both parallel and at a right angle/);
    const round = suggestion('j', 'Gave a line a radius', { kind: 'radius', pieces: [SLAB_LEFT, DISC_A] });
    expect(() => solveShapes(base, [round])).toThrow(SolveError);
    const lineAndArc = suggestion('k', 'Made a corner a line', { kind: 'line', pieces: [BUMP] });
    expect(() => solveShapes(base, [corner, lineAndArc])).toThrow(/can’t be both an arc and a straight line/);
    const curve = suggestion('l', 'Made a curve vertical', { kind: 'direction', angle: 90, pieces: [HALF_ELLIPSE] });
    expect(() => solveShapes(base, [curve])).toThrow(/drawn as curves/);
    expect(() => acceptSuggestion(acceptSuggestion(base, vertical), vertical)).toThrow(/accepted already/);
    expect(() => revertSuggestion(base, vertical.id)).toThrow(/isn’t accepted/);
    const nowhere = suggestion('m', 'Made a line vertical', { kind: 'direction', angle: 90, pieces: [ref([0, 1], 700, 1000)] });
    expect(() => solveShapes(base, [nowhere])).toThrow(/no edge between/);
  });

  it('refuses a constraint that would make two shapes touch', () => {
    // Two slabs a little off vertical, 2 px apart: making the left one's right side vertical turns it into the right one.
    const left = (x: number, y: number) => x >= 300 && x < 490 + (y - 50) * 0.02 && y >= 50 && y < 1050;
    const right = (x: number, y: number) => x >= 492 + (y - 50) * 0.02 && x < 800 && y >= 50 && y < 1050;
    const doc = fitted(labelMap((x, y) => (left(x, y) ? 1 : right(x, y) ? 2 : 0)));
    const upright = suggestion('n', 'Made a line vertical', { kind: 'direction', angle: 90, pieces: [ref([0, 1], 500, 550)] });
    expect(() => solveShapes(doc, [upright])).toThrow(/shape 1 and shape 2 touch/);
  });

  it('leaves lettering alone', () => {
    const doc = { ...base, regions: [{ id: 'lettering-1', flags: ['lettering'], shapeIds: ['shape-1'], labelIds: [1] }] };
    expect(() => solveShapes(doc, [vertical])).toThrow(/lettering/);
  });

  it('refuses a constraint on a shape beside a letter that would move the letter’s outline', () => {
    // A block and a letter side by side, their bottoms one edge 0.7° off horizontal.
    const bottom = (x: number) => 900 + (x - 200) * Math.tan((0.7 * Math.PI) / 180);
    const layer = labelMap((x, y) => (x >= 200 && x < 500 && y >= 400 && y < bottom(x) ? 1 : x >= 500 && x < 650 && y >= 600 && y < bottom(x) ? 2 : 0));
    const plain = fitted(layer);
    const flat = suggestion('o', 'Made a line horizontal', { kind: 'direction', angle: 0, pieces: [ref([0, 1], 300, bottom(300))] });
    // Unflagged, solving moves the letter's outline with the block's.
    expect(maxDiff(solveShapes(plain, [flat]).shapes[1]!.geometry, plain.shapes[1]!.geometry)).toBeGreaterThan(0.1);
    const lettered = { ...plain, regions: [{ id: 'lettering-1', flags: ['lettering'], shapeIds: ['shape-2'], labelIds: [2] }] };
    expect(() => solveShapes(lettered, [flat])).toThrow(/would change shape 2, and suggestions leave lettering as it is/);
    // So too on the letter as another engine might have fitted it.
    expect(() => solveShapes(fittedElsewhere(lettered), [flat])).toThrow(/would change shape 2, and suggestions leave lettering as it is/);
  });

  it('takes suggestions on a version fitted elsewhere, its outlines apart in their last digits, keeping its lettering exactly as it is (#75)', () => {
    // A letter with a block over its corner, so its stacked outline carries on under the block, and the slab beside them.
    const inLetter = (x: number, y: number) => x >= 150 && x < 450 && y >= 150 && y < 450;
    const inBlock = (x: number, y: number) => x >= 380 && x < 600 && y >= 380 && y < 700;
    const here = fitted(labelMap((x, y) => (inBlock(x, y) ? 2 : inLetter(x, y) ? 1 : inSlab(x - 600, y) ? 3 : 0)));
    const elsewhere = fittedElsewhere({ ...here, regions: [{ id: 'lettering-1', flags: ['lettering'], shapeIds: ['shape-1'], labelIds: [1] }] });
    const letter = (d: LogoDocument) => d.shapes.find((s) => s.labelId === 1)!.geometry;
    const apart = maxDiff(letter(elsewhere), letter(here));
    expect(apart).toBeGreaterThan(0);
    expect(apart).toBeLessThan(2e-11);

    // Accepting a suggestion on the slab: its sides vertical, and the letter exactly as the version has it.
    const upright = suggestion('a-upright', 'Made 2 lines vertical', { kind: 'direction', angle: 90, pieces: [ref([0, 3], 703, 300), ref([0, 3], 999, 300)] });
    const accepted = acceptSuggestion(elsewhere, upright);
    for (const at of [{ x: 703, y: 300 }, { x: 999, y: 300 }]) {
      const { a, b } = lineNear(accepted, 3, at);
      expect(Math.abs(a.x - b.x)).toBeLessThan(1e-9);
    }
    expect(letter(accepted)).toEqual(letter(elsewhere));
    // Reverting it: the other outlines as this engine fits them, and the letter still as the version has it.
    const reverted = revertSuggestion(accepted, upright.id);
    expect(reverted.accepted).toBeUndefined();
    expect(reverted.shapes).toEqual(here.shapes.map((s) => (s.labelId === 1 ? { ...s, geometry: letter(elsewhere) } : s)));
  });

  describe('a letter partly covered by another shape (#80)', () => {
    // A block, a little off vertical on its left, stacked over the letter's whole right side; a slab well away from both.
    const blockLeft = (y: number) => 380 + (y - 100) * 0.02;
    const inLetter = (x: number, y: number) => x >= 150 && x < 450 && y >= 150 && y < 450;
    const map = (blockBottom: (x: number) => number) => labelMap((x, y) => (x >= blockLeft(y) && x < 600 && y >= 100 && y < blockBottom(x) ? 2 : inLetter(x, y) ? 1 : inSlab(x - 600, y) ? 3 : 0));
    const lettered = (d: LogoDocument): LogoDocument => ({ ...d, regions: [{ id: 'lettering-1', flags: ['lettering'], shapeIds: ['shape-1'], labelIds: [1] }] });
    const letter = (d: LogoDocument) => d.shapes.find((s) => s.labelId === 1)!.geometry;
    const upright = suggestion('a-upright', 'Made 2 lines vertical', { kind: 'direction', angle: 90, pieces: [ref([0, 3], 703, 300), ref([0, 3], 999, 300)] });

    it('takes a suggestion on a shape nowhere near it, the letter exactly as the version has it', () => {
      const plain = fitted(map(() => 700));
      // Making the slab's sides vertical moves the logo's right edge, so the solve draws the letter's part under the block again; its visible part stays exactly as it is.
      const unflagged = solveAndStack(plain, [upright]);
      expect(unflagged.cut.shapes.find((s) => s.labelId === 1)!.geometry).toEqual(solveAndStack(plain, []).cut.shapes.find((s) => s.labelId === 1)!.geometry);
      expect(letter(unflagged.stacked)).not.toEqual(letter(plain));

      const accepted = acceptSuggestion(lettered(plain), upright);
      for (const at of [{ x: 703, y: 300 }, { x: 999, y: 300 }]) {
        const { a, b } = lineNear(accepted, 3, at);
        expect(Math.abs(a.x - b.x)).toBeLessThan(1e-9);
      }
      expect(letter(accepted)).toEqual(letter(plain));
      expect(revertSuggestion(accepted, upright.id).shapes).toEqual(plain.shapes);
    });

    it('takes one on a far edge of the shape it carries on under, the letter exactly as the version has it', () => {
      // The block, run on down to the logo's bottom edge, its bottom a little off horizontal: made horizontal, it moves that edge, and the logo is taller than wide.
      const tilted = (x: number) => 1000 + (x - 380) * 0.02;
      const plain = fitted(map(tilted));
      const flat = suggestion('b-flat', 'Made a line horizontal', { kind: 'direction', angle: 0, pieces: [ref([0, 2], 490, tilted(490))] });
      const unflagged = solveAndStack(plain, [flat]);
      expect(unflagged.cut.shapes.find((s) => s.labelId === 1)!.geometry).toEqual(solveAndStack(plain, []).cut.shapes.find((s) => s.labelId === 1)!.geometry);
      expect(letter(unflagged.stacked)).not.toEqual(letter(plain));

      const accepted = acceptSuggestion(lettered(plain), flat);
      const { a, b } = lineNear(accepted, 2, { x: 490, y: tilted(490) });
      expect(Math.abs(a.y - b.y)).toBeLessThan(1e-9);
      expect(letter(accepted)).toEqual(letter(plain));
      expect(revertSuggestion(accepted, flat.id).shapes).toEqual(plain.shapes);
    });

    it('refuses one that opens the shape it carries on under where the letter’s part under it lies', () => {
      // A round hole in the block beside the letter's part under it, and a disc well away; given one radius, the hole grows over that part.
      const holed = labelMap((x, y) => (Math.hypot(x - 850, y - 850) <= 110 ? 4 : x >= blockLeft(y) && x < 600 && y >= 100 && y < 700 ? (Math.hypot(x - 495, y - 300) <= 25 ? 0 : 2) : inLetter(x, y) ? 1 : 0));
      const plain = fitted(holed);
      const [hole, disc] = [ref([0, 2], 520, 300), ref([0, 4], 960, 850)];
      const grown = suggestion('c-radius', 'Gave 2 circles one radius', { kind: 'circle', pieces: [hole] }, { kind: 'circle', pieces: [disc] }, { kind: 'radius', pieces: [hole, disc] });
      const unflagged = solveAndStack(plain, [grown]);
      expect(unflagged.cut.shapes.find((s) => s.labelId === 1)!.geometry).toEqual(solveAndStack(plain, []).cut.shapes.find((s) => s.labelId === 1)!.geometry);
      const reach = localBounds(typedToPath(letter(plain)))!;
      const opened = typedToPath(unflagged.stacked.shapes.find((s) => s.labelId === 2)!.geometry).contours.map((c) => localBounds({ kind: 'path', contours: [c], fillRule: 'nonzero' })!);
      expect(opened.some((box) => box.x > 390 && box.x < reach.x + reach.width)).toBe(true);
      expect(() => solveShapes(lettered(plain), [grown])).toThrow(/would change shape 1, and suggestions leave lettering as it is/);
    });
  });

  it('keeps constraints exact on a box the fit draws as a rectangle', () => {
    // A lone 400 by 600 box turned 0.6°: the fit draws it as a rectangle.
    const turn = (0.6 * Math.PI) / 180;
    const inBox = (x: number, y: number) => {
      const u = (x - 550) * Math.cos(turn) + (y - 550) * Math.sin(turn);
      const v = -(x - 550) * Math.sin(turn) + (y - 550) * Math.cos(turn);
      return Math.abs(u) < 200 && Math.abs(v) < 300;
    };
    const box = fitted(labelMap((x, y) => (inBox(x, y) ? 1 : 0)));
    expect(box.shapes[0]!.geometry.kind).toBe('rect');
    const LEFT = ref([0, 1], 350, 550);
    const RIGHT = ref([0, 1], 750, 550);
    const TOP = ref([0, 1], 550, 250);
    const BOTTOM = ref([0, 1], 550, 850);
    // Its left side alone made vertical: no rectangle draws that and its other sides, so it is a path.
    const left = solveShapes(box, [suggestion('p', 'Made a line vertical', { kind: 'direction', angle: 90, pieces: [LEFT] })]);
    expect(left.shapes[0]!.geometry.kind).toBe('path');
    const l = lineNear(left, 1, LEFT.at);
    expect(Math.abs(l.a.x - l.b.x)).toBeLessThan(1e-9);
    expect(Math.abs(l.a.y - l.b.y)).toBeGreaterThan(500);
    // Every side held upright: it is a rectangle again, unturned.
    const square = solveShapes(box, [
      suggestion('q', 'Made 2 lines vertical', { kind: 'direction', angle: 90, pieces: [LEFT, RIGHT] }),
      suggestion('r', 'Made 2 lines horizontal', { kind: 'direction', angle: 0, pieces: [TOP, BOTTOM] }),
    ]);
    const g = square.shapes[0]!.geometry;
    expect(g.kind).toBe('rect');
    if (g.kind === 'rect') expect(g.rotation).toBe(0);
    for (const r of [LEFT, RIGHT]) {
      const { a, b } = lineNear(square, 1, r.at);
      expect(Math.abs(a.x - b.x)).toBeLessThan(1e-9);
    }
    for (const r of [TOP, BOTTOM]) {
      const { a, b } = lineNear(square, 1, r.at);
      expect(Math.abs(a.y - b.y)).toBeLessThan(1e-9);
    }
  });

  it('draws the curve beyond a line held one width through the line’s moved end without a turn the fit didn’t have (#66)', () => {
    // A band whose straight sides lie 1° off parallel, each running on into a curve that bends more and more as it goes:
    // held one width, each side turns about half a degree and its end moves 2 to 3 px.
    const bend = (u: number) => (u <= 0 ? 0 : (u * u) / 1000 + (u * u * u) / 750_000);
    const top = (x: number) => 520 + (10 * (x - 40)) / 600 - bend(x - 640);
    const bottom = (x: number) => 600 - bend(x - 640);
    const band = fitted(labelMap((x, y) => (x >= 40 && x <= 1060 && y >= top(x) && y <= bottom(x) ? 1 : 0)));
    const width = suggestion('w', 'Gave a band one width', { kind: 'width', pieces: [ref([0, 1], 350, top(350)), ref([0, 1], 350, 600)] });
    const held = solveShapes(band, [width]);
    const before = turnsIntoCurves(band, 1);
    const after = turnsIntoCurves(held, 1);
    expect(before.map((t) => Math.round(t.at.y))).toEqual([531, 600]);
    expect(after).toHaveLength(2);
    after.forEach((t, i) => {
      expect(Math.hypot(t.at.x - before[i]!.at.x, t.at.y - before[i]!.at.y)).toBeGreaterThan(2);
      expect(t.turn).toBeLessThanOrEqual(before[i]!.turn + REFIT_TURN);
    });
  });

  it('moves each shape’s own gradient with its outline’s box, and back', () => {
    const gradient = { kind: 'gradient' as const, gradient: { kind: 'linear' as const, x1: 0, y1: 0, x2: 1, y2: 1, stops: [{ offset: 0, color: { r: 255, g: 0, b: 0 }, opacity: 1 }, { offset: 1, color: { r: 0, g: 0, b: 255 }, opacity: 1 }] } };
    const painted = fitted(scene, (l) => (l === 1 ? gradient : black));
    const doc = acceptSuggestion(painted, vertical);
    const before = painted.shapes[0]!;
    const after = doc.shapes[0]!;
    if (before.paint.kind !== 'gradient' || after.paint.kind !== 'gradient') throw new Error('not a gradient');
    // Where the gradient's ends lie in logo coordinates, as a share of the outline's box: the same before and after.
    const share = (s: Shape, g: typeof gradient.gradient) => {
      const lg = ownGradientToLogoSpace(s.geometry, g);
      const t = lg.transform!;
      const b = localBounds(s.geometry)!;
      const at = (x: number, y: number) => ({ x: (t[0] * x + t[2] * y + t[4] - b.x) / b.width, y: (t[1] * x + t[3] * y + t[5] - b.y) / b.height });
      return [at(lg.kind === 'linear' ? lg.x1 : 0, lg.kind === 'linear' ? lg.y1 : 0), at(lg.kind === 'linear' ? lg.x2 : 0, lg.kind === 'linear' ? lg.y2 : 0)];
    };
    expect(maxDiff(share(after, after.paint.gradient as typeof gradient.gradient), share(before, before.paint.gradient as typeof gradient.gradient))).toBeLessThan(1e-9);
    expect(maxDiff(localBounds(after.geometry), localBounds(before.geometry))).toBeGreaterThan(0.1);
    expect(maxDiff(withoutVersion(revertSuggestion(doc, vertical.id)), withoutVersion(painted))).toBeLessThanOrEqual(1e-9);
    // Shapes no constraint moves keep their paint and outline exactly.
    expect(doc.shapes.slice(1)).toEqual(painted.shapes.slice(1));
  });
});

describe('accepting and reverting as steps', { timeout: 120_000 }, () => {
  const steps = new StepRegistry().register(acceptSuggestionStep).register(revertSuggestionStep).register(fitStep);

  it('labels and replays both steps', () => {
    const accepted = steps.apply('accept-suggestion', { suggestion: vertical }, base, 'v2');
    expect(steps.label(accepted.step.kind, accepted.step.params, accepted.document)).toBe('Made 2 lines vertical');
    expect(steps.replay(accepted.step, base)).toEqual(accepted.document);
    const reverted = steps.apply('revert-suggestion', { id: vertical.id, label: vertical.label }, accepted.document, 'v3');
    expect(steps.label(reverted.step.kind, reverted.step.params, reverted.document)).toBe('Reverted “Made 2 lines vertical”');
    expect(steps.replay(reverted.step, accepted.document)).toEqual(reverted.document);
    expect(maxDiff(withoutVersion(reverted.document), withoutVersion(base))).toBeLessThanOrEqual(1e-9);
  });

  it('drops the accepted set when fitting again', () => {
    const doc = solveShapes(base, [vertical]);
    expect(doc.accepted).toHaveLength(1);
    expect(steps.apply('fit', {}, doc, 'refit').document.accepted).toBeUndefined();
  });
});

describe('the accepted set in the document', { timeout: 120_000 }, () => {
  it('writes it as SVG and reads it back exactly', () => {
    const doc = solveShapes(base, [vertical, radius, corner, ellipse]);
    const back = svgToDocument(documentToSvg(doc));
    expect(back.warnings).toEqual([]);
    expect(back.document.accepted).toEqual(doc.accepted);
    expect(maxDiff(back.document, doc)).toBe(0);
  });

  it('validates it', () => {
    const doc = solveShapes(base, [vertical]);
    expect(validateDocument(doc)).toEqual([]);
    const bad = (accepted: unknown) => validateDocument({ ...doc, accepted: accepted as AcceptedSuggestion[] });
    expect(bad([radius, vertical]).join()).toMatch(/id order/);
    expect(bad([{ ...vertical, label: '' }]).join()).toMatch(/label/);
    expect(bad([{ ...vertical, constraints: [] }]).join()).toMatch(/at least one constraint/);
    expect(bad([{ ...vertical, constraints: [{ kind: 'direction', angle: 30, pieces: [SLAB_LEFT] }] }]).join()).toMatch(/angle/);
    expect(bad([{ ...vertical, constraints: [{ kind: 'twist', pieces: [SLAB_LEFT] }] }]).join()).toMatch(/unknown kind/);
    expect(bad([{ ...vertical, constraints: [{ kind: 'line', pieces: [ref([1, 0], 1, 1)] }] }]).join()).toMatch(/lower first/);
    expect(bad([{ ...vertical, constraints: [{ kind: 'perpendicular', pieces: [SLAB_LEFT] }] }]).join()).toMatch(/two pieces/);
  });
});
