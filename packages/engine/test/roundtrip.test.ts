import { describe, expect, it } from 'vitest';
import {
  InvalidDocumentError,
  createDocument,
  documentToSvg,
  parseXml,
  svgToDocument,
  validateDocument,
  type LogoDocument,
} from '../src/index.ts';
import { sampleDocument } from './sample-document.ts';

/** Shapes come back in painting order, so compare against the document sorted that way. */
function byOrder(doc: LogoDocument): LogoDocument {
  return { ...doc, shapes: [...doc.shapes].sort((a, b) => a.order - b.order) };
}

describe('model → SVG → model', () => {
  it('returns every part of the model exactly', () => {
    const doc = sampleDocument();
    const svg = documentToSvg(doc);
    const { document, warnings } = svgToDocument(svg);
    expect(warnings).toEqual([]);
    expect(document).toStrictEqual(byOrder(doc));
  });

  it('is stable: writing the read document gives the same SVG', () => {
    const svg = documentToSvg(sampleDocument());
    expect(documentToSvg(svgToDocument(svg).document)).toBe(svg);
  });

  it('keeps negative zero, tiny and long numbers', () => {
    const { document } = svgToDocument(documentToSvg(sampleDocument()));
    const petal = document.shapes.find((s) => s.id === 'petal')!;
    if (petal.geometry.kind !== 'path') throw new Error('expected a path');
    const start = petal.geometry.contours[1]!.start;
    expect(Object.is(start.x, -0)).toBe(true);
    expect(start.y).toBe(1e-7);
    const cubic = petal.geometry.contours[0]!.segments[1]!;
    if (cubic.kind !== 'cubic') throw new Error('expected a cubic');
    expect(cubic.c2).toEqual({ x: 1 / 3, y: 2 / 3 });
  });

  it('round-trips an empty document and a document with no background', () => {
    const image = { width: 2, height: 2, data: new Uint8ClampedArray([1, 2, 3, 0, 5, 6, 7, 128, 9, 10, 11, 255, 0, 0, 0, 0]) };
    const doc = createDocument(image, 'first');
    expect(svgToDocument(documentToSvg(doc)).document).toStrictEqual(doc);
  });

  it('keeps label IDs above 255 in the label map', () => {
    const doc = sampleDocument();
    const back = svgToDocument(documentToSvg(doc)).document;
    const labels = back.layers.find((l) => l.kind === 'labels');
    expect(labels?.kind === 'labels' && Math.max(...labels.data)).toBe(302);
  });

  it('writes SVG that draws without Logo Rewind: gradients in defs, shapes in painting order, each glow directly above the topmost shape it lies over', () => {
    const svg = documentToSvg(sampleDocument());
    const root = parseXml(svg);
    expect(root.attributes.get('viewBox')).toBe('0 0 400 300');
    const drawn = root.children.flatMap((c) => (c.type === 'element' && !['defs', 'metadata'].includes(c.name) ? [c] : []));
    expect(drawn.map((c) => c.attributes.get('id'))).toEqual(['bar', 'dot', 'leaf', 'petal', 'halo', 'tile', 'badge', 'unrotated-oval']);
    // The glow: a group holding its outline once per gradient, each filled with one.
    const halo = drawn.find((c) => c.attributes.get('id') === 'halo')!;
    expect(halo.name).toBe('g');
    expect(halo.attributes.get('lr:glow')).toBe('leaf petal');
    expect(halo.children.flatMap((c) => (c.type === 'element' ? [`${c.name} ${c.attributes.get('fill')}`] : []))).toEqual(['path url(#halo-paint)', 'path url(#halo-paint-2)']);
    const defs = root.children.find((c) => c.type === 'element' && c.name === 'defs');
    expect(defs?.type === 'element' && defs.children.filter((c) => c.type === 'element').length).toBe(6);
    expect(svg).toContain('fill="url(#leaf-paint)"');
    expect(svg).toContain('gradientUnits="objectBoundingBox"');
    expect(svg).toContain('transform="rotate(45 50 40)"');
  });

  it('refuses to write an invalid document', () => {
    const doc = sampleDocument();
    doc.gradients[0]!.gradient.stops.push({ offset: 1, color: { r: 0, g: 0, b: 0 }, opacity: 1 });
    expect(() => documentToSvg(doc)).toThrow(InvalidDocumentError);
  });
});

describe('ids in the SVG form', () => {
  it('gives only shapes and gradients XML ids, so layer and region names cannot capture a url(#...)', () => {
    const doc = sampleDocument();
    doc.layers[1]!.id = 'glow';
    doc.regions[0]!.id = 'sheen';
    const svg = documentToSvg(doc);
    const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    expect(ids.filter((id) => id === 'glow' || id === 'sheen')).toEqual(['glow', 'sheen']);
    expect(svgToDocument(svg).document).toStrictEqual(byOrder(doc));
  });
});

describe('documents that once failed to round-trip', () => {
  const stops = [
    { offset: 0, color: { r: 0, g: 0, b: 0 }, opacity: 1 },
    { offset: 1, color: { r: 255, g: 255, b: 255 }, opacity: 1 },
  ];
  const rect = { kind: 'rect' as const, x: 10, y: 10, width: 50, height: 40, rotation: 0 };
  const flat = { kind: 'solid' as const, color: { r: 0, g: 0, b: 0 }, opacity: 1 };
  const solid = { kind: 'solid' as const, color: { r: 1, g: 2, b: 3 }, opacity: 1 };
  const base = (): LogoDocument => ({ version: 'v', width: 100, height: 100, background: null, layers: [], gradients: [], shapes: [], regions: [] });

  function expectRoundTrip(doc: LogoDocument): void {
    expect(validateDocument(doc)).toEqual([]);
    const { document, warnings } = svgToDocument(documentToSvg(doc));
    expect(warnings).toEqual([]);
    expect(document).toStrictEqual(byOrder(doc));
  }

  it('a shared gradient named like a solid shape\'s own gradient would be (<id>-paint)', () => {
    expectRoundTrip({
      ...base(),
      gradients: [{ id: 'a-paint', gradient: { kind: 'linear', x1: 0, y1: 0, x2: 100, y2: 0, stops } }],
      shapes: [
        { id: 'a', order: 0, geometry: rect, paint: solid, flat },
        { id: 'b', order: 1, geometry: { ...rect, x: 40 }, paint: { kind: 'shared', gradientId: 'a-paint' }, flat },
      ],
      regions: [{ id: 'r', flags: ['lettering'], shapeIds: ['a'], labelIds: [] }],
    });
  });

  it('a gradient transform that is the identity', () => {
    expectRoundTrip({
      ...base(),
      shapes: [
        {
          id: 'a',
          order: 0,
          geometry: rect,
          paint: { kind: 'gradient', gradient: { kind: 'radial', cx: 0.5, cy: 0.5, r: 0.5, stops, transform: [1, 0, 0, 1, 0, 0] } },
          flat,
        },
      ],
    });
  });

  it('negative zero in opacities, stop offsets, rotations and orders', () => {
    expectRoundTrip({
      ...base(),
      shapes: [
        { id: 'a', order: -0, geometry: { ...rect, rotation: -0 }, paint: { ...solid, opacity: -0 }, flat: { ...flat, opacity: -0 } },
        {
          id: 'b',
          order: 1,
          geometry: { kind: 'ellipse', cx: 5, cy: 5, rx: 2, ry: 3, rotation: -0 },
          paint: { kind: 'gradient', gradient: { kind: 'linear', x1: -0, y1: 0, x2: 1, y2: 0, stops: [{ ...stops[0]!, offset: -0, opacity: -0 }, stops[1]!] } },
          flat,
        },
      ],
    });
  });

  it('an arc that ends where it starts is refused, since SVG drops it', () => {
    const doc: LogoDocument = {
      ...base(),
      shapes: [
        {
          id: 'a',
          order: 0,
          geometry: {
            kind: 'path',
            fillRule: 'nonzero',
            contours: [
              {
                start: { x: 10, y: 10 },
                closed: true,
                segments: [
                  { kind: 'line', to: { x: 50, y: 10 } },
                  { kind: 'arc', rx: 5, ry: 5, rotation: 0, largeArc: false, sweep: true, to: { x: 50, y: 10 } },
                  { kind: 'line', to: { x: 50, y: 50 } },
                ],
              },
            ],
          },
          paint: solid,
          flat,
        },
      ],
    };
    expect(validateDocument(doc)).toEqual(['shape a contour 0 segment 1: an arc must end away from its start point']);
    expect(() => documentToSvg(doc)).toThrow(InvalidDocumentError);
  });
});
