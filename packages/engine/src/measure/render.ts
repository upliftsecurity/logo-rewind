// Drawing a result document on the measurement frame through a Rasterizer.
import type { Bounds, LogoDocument, RgbaImage, Shape } from '../model/types.ts';
import type { Rasterizer } from '../raster/rasterizer.ts';
import { documentToSvg } from '../svg/write.ts';
import { formatNumber } from '../svg/path-data.ts';
import type { Frame } from './frame.ts';
import { withoutGlows } from '../model/glow.ts';

/** The document's shapes as SVG whose viewBox is the given area of the logo. */
export function viewSvg(doc: LogoDocument, area: Bounds): string {
  // Only the shapes are drawn; raster layers and regions are left out so the
  // SVG stays small.
  const svg = documentToSvg({ ...doc, layers: [], regions: [] });
  const viewBox = [area.x, area.y, area.width, area.height].map(formatNumber).join(' ');
  return svg.replace(/(<svg\b[^>]*?\s)viewBox="[^"]*"/, `$1viewBox="${viewBox}"`);
}

/** The document's shapes as SVG whose viewBox is the frame's area of the logo. */
export function frameSvg(doc: LogoDocument, f: Frame): string {
  return viewSvg(doc, { x: f.originX, y: f.originY, width: f.width / f.scale, height: f.height / f.scale });
}

/** The document drawn on the frame: straight alpha, transparent where nothing is drawn. */
export function renderOnFrame(doc: LogoDocument, f: Frame, rasterizer: Rasterizer): Promise<RgbaImage> {
  return rasterizer.rasterize(frameSvg(doc, f), f.width, f.height);
}

const BLACK_FILL = { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 } as const;

/** One shape's silhouette on the frame: its alpha is the shape's coverage of each pixel. */
export function renderSilhouette(doc: LogoDocument, shape: Shape, f: Frame, rasterizer: Rasterizer): Promise<RgbaImage> {
  const alone: LogoDocument = {
    ...withoutGlows(doc),
    gradients: [],
    shapes: [{ ...shape, paint: BLACK_FILL, flat: BLACK_FILL }],
  };
  return renderOnFrame(alone, f, rasterizer);
}

/**
 * The element raster: for each frame pixel, the index + 1 (into
 * `doc.shapes`) of the topmost shape covering at least half of it, or 0.
 */
export async function elementRaster(doc: LogoDocument, f: Frame, rasterizer: Rasterizer): Promise<Int32Array> {
  const ids = new Int32Array(f.width * f.height);
  const order = doc.shapes.map((s, i) => ({ s, i })).sort((a, b) => a.s.order - b.s.order);
  for (const { s, i } of order) {
    const img = await renderSilhouette(doc, s, f, rasterizer);
    const d = img.data;
    for (let p = 0; p < ids.length; p++) if (d[p * 4 + 3]! >= 128) ids[p] = i + 1;
  }
  return ids;
}
