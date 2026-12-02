// Drawing a version's picture (see the engine's versionPicture) on a canvas.
import { colorToHex, type RgbaImage, type VersionPicture } from '@logo-rewind/engine';
import type { CanvasRasterizer } from './canvas-rasterizer.ts';

const MAX_SIDE = 2048;

/**
 * The canvas size for a picture: a pixel per logo unit, or per pixel of the
 * opened image where those are finer, so neither the image nor a shape map
 * loses detail; at most 2048 px on the longer side.
 */
export function pictureSize(p: VersionPicture): { width: number; height: number; scale: number } {
  const imagePixels = p.placement ? Math.max(Math.abs(p.placement[0]), Math.abs(p.placement[3])) : 1;
  let scale = Math.max(1, imagePixels);
  const longer = Math.max(p.width, p.height) * scale;
  if (longer > MAX_SIDE) scale *= MAX_SIDE / longer;
  return { width: Math.max(1, Math.round(p.width * scale)), height: Math.max(1, Math.round(p.height * scale)), scale };
}

/** Pixels to draw, and where on the canvas. */
interface Layer {
  image: RgbaImage;
  x: number;
  y: number;
  width: number;
  height: number;
  smooth: boolean;
}

/** What to draw for a picture. Shapes are drawn as vectors at the canvas size first, which takes a moment. */
export function pictureLayer(p: VersionPicture, rasterizer: CanvasRasterizer): Layer | null | Promise<Layer> {
  const { width, height, scale } = pictureSize(p);
  const c = p.content;
  switch (c.kind) {
    case 'shapes':
      return rasterizer.rasterize(c.svg, width, height).then((image) => ({ image, x: 0, y: 0, width, height, smooth: true }));
    case 'shape-map':
    case 'image': {
      const { x, y, width: w, height: h } = c.bounds;
      return { image: c.image, x: x * scale, y: y * scale, width: w * scale, height: h * scale, smooth: c.kind === 'image' };
    }
    case 'empty':
      return null;
  }
}

/** Draws a picture on the canvas, sizing the canvas to it. */
export function drawPicture(canvas: HTMLCanvasElement, p: VersionPicture, layer: Layer | null): void {
  const { width, height } = pictureSize(p);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (p.background) {
    ctx.fillStyle = colorToHex(p.background);
    ctx.fillRect(0, 0, width, height);
  }
  if (!layer) return;
  const { image } = layer;
  const pixels = document.createElement('canvas');
  pixels.width = image.width;
  pixels.height = image.height;
  // The worker sent the page its own copy of the pixels, on an ordinary buffer.
  pixels.getContext('2d')?.putImageData(new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0);
  ctx.imageSmoothingEnabled = layer.smooth;
  ctx.drawImage(pixels, layer.x, layer.y, layer.width, layer.height);
}
