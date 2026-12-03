// Painting by hand (#13) on hand-made documents: switching shapes between
// solid and their fitted gradients, changing their flat colours, the fitted
// gradient a solid shape keeps in the model and its SVG form, and the steps.
import { describe, expect, it } from 'vitest';
import {
  PaintByHandError,
  StepRegistry,
  chooseGradient,
  documentToSvg,
  flatVersion,
  paintGradient,
  paintGradientStep,
  paintSolid,
  paintSolidStep,
  setFlatColor,
  setFlatColorStep,
  svgToDocument,
  validateDocument,
  type Color,
  type FitResult,
  type Gradient,
  type LogoDocument,
  type PaintFit,
  type Shape,
  type SolidPaint,
} from '../src/index.ts';

const RED: Color = { r: 220, g: 40, b: 40 };
const BLUE: Color = { r: 40, g: 60, b: 200 };
const GREEN: Color = { r: 40, g: 160, b: 60 };
const solid = (color: Color, opacity = 1): SolidPaint => ({ kind: 'solid', color, opacity });
/** A fade from `color` to transparent, left to right across the shape's box. */
const fade = (color: Color): Gradient => ({
  kind: 'linear',
  x1: 0,
  y1: 0,
  x2: 1,
  y2: 0,
  stops: [
    { offset: 0, color, opacity: 1 },
    { offset: 1, color, opacity: 0 },
  ],
});

/**
 * Three shapes: 1 painted with its own gradient; 2 painted solid at its
 * repainted opacity, keeping a fitted gradient, and turned; 3 solid in its
 * flat colour, with no gradient to switch to.
 */
function doc(): LogoDocument {
  const shapes: Shape[] = [
    { id: 'shape-1', order: 1, geometry: { kind: 'rect', x: 10, y: 10, width: 40, height: 40, rotation: 0 }, paint: { kind: 'gradient', gradient: fade(RED) }, flat: solid(RED), labelId: 1 },
    { id: 'shape-2', order: 2, geometry: { kind: 'rect', x: 60, y: 10, width: 50, height: 40, rotation: 20 }, paint: solid(BLUE, 0.8), flat: solid(BLUE), fitted: fade(BLUE), labelId: 2 },
    { id: 'shape-3', order: 3, geometry: { kind: 'circle', cx: 130, cy: 30, r: 8 }, paint: solid(GREEN), flat: solid(GREEN), labelId: 3 },
  ];
  return { version: 'repainted', width: 140, height: 60, background: { r: 255, g: 255, b: 255 }, layers: [], gradients: [], shapes, regions: [] };
}
const shape = (d: LogoDocument, id: string) => d.shapes.find((s) => s.id === id)!;

describe('switching a shape between solid and its gradient', () => {
  it('paints a shape solid in its flat colour, keeping its own gradient to switch back to, which gives back the shape it was', () => {
    const input = doc();
    const solidDoc = paintSolid(input, ['shape-1']);
    expect(validateDocument(solidDoc)).toEqual([]);
    expect(shape(solidDoc, 'shape-1').paint).toEqual(solid(RED));
    expect(shape(solidDoc, 'shape-1').fitted).toEqual(fade(RED));
    const back = paintGradient(solidDoc, ['shape-1']);
    expect(validateDocument(back)).toEqual([]);
    expect(back).toEqual(input);
  });

  it('paints a shape solid at its own opacity in its flat colour, keeping its fitted gradient, and switches it to that gradient', () => {
    const solidDoc = paintSolid(doc(), ['shape-2']);
    expect(shape(solidDoc, 'shape-2').paint).toEqual(solid(BLUE));
    expect(shape(solidDoc, 'shape-2').fitted).toEqual(fade(BLUE));
    const gradientDoc = paintGradient(solidDoc, ['shape-2']);
    expect(validateDocument(gradientDoc)).toEqual([]);
    expect(shape(gradientDoc, 'shape-2').paint).toEqual({ kind: 'gradient', gradient: fade(BLUE) });
    expect('fitted' in shape(gradientDoc, 'shape-2')).toBe(false);
  });

  it('changes only the shapes named, leaves its input alone, and skips shapes already as asked', () => {
    const input = doc();
    const before = structuredClone(input);
    const out = paintSolid(input, ['shape-1', 'shape-3']);
    expect(input).toEqual(before);
    expect(out.shapes[1]).toBe(input.shapes[1]);
    expect(out.shapes[2]).toBe(input.shapes[2]);
    expect(paintGradient(input, ['shape-1', 'shape-2']).shapes[0]).toBe(input.shapes[0]);
  });

  it('says when there is nothing to switch, or no gradient to switch to', () => {
    expect(() => paintSolid(doc(), ['shape-3'])).toThrow(new PaintByHandError('That shape is already solid in its flat colour.'));
    expect(() => paintSolid(paintSolid(doc(), ['shape-1', 'shape-2']), ['shape-1', 'shape-2'])).toThrow('Those shapes are already solid in their flat colours.');
    expect(() => paintGradient(doc(), ['shape-1'])).toThrow('That shape is already painted with its gradient.');
    expect(() => paintGradient(doc(), ['shape-2', 'shape-3'])).toThrow('Shape 3 has no gradient to switch to.');
    expect(() => paintSolid(doc(), [])).toThrow('Choose one or more shapes to paint solid.');
    expect(() => paintGradient(doc(), ['shape-9'])).toThrow('This version has no shape shape-9.');
  });
});

describe("changing a shape's flat colour", () => {
  it('changes the flat colour, keeping its opacity; a shape painted solid takes it too, at its own opacity, and one painted with a gradient keeps it', () => {
    const input = doc();
    const out = setFlatColor(input, ['shape-1', 'shape-2'], '#12AB34');
    const c = { r: 0x12, g: 0xab, b: 0x34 };
    expect(validateDocument(out)).toEqual([]);
    expect(shape(out, 'shape-1').flat).toEqual(solid(c));
    expect(shape(out, 'shape-1').paint).toBe(input.shapes[0]!.paint);
    expect(shape(out, 'shape-2').flat).toEqual(solid(c));
    expect(shape(out, 'shape-2').paint).toEqual(solid(c, 0.8));
    expect(shape(out, 'shape-2').fitted).toBe(input.shapes[1]!.fitted);
    expect(out.shapes[2]).toBe(input.shapes[2]);
    // Painted solid afterwards, it is painted in the new colour.
    expect(shape(paintSolid(out, ['shape-1']), 'shape-1').paint).toEqual(solid(c));
  });

  it('wants a colour as #rrggbb, and says when the shapes already have it', () => {
    expect(() => setFlatColor(doc(), ['shape-1'], 'red')).toThrow('Give the colour as #rrggbb, not "red".');
    expect(() => setFlatColor(doc(), ['shape-1'], '#12345')).toThrow(PaintByHandError);
    expect(() => setFlatColor(doc(), ['shape-3'], '#28a03c')).toThrow('That shape’s flat colour is already #28a03c.');
    expect(() => setFlatColor(doc(), [], '#000000')).toThrow('Choose one or more shapes to recolour.');
  });
});

describe('painting by hand as steps', () => {
  const steps = new StepRegistry().register(paintSolidStep).register(paintGradientStep).register(setFlatColorStep);

  it('replays each step, also through JSON, and labels it with the shapes it painted', () => {
    const input = doc();
    const labels: string[] = [];
    const solidDoc = steps.apply('paint-solid', { shapes: ['shape-1'] }, input, 'v1');
    const gradientDoc = steps.apply('paint-gradient', { shapes: ['shape-1', 'shape-2'] }, solidDoc.document, 'v2');
    const recoloured = steps.apply('set-flat-color', { shapes: ['shape-3'], color: '#FFAA00' }, gradientDoc.document, 'v3');
    for (const [out, from] of [[solidDoc, input], [gradientDoc, solidDoc.document], [recoloured, gradientDoc.document]] as const) {
      expect(steps.replay(JSON.parse(JSON.stringify(out.step)), from)).toEqual(out.document);
      labels.push(steps.label(out.step.kind, out.step.params, out.document));
    }
    expect(labels).toEqual(['Painted shape 1 solid', 'Painted shapes 1 and 2 with their gradients', 'Set the flat colour of shape 3 to #ffaa00']);
    expect(steps.label('paint-gradient', { shapes: ['shape-2'] }, gradientDoc.document)).toBe('Painted shape 2 with its gradient');
    expect(recoloured.document.shapes[0]!.paint).toEqual({ kind: 'gradient', gradient: fade(RED) });
  });
});

describe('the fitted gradient a solid shape keeps', () => {
  it('reads back exactly from the SVG form, where its own gradient would be, unused by its fill, turned shape and all', () => {
    for (const d of [doc(), paintSolid(doc(), ['shape-1', 'shape-2'])]) {
      const svg = documentToSvg(d);
      const { document, warnings } = svgToDocument(svg);
      expect(warnings).toEqual([]);
      expect(document).toEqual(d);
    }
    const svg = documentToSvg(doc());
    expect(svg).toContain('<linearGradient id="shape-2-paint" gradientUnits="objectBoundingBox" lr:owner="shape-2"');
    expect(svg).toMatch(/<rect id="shape-2"[^>]*fill="#283cc8"/);
  });

  it('keeps a turned shape on a shared gradient clear of it in the SVG form', () => {
    const d = doc();
    d.gradients.push({ id: 'glow', gradient: { kind: 'radial', cx: 80, cy: 30, r: 40, stops: fade(GREEN).stops } });
    d.shapes[1] = { ...d.shapes[1]!, paint: { kind: 'shared', gradientId: 'glow' } };
    expect(validateDocument(d)).toEqual([]);
    const svg = documentToSvg(d);
    expect(svg).toContain('id="shape-2-paint-2"');
    const { document, warnings } = svgToDocument(svg);
    expect(warnings).toEqual([]);
    expect(document).toEqual(d);
  });

  it('is a valid gradient, on a shape not painted with its own, whose id no other claims', () => {
    const d = doc();
    expect(validateDocument({ ...d, shapes: [{ ...d.shapes[0]!, fitted: fade(RED) }] })).toEqual(['shape shape-1: a shape painted with its own gradient keeps no fitted one']);
    expect(validateDocument({ ...d, shapes: [{ ...d.shapes[2]!, fitted: { ...fade(RED), stops: [] } }] })).toEqual(['shape shape-3 fitted gradient: needs 2 or 3 stops, has 0']);
    expect(validateDocument({ ...d, gradients: [{ id: 'shape-2-paint', gradient: fade(RED) }] })).toEqual(['shape shape-2 fitted gradient: id "shape-2-paint" is used twice']);
  });

  it('is left out of the flat version', () => {
    const flat = flatVersion(doc());
    expect(flat.shapes.map((s) => 'fitted' in s)).toEqual([false, false, false]);
    expect(validateDocument(flat)).toEqual([]);
  });
});

/** A candidate with a fill of n colours (1: the flat colour). */
function candidate(name: string, colours: number, mean: number, p95: number): FitResult['candidates'][number] {
  const stop = { offset: 0, color: { r: 0, g: 0, b: 0 }, opacity: 1 };
  const fit: PaintFit = colours === 1 ? { kind: 'solid', color: stop.color, opacity: 1 } : { kind: 'linear', x1: 0, y1: 0, x2: 1, y2: 0, stops: Array(colours).fill(stop) };
  return { name, fit, mean, p95 };
}

describe('the gradient repainting keeps for a shape it paints solid', () => {
  it('is the simplest gradient that meets the colour target, the lowest 95th percentile among those as simple', () => {
    expect(chooseGradient([candidate('flat', 1, 2.5, 6), candidate('oval3', 3, 1.6, 3), candidate('linear2', 2, 1.9, 4.5), candidate('radial2', 2, 2, 4)])?.name).toBe('radial2');
  });

  it('is the closest gradient when none meets the target, never the flat colour', () => {
    expect(chooseGradient([candidate('flat', 1, 4, 8), candidate('linear2', 2, 5.4, 11), candidate('oval3', 3, 6, 10.5)])?.name).toBe('oval3');
    expect(chooseGradient([candidate('flat', 1, 4, 8)])).toBeUndefined();
  });
});
