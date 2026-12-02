// Fitting (upliftsecurity/logo-rewind#6): the traced shapes' outlines
// replaced by exact geometry fitted to the shape-label map. The map's
// boundaries (graph.ts) are each fitted once, so shapes that touch share
// their outline exactly: #1's straight runs as single lines and its circles
// as arcs (features.ts), other circular stretches between corners as arcs,
// and the rest as the fewest lines and cubic Béziers within tolerance
// (draw.ts), joined smoothly except where the outline turns a corner
// (knots.ts).
import { ownGradientFromLogoSpace, ownGradientToLogoSpace } from '../model/gradient.ts';
import type { StepKind } from '../model/step.ts';
import { transformGeometry } from '../model/transform-geometry.ts';
import type { EdgesLayer, Geometry, LabelLayer, LogoDocument, Matrix, Paint, Point, Shape } from '../model/types.ts';
import { SEPARATION_LAYERS } from '../separate/separate.ts';
import { tracedLabels } from '../trace/trace.ts';
import { withoutSpecks } from './clean.ts';
import { assemble, drawChain } from './draw.ts';
import { findFeatures } from './features.ts';
import { boundaryGraph, edgeMidpoints } from './graph.ts';
import { alignSmoothPairs, classifyPieces, concentricArcs, placeKnots, positionKnots, smoothJunctions } from './knots.ts';
import { FIT, FitError } from './params.ts';
import { typedShape } from './typed.ts';
import type { ChainWork } from './work.ts';

export { FIT, FitError } from './params.ts';

/** The fitted outlines of every shape in a label map, in logo coordinates, by label. */
export function fitOutlines(layer: LabelLayer, edges?: EdgesLayer): Map<number, Geometry> {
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

  // Each shape's outlines from its chains, in logo coordinates.
  const m: Matrix = [layer.bounds.width / w, 0, 0, layer.bounds.height / h, layer.bounds.x, layer.bounds.y];
  const out = new Map<number, Geometry>();
  for (const [label, loops] of g.outlines) {
    const contours = loops.map((loop) => assemble(loop, drawn));
    const alone = loops.every((loop) => loop.every((u) => !g.chains[u.chain]!.right || !g.chains[u.chain]!.left));
    const samples = loops.flatMap((loop) => loop.flatMap((u) => work[u.chain]!.samples));
    const tol = loops.flatMap((loop) => loop.flatMap((u) => [...work[u.chain]!.tol]));
    const fades = loops.some((loop) => loop.some((u) => work[u.chain]!.fade.some((f) => f === 1)));
    const local = typedShape(contours, alone, samples, tol, fades) ?? { kind: 'path' as const, contours, fillRule: 'nonzero' as const };
    out.set(label, transformGeometry(local, m));
  }
  return out;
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

/** A shape's paint on its new outline: an own gradient re-expressed in the new outline's box, so it draws where it drew. */
function repaint(shape: Shape, geometry: Geometry): Paint {
  if (shape.paint.kind !== 'gradient') return shape.paint;
  return { kind: 'gradient', gradient: ownGradientFromLogoSpace(geometry, ownGradientToLogoSpace(shape.geometry, shape.paint.gradient)) };
}

/**
 * Fits the traced shapes' outlines to the document's shape-label map: each
 * shape with a label keeps everything but its outline. Layers, gradients and
 * regions stay as they are.
 */
export function fitShapes(doc: LogoDocument): LogoDocument {
  const layer = tracedLabels(doc);
  if (!layer) throw new FitError('Separate the logo into shapes before fitting them.');
  if (!doc.shapes.some((s) => s.labelId !== undefined)) throw new FitError('Trace the logo before fitting its shapes.');
  const edges = doc.layers.find((l): l is EdgesLayer => l.kind === 'edges' && l.id === SEPARATION_LAYERS.edges);
  const fitted = fitOutlines(layer, edges);
  const shapes = doc.shapes.map((s) => {
    const geometry = s.labelId === undefined ? undefined : fitted.get(s.labelId);
    return geometry ? { ...s, geometry, paint: repaint(s, geometry) } : s;
  });
  return { ...doc, layers: [...doc.layers], shapes };
}

/** The `fit` step: fits the version's traced shapes (fitShapes). */
export const fitStep: StepKind<Record<string, never>> = {
  kind: 'fit',
  run: (input) => fitShapes(input),
  label: (_params, output) => `Fitted ${output.shapes.length} ${output.shapes.length === 1 ? 'shape' : 'shapes'}`,
};
