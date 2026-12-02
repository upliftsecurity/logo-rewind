import type { RgbaImage } from '../model/types.ts';

/**
 * Turns SVG into pixels. The engine never rasterizes by itself: whoever runs
 * it supplies one. The browser app uses the browser's canvas; Node tests and
 * tools use @logo-rewind/raster-node.
 */
export interface Rasterizer {
  /**
   * Draws `svg` at exactly `width` × `height` pixels, its viewBox scaled to
   * fill them (give the SVG the same aspect ratio). Returns straight-alpha
   * RGBA, transparent where nothing is drawn.
   */
  rasterize(svg: string, width: number, height: number): Promise<RgbaImage>;
}
