// Separation on phase 0's fixtures: the crop gives phase 0's prepared images,
// the split gives phase 0's shapes, its label map is one measuring accepts,
// and JPEG versions split the same way.
import { describe, expect, test } from 'vitest';
import { FRAME, cropToLogo, frameFromLabels, labelsOnFrame, splitShapes, type LabelLayer } from '../src/index.ts';
import { FIXTURES, PHASE0, matchRegions, phase0Labels, readPngFile, viaJpeg } from './separate-helpers.ts';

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

  test("splits as phase 0's fixture, pixel for pixel", () => {
    const labels = pngSplit();
    const ref = phase0Labels(id);
    let differ = 0;
    for (let i = 0; i < ref.length; i++) if (ref[i] !== labels[i]) differ++;
    expect(differ).toBe(0);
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
