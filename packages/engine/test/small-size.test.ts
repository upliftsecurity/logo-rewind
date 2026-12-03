// The small-size check's parts (docs/SMALL-SIZES.md): framing, the
// background and the cut-out, the distance transform, thin parts and gaps of
// known width, the rules that keep a part from warning, and contrast.
import { describe, expect, it, vi } from 'vitest';
import {
  SmallSizeChecker,
  TAB_BACKGROUND_DARK,
  TAB_BACKGROUND_LIGHT,
  backgroundColor,
  checkSmallSizes,
  compositeOver,
  flatVersion,
  iconFrame,
  validateDocument,
  type Bounds,
  type Color,
  type Gradient,
  type LogoDocument,
  type Paint,
} from '../src/index.ts';
import { contentDocument, framingDocument, hasBackgroundLike, maskDocument, isBackgroundLike } from '../src/small/backdrop.ts';
import { components, squaredDistance } from '../src/small/distance.ts';
import { octagon } from '../src/small/morphology.ts';
import { renderCutOut } from '../src/small/render.ts';
import { viewSvg } from '../src/measure/render.ts';
import { BLACK, Layout, UNITS, WHITE, check, grey, solidPaint, warningsIn } from './small-size-helpers.ts';
import { rasterizer } from './measure-helpers.ts';

// Each check draws the logo several times: a second or two alone, far more on
// a busy machine, so no test here is held to vitest's 5 s default.
vi.setConfig({ testTimeout: 60_000 });

describe('shared constants', () => {
  it('are the tab backgrounds phase 8 uses', () => {
    expect(TAB_BACKGROUND_LIGHT).toBe('#ffffff');
    expect(TAB_BACKGROUND_DARK).toBe('#42414d');
  });
});

describe('the flat version', () => {
  it('paints every shape its flat colour and drops gradients', () => {
    const L = new Layout(16);
    const fade = L.gradient('g', { kind: 'linear', x1: 0, y1: 0, x2: 8, y2: 0, stops: [{ offset: 0, color: BLACK, opacity: 1 }, { offset: 1, color: WHITE, opacity: 1 }] });
    L.rect(2, 2, 8, 8, fade, 0, solidPaint(grey(90), 0.8));
    const flat = flatVersion(L.document());
    expect(flat.gradients).toEqual([]);
    expect(flat.shapes.every((s) => s.paint.kind === 'solid')).toBe(true);
    expect(flat.shapes.at(-1)!.paint).toEqual(solidPaint(grey(90), 0.8));
  });
});

describe('the background colour', () => {
  it("is the document's when it has one", () => {
    expect(backgroundColor(new Layout(16).document(grey(250)))).toEqual(grey(250));
  });

  it('is a bottom shape covering the whole drawing (a backdrop), painted solid and opaque', () => {
    const L = new Layout(16);
    L.rect(0, 0, 16, 16, solidPaint({ r: 249, g: 247, b: 249 }));
    L.rect(4, 4, 8, 8);
    const doc = L.document();
    // The backdrop goes to the bottom.
    doc.shapes.at(-2)!.order = 0;
    expect(backgroundColor(doc)).toEqual({ r: 249, g: 247, b: 249 });
  });

  it('is none when the bottom shape leaves part of the drawing out, or is see-through', () => {
    const L = new Layout(16);
    L.rect(0, 0, 10, 16, solidPaint(grey(250)));
    L.rect(4, 4, 8, 8);
    const doc = L.document();
    doc.shapes.at(-2)!.order = 0;
    expect(backgroundColor(doc)).toBeNull();
    doc.shapes.at(-2)!.geometry = { kind: 'rect', x: 0, y: 0, width: UNITS, height: UNITS, rotation: 0 };
    doc.shapes.at(-2)!.paint = solidPaint(grey(250), 0.9);
    expect(backgroundColor(doc)).toBeNull();
  });
});

describe('framing', () => {
  it("is phase 8's tab frame of the logo without the shapes that draw only background", () => {
    const L = new Layout(16);
    L.rect(-4, -2, 24, 20, solidPaint(grey(250))); // a backdrop larger than the logo
    L.rect(3, 5, 6, 4);
    L.rect(5, 6, 1, 1, solidPaint(grey(251))); // a hole painted in the background colour
    const doc = L.document();
    doc.shapes = doc.shapes.filter((s) => !s.id.startsWith('corner'));
    doc.shapes.find((s) => s.order === 10)!.order = 0;
    const bg = backgroundColor(doc)!;
    const framed = iconFrame(framingDocument(doc, bg), 16, 'tab')!.viewBox;
    const u = UNITS / 16;
    // The logo box is 6 × 4 target px at 3, 5: squared on its longer side, centred.
    expect(framed).toEqual({ x: 3 * u, y: 5 * u - 1 * u, width: 6 * u, height: 6 * u });
  });
});

/** A document drawn over `area` with its background-like colours set to `x`, over `x`: what the cut-out over x must equal. */
async function reference(doc: LogoDocument, bg: Color, x: Color, side: number, area: Bounds = { x: 0, y: 0, width: UNITS, height: UNITS }): Promise<Uint8ClampedArray> {
  const set = (c: Color) => (isBackgroundLike(c, bg) ? x : c);
  const stops = (g: Gradient): Gradient => ({ ...g, stops: g.stops.map((s) => ({ ...s, color: set(s.color) })) });
  const paint = (p: Paint): Paint => (p.kind === 'solid' ? { ...p, color: set(p.color) } : p.kind === 'gradient' ? { ...p, gradient: stops(p.gradient) } : p);
  const recoloured: LogoDocument = {
    ...doc,
    gradients: doc.gradients.map((g) => ({ ...g, gradient: stops(g.gradient) })),
    shapes: doc.shapes.map((s) => ({ ...s, paint: paint(s.paint) })),
  };
  return compositeOver(await rasterizer.rasterize(viewSvg(recoloured, area), side, side), x).data;
}

describe('the cut-out', () => {
  const BG: Color = { r: 250, g: 248, b: 245 };
  const NEAR_BG: Color = { r: 249, g: 248, b: 246 };
  const INK: Color = { r: 40, g: 30, b: 120 };
  const cases: Array<[string, (L: Layout) => void]> = [
    [
      'holes painted in the background colour, on a backdrop',
      (L) => {
        L.rect(0, 0, 16, 16, solidPaint(BG));
        L.rect(2, 2, 12, 12, solidPaint(INK));
        L.circle(8, 8, 3, solidPaint(NEAR_BG));
      },
    ],
    ['a shape at opacity 0.5', (L) => L.rect(2, 2, 12, 12, solidPaint(INK, 0.5))],
    [
      'a background-like shape at 0.5 over a logo shape',
      (L) => {
        L.rect(2, 2, 12, 12, solidPaint(INK));
        L.rect(5, 5, 6, 6, solidPaint(NEAR_BG, 0.5));
      },
    ],
    [
      'a gradient fading to transparent',
      (L) => {
        const fade = L.gradient('to-clear', { kind: 'radial', cx: 8, cy: 8, r: 6, stops: [{ offset: 0, color: INK, opacity: 1 }, { offset: 1, color: INK, opacity: 0 }] });
        L.rect(1, 1, 14, 14, fade, 0, solidPaint(INK, 0.6));
      },
    ],
    [
      'a gradient fading to the background colour',
      (L) => {
        const fade = L.gradient('to-bg', { kind: 'linear', x1: 2, y1: 0, x2: 14, y2: 0, stops: [{ offset: 0, color: INK, opacity: 1 }, { offset: 0.5, color: { r: 200, g: 60, b: 90 }, opacity: 0.7 }, { offset: 1, color: NEAR_BG, opacity: 1 }] });
        L.rect(1, 1, 14, 14, fade, 0, solidPaint(INK));
      },
    ],
  ];
  for (const [name, build] of cases) {
    for (const flat of [false, true]) {
      it(`over any backdrop, equals the drawing with background-like colours set to it: ${name}${flat ? ', flat version' : ''}`, async () => {
        const L = new Layout(16);
        build(L);
        const base = L.document(BG);
        const doc = flat ? flatVersion(base) : base;
        const side = 48;
        const area = { x: 0, y: 0, width: UNITS, height: UNITS };
        const docs = hasBackgroundLike(doc, BG) ? { content: contentDocument(doc, BG), mask: maskDocument(doc, BG), background: BG } : { content: doc, mask: null, background: BG };
        const cut = await renderCutOut(rasterizer, docs, area, side, side);
        for (const x of [{ r: 255, g: 0, b: 0 }, { r: 0, g: 160, b: 255 }]) {
          const want = await reference(doc, BG, x, side);
          const got = compositeOver(cut.image, x).data;
          let worst = 0;
          for (let i = 0; i < got.length; i++) if (i % 4 !== 3) worst = Math.max(worst, Math.abs(got[i]! - want[i]!));
          expect(worst).toBeLessThanOrEqual(2);
        }
      });
    }
  }

  /**
   * On a backdrop, a glow over a bottom shape and a top one, with a shape
   * between them that it is drawn above, and a speck in its corner so the
   * tiles below each hold only part of it.
   */
  function glowing(): LogoDocument {
    const L = new Layout(16);
    L.rect(0, 0, 16, 16, solidPaint(BG));
    const bottom = L.rect(1, 1, 8, 8, solidPaint(INK));
    L.rect(5, 5, 6, 6, solidPaint({ r: 30, g: 140, b: 60 }));
    const top = L.rect(12, 12, 3, 3, solidPaint(INK));
    L.gradient('halo-paint', { kind: 'radial', cx: 8, cy: 8, r: 9, stops: [{ offset: 0, color: { r: 250, g: 200, b: 40 }, opacity: 0.8 }, { offset: 1, color: { r: 250, g: 200, b: 40 }, opacity: 0 }] });
    const doc = L.document(BG);
    const u = UNITS / 16;
    doc.glows = [{ id: 'halo', shapeIds: [bottom.id, top.id], geometry: { kind: 'rect', x: u, y: u, width: 14 * u, height: 14 * u, rotation: 0 }, gradientIds: ['halo-paint'] }];
    return doc;
  }

  for (const flat of [false, true]) {
    it(`over a tile holding only some of a glow's shapes, draws the glow as the whole logo does${flat ? ', flat version (no glow)' : ''}`, async () => {
      const doc = flat ? flatVersion(glowing()) : glowing();
      expect(validateDocument(doc)).toEqual([]);
      const docs = { content: contentDocument(doc, BG), mask: maskDocument(doc, BG), background: BG };
      const u = UNITS / 16;
      // The bottom shape and the one between: not the top shape, nor the glow's far corner.
      for (const area of [{ x: 0, y: 0, width: 10 * u, height: 10 * u }, { x: 4 * u, y: 4 * u, width: 6 * u, height: 6 * u }]) {
        const side = 48;
        const cut = await renderCutOut(rasterizer, docs, area, side, side);
        for (const x of [{ r: 255, g: 0, b: 0 }, { r: 0, g: 160, b: 255 }]) {
          const want = await reference(doc, BG, x, side, area);
          const got = compositeOver(cut.image, x).data;
          let worst = 0;
          for (let i = 0; i < got.length; i++) if (i % 4 !== 3) worst = Math.max(worst, Math.abs(got[i]! - want[i]!));
          expect(worst, `area at ${area.x / u}, ${area.y / u}`).toBeLessThanOrEqual(2);
        }
      }
    });
  }

  it('lets the check run on a document with a glow, in both versions', { timeout: 300_000 }, async () => {
    const doc = glowing();
    const report = await checkSmallSizes(doc, { rasterizer, sizes: [16, 48], densities: [1, 2], backgrounds: [WHITE], versions: ['gradient', 'flat'] });
    expect(report.views.map((v) => v.version).sort()).toEqual(['flat', 'flat', 'flat', 'flat', 'gradient', 'gradient', 'gradient', 'gradient']);
    // The glow shows in the gradient version's preview, over the shape between: not that shape's green.
    const at = (v: (typeof report.views)[number], fx: number, fy: number) => {
      const s = v.preview.width;
      const i = (Math.floor(fy * s) * s + Math.floor(fx * s)) * 4;
      return Array.from(v.preview.data.slice(i, i + 3));
    };
    const gradient = report.views.find((v) => v.version === 'gradient' && v.size === 48 && v.density === 2)!;
    const flat = report.views.find((v) => v.version === 'flat' && v.size === 48 && v.density === 2)!;
    expect(at(flat, 10 / 16, 10 / 16)).toEqual([30, 140, 60]);
    expect(at(gradient, 10 / 16, 10 / 16)[0]).toBeGreaterThan(30 + 50);
  });
});

describe('the distance transform and components', () => {
  it('give exact squared distances, the nearest seed, and 8-connected pieces', () => {
    let seed = 12345;
    const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    for (let round = 0; round < 6; round++) {
      const w = 23 + round * 7;
      const h = 17 + round * 5;
      const mask = new Uint8Array(w * h);
      for (let i = 0; i < mask.length; i++) mask[i] = random() < 0.08 * (round + 1) ? 1 : 0;
      const nearest = new Int32Array(w * h);
      const d = squaredDistance(mask, w, h, nearest);
      for (let i = 0; i < w * h; i++) {
        let best = Infinity;
        for (let j = 0; j < w * h; j++) if (mask[j]) best = Math.min(best, ((i % w) - (j % w)) ** 2 + (Math.floor(i / w) - Math.floor(j / w)) ** 2);
        if (best === Infinity) expect(nearest[i]).toBe(-1);
        else {
          expect(d[i]).toBe(best);
          const j = nearest[i]!;
          expect(mask[j]).toBe(1);
          expect(((i % w) - (j % w)) ** 2 + (Math.floor(i / w) - Math.floor(j / w)) ** 2).toBe(best);
        }
      }
      // Components against a flood fill.
      const { labels, sizes } = components(mask, w, h);
      const seen = new Int32Array(w * h);
      let count = 0;
      for (let s = 0; s < w * h; s++) {
        if (!mask[s] || seen[s]) continue;
        count++;
        const stack = [s];
        seen[s] = 1;
        let size = 0;
        while (stack.length) {
          const i = stack.pop()!;
          size++;
          expect(labels[i]).toBe(labels[s]);
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const x = (i % w) + dx;
              const y = Math.floor(i / w) + dy;
              if (x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] && !seen[y * w + x]) {
                seen[y * w + x] = 1;
                stack.push(y * w + x);
              }
            }
          }
        }
        expect(sizes[labels[s]!]).toBe(size);
      }
      expect(sizes.length - 1).toBe(count);
    }
  });

  it('builds octagons that hold their disc', () => {
    for (const r of [0.5, 1, 3.2, 7, 12.25, 30]) {
      const { square: a, diagonal: m, cross } = octagon(r);
      const b = cross ? 2 * m + 1 : 0;
      expect(a + b).toBeGreaterThanOrEqual(r);
      expect(2 * a + b).toBeGreaterThanOrEqual(r * Math.SQRT2 - 1e-9);
    }
  });
});

/** Bars and slits of known width laid out in cells of 8 target px. */
function knownWidths(side: number, widths: number[], offsets: number[]): { doc: LogoDocument; cells: Array<{ kind: 'thin' | 'gap'; width: number; area: { x: number; y: number; width: number; height: number } }> } {
  const L = new Layout(side);
  const cells: Array<{ kind: 'thin' | 'gap'; width: number; area: { x: number; y: number; width: number; height: number } }> = [];
  const perRow = Math.floor(side / 8);
  let at = 0;
  for (const kind of ['thin', 'gap'] as const) {
    for (const width of widths) {
      for (const offset of offsets) {
        const cx = (at % perRow) * 8;
        const cy = Math.floor(at / perRow) * 8;
        at++;
        if (kind === 'thin') L.rect(cx + 3 + offset, cy + 1.5, width, 5);
        else {
          L.rect(cx + 1, cy + 1.5, 2.5 + offset, 5);
          L.rect(cx + 3.5 + offset + width, cy + 1.5, 2.5, 5);
        }
        cells.push({ kind, width, area: { x: cx, y: cy, width: 8, height: 8 } });
      }
    }
  }
  return { doc: L.document(), cells };
}

describe('thin parts and gaps of known width', () => {
  const sizes: Array<[number, 1 | 2]> = [
    [16, 1],
    [24, 2],
    [64, 2],
    [128, 1],
    [512, 1],
    [512, 2],
  ];
  for (const [size, density] of sizes) {
    const side = size * density;
    const widths = side >= 1024 ? [0.1, 0.2, 0.3, 0.4, 0.6, 0.95, 1.1] : [0.3, 0.6, 0.95, 1.1];
    const offsets = side >= 32 ? [0, 0.37] : [0.37];
    it(`at ${size}@${density}x: under 1 px warns, 0.9 to 1 px is borderline, and widths are known to 1/16 px`, { timeout: 300_000 }, async () => {
      // At 16 px a cell is half the frame: two cells per document.
      const chunk = side < 32 ? 1 : widths.length;
      for (let start = 0; start < widths.length; start += chunk) {
        const { doc, cells } = knownWidths(side, widths.slice(start, start + chunk), offsets);
        const [view] = await check(doc, side, { density });
        for (const cell of cells) {
          const found = warningsIn(view!, cell.area).filter((w) => w.kind === cell.kind);
          const label = `${cell.kind} ${cell.width} px at ${size}@${density}x`;
          if (cell.width >= 1) {
            expect(found, label).toEqual([]);
            continue;
          }
          expect(found.length, label).toBe(1);
          expect(found[0]!.borderline, label).toBe(cell.width >= 0.9);
          expect(Math.abs(found[0]!.width! - cell.width), label).toBeLessThanOrEqual(1 / 16);
        }
      }
    });
  }
});

describe('what does not warn', () => {
  it('specks, short tapering tips and wedges, and short narrowings', async () => {
    const L = new Layout(32);
    L.circle(4, 4, 0.12); // a speck: 0.045 px²
    L.polygon([[[10, 10], [22, 10], [22, 14], [16.7, 14], [16, 12.6], [15.3, 14], [10, 14]]]); // a short V-notch: a wedge of background
    L.polygon([[[4, 20], [14, 20], [14, 21.6], [9.3, 21.6], [9, 22.2], [8.7, 21.6], [4, 21.6]]]); // a 1.6 px stroke with a short spike under it
    // A 2 px stroke that narrows to 0.8 px for 0.4 px.
    L.polygon([[[18, 20], [23, 20], [23.2, 20.6], [23.6, 20.6], [23.8, 20], [28, 20], [28, 22], [18, 22]]]);
    const [view] = await check(L.document(), 32);
    expect(warningsIn(view!, { x: 0, y: 0, width: 32, height: 32 })).toEqual([]);
  });

  // Features on the top edge of a 6 by 7 px body, each in a cell 12 target px
  // across: stubs and notches as wide at their end as where they start warn
  // once they are longer than a bump; tapering tips and wedges within 2 px of
  // the body don't.
  type Feature = (p: (x: number, y: number) => [number, number]) => Array<[number, number]>;
  const turn = (pts: Array<[number, number]>, deg: number): Array<[number, number]> => {
    const a = (deg * Math.PI) / 180;
    return pts.map(([x, y]) => [6 + (x - 6) * Math.cos(a) - (y - 4) * Math.sin(a), 4 + (x - 6) * Math.sin(a) + (y - 4) * Math.cos(a)]);
  };
  const body: Array<[number, number]> = [[9, 4], [9, 11], [3, 11], [3, 4]];
  /** The body with `top` (points left to right along y = 4, cell px) in its top edge. */
  const withTop = (top: Array<[number, number]>) => [[3, 4], ...top, ...body] as Array<[number, number]>;
  const half = (deg: number, h: number) => h * Math.tan(((deg / 2) * Math.PI) / 180);
  const features: Array<[string, 'thin' | 'gap' | null, Array<Array<[number, number]>>]> = [
    ['a stub 0.5 px wide and 1.5 px long', 'thin', [body, [[5.75, 2.5], [6.25, 2.5], [6.25, 4.1], [5.75, 4.1]]]],
    ['a stub 0.5 px wide and 0.9 px long, turned 45°', 'thin', [body, turn([[5.75, 3.1], [6.25, 3.1], [6.25, 4.1], [5.75, 4.1]], 45)]],
    ['a notch 0.5 px wide and 1.5 px deep', 'gap', [withTop([[5.75, 4], [5.75, 5.5], [6.25, 5.5], [6.25, 4]])]],
    ['a notch 0.3 px wide and 1 px deep', 'gap', [withTop([[5.85, 4], [5.85, 5], [6.15, 5], [6.15, 4]])]],
    ['a spike of 25°', null, [withTop([[6 - half(25, 3.5), 4], [6, 0.5], [6 + half(25, 3.5), 4]])]],
    ['a V cut of 25°', null, [withTop([[6 - half(25, 3.5), 4], [6, 7.5], [6 + half(25, 3.5), 4]])]],
    ['a bump 0.8 px wide and 0.4 px high', null, [body, [[5.6, 3.6], [6.4, 3.6], [6.4, 4.1], [5.6, 4.1]]]],
    ['a dent 0.8 px wide and 0.4 px deep', null, [withTop([[5.6, 4], [5.6, 4.4], [6.4, 4.4], [6.4, 4]])]],
  ];
  for (const side of [16, 32, 128, 512]) {
    it(`at ${side} px: stubs and notches longer than a bump warn, but not tapering tips, wedges, bumps or dents`, { timeout: 120_000 }, async () => {
      const perRow = Math.floor(side / 12);
      for (let first = 0; first < features.length; first += perRow * perRow) {
        const L = new Layout(side);
        const batch = features.slice(first, first + perRow * perRow);
        batch.forEach(([, , polygons], i) => {
          const x = (i % perRow) * 12;
          const y = Math.floor(i / perRow) * 12;
          for (const pts of polygons) L.polygon([pts.map(([px, py]) => [x + px, y + py] as [number, number])]);
        });
        const [view] = await check(L.document(), side);
        batch.forEach(([name, want], i) => {
          const area = { x: (i % perRow) * 12, y: Math.floor(i / perRow) * 12, width: 12, height: 12 };
          expect(warningsIn(view!, area).map((w) => w.kind), `${name} at ${side} px`).toEqual(want ? [want] : []);
        });
      }
    });
  }

  it('a thin part drawn under 2:1, or a gap beside one; they warn as low contrast instead', async () => {
    const L = new Layout(32);
    L.rect(4, 4, 0.5, 6, solidPaint(grey(235))); // a pale thin bar: 1.2:1 on white
    L.rect(12, 4, 3, 6, solidPaint(BLACK));
    L.rect(15.4, 4, 3, 6, solidPaint(grey(240))); // a gap between black and a pale part
    const [view] = await check(L.document(), 32);
    expect(warningsIn(view!, { x: 0, y: 0, width: 32, height: 32 })).toEqual([]);
    expect(view!.warnings.filter((w) => w.kind === 'contrast').map((w) => w.color)).toEqual(expect.arrayContaining([grey(235), grey(240)]));
  });

  it('but a gap between two dark parts does warn', async () => {
    const L = new Layout(32);
    L.rect(12, 4, 3, 6, solidPaint(BLACK));
    L.rect(15.4, 4, 3, 6, solidPaint(grey(60)));
    const [view] = await check(L.document(), 32);
    expect(warningsIn(view!, { x: 0, y: 0, width: 32, height: 32 }).map((w) => w.kind)).toEqual(['gap']);
  });

  it('joins thin strokes where they cross into one part', async () => {
    const L = new Layout(32);
    L.rect(4, 8, 10, 0.6, solidPaint(BLACK), 30);
    L.rect(4, 8, 10, 0.6, solidPaint(BLACK), -30);
    const [view] = await check(L.document(), 32);
    expect(warningsIn(view!, { x: 0, y: 0, width: 32, height: 32 }).map((w) => w.kind)).toEqual(['thin']);
  });
});

describe('low contrast', () => {
  it('judges each flat colour in the flat version and each stop of opacity 0.5 or more in the gradient version', async () => {
    const L = new Layout(32);
    const fade = L.gradient('fade', {
      kind: 'linear',
      x1: 2,
      y1: 0,
      x2: 14,
      y2: 0,
      stops: [{ offset: 0, color: BLACK, opacity: 1 }, { offset: 0.5, color: grey(240), opacity: 1 }, { offset: 1, color: grey(200), opacity: 0.3 }],
    });
    L.rect(2, 2, 12, 12, fade, 0, solidPaint(grey(225)));
    const [gradient, flat] = await check(L.document(), 32, { versions: ['gradient', 'flat'] });
    expect(gradient!.warnings.filter((w) => w.kind === 'contrast').map((w) => w.color)).toEqual([grey(240)]);
    expect(flat!.warnings.filter((w) => w.kind === 'contrast').map((w) => w.color)).toEqual([grey(225)]);
  });

  it('counts only shapes that touch the background, and not specks', async () => {
    const L = new Layout(32);
    L.rect(2, 2, 12, 12, solidPaint(BLACK));
    L.rect(5, 5, 4, 4, solidPaint(grey(245))); // inside the black: touches no background
    L.circle(20, 20, 0.1, solidPaint(grey(230))); // a speck
    const [view] = await check(L.document(), 32);
    expect(view!.warnings.filter((w) => w.kind === 'contrast')).toEqual([]);
  });

  it('does not count a shape that only meets others, along pixels none of them covers half of', async () => {
    for (const backdrop of [false, true]) {
      const L = new Layout(32);
      const back = backdrop ? L.rect(0, 0, 32, 32, solidPaint(WHITE)) : null; // a backdrop: it draws only background
      L.ring(16, 16, 9.3, 5.1, solidPaint(BLACK)); // a ring whose hole, 4.2 px in radius, the disc fills
      L.circle(16, 16, 4.2, solidPaint(grey(245)));
      const doc = L.document();
      // The backdrop goes to the bottom.
      if (back) doc.shapes.find((s) => s.id === back.id)!.order = 0;
      if (back) expect(backgroundColor(doc)).toEqual(WHITE);
      const [view] = await check(doc, 32);
      expect(view!.warnings.filter((w) => w.kind === 'contrast'), backdrop ? 'over a backdrop' : 'alone').toEqual([]);
    }
  });

  it('places a warning everywhere its colour is drawn, and gives its ratio', async () => {
    const L = new Layout(16);
    L.rect(2, 2, 4, 4, solidPaint(grey(230)));
    L.rect(10, 10, 3, 3, solidPaint(grey(230)));
    const [view] = await check(L.document(), 16);
    const [w] = view!.warnings.filter((x) => x.kind === 'contrast');
    expect(w!.contrast).toBeCloseTo(1.25, 2);
    const at = (x: number, y: number) => w!.pixels.includes(y * 16 + x);
    expect(at(3, 3) && at(11, 11)).toBe(true);
    expect(at(8, 8)).toBe(false);
  });
});

describe('previews', () => {
  it('draw the logo without its background over each background', async () => {
    const L = new Layout(16);
    L.rect(0, 0, 16, 16, solidPaint(grey(250)));
    L.rect(4, 4, 8, 8, solidPaint(BLACK));
    const doc = L.document();
    doc.shapes.find((s) => s.order === 10)!.order = 0;
    const views = await check(doc, 16, { backgrounds: [{ r: 255, g: 0, b: 0 }] });
    const px = (x: number, y: number) => Array.from(views[0]!.preview.data.slice((y * 16 + x) * 4, (y * 16 + x) * 4 + 4));
    expect(px(1, 1)).toEqual([255, 0, 0, 255]); // the backdrop is cut out
    expect(px(8, 8)).toEqual([0, 0, 0, 255]);
  });
});

describe('the check one view at a time', () => {
  /** A logo on a backdrop, with a hole, a thin bar, a narrow slit, a pale colour and a gradient, at 16 px. */
  function logo(): LogoDocument {
    const BG: Color = { r: 250, g: 248, b: 245 };
    const L = new Layout(16);
    L.rect(0, 0, 16, 16, solidPaint(BG));
    L.rect(2, 2, 5, 12, solidPaint({ r: 40, g: 30, b: 120 }));
    L.circle(4.5, 8, 1.2, solidPaint(BG));
    L.rect(8, 2, 0.4, 12, solidPaint(BLACK));
    L.rect(9.5, 2, 2, 12, solidPaint(grey(230)));
    L.rect(11.8, 2, 2, 12, solidPaint(grey(20)));
    const fade = L.gradient('fade', { kind: 'linear', x1: 2, y1: 0, x2: 14, y2: 0, stops: [{ offset: 0, color: { r: 200, g: 60, b: 90 }, opacity: 1 }, { offset: 1, color: { r: 200, g: 60, b: 90 }, opacity: 0.2 }] });
    L.rect(2, 14.5, 12, 1, fade, 0, solidPaint({ r: 200, g: 60, b: 90 }));
    return L.document(BG);
  }

  /** The test rasterizer, counting what it draws. */
  function counting() {
    let draws = 0;
    return {
      get draws() {
        return draws;
      },
      rasterize(svg: string, width: number, height: number) {
        draws++;
        return rasterizer.rasterize(svg, width, height);
      },
    };
  }

  it("gives exactly checkSmallSizes's views, in any order", { timeout: 300_000 }, async () => {
    const doc = logo();
    const backgrounds = [WHITE, { r: 66, g: 65, b: 77 }];
    const report = await checkSmallSizes(doc, { rasterizer, sizes: [16, 48], densities: [1, 2], backgrounds, versions: ['gradient', 'flat'] });
    const checker = new SmallSizeChecker(doc, rasterizer);
    expect(checker.background).toEqual(report.background);
    expect(checker.frame).toEqual(report.frame);
    expect(report.views.some((v) => v.warnings.some((w) => w.kind === 'thin'))).toBe(true);
    expect(report.views.some((v) => v.warnings.some((w) => w.kind === 'contrast'))).toBe(true);
    for (const want of [...report.views].reverse()) {
      const got = await checker.view(want.size, want.density, want.version, want.background);
      expect(got, `${want.size}@${want.density}x ${want.version}`).toEqual(want);
    }
  });

  it('draws nothing more for another background or an overlapping ask, and a preview draws only the drawing', { timeout: 300_000 }, async () => {
    const r = counting();
    const checker = new SmallSizeChecker(logo(), r);
    const preview = await checker.preview(48, 1, 'gradient', WHITE);
    // The drawing without its background: the content and the mask.
    expect(r.draws).toBe(2);
    const [a, b] = await Promise.all([checker.view(48, 1, 'gradient', WHITE), checker.view(48, 1, 'gradient', WHITE)]);
    expect(b).toEqual(a);
    expect(a.preview).toEqual(preview);
    const drawn = r.draws;
    const custom = { r: 255, g: 220, b: 0 };
    const other = await checker.view(48, 1, 'gradient', custom);
    expect(r.draws).toBe(drawn);
    expect(other).toEqual((await checkSmallSizes(logo(), { rasterizer, sizes: [48], densities: [1], backgrounds: [custom], versions: ['gradient'] })).views[0]);
    // 24@2x is the same side: the same analysis.
    await checker.view(24, 2, 'gradient', custom);
    expect(r.draws).toBe(drawn);
  });

  it('says so when nothing is drawn, and forgets a failed drawing', async () => {
    const empty = { ...logo(), background: null, shapes: [] };
    const nothing = new SmallSizeChecker(empty, rasterizer);
    expect(nothing.frame).toBeNull();
    await expect(nothing.view(16, 1, 'gradient', WHITE)).rejects.toThrow('Nothing is drawn');
    let fail = true;
    const flaky = new SmallSizeChecker(logo(), {
      rasterize: (svg, w, h) => (fail ? Promise.reject(new Error('stopped')) : rasterizer.rasterize(svg, w, h)),
    });
    await expect(flaky.preview(16, 1, 'gradient', WHITE)).rejects.toThrow('stopped');
    fail = false;
    expect((await flaky.preview(16, 1, 'gradient', WHITE)).width).toBe(16);
  });
});
