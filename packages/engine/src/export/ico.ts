// The .ico file: several square images in one file, each stored as a PNG,
// which every browser that reads .ico files accepts.

/** One image for the .ico: its side in px (1 to 256) and its PNG bytes. */
export interface IcoImage {
  size: number;
  png: Uint8Array;
}

const HEADER = 6;
const ENTRY = 16;

/** Writes an .ico holding the images in the order given. */
export function encodeIco(images: readonly IcoImage[]): Uint8Array {
  if (!images.length || images.length > 0xffff) throw new RangeError(`An .ico holds 1 to 65535 images, not ${images.length}`);
  let length = HEADER + ENTRY * images.length;
  for (const im of images) {
    if (!Number.isInteger(im.size) || im.size < 1 || im.size > 256) throw new RangeError(`An .ico image is 1 to 256 px across, not ${im.size}`);
    length += im.png.length;
  }
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0, true); // reserved
  view.setUint16(2, 1, true); // 1: icon
  view.setUint16(4, images.length, true);
  let offset = HEADER + ENTRY * images.length;
  images.forEach((im, i) => {
    const at = HEADER + ENTRY * i;
    // A side of 256 is written as 0.
    out[at] = im.size & 0xff;
    out[at + 1] = im.size & 0xff;
    out[at + 2] = 0; // no palette
    out[at + 3] = 0; // reserved
    view.setUint16(at + 4, 1, true); // colour planes
    view.setUint16(at + 6, 32, true); // bits per pixel
    view.setUint32(at + 8, im.png.length, true);
    view.setUint32(at + 12, offset, true);
    out.set(im.png, offset);
    offset += im.png.length;
  });
  return out;
}
