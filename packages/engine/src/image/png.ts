import { decode, encode, convertIndexedToRgb } from 'fast-png';
import type { RgbaImage } from '../model/types.ts';

/** Encodes straight-alpha RGBA pixels as an 8-bit RGBA PNG. */
export function encodePng(image: RgbaImage): Uint8Array {
  return encode({ width: image.width, height: image.height, data: image.data, depth: 8, channels: 4 });
}

/**
 * Decodes any PNG (grey, grey + alpha, RGB, RGBA or palette; 1 to 16 bits)
 * to 8-bit straight-alpha RGBA. Pure JavaScript, so Node tests can read PNG
 * fixtures without a browser.
 */
export function decodePng(bytes: Uint8Array): RgbaImage {
  const png = decode(bytes);
  const { width, height } = png;
  const out = new Uint8ClampedArray(width * height * 4);
  if (png.palette) {
    const rgb = convertIndexedToRgb(png);
    const ch = rgb.length / (width * height);
    for (let i = 0; i < width * height; i++) {
      out[i * 4] = rgb[i * ch]!;
      out[i * 4 + 1] = rgb[i * ch + 1]!;
      out[i * 4 + 2] = rgb[i * ch + 2]!;
      out[i * 4 + 3] = ch === 4 ? rgb[i * ch + 3]! : 255;
    }
    return { width, height, data: out };
  }
  const ch = png.channels;
  const shift = png.depth === 16 ? 8 : 0;
  const max = (1 << png.depth) - 1;
  const d = png.data;
  // Sub-byte depths come unpacked, one sample per element, in 0..2^depth - 1.
  const to8 = (v: number) => (png.depth === 16 ? v >> shift : png.depth === 8 ? v : Math.round((v * 255) / max));
  for (let i = 0; i < width * height; i++) {
    const s = i * ch;
    const o = i * 4;
    if (ch === 1 || ch === 2) {
      const g = to8(d[s]!);
      out[o] = g;
      out[o + 1] = g;
      out[o + 2] = g;
      out[o + 3] = ch === 2 ? to8(d[s + 1]!) : 255;
    } else {
      out[o] = to8(d[s]!);
      out[o + 1] = to8(d[s + 1]!);
      out[o + 2] = to8(d[s + 2]!);
      out[o + 3] = ch === 4 ? to8(d[s + 3]!) : 255;
    }
  }
  return { width, height, data: out };
}

/** Encodes a label map (one 16-bit ID per pixel) as a 16-bit greyscale PNG. */
export function encodeLabelPng(width: number, height: number, data: Uint16Array): Uint8Array {
  return encode({ width, height, data, depth: 16, channels: 1 });
}

/** Encodes an edges map (one value 0-255 per pixel) as an 8-bit greyscale PNG. */
export function encodeGreyPng(width: number, height: number, data: Uint8Array): Uint8Array {
  return encode({ width, height, data, depth: 8, channels: 1 });
}

export function decodeGreyPng(bytes: Uint8Array): { width: number; height: number; data: Uint8Array } {
  const png = decode(bytes);
  if (png.channels !== 1 || png.depth !== 8 || png.palette) {
    throw new Error('An edges map must be an 8-bit greyscale PNG');
  }
  return { width: png.width, height: png.height, data: Uint8Array.from(png.data) };
}

export function decodeLabelPng(bytes: Uint8Array): { width: number; height: number; data: Uint16Array } {
  const png = decode(bytes);
  if (png.channels !== 1 || png.depth !== 16 || png.palette) {
    throw new Error('A label map must be a 16-bit greyscale PNG');
  }
  return { width: png.width, height: png.height, data: Uint16Array.from(png.data) };
}
