// Trace every quantized image with Potrace (one bitmap per colour layer),
// VTracer and ImageTracerJS. Writes results/<method>/<id>.svg and copies the
// VTracer SVGs to fixtures/vtracer/ for later phases.
//
// Potrace is the C program (1.16). Set POTRACE to its path if it isn't on PATH.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { INPUTS, TRACERS, p } from '../config.mjs';
import { readPng, hex, parseHex } from '../lib/image.mjs';
import { normaliseRoot } from '../lib/svg.mjs';

const require = createRequire(import.meta.url);
const vtracer = require('@visioncortex/vtracer');
const ImageTracer = require('imagetracerjs');

export function loadQuantized(id) {
  const img = readPng(p('fixtures/quantized', `${id}.png`));
  const meta = JSON.parse(fs.readFileSync(p('fixtures/quantized', `${id}.json`), 'utf8'));
  const prep = JSON.parse(fs.readFileSync(p('fixtures/prepared', `${id}.json`), 'utf8'));
  return { img, palette: meta.palette.map((c) => c.hex), background: meta.palette[0].hex, prep };
}

/** A 1-bit PBM (P4) where pixels of colour `rgb` are black. */
function pbmForColour(img, rgb) {
  const { width: w, height: h, data } = img;
  const rowBytes = Math.ceil(w / 8);
  const header = Buffer.from(`P4\n${w} ${h}\n`, 'ascii');
  const body = Buffer.alloc(rowBytes * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (data[i] === rgb[0] && data[i + 1] === rgb[1] && data[i + 2] === rgb[2]) body[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return Buffer.concat([header, body]);
}

export function tracePotrace({ img, palette, background }) {
  const bin = process.env.POTRACE || 'potrace';
  const layers = [];
  // Background first as a plain rect; then each other colour as its own layer.
  for (const colour of palette) {
    if (colour === background) continue;
    const out = execFileSync(bin, [...TRACERS.potrace.args, '-o', '-', '-'], { input: pbmForColour(img, parseHex(colour)), maxBuffer: 1 << 28 }).toString();
    const g = out.match(/<g transform="([^"]+)"/);
    const paths = [...out.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1].replace(/\s+/g, ' ').trim());
    if (!paths.length) continue;
    layers.push(`<g transform="${g[1]}" fill="${colour}" stroke="none">${paths.map((d) => `<path d="${d}"/>`).join('')}</g>`);
  }
  const { width: w, height: h } = img;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<rect id="background" x="0" y="0" width="${w}" height="${h}" fill="${background}"/>${layers.join('')}</svg>\n`;
}

export function traceVtracer({ img }) {
  const svg = vtracer.convertPixels(img.data, img.width, img.height, TRACERS.vtracer.options);
  return normaliseRoot(svg, img.width, img.height);
}

export function traceImagetracer({ img, palette }) {
  const pal = palette.map((c) => { const [r, g, b] = parseHex(c); return { r, g, b, a: 255 }; });
  const imgd = { width: img.width, height: img.height, data: Uint8ClampedArray.from(img.data) };
  const svg = ImageTracer.imagedataToSVG(imgd, { pal });
  return normaliseRoot(svg, img.width, img.height);
}

export const TRACE_METHODS = {
  potrace: tracePotrace,
  vtracer: traceVtracer,
  imagetracer: traceImagetracer,
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const timings = {};
  for (const input of INPUTS) {
    const q = loadQuantized(input.id);
    for (const [method, fn] of Object.entries(TRACE_METHODS)) {
      const t0 = performance.now();
      const svg = fn(q);
      const ms = Math.round(performance.now() - t0);
      (timings[method] ??= {})[input.id] = ms;
      fs.mkdirSync(p('results', method), { recursive: true });
      fs.writeFileSync(p('results', method, `${input.id}.svg`), svg);
      if (method === 'vtracer') {
        fs.mkdirSync(p('fixtures/vtracer'), { recursive: true });
        fs.writeFileSync(p('fixtures/vtracer', `${input.id}.svg`), svg);
      }
      console.log(method.padEnd(12), input.id.padEnd(18), `${ms} ms`, `${(svg.length / 1024).toFixed(0)} KB`);
    }
  }
  fs.writeFileSync(p('results', 'trace-timings.json'), JSON.stringify(timings, null, 2) + '\n');
}

export { hex };
