// Separation as a document step: the cropped document it writes, and that
// document's SVG form.
import { describe, expect, test } from 'vitest';
import {
  CLEANUP,
  FRAME,
  SEPARATE_FRAME,
  SEPARATION_LAYERS,
  SOURCE_LAYER_ID,
  SeparateError,
  NoLogoError,
  StepRegistry,
  cleanUp,
  createDocument,
  createImage,
  cropToLogo,
  documentToSvg,
  frameFromLabels,
  imageToLab,
  prepareImage,
  separate,
  separateStep,
  svgToDocument,
  validateDocument,
  type ImageLayer,
  type LabelLayer,
  type LogoDocument,
  type RgbaImage,
} from '../src/index.ts';
import { CROSS_BG, SQUARES, crossingImages, ringedMark, touchingSquares } from './separate-helpers.ts';

/** The band-cuts-bar synthetic in the middle of a wide empty border. */
function bordered(): RgbaImage {
  const inner = crossingImages().get('cut')!;
  const out = createImage(1100, 800, [...CROSS_BG, 255]);
  const ox = 300;
  const oy = 250;
  for (let y = 0; y < inner.height; y++) {
    out.data.set(inner.data.subarray(y * inner.width * 4, (y + 1) * inner.width * 4), ((y + oy) * out.width + ox) * 4);
  }
  return out;
}

describe('the separate step', { timeout: 300_000 }, () => {
  const input = createDocument(bordered(), 'opened');
  const { step, document: doc } = new StepRegistry().register(separateStep).apply('separate', {}, input, 'separated');
  const layer = <T extends ImageLayer | LabelLayer>(id: string) => doc.layers.find((l) => l.id === id) as T;

  test('records itself as a step and writes a valid document', () => {
    expect(step).toEqual({ kind: 'separate', params: {}, input: 'opened', output: 'separated' });
    expect(new StepRegistry().register(separateStep).label('separate', {}, doc)).toBe('Separated into 2 shapes');
    expect(doc.version).toBe('separated');
    expect(validateDocument(doc)).toEqual([]);
    expect(doc.background).toEqual({ r: 254, g: 254, b: 254 });
    expect(input.layers[0]!.bounds).toEqual({ x: 0, y: 0, width: 1100, height: 800 });
  });

  test('crops to the logo: it fills the image except for the set margin', () => {
    const samples = layer<ImageLayer>(SEPARATION_LAYERS.paintSamples);
    const { crop } = cropToLogo(samples.image);
    const { MARGIN, LOGO_SIZE } = SEPARATE_FRAME;
    expect(Math.max(crop.box.width, crop.box.height)).toBeGreaterThanOrEqual(LOGO_SIZE - 2);
    expect(Math.max(crop.box.width, crop.box.height)).toBeLessThanOrEqual(LOGO_SIZE + 2);
    expect(Math.abs(crop.box.x - MARGIN)).toBeLessThanOrEqual(2);
    expect(Math.abs(crop.box.y - MARGIN)).toBeLessThanOrEqual(2);
    expect(Math.abs(doc.width - (crop.box.width + 2 * MARGIN))).toBeLessThanOrEqual(4);
    expect(Math.abs(doc.height - (crop.box.height + 2 * MARGIN))).toBeLessThanOrEqual(4);
  });

  test('keeps the opened image, placed where it falls in the crop', () => {
    const source = layer<ImageLayer>(SOURCE_LAYER_ID);
    expect(source.image).toBe(input.layers[0]!.kind === 'image' ? input.layers[0]!.image : null);
    const scale = source.bounds.width / source.image.width;
    expect(source.bounds.height / source.image.height).toBeCloseTo(scale, 12);
    // The bar's left end (input x 360 = 300 + 60) is 32 px in from the frame's left edge.
    expect(source.bounds.x + 360 * scale).toBeCloseTo(SEPARATE_FRAME.MARGIN, 0);
  });

  test('writes the label map and each label paint: the bar and the band, both solid', () => {
    const labels = layer<LabelLayer>(SEPARATION_LAYERS.labels);
    expect(labels.bounds).toEqual({ x: 0, y: 0, width: doc.width, height: doc.height });
    expect(labels.data.reduce((m, v) => Math.max(m, v), 0)).toBe(2);
    expect(labels.paints!.map((p) => [p.labelId, p.kind])).toEqual([
      [1, 'solid'],
      [2, 'solid'],
    ]);
    const [bar, band] = labels.paints!;
    expect(bar!.flat.color).toEqual(expect.objectContaining({ b: expect.closeTo(90, -1) }));
    expect(band!.flat.color).toEqual(expect.objectContaining({ g: expect.closeTo(180, -1) }));
  });

  test("writes a label map that measuring's label contract accepts", () => {
    const frame = frameFromLabels(layer<LabelLayer>(SEPARATION_LAYERS.labels));
    expect(frame.scale).toBeGreaterThan(0.99);
    expect(frame.scale).toBeLessThanOrEqual(FRAME.LOGO_SIZE / FRAME.MIN_LABEL_SIZE);
  });

  test('paint samples are the logo with the background left out', () => {
    const samples = layer<ImageLayer>(SEPARATION_LAYERS.paintSamples).image;
    const labels = layer<LabelLayer>(SEPARATION_LAYERS.labels).data;
    for (let i = 0; i < labels.length; i++) expect(samples.data[i * 4 + 3]).toBe(labels[i] ? 255 : 0);
  });

  test('reads back exactly from its SVG form', () => {
    const svg = documentToSvg(doc);
    const { document, warnings } = svgToDocument(svg);
    expect(warnings).toEqual([]);
    expect(document).toStrictEqual(doc);
  });
});

describe('a small logo, enlarged onto the frame', { timeout: 300_000 }, () => {
  // Enlarged more than SEGMENT.EDGE_ENLARGEMENT times, a step in the opened
  // image spreads over more frame pixels than a hard edge's few; the blend
  // along an edge then came out as a shape of its own, or the edge between
  // the squares was missed and they came out as one shape.
  test.each([
    ['300 × 200, enlarged about 5.7 times', 300, 0],
    ['300 × 200 with anti-aliased edges', 300, 0.5],
    ['180 × 120, enlarged about 9.5 times', 180, 0],
  ])('%s: the two squares, and nothing else', (_name, width, shift) => {
    const { image, red, blue } = touchingSquares(width, shift);
    const doc = separateStep.run(createDocument(image, 'v'), {});
    const source = doc.layers.find((l) => l.id === SOURCE_LAYER_ID) as ImageLayer;
    const labels = doc.layers.find((l) => l.id === SEPARATION_LAYERS.labels) as LabelLayer;
    const scale = source.bounds.width / image.width;
    expect(scale).toBeGreaterThanOrEqual(5);
    expect(labels.paints!.map((p) => p.kind)).toEqual(['solid', 'solid']);
    const area = new Map<number, number>();
    for (const l of labels.data) if (l) area.set(l, (area.get(l) ?? 0) + 1);
    for (const [box, colour] of [
      [red, SQUARES.red],
      [blue, SQUARES.blue],
    ] as const) {
      // The shape at the square's middle has the square's colour and, within 2%, its area.
      const x = Math.floor(source.bounds.x + (box.x + box.width / 2) * scale);
      const y = Math.floor(source.bounds.y + (box.y + box.height / 2) * scale);
      const l = labels.data[y * labels.width + x]!;
      const { r, g, b } = labels.paints![l - 1]!.flat.color;
      [r, g, b].forEach((v, c) => expect(Math.abs(v - colour[c]!)).toBeLessThanOrEqual(4));
      expect(Math.abs(area.get(l)! / (box.width * box.height * scale ** 2) - 1)).toBeLessThan(0.02);
    }
  });
});

describe('what the separate step refuses', () => {
  test('an image with nothing on it', () => {
    expect(() => separateStep.run(createDocument(createImage(200, 200, [9, 9, 9, 255]), 'v'), {})).toThrow(NoLogoError);
    expect(() => separateStep.run(createDocument(createImage(200, 200, [9, 9, 9, 0]), 'v'), {})).toThrow(NoLogoError);
  });

  test('a document without a source image', () => {
    const doc: LogoDocument = { ...createDocument(createImage(4, 4, [0, 0, 0, 255]), 'v'), layers: [] };
    expect(() => separateStep.run(doc, {})).toThrow(SeparateError);
  });
});

describe('clean-ups', () => {
  const W = 60;
  const H = 40;
  const paint = (labels: Int32Array, colours: Record<number, [number, number, number]>) => {
    const img = createImage(W, H);
    for (let i = 0; i < W * H; i++) img.data.set([...colours[labels[i]!]!, 255], i * 4);
    return imageToLab(img);
  };
  const fill = (labels: Int32Array, x0: number, x1: number, l: number) => {
    for (let y = 5; y < 35; y++) for (let x = x0; x < x1; x++) labels[y * W + x] = l;
  };

  test('a sliver under 3 px wide joins the neighbour it shares the most boundary with', () => {
    const labels = new Int32Array(W * H);
    fill(labels, 5, 30, 1);
    fill(labels, 30, 32, 2); // 2 px wide
    fill(labels, 32, 55, 3);
    const lab = paint(labels, { 0: [255, 255, 255], 1: [200, 30, 30], 2: [30, 30, 200], 3: [30, 200, 30] });
    expect(cleanUp(lab, labels, W, H, { r: 255, g: 255, b: 255 })).toBe(1);
    expect(new Set(labels)).toEqual(new Set([0, 1, 3]));
    expect(labels[20 * W + 31]).toBe(1); // ties go to the lower label
  });

  test("a narrow blend of its neighbours' colours joins the closer one", () => {
    const labels = new Int32Array(W * H);
    fill(labels, 5, 30, 1);
    fill(labels, 30, 33, 2); // 3 px wide: no sliver, but no body either
    fill(labels, 33, 55, 3);
    // 15% of the way from red to blue in linear light.
    const lab = paint(labels, { 0: [255, 255, 255], 1: [200, 30, 30], 2: [186, 30, 87], 3: [30, 30, 200] });
    expect(cleanUp(lab, labels, W, H, { r: 255, g: 255, b: 255 })).toBe(1);
    expect(labels[20 * W + 31]).toBe(1);
  });

  test('a narrow region of its own colour stays', () => {
    const labels = new Int32Array(W * H);
    fill(labels, 5, 30, 1);
    fill(labels, 30, 33, 2);
    fill(labels, 33, 55, 3);
    const lab = paint(labels, { 0: [255, 255, 255], 1: [200, 30, 30], 2: [30, 200, 30], 3: [30, 30, 200] });
    expect(cleanUp(lab, labels, W, H, { r: 255, g: 255, b: 255 })).toBe(0);
    expect(CLEANUP.BLEND_DE).toBe(5);
  });
});

// A logo whose outermost pixels stand out from the background but which
// separation gives to it: a disc inside a faint hairline ring. The crop takes
// the ring in, so the disc alone would span about half the frame; separation
// crops again to the disc, so its map still meets the label contract.
describe('a disc inside a faint hairline ring', { timeout: 300_000 }, () => {
  let found: { doc: LogoDocument; labels: LabelLayer } | undefined;
  const separated = () => {
    if (!found) {
      const doc = separate(createDocument(prepareImage(ringedMark()).image, 'ringed'));
      found = { doc, labels: doc.layers.find((l) => l.id === SEPARATION_LAYERS.labels) as LabelLayer };
    }
    return found;
  };

  test('the first crop takes the ring in', () => {
    // The ring's box, not the disc's: the disc would span about 560 px.
    expect(cropToLogo(ringedMark()).crop.box.width).toBeGreaterThan(900);
  });

  test('separation crops again, so the shapes span the logo size, as measuring needs', () => {
    const { doc, labels } = separated();
    let x0 = Infinity;
    let x1 = -Infinity;
    for (let i = 0; i < labels.data.length; i++) {
      if (!labels.data[i]) continue;
      x0 = Math.min(x0, i % labels.width);
      x1 = Math.max(x1, i % labels.width);
    }
    expect(x1 - x0 + 1).toBeGreaterThanOrEqual(FRAME.MIN_LABEL_SIZE);
    expect(x1 - x0 + 1).toBeLessThanOrEqual(SEPARATE_FRAME.LOGO_SIZE);
    expect(() => frameFromLabels(labels)).not.toThrow();
    expect(doc.width).toBe(SEPARATE_FRAME.LOGO_SIZE + 2 * SEPARATE_FRAME.MARGIN);
  });

  test('the opened image is placed where the disc is', () => {
    // The disc's centre, (500, 500) in the image, is the labels' centre.
    const { doc, labels } = separated();
    const src = doc.layers.find((l) => l.id === SOURCE_LAYER_ID) as ImageLayer;
    const s = src.bounds.width / src.image.width;
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let i = 0; i < labels.data.length; i++) {
      if (!labels.data[i]) continue;
      sx += i % labels.width;
      sy += Math.floor(i / labels.width);
      n++;
    }
    expect(Math.abs(sx / n + 0.5 - (src.bounds.x + 500 * s))).toBeLessThan(1);
    expect(Math.abs(sy / n + 0.5 - (src.bounds.y + 500 * s))).toBeLessThan(1);
  });
});
