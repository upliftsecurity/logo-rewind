// Separation's split on synthetic images with known shapes, as PNG and as
// JPEG at quality 75 with 4:2:0 and 4:4:4 chroma, and on made-up logos:
// stripes a lock cuts, pieces of one colour that are two shapes, a thin strip
// of background between two shapes, a candle in front of a glow of nearly
// its colour, and a knob on a bar.
import { describe, expect, test } from 'vitest';
import { SEGMENT, TARGETS, cropToLogo, splitShapes, type Color, type RgbaImage } from '../src/index.ts';
import { dilate } from '../src/measure/raster-ops.ts';
import {
  CANDLE,
  CROSS_BG,
  HUE_BG,
  PAINT_BG,
  RIBBON_BANDS,
  SEE_THROUGH,
  SUNRISE,
  WING_CORNER,
  areas,
  bandsUnderRibbon,
  candle,
  candleMask,
  crossingImages,
  horizonTop,
  huePair,
  knobCentre,
  knobbedBar,
  matchRegions,
  paintImages,
  stripedShield,
  sunrise,
  viaJpeg,
  wingedSpire,
  type CandleOptions,
  type Sampling,
  type ShieldLayout,
  type SunriseOptions,
  type WingsLayout,
} from './separate-helpers.ts';

const rgb = ([r, g, b]: number[]): Color => ({ r: r!, g: g!, b: b! });
const SAMPLINGS: Sampling[] = ['4:2:0', '4:4:4'];

/** Shape sizes, largest first; fails on a speck (a shape under the smallest region size). */
function shapeSizes(img: RgbaImage, labels: Int32Array): number[] {
  const sizes = [...areas(labels).values()].sort((a, b) => b - a);
  for (const s of sizes) expect(s).toBeGreaterThanOrEqual(SEGMENT.MIN_REGION * img.width * img.height);
  return sizes;
}

/** The JPEG versions split into the PNG's shapes: one to one, each IoU at least 0.9. */
async function expectJpegsMatch(img: RgbaImage, background: Color, png: Int32Array): Promise<void> {
  for (const s of SAMPLINGS) {
    const jpg = await viaJpeg(img, s);
    const { labels } = splitShapes(jpg, background);
    shapeSizes(jpg, labels);
    const iou = matchRegions(png, labels);
    expect(iou, `${s}: not one to one`).not.toBeNull();
    for (const v of iou!.values()) expect(v, s).toBeGreaterThanOrEqual(0.9);
  }
}

describe('a band crossing a bar', { timeout: 300_000 }, () => {
  const images = crossingImages();
  const bg = rgb(CROSS_BG);

  test.each(['cut', 'cut-margin'])('%s: the bar comes out as one shape plus the band', async (name) => {
    const img = images.get(name)!;
    const { labels, count } = splitShapes(img, bg);
    expect(count).toBe(2);
    const [bar, band] = shapeSizes(img, labels);
    expect(bar).toBeGreaterThan(18_000);
    expect(band).toBeGreaterThan(4_500);
    await expectJpegsMatch(img, bg, labels);
  });

  test.each(SEE_THROUGH)('see-through at %i%%: the bar plus the band, and the patch is no shape of its own', async (a) => {
    const img = images.get(`st-${a}`)!;
    const { labels, count } = splitShapes(img, bg);
    expect(count).toBe(2);
    const [bar, band] = shapeSizes(img, labels);
    // The bar keeps the patch (20,000 px) or the band takes it (about 19,000).
    expect(bar).toBeGreaterThan(18_500);
    expect(bar).toBeLessThan(20_500);
    expect(band).toBeGreaterThan(4_500);
    expect(band).toBeLessThan(6_200);
    await expectJpegsMatch(img, bg, labels);
  });

  test('two squares of one colour with nothing between them stay apart', async () => {
    const img = images.get('two-squares')!;
    const { labels, count } = splitShapes(img, bg);
    expect(count).toBe(2);
    expect(shapeSizes(img, labels)).toEqual([14_400, 14_400].map((v) => expect.closeTo(v, -2)));
    await expectJpegsMatch(img, bg, labels);
  });
});

describe('fades', { timeout: 300_000 }, () => {
  const images = paintImages();
  test.each(['linear2', 'radial2', 'oval2'] as const)('a %s fade comes out as one shape', async (name) => {
    const { image, truth } = images.get(name)!;
    const { labels, count } = splitShapes(image, rgb(PAINT_BG));
    expect(count).toBe(1);
    expect(matchRegions(truth, labels)!.get(1)).toBeGreaterThan(0.99);
    await expectJpegsMatch(image, rgb(PAINT_BG), labels);
  });
});

describe('hue pairs: two shapes of one lightness that differ in hue', { timeout: 300_000 }, () => {
  const bg = rgb([1, 3, 5].map((i) => parseInt(HUE_BG.slice(i, i + 2), 16)));
  test.each([10, 14, 20])('%i apart: petals and centre are two shapes', async (d) => {
    const img = huePair(d);
    const { labels, count } = splitShapes(img, bg);
    expect(count).toBe(2);
    await expectJpegsMatch(img, bg, labels);
  });

  test('8 apart, within the same-colour limit: one shape', async () => {
    const img = huePair(8);
    expect(splitShapes(img, bg).count).toBe(1);
    for (const s of SAMPLINGS) expect(splitShapes(await viaJpeg(img, s), bg).count, s).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Joining pieces of one shape that another cuts apart, on a made-up logo:
// parallel stripes of one colour across a dark shield, with a lock over the
// middle two. Pieces of one stripe may join; two stripes never do.

const splitLayouts = new Map<string, Map<number, Map<number, number>>>();

/** For each label, how many of its stripe-coloured pixels lie in each stripe; each layout is split once. */
function stripesPerLabel(layout: Partial<ShieldLayout>): Map<number, Map<number, number>> {
  const key = JSON.stringify(layout);
  let out = splitLayouts.get(key);
  if (!out) splitLayouts.set(key, (out = splitLayout(layout)));
  return out;
}

function splitLayout(layout: Partial<ShieldLayout>): Map<number, Map<number, number>> {
  const { image: input, stripeAt } = stripedShield(layout);
  const { image, background, crop } = cropToLogo(input);
  const { labels } = splitShapes(image, background, crop.scale);
  const out = new Map<number, Map<number, number>>();
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i]!;
    // Only pixels painted the stripes' yellow count: the lock covers some.
    const [r, g, b] = [image.data[i * 4]!, image.data[i * 4 + 1]!, image.data[i * 4 + 2]!];
    if (!l || r < 200 || g < 140 || b > 100) continue;
    const x = (i % image.width) / crop.scale + crop.originX;
    const y = Math.floor(i / image.width) / crop.scale + crop.originY;
    const s = stripeAt(x, y);
    if (!s) continue;
    let m = out.get(l);
    if (!m) out.set(l, (m = new Map()));
    m.set(s, (m.get(s) ?? 0) + 1);
  }
  return out;
}

/** Stripes with a real part of a label (500 px or more). */
const stripesOf = (m: Map<number, number>) => [...m].filter(([, n]) => n >= 500).map(([s]) => s);

const LAYOUTS: [string, Partial<ShieldLayout>][] = [
  ['a grey lock', { lock: '#d8d8d8' }],
  ['a red lock over wider stripes', { lock: '#c62828', width: 90, gap: 50, angle: 40 }],
  ['a white lock over wide stripes with a narrow gap', { width: 90, gap: 50, angle: 40, lockW: 260, lockH: 200 }],
  ['a white lock with a keyhole', { width: 95, gap: 45, angle: 38, dy: -20, keyhole: true }],
  // The lock cuts the third stripe's end on the slant, below the second stripe's piece inside the shackle.
  ['a grey lock over narrow-gapped stripes, moved up', { lock: '#d8d8d8', width: 80, gap: 40, dy: -40 }],
  // The lock cuts a stripe's end on the slant, which bends its skeleton: a
  // circle through that end can run on into the next stripe's.
  ['a white lock over shallow wide stripes, moved up', { width: 90, gap: 50, angle: 25, dy: -20 }],
  ['a grey lock over shallow wide stripes, moved up', { lock: '#d8d8d8', width: 90, gap: 50, angle: 25, dy: -20 }],
  ['a white lock over narrow-gapped stripes, moved down', { width: 80, gap: 40, angle: 35, dy: 20 }],
];

describe('parallel stripes across a shield, with a lock over two of them', { timeout: 600_000 }, () => {
  test.each(LAYOUTS)('%s: no shape holds pieces of two stripes', (_name, layout) => {
    for (const [label, m] of stripesPerLabel(layout)) expect(stripesOf(m).length, `label ${label}`).toBeLessThanOrEqual(1);
  });

  test('a stripe the lock cuts in pieces still comes out as one shape', () => {
    // The grey lock is a shape of its own, so the second stripe's pieces on
    // either side of it, and the piece inside its shackle, join across it.
    const labels = [...stripesPerLabel({ lock: '#d8d8d8' })].filter(([, m]) => stripesOf(m).includes(2));
    expect(labels).toHaveLength(1);
  });
});

/** The labels on the frame at points of a 1000 px made-up logo, split. */
function labelsAt(input: RgbaImage, points: [number, number][]): number[] {
  const { image, background, crop } = cropToLogo(input);
  const { labels } = splitShapes(image, background, crop.scale);
  return points.map(([x, y]) => labels[Math.floor((y + 0.5 - crop.originY) * crop.scale) * image.width + Math.floor((x + 0.5 - crop.originX) * crop.scale)]!);
}

describe('pieces of one colour that are two shapes stay apart', { timeout: 300_000 }, () => {
  // The wings' lower ends turn toward each other under the spire, so a
  // circle through one end's straight run can pass through the other.
  test.each<WingsLayout>([
    { width: 70, gap: 35, lower: 36 },
    { width: 55, gap: 35, lower: 36 },
  ])('two wings beside a spire, $width px wide, $gap px from it: two shapes', (layout) => {
    const [left, right, spire] = labelsAt(wingedSpire(layout), [
      [WING_CORNER.x + 10, WING_CORNER.y],
      [1000 - WING_CORNER.x - 10, WING_CORNER.y],
      [500, 560],
    ]);
    expect(left).toBeGreaterThan(0);
    expect(right).toBeGreaterThan(0);
    expect(left).not.toBe(right);
    expect(left).not.toBe(spire);
  });

  // The front band's flat colour is within the same-colour limit of the
  // back one's, and their ends run on under the ribbon toward one point,
  // but they touch along a hard edge.
  test.each([655, 665])('two bands of near colours, one in front of the other, meeting under a ribbon at y %i: two shapes', (ribbonY) => {
    const [back, front, ribbon] = labelsAt(bandsUnderRibbon(ribbonY), [
      [RIBBON_BANDS.back.x, RIBBON_BANDS.back.y],
      [RIBBON_BANDS.front.x, RIBBON_BANDS.front.y],
      [500, ribbonY],
    ]);
    expect(back).toBeGreaterThan(0);
    expect(front).toBeGreaterThan(0);
    expect(back).not.toBe(front);
    expect(back).not.toBe(ribbon);
  });
});

// ---------------------------------------------------------------------------
// A thin strip of background between two shapes, on a made-up logo: a half
// sun just above a horizon line. Where the strip is too thin to seed the
// background all along, the shapes on either side must not grow into it and
// break it into blobs, their edges wandering round them.

interface StripColumn {
  /** Where the sun's bottom edge and the line's top edge are drawn, and where the split put them, frame px. */
  sunDrawn: number;
  sunFound: number;
  lineDrawn: number;
  lineFound: number;
  /** The labels between the two found edges. */
  between: Set<number>;
}

/** The made-up sunrise, split, column by column under the sun but for its rounded ends (20 px in from either side). */
function sunriseColumns(options: SunriseOptions & { gap: number }): StripColumn[] {
  const { image, background, crop } = cropToLogo(sunrise(options));
  const { labels } = splitShapes(image, background, crop.scale);
  const w = image.width;
  const fx = (x: number) => (x - crop.originX) * crop.scale;
  const fy = (y: number) => (y - crop.originY) * crop.scale;
  const at = (x: number, y: number) => labels[Math.floor(y) * w + Math.floor(x)]!;
  const sun = at(fx(SUNRISE.cx), fy(SUNRISE.base - 100));
  const line = at(fx(SUNRISE.cx), fy(horizonTop(SUNRISE.cx, options.gap) + SUNRISE.thick / 2));
  const out: StripColumn[] = [];
  for (let x = Math.ceil(fx(SUNRISE.cx - SUNRISE.sun + 20)); x <= fx(SUNRISE.cx + SUNRISE.sun - 20); x++) {
    const lineDrawn = fy(horizonTop((x + 0.5) / crop.scale + crop.originX, options.gap));
    // Down from inside the sun to its first row that isn't sun, then on to
    // the line's first row.
    let y = Math.floor(fy(SUNRISE.base - 40));
    while (labels[y * w + x] === sun) y++;
    const sunFound = y;
    const between = new Set<number>();
    while (labels[y * w + x] !== line && y < lineDrawn + 40) between.add(labels[y++ * w + x]!);
    out.push({ sunDrawn: fy(SUNRISE.base), sunFound, lineDrawn, lineFound: y, between });
  }
  return out;
}

describe.each<[string, SunriseOptions & { gap: number }]>([
  ['in front of a glow, 3 px, crisp', { glow: true, gap: 3 }],
  ['on a plain background, 4 px, softened', { glow: false, gap: 4, soft: 1, noise: 2 }],
])('a thin strip of background between two shapes, %s', { timeout: 300_000 }, (_name, options) => {
  let cols: StripColumn[] | undefined;
  const found = () => (cols ??= sunriseColumns(options));

  test('comes out whole: background, and only background, between the sun and the line in every column', () => {
    expect(found().length).toBeGreaterThan(500);
    const broken = found().filter((c) => c.between.size !== 1 || !c.between.has(0));
    expect(broken.length, `columns ${broken.length}`).toBe(0);
  });

  test('the edges beside it meet the edge target', () => {
    const off = found().flatMap((c) => [Math.abs(c.sunFound - c.sunDrawn), Math.abs(c.lineFound - c.lineDrawn)]);
    const share = (d: number) => off.filter((e) => e <= d).length / off.length;
    expect(share(TARGETS.EDGE_NEAR)).toBeGreaterThanOrEqual(TARGETS.EDGE_NEAR_SHARE);
    expect(share(TARGETS.EDGE_FAR)).toBeGreaterThanOrEqual(TARGETS.EDGE_FAR_SHARE);
  });
});

/** The made-up candle split: each part's label and its pixels, and how far each part's label reaches past where the part is drawn; how far the body's top and the flame's sides lie from where they are drawn; and how many of the flame's pixels lie below its base. */
function candleSplit(options: Partial<CandleOptions>) {
  const c = { ...CANDLE, ...options };
  const { image, background, crop } = cropToLogo(candle(c));
  const { labels } = splitShapes(image, background, crop.scale);
  const { width: w, height: h } = image;
  /** A mask of the 1000 px image on the frame. */
  const onFrame = (m: Uint8Array) => {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const ix = Math.floor((x + 0.5) / crop.scale + crop.originX);
        const iy = Math.floor((y + 0.5) / crop.scale + crop.originY);
        if (ix >= 0 && iy >= 0 && ix < 1000 && iy < 1000) out[y * w + x] = m[iy * 1000 + ix]!;
      }
    }
    return out;
  };
  const inner = candleMask('flameInner', c);
  const masks = {
    body: candleMask('body', c),
    wick: candleMask('wick', c),
    flame: candleMask('flame', c).map((v, i) => (v && !inner[i] ? 1 : 0)),
    'inner flame': inner,
  };
  const parts = Object.entries(masks).map(([name, m]) => {
    const drawnAt = onFrame(m);
    // Its label: the one at most of where it is drawn.
    const votes = new Map<number, number>();
    for (let i = 0; i < w * h; i++) if (drawnAt[i]) votes.set(labels[i]!, (votes.get(labels[i]!) ?? 0) + 1);
    const label = [...votes].sort((a, b) => b[1] - a[1])[0]![0];
    const near = dilate(drawnAt, w, h, TARGETS.EDGE_NEAR);
    let size = 0;
    let beyond = 0;
    for (let i = 0; i < w * h; i++) {
      if (labels[i] === label) {
        size++;
        if (!near[i]) beyond++;
      }
    }
    return { name, label, size, beyond };
  });
  // The body's top, column by column, but for 20 px at its corners and either side of the wick: where it is drawn and where its label starts.
  const body = parts[0]!.label;
  const fx = (x: number) => (x - crop.originX) * crop.scale;
  const top = (c.top - crop.originY) * crop.scale;
  const off: number[] = [];
  for (let x = Math.ceil(fx(500 - c.half + 20)); x <= fx(500 + c.half - 20); x++) {
    if (Math.abs(x - fx(500)) < 20 * crop.scale) continue;
    let y = Math.floor(top - 60);
    while (labels[y * w + x] !== body && y < top + 60) y++;
    off.push(Math.abs(y - top));
  }
  // The flame's sides: how far each point of its drawn outline lies from
  // the outline of its label (with the inner flame's), but for the 10 px
  // at its tip and at its base, where it meets the wick.
  const flame = new Set([parts[2]!.label, parts[3]!.label]);
  const outline: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = flame.has(labels[y * w + x]!);
      if (x + 1 < w && a !== flame.has(labels[y * w + x + 1]!)) outline.push(x + 1, y + 0.5);
      if (y + 1 < h && a !== flame.has(labels[(y + 1) * w + x]!)) outline.push(x + 0.5, y + 1);
    }
  }
  const [tip, base, fw] = [c.top - 230, c.top - 25, 70];
  const sides: number[] = [];
  for (const s of [1, -1]) {
    const p = [500, tip, 500 + s * fw * 0.4, tip + (base - tip) * 0.35, 500 + s * fw, base - fw * 0.9, 500, base];
    for (let k = 0; k <= 400; k++) {
      const t = k / 400;
      const b = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];
      const ix = b[0]! * p[0]! + b[1]! * p[2]! + b[2]! * p[4]! + b[3]! * p[6]!;
      const iy = b[0]! * p[1]! + b[1]! * p[3]! + b[2]! * p[5]! + b[3]! * p[7]!;
      if (Math.hypot(ix - 500, iy - tip) < 10 || Math.hypot(ix - 500, iy - base) < 10) continue;
      const px = (ix - crop.originX) * crop.scale;
      const py = (iy - crop.originY) * crop.scale;
      let d = Infinity;
      for (let q = 0; q < outline.length; q += 2) d = Math.min(d, Math.hypot(outline[q]! - px, outline[q + 1]! - py));
      sides.push(d);
    }
  }
  // Pixels of the flame's label lower down than the flame is drawn, beside
  // the wick, by more than the edge target's near distance.
  const below = (base - crop.originY) * crop.scale + TARGETS.EDGE_NEAR;
  let sliver = 0;
  for (let y = Math.ceil(below); y < h; y++) for (let x = 0; x < w; x++) if (labels[y * w + x] === parts[2]!.label) sliver++;
  return { parts, top: off, sides, sliver };
}

describe.each<[string, Partial<CandleOptions>]>([
  ['coral glow', {}],
  ['peach glow, narrower candle lower down', { body: '#eedbb2', glowIn: '#fff6e4', glowOut: '#ff8f5a', glowY: 430, glowR: 380, top: 560, half: 130, bottom: 940 }],
])('a candle in front of a glow pale enough at its middle to seed no shape, %s', { timeout: 300_000 }, (_name, options) => {
  let split: ReturnType<typeof candleSplit> | undefined;
  const found = () => (split ??= candleSplit(options));

  test('each solid part takes in none of the glow: at most 0.1% of it lies more than 2 px beyond where it is drawn', () => {
    expect(new Set(found().parts.map((p) => p.label)).size).toBe(4);
    for (const p of found().parts) expect(p.beyond, `${p.name}: ${p.beyond} of ${p.size} px`).toBeLessThanOrEqual(0.001 * p.size);
  });

  test("the body's top comes out where it is drawn: it meets the edge target", () => {
    const { top } = found();
    expect(top.length).toBeGreaterThan(150);
    const share = (d: number) => top.filter((e) => e <= d).length / top.length;
    expect(share(TARGETS.EDGE_NEAR)).toBeGreaterThanOrEqual(TARGETS.EDGE_NEAR_SHARE);
    expect(share(TARGETS.EDGE_FAR)).toBeGreaterThanOrEqual(TARGETS.EDGE_FAR_SHARE);
  });

  test("the body's top and the flame's sides come out within 1 px of where they are drawn", () => {
    const { top, sides } = found();
    expect(sides.length).toBeGreaterThan(600);
    expect(Math.max(...top)).toBeLessThanOrEqual(1);
    expect(Math.max(...sides)).toBeLessThanOrEqual(1);
  });

  test('the blurred pixels beside the wick, nearer the glow in colour than the flame, are not the flame: none of it lies below its base', () => {
    expect(found().sliver).toBe(0);
  });
});

describe('a solid bar with a round knob 12 px across on a short neck at its top', { timeout: 300_000 }, () => {
  test.each([6, 7])('on a neck %i px wide, the knob stays part of the bar', (neck) => {
    const o = { neck, radius: 6 };
    const { image, background, crop } = cropToLogo(knobbedBar(o));
    const { labels } = splitShapes(image, background, crop.scale);
    /** The label on the frame at pixel (x, y) of the 1000 px image. */
    const at = (x: number, y: number) => labels[Math.floor((y + 0.5 - crop.originY) * crop.scale) * image.width + Math.floor((x + 0.5 - crop.originX) * crop.scale)]!;
    const bar = at(500, 650);
    expect(bar).toBeGreaterThan(0);
    const c = knobCentre(o);
    let inside = 0;
    let kept = 0;
    for (let y = Math.floor(c.y - o.radius); y <= c.y + o.radius; y++) {
      for (let x = Math.floor(c.x - o.radius); x <= c.x + o.radius; x++) {
        if (Math.hypot(x + 0.5 - c.x, y + 0.5 - c.y) < o.radius - 1) {
          inside++;
          if (at(x, y) === bar) kept++;
        }
      }
    }
    expect(kept, `${kept} of ${inside} px`).toBeGreaterThanOrEqual(0.95 * inside);
  });
});
