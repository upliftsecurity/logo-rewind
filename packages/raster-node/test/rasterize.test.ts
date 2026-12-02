import { describe, expect, it } from 'vitest';
import { NodeRasterizer, sizeSvg } from '../src/index.ts';

const svg = (body: string, size = 'width="10" height="10"') =>
  `<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 10 10">${body}</svg>`;

describe('NodeRasterizer', () => {
  const r = new NodeRasterizer();

  it('draws at the requested size, transparent where nothing is drawn', async () => {
    const img = await r.rasterize(svg('<rect x="0" y="0" width="5" height="10" fill="#ff0000"/>'), 100, 100);
    expect([img.width, img.height, img.data.length]).toEqual([100, 100, 40000]);
    const px = (x: number, y: number) => [...img.data.subarray((y * 100 + x) * 4, (y * 100 + x) * 4 + 4)];
    expect(px(10, 50)).toEqual([255, 0, 0, 255]);
    expect(px(90, 50)).toEqual([0, 0, 0, 0]);
  });

  it('returns straight alpha', async () => {
    const img = await r.rasterize(svg('<rect width="10" height="10" fill="#4080c0" fill-opacity="0.5"/>'), 4, 4);
    const [red, green, blue, alpha] = img.data;
    expect(alpha).toBeGreaterThanOrEqual(127);
    expect(alpha).toBeLessThanOrEqual(128);
    expect(Math.abs(red! - 0x40)).toBeLessThanOrEqual(1);
    expect(Math.abs(green! - 0x80)).toBeLessThanOrEqual(1);
    expect(Math.abs(blue! - 0xc0)).toBeLessThanOrEqual(1);
  });

  it('draws vectors at the target size: an edge is at most one pixel of anti-aliasing', async () => {
    const img = await r.rasterize(svg('<circle cx="5" cy="5" r="4"/>', 'width="1" height="1"'), 1000, 1000);
    let partial = 0;
    for (let x = 0; x < 1000; x++) {
      const a = img.data[(300 * 1000 + x) * 4 + 3]!;
      if (a > 0 && a < 255) partial++;
    }
    expect(partial).toBeLessThanOrEqual(2);
  });

  it('rejects bad sizes and broken SVG', async () => {
    await expect(r.rasterize(svg(''), 0, 10)).rejects.toThrow(/positive integers/);
    await expect(r.rasterize('<svg', 10, 10)).rejects.toThrow();
  });
});

describe('sizeSvg', () => {
  it('replaces or adds the root size, and nothing else', () => {
    expect(sizeSvg('<svg width="1" viewBox="0 0 1 1" height=\'2\'><rect width="3"/></svg>', 7, 8)).toBe(
      '<svg width="7" height="8" viewBox="0 0 1 1"><rect width="3"/></svg>',
    );
    expect(sizeSvg('<?xml version="1.0"?><svg viewBox="0 0 1 1"/>', 3, 4)).toBe('<?xml version="1.0"?><svg width="3" height="4" viewBox="0 0 1 1"/>');
  });
});
