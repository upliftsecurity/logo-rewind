// Finding suggestions (#7, pull request 4) on hand-made label maps: each kind
// found where shapes are nearly so, with what it would change and how far
// off it is said, and not where the relationship holds already or is far
// from holding; lettering left out; conflicting suggestions marked both ways,
// the second refused once the first is accepted; and what is found staying
// as it is when one is accepted.
import { describe, expect, it } from 'vitest';
import {
  ID_PATTERN,
  SolveError,
  acceptSuggestion,
  arcToCenter,
  documentToSvg,
  findSuggestions,
  fitShapes,
  shapeBounds,
  solveAndStack,
  solveShapes,
  typedToPath,
  type LabelLayer,
  type LogoDocument,
  type Point,
  type Segment,
  type Shape,
  type Suggestion,
} from '../src/index.ts';
import { cannotHold, markConflicts } from '../src/suggest/conflicts.ts';
import { fitView } from '../src/suggest/view.ts';

/** Label maps 1100 px square: the label contract wants at least 1000 px across the logo. */
const SIZE = 1100;
/** Each map's long bar along its foot (label 9), so the logo is wide enough to measure straight runs and circles on. */
const BAR = 9;

function labelMap(at: (x: number, y: number) => number): LabelLayer {
  const data = new Uint16Array(SIZE * SIZE);
  const bar = (x: number, y: number) => x >= 30 && x < 1070 && y >= 1030 && y < 1090;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) data[y * SIZE + x] = bar(x + 0.5, y + 0.5) ? BAR : at(x + 0.5, y + 0.5);
  return { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: SIZE, height: SIZE }, width: SIZE, height: SIZE, data };
}

const black = { kind: 'solid' as const, color: { r: 0, g: 0, b: 0 }, opacity: 1 };

/** A traced document over the map, fitted: one shape per label, painted in label order; `lettering` labels flagged so. */
function fitted(layer: LabelLayer, lettering: number[] = []): LogoDocument {
  const labels = [...new Set(layer.data)].filter((l) => l !== 0).sort((a, b) => a - b);
  const shapes: Shape[] = labels.map((l) => ({ id: `shape-${l}`, order: l, geometry: { kind: 'rect', x: 0, y: 0, width: 10, height: 10, rotation: 0 }, paint: black, flat: black, labelId: l }));
  const doc = fitShapes({ version: 'traced', width: SIZE, height: SIZE, background: { r: 255, g: 255, b: 255 }, layers: [layer], gradients: [], shapes, regions: [] });
  return { ...doc, version: 'fitted', regions: lettering.length ? [{ id: 'lettering-1', flags: ['lettering'], shapeIds: lettering.map((l) => `shape-${l}`), labelIds: lettering }] : [] };
}

/** Whether (x, y) lies inside a polygon. */
function inPolygon(pts: [number, number][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]!;
    const [xj, yj] = pts[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const kinds = (s: Suggestion) => s.constraints.map((c) => c.kind);

/** Every segment of a shape's outline, with where it starts. */
function segmentsOf(doc: LogoDocument, label: number): { from: Point; seg: Segment }[] {
  return typedToPath(doc.shapes.find((s) => s.labelId === label)!.geometry).contours.flatMap((c) => {
    let at = c.start;
    return c.segments.map((seg) => {
      const from = at;
      at = seg.to;
      return { from, seg };
    });
  });
}
const withKind = (fs: Suggestion[], kind: string) => fs.filter((s) => kinds(s).includes(kind as never));

// ---------------------------------------------------------------------------

describe('symmetry', { timeout: 120_000 }, () => {
  // Two quadrilaterals, mirror images across x = 550 but one corner 6 px off; and a kite, symmetric with itself, one corner 4 px off.
  const left: [number, number][] = [[150, 200], [450, 260], [430, 520], [180, 470]];
  const right: [number, number][] = left.map(([x, y], i) => [1100 - x + (i === 2 ? 6 : 0), y]);
  const kite: [number, number][] = [[550, 600], [700, 760], [554, 1000], [400, 760]];
  const doc = fitted(labelMap((x, y) => (inPolygon(left, x, y) ? 1 : inPolygon(right, x, y) ? 2 : inPolygon(kite, x, y) ? 3 : 0)));
  const fs = findSuggestions(doc);

  it('finds two shapes that mirror each other, and says how far off they are', () => {
    const pair = withKind(fs, 'mirror').find((s) => s.shapes.join() === '1,2')!;
    expect(pair).toBeDefined();
    expect(pair.constraints).toEqual([{ kind: 'mirror', axis: 'vertical', shapes: [[[1], [2]]] }]);
    expect(pair.description).toMatch(/^Shapes 1 and 2 mirror each other across a vertical line, to within \d+(\.\d)? px: make them exact mirror images\?$/);
    expect(pair.off).toBeGreaterThan(2);
    expect(pair.off).toBeLessThan(10);
    expect(pair.label).toBe('Made shapes 1 and 2 mirror images');
  });

  it('finds a shape symmetric with itself, with every mirror it has', () => {
    const self = withKind(fs, 'mirror').find((s) => s.shapes.join() === '3')!;
    expect(self.constraints).toEqual([{ kind: 'mirror', axis: 'vertical', shapes: [[[3]]] }]);
    expect(self.description).toMatch(/^Shape 3 is symmetric across a vertical line/);
  });

  it('finds nothing where shapes are far from symmetric', () => {
    // The quadrilaterals aren't the same under a half turn, nor symmetric each on its own.
    expect(fs.filter((s) => s.constraints.some((c) => c.kind === 'turn'))).toEqual([]);
    expect(withKind(fs, 'mirror').filter((s) => s.shapes.join() === '1' || s.shapes.join() === '2')).toEqual([]);
  });

  it('finds shapes a half turn maps onto each other', () => {
    const a: [number, number][] = [[200, 300], [500, 330], [470, 500]];
    const b: [number, number][] = a.map(([x, y], i) => [1100 - x, 1100 - y + (i === 1 ? 5 : 0)]);
    const turned = findSuggestions(fitted(labelMap((x, y) => (inPolygon(a, x, y) ? 1 : inPolygon(b, x, y) ? 2 : 0))));
    const t = turned.find((s) => s.constraints.some((c) => c.kind === 'turn'))!;
    expect(t.constraints).toEqual([{ kind: 'turn', angle: 180, shapes: [[[1], [2]]] }]);
    expect(t.description).toMatch(/^Shapes 1 and 2 are the same under a half turn, to within/);
  });
});

describe('lines', { timeout: 120_000 }, () => {
  // A quadrilateral whose left side leans 1° off vertical; and two rectangles, upright, one 1 px lower than the other.
  const lean = Math.tan(Math.PI / 180) * 500;
  const quad: [number, number][] = [[100, 100], [400, 100], [400, 600], [100 + lean, 600]];
  const rect = (x: number, y: number) => (x >= 500 && x < 700 && y >= 700 && y < 900 ? 2 : x >= 800 && x < 1000 && y >= 701 && y < 901 ? 3 : 0);
  const fs = findSuggestions(fitted(labelMap((x, y) => (inPolygon(quad, x, y) ? 1 : rect(x, y)))));
  const lines = fs.filter((s) => s.kind === 'lines');

  it('finds lines nearly vertical, and makes them vertical', () => {
    const v = lines.find((s) => s.id === 'direction-90')!;
    expect(v.shapes).toEqual([1]);
    expect(v.constraints).toEqual([{ kind: 'direction', angle: 90, pieces: [expect.objectContaining({ labels: [0, 1] })] }]);
    expect(v.description).toBe('An edge of shape 1 runs within 1.0° of vertical: make it vertical?');
    expect(v.label).toBe('Made an edge vertical');
  });

  it('finds level lines nearly in line, and makes them one line', () => {
    const h = lines.find((s) => s.id === 'direction-0')!;
    expect(h.shapes).toEqual([2, 3]);
    // The tops in line, and the bottoms: each a line, the four level.
    expect(h.constraints.map((c) => c.kind).sort()).toEqual(['direction', 'line', 'line']);
    expect(h.description).toBe('4 edges of shapes 2 and 3 run less than 0.1° off horizontal, in 2 groups nearly in line: make them horizontal, each group one straight line?');
  });

  it('leaves out lines that run exactly so already', () => {
    // The rectangles' sides are upright: only the quadrilateral's leaning side is made vertical.
    expect(lines.find((s) => s.id === 'direction-90')!.shapes).toEqual([1]);
  });
});

describe('circles, radii and centres', { timeout: 120_000 }, () => {
  // Two discs of radius 120 and 122; a ring whose hole is 1 px off its centre; a disc of radius 60.
  const inDisc = (x: number, y: number, cx: number, cy: number, r: number) => (x - cx) ** 2 + (y - cy) ** 2 < r * r;
  const discs = fitted(
    labelMap((x, y) =>
      inDisc(x, y, 250, 250, 120) ? 1 : inDisc(x, y, 600, 250, 122) ? 2 : inDisc(x, y, 300, 750, 200) && !inDisc(x, y, 301, 750, 90) ? 3 : inDisc(x, y, 850, 800, 60) ? 4 : 0,
    ),
  );
  const fs = findSuggestions(discs);

  it('finds arcs and circles of nearly one radius', () => {
    const r = withKind(fs, 'radius');
    expect(r.map((s) => s.shapes)).toEqual([[1, 2]]);
    expect(r[0]!.description).toMatch(/^2 arcs of shapes 1 and 2 differ by (1|2)% in radius: make them one radius\?$/);
  });

  it('finds circles of nearly one centre', () => {
    const c = withKind(fs, 'centre');
    expect(c.map((s) => s.shapes)).toEqual([[3]]);
    expect(c[0]!.description).toMatch(/^2 circles of shape 3 have centres 1\.\d px apart: give them one centre\?$/);
  });

  it('makes a band’s curves either side arcs of two circles of one centre, the band keeping its width', () => {
    // A band 22 px wide round an oval 8 px longer than high, broken at the upper right and the lower left: drawn as curves.
    const oval = (x: number, y: number) => {
      const a = Math.atan2(y - 500, x - 550);
      const d = Math.hypot(x - 550, y - 500);
      const r = 330 + 4 * Math.cos(2 * a);
      return d < r && d >= r - 22 && Math.abs(Math.sin(a - Math.PI / 4)) >= 0.12;
    };
    const doc = fitted(labelMap((x, y) => (oval(x, y) ? 1 : 0)));
    const c = findSuggestions(doc).filter((s) => s.id.startsWith('circle-'));
    expect(c).toHaveLength(1);
    expect(kinds(c[0]!)).toEqual(['circle', 'circle', 'width']);
    expect(c[0]!.description).toMatch(/^4 curves of shape 1, either side of its band, lie within \d\.\d px of two circles of one centre: make them arcs of them, the band keeping its width\?$/);
    // Accepted, the band's sides are arcs of one centre, the band's width apart.
    const arcs = segmentsOf(solveAndStack(doc, [c[0]!]).cut, 1).flatMap((s) => (s.seg.kind === 'arc' ? [arcToCenter(s.from, s.seg)!] : []));
    expect(arcs).toHaveLength(4);
    for (const a of arcs) expect(Math.hypot(a.cx - arcs[0]!.cx, a.cy - arcs[0]!.cy)).toBeLessThan(1e-4);
    const radii = [...new Set(arcs.map((a) => a.rx.toFixed(6)))].map(Number).sort((a, b) => a - b);
    expect(radii).toHaveLength(2);
    expect(radii[1]! - radii[0]!).toBeGreaterThan(21);
    expect(radii[1]! - radii[0]!).toBeLessThan(23);
    expect(c[0]!.id).toMatch(ID_PATTERN);
    expect(c[0]!.id).toMatch(/^circle-\d+_\d+-/);
  });

  it('gives each an id a document can keep, the places it names joined without commas, so it can be written as SVG accepted', () => {
    for (const s of fs) expect(s.id).toMatch(ID_PATTERN);
    const radius = withKind(fs, 'radius')[0]!;
    expect(radius.id).toMatch(/^radius-\d+_\d+-\d+_\d+$/);
    expect(withKind(fs, 'centre')[0]!.id).toMatch(/^centre-\d+_\d+-\d+_\d+$/);
    expect(documentToSvg(acceptSuggestion(discs, radius))).toContain(radius.id);
  });
});

describe('corners and widths', { timeout: 120_000 }, () => {
  // Two bars, 40 and 42 px wide, each a band between its two long sides; and a square whose corners are rounded with
  // quarter-ellipses (drawn as curves), two 30 by 24 px, two 34 by 28.
  const bar = (x: number, y: number) => (x >= 100 && x < 140 && y >= 100 && y < 700 ? 1 : x >= 250 && x < 292 && y >= 100 && y < 700 ? 2 : 0);
  const rounded = (x: number, y: number) => {
    if (x < 450 || x >= 1000 || y < 150 || y >= 700) return false;
    const corner = (cx: number, cy: number, rx: number, ry: number, sx: number, sy: number) => {
      const dx = (x - cx) * sx;
      const dy = (y - cy) * sy;
      return dx > 0 && dy > 0 && (dx / rx) ** 2 + (dy / ry) ** 2 > 1;
    };
    return !(corner(480, 174, 30, 24, -1, -1) || corner(970, 174, 30, 24, 1, -1) || corner(966, 672, 34, 28, 1, 1) || corner(484, 672, 34, 28, -1, 1));
  };
  const fs = findSuggestions(fitted(labelMap((x, y) => bar(x, y) || (rounded(x, y) ? 3 : 0))));

  it('finds bands of nearly one width', () => {
    const w = fs.filter((s) => s.id.startsWith('band-'));
    expect(w.map((s) => s.shapes)).toEqual([[1, 2]]);
    expect(w[0]!.constraints).toHaveLength(1);
    expect(w[0]!.constraints[0]!.kind).toBe('width');
    expect(w[0]!.description).toMatch(/^2 bands of shapes 1 and 2 are \d+ px to \d+ px wide: make them one width\?$/);
  });

  it('finds rounded corners drawn as curves, and makes them arcs of one radius', () => {
    const c = withKind(fs, 'corner');
    expect(c.map((s) => s.shapes)).toEqual([[3]]);
    expect(c[0]!.constraints[0]!.kind === 'corner' && c[0]!.constraints[0]!.pieces).toHaveLength(4);
    expect(c[0]!.description).toMatch(/^4 rounded corners of shape 3 differ by \d+% in radius: make them arcs of one radius\?$/);
  });

  it('gives each an id a document can keep, the places it names joined without commas', () => {
    for (const s of fs) expect(s.id).toMatch(ID_PATTERN);
    expect(withKind(fs, 'corner')[0]!.id).toMatch(/^corner-\d+_\d+-\d+_\d+-/);
    expect(fs.find((s) => s.id.startsWith('band-'))!.id).toMatch(/^band-\d+_\d+-/);
  });
});

describe('placement', { timeout: 120_000 }, () => {
  it('finds a mark nearly centred over its lettering, and centres it on a round shape’s centre', () => {
    // A ring (two circles about one centre) 12 px right of the middle of a line of "lettering": three blocks.
    const ring = (x: number, y: number) => (x - 562) ** 2 + (y - 300) ** 2 < 150 ** 2 && (x - 562) ** 2 + (y - 300) ** 2 >= 100 ** 2;
    const letters = (x: number, y: number) => (y >= 600 && y < 700 && ((x >= 200 && x < 400) || (x >= 450 && x < 650) || (x >= 700 && x < 900)) ? 2 : 0);
    const doc = fitted(labelMap((x, y) => (ring(x, y) ? 1 : letters(x, y))), [2, BAR]);
    const c = findSuggestions(doc).filter((s) => kinds(s).includes('centred'));
    expect(c).toHaveLength(1);
    expect(c[0]!.constraints).toEqual([{ kind: 'centred', axis: 'vertical', shapes: [1], onto: [2, BAR], pieces: [expect.objectContaining({ labels: [0, 1] })] }]);
    expect(c[0]!.description).toBe("Shape 1 sits 12 px off centre over the lettering, judged by shape 1's centre: centre it over the lettering?");
  });

  it('finds a round shape nearly centred in the one round it, and centres it there, with the mark centred on its lettering too', () => {
    // A ring, a dot in its hole 3 px right of and 2 px below its middle, and lettering under them, the mark 12 px right of its middle.
    const r2 = (x: number, y: number, cx: number, cy: number) => (x - cx) ** 2 + (y - cy) ** 2;
    const at = (x: number, y: number) => (r2(x, y, 562, 300) < 150 ** 2 && r2(x, y, 562, 300) >= 100 ** 2 ? 1 : r2(x, y, 565, 302) < 40 ** 2 ? 3 : y >= 600 && y < 700 && ((x >= 200 && x < 400) || (x >= 450 && x < 650) || (x >= 700 && x < 900)) ? 2 : 0);
    const doc = fitted(labelMap(at), [2, BAR]);
    const fs = findSuggestions(doc);
    const inRing = fs.find((s) => s.id.startsWith('centred-in-'))!;
    expect(inRing.constraints).toEqual([
      { kind: 'centred', axis: 'vertical', shapes: [3], onto: [1], pieces: [expect.objectContaining({ labels: [0, 3] })] },
      { kind: 'centred', axis: 'horizontal', shapes: [3], onto: [1], pieces: [expect.objectContaining({ labels: [0, 3] })] },
    ]);
    expect(inRing.description).toBe('Shape 3 sits 3.6 px off the middle of shape 1: centre it in shape 1?');
    const over = fs.find((s) => s.id.startsWith('centred-1'))!;
    expect(over.constraints).toEqual([{ kind: 'centred', axis: 'vertical', shapes: [1, 3], onto: [2, BAR], pieces: [expect.objectContaining({ labels: [0, 1] })] }]);
    // One centring inside the other: the dot centred in the ring first, then both over the lettering.
    expect(inRing.conflicts).toEqual([]);
    const s = solveAndStack(doc, [inRing, over]);
    const box = (l: number) => shapeBounds(s.cut.shapes.find((sh) => sh.labelId === l)!.geometry)!;
    const mid = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    expect(Math.abs(mid(box(3)).x - mid(box(1)).x)).toBeLessThan(1e-9);
    expect(Math.abs(mid(box(3)).y - mid(box(1)).y)).toBeLessThan(1e-9);
    expect(Math.abs(mid(box(1)).x - (box(2).x + box(2).width / 2))).toBeLessThan(1e-9);
    // Not inside each other, two centrings along one line still can't hold.
    expect(() => solveShapes(doc, [{ id: 'x', label: 'x', constraints: [{ kind: 'centred', axis: 'vertical', shapes: [3], onto: [2] }, { kind: 'centred', axis: 'vertical', shapes: [1, 3], onto: [2] }] }])).toThrow(/two ways/);
  });

  it('finds a missing gap: a band in front of a bar with a gap above and none below, where it has both elsewhere', () => {
    // Shape 1, two bars joined at the foot; shape 2, a band in front of both, a 15 px gap either side of it at the left bar, above only at the right.
    const bars = (x: number, y: number) => ((x >= 300 && x < 360) || (x >= 700 && x < 760) || (y >= 860 && y < 900 && x >= 300 && x < 760)) && y >= 100 && y < 900;
    const band = (x: number, y: number) => x >= 50 && x < 1060 && y >= 480 && y < 510;
    const gaps = (x: number, y: number) => (y >= 465 && y < 480) || (x < 500 && y >= 510 && y < 525);
    const doc = fitted(labelMap((x, y) => (band(x, y) ? 2 : bars(x, y) && !gaps(x, y) ? 1 : 0)));
    const g = withKind(findSuggestions(doc), 'missing-gap');
    expect(g).toHaveLength(1);
    const [c] = g[0]!.constraints;
    expect(c).toMatchObject({ kind: 'missing-gap', front: 2, behind: 1 });
    expect(c!.kind === 'missing-gap' && c!.pieces.map((p) => p.labels)).toEqual([[0, 1], [0, 2]]);
    expect(c!.kind === 'missing-gap' && Math.abs(c!.pieces[0].at.x - 730)).toBeLessThan(31);
    // It cuts the gap.
    expect(() => acceptSuggestion(doc, g[0]!)).not.toThrow();
  });
});

describe('lettering', { timeout: 120_000 }, () => {
  it('is in no suggestion: its shapes nearly mirror each other and lean off vertical, and nothing is found on them', () => {
    const lean = Math.tan(Math.PI / 180) * 400;
    const a: [number, number][] = [[150, 200], [450, 200], [450, 600], [150 + lean, 600]];
    const b: [number, number][] = a.map(([x, y], i) => [1100 - x + (i === 1 ? 6 : 0), y]);
    const doc = fitted(labelMap((x, y) => (inPolygon(a, x, y) ? 1 : inPolygon(b, x, y) ? 2 : 0)), [1, 2]);
    expect(findSuggestions(doc).filter((s) => s.shapes.some((l) => l === 1 || l === 2))).toEqual([]);
    // Unflagged, the same shapes are found symmetric, and their leaning sides.
    const plain = findSuggestions({ ...doc, regions: [] });
    expect(withKind(plain, 'mirror')).toHaveLength(1);
    expect(withKind(plain, 'direction')).toHaveLength(1);
  });
});

describe('conflicts', { timeout: 120_000 }, () => {
  // One quadrilateral, its left side 1° off vertical.
  const lean = Math.tan(Math.PI / 180) * 500;
  const quad: [number, number][] = [[100, 100], [400, 100], [400, 600], [100 + lean, 600]];
  const doc = fitted(labelMap((x, y) => (inPolygon(quad, x, y) ? 1 : 0)));
  const side = { labels: [0, 1] as [number, number], at: { x: 100 + lean / 2, y: 350 } };
  const upright: Suggestion = { id: 'a', label: 'Made an edge vertical', kind: 'lines', description: '', shapes: [1], off: 8.7, conflicts: [], constraints: [{ kind: 'direction', angle: 90, pieces: [side] }] };
  const level: Suggestion = { id: 'b', label: 'Made an edge horizontal', kind: 'lines', description: '', shapes: [1], off: 8.7, conflicts: [], constraints: [{ kind: 'direction', angle: 0, pieces: [side] }] };
  const top: Suggestion = { id: 'c', label: 'Made an edge horizontal', kind: 'lines', description: '', shapes: [1], off: 0, conflicts: [], constraints: [{ kind: 'direction', angle: 0, pieces: [{ labels: [0, 1], at: { x: 250, y: 100 } }] }] };

  it('marks two suggestions that can’t hold at once, both ways, and not those that can', () => {
    const view = fitView(doc)!;
    expect(cannotHold(view, [...upright.constraints, ...level.constraints])).toMatch(/both of those directions/);
    expect(cannotHold(view, [...upright.constraints, ...top.constraints])).toBeNull();
    const marked = markConflicts(view, [upright, level, top]);
    expect(marked.map((s) => s.conflicts)).toEqual([['b'], ['a'], []]);
  });

  it('refuses the second of two conflicting suggestions once the first is accepted, saying why', () => {
    expect(() => acceptSuggestion(acceptSuggestion(doc, upright), level)).toThrow(SolveError);
    expect(() => acceptSuggestion(acceptSuggestion(doc, upright), level)).toThrow(/both of those directions/);
  });

  it('marks symmetries that take a shape with different shapes', () => {
    const view = fitView(doc)!;
    expect(cannotHold(view, [{ kind: 'turn', angle: 180, shapes: [[[1], [2, 3]]] }, { kind: 'mirror', axis: 'vertical', shapes: [[[2], [4]]] }])).toMatch(/different shapes/);
  });
});

describe('what is found', { timeout: 120_000 }, () => {
  it('stays as it is when a suggestion is accepted: found on the shape-label map, as solving starts from it', () => {
    const left: [number, number][] = [[150, 200], [450, 260], [430, 520], [180, 470]];
    const right: [number, number][] = left.map(([x, y], i) => [1100 - x + (i === 2 ? 6 : 0), y]);
    const doc = fitted(labelMap((x, y) => (inPolygon(left, x, y) ? 1 : inPolygon(right, x, y) ? 2 : 0)));
    const fs = findSuggestions(doc);
    expect(fs.length).toBeGreaterThan(0);
    const accepted = acceptSuggestion(doc, fs[0]!);
    expect(findSuggestions(accepted)).toEqual(fs);
    expect(findSuggestions(solveShapes(doc, fs.filter((s) => !s.conflicts.length)))).toEqual(fs);
  });

  it('is nothing before the logo is separated and fitted', () => {
    expect(findSuggestions({ version: 'empty', width: 100, height: 100, background: null, layers: [], gradients: [], shapes: [], regions: [] })).toEqual([]);
  });
});
