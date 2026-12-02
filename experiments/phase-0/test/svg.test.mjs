import test from 'node:test';
import assert from 'node:assert/strict';
import { countPathPoints, svgPointStats, anchorPoints, cutoutById, idRenderSvg } from '../lib/svg.mjs';

test('counts anchor points, not repeating a closed start', () => {
  assert.equal(countPathPoints('M0 0 L10 0 L10 10 L0 10 Z').points, 4);
  assert.equal(countPathPoints('M0 0 L10 0 L10 10 L0 10 L0 0 Z').points, 4);
  assert.equal(countPathPoints('M0,0c1,2,3,4,5,6s1,1,2,2q1,1,2,2t3,3z').points, 5);
  // relative commands, implicit repeats and compact arc flags
  assert.equal(countPathPoints('m10 10 5 0 0 5 h-5 v-5z').points, 4);
  assert.equal(countPathPoints('M0 0a5 5 0 1010 0a5 5 0 10-10 0z').points, 2);
  assert.equal(countPathPoints('M0 0L1 1M5 5L6 6').subpaths, 2);
});

test('point stats leave background shapes out of the logo count', () => {
  const svg = '<svg><rect id="background" width="10" height="10" fill="#000"/><path d="M0 0L5 0L5 5Z" fill="#ffffff"/><path d="M1 1L2 1L2 2Z" fill="#010101"/><circle cx="5" cy="5" r="2" fill="red"/></svg>';
  const s = svgPointStats(svg, '#000000');
  assert.equal(s.points, 4 + 3 + 3 + 4);
  assert.equal(s.logoPoints, 3 + 4);
});

test('anchor points apply group and element transforms', () => {
  const svg = '<svg><g transform="translate(0,100) scale(0.1,-0.1)"><path d="M10 10 L20 10"/></g><path transform="translate(5,5)" d="M0 0L1 0"/></svg>';
  const pts = anchorPoints(svg, '#000000').map((a) => [a.x, a.y]);
  assert.deepEqual(pts, [[1, 99], [2, 99], [5, 5], [6, 5]]);
});

test('cutout removes only the background rect', () => {
  const svg = '<svg><rect id="background" x="0" y="0" width="9" height="9" fill="#000"/><rect id="logo" width="2" height="2" fill="#fff"/></svg>';
  assert.equal(cutoutById(svg), '<svg><rect id="logo" width="2" height="2" fill="#fff"/></svg>');
});

test('ID render gives opaque shapes unique colours and hides see-through ones', () => {
  const svg = '<svg><defs><radialGradient id="g"><stop offset="0" stop-color="#fff" stop-opacity="0.5"/></radialGradient><clipPath id="c"><rect width="1" height="1"/></clipPath></defs><path d="M0 0L1 0L1 1Z" fill="#123456"/><circle r="3" fill="url(#g)"/><rect width="2" height="2" fill="#fff" opacity="0.4"/></svg>';
  const { svg: out, elements } = idRenderSvg(svg);
  assert.equal(elements.length, 1);
  assert.match(out, /<path d="M0 0L1 0L1 1Z" fill="#000001" stroke="none"\/>/);
  assert.match(out, /<circle r="3" fill="none" stroke="none"\/>/);
  assert.match(out, /<clipPath id="c"><rect width="1" height="1"\/><\/clipPath>/);
});

test('a traced logo shrunk without its background keeps its own edge colour', async () => {
  const { vectorCutout } = await import('../scripts/measure.mjs');
  const { rasterSquare } = await import('../lib/render.mjs');
  // A dark ring on a near-white background, stacked the way tracers draw it:
  // background, dark disc, then a background-coloured hole on top.
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">' +
    '<path d="M0 0H200V200H0Z" fill="#fafafa"/><circle cx="100" cy="100" r="80" fill="#202040"/>' +
    '<circle cx="100" cy="100" r="40" fill="#fafafa"/></svg>';
  const full = vectorCutout(svg, 'traced', 200, 200, '#fafafa');
  const k = full.width / 200;
  for (const size of [16, 32, 64]) {
    const img = rasterSquare(full, { x: 20 * k, y: 20 * k, w: 160 * k, h: 160 * k }, size);
    let edge = 0, hole = 0;
    for (let i = 0; i < img.data.length; i += 4) {
      const a = img.data[i + 3];
      if (a > 8 && a < 247) edge++;
      // Every visible pixel is the ring's colour, with nothing of the background
      // mixed in (allowing for 8-bit rounding, which grows as opacity falls).
      const tol = 2 + 255 / Math.max(a, 1);
      if (a > 8) assert.ok(Math.abs(img.data[i] - 0x20) <= tol && Math.abs(img.data[i + 2] - 0x40) <= tol, `${size} px: ${[...img.data.slice(i, i + 4)]}`);
      const px = (i / 4) % size, py = Math.floor(i / 4 / size);
      if (Math.hypot(px + 0.5 - size / 2, py + 0.5 - size / 2) < size * 0.15) hole = Math.max(hole, a);
    }
    assert.ok(edge > 0, 'edges are smoothed');
    assert.equal(hole, 0, 'the hole is see-through');
  }
});
