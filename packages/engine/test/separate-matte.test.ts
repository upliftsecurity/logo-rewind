// How see-through each shape is, its outline marked hard or fade, and images
// that come with transparency.
import { describe, expect, test } from 'vitest';
import {
  OUTLINE,
  SEPARATION_LAYERS,
  createDocument,
  documentToSvg,
  separate,
  svgToDocument,
  validateDocument,
  type EdgesLayer,
  type ImageLayer,
  type LabelLayer,
  type LogoDocument,
} from '../src/index.ts';
import { crossingImages, fadingGlow, matchRegions, transparentCrossing, viaJpeg, type Sampling } from './separate-helpers.ts';

const layer = <T extends ImageLayer | LabelLayer | EdgesLayer>(doc: LogoDocument, id: string) => doc.layers.find((l) => l.id === id) as T;

/** The opened image's pixel under a frame pixel's centre. */
function toSource(doc: LogoDocument, x: number, y: number): [number, number] {
  const source = layer<ImageLayer>(doc, 'source');
  const s = source.bounds.width / source.image.width;
  return [(x + 0.5 - source.bounds.x) / s - 0.5, (y + 0.5 - source.bounds.y) / s - 0.5];
}

describe('a glow fading into the background', { timeout: 120_000 }, () => {
  const cases: [number, [number, number, number]][] = [
    [30, [255, 150, 220]],
    [50, [120, 200, 255]],
    [80, [255, 230, 120]],
  ];
  test.each(cases)('sigma %i, colour %j: one shape, no hard edge, its transparency within 0.05 of its own', (sigma, colour) => {
    const { image, opacity } = fadingGlow(sigma, colour);
    const doc = separate(createDocument(image, 'v'));
    expect(validateDocument(doc)).toEqual([]);
    const labels = layer<LabelLayer>(doc, SEPARATION_LAYERS.labels);
    const alpha = layer<ImageLayer>(doc, SEPARATION_LAYERS.paintSamples).image.data;
    const edges = layer<EdgesLayer>(doc, SEPARATION_LAYERS.edges).data;
    expect(labels.paints).toHaveLength(1);
    // One colour fading out: the fade is its transparency, so its paint is solid.
    expect(labels.paints![0]!.kind).toBe('solid');
    let n = 0;
    let error = 0;
    let fades = 0;
    for (let y = 0; y < doc.height; y++) {
      for (let x = 0; x < doc.width; x++) {
        const i = y * doc.width + x;
        expect(edges[i]).not.toBe(OUTLINE.HARD);
        if (edges[i] === OUTLINE.FADE) fades++;
        const truth = opacity(...toSource(doc, x, y));
        if (truth < 0.1) continue;
        n++;
        error += Math.abs(alpha[i * 4 + 3]! / 255 - truth);
      }
    }
    expect(fades).toBeGreaterThan(1000);
    expect(error / n).toBeLessThan(0.05);
  });
});

describe('a glow fading into the background, saved as JPEG at quality 75', { timeout: 120_000 }, () => {
  const cases: [number, Sampling][] = [
    [30, '4:2:0'],
    [80, '4:4:4'],
  ];
  test.each(cases)('sigma %i, %s: still one shape, with no hard edge', async (sigma, sampling) => {
    const { image } = fadingGlow(sigma, [255, 150, 220]);
    const doc = separate(createDocument(await viaJpeg(image, sampling), 'v'));
    expect(layer<LabelLayer>(doc, SEPARATION_LAYERS.labels).paints).toHaveLength(1);
    expect(layer<EdgesLayer>(doc, SEPARATION_LAYERS.edges).data.includes(OUTLINE.HARD)).toBe(false);
  });
});

describe('hard-edged shapes', { timeout: 120_000 }, () => {
  const doc = separate(createDocument(crossingImages().get('cut')!, 'v'));
  const labels = layer<LabelLayer>(doc, SEPARATION_LAYERS.labels).data;
  const edges = layer<EdgesLayer>(doc, SEPARATION_LAYERS.edges);

  test('are opaque', () => {
    const samples = layer<ImageLayer>(doc, SEPARATION_LAYERS.paintSamples).image.data;
    for (let i = 0; i < labels.length; i++) expect(samples[i * 4 + 3]).toBe(labels[i] ? 255 : 0);
  });

  test('have every outline pixel marked hard, and nothing else marked', () => {
    const { width: w, height: h } = doc;
    expect(edges.bounds).toEqual({ x: 0, y: 0, width: w, height: h });
    let outline = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const l = labels[i]!;
        const onOutline = l > 0 && [i - 1, i + 1, i - w, i + w].some((j) => labels[j] !== l);
        if (onOutline) outline++;
        expect(edges.data[i]).toBe(onOutline ? OUTLINE.HARD : OUTLINE.NONE);
      }
    }
    expect(outline).toBeGreaterThan(2000);
  });
});

describe('an image with transparency', { timeout: 120_000 }, () => {
  const image = transparentCrossing();
  const doc = separate(createDocument(image, 'v'));
  const labels = layer<LabelLayer>(doc, SEPARATION_LAYERS.labels);

  test('keeps it: no background colour, and the paint samples keep its alpha', () => {
    expect(validateDocument(doc)).toEqual([]);
    expect(doc.background).toBeNull();
    const samples = layer<ImageLayer>(doc, SEPARATION_LAYERS.paintSamples);
    expect(samples.role).toBe('paint');
    let n = 0;
    let error = 0;
    for (let y = 0; y < doc.height; y++) {
      for (let x = 0; x < doc.width; x++) {
        const i = y * doc.width + x;
        if (!labels.data[i]) continue;
        // The input's alpha at the nearest source pixel; the frame is 2.1x the source.
        const [sx, sy] = toSource(doc, x, y).map(Math.round) as [number, number];
        const a = image.data[(sy * image.width + sx) * 4 + 3]! / 255;
        if (a < 1) continue;
        n++;
        error += 1 - samples.image.data[i * 4 + 3]! / 255;
      }
    }
    expect(n).toBeGreaterThan(50_000);
    expect(error / n).toBeLessThan(0.01);
  });

  test('splits into the same shapes as the opaque image, with the same flat colours', () => {
    const opaque = separate(createDocument(crossingImages().get('cut')!, 'v'));
    const opaqueLabels = layer<LabelLayer>(opaque, SEPARATION_LAYERS.labels);
    expect(labels.paints!.map((p) => p.kind)).toEqual(['solid', 'solid']);
    expect([doc.width, doc.height]).toEqual([opaque.width, opaque.height]);
    // Both number their shapes by falling area, so label 1 is the bar in each.
    const iou = matchRegions(Int32Array.from(labels.data), Int32Array.from(opaqueLabels.data));
    expect([...iou!.entries()].sort(([a], [b]) => a - b).map(([l, v]) => [l, v > 0.98])).toEqual([
      [1, true],
      [2, true],
    ]);
    for (const p of labels.paints!) {
      const q = opaqueLabels.paints![p.labelId - 1]!;
      for (const c of ['r', 'g', 'b'] as const) expect(Math.abs(p.flat.color[c] - q.flat.color[c])).toBeLessThanOrEqual(3);
    }
  });

  test('reads back exactly from its SVG form', () => {
    const { document, warnings } = svgToDocument(documentToSvg(doc));
    expect(warnings).toEqual([]);
    expect(document).toStrictEqual(doc);
  });
});
