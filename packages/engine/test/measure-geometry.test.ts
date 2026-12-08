import { describe, expect, it } from 'vitest';
import { CIRCLE, REAL_GEOMETRY, along, checkFeatures, frameFromLabels, logoToFrame, checkRealGeometry, countGeometryPoints, countPoints, fitLine, outlineCircle, roundParts, steadyBow, traceOutlines, type Geometry, type LabelLayer, type LogoDocument, type Point, type Segment } from '../src/index.ts';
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

  /** A rounded box's signed distance: centre (cx, cy), half sizes hw and hh. */
  const box = (x: number, y: number, cx: number, cy: number, hw: number, hh: number) => {
    const qx = Math.abs(x - cx) - hw;
    const qy = Math.abs(y - cy) - hh;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0);
  };
  /** Two signed distances joined by a round blend k wide. */
  const blend = (a: number, b: number, k: number) => {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - (h * h * k) / 4;
  };
  const deg = (a: number) => (a * 180) / Math.PI;
  // Shapes of a circle of radius r with its centre at (r + 20, r + 20), and how far round their round part goes
  // (degrees, from the shape's own geometry): none where the circle runs on into no other part.
  const disc = (r: number) => (x: number, y: number) => Math.hypot(x - r - 20, y - r - 20);
  const slot = (r: number, half: number, shift = 0) => (x: number, y: number) => y > r + 20 && y < 4 * r + 20 && Math.abs(x - r - 20 - shift) < half;
  const keyholeBlend = (r: number) => (x: number, y: number) => blend(disc(r)(x, y) - r, box(x, y, r + 20, 2.5 * r + 20, 0.4 * r, 1.5 * r), 0.3 * r);
  const shapes: { name: string; at?: number[]; size: (r: number) => [number, number]; inside: (r: number) => (x: number, y: number) => boolean; sweep: ((r: number) => number | [number, number]) | null; radius?: (r: number) => number }[] = [
    { name: 'a stadium, its sides tangent to its round ends', size: (r) => [6 * r + 80, 2 * r + 40], inside: (r) => (x, y) => box(x, y, 3 * r + 40, r + 20, 2 * r, 0) < r, sweep: null },
    {
      name: 'a stadium turned 17 degrees',
      size: (r) => [6 * r + 80, 4 * r + 80],
      inside: (r) => (x, y) => {
        const a = (17 * Math.PI) / 180;
        const [u, v] = [(x - 3 * r - 40) * Math.cos(a) + (y - 2 * r - 40) * Math.sin(a), -(x - 3 * r - 40) * Math.sin(a) + (y - 2 * r - 40) * Math.cos(a)];
        return box(u, v, 0, 0, 2 * r, 0) < r;
      },
      sweep: null,
    },
    { name: 'a bar with one round end', size: (r) => [6 * r + 80, 2 * r + 40], inside: (r) => (x, y) => (x < 3 * r + 40 ? Math.abs(y - r - 20) < r && x > 20 : Math.hypot(x - 3 * r - 40, y - r - 20) < r), sweep: null },
    { name: 'a half disc', size: (r) => [2 * r + 40, 2 * r + 40], inside: (r) => (x, y) => x > r + 20 && disc(r)(x, y) < r, sweep: null },
    { name: 'a disc, which is a whole circle', size: (r) => [2 * r + 40, 2 * r + 40], inside: (r) => (x, y) => disc(r)(x, y) < r, sweep: null },
    { name: 'a keyhole with sharp joins, its slot 0.8 r wide', size: (r) => [2 * r + 40, 5 * r + 40], inside: (r) => (x, y) => disc(r)(x, y) < r || slot(r, 0.4 * r)(x, y), sweep: () => 360 - 2 * deg(Math.asin(0.4)) },
    { name: 'a keyhole with a wide slot, 1.7 r', at: [50, 300], size: (r) => [2 * r + 40, 5 * r + 40], inside: (r) => (x, y) => disc(r)(x, y) < r || slot(r, 0.85 * r)(x, y), sweep: () => 360 - 2 * deg(Math.asin(0.85)) },
    { name: 'a keyhole with its slot off centre', size: (r) => [2 * r + 40, 5 * r + 40], inside: (r) => (x, y) => disc(r)(x, y) < r || slot(r, 0.35 * r, 0.3 * r)(x, y), sweep: () => 360 - deg(Math.asin(0.65)) - deg(Math.asin(0.05)) },
    // The blends take some of the circle, as far as the sharp keyhole's slot does or further.
    { name: 'a keyhole with rounded joins', size: (r) => [2 * r + 40, 5 * r + 40], inside: (r) => (x, y) => keyholeBlend(r)(x, y) < 0, sweep: () => [270, 313] },
    { name: 'a keyhole-shaped hole in a block', size: (r) => [2 * r + 80, 5 * r + 80], inside: (r) => (x, y) => x > 10 && y > 10 && x < 2 * r + 70 && y < 5 * r + 70 && !(keyholeBlend(r)(x, y) < 0), sweep: () => [270, 313] },
    { name: 'a lollipop, its stick 0.16 r wide (4 px at least)', size: (r) => [2 * r + 40, 5 * r + 40], inside: (r) => (x, y) => disc(r)(x, y) < r || slot(r, Math.max(2, 0.08 * r))(x, y), sweep: (r) => 360 - 2 * deg(Math.asin(Math.max(2, 0.08 * r) / r)) },
    {
      name: 'a map pin, its sides tangent to the circle and meeting at 50 degrees',
      size: (r) => [2 * r + 40, Math.ceil(r + r / Math.sin((25 * Math.PI) / 180)) + 60],
      inside: (r) => (x, y) => {
        const half = (25 * Math.PI) / 180;
        const [px, py] = [x - r - 20, y - r - 20];
        if (Math.hypot(px, py) < r) return true;
        return py >= r * Math.sin(half) && py <= r / Math.sin(half) && Math.abs(px) < (r / Math.sin(half) - py) * Math.tan(half);
      },
      sweep: () => 230,
    },
    // Its outer edge is cut inward, so it has none; its inner edge (radius 0.6 r) runs on into the cut: at radius 10, 6 px, too small to be a circle.
    {
      name: 'a letter C, 60 degrees open',
      size: (r) => [2 * r + 40, 2 * r + 40],
      inside: (r) => (x, y) => disc(r)(x, y) < r && disc(r)(x, y) > 0.6 * r && Math.abs(Math.atan2(y - r - 20, x - r - 20)) > Math.PI / 6,
      sweep: (r) => (0.6 * r >= CIRCLE.MIN_RADIUS ? 300 : NaN),
      radius: (r) => 0.6 * r,
    },
    // Its cut is shorter than a stretch a round part is grown from.
    ...[8, 10].map((t) => ({
      name: `a thin letter C, its ring ${t} px thick`,
      at: [40, 100],
      size: (r: number): [number, number] => [2 * r + 40, 2 * r + 40],
      inside: (r: number) => (x: number, y: number) => disc(r)(x, y) < r && disc(r)(x, y) > r - t && Math.abs(Math.atan2(y - r - 20, x - r - 20)) > Math.PI / 6,
      sweep: () => 300,
      radius: (r: number) => r - t,
    })),
  ];
  const nearRound: { name: string; size: number; inside: (x: number, y: number) => boolean }[] = [
    { name: 'an oval 1% longer than wide, radius 545', size: 1200, inside: (x, y) => ((x - 600) / 550.5) ** 2 + ((y - 600) / 545) ** 2 < 1 },
    { name: 'a ring 1% out of round, radii 545 and 505', size: 1200, inside: (x, y) => ((x - 600) / 550) ** 2 + ((y - 600) / 545) ** 2 < 1 && ((x - 600) / 509) ** 2 + ((y - 600) / 503) ** 2 > 1 },
    { name: 'a disc of radius 300 2 px out of round, with a 1 px three-lobed wobble', size: 700, inside: (x, y) => { const a = Math.atan2(y - 350, x - 350); return Math.hypot(x - 350, y - 350) < 300 + 2 * Math.cos(2 * a + 0.4) + Math.sin(3 * a); } },
  ];
  it.each([
    ...shapes.flatMap((s) => (s.at ?? [10, 50, 300]).map((r) => ({ name: `${s.name}, radius ${r}`, r, size: s.size(r), inside: s.inside(r), sweep: s.sweep?.(r) ?? null, radius: s.radius?.(r) ?? r }))),
    // Out of round, not running on into another part: drawn as the image draws it, and offered as one circle (suggest/round.ts).
    ...nearRound.map((s) => ({ name: s.name, r: 300, size: [s.size, s.size] as [number, number], inside: s.inside, sweep: null, radius: 0 })),
  ])('finds the round part of $name where the circle runs on into another part, and how far round it goes', ({ r, size: [w, h], inside, sweep, radius }) => {
    const parts = outlines(w, h, inside).flatMap((o) => roundParts(o));
    if (sweep === null || Number.isNaN(sweep)) {
      expect(parts).toEqual([]);
      return;
    }
    expect(parts).toHaveLength(1);
    const part = parts[0]!;
    // At radius 10, a pixel's step moves the circle fitted by half a pixel.
    expect(Math.abs(part.r - radius)).toBeLessThan(r < 50 ? 1 : 0.5);
    // Each end within TOLERANCE of arc of where the shape's geometry puts it (2 degrees at least).
    const slack = Math.max(2, deg((2 * CIRCLE.TOLERANCE) / radius));
    const [lo, hi] = Array.isArray(sweep) ? sweep : [sweep - slack, sweep + slack];
    expect(deg(Math.abs(part.turn))).toBeGreaterThanOrEqual(lo);
    expect(deg(Math.abs(part.turn))).toBeLessThanOrEqual(hi);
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

  // A slab's flat top and its corner at the top right, each as the original draws it and as a result draws it. Its flat top turns
  // down 12° at x = 900, where past the corner the next side stays within the band for about 2 / sin 12° px, so the search
  // reports the top's run ending that far past it; or it rounds down into the right side by a quarter circle of radius 60 from
  // x = 1240, which stays within the band for about 17 px, a curve drawing it leaving the run along it.
  const slope = line(1300, 600 + 400 * Math.tan((12 * Math.PI) / 180));
  const round = (h: number): Segment => ({ kind: 'cubic', c1: { x: 1240 + h, y: 600 }, c2: { x: 1300, y: 660 - h }, to: { x: 1300, y: 660 } });
  const quarter: Segment = { kind: 'arc', rx: 60, ry: 60, rotation: 0, largeArc: false, sweep: true, to: { x: 1300, y: 660 } };
  it.each([
    ['passes a run ending at a corner that turns 12°, drawn where the drawing has it', [line(900, 600), slope], [line(900, 600), slope], true],
    ['fails a run drawn as a long line and a short piece almost in line with it at its end', [line(900, 600), slope], [line(870, 600), line(900, 601.5), slope], false],
    ['fails a run whose corner is drawn short of where the edge turns', [line(900, 600), slope], [line(885, 600), slope], false],
    ['passes a run ending where a rounded corner leaves it, the corner drawn as its arc', [line(1240, 600), quarter], [line(1240, 600), quarter], true],
    // Handles of 30 px, where a quarter circle's are 33.1: up to 1.7 px inside the arc in its middle, about half a pixel where the run
    // ends, so it leaves the run's band a little before the arc does.
    ['passes it with the rounded corner drawn as a curve a little inside its arc', [line(1240, 600), quarter], [line(1240, 600), round(30)], true],
    // Handles of 27 px: up to 3.3 px inside the arc, leaving the run's band before the arc does.
    ['fails it with the rounded corner drawn as a curve cutting across it, short of where the edge turns', [line(1240, 600), quarter], [line(1240, 600), round(27)], false],
  ])('%s', async (_, original, top, pass) => {
    const slab = (segments: Segment[]): Geometry => ({
      kind: 'path',
      fillRule: 'nonzero',
      contours: [{ start: { x: 100, y: 600 }, segments: [...segments, line(1300, 900), line(100, 900)], closed: true }],
    });
    const doc = logo(1400, 1400, [shape('slab', 1, slab(original), solid(200, 0, 0), 1)]);
    const labels = await drawLabels(doc, 1400, 1400);
    const result = structuredClone(doc);
    result.shapes[0]!.geometry = slab(top);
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

  it("checks a circle's round part that runs on into another part on its own stretch: passes drawn as one arc, fails drawn with curves", async () => {
    // A keyhole: a circle of radius 300 with a slot 240 px wide running down from it, sharp where they join.
    const [cx, cy, r, half] = [700, 450, 300, 120];
    const join = cy + Math.sqrt(r * r - half * half);
    const sides = [line(cx - half, 1300), line(cx + half, 1300)];
    const asArc: Segment = { kind: 'arc', rx: r, ry: r, rotation: 0, largeArc: true, sweep: false, to: { x: cx - half, y: join } };
    // The same round part as four cubic curves, each within a fraction of a pixel of the circle.
    const a0 = Math.atan2(join - cy, half);
    const a1 = Math.PI - a0 - 2 * Math.PI;
    const at = (a: number) => ({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    const asCubics: Segment[] = [1, 2, 3, 4].map((k) => {
      const [s, e] = [a0 + ((a1 - a0) * (k - 1)) / 4, a0 + ((a1 - a0) * k) / 4];
      const t = ((4 / 3) * Math.tan((e - s) / 4)) * r;
      const [p, q] = [at(s), at(e)];
      return { kind: 'cubic', c1: { x: p.x - t * Math.sin(s), y: p.y + t * Math.cos(s) }, c2: { x: q.x + t * Math.sin(e), y: q.y - t * Math.cos(e) }, to: q };
    });
    const keyhole = (round: Segment[]) =>
      logo(1400, 1400, [shape('keyhole', 1, { kind: 'path', fillRule: 'nonzero', contours: [{ start: at(a0), segments: [...round, ...sides], closed: true }] }, solid(200, 0, 0), 1)]);
    const labels = await drawLabels(keyhole([asArc]), 1400, 1400);
    const round = checkRealGeometry(keyhole([asArc]), labels);
    expect(round.circles).toHaveLength(1);
    // The slot takes 2 asin(120 / 300) = 47 degrees of the circle.
    expect(Math.abs(round.circles[0]!.sweep - 312.8)).toBeLessThan(2);
    expect(round.circles[0]).toMatchObject({ drawnBy: ['path/arc'], arcsPerShape: 1, pass: true });
    expect(round.pass).toBe(true);
    const curved = checkRealGeometry(keyhole(asCubics), labels);
    expect(curved.circles[0]).toMatchObject({ drawnBy: ['path/cubic'], pass: false });
    expect(curved.straightRuns.every((s) => s.pass)).toBe(true);
  });

  it('checks a circle other parts cut into arcs on its arcs: passes drawn with an arc each, fails drawn with lines, off one circle, or past four arcs to the shape', async () => {
    // A round window: a disc of radius 500, its inner circle of radius 400 cut by a cross 80 px wide into four
    // openings. Each runs from its corner out along one arm to the circle, round it, and back along the other.
    const [cx, cy, R, r, h] = [700, 700, 500, 400, 40];
    const pt = (rad: number, a: number): Point => ({ x: cx + rad * Math.cos(a), y: cy + rad * Math.sin(a) });
    const off = Math.asin(h / r);
    const disc = (rad: number): Segment[] => [0, 1].map((k) => ({ kind: 'arc', rx: rad, ry: rad, rotation: 0, largeArc: false, sweep: true, to: pt(rad, Math.PI * (1 - k)) }));
    // How an opening's round side is drawn, from angle a0 to a1 on a circle of radius rad.
    type Round = (rad: number, a0: number, a1: number) => Segment[];
    const arcs =
      (n: number): Round =>
      (rad, a0, a1) =>
        Array.from({ length: n }, (_, k) => ({ kind: 'arc', rx: rad, ry: rad, rotation: 0, largeArc: false, sweep: true, to: pt(rad, a0 + ((a1 - a0) * (k + 1)) / n) }));
    const lineTo = (p: Point): Segment => ({ kind: 'line', to: p });
    const lines: Round = (rad, a0, a1) => Array.from({ length: 6 }, (_, k) => lineTo(pt(rad, a0 + ((a1 - a0) * (k + 1)) / 6)));
    const window = (round: Round, firstOut = 0): LogoDocument => {
      const openings = [0, 1, 2, 3].map((q) => {
        const rad = r + (q === 0 ? firstOut : 0);
        const [a0, a1] = [(q * Math.PI) / 2 + Math.asin(h / rad), ((q + 1) * Math.PI) / 2 - Math.asin(h / rad)];
        return { start: pt(h * Math.SQRT2, ((q + 0.5) * Math.PI) / 2), segments: [lineTo(pt(rad, a0)), ...round(rad, a0, a1)], closed: true };
      });
      return logo(1400, 1400, [shape('window', 1, { kind: 'path', fillRule: 'evenodd', contours: [{ start: pt(R, 0), segments: disc(R), closed: true }, ...openings] }, solid(0, 120, 60), 1)]);
    };
    const labels = await drawLabels(window(arcs(1)), 1400, 1400);
    const f = frameFromLabels(labels);
    const centre = logoToFrame(f, { x: cx, y: cy });
    const cut = { cx: centre.x, cy: centre.y, r: r * f.scale, max: 0, arcs: [0, 1, 2, 3].map((q) => ({ start: (q * Math.PI) / 2 + off, turn: Math.PI / 2 - 2 * off })) };
    const check = (doc: LogoDocument) => checkFeatures(doc, labels, { runs: [], circles: [cut] }).circles[0]!;
    const drawn = check(window(arcs(1)));
    expect(drawn).toMatchObject({ drawnBy: ['path/arc'], arcsPerShape: 4, pass: true });
    expect(drawn.sweep).toBeCloseTo(4 * (90 - (2 * off * 180) / Math.PI), 6);
    // Two arcs to each opening: eight to the shape for one circle, though no opening has more than two.
    expect(check(window(arcs(2)))).toMatchObject({ arcsPerShape: 8, pass: false });
    expect(check(window(lines))).toMatchObject({ drawnBy: ['path/line'], pass: false });
    // One opening's arc on a circle 4 px larger: the other three are not the whole circle.
    const apart = check(window(arcs(1), 4));
    expect(apart).toMatchObject({ drawnBy: ['path/arc'], pass: false });
    expect(apart.coverage).toBeLessThan(0.8);
  });

  it("passes a circle a square's straight side touches, the side drawn as the run's one line along it, and still fails a short line drawn along the circle", async () => {
    // A disc of radius 480, and a square 120 px across whose right side touches it at its middle: within the band of
    // the circle for more than half its length, as a straight side touching a circle that size is.
    const doc = logo(1400, 1400, [
      shape('disc', 1, { kind: 'circle', cx: 800, cy: 700, r: 480 }, solid(0, 0, 200), 1),
      shape('square', 2, { kind: 'rect', x: 200, y: 640, width: 120, height: 120, rotation: 0 }, solid(200, 0, 0), 2),
    ]);
    const labels = await drawLabels(doc, 1400, 1400);
    const report = checkRealGeometry(doc, labels);
    expect(report.circles).toHaveLength(1);
    expect(report.straightRuns.some((r) => Math.abs(r.from.x - r.to.x) < 2 && r.length > 80)).toBe(true);
    expect(report.pass).toBe(true);
    expect(report.circles[0]!.drawnBy).toEqual(['circle/arc']);
    // The disc drawn with a short line where the square touches it: that line draws no straight run, so it draws the circle.
    const stub = structuredClone(doc);
    const at = (a: number) => ({ x: 800 + 480 * Math.cos(a), y: 700 + 480 * Math.sin(a) });
    const [a0, a1] = [Math.PI - 0.01, Math.PI + 0.01];
    stub.shapes[0]!.geometry = {
      kind: 'path',
      fillRule: 'nonzero',
      contours: [{ start: at(a1), segments: [{ kind: 'arc', rx: 480, ry: 480, rotation: 0, largeArc: true, sweep: true, to: at(a0) }, { kind: 'line', to: at(a1) }], closed: true }],
    };
    const stubbed = checkRealGeometry(stub, labels);
    expect(stubbed.circles[0]!.drawnBy).toContain('path/line');
    expect(stubbed.circles[0]!.pass).toBe(false);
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
