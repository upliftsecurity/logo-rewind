// Measure every method on every input and render the small sizes.
//
// Writes results/metrics.json and, for the comparison page, report/assets/<id>/:
//   <method>.deviation.png        edge-distance picture (see lib/metrics.mjs)
//   <method>.s16.png .s32 .s64    the logo without its background, square, transparent
//   <method>.s512.png             the same at 512 px
// Every row's small sizes are made the same way as the original's: the logo
// without its background at full size (vector rows at four times full size),
// then scaled down.
import fs from 'node:fs';
import { INPUTS, RENDER, p } from '../config.mjs';
import { readPng, writePng, flatten, parseHex, createImage } from '../lib/image.mjs';
import { renderSvg, matteFromBackground, rasterSquare } from '../lib/render.mjs';
import { svgPointStats, cutoutTraced, cutoutById, idRenderSvg, isBackgroundColour, parsePaint } from '../lib/svg.mjs';
import { components } from '../lib/raster.mjs';
import { referenceFor, measure, TARGETS } from '../lib/metrics.mjs';

export const METHODS = [
  { id: 'original', label: 'Original (cropped)', kind: 'raster', file: (id) => `fixtures/prepared/${id}.png` },
  { id: 'quantized', label: 'Quantized (tracer input)', kind: 'raster', file: (id) => `fixtures/quantized/${id}.png` },
  { id: 'potrace', label: 'Potrace, per colour layer', kind: 'traced', file: (id) => `results/potrace/${id}.svg` },
  { id: 'vtracer', label: 'VTracer', kind: 'traced', file: (id) => `results/vtracer/${id}.svg` },
  { id: 'imagetracer', label: 'ImageTracerJS', kind: 'traced', file: (id) => `results/imagetracer/${id}.svg` },
  { id: 'sketch', label: 'Separated shapes, VTracer, fitted gradients', kind: 'traced', file: (id) => `results/sketch/${id}.svg` },
  { id: 'sketch-simplified', label: 'Same, VTracer cutout + simplify 1.5', kind: 'traced', file: (id) => `results/sketch-simplified/${id}.svg` },
  { id: 'claude-draft', label: 'Claude redraw, first draft', kind: 'drawn', file: (id) => `claude-redraw/${id}.draft.svg` },
  { id: 'claude', label: 'Claude redraw, final', kind: 'drawn', file: (id) => `claude-redraw/${id}.svg` },
];

function loadSep(id) {
  const meta = JSON.parse(fs.readFileSync(p('fixtures/separation', `${id}.json`), 'utf8'));
  const img = readPng(p('fixtures/separation', `${id}.labels.png`));
  // Recover shape numbers from the label colours.
  const byColour = new Map(meta.shapes.map((s) => [s.labelColour, s.id]));
  const labels = new Int32Array(img.width * img.height);
  for (let i = 0; i < labels.length; i++) {
    const key = '#' + [0, 1, 2].map((c) => img.data[i * 4 + c].toString(16).padStart(2, '0')).join('');
    labels[i] = byColour.get(key) || 0;
  }
  return { meta, labels };
}

function writeSmall(dir, method, cutRgba) {
  for (const size of RENDER.SIZES) writePng(`${dir}/${method}.s${size}.png`, cutRgba(size));
}

/** Vector rows are drawn at this multiple of full size before scaling down, so the 512 px version keeps smooth edges. */
const SUPERSAMPLE = 4;

/**
 * The logo without its background at SUPERSAMPLE times full size, for
 * scaling down. A traced SVG is drawn through a mask that hides its
 * background-coloured shapes; it is drawn without anti-aliasing so that
 * those shapes add no colour to the logo's edges (scaling down smooths the
 * edges). A drawing that marks its background drops it and is drawn as is.
 */
export function vectorCutout(svg, kind, w, h, bgHex) {
  const cut = kind === 'drawn' ? cutoutById(svg) : cutoutTraced(svg, w, h, bgHex);
  return renderSvg(cut, w * SUPERSAMPLE, { crisp: kind !== 'drawn' });
}

const scaledBox = (b, k) => ({ x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k });

export function measureInput(input, { only } = {}) {
  const id = input.id;
  const prep = JSON.parse(fs.readFileSync(p('fixtures/prepared', `${id}.json`), 'utf8'));
  const orig = readPng(p('fixtures/prepared', `${id}.png`));
  const sep = loadSep(id);
  const ref = referenceFor(orig, sep);
  const bg = parseHex(prep.background);
  const { width: w, height: h } = orig;
  const dir = p('report/assets', id);
  fs.mkdirSync(dir, { recursive: true });
  const rows = {};
  for (const m of METHODS) {
    if (only && !only.includes(m.id)) continue;
    const file = p(m.file(id));
    if (!fs.existsSync(file)) continue;
    const row = { label: m.label, kind: m.kind, file: m.file(id) };
    let render, elementMap;
    if (m.kind === 'raster') {
      const img = readPng(file);
      render = img;
      if (m.id !== 'original') elementMap = colourAreas(img);
      const qBg = parseHex(JSON.parse(fs.readFileSync(p('fixtures/quantized', `${id}.json`), 'utf8')).palette[0].hex);
      const cut = m.id === 'original' ? matteFromBackground(img, bg) : hardCutout(img, qBg);
      writeSmall(dir, m.id, (size) => rasterSquare(cut, prep.logoBox, size));
    } else {
      const svg = fs.readFileSync(file, 'utf8');
      row.bytes = Buffer.byteLength(svg);
      Object.assign(row, svgPointStats(svg, prep.background));
      render = flatten(renderSvg(svg, w), bg);
      const ids = idRenderSvg(svg);
      const idImg = renderSvg(ids.svg, w, { crisp: true });
      elementMap = new Int32Array(w * h);
      for (let i = 0; i < w * h; i++) {
        if (idImg.data[i * 4 + 3] < 128) continue;
        const k = (idImg.data[i * 4] << 16) | (idImg.data[i * 4 + 1] << 8) | idImg.data[i * 4 + 2];
        const el = ids.elements[k - 1];
        // Background shapes don't count as elements of the logo.
        if (el && !(el.id === 'background' || isBackgroundColour(parsePaint(el.paint), prep.background))) elementMap[i] = k;
      }
      row.opaqueElements = ids.elements.length;
      const cut = vectorCutout(svg, m.kind, w, h, prep.background);
      writeSmall(dir, m.id, (size) => rasterSquare(cut, scaledBox(prep.logoBox, SUPERSAMPLE), size));
    }
    if (m.id !== 'original') {
      const res = measure(ref, render, elementMap);
      row.summary = res.summary;
      row.shapes = res.shapes;
      writePng(`${dir}/${m.id}.deviation.png`, res.map, { opaque: true });
    }
    rows[m.id] = row;
    console.log(id.padEnd(18), m.id.padEnd(13), row.points ?? '-', row.summary ? JSON.stringify(row.summary) : '');
  }
  const baseline = svgPointStats(fs.readFileSync(p('fixtures/vtracer', `${id}.labels.svg`), 'utf8'), prep.background);
  return {
    frame: prep.frame,
    logoBox: prep.logoBox,
    background: prep.background,
    baselinePoints: baseline.logoPoints,
    shapes: sep.meta.shapes.map((s) => ({ id: s.id, areaShare: s.areaShare, hardBoundaryShare: s.hardBoundaryShare, paint: s.paint.type, paintMeanDeltaE: s.paint.meanDeltaE, paintP95DeltaE: s.paint.p95DeltaE })),
    methods: rows,
  };
}

/** Connected areas of one flat colour in a quantized raster (its "elements"); the background colour is 0. */
function colourAreas(img) {
  const n = img.width * img.height;
  const key = new Int32Array(n);
  const bgKey = (img.data[0] << 16) | (img.data[1] << 8) | img.data[2];
  for (let i = 0; i < n; i++) {
    const k = (img.data[i * 4] << 16) | (img.data[i * 4 + 1] << 8) | img.data[i * 4 + 2];
    key[i] = k === bgKey ? 0 : k + 1;
  }
  return components(key, img.width, img.height, { conn8: true, sameValue: true }).labels;
}

/** Quantized raster without its background colour (hard alpha). */
function hardCutout(img, bg) {
  const out = createImage(img.width, img.height);
  for (let i = 0; i < img.data.length; i += 4) {
    const isBg = img.data[i] === bg[0] && img.data[i + 1] === bg[1] && img.data[i + 2] === bg[2];
    out.data.set([img.data[i], img.data[i + 1], img.data[i + 2], isBg ? 0 : 255], i);
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const only = process.argv[2] ? process.argv[2].split(',') : undefined;
  const file = p('results/metrics.json');
  const previous = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { inputs: {} };
  const out = { targets: TARGETS, inputs: previous.inputs || {} };
  for (const input of INPUTS) {
    const res = measureInput(input, { only });
    if (only && out.inputs[input.id]) Object.assign(out.inputs[input.id].methods, res.methods);
    else out.inputs[input.id] = res;
  }
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
}
