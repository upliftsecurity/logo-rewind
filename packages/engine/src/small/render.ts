// Drawing the logo without its background through the Rasterizer: the content
// and mask renders of any area, and the cut-out they give.
import type { Bounds, Color, Geometry, LogoDocument, RgbaImage } from '../model/types.ts';
import type { Rasterizer } from '../raster/rasterizer.ts';
import { viewSvg } from '../measure/render.ts';
import { shapeBounds } from '../export/frame.ts';
import { withoutGlows } from '../model/glow.ts';

/** The cut-out of one area: straight-alpha colour, and its alpha as a float. */
export interface CutOut {
  width: number;
  height: number;
  /** The logo's coverage of each pixel, 0 to 1. */
  alpha: Float32Array;
  /** Straight-alpha RGBA; alpha is `alpha` rounded to bytes. */
  image: RgbaImage;
}

/** The two documents that give a cut-out: the content render's, and the mask render's (null when no colour is background-like). */
export interface CutOutDocuments {
  content: LogoDocument;
  mask: LogoDocument | null;
  background: Color | null;
}

/**
 * The document with only the shapes and glows whose box meets `area`, so a
 * small crop's SVG stays small. A glow kept keeps all its shapes: those
 * outside the area draw nothing in it, and the glow stays directly above the
 * topmost of them, as the whole document draws it.
 */
function within(doc: LogoDocument, area: Bounds): LogoDocument {
  const meets = (g: Geometry) => {
    const b = shapeBounds(g);
    return b !== null && b.x <= area.x + area.width && b.y <= area.y + area.height && b.x + b.width >= area.x && b.y + b.height >= area.y;
  };
  const glows = (doc.glows ?? []).filter((g) => meets(g.geometry));
  const under = new Set(glows.flatMap((g) => g.shapeIds));
  const shapes = doc.shapes.filter((s) => under.has(s.id) || meets(s.geometry));
  if (shapes.length === doc.shapes.length && glows.length === (doc.glows ?? []).length) return doc;
  return glows.length ? { ...doc, shapes, glows } : { ...withoutGlows(doc), shapes };
}

/**
 * The logo without its background over `area` of the document, drawn at
 * `width` × `height` px. With M the mask render over white (the share of each
 * pixel through which backdrop and background-like paint show), the logo is
 * premultiplied `content − (ca − a)·background` with alpha a = 1 − M.
 */
export async function renderCutOut(rasterizer: Rasterizer, docs: CutOutDocuments, area: Bounds, width: number, height: number): Promise<CutOut> {
  const content = await rasterizer.rasterize(viewSvg(within(docs.content, area), area), width, height);
  const mask = docs.mask && docs.background ? await rasterizer.rasterize(viewSvg(within(docs.mask, area), area), width, height) : null;
  const n = width * height;
  const alpha = new Float32Array(n);
  const out = new Uint8ClampedArray(n * 4);
  const c = content.data;
  const bg = docs.background;
  for (let i = 0; i < n; i++) {
    const ca = c[i * 4 + 3]! / 255;
    let a = ca;
    if (mask && bg) {
      const ma = mask.data[i * 4 + 3]! / 255;
      const m = (mask.data[i * 4]! / 255) * ma + (1 - ma);
      a = Math.min(1, Math.max(0, 1 - m));
    }
    alpha[i] = a;
    out[i * 4 + 3] = Math.round(a * 255);
    if (a <= 0) continue;
    const k = ca - a;
    if (mask && bg) {
      out[i * 4] = (c[i * 4]! * ca - k * bg.r) / a;
      out[i * 4 + 1] = (c[i * 4 + 1]! * ca - k * bg.g) / a;
      out[i * 4 + 2] = (c[i * 4 + 2]! * ca - k * bg.b) / a;
    } else {
      out[i * 4] = c[i * 4]!;
      out[i * 4 + 1] = c[i * 4 + 1]!;
      out[i * 4 + 2] = c[i * 4 + 2]!;
    }
  }
  return { width, height, alpha, image: { width, height, data: out } };
}

/** A straight-alpha image composited over an opaque colour, rounded to bytes. */
export function overColor(img: RgbaImage, bg: Color): RgbaImage {
  const out = new Uint8ClampedArray(img.data.length);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]! / 255;
    out[i] = Math.round(d[i]! * a + bg.r * (1 - a));
    out[i + 1] = Math.round(d[i + 1]! * a + bg.g * (1 - a));
    out[i + 2] = Math.round(d[i + 2]! * a + bg.b * (1 - a));
    out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}
