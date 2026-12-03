import { describe, expect, test } from 'vitest';
import type { VersionPicture } from '@logo-rewind/engine';
import { hexColor, magnification, outline, smallSizeSources } from './small-size-view.ts';

describe('the small-size panel', () => {
  test('magnifies by a whole number, about 512 CSS px across, never under 4', () => {
    expect(magnification(16)).toBe(32);
    expect(magnification(20)).toBe(25);
    expect(magnification(64)).toBe(8);
    expect(magnification(128)).toBe(4);
    expect(magnification(200)).toBe(4);
  });

  test('reads a colour input', () => {
    expect(hexColor('#42414d')).toEqual({ r: 0x42, g: 0x41, b: 0x4d });
    expect(hexColor('#FFFFFF')).toEqual({ r: 255, g: 255, b: 255 });
    expect(hexColor('red')).toBeNull();
  });

  test('outlines a set of pixels along the sides no other pixel of it shares', () => {
    // An L of three pixels on a 4 px grid: (1,1), (1,2), (2,2).
    const edges = outline([5, 9, 10], 4).map((e) => e.join(','));
    expect(edges.sort()).toEqual(
      [
        '1,1,2,1', // top of (1,1)
        '1,1,1,2', // left of (1,1)
        '2,1,2,2', // right of (1,1)
        '1,2,1,3', // left of (1,2)
        '1,3,2,3', // bottom of (1,2)
        '2,2,3,2', // top of (2,2)
        '2,3,3,3', // bottom of (2,2)
        '3,2,3,3', // right of (2,2)
      ].sort(),
    );
    // Pixels on the image's edge are outlined there too.
    expect(outline([0], 1)).toHaveLength(4);
  });

  test('checks the compared SVG, and the current version when it is drawn as shapes', () => {
    const base = { width: 10, height: 10, background: null, placement: null };
    const shapes: VersionPicture = { ...base, content: { kind: 'shapes', svg: '<svg/>', flatSvg: '<svg/>', count: 0, shapes: [], lettering: [], complexShading: [] } };
    const image = { ...base, content: { kind: 'image', image: { width: 1, height: 1, data: new Uint8ClampedArray(4) }, bounds: { x: 0, y: 0, width: 10, height: 10 } } } as VersionPicture;
    const compared = { name: 'trace.svg', svg: '<svg id="t"/>' };
    expect(smallSizeSources(compared, image)).toEqual([{ key: 'compared', label: 'The compared SVG, trace.svg', svg: compared.svg }]);
    expect(smallSizeSources(null, shapes)).toEqual([{ key: 'current', label: 'The current version', svg: '<svg/>' }]);
    expect(smallSizeSources(compared, shapes).map((s) => s.key)).toEqual(['compared', 'current']);
    expect(smallSizeSources(null, image)).toEqual([]);
  });
});
