// Overlay and colour measurements of a rendered result against the original.
// Both go through the same hard-edge detector and shape splitter, so edge
// positions and shapes are compared like with like.
import { hardEdges } from './edges.mjs';
import { segment } from './segment.mjs';
import { components, distanceTransform, erode } from './raster.mjs';
import { imageToLab, deltaE2000 } from './color.mjs';
import { createImage } from './image.mjs';

export const TARGETS = {
  IOU: 0.98, // per shape larger than MIN_SHAPE_SHARE of the logo
  MIN_SHAPE_SHARE: 0.02,
  EDGE_NEAR: 2, // px: at least EDGE_NEAR_SHARE of hard-edge length within this
  EDGE_NEAR_SHARE: 0.99,
  EDGE_MAX: 4, // px: no hard edge further off than this
  COLOUR_MEAN: 5, // CIEDE2000, per shape interior
  COLOUR_P95: 10,
  INTERIOR_ERODE: 2,
  MIN_EDGE_CHAIN: 20, // px: shorter hard-edge fragments in the original are noise, not edges
  FADE_BOUNDARY: 0.9, // shapes with less of their outline on a hard edge fade into the background
};

function shapeRowsMerged(coverage) {
  let n = 0;
  for (const r of coverage.values()) if (r.mergedWith.size) n++;
  return n;
}

function quantile(sorted, q) {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0;
}

/** The original's measurement basis: its edges (noise fragments removed) and Lab pixels. */
export function referenceFor(orig, sep) {
  const { width: w, height: h } = orig;
  const edges = hardEdges(orig);
  const cc = components(edges.thin, w, h, { conn8: true });
  const refEdge = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (edges.thin[i] && cc.sizes[cc.labels[i]] >= TARGETS.MIN_EDGE_CHAIN) refEdge[i] = 1;
  // Each pixel's nearest original shape: outline IoU compares a shape with
  // the result's logo pixels in this zone, so how a result groups adjacent
  // shapes doesn't hide (or fake) outline errors.
  const cell = new Int32Array(w * h);
  const best = new Float64Array(w * h).fill(Infinity);
  for (const s of sep.meta.shapes) {
    const seed = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) seed[i] = sep.labels[i] === s.id ? 1 : 0;
    const d = distanceTransform(seed, w, h);
    for (let i = 0; i < w * h; i++) if (d[i] < best[i]) { best[i] = d[i]; cell[i] = s.id; }
  }
  return { edges, refEdge, cell, lab: edges.lab, labels: sep.labels, shapes: sep.meta.shapes, background: sep.meta.background, w, h };
}

/**
 * How the result's own elements (paths, or flat-colour areas of a raster)
 * cover the original's shapes: `pieces` elements make up each shape, and
 * `mergedWith` lists shapes that share one element with it (each holding at
 * least 20% of its area in that element).
 */
export function elementCoverage(ref, elementMap) {
  const { w, h } = ref;
  const counts = new Map();
  let nE = 0;
  for (let i = 0; i < w * h; i++) {
    const e = elementMap[i];
    if (!e) continue;
    if (e > nE) nE = e;
    const k = e * 1000 + ref.labels[i];
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const area = new Map(ref.shapes.map((s) => [s.id, s.area]));
  const rows = new Map(ref.shapes.map((s) => [s.id, { pieces: 0, mergedWith: new Set() }]));
  for (let e = 1; e <= nE; e++) {
    let owner = -1, ownerN = 0;
    const big = [];
    for (let l = 0; l <= ref.shapes.length; l++) {
      const n = counts.get(e * 1000 + l) || 0;
      if (n > ownerN) { ownerN = n; owner = l; }
      if (l > 0 && n >= 0.2 * area.get(l)) big.push(l);
    }
    if (owner > 0 && ownerN >= 0.01 * area.get(owner)) rows.get(owner).pieces++;
    for (const a of big) for (const b of big) if (a !== b) rows.get(a).mergedWith.add(b);
  }
  return rows;
}

/**
 * Measure an opaque render (same size as the original) against the reference.
 * Returns summary numbers plus per-shape rows and a deviation map image.
 */
export function measure(ref, render, elementMap) {
  const { w, h } = ref;
  const rEdges = hardEdges(render);
  // Edge distances: every original hard-edge pixel to the nearest result edge.
  const toResult = distanceTransform(rEdges.thin, w, h);
  const toRef = distanceTransform(ref.refEdge, w, h);
  const dists = [];
  for (let i = 0; i < w * h; i++) if (ref.refEdge[i]) dists.push(toResult[i]);
  const sorted = Float64Array.from(dists).sort();
  const near = dists.filter((d) => d <= TARGETS.EDGE_NEAR).length / (dists.length || 1);
  const within4 = dists.filter((d) => d <= TARGETS.EDGE_MAX).length / (dists.length || 1);
  let extra = 0;
  for (let i = 0; i < w * h; i++) if (rEdges.thin[i] && toRef[i] > TARGETS.EDGE_MAX) extra++;
  // Stretches of the original's edges further than EDGE_MAX from the result:
  // the longest one tells an isolated junction from a missing edge.
  const far = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) far[i] = ref.refEdge[i] && toResult[i] > TARGETS.EDGE_MAX ? 1 : 0;
  const farRuns = components(far, w, h, { conn8: true });
  const longestFar = farRuns.count ? Math.max(...farRuns.sizes.slice(1)) : 0;
  // Shapes: split the render the same way, then match its shapes to the original's.
  const rSeg = segment(render, ref.background, { edges: rEdges });
  const nR = rSeg.regions.length;
  const resultLab = imageToLab(render);
  const coverage = elementMap ? elementCoverage(ref, elementMap) : null;
  const shapeRows = ref.shapes.map((s) => {
    let inter = 0, uni = 0;
    for (let i = 0; i < w * h; i++) {
      const a = ref.labels[i] === s.id, b = rSeg.labels[i] > 0 && ref.cell[i] === s.id;
      if (a && b) inter++;
      if (a || b) uni++;
    }
    // Colour inside the shape, away from its edge.
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) mask[i] = ref.labels[i] === s.id ? 1 : 0;
    const inner = erode(mask, w, h, TARGETS.INTERIOR_ERODE);
    // The same, also inside the result's own outline (its logo pixels in this
    // shape's zone, eroded alike), so outline errors don't count as colour errors.
    const rMask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) rMask[i] = rSeg.labels[i] > 0 && ref.cell[i] === s.id ? 1 : 0;
    const rInner = erode(rMask, w, h, TARGETS.INTERIOR_ERODE);
    const de = [], deBoth = [];
    for (let i = 0; i < w * h; i++) {
      if (!inner[i]) continue;
      const d = deltaE2000(ref.lab[i * 3], ref.lab[i * 3 + 1], ref.lab[i * 3 + 2], resultLab[i * 3], resultLab[i * 3 + 1], resultLab[i * 3 + 2]);
      de.push(d);
      if (rInner[i]) deBoth.push(d);
    }
    const ds = Float64Array.from(de).sort();
    const dsBoth = Float64Array.from(deBoth).sort();
    const mean = de.reduce((a, b) => a + b, 0) / (de.length || 1);
    const meanBoth = deBoth.reduce((a, b) => a + b, 0) / (deBoth.length || 1);
    const big = s.areaShare >= TARGETS.MIN_SHAPE_SHARE;
    const fades = s.hardBoundaryShare < TARGETS.FADE_BOUNDARY;
    return {
      id: s.id,
      areaShare: s.areaShare,
      fadesIntoBackground: fades,
      iou: +(inter / (uni || 1)).toFixed(4),
      iouJudged: big && !fades,
      colourMean: +mean.toFixed(2),
      colourP95: +quantile(ds, 0.95).toFixed(2),
      colourMeanBoth: +meanBoth.toFixed(2),
      colourP95Both: +quantile(dsBoth, 0.95).toFixed(2),
      paint: s.paint.type,
      pieces: coverage ? coverage.get(s.id).pieces : null,
      mergedWith: coverage ? [...coverage.get(s.id).mergedWith].sort((a, b) => a - b) : null,
    };
  });
  // Silhouette: logo vs background.
  let si = 0, su = 0;
  for (let i = 0; i < w * h; i++) {
    const a = ref.labels[i] > 0, b = rSeg.labels[i] > 0;
    if (a && b) si++;
    if (a || b) su++;
  }
  const judged = shapeRows.filter((r) => r.iouJudged);
  const colourRows = shapeRows;
  const summary = {
    edgeLength: dists.length,
    edgeNearShare: +near.toFixed(4),
    edgeWithin4Share: +within4.toFixed(4),
    edgeP99: +quantile(sorted, 0.99).toFixed(2),
    edgeMax: +(sorted[sorted.length - 1] || 0).toFixed(2),
    extraEdgeShare: +(extra / (dists.length || 1)).toFixed(4),
    farEdgeStretches: farRuns.count,
    longestFarStretch: longestFar,
    silhouetteIoU: +(si / (su || 1)).toFixed(4),
    resultShapes: nR,
    shapesMerged: coverage ? shapeRowsMerged(coverage) : null,
    shapesJudged: judged.length,
    shapesIoUPass: judged.filter((r) => r.iou >= TARGETS.IOU).length,
    minIoU: judged.length ? Math.min(...judged.map((r) => r.iou)) : null,
    colourMeanWorst: Math.max(...colourRows.map((r) => r.colourMean)),
    colourP95Worst: Math.max(...colourRows.map((r) => r.colourP95)),
    shapesColourPass: colourRows.filter((r) => r.colourMean <= TARGETS.COLOUR_MEAN && r.colourP95 <= TARGETS.COLOUR_P95).length,
    shapesColourPassBoth: colourRows.filter((r) => r.colourMeanBoth <= TARGETS.COLOUR_MEAN && r.colourP95Both <= TARGETS.COLOUR_P95).length,
    edgesPass: near >= TARGETS.EDGE_NEAR_SHARE && (sorted[sorted.length - 1] || 0) <= TARGETS.EDGE_MAX,
  };
  return { summary, shapes: shapeRows, map: deviationMap(ref, render, toResult, rEdges.thin, toRef) };
}

/**
 * Picture of the edge measurement: the original, dimmed; its hard edges
 * coloured by distance to the result's nearest edge (green <= 2 px, amber
 * <= 4 px, red beyond); and result edges far from any original edge in magenta.
 */
function deviationMap(ref, render, toResult, rThin, toRef) {
  const { w, h } = ref;
  const out = createImage(w, h, [0, 0, 0, 255]);
  const orig = ref.edges.lab;
  for (let i = 0; i < w * h; i++) {
    const L = orig[i * 3];
    const v = Math.round(L * 0.9);
    out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = v;
  }
  const put = (i, c) => { out.data[i * 4] = c[0]; out.data[i * 4 + 1] = c[1]; out.data[i * 4 + 2] = c[2]; };
  for (let i = 0; i < w * h; i++) if (rThin[i] && toRef[i] > TARGETS.EDGE_MAX) put(i, [255, 0, 255]);
  for (let i = 0; i < w * h; i++) {
    if (!ref.refEdge[i]) continue;
    const d = toResult[i];
    put(i, d <= TARGETS.EDGE_NEAR ? [0, 220, 90] : d <= TARGETS.EDGE_MAX ? [255, 190, 0] : [255, 40, 40]);
  }
  return out;
}
