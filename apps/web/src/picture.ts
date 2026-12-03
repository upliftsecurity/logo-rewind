// Drawing a version's picture (see the engine's versionPicture) on a canvas:
// on its own, at its logo's size, or on the opened image's frame to compare
// it with another version.
import { colorToHex, type Matrix, type RgbaImage, type VersionPicture } from '@logo-rewind/engine';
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

/** Pixels to draw, and where: logo coordinates times `scale`. */
export interface Layer {
  image: RgbaImage;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Canvas pixels per logo unit. */
  scale: number;
  smooth: boolean;
}

/**
 * What to draw for a picture, at `scale` canvas pixels per logo unit (by
 * default its own size: see pictureSize); shapes in their flat version when
 * `flat`. Shapes are drawn as vectors at that size first, which takes a
 * moment.
 */
export function pictureLayer(p: VersionPicture, rasterizer: CanvasRasterizer, scale = pictureSize(p).scale, flat = false): Layer | null | Promise<Layer> {
  const c = p.content;
  switch (c.kind) {
    case 'shapes': {
      const width = Math.max(1, Math.round(p.width * scale));
      const height = Math.max(1, Math.round(p.height * scale));
      return rasterizer.rasterize(flat ? c.flatSvg : c.svg, width, height).then((image) => ({ image, x: 0, y: 0, width, height, scale, smooth: true }));
    }
    case 'shape-map':
    case 'image': {
      const { x, y, width: w, height: h } = c.bounds;
      return { image: c.image, x: x * scale, y: y * scale, width: w * scale, height: h * scale, scale, smooth: c.kind === 'image' };
    }
    case 'empty':
      return null;
  }
}

/** A canvas holding an image's pixels, to draw from. */
export function pixelCanvas(image: RgbaImage): HTMLCanvasElement {
  const pixels = document.createElement('canvas');
  pixels.width = image.width;
  pixels.height = image.height;
  // The worker sent the page its own copy of the pixels, on an ordinary buffer.
  pixels.getContext('2d')?.putImageData(new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0);
  return pixels;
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
  ctx.imageSmoothingEnabled = layer.smooth;
  ctx.drawImage(pixelCanvas(layer.image), layer.x, layer.y, layer.width, layer.height);
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** The canvas two versions are compared on: the opened image's pixels, `scale` canvas pixels each. */
export interface Frame {
  width: number;
  height: number;
  scale: number;
}

/** Opened-image pixels per logo unit of a picture. A picture without a source layer is taken as drawn in the opened image's pixels. */
function imagePixelsPerUnit(p: VersionPicture): number {
  const m = p.placement ?? IDENTITY;
  return Math.max(Math.abs(m[0]), Math.abs(m[3]));
}

/**
 * The frame to compare pictures on: the opened image (`image`, the working
 * copy's size), scaled so the finest of them keeps the detail it has on its
 * own (see pictureSize), and at most 2048 px on the longer side.
 */
export function compareFrame(image: { width: number; height: number }, pictures: readonly VersionPicture[]): Frame {
  let scale = 1;
  for (const p of pictures) scale = Math.max(scale, pictureSize(p).scale / imagePixelsPerUnit(p));
  const longer = Math.max(image.width, image.height) * scale;
  if (longer > MAX_SIDE) scale *= MAX_SIDE / longer;
  return { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)), scale };
}

/** The layer scale that draws a picture at its full detail on a frame: canvas pixels per logo unit. */
export function frameLayerScale(p: VersionPicture, frame: Frame): number {
  return frame.scale * imagePixelsPerUnit(p);
}

/**
 * Draws a picture on a frame-sized canvas, placed through its source layer so
 * it lines up with the opened image, and clipped to its logo: a cropped
 * version covers only the part of the image it was cropped to.
 */
export function drawOnFrame(canvas: HTMLCanvasElement, p: VersionPicture, layer: Layer | null, frame: Frame): void {
  canvas.width = frame.width;
  canvas.height = frame.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const m = p.placement ?? IDENTITY;
  const s = frame.scale;
  // From here on, coordinates are the version's logo units.
  ctx.setTransform(s * m[0], s * m[1], s * m[2], s * m[3], s * m[4], s * m[5]);
  ctx.beginPath();
  ctx.rect(0, 0, p.width, p.height);
  ctx.clip();
  if (p.background) {
    ctx.fillStyle = colorToHex(p.background);
    ctx.fillRect(0, 0, p.width, p.height);
  }
  if (!layer) return;
  const k = layer.scale;
  ctx.imageSmoothingEnabled = layer.smooth;
  ctx.drawImage(pixelCanvas(layer.image), layer.x / k, layer.y / k, layer.width / k, layer.height / k);
}
