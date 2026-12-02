// Viewing aid: crop of an image with a labelled coordinate grid laid over it.
//   node scratch/grid.mjs <png> <out.png> <x0> <y0> <w> <h> <step> [outWidth]
import fs from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import { PNG } from 'pngjs';

const [png, out, x0s, y0s, ws, hs, steps, ows] = process.argv.slice(2);
const [x0, y0, w, h, step] = [x0s, y0s, ws, hs, steps].map(Number);
const outW = Number(ows || 1000);
const img = PNG.sync.read(fs.readFileSync(png));
const b64 = fs.readFileSync(png).toString('base64');
const k = w / outW; // svg units per output px
let g = '';
for (let x = Math.ceil(x0 / step) * step; x <= x0 + w; x += step) {
  const major = x % (step * 2) === 0;
  g += `<line x1="${x}" y1="${y0}" x2="${x}" y2="${y0 + h}" stroke="${major ? '#ff2020' : '#20d020'}" stroke-width="${k}" opacity="0.8"/>`;
  g += `<text x="${x + 2 * k}" y="${y0 + 12 * k}" font-size="${11 * k}" fill="#ff0" stroke="#000" stroke-width="${0.3 * k}" font-family="sans-serif">${x}</text>`;
}
for (let y = Math.ceil(y0 / step) * step; y <= y0 + h; y += step) {
  const major = y % (step * 2) === 0;
  g += `<line x1="${x0}" y1="${y}" x2="${x0 + w}" y2="${y}" stroke="${major ? '#ff2020' : '#20d020'}" stroke-width="${k}" opacity="0.8"/>`;
  g += `<text x="${x0 + 2 * k}" y="${y - 2 * k}" font-size="${11 * k}" fill="#0ff" stroke="#000" stroke-width="${0.3 * k}" font-family="sans-serif">${y}</text>`;
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${outW}" height="${Math.round(outW * h / w)}" viewBox="${x0} ${y0} ${w} ${h}">
<image x="0" y="0" width="${img.width}" height="${img.height}" xlink:href="data:image/png;base64,${b64}" image-rendering="optimizeSpeed"/>
${g}</svg>`;
const r = new Resvg(svg, { fitTo: { mode: 'width', value: outW }, font: { loadSystemFonts: true } }).render();
fs.writeFileSync(out, r.asPng());
console.log('wrote', out, r.width, r.height);
