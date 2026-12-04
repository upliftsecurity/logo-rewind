// Symmetry (#7, pull request 2) on hand-made label maps, each shape drawn a
// few pixels off symmetric: mirror images and a shape symmetric with itself
// about one line; a half turn taking a shape onto two that touch; a star's
// quarter turn and mirror; a lens whose end lies on a bar, mirrored both
// ways; two pairs whose halves touch differently. Each holds within 0.001 px
// but where #7 says a boundary has no partner, and where solving says it kept
// a boundary as fitted; with a line made vertical too; whatever order it was
// built in.
// Symmetries that can't hold together, or name lettering, are refused; both
// steps, the SVG form and validation cover them.
import { describe, expect, it } from 'vitest';
import {
  SolveError,
  StepRegistry,
  acceptSuggestion,
  acceptSuggestionStep,
  documentToSvg,
  fitShapes,
  localBounds,
  revertSuggestion,
  revertSuggestionStep,
  solveAndStack,
  solveShapes,
  svgToDocument,
  symmetryMiss,
  typedToPath,
  validateDocument,
  type AcceptedSuggestion,
  type Constraint,
  type LabelLayer,
  type LogoDocument,
  type Point,
  type Shape,
  type SymmetryConstraint,
} from '../src/index.ts';

/** Label maps 1100 px square: the label contract wants at least 1000 px across the logo. */
const SIZE = 1100;
/** Logo px: how exactly a symmetry holds. */
const EXACT = 0.001;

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

/** Inside a polygon (even–odd). */
const inPolygon = (pts: Point[]) => (x: number, y: number) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};
const P = (x: number, y: number): Point => ({ x, y });
const suggestion = (id: string, label: string, ...constraints: Constraint[]): AcceptedSuggestion => ({ id, label, constraints });

// Two kites about x = 551, the right one's corners a few px off, and a hexagon across that line.
const kiteLeft = inPolygon([P(300, 250), P(520, 230), P(510, 470), P(320, 420)]);
const kiteRight = inPolygon([P(806, 253), P(582, 230), P(593, 468), P(782, 425)]);
const hexagon = inPolygon([P(451, 650), P(551, 600), P(653, 652), P(650, 800), P(551, 850), P(452, 795)]);
const mirrorScene = fitted(labelMap((x, y) => (kiteLeft(x, y) ? 1 : kiteRight(x, y) ? 2 : hexagon(x, y) ? 3 : 0)));
const pair = suggestion('a-pair', 'Made shapes 1 and 2 mirror images', { kind: 'mirror', axis: 'vertical', shapes: [[[1], [2]]] });
const self = suggestion('b-self', 'Made shape 3 symmetric', { kind: 'mirror', axis: 'vertical', shapes: [[[3]]] });
// The kites again, and above each a square, mirror images: the left one sits on its kite, the right one stops 12 px short of its own.
const squareLeft = (x: number, y: number) => x >= 380 && x < 440 && y >= 170 && y < 260;
const squareRight = (x: number, y: number) => x >= 662 && x < 722 && y >= 168 && y < 226;
const contactScene = fitted(labelMap((x, y) => (kiteLeft(x, y) ? 1 : kiteRight(x, y) ? 2 : squareLeft(x, y) ? 3 : squareRight(x, y) ? 4 : 0)));
const pairs = suggestion('g-pairs', 'Made the kites and the squares mirror images', { kind: 'mirror', axis: 'vertical', shapes: [[[1], [2]], [[3], [4]]] });
const upright = suggestion('c-upright', 'Made shape 1’s inner edge vertical', { kind: 'direction', angle: 90, pieces: [{ labels: [0, 1], at: { x: 515, y: 350 } }] });

// An L about (550, 550), and its half turn, a few px off, split in two along a line from its inner corner.
const ell = inPolygon([P(150, 150), P(450, 150), P(450, 230), P(240, 230), P(240, 450), P(150, 450)]);
const foot = inPolygon([P(652, 949), P(952, 951), P(951, 652), P(863, 650), P(861, 869), P(652, 871)]);
const footBar = (x: number, y: number) => foot(x, y) && y >= 869 + (x - 861) * 0.002;
const turnScene = fitted(labelMap((x, y) => (ell(x, y) ? 4 : footBar(x, y) ? 5 : foot(x, y) ? 6 : 0)));
const half = suggestion('d-half', 'Made the L the same under a half turn', { kind: 'turn', angle: 180, shapes: [[[4], [5, 6]]] });

// A four-pointed star about (550, 550), its upright points 4 px shorter than its level ones.
const star = (x: number, y: number) => Math.abs((x - 550) / 200) ** 0.6 + Math.abs((y - 550) / 196) ** 0.6 <= 1;
const starScene = fitted(labelMap((x, y) => (star(x, y) ? 7 : 0)));
const starSym = suggestion('e-star', 'Made the star symmetric', { kind: 'turn', angle: 90, shapes: [[[7]]] }, { kind: 'mirror', axis: 'vertical', shapes: [[[7]]] });

// A bar, and over it a lens turned 1.5° whose left end lies on the bar's right side.
const turned = (x: number, y: number) => {
  const a = (1.5 * Math.PI) / 180;
  return { x: 530 + (x - 530) * Math.cos(a) + (y - 550) * Math.sin(a), y: 550 - (x - 530) * Math.sin(a) + (y - 550) * Math.cos(a) };
};
const lens = (x: number, y: number) => {
  const p = turned(x, y);
  return x >= 330 && Math.hypot(p.x - 530, p.y - 750) <= 328 && Math.hypot(p.x - 530, p.y - 350) <= 328;
};
const bar = (x: number, y: number) => x >= 300 && x < 330 && y >= 250 && y < 850;
const lensScene = fitted(labelMap((x, y) => (lens(x, y) ? 10 : bar(x, y) ? 9 : 0)));
const lensSym = suggestion('f-lens', 'Made the lens symmetric', { kind: 'mirror', axis: 'vertical', shapes: [[[10]]] }, { kind: 'mirror', axis: 'horizontal', shapes: [[[10]]] });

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

/** Pairs of labels with pixels beside each other. */
function touching(labels: LabelLayer): string[] {
  const out = new Set<string>();
  const { width: w, height: h, data } = labels;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = data[y * w + x]!;
      for (const b of [x + 1 < w ? data[y * w + x + 1]! : 0, y + 1 < h ? data[(y + 1) * w + x]! : 0]) if (a && b && a !== b) out.add(a < b ? `${a}:${b}` : `${b}:${a}`);
    }
  }
  return [...out].sort();
}

const symmetries = (s: AcceptedSuggestion) => s.constraints.filter((c): c is SymmetryConstraint => c.kind === 'mirror' || c.kind === 'turn');

describe('solving symmetries', { timeout: 300_000 }, () => {
  it('makes two shapes mirror images, and a shape across the line symmetric with itself, about one line', () => {
    const { cut, own } = solveAndStack(mirrorScene, [pair, self]);
    // Every boundary has a partner: none is kept as fitted.
    const kept = own ? typedToPath(own) : null;
    expect(kept?.kind === 'path' ? kept.contours : kept).toEqual([]);
    const misses = [pair, self].flatMap(symmetries).map((c) => symmetryMiss(cut, c, EXACT));
    for (const m of misses) {
      expect(m.worst).toBeLessThanOrEqual(EXACT);
      expect(m.points.length).toBeGreaterThan(500);
    }
    expect(Math.abs(misses[0]!.centre.x - misses[1]!.centre.x)).toBeLessThanOrEqual(EXACT);
    // Unsolved, they are off.
    expect(symmetryMiss(solveAndStack(mirrorScene, []).cut, symmetries(pair)[0]!, EXACT).worst).toBeGreaterThan(1);
  });

  it('takes a shape onto two that touch under a half turn: the boundary between the two keeps its own fit', () => {
    const before = solveAndStack(turnScene, []);
    const { cut, labels } = solveAndStack(turnScene, [half]);
    const m = symmetryMiss(cut, symmetries(half)[0]!, EXACT);
    expect(m.worst).toBeLessThanOrEqual(EXACT);
    expect(symmetryMiss(before.cut, symmetries(half)[0]!, EXACT).worst).toBeGreaterThan(1);
    expect(touching(labels)).toEqual(touching(before.labels));
  });

  it('gives a star its quarter turn and its mirror about one point', () => {
    const { cut } = solveAndStack(starScene, [starSym]);
    const [turn, mirror] = symmetries(starSym).map((c) => symmetryMiss(cut, c, EXACT));
    expect(turn!.worst).toBeLessThanOrEqual(EXACT);
    expect(mirror!.worst).toBeLessThanOrEqual(EXACT);
    expect(Math.abs(turn!.centre.x - mirror!.centre.x)).toBeLessThanOrEqual(EXACT);
  });

  it('mirrors a lens both ways whose end lies on a bar: across the upright line only where the lens isn’t cut off', () => {
    const before = solveAndStack(lensScene, []);
    const { cut, labels } = solveAndStack(lensScene, [lensSym]);
    const [upright, level] = symmetries(lensSym);
    const left = localBounds(typedToPath(cut.shapes.find((s) => s.labelId === 10)!.geometry))!.x;
    // Across the upright line, the end on the bar, and the right point's outline whose image lies past it, have no partner.
    expect(symmetryMiss(cut, upright!, EXACT, (_p, image, other) => other === 9 || image.x < left + EXACT).worst).toBeLessThanOrEqual(EXACT);
    expect(symmetryMiss(cut, level!, EXACT).worst).toBeLessThanOrEqual(EXACT);
    expect(symmetryMiss(before.cut, level!, EXACT).worst).toBeGreaterThan(1);
    expect(touching(labels)).toEqual(touching(before.labels));
  });

  it('keeps as fitted, and says where, the boundaries where two halves touch differently, and holds the rest', () => {
    const before = solveAndStack(contactScene, []);
    const { cut, labels, own } = solveAndStack(contactScene, [pairs]);
    const [c] = symmetries(pairs);
    const m = symmetryMiss(cut, c!, EXACT, undefined, own);
    expect(m.worst).toBeLessThanOrEqual(EXACT);
    expect(m.points.length).toBeGreaterThan(3000);
    // Kept: the left square's foot on its kite and its image, with the stretches either side, each within 2 × 24 px.
    expect(m.kept.length).toBeGreaterThan(100);
    for (const { p } of m.kept) expect(p.x >= 330 && p.x <= 773 && p.y >= 224 && p.y <= 251, `(${p.x}, ${p.y})`).toBe(true);
    expect(symmetryMiss(cut, c!, EXACT).worst).toBeGreaterThan(1);
    expect(touching(labels)).toEqual(touching(before.labels));
    // Each kite whole: its copy from the other kite's outline runs round past where that outline's drawing starts.
    for (const label of [1, 2]) {
      const box = localBounds(typedToPath(cut.shapes.find((s) => s.labelId === label)!.geometry))!;
      expect(box.width, `shape ${label}`).toBeGreaterThan(200);
      expect(box.height, `shape ${label}`).toBeGreaterThan(200);
    }
  });

  it('holds a line vertical with a mirror: both shapes’ inner edges', () => {
    const { cut } = solveAndStack(mirrorScene, [pair, upright]);
    expect(symmetryMiss(cut, symmetries(pair)[0]!, EXACT).worst).toBeLessThanOrEqual(EXACT);
    for (const [label, x] of [[1, 515], [2, 587]] as const) {
      const g = typedToPath(cut.shapes.find((s) => s.labelId === label)!.geometry);
      if (g.kind !== 'path') throw new Error('not a path');
      // The line nearest the inner edge's middle runs straight down.
      const lines = g.contours.flatMap((c) => c.segments.map((seg, i) => ({ from: i ? c.segments[i - 1]!.to : c.start, seg }))).filter((s) => s.seg.kind === 'line');
      const near = lines.sort((a, b) => Math.abs((a.from.x + a.seg.to.x) / 2 - x) - Math.abs((b.from.x + b.seg.to.x) / 2 - x))[0]!;
      expect(Math.abs(near.seg.to.x - near.from.x), `shape ${label}`).toBeLessThanOrEqual(EXACT);
      expect(Math.abs(near.seg.to.y - near.from.y), `shape ${label}`).toBeGreaterThan(100);
    }
  });

  it('depends only on the set: accepting A, B and C, then reverting B, gives A and C', () => {
    const reverted = revertSuggestion(acceptSuggestion(acceptSuggestion(acceptSuggestion(mirrorScene, pair), upright), self), upright.id);
    const direct = acceptSuggestion(acceptSuggestion(mirrorScene, self), pair);
    expect(maxDiff(withoutVersion(reverted), withoutVersion(direct))).toBeLessThanOrEqual(1e-9);
    expect(maxDiff(withoutVersion(revertSuggestion(revertSuggestion(direct, pair.id), self.id)), withoutVersion(mirrorScene))).toBeLessThanOrEqual(1e-9);
  });

  it('refuses symmetries that take a shape two ways, or name lettering, saying why', () => {
    const twoWays = suggestion('h-two', 'x', { kind: 'mirror', axis: 'vertical', shapes: [[[1], [2]]] }, { kind: 'turn', angle: 180, shapes: [[[1], [3]]] });
    expect(() => solveShapes(mirrorScene, [twoWays])).toThrow(SolveError);
    expect(() => solveShapes(mirrorScene, [twoWays])).toThrow(/take shape 1/);
    const lettered: LogoDocument = { ...mirrorScene, regions: [{ id: 'r-3', flags: ['lettering'], shapeIds: ['shape-3'], labelIds: [3] }] };
    expect(() => solveShapes(lettered, [self])).toThrow(/lettering/);
  });
});

describe('symmetries as steps and in the document', { timeout: 300_000 }, () => {
  it('labels and replays both steps', () => {
    const steps = new StepRegistry().register(acceptSuggestionStep).register(revertSuggestionStep);
    const accepted = steps.apply('accept-suggestion', { suggestion: starSym }, starScene, 'v2');
    expect(steps.label(accepted.step.kind, accepted.step.params, accepted.document)).toBe('Made the star symmetric');
    expect(steps.replay(accepted.step, starScene)).toEqual(accepted.document);
    const reverted = steps.apply('revert-suggestion', { id: starSym.id, label: starSym.label }, accepted.document, 'v3');
    expect(maxDiff(withoutVersion(reverted.document), withoutVersion(starScene))).toBeLessThanOrEqual(1e-9);
  });

  it('writes them as SVG and reads them back exactly, and validates them', () => {
    const doc = solveShapes(turnScene, [half]);
    const back = svgToDocument(documentToSvg(doc));
    expect(back.warnings).toEqual([]);
    expect(back.document.accepted).toEqual(doc.accepted);
    expect(maxDiff(back.document, doc)).toBe(0);
    expect(validateDocument(doc)).toEqual([]);
    const bad = (c: unknown) => validateDocument({ ...doc, accepted: [{ ...half, constraints: [c as Constraint] }] }).join();
    expect(bad({ kind: 'mirror', axis: 'diagonal', shapes: [[[4]]] })).toMatch(/vertical or horizontal/);
    expect(bad({ kind: 'turn', angle: 120, shapes: [[[4]]] })).toMatch(/90 or 180/);
    expect(bad({ kind: 'turn', angle: 180, shapes: [[[4], [5], [6]]] })).toMatch(/1 or 2 groups/);
    expect(bad({ kind: 'mirror', axis: 'vertical', shapes: [[[4], [4]]] })).toMatch(/more than once/);
    expect(bad({ kind: 'mirror', axis: 'vertical', shapes: [] })).toMatch(/at least one shape/);
  });
});
