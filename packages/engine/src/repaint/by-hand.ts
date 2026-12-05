// Painting by hand (upliftsecurity/logo-rewind#13): switching a shape between
// solid, in its flat colour, and its fitted gradient, and changing a shape's
// flat colour, each a step on the timeline.
//
// A shape painted solid keeps the gradient it was painted with, or the one
// repainting fitted it (Shape.fitted), so it can be switched back. A shape
// painted solid is painted in its flat colour, so it takes a new flat colour
// too, at its own opacity. A shape painted by hand is no longer held by any
// accepted mirrored paint (suggest/paint.ts): those that paint it are dropped.
import { shapeList } from '../fit/lettering.ts';
import { colorToHex, colorsEqual, parseCssColor } from '../model/color.ts';
import type { StepKind } from '../model/step.ts';
import type { Color, LogoDocument, Shape } from '../model/types.ts';
import { droppingPaints } from '../suggest/paint.ts';

/** Painting by hand that can't be done; its message is shown to the user as it is. */
export class PaintByHandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaintByHandError';
  }
}

/** The shapes a step names, checked: each one in the version, each named once. */
function named(doc: LogoDocument, shapes: unknown, what: string): Shape[] {
  if (!Array.isArray(shapes) || shapes.length === 0) throw new PaintByHandError(`Choose one or more shapes to ${what}.`);
  return [...new Set(shapes)].map((id) => {
    const s = doc.shapes.find((t) => t.id === id);
    if (!s) throw new PaintByHandError(`This version has no shape ${String(id)}.`);
    return s;
  });
}

/** The version with the shapes `changed` holds in place of those with their ids, and without the accepted mirrored paints that paint any of them. */
function withShapes(doc: LogoDocument, changed: Map<string, Shape>): LogoDocument {
  const labels = new Set([...changed.values()].flatMap((s) => (s.labelId === undefined ? [] : [s.labelId])));
  return droppingPaints({ ...doc, shapes: doc.shapes.map((s) => changed.get(s.id) ?? s) }, (c) => !c.glow && c.shapes.some((l) => labels.has(l)));
}

/** Whether a shape is painted solid in its flat colour. */
export function solidInFlat(s: Shape): boolean {
  return s.paint.kind === 'solid' && colorsEqual(s.paint.color, s.flat.color) && s.paint.opacity === s.flat.opacity;
}

/** "Shape 3", for a message. */
function shapeName(doc: LogoDocument, s: Shape): string {
  const name = shapeList(doc, [s.id]);
  return name[0]!.toUpperCase() + name.slice(1);
}

/**
 * Paints shapes solid in their flat colours. A shape painted with its own
 * gradient keeps it, to be switched back to; one painted otherwise keeps any
 * fitted gradient it had. Shapes already solid in their flat colours stay as
 * they are.
 */
export function paintSolid(doc: LogoDocument, shapes: string[]): LogoDocument {
  const chosen = named(doc, shapes, 'paint solid');
  const changed = new Map<string, Shape>();
  for (const s of chosen) {
    if (solidInFlat(s)) continue;
    const { fitted, ...rest } = s;
    const kept = s.paint.kind === 'gradient' ? s.paint.gradient : fitted;
    changed.set(s.id, { ...rest, paint: { ...s.flat, color: { ...s.flat.color } }, ...(kept ? { fitted: kept } : {}) });
  }
  if (!changed.size) {
    throw new PaintByHandError(chosen.length === 1 ? 'That shape is already solid in its flat colour.' : 'Those shapes are already solid in their flat colours.');
  }
  return withShapes(doc, changed);
}

/**
 * Paints shapes with their fitted gradients, each as its own gradient.
 * Shapes already painted with their own gradients stay as they are; a shape
 * with no fitted gradient stops the step, saying so.
 */
export function paintGradient(doc: LogoDocument, shapes: string[]): LogoDocument {
  const chosen = named(doc, shapes, 'paint with their gradients');
  const changed = new Map<string, Shape>();
  for (const s of chosen) {
    if (s.paint.kind === 'gradient') continue;
    const { fitted, ...rest } = s;
    if (!fitted) throw new PaintByHandError(`${shapeName(doc, s)} has no gradient to switch to.`);
    changed.set(s.id, { ...rest, paint: { kind: 'gradient', gradient: fitted } });
  }
  if (!changed.size) {
    throw new PaintByHandError(chosen.length === 1 ? 'That shape is already painted with its gradient.' : 'Those shapes are already painted with their gradients.');
  }
  return withShapes(doc, changed);
}

/** A colour as a step gives it, `#rrggbb`. */
function hexColor(value: unknown): Color {
  const c = typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? parseCssColor(value) : null;
  if (!c) throw new PaintByHandError(`Give the colour as #rrggbb, not ${JSON.stringify(value)}.`);
  return c.color;
}

/**
 * Changes shapes' flat colour, keeping its opacity. A shape painted solid
 * takes the new colour too, at its own opacity; a shape painted with a
 * gradient keeps it. Shapes whose flat colour it already is stay as they are.
 */
export function setFlatColor(doc: LogoDocument, shapes: string[], color: string): LogoDocument {
  const c = hexColor(color);
  const chosen = named(doc, shapes, 'recolour');
  const changed = new Map<string, Shape>();
  for (const s of chosen) {
    if (colorsEqual(s.flat.color, c)) continue;
    changed.set(s.id, {
      ...s,
      flat: { ...s.flat, color: { ...c } },
      paint: s.paint.kind === 'solid' ? { ...s.paint, color: { ...c } } : s.paint,
    });
  }
  if (!changed.size) {
    throw new PaintByHandError(`${chosen.length === 1 ? 'That shape’s flat colour is' : 'Those shapes’ flat colours are'} already ${colorToHex(c)}.`);
  }
  return withShapes(doc, changed);
}

export type PaintByHandParams = {
  /** The shapes to paint, by their ids. */
  shapes: string[];
};

export type FlatColorParams = {
  /** The shapes to recolour, by their ids. */
  shapes: string[];
  /** Their new flat colour, `#rrggbb`. */
  color: string;
};

/** Painting shapes solid in their flat colours, as a timeline step. */
export const paintSolidStep: StepKind<PaintByHandParams> = {
  kind: 'paint-solid',
  run: (input, { shapes }) => paintSolid(input, shapes),
  label: ({ shapes }, output) => `Painted ${shapeList(output, shapes)} solid`,
};

/** Painting shapes with their fitted gradients, as a timeline step. */
export const paintGradientStep: StepKind<PaintByHandParams> = {
  kind: 'paint-gradient',
  run: (input, { shapes }) => paintGradient(input, shapes),
  label: ({ shapes }, output) => (new Set(shapes).size === 1 ? `Painted ${shapeList(output, shapes)} with its gradient` : `Painted ${shapeList(output, shapes)} with their gradients`),
};

/** Changing shapes' flat colour, as a timeline step. */
export const setFlatColorStep: StepKind<FlatColorParams> = {
  kind: 'set-flat-color',
  run: (input, { shapes, color }) => setFlatColor(input, shapes, color),
  label: ({ shapes, color }, output) => `Set the flat colour of ${shapeList(output, shapes)} to ${colorToHex(hexColor(color))}`,
};
