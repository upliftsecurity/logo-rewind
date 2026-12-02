import { describe, expect, it } from 'vitest';
import type { Rasterizer, RgbaImage } from '@logo-rewind/engine';
import type { RasterAnswer, RasterRequest } from './protocol.ts';
import { PageRasterizer, answerRaster } from './raster-bridge.ts';

const image = (w: number, h: number, v: number): RgbaImage => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(v) });

/** A worker's PageRasterizer and a page answering it with `page`, joined directly; also the transfers the page made. */
function bridge(page: Rasterizer) {
  const transfers: Transferable[][] = [];
  const worker: PageRasterizer = new PageRasterizer((request) => {
    void answerRaster(request, page, (answer, transfer) => {
      transfers.push(transfer);
      worker.answer(answer);
    });
  });
  return { worker, transfers };
}

describe('raster bridge', () => {
  it('draws on the page and moves the pixels back, each answer to its own request', async () => {
    const page: Rasterizer = {
      // The first request is answered last.
      rasterize: async (svg, w, h) => {
        if (svg === 'slow') await new Promise((r) => setTimeout(r, 10));
        return image(w, h, svg === 'slow' ? 1 : 2);
      },
    };
    const { worker, transfers } = bridge(page);
    const [slow, fast] = await Promise.all([worker.rasterize('slow', 2, 3), worker.rasterize('fast', 4, 1)]);
    expect([slow.width, slow.height, slow.data[0]]).toEqual([2, 3, 1]);
    expect([fast.width, fast.height, fast.data[0]]).toEqual([4, 1, 2]);
    expect(transfers.map((t) => t.length)).toEqual([1, 1]);
    expect(transfers[0]![0]).toBe(fast.data.buffer);
  });

  it("rejects with the page's message when the page can't draw it", async () => {
    const { worker, transfers } = bridge({
      rasterize: async () => {
        throw new Error('The SVG could not be drawn');
      },
    });
    await expect(worker.rasterize('<svg/>', 1, 1)).rejects.toThrow('The SVG could not be drawn');
    expect(transfers).toEqual([[]]);
  });

  it('asks with the SVG and size, numbering requests from 1, and ignores an answer to no request', async () => {
    const sent: RasterRequest[] = [];
    const worker = new PageRasterizer((r) => sent.push(r));
    const a = worker.rasterize('<svg id="a"/>', 8, 9);
    void worker.rasterize('<svg id="b"/>', 1, 2);
    expect(sent).toEqual([
      { type: 'rasterize', id: 1, svg: '<svg id="a"/>', width: 8, height: 9 },
      { type: 'rasterize', id: 2, svg: '<svg id="b"/>', width: 1, height: 2 },
    ]);
    const answer: RasterAnswer = { type: 'rasterized', id: 1, image: image(8, 9, 7) };
    worker.answer(answer);
    worker.answer(answer);
    worker.answer({ type: 'rasterized', id: 99, error: 'none asked' });
    expect((await a).data[0]).toBe(7);
  });
});
