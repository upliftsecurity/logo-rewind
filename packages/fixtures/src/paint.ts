// Mirrored paint on the test logos (#7, pull request 5): how far a solved
// logo's paint is from what its mirrored paints make it.
import { flipOf, fromBox, gradientRgbaAt, localBounds, ownGradientToLogoSpace, toBox, typedToPath, type Bounds, type Geometry, type Gradient, type LogoDocument, type Matrix, type PaintConstraint, type Shape, type SolveAndStack } from '@logo-rewind/engine';

/** Accepting mirrored paint makes the paint mirror images, and a glow symmetric, to within this (#7). */
export const MIRRORED_EXACT = 1e-6;

/** Points each way across a box that a symmetric paint is read at. */
const GRID = 21;

const boxOf = (g: Geometry): Bounds => localBounds(typedToPath(g))!;
const multiply = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

/** The largest difference between any two numbers in the same place in two values; Infinity where they differ otherwise. */
function diff(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b);
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return a === b ? 0 : Infinity;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length || ka.some((k) => !kb.includes(k))) return Infinity;
  return Math.max(0, ...ka.map((k) => diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])));
}

/** The mirrors a paint symmetric across `axes` is the same under, as maps of box units. */
function flips(axes: readonly ('vertical' | 'horizontal')[]): Matrix[] {
  return axes.length === 1 ? [flipOf(axes[0]!)] : [flipOf('vertical'), flipOf('horizontal'), multiply(flipOf('vertical'), flipOf('horizontal'))];
}

/** The most a paint, read across a box, differs from itself at the points each map takes them to in the box's units: a colour channel (0 to 255) or an opacity (0 to 1). */
function asymmetry(at: (x: number, y: number) => readonly number[], box: Bounds, maps: Matrix[]): number {
  let most = 0;
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const [u, v] = [i / (GRID - 1), j / (GRID - 1)];
      const here = at(box.x + u * box.width, box.y + v * box.height);
      for (const m of maps) {
        const there = at(box.x + (m[0] * u + m[2] * v + m[4]) * box.width, box.y + (m[1] * u + m[3] * v + m[5]) * box.height);
        for (let k = 0; k < 4; k++) most = Math.max(most, Math.abs(here[k]! - there[k]!));
      }
    }
  }
  return most;
}

/** A shape's paint at a point in logo coordinates: r, g, b and opacity. */
function paintAt(shape: Shape): (x: number, y: number) => readonly number[] {
  const p = shape.paint;
  if (p.kind === 'solid') return () => [p.color.r, p.color.g, p.color.b, p.opacity];
  if (p.kind !== 'gradient') throw new Error(`shape ${shape.id} is painted with a shared gradient`);
  const g = ownGradientToLogoSpace(shape.geometry, p.gradient);
  return (x, y) => gradientRgbaAt(g, x, y);
}

/** A glow's paint at a point in logo coordinates, its gradients laid one over another: r, g, b and opacity. */
function glowAt(doc: LogoDocument, gradientIds: readonly string[]): (x: number, y: number) => readonly number[] {
  const gs = gradientIds.map((id) => doc.gradients.find((g) => g.id === id)!.gradient);
  return (x, y) => {
    const out = [0, 0, 0, 0];
    for (const g of gs) {
      const v = gradientRgbaAt(g, x, y);
      const total = v[3] + out[3]! * (1 - v[3]);
      if (total > 0) for (let k = 0; k < 3; k++) out[k] = (v[k]! * v[3] + out[k]! * out[3]! * (1 - v[3])) / total;
      out[3] = total;
    }
    return out;
  };
}

/** The glow of a solved logo over exactly a mirrored paint's shapes. */
export function glowFor(doc: LogoDocument, c: PaintConstraint): NonNullable<LogoDocument['glows']>[number] {
  const labelOf = new Map(doc.shapes.map((s) => [s.id, s.labelId]));
  const key = (ls: readonly (number | undefined)[]) => [...ls].sort((a, b) => a! - b!).join(' ');
  return doc.glows!.find((g) => key(g.shapeIds.map((id) => labelOf.get(id))) === key(c.shapes))!;
}

/**
 * How far a solved logo's paint is from what a mirrored paint makes it, in the
 * boxes of the visible outlines (as the engine mirrors paint): two shapes'
 * paint the same, one's mapped from its box onto the other's and mirrored, and
 * their flat colours one, every number of a gradient and a colour compared; a
 * shape's or a glow's paint read across its box the same as at the points its
 * mirrors take them to, a colour channel 0 to 255 and an opacity 0 to 1.
 */
export function paintMiss(s: SolveAndStack, c: PaintConstraint): number {
  if (c.glow) {
    const glow = glowFor(s.stacked, c);
    return asymmetry(glowAt(s.stacked, glow.gradientIds), boxOf(glow.geometry), flips(c.axes));
  }
  const shape = (l: number) => s.stacked.shapes.find((sh) => sh.labelId === l)!;
  const visible = (l: number) => boxOf(s.cut.shapes.find((sh) => sh.labelId === l)!.geometry);
  if (c.shapes.length === 1) return asymmetry(paintAt(shape(c.shapes[0]!)), visible(c.shapes[0]!), flips(c.axes));
  const [a, b] = [shape(c.shapes[0]!), shape(c.shapes[1]!)];
  const flat = diff(a.flat, b.flat);
  if (a.paint.kind !== 'gradient' || b.paint.kind !== 'gradient') return Math.max(flat, diff(a.paint, b.paint));
  // A's gradient is B's mapped from B's box onto A's, mirrored.
  const W = multiply(fromBox(visible(a.labelId!)), multiply(flipOf(c.axes[0]!), toBox(visible(b.labelId!))));
  const ga = ownGradientToLogoSpace(a.geometry, a.paint.gradient);
  const gb = ownGradientToLogoSpace(b.geometry, b.paint.gradient);
  const mapped: Gradient = { ...gb, transform: multiply(W, gb.transform ?? [1, 0, 0, 1, 0, 0]) };
  return Math.max(flat, diff({ ...ga, transform: ga.transform ?? [1, 0, 0, 1, 0, 0] }, mapped));
}

/** The shapes, by label, and the glows, by the labels of their shapes, whose paint a set's mirrored paints hold. */
export function paintHeld(set: readonly { constraints: readonly { kind: string }[] }[]): { shapes: Set<number>; glows: Set<string> } {
  const cons = set.flatMap((a) => a.constraints.filter((c): c is PaintConstraint => c.kind === 'paint'));
  return {
    shapes: new Set(cons.filter((c) => !c.glow).flatMap((c) => c.shapes)),
    glows: new Set(cons.filter((c) => c.glow).map((c) => [...c.shapes].sort((x, y) => x - y).join(' '))),
  };
}
