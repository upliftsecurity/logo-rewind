import { describe, expect, it } from 'vitest';
import { FRAME, LabelContractError, createImage, frameFromLabels, labelsOnFrame, measureResult, type LabelLayer } from '../src/index.ts';
import { resampleImage, resampleLabels } from '../src/measure/resample.ts';
import { drawLabels, drawOriginal, logo, rasterizer, shape, solid } from './measure-helpers.ts';

function labelLayer(width: number, height: number, bounds: LabelLayer['bounds'], fill: (x: number, y: number) => number): LabelLayer {
  const data = new Uint16Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = fill(x, y);
  return { kind: 'labels', id: 'labels', bounds, width, height, data };
}

describe('measurement frame', () => {
  it('scales the labelled extent so its longer side is 1024 px, with a 32 px margin', () => {
    // Labels at 4 px per logo unit; the logo spans x 50–350, y 100–250 in logo units.
    const layer = labelLayer(1600, 1200, { x: 0, y: 0, width: 400, height: 300 }, (x, y) =>
      x >= 200 && x < 1400 && y >= 400 && y < 1000 ? 1 : 0,
    );
    const f = frameFromLabels(layer);
    expect(f.scale).toBeCloseTo(1024 / 300, 12);
    expect(f.width).toBe(1024 + 2 * FRAME.MARGIN);
    expect(f.height).toBe(512 + 2 * FRAME.MARGIN);
    expect(f.originX).toBeCloseTo(50 - FRAME.MARGIN / f.scale, 12);
    expect(f.originY).toBeCloseTo(100 - FRAME.MARGIN / f.scale, 12);
    const onFrame = labelsOnFrame(f, layer);
    let n = 0;
    for (const v of onFrame) n += v;
    expect(n).toBe(1024 * 512);
  });

  it('places a label map that is offset in logo coordinates', () => {
    const layer = labelLayer(1024, 1024, { x: 10, y: 20, width: 100, height: 100 }, () => 3);
    const f = frameFromLabels(layer);
    expect(f.originX).toBeCloseTo(10 - FRAME.MARGIN / f.scale, 12);
    expect(f.originY).toBeCloseTo(20 - FRAME.MARGIN / f.scale, 12);
  });

  it('enlarges a label map a few pixels short of 1024 onto the frame, never into blocks', () => {
    // 1000 labelled pixels across, one logo unit each, in 10-px stripes of labels 1 and 2.
    const layer = labelLayer(1000, 1000, { x: 0, y: 0, width: 1000, height: 1000 }, (x) => 1 + (Math.floor(x / 10) % 2));
    const f = frameFromLabels(layer);
    expect(f.scale).toBeCloseTo(1.024, 12);
    expect(f.width).toBe(1024 + 2 * FRAME.MARGIN);
    const onFrame = labelsOnFrame(f, layer);
    const row = Array.from(onFrame.subarray(500 * f.width + FRAME.MARGIN, 500 * f.width + FRAME.MARGIN + 1024));
    expect(row.every((v) => v === 1 || v === 2)).toBe(true);
    // Each 10-px stripe becomes 10 or 11 frame px: enlarged 2.4%, never more.
    const runs: number[] = [];
    for (let i = 0, start = 0; i <= row.length; i++) {
      if (i === row.length || row[i] !== row[start]) {
        runs.push(i - start);
        start = i;
      }
    }
    expect(runs.length).toBe(100);
    expect(runs.every((n) => n === 10 || n === 11)).toBe(true);
  });

  it('rejects a label map under 1000 px across the logo', () => {
    // The map is 1100 px wide, but only 999 of its pixels are labelled across.
    const layer = labelLayer(1100, 1100, { x: 0, y: 0, width: 1100, height: 1100 }, (x, y) => (x >= 50 && x < 1049 && y >= 50 && y < 500 ? 1 : 0));
    expect(() => frameFromLabels(layer)).toThrow(/999 pixels across the logo's longer side; the label contract needs at least 1000/);
    const ok = labelLayer(1100, 1100, { x: 0, y: 0, width: 1100, height: 1100 }, (x, y) => (x >= 50 && x < 1050 && y >= 50 && y < 500 ? 1 : 0));
    expect(frameFromLabels(ok).scale).toBeCloseTo(1.024, 12);
  });

  it('rejects an empty label map', () => {
    expect(() => frameFromLabels(labelLayer(1100, 1100, { x: 0, y: 0, width: 10, height: 10 }, () => 0))).toThrow(LabelContractError);
  });
});

describe('resampling', () => {
  it('shrinks a label map by area-weighted majority', () => {
    // 3 x 1 input pixels onto 2 output pixels: each output pixel covers 1.5 input pixels.
    const out = resampleLabels(Uint16Array.from([1, 2, 2]), 3, 1, { scale: 2 / 3, offset: 0 }, { scale: 1, offset: 0 }, 2, 1);
    // Output 0 covers label 1 (1.0) and half of label 2 (0.5); output 1 covers label 2 fully.
    expect(Array.from(out)).toEqual([1, 2]);
    // Ties go to the lower label.
    expect(Array.from(resampleLabels(Uint16Array.from([5, 4]), 2, 1, { scale: 0.5, offset: 0 }, { scale: 1, offset: 0 }, 1, 1))).toEqual([4]);
    // Area outside the map is background.
    expect(Array.from(resampleLabels(Uint16Array.from([7]), 1, 1, { scale: 0.4, offset: 0.7 }, { scale: 1, offset: 0 }, 1, 1))).toEqual([0]);
  });

  it('refuses to enlarge a label map unless allowed, and then only by as much as allowed', () => {
    expect(() => resampleLabels(Uint16Array.from([1]), 1, 1, { scale: 2, offset: 0 }, { scale: 2, offset: 0 }, 2, 2)).toThrow();
    expect(() => resampleLabels(Uint16Array.from([1]), 1, 1, { scale: 1.03, offset: 0 }, { scale: 1, offset: 0 }, 1, 1, 1.024)).toThrow();
    // Enlarged 1.024x: the frame pixel at 1–2 covers label 1 for 0.024 and label 2 for 0.976.
    const out = resampleLabels(Uint16Array.from([1, 2]), 2, 1, { scale: 1.024, offset: 0 }, { scale: 1, offset: 0 }, 2, 1, 1.024);
    expect(Array.from(out)).toEqual([1, 2]);
  });

  it('keeps a flat colour flat when enlarging with the Mitchell cubic, and is transparent outside the image', () => {
    const src = createImage(10, 10, [12, 200, 99, 255]);
    const out = resampleImage(src, { scale: 2.5, offset: 5 }, { scale: 2.5, offset: 5 }, 40, 40);
    // Inside: exactly the source colour.
    const at = (x: number, y: number) => Array.from(out.data.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 4));
    expect(at(15, 15)).toEqual([12, 200, 99, 255]);
    expect(at(6, 6)).toEqual([12, 200, 99, 255]);
    // Outside the image's area: transparent.
    expect(at(2, 2)[3]).toBe(0);
    expect(at(35, 35)[3]).toBe(0);
  });

  it('averages area when shrinking', () => {
    const src = createImage(4, 1);
    src.data.set([0, 0, 0, 255, 200, 200, 200, 255, 100, 100, 100, 255, 100, 100, 100, 255]);
    const out = resampleImage(src, { scale: 0.5, offset: 0 }, { scale: 1, offset: 0 }, 2, 1);
    expect(Array.from(out.data)).toEqual([100, 100, 100, 255, 100, 100, 100, 255]);
  });
});

describe('measuring a result', { timeout: 60_000 }, () => {
  const reference = () =>
    logo(400, 400, [
      shape('a', 1, { kind: 'rect', x: 50, y: 50, width: 300, height: 150, rotation: 0 }, solid(200, 40, 40), 1),
      shape('b', 2, { kind: 'circle', cx: 200, cy: 280, r: 70 }, solid(40, 40, 200), 2),
    ]);

  it('runs every measurement in one call', async () => {
    const doc = reference();
    const report = await measureResult({
      result: doc,
      original: await drawOriginal(doc, 400, 400),
      labels: await drawLabels(doc, 1400, 1400),
      background: doc.background,
      rasterizer,
    });
    expect(report.overlay.pass).toBe(true);
    expect(report.realGeometry.straightRuns.length).toBeGreaterThanOrEqual(4);
    expect(report.realGeometry.circles).toHaveLength(1);
    expect(report.realGeometry.pass).toBe(true);
    expect(report.points.total).toBe(8);
  });

  it('treats shapes painted in the background colour as background', async () => {
    const doc = reference();
    // A backdrop rectangle under everything, as tracers write one.
    const traced = structuredClone(doc);
    traced.shapes.unshift(shape('backdrop', 0, { kind: 'rect', x: 0, y: 0, width: 400, height: 400, rotation: 0 }, solid(255, 255, 255)));
    const report = await measureResult({
      result: traced,
      original: await drawOriginal(doc, 400, 400),
      labels: await drawLabels(doc, 1400, 1400),
      background: doc.background,
      rasterizer,
    });
    expect(report.overlay.silhouetteIoU).toBeGreaterThan(0.99);
    expect(report.overlay.unmatchedElements).toEqual([]);
    expect(report.overlay.pass).toBe(true);
  });

  it('lists stray shapes and judges colour only for the labels given', async () => {
    const doc = reference();
    const result = structuredClone(doc);
    result.shapes.push(shape('speck', 3, { kind: 'circle', cx: 380, cy: 380, r: 6 }, solid(0, 0, 0)));
    result.shapes[1]!.paint = solid(90, 90, 90);
    const report = await measureResult({
      result,
      original: await drawOriginal(doc, 400, 400),
      labels: await drawLabels(doc, 1400, 1400),
      background: doc.background,
      rasterizer,
      colorJudgedLabels: [1],
    });
    expect(report.overlay.unmatchedElements).toEqual(['speck']);
    const b = report.overlay.shapes.find((s) => s.labelId === 2)!;
    expect(b.color!.mean).toBeGreaterThan(10);
    expect(b.colorJudged).toBe(false);
    expect(b.colorPass).toBeNull();
    expect(report.overlay.shapes.find((s) => s.labelId === 1)!.colorPass).toBe(true);
  });
});
