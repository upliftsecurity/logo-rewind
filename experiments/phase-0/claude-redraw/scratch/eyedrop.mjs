// Eyedropper: average colour of a 5x5 box at each point, original vs my render.
//   node scratch/eyedrop.mjs <id> <render.png|-> x,y x,y ...
import fs from 'node:fs';
import { PNG } from 'pngjs';
const [id, rpng, ...pts] = process.argv.slice(2);
const o = PNG.sync.read(fs.readFileSync(`originals/${id}.png`));
const r = rpng !== '-' ? PNG.sync.read(fs.readFileSync(rpng)) : null;
const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
function avg(img, x, y, overBlack) {
  const s = [0, 0, 0]; let n = 0;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const i = ((y + dy) * img.width + (x + dx)) * 4;
    const a = overBlack ? img.data[i + 3] / 255 : 1;
    for (let c = 0; c < 3; c++) s[c] += img.data[i + c] * a;
    n++;
  }
  return s.map((v) => v / n);
}
for (const p of pts) {
  const [x, y] = p.split(',').map(Number);
  const line = [`${x},${y}`.padEnd(10), 'orig', hex(avg(o, x, y))];
  if (r) line.push('mine', hex(avg(r, x, y, true)));
  console.log(line.join(' '));
}
