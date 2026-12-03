import type { LogoDocument } from '../src/index.ts';

/**
 * A document that uses every part of the model: each geometry kind (with and
 * without rotation), each segment kind, each paint kind, shared and own
 * gradients with and without transforms, regions (one carrying a layer),
 * every raster layer kind, with and without an image role, and a glow with
 * two gradients.
 */
export function sampleDocument(): LogoDocument {
  const source = new Uint8ClampedArray(4 * 3 * 4);
  for (let i = 0; i < source.length; i++) source[i] = (i * 37) % 256;
  const labels = new Uint16Array(8 * 6);
  for (let i = 0; i < labels.length; i++) labels[i] = i % 7 === 0 ? 0 : i < 24 ? 1 : 300 + (i % 3);
  const edges = new Uint8Array(8 * 6);
  for (let i = 0; i < edges.length; i++) edges[i] = i % 3;
  const glow = new Uint8ClampedArray(3 * 2 * 4);
  for (let i = 0; i < glow.length; i++) glow[i] = (i * 53) % 256;

  return {
    version: 'v-1',
    width: 400,
    height: 300,
    background: { r: 250, g: 248, b: 249 },
    layers: [
      { kind: 'image', id: 'source', bounds: { x: 0, y: 0, width: 400, height: 300 }, image: { width: 4, height: 3, data: source } },
      {
        kind: 'labels',
        id: 'labels',
        bounds: { x: 10.5, y: -2, width: 380, height: 290 },
        width: 8,
        height: 6,
        data: labels,
        warnings: [
          { kind: 'shading-order', labelIds: [301, 1], places: [{ x: 20.5, y: 30, width: 12, height: 0.25 }, { x: -3, y: 1e-7, width: 1, height: 1 }] },
          { kind: 'texture', share: 0.3125, places: [{ x: 0, y: 0, width: 400, height: 300 }] },
          { kind: 'sparkles', count: 1, places: [{ x: 410, y: -12, width: 3, height: 4 }] },
        ],
      },
      { kind: 'edges', id: 'outlines', bounds: { x: 10.5, y: -2, width: 380, height: 290 }, width: 8, height: 6, data: edges },
      { kind: 'image', id: 'centre-glow', role: 'glow', bounds: { x: 100, y: 50, width: 150, height: 100 }, image: { width: 3, height: 2, data: glow } },
    ],
    gradients: [
      {
        id: 'glow',
        gradient: {
          kind: 'radial',
          cx: 200,
          cy: 150.25,
          r: 120,
          stops: [
            { offset: 0, color: { r: 255, g: 180, b: 200 }, opacity: 1 },
            { offset: 0.4, color: { r: 200, g: 120, b: 255 }, opacity: 0.6 },
            { offset: 1, color: { r: 120, g: 80, b: 255 }, opacity: 0 },
          ],
        },
      },
      {
        id: 'sheen',
        gradient: {
          kind: 'linear',
          x1: 0,
          y1: 0,
          x2: 400,
          y2: 300,
          stops: [
            { offset: 0, color: { r: 0, g: 0, b: 0 }, opacity: 1 },
            { offset: 1, color: { r: 255, g: 255, b: 255 }, opacity: 1 },
          ],
          transform: [0.9, 0.1, -0.1, 0.9, 12.5, -3],
        },
      },
      {
        id: 'halo-paint',
        gradient: {
          kind: 'radial',
          cx: 0,
          cy: 0,
          r: 1,
          stops: [
            { offset: 0, color: { r: 255, g: 163, b: 163 }, opacity: 0.8 },
            { offset: 0.29, color: { r: 255, g: 163, b: 163 }, opacity: 0.34 },
            { offset: 1, color: { r: 255, g: 163, b: 163 }, opacity: 0 },
          ],
          transform: [110.5, 11.6, -15.7, 149.1, 180, 110],
        },
      },
      {
        id: 'halo-paint-2',
        gradient: {
          kind: 'radial',
          cx: 0,
          cy: 0,
          r: 1,
          stops: [
            { offset: 0, color: { r: 255, g: 163, b: 163 }, opacity: 0.54 },
            { offset: 1, color: { r: 255, g: 163, b: 163 }, opacity: 0 },
          ],
          transform: [35.6, 24.75, -92.15, 132.55, 240, 190],
        },
      },
    ],
    shapes: [
      {
        id: 'petal',
        order: 2,
        geometry: {
          kind: 'path',
          fillRule: 'evenodd',
          contours: [
            {
              start: { x: 100, y: 50 },
              segments: [
                { kind: 'line', to: { x: 150.125, y: 60 } },
                { kind: 'cubic', c1: { x: 170, y: 80 }, c2: { x: 1 / 3, y: 2 / 3 }, to: { x: 140, y: 140 } },
                { kind: 'arc', rx: 40, ry: 25, rotation: 30, largeArc: true, sweep: false, to: { x: 100, y: 50 } },
              ],
              closed: true,
            },
            {
              start: { x: -0, y: 1e-7 },
              segments: [{ kind: 'line', to: { x: 12, y: 3.000000000000001 } }],
              closed: false,
            },
          ],
        },
        paint: { kind: 'shared', gradientId: 'glow' },
        flat: { kind: 'solid', color: { r: 200, g: 130, b: 240 }, opacity: 1 },
        labelId: 1,
      },
      {
        id: 'dot',
        order: 0,
        geometry: { kind: 'circle', cx: 320, cy: 60, r: 12.5 },
        paint: { kind: 'solid', color: { r: 90, g: 100, b: 255 }, opacity: 0.75 },
        flat: { kind: 'solid', color: { r: 90, g: 100, b: 255 }, opacity: 0.5 },
        labelId: 300,
      },
      {
        id: 'leaf',
        order: 1.5,
        geometry: { kind: 'ellipse', cx: 250, cy: 200, rx: 60, ry: 20, rotation: -35 },
        paint: {
          kind: 'gradient',
          gradient: {
            kind: 'linear',
            x1: 0,
            y1: 1,
            x2: 1,
            y2: 0,
            stops: [
              { offset: 0, color: { r: 60, g: 90, b: 255 }, opacity: 1 },
              { offset: 1, color: { r: 170, g: 120, b: 250 }, opacity: 1 },
            ],
          },
        },
        flat: { kind: 'solid', color: { r: 100, g: 100, b: 250 }, opacity: 1 },
      },
      {
        id: 'bar',
        order: -1,
        geometry: { kind: 'rect', x: 20, y: 250, width: 360, height: 8, rotation: 0 },
        paint: { kind: 'shared', gradientId: 'sheen' },
        flat: { kind: 'solid', color: { r: 128, g: 128, b: 128 }, opacity: 1 },
      },
      {
        id: 'tile',
        order: 3,
        geometry: { kind: 'rect', x: 30, y: 30, width: 40, height: 20, rotation: 45 },
        paint: { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 },
        flat: { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 },
      },
      {
        id: 'badge',
        order: 4,
        geometry: { kind: 'roundedRect', x: 300, y: 200, width: 80, height: 50, rx: 10, ry: 6, rotation: 12.5 },
        paint: {
          kind: 'gradient',
          gradient: {
            kind: 'radial',
            cx: 0,
            cy: 0,
            r: 1,
            stops: [
              { offset: 0, color: { r: 255, g: 255, b: 255 }, opacity: 1 },
              { offset: 1, color: { r: 255, g: 255, b: 255 }, opacity: 0 },
            ],
            transform: [0.5, 0, 0, 0.8, 0.5, 0.5],
          },
        },
        flat: { kind: 'solid', color: { r: 255, g: 255, b: 255 }, opacity: 1 },
        labelId: 65535,
      },
      {
        id: 'unrotated-oval',
        order: 5,
        geometry: { kind: 'ellipse', cx: 50, cy: 280, rx: 10, ry: 30, rotation: 0 },
        paint: { kind: 'solid', color: { r: 10, g: 20, b: 30 }, opacity: 0 },
        flat: { kind: 'solid', color: { r: 10, g: 20, b: 30 }, opacity: 1 },
      },
    ],
    regions: [
      { id: 'wordmark', flags: ['lettering'], shapeIds: ['petal', 'dot'], labelIds: [1, 300] },
      { id: 'empty', flags: [], shapeIds: [], labelIds: [] },
      { id: 'glow-1', flags: ['glow'], shapeIds: ['petal', 'leaf'], labelIds: [1, 301], layerIds: ['centre-glow'] },
    ],
    glows: [
      {
        id: 'halo',
        shapeIds: ['leaf', 'petal'],
        geometry: {
          kind: 'path',
          fillRule: 'nonzero',
          contours: [
            {
              start: { x: 100, y: 50 },
              segments: [
                { kind: 'line', to: { x: 150.125, y: 60 } },
                { kind: 'cubic', c1: { x: 170, y: 80 }, c2: { x: 300.5, y: 160 }, to: { x: 290, y: 230 } },
                { kind: 'arc', rx: 90, ry: 60, rotation: -35, largeArc: false, sweep: true, to: { x: 140, y: 140 } },
              ],
              closed: true,
            },
          ],
        },
        gradientIds: ['halo-paint', 'halo-paint-2'],
      },
    ],
  };
}
