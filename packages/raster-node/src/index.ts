// The engine's Rasterizer for Node, on @napi-rs/canvas (Skia, the library
// Chrome draws with, so results stay close to the browser app's).
import { createCanvas, Image } from '@napi-rs/canvas';
import type { Rasterizer, RgbaImage } from '@logo-rewind/engine';

/**
 * Gives the root <svg> element the target size, so the SVG is drawn as
 * vectors at that size rather than drawn small and scaled up.
 */
export function sizeSvg(svg: string, width: number, height: number): string {
  const open = /<svg\b[^>]*>/.exec(svg);
  if (!open) throw new Error('No <svg> element');
  const tag = open[0]
    .replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/g, '')
    .replace(/^<svg\b/, `<svg width="${width}" height="${height}"`);
  return svg.slice(0, open.index) + tag + svg.slice(open.index + open[0].length);
}

export class NodeRasterizer implements Rasterizer {
  async rasterize(svg: string, width: number, height: number): Promise<RgbaImage> {
    if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0)) {
      throw new Error(`Raster size must be positive integers, not ${width}x${height}`);
    }
    const image = new Image();
    const loaded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('The SVG could not be drawn'));
    });
    image.src = Buffer.from(sizeSvg(svg, width, height));
    await loaded;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data;
    return { width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
  }
}
