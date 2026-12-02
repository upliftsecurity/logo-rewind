// A shared gradient on a turned ellipse or rectangle (#35). Shared gradients
// sit in logo coordinates, but SVG places a userSpaceOnUse gradient in the
// coordinates of the element using it, which rotate() turns. The SVG form
// gives each such shape a copy turned back by its rotation.
import { describe, expect, it } from 'vitest';
import { NodeRasterizer } from '@logo-rewind/raster-node';
import {
  documentToSvg,
  gradientInShapeSpace,
  parseXml,
  rotation,
  svgToDocument,
  validateDocument,
  type Geometry,
  type Gradient,
  type LogoDocument,
  type RgbaImage,
  type Shape,
} from '../src/index.ts';

const rasterizer = new NodeRasterizer();
const flat = { kind: 'solid' as const, color: { r: 0, g: 0, b: 0 }, opacity: 1 };
const redToBlue: Gradient = {
  kind: 'linear',
  x1: 0,
  y1: 0,
  x2: 100,
  y2: 0,
  stops: [
    { offset: 0, color: { r: 255, g: 0, b: 0 }, opacity: 1 },
    { offset: 1, color: { r: 0, g: 0, b: 255 }, opacity: 1 },
  ],
};
const oval: Gradient = {
  kind: 'radial',
  cx: 0,
  cy: 0,
  r: 1,
  stops: [
    { offset: 0, color: { r: 255, g: 255, b: 0 }, opacity: 1 },
    { offset: 0.6, color: { r: 0, g: 160, b: 80 }, opacity: 1 },
    { offset: 1, color: { r: 0, g: 0, b: 80 }, opacity: 0.25 },
  ],
  transform: [30, 12, -8, 20, 40, 55],
};

function doc(shapes: Shape[], gradients = [{ id: 'glow', gradient: redToBlue }]): LogoDocument {
  return { version: 'v', width: 100, height: 100, background: null, layers: [], gradients, shapes, regions: [] };
}

function shape(id: string, order: number, geometry: Geometry, gradientId = 'glow'): Shape {
  return { id, order, geometry, paint: { kind: 'shared', gradientId }, flat };
}

const draw = (d: LogoDocument): Promise<RgbaImage> => rasterizer.rasterize(documentToSvg(d), 100, 100);

function pixel(img: RgbaImage, x: number, y: number): number[] {
  const i = (y * img.width + x) * 4;
  return [...img.data.subarray(i, i + 4)];
}

function maxDifference(a: RgbaImage, b: RgbaImage): number {
  let worst = 0;
  for (let i = 0; i < a.data.length; i++) worst = Math.max(worst, Math.abs(a.data[i]! - b.data[i]!));
  return worst;
}

describe('a shared gradient on a turned shape', () => {
  it('draws in logo coordinates: a square turned 90° draws as the unturned square', async () => {
    const square = { kind: 'rect' as const, x: 10, y: 10, width: 80, height: 80, rotation: 0 };
    const turned = await draw(doc([shape('a', 0, { ...square, rotation: 90 })]));
    const plain = await draw(doc([shape('a', 0, square)]));
    expect(maxDifference(turned, plain)).toBeLessThanOrEqual(1);
    // The fade runs left to right, as the gradient says, not top to bottom.
    expect(pixel(turned, 15, 50)[0]).toBeGreaterThan(200);
    expect(pixel(turned, 85, 50)[2]).toBeGreaterThan(200);
    const top = pixel(turned, 50, 15);
    const bottom = pixel(turned, 50, 85);
    expect(Math.max(...top.map((v, i) => Math.abs(v - bottom[i]!)))).toBeLessThanOrEqual(1);
  });

  it('stays continuous across a turned and an unturned shape, for a turned oval gradient too', async () => {
    // Two rects turned 90° are the same rects with width and height swapped about their centres.
    const shapes = (turn: boolean): Shape[] => [
      shape('left', 0, turn ? { kind: 'rect', x: 0, y: 30, width: 50, height: 40, rotation: 90 } : { kind: 'rect', x: 5, y: 25, width: 40, height: 50, rotation: 0 }, 'sheen'),
      shape('right', 1, { kind: 'rect', x: 50, y: 20, width: 40, height: 60, rotation: 0 }, 'sheen'),
      shape('blob', 2, turn ? { kind: 'ellipse', cx: 30, cy: 80, rx: 12, ry: 25, rotation: -90 } : { kind: 'ellipse', cx: 30, cy: 80, rx: 25, ry: 12, rotation: 0 }, 'sheen'),
    ];
    const gradients = [{ id: 'sheen', gradient: oval }];
    const turned = await draw(doc(shapes(true), gradients));
    const plain = await draw(doc(shapes(false), gradients));
    expect(maxDifference(turned, plain)).toBeLessThanOrEqual(2);
  });

  it('writes a copy turned back by the rotation, and reads it back as the shared gradient', () => {
    const d = doc([
      shape('a', 0, { kind: 'rect', x: 10, y: 10, width: 50, height: 30, rotation: 30 }),
      shape('b', 1, { kind: 'ellipse', cx: 60, cy: 60, rx: 20, ry: 10, rotation: -20 }),
      shape('c', 2, { kind: 'roundedRect', x: 20, y: 60, width: 30, height: 20, rx: 4, ry: 3, rotation: 12.5 }),
      shape('d', 3, { kind: 'circle', cx: 80, cy: 20, r: 10 }),
    ]);
    const svg = documentToSvg(d);
    const root = parseXml(svg);
    const defs = root.children.find((c) => c.type === 'element' && c.name === 'defs');
    const gradients = defs?.type === 'element' ? defs.children.flatMap((c) => (c.type === 'element' ? [c] : [])) : [];
    expect(gradients.map((g) => [g.attributes.get('id'), g.attributes.get('lr:owner'), g.attributes.get('lr:shared')])).toEqual([
      ['glow', undefined, undefined],
      ['a-paint', 'a', 'glow'],
      ['b-paint', 'b', 'glow'],
      ['c-paint', 'c', 'glow'],
    ]);
    expect(svg).toContain('fill="url(#a-paint)"');
    expect(svg).toContain('fill="url(#glow)"'); // the unturned circle uses the original
    const { document, warnings } = svgToDocument(svg);
    expect(warnings).toEqual([]);
    expect(document).toStrictEqual(d);
    expect(documentToSvg(document)).toBe(svg);
  });

  it('gives the copy another id when <shape id>-paint is taken', () => {
    const d = doc(
      [shape('b', 0, { kind: 'rect', x: 10, y: 10, width: 50, height: 30, rotation: 30 }), shape('b-paint', 1, { kind: 'circle', cx: 80, cy: 80, r: 5 })],
      [
        { id: 'glow', gradient: redToBlue },
        { id: 'b-paint-2', gradient: oval },
      ],
    );
    expect(validateDocument(d)).toEqual([]);
    const svg = documentToSvg(d);
    expect(svg).toContain('fill="url(#b-paint-3)"');
    const { document, warnings } = svgToDocument(svg);
    expect(warnings).toEqual([]);
    expect(document).toStrictEqual(d);
  });

  it('reads a copy that no longer matches its original as it draws, with a warning', async () => {
    const d = doc([shape('a', 0, { kind: 'rect', x: 10, y: 10, width: 50, height: 30, rotation: 30 })]);
    const edited = documentToSvg(d).replace(/(<linearGradient id="a-paint"[^>]*>\s*<stop[^>]*stop-color=")#ff0000/, '$1#00ff00');
    expect(edited).not.toBe(documentToSvg(d));
    const { document, warnings } = svgToDocument(edited);
    expect(warnings).toEqual(['A turned shape\'s copy of the shared gradient "glow" no longer matches it, and was read as it draws']);
    expect(document.shapes[0]!.paint).toEqual({ kind: 'shared', gradientId: 'a-paint-2' });
    expect(maxDifference(await rasterizer.rasterize(edited, 100, 100), await draw(document))).toBeLessThanOrEqual(1);
  });

  it('reads a foreign rotated ellipse on a user-space gradient where SVG draws it', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
      <defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="0">
        <stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/></linearGradient></defs>
      <ellipse cx="50" cy="50" rx="45" ry="25" transform="rotate(60 50 50)" fill="url(#g)"/></svg>`;
    const { document, warnings } = svgToDocument(svg);
    expect(warnings).toEqual([]);
    expect(document.shapes[0]!.geometry).toEqual({ kind: 'ellipse', cx: 50, cy: 50, rx: 45, ry: 25, rotation: 60 });
    // In logo coordinates the gradient is turned with the ellipse, as SVG draws it.
    expect(document.shapes[0]!.paint).toEqual({ kind: 'shared', gradientId: 'g-2' });
    expect(document.gradients.find((g) => g.id === 'g-2')!.gradient.transform).toEqual(rotation(60, 50, 50));
    expect(validateDocument(document)).toEqual([]);
    expect(maxDifference(await rasterizer.rasterize(svg, 100, 100), await draw(document))).toBeLessThanOrEqual(1);
  });

  it('gradientInShapeSpace leaves a shape that is not turned alone', () => {
    const rect = { kind: 'rect' as const, x: 0, y: 0, width: 10, height: 10, rotation: 0 };
    expect(gradientInShapeSpace(rect, redToBlue)).toBe(redToBlue);
    expect(gradientInShapeSpace({ ...rect, rotation: -0 }, redToBlue)).toBe(redToBlue);
    expect(gradientInShapeSpace({ kind: 'circle', cx: 5, cy: 5, r: 5 }, oval)).toBe(oval);
  });
});
