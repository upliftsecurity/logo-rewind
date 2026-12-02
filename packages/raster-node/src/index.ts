// The engine's adapters for Node: its Rasterizer, on @napi-rs/canvas (Skia,
// the library Chrome draws with, so results stay close to the browser app's),
// and its Tracer, VTracer's WebAssembly file from @visioncortex/vtracer.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createCanvas, Image } from '@napi-rs/canvas';
import { createTracer, sizeSvg, type Rasterizer, type RgbaImage, type Tracer } from '@logo-rewind/engine';

/** A 1 px SVG an Image is given once it has been drawn, so it lets go of the drawing. */
const RELEASED = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');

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
    // Skia keeps the canvas and the drawn SVG outside the JavaScript heap,
    // where garbage collection doesn't see them pile up: large drawings, such
    // as favicons drawn 16 times their size, held gigabytes before a
    // collection came. Both are released here, as soon as they are read.
    canvas.width = 1;
    canvas.height = 1;
    image.onload = () => {};
    image.onerror = () => {};
    image.src = RELEASED;
    return { width, height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
  }
}

/** VTracer's WebAssembly file, from @visioncortex/vtracer (pinned to the version the engine's loader is made for). */
export const VTRACER_WASM = createRequire(import.meta.url).resolve('@visioncortex/vtracer/pkg/vtracer_wasm_bg.wasm');

/** The engine's Tracer, from VTracer's WebAssembly file. Each call compiles the file again, which takes a few milliseconds. */
export function loadTracer(): Tracer {
  // Node has WebAssembly, though its types here (ES2023, Node's) don't declare it.
  const wasm = (globalThis as unknown as { WebAssembly: { Module: new (bytes: Uint8Array) => object } }).WebAssembly;
  return createTracer(new wasm.Module(readFileSync(VTRACER_WASM)));
}
