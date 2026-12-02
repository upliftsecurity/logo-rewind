import { describe, expect, it } from 'vitest';
import { pngSize, sniffFormat } from './formats.ts';

const bytes = (...v: number[]) => new Uint8Array(v);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

describe('sniffFormat', () => {
  it('knows PNG, JPEG and WebP by their first bytes, whatever the file is called', () => {
    expect(sniffFormat(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('png');
    expect(sniffFormat(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpeg');
    expect(sniffFormat(bytes(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WEBPVP8 ')))).toBe('webp');
  });

  it('refuses anything else', () => {
    expect(sniffFormat(bytes(...ascii('GIF89a')))).toBeNull();
    expect(sniffFormat(bytes(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVE')))).toBeNull();
    expect(sniffFormat(bytes(...ascii('<svg')))).toBeNull();
    expect(sniffFormat(bytes())).toBeNull();
  });
});

describe('pngSize', () => {
  it('reads the size from the header', () => {
    const header = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, ...ascii('IHDR'), 0, 0, 0x0b, 0xb8, 0, 0, 0x05, 0xdc);
    expect(pngSize(header)).toEqual({ width: 3000, height: 1500 });
    expect(pngSize(header.subarray(0, 20))).toBeNull();
  });
});
