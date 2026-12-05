// Mirrored paint (#7, pull request 5) on a hand-made label map: two shapes
// that are mirror images, a shape symmetric with itself and a glow over the
// three, each painted a little off. Found, each with how far off its paint
// is, and not where the paint is mirrored already; accepted, the paint
// mirrored exactly, in the boxes of the visible outlines and, with the
// shapes made mirror images too, across their line; the result depending only
// on the set, reverting restoring the paint; the SVG form, the steps,
// validation; painting by hand dropping what it changes; and what can't hold
// refused.
import { describe, expect, it } from 'vitest';
import {
  SolveError,
  StepRegistry,
  acceptSuggestion,
  acceptSuggestionStep,
  documentToSvg,
  findSuggestions,
  fitShapes,
  flipOf,
  fromBox,
  gradientRgbaAt,
  groupOutlines,
  localBounds,
  moveGradient,
  ownGradientFromLogoSpace,
  ownGradientToLogoSpace,
  paintSolid,
  revertSuggestion,
  revertSuggestionStep,
  setFlatColor,
  solveAndStack,
  solveShapes,
  svgToDocument,
  toBox,
  typedToPath,
  validateDocument,
  type AcceptedSuggestion,
  type Bounds,
  type Gradient,
  type LabelLayer,
  type LogoDocument,
  type Matrix,
  type PaintConstraint,
  type Shape,
  type Suggestion,
} from '../src/index.ts';
import { multiply } from '../src/model/matrix.ts';
import { solveInput } from '../src/suggest/accept.ts';
import { markConflicts } from '../src/suggest/conflicts.ts';
import { fitView } from '../src/suggest/view.ts';

/** Label maps 1100 px square: the label contract wants at least 1000 px across the logo. */
const SIZE = 1100;

function inPolygon(pts: [number, number][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]!;
    const [xj, yj] = pts[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Two triangles nearly mirror images across x 550, a kite nearly symmetric across it, and a bar along the foot.
const LEFT: [number, number][] = [
  [150, 200],
  [470, 360],
  [180, 640],
];
// The right triangle's inner corner 4 px off its mirror image, the kite's left corner 3 px off: shapes nearly symmetric, as drawn.
const RIGHT = LEFT.map(([x, y]) => [1100 - x, y] as [number, number]).map(([x, y], i) => (i === 1 ? [x + 4, y + 4] : [x, y]) as [number, number]);
const KITE: [number, number][] = [
  [550, 600],
  [660, 740],
  [550, 1000],
  [443, 744],
];
const layer: LabelLayer = (() => {
  const data = new Uint16Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const [px, py] = [x + 0.5, y + 0.5];
      data[y * SIZE + x] = inPolygon(LEFT, px, py) ? 1 : inPolygon(RIGHT, px, py) ? 2 : inPolygon(KITE, px, py) ? 3 : px >= 30 && px < 1070 && py >= 1030 && py < 1090 ? 9 : 0;
    }
  }
  return { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: SIZE, height: SIZE }, width: SIZE, height: SIZE, data };
})();

const solid = (r: number, g: number, b: number) => ({ kind: 'solid' as const, color: { r, g, b }, opacity: 1 });
const stop = (offset: number, r: number, g: number, b: number, opacity = 1) => ({ offset, color: { r, g, b }, opacity });
const radial = (transform: Matrix, stops: ReturnType<typeof stop>[]): Gradient => ({ kind: 'radial', cx: 0, cy: 0, r: 1, stops, transform });

/** Each shape's paint in logo coordinates, and its flat colour: a little off from mirrored. */
const PAINTS: Record<number, { paint: Gradient | ReturnType<typeof solid>; flat: ReturnType<typeof solid> }> = {
  1: { paint: radial([300, 0, 0, 260, 220, 300], [stop(0, 160, 180, 255), stop(1, 80, 70, 150)]), flat: solid(150, 140, 230) },
  2: { paint: radial([280, 30, -20, 250, 860, 320], [stop(0, 170, 175, 250), stop(1, 90, 80, 160)]), flat: solid(160, 150, 236) },
  3: { paint: radial([200, 0, 0, 240, 575, 780], [stop(0, 250, 100, 250), stop(0.5, 200, 60, 240), stop(1, 120, 40, 200)]), flat: solid(200, 70, 240) },
  9: { paint: solid(20, 20, 30), flat: solid(20, 20, 30) },
};
const glowStops = (o: number, at: number) => [stop(0, 255, 163, 163, o), stop(at, 255, 163, 163, 0), stop(1, 255, 163, 163, 0)];

/** The map fitted and painted, with a glow over the triangles and the kite; `paints` in place of PAINTS where given. */
function painted(paints: Partial<typeof PAINTS> = {}, lettering: number[] = []): LogoDocument {
  const labels = [1, 2, 3, 9];
  const blank: Shape[] = labels.map((l) => ({ id: `shape-${l}`, order: l, geometry: { kind: 'rect', x: 0, y: 0, width: 10, height: 10, rotation: 0 }, paint: solid(0, 0, 0), flat: solid(0, 0, 0), labelId: l }));
  const doc = fitShapes({ version: 'traced', width: SIZE, height: SIZE, background: { r: 255, g: 255, b: 255 }, layers: [layer], gradients: [], shapes: blank, regions: [] });
  const shapes = doc.shapes.map((s) => {
    const p = { ...PAINTS, ...paints }[s.labelId!]!;
    return { ...s, paint: p.paint.kind === 'solid' ? p.paint : { kind: 'gradient' as const, gradient: ownGradientFromLogoSpace(s.geometry, p.paint) }, flat: p.flat };
  });
  const [outline] = groupOutlines(layer, undefined, [[1, 2, 3]], solveInput(doc));
  return {
    ...doc,
    version: 'painted',
    shapes,
    regions: lettering.length ? [{ id: 'lettering-1', flags: ['lettering'], shapeIds: lettering.map((l) => `shape-${l}`), labelIds: lettering }] : [],
    gradients: [
      { id: 'glow-1-paint', gradient: radial([180, 0, 10, 150, 300, 420], glowStops(0.8, 0.6)) },
      { id: 'glow-1-paint-2', gradient: radial([170, -15, 0, 160, 795, 410], glowStops(0.7, 0.5)) },
    ],
    glows: [{ id: 'glow-1', shapeIds: ['shape-1', 'shape-2', 'shape-3'], geometry: outline!, gradientIds: ['glow-1-paint', 'glow-1-paint-2'] }],
  };
}

const base = painted();
const found = findSuggestions(base);
const byId = (id: string) => found.find((s) => s.id === id)!;
const asAccepted = (s: Suggestion): AcceptedSuggestion => ({ id: s.id, label: s.label, constraints: s.constraints });
const PAIR = 'paint-v-1-2';
const KITE_PAINT = 'paint-v-3';
const GLOW_PAINT = 'paint-glow-v-1-2-3';

/** A box of a solved document's visible outline, by label. */
const visible = (s: { cut: LogoDocument }, label: number): Bounds => localBounds(typedToPath(s.cut.shapes.find((sh) => sh.labelId === label)!.geometry))!;
/** A shape's own gradient in logo coordinates. */
const logoPaint = (doc: LogoDocument, label: number) => {
  const sh = doc.shapes.find((s) => s.labelId === label)!;
  return sh.paint.kind === 'gradient' ? ownGradientToLogoSpace(sh.geometry, sh.paint.gradient) : null;
};
const maxDiff = (a: readonly number[], b: readonly number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

/** The largest difference between any two numbers in the same place in two values; Infinity where they differ otherwise. */
function deepDiff(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b);
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return a === b ? 0 : Infinity;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) return a === b ? 0 : Infinity;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length || ka.some((k) => !kb.includes(k))) return Infinity;
  return Math.max(0, ...ka.map((k) => deepDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])));
}
const withoutVersion = (d: LogoDocument) => ({ ...d, version: '' });

/** The glow's colour and opacity at a point in logo coordinates, its gradients laid one over another. */
function glowAt(doc: LogoDocument, x: number, y: number): number[] {
  let clear = 1;
  for (const id of doc.glows![0]!.gradientIds) clear *= 1 - gradientRgbaAt(doc.gradients.find((g) => g.id === id)!.gradient, x, y)[3];
  return [1 - clear];
}

describe('mirrored paint on a hand-made logo', { timeout: 600_000 }, () => {
  it('finds the triangles, the kite and the glow over them painted a little off, each saying how far, and nothing else to paint', () => {
    const paints = found.filter((s) => s.kind === 'paint');
    expect(paints.map((s) => s.id).sort()).toEqual([GLOW_PAINT, PAIR, KITE_PAINT].sort());
    expect(byId(PAIR).description).toMatch(/^Shapes 1 and 2 mirror each other, and their paint differs by up to \d+% between mirrored points: paint them as mirror images\?$/);
    expect(byId(PAIR).label).toBe('Painted shapes 1 and 2 as mirror images');
    expect(byId(KITE_PAINT).description).toMatch(/^Shape 3’s paint differs by up to \d+% across a vertical line: paint it symmetric\?$/);
    expect(byId(GLOW_PAINT).description).toMatch(/^The glow over shapes 1, 2 and 3 differs by up to \d+% across a vertical line: make it symmetric\?$/);
    expect(byId(GLOW_PAINT).constraints).toEqual([{ kind: 'paint', axes: ['vertical'], shapes: [1, 2, 3], glow: true }]);
    // Mirrored paint holds no outline: it conflicts with nothing found.
    for (const s of paints) expect(s.conflicts).toEqual([]);
  });

  it('isn’t found where the paint is mirrored already, nor on a shape painted solid', () => {
    const { accepted: _a, ...mirrored } = solveShapes(base, [asAccepted(byId(PAIR)), asAccepted(byId(KITE_PAINT)), asAccepted(byId(GLOW_PAINT))]);
    expect(findSuggestions(mirrored).filter((s) => s.kind === 'paint')).toEqual([]);
    // The bar is symmetric, painted solid: nothing to mirror.
    expect(found.some((s) => s.kind === 'paint' && s.shapes.includes(9))).toBe(false);
  });

  it('accepted, makes the triangles’ paint mirror images, in their visible outlines’ boxes, of one flat colour', () => {
    const s = solveAndStack(base, [asAccepted(byId(PAIR))]);
    const [a, b] = [logoPaint(s.stacked, 1)!, logoPaint(s.stacked, 2)!];
    // A's paint is B's mapped from B's box onto A's, mirrored.
    const W = multiply(fromBox(visible(s, 1)), multiply(flipOf('vertical'), toBox(visible(s, 2))));
    expect(maxDiff(a.transform!, multiply(W, b.transform!))).toBeLessThanOrEqual(1e-6);
    expect(a.stops).toEqual(b.stops);
    expect(s.stacked.shapes[0]!.flat).toEqual(solid(155, 145, 233));
    expect(s.stacked.shapes[1]!.flat).toEqual(solid(155, 145, 233));
    // Nothing else changes: the kite, the bar and the glow keep their paint.
    expect(s.stacked.shapes.slice(2)).toEqual(solveAndStack(base, []).stacked.shapes.slice(2));
    expect(s.stacked.gradients).toEqual(base.gradients);
  });

  it('with the triangles made mirror images too, their paint mirrors across their line', () => {
    const geometry = found.find((f) => f.kind === 'symmetry' && f.shapes.join() === '1,2')!;
    const s = solveAndStack(base, [asAccepted(geometry), asAccepted(byId(PAIR))]);
    const [ba, bb] = [visible(s, 1), visible(s, 2)];
    const axis = (ba.x + bb.x + bb.width) / 2;
    expect(Math.abs(ba.x + ba.width - (2 * axis - bb.x))).toBeLessThanOrEqual(1e-6);
    const M: Matrix = [-1, 0, 0, 1, 2 * axis, 0];
    expect(maxDiff(logoPaint(s.stacked, 1)!.transform!, multiply(M, logoPaint(s.stacked, 2)!.transform!))).toBeLessThanOrEqual(1e-6);
  });

  it('makes the kite’s paint and the glow symmetric across their middle lines', () => {
    const s = solveAndStack(base, [asAccepted(byId(KITE_PAINT)), asAccepted(byId(GLOW_PAINT))]);
    const kite = logoPaint(s.stacked, 3)!;
    const kb = visible(s, 3);
    const glowBox = localBounds(typedToPath(s.stacked.glows![0]!.geometry))!;
    for (let i = 0; i <= 10; i++) {
      for (let j = 0; j <= 10; j++) {
        const [u, v] = [i / 10, j / 10];
        const at = (b: Bounds, x: number) => [b.x + x * b.width, b.y + v * b.height] as const;
        const [p, q] = [at(kb, u), at(kb, 1 - u)];
        expect(maxDiff(gradientRgbaAt(kite, p[0], p[1]), gradientRgbaAt(kite, q[0], q[1]))).toBeLessThanOrEqual(1e-6);
        const [g, h] = [at(glowBox, u), at(glowBox, 1 - u)];
        expect(maxDiff(glowAt(s.stacked, g[0], g[1]), glowAt(s.stacked, h[0], h[1]))).toBeLessThanOrEqual(1e-6);
      }
    }
    // Each of the glow's gradients is the other's mirror image.
    const [g1, g2] = ['glow-1-paint', 'glow-1-paint-2'].map((id) => moveGradient(s.stacked.gradients.find((g) => g.id === id)!.gradient, toBox(glowBox)));
    expect(maxDiff(g1!.transform!, multiply(flipOf('vertical'), g2!.transform!))).toBeLessThanOrEqual(1e-9);
    // The kite's flat colour stays: a shape on its own keeps its own.
    expect(s.stacked.shapes[2]!.flat).toEqual(PAINTS[3]!.flat);
  });

  it('depends only on the set: in any order, and reverting it gives back the paint as it was', () => {
    const shapes = asAccepted(found.find((f) => f.kind === 'symmetry' && f.shapes.join() === '1,2')!);
    const kite = asAccepted(found.find((f) => f.kind === 'symmetry' && f.shapes.join() === '3')!);
    const paint = asAccepted(byId(PAIR));
    const reverted = revertSuggestion(acceptSuggestion(acceptSuggestion(acceptSuggestion(base, shapes), paint), kite), paint.id);
    const direct = acceptSuggestion(acceptSuggestion(base, kite), shapes);
    expect(deepDiff(withoutVersion(reverted), withoutVersion(direct))).toBeLessThanOrEqual(1e-9);
    expect(deepDiff(withoutVersion(acceptSuggestion(acceptSuggestion(base, paint), shapes)), withoutVersion(acceptSuggestion(acceptSuggestion(base, shapes), paint)))).toBeLessThanOrEqual(1e-9);
    expect(deepDiff(withoutVersion(revertSuggestion(acceptSuggestion(base, paint), paint.id)), withoutVersion(base))).toBeLessThanOrEqual(1e-9);
  });

  it('keeps what it mirrored, reads back exactly from its SVG form, and both steps replay', () => {
    const doc = solveShapes(base, found.filter((s) => s.kind === 'paint').map(asAccepted));
    const pair = doc.accepted!.find((a) => a.id === PAIR)!.constraints[0] as PaintConstraint;
    expect(pair.was && 'shapes' in pair.was && pair.was.shapes.map((s) => s.flat)).toEqual([PAINTS[1]!.flat, PAINTS[2]!.flat]);
    expect(validateDocument(doc)).toEqual([]);
    const read = svgToDocument(documentToSvg(doc));
    expect(read.warnings).toEqual([]);
    expect(read.document.accepted).toEqual(doc.accepted);
    const steps = new StepRegistry().register(acceptSuggestionStep).register(revertSuggestionStep);
    const accepted = steps.apply('accept-suggestion', { suggestion: asAccepted(byId(KITE_PAINT)) }, base, 'v2');
    expect(steps.label(accepted.step.kind, accepted.step.params, accepted.document)).toBe('Painted shape 3 symmetric');
    expect(steps.replay(accepted.step, base)).toEqual(accepted.document);
    const reverted = steps.apply('revert-suggestion', { id: KITE_PAINT, label: byId(KITE_PAINT).label }, accepted.document, 'v3');
    expect(steps.replay(reverted.step, accepted.document)).toEqual(reverted.document);
  });

  it('paints two shapes painted solid one colour, the average', () => {
    const doc = painted({ 1: { paint: solid(150, 140, 230), flat: solid(150, 140, 230) }, 2: { paint: solid(161, 151, 236), flat: solid(161, 151, 236) } });
    const pair = findSuggestions(doc).find((s) => s.id === PAIR)!;
    const out = solveShapes(doc, [asAccepted(pair)]);
    for (const k of [0, 1]) {
      expect(out.shapes[k]!.paint).toEqual(solid(156, 146, 233));
      expect(out.shapes[k]!.flat).toEqual(solid(156, 146, 233));
    }
  });

  it('painting a shape by hand drops the mirrored paint that holds it, and keeps the rest', () => {
    const doc = solveShapes(base, found.filter((s) => s.kind === 'paint').map(asAccepted));
    const solidOne = paintSolid(doc, ['shape-1']);
    expect(solidOne.accepted!.map((a) => a.id)).toEqual([GLOW_PAINT, KITE_PAINT]);
    expect(solidOne.shapes[1]!.paint).toEqual(doc.shapes[1]!.paint);
    const recoloured = setFlatColor(doc, ['shape-3'], '#102030');
    expect(recoloured.accepted!.map((a) => a.id)).toEqual([GLOW_PAINT, PAIR]);
  });

  it('refuses two mirrored paints of one shape, and lettering; marks such suggestions as conflicting', () => {
    const pair = asAccepted(byId(PAIR));
    const one: AcceptedSuggestion = { id: 'one', label: 'Painted shape 1 symmetric', constraints: [{ kind: 'paint', axes: ['vertical'], shapes: [1] }] };
    expect(() => solveShapes(base, [pair, one])).toThrow(SolveError);
    expect(() => solveShapes(base, [pair, one])).toThrow(/Two suggestions paint shape 1/);
    expect(() => solveShapes(painted({}, [3]), [asAccepted(byId(KITE_PAINT))])).toThrow(/leave lettering as it is/);
    const marked = markConflicts(fitView(base)!, [byId(PAIR), { ...byId(PAIR), ...one, kind: 'paint', description: '', shapes: [1], off: 0, conflicts: [] }]);
    expect(marked.map((s) => s.conflicts)).toEqual([['one'], [PAIR]]);
  });

  it('validates a mirrored paint: its lines, its shapes, and what it kept', () => {
    const doc = solveShapes(base, [asAccepted(byId(PAIR))]);
    const withPaint = (c: object) => validateDocument({ ...doc, accepted: [{ id: PAIR, label: 'x', constraints: [c as PaintConstraint] }] });
    expect(withPaint({ kind: 'paint', axes: ['diagonal'], shapes: [1] })).toContainEqual(expect.stringMatching(/vertical line, a horizontal line, or both/));
    expect(withPaint({ kind: 'paint', axes: ['vertical'], shapes: [1, 2, 3] })).toContainEqual(expect.stringMatching(/between two shapes or within one/));
    expect(withPaint({ kind: 'paint', axes: ['vertical', 'horizontal'], shapes: [1, 2] })).toContainEqual(expect.stringMatching(/mirrored across one line/));
    expect(withPaint({ kind: 'paint', axes: ['vertical'], shapes: [1, 2], was: { shapes: [] } })).toContainEqual(expect.stringMatching(/paint before is each shape's/));
    expect(withPaint({ kind: 'paint', axes: ['vertical'], shapes: [1, 2, 3], glow: true, was: { gradients: [] } })).toContainEqual(expect.stringMatching(/glow's paint before is its gradients/));
    expect(withPaint((doc.accepted![0]!.constraints[0] as PaintConstraint))).toEqual([]);
    // A gradient kept before is checked as any gradient is.
    const kept = doc.accepted![0]!.constraints[0] as PaintConstraint & { was: { shapes: { paint: { kind: 'gradient'; gradient: Gradient } }[] } };
    const broken = { ...kept, was: { shapes: kept.was.shapes.map((s) => ({ ...s, paint: { ...s.paint, gradient: { ...s.paint.gradient, stops: s.paint.gradient.stops.slice(0, 1) } } })) } };
    expect(withPaint(broken)).toContainEqual(expect.stringMatching(/needs 2 or 3 stops/));
  });
});
