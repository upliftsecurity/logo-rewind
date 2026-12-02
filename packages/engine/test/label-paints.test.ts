// A label map's paints (what separation found per label): validity, and an
// exact round trip through SVG.
import { describe, expect, test } from 'vitest';
import { documentToSvg, svgToDocument, validateDocument, type LabelLayer, type LabelPaint, type LogoDocument } from '../src/index.ts';

const stops = [
  { offset: 0.1, color: { r: 10, g: 20, b: 30 }, opacity: 1 },
  { offset: 1 / 3, color: { r: 200, g: 100, b: 50 }, opacity: 1 },
  { offset: 1, color: { r: 250, g: 240, b: 230 }, opacity: 1 },
];

const paints: LabelPaint[] = [
  {
    labelId: 1,
    flat: { kind: 'solid', color: { r: 12, g: 42, b: 90 }, opacity: 1 },
    kind: 'solid',
    fit: { kind: 'solid', color: { r: 12, g: 42, b: 90 }, opacity: 1 },
    fitMean: 0.3417,
    fitP95: 0.72,
  },
  {
    labelId: 7,
    flat: { kind: 'solid', color: { r: 120, g: 110, b: 100 }, opacity: 0.5 },
    kind: 'fade',
    fit: { kind: 'linear', x1: -3.25, y1: 1e-7, x2: 140.5, y2: 99.125, stops: stops.slice(1) },
    fitMean: 0.57,
    fitP95: 1.14,
  },
  {
    labelId: 65535,
    flat: { kind: 'solid', color: { r: 1, g: 2, b: 3 }, opacity: 1 },
    kind: 'complex',
    // An oval: a circle turned and squashed by its transform.
    fit: { kind: 'radial', cx: 0, cy: 0, r: 340.25, stops, transform: [0.8775825618903728, 0.479425538604203, -0.21574149237189137, 0.39491215285066773, 190, 150] },
    fitMean: 7.05,
    fitP95: 16.21,
  },
];

function documentWith(p: LabelPaint[] | undefined): LogoDocument {
  const layer: LabelLayer = { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: 4, height: 2 }, width: 4, height: 2, data: Uint16Array.of(0, 1, 7, 65535, 0, 0, 1, 7) };
  if (p) layer.paints = p;
  return { version: 'v', width: 4, height: 2, background: { r: 254, g: 254, b: 254 }, layers: [layer], gradients: [], shapes: [], regions: [] };
}

describe('label paints', () => {
  test('are valid as separation writes them', () => {
    expect(validateDocument(documentWith(paints))).toEqual([]);
  });

  test.each([
    ['no paints', undefined],
    ['an empty list', []],
    ['solid, straight and oval fits', paints],
  ] as [string, LabelPaint[] | undefined][])('read back exactly from SVG: %s', (_, p) => {
    const doc = documentWith(p);
    const { document, warnings } = svgToDocument(documentToSvg(doc));
    expect(warnings).toEqual([]);
    expect(document).toStrictEqual(doc);
  });

  test("never become the document's gradients", () => {
    const { document } = svgToDocument(documentToSvg(documentWith(paints)));
    expect(document.gradients).toEqual([]);
    expect(document.shapes).toEqual([]);
  });

  test('list what is wrong with them', () => {
    const bad: LabelPaint[] = [
      { ...paints[0]!, labelId: 0 },
      { ...paints[0]!, labelId: 3, kind: 'glossy' as LabelPaint['kind'] },
      { ...paints[0]!, labelId: 3, fitMean: -1 },
      { ...paints[1]!, labelId: 4, fit: { ...paints[1]!.fit, stops: stops.slice(0, 1) } as LabelPaint['fit'] },
      { ...paints[1]!, labelId: 5, flat: { kind: 'solid', color: { r: 300, g: 0, b: 0 }, opacity: 1 } },
      { ...paints[0]!, labelId: 6, fit: { kind: 'solid', color: { r: 13, g: 43, b: 91 }, opacity: 1 } },
      { ...paints[0]!, labelId: 7, fit: paints[1]!.fit },
    ];
    const errors = validateDocument(documentWith(bad));
    expect(errors).toEqual([
      'layer shapes paint of label 0: label must be an integer 1-65535',
      'layer shapes paint of label 3: kind must be solid, fade or complex',
      'layer shapes paint of label 3: label has two paints',
      'layer shapes paint of label 3: fit differences must be finite and not negative',
      'layer shapes paint of label 4 fit: needs 2 or 3 stops, has 1',
      'layer shapes paint of label 5 flat colour: colour channels must be integers 0-255',
      "layer shapes paint of label 6: a solid shape's fit must be its flat colour",
      "layer shapes paint of label 7: a solid shape's fit must be its flat colour",
    ]);
  });
});
