// The logo without its own background (docs/SMALL-SIZES.md, "The logo without
// its background"): which colour is the background, which paint is
// background-like, and the two documents whose renders give the cut-out.
import type { Color, Gradient, GradientStop, LogoDocument, Paint, Shape, SolidPaint } from '../model/types.ts';
import { deltaE2000, rgbToLab } from '../measure/color-math.ts';
import { shapeBounds, logoBounds } from '../export/frame.ts';
import { typedToPath, transformGeometry } from '../model/transform-geometry.ts';
import { geometryTransform } from '../model/geometry.ts';

/** Below this CIEDE2000 difference from the background colour, a colour is background-like (the measuring tools' rule). */
export const BACKGROUND_DELTA_E = 2;

/** Whether a colour is the background's, to the measuring tools' rule (under 2 ΔE2000). */
export function isBackgroundLike(c: Color, background: Color): boolean {
  return deltaE2000(...rgbToLab(c.r, c.g, c.b), ...rgbToLab(background.r, background.g, background.b)) < BACKGROUND_DELTA_E;
}

/** The gradient a shape's paint draws with, or null for a solid paint. */
export function paintGradient(doc: LogoDocument, paint: Paint): Gradient | null {
  if (paint.kind === 'gradient') return paint.gradient;
  if (paint.kind === 'shared') return doc.gradients.find((g) => g.id === paint.gradientId)?.gradient ?? null;
  return null;
}

/** The colours a paint draws: its colour, or each of its gradient's stops. */
function paintColors(doc: LogoDocument, paint: Paint): Color[] {
  const g = paintGradient(doc, paint);
  return g ? g.stops.map((s) => s.color) : [(paint as SolidPaint).color];
}

// The filled share of a shape's box a backdrop must reach: a tracer's backdrop
// rectangle, drawn as a path with curve commands, fills all of it.
const BACKDROP_FILL = 0.99;

/** Area enclosed by a shape's outline, from its corners and finely spaced curve points (the shoelace formula). */
function outlineArea(shape: Shape): number {
  const path = transformGeometry(typedToPath(shape.geometry), geometryTransform(shape.geometry));
  if (path.kind !== 'path') return 0;
  let area = 0;
  for (const c of path.contours) {
    let prev = c.start;
    const add = (p: { x: number; y: number }) => {
      area += prev.x * p.y - p.x * prev.y;
      prev = p;
    };
    for (const seg of c.segments) {
      if (seg.kind === 'cubic') {
        const from = prev;
        for (let i = 1; i <= 16; i++) {
          const t = i / 16;
          const mt = 1 - t;
          add({
            x: mt * mt * mt * from.x + 3 * mt * mt * t * seg.c1.x + 3 * mt * t * t * seg.c2.x + t * t * t * seg.to.x,
            y: mt * mt * mt * from.y + 3 * mt * mt * t * seg.c1.y + 3 * mt * t * t * seg.c2.y + t * t * t * seg.to.y,
          });
        }
      } else add(seg.to);
    }
    add(c.start);
  }
  return Math.abs(area) / 2;
}

/**
 * The background colour the logo is cut out of: the document's, or else the
 * colour of a bottom shape that covers the whole drawing (a tracer's
 * backdrop), painted solid and opaque. Null when there is neither.
 */
export function backgroundColor(doc: LogoDocument): Color | null {
  if (doc.background) return doc.background;
  if (doc.shapes.length < 2) return null;
  const sorted = [...doc.shapes].sort((a, b) => a.order - b.order);
  const bottom = sorted[0]!;
  if (bottom.paint.kind !== 'solid' || bottom.paint.opacity < 1) return null;
  const own = shapeBounds(bottom.geometry);
  const all = logoBounds({ ...doc, shapes: sorted.slice(1) });
  if (!own || !all || own.width <= 0 || own.height <= 0) return null;
  const EPS = 1e-6;
  const holds =
    own.x <= all.x + EPS &&
    own.y <= all.y + EPS &&
    own.x + own.width >= all.x + all.width - 1 - EPS &&
    own.y + own.height >= all.y + all.height - 1 - EPS;
  if (!holds) return null;
  if (outlineArea(bottom) < BACKDROP_FILL * own.width * own.height) return null;
  return { ...bottom.paint.color };
}

/** Whether every colour a shape's paint draws is background-like: the shape draws no logo. */
export function drawsOnlyBackground(doc: LogoDocument, paint: Paint, background: Color): boolean {
  return paintColors(doc, paint).every((c) => isBackgroundLike(c, background));
}

/**
 * The document the preview is framed on: without the shapes that draw only
 * background in both versions, so a backdrop and holes painted in the
 * background colour don't count as drawn.
 */
export function framingDocument(doc: LogoDocument, background: Color | null): LogoDocument {
  if (!background) return doc;
  return {
    ...doc,
    shapes: doc.shapes.filter((s) => !(drawsOnlyBackground(doc, s.paint, background) && isBackgroundLike(s.flat.color, background))),
  };
}

/** Whether any colour the document draws is background-like. */
export function hasBackgroundLike(doc: LogoDocument, background: Color | null): boolean {
  if (!background) return false;
  return doc.shapes.some((s) => paintColors(doc, s.paint).some((c) => isBackgroundLike(c, background)));
}

/** The document with every colour (flat colours and gradient stops) mapped, its opacities and geometry unchanged. */
function recolor(doc: LogoDocument, map: (c: Color) => Color): LogoDocument {
  const stops = (g: Gradient): Gradient => ({ ...g, stops: g.stops.map((s: GradientStop) => ({ ...s, color: map(s.color) })) });
  const paint = (p: Paint): Paint => {
    if (p.kind === 'solid') return { ...p, color: map(p.color) };
    if (p.kind === 'gradient') return { ...p, gradient: stops(p.gradient) };
    return p;
  };
  return {
    ...doc,
    gradients: doc.gradients.map((g) => ({ ...g, gradient: stops(g.gradient) })),
    shapes: doc.shapes.map((s) => ({ ...s, paint: paint(s.paint) })),
  };
}

const WHITE: Color = { r: 255, g: 255, b: 255 };
const BLACK: Color = { r: 0, g: 0, b: 0 };

/** The content render's document: every background-like colour painted exactly as the background. */
export function contentDocument(doc: LogoDocument, background: Color): LogoDocument {
  return recolor(doc, (c) => (isBackgroundLike(c, background) ? { ...background } : c));
}

/**
 * The mask render's document, drawn over white: background-like colours
 * white, every other colour black. Over white, each pixel's grey level is the
 * share M of the pixel through which backdrop and background-like paint show.
 */
export function maskDocument(doc: LogoDocument, background: Color): LogoDocument {
  return recolor(doc, (c) => (isBackgroundLike(c, background) ? WHITE : BLACK));
}
