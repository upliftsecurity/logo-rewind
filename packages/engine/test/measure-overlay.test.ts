import { describe, expect, it } from 'vitest';
import { LabelContractError, deltaE2000, measureOverlay, rgbToLab, type Geometry, type LogoDocument } from '../src/index.ts';
import { drawLabels, drawOriginal, logo, rasterizer, ring, shape, solid } from './measure-helpers.ts';

/** A thin ring around a filled circle: a thin-stroke logo. */
function ringAndDot(): LogoDocument {
  return logo(400, 400, [
    shape('ring', 1, ring(200, 200, 150, 138), solid(20, 40, 120), 1),
    shape('dot', 2, { kind: 'circle', cx: 200, cy: 200, r: 90 }, solid(230, 120, 40), 2),
  ]);
}

describe('overlay match', { timeout: 60_000 }, () => {
  it('scores an exact redraw of a thin-stroke logo as a match', async () => {
    const doc = ringAndDot();
    // A 400 px original, as phase 0's inputs are drawn, and a fine label map.
    const report = await measureOverlay({
      result: doc,
      original: await drawOriginal(doc, 400, 400),
      labels: await drawLabels(doc, 1400, 1400),
      background: doc.background,
      rasterizer,
    });
    expect(report.frame.scale * 300).toBeCloseTo(1024, 6);
    for (const s of report.shapes) expect(s.iou).toBeGreaterThanOrEqual(0.98);
    expect(report.edges.within2Share).toBeGreaterThanOrEqual(0.99);
    expect(report.edges.within4Share).toBe(1);
    // The original's edges are placed from its own 400 px pixels, each 3.4 px
    // on the frame, so a few read just over 2 px off.
    expect(report.edges.max).toBeLessThan(2.5);
    expect(report.falseEdges.share).toBe(0);
    expect(report.silhouetteIoU).toBeGreaterThan(0.99);
    expect(report.pass).toBe(true);
    // The ring is 12 units wide (41 px on the frame), too thin for IoU to be judged.
    const ringRow = report.shapes.find((s) => s.labelId === 1)!;
    expect(ringRow.thickness).toBeLessThan(100);
    expect(ringRow.iouJudged).toBe(false);
    const dotRow = report.shapes.find((s) => s.labelId === 2)!;
    expect(dotRow.iouJudged).toBe(true);
    expect(dotRow.elements).toEqual(['dot']);
  });

  it('measures a small original’s edges at 4x its size, and its colour at its own pixel size', async () => {
    const doc = ringAndDot();
    const labels = await drawLabels(doc, 1400, 1400);
    // 360 px: the logo is 270 px across, enlarged 3.8x onto the frame.
    const small = await measureOverlay({ result: doc, original: await drawOriginal(doc, 360, 360), labels, background: doc.background, rasterizer });
    expect(small.edges.enlargement).toBeCloseTo(1024 / 270, 6);
    expect(small.edges.edgePx).toBe(1);
    expect(small.edges.within2Share).toBeGreaterThanOrEqual(0.99);
    expect(small.edges.within4Share).toBe(1);
    expect(small.edges.pass).toBe(true);
    // The thin ring's colour, even though every edge of the original is blurred over 3.8 px.
    for (const s of small.shapes) expect(s.color!.p95).toBeLessThan(2);
    expect(small.pass).toBe(true);
    // 160 px: 8.5x. Edges are measured in px of a frame where it is enlarged 4x.
    const tinyOriginal = await drawOriginal(doc, 160, 160);
    const tiny = await measureOverlay({ result: doc, original: tinyOriginal, labels, background: doc.background, rasterizer });
    expect(tiny.edges.enlargement).toBeGreaterThan(8);
    expect(tiny.edges.edgePx).toBeCloseTo(tiny.edges.enlargement / 4, 6);
    expect(tiny.edges.within2Share).toBeGreaterThanOrEqual(0.99);
    expect(tiny.edges.within4Share).toBe(1);
    expect(tiny.edges.pass).toBe(true);
    expect(tiny.pass).toBe(true);
    // The dot moved by 3 units, 1.2 of the original's pixels (4.8 edge px), fails.
    const moved = structuredClone(doc);
    moved.shapes[1]!.geometry = { kind: 'circle', cx: 203, cy: 200, r: 90 };
    const off = await measureOverlay({ result: moved, original: tinyOriginal, labels, background: doc.background, rasterizer });
    expect(off.edges.within4Share).toBeLessThan(0.995);
    expect(off.edges.pass).toBe(false);
  });

  it('passes an exact redraw of stacked shapes with a fold at any enlargement', { timeout: 120_000 }, async () => {
    // One label: a square, and over it a shape filling its lower-right half.
    // That puts a hard diagonal inside the label, and the two shapes share
    // the square's right and bottom sides.
    const polygon = (...pts: [number, number][]): Geometry => ({
      kind: 'path',
      fillRule: 'nonzero',
      contours: [{ start: { x: pts[0]![0], y: pts[0]![1] }, segments: pts.slice(1).map(([x, y]) => ({ kind: 'line' as const, to: { x, y } })), closed: true }],
    });
    const doc = logo(400, 400, [
      shape('square', 1, polygon([50, 50], [350, 50], [350, 350], [50, 350]), solid(20, 40, 120), 1),
      shape('half', 2, polygon([350, 50], [350, 350], [50, 350]), solid(230, 120, 40), 1),
    ]);
    const labels = await drawLabels(doc, 1400, 1400);
    const measure = async (size: number) =>
      measureOverlay({ result: doc, original: await drawOriginal(doc, size, size), labels, background: doc.background, rasterizer });
    // 349 px: 3.91x, with the shared sides at the pixel alignment worst for them.
    const small = await measure(349);
    expect(small.edges.edgePx).toBe(1);
    expect(small.edges.insideShapes.length).toBeGreaterThan(1400);
    expect(small.edges.within2Share).toBeGreaterThanOrEqual(0.99);
    expect(small.edges.pass).toBe(true);
    expect(small.falseEdges.share).toBe(0);
    expect(small.pass).toBe(true);
    // 277 px (4.93x), where the shared sides read 82% within 2 frame px, and
    // 160 px (8.5x): measured in px of a frame where the original is enlarged 4x.
    for (const size of [277, 160]) {
      const report = await measure(size);
      expect(report.edges.edgePx).toBeGreaterThan(1);
      expect(report.edges.within2Share).toBeGreaterThanOrEqual(0.99);
      expect(report.edges.pass).toBe(true);
      expect(report.falseEdges.share).toBe(0);
      expect(report.falseEdges.pass).toBe(true);
      expect(report.pass).toBe(true);
    }
  });

  it('gives a 100 px square moved by 1 px an IoU of 0.980198 and edges 1 px off', async () => {
    // Two squares 1024 px apart end to end, so the frame is at scale 1.
    const doc = logo(1200, 1200, [
      shape('a', 1, { kind: 'rect', x: 100, y: 100, width: 100, height: 100, rotation: 0 }, solid(200, 30, 30), 1),
      shape('b', 2, { kind: 'rect', x: 1024, y: 1024, width: 100, height: 100, rotation: 0 }, solid(30, 30, 200), 2),
    ]);
    const moved = structuredClone(doc);
    moved.shapes[0]!.geometry = { kind: 'rect', x: 101, y: 100, width: 100, height: 100, rotation: 0 };
    const report = await measureOverlay({
      result: moved,
      original: await drawOriginal(doc, 1200, 1200),
      labels: await drawLabels(doc, 1200, 1200),
      background: doc.background,
      rasterizer,
    });
    expect(report.frame.scale).toBe(1);
    const a = report.shapes.find((s) => s.labelId === 1)!;
    expect(a.iou).toBeCloseTo(9900 / 10100, 6);
    expect(a.iouJudged).toBe(true);
    expect(a.iouPass).toBe(true);
    // Along the sides the moved edge is exactly 1 px off; at the corners,
    // where the original's edge line rounds, slightly more.
    expect(report.edges.p99).toBeCloseTo(1, 1);
    expect(report.edges.max).toBeLessThan(1.3);
    expect(report.edges.within2Share).toBe(1);
  });

  it('measures colour inside both outlines, shrunk by 2 px', async () => {
    const doc = ringAndDot();
    const recoloured = structuredClone(doc);
    recoloured.shapes[1]!.paint = solid(210, 130, 60);
    const report = await measureOverlay({
      result: recoloured,
      original: await drawOriginal(doc, 400, 400),
      labels: await drawLabels(doc, 1400, 1400),
      background: doc.background,
      rasterizer,
    });
    const expected = deltaE2000(...rgbToLab(230, 120, 40), ...rgbToLab(210, 130, 60));
    const dot = report.shapes.find((s) => s.labelId === 2)!;
    expect(dot.color!.mean).toBeCloseTo(expected, 1);
    expect(dot.color!.p95).toBeCloseTo(expected, 1);
    const ringRow = report.shapes.find((s) => s.labelId === 1)!;
    expect(ringRow.color!.mean).toBeLessThan(1);
  });

  it('leaves out edges where a shape fades into the background', async () => {
    // A glow: a disc whose paint fades to transparent at its rim.
    const glow = logo(400, 400, [
      shape(
        'glow',
        1,
        { kind: 'circle', cx: 200, cy: 200, r: 150 },
        {
          kind: 'gradient',
          gradient: {
            kind: 'radial',
            cx: 0.5,
            cy: 0.5,
            r: 0.5,
            stops: [
              { offset: 0, color: { r: 240, g: 120, b: 60 }, opacity: 1 },
              { offset: 1, color: { r: 240, g: 120, b: 60 }, opacity: 0 },
            ],
          },
        },
        1,
      ),
    ]);
    // The result draws the glow 10% smaller: no exact line is lost.
    const smaller = structuredClone(glow);
    smaller.shapes[0]!.geometry = { kind: 'circle', cx: 200, cy: 200, r: 135 };
    const report = await measureOverlay({
      result: smaller,
      original: await drawOriginal(glow, 400, 400),
      labels: await drawLabels(glow, 1400, 1400),
      background: glow.background,
      rasterizer,
    });
    expect(report.edges.length).toBe(0);
    expect(report.edges.pass).toBe(true);
    // Its outline is soft, but the umbrella judges IoU by size and thickness alone.
    const row = report.shapes[0]!;
    expect(row.hardOutlineShare).toBeLessThan(0.1);
    expect(row.iouJudged).toBe(true);
    expect(row.iouPass).toBe(false);
  });

  it('counts hard edges inside a shape, such as a fold in its shading', async () => {
    // One shape (one label) whose two halves differ sharply: a fold.
    const folded = logo(400, 400, [
      shape('left', 1, { kind: 'rect', x: 50, y: 100, width: 150, height: 200, rotation: 0 }, solid(90, 90, 110), 1),
      shape('right', 2, { kind: 'rect', x: 200, y: 100, width: 150, height: 200, rotation: 0 }, solid(170, 170, 190), 1),
    ]);
    const original = await drawOriginal(folded, 400, 400);
    const labels = await drawLabels(folded, 1400, 1400);
    const kept = await measureOverlay({ result: folded, original, labels, background: folded.background, rasterizer });
    // The fold is 200 units long: 200 x 1024 / 300 px on the frame.
    expect(kept.edges.insideShapes.length).toBeGreaterThan(600);
    expect(kept.edges.insideShapes.within2Share).toBe(1);
    expect(kept.edges.pass).toBe(true);
    // Drawn flat, the fold is lost.
    const flat = logo(400, 400, [shape('all', 1, { kind: 'rect', x: 50, y: 100, width: 300, height: 200, rotation: 0 }, solid(130, 130, 150), 1)]);
    const lost = await measureOverlay({ result: flat, original, labels, background: folded.background, rasterizer });
    expect(lost.edges.insideShapes.within2Share).toBe(0);
    expect(lost.edges.longestFarStretch).toBeGreaterThan(600);
    expect(lost.edges.pass).toBe(false);
  });

  it('counts a fade chopped into bands as false edges', async () => {
    // The original: a disc filled with a radial fade from dark to light.
    const fade = logo(400, 400, [
      shape(
        'disc',
        1,
        { kind: 'circle', cx: 200, cy: 200, r: 150 },
        {
          kind: 'gradient',
          gradient: {
            kind: 'radial',
            cx: 0.5,
            cy: 0.5,
            r: 0.5,
            stops: [
              { offset: 0, color: { r: 250, g: 230, b: 120 }, opacity: 1 },
              { offset: 1, color: { r: 40, g: 20, b: 120 }, opacity: 1 },
            ],
          },
        },
        1,
      ),
    ]);
    // The banded result: six flat rings, as a tracer draws a fade.
    const bands = logo(
      400,
      400,
      Array.from({ length: 6 }, (_, k) => {
        const t = k / 5;
        const mix = (a: number, b: number) => Math.round(a + (b - a) * (1 - t));
        return shape(`band-${k}`, k + 1, { kind: 'circle', cx: 200, cy: 200, r: 150 - k * 25 }, solid(mix(250, 40), mix(230, 20), 120));
      }),
    );
    const original = await drawOriginal(fade, 400, 400);
    const labels = await drawLabels(fade, 1400, 1400);
    const banded = await measureOverlay({ result: bands, original, labels, background: fade.background, rasterizer });
    const exact = await measureOverlay({ result: fade, original, labels, background: fade.background, rasterizer });
    expect(exact.falseEdges.share).toBe(0);
    expect(banded.falseEdges.share).toBeGreaterThan(1);
    expect(banded.falseEdges.pass).toBe(false);
    // Every band maps to the disc's label, and the outline still matches.
    expect(banded.shapes[0]!.elements).toHaveLength(6);
    expect(banded.edges.pass).toBe(true);
  });

  it('measures a transparent original over white and over black', async () => {
    const doc = ringAndDot();
    const clear: LogoDocument = { ...doc, background: null };
    const original = await drawOriginal(clear, 400, 400);
    expect(original.image.data[3]).toBe(0);
    const labels = await drawLabels(clear, 1400, 1400);
    const exact = await measureOverlay({ result: clear, original, labels, background: null, rasterizer });
    expect(exact.pass).toBe(true);
    expect(exact.edges.within2Share).toBeGreaterThanOrEqual(0.99);
    // Half-transparent paint looks different over white and over black; the worse counts.
    const faint = structuredClone(clear);
    faint.shapes[1]!.paint = solid(230, 120, 40, 0.8);
    const report = await measureOverlay({ result: faint, original, labels, background: null, rasterizer });
    const over = (bg: number) => {
      const mix = (c: number) => Math.round(c * 0.8 + bg * 0.2);
      return deltaE2000(...rgbToLab(230, 120, 40), ...rgbToLab(mix(230), mix(120), mix(40)));
    };
    const dot = report.shapes.find((s) => s.labelId === 2)!;
    expect(dot.color!.mean).toBeCloseTo(Math.max(over(255), over(0)), 0);
  });

  it('takes changes to its targets', async () => {
    const doc = ringAndDot();
    const input = { result: doc, original: await drawOriginal(doc, 400, 400), labels: await drawLabels(doc, 1400, 1400), background: doc.background, rasterizer };
    const standard = await measureOverlay(input);
    const changed = await measureOverlay({ ...input, targets: { IOU_MIN_THICKNESS: 0, COLOR_INSET: 0 } });
    const ringOf = (r: typeof standard) => r.shapes.find((s) => s.labelId === 1)!;
    expect(ringOf(standard).iouJudged).toBe(false);
    expect(ringOf(changed).iouJudged).toBe(true);
    // Outlines not shrunk: more pixels compared.
    expect(ringOf(changed).color!.pixels).toBeGreaterThan(ringOf(standard).color!.pixels);
    // A stricter edge line fails the exact redraw the standard one passes.
    expect(standard.edges.pass).toBe(true);
    expect((await measureOverlay({ ...input, targets: { EDGE_NEAR: 0.25 } })).edges.pass).toBe(false);
  });

  it('rejects a label map coarser than the label contract', async () => {
    const doc = ringAndDot();
    await expect(
      measureOverlay({
        result: doc,
        original: await drawOriginal(doc, 400, 400),
        labels: await drawLabels(doc, 1000, 1000),
        background: doc.background,
        rasterizer,
      }),
    ).rejects.toThrow(LabelContractError);
    await expect(
      measureOverlay({
        result: doc,
        original: await drawOriginal(doc, 400, 400),
        labels: await drawLabels(doc, 1000, 1000),
        background: doc.background,
        rasterizer,
      }),
    ).rejects.toThrow(/750 pixels across the logo's longer side; the label contract needs at least 1000/);
  });
});
