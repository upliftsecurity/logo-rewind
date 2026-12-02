import { describe, expect, it } from 'vitest';
import {
  InvalidDocumentError,
  createDocument,
  documentToSvg,
  parseXml,
  svgToDocument,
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

  it('writes SVG that draws without Logo Rewind: gradients in defs, shapes in painting order', () => {
    const svg = documentToSvg(sampleDocument());
    const root = parseXml(svg);
    expect(root.attributes.get('viewBox')).toBe('0 0 400 300');
    const drawn = root.children.flatMap((c) => (c.type === 'element' && !['defs', 'metadata'].includes(c.name) ? [c] : []));
    expect(drawn.map((c) => c.attributes.get('id'))).toEqual(['bar', 'dot', 'leaf', 'petal', 'tile', 'badge', 'unrotated-oval']);
    const defs = root.children.find((c) => c.type === 'element' && c.name === 'defs');
    expect(defs?.type === 'element' && defs.children.filter((c) => c.type === 'element').length).toBe(4);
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
