// Render an SVG at the size of its original and write a side-by-side check:
//   node render.mjs <id> <svg file>
// Writes renders/<svg name>.png (the render) and renders/<svg name>.compare.png
// (original | your render | difference, brightened x3).
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { PNG } from 'pngjs';

const [id, svgFile] = process.argv.slice(2);
if (!id || !svgFile) { console.error('usage: node render.mjs <id> <svg file>'); process.exit(2); }
const orig = PNG.sync.read(fs.readFileSync(path.join('originals', `${id}.png`)));
const svg = fs.readFileSync(svgFile, 'utf8');
const rendered = new Resvg(svg, { fitTo: { mode: 'width', value: orig.width } }).render();
if (rendered.width !== orig.width || rendered.height !== orig.height) {
  console.error(`render is ${rendered.width}x${rendered.height}, original is ${orig.width}x${orig.height}: check width, height and viewBox`);
  process.exit(1);
}
const r = PNG.sync.read(rendered.asPng());
fs.mkdirSync('renders', { recursive: true });
const base = path.join('renders', path.basename(svgFile, '.svg'));
fs.writeFileSync(`${base}.png`, PNG.sync.write(r));
const W = orig.width, H = orig.height;
const out = new PNG({ width: W * 3, height: H });
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 4;
  for (let c = 0; c < 3; c++) {
    // composite the render over black where it is transparent
    const rv = r.data[i + c] * r.data[i + 3] / 255;
    out.data[(y * W * 3 + x) * 4 + c] = orig.data[i + c];
    out.data[(y * W * 3 + W + x) * 4 + c] = rv;
    out.data[(y * W * 3 + 2 * W + x) * 4 + c] = Math.min(255, Math.abs(orig.data[i + c] - rv) * 3);
  }
  for (let k = 0; k < 3; k++) out.data[(y * W * 3 + k * W + x) * 4 + 3] = 255;
}
fs.writeFileSync(`${base}.compare.png`, PNG.sync.write(out));
console.log(`wrote ${base}.png and ${base}.compare.png`);
