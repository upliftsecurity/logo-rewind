// Small RGBA image helpers: PNG read/write, crop, solid fills.
// Images are { width, height, data } with data a Uint8Array of RGBA bytes.
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

export function readPng(file) {
  const png = PNG.sync.read(fs.readFileSync(file));
  return { width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.length) };
}

export function encodePng(img, { opaque = false } = {}) {
  const png = new PNG({ width: img.width, height: img.height, colorType: opaque ? 2 : 6, inputColorType: 6, inputHasAlpha: true });
  png.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length);
  // Fixed deflate settings so checked-in fixtures are byte-stable.
  return PNG.sync.write(png, { colorType: opaque ? 2 : 6, inputColorType: 6, inputHasAlpha: true, deflateLevel: 9, filterType: -1 });
}

export function writePng(file, img, opts) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, encodePng(img, opts));
}

export function createImage(width, height, rgba = [0, 0, 0, 0]) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0]; data[i + 1] = rgba[1]; data[i + 2] = rgba[2]; data[i + 3] = rgba[3];
  }
  return { width, height, data };
}

/** Crop a region; parts outside the source are filled with `fill`. */
export function crop(img, x0, y0, w, h, fill = [0, 0, 0, 255]) {
  const out = createImage(w, h, fill);
  for (let y = 0; y < h; y++) {
    const sy = y + y0;
    if (sy < 0 || sy >= img.height) continue;
    for (let x = 0; x < w; x++) {
      const sx = x + x0;
      if (sx < 0 || sx >= img.width) continue;
      const si = (sy * img.width + sx) * 4, di = (y * w + x) * 4;
      out.data[di] = img.data[si]; out.data[di + 1] = img.data[si + 1];
      out.data[di + 2] = img.data[si + 2]; out.data[di + 3] = img.data[si + 3];
    }
  }
  return out;
}

/** Composite an RGBA image over a solid background colour; returns an opaque image. */
export function flatten(img, bg) {
  const out = createImage(img.width, img.height, [0, 0, 0, 255]);
  for (let i = 0; i < img.data.length; i += 4) {
    const a = img.data[i + 3] / 255;
    for (let c = 0; c < 3; c++) out.data[i + c] = Math.round(img.data[i + c] * a + bg[c] * (1 - a));
    out.data[i + 3] = 255;
  }
  return out;
}

export function hex(rgb) {
  return '#' + rgb.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

export function parseHex(h) {
  const s = h.replace('#', '');
  const full = s.length === 3 ? s.split('').map((c) => c + c).join('') : s;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}
