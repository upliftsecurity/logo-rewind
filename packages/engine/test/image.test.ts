import { describe, expect, it } from 'vitest';
import {
  WORKING_SIZE,
  createDocument,
  createImage,
  decodeLabelPng,
  decodePng,
  encodeLabelPng,
  encodePng,
  hasTransparency,
  prepareImage,
  resizeArea,
} from '../src/index.ts';

describe('prepareImage', () => {
  it('leaves an image at or under the working size alone', () => {
    const image = createImage(WORKING_SIZE, 10, [1, 2, 3, 255]);
    const prepared = prepareImage(image);
    expect(prepared.scale).toBe(1);
    expect(prepared.image).toBe(image);
  });

  it('scales a larger image down so its longer side is the working size', () => {
    const image = createImage(4096, 1000, [10, 20, 30, 255]);
    const { image: out, scale } = prepareImage(image);
    expect(scale).toBe(0.5);
    expect([out.width, out.height]).toEqual([2048, 500]);
    expect([...out.data.subarray(0, 4)]).toEqual([10, 20, 30, 255]);
    const tall = prepareImage(createImage(300, 3000, [0, 0, 0, 255]), 2048).image;
    expect([tall.width, tall.height]).toEqual([205, 2048]);
  });

  it('keeps transparency, and transparent pixels do not tint their opaque neighbours', () => {
    // Columns alternate: opaque red, then fully transparent "green".
    const image = createImage(4, 1);
    image.data.set([255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0]);
    const out = resizeArea(image, 2, 1);
    expect([...out.data]).toEqual([255, 0, 0, 128, 255, 0, 0, 128]);
    expect(hasTransparency(out)).toBe(true);
  });

  it('averages the area each output pixel covers, for sizes that do not divide evenly', () => {
    const image = createImage(3, 1);
    image.data.set([0, 0, 0, 255, 90, 90, 90, 255, 180, 180, 180, 255]);
    const out = resizeArea(image, 2, 1);
    // Output pixel 0 covers input 0 and half of input 1: (0 + 0.5·90) / 1.5 = 30.
    expect([...out.data]).toEqual([30, 30, 30, 255, 150, 150, 150, 255]);
  });
});

describe('PNG', () => {
  it('encodes and decodes RGBA exactly, alpha included', () => {
    const image = createImage(3, 2);
    for (let i = 0; i < image.data.length; i++) image.data[i] = (i * 29) % 256;
    const back = decodePng(encodePng(image));
    expect(back).toEqual(image);
  });

  it('keeps 16-bit label IDs', () => {
    const data = Uint16Array.from([0, 1, 255, 256, 4097, 65535]);
    expect(decodeLabelPng(encodeLabelPng(3, 2, data))).toEqual({ width: 3, height: 2, data });
  });

  it('refuses a colour PNG as a label map', () => {
    expect(() => decodeLabelPng(encodePng(createImage(1, 1)))).toThrow(/16-bit greyscale/);
  });
});

describe('createDocument', () => {
  it('holds the working image as the source layer, with no background yet', () => {
    const image = createImage(5, 4, [0, 0, 0, 255]);
    const doc = createDocument(image, 'v1');
    expect(doc).toMatchObject({ version: 'v1', width: 5, height: 4, background: null, shapes: [], gradients: [], regions: [] });
    expect(doc.layers).toEqual([{ kind: 'image', id: 'source', bounds: { x: 0, y: 0, width: 5, height: 4 }, image }]);
  });
});
