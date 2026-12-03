// Repainting the test logos (#13, "Done when"): how long repainting may
// take, which shapes the colour target judges, and a repainted document's
// paint carried onto the same shapes cut at their shared boundaries, or made
// opaque, for #6's seam checks. The Node tests and the browser tests share
// them.
import {
  REPAINT,
  SOURCE_LAYER_ID,
  measureOverlay,
  ownGradientFromLogoSpace,
  ownGradientToLogoSpace,
  type ImageLayer,
  type LogoDocument,
  type OverlayReport,
  type Paint,
  type Rasterizer,
  type Shape,
} from '@logo-rewind/engine';
import type { FixtureManifest } from './manifest.ts';
import { labelAt, separationLabels } from './separation.ts';
import { pixelShapes } from './trace.ts';

/** Repainting may take this share of separation's time. */
export const REPAINT_TIME_SHARE = 1;

/** The labels of the shapes a glow lies over, which are repainted with their glow. */
export function glowLabels(doc: LogoDocument): Set<number> {
  return new Set(doc.regions.filter((r) => r.flags.includes('glow')).flatMap((r) => r.labelIds));
}

/** The labels of the shapes repainting flagged as complex shading. */
export function complexLabels(doc: LogoDocument): Set<number> {
  return new Set(doc.regions.filter((r) => r.flags.includes(REPAINT.COMPLEX)).flatMap((r) => r.labelIds));
}

/**
 * The labels the colour target judges in a repainted logo: each shape the
 * manifest marks solid or a simple fade, and each it leaves undetermined that
 * repainting didn't flag as complex shading (#1's rule, as repainting fits
 * it). `leaveOut` names labels to leave out.
 */
export function colorJudgedLabels(doc: LogoDocument, manifest: FixtureManifest, leaveOut: ReadonlySet<number> = new Set()): number[] {
  const complex = complexLabels(doc);
  return manifest.shapes
    .filter((s) => s.paint === 'solid' || s.paint === 'simple-fade' || (s.paint === 'undetermined' && !complex.has(labelAt(doc, s.points[0]!))))
    .map((s) => labelAt(doc, s.points[0]!))
    .filter((l) => !leaveOut.has(l));
}

/** A shape's paint drawn on another outline where it drew on its own: an own gradient re-expressed in the new outline's box. */
function paintOn(from: Shape, geometry: Shape['geometry']): Paint {
  if (from.paint.kind !== 'gradient') return from.paint;
  return { kind: 'gradient', gradient: ownGradientFromLogoSpace(geometry, ownGradientToLogoSpace(from.geometry, from.paint.gradient)) };
}

/**
 * A document of the same shapes on other outlines (fitAndStack's cut shapes,
 * or its pieces, whose continuations are shapes `<id>-continuations`), each
 * painted as `painted` paints the shape of that id.
 */
export function withPaintOf(doc: LogoDocument, painted: LogoDocument): LogoDocument {
  const byId = new Map(painted.shapes.map((s) => [s.id, s]));
  return {
    ...doc,
    shapes: doc.shapes.map((s) => {
      const from = byId.get(s.id) ?? byId.get(s.id.replace(/-continuations$/, ''));
      return from ? { ...s, paint: paintOn(from, s.geometry) } : s;
    }),
  };
}

/**
 * The same document with every shape's paint made opaque, shared gradients
 * too, or only the paint of the shapes `ids` names: a solid colour at full
 * opacity, every gradient stop opaque.
 */
export function opaquePaint(doc: LogoDocument, ids?: ReadonlySet<string>): LogoDocument {
  return {
    ...doc,
    shapes: doc.shapes.map((s) => {
      const p = s.paint;
      if (ids && !ids.has(s.id)) return s;
      if (p.kind === 'solid') return { ...s, paint: { ...p, opacity: 1 } };
      if (p.kind === 'gradient') return { ...s, paint: { kind: 'gradient', gradient: { ...p.gradient, stops: p.gradient.stops.map((st) => ({ ...st, opacity: 1 })) } } };
      return s;
    }),
    gradients: ids ? doc.gradients : doc.gradients.map((g) => ({ ...g, gradient: { ...g.gradient, stops: g.gradient.stops.map((st) => ({ ...st, opacity: 1 })) } })),
  };
}

/**
 * A repainted document measured against the original, its colour judged on
 * `judged` labels, next to the same document with its map drawn pixel for
 * pixel in the same paint (colour not judged).
 */
export async function measureRepaint(doc: LogoDocument, judged: readonly number[], rasterizer: Rasterizer): Promise<{ repainted: OverlayReport; pixels: OverlayReport }> {
  const labels = separationLabels(doc);
  const original = doc.layers.find((l) => l.id === SOURCE_LAYER_ID) as ImageLayer;
  const measure = (result: LogoDocument, colour: readonly number[]) => measureOverlay({ result, original, labels, background: doc.background, rasterizer, colorJudgedLabels: colour });
  const [repainted, pixels] = await Promise.all([measure(doc, judged), measure({ ...doc, shapes: pixelShapes(labels, doc.shapes) }, [])]);
  return { repainted, pixels };
}
