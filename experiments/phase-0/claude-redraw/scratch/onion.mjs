// Viewing aid: the original with the outlines of my SVG drawn on top, plus a grid.
//   node scratch/onion.mjs <id> <svg> <out.png> <x0> <y0> <w> <h> <step> [outWidth] [color]
import fs from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import { PNG } from 'pngjs';

const [id, svgFile, out, x0s, y0s, ws, hs, steps, ows, color] = process.argv.slice(2);
const [x0, y0, w, h, step] = [x0s, y0s, ws, hs, steps].map(Number);
const outW = Number(ows || 1000);
const png = `originals/${id}.png`;
const img = PNG.sync.read(fs.readFileSync(png));
const b64 = fs.readFileSync(png).toString('base64');
const k = w / outW;
let body = fs.readFileSync(svgFile, 'utf8');
body = body.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
body = body.replace(/<rect id="background"[^>]*\/>/, '');
// outlines only
body = body.replace(/(<(path|circle|ellipse|rect|polygon)\b[^>]*?)\sfill="[^"]*"/g, '$1');
body = body.replace(/<(path|circle|ellipse|rect|polygon)\b/g, `<$1 fill="none" stroke="${color || '#ffff00'}" stroke-width="${k * 1.2}"`);
body = body.replace(/ opacity="[^"]*"/g, '').replace(/ clip-path="[^"]*"/g, '').replace(/<path id="(shade|light)-[^>]*>/g, '');
let g = '';
for (let x = Math.ceil(x0 / step) * step; x <= x0 + w; x += step) {
  g += `<line x1="${x}" y1="${y0}" x2="${x}" y2="${y0 + h}" stroke="#ff2020" stroke-width="${k * 0.6}" opacity="0.5"/>`;
  g += `<text x="${x + 2 * k}" y="${y0 + 12 * k}" font-size="${11 * k}" fill="#ff0" font-family="sans-serif">${x}</text>`;
}
for (let y = Math.ceil(y0 / step) * step; y <= y0 + h; y += step) {
  g += `<line x1="${x0}" y1="${y}" x2="${x0 + w}" y2="${y}" stroke="#ff2020" stroke-width="${k * 0.6}" opacity="0.5"/>`;
  g += `<text x="${x0 + 2 * k}" y="${y - 2 * k}" font-size="${11 * k}" fill="#0ff" font-family="sans-serif">${y}</text>`;
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${outW}" height="${Math.round(outW * h / w)}" viewBox="${x0} ${y0} ${w} ${h}">
<image x="0" y="0" width="${img.width}" height="${img.height}" xlink:href="data:image/png;base64,${b64}" image-rendering="optimizeSpeed"/>
${g}${body}</svg>`;
const r = new Resvg(svg, { fitTo: { mode: 'width', value: outW }, font: { loadSystemFonts: true } }).render();
fs.writeFileSync(out, r.asPng());
console.log('wrote', out, r.width, r.height);
