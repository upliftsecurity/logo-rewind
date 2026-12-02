// The defect analysis behind FINDINGS.md: what is wrong in the AI drawing
// itself (wobble, near-circles, uneven widths, broken symmetry, noise), what
// each method adds (points on straight edges, wobble, seams, specks), and
// what breaks at small sizes. Writes results/defects.json.
import fs from 'node:fs';
import { INPUTS, p } from '../config.mjs';
import { readPng, parseHex, createImage } from '../lib/image.mjs';
import { imageToLab, rgbToLab, deltaE2000, deltaE76 } from '../lib/color.mjs';
import { components, distanceTransform, erode, dilate } from '../lib/raster.mjs';
import { traceOutline, firstPixel, fitLine, lineResiduals, bowAndWobble, straightRuns, arcRuns, fitCircle, axisRatio, rms } from '../lib/geometry.mjs';
import { anchorPoints, idRenderSvg, cutoutTraced, cutoutById } from '../lib/svg.mjs';
import { renderSvg } from '../lib/render.mjs';
import { METHODS } from './measure.mjs';

const r2 = (v) => Math.round(v * 100) / 100;

function loadShapes(id) {
  const meta = JSON.parse(fs.readFileSync(p('fixtures/separation', `${id}.json`), 'utf8'));
  const img = readPng(p('fixtures/separation', `${id}.labels.png`));
  const byColour = new Map(meta.shapes.map((s) => [s.labelColour, s.id]));
  const labels = new Int32Array(img.width * img.height);
  for (let i = 0; i < labels.length; i++) {
    const key = '#' + [0, 1, 2].map((c) => img.data[i * 4 + c].toString(16).padStart(2, '0')).join('');
    labels[i] = byColour.get(key) || 0;
  }
  return { meta, labels, w: img.width, h: img.height };
}

const maskOf = (labels, l) => { const m = new Uint8Array(labels.length); for (let i = 0; i < labels.length; i++) m[i] = labels[i] === l ? 1 : 0; return m; };

/** The vector methods available for an input, with their SVG text. */
function vectorMethods(id) {
  return METHODS.filter((m) => m.kind !== 'raster' && fs.existsSync(p(m.file(id)))).map((m) => ({ ...m, svg: fs.readFileSync(p(m.file(id)), 'utf8') }));
}

/** Pixels where the topmost element changes: a method's own outlines. */
function idBoundaries(svg, w, h) {
  const ids = idRenderSvg(svg);
  const img = renderSvg(ids.svg, w, { crisp: true });
  const id = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) id[i] = img.data[i * 4 + 3] < 128 ? 0 : (img.data[i * 4] << 16) | (img.data[i * 4 + 1] << 8) | img.data[i * 4 + 2];
  const b = new Uint8Array(w * h);
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const i = y * w + x;
    if (id[i] !== id[i + 1] || id[i] !== id[i + w]) b[i] = 1;
  }
  return { boundary: b, id, elements: ids.elements };
}

function straightEdgeAnalysis(id, shapes, vectors) {
  const { labels, w, h, meta } = shapes;
  const runs = [];
  for (const s of meta.shapes) {
    if (s.areaShare < 0.005) continue;
    const mask = maskOf(labels, s.id);
    const outline = traceOutline(mask, w, h, firstPixel(mask));
    for (const r of straightRuns(outline, { tol: 2, minLen: 80 })) {
      const L = fitLine(r.pts);
      const bw = bowAndWobble(r.pts, L);
      runs.push({ shape: s.id, L, pts: r.pts, from: r.pts[0], to: r.pts[r.pts.length - 1], length: bw.length, bow: bw.bow, wobbleRms: bw.wobbleRms, wobbleMax: bw.wobbleMax, lineRms: rms(lineResiduals(r.pts, L)) });
    }
  }
  runs.sort((a, b) => b.length - a.length);
  const top = runs.slice(0, 10);
  const anchorsBy = Object.fromEntries(vectors.map((v) => [v.id, anchorPoints(v.svg, meta.background)]));
  const bounds = Object.fromEntries(vectors.map((v) => [v.id, idBoundaries(v.svg, w, h).boundary]));
  return top.map((run) => {
    const { L } = run;
    const t0 = Math.min(...run.pts.map(([x, y]) => (x - L.cx) * L.dx + (y - L.cy) * L.dy));
    const t1 = Math.max(...run.pts.map(([x, y]) => (x - L.cx) * L.dx + (y - L.cy) * L.dy));
    const inside = (x, y, band, margin) => {
      const t = (x - L.cx) * L.dx + (y - L.cy) * L.dy, n = (x - L.cx) * L.nx + (y - L.cy) * L.ny;
      return Math.abs(n) <= band && t > t0 + margin && t < t1 - margin;
    };
    const perMethod = {};
    for (const v of vectors) {
      // Anchor points sitting on the straight edge, away from its ends: a straight line needs none.
      const pts = anchorsBy[v.id].filter((a) => inside(a.x, a.y, 2, 6)).length;
      // The method's own outline along the edge: how far it strays from a straight line.
      const b = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (bounds[v.id][y * w + x] && inside(x, y, 4, 6)) b.push([x, y]);
      let wobble = null, offset = null;
      if (b.length > 20) {
        const Lm = fitLine(b);
        wobble = r2(bowAndWobble(b, Lm).wobbleRms);
        offset = r2(rms(lineResiduals(b, L)));
      }
      perMethod[v.id] = { pointsOnEdge: pts, wobbleRms: wobble, rmsFromOriginalLine: offset };
    }
    const deg = ((Math.atan2(L.dy, L.dx) * 180) / Math.PI + 180) % 180;
    return {
      shape: run.shape, from: run.from, to: run.to, length: r2(run.length), angle: r2(deg),
      original: { bow: r2(run.bow), wobbleRms: r2(run.wobbleRms), wobbleMax: r2(run.wobbleMax), lineRms: r2(run.lineRms) },
      methods: perMethod,
    };
  });
}

function roundShapes(id, shapes, vectors) {
  const { labels, w, h, meta } = shapes;
  const out = [];
  for (const s of meta.shapes) {
    const mask = maskOf(labels, s.id);
    const ar = axisRatio(mask, w, h);
    if (ar.ratio > 1.15) continue;
    const outline = traceOutline(mask, w, h, firstPixel(mask));
    const c = fitCircle(outline);
    if (c.rms > 3) continue; // round-ish in moments only (a square, a star)
    const ids = Object.fromEntries(vectors.map((v) => {
      const { id: idMap, elements } = idBoundaries(v.svg, w, h);
      // Elements mostly inside this shape, and their anchor counts.
      const counts = new Map();
      for (let i = 0; i < w * h; i++) if (mask[i] && idMap[i]) counts.set(idMap[i], (counts.get(idMap[i]) || 0) + 1);
      const els = [...counts.entries()].filter(([, n]) => n > 0.2 * s.area).map(([k]) => elements[k - 1]);
      const anchors = anchorPoints(v.svg, meta.background).filter((a) => Math.hypot(a.x - c.cx, a.y - c.cy) < c.r + 3).length;
      return [v.id, { elements: els.map((e) => e.name), anchorsOnShape: anchors }];
    }));
    out.push({ shape: s.id, areaShare: s.areaShare, centre: [r2(c.cx), r2(c.cy)], radius: r2(c.r), circleRms: r2(c.rms), circleMax: r2(c.max), axisRatio: r2(ar.ratio), methods: ids });
  }
  return out;
}

/** Stretches of the outlines that are close to circular arcs (radius under 1500 px). */
function arcs(shapes) {
  const { labels, w, h, meta } = shapes;
  const out = [];
  for (const s of meta.shapes) {
    if (s.areaShare < 0.02) continue;
    const mask = maskOf(labels, s.id);
    const outline = traceOutline(mask, w, h, firstPixel(mask));
    for (const r of arcRuns(outline)) {
      out.push({ shape: s.id, length: r.pts.length, sweep: r2(r.sweep), radius: r2(r.circle.r), centre: [r2(r.circle.cx), r2(r.circle.cy)], rms: r2(r.circle.rms), max: r2(r.circle.max) });
    }
  }
  return out.sort((a, b) => b.length - a.length).slice(0, 16);
}

/** Horizontal run widths of the lettering at mid x-height (stems should match). */
function stemWidths(shapes, input) {
  if (!input.thinStroke) return null;
  const { labels, w, h, meta } = shapes;
  // Lettering: the shapes in the lower part of the logo.
  const letters = meta.shapes.filter((s) => s.centroid[1] > h * 0.6);
  const top = Math.min(...letters.map((s) => s.bbox[1])), bottom = Math.max(...letters.map((s) => s.bbox[3]));
  // x-height band: the lowercase letters are those not reaching the top of the lettering.
  const lower = letters.filter((s) => s.bbox[1] > top + 0.25 * (bottom - top));
  const xTop = Math.min(...lower.map((s) => s.bbox[1]));
  const rows = [xTop + 0.5 * (bottom - xTop), xTop + 0.4 * (bottom - xTop)].map(Math.round);
  return rows.map((y) => {
    const runs = [];
    let x = 0;
    while (x < w) {
      if (labels[y * w + x] > 0 && letters.some((s) => s.id === labels[y * w + x])) {
        const x0 = x, l = labels[y * w + x];
        while (x < w && labels[y * w + x] > 0) x++;
        runs.push({ shape: l, x: x0, width: x - x0 });
      } else x++;
    }
    return { y, runs };
  });
}

/** Band widths of the knot: from each straight outline run, march inward to the far side. */
function bandWidths(input, orig, bgHex, shapes, runs) {
  if (input.id !== 'concept-b-knot') return null;
  const { w, h } = shapes;
  const lab = imageToLab(orig);
  const bg = rgbToLab(...parseHex(bgHex));
  const fg = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) fg[i] = deltaE76(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2], ...bg) > 6 ? 1 : 0;
  const out = [];
  for (const r of runs.slice(0, 10)) {
    const [x0, y0] = r.from, [x1, y1] = r.to;
    const len = Math.hypot(x1 - x0, y1 - y0);
    const dx = (x1 - x0) / len, dy = (y1 - y0) / len;
    const widths = [];
    for (let t = 0.1; t <= 0.9; t += 0.1) {
      const px = x0 + dx * len * t, py = y0 + dy * len * t;
      for (const sgn of [1, -1]) {
        const nx = -dy * sgn, ny = dx * sgn;
        if (!fg[Math.round(py + ny * 3) * w + Math.round(px + nx * 3)]) continue;
        let d = 3;
        while (d < 400) {
          const qx = Math.round(px + nx * d), qy = Math.round(py + ny * d);
          if (qx < 0 || qy < 0 || qx >= w || qy >= h || !fg[qy * w + qx]) break;
          d++;
        }
        widths.push(d);
      }
    }
    if (widths.length) {
      widths.sort((a, b) => a - b);
      out.push({ shape: r.shape, from: r.from, to: r.to, angle: r.angle, widthMin: widths[0], widthMedian: widths[widths.length >> 1], widthMax: widths[widths.length - 1] });
    }
  }
  return out;
}

function symmetry(id, shapes) {
  const { labels, w, h, meta } = shapes;
  const fg = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) fg[i] = labels[i] > 0 ? 1 : 0;
  const box = JSON.parse(fs.readFileSync(p('fixtures/prepared', `${id}.json`), 'utf8')).logoBox;
  const res = {};
  // Mirror about a vertical axis.
  let best = { iou: 0 };
  for (let a2 = Math.round(2 * (box.x + box.w / 2)) - 40; a2 <= Math.round(2 * (box.x + box.w / 2)) + 40; a2++) {
    let inter = 0, uni = 0;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      const mx = a2 - x;
      const b = mx >= 0 && mx < w ? fg[y * w + mx] : 0, a = fg[y * w + x];
      if (a && b) inter++; if (a || b) uni++;
    }
    if (inter / uni > best.iou) best = { iou: inter / uni, axis: a2 / 2 };
  }
  res.mirror = { axisX: best.axis, iou: r2(best.iou * 100) / 100 };
  // Each shape against its mirror partner.
  const pairs = [];
  const a2 = Math.round(best.axis * 2);
  for (const s of meta.shapes) {
    if (s.areaShare < 0.02) continue;
    const m = maskOf(labels, s.id);
    const mirrored = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const mx = a2 - x; if (mx >= 0 && mx < w && m[y * w + mx]) mirrored[y * w + x] = 1; }
    let bestP = null;
    for (const t of meta.shapes) {
      if (t.areaShare < 0.02) continue;
      let inter = 0, uni = 0;
      for (let i = 0; i < w * h; i++) { const a = labels[i] === t.id, b = mirrored[i]; if (a && b) inter++; if (a || b) uni++; }
      if (!bestP || inter / uni > bestP.iou) bestP = { partner: t.id, iou: inter / uni, mirrored };
    }
    if (bestP && bestP.iou > 0.8 && s.id <= bestP.partner) {
      // Largest outline distance between the shape's mirror image and its partner.
      const pm = maskOf(labels, bestP.partner);
      const dA = distanceTransform(pm, w, h), dB = distanceTransform(bestP.mirrored, w, h);
      let maxD = 0;
      for (let i = 0; i < w * h; i++) { if (bestP.mirrored[i]) maxD = Math.max(maxD, dA[i]); if (pm[i]) maxD = Math.max(maxD, dB[i]); }
      pairs.push({ shape: s.id, partner: bestP.partner, iou: r2(bestP.iou * 100) / 100, maxDistance: r2(maxD), areas: [s.area, meta.shapes.find((x) => x.id === bestP.partner).area] });
    }
  }
  res.mirrorPairs = pairs;
  // Quarter-turn symmetry (for the knot).
  let bestR = { iou: 0 };
  const cx0 = box.x + box.w / 2, cy0 = box.y + box.h / 2;
  for (let dx = -12; dx <= 12; dx += 1) for (let dy = -12; dy <= 12; dy += 1) {
    const cx = cx0 + dx, cy = cy0 + dy;
    let inter = 0, uni = 0;
    for (let y = 0; y < h; y += 3) for (let x = 0; x < w; x += 3) {
      const rx = Math.round(cx - (y - cy)), ry = Math.round(cy + (x - cx));
      const b = rx >= 0 && ry >= 0 && rx < w && ry < h ? fg[ry * w + rx] : 0, a = fg[y * w + x];
      if (a && b) inter++; if (a || b) uni++;
    }
    if (inter / uni > bestR.iou) bestR = { iou: inter / uni, centre: [cx, cy] };
  }
  res.quarterTurn = { centre: bestR.centre, iou: r2(bestR.iou * 100) / 100 };
  return res;
}

function noise(id, orig, shapes) {
  const { labels, w, h, meta } = shapes;
  const lab = imageToLab(orig);
  const bg = rgbToLab(...parseHex(meta.background));
  const fg = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) fg[i] = labels[i] > 0 ? 1 : 0;
  const d = distanceTransform(fg, w, h);
  const vals = [];
  for (let i = 0; i < w * h; i++) if (d[i] > 20) vals.push(deltaE2000(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2], ...bg));
  vals.sort((a, b) => a - b);
  const flat = meta.shapes.filter((s) => s.paint.type === 'flat').map((s) => ({ shape: s.id, meanDeltaE: s.paint.meanDeltaE, p95DeltaE: s.paint.p95DeltaE }));
  return { background: { meanDeltaE: r2(vals.reduce((a, b) => a + b, 0) / vals.length), p95DeltaE: r2(vals[Math.floor(vals.length * 0.95)]), maxDeltaE: r2(vals[vals.length - 1]) }, flatShapes: flat };
}

/** Per vector method: tiny specks, and seams (background showing through between touching shapes). */
function specksAndSeams(id, shapes, vectors) {
  const { labels, w, h, meta } = shapes;
  const fg = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) fg[i] = labels[i] > 0 ? 1 : 0;
  const inner = erode(fg, w, h, 2);
  const out = {};
  for (const v of vectors) {
    const { id: idMap, elements } = idBoundaries(v.svg, w, h);
    const area = new Map();
    for (let i = 0; i < w * h; i++) if (idMap[i]) area.set(idMap[i], (area.get(idMap[i]) || 0) + 1);
    const specks = [...area.values()].filter((n) => n < 30).length;
    const cut = v.kind === 'drawn' ? cutoutById(v.svg) : cutoutTraced(v.svg, w, h, meta.background);
    const img = renderSvg(cut, w);
    // Seams: hairlines (under about 3 px wide) where the background shows
    // through inside the logo, such as between two touching colour layers.
    const clear = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) clear[i] = inner[i] && img.data[i * 4 + 3] < 230 ? 1 : 0;
    const opened = dilate(erode(clear, w, h, 1.5), w, h, 1.5);
    let seam = 0;
    for (let i = 0; i < w * h; i++) if (clear[i] && !opened[i]) seam++;
    out[v.id] = { elements: elements.length, specksUnder30px: specks, seamPixels: seam };
  }
  return out;
}

/** What survives at small sizes: separate blobs, gaps and thin parts. */
function smallSizes(id, shapes) {
  const { labels, w, h, meta } = shapes;
  const prep = JSON.parse(fs.readFileSync(p('fixtures/prepared', `${id}.json`), 'utf8'));
  const side = Math.max(prep.logoBox.w, prep.logoBox.h);
  // Gaps between shapes that don't touch.
  const gaps = [];
  const big = meta.shapes.filter((s) => s.areaShare >= 0.005);
  const dts = new Map(big.map((s) => [s.id, distanceTransform(maskOf(labels, s.id), w, h)]));
  for (let a = 0; a < big.length; a++) for (let b = a + 1; b < big.length; b++) {
    const dA = dts.get(big[a].id);
    let min = Infinity;
    for (let i = 0; i < w * h; i++) if (labels[i] === big[b].id && dA[i] < min) min = dA[i];
    const gap = min - 1;
    if (gap >= 1 && gap < 60) gaps.push({ shapes: [big[a].id, big[b].id], gapPx: r2(gap), at16: r2((gap * 16) / side), at32: r2((gap * 32) / side), at64: r2((gap * 64) / side) });
  }
  gaps.sort((x, y) => x.gapPx - y.gapPx);
  // Thickness of each shape: twice the largest inscribed radius.
  const thick = meta.shapes.map((s) => {
    const m = maskOf(labels, s.id);
    const inv = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) inv[i] = m[i] ? 0 : 1;
    const d = distanceTransform(inv, w, h);
    let mx = 0;
    for (let i = 0; i < w * h; i++) if (m[i] && d[i] > mx) mx = d[i];
    return { shape: s.id, thicknessPx: r2(2 * mx), at16: r2((2 * mx * 16) / side), at32: r2((2 * mx * 32) / side) };
  }).sort((x, y) => x.thicknessPx - y.thicknessPx);
  // Separate blobs in each method's small renders (alpha >= 50%).
  const blobs = {};
  for (const m of METHODS) {
    const row = {};
    for (const size of [16, 32, 64]) {
      const f = p('report/assets', id, `${m.id}.s${size}.png`);
      if (!fs.existsSync(f)) continue;
      const img = readPng(f);
      const mask = new Uint8Array(size * size);
      for (let i = 0; i < size * size; i++) mask[i] = img.data[i * 4 + 3] >= 128 ? 1 : 0;
      row[size] = components(mask, size, size, { conn8: false }).count;
    }
    if (Object.keys(row).length) blobs[m.id] = row;
  }
  return { logoSidePx: side, gaps: gaps.slice(0, 12), thinnest: thick.slice(0, 6), blobs };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = {};
  for (const input of INPUTS) {
    const id = input.id;
    const t0 = performance.now();
    const shapes = loadShapes(id);
    const orig = readPng(p('fixtures/prepared', `${id}.png`));
    const vectors = vectorMethods(id);
    const straight = straightEdgeAnalysis(id, shapes, vectors);
    out[id] = {
      straightEdges: straight,
      roundShapes: roundShapes(id, shapes, vectors),
      arcs: arcs(shapes),
      stemWidths: stemWidths(shapes, input),
      bandWidths: bandWidths(input, orig, shapes.meta.background, shapes, straight),
      symmetry: symmetry(id, shapes),
      noise: noise(id, orig, shapes),
      specksAndSeams: specksAndSeams(id, shapes, vectors),
      smallSizes: smallSizes(id, shapes),
    };
    console.log(id, `${Math.round(performance.now() - t0)} ms`);
  }
  fs.writeFileSync(p('results/defects.json'), JSON.stringify(out, null, 2) + '\n');
}
