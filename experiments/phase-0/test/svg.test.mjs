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
