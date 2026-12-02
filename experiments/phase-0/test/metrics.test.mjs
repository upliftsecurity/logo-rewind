import test from 'node:test';
import assert from 'node:assert/strict';
import { renderSvg } from '../lib/render.mjs';
import { flatten } from '../lib/image.mjs';
import { segment } from '../lib/segment.mjs';
import { referenceFor, measure } from '../lib/metrics.mjs';
import { fitPaint } from '../lib/paint.mjs';
import { fitCircle, straightRuns, traceOutline, firstPixel } from '../lib/geometry.mjs';

const W = 200, H = 160;
const scene = (dx = 0, body = '') => flatten(renderSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#101418"/><circle cx="${70 + dx}" cy="80" r="40" fill="#e0e4f0"/><rect x="120" y="40" width="50" height="80" fill="#4060f0"/>${body}</svg>`, W), [16, 20, 24]);

function reference(img) {
  const seg = segment(img, '#101418');
  return { ref: referenceFor(img, { labels: seg.labels, meta: { background: '#101418', shapes: seg.regions.map((r) => ({ ...r, areaShare: r.area / (W * H), hardBoundaryShare: 1, paint: { type: 'flat' } })) } }), seg };
}

test('separation finds the two shapes and the background', () => {
  const { seg } = reference(scene());
  assert.equal(seg.regions.length, 2);
  const disc = seg.regions.find((r) => Math.abs(r.centroid[0] - 70) < 2);
  assert.ok(Math.abs(disc.area - Math.PI * 40 * 40) < 0.02 * Math.PI * 1600);
});

test('a result identical to the original passes every target', () => {
  const img = scene();
  const { ref } = reference(img);
  const { summary } = measure(ref, img);
  assert.ok(summary.minIoU > 0.999);
  assert.equal(summary.edgeNearShare, 1);
  assert.equal(summary.edgeMax, 0);
  assert.equal(summary.colourMeanWorst, 0);
});

test('a disc drawn 3 px off fails the edge rule and loses IoU', () => {
  const { ref } = reference(scene());
  const { summary, shapes } = measure(ref, scene(3));
  assert.ok(summary.edgeNearShare < 0.99);
  assert.ok(summary.edgeMax >= 2.5 && summary.edgeMax <= 4);
  const disc = shapes.find((s) => s.iou < 0.99);
  assert.ok(disc && disc.iou > 0.9 && disc.iou < 0.97, JSON.stringify(shapes));
});

test('paint fitting recovers a linear gradient', () => {
  const img = flatten(renderSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="20" y1="0" x2="180" y2="0"><stop offset="0" stop-color="#3050ff"/><stop offset="1" stop-color="#a080f0"/></linearGradient></defs><rect width="${W}" height="${H}" fill="#fafafa"/><rect x="20" y="20" width="160" height="120" fill="url(#g)"/></svg>`, W), [250, 250, 250]);
  const seg = segment(img, '#fafafa');
  assert.equal(seg.regions.length, 1);
  const { chosen } = fitPaint(img, seg.labels, 1, seg.regions[0].bbox);
  assert.equal(chosen.type, 'linear2');
  assert.ok(chosen.meanDeltaE < 1, JSON.stringify(chosen));
});

test('geometry fits find a circle and straight runs', () => {
  const pts = [];
  for (let k = 0; k < 360; k++) pts.push([50 + 30 * Math.cos((k * Math.PI) / 180), 40 + 30 * Math.sin((k * Math.PI) / 180)]);
  const c = fitCircle(pts);
  assert.ok(Math.abs(c.r - 30) < 1e-6 && Math.abs(c.cx - 50) < 1e-6);
  const mask = new Uint8Array(W * H);
  for (let y = 40; y < 120; y++) for (let x = 120; x < 170; x++) mask[y * W + x] = 1;
  const runs = straightRuns(traceOutline(mask, W, H, firstPixel(mask)), { tol: 1, minLen: 40 });
  assert.equal(runs.length, 4);
});

test('a large arc is not a straight run', () => {
  // A pixel outline of a circle of radius 409: any 80 px stretch of it stays
  // within 2 px of a line, but it is an arc all the way round.
  const pts = [];
  for (let k = 0; k < 4000; k++) {
    const q = [Math.round(500 + 409 * Math.cos((k * 2 * Math.PI) / 4000)), Math.round(500 + 409 * Math.sin((k * 2 * Math.PI) / 4000))];
    const last = pts[pts.length - 1];
    if (!last || last[0] !== q[0] || last[1] !== q[1]) pts.push(q);
  }
  assert.ok(straightRuns(pts, { tol: 2, minLen: 80, minRadius: 0 }).length > 20, 'a line test alone finds runs on it');
  assert.equal(straightRuns(pts, { tol: 2, minLen: 80 }).length, 0);
});
