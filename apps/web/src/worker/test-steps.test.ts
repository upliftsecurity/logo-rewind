import { describe, expect, test } from 'vitest';
import { applyToPoint, assertValidDocument, createDocument, sourcePlacement, versionPicture, type LabelLayer } from '@logo-rewind/engine';
import { TEST_LABELS_LAYER, testCrop, testLabels, testShapes } from './test-steps.ts';

/** A 4 × 2 image: red, red, blue, see-through on top; white below. */
function opened() {
  const px = [
    [255, 0, 0, 255],
    [250, 10, 0, 255],
    [0, 0, 255, 255],
    [9, 9, 9, 0],
    ...Array.from({ length: 4 }, () => [255, 255, 255, 255]),
  ];
  return createDocument({ width: 4, height: 2, data: new Uint8ClampedArray(px.flat()) }, 'v0');
}

const svg = (w: number, h: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect x="1" y="0" width="2" height="1" fill="#123456"/></svg>`;

describe('test steps', () => {
  test('test-shapes puts the SVG’s shapes in the version, and refuses one of another size', () => {
    const doc = testShapes.run(opened(), { svg: svg(4, 2) });
    assertValidDocument(doc);
    expect(doc.shapes).toHaveLength(1);
    expect(doc.layers).toEqual(opened().layers);
    expect(testShapes.label!({ svg: '' }, doc)).toBe('Test shapes: 1');
    expect(() => testShapes.run(opened(), { svg: svg(8, 4) })).toThrow('This SVG is 8 × 4, and the logo is 4 × 2.');
  });

  test('test-crop moves the logo’s coordinates, its layers and shapes, as separation does', () => {
    const withShape = testShapes.run(opened(), { svg: svg(4, 2) });
    const doc = testCrop.run(withShape, { x: 1, y: 0, width: 2, height: 2, scale: 3 });
    assertValidDocument(doc);
    expect([doc.width, doc.height]).toEqual([6, 6]);
    expect(doc.layers[0]!.bounds).toEqual({ x: -3, y: 0, width: 12, height: 6 });
    expect(doc.shapes[0]!.geometry).toMatchObject({ kind: 'rect', x: 0, y: 0, width: 6, height: 3 });
    // The same point of the opened image, through either version's placement.
    expect(applyToPoint(sourcePlacement(doc)!, { x: 3, y: 1.5 })).toEqual({ x: 2, y: 0.5 });
    // Pixels move on unchanged: the new version shares them.
    expect(doc.layers[0]!.kind === 'image' && doc.layers[0]!.image).toBe(withShape.layers[0]!.kind === 'image' && withShape.layers[0]!.image);
  });

  test('test-labels makes a label map of the image’s colours, each in its mean colour', () => {
    const doc = testLabels.run(opened(), {});
    assertValidDocument(doc);
    const layer = doc.layers.find((l): l is LabelLayer => l.id === TEST_LABELS_LAYER)!;
    expect([...layer.data]).toEqual([1, 1, 2, 0, 3, 3, 3, 3]);
    expect(layer.paints?.map((p) => p.flat.color)).toEqual([
      { r: 253, g: 5, b: 0 },
      { r: 0, g: 0, b: 255 },
      { r: 255, g: 255, b: 255 },
    ]);
    expect(testLabels.label!({}, doc)).toBe('Test labels: 3');
    // Run again, it replaces its map rather than adding a second.
    expect(testLabels.run(doc, {}).layers.filter((l) => l.kind === 'labels')).toHaveLength(1);
    const picture = versionPicture(doc);
    expect(picture.content.kind).toBe('shape-map');
  });
});
