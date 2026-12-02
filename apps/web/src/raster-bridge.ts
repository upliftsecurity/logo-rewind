// The raster bridge: the engine's Rasterizer inside the worker. A worker can't
// draw SVG (it has no <img>, and createImageBitmap won't take SVG there), so
// it asks the page to (protocol.ts, RasterRequest), and the page draws it with
// its own Rasterizer and sends the pixels back. Engine work in the worker that
// draws (export, the small-size check) takes a PageRasterizer.
import type { Rasterizer, RgbaImage } from '@logo-rewind/engine';
import type { RasterAnswer, RasterRequest } from './protocol.ts';

export class PageRasterizer implements Rasterizer {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (image: RgbaImage) => void; reject: (e: Error) => void }>();

  private readonly post: (request: RasterRequest) => void;

  /** `post` sends a request to the page. */
  constructor(post: (request: RasterRequest) => void) {
    this.post = post;
  }

  rasterize(svg: string, width: number, height: number): Promise<RgbaImage> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.post({ type: 'rasterize', id, svg, width, height });
    });
  }

  /** Settles the request the page answered. An answer to no request (already settled, say) is ignored. */
  answer(msg: RasterAnswer): void {
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if ('error' in msg) p.reject(new Error(msg.error));
    else p.resolve(msg.image);
  }
}

/**
 * The page's side: draws what a RasterRequest asks with the page's own
 * Rasterizer and gives `reply` the answer, with the pixels' buffer to move.
 */
export async function answerRaster(
  request: RasterRequest,
  rasterizer: Rasterizer,
  reply: (answer: RasterAnswer, transfer: Transferable[]) => void,
): Promise<void> {
  let image: RgbaImage;
  try {
    image = await rasterizer.rasterize(request.svg, request.width, request.height);
  } catch (e) {
    reply({ type: 'rasterized', id: request.id, error: e instanceof Error ? e.message : String(e) }, []);
    return;
  }
  reply({ type: 'rasterized', id: request.id, image }, [image.data.buffer]);
}
