// The engine's Rasterizer in the browser: the browser draws the SVG as an
// image onto a canvas. SVG drawn this way can't run scripts or load anything,
// so an SVG the user opens can't send anything anywhere.
import { sizeSvg, type Rasterizer, type RgbaImage } from '@logo-rewind/engine';

export class CanvasRasterizer implements Rasterizer {
  async rasterize(svg: string, width: number, height: number): Promise<RgbaImage> {
    if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0)) {
      throw new Error(`Raster size must be positive integers, not ${width}x${height}`);
    }
    const url = URL.createObjectURL(new Blob([sizeSvg(svg, width, height)], { type: 'image/svg+xml' }));
    try {
      const image = new Image(width, height);
      image.src = url;
      try {
        await image.decode();
      } catch {
        throw new Error('The SVG could not be drawn');
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('This browser cannot draw on a canvas');
      ctx.drawImage(image, 0, 0, width, height);
      return { width, height, data: ctx.getImageData(0, 0, width, height).data };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
