// Separation on phase 0's fixtures: the crop gives phase 0's prepared images,
// the split gives phase 0's shapes, its label map is one measuring accepts,
// JPEG versions split the same way, and so does an image cut tight to its logo.
import { describe, expect, test } from 'vitest';
import { FRAME, SEPARATE_FRAME, cropToLogo, frameFromLabels, labelsOnFrame, splitShapes, type LabelLayer } from '../src/index.ts';
import { FIXTURES, PHASE0, matchRegions, phase0Labels, readPngFile, viaJpeg } from './separate-helpers.ts';

/** Pixels the split gives to another shape than phase 0 did, because a shape reached them across a hard edge (see below). */
const MOVED_ACROSS_EDGES: Record<string, number> = { 'concept-a-lotus': 395, 'concept-b-knot': 426 };

describe.each(FIXTURES)('$id', { timeout: 300_000 }, ({ id, background }) => {
  const prepared = readPngFile(`${PHASE0}fixtures/prepared/${id}.png`);

  test("crops the owner's input to phase 0's prepared image, pixel for pixel", () => {
    const { image, background: bg } = cropToLogo(readPngFile(`${PHASE0}inputs/${id}.png`));
    expect(bg).toEqual(background);
    expect(image.width).toBe(prepared.width);
    expect(image.height).toBe(prepared.height);
    expect(Buffer.compare(Buffer.from(image.data), Buffer.from(prepared.data))).toBe(0);
  });

  let png: Int32Array | undefined;
  const pngSplit = () => (png ??= splitShapes(prepared, background).labels);

  // A thin strip of background colour between two shapes goes to the
  // background (segment.ts, step 5), where phase 0 gave it to the shapes.
  // A pixel one shape reaches without crossing a hard edge stays with it
  // where another shape reached it first across one (step 4); phase 0 gave
  // it to the other. On the lotus and the knot those are dark pixels along
  // a light shape's edge, now with the dark shape they lie in. Shapes are
  // numbered by area, so two of near-equal area can swap numbers: each is
  // matched to the phase 0 shape it overlaps most.
  test("splits as phase 0's fixture, pixel for pixel, but for thin strips between shapes and pixels across an edge from their shape", () => {
    const labels = pngSplit();
    const ref = phase0Labels(id);
    const overlap = new Map<number, Map<number, number>>();
    for (let i = 0; i < ref.length; i++) {
      const m = overlap.get(labels[i]!) ?? new Map<number, number>();
      m.set(ref[i]!, (m.get(ref[i]!) ?? 0) + 1);
      overlap.set(labels[i]!, m);
    }
    const match = new Map([...overlap].map(([l, m]) => [l, l === 0 ? 0 : [...m].sort((a, b) => b[1] - a[1])[0]![0]]));
    expect(new Set(match.values()).size).toBe(match.size);
    let strips = 0;
    let moved = 0;
    for (let i = 0; i < ref.length; i++) {
      const own = match.get(labels[i]!)!;
      if (ref[i] === own) continue;
      expect(ref[i], `pixel ${i}`).not.toBe(0);
      if (own === 0) strips++;
      else moved++;
    }
    expect(strips).toBeLessThan(100);
    expect(moved).toBe(MOVED_ACROSS_EDGES[id] ?? 0);
  });

  test("meets measuring's label contract: enlarged at most 2.4%, every shape kept", () => {
    const { width, height } = prepared;
    const data = Uint16Array.from(pngSplit());
    const layer: LabelLayer = { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width, height }, width, height, data };
    const frame = frameFromLabels(layer);
    expect(frame.scale).toBeGreaterThan(0.99);
    expect(frame.scale).toBeLessThanOrEqual(FRAME.LOGO_SIZE / FRAME.MIN_LABEL_SIZE);
    const onFrame = new Set(labelsOnFrame(frame, layer));
    for (const id of new Set(data)) expect(onFrame.has(id)).toBe(true);
  });

  test.each(['4:2:0', '4:4:4'] as const)('as JPEG q75 at %s, splits into the same shapes (IoU at least 0.9)', async (sampling) => {
    const { labels } = splitShapes(await viaJpeg(prepared, sampling), background);
    const iou = matchRegions(pngSplit(), labels);
    expect(iou).not.toBeNull();
    for (const v of iou!.values()) expect(v).toBeGreaterThanOrEqual(0.9);
  });
});

describe("a logo that touches its image's edge", { timeout: 300_000 }, () => {
  const { id, background } = FIXTURES[2]; // Kansei: its K and lettering run close to the box on every side
  const input = readPngFile(`${PHASE0}inputs/${id}.png`);
  const full = cropToLogo(input);
  const { x, y, width, height } = full.crop.box;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let r = 0; r < height; r++) {
    data.set(input.data.subarray(((y + r) * input.width + x) * 4, ((y + r) * input.width + x + width) * 4), r * width * 4);
  }
  const tight = cropToLogo({ width, height, data });

  test('has background in the margin past the image, not its edge pixels repeated', () => {
    expect(tight.crop.box).toEqual({ x: 0, y: 0, width, height });
    expect(tight.background).toEqual(background);
    const { width: w, height: h, data: px } = tight.image;
    expect([w, h]).toEqual([full.image.width, full.image.height]);
    // Every frame px beyond the resampling filter's reach (2 input px, or 2
    // frame px when shrinking) from the image is exactly the background.
    const reach = Math.ceil(2 * Math.max(1, tight.crop.scale)) + 1;
    const band = SEPARATE_FRAME.MARGIN - reach;
    let off = 0;
    for (let fy = 0; fy < h; fy++) {
      for (let fx = 0; fx < w; fx++) {
        if (fx >= band && fy >= band && fx < w - band && fy < h - band) continue;
        const i = (fy * w + fx) * 4;
        if (px[i] !== background.r || px[i + 1] !== background.g || px[i + 2] !== background.b) off++;
      }
    }
    expect(off).toBe(0);
  });

  test('splits into the same shapes as with its border, none reaching into the margin', () => {
    const a = splitShapes(full.image, full.background).labels;
    const b = splitShapes(tight.image, tight.background).labels;
    const iou = matchRegions(a, b);
    expect(iou).not.toBeNull();
    for (const v of iou!.values()) expect(v).toBeGreaterThanOrEqual(0.99);
    const { width: w, height: h } = tight.image;
    const M = SEPARATE_FRAME.MARGIN;
    let inMargin = 0;
    for (let fy = 0; fy < h; fy++) {
      for (let fx = 0; fx < w; fx++) {
        if ((fx < M || fy < M || fx >= w - M || fy >= h - M) && b[fy * w + fx]) inMargin++;
      }
    }
    expect(inMargin).toBe(0);
  });
});
