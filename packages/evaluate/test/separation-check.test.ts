// Separation against the notes (#11): joins and drops over the shape target's
// bar fail it, smaller ones and splits are reported, shapes in the
// background's colour count as background, and a shape whose size can't be
// told counts as over the bar.
import { describe, expect, it } from 'vitest';
import { SEPARATION_LAYERS, type LogoDocument } from '@logo-rewind/engine';
import type { FixtureShape } from '@logo-rewind/fixtures';
import { checkSeparation, largestInsideDistance } from '../src/separation-check.ts';
import { WHITE, drawLabels, drawOriginal, logo, rect, ring, shape, solid } from './helpers.ts';

describe('the largest distance inside a shape', () => {
  it("is a disc's radius, and half a bar's width", () => {
    const w = 200;
    const disc = new Uint8Array(w * w);
    const bar = new Uint8Array(w * w);
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        disc[y * w + x] = Math.hypot(x + 0.5 - 100, y + 0.5 - 100) < 60 ? 1 : 0;
        bar[y * w + x] = y >= 50 && y < 90 && x >= 20 && x < 180 ? 1 : 0;
      }
    }
    expect(largestInsideDistance(disc, w, w)).toBeGreaterThan(59);
    expect(largestInsideDistance(disc, w, w)).toBeLessThan(61);
    expect(largestInsideDistance(bar, w, w)).toBe(20);
  });
});

const noted = (id: string, points: [number, number][]): FixtureShape => ({ id, paint: 'solid', description: id, points });

/**
 * The original: a red and a blue square, a white square inside the red one,
 * a small green dot, a navy ring, and a yellow band along the bottom that runs
 * off the image. The map joins the two squares, drops the dot and the band,
 * and leaves the white square as background, as separation does.
 */
async function separated(): Promise<LogoDocument> {
  const image = logo(1300, [
    shape('red', 1, rect(100, 100, 450, 450), solid(200, 30, 30)),
    shape('blue', 2, rect(650, 100, 450, 450), solid(30, 30, 200)),
    shape('white', 3, rect(250, 250, 120, 120), solid(255, 255, 255)),
    shape('dot', 4, ring(300, 800, 20, 0.001), solid(30, 160, 60)),
    shape('ring', 5, ring(800, 850, 200, 150), solid(20, 40, 120)),
    shape('band', 6, rect(0, 1180, 1300, 120), solid(240, 200, 20)),
  ]);
  const map = logo(1300, [
    shape('red', 1, rect(100, 100, 450, 450), solid(0, 0, 0), 1),
    shape('blue', 2, rect(650, 100, 450, 450), solid(0, 0, 0), 1),
    shape('ring', 3, ring(800, 850, 200, 150), solid(0, 0, 0), 2),
  ]);
  const [original, labels] = await Promise.all([drawOriginal(image), drawLabels(map)]);
  // The white square is an opening in the red one's label, as background.
  for (let y = 250; y < 370; y++) for (let x = 250; x < 370; x++) labels.data[y * 1300 + x] = 0;
  return { ...logo(1300, [], WHITE), layers: [original, { ...labels, id: SEPARATION_LAYERS.labels }] };
}

describe("separation against the notes' shapes", { timeout: 120_000 }, () => {
  it('fails shapes joined or dropped over the bar, reports smaller ones, and counts the background colour as background', async () => {
    const doc = await separated();
    const check = checkSeparation(doc, [
      noted('red', [[150, 150]]),
      noted('blue', [[700, 150]]),
      noted('white', [[300, 300]]),
      noted('dot', [[300, 800]]),
      noted('ring', [[800, 675]]),
      noted('band', [[650, 1240]]),
    ]);
    const by = Object.fromEntries(check.shapes.map((s) => [s.shape, s]));
    expect(by.red!.joinedWith).toEqual(['blue']);
    expect(by.blue!.joinedWith).toEqual(['red']);
    // 450 px squares in a logo 1,000 px across: over 2%, and over 100 px thick even round the white square in the red one.
    expect(by.red!.size!.areaShare).toBeGreaterThan(0.1);
    expect(by.red!.size!.thickness).toBeGreaterThan(200);
    expect(by.blue!.size!.thickness).toBeGreaterThan(450);
    expect([by.red!.fails, by.blue!.fails]).toEqual([true, true]);
    expect(by.white).toMatchObject({ backgroundColoured: true, joinedWith: [], droppedPoints: [], fails: false });
    // The dot is dropped, but small: reported, not failed.
    expect(by.dot!.droppedPoints).toEqual([[300, 800]]);
    expect(by.dot!.size!.thickness).toBeLessThan(100);
    expect(by.dot!.fails).toBe(false);
    expect(by.ring).toMatchObject({ labels: [2], joinedWith: [], droppedPoints: [], size: null, fails: false });
    // The band runs off the image: its size can't be told, so it counts as over the bar.
    expect(by.band!.size!.bounded).toBe(false);
    expect(by.band!.fails).toBe(true);
    expect(check.pass).toBe(false);
    expect(check.unclaimed).toEqual([]);
  });
});
