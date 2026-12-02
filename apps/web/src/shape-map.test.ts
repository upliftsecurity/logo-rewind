import { describe, expect, test } from 'vitest';
import type { SeparationWarning } from '@logo-rewind/engine';
import { listNumbers, shapeAt, shapeCount, shapeOverlay, warningLines, type ShapeMapContent } from './shape-map.ts';

/**
 * A 4 × 3 map placed at (10, 20), 8 × 6 logo units: shapes 1 and 2 touch,
 * shape 3 is apart. 1 and 3 are drawn light, 2 dark.
 */
function content(): ShapeMapContent {
  const labels = Uint16Array.from([1, 1, 2, 0, 1, 1, 2, 0, 0, 0, 0, 3]);
  const colour = (l: number) => (l === 2 ? [20, 20, 20, 255] : l ? [240, 240, 240, 255] : [128, 128, 128, 255]);
  const data = Uint8ClampedArray.from([...labels].flatMap(colour));
  return {
    kind: 'shape-map',
    image: { width: 4, height: 3, data },
    bounds: { x: 10, y: 20, width: 8, height: 6 },
    labels: { width: 4, height: 3, data: labels },
    warnings: [],
  };
}

const rgba = (data: Uint8ClampedArray, x: number, y: number) => [...data.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 4)];

describe('the shape map on the page', () => {
  test('the shape under a point in logo coordinates', () => {
    const c = content();
    expect(shapeAt(c, 10, 20)).toBe(1);
    expect(shapeAt(c, 15.9, 21)).toBe(2);
    expect(shapeAt(c, 17, 25.5)).toBe(3);
    expect(shapeAt(c, 17, 21)).toBe(0);
    // Off the map.
    expect(shapeAt(c, 9.9, 21)).toBe(0);
    expect(shapeAt(c, 18, 21)).toBe(0);
    expect(shapeAt(c, 12, 26)).toBe(0);
  });

  test('how many shapes it holds', () => {
    expect(shapeCount(content())).toBe(3);
  });

  test('outlines, dark on light shapes and light on dark; the selected shape tinted, its outline in the accent colour', () => {
    const plain = shapeOverlay(content(), []).data;
    // Shape 1's pixel next to shape 2 is on its outline: drawn dark over the light shape.
    expect(rgba(plain, 1, 0)).toEqual([0, 0, 0, 150]);
    // Shape 2 is dark: its outline is light.
    expect(rgba(plain, 2, 0)).toEqual([255, 255, 255, 170]);
    // The background is never outlined.
    expect(rgba(plain, 3, 0)).toEqual([0, 0, 0, 0]);
    const chosen = shapeOverlay(content(), [2]).data;
    expect(rgba(chosen, 2, 0)).toEqual([79, 91, 213, 255]);
    expect(rgba(chosen, 1, 0)).toEqual([0, 0, 0, 150]);
  });

  test('a list of shape numbers', () => {
    expect(listNumbers([8])).toBe('8');
    expect(listNumbers([8, 9])).toBe('8 and 9');
    expect(listNumbers([3, 4, 7])).toBe('3, 4 and 7');
  });

  test("what separation's warnings say", () => {
    const box = { x: 0, y: 0, width: 1, height: 1 };
    const warnings: SeparationWarning[] = [
      { kind: 'shading-order', labelIds: [1, 2], places: [box, box] },
      { kind: 'shading-order', labelIds: [3, 2], places: [box] },
      { kind: 'texture', share: 0.354, places: [box] },
      { kind: 'sparkles', count: 1, places: [box] },
    ];
    expect(warningLines(warnings)).toEqual([
      'Shading decides which shape is on top in 3 places, boxed on the picture. The split may be wrong there.',
      'Texture or photo-like detail covers 35% of the shapes, boxed on the picture. It won’t be rebuilt.',
      'One sparkle, boxed on the picture. It won’t be rebuilt.',
    ]);
    expect(warningLines([{ kind: 'sparkles', count: 4, places: [box] }])).toEqual(['4 sparkles, boxed on the picture. They won’t be rebuilt.']);
    expect(warningLines([])).toEqual([]);
  });
});
