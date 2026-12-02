// Step 1 of the shared starting point: crop each input to its logo and scale
// it so the logo's longer side is PREP.LOGO_SIZE px, with PREP.MARGIN px of
// background around it. Writes fixtures/prepared/<id>.png and <id>.json.
import fs from 'node:fs';
import { INPUTS, PREP, p } from '../config.mjs';
import { readPng, writePng, hex } from '../lib/image.mjs';
import { rgbToLab, deltaE76 } from '../lib/color.mjs';
import { components } from '../lib/raster.mjs';
import { resampleRect } from '../lib/resample.mjs';

function median(values) {
  const s = Float64Array.from(values).sort();
  return s[s.length >> 1];
}

export function estimateBackground(img, border = PREP.BORDER) {
  const { width: w, height: h, data } = img;
  const r = [], g = [], b = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x >= border && x < w - border && y >= border && y < h - border) continue;
    const i = (y * w + x) * 4;
    r.push(data[i]); g.push(data[i + 1]); b.push(data[i + 2]);
  }
  return [median(r), median(g), median(b)];
}

export function findLogoBox(img, bg) {
  const { width: w, height: h, data } = img;
  const bgLab = rgbToLab(...bg);
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const lab = rgbToLab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    mask[i] = deltaE76(...lab, ...bgLab) > PREP.FG_DELTA_E ? 1 : 0;
  }
  const { sizes, boxes } = components(mask, w, h);
  const minSize = PREP.MIN_SPECK * w * h;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let l = 1; l < sizes.length; l++) {
    if (sizes[l] < minSize) continue;
    const [a, b, c, d] = boxes[l];
    x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d);
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export function prepare(input) {
  const src = readPng(p(input.file));
  const bg = estimateBackground(src);
  const box = findLogoBox(src, bg);
  const scale = PREP.LOGO_SIZE / Math.max(box.w, box.h);
  const logoW = Math.round(box.w * scale), logoH = Math.round(box.h * scale);
  const outW = logoW + 2 * PREP.MARGIN, outH = logoH + 2 * PREP.MARGIN;
  const sx = box.x - PREP.MARGIN / scale, sy = box.y - PREP.MARGIN / scale;
  const img = resampleRect(src, sx, sy, outW / scale, outH / scale, outW, outH);
  const meta = {
    id: input.id,
    source: { file: input.file, width: src.width, height: src.height },
    background: hex(bg),
    sourceLogoBox: box,
    scale: Number(scale.toFixed(6)),
    frame: { width: outW, height: outH },
    logoBox: { x: PREP.MARGIN, y: PREP.MARGIN, w: logoW, h: logoH },
    resampler: 'Mitchell-Netravali (B=C=1/3), sRGB, clamp-to-edge',
  };
  return { img, meta };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const input of INPUTS) {
    const { img, meta } = prepare(input);
    writePng(p('fixtures/prepared', `${input.id}.png`), img, { opaque: true });
    fs.writeFileSync(p('fixtures/prepared', `${input.id}.json`), JSON.stringify(meta, null, 2) + '\n');
    console.log(input.id, meta.background, JSON.stringify(meta.sourceLogoBox), meta.scale, `${meta.frame.width}x${meta.frame.height}`);
  }
}
