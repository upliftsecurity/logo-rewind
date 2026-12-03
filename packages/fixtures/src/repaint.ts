// Repainting the test logos (#13, "Done when"): how long repainting may
// take, which shapes the colour target judges, and a repainted document's
// paint carried onto the same shapes cut at their shared boundaries, or made
// opaque, for #6's seam checks. The Node tests and the browser tests share
// them.
import {
  REPAINT,
  SEPARATION_LAYERS,
  SOURCE_LAYER_ID,
  gradientRgbaAt,
  invert,
  measureOverlay,
  seamView,
  viewSvg,
  ownGradientFromLogoSpace,
  ownGradientToLogoSpace,
  withoutGlows,
  type Glow,
  type ImageLayer,
  type LabelLayer,
  type Point,
  type LogoDocument,
  type OverlayReport,
  type Paint,
  type Rasterizer,
  type Shape,
} from '@logo-rewind/engine';
import type { FixtureManifest } from './manifest.ts';
import { labelAt, separationLabels } from './separation.ts';
import { outlinePoints } from './stack.ts';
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
 * painted as `painted` paints the shape of that id, with `painted`'s glows
 * and shared gradients.
 */
export function withPaintOf(doc: LogoDocument, painted: LogoDocument): LogoDocument {
  const byId = new Map(painted.shapes.map((s) => [s.id, s]));
  return {
    ...withoutGlows(doc),
    gradients: painted.gradients,
    ...(painted.glows ? { glows: painted.glows } : {}),
    shapes: doc.shapes.map((s) => {
      const from = byId.get(s.id) ?? byId.get(s.id.replace(/-continuations$/, ''));
      return from ? { ...s, paint: paintOn(from, s.geometry) } : s;
    }),
  };
}

/**
 * The same document with every shape's paint made opaque, shared gradients
 * too, or only the paint of the shapes `ids` names: a solid colour at full
 * opacity, every gradient stop opaque. Glows stay as they are.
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
  const [repainted, pixels] = await Promise.all([measure(doc, judged), measure({ ...withoutGlows(doc), shapes: pixelShapes(labels, doc.shapes) }, [])]);
  return { repainted, pixels };
}

/** The document with only its glows drawn: every shape's paint transparent. */
export function glowsAlone(doc: LogoDocument): LogoDocument {
  const clear = { kind: 'solid' as const, color: { r: 0, g: 0, b: 0 }, opacity: 0 };
  return { ...doc, shapes: doc.shapes.map((s) => ({ ...s, paint: clear })) };
}

/**
 * A glow's opacity at a point in logo coordinates: its gradients laid one
 * over another. With `eightBit`, as a renderer draws them: each gradient's
 * opacity, and each glow drawn so far, in steps of 1 in 255.
 */
export function glowOpacityAt(doc: LogoDocument, glow: Glow, x: number, y: number, eightBit = false): number {
  let a = 0;
  for (const id of glow.gradientIds) {
    const g = doc.gradients.find((sg) => sg.id === id)!.gradient;
    let o = gradientRgbaAt(g, x, y, g.transform ? invert(g.transform) : undefined)[3];
    if (eightBit) o = Math.round(o * 255) / 255;
    a = o + a * (1 - o);
    if (eightBit) a = Math.round(a * 255) / 255;
  }
  return a;
}

/** The original lifted off its background, laid over white: separation's paint samples over white, as an opaque image on the frame. */
export function liftedOverWhite(doc: LogoDocument): ImageLayer {
  const samples = doc.layers.find((l) => l.id === SEPARATION_LAYERS.paintSamples) as ImageLayer;
  const { width, height, data } = samples.image;
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]! / 255;
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(255 * (1 - a) + a * data[i + c]!);
    out[i + 3] = 255;
  }
  return { kind: 'image', id: 'lifted', bounds: samples.bounds, image: { width, height, data: out } };
}

const BLACK = { kind: 'solid' as const, color: { r: 0, g: 0, b: 0 }, opacity: 1 };

/** How a glow's outline compares with its shapes' visible parts. */
export interface GlowOutlineMatch {
  /** The furthest any point along the glow's outline lies from its shapes' outlines (logo px). */
  off: number;
  /** The area the glow's outline encloses, and its shapes' together. */
  area: { glow: number; shapes: number };
  /** The glow outline's length, and the length of its shapes' outlines that no two of them share. */
  length: { glow: number; outer: number };
}

/**
 * A glow's outline against its shapes' visible parts (`cut`: fitAndStack's
 * cut shapes), each followed in points at most `step` apart. It runs exactly
 * along them, with no edge where two of them meet, when it lies on their
 * outlines, encloses the area they do together, and is as long as the parts
 * of their outlines no two of them share.
 */
export function glowOutlineMatch(glow: Glow, cut: LogoDocument, step = 0.1): GlowOutlineMatch {
  const under = cut.shapes.filter((s) => glow.shapeIds.includes(s.id));
  const lines = under.map((_, i) => outlinePoints({ ...cut, shapes: under }, i, step));
  const own = outlinePoints({ ...cut, shapes: [{ ...under[0]!, geometry: glow.geometry }] }, 0, step);
  // Every piece of the shapes' outlines in a grid.
  const cell = 2;
  const grid = new Map<string, { shape: number; a: Point; b: Point }[]>();
  lines.forEach((contours, shape) => {
    for (const pts of contours) {
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i]!;
        const b = pts[i + 1]!;
        for (let gx = Math.floor(Math.min(a.x, b.x) / cell); gx <= Math.floor(Math.max(a.x, b.x) / cell); gx++) {
          for (let gy = Math.floor(Math.min(a.y, b.y) / cell); gy <= Math.floor(Math.max(a.y, b.y) / cell); gy++) {
            const key = `${gx},${gy}`;
            if (!grid.has(key)) grid.set(key, []);
            grid.get(key)!.push({ shape, a, b });
          }
        }
      }
    }
  });
  const toPiece = (p: Point, a: Point, b: Point) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
  };
  /** The distance from a point to the nearest outline of the shapes but `except`, looked for within a cell. */
  const nearest = (p: Point, except = -1) => {
    let d = Infinity;
    for (let gx = Math.floor(p.x / cell) - 1; gx <= Math.floor(p.x / cell) + 1; gx++) {
      for (let gy = Math.floor(p.y / cell) - 1; gy <= Math.floor(p.y / cell) + 1; gy++) {
        for (const piece of grid.get(`${gx},${gy}`) ?? []) if (piece.shape !== except) d = Math.min(d, toPiece(p, piece.a, piece.b));
      }
    }
    return d;
  };
  const signedArea = (pts: Point[]) => {
    let a = 0;
    for (let i = 0; i < pts.length; i++) a += pts[i]!.x * pts[(i + 1) % pts.length]!.y - pts[(i + 1) % pts.length]!.x * pts[i]!.y;
    return a / 2;
  };
  const length = (pts: Point[]) => {
    let l = 0;
    for (let i = 0; i + 1 < pts.length; i++) l += Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y);
    return l;
  };
  let off = 0;
  for (const pts of own) for (const p of pts) off = Math.max(off, nearest(p));
  // The pieces of the shapes' outlines no two of them share: their middles lie on no other shape's outline.
  let outer = 0;
  lines.forEach((contours, shape) => {
    for (const pts of contours) {
      for (let i = 0; i + 1 < pts.length; i++) {
        const m = { x: (pts[i]!.x + pts[i + 1]!.x) / 2, y: (pts[i]!.y + pts[i + 1]!.y) / 2 };
        if (nearest(m, shape) > 0.02) outer += Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y);
      }
    }
  });
  return {
    off,
    area: { glow: Math.abs(own.reduce((s, pts) => s + signedArea(pts), 0)), shapes: lines.reduce((s, contours) => s + Math.abs(contours.reduce((t, pts) => t + signedArea(pts), 0)), 0) },
    length: { glow: own.reduce((s, pts) => s + length(pts), 0), outer },
  };
}

/**
 * A glow drawn alone with no background at `size`: the largest difference
 * (0 to 255) between its alpha and its gradients' own opacity at the pixel's
 * centre, over the pixels more than one pixel inside its outline (each with
 * its eight neighbours wholly inside). Each gradient is its own element, so
 * the renderer keeps each one's opacity, and the glow laid up so far, in
 * steps of 1 in 255; the opacity it is held to is reckoned the same way, as
 * two or three such roundings together stray past 1 in 255 from the exact
 * opacity with no line anywhere.
 */
export async function glowAloneGap(doc: LogoDocument, glow: Glow, labels: LabelLayer, size: number, rasterizer: Rasterizer): Promise<{ worst: number; judged: number; at: Point | null }> {
  const view = seamView(labels, size);
  const { width: W, height: H, area, scale } = view;
  const only: LogoDocument = { ...glowsAlone(doc), background: null, layers: [], regions: [], glows: [glow] };
  const silhouette: LogoDocument = { ...withoutGlows(doc), background: null, layers: [], regions: [], gradients: [], shapes: [{ id: 'glow', order: 0, geometry: glow.geometry, paint: BLACK, flat: BLACK }] };
  const [d, s] = await Promise.all([rasterizer.rasterize(viewSvg(only, area), W, H), rasterizer.rasterize(viewSvg(silhouette, area), W, H)]);
  const inside = (i: number, j: number) => i >= 0 && j >= 0 && i < W && j < H && s.data[(j * W + i) * 4 + 3] === 255;
  let worst = 0;
  let judged = 0;
  let at: Point | null = null;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      let all = true;
      for (let dj = -1; dj <= 1 && all; dj++) for (let di = -1; di <= 1 && all; di++) all = inside(i + di, j + dj);
      if (!all) continue;
      judged++;
      const p = { x: area.x + (i + 0.5) / scale, y: area.y + (j + 0.5) / scale };
      const gap = Math.abs(d.data[(j * W + i) * 4 + 3]! - 255 * glowOpacityAt(doc, glow, p.x, p.y, true));
      if (gap > worst) [worst, at] = [gap, p];
    }
  }
  return { worst, judged, at };
}
