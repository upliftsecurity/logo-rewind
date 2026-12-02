// Glow layers: paint that runs smoothly across several shapes is kept as one
// layer over the shapes it spans.
import { describe, expect, test } from 'vitest';
import {
  SEPARATION_LAYERS,
  createDocument,
  documentToSvg,
  separate,
  svgToDocument,
  validateDocument,
  type ImageLayer,
  type LabelLayer,
  type LogoDocument,
} from '../src/index.ts';
import { GLOW_PAIR, crossingImages, glowPair, viaJpeg, type Sampling } from './separate-helpers.ts';

const layer = <T extends ImageLayer | LabelLayer>(doc: LogoDocument, id: string) => doc.layers.find((l) => l.id === id) as T;
const glowLayers = (doc: LogoDocument) => doc.layers.filter((l): l is ImageLayer => l.kind === 'image' && l.role === 'glow');

/** The opened image's pixel under a frame pixel's centre. */
function toSource(doc: LogoDocument, x: number, y: number): [number, number] {
  const source = layer<ImageLayer>(doc, 'source');
  const s = source.bounds.width / source.image.width;
  return [(x + 0.5 - source.bounds.x) / s - 0.5, (y + 0.5 - source.bounds.y) / s - 0.5];
}

/** The frame label of each true square: the one most of its pixels carry, and the share that do. */
function squareLabels(doc: LogoDocument, shapeAt: (x: number, y: number) => number): { label: number; share: number }[] {
  const labels = layer<LabelLayer>(doc, SEPARATION_LAYERS.labels).data;
  const votes = [new Map<number, number>(), new Map<number, number>()];
  for (let y = 0; y < doc.height; y++) {
    for (let x = 0; x < doc.width; x++) {
      const s = shapeAt(...toSource(doc, x, y));
      if (s) votes[s - 1]!.set(labels[y * doc.width + x]!, (votes[s - 1]!.get(labels[y * doc.width + x]!) ?? 0) + 1);
    }
  }
  return votes.map((v) => {
    const [label, n] = [...v].sort((a, b) => b[1] - a[1])[0]!;
    return { label, share: n / [...v.values()].reduce((t, k) => t + k, 0) };
  });
}

const near = (a: { r: number; g: number; b: number }, b: number[], tol: number) => [a.r - b[0]!, a.g - b[1]!, a.b - b[2]!].every((d) => Math.abs(d) <= tol);

describe('a glow laid over two flat shapes', { timeout: 300_000 }, () => {
  const { image, shapeAt, glow } = glowPair('shared');
  const doc = separate(createDocument(image, 'v'));
  const paints = layer<LabelLayer>(doc, SEPARATION_LAYERS.labels).paints!;

  test('comes out as the two shapes', () => {
    expect(validateDocument(doc)).toEqual([]);
    expect(paints).toHaveLength(2);
    const [left, right] = squareLabels(doc, shapeAt);
    expect(left!.label).not.toBe(right!.label);
    expect(left!.share).toBeGreaterThan(0.99);
    expect(right!.share).toBeGreaterThan(0.99);
  });

  test('and one glow layer spanning both, in the glow\'s colour and strength', () => {
    const [left, right] = squareLabels(doc, shapeAt);
    expect(doc.regions).toEqual([{ id: 'glow-1', flags: ['glow'], shapeIds: [], labelIds: [left!.label, right!.label].sort((a, b) => a - b), layerIds: ['glow-1'] }]);
    const layers = glowLayers(doc);
    expect(layers.map((l) => l.id)).toEqual(['glow-1']);
    const g = layers[0]!;
    const { x: bx, y: by, width: bw } = g.bounds;
    let n = 0;
    let error = 0;
    const covered = [0, 0];
    for (let y = 0; y < g.image.height; y++) {
      for (let x = 0; x < bw; x++) {
        const o = (y * bw + x) * 4;
        const a = g.image.data[o + 3]! / 255;
        const [sx, sy] = toSource(doc, x + bx, y + by);
        const s = shapeAt(sx, sy);
        if (!s) continue;
        if (a >= 0.2) covered[s - 1]!++;
        n++;
        error += Math.abs(a - glow(sx, sy));
        if (a > 0) expect(near({ r: g.image.data[o]!, g: g.image.data[o + 1]!, b: g.image.data[o + 2]! }, GLOW_PAIR.glow, 6)).toBe(true);
      }
    }
    expect(error / n).toBeLessThan(0.05);
    expect(covered[0]).toBeGreaterThan(1000);
    expect(covered[1]).toBeGreaterThan(1000);
  });

  test('each shape under the glow keeps its own flat colour, and is solid', () => {
    const [left, right] = squareLabels(doc, shapeAt);
    for (const [label, colour] of [
      [left!.label, GLOW_PAIR.left],
      [right!.label, GLOW_PAIR.right],
    ] as const) {
      const p = paints.find((q) => q.labelId === label)!;
      expect(p.kind).toBe('solid');
      expect(near(p.flat.color, colour, 4)).toBe(true);
      expect(p.fitP95).toBeLessThan(2);
    }
  });

  test('reads back exactly from its SVG form, glow layer and region included', () => {
    const { document, warnings } = svgToDocument(documentToSvg(doc));
    expect(warnings).toEqual([]);
    expect(document).toStrictEqual(doc);
  });
});

describe('two shapes with a highlight each', { timeout: 300_000 }, () => {
  test('come out as the two shapes, with no glow layer', () => {
    const { image, shapeAt } = glowPair('own');
    const doc = separate(createDocument(image, 'v'));
    expect(layer<LabelLayer>(doc, SEPARATION_LAYERS.labels).paints).toHaveLength(2);
    const [left, right] = squareLabels(doc, shapeAt);
    expect(left!.label).not.toBe(right!.label);
    expect(doc.regions).toEqual([]);
    expect(glowLayers(doc)).toEqual([]);
  });
});

describe('a band crossing a bar, cut or see-through, and two squares of one colour', { timeout: 600_000 }, () => {
  // A see-through band is one colour over the bar, but it is a shape of its
  // own, not a glow: no glow lies over it.
  const images = crossingImages();
  test.each([...images.keys()])('%s: no glow layer', (name) => {
    const doc = separate(createDocument(images.get(name)!, 'v'));
    expect(doc.regions).toEqual([]);
    expect(glowLayers(doc)).toEqual([]);
  });
});

describe('a glow over two shapes, saved as JPEG at quality 75', { timeout: 300_000 }, () => {
  test.each(['4:2:0', '4:4:4'] as Sampling[])('%s: the same two shapes, with no specks, and one glow layer spanning both', async (sampling) => {
    const { image, shapeAt } = glowPair('shared');
    const doc = separate(createDocument(await viaJpeg(image, sampling), 'v'));
    expect(layer<LabelLayer>(doc, SEPARATION_LAYERS.labels).paints).toHaveLength(2);
    const [left, right] = squareLabels(doc, shapeAt);
    expect(left!.label).not.toBe(right!.label);
    expect(left!.share).toBeGreaterThan(0.99);
    expect(right!.share).toBeGreaterThan(0.99);
    expect(doc.regions.map((r) => [r.flags, r.labelIds])).toEqual([[['glow'], [left!.label, right!.label].sort((a, b) => a - b)]]);
    expect(glowLayers(doc)).toHaveLength(1);
  });
});
