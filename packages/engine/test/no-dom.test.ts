import { describe, expect, it } from 'vitest';
import * as engine from '../src/index.ts';

describe('the engine without a browser', () => {
  it('runs where there is no DOM and no canvas', () => {
    const g = globalThis as Record<string, unknown>;
    expect(g.document).toBeUndefined();
    expect(g.window).toBeUndefined();
    expect(g.HTMLCanvasElement).toBeUndefined();
    expect(g.OffscreenCanvas).toBeUndefined();
    const doc = engine.createDocument(engine.createImage(1, 1, [0, 0, 0, 255]), 'v');
    expect(engine.svgToDocument(engine.documentToSvg(doc)).document).toStrictEqual(doc);
  });
});
