import { describe, expect, test } from 'vitest';
import {
  SEPARATION_LAYERS,
  StepRegistry,
  applyToPoint,
  colorToHex,
  createDocument,
  createImage,
  documentToSvg,
  flatVersion,
  labelColor,
  parsePathData,
  separateStep,
  shapeMap,
  sourcePlacement,
  versionPicture,
  type LabelLayer,
  type LogoDocument,
  type Shape,
} from '../src/index.ts';

const opened = (): LogoDocument => createDocument(createImage(8, 6, [10, 20, 30, 255]), 'v0');

const circle: Shape = {
  id: 'dot',
  order: 0,
  geometry: { kind: 'circle', cx: 4, cy: 3, r: 2 },
  paint: { kind: 'solid', color: { r: 255, g: 0, b: 0 }, opacity: 1 },
  flat: { kind: 'solid', color: { r: 255, g: 0, b: 0 }, opacity: 1 },
};

function labels(data: number[], paints?: LabelLayer['paints']): LabelLayer {
  const layer: LabelLayer = { kind: 'labels', id: 'shapes', bounds: { x: 1, y: 1, width: 2, height: 2 }, width: 2, height: 2, data: new Uint16Array(data) };
  if (paints) layer.paints = paints;
  return layer;
}

const pixel = (data: Uint8ClampedArray, i: number) => [...data.subarray(i * 4, i * 4 + 4)];

describe('what a version shows', () => {
  test('the opened image, as it is, before there are shapes or a label map', () => {
    const doc = opened();
    const picture = versionPicture(doc);
    expect(picture).toMatchObject({ width: 8, height: 6, background: null, placement: [1, 0, 0, 1, 0, 0] });
    expect(picture.content.kind).toBe('image');
    if (picture.content.kind !== 'image') return;
    expect(picture.content.image).toBe((doc.layers[0] as { image: unknown }).image);
    expect(picture.content.bounds).toEqual({ x: 0, y: 0, width: 8, height: 6 });
  });

  test('the shape map once there is one: flat colours, and label 0 in the background colour', () => {
    const doc: LogoDocument = {
      ...opened(),
      background: { r: 250, g: 250, b: 250 },
      layers: [
        ...opened().layers,
        labels(
          [0, 1, 2, 3],
          [1, 2].map((labelId) => ({
            labelId,
            flat: { kind: 'solid' as const, color: { r: labelId, g: 100, b: 200 }, opacity: labelId === 2 ? 0.5 : 1 },
            kind: 'solid' as const,
            fit: { kind: 'solid' as const, color: { r: labelId, g: 100, b: 200 }, opacity: 1 },
            fitMean: 0,
            fitP95: 0,
          })),
        ),
      ],
    };
    const picture = versionPicture(doc);
    expect(picture.background).toEqual({ r: 250, g: 250, b: 250 });
    expect(picture.content.kind).toBe('shape-map');
    if (picture.content.kind !== 'shape-map') return;
    expect(picture.content.bounds).toEqual({ x: 1, y: 1, width: 2, height: 2 });
    // The map itself comes with it, so a viewer can tell the shapes apart, and separation's warnings (none here).
    const map = doc.layers.find((l) => l.kind === 'labels') as { width: number; height: number; data: Uint16Array };
    expect(picture.content.labels).toEqual({ width: map.width, height: map.height, data: map.data });
    expect(picture.content.warnings).toEqual([]);
    const { data } = picture.content.image;
    expect(pixel(data, 0)).toEqual([250, 250, 250, 255]);
    expect(pixel(data, 1)).toEqual([1, 100, 200, 255]);
    expect(pixel(data, 2)).toEqual([2, 100, 200, 128]);
    // Label 3 has no paint: a colour of its own.
    const c = labelColor(3);
    expect(pixel(data, 3)).toEqual([c.r, c.g, c.b, 255]);
  });

  test('a shape map without paints or a background: distinct colours, the background transparent', () => {
    const image = shapeMap(labels([0, 1, 2, 2]), null);
    expect(pixel(image.data, 0)).toEqual([0, 0, 0, 0]);
    expect(pixel(image.data, 1)).not.toEqual(pixel(image.data, 2));
    expect(pixel(image.data, 2)).toEqual(pixel(image.data, 3));
    // Neighbouring labels' colours differ clearly.
    for (let l = 1; l < 50; l++) {
      const [a, b] = [labelColor(l), labelColor(l + 1)];
      expect(Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b)).toBeGreaterThan(60);
    }
  });

  test('its shapes once it has any, as SVG without the raster layers, and how many', () => {
    const doc: LogoDocument = { ...opened(), layers: [...opened().layers, labels([0, 1, 1, 0])], shapes: [circle, { ...circle, id: 'c2', order: 1 }] };
    const picture = versionPicture(doc);
    expect(picture.content.kind).toBe('shapes');
    if (picture.content.kind !== 'shapes') return;
    expect(picture.content.count).toBe(2);
    expect(picture.content.svg).toContain('<circle');
    expect(picture.content.svg).not.toContain('lr:layer');
    expect(picture.content.svg).toContain('viewBox="0 0 8 6"');
  });

  test("its shapes' outlines back to front, turned as they draw, and the shapes of each line of lettering", () => {
    const square: Shape = { ...circle, id: 'square', order: 5, labelId: 1, geometry: { kind: 'rect', x: 3, y: 2, width: 2, height: 2, rotation: 45 } };
    const doc: LogoDocument = {
      ...opened(),
      shapes: [square, { ...circle, id: 'back', order: 2 }, { ...circle, id: 'front', order: 9, labelId: 2 }],
      regions: [
        { id: 'glow-1', flags: ['glow'], shapeIds: ['back'], labelIds: [] },
        { id: 'lettering-1', flags: ['lettering'], shapeIds: ['front', 'square'], labelIds: [1, 2] },
      ],
    };
    const picture = versionPicture(doc);
    if (picture.content.kind !== 'shapes') throw new Error('The picture should show shapes');
    const { shapes, lettering } = picture.content;
    expect(shapes.map((s) => [s.id, s.label])).toEqual([
      ['back', null],
      ['square', 1],
      ['front', 2],
    ]);
    // The circle drawn as arcs, its box exact.
    const [back] = shapes;
    expect(parsePathData(back!.d)[0]!.segments.every((s) => s.kind === 'arc')).toBe(true);
    expect(back!.box).toEqual({ x: 2, y: 1, width: 4, height: 4 });
    expect(back!.fillRule).toBe('nonzero');
    // The square turned 45 degrees about its centre (4, 3): its corners on the axes through it.
    const [outline] = parsePathData(shapes[1]!.d);
    const corners = [outline!.start, ...outline!.segments.map((s) => s.to)];
    const r = Math.SQRT2;
    for (const [x, y] of [[4, 3 - r], [4 + r, 3], [4, 3 + r], [4 - r, 3]] as const) {
      expect(corners.some((p) => Math.hypot(p.x - x, p.y - y) < 1e-9), `a corner at (${x.toFixed(3)}, ${y.toFixed(3)})`).toBe(true);
    }
    expect(shapes[1]!.box!.width).toBeCloseTo(2 * r, 9);
    expect(lettering).toEqual([['front', 'square']]);
  });

  test("a repainted version's flat version beside it, how each shape is painted and whether it has a gradient to switch to, and the shapes flagged as complex shading", () => {
    const red = { r: 220, g: 40, b: 40 };
    const fade = {
      kind: 'linear' as const,
      x1: 0,
      y1: 0,
      x2: 1,
      y2: 0,
      stops: [
        { offset: 0, color: red, opacity: 1 },
        { offset: 1, color: red, opacity: 0 },
      ],
    };
    const doc: LogoDocument = {
      ...opened(),
      shapes: [
        { ...circle, id: 'faded', order: 0, paint: { kind: 'gradient', gradient: fade }, flat: { kind: 'solid', color: red, opacity: 1 } },
        { ...circle, id: 'switched', order: 1, flat: { kind: 'solid', color: red, opacity: 1 }, paint: { kind: 'solid', color: red, opacity: 1 }, fitted: fade },
        { ...circle, id: 'plain', order: 2 },
        { ...circle, id: 'see-through', order: 3, paint: { kind: 'solid', color: circle.flat.color, opacity: 0.5 } },
      ],
      regions: [{ id: 'complex-shading', flags: ['complex-shading'], shapeIds: ['faded'], labelIds: [] }],
    };
    const picture = versionPicture(doc);
    if (picture.content.kind !== 'shapes') throw new Error('The picture should show shapes');
    const { svg, flatSvg, shapes, complexShading } = picture.content;
    expect(shapes.map((s) => [s.id, s.paint, s.hasGradient, colorToHex(s.flat)])).toEqual([
      ['faded', 'gradient', true, '#dc2828'],
      ['switched', 'flat', true, '#dc2828'],
      ['plain', 'flat', false, '#ff0000'],
      ['see-through', 'other', false, '#ff0000'],
    ]);
    expect(complexShading).toEqual(['faded']);
    // The flat version: the same shapes, each in its flat colour, and no gradient.
    expect(svg).toContain('<linearGradient');
    expect(flatSvg).not.toMatch(/Gradient/);
    expect(flatSvg).toBe(documentToSvg(flatVersion({ ...doc, layers: [], regions: [] })));
  });

  test('nothing to show for a document with no shapes, label map or opened image', () => {
    expect(versionPicture({ ...opened(), layers: [] })).toMatchObject({ placement: null, content: { kind: 'empty' } });
  });
});

describe('lining versions up on the opened image', () => {
  test('a cropped and scaled version maps back to where it came from', () => {
    // The opened image (8 × 6) cropped to x 2–6, y 1–5 and scaled up 3 times:
    // the source layer now sits at (-6, -3), 24 × 18.
    const doc = opened();
    const cropped: LogoDocument = {
      ...doc,
      width: 12,
      height: 12,
      layers: [{ ...(doc.layers[0] as LogoDocument['layers'][0]), bounds: { x: -6, y: -3, width: 24, height: 18 } }],
    };
    const m = sourcePlacement(cropped)!;
    expect(applyToPoint(m, { x: 0, y: 0 })).toEqual({ x: 2, y: 1 });
    expect(applyToPoint(m, { x: 12, y: 12 })).toEqual({ x: 6, y: 5 });
  });

  test("phase 2's separation: the shape map lines up with the shape in the opened image to within 1 px", { timeout: 120_000 }, () => {
    // A red square at x 150–349, y 80–279 on white, in a 600 × 400 image.
    const image = createImage(600, 400, [255, 255, 255, 255]);
    for (let y = 80; y < 280; y++) for (let x = 150; x < 350; x++) image.data.set([220, 30, 30, 255], (y * 600 + x) * 4);
    const { document } = new StepRegistry().register(separateStep).apply('separate', {}, createDocument(image, 'v0'), 'v1');
    const map = document.layers.find((l): l is LabelLayer => l.kind === 'labels' && l.id === SEPARATION_LAYERS.labels)!;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (!map.data[y * map.width + x]) continue;
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + 1), Math.max(y1, y + 1)];
      }
    }
    const m = sourcePlacement(document)!;
    const toOpened = (x: number, y: number) => applyToPoint(m, { x: map.bounds.x + (x * map.bounds.width) / map.width, y: map.bounds.y + (y * map.bounds.height) / map.height });
    const a = toOpened(x0, y0);
    const b = toOpened(x1, y1);
    for (const [got, want] of [[a.x, 150], [a.y, 80], [b.x, 350], [b.y, 280]] as const) expect(Math.abs(got - want)).toBeLessThanOrEqual(1);
    // Separation cropped and scaled, so this test is about something.
    expect(document.width).not.toBe(600);
  });
});
