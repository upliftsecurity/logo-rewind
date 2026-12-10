// Fitting (#6) on hand-made label maps: typed shapes, boundaries shared
// exactly, straight edges past junctions, holes, specks, fades, and the step.
import { describe, expect, it } from 'vitest';
import {
  FitError,
  StepRegistry,
  arcToCenter,
  checkFeatures,
  checkRealGeometry,
  countPoints,
  documentToSvg,
  fitAndStack,
  fitShapes,
  fitStep,
  frameFromLabels,
  logoToFrame,
  ownGradientFromLogoSpace,
  ownGradientToLogoSpace,
  pointOnCenterArc,
  shapeBounds,
  svgToDocument,
  typedToPath,
  validateDocument,
  type Contour,
  type EdgesLayer,
  type Geometry,
  type Gradient,
  type LabelLayer,
  type LogoDocument,
  type Point,
  type Segment,
  type Shape,
} from '../src/index.ts';
import { cubicAt, fitLine, lineOffset, type Line } from '../src/fit/curves.ts';
import { fitOutlines } from '../src/fit/fit.ts';
import type { BoundaryGraph } from '../src/fit/graph.ts';
import { meetingPoints, positionKnots } from '../src/fit/knots.ts';
import { FIT } from '../src/fit/params.ts';
import { between, type ChainWork, type Feature } from '../src/fit/work.ts';
import { rasterizer } from './measure-helpers.ts';

/** Label maps 1100 px square: the label contract wants at least 1000 px across the logo. */
const SIZE = 1100;

/** A label map from a function of each pixel's centre. */
function labelMap(at: (x: number, y: number) => number, size = SIZE): LabelLayer {
  const data = new Uint16Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) data[y * size + x] = at(x + 0.5, y + 0.5);
  return { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: size, height: size }, width: size, height: size, data };
}

/** Each pixel's label from polygons, each given as [x, y] corners: the last one holding the pixel's centre, numbered from 1, or 0 for none. */
const polygons =
  (...polys: [number, number][][]) =>
  (x: number, y: number): number => {
    for (let i = polys.length - 1; i >= 0; i--) {
      const poly = polys[i]!;
      let inside = false;
      poly.forEach(([px, py], j) => {
        const [qx, qy] = poly[(j + 1) % poly.length]!;
        if (py > y !== qy > y && x < px + ((y - py) * (qx - px)) / (qy - py)) inside = !inside;
      });
      if (inside) return i + 1;
    }
    return 0;
  };

const black = { kind: 'solid' as const, color: { r: 0, g: 0, b: 0 }, opacity: 1 };

/** A traced document over the map: one shape per label, each a placeholder square the fit replaces. */
function traced(layer: LabelLayer, extra: Partial<LogoDocument> = {}): LogoDocument {
  const labels = [...new Set(layer.data)].filter((l) => l !== 0).sort((a, b) => a - b);
  const shapes: Shape[] = labels.map((l) => ({
    id: `shape-${l}`,
    order: l,
    geometry: { kind: 'rect', x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    paint: black,
    flat: black,
    labelId: l,
  }));
  return { version: 'traced', width: layer.width, height: layer.height, background: { r: 255, g: 255, b: 255 }, layers: [layer], gradients: [], shapes, regions: [], ...extra };
}

const shapeOf = (doc: LogoDocument, label: number) => doc.shapes.find((s) => s.labelId === label)!;

/** A gradient's transform as expected: to 9 decimal places, as its last bits differ between x64 and ARM64 (#168). */
const near = (t: readonly number[]) => t.map((v) => expect.closeTo(v, 9));

/** Every anchor point of a geometry's contours. */
function anchors(g: Geometry): Point[] {
  if (g.kind !== 'path') return [];
  return g.contours.flatMap((c) => [c.start, ...c.segments.map((s) => s.to)]);
}

/** The direction a segment leaves its start and arrives at its end. */
function ends(from: Point, s: Segment): { out: Point; into: Point } {
  const unit = (v: Point) => {
    const l = Math.hypot(v.x, v.y);
    return { x: v.x / l, y: v.y / l };
  };
  if (s.kind === 'line') {
    const d = unit({ x: s.to.x - from.x, y: s.to.y - from.y });
    return { out: d, into: d };
  }
  if (s.kind === 'cubic') {
    const a = Math.hypot(s.c1.x - from.x, s.c1.y - from.y) > 1e-9 ? s.c1 : s.c2;
    const b = Math.hypot(s.to.x - s.c2.x, s.to.y - s.c2.y) > 1e-9 ? s.c2 : s.c1;
    return { out: unit({ x: a.x - from.x, y: a.y - from.y }), into: unit({ x: s.to.x - b.x, y: s.to.y - b.y }) };
  }
  const c = arcToCenter(from, s)!;
  const tangent = (angle: number) => {
    const sign = Math.sign(c.sweepAngle);
    return { x: -Math.sin(angle) * sign, y: Math.cos(angle) * sign };
  };
  return { out: tangent(c.startAngle), into: tangent(c.startAngle + c.sweepAngle) };
}

/** The largest turn (degrees) at any anchor of a closed contour. */
function sharpestTurn(c: Contour): number {
  let at = c.start;
  const dirs = c.segments.map((s) => {
    const e = ends(at, s);
    at = s.to;
    return e;
  });
  let worst = 0;
  dirs.forEach((d, i) => {
    const next = dirs[(i + 1) % dirs.length]!;
    worst = Math.max(worst, (Math.acos(Math.max(-1, Math.min(1, d.into.x * next.out.x + d.into.y * next.out.y))) * 180) / Math.PI);
  });
  return worst;
}

/** The share of a shape's label pixels it covers, and of its drawing its label covers (IoU), drawn at the map's size. */
async function iou(doc: LogoDocument, label: number): Promise<number> {
  const layer = doc.layers[0] as LabelLayer;
  const one: LogoDocument = { ...doc, layers: [], regions: [], shapes: [{ ...shapeOf(doc, label), paint: black }] };
  const img = await rasterizer.rasterize(documentToSvg(one), layer.width, layer.height);
  let both = 0;
  let either = 0;
  for (let i = 0; i < layer.data.length; i++) {
    const a = img.data[i * 4 + 3]! >= 128;
    const b = layer.data[i] === label;
    if (a && b) both++;
    if (a || b) either++;
  }
  return both / either;
}

describe('fitting whole shapes', { timeout: 60_000 }, () => {
  it('fits a disc as a circle', () => {
    const doc = fitShapes(traced(labelMap((x, y) => (Math.hypot(x - 550, y - 550) <= 500 ? 1 : 0))));
    const g = shapeOf(doc, 1).geometry;
    expect(g.kind).toBe('circle');
    if (g.kind !== 'circle') return;
    expect(Math.hypot(g.cx - 550, g.cy - 550)).toBeLessThan(0.5);
    expect(Math.abs(g.r - 500)).toBeLessThan(0.5);
  });

  it('fits a disc as a circle where its map lies off one by #1’s 2 px and the map’s half-pixel step', () => {
    // A seven-lobed wobble of 1.5 px: on the measuring frame its map lies 2.25 px off its circle, and as far off its ellipse.
    const doc = fitShapes(traced(labelMap((x, y) => (Math.hypot(x - 550.3, y - 549.6) < 505 + 1.5 * Math.sin(7 * Math.atan2(y - 549.6, x - 550.3) + 0.3) ? 1 : 0))));
    const g = shapeOf(doc, 1).geometry;
    expect(g.kind).toBe('circle');
    if (g.kind !== 'circle') return;
    expect(Math.hypot(g.cx - 550.3, g.cy - 549.6)).toBeLessThan(0.5);
    expect(Math.abs(g.r - 505)).toBeLessThan(0.5);
  });

  // A keyhole: a round head whose map lies 2.25 px off its circle, as the disc's above does, running on into a slot below.
  const head = (a: number) => 420 + 1.5 * Math.sin(7 * a + 0.3);
  const keyhole = labelMap((x, y) => {
    if (y >= 760 && y <= 1060 && Math.abs(x - 550) <= 90 + (y - 760) * 0.2) return 1;
    return Math.hypot(x - 550, y - 470) < head(Math.atan2(y - 470, x - 550)) ? 1 : 0;
  });
  it.each([
    { name: 'as an arc where the original’s own edges along it lie within 2 px of its circle', off: 1.5, arc: true },
    { name: 'in curves where they lie further off', off: 2.6, arc: false },
    { name: 'in curves where there is no original to read', off: null, arc: false },
  ])('draws a round part the map’s pixel steps take just past 2 px of its circle $name', ({ off, arc }) => {
    const f = frameFromLabels(keyhole);
    // The original's edges along the head but where the slot joins it, on the measuring frame: a lobed wobble of `off` px.
    const inSlot = (p: Point) => p.y >= 760 && Math.abs(p.x - 550) <= 90 + (p.y - 760) * 0.2;
    const edges = (fr: typeof f) =>
      Array.from({ length: 3000 }, (_, k) => {
        const a = (2 * Math.PI * k) / 3000;
        const r = 420 + off! * Math.sin(7 * a + 0.3);
        return { x: 550 + r * Math.cos(a), y: 470 + r * Math.sin(a) };
      })
        .filter((p) => !inSlot(p))
        .map((p) => ({ x: (p.x - fr.originX) * fr.scale, y: (p.y - fr.originY) * fr.scale }));
    const { cut } = fitOutlines(keyhole, undefined, undefined, undefined, off === null ? {} : { original: edges });
    const g = cut.get(1)!;
    if (g.kind !== 'path') throw new Error('The keyhole is a path');
    const arcs = g.contours[0]!.segments.filter((s) => s.kind === 'arc' && Math.abs(s.rx - 420) < 3);
    expect(arcs.length > 0).toBe(arc);
  });

  it('fits a turned ellipse as an ellipse', () => {
    const t = (30 * Math.PI) / 180;
    const inside = (x: number, y: number) => {
      const u = (x - 550) * Math.cos(t) + (y - 550) * Math.sin(t);
      const v = -(x - 550) * Math.sin(t) + (y - 550) * Math.cos(t);
      return (u / 520) ** 2 + (v / 260) ** 2 <= 1;
    };
    const doc = fitShapes(traced(labelMap((x, y) => (inside(x, y) ? 1 : 0))));
    const g = shapeOf(doc, 1).geometry;
    expect(g.kind).toBe('ellipse');
    if (g.kind !== 'ellipse') return;
    expect(Math.hypot(g.cx - 550, g.cy - 550)).toBeLessThan(0.5);
    expect(Math.abs(g.rx - 520)).toBeLessThan(0.5);
    expect(Math.abs(g.ry - 260)).toBeLessThan(0.5);
    expect(Math.abs(g.rotation - 30)).toBeLessThan(0.2);
  });

  it('fits a rectangle, square or turned, as a rectangle', () => {
    const square = fitShapes(traced(labelMap((x, y) => (x >= 40 && x <= 1060 && y >= 250 && y <= 850 ? 1 : 0))));
    expect(shapeOf(square, 1).geometry).toEqual({ kind: 'rect', x: expect.closeTo(40, 0), y: expect.closeTo(250, 0), width: expect.closeTo(1020, 0), height: expect.closeTo(600, 0), rotation: 0 });
    const t = (15 * Math.PI) / 180;
    const turned = fitShapes(
      traced(
        labelMap((x, y) => {
          const u = (x - 550) * Math.cos(t) + (y - 550) * Math.sin(t);
          const v = -(x - 550) * Math.sin(t) + (y - 550) * Math.cos(t);
          return Math.abs(u) <= 480 && Math.abs(v) <= 250 ? 1 : 0;
        }),
      ),
    );
    const g = shapeOf(turned, 1).geometry;
    expect(g.kind).toBe('rect');
    if (g.kind !== 'rect') return;
    expect(Math.abs(g.rotation - 15)).toBeLessThan(0.1);
    expect(Math.abs(g.width - 960)).toBeLessThan(1);
    expect(Math.abs(g.height - 500)).toBeLessThan(1);
    expect(Math.hypot(g.x + g.width / 2 - 550, g.y + g.height / 2 - 550)).toBeLessThan(0.5);
  });

  it('fits a rounded rectangle as one', () => {
    const r = 90;
    const doc = fitShapes(
      traced(
        labelMap((x, y) => {
          const qx = Math.abs(x - 550) - (510 - r);
          const qy = Math.abs(y - 550) - (300 - r);
          return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) <= r ? 1 : 0;
        }),
      ),
    );
    const g = shapeOf(doc, 1).geometry;
    expect(g.kind).toBe('roundedRect');
    if (g.kind !== 'roundedRect') return;
    expect(Math.abs(g.width - 1020)).toBeLessThan(1);
    expect(Math.abs(g.height - 600)).toBeLessThan(1);
    expect(Math.abs(g.rx - r)).toBeLessThan(2);
    expect(g.rx).toBe(g.ry);
  });

  it('fits a polygon with one point per corner, each side one line', () => {
    // A triangle, base 1000 px.
    const inside = (x: number, y: number) => y <= 1000 && y >= 1000 - (1000 - Math.abs(x - 550) * 2) * 0.8;
    const doc = fitShapes(traced(labelMap((x, y) => (inside(x, y) ? 1 : 0))));
    const g = shapeOf(doc, 1).geometry;
    expect(g.kind).toBe('path');
    if (g.kind !== 'path') return;
    expect(g.contours).toHaveLength(1);
    expect(g.contours[0]!.segments.every((s) => s.kind === 'line')).toBe(true);
    expect(countPoints(doc).total).toBe(3);
  });
});

describe('fitting boundaries', { timeout: 60_000 }, () => {
  it('gives two shapes that touch one boundary, drawn the same in both, cut at it', () => {
    // A wavy boundary between two shapes; stacked, the lower one carries on under the other (stack.test.ts).
    const wave = (y: number) => 550 + 60 * Math.sin(y / 90);
    const doc = fitAndStack(traced(labelMap((x, y) => (y < 50 || y > 1050 || x < 50 || x > 1050 ? 0 : x < wave(y) ? 1 : 2)))).cut;
    const near = (p: Point) => p.y > 60 && p.y < 1040 && Math.abs(p.x - wave(p.y)) < 3;
    const key = (p: Point) => `${p.x},${p.y}`;
    const a = anchors(shapeOf(doc, 1).geometry).filter(near).map(key).sort();
    const b = anchors(shapeOf(doc, 2).geometry).filter(near).map(key).sort();
    expect(a.length).toBeGreaterThan(0);
    expect(a).toEqual(b);
  });

  it("draws a straight edge as one line past where another shape's corner meets it", () => {
    // A wide bar with a block standing on its top edge.
    const layer = labelMap((x, y) => (x >= 50 && x <= 1050 && y >= 400 && y <= 800 ? 1 : x >= 400 && x <= 650 && y >= 200 && y < 400 ? 2 : 0));
    const doc = fitShapes(traced(layer));
    const bar = shapeOf(doc, 1).geometry;
    expect(bar.kind).toBe('path');
    // The bar's top edge has no anchor where the block stands on it.
    const onTop = anchors(bar).filter((p) => Math.abs(p.y - 400) < 2 && p.x > 60 && p.x < 1040);
    expect(onTop).toEqual([]);
    const report = checkRealGeometry(doc, layer);
    expect(report.pass).toBe(true);
    const top = report.straightRuns.find((r) => Math.abs(r.from.y - r.to.y) < 2 && r.length > 900 && r.from.y < 460)!;
    expect(top.anchorsInside).toBe(0);
    expect(top.cornersTouching).toBe(2);
  });

  it("draws a straight edge as one line past where another shape's corner meets it, though it ends where two other straight edges cross a fraction of a pixel off its line", () => {
    // A slanted edge with two triangles standing on parts of it, ending at a corner where a triangle above meets it with two straight
    // edges, which cross 0.36 px off its line: drawn on several boundaries, its line keeps each junction on it, or its last piece
    // would tilt off the rest.
    const layer = labelMap(polygons([[120, 1000], [980, 260], [1150, 420], [1120, 1000]], [[330, 819], [520, 655], [360, 560]], [[640, 552], [820, 397], [700, 330]], [[980, 260], [1060, 180], [1150, 420]]), 1254);
    expect(checkRealGeometry(fitShapes(traced(layer)), layer).straightRuns.filter((r) => !r.pass)).toEqual([]);
  });

  it('draws an edge two shapes share as one line where the run search finds it longer from one of them', () => {
    // A shape inside another, their shared top edge straight from its left corner and then bending
    // gently away: searched round each shape's outline, the run along it ends in a different place.
    const edge = (x: number) => 400 + 0.6 * (x - 300) + (x > 420 ? (x - 420) ** 2 / 1600 : 0);
    const layer = labelMap((x, y) => (x >= 300 && x <= 800 && y >= edge(x) && y <= 950 ? 2 : x >= 50 && x <= 1050 && y >= 50 && y <= 1000 ? 1 : 0));
    const report = checkRealGeometry(fitShapes(traced(layer)), layer);
    expect(report.straightRuns.filter((r) => !r.pass)).toEqual([]);
  });

  it('draws a straight stretch from a corner as one line where the run search runs on past it into a bend, and a wave in curves along a slope it finds no run on', () => {
    // A shape whose top edge runs straight from its upper right corner to x = 920, then bends gently down and away along a circle of
    // radius 400 px: the run search's try from the corner runs on into the bend, and is then too bowed to be a run.
    const bend = (d: number) => (d <= 0 ? 0 : d <= 200 ? 400 - Math.sqrt(400 * 400 - d * d) : 400 * (1 - Math.cos(Math.PI / 6)) + (d - 200) * Math.tan(Math.PI / 6));
    const edge = (x: number) => 300 + 0.2 * (1050 - x) + bend(920 - x);
    const g = shapeOf(fitShapes(traced(labelMap((x, y) => (x >= 50 && x <= 1050 && y >= edge(x) && y <= 1050 ? 1 : 0)))), 1).geometry;
    if (g.kind !== 'path') throw new Error('The shape is a path');
    const segments = g.contours.flatMap((c) => c.segments.map((s, i) => ({ from: i ? c.segments[i - 1]!.to : c.start, s })));
    // One line from the corner along the edge to where it bends, or a little past.
    const fromCorner = segments.filter(({ from, s }) => s.kind === 'line' && [from, s.to].some((p) => Math.hypot(p.x - 1050, p.y - 300) < 1.5));
    expect(fromCorner).toHaveLength(2);
    const top = fromCorner.find(({ from, s }) => Math.min(from.x, s.to.x) < 1049)!;
    const [a, b] = [top.from, top.s.to].sort((p, q) => p.x - q.x);
    expect(a!.x).toBeLessThanOrEqual(920);
    expect(Math.abs(a!.y + ((b!.y - a!.y) * (920 - a!.x)) / (b!.x - a!.x) - edge(920))).toBeLessThan(1);
    // A wave: #1's rule finds it straight for over 160 px along the middle of each slope between a crest and a trough, where it changes
    // from bending one way to the other, but with no corner at either end, that stretch is part of the curve. The run search finds runs
    // along the first two slopes' middles (y 283 and 565), which are drawn as lines; along the third (y 848) it finds none, and the
    // wave is drawn in curves there. (The upper shape's outline is the wave; the lower one carries on under it.)
    const wave = (y: number) => 550 + 60 * Math.sin(y / 90);
    const waves = shapeOf(fitShapes(traced(labelMap((x, y) => (y < 50 || y > 1050 || x < 50 || x > 1050 ? 0 : x < wave(y) ? 1 : 2)))), 2).geometry;
    if (waves.kind !== 'path') throw new Error('The shape is a path');
    const along = waves.contours.flatMap((c) => c.segments.map((s, i) => ({ from: i ? c.segments[i - 1]!.to : c.start, s }))).filter(({ from, s }) => [from, s.to].every((p) => p.y > 60 && p.y < 1040 && Math.abs(p.x - wave(p.y)) < 3));
    const lines = along.filter(({ s }) => s.kind === 'line').map(({ from, s }) => [from.y, s.to.y].sort((a, b) => a - b));
    expect(lines.map(([a, b]) => [283, 565].some((y) => a! < y && b! > y))).toEqual([true, true]);
  });

  it("keeps a shape's hole, filled the right way round", async () => {
    const layer = labelMap((x, y) => {
      const d = Math.hypot(x - 550, y - 550);
      return d <= 500 && d > 250 ? 1 : 0;
    });
    const doc = fitShapes(traced(layer));
    const g = shapeOf(doc, 1).geometry;
    expect(g.kind).toBe('path');
    if (g.kind !== 'path') return;
    expect(g.contours).toHaveLength(2);
    expect(g.contours.every((c) => c.segments.every((s) => s.kind === 'arc'))).toBe(true);
    expect(await iou(doc, 1)).toBeGreaterThan(0.995);
  });

  // Shapes whose circle of radius 260 at (550, 300) runs on into another part, the map 1040 px tall.
  const R = 260;
  const box = (x: number, y: number, cx: number, cy: number, hw: number, hh: number) => {
    const qx = Math.abs(x - cx) - hw;
    const qy = Math.abs(y - cy) - hh;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
  };
  const blend = (a: number, b: number, k: number) => {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - (h * h * k) / 4;
  };
  const round = (x: number, y: number) => Math.hypot(x - 550, y - 300) - R;
  const slot = (half: number) => (x: number, y: number) => y > 300 && y < 300 + 3 * R && Math.abs(x - 550) < half;
  const slotBox = (x: number, y: number) => box(x, y, 550, 300 + 1.5 * R, 0.4 * R, 1.5 * R);
  it.each([
    { name: 'a keyhole, sharp where its slot joins', inside: (x: number, y: number) => round(x, y) < 0 || slot(0.4 * R)(x, y) },
    { name: 'a keyhole with a slot almost as wide as its circle, which joins it at a slight turn', inside: (x: number, y: number) => round(x, y) < 0 || slot(0.85 * R)(x, y) },
    { name: 'a keyhole with rounded joins', inside: (x: number, y: number) => blend(round(x, y), slotBox(x, y), 0.3 * R) < 0 },
    { name: 'a keyhole with one join rounded', inside: (x: number, y: number) => (x > 550 ? blend(round(x, y), slotBox(x, y), 0.3 * R) : Math.min(round(x, y), slotBox(x, y))) < 0 },
    { name: 'a keyhole-shaped hole in a block', inside: (x: number, y: number) => x > 150 && x < 950 && y > 20 && y < 1090 && !(blend(round(x, y), slotBox(x, y), 0.3 * R) < 0) },
    { name: 'a lollipop', inside: (x: number, y: number) => round(x, y) < 0 || slot(20)(x, y) },
    {
      // Its circle of radius 300 at (550, 330); its sides meet at 50 degrees.
      name: 'a map pin, its sides tangent to the circle',
      inside: (x: number, y: number) => {
        const half = (25 * Math.PI) / 180;
        const [px, py] = [x - 550, y - 330];
        return Math.hypot(px, py) < 300 || (py >= 300 * Math.sin(half) && py <= 300 / Math.sin(half) && Math.abs(px) < (300 / Math.sin(half) - py) * Math.tan(half));
      },
    },
  ])("draws the round part of $name as one arc of one circle, and the shape's runs as lines", ({ inside }) => {
    const layer = labelMap((x, y) => (inside(x, y) ? 1 : 0));
    const doc = fitShapes(traced(layer));
    const report = checkRealGeometry(doc, layer);
    const parts = report.circles.filter((c) => c.sweep < 360);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ drawnBy: ['path/arc'], arcsPerShape: 1, pass: true });
    expect(report.straightRuns.filter((r) => !r.pass)).toEqual([]);
  });

  it('leaves out specks: a pinhole in a shape and a crumb beside it', () => {
    const layer = labelMap((x, y) => {
      if (x >= 600 && x < 603 && y >= 600 && y < 602) return 0;
      if (x >= 20 && x < 22 && y >= 20 && y < 22) return 1;
      return x >= 50 && x <= 1050 && y >= 300 && y <= 800 ? 1 : 0;
    });
    const doc = fitShapes(traced(layer));
    expect(shapeOf(doc, 1).geometry.kind).toBe('rect');
  });

  it('fits a fading outline smoothly, with no corners', () => {
    // A small square, its sides too short to be straight runs, beside a disc that makes the logo 1020 px wide.
    const square = (x: number, y: number) => x >= 30 && x <= 90 && y >= 520 && y <= 580;
    const layer = labelMap((x, y) => (square(x, y) ? 1 : Math.hypot(x - 650, y - 550) <= 400 ? 2 : 0));
    const outline = new Uint8Array(SIZE * SIZE);
    for (let y = 1; y < SIZE - 1; y++) {
      for (let x = 1; x < SIZE - 1; x++) {
        const i = y * SIZE + x;
        if (layer.data[i] !== 1) continue;
        if (layer.data[i - 1] !== 1 || layer.data[i + 1] !== 1 || layer.data[i - SIZE] !== 1 || layer.data[i + SIZE] !== 1) outline[i] = 2;
      }
    }
    const edges: EdgesLayer = { kind: 'edges', id: 'outlines', bounds: layer.bounds, width: SIZE, height: SIZE, data: outline };
    expect(shapeOf(fitShapes(traced(layer)), 1).geometry.kind).toBe('rect');
    const fading = shapeOf(fitShapes(traced(layer, { layers: [layer, edges] })), 1).geometry;
    expect(fading.kind).toBe('path');
    if (fading.kind !== 'path') return;
    expect(sharpestTurn(fading.contours[0]!)).toBeLessThan(1);
  });
});

/** The anchor of a geometry nearest a point, and how far it lies. */
function nearestAnchor(g: Geometry, p: Point): { at: Point; d: number } {
  return anchors(g).reduce((best, a) => (Math.hypot(a.x - p.x, a.y - p.y) < best.d ? { at: a, d: Math.hypot(a.x - p.x, a.y - p.y) } : best), { at: p, d: Infinity });
}

// Separation drops a point's end wherever it is thinner than its hard edges'
// band, a few pixels: these maps lose what is thinner than LOST px.
const LOST = 6;

describe('sharp points', { timeout: 60_000 }, () => {
  // A narrow wedge pointing up, 8 degrees across, its tip at (550, 100).
  const half = (4 * Math.PI) / 180;
  const wedge = (x: number, y: number) => y >= 100 && y <= 1000 && Math.abs(x - 550) <= (y - 100) * Math.tan(half);
  const kept = (x: number, y: number) => wedge(x, y) && 2 * (y - 100) * Math.tan(half) >= LOST;

  it.each([
    ['on the background', false],
    ['lying wholly on another shape below it', true],
  ])("reaches as far as the original's point where the map cuts it short, %s, in 3 lines", (_where, onShape) => {
    // The wedge is shape 2; the shape below it, a square, shape 1.
    const layer = labelMap((x, y) => (kept(x, y) ? 2 : onShape && x >= 60 && x <= 1040 && y >= 60 && y <= 1040 ? 1 : 0));
    // The map stops about 40 px short.
    expect([...Array(60).keys()].some((d) => layer.data[(100 + d) * SIZE + 550] === 2 && d < 40)).toBe(false);
    const g = shapeOf(fitShapes(traced(layer)), 2).geometry;
    expect(nearestAnchor(g, { x: 550, y: 100 }).d).toBeLessThan(2);
    expect(g.kind).toBe('path');
    if (g.kind !== 'path') return;
    expect(g.contours).toHaveLength(1);
    expect(g.contours[0]!.segments.map((s) => s.kind)).toEqual(['line', 'line', 'line']);
  });

  it("draws both straight sides running to a point the map cuts short as one line each, from the original's point", () => {
    // A kite pointing up, 25 degrees across its tip at T, whose long sides run 92 px to corners turning 22 degrees, too little for the
    // fit to call them corners. The map loses the tip where it is narrower than LOST px, and its pixels round each side off where it
    // starts there, so each side is found from the tip's corner only when read from past them, and both from the one corner. A bar
    // across the bottom makes the logo 1000 px wide, as the label contract asks. The original's edges, as the evaluation finds them,
    // run from T.
    const T = { x: 550, y: 200 };
    const sides = [{ x: 530, y: 290 }, { x: 570, y: 290 }];
    const kite = polygons([[T.x, T.y], [570, 290], [550, 410], [530, 290]]);
    const layer = labelMap((x, y) => (kite(x, y) && (y >= 290 || (2 * (y - T.y) * 20) / 90 >= LOST) ? 1 : x >= 50 && x <= 1050 && y >= 1000 && y <= 1050 ? 2 : 0));
    const doc = fitShapes(traced(layer));
    const f = frameFromLabels(layer);
    for (const side of sides) {
      const [a, b] = [T, side].map((p) => logoToFrame(f, p)) as [Point, Point];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const [dx, dy] = [(b.x - a.x) / length, (b.y - a.y) / length];
      const run = { line: { cx: a.x, cy: a.y, dx, dy, nx: -dy, ny: dx }, t0: 0, t1: length, bow: 0, curve: [a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b] as const };
      expect(checkFeatures(doc, layer, { runs: [run], circles: [] }).straightRuns[0], `the side to (${side.x}, ${side.y})`).toMatchObject({ pass: true });
    }
  });

  it("reaches the end of an opening's point too: a narrow notch in a shape, its end filled in on the map", () => {
    // A square with a wedge-shaped notch cut down from its top edge to (550, 700).
    const notch = (x: number, y: number) => y >= 100 && y <= 700 && Math.abs(x - 550) <= (700 - y) * Math.tan(half);
    const lostEnd = (x: number, y: number) => notch(x, y) && 2 * (700 - y) * Math.tan(half) < LOST;
    const layer = labelMap((x, y) => (x >= 100 && x <= 1000 && y >= 100 && y <= 1000 && (!notch(x, y) || lostEnd(x, y)) ? 1 : 0));
    const g = shapeOf(fitShapes(traced(layer)), 1).geometry;
    expect(nearestAnchor(g, { x: 550, y: 700 }).d).toBeLessThan(2);
  });

  it("reaches as far where a shape's point runs up into the shape above it, which carries on over it with no gap", async () => {
    // Shape 2 above shape 1: a square with the notch cut up from its bottom
    // edge to (550, 300), where shape 1 below shows through; the map gives
    // the notch's narrow end to shape 2.
    const notch = (x: number, y: number) => y >= 300 && y <= 1000 && Math.abs(x - 550) <= (y - 300) * Math.tan(half);
    const lostEnd = (x: number, y: number) => notch(x, y) && 2 * (y - 300) * Math.tan(half) < LOST;
    const layer = labelMap((x, y) => {
      if (x < 40 || x > 1060 || y < 40 || y > 1060) return 0;
      return x >= 100 && x <= 1000 && y >= 100 && y < 1000 && (!notch(x, y) || lostEnd(x, y)) ? 2 : 1;
    });
    const doc = fitShapes(traced(layer));
    expect(nearestAnchor(shapeOf(doc, 2).geometry, { x: 550, y: 300 }).d).toBeLessThan(2);
    // Drawn red below and blue above, no white shows at the notch's end.
    const coloured: LogoDocument = {
      ...doc,
      layers: [],
      regions: [],
      shapes: doc.shapes.map((s) => ({ ...s, paint: { kind: 'solid' as const, color: s.labelId === 1 ? { r: 255, g: 0, b: 0 } : { r: 0, g: 0, b: 255 }, opacity: 1 } })),
    };
    const img = await rasterizer.rasterize(documentToSvg(coloured), SIZE, SIZE);
    let whitest = 0;
    for (let y = 290; y <= 340; y++) for (let x = 540; x <= 560; x++) whitest = Math.max(whitest, img.data[(y * SIZE + x) * 4 + 1]!);
    expect(whitest).toBeLessThan(40);
  });

  // Ends wide enough that the map keeps them, each pointing up: in the map, and the original's end.
  const tan15 = Math.tan((15 * Math.PI) / 180);
  const taper = (x: number, y: number) => y <= 1000 && Math.abs(x - 550) <= (y - 100) * tan15;
  const roundCy = 100 + 5 / Math.sin((15 * Math.PI) / 180);
  it.each([
    ['a bar ending in a half circle 16 px across', (x: number, y: number) => Math.abs(x - 550) <= 8 && y <= 1000 && (y >= 108 || Math.hypot(x - 550, y - 108) <= 8), 100],
    ['a 30-degree taper ending in a half circle 10 px across', (x: number, y: number) => (taper(x, y) && y >= roundCy) || Math.hypot(x - 550, y - roundCy) <= 5, roundCy - 5],
    ['a 30-degree taper cut off square 9 px across', (x: number, y: number) => taper(x, y) && y >= 100 + 4.5 / tan15, 100 + 4.5 / tan15],
  ])('keeps an end the map keeps where the map ends it: %s', (_end, inShape, endY) => {
    const g = shapeOf(fitShapes(traced(labelMap((x, y) => (inShape(x, y) ? 1 : 0)))), 1).geometry;
    expect(Math.abs(shapeBounds(g)!.y - endY)).toBeLessThan(2);
  });

  it('keeps a sharp corner between curved sides where the map places it: the upper corners of a nose drawn in three curves', () => {
    // A nose: three curved sides meeting at three corners, each about 133 degrees.
    const P = (x: number, y: number): Point => ({ x: (x - 627) * 1.22 + 550, y: (y - 880) * 1.22 + 550 });
    const cubic = (p0: Point, p1: Point, p2: Point, p3: Point) =>
      Array.from({ length: 200 }, (_, i) => {
        const t = (i + 1) / 200;
        const u = 1 - t;
        return { x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x, y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y };
      });
    const [c0, c1, c2] = [P(580, 860), P(674, 860), P(627, 915)];
    const poly = [c0, ...cubic(c0, P(600, 850), P(654, 850), c1), ...cubic(c1, P(680, 880), P(650, 905), c2), ...cubic(c2, P(604, 905), P(574, 880), c0)];
    const inside = (x: number, y: number) => {
      let w = false;
      if (x < 470 || x > 630 || y < 500 || y > 600) return w;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const p = poly[i]!;
        const q = poly[j]!;
        if (p.y > y !== q.y > y && x < p.x + ((y - p.y) * (q.x - p.x)) / (q.y - p.y)) w = !w;
      }
      return w;
    };
    const g = shapeOf(fitShapes(traced(labelMap((x, y) => (inside(x, y) ? 1 : 0)))), 1).geometry;
    expect(nearestAnchor(g, c0).d).toBeLessThan(2);
    expect(nearestAnchor(g, c1).d).toBeLessThan(2);
  });

  it("keeps a straight edge one line where another shape's point touches it", () => {
    // A bar, and a wedge pointing left whose point touches the bar's right edge at its middle.
    const layer = labelMap((x, y) => (x >= 400 && x < 450 && y >= 40 && y <= 1060 ? 1 : x >= 450 && x <= 900 && Math.abs(y - 550) <= (x - 450) * 0.7 ? 2 : 0));
    const doc = fitShapes(traced(layer));
    const report = checkRealGeometry(doc, layer);
    // The bar's right edge: the right of its two long upright runs (measured on the frame).
    const upright = report.straightRuns.filter((r) => Math.abs(r.from.x - r.to.x) < 2 && r.length > 800).sort((a, b) => b.from.x - a.from.x);
    expect(upright).toHaveLength(2);
    const edge = upright[0]!;
    expect(edge.pass).toBe(true);
    expect(edge.anchorsInside).toBe(0);
  });

  it('places a wide corner where its sides meet, though the pixels turn most a few pixels along from there', () => {
    // A closed outline with a 158-degree corner at V between two straight sides, its corner found 5 samples along one side (as a map's
    // rounded pixels can place it), each side drawn as a line.
    const V = { x: 600, y: 600 };
    const poly = [{ x: 100, y: 900 }, { x: 1000, y: 900 }, { x: 1000, y: 600 }, V, { x: 100, y: 400 }];
    const samples: Point[] = [];
    const vertexAt: number[] = [];
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length]!;
      vertexAt.push(samples.length);
      const n = Math.round(Math.hypot(q.x - p.x, q.y - p.y));
      for (let s = 0; s < n; s++) samples.push({ x: p.x + ((q.x - p.x) * s) / n, y: p.y + ((q.y - p.y) * s) / n });
    });
    const knotAt = vertexAt.map((k, i) => (i === 3 ? k - 5 : k));
    const cw: ChainWork = {
      samples,
      tol: new Float64Array(samples.length).fill(1),
      fade: new Uint8Array(samples.length),
      owner: new Int32Array(samples.length).fill(-1),
      knots: knotAt.map((k) => ({ k, junction: -1, corner: true, tangent: null, pos: samples[k]! })),
      pieces: [],
    };
    cw.pieces = cw.knots.map((k, i) => {
      const q = cw.knots[(i + 1) % cw.knots.length]!;
      return { kind: 'line', feature: -1, line: fitLine(between(cw, k, q).map((j) => samples[j]!)), circle: null };
    });
    const labels = new Uint16Array(SIZE * SIZE);
    const inside = (x: number, y: number) => {
      let w = false;
      poly.forEach((p, i) => {
        const q = poly[(i + 1) % poly.length]!;
        if (p.y > y !== q.y > y && x < p.x + ((y - p.y) * (q.x - p.x)) / (q.y - p.y)) w = !w;
      });
      return w;
    };
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) labels[y * SIZE + x] = inside(x + 0.5, y + 0.5) ? 1 : 0;
    // The outline runs with the shape on its left.
    const g: BoundaryGraph = { width: SIZE, height: SIZE, chains: [{ corners: [], closed: true, right: 0, left: 1, from: -1, to: -1 }], junctions: [], outlines: new Map() };
    positionKnots(g, [cw], labels);
    const at = cw.knots[3]!.pos;
    expect(Math.hypot(at.x - V.x, at.y - V.y)).toBeLessThan(0.5);
  });

  it('places a junction where the first lines meeting there are all but in line where the next line crosses them', () => {
    // Three straight boundaries end at junction 0, each a line drawn on two boundaries: two all but in line, 0.04 degrees apart, as one
    // straight edge seen as runs of the two shapes either side of the junction is, and one crossing them.
    const A: Line = { cx: 100, cy: 500.1, dx: Math.cos(0.0007), dy: Math.sin(0.0007) };
    const B: Line = { cx: 900, cy: 500, dx: 1, dy: 0 };
    const C: Line = { cx: 500, cy: 100, dx: 0.0025 / Math.hypot(0.0025, 1), dy: 1 / Math.hypot(0.0025, 1) };
    const junctions = [{ x: 500, y: 501 }, { x: 500, y: 100 }, { x: 100, y: 500 }, { x: 900, y: 500 }, { x: 100, y: 900 }, { x: 900, y: 900 }, { x: 500, y: 50 }];
    // Each chain from junction `from` to `to` drawing its feature's line; those meeting at junction 0 first, the crossing line's first.
    const chains: [number, number, number][] = [[1, 0, 2], [2, 0, 0], [0, 3, 1], [4, 2, 0], [3, 5, 1], [6, 1, 2]];
    const lines = [A, B, C];
    const work: ChainWork[] = chains.map(([from, to, f]) => ({
      samples: [junctions[from]!, junctions[to]!],
      tol: new Float64Array(2).fill(1),
      fade: new Uint8Array(2),
      owner: new Int32Array(2).fill(f),
      knots: [
        { k: -0.5, junction: from, corner: true, tangent: null, pos: junctions[from]! },
        { k: 1.5, junction: to, corner: true, tangent: null, pos: junctions[to]! },
      ],
      pieces: [{ kind: 'feature', feature: f, line: lines[f]!, circle: null }],
    }));
    const g: BoundaryGraph = { width: SIZE, height: SIZE, chains: chains.map(([from, to]) => ({ corners: [], closed: false, left: 1, right: 0, from, to })), junctions, outlines: new Map() };
    positionKnots(g, work);
    const at = work[0]!.knots[1]!.pos;
    expect(Math.abs(lineOffset(B, at))).toBeLessThan(1e-9);
    expect(Math.abs(lineOffset(C, at))).toBeLessThan(1e-9);
  });

  it.each([
    ['three lines meeting within a pixel of one point: one point', [0, 0, 0], true],
    ['three lines, one 3 px off: kept apart', [0, 0, 3], false],
    ['two lines: kept apart, as any two meet somewhere', [0, 0], false],
  ])('treats junctions a few pixel edges apart where lines run in as one point where the lines meet: %s', (_case, offsets, one) => {
    // Lines through P at `offsets` px across, each from a far junction to a junction of its own 4 px from P along it; those
    // junctions joined by stubs of 6 samples, as where the map lost the narrow points meeting at P. Each line's centre lies along
    // its body, as a fitted line's does.
    const P = { x: 550, y: 550 };
    const angles = [90, 210, 330].slice(0, offsets.length).map((a) => (a * Math.PI) / 180);
    const lines: Line[] = angles.map((a, i) => ({ cx: P.x - Math.sin(a) * offsets[i]! + Math.cos(a) * 200, cy: P.y + Math.cos(a) * offsets[i]! + Math.sin(a) * 200, dx: Math.cos(a), dy: Math.sin(a) }));
    const along = (L: Line, t: number) => ({ x: L.cx + L.dx * (t - 200), y: L.cy + L.dy * (t - 200) });
    const near = lines.map((L) => along(L, 4));
    const far = lines.map((L) => along(L, 400));
    const junctions = [...near, ...far];
    const k = lines.length;
    const line = (L: Line, f: number, from: number, to: number) => ({ from, to, samples: Array.from({ length: 397 }, (_, s) => along(L, 400 - s)), f });
    const stub = (from: number, to: number) => ({ from, to, samples: Array.from({ length: 6 }, (_, s) => ({ x: junctions[from]!.x + ((junctions[to]!.x - junctions[from]!.x) * (s + 0.5)) / 6, y: junctions[from]!.y + ((junctions[to]!.y - junctions[from]!.y) * (s + 0.5)) / 6 })), f: -1 });
    const chains = [...lines.map((L, i) => line(L, i, k + i, i)), ...near.slice(1).map((_, i) => stub(i, i + 1))];
    const features: Feature[] = lines.map((L) => ({ kind: 'line', line: L, circle: null }));
    const work: ChainWork[] = chains.map((c) => ({ samples: c.samples, tol: new Float64Array(c.samples.length).fill(1), fade: new Uint8Array(c.samples.length), owner: new Int32Array(c.samples.length).fill(c.f), knots: [], pieces: [] }));
    const g: BoundaryGraph = { width: SIZE, height: SIZE, chains: chains.map((c) => ({ corners: [], closed: false, left: 1, right: 0, from: c.from, to: c.to })), junctions, outlines: new Map() };
    const meets = meetingPoints(g, work, features);
    expect([...meets.keys()].sort()).toEqual(one ? near.map((_, i) => i) : []);
    if (!one) return;
    const X = meets.get(0)!;
    expect(near.every((_, i) => meets.get(i) === X)).toBe(true);
    for (const L of lines) expect(Math.abs(lineOffset(L, X))).toBeLessThan(FIT.TOLERANCE);
    expect(Math.hypot(X.x - P.x, X.y - P.y)).toBeLessThan(1e-6);
  });

  it('fits narrow wedges fanning out from one point, each cut short where narrower than LOST px, where a crease lies a few samples from a boundary\'s end', () => {
    // Seven wedges 13 to 23 degrees across, meeting at P; each loses its point where it is narrower than LOST px, so they end at
    // different distances from P. On some boundaries between them two lines meet within 6 samples of the boundary's end.
    const P = { x: 550, y: 900 };
    const cuts = [205, 228, 241, 262, 279, 301, 318, 336];
    const layer = labelMap((x, y) => {
      const r = Math.hypot(x - P.x, y - P.y);
      const a = ((Math.atan2(y - P.y, x - P.x) * 180) / Math.PI + 360) % 360;
      const i = cuts.findIndex((c, k) => k + 1 < cuts.length && a >= c && a < cuts[k + 1]!);
      return r <= 800 && i >= 0 && 2 * r * Math.sin(((cuts[i + 1]! - cuts[i]!) * Math.PI) / 360) >= LOST ? i + 1 : 0;
    });
    const { cut } = fitOutlines(layer);
    expect([...cut.keys()].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it.each([12, 15, 21.8, 30])("places a corner turning %s° where its sides meet, though the run along one side carries on past it", (turn) => {
    // A shape whose top edge is flat from x = 350 to 750 and falls away at `turn` degrees beyond both
    // ends. Past a corner that turns little, the next side stays near the flat edge's line for a few
    // pixels, and the run along the flat edge takes them in.
    const t = Math.tan((turn * Math.PI) / 180);
    const top = (x: number) => 500 + t * Math.max(0, 350 - x, x - 750);
    const layer = labelMap((x, y) => (x >= 50 && x <= 1050 && y >= top(x) && y <= 900 ? 1 : 0));
    const doc = fitShapes(traced(layer));
    const g = shapeOf(doc, 1).geometry;
    expect(nearestAnchor(g, { x: 350, y: 500 }).d).toBeLessThan(0.5);
    expect(nearestAnchor(g, { x: 750, y: 500 }).d).toBeLessThan(0.5);
    // And each of its runs is drawn as one line, its corners its ends.
    expect(checkRealGeometry(doc, layer).straightRuns.filter((r) => !r.pass)).toEqual([]);
  });
});

describe('rounded corners', { timeout: 60_000 }, () => {
  // Four rounded squares on a larger one, as a tile logo draws them: the tiles' corners of radius 34 px, the large one's 100 px,
  // each square placed off the pixel grid. Each side is one of #1's straight runs.
  const signedOff = (x: number, y: number, cx: number, cy: number, h: number, r: number) => {
    const qx = Math.abs(x - cx) - (h - r);
    const qy = Math.abs(y - cy) - (h - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
  const squares = [
    { label: 1, cx: 550.3, cy: 549.6, h: 500, r: 100 },
    { label: 2, cx: 350.3, cy: 349.6, h: 170, r: 34 },
    { label: 3, cx: 750.3, cy: 349.6, h: 170, r: 34 },
    { label: 4, cx: 350.3, cy: 749.6, h: 170, r: 34 },
    { label: 5, cx: 750.3, cy: 749.6, h: 170, r: 34 },
  ];
  const layer = labelMap((x, y) => [...squares].reverse().find((s) => signedOff(x, y, s.cx, s.cy, s.h, s.r) <= 0)?.label ?? 0);
  const doc = fitShapes(traced(layer));

  /** Points along a shape's outline, about every half pixel. */
  const along = (g: Geometry): Point[] =>
    typedToPath(g).contours.flatMap((c) => {
      let at = c.start;
      return c.segments.flatMap((s) => {
        const from = at;
        at = s.to;
        const n = 200;
        return Array.from({ length: n }, (_, i) => {
          const t = i / n;
          if (s.kind === 'line') return { x: from.x + (s.to.x - from.x) * t, y: from.y + (s.to.y - from.y) * t };
          if (s.kind === 'cubic') {
            const u = 1 - t;
            return { x: u * u * u * from.x + 3 * u * u * t * s.c1.x + 3 * u * t * t * s.c2.x + t * t * t * s.to.x, y: u * u * u * from.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t * t * t * s.to.y };
          }
          const a = arcToCenter(from, s)!;
          return pointOnCenterArc(a, a.startAngle + a.sweepAngle * t);
        });
      });
    });

  it('follows each corner from where it leaves each side: within the fit’s 1 px of the squares, turning nowhere', () => {
    // A tile's outline is its own square; the large one's, its own square and the tiles' as holes.
    for (const s of squares) {
      const pts = along(shapeOf(doc, s.label).geometry);
      const off = Math.max(...pts.map((p) => Math.min(...squares.filter((q) => q.label === s.label || s.label === 1).map((q) => Math.abs(signedOff(p.x, p.y, q.cx, q.cy, q.h, q.r))))));
      expect(off, `square ${s.label}`).toBeLessThan(1);
      const g = shapeOf(doc, s.label).geometry;
      if (g.kind !== 'path') throw new Error('Each square is a path: the tiles touch the large one, which has them as holes');
      for (const c of g.contours) expect(sharpestTurn(c), `square ${s.label}`).toBeLessThan(1);
    }
  });

  it('draws each side one line, from where the corner before it leaves it to where the next one does', () => {
    const tile = shapeOf(doc, 2).geometry;
    if (tile.kind !== 'path') throw new Error('The tile is a path');
    let at = tile.contours[0]!.start;
    const lines = tile.contours[0]!.segments.flatMap((s) => {
      const from = at;
      at = s.to;
      return s.kind === 'line' ? [Math.hypot(s.to.x - from.x, s.to.y - from.y)] : [];
    });
    // Each side's straight part: 2 × (170 − 34) px.
    expect(lines).toHaveLength(4);
    for (const l of lines) expect(Math.abs(l - 272)).toBeLessThan(2);
    expect(checkRealGeometry(doc, layer).straightRuns.filter((r) => !r.pass)).toEqual([]);
  });

  it.each([
    [3, 60],
    [4, 60],
    [5, 90],
  ])('follows a corner squarer than a circle’s, a quarter superellipse of power %i spanning %i px of each side, within 1 px as one curve', (power, c) => {
    // A square with a round hole, so it is drawn as a path, each corner the quarter superellipse.
    const sq = { cx: 550.3, cy: 549.6, h: 505, hole: 150 };
    const inside = (x: number, y: number) => {
      const ax = Math.abs(x - sq.cx);
      const ay = Math.abs(y - sq.cy);
      if (ax >= sq.h || ay >= sq.h || Math.hypot(x - sq.cx, y - sq.cy) < sq.hole) return false;
      const qx = ax - (sq.h - c);
      const qy = ay - (sq.h - c);
      return qx <= 0 || qy <= 0 || (qx / c) ** power + (qy / c) ** power < 1;
    };
    const layer = labelMap((x, y) => (inside(x, y) ? 1 : 0));
    const doc = fitShapes(traced(layer));
    const g = shapeOf(doc, 1).geometry;
    if (g.kind !== 'path') throw new Error('The square is a path: it has a hole');
    // The square's edge, every quarter pixel: one quarter's sides and corner, mirrored.
    const quarter: Point[] = [];
    for (let s = 0; s <= sq.h - c; s += 0.25) quarter.push({ x: s, y: sq.h }, { x: sq.h, y: s });
    for (let i = 0; i <= 4 * c; i++) {
      const th = (i / (4 * c)) * (Math.PI / 2);
      const rho = 1 / (Math.cos(th) ** power + Math.sin(th) ** power) ** (1 / power);
      quarter.push({ x: sq.h - c + c * rho * Math.cos(th), y: sq.h - c + c * rho * Math.sin(th) });
    }
    const edge = quarter.flatMap((p) => [-1, 1].flatMap((sx) => [-1, 1].map((sy) => ({ x: sq.cx + sx * p.x, y: sq.cy + sy * p.y }))));
    const offEdge = (p: Point) => {
      let d = Math.abs(Math.hypot(p.x - sq.cx, p.y - sq.cy) - sq.hole);
      for (const q of edge) d = Math.min(d, Math.hypot(p.x - q.x, p.y - q.y));
      return d;
    };
    expect(Math.max(...along(g).filter((_, i) => i % 4 === 0).map(offEdge))).toBeLessThan(1);
    const outer = g.contours.find((ct) => ct.segments.some((s) => s.kind === 'line'))!;
    // Each side one line, each corner one curve.
    const kinds = outer.segments.map((s) => s.kind);
    expect([kinds.length, kinds.filter((k) => k === 'line').length, kinds.filter((k) => k === 'cubic').length]).toEqual([8, 4, 4]);
    expect(sharpestTurn(outer)).toBeLessThan(1);
    expect(checkRealGeometry(doc, layer).straightRuns.filter((r) => !r.pass)).toEqual([]);
  });
});

describe('a circle another shape touches', { timeout: 60_000 }, () => {
  // A disc (1) of radius 480 about (650, 650), and either side of it a square (2, 3) `side` px wide whose side touches it at its middle.
  const touched = (side: number) =>
    labelMap((x, y) => {
      if (Math.abs(y - 650) < side / 2 && x < 170 && x >= 170 - side) return 2;
      if (Math.abs(y - 650) < side / 2 && x >= 1130 && x < 1130 + side) return 3;
      return Math.hypot(x - 650, y - 650) <= 480 ? 1 : 0;
    }, 1300);
  /** How far p lies from a geometry's outline, sampled finely. */
  const fromOutline = (g: Geometry, p: Point) => {
    const path = g.kind === 'path' ? g : typedToPath(g);
    if (path.kind !== 'path') return Infinity;
    let d = Infinity;
    for (const c of path.contours) {
      let at = c.start;
      for (const s of c.segments) {
        const arc = s.kind === 'arc' ? arcToCenter(at, s) : null;
        for (let k = 0; k <= 64; k++) {
          const t = k / 64;
          const q = arc ? pointOnCenterArc(arc, arc.startAngle + arc.sweepAngle * t) : s.kind === 'cubic' ? cubicAt({ p0: at, c1: s.c1, c2: s.c2, p3: s.to }, t) : { x: at.x + (s.to.x - at.x) * t, y: at.y + (s.to.y - at.y) * t };
          d = Math.min(d, Math.hypot(q.x - p.x, q.y - p.y));
        }
        at = s.to;
      }
    }
    return d;
  };

  it.each([
    { name: 'sides long enough to be straight runs, each drawn as one line through where it touches', side: 120, lines: 1 },
    { name: 'sides too short to be straight runs, drawn along the circle where the map has them meet it all along', side: 40, lines: 0 },
  ])('draws it as arcs of one circle, still meeting the shapes that touch it: $name', ({ side, lines }) => {
    const layer = touched(side);
    const s = fitAndStack(traced(layer));
    const report = checkRealGeometry(s.stacked, layer);
    expect(report.circles).toHaveLength(1);
    expect(report.pass).toBe(true);
    // The disc's own outline is arcs of one circle all the way round; any continuation under the squares is an outline of its own.
    const disc = shapeOf(s.stacked, 1).geometry;
    if (disc.kind === 'path') expect(disc.contours[0]!.segments.every((g) => g.kind === 'arc')).toBe(true);
    else expect(disc.kind).toBe('circle');
    // Each square's touching side: one line through where it touches, or none at all where the circle draws it.
    for (const [label, x] of [[2, 170], [3, 1130]] as const) {
      const sq = shapeOf(s.stacked, label).geometry;
      const touching = (sq.kind === 'path' ? sq.contours[0]!.segments : []).filter((g, i, all) => {
        const from = i ? all[i - 1]!.to : (sq as { contours: Contour[] }).contours[0]!.start;
        return g.kind === 'line' && Math.abs(from.x - x) < 1.5 && Math.abs(g.to.x - x) < 1.5;
      });
      expect(touching, `square ${label}`).toHaveLength(lines);
      // Both still meet where they touch.
      for (const g of [disc, sq]) expect(fromOutline(g, { x, y: 650 }), `shape ${label}`).toBeLessThan(1);
    }
  });
});

describe('the fit step', { timeout: 60_000 }, () => {
  const layer = labelMap((x, y) => (Math.hypot(x - 300, y - 550) <= 250 ? 1 : x >= 600 && x <= 1050 && y >= 300 && y <= 800 ? 2 : 0));
  const gradient: Gradient = {
    kind: 'linear',
    x1: 100,
    y1: 0,
    x2: 500,
    y2: 0,
    stops: [
      { offset: 0, color: { r: 255, g: 0, b: 0 }, opacity: 1 },
      { offset: 1, color: { r: 0, g: 0, b: 255 }, opacity: 1 },
    ],
  };
  const input = (): LogoDocument => {
    const doc = traced(layer, {
      regions: [
        { id: 'lettering-1', flags: ['lettering'], shapeIds: ['shape-2'], labelIds: [2] },
        { id: 'mark', flags: ['emblem'], shapeIds: ['shape-1'], labelIds: [1] },
      ],
    });
    const s = doc.shapes[0]!;
    doc.shapes[0] = { ...s, paint: { kind: 'gradient', gradient: ownGradientFromLogoSpace(s.geometry, gradient) } };
    // Shape 2 is painted solid, keeping a fitted gradient.
    const t = doc.shapes[1]!;
    doc.shapes[1] = { ...t, fitted: ownGradientFromLogoSpace(t.geometry, { ...gradient, x1: 600, x2: 1050 }) };
    return doc;
  };

  it('labels itself with the shapes fitted, and leaves its input alone', () => {
    const doc = input();
    const before = JSON.stringify(documentToSvg(doc));
    const { document } = new StepRegistry().register(fitStep).apply('fit', {}, doc, 'fitted');
    expect(JSON.stringify(documentToSvg(doc))).toBe(before);
    expect(new StepRegistry().register(fitStep).label('fit', {}, document)).toBe('Fitted 2 shapes');
    expect(validateDocument(document)).toEqual([]);
  });

  it('keeps every shape’s id, order, label, flat colour and paint, the layers, and the regions but lettering, which it finds afresh', () => {
    const doc = input();
    const out = fitShapes(doc);
    expect(out.shapes.map((s) => [s.id, s.order, s.labelId, s.flat])).toEqual(doc.shapes.map((s) => [s.id, s.order, s.labelId, s.flat]));
    expect(out.layers).toEqual(doc.layers);
    expect(out.regions).toEqual([doc.regions[1]]);
    expect(out.gradients).toEqual(doc.gradients);
    // The own gradient draws where it drew: the same in logo coordinates.
    const was = doc.shapes[0]!;
    const now = out.shapes[0]!;
    if (was.paint.kind !== 'gradient' || now.paint.kind !== 'gradient') throw new Error('expected own gradients');
    const a = ownGradientToLogoSpace(was.geometry, was.paint.gradient);
    const b = ownGradientToLogoSpace(now.geometry, now.paint.gradient);
    expect(b.transform).toEqual(near(a.transform ?? [1, 0, 0, 1, 0, 0]));
    // So does the fitted gradient a solid shape keeps.
    const [keptWas, keptNow] = [doc.shapes[1]!, out.shapes[1]!];
    expect(keptNow.paint).toEqual(keptWas.paint);
    const c = ownGradientToLogoSpace(keptWas.geometry, keptWas.fitted!);
    const d = ownGradientToLogoSpace(keptNow.geometry, keptNow.fitted!);
    expect(d.transform ?? [1, 0, 0, 1, 0, 0]).toEqual(near(c.transform ?? [1, 0, 0, 1, 0, 0]));
    expect(keptNow.geometry).not.toEqual(keptWas.geometry);
  });

  it('gives the same document each time, and one that reads back the same from SVG', () => {
    const a = fitShapes(input());
    const b = fitShapes(input());
    expect(b).toEqual(a);
    const read = svgToDocument(documentToSvg({ ...a, layers: [] })).document;
    expect(read.shapes).toEqual(a.shapes);
  });

  it('needs a label map, and traced shapes', () => {
    expect(() => fitShapes({ ...input(), layers: [] })).toThrow(FitError);
    expect(() => fitShapes({ ...input(), layers: [] })).toThrow('Separate the logo into shapes before fitting them.');
    expect(() => fitShapes({ ...input(), shapes: [] })).toThrow('Trace the logo before fitting its shapes.');
  });
});
