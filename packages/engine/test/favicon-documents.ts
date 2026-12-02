// Model fixtures for the favicon set's own checks: shapes that only touch,
// for the seams, and colours that do and don't border the background, for
// light and dark.
import { parsePathData, type Color, type Geometry, type LogoDocument, type Shape, type SolidPaint } from '../src/index.ts';

const hex = (h: string): Color => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) });
const solid = (color: string, opacity = 1): SolidPaint => ({ kind: 'solid', color: hex(color), opacity });
const path = (d: string, fillRule: 'nonzero' | 'evenodd' = 'nonzero'): Geometry => ({ kind: 'path', fillRule, contours: parsePathData(d) });

function document(version: string, shapes: [string, Geometry, SolidPaint][], background: Color | null): LogoDocument {
  return {
    version,
    width: 480,
    height: 480,
    background,
    layers: [],
    gradients: [],
    shapes: shapes.map(([id, geometry, paint], order): Shape => ({ id, order, geometry, paint, flat: paint })),
    regions: [],
  };
}

const at = (cx: number, cy: number, r: number, degrees: number) => {
  const a = (degrees * Math.PI) / 180;
  return `${cx + r * Math.cos(a)} ${cy + r * Math.sin(a)}`;
};

/**
 * Shapes that only touch, each group filling an outline with no shape under
 * it: a square cut along its diagonals into four, a disc cut into three
 * slices, a disc in a ring's hole (a circle against the ring's arcs), and a
 * square cut in two along a curve. 440 units across, in a 2 by 2 grid.
 */
export function touchingShapes(): LogoDocument {
  const p = [at(360, 120, 100, -90), at(360, 120, 100, 30), at(360, 120, 100, 150)];
  return document(
    'touching',
    [
      ['square-top', path('M20 20 L220 20 L120 120 Z'), solid('#e63946')],
      ['square-right', path('M220 20 L220 220 L120 120 Z'), solid('#457b9d')],
      ['square-bottom', path('M220 220 L20 220 L120 120 Z'), solid('#2a9d8f')],
      ['square-left', path('M20 220 L20 20 L120 120 Z'), solid('#f4a261')],
      ['slice-1', path(`M360 120 L${p[0]} A100 100 0 0 1 ${p[1]} Z`), solid('#6d597a')],
      ['slice-2', path(`M360 120 L${p[1]} A100 100 0 0 1 ${p[2]} Z`), solid('#b56576')],
      ['slice-3', path(`M360 120 L${p[2]} A100 100 0 0 1 ${p[0]} Z`), solid('#355070')],
      ['ring', path('M220 360 A100 100 0 1 1 20 360 A100 100 0 1 1 220 360 Z M170 360 A50 50 0 1 1 70 360 A50 50 0 1 1 170 360 Z', 'evenodd'), solid('#264653')],
      ['ring-hole', { kind: 'circle', cx: 120, cy: 360, r: 50 }, solid('#e9c46a')],
      ['wave-top', path('M260 260 L460 260 L460 360 C410 300 310 420 260 360 Z'), solid('#1d3557')],
      ['wave-bottom', path('M260 360 C310 420 410 300 460 360 L460 460 L260 460 Z'), solid('#a8dadc')],
    ],
    null,
  );
}

/** Each group of touchingShapes as the one outline it fills. */
export function touchingOutlines(): LogoDocument {
  return document(
    'touching-outlines',
    [
      ['square', { kind: 'rect', x: 20, y: 20, width: 200, height: 200, rotation: 0 }, solid('#000000')],
      ['disc', { kind: 'circle', cx: 360, cy: 120, r: 100 }, solid('#000000')],
      ['ring-disc', { kind: 'circle', cx: 120, cy: 360, r: 100 }, solid('#000000')],
      ['wave-square', { kind: 'rect', x: 260, y: 260, width: 200, height: 200, rotation: 0 }, solid('#000000')],
    ],
    null,
  );
}

/**
 * Colours for light and dark: a navy disc (borders the background; passes
 * on light, not on dark) with a white mark inside it (never meets the
 * background), a yellow spark (fails on light), a teal bar (passes on both),
 * a see-through black veil (fails on both, and no lightness lifts it at its
 * opacity), and a red ring around a pale disc that fills its hole, which only
 * touches the ring and never meets the background.
 */
export function tabColorShapes(): LogoDocument {
  return document(
    'tab-colors',
    [
      ['disc', { kind: 'circle', cx: 100, cy: 100, r: 80 }, solid('#1d3557')],
      ['mark', { kind: 'rect', x: 70, y: 70, width: 60, height: 60, rotation: 0 }, solid('#ffffff')],
      ['spark', { kind: 'circle', cx: 230, cy: 100, r: 25 }, solid('#ffd166')],
      ['bar', { kind: 'rect', x: 200, y: 150, width: 60, height: 30, rotation: 0 }, solid('#02a4a0')],
      ['veil', { kind: 'rect', x: 20, y: 200, width: 240, height: 20, rotation: 0 }, solid('#000000', 0.2)],
      ['ring', path('M150 280 A50 50 0 1 1 50 280 A50 50 0 1 1 150 280 Z M130 280 A30 30 0 1 1 70 280 A30 30 0 1 1 130 280 Z', 'evenodd'), solid('#e63946')],
      ['ring-hole', { kind: 'circle', cx: 100, cy: 280, r: 30 }, solid('#f1faee')],
    ],
    hex('#faf8f9'),
  );
}
