// The seam measures (#6) on a hand-made pair of shapes sharing a boundary:
// cut at it they leave a line of background, inside the logo and at tab
// sizes; the lower one carried on under the upper leaves none. At tab sizes
// the measure also splits into the gaps and the darkening it nets.
import { describe, expect, it } from 'vitest';
import { seamsAlongBoundaries, seamsInside, type LabelLayer, type LogoDocument } from '../src/index.ts';
import { logo, rasterizer, shape, solid } from './measure-helpers.ts';

const SIZE = 1024;

/** Two squares side by side, sharing the edge x = 512: 1 on the left, 2 on the right. */
const labels: LabelLayer = (() => {
  const data = new Uint16Array(SIZE * SIZE);
  for (let y = 300; y < 700; y++) for (let x = 100; x < 900; x++) data[y * SIZE + x] = x < 512 ? 1 : 2;
  return { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: SIZE, height: SIZE }, width: SIZE, height: SIZE, data };
})();

/** The left square reaching `under` px past the shared edge, under the right one. */
const pair = (under: number): LogoDocument =>
  logo(SIZE, SIZE, [
    shape('left', 1, { kind: 'rect', x: 100, y: 300, width: 412 + under, height: 400, rotation: 0 }, solid(200, 40, 40), 1),
    shape('right', 2, { kind: 'rect', x: 512, y: 300, width: 388, height: 400, rotation: 0 }, solid(40, 40, 200), 2),
  ]);
const cut = pair(0);
const stacked = pair(40);

describe('seams', { timeout: 60_000 }, () => {
  it('finds the line of background inside the logo where two shapes only meet, and none where one carries on under the other', async () => {
    const a = await seamsInside(cut, labels, 512, rasterizer);
    expect(a.judged).toBeGreaterThan(1000);
    expect(a.worst).toBeGreaterThan(0.15);
    const b = await seamsInside(stacked, labels, 512, rasterizer, cut);
    expect(b.judged).toBe(a.judged);
    expect(b.worst).toBeLessThanOrEqual(0.01);
  });

  it('reports the pixels near where three regions meet apart', async () => {
    // The shared edge meets the background at (512, 300) and (512, 700).
    const a = await seamsInside(cut, labels, 2048, rasterizer);
    expect(a.nearJunctions).toBeGreaterThan(0);
    expect(a.worstNearJunctions).toBeGreaterThan(0.15);
    // The rest of the shared edge, further than SEAMS.JUNCTION from its ends, is still judged: about 6 px at each end of 400.
    expect(a.worst).toBeGreaterThan(0.15);
    expect(a.nearJunctions).toBeLessThan(a.judged / 20);
  });

  it('finds the line of background at tab sizes, and next to none where one shape carries on under the other', async () => {
    const a = (await seamsAlongBoundaries(cut, labels, 16, rasterizer, { placements: 32 }))!;
    expect(a.sites).toBe(400);
    expect(a.mean).toBeLessThan(-0.05);
    const b = (await seamsAlongBoundaries(stacked, labels, 16, rasterizer, { placements: 32 }))!;
    expect(Math.abs(b.mean)).toBeLessThan(Math.abs(a.mean) / 5);
  });

  it('splits that share into the gaps and the darkening it nets: cut, all gap; carried on under, next to no gap, and darker where the two meet the outline', async () => {
    const a = (await seamsAlongBoundaries(cut, labels, 16, rasterizer, { placements: 32 }))!;
    expect(a.gaps).toBeGreaterThan(0.05);
    expect(a.darkening).toBe(0);
    expect(a.darkening - a.gaps).toBeCloseTo(a.mean, 12);
    const b = (await seamsAlongBoundaries(stacked, labels, 16, rasterizer, { placements: 32 }))!;
    expect(b.gaps).toBeLessThan(a.gaps / 20);
    expect(b.darkening).toBeGreaterThan(b.gaps);
    expect(b.darkening - b.gaps).toBeCloseTo(b.mean, 12);
  });

  it('reads only how covered each pixel is: shapes in an opaque gradient measure as in a solid colour, and a see-through paint lets the background show', async () => {
    const stops = [
      { offset: 0, color: { r: 250, g: 240, b: 10 }, opacity: 1 },
      { offset: 1, color: { r: 10, g: 30, b: 200 }, opacity: 1 },
    ];
    const graded: LogoDocument = { ...cut, shapes: cut.shapes.map((s) => ({ ...s, paint: { kind: 'gradient', gradient: { kind: 'linear', x1: 0, y1: 0, x2: 1, y2: 1, stops } } })) };
    expect(await seamsAlongBoundaries(graded, labels, 16, rasterizer, { placements: 32 })).toEqual(await seamsAlongBoundaries(cut, labels, 16, rasterizer, { placements: 32 }));
    expect(await seamsInside(graded, labels, 512, rasterizer)).toEqual(await seamsInside(cut, labels, 512, rasterizer));
    // The right square half see-through: half the background shows inside it.
    const faint: LogoDocument = { ...cut, shapes: cut.shapes.map((s) => (s.id === 'right' ? { ...s, paint: solid(40, 40, 200, 0.5) } : s)) };
    expect((await seamsInside(faint, labels, 512, rasterizer)).worst).toBeGreaterThan(0.45);
  });

  it('has nothing to measure along shared boundaries where no two shapes touch', async () => {
    const one: LabelLayer = { ...labels, data: labels.data.map((l) => (l ? 1 : 0)) };
    expect(await seamsAlongBoundaries(logo(SIZE, SIZE, [cut.shapes[0]!]), one, 16, rasterizer, { placements: 4 })).toBeNull();
  });
});
