import { describe, expect, it } from 'vitest';
import { along, checkFeatures, checkRealGeometry, countGeometryPoints, countPoints, fitLine, traceOutlines, type Geometry, type LabelLayer, type LogoDocument, type Point, type Segment } from '../src/index.ts';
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
    const runs = [
      { line: edge, t0: a, t1: cut },
      { line: edge, t0: cut, t1: b },
    ];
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
      return { line, t0: Math.min(...t), t1: Math.max(...t) };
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

  it('fails a straight side drawn as a curve', async () => {
    const doc = reference();
    const labels = await drawLabels(doc, 1400, 1400);
    const result = structuredClone(doc);
    result.shapes[0]!.geometry = {
      kind: 'path',
      fillRule: 'nonzero',
      contours: [
        {
          start: { x: 100, y: 100 },
          segments: [{ kind: 'cubic', c1: { x: 200, y: 100 }, c2: { x: 300, y: 100 }, to: { x: 400, y: 100 } }, line(400, 400), line(100, 400)],
          closed: true,
        },
      ],
    };
    const report = checkRealGeometry(result, labels);
    const failed = report.straightRuns.filter((r) => !r.pass);
    expect(failed).toHaveLength(1);
    expect(failed[0]!.segmentKinds).toEqual(['cubic']);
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
