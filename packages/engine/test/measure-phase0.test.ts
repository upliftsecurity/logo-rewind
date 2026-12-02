// The measuring tools against phase 0's own measurements of the same logos
// (experiments/phase-0/results/metrics.json), so a change that moves the
// numbers shows up here.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  compositeOver,
  decodePng,
  frameFromLabels,
  hardEdges,
  imageToLab,
  labelsOnFrame,
  measureOverlay,
  svgToDocument,
  type Color,
  type ImageLayer,
  type LabelLayer,
} from '../src/index.ts';
import { originalHardEdges, originalOnFrame } from '../src/measure/frame.ts';
import { dilate } from '../src/measure/raster-ops.ts';
import { findSites } from '../src/measure/sites.ts';
import { rasterizer } from './measure-helpers.ts';

const PHASE0 = process.env.LR_PHASE0_DIR ?? path.resolve(import.meta.dirname, '../../../experiments/phase-0');
const present = fs.existsSync(path.join(PHASE0, 'results/metrics.json'));

const hex = (h: string): Color => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) });

interface Fixture {
  original: ImageLayer;
  labels: LabelLayer;
  background: Color;
}

/**
 * A phase 0 input as the measuring tools take it: the owner's image placed
 * where phase 0's crop put it (so its hard edges are found at its own
 * resolution), and phase 0's shape-label map, doubled by nearest neighbour to
 * meet the label contract (phase 0 drew it at the 1024 scale itself).
 */
function load(id: string): Fixture {
  const read = (f: string) => fs.readFileSync(path.join(PHASE0, f));
  const prep = JSON.parse(read(`fixtures/prepared/${id}.json`).toString());
  const meta = JSON.parse(read(`fixtures/separation/${id}.json`).toString());
  const src = decodePng(read(prep.source.file));
  const k: number = prep.scale;
  const original: ImageLayer = {
    kind: 'image',
    id: 'source',
    bounds: { x: prep.logoBox.x - prep.sourceLogoBox.x * k, y: prep.logoBox.y - prep.sourceLogoBox.y * k, width: src.width * k, height: src.height * k },
    image: src,
  };
  const img = decodePng(read(`fixtures/separation/${id}.labels.png`));
  const byColour = new Map<string, number>(meta.shapes.map((s: { labelColour: string; id: number }) => [s.labelColour.toLowerCase(), s.id]));
  const W = img.width;
  const H = img.height;
  const data = new Uint16Array(4 * W * H);
  for (let y = 0; y < 2 * H; y++) {
    for (let x = 0; x < 2 * W; x++) {
      const i = ((y >> 1) * W + (x >> 1)) * 4;
      const key = '#' + [0, 1, 2].map((c) => img.data[i + c]!.toString(16).padStart(2, '0')).join('');
      data[y * 2 * W + x] = byColour.get(key) ?? 0;
    }
  }
  const labels: LabelLayer = { kind: 'labels', id: 'labels', bounds: { x: 0, y: 0, width: W, height: H }, width: 2 * W, height: 2 * H, data };
  return { original, labels, background: hex(prep.background) };
}

function phase0Summary(id: string, method: string) {
  const metrics = JSON.parse(fs.readFileSync(path.join(PHASE0, 'results/metrics.json'), 'utf8'));
  return metrics.inputs[id].methods[method].summary as { edgeNearShare: number; edgeWithin4Share: number; extraEdgeShare: number };
}

async function measureMethod(id: string, file: string) {
  const fx = load(id);
  const { document } = svgToDocument(fs.readFileSync(path.join(PHASE0, file), 'utf8'), { version: 'phase-0' });
  return measureOverlay({ result: document, original: fx.original, labels: fx.labels, background: fx.background, rasterizer });
}

describe.skipIf(!present)('against phase 0', { timeout: 120_000 }, () => {
  it.each(['concept-a-lotus', 'concept-b-knot', 'concept-c-kansei'])(
    'agrees with phase 0’s hard edges along %s’s shape boundaries',
    (id) => {
      // Phase 0's detector (sharpness ratio 1.5, on its enlarged crop, 2 px
      // reach) against ours (ratio 2.0, at the image's own resolution).
      const fx = load(id);
      const f = frameFromLabels(fx.labels);
      const labels = labelsOnFrame(f, fx.labels);
      const { width: w, height: h } = f;
      const ours = originalHardEdges(f, fx.original, [fx.background]);
      const crop = originalOnFrame(f, fx.original, [fx.background])[0]!;
      const theirs = dilate(hardEdges(imageToLab(compositeOver(crop, fx.background)), w, h, { MIN_SHARPNESS: 1.5 }).band, w, h, 2);
      const sites = findSites(labels, w, h);
      let agree = 0;
      let total = 0;
      const centre = (i: number): [number, number] => [(i % w) + 0.5, Math.floor(i / w) + 0.5];
      for (let k = 0; k < sites.count; k++) {
        const a = ours.isHardAt(...centre(sites.p[k]!)) || ours.isHardAt(...centre(sites.q[k]!));
        const b = theirs[sites.p[k]!] === 1 || theirs[sites.q[k]!] === 1;
        total += sites.weight[k]!;
        if (a === b) agree += sites.weight[k]!;
      }
      expect(agree / total).toBeGreaterThanOrEqual(0.99);
    },
  );

  it.each(['potrace', 'vtracer', 'imagetracer'])('passes %s on Kansei’s edges, as phase 0 did', async (method) => {
    const r = await measureMethod('concept-c-kansei', `results/${method}/concept-c-kansei.svg`);
    const p0 = phase0Summary('concept-c-kansei', method);
    expect(Math.abs(r.edges.within2Share - p0.edgeNearShare)).toBeLessThan(0.005);
    expect(Math.abs(r.edges.within4Share - p0.edgeWithin4Share)).toBeLessThan(0.005);
    expect(r.edges.within2Share).toBeGreaterThanOrEqual(0.99);
    expect(r.edges.within4Share).toBeGreaterThanOrEqual(0.995);
    expect(r.edges.pass).toBe(true);
    // FINDINGS: 11 to 12 px at the tip of the K mark's slit is further than 4 px off.
    expect(r.edges.longestFarStretch).toBeLessThan(20);
    // The quantized palette's band edges: false edges over 5%, within 1.5 points of phase 0's.
    expect(Math.abs(r.falseEdges.share - p0.extraEdgeShare)).toBeLessThan(0.015);
    expect(r.falseEdges.pass).toBe(false);
  });

  it('fails the tracers on the knot where they lose its folds, as phase 0 did', async () => {
    const r = await measureMethod('concept-b-knot', 'results/potrace/concept-b-knot.svg');
    const p0 = phase0Summary('concept-b-knot', 'potrace');
    expect(Math.abs(r.edges.within2Share - p0.edgeNearShare)).toBeLessThan(0.01);
    expect(Math.abs(r.edges.within4Share - p0.edgeWithin4Share)).toBeLessThan(0.01);
    expect(r.edges.pass).toBe(false);
    // Folds in the metallic shading that phase 2 didn't split at: hard edges inside shapes.
    expect(r.edges.insideShapes.length).toBeGreaterThan(300);
    expect(r.edges.insideShapes.within2Share).toBeLessThan(0.5);
  });

  it('fails VTracer on the lotus where it loses the flame’s edge, as phase 0 did', async () => {
    const r = await measureMethod('concept-a-lotus', 'results/vtracer/concept-a-lotus.svg');
    const p0 = phase0Summary('concept-a-lotus', 'vtracer');
    expect(Math.abs(r.edges.within4Share - p0.edgeWithin4Share)).toBeLessThan(0.01);
    expect(r.edges.pass).toBe(false);
    expect(r.edges.longestFarStretch).toBeGreaterThan(100);
    // Its six colour bands: about half the original's edge length again.
    expect(r.falseEdges.share).toBeGreaterThan(0.4);
  });
});
