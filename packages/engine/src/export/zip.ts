// A zip file with its files stored as they are, uncompressed: PNGs are
// compressed already and the text files are small, so the zip just bundles
// them into one download.
import { encodeUtf8 } from './utf8.ts';

/** One file for the zip: a name (folders separated by /) and its bytes. */
export interface ZipEntry {
  name: string;
  bytes: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** The CRC-32 zip files check each file against. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The date and time as zip stores them (MS-DOS form, local time, to 2 s). */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

const LOCAL = 30;
const CENTRAL = 46;
const END = 22;
// Bit 11: names are UTF-8.
const UTF8_NAMES = 0x0800;
const VERSION = 20;

/** Writes a zip of the entries, each stored uncompressed and dated `modified`. */
export function encodeZip(entries: readonly ZipEntry[], modified: Date): Uint8Array {
  if (entries.length > 0xffff) throw new RangeError('A zip without ZIP64 holds at most 65535 files');
  const names = entries.map((e) => encodeUtf8(e.name));
  const crcs = entries.map((e) => crc32(e.bytes));
  const when = dosDateTime(modified);
  let localSize = 0;
  let centralSize = 0;
  entries.forEach((e, i) => {
    localSize += LOCAL + names[i]!.length + e.bytes.length;
    centralSize += CENTRAL + names[i]!.length;
  });
  if (localSize + centralSize + END > 0xffffffff) throw new RangeError('A zip without ZIP64 is at most 4 GB');
  const out = new Uint8Array(localSize + centralSize + END);
  const view = new DataView(out.buffer);
  const offsets: number[] = [];
  let at = 0;
  entries.forEach((e, i) => {
    const name = names[i]!;
    offsets.push(at);
    view.setUint32(at, 0x04034b50, true);
    view.setUint16(at + 4, VERSION, true);
    view.setUint16(at + 6, UTF8_NAMES, true);
    view.setUint16(at + 8, 0, true); // stored
    view.setUint16(at + 10, when.time, true);
    view.setUint16(at + 12, when.date, true);
    view.setUint32(at + 14, crcs[i]!, true);
    view.setUint32(at + 18, e.bytes.length, true);
    view.setUint32(at + 22, e.bytes.length, true);
    view.setUint16(at + 26, name.length, true);
    view.setUint16(at + 28, 0, true);
    out.set(name, at + LOCAL);
    out.set(e.bytes, at + LOCAL + name.length);
    at += LOCAL + name.length + e.bytes.length;
  });
  const centralStart = at;
  entries.forEach((e, i) => {
    const name = names[i]!;
    view.setUint32(at, 0x02014b50, true);
    view.setUint16(at + 4, VERSION, true); // made by: MS-DOS attributes
    view.setUint16(at + 6, VERSION, true);
    view.setUint16(at + 8, UTF8_NAMES, true);
    view.setUint16(at + 10, 0, true);
    view.setUint16(at + 12, when.time, true);
    view.setUint16(at + 14, when.date, true);
    view.setUint32(at + 16, crcs[i]!, true);
    view.setUint32(at + 20, e.bytes.length, true);
    view.setUint32(at + 24, e.bytes.length, true);
    view.setUint16(at + 28, name.length, true);
    // Extra field and comment lengths, disk number, attributes: all 0.
    view.setUint32(at + 42, offsets[i]!, true);
    out.set(name, at + CENTRAL);
    at += CENTRAL + name.length;
  });
  view.setUint32(at, 0x06054b50, true);
  view.setUint16(at + 8, entries.length, true);
  view.setUint16(at + 10, entries.length, true);
  view.setUint32(at + 12, at - centralStart, true);
  view.setUint32(at + 16, centralStart, true);
  return out;
}
