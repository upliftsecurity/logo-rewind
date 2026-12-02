// Separate each prepared image into shapes (split at hard edges and from the
// background) and their paint (flat, or a 2-3 stop linear or radial fade).
//
// Writes, per input:
//   fixtures/separation/<id>.labels.png   shape-label image: one flat colour per shape
//   fixtures/separation/<id>.json         shapes, their paint, and how well it fits
//   fixtures/separation/<id>.repaint.png  every shape filled with its fitted paint
//   fixtures/vtracer/<id>.labels.svg      VTracer (defaults) on the shape-label image
//   fixtures/vtracer/<id>.labels-cutout-simplify.svg   VTracer cutout + simplify on it
//   results/sketch/<id>.svg               the default trace, repainted with the fitted paint
//   results/sketch-simplified/<id>.svg    the cutout + simplify trace, repainted
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { INPUTS, TRACERS, p } from '../config.mjs';
import { readPng, writePng, createImage, parseHex, hex } from '../lib/image.mjs';
import { segment, SEGMENT } from '../lib/segment.mjs';
import { EDGE } from '../lib/edges.mjs';
import { fitPaint, paintAt, gradientDef, paintFill, PAINT } from '../lib/paint.mjs';
import { dilate, boundary } from '../lib/raster.mjs';
import { normaliseRoot } from '../lib/svg.mjs';

const require = createRequire(import.meta.url);
const vtracer = require('@visioncortex/vtracer');

/** Distinct, saturated label colours (golden-angle hues), far from any dark or light background. */
export function labelColour(k) {
  const hue = (k * 137.508) % 360, s = 0.75, l = 0.55;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((hue / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((v) => Math.round((v + m) * 255));
}

/** Share of a shape's outline that lies on a hard edge (the rest fades into the background). */
function hardBoundaryShare(labels, w, h, l, nearEdge) {
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = labels[i] === l ? 1 : 0;
  const b = boundary(mask, w, h);
  let n = 0, hard = 0;
  for (let i = 0; i < w * h; i++) if (b[i]) { n++; if (nearEdge[i]) hard++; }
  return n ? hard / n : 0;
}

/** Replace each traced label colour with its shape's fitted paint. */
export function repaintTrace(traced, shapes, bgHex) {
  const bg = parseHex(bgHex);
  const defs = [];
  const painted = traced.replace(/fill="(#[0-9A-Fa-f]{6})"/g, (all, colour) => {
    const rgb = parseHex(colour);
    // Nearest label colour (VTracer may shift colours slightly).
    let best = 0, bestD = (rgb[0] - bg[0]) ** 2 + (rgb[1] - bg[1]) ** 2 + (rgb[2] - bg[2]) ** 2;
    for (const s of shapes) {
      const lc = labelColour(s.id);
      const d = (rgb[0] - lc[0]) ** 2 + (rgb[1] - lc[1]) ** 2 + (rgb[2] - lc[2]) ** 2;
      if (d < bestD) { bestD = d; best = s.id; }
    }
    if (!best) return `fill="${bgHex}"`;
    const s = shapes[best - 1];
    const gid = `paint-${s.id}`;
    const def = gradientDef(s.paint, gid);
    if (def && !defs.some((d) => d.includes(`id="${gid}"`))) defs.push(def);
    return `fill="${paintFill(s.paint, gid)}"`;
  });
  return painted.replace(/(<svg\b[^>]*>)/, `$1<defs>${defs.join('')}</defs>`);
}

export function separate(input) {
  const img = readPng(p('fixtures/prepared', `${input.id}.png`));
  const prep = JSON.parse(fs.readFileSync(p('fixtures/prepared', `${input.id}.json`), 'utf8'));
  const { width: w, height: h } = img;
  const { labels, regions, edges } = segment(img, prep.background);
  const nearEdge = dilate(edges.band, w, h, 2);
  let logoArea = 0;
  for (let i = 0; i < w * h; i++) if (labels[i]) logoArea++;
  const bg = parseHex(prep.background);
  const shapes = regions.map((r) => {
    const fit = fitPaint(img, labels, r.id, r.bbox);
    return {
      id: r.id,
      labelColour: hex(labelColour(r.id)),
      area: r.area,
      areaShare: +(r.area / logoArea).toFixed(4),
      bbox: r.bbox,
      centroid: r.centroid.map((v) => +v.toFixed(1)),
      hardBoundaryShare: +hardBoundaryShare(labels, w, h, r.id, nearEdge).toFixed(3),
      paint: fit.chosen,
      paintCandidates: fit.candidates,
    };
  });
  // Shape-label image and repaint.
  const labelImg = createImage(w, h, [...bg, 255]);
  const repaint = createImage(w, h, [...bg, 255]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, l = labels[i];
    if (!l) continue;
    const lc = labelColour(l), pc = paintAt(shapes[l - 1].paint, x, y);
    for (let c = 0; c < 3; c++) { labelImg.data[i * 4 + c] = lc[c]; repaint.data[i * 4 + c] = Math.round(pc[c]); }
  }
  // VTracer on the shape-label image (defaults: the umbrella's baseline; and
  // VTracer 1.0's cutout, with shared boundaries, and curve simplification),
  // then repainted.
  const traced = normaliseRoot(vtracer.convertPixels(labelImg.data, w, h, TRACERS.vtracer.options), w, h);
  const tracedSimplified = normaliseRoot(vtracer.convertPixels(labelImg.data, w, h, TRACERS.vtracerShapes.options), w, h);
  const sketchSvg = repaintTrace(traced, shapes, prep.background);
  const sketchSimplifiedSvg = repaintTrace(tracedSimplified, shapes, prep.background);
  const meta = {
    id: input.id,
    background: prep.background,
    logoArea,
    shapes,
    settings: { edges: EDGE, segment: SEGMENT, paint: PAINT },
  };
  return { labels, labelImg, repaint, traced, tracedSimplified, sketchSvg, sketchSimplifiedSvg, meta };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const input of INPUTS) {
    const t0 = performance.now();
    const { labelImg, repaint, traced, tracedSimplified, sketchSvg, sketchSimplifiedSvg, meta } = separate(input);
    writePng(p('fixtures/separation', `${input.id}.labels.png`), labelImg, { opaque: true });
    writePng(p('fixtures/separation', `${input.id}.repaint.png`), repaint, { opaque: true });
    fs.writeFileSync(p('fixtures/separation', `${input.id}.json`), JSON.stringify(meta, null, 2) + '\n');
    fs.mkdirSync(p('fixtures/vtracer'), { recursive: true });
    fs.writeFileSync(p('fixtures/vtracer', `${input.id}.labels.svg`), traced);
    fs.writeFileSync(p('fixtures/vtracer', `${input.id}.labels-cutout-simplify.svg`), tracedSimplified);
    for (const [dir, svg] of [['sketch', sketchSvg], ['sketch-simplified', sketchSimplifiedSvg]]) {
      fs.mkdirSync(p('results', dir), { recursive: true });
      fs.writeFileSync(p('results', dir, `${input.id}.svg`), svg);
    }
    console.log(input.id, `${Math.round(performance.now() - t0)} ms`, meta.shapes.length, 'shapes');
    for (const s of meta.shapes) console.log(`  #${s.id} ${(s.areaShare * 100).toFixed(1)}% hard ${s.hardBoundaryShare} ${s.paint.type} mean ${s.paint.meanDeltaE} p95 ${s.paint.p95DeltaE}  [${s.paintCandidates.map((c) => c.type + ':' + c.meanDeltaE).join(' ')}]`);
  }
}
