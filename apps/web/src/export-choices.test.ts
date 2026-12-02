import { describe, expect, it } from 'vitest';
import { encodeIco, type SolidPaint, type TabColor } from '@logo-rewind/engine';
import {
  DEFAULT_CHOICES,
  contrastOn,
  exportName,
  faviconChoices,
  formatRatio,
  hexColor,
  icoImages,
  paintName,
  pickOf,
  pickedPaint,
  type ExportChoices,
} from './export-choices.ts';

const paint = (r: number, g: number, b: number, opacity = 1): SolidPaint => ({ kind: 'solid', color: { r, g, b }, opacity });
const pass = { ratio: 5, passes: true, suggestion: null };

/** A yellow that falls short on the light tab, a navy that falls short on the dark one, and a grey drawn only inside other shapes. */
const yellow: TabColor = {
  key: '#ffd166/1',
  paint: paint(0xff, 0xd1, 0x66),
  shapeIds: ['spark'],
  borders: true,
  light: { ratio: 1.4, passes: false, suggestion: paint(0x9a, 0x6f, 0x00) },
  dark: pass,
};
const navy: TabColor = {
  key: '#1a2b5c/0.8',
  paint: paint(0x1a, 0x2b, 0x5c, 0.8),
  shapeIds: ['disc'],
  borders: true,
  light: pass,
  dark: { ratio: 1.2, passes: false, suggestion: paint(0x8a, 0x9c, 0xd8, 0.8) },
};
const grey: TabColor = {
  key: '#777777/1',
  paint: paint(0x77, 0x77, 0x77),
  shapeIds: ['dot'],
  borders: false,
  light: { ratio: 4.4, passes: true, suggestion: null },
  dark: { ratio: 1.9, passes: false, suggestion: null },
};
const colors = [yellow, navy, grey];

const withPicks = (picks: ExportChoices['picks']): ExportChoices => ({ ...DEFAULT_CHOICES, picks });

describe('export choices', () => {
  it('by default every colour that needs a variant gets its suggestion, and the worker is sent no picks', () => {
    expect(pickOf(DEFAULT_CHOICES, 'light', yellow.key)).toEqual({ kind: 'suggestion' });
    expect(faviconChoices(DEFAULT_CHOICES, colors)).toEqual({
      appVersions: { 180: 'gradient', 192: 'gradient', 512: 'gradient' },
      tile: 'background',
      light: {},
      dark: {},
    });
  });

  it('a pick is the suggestion, the colour as it is, another colour of the logo, or any colour at its own opacity', () => {
    expect(pickedPaint(yellow, 'light', { kind: 'suggestion' }, colors)).toEqual(yellow.light.suggestion);
    expect(pickedPaint(yellow, 'light', { kind: 'keep' }, colors)).toEqual(yellow.paint);
    expect(pickedPaint(navy, 'dark', { kind: 'logo', key: yellow.key }, colors)).toEqual(yellow.paint);
    expect(pickedPaint(navy, 'dark', { kind: 'any', color: { r: 1, g: 2, b: 3 } }, colors)).toEqual(paint(1, 2, 3, 0.8));
    // A colour the logo no longer has.
    expect(pickedPaint(navy, 'dark', { kind: 'logo', key: '#000000/1' }, colors)).toEqual(navy.dark.suggestion);
  });

  it('sends a colour for each pick off its suggestion, and none for a colour that needs no variant there', () => {
    const choices = withPicks({
      light: { [yellow.key]: { kind: 'keep' }, [navy.key]: { kind: 'keep' }, [grey.key]: { kind: 'keep' } },
      dark: { [navy.key]: { kind: 'logo', key: yellow.key }, [yellow.key]: { kind: 'suggestion' }, [grey.key]: { kind: 'keep' } },
    });
    const sent = faviconChoices(choices, colors);
    expect(sent.light).toEqual({ [yellow.key]: yellow.paint });
    expect(sent.dark).toEqual({ [navy.key]: yellow.paint });
  });

  it('contrast is judged on the tab of each mode, against 3:1, and shown rounded down', () => {
    expect(contrastOn(paint(0, 0, 0), 'light')).toEqual({ ratio: 21, passes: true });
    expect(contrastOn(paint(0xff, 0xff, 0xff), 'light').passes).toBe(false);
    expect(contrastOn(paint(0xff, 0xff, 0xff), 'dark').passes).toBe(true);
    expect(formatRatio(21)).toBe('21.0:1');
    expect(formatRatio(2.999)).toBe('2.9:1');
    expect(formatRatio(3)).toBe('3.0:1');
    expect(formatRatio(4.56)).toBe('4.5:1');
  });

  it('reads colour inputs and names colours, with their opacity when see-through', () => {
    expect(hexColor('#1A2b5c')).toEqual({ r: 0x1a, g: 0x2b, b: 0x5c });
    expect(() => hexColor('red')).toThrow(RangeError);
    expect(paintName(yellow.paint)).toBe('#ffd166');
    expect(paintName(navy.paint)).toBe('#1a2b5c at 80%');
  });

  it('names downloads after the opened image, without its extension', () => {
    expect(exportName('acme.logo.png', '-flat.svg')).toBe('acme.logo-flat.svg');
    expect(exportName('Pasted image', '-favicon.zip')).toBe('Pasted image-favicon.zip');
    expect(exportName('.png', '-gradient.svg')).toBe('logo-gradient.svg');
  });

  it('reads the images of an .ico, a 256 px side included', () => {
    const images = [16, 48, 256].map((size) => ({ size, png: new Uint8Array([size & 0xff, 1, 2, size >> 8]) }));
    const ico = encodeIco(images);
    // Read from inside a larger buffer, as a file's bytes can be.
    const inside = new Uint8Array(ico.length + 10);
    inside.set(ico, 5);
    expect(icoImages(inside.subarray(5, 5 + ico.length))).toEqual(images);
  });
});
