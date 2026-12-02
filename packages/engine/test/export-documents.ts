// The model fixtures export is checked on: a hand-made document with every
// shape and paint kind, and phase 0's Claude redraws of the lotus and Kansei
// read into the model.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ownGradientFromLogoSpace,
  parsePathData,
  pointOnCenterArc,
  svgToDocument,
  type Color,
  type Geometry,
  type GradientStop,
  type LogoDocument,
  type Paint,
  type Shape,
} from '../src/index.ts';

const REDRAWS = fileURLToPath(new URL('../../../experiments/phase-0/claude-redraw/', import.meta.url));

const hex = (h: string): Color => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) });
const stop = (offset: number, color: string, opacity = 1): GradientStop => ({ offset, color: hex(color), opacity });
const solid = (color: string, opacity = 1) => ({ kind: 'solid', color: hex(color), opacity }) as const;
const path = (d: string, fillRule: 'nonzero' | 'evenodd' = 'nonzero'): Geometry => ({ kind: 'path', fillRule, contours: parsePathData(d) });
const shared = (gradientId: string): Paint => ({ kind: 'shared', gradientId });

/** A closed path along part of an ellipse and back along its chord, its ends at full precision. */
function arcShape(cx: number, cy: number, rx: number, ry: number, rotation: number, startAngle: number, sweepAngle: number): Geometry {
  const arc = { cx, cy, rx, ry, rotation, startAngle, sweepAngle };
  const to = pointOnCenterArc(arc, startAngle + sweepAngle);
  return {
    kind: 'path',
    fillRule: 'nonzero',
    contours: [
      {
        start: pointOnCenterArc(arc, startAngle),
        segments: [{ kind: 'arc', rx, ry, rotation, largeArc: Math.abs(sweepAngle) > Math.PI, sweep: sweepAngle > 0, to }],
        closed: true,
      },
    ],
  };
}

/**
 * Every shape kind, turned and not; paths with lines, arcs and curves under
 * both fill rules; own and shared gradients, including shared gradients over
 * turned shapes; straight, circular and oval fades; fades to transparent; a
 * gradient with a skewing transform; a segment rounding shrinks to nothing;
 * and arcs that rounding their numbers alone would move: about a half
 * ellipse, and nearly all the way round. The box
 * starts at 37.4, 21.6, so export has to move it.
 */
export function everyKind(): LogoDocument {
  const tilted: Geometry = { kind: 'rect', x: 600, y: 380, width: 90, height: 70, rotation: -20 };
  const shapes: [string, Geometry, Paint, string][] = [
    ['back-card', { kind: 'rect', x: 37.4, y: 21.6, width: 300, height: 160, rotation: 0 }, {
      kind: 'gradient',
      gradient: { kind: 'linear', x1: 0, y1: 0, x2: 1, y2: 1, stops: [stop(0, '#1d1e24'), stop(1, '#3658fe')] },
    }, '#2a3a90'],
    ['glow-disc', { kind: 'circle', cx: 300, cy: 250, r: 120 }, shared('glow'), '#c878ff'],
    ['oval', { kind: 'ellipse', cx: 520, cy: 120, rx: 90, ry: 45, rotation: 0 }, {
      kind: 'gradient',
      gradient: { kind: 'radial', cx: 0.5, cy: 0.5, r: 0.5, stops: [stop(0, '#dc90a0'), stop(0.4, '#bb9de6', 0.8), stop(1, '#a2adff', 0)] },
    }, '#bb9de6'],
    ['turned-oval', { kind: 'ellipse', cx: 160, cy: 330, rx: 100, ry: 40, rotation: 30 }, {
      kind: 'gradient',
      gradient: { kind: 'linear', x1: 0, y1: 0, x2: 1, y2: 1, stops: [stop(0, '#02a4a0'), stop(1, '#011e50')] },
    }, '#02a4a0'],
    ['turned-card', { kind: 'rect', x: 420.006, y: 299.9951, width: 180.0037, height: 90, rotation: 25.00042 }, shared('sheen'), '#6c6efc'],
    ['turned-pill', { kind: 'roundedRect', x: 220, y: 400, width: 200, height: 60, rx: 30, ry: 30, rotation: 15 }, shared('glow'), '#a46ca8'],
    ['tilted-badge', tilted, {
      kind: 'gradient',
      // A circular fade in the logo's coordinates, on a turned shape that isn't square.
      gradient: ownGradientFromLogoSpace(tilted, { kind: 'radial', cx: 645, cy: 415, r: 60, stops: [stop(0, '#ffffff'), stop(1, '#684293')] }),
    }, '#684293'],
    ['wave', path('M60.0049 440 C120.4567 380.123 199.9951 500.0049 260 440 A40.004 30 10.0004 0 1 300 470.0051 L300 480 L60.0049 480 Z'), shared('sheen'), '#3658fe'],
    ['ring', path('M690 250 A70 70 0 1 1 550 250 A70 70 0 1 1 690 250 Z M650 250 A30 30 0 1 0 590 250 A30 30 0 1 0 650 250 Z', 'evenodd'), solid('#f2a541'), '#f2a541'],
    // L440.003 80.002 is within 0.005 of the point before it: rounding shrinks it to nothing.
    ['spark', path('M400 40 L440 80 L440.003 80.002 L400 120 L360 80 Z'), solid('#ffd166', 0.6), '#ffd166'],
    ['shadow', path('M380 200 L520 200 L520 330 L380 330 Z'), shared('shade'), '#363e90'],
    ['turned-shadow', { kind: 'ellipse', cx: 700, cy: 120, rx: 50, ry: 30, rotation: 70 }, shared('shade'), '#363e90'],
    ['skewed', path('M40 200 L140 200 L140 280 L40 280 Z'), {
      kind: 'gradient',
      gradient: { kind: 'linear', x1: 0, y1: 0.5, x2: 1, y2: 0.5, transform: [1, 0, 0.5, 1, 0, 0], stops: [stop(0, '#ef476f'), stop(1, '#ffd166', 0.3)] },
    }, '#ef476f'],
    // Arcs about a half ellipse, whose drawing rounding their numbers would move by up to a unit:
    // a radius that just fits its ends, as an optimiser writes a half circle...
    ['bowl', path('M430.126 470.456 A49.999 49.999 0 0 1 530.124 470.456 Z'), solid('#02a4a0'), '#02a4a0'],
    // ...radii too small for their ends, which SVG scales up to a half circle...
    ['dome', path('M300.004 60.0049 A15 15 0 0 1 340.0049 60.0049 Z'), solid('#011e50'), '#011e50'],
    // ...and a turned ellipse arc a little over half way round.
    ['lens', arcShape(650, 455, 40, 20, 20, 0.3, Math.PI + 0.03), shared('sheen'), '#9f82fb'],
    // A ring with a gap of 0.1°: its ends 0.05 apart, which rounding would turn and swing the circle about.
    ['gapped-ring', arcShape(200.1234, 120.5678, 30, 30, 0, 0.7, 2 * Math.PI - (0.1 * Math.PI) / 180), solid('#ef476f'), '#ef476f'],
  ];
  return {
    version: 'every-kind',
    width: 800,
    height: 520,
    background: hex('#faf8f9'),
    layers: [],
    gradients: [
      { id: 'sheen', gradient: { kind: 'linear', x1: 40, y1: 30, x2: 600, y2: 400, stops: [stop(0, '#3658fe'), stop(0.5, '#6c6efc'), stop(1, '#9f82fb', 0)] } },
      { id: 'glow', gradient: { kind: 'radial', cx: 300, cy: 250, r: 180, stops: [stop(0, '#ffb4c8'), stop(0.45, '#c878ff', 0.7), stop(1, '#7850ff', 0)] } },
      {
        id: 'shade',
        // An oval fade: a unit circle placed by translate(450 160) rotate(52) scale(90 50).
        gradient: {
          kind: 'radial',
          cx: 0,
          cy: 0,
          r: 1,
          transform: [90 * Math.cos((52 * Math.PI) / 180), 90 * Math.sin((52 * Math.PI) / 180), -50 * Math.sin((52 * Math.PI) / 180), 50 * Math.cos((52 * Math.PI) / 180), 450, 160],
          stops: [stop(0, '#363e90', 0.9), stop(1, '#363e90', 0)],
        },
      },
    ],
    shapes: shapes.map(([id, geometry, paint, flat], order): Shape => ({ id, order, geometry, paint, flat: solid(flat) })),
    regions: [],
  };
}

/**
 * One of phase 0's Claude redraws read into the model, its backdrop rectangle
 * taken out and its colour made the document's background, as separating the
 * original would leave it.
 */
export function redraw(id: 'concept-a-lotus' | 'concept-c-kansei'): LogoDocument {
  const { document } = svgToDocument(readFileSync(`${REDRAWS}${id}.svg`, 'utf8'), { version: id });
  const backdrop = document.shapes.find((s) => s.id === 'background')!;
  return { ...document, background: backdrop.flat.color, shapes: document.shapes.filter((s) => s !== backdrop) };
}

/** Every model fixture, by name. */
export function exportFixtures(): [string, LogoDocument][] {
  return [
    ['every-kind', everyKind()],
    ['concept-a-lotus', redraw('concept-a-lotus')],
    ['concept-c-kansei', redraw('concept-c-kansei')],
  ];
}
