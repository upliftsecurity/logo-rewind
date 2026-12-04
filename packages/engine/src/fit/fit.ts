// Fitting (upliftsecurity/logo-rewind#6): the traced shapes' outlines
// replaced by exact geometry fitted to the shape-label map. The map's
// boundaries (graph.ts) are each fitted once, so shapes that touch share
// their outline exactly: #1's straight runs as single lines and its circles
// as arcs (features.ts), other circular stretches between corners as arcs,
// and the rest as the fewest lines and cubic Béziers within tolerance
// (draw.ts), joined smoothly except where the outline turns a corner
// (knots.ts). The lettering is found afresh as the shapes are fitted
// (lettering.ts).
import { ownGradientFromLogoSpace, ownGradientToLogoSpace } from '../model/gradient.ts';
import type { StepKind } from '../model/step.ts';
import { transformGeometry } from '../model/transform-geometry.ts';
import type { Contour, EdgesLayer, Geometry, Gradient, LabelLayer, LogoDocument, Matrix, Paint, Point, Shape } from '../model/types.ts';
import { LabelContractError, frameFromLabels, labelsOnFrame } from '../measure/frame.ts';
import { REAL_GEOMETRY, outlineFeatures } from '../measure/real-geometry.ts';
import { SEPARATION_LAYERS } from '../separate/separate.ts';
import { tracedLabels } from '../trace/trace.ts';
import { squaredDistance } from '../small/distance.ts';
import { withoutSpecks } from './clean.ts';
import { assemble, drawChain, type ChainDrawing } from './draw.ts';
import { findFeatures } from './features.ts';
import { boundaryGraph, edgeMidpoints, groupLoops, type BoundaryGraph } from './graph.ts';
import { alignSmoothPairs, classifyPieces, concentricArcs, placeKnots, positionKnots, smoothJunctions } from './knots.ts';
import { FIT, FitError } from './params.ts';
import { typedShape } from './typed.ts';
import { balanceDepths } from './balance.ts';
import { findLettering } from './lettering.ts';
import { STACK, labelBoxes, reachOf, sharedRuns, stackShape, type MeasuredRuns, type Reach, type StackNote, type StackOrder } from './stack.ts';
import { fillOutlines, type FilledOutlines } from './fill.ts';
import { SolveError, applyConstraints, type SolveInput } from './solve.ts';
import { applySymmetry } from './symmetry.ts';
import type { ChainWork, Feature } from './work.ts';

export { FIT, FitError } from './params.ts';

/** Fitted outlines by label, in logo coordinates: cut at the shared boundaries, and stacked. */
export interface FittedOutlines {
  /** Each group's visible parts as one outline (groupOutlines), for the groups asked for. */
  groups: (Geometry | null)[];
  /** The map the shapes were stacked on, in the label map's pixels: the fitted map, or solved, as the solved outlines draw it. */
  map: Uint16Array;
  /** Each shape's outline as the map draws it, every boundary drawn by both shapes on it. */
  cut: Map<number, Geometry>;
  /** The same, each shape below another carrying on under it (stack.ts). Without a painting order, the cut outlines. */
  stacked: Map<number, Geometry>;
  /** Shapes that keep their cut outline where they could carry on, and why. */
  notes: StackNote[];
  /** The share of the way across each shape above (`lower:upper`, labels) each shape carries on, as balanced. */
  depths: Map<string, number>;
  /** Each shape's continuations on their own, by label: the stacked outline less the cut one. */
  continuations: Map<number, Geometry>;
  /** Where the solve's symmetries pair a boundary with nothing, so it keeps its own fit: each such stretch of the cut outlines as an open contour, in logo coordinates; null without symmetries. */
  own: Geometry | null;
}

/** What fitting draws besides each shape's own outlines. */
export interface FitOptions {
  /** Constraints the outlines hold exactly (solve.ts). */
  solve?: SolveInput;
  /** Groups of shapes, by label, each drawn as one outline of their visible parts (groupOutlines). */
  groups?: readonly (readonly number[])[];
}

/**
 * The fitted outlines of every shape in a label map, in logo coordinates, by
 * label; stacked by `order` when given, at the depths `depth` gives each
 * shape under each shape above it. Held to `options.solve`'s constraints
 * where given: they are stacked on the map as the solved outlines draw it.
 */
export function fitOutlines(layer: LabelLayer, edges?: EdgesLayer, order?: StackOrder, depth?: (lower: number, upper: number) => number, options: FitOptions = {}): FittedOutlines {
  const { width: w, height: h } = layer;
  const { data: fitted, g, work, drawn, m, base, own: ownParts } = fitBoundaries(layer, edges, options.solve);
  const own = ownParts ? transformGeometry({ kind: 'path', contours: ownParts.map((d) => ({ start: d.start, segments: d.segs.map((x) => x.seg), closed: false })), fillRule: 'nonzero' }, m) : null;
  const cut = cutOutlines(g, work, drawn, m, base ? (c) => drawn[c] !== base[c] : () => false);
  const groups = (options.groups ?? []).map((labels) => groupOutline(g, drawn, m, labels));
  // Solved, the outlines are stacked on the map as they draw it: the fitted
  // map where they haven't moved, and drawn afresh where they have.
  const data = base ? solvedMap(g, base, drawn, fitted, w, h, options.solve!) : fitted;
  const notes: StackNote[] = [];
  const depths = new Map<string, number>();
  const continuations = new Map<number, Geometry>();
  if (!order) return { cut, stacked: cut, notes, depths, continuations, groups, map: data, own };

  // Each shape below another carries on under it, its own boundaries with anything else drawn as fitted.
  const stacked = new Map(cut);
  const inWindow = (r: { x0: number; y0: number; w: number; h: number }, a: Point, b: Point) => Math.max(a.x, b.x) >= r.x0 && Math.min(a.x, b.x) <= r.x0 + r.w && Math.max(a.y, b.y) >= r.y0 && Math.min(a.y, b.y) <= r.y0 + r.h;
  /** Where each shape others cover may carry on, on a map with its drawing, the fit's lines and the runs measured near it; and the logo's box. */
  const reaches = (map: Uint16Array, d: ChainDrawing[], runLayer: LabelLayer, share: (lower: number, upper: number) => number) => {
    const boxes = labelBoxes(map, w, h);
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    for (const b of boxes.values()) [x0, y0, x1, y1] = [Math.min(x0, b.x0), Math.min(y0, b.y0), Math.max(x1, b.x1), Math.max(y1, b.y1)];
    const longer = Math.max(x1 - x0, y1 - y0);
    // The fit's lines that draw straight runs.
    const runLines: { a: Point; b: Point; id: number }[] = [];
    for (const c of d) {
      let at = c.start;
      for (const x of c.segs) {
        if (x.seg.kind === 'line' && x.line >= 0) runLines.push({ a: at, b: x.seg.to, id: x.line });
        at = x.seg.to;
      }
    }
    const measured = measuredRuns(runLayer);
    const out: { label: number; r: Reach; covered: (other: number) => boolean }[] = [];
    for (const [label, loops] of g.outlines) {
      const covered = (other: number) => other !== 0 && order.above(other, label) && order.opaque(other);
      if (!loops.some((loop) => loop.some((u) => covered(u.reversed ? g.chains[u.chain]!.right : g.chains[u.chain]!.left)))) continue;
      const r = reachOf(label, map, w, h, boxes.get(label)!, longer, order, (upper) => share(label, upper));
      if (!r) continue;
      r.lines = runLines.filter(({ a, b }) => inWindow(r, a, b));
      r.runs = { ...measured, runs: measured.runs.filter(({ a, b }) => inWindow(r, a, b)) };
      out.push({ label, r, covered });
    }
    return { out, logo: { x0, y0, x1, y1 } };
  };
  // Solved, each shape carries on at the depths the fit balanced on the map as
  // fitted, so the depths depend on the map alone and a shape the solve leaves
  // alone stacks as fitting stacks it.
  let depthOf = depth;
  if (base && !depth) {
    const fittedDepths = new Map<string, number>();
    const { out, logo } = reaches(fitted, base, layer, () => STACK.DEPTH);
    for (const { label, r, covered } of out) for (const [upper, share] of balanceDepths(r, sharedRuns(r, g, base, covered), fitted, w, logo, order.rank)) fittedDepths.set(`${label}:${upper}`, share);
    for (const [k, v] of fittedDepths) depths.set(k, v);
    depthOf = (lower, upper) => fittedDepths.get(`${lower}:${upper}`) ?? STACK.DEPTH;
  }
  const { out, logo } = reaches(data, drawn, base ? { ...layer, data } : layer, (lower, upper) => depthOf?.(lower, upper) ?? STACK.DEPTH);
  for (const { label, r, covered } of out) {
    if (!depthOf) for (const [upper, share] of balanceDepths(r, sharedRuns(r, g, drawn, covered), data, w, logo, order.rank)) depths.set(`${label}:${upper}`, share);
    const { contours, pieces } = stackShape(r, g, drawn, covered, notes);
    if (!pieces.length) continue;
    stacked.set(label, transformGeometry({ kind: 'path', contours, fillRule: 'nonzero' }, m));
    continuations.set(label, transformGeometry({ kind: 'path', contours: pieces, fillRule: 'nonzero' }, m));
  }
  return { cut, stacked, notes, depths, continuations, groups, map: data, own };
}

/** Each shape's outlines from its chains' drawings, in logo coordinates, by label; `moved` tells the chains solving drew again. */
function cutOutlines(g: BoundaryGraph, work: ChainWork[], drawn: ChainDrawing[], m: Matrix, moved: (chain: number) => boolean): Map<number, Geometry> {
  const cut = new Map<number, Geometry>();
  for (const [label, loops] of g.outlines) {
    const contours = loops.map((loop) => assemble(loop, drawn));
    const alone = loops.every((loop) => loop.every((u) => !g.chains[u.chain]!.right || !g.chains[u.chain]!.left));
    const samples = loops.flatMap((loop) => loop.flatMap((u) => work[u.chain]!.samples));
    const tol = loops.flatMap((loop) => loop.flatMap((u) => [...work[u.chain]!.tol]));
    const fades = loops.some((loop) => loop.some((u) => work[u.chain]!.fade.some((f) => f === 1)));
    const solved = loops.some((loop) => loop.some((u) => moved(u.chain)));
    const local = typedShape(contours, alone, samples, tol, fades, solved) ?? { kind: 'path' as const, contours, fillRule: 'nonzero' as const };
    cut.set(label, transformGeometry(local, m));
  }
  return cut;
}

/** A group of shapes' visible parts as one outline, in logo coordinates (groupOutlines); null for a group the map doesn't have. */
function groupOutline(g: BoundaryGraph, drawn: ChainDrawing[], m: Matrix, labels: readonly number[]): Geometry | null {
  const loops = groupLoops(g, new Set(labels));
  if (!loops.length) return null;
  return transformGeometry({ kind: 'path', contours: loops.map((loop) => assemble(loop, drawn)), fillRule: 'nonzero' }, m);
}

/**
 * The fitted map as solved outlines draw it: where drawing the shapes' cut
 * outlines solved and as fitted gives a pixel's centre to different shapes,
 * the solved outlines'; so too where the map gives a pixel to a shape that
 * neither drawing does (a pixel of the fit's tolerance), near those or alone
 * inside another shape: a boundary moving away would leave it as a notch or
 * a sliver there. Throws a SolveError where solving would make two shapes touch
 * that didn't: drawn as fitted, no pixel of one lies beside one of the other
 * or inside both.
 */
function solvedMap(g: BoundaryGraph, base: ChainDrawing[], drawn: ChainDrawing[], data: Uint16Array, w: number, h: number, solve: SolveInput): Uint16Array {
  const outlines = (d: ChainDrawing[]) => new Map([...g.outlines].map(([label, loops]) => [label, loops.map((loop) => assemble(loop, d))]));
  const before = fillOutlines(outlines(base), w, h);
  const after = fillOutlines(outlines(drawn), w, h);
  const had = touching(before, w, h);
  for (const pair of touching(after, w, h)) {
    if (had.has(pair)) continue;
    const [a, b] = pair.split(':').map(Number) as [number, number];
    const name = solve.name ?? ((l: number) => `shape ${l}`);
    throw new SolveError(`That would make ${name(a)} and ${name(b)} touch.`);
  }
  const out = Uint16Array.from(data);
  const a = after.data;
  const moved = new Uint8Array(w * h);
  for (let k = 0; k < moved.length; k++) if (before.data[k] !== a[k]) moved[k] = 1;
  // The pixels the fit's tolerance gave another shape than both drawings do
  // lay along the boundary as fitted, not as solved: within MOVED_NEAR of a
  // pixel the solved outlines moved, or where no pixel beside one has its
  // shape in the solved drawing (alone inside another), they follow the
  // solved drawing too.
  const near = squaredDistance(moved, w, h);
  const beside = (k: number, l: number) => {
    const x = k % w;
    return (x > 0 && a[k - 1] === l) || (x + 1 < w && a[k + 1] === l) || (k >= w && a[k - w] === l) || (k + w < a.length && a[k + w] === l);
  };
  for (let k = 0; k < out.length; k++) {
    if (moved[k] || (data[k] !== a[k] && (near[k]! <= MOVED_NEAR * MOVED_NEAR || !beside(k, data[k]!)))) out[k] = a[k]!;
  }
  return out;
}

/** Label px: how near a pixel the solved outlines moved the fit's tolerance pixels follow them too (solvedMap). */
const MOVED_NEAR = 2;

/** Pairs of shapes (`a:b`, labels, the lower first) with pixels beside each other or a pixel inside both. */
function touching(map: FilledOutlines, w: number, h: number): Set<string> {
  const pairs = new Set(map.overlaps);
  const d = map.data;
  const pair = (a: number, b: number) => a && b && a !== b && pairs.add(a < b ? `${a}:${b}` : `${b}:${a}`);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (x + 1 < w) pair(d[k]!, d[k + 1]!);
      if (y + 1 < h) pair(d[k]!, d[k + w]!);
    }
  }
  return pairs;
}

/** A label map's boundaries, each fitted once; `m` places the map's pixels in logo coordinates. Solved, `base` is the drawing as fitted. */
export function fitBoundaries(
  layer: LabelLayer,
  edges?: EdgesLayer,
  solve?: SolveInput,
): { data: Uint16Array; g: BoundaryGraph; work: ChainWork[]; features: Feature[]; drawn: ChainDrawing[]; m: Matrix; base?: ChainDrawing[]; own?: ChainDrawing[] } {
  const { width: w, height: h } = layer;
  const data = withoutSpecks(layer.data, w, h, FIT.SPECK);
  const g = boundaryGraph(data, w, h);
  const fadeAt = fadeLookup(layer, data, edges);
  const work: ChainWork[] = g.chains.map((c) => {
    const samples = edgeMidpoints(c);
    const fade = new Uint8Array(samples.length);
    const tol = new Float64Array(samples.length);
    samples.forEach((_, i) => {
      fade[i] = fadeAt(c.corners[i]!, c.corners[(i + 1) % c.corners.length]!) ? 1 : 0;
      tol[i] = fade[i] ? FIT.FADE_TOLERANCE : FIT.TOLERANCE;
    });
    return { samples, tol, fade, owner: new Int32Array(samples.length).fill(-1), knots: [], pieces: [] };
  });

  const features = findFeatures(g, work, layer);
  const smooth = smoothJunctions(g, work);
  for (let c = 0; c < g.chains.length; c++) placeKnots(g, work, features, smooth, c);
  alignSmoothPairs(work, smooth);
  classifyPieces(work);
  concentricArcs(g, work, features);
  positionKnots(g, work);
  const drawn = work.map((cw, c) => drawChain(g, cw, c));
  const m: Matrix = [layer.bounds.width / w, 0, 0, layer.bounds.height / h, layer.bounds.x, layer.bounds.y];
  if (!solve?.constraints.length) return { data, g, work, features, drawn, m };
  if (solve.constraints.some((c) => c.kind === 'mirror' || c.kind === 'turn')) {
    // Symmetries: the units drawn from their copies; chains whose knots moved, again.
    const sym = applySymmetry(g, work, features, smooth, m, solve);
    const solved = drawn.map((d, c) => sym.drawn.get(c) ?? (sym.dirty.has(c) ? drawChain(g, work[c]!, c) : d));
    return { data, g, work, features, drawn: solved, m, base: drawn, own: [...sym.own.parts, ...[...sym.own.chains].map((c) => solved[c]!)] };
  }
  const dirty = applyConstraints(g, work, features, smooth, m, solve);
  return { data, g, work, features, drawn: drawn.map((d, c) => (dirty.has(c) ? drawChain(g, work[c]!, c) : d)), m, base: drawn };
}

/**
 * Each group of shapes' visible parts as one outline, in logo coordinates,
 * by label: the boundaries the fit draws between a shape of the group and
 * anything else, fitted as for the shapes' own outlines (fitOutlines' cut
 * outlines), so it runs exactly along them, with no edge where two of the
 * group's shapes meet. A path, filled nonzero; null for a group the map
 * doesn't have.
 */
export function groupOutlines(layer: LabelLayer, edges: EdgesLayer | undefined, groups: readonly (readonly number[])[], solve?: SolveInput): (Geometry | null)[] {
  const { g, drawn, m } = fitBoundaries(layer, edges, solve);
  return groups.map((labels) => groupOutline(g, drawn, m, labels));
}

/**
 * The straight runs the measuring tools read on a label map (#1's, each
 * listed once), in map pixels, with their band and end margin in map pixels:
 * where an anchor point would break a run, and where it would not. None for a
 * map coarser than the label contract, which has no measuring frame.
 */
function measuredRuns(layer: LabelLayer): MeasuredRuns {
  let frame;
  try {
    frame = frameFromLabels(layer);
  } catch (e) {
    if (e instanceof LabelContractError) return { runs: [], band: 0, endMargin: 0 };
    throw e;
  }
  const sx = layer.bounds.width / layer.width;
  const sy = layer.bounds.height / layer.height;
  const fromFrame = (p: Point): Point => ({ x: (p.x / frame.scale + frame.originX - layer.bounds.x) / sx, y: (p.y / frame.scale + frame.originY - layer.bounds.y) / sy });
  const { runs } = outlineFeatures(labelsOnFrame(frame, layer), frame.width, frame.height);
  const toMap = 1 / (frame.scale * Math.max(sx, sy));
  return {
    runs: runs.map(({ line, t0, t1 }) => ({
      a: fromFrame({ x: line.cx + line.dx * t0, y: line.cy + line.dy * t0 }),
      b: fromFrame({ x: line.cx + line.dx * t1, y: line.cy + line.dy * t1 }),
    })),
    band: REAL_GEOMETRY.BAND * toMap,
    endMargin: REAL_GEOMETRY.END_MARGIN * toMap,
  };
}

/** Whether a pixel edge (between two corners) lies on a fade: the shapes either side of it are marked fading there. */
function fadeLookup(layer: LabelLayer, data: Uint16Array, edges?: EdgesLayer): (a: Point, b: Point) => boolean {
  if (!edges) return () => false;
  const { width: w, height: h, bounds } = layer;
  const markAt = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= w || y >= h || !data[y * w + x]) return 0;
    // The label pixel's centre, in logo coordinates, on the edges layer.
    const lx = bounds.x + ((x + 0.5) * bounds.width) / w;
    const ly = bounds.y + ((y + 0.5) * bounds.height) / h;
    const ex = Math.floor(((lx - edges.bounds.x) * edges.width) / edges.bounds.width);
    const ey = Math.floor(((ly - edges.bounds.y) * edges.height) / edges.bounds.height);
    if (ex < 0 || ey < 0 || ex >= edges.width || ey >= edges.height) return 0;
    return edges.data[ey * edges.width + ex]!;
  };
  return (a, b) => {
    // The two pixels either side of the edge.
    const [p, q] = a.y === b.y ? [[Math.min(a.x, b.x), a.y - 1], [Math.min(a.x, b.x), a.y]] : [[a.x - 1, Math.min(a.y, b.y)], [a.x, Math.min(a.y, b.y)]];
    const marks = [markAt(p![0]!, p![1]!), markAt(q![0]!, q![1]!)].filter((v) => v !== 0);
    return marks.length > 0 && marks.every((v) => v === 2);
  };
}

/**
 * A shape on a new outline: its own gradient, and any fitted gradient it
 * keeps, re-expressed in the new outline's box, so each draws where it drew.
 */
function onOutline(shape: Shape, geometry: Geometry): Shape {
  const moved = (g: Gradient) => ownGradientFromLogoSpace(geometry, ownGradientToLogoSpace(shape.geometry, g));
  const paint: Paint = shape.paint.kind === 'gradient' ? { kind: 'gradient', gradient: moved(shape.paint.gradient) } : shape.paint;
  return { ...shape, geometry, paint, ...(shape.fitted ? { fitted: moved(shape.fitted) } : {}) };
}

/** Whether a paint hides what lies under it everywhere it draws. */
function opaquePaint(doc: LogoDocument, p: Paint): boolean {
  const gradient = p.kind === 'gradient' ? p.gradient : p.kind === 'shared' ? doc.gradients.find((g) => g.id === p.gradientId)?.gradient : null;
  if (p.kind === 'solid') return p.opacity >= 1;
  return !!gradient && gradient.stops.every((st) => st.opacity >= 1);
}

/**
 * The document's painting order for stacking, by label: a shape painted
 * above another hides what lies under it where its paint is opaque.
 */
export function stackOrder(doc: LogoDocument): StackOrder {
  const byLabel = new Map(doc.shapes.filter((s) => s.labelId !== undefined).map((s) => [s.labelId!, s]));
  return {
    rank: (label) => byLabel.get(label)?.order ?? -1,
    above: (upper, lower) => {
      const u = byLabel.get(upper);
      const l = byLabel.get(lower);
      return !!u && !!l && u.order > l.order;
    },
    opaque: (label) => {
      const s = byLabel.get(label);
      return !!s && opaquePaint(doc, s.paint);
    },
  };
}

/** A fit with its stacking laid open, for the measuring tools and tests. */
export interface FitAndStack {
  /** Each shape below another carrying on under it: what the `fit` step gives. */
  stacked: LogoDocument;
  /** The same shapes cut at their shared boundaries. */
  cut: LogoDocument;
  /** The cut shapes with each shape's continuations drawn as a shape of their own just above it. */
  pieces: LogoDocument;
  /** The share of the way across each shape above (`lower:upper`, labels) each shape carries on. */
  depths: Map<string, number>;
  /** Shapes that keep part of their cut outline where they could carry on, and why. */
  notes: StackNote[];
}

/**
 * Fits the traced shapes' outlines to the document's shape-label map: each
 * shape with a label keeps everything but its outline. The lettering is found
 * afresh (findLettering); layers, gradients and other regions stay as they
 * are. Each shape below another carries on under it (stacking); the cut
 * shapes and the continuations come back too.
 */
export function fitAndStack(doc: LogoDocument): FitAndStack {
  const layer = tracedLabels(doc);
  if (!layer) throw new FitError('Separate the logo into shapes before fitting them.');
  if (!doc.shapes.some((s) => s.labelId !== undefined)) throw new FitError('Trace the logo before fitting its shapes.');
  const edges = doc.layers.find((l): l is EdgesLayer => l.kind === 'edges' && l.id === SEPARATION_LAYERS.edges);
  const fitted = fitOutlines(layer, edges, stackOrder(doc));
  const regions = findLettering(doc);
  // Fitting again drops the accepted suggestions.
  const { accepted: _accepted, ...rest } = doc;
  const withOutlines = (outlines: Map<number, Geometry>): LogoDocument => ({
    ...rest,
    layers: [...doc.layers],
    regions,
    shapes: doc.shapes.map((s) => {
      const geometry = s.labelId === undefined ? undefined : outlines.get(s.labelId);
      return geometry ? onOutline(s, geometry) : s;
    }),
  });
  const cut = withOutlines(fitted.cut);
  const pieces: LogoDocument = {
    ...cut,
    shapes: cut.shapes.flatMap((s) => {
      const c = s.labelId === undefined ? undefined : fitted.continuations.get(s.labelId);
      const original = doc.shapes.find((o) => o.id === s.id)!;
      return c ? [s, { ...onOutline(original, c), id: `${s.id}-continuations`, order: s.order + 0.5 }] : [s];
    }),
  };
  return { stacked: withOutlines(fitted.stacked), cut, pieces, depths: fitted.depths, notes: fitted.notes };
}

/**
 * Fits the traced shapes' outlines to the document's shape-label map, each
 * shape below another carrying on under it (fitAndStack).
 */
export function fitShapes(doc: LogoDocument): LogoDocument {
  return fitAndStack(doc).stacked;
}

/** The `fit` step: fits the version's traced shapes (fitShapes). */
export const fitStep: StepKind<Record<string, never>> = {
  kind: 'fit',
  run: (input) => fitShapes(input),
  label: (_params, output) => `Fitted ${output.shapes.length} ${output.shapes.length === 1 ? 'shape' : 'shapes'}`,
};
