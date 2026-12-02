// The small-size check in the worker (docs/SMALL-SIZES.md): one SVG at a
// time, a view at a time. The engine's SmallSizeChecker keeps what it works
// out, so a view on another background, or a size seen before, comes back
// at once. Opening another SVG stops the check at its next drawing.
import { SmallSizeChecker, SvgReadError, svgToDocument, type Rasterizer } from '@logo-rewind/engine';
import type { SmallSizeRequest, SmallSizeResponse } from '../protocol.ts';

/** A message written for the visitor, shown as it is. */
export class SmallSizeError extends Error {}

interface Check {
  id: number;
  checker: SmallSizeChecker;
}

let open: Check | null = null;
let nextCheck = 1;

const closed = () => new SmallSizeError('This check was closed.');

/** Answers a small-size request; the check draws through `rasterizer` while it is the open one. */
export async function smallSizes(req: SmallSizeRequest, rasterizer: Rasterizer): Promise<SmallSizeResponse> {
  switch (req.type) {
    case 'small-open': {
      open = null;
      let read;
      try {
        read = svgToDocument(req.svg);
      } catch (e) {
        throw new SmallSizeError(e instanceof SvgReadError ? `This SVG could not be read: ${e.message}.` : 'This SVG could not be read.');
      }
      const id = nextCheck++;
      const drawing: Rasterizer = {
        rasterize: (svg, width, height) => (open?.id === id ? rasterizer.rasterize(svg, width, height) : Promise.reject(closed())),
      };
      open = { id, checker: new SmallSizeChecker(read.document, drawing) };
      return { id: req.id, type: 'small-opened', check: id, drawn: open.checker.frame !== null, leftOut: read.warnings };
    }
    case 'small-view': {
      const check = open;
      if (check?.id !== req.check) throw closed();
      const { size, density, version, background } = req;
      if (!req.warnings) return { id: req.id, type: 'small-view', preview: await check.checker.preview(size, density, version, background), warnings: null };
      const view = await check.checker.view(size, density, version, background);
      return { id: req.id, type: 'small-view', preview: view.preview, warnings: view.warnings };
    }
    case 'small-close':
      open = null;
      return { id: req.id, type: 'small-closed' };
  }
}
