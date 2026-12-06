import { describe, expect, it } from 'vitest';
import { CIRCLE, REAL_GEOMETRY, along, checkFeatures, frameFromLabels, logoToFrame, checkRealGeometry, countGeometryPoints, countPoints, fitLine, outlineCircle, steadyBow, traceOutlines, type Geometry, type LabelLayer, type LogoDocument, type Point, type Segment } from '../src/index.ts';
import { bow, fitCircle } from '../src/measure/outline.ts';
import { drawLabels, logo, shape, solid } from './measure-helpers.ts';

const line = (x: number, y: number): Segment => ({ kind: 'line', to: { x, y } });

describe('point counter', () => {
  it('counts whole shapes as fixed numbers', () => {
    expect(countGeometryPoints({ kind: 'circle', cx: 0, cy: 0, r: 5 })).toBe(4);
    expect(countGeometryPoints({ kind: 'ellipse', cx: 0, cy: 0, rx: 5, ry: 3, rotation: 10 })).toBe(4);
    expect(countGeometryPoints({ kind: 'rect', x: 0, y: 0, width: 5, height: 3, rotation: 0 })).toBe(4);
    expect(countGeometryPoints({ kind: 'roundedRect', x: 0, y: 0, width: 5, height: 3, rx: 1, ry: 1, rotation: 0 })).toBe(8);
  });

  it('counts a closed subpath’s start once, however it closes', () => {
    const tri = (segments: Segment[]): Geometry => ({ kind: 'path', fillRule: 'nonzero', contours: [{ start: { x: 0, y: 0 }, segments, closed: true }] });
    expect(countGeometryPoints(tri([line(10, 0), line(5, 8)]))).toBe(3);
    expect(countGeometryPoints(tri([line(10, 0), line(5, 8), line(0, 0)]))).toBe(3);
    const open: Geometry = { kind: 'path', fillRule: 'nonzero', contours: [{ start: { x: 0, y: 0 }, segments: [line(1, 0), line(2, 0), line(3, 0)], closed: false }] };
    expect(countGeometryPoints(open)).toBe(4);
  });

  it('adds up a document', () => {
    const doc = logo(100, 100, [
      shape('a', 1, { kind: 'circle', cx: 50, cy: 50, r: 10 }, solid(0, 0, 0)),
      shape('b', 2, { kind: 'roundedRect', x: 0, y: 0, width: 50, height: 50, rx: 5, ry: 5, rotation: 0 }, solid(0, 0, 0)),
    ]);
    expect(countPoints(doc)).toEqual({ total: 12, shapes: [{ id: 'a', points: 4 }, { id: 'b', points: 8 }] });
  });
});

describe('outlines', () => {
  it('traces outer outlines and holes', () => {
    const w = 10;
    const mask = new Uint8Array(w * w);
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) mask[y * w + x] = x === 4 && y === 4 ? 0 : 1;
    const loops = traceOutlines(mask, w, w);
    expect(loops.map((l) => l.length).sort((a, b) => a - b)).toEqual([4, 24]);
  });

  // 201 points 1 px apart along x; y as given.
  const stretch = (y: (x: number) => number): Point[] => Array.from({ length: 201 }, (_, x) => ({ x, y: y(x) }));
  it.each([
    // An arc of radius 1,600: its middle stands 200^2 / 12,800 = 3.1 px off its chord.
    { name: 'a gentle arc', pts: stretch((x) => (x - 100) ** 2 / 3200), lo: 3, hi: 3.2 },
    { name: 'a straight edge', pts: stretch(() => 0), lo: 0, hi: 0.01 },
    // The last 30 px curl 4 px away, as where an edge rounds into its corner: the whole run reads that as a bow of over 1 px, its middle doesn't.
    { name: 'a straight edge with a hook at its end', pts: stretch((x) => (x > 170 ? ((x - 170) ** 2 * 4) / 900 : 0)), lo: 0, hi: 0.2, whole: 1 },
    // A pixel-high bump 10 px wide in the middle: the middle reads that as bow, the whole run doesn't.
    { name: 'a straight edge with a bump in its middle', pts: stretch((x) => (Math.abs(x - 100) < 5 ? 1 : 0)), lo: 0, hi: 0.2 },
  ])("reads how far $name bows as its whole and its middle agree: $lo to $hi px", ({ pts, lo, hi, whole }) => {
    const b = steadyBow(pts);
    expect(b).toBeGreaterThanOrEqual(lo);
    expect(b).toBeLessThanOrEqual(hi);
    if (whole !== undefined) expect(Math.abs(bow(pts).bow)).toBeGreaterThanOrEqual(whole);
  });

  /** A mask's outlines, from whether each pixel centre lies inside. */
  const outlines = (w: number, h: number, inside: (x: number, y: number) => boolean) => {
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = inside(x + 0.5, y + 0.5) ? 1 : 0;
    return traceOutlines(mask, w, h);
  };
  /** Within the band from radius r0 to r1 about (cx, cy), at an angle (degrees, 0 to 360) inside the range given. */
  const band = (cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) => (x: number, y: number) => {
    const d = Math.hypot(x - cx, y - cy);
    const a = ((Math.atan2(y - cy, x - cx) * 180) / Math.PI + 360) % 360;
    return d >= r0 && d <= r1 && a >= a0 && a <= a1;
  };
  it.each([
    { name: 'a disc', w: 240, h: 240, inside: band(120, 120, 0, 100, 0, 360), circle: true },
    // 2.5 px thick, open 20 degrees: it goes 94% of the way round.
    { name: 'a thin ring with a small gap', w: 340, h: 340, inside: band(170, 170, 148.75, 151.25, 10, 350), circle: true },
    // 2.5 px thick along 19 degrees of a circle of radius 1,540: within 2 px of that circle all along, but only part of the way round it.
    { name: 'a thin strip along part of a large circle', w: 560, h: 70, inside: band(280, 1580, 1538.75, 1541.25, 260.5, 279.5), circle: false },
  ])('takes $name as a circle only if it goes 90% of the way round it: $circle', ({ w, h, inside, circle }) => {
    const [outline] = outlines(w, h, inside);
    // Every point lies within TOLERANCE of one circle of radius at least MIN_RADIUS: only how far round it goes decides.
    const fit = fitCircle(outline!);
    expect(fit.max).toBeLessThanOrEqual(CIRCLE.TOLERANCE);
    expect(fit.r).toBeGreaterThanOrEqual(CIRCLE.MIN_RADIUS);
    expect(outlineCircle(outline!) !== null).toBe(circle);
  });
});

/** A logo whose labels are the reference: a square, a circle and a big disc. */
function reference() {
  return logo(1400, 1400, [
    shape('square', 1, { kind: 'rect', x: 100, y: 100, width: 300, height: 300, rotation: 0 }, solid(200, 0, 0), 1),
    shape('dot', 2, { kind: 'circle', cx: 800, cy: 250, r: 150 }, solid(0, 0, 200), 2),
    // A disc of radius 409, like the knot's outer arcs: its outline is curved, never straight.
    shape('disc', 3, { kind: 'circle', cx: 600, cy: 900, r: 409 }, solid(0, 150, 0), 3),
  ]);
}

describe('real geometry', { timeout: 60_000 }, () => {
  it('passes a result drawn with a rectangle and circles', async () => {
    const doc = reference();
    const labels = await drawLabels(doc, 1400, 1400);
    const report = checkRealGeometry(doc, labels);
    // The square's four sides; no straight run on the large disc.
    expect(report.straightRuns).toHaveLength(4);
    expect(report.circles).toHaveLength(2);
    for (const r of report.straightRuns) {
      expect(r.segmentKinds).toEqual(['line']);
      expect(r.anchorsInside).toBe(0);
    }
    expect(report.pass).toBe(true);
    // What counts as a straight run is a parameter: the square's 338 px sides are too short for 400.
    expect(checkRealGeometry(doc, labels, { straightRun: { MIN_LENGTH: 400 } }).straightRuns).toHaveLength(0);
  });

  it('fails a straight side with an anchor point part-way along it', async () => {
    const doc = reference();
    const labels = await drawLabels(doc, 1400, 1400);
    const result = structuredClone(doc);
    result.shapes[0]!.geometry = {
      kind: 'path',
      fillRule: 'nonzero',
      contours: [{ start: { x: 100, y: 100 }, segments: [line(250, 100), line(400, 100), line(400, 400), line(100, 400)], closed: true }],
    };
    const report = checkRealGeometry(result, labels);
    expect(report.straightRuns.filter((r) => !r.pass)).toHaveLength(1);
    expect(report.straightRuns.find((r) => !r.pass)!.anchorsInside).toBe(1);
    expect(report.pass).toBe(false);
  });

  it('passes both runs of a straight edge the search reports as two, drawn as one line, and fails them drawn as two lines with an anchor between', async () => {
    // A wide bar: its top edge runs 1,200 px.
    const doc = logo(1400, 1400, [shape('bar', 1, { kind: 'rect', x: 100, y: 600, width: 1200, height: 300, rotation: 0 }, solid(200, 0, 0), 1)]);
    const labels = await drawLabels(doc, 1400, 1400);
    const top = checkRealGeometry(doc, labels).straightRuns.filter((r) => Math.abs(r.from.y - r.to.y) < 2).sort((a, b) => a.from.y - b.from.y)[0]!;
    // The search reports that edge as two runs, a long one and one a quarter as long, as it can where it starts partway along an edge.
    const edge = fitLine([top.from, top.to]);
    const [a, b] = [along(edge, top.from), along(edge, top.to)].sort((p, q) => p - q) as [number, number];
    const cut = a + 0.8 * (b - a);
    // Flat runs: no bow, their own curve on their line.
    const run = (t0: number, t1: number) => {
      const at = (t: number): Point => ({ x: edge.cx + edge.dx * t, y: edge.cy + edge.dy * t });
      return { line: edge, t0, t1, bow: 0, curve: [at(t0), at((t0 + t1) / 2), at(t1)] as const };
    };
    const runs = [run(a, cut), run(cut, b)];
    // Drawn as one line, both pass: the line covers the short run whole, though most of it lies off that run.
    const whole = checkFeatures(doc, labels, { runs, circles: [] });
    expect(whole.straightRuns.map((r) => [r.pass, r.segmentKinds, r.coverage, r.anchorsInside])).toEqual([
      [true, ['line'], 1, 0],
      [true, ['line'], 1, 0],
    ]);
    // Drawn as two lines with an anchor between them, part-way along the long run, that run fails, however long each line is.
    const twice = structuredClone(doc);
    twice.shapes[0]!.geometry = {
      kind: 'path',
      fillRule: 'nonzero',
      contours: [{ start: { x: 100, y: 600 }, segments: [line(700, 600), line(1300, 600), line(1300, 900), line(100, 900)], closed: true }],
    };
    const split = checkFeatures(twice, labels, { runs, circles: [] });
    expect(split.straightRuns[0]!.anchorsInside).toBe(1);
    expect(split.straightRuns[0]!.pass).toBe(false);
    expect(split.pass).toBe(false);
  });

  it.each([
    ['passes a run ending at a corner that turns 12°, drawn where the drawing has it', [line(900, 600)], true],
    ['fails a run drawn as a long line and a short piece almost in line with it at its end', [line(870, 600), line(900, 601.5)], false],
    ['fails a run whose corner is drawn short of where the edge turns', [line(885, 600)], false],
  ])('%s', async (_, top, pass) => {
    // A slab whose flat top turns down 12° at x = 900: past the corner the next side stays within the band
    // for about 2 / sin 12° px, so the search reports the top's run ending that far past it.
    const corner = (segments: Segment[]): Geometry => ({
      kind: 'path',
      fillRule: 'nonzero',
      contours: [{ start: { x: 100, y: 600 }, segments: [...segments, line(1300, 600 + 400 * Math.tan((12 * Math.PI) / 180)), line(1300, 900), line(100, 900)], closed: true }],
    });
    const doc = logo(1400, 1400, [shape('slab', 1, corner([line(900, 600)]), solid(200, 0, 0), 1)]);
    const labels = await drawLabels(doc, 1400, 1400);
    const result = structuredClone(doc);
    result.shapes[0]!.geometry = corner(top);
    const run = checkRealGeometry(result, labels).straightRuns.filter((r) => Math.abs(r.from.y - r.to.y) < 2).sort((a, b) => a.from.y - b.from.y)[0]!;
    expect(run.pass).toBe(pass);
    expect(run.anchorsInside > 0).toBe(!pass);
  });

  it('checks runs and circles found some other way with the same checks', async () => {
    const doc = reference();
    const labels = await drawLabels(doc, 1400, 1400);
    const result = structuredClone(doc);
    result.shapes[0]!.geometry = {
      kind: 'path',
      fillRule: 'nonzero',
      contours: [{ start: { x: 100, y: 100 }, segments: [line(250, 100), line(400, 100), line(400, 400), line(100, 400)], closed: true }],
    };
    const found = checkRealGeometry(result, labels);
    // The same runs and circles, given (on the frame, as the report gives them): the same checks and verdicts.
    const runs = found.straightRuns.map((r) => {
      const line = fitLine([r.from, r.to]);
      const t = [along(line, r.from), along(line, r.to)];
      return { line, t0: Math.min(...t), t1: Math.max(...t), bow: r.bow, curve: r.curve };
    });
    const circles = found.circles.map((c) => ({ cx: c.cx, cy: c.cy, r: c.r, max: 0 }));
    const given = checkFeatures(result, labels, { runs, circles });
    expect(given.straightRuns.map((r) => [r.pass, r.anchorsInside])).toEqual(found.straightRuns.map((r) => [r.pass, r.anchorsInside]));
    expect(given.circles.map((c) => c.pass)).toEqual(found.circles.map((c) => c.pass));
    expect(given.pass).toBe(false);
    expect(checkFeatures(result, labels, { runs: [], circles: [] })).toEqual({ straightRuns: [], circles: [], pass: true });
  });

  it("passes a run that another shape's corner touches, fails one its own outline breaks, and keeps the longer of two runs that overlap", async () => {
    // A bar, with a block standing on part of its top edge.
    const doc = logo(1400, 1400, [
      shape('bar', 1, { kind: 'rect', x: 100, y: 600, width: 1200, height: 400, rotation: 0 }, solid(200, 0, 0), 1),
      shape('block', 2, { kind: 'rect', x: 500, y: 300, width: 300, height: 300, rotation: 0 }, solid(0, 0, 200), 2),
    ]);
    const labels = await drawLabels(doc, 1400, 1400);
    const report = checkRealGeometry(doc, labels);
    // The bar's whole top edge is one run, not the block's shorter bottom edge on it.
    const top = report.straightRuns.find((r) => Math.abs(r.from.y - r.to.y) < 2 && r.length > 1000 && r.from.y < report.straightRuns.reduce((m, q) => Math.max(m, q.from.y), 0))!;
    expect(top).toBeDefined();
    expect(top.anchorsInside).toBe(0);
    expect(top.cornersTouching).toBe(2);
    expect(report.pass).toBe(true);
    // Drawn in two pieces where the block stands, the bar's edge is broken.
    const broken = structuredClone(doc);
    broken.shapes[0]!.geometry = {
      kind: 'path',
      fillRule: 'nonzero',
      contours: [{ start: { x: 100, y: 600 }, segments: [line(500, 600), line(1300, 600), line(1300, 1000), line(100, 1000)], closed: true }],
    };
    const again = checkRealGeometry(broken, labels).straightRuns.find((r) => r.length > 1000 && Math.abs(r.from.y - r.to.y) < 2 && r.cornersTouching > 0)!;
    // The bar's own anchor at x 500 and the block's corner there, where the run is in two pieces.
    expect(again.anchorsInside).toBe(2);
    expect(again.pass).toBe(false);
    // Drawn in two pieces with a notch between them, it is broken however deep the notch.
    for (const depth of [4, 10, 30]) {
      const notched = structuredClone(doc);
      notched.shapes[0]!.geometry = {
        kind: 'path',
        fillRule: 'nonzero',
        contours: [
          {
            start: { x: 100, y: 600 },
            segments: [line(690, 600), line(700, 600 + depth), line(710, 600), line(1300, 600), line(1300, 1000), line(100, 1000)],
            closed: true,
          },
        ],
      };
      const run = checkRealGeometry(notched, labels).straightRuns.find((r) => r.length > 1000 && Math.abs(r.from.y - r.to.y) < 2 && r.cornersTouching > 0)!;
      expect(run.anchorsInside, `a notch ${depth} deep`).toBeGreaterThanOrEqual(2);
      expect(run.pass).toBe(false);
    }
  });

  it('passes a run another shape touches in two places', async () => {
    // An arch standing on the bar on two feet, with background under it.
    const arch: Geometry = {
      kind: 'path',
      fillRule: 'nonzero',
      contours: [
        {
          start: { x: 500, y: 300 },
          segments: [line(800, 300), line(800, 600), line(750, 600), line(750, 500), line(550, 500), line(550, 600), line(500, 600)],
          closed: true,
        },
      ],
    };
    const doc = logo(1400, 1400, [
      shape('bar', 1, { kind: 'rect', x: 100, y: 600, width: 1200, height: 400, rotation: 0 }, solid(200, 0, 0), 1),
      shape('arch', 2, arch, solid(0, 0, 200), 2),
    ]);
    const labels = await drawLabels(doc, 1400, 1400);
    const top = checkRealGeometry(doc, labels)
      .straightRuns.filter((r) => r.length > 1000 && Math.abs(r.from.y - r.to.y) < 2)
      .sort((a, b) => a.from.y - b.from.y)[0]!;
    expect(top.cornersTouching).toBe(4);
    expect(top.anchorsInside).toBe(0);
    expect(top.pass).toBe(true);
  });

  it("fails a run where another shape's outline along it is split, though the run's segment draws it whole", async () => {
    const bar = shape('bar', 1, { kind: 'rect', x: 100, y: 600, width: 1200, height: 400, rotation: 0 }, solid(200, 0, 0), 1);
    // The k-th run over 1000 px long, counting horizontal runs from the top.
    const longRun = (result: LogoDocument, labels: LabelLayer, k: number) =>
      checkRealGeometry(result, labels)
        .straightRuns.filter((r) => r.length > 1000 && Math.abs(r.from.y - r.to.y) < 2)
        .sort((a, b) => a.from.y - b.from.y)[k]!;
    const path = (start: Point, segments: Segment[]): Geometry => ({ kind: 'path', fillRule: 'nonzero', contours: [{ start, segments, closed: true }] });
    // A slab on the bar sharing its whole top edge, with the slab's bottom drawn in two pieces.
    const slab = logo(1400, 1400, [bar, shape('slab', 2, { kind: 'rect', x: 100, y: 200, width: 1200, height: 400, rotation: 0 }, solid(0, 0, 200), 2)]);
    const slabLabels = await drawLabels(slab, 1400, 1400);
    expect(longRun(slab, slabLabels, 1).pass).toBe(true);
    const slabSplit = structuredClone(slab);
    slabSplit.shapes[1]!.geometry = path({ x: 100, y: 200 }, [line(1300, 200), line(1300, 600), line(700, 600), line(100, 600)]);
    // Below the slab's top edge.
    const shared = longRun(slabSplit, slabLabels, 1);
    expect(shared.coverage).toBeGreaterThanOrEqual(0.9);
    expect(shared.anchorsInside).toBe(1);
    expect(shared.pass).toBe(false);
    // The block standing on the bar, with its bottom drawn in two pieces.
    const block = logo(1400, 1400, [bar, shape('block', 2, { kind: 'rect', x: 500, y: 300, width: 300, height: 300, rotation: 0 }, solid(0, 0, 200), 2)]);
    const blockLabels = await drawLabels(block, 1400, 1400);
    const blockSplit = structuredClone(block);
    blockSplit.shapes[1]!.geometry = path({ x: 500, y: 300 }, [line(800, 300), line(800, 600), line(650, 600), line(500, 600)]);
    const standing = longRun(blockSplit, blockLabels, 0);
    expect(standing.cornersTouching).toBe(2);
    expect(standing.anchorsInside).toBe(1);
    expect(standing.pass).toBe(false);
  });

  it('fails a run drawn as two pieces from two shapes, wherever they meet and whether or not they overlap', async () => {
    const doc = logo(1400, 1400, [
      shape('bar', 1, { kind: 'rect', x: 100, y: 600, width: 1200, height: 400, rotation: 0 }, solid(200, 0, 0), 1),
      shape('block', 2, { kind: 'rect', x: 500, y: 300, width: 300, height: 300, rotation: 0 }, solid(0, 0, 200), 2),
    ]);
    const labels = await drawLabels(doc, 1400, 1400);
    const piece = (id: string, x0: number, x1: number) =>
      shape(id, 1, { kind: 'rect', x: x0, y: 600, width: x1 - x0, height: 400, rotation: 0 }, solid(200, 0, 0), 1);
    // The bar's top edge: the topmost run over 1000 px long.
    const barTop = (result: typeof doc) =>
      checkRealGeometry(result, labels)
        .straightRuns.filter((r) => r.length > 1000 && Math.abs(r.from.y - r.to.y) < 2)
        .sort((a, b) => a.from.y - b.from.y)[0]!;
    const split = (pieces: [number, number][]) => {
      const result = structuredClone(doc);
      result.shapes = [...pieces.map(([x0, x1], i) => piece(`bar-${i}`, x0, x1)), result.shapes[1]!];
      return barTop(result);
    };
    // Collinear pieces meeting at x 700: together they draw the whole run and
    // neither has an anchor between its own ends.
    const even = split([
      [100, 700],
      [700, 1300],
    ]);
    expect(even.coverage).toBeLessThan(0.9);
    expect(even.anchorsInside).toBeGreaterThanOrEqual(2);
    expect(even.pass).toBe(false);
    // One piece draws over 90% of the run; where it stops, the run is still in two pieces.
    const uneven = split([
      [100, 1240],
      [1240, 1300],
    ]);
    expect(uneven.coverage).toBeGreaterThanOrEqual(0.9);
    expect(uneven.cornersTouching).toBe(2);
    expect(uneven.anchorsInside).toBe(2);
    expect(uneven.pass).toBe(false);
    // Overlapping pieces cross each other's ends, but neither is the run's one segment.
    const overlapping = split([
      [100, 760],
      [640, 1300],
    ]);
    expect(overlapping.coverage).toBeLessThan(0.9);
    expect(overlapping.pass).toBe(false);
    // The bar drawn whole, with the block's corners touching its edge, passes.
    expect(split([[100, 1300]]).pass).toBe(true);
  });

  it('passes a small circle drawn whole: its coverage is counted in bins no shorter than a pixel', async () => {
    const doc = logo(1400, 1400, [
      shape('square', 1, { kind: 'rect', x: 100, y: 100, width: 1200, height: 1200, rotation: 0 }, solid(200, 0, 0), 1),
      shape('dot', 2, { kind: 'circle', cx: 700, cy: 700, r: 20 }, solid(0, 0, 200), 2),
    ]);
    const labels = await drawLabels(doc, 1400, 1400);
    const report = checkRealGeometry(doc, labels);
    const dot = report.circles.find((c) => Math.abs(c.r - 20 * (1024 / 1200)) < 2)!;
    expect(dot.coverage).toBeGreaterThan(0.95);
    expect(dot.pass).toBe(true);
  });

  // Two shapes 230 px wide (196 px on the frame): one's top an arc of radius
  // 2,204 bowing 3 px (2.6 on the frame), one run that visibly bows; the
  // other's top flat. Two specks at the corners set the frame.
  const tops = (bowedTop: Segment[], flatTop: Segment[]) =>
    logo(1400, 1400, [
      shape('bowed', 1, { kind: 'path', fillRule: 'nonzero', contours: [{ start: { x: 300, y: 600 }, segments: [...bowedTop, line(530, 900), line(300, 900)], closed: true }] }, solid(200, 0, 0), 1),
      shape('flat', 2, { kind: 'path', fillRule: 'nonzero', contours: [{ start: { x: 700, y: 600 }, segments: [...flatTop, line(930, 900), line(700, 900)], closed: true }] }, solid(0, 0, 200), 2),
      shape('corner-a', 3, { kind: 'rect', x: 100, y: 100, width: 40, height: 40, rotation: 0 }, solid(0, 150, 0), 3),
      shape('corner-b', 4, { kind: 'rect', x: 1260, y: 1260, width: 40, height: 40, rotation: 0 }, solid(0, 150, 0), 4),
    ]);
  const arc = (x: number, y: number, r = 2204): Segment => ({ kind: 'arc', rx: r, ry: r, rotation: 0, largeArc: false, sweep: true, to: { x, y } });
  const cubic = (x: number, y: number): Segment => ({ kind: 'cubic', c1: { x: x - 153, y }, c2: { x: x - 77, y }, to: { x, y } });
  it.each([
    { name: 'the bowed top as one arc', bowed: [arc(530, 600)], flat: [line(930, 600)], pass: true, kinds: ['arc'], anchors: 0 },
    // Radius 1,400 bows 4 px on the frame: its middle lies over 2 px off the run's line, under 2 px off the run's own curve.
    { name: 'the bowed top as one arc bowing further', bowed: [arc(530, 600, 1400)], flat: [line(930, 600)], pass: true, kinds: ['arc'], anchors: 0 },
    { name: 'the bowed top as one line', bowed: [line(530, 600)], flat: [line(930, 600)], pass: true, kinds: ['line'], anchors: 0 },
    { name: 'the bowed top as two arcs', bowed: [arc(415, 597), arc(530, 600)], flat: [line(930, 600)], pass: false, kinds: ['arc'], anchors: 1 },
    { name: 'the flat top as one curve', bowed: [arc(530, 600)], flat: [cubic(930, 600)], pass: false, kinds: ['cubic'], anchors: 0, which: 'flat' },
  ])('$name: a run that visibly bows may be one curve or one line, a flat one only one line; one segment either way', async ({ bowed, flat, pass, kinds, anchors, which = 'bowed' }) => {
    const labels = await drawLabels(tops([arc(530, 600)], [line(930, 600)]), 1400, 1400);
    const report = checkRealGeometry(tops(bowed, flat), labels);
    // Each top's run: the level one starting at that top's left corner, on the frame.
    const f = frameFromLabels(labels);
    const top = (x: number) => {
      const c = logoToFrame(f, { x, y: 600 });
      return report.straightRuns.find((r) => Math.abs(Math.min(r.from.x, r.to.x) - c.x) < 8 && Math.abs(Math.min(r.from.y, r.to.y) - c.y) < 6 && Math.abs(r.from.y - r.to.y) < 4)!;
    };
    const bowedRun = top(300);
    const flatRun = top(700);
    expect(bowedRun.bow).toBeGreaterThanOrEqual(REAL_GEOMETRY.VISIBLE_BOW);
    expect(flatRun.bow).toBeLessThan(REAL_GEOMETRY.VISIBLE_BOW);
    const run = which === 'flat' ? flatRun : bowedRun;
    expect([run.pass, run.segmentKinds, run.anchorsInside]).toEqual([pass, kinds, anchors]);
    // The other top, drawn as one arc or one line, passes.
    expect((which === 'flat' ? bowedRun : flatRun).pass).toBe(true);
  });

  it('judges a thin strip along part of a large circle by its edges, as runs that bow, and keeps a thin ring with a small gap a circle', async () => {
    // On the frame (0.853 of the logo): a strip 2.5 px thick along 19 degrees
    // of a circle of radius 1,540, and a ring of radius 128, 2 px thick, open
    // 20 degrees (thicker, its outline on the frame lies over 2 px off its circle).
    const R = 1805;
    const half = 1.47;
    const ringHalf = 1.17;
    const at = (cx: number, cy: number, r: number, deg: number) => ({ x: cx + r * Math.cos((deg * Math.PI) / 180), y: cy + r * Math.sin((deg * Math.PI) / 180) });
    const big = (r: number, deg: number) => at(700, 600 + R, r, deg);
    const small = (r: number, deg: number) => at(300, 1100, r, deg);
    const arcTo = (r: number, p: Point, sweep: boolean, largeArc = false): Segment => ({ kind: 'arc', rx: r, ry: r, rotation: 0, largeArc, sweep, to: p });
    const doc = logo(1400, 1400, [
      shape('strip', 1, { kind: 'path', fillRule: 'nonzero', contours: [{ start: big(R + half, 260.5), segments: [arcTo(R + half, big(R + half, 279.5), true), line(big(R - half, 279.5).x, big(R - half, 279.5).y), arcTo(R - half, big(R - half, 260.5), false)], closed: true }] }, solid(200, 0, 0), 1),
      shape('ring', 2, { kind: 'path', fillRule: 'nonzero', contours: [{ start: small(150 + ringHalf, 10), segments: [arcTo(150 + ringHalf, small(150 + ringHalf, 350), true, true), line(small(150 - ringHalf, 350).x, small(150 - ringHalf, 350).y), arcTo(150 - ringHalf, small(150 - ringHalf, 10), false, true)], closed: true }] }, solid(0, 0, 200), 2),
      shape('corner-a', 3, { kind: 'rect', x: 100, y: 100, width: 40, height: 40, rotation: 0 }, solid(0, 150, 0), 3),
      shape('corner-b', 4, { kind: 'rect', x: 1260, y: 1260, width: 40, height: 40, rotation: 0 }, solid(0, 150, 0), 4),
    ]);
    const labels = await drawLabels(doc, 1400, 1400);
    const report = checkRealGeometry(doc, labels);
    // The ring is a circle; the strip isn't.
    expect(report.circles.map((c) => Math.round(c.r))).toEqual([128]);
    // The strip's long edges are runs that bow, each drawn by its own arc (the strip's short ends touch the end runs).
    const below = logoToFrame(frameFromLabels(labels), { x: 0, y: 700 }).y;
    const strip = report.straightRuns.filter((r) => Math.max(r.from.y, r.to.y) < below);
    expect(strip.length).toBeGreaterThanOrEqual(2);
    for (const r of strip) {
      expect(r.bow).toBeGreaterThanOrEqual(REAL_GEOMETRY.VISIBLE_BOW);
      expect(r.pass).toBe(true);
      expect(r.segmentKinds).toContain('arc');
    }
  });

  it('passes a circle drawn as four arcs and fails one drawn as eight', async () => {
    const doc = reference();
    const labels = await drawLabels(doc, 1400, 1400);
    const arcs = (n: number): Geometry => {
      const pts = Array.from({ length: n }, (_, k) => ({ x: 800 + 150 * Math.cos((2 * Math.PI * (k + 1)) / n), y: 250 + 150 * Math.sin((2 * Math.PI * (k + 1)) / n) }));
      return {
        kind: 'path',
        fillRule: 'nonzero',
        contours: [{ start: { x: 950, y: 250 }, segments: pts.map((to) => ({ kind: 'arc', rx: 150, ry: 150, rotation: 0, largeArc: false, sweep: true, to })), closed: true }],
      };
    };
    const four = structuredClone(doc);
    four.shapes[1]!.geometry = arcs(4);
    expect(checkRealGeometry(four, labels).pass).toBe(true);
    const eight = structuredClone(doc);
    eight.shapes[1]!.geometry = arcs(8);
    const report = checkRealGeometry(eight, labels);
    const dot = report.circles.find((c) => c.arcsPerShape === 8);
    expect(dot).toBeDefined();
    expect(dot!.pass).toBe(false);
    expect(checkRealGeometry(eight, labels, { limits: { MAX_ARCS: 8 } }).pass).toBe(true);
  });

  it('fails a circle drawn with cubic curves', async () => {
    const doc = reference();
    const labels = await drawLabels(doc, 1400, 1400);
    const k = 0.5523 * 150;
    const result = structuredClone(doc);
    result.shapes[1]!.geometry = {
      kind: 'path',
      fillRule: 'nonzero',
      contours: [
        {
          start: { x: 950, y: 250 },
          segments: [
            { kind: 'cubic', c1: { x: 950, y: 250 + k }, c2: { x: 800 + k, y: 400 }, to: { x: 800, y: 400 } },
            { kind: 'cubic', c1: { x: 800 - k, y: 400 }, c2: { x: 650, y: 250 + k }, to: { x: 650, y: 250 } },
            { kind: 'cubic', c1: { x: 650, y: 250 - k }, c2: { x: 800 - k, y: 100 }, to: { x: 800, y: 100 } },
            { kind: 'cubic', c1: { x: 800 + k, y: 100 }, c2: { x: 950, y: 250 - k }, to: { x: 950, y: 250 } },
          ],
          closed: true,
        },
      ],
    };
    const report = checkRealGeometry(result, labels);
    expect(report.circles.some((c) => !c.pass && c.drawnBy.includes('path/cubic'))).toBe(true);
    expect(report.pass).toBe(false);
  });
});
