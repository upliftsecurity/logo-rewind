import { describe, expect, it } from 'vitest';
import { NodeRasterizer } from '@logo-rewind/raster-node';
import {
  applyToPoint,
  boxToLogo,
  documentToSvg,
  ownGradientFromLogoSpace,
  ownGradientToLogoSpace,
  svgToDocument,
  type Geometry,
  type Gradient,
  type LogoDocument,
} from '../src/index.ts';

// Phase 0's fit for Kansei's leaf: a circular fade of radius 552.6 px on a
// shape whose box is 350 × 259 px.
const leaf: Geometry = { kind: 'rect', x: 100, y: 50, width: 350, height: 259, rotation: 0 };
const fade: Gradient = {
  kind: 'radial',
  cx: 100,
  cy: 309,
  r: 552.6,
  stops: [
    { offset: 0, color: { r: 0, g: 0, b: 0 }, opacity: 1 },
    { offset: 1, color: { r: 255, g: 255, b: 255 }, opacity: 1 },
  ],
};

describe('own gradients', () => {
  it('express a circular fade on a shape that is not square', () => {
    const own = ownGradientFromLogoSpace(leaf, fade);
    expect(own.transform).toBeDefined();
    const back = ownGradientToLogoSpace(leaf, own);
    // Back in logo space the transform is the identity (to rounding, or dropped when exact).
    const t = back.transform ?? [1, 0, 0, 1, 0, 0];
    [1, 0, 0, 1, 0, 0].forEach((v, i) => expect(t[i]).toBeCloseTo(v, 9));
  });

  it('follow the shape\'s rotation', () => {
    const turned: Geometry = { ...leaf, rotation: 90 } as Geometry;
    const m = boxToLogo(turned);
    // The box's top-left corner (0,0) lands where the rotated rectangle's top-left went.
    const p = applyToPoint(m, { x: 0, y: 0 });
    expect(p.x).toBeCloseTo(275 + 129.5, 9);
    expect(p.y).toBeCloseTo(179.5 - 175, 9);
  });

  it('render circular: equal colour at equal distance from the centre', async () => {
    const doc: LogoDocument = {
      version: 'v',
      width: 500,
      height: 400,
      background: null,
      layers: [],
      gradients: [],
      shapes: [
        {
          id: 'leaf',
          order: 0,
          geometry: leaf,
          paint: { kind: 'gradient', gradient: ownGradientFromLogoSpace(leaf, fade) },
          flat: { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 },
        },
      ],
      regions: [],
    };
    const svg = documentToSvg(doc);
    expect(svgToDocument(svg).document).toStrictEqual(doc);
    const img = await new NodeRasterizer().rasterize(svg, 500, 400);
    const grey = (x: number, y: number) => img.data[(y * 500 + x) * 4]!;
    // Points 300 px from the centre (100, 309): straight right, and up at 45°.
    const d = 300 / Math.SQRT2;
    const right = grey(400, 309 - 1);
    const diagonal = grey(Math.round(100 + d), Math.round(309 - d));
    const up = grey(100 + 1, 309 - 255);
    expect(Math.abs(right - diagonal)).toBeLessThanOrEqual(2);
    // 255 px up is nearer the centre than 300 px across, so it is darker.
    expect(up).toBeLessThan(right);
    expect(right).toBeCloseTo(Math.round((300 / 552.6) * 255), -1);
  });
});
