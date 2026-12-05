// Accepting suggestions (upliftsecurity/logo-rewind#7): the suggestions
// accepted are a set of constraints kept in the document. Accepting one, or
// reverting one, fits the shapes' outlines again from the shape-label map as
// phase 4 does and solves the whole set at once (fit/solve.ts), so the result
// depends only on the set, not on the order it was built in. The solved
// outlines are stacked again, on the map as they draw it. Each shape's own
// gradient moves and stretches with the box of its visible outline; a shared
// gradient, such as a glow's, with the box of the visible outlines of what it
// paints; a glow's outline is its shapes' visible parts again. Paint changes
// in no other way but by the mirrored paints in the set (paint.ts), and the
// painting order, regions and layers stay as they are. Lettering doesn't
// change at all: a set that would change it is refused.
import { boxToLogo, moveGradient, ownGradientFromLogoSpace, ownGradientToLogoSpace } from '../model/gradient.ts';
import { localBounds } from '../model/geometry.ts';
import { IDENTITY, invert } from '../model/matrix.ts';
import type { StepKind } from '../model/step.ts';
import { transformGeometry, typedToPath } from '../model/transform-geometry.ts';
import type { AcceptedSuggestion, Bounds, EdgesLayer, Geometry, Gradient, LabelLayer, LogoDocument, Matrix, Paint, Point, Shape } from '../model/types.ts';
import { fitOutlines } from '../fit/fit.ts';
import { fillOutlines } from '../fit/fill.ts';
import { LETTERING_FLAG } from '../fit/lettering.ts';
import { SolveError, type SolveInput } from '../fit/solve.ts';
import type { HeldStretch } from '../fit/widths.ts';
import type { StackOrder } from '../fit/stack.ts';
import { SEPARATION_LAYERS } from '../separate/separate.ts';
import { tracedLabels } from '../trace/trace.ts';
import { fromBox, mirrorPaints, type PaintBoxes, type ShapePaint } from './paint.ts';

export { SolveError } from '../fit/solve.ts';

/** The accepted set in id order, as the document keeps it. */
function inOrder(set: readonly AcceptedSuggestion[]): AcceptedSuggestion[] {
  return [...set].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** What solving reads from a document: the constraints on outlines of the set, in id order (not its mirrored paints), and the lettering it leaves alone. */
export function solveInput(doc: LogoDocument, set: readonly AcceptedSuggestion[] = doc.accepted ?? []): SolveInput {
  const lettering = new Set(doc.regions.filter((r) => r.flags.includes(LETTERING_FLAG)).flatMap((r) => r.labelIds));
  return { constraints: inOrder(set).flatMap((a) => a.constraints.filter((c) => c.kind !== 'paint')), fixedLabels: lettering };
}

/** Whether a paint hides what lies under it everywhere it draws. */
function opaque(doc: LogoDocument, p: Paint | Gradient): boolean {
  if (p.kind === 'solid') return p.opacity >= 1;
  const gradient = p.kind === 'gradient' ? p.gradient : p.kind === 'shared' ? doc.gradients.find((g) => g.id === p.gradientId)?.gradient : p;
  return !!gradient && gradient.stops.every((st) => st.opacity >= 1);
}

/**
 * The painting order solved outlines are stacked by: the one the fit stacked
 * them by, so solving with no constraints stacks them as fitting did. A shape
 * hides what lies under it where the paint tracing gave it (separation's fit
 * for its label) does; one with none, where its paint does.
 */
export function solvedStackOrder(doc: LogoDocument): StackOrder {
  const byLabel = new Map(doc.shapes.filter((s) => s.labelId !== undefined).map((s) => [s.labelId!, s]));
  const fitted = new Map((tracedLabels(doc)?.paints ?? []).map((p) => [p.labelId, p.fit]));
  return {
    rank: (label) => byLabel.get(label)?.order ?? -1,
    above: (upper, lower) => {
      const u = byLabel.get(upper);
      const l = byLabel.get(lower);
      return !!u && !!l && u.order > l.order;
    },
    opaque: (label) => {
      const s = byLabel.get(label);
      return !!s && opaque(doc, fitted.get(label) ?? s.paint);
    },
  };
}

/** Label px: how far around a letter's hidden part the map must stay as it was, or hide the letter, for that part to stay hidden (hiddenKept). */
const HIDDEN_NEAR = 2;

/**
 * Whether an outline a letter has stays hidden where it reaches past the
 * letter's own pixels: wherever it does, and within HIDDEN_NEAR of there,
 * the map as the solved outlines draw it (`after`) is the map as they were
 * (`before`), or gives the pixel to a shape that `hides` the letter.
 */
function hiddenKept(outline: Geometry, label: number, layer: LabelLayer, before: Uint16Array, after: Uint16Array, hides: (upper: number) => boolean): boolean {
  const { width: w, height: h, bounds: b } = layer;
  const toMap = invert([b.width / w, 0, 0, b.height / h, b.x, b.y]);
  const drawn = fillOutlines(new Map([[label, typedToPath(transformGeometry(typedToPath(outline), toMap)).contours]]), w, h).data;
  const kept = (k: number) => after[k] === before[k] || (after[k] !== label && after[k] !== 0 && hides(after[k]!));
  /** Whether the map, within HIDDEN_NEAR of a pixel, is as it was or hides the letter. */
  const keptAround = (x: number, y: number) => {
    for (let dy = -HIDDEN_NEAR; dy <= HIDDEN_NEAR; dy++) {
      for (let dx = -HIDDEN_NEAR; dx <= HIDDEN_NEAR; dx++) {
        const [u, v] = [x + dx, y + dy];
        if (dx * dx + dy * dy <= HIDDEN_NEAR * HIDDEN_NEAR && u >= 0 && v >= 0 && u < w && v < h && !kept(v * w + u)) return false;
      }
    }
    return true;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (drawn[k] && before[k] !== label && !keptAround(x, y)) return false;
    }
  }
  return true;
}

/** A geometry's box in logo coordinates. */
export function boxOf(g: Geometry): Bounds | null {
  return localBounds(typedToPath(g));
}

/** The map that takes one box onto another, or the identity where either is flat. */
function boxMap(from: Bounds | null, to: Bounds | null): Matrix {
  if (!from || !to || !from.width || !from.height) return IDENTITY;
  const sx = to.width / from.width;
  const sy = to.height / from.height;
  return [sx, 0, 0, sy, to.x - from.x * sx, to.y - from.y * sy];
}

/** The union of boxes, or null for none. */
function union(boxes: (Bounds | null)[]): Bounds | null {
  const bs = boxes.filter((b): b is Bounds => !!b);
  if (!bs.length) return null;
  const x0 = Math.min(...bs.map((b) => b.x));
  const y0 = Math.min(...bs.map((b) => b.y));
  const x1 = Math.max(...bs.map((b) => b.x + b.width));
  const y1 = Math.max(...bs.map((b) => b.y + b.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** A shape on its solved outline, its own gradients moved by m, the map of its visible outline's box. */
function follow(shape: Shape, geometry: Geometry, m: Matrix): Shape {
  const hasOwn = shape.paint.kind === 'gradient' || !!shape.fitted;
  // Where neither box moved, the gradients in box units stay exactly as they are.
  if (hasOwn && m.every((v, i) => v === IDENTITY[i]) && boxToLogo(shape.geometry).every((v, i) => v === boxToLogo(geometry)[i])) return { ...shape, geometry };
  const moved = (g: Gradient) => ownGradientFromLogoSpace(geometry, moveGradient(ownGradientToLogoSpace(shape.geometry, g), m));
  const paint: Paint = shape.paint.kind === 'gradient' ? { kind: 'gradient', gradient: moved(shape.paint.gradient) } : shape.paint;
  return { ...shape, geometry, paint, ...(shape.fitted ? { fitted: moved(shape.fitted) } : {}) };
}

/** A solved document with its stacking laid open, for the measuring tools and tests, as fitAndStack's. */
export interface SolveAndStack {
  /** The document solved: what accepting or reverting gives. */
  stacked: LogoDocument;
  /** The same shapes cut at their shared boundaries. */
  cut: LogoDocument;
  /** The cut shapes with each shape's continuations drawn as a shape of their own just above it. */
  pieces: LogoDocument;
  /** The label map the shapes were stacked on: as the solved outlines draw it. */
  labels: LabelLayer;
  /** Each shape's visible outline as it was, solved with the document's own accepted suggestions rather than the set, by label, in logo coordinates: what `cut`'s outlines were before this solve. */
  before: Map<number, Geometry>;
  /** Where the set's symmetries pair a boundary with nothing, so it keeps its own fit: those stretches of the cut outlines, each an open contour, in logo coordinates; null where the set has no symmetry. */
  own: Geometry | null;
  /**
   * The stretches drawn as curves that the set's widths hold one width from
   * the other side of their band or gap, in logo coordinates: each one's
   * points, the other side's, the width, and the constraint and pair (its
   * index among the constraint's pairs) holding it (fit/widths.ts). A missing
   * gap's constraint is a width of its own, not in the set: its two pairs are
   * the gap there was and the one it cuts.
   */
  held: HeldStretch[];
}

/**
 * The document with its shapes' outlines solved with `set` in place of the
 * accepted suggestions it has, and painted as its mirrored paints say (see
 * the top of this file), with its stacking laid open. Throws a SolveError
 * where the set can't be held.
 */
export function solveAndStack(doc: LogoDocument, set: readonly AcceptedSuggestion[]): SolveAndStack {
  const layer = tracedLabels(doc);
  if (!layer || !doc.shapes.some((s) => s.labelId !== undefined)) throw new SolveError('Separate, trace and fit the logo before accepting suggestions.');
  const edges = doc.layers.find((l): l is EdgesLayer => l.kind === 'edges' && l.id === SEPARATION_LAYERS.edges);
  const accepted = inOrder(set);
  const labelOf = new Map(doc.shapes.map((s) => [s.id, s.labelId]));
  const glows = doc.glows ?? [];
  const groups = glows.map((g) => g.shapeIds.map((id) => labelOf.get(id)).filter((l): l is number => l !== undefined));
  // The outlines solved with the set.
  const order = solvedStackOrder(doc);
  const after = fitOutlines(layer, edges, order, undefined, { solve: solveInput(doc, accepted), groups });
  // Lettering stays exactly as the document has it, and a set that would
  // change it is refused. Its outlines may have been fitted by another
  // JavaScript engine, which draws them differently in the last digits
  // (#75), so they are judged against what this run draws without the set:
  // its visible outline, and its stacked outline where the document's isn't
  // this run's exactly, solved with the document's own set and stacking order.
  // A letter's stacked outline differs from its visible one only under the
  // shapes it carries on under, out of sight, and how deep it goes there
  // scales with the logo's size: a set that moves the logo's outer edge, as
  // on a shape nowhere near the letter, or on the far edges of the shape it
  // carries on under, draws that hidden part again. The part the document
  // has is kept while the letter's visible outline stays as it is and that
  // part stays hidden: the map around it as it was, or under shapes that
  // hide the letter.
  const lettering = solveInput(doc).fixedLabels!;
  const same = (a: Geometry | undefined, b: Geometry | undefined) => JSON.stringify(a) === JSON.stringify(b);
  const asStored = doc.shapes.every((s) => s.labelId === undefined || !lettering.has(s.labelId) || same(after.stacked.get(s.labelId), s.geometry));
  // The outlines as they are: visible, and stacked where lettering needs it.
  const before = fitOutlines(layer, edges, asStored ? undefined : order, undefined, { solve: solveInput(doc) });
  for (const s of doc.shapes) {
    const l = s.labelId;
    if (l === undefined || !lettering.has(l)) continue;
    const visible = same(after.cut.get(l), before.cut.get(l));
    if (!visible || !(same(after.stacked.get(l), asStored ? s.geometry : before.stacked.get(l)) || hiddenKept(s.geometry, l, layer, before.map, after.map, (u) => order.above(u, l) && order.opaque(u)))) throw new SolveError(`That would change shape ${l}, and suggestions leave lettering as it is.`);
  }

  // Each shape's paint follows its visible outline's box.
  const maps = new Map(
    doc.shapes.flatMap((s) => {
      const l = s.labelId;
      const to = l === undefined ? undefined : after.cut.get(l);
      return to ? [[s.id, boxMap(boxOf(before.cut.get(l!) ?? s.geometry), boxOf(to))] as const] : [];
    }),
  );
  const newGlows = glows.map((g, i) => ({ ...g, geometry: after.groups[i] ?? g.geometry }));
  // But the mirrored paints in the set, and those it reverts: their paint in the boxes of the visible outlines, as they were and as they are.
  const boxesBefore: PaintBoxes = { shape: (l) => boxOf(before.cut.get(l) ?? doc.shapes.find((s) => s.labelId === l)!.geometry), glow: (i) => boxOf(glows[i]!.geometry) };
  const mirrored = mirrorPaints(doc, accepted, layer, lettering, boxesBefore);
  const placed = (box: Bounds | null, g: Gradient) => (box ? moveGradient(g, fromBox(box)) : null);
  /** A shape on an outline, painted as a mirrored paint says, or following its outline. */
  const paintedOn = (s: Shape, geometry: Geometry): Shape => {
    const moved = follow(s, geometry, maps.get(s.id)!);
    const v: ShapePaint | undefined = mirrored.paint.shapes.get(s.labelId!);
    if (!v) return moved;
    if (v.paint.kind === 'solid') return { ...moved, paint: v.paint, flat: v.flat };
    const logo = placed(boxOf(after.cut.get(s.labelId!)!), v.paint.gradient);
    return logo ? { ...moved, paint: { kind: 'gradient', gradient: ownGradientFromLogoSpace(geometry, logo) }, flat: v.flat } : moved;
  };
  const on = (outlines: Map<number, Geometry>) => doc.shapes.map((s) => (maps.has(s.id) ? paintedOn(s, outlines.get(s.labelId!)!) : s));
  // Lettering on the outline the document has.
  const kept = new Map(after.stacked);
  for (const s of doc.shapes) if (s.labelId !== undefined && lettering.has(s.labelId)) kept.set(s.labelId, s.geometry);
  const shapes = on(kept);
  // Each shared gradient with the visible outlines of the shapes and glows it paints; a mirrored glow's as mirrored, in its glow's box.
  const gradients = doc.gradients.map((sg) => {
    const users = doc.shapes.filter((s) => s.paint.kind === 'shared' && s.paint.gradientId === sg.id && s.labelId !== undefined);
    const glowUsers = glows.map((g, i) => ({ g, i })).filter(({ g }) => g.gradientIds.includes(sg.id));
    const v = mirrored.paint.gradients.get(sg.id);
    const own = v && glowUsers.length ? placed(boxOf(newGlows[glowUsers[0]!.i]!.geometry), v) : null;
    if (own) return { ...sg, gradient: own };
    const from = union([...users.map((s) => boxOf(before.cut.get(s.labelId!) ?? s.geometry)), ...glowUsers.map(({ g }) => boxOf(g.geometry))]);
    const to = union([...users.map((s) => boxOf(after.cut.get(s.labelId!) ?? s.geometry)), ...glowUsers.map(({ i }) => boxOf(newGlows[i]!.geometry))]);
    return from && to ? { ...sg, gradient: moveGradient(sg.gradient, boxMap(from, to)) } : sg;
  });
  const { accepted: _old, glows: _glows, ...rest } = doc;
  const stacked: LogoDocument = {
    ...rest,
    layers: [...doc.layers],
    gradients,
    shapes,
    ...(doc.glows ? { glows: newGlows } : {}),
    ...(mirrored.set.length ? { accepted: mirrored.set } : {}),
  };
  const cut: LogoDocument = { ...stacked, shapes: on(after.cut) };
  const pieces: LogoDocument = {
    ...cut,
    shapes: cut.shapes.flatMap((s) => {
      const c = s.labelId === undefined ? undefined : after.continuations.get(s.labelId);
      const original = doc.shapes.find((o) => o.id === s.id)!;
      return c ? [s, { ...paintedOn(original, c), id: `${s.id}-continuations`, order: s.order + 0.5 }] : [s];
    }),
  };
  return { stacked, cut, pieces, labels: { ...layer, data: after.map }, before: before.cut, own: after.own, held: after.held };
}

/** The document with its shapes' outlines solved with `set` in place of the accepted suggestions it has (solveAndStack). */
export function solveShapes(doc: LogoDocument, set: readonly AcceptedSuggestion[]): LogoDocument {
  return solveAndStack(doc, set).stacked;
}

/** The document with one more suggestion accepted: its outlines solved with the set and it. */
export function acceptSuggestion(doc: LogoDocument, suggestion: AcceptedSuggestion): LogoDocument {
  const set = doc.accepted ?? [];
  if (set.some((a) => a.id === suggestion.id)) throw new SolveError(`“${suggestion.label}” is accepted already.`);
  return solveShapes(doc, [...set, suggestion]);
}

/** The document with an accepted suggestion reverted: its outlines solved with the set without it. */
export function revertSuggestion(doc: LogoDocument, id: string): LogoDocument {
  const set = doc.accepted ?? [];
  if (!set.some((a) => a.id === id)) throw new SolveError('That suggestion isn’t accepted.');
  return solveShapes(doc, set.filter((a) => a.id !== id));
}

export type AcceptSuggestionParams = { suggestion: AcceptedSuggestion };
export type RevertSuggestionParams = {
  id: string;
  /** What accepting it did, for the timeline's label. */
  label: string;
};

/** The `accept-suggestion` step: accepts a suggestion (acceptSuggestion), labelled with what accepting it does. */
export const acceptSuggestionStep: StepKind<AcceptSuggestionParams> = {
  kind: 'accept-suggestion',
  run: (input, { suggestion }) => acceptSuggestion(input, suggestion),
  label: ({ suggestion }) => suggestion.label,
};

/** The `revert-suggestion` step: reverts an accepted suggestion (revertSuggestion). */
export const revertSuggestionStep: StepKind<RevertSuggestionParams> = {
  kind: 'revert-suggestion',
  run: (input, { id }) => revertSuggestion(input, id),
  label: ({ label }) => `Reverted “${label}”`,
};
