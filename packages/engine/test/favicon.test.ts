import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { NodeRasterizer } from '@logo-rewind/raster-node';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ExportError,
  FAVICON,
  FAVICON_FILES,
  MIN_GRAPHIC_CONTRAST,
  TAB_COLORS,
  colorToHex,
  contrastRatio,
  crc32,
  decodePng,
  drawIcon,
  elementRaster,
  encodeIco,
  encodeZip,
  exportSvg,
  faviconSet,
  iconFrame,
  logoBounds,
  needsVariant,
  paintKey,
  parseXml,
  renderOnFrame,
  rgbToLab,
  suggestVariant,
  tabBackground,
  tabColors,
  type Bounds,
  type Color,
  type FaviconSet,
  type LogoDocument,
  type RgbaImage,
  type SolidPaint,
  type XmlElement,
} from '../src/index.ts';
import { exportFixtures } from './export-documents.ts';
import { tabColorShapes, touchingOutlines, touchingShapes } from './favicon-documents.ts';

const rasterizer = new NodeRasterizer();
const fixtures = exportFixtures();
const DATE = new Date(2026, 11, 2, 12, 0, 0);

// A favicon set draws about 400 MB of pixels at 16 times icon size, outside
// the JavaScript heap, so no collection comes by itself: tests piled up
// gigabytes. The engine's test workers run with --expose-gc (vitest.config.ts).
// Skia's memory is freed by finalizers, which run on a later turn of the event loop.
afterEach(async () => {
  (globalThis as { gc?: () => void }).gc?.();
  await new Promise((resolve) => setImmediate(resolve));
});

const sets = new Map<string, Promise<FaviconSet>>();
/** The favicon set of a fixture with default options, made once per run. */
function setOf(name: string, doc: LogoDocument): Promise<FaviconSet> {
  let s = sets.get(name);
  if (!s) sets.set(name, (s = faviconSet(doc, rasterizer, { date: DATE })));
  return s;
}

const file = (set: FaviconSet, name: string) => {
  const f = set.files.find((x) => x.name === name);
  if (!f) throw new Error(`No ${name} in the set`);
  return f.bytes;
};
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** The images of an .ico: each entry's declared size and its decoded PNG. */
function readIco(bytes: Uint8Array): { size: number; image: RgbaImage }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint16(0, true)).toBe(0);
  expect(view.getUint16(2, true)).toBe(1);
  const out = [];
  for (let i = 0; i < view.getUint16(4, true); i++) {
    const at = 6 + 16 * i;
    const length = view.getUint32(at + 8, true);
    const offset = view.getUint32(at + 12, true);
    expect(view.getUint16(at + 6, true)).toBe(32);
    out.push({ size: bytes[at] || 256, image: decodePng(bytes.subarray(offset, offset + length)) });
  }
  return out;
}

/** A zip's files, read from its local headers and checked against its central directory. */
function readZip(zip: Uint8Array): { name: string; bytes: Uint8Array; crc: number }[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = zip.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let central = view.getUint32(end + 16, true);
  expect(central + view.getUint32(end + 12, true)).toBe(end);
  const out = [];
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(central, true)).toBe(0x02014b50);
    const nameLength = view.getUint16(central + 28, true);
    const local = view.getUint32(central + 42, true);
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    expect(view.getUint16(local + 8, true)).toBe(0); // stored
    const size = view.getUint32(local + 18, true);
    expect(view.getUint32(local + 22, true)).toBe(size);
    expect(view.getUint32(central + 16, true)).toBe(view.getUint32(local + 14, true));
    const name = text(zip.subarray(local + 30, local + 30 + nameLength));
    expect(text(zip.subarray(central + 46, central + 46 + nameLength))).toBe(name);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    out.push({ name, bytes: zip.subarray(start, start + size), crc: view.getUint32(local + 14, true) });
    central += 46 + nameLength + view.getUint16(central + 30, true) + view.getUint16(central + 32, true);
  }
  return out;
}

function elements(root: XmlElement): XmlElement[] {
  const out: XmlElement[] = [root];
  for (const c of root.children) if (c.type === 'element') out.push(...elements(c));
  return out;
}

const pixel = (img: RgbaImage, x: number, y: number) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));

/** The colours of a document's pixels that are opaque and match all 8 neighbours: the shapes' insides, away from any edge. */
function insideColors(img: RgbaImage): Set<string> {
  const out = new Set<string>();
  for (let y = 1; y < img.height - 1; y++) {
    for (let x = 1; x < img.width - 1; x++) {
      const p = pixel(img, x, y);
      if (p[3] !== 255) continue;
      let same = true;
      for (let dy = -1; dy <= 1 && same; dy++) for (let dx = -1; dx <= 1 && same; dx++) same = pixel(img, x + dx, y + dy).every((v, i) => v === p[i]);
      if (same) out.add(colorToHex({ r: p[0]!, g: p[1]!, b: p[2]! }));
    }
  }
  return out;
}

/** An SVG made by export, showing `viewBox` (document units) of the document whose box is `box`. */
function showing(svg: string, viewBox: Bounds, box: Bounds): string {
  const v = [viewBox.x - box.x, viewBox.y - box.y, viewBox.width, viewBox.height].join(' ');
  return svg.replace(/(<svg\b[^>]*?\s)viewBox="[^"]*"/, `$1viewBox="${v}"`);
}

const lightOf = (set: FaviconSet, key: string) => set.tabPaints.find((t) => t.key === key)!.light;

describe('tabColors: which colours border the tab background', { timeout: 60_000 }, () => {
  it('a colour drawn only inside other shapes does not, even where shapes only touch', async () => {
    const colors = await tabColors(tabColorShapes(), rasterizer);
    const borders = Object.fromEntries(colors.map((c) => [c.shapeIds.join(' '), c.borders]));
    expect(borders).toEqual({ disc: true, mark: false, spark: true, bar: true, veil: true, ring: true, 'ring-hole': false });
  });

  it('the pale disc in the ring touches it along pixels neither covers half of, which together they cover', async () => {
    // Without the union, these pixels would read as background and the disc would border it.
    const doc = tabColorShapes();
    const { viewBox } = iconFrame(doc, TAB_COLORS.FRAME, 'tab')!;
    const F = TAB_COLORS.FRAME;
    const f = { width: F, height: F, scale: F / viewBox.width, originX: viewBox.x, originY: viewBox.y };
    const top = await elementRaster(doc, f, rasterizer);
    const black = { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 } as const;
    const union = await renderOnFrame({ ...doc, shapes: doc.shapes.map((s) => ({ ...s, paint: black, flat: black })) }, f, rasterizer);
    const { cx, cy, r } = doc.shapes.find((s) => s.id === 'ring-hole')!.geometry as { cx: number; cy: number; r: number };
    let seam = 0;
    for (let p = 0; p < top.length; p++) {
      const x = (p % F) / f.scale + viewBox.x;
      const y = Math.floor(p / F) / f.scale + viewBox.y;
      if (top[p] === 0 && union.data[p * 4 + 3]! >= 128 && Math.abs(Math.hypot(x - cx, y - cy) - r) < 1) seam++;
    }
    expect(seam).toBeGreaterThan(0);
  });

  it('lists each flat colour once, in painting order, with the shapes painted in it', async () => {
    const doc = fixtures.find(([name]) => name === 'concept-c-kansei')![1];
    const colors = await tabColors(doc, rasterizer);
    expect(colors.map((c) => c.key)).toEqual(['#1d1e24/1', '#6b6dfc/1', '#18191f/1', '#706ff8/1']);
    expect(colors[2]!.shapeIds).toEqual(['letter-k', 'letter-a', 'letter-n', 'letter-s', 'letter-e', 'letter-i-stem']);
  });

  it('a document with no shapes has nothing to check', async () => {
    await expect(tabColors({ ...tabColorShapes(), shapes: [] }, rasterizer)).rejects.toThrow(ExportError);
  });
});

describe('tabColors: light and dark', { timeout: 60_000 }, () => {
  const all = async () => [
    ...(await tabColors(tabColorShapes(), rasterizer)).map((c) => ['tab-colors', c] as const),
    ...(await Promise.all(fixtures.map(async ([name, doc]) => (await tabColors(doc, rasterizer)).map((c) => [name, c] as const)))).flat(),
  ];

  it('judges each colour at its opacity on #ffffff and #42414d against 3:1', async () => {
    expect(colorToHex(tabBackground('light'))).toBe('#ffffff');
    expect(colorToHex(tabBackground('dark'))).toBe('#42414d');
    expect(MIN_GRAPHIC_CONTRAST).toBe(3);
    for (const [, c] of await all()) {
      for (const mode of ['light', 'dark'] as const) {
        const ratio = contrastRatio(c.paint.color, tabBackground(mode), c.paint.opacity);
        expect(c[mode].ratio).toBe(ratio);
        expect(c[mode].passes).toBe(ratio >= 3);
      }
    }
  });

  it('every suggested variant reaches 3:1 on its own background, and only a bordering colour that falls short gets one', async () => {
    let suggested = 0;
    for (const [, c] of await all()) {
      for (const mode of ['light', 'dark'] as const) {
        const s = c[mode].suggestion;
        expect(s !== null).toBe(c.borders && !c[mode].passes);
        expect(needsVariant(c, mode)).toBe(s !== null);
        if (!s) continue;
        suggested++;
        expect(contrastRatio(s.color, tabBackground(mode), s.opacity)).toBeGreaterThanOrEqual(MIN_GRAPHIC_CONTRAST);
      }
    }
    expect(suggested).toBeGreaterThan(20);
  });

  it('a suggestion is the same hue, made darker or lighter only until it passes', async () => {
    for (const [, c] of await all()) {
      for (const mode of ['light', 'dark'] as const) {
        const s = c[mode].suggestion;
        if (!s || s.opacity !== c.paint.opacity) continue;
        const ratio = contrastRatio(s.color, tabBackground(mode), s.opacity);
        expect(ratio).toBeLessThan(MIN_GRAPHIC_CONTRAST * 1.05);
        const [L0, a0, b0] = rgbToLab(c.paint.color.r, c.paint.color.g, c.paint.color.b);
        const [L1, a1, b1] = rgbToLab(s.color.r, s.color.g, s.color.b);
        expect(Math.sign(L1 - L0)).toBe(mode === 'light' ? -1 : 1);
        // Hue holds wherever there is chroma enough to have one.
        if (Math.hypot(a0, b0) >= 20 && Math.hypot(a1, b1) >= 20) {
          const turn = Math.abs(((Math.atan2(b1, a1) - Math.atan2(b0, a0) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
          expect((turn * 180) / Math.PI).toBeLessThan(3);
        }
      }
    }
  });

  it('a see-through colour no lightness lifts is made more opaque, or opaque and lighter', async () => {
    const veil = (await tabColors(tabColorShapes(), rasterizer)).find((c) => c.shapeIds[0] === 'veil')!;
    // Black at 20% over white: already as dark as it goes, so more opaque.
    expect(veil.light.suggestion).toEqual({ kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: expect.any(Number) });
    const o = veil.light.suggestion!.opacity;
    expect(contrastRatio({ r: 0, g: 0, b: 0 }, tabBackground('light'), o - 0.001)).toBeLessThan(3);
    // On dark, even white at 20% falls short, and so does black at full opacity: opaque, then lighter.
    expect(veil.dark.suggestion!.opacity).toBe(1);
    expect(rgbToLab(veil.dark.suggestion!.color.r, veil.dark.suggestion!.color.g, veil.dark.suggestion!.color.b)[0]).toBeGreaterThan(50);
  });

  it('suggestVariant gives none for a colour that passes', () => {
    const navy: SolidPaint = { kind: 'solid', color: { r: 0x1d, g: 0x35, b: 0x57 }, opacity: 1 };
    expect(suggestVariant(navy, tabBackground('light'))).toBeNull();
    expect(suggestVariant(navy, tabBackground('dark'))).not.toBeNull();
  });
});

describe('faviconSet: files', { timeout: 60_000 }, () => {
  it.each(fixtures)('%s: the files listed, at their sizes and formats', async (name, doc) => {
    const set = await setOf(name, doc);
    expect(set.files.map((f) => f.name)).toEqual([
      'favicon.ico',
      'favicon.svg',
      'apple-touch-icon.png',
      'icon-192.png',
      'icon-512.png',
      'site.webmanifest',
      'head-snippet.html',
    ]);
    expect(Object.values(FAVICON_FILES).sort()).toEqual(set.files.map((f) => f.name).sort());
    const ico = readIco(file(set, 'favicon.ico'));
    expect(ico.map((i) => [i.size, i.image.width, i.image.height])).toEqual([
      [16, 16, 16],
      [32, 32, 32],
      [48, 48, 48],
    ]);
    for (const [f, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]] as const) {
      const img = decodePng(file(set, f));
      expect([img.width, img.height]).toEqual([size, size]);
    }
    expect(parseXml(text(file(set, 'favicon.svg'))).name).toBe('svg');
    expect(JSON.parse(text(file(set, 'site.webmanifest')))).toBeTypeOf('object');
    expect(set.files.map((f) => [f.name, f.type])).toEqual([
      ['favicon.ico', 'image/x-icon'],
      ['favicon.svg', 'image/svg+xml'],
      ['apple-touch-icon.png', 'image/png'],
      ['icon-192.png', 'image/png'],
      ['icon-512.png', 'image/png'],
      ['site.webmanifest', 'application/manifest+json'],
      ['head-snippet.html', 'text/html'],
    ]);
  });

  it.each(fixtures)('%s: the manifest and the HTML snippet name exactly the files in the set', async (name, doc) => {
    const set = await setOf(name, doc);
    const snippet = text(file(set, 'head-snippet.html'));
    expect(snippet).toBe(set.snippet);
    const fromSnippet = [...snippet.matchAll(/href="\/([^"]+)"/g)].map((m) => m[1]!);
    const manifest = JSON.parse(text(file(set, 'site.webmanifest'))) as { icons: { src: string; sizes: string; type: string; purpose?: string }[] };
    const fromManifest = manifest.icons.map((i) => i.src);
    const named = new Set([...fromSnippet, ...fromManifest]);
    expect([...named].sort()).toEqual(set.files.map((f) => f.name).filter((n) => n !== 'head-snippet.html').sort());
    for (const icon of manifest.icons) {
      const img = decodePng(file(set, icon.src));
      expect(icon.sizes).toBe(`${img.width}x${img.height}`);
      expect(icon.type).toBe('image/png');
    }
  });

  it.each(fixtures)('%s: the zip holds every file, stored, with its CRC-32', async (name, doc) => {
    const set = await setOf(name, doc);
    const entries = readZip(set.zip);
    expect(entries.map((e) => e.name)).toEqual(set.files.map((f) => f.name));
    entries.forEach((e, i) => {
      expect(e.bytes).toEqual(set.files[i]!.bytes);
      expect(e.crc).toBe(crc32(set.files[i]!.bytes));
    });
  });

  it('crc32 and the zip writer agree with the standard', () => {
    expect(crc32(new Uint8Array([...'123456789'].map((c) => c.charCodeAt(0))))).toBe(0xcbf43926);
    const zip = encodeZip([{ name: 'a.txt', bytes: new Uint8Array([104, 105]) }], new Date(2026, 11, 2, 13, 14, 16));
    const view = new DataView(zip.buffer);
    expect(view.getUint16(10, true)).toBe((13 << 11) | (14 << 5) | 8);
    expect(view.getUint16(12, true)).toBe(((2026 - 1980) << 9) | (12 << 5) | 2);
    expect(zip.length).toBe(30 + 5 + 2 + 46 + 5 + 22);
  });

  it('encodeIco writes a 256 px side as 0 and refuses sizes an .ico cannot hold', () => {
    const png = new Uint8Array([1, 2, 3]);
    const ico = encodeIco([{ size: 256, png }]);
    expect(ico[6]).toBe(0);
    expect(Array.from(ico.subarray(22))).toEqual([1, 2, 3]);
    expect(() => encodeIco([{ size: 257, png }])).toThrow(RangeError);
    expect(() => encodeIco([])).toThrow(RangeError);
  });
});

describe('faviconSet: framing', { timeout: 60_000 }, () => {
  it('tab icons run edge to edge along the longer side; app icons keep the logo inside the central circle', async () => {
    // Kansei is wider than tall: its tab icons reach the left and right edges, its app icons stay inside the 80% circle.
    const doc = fixtures.find(([name]) => name === 'concept-c-kansei')![1];
    const set = await faviconSet(doc, rasterizer, { tile: null, date: DATE });
    for (const { image } of readIco(file(set, 'favicon.ico'))) {
      const s = image.width;
      const column = (x: number) => Array.from({ length: s }, (_, y) => pixel(image, x, y)[3]!).some((a) => a > 0);
      const row = (y: number) => Array.from({ length: s }, (_, x) => pixel(image, x, y)[3]!).some((a) => a > 0);
      expect(column(0) && column(s - 1)).toBe(true);
      expect(row(0) || row(s - 1)).toBe(false);
    }
    for (const f of ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png']) {
      const image = decodePng(file(set, f));
      const s = image.width;
      let furthest = 0;
      for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) if (pixel(image, x, y)[3]! > 0) furthest = Math.max(furthest, Math.hypot(x + 0.5 - s / 2, y + 0.5 - s / 2));
      // Every drawn pixel's centre within the circle, give or take the pixel itself.
      expect(furthest).toBeLessThanOrEqual(0.4 * s + Math.SQRT1_2);
      expect(furthest).toBeGreaterThan(0.4 * s - 2);
    }
  });
});

describe('faviconSet: light and dark', { timeout: 60_000 }, () => {
  it('the SVG favicon is the flat version on the tab square, using only the elements the SVGs allow plus <style>', async () => {
    for (const [name, doc] of fixtures) {
      const root = parseXml(text(file(await setOf(name, doc), 'favicon.svg')));
      const allowed = new Set(['svg', 'style', 'path', 'circle', 'ellipse', 'rect']);
      for (const el of elements(root)) {
        expect(allowed.has(el.name), `${name}: <${el.name}>`).toBe(true);
        const t = el.attributes.get('transform');
        if (t !== undefined) {
          expect(['ellipse', 'rect']).toContain(el.name);
          expect(t).toMatch(/^rotate\([-\d.]+ [-\d.]+ [-\d.]+\)$/);
        }
      }
      const [x, y, w, h] = root.attributes.get('viewBox')!.split(' ').map(Number);
      const box = logoBounds(doc)!;
      expect(w).toBe(h);
      expect(w).toBe(Math.max(box.width, box.height));
      expect(x! + w! / 2).toBeCloseTo(box.width / 2, 9);
      expect(y! + h! / 2).toBeCloseTo(box.height / 2, 9);
    }
  });

  it('light-mode colours are the fills; a <style> media query swaps in each dark-mode one', async () => {
    const doc = fixtures.find(([name]) => name === 'every-kind')![1];
    const set = await setOf('every-kind', doc);
    const root = parseXml(text(file(set, 'favicon.svg')));
    const style = root.children.find((c): c is XmlElement => c.type === 'element' && c.name === 'style')!;
    const css = style.children.map((c) => (c.type === 'text' ? c.text : '')).join('');
    expect(css).toMatch(/^@media \(prefers-color-scheme: dark\) \{ .* \}$/);
    const rules = new Map([...css.matchAll(/\.(dark-\d+) \{ fill: (#[0-9a-f]{6}); fill-opacity: ([\d.]+) \}/g)].map((m) => [m[1]!, `${m[2]}/${m[3]}`]));
    const keyOf = new Map(doc.shapes.map((s) => [s.id, paintKey(s.flat)]));
    let swapped = 0;
    for (const el of elements(root).filter((e) => e.attributes.has('id'))) {
      const t = set.tabPaints.find((p) => p.key === keyOf.get(el.attributes.get('id')!))!;
      expect(`${el.attributes.get('fill')}/${el.attributes.get('fill-opacity') ?? 1}`).toBe(paintKey(t.light));
      const cls = el.attributes.get('class');
      expect(cls === undefined).toBe(paintKey(t.light) === paintKey(t.dark));
      if (cls) {
        expect(rules.get(cls)).toBe(paintKey(t.dark));
        swapped++;
      }
    }
    expect(swapped).toBeGreaterThan(5);
  });

  it('tabIcons: the SVG favicon as each mode shows it, with no <style>', async () => {
    const doc = fixtures.find(([name]) => name === 'every-kind')![1];
    const set = await setOf('every-kind', doc);
    // Light: the SVG favicon without its <style> and its classes.
    const favicon = text(file(set, 'favicon.svg'));
    expect(set.tabIcons.light).toBe(favicon.replace(/ {2}<style>.*<\/style>\n/, '').replace(/ class="dark-\d+"/g, ''));
    // Dark: the same, each shape filled with its dark-mode colour.
    const keyOf = new Map(doc.shapes.map((s) => [s.id, paintKey(s.flat)]));
    const light = elements(parseXml(set.tabIcons.light));
    const dark = elements(parseXml(set.tabIcons.dark));
    expect(dark.map((e) => e.name)).toEqual(light.map((e) => e.name));
    expect(dark.some((e) => e.name === 'style')).toBe(false);
    let changed = 0;
    dark.forEach((el, i) => {
      const id = el.attributes.get('id');
      if (!id) return expect(el.attributes).toEqual(light[i]!.attributes);
      const t = set.tabPaints.find((p) => p.key === keyOf.get(id))!;
      expect(`${el.attributes.get('fill')}/${el.attributes.get('fill-opacity') ?? 1}`).toBe(paintKey(t.dark));
      const rest = (e: XmlElement) => [...e.attributes].filter(([k]) => k !== 'fill' && k !== 'fill-opacity');
      expect(rest(el)).toEqual(rest(light[i]!));
      if (paintKey(t.dark) !== paintKey(t.light)) changed++;
    });
    expect(changed).toBeGreaterThan(5);
  });

  it('colours that pass, and colours that do not border the background, keep their colour in both modes', async () => {
    const doc = tabColorShapes();
    const set = await faviconSet(doc, rasterizer, { date: DATE });
    for (const c of set.colors) {
      const t = set.tabPaints.find((p) => p.key === c.key)!;
      for (const mode of ['light', 'dark'] as const) {
        if (!needsVariant(c, mode)) expect(paintKey(t[mode])).toBe(c.key);
        else expect(t[mode]).toEqual(c[mode].suggestion);
      }
    }
    expect(set.colors.find((c) => c.shapeIds[0] === 'mark')!.light.passes).toBe(false);
    expect(paintKey(lightOf(set, '#ffffff/1'))).toBe('#ffffff/1');
  });

  it('the tab icons use exactly the colours picked, a failing colour kept as it is included', async () => {
    const doc = tabColorShapes();
    const colors = await tabColors(doc, rasterizer);
    const spark = colors.find((c) => c.shapeIds[0] === 'spark')!;
    const disc = colors.find((c) => c.shapeIds[0] === 'disc')!;
    const ring = colors.find((c) => c.shapeIds[0] === 'ring')!;
    expect(needsVariant(spark, 'light') && needsVariant(disc, 'dark') && needsVariant(ring, 'dark')).toBe(true);
    const picked = { kind: 'solid', color: { r: 0x80, g: 0x40, b: 0x00 }, opacity: 1 } as const;
    const set = await faviconSet(doc, rasterizer, {
      date: DATE,
      // The spark keeps its failing yellow on light; the disc takes another colour of the logo on dark, the ring any colour.
      light: { [spark.key]: spark.paint },
      dark: { [disc.key]: ring.paint, [ring.key]: picked },
    });
    expect(lightOf(set, spark.key)).toEqual(spark.paint);
    expect(set.tabPaints.find((p) => p.key === disc.key)!.dark).toEqual(ring.paint);
    expect(set.tabPaints.find((p) => p.key === ring.key)!.dark).toEqual(picked);
    // The .ico draws the light colours: every opaque inside pixel of its 48 px image is one of them.
    const light = new Set(set.tabPaints.filter((t) => t.light.opacity === 1).map((t) => colorToHex(t.light.color)));
    const inside = insideColors(readIco(file(set, 'favicon.ico'))[2]!.image);
    expect(inside.has(colorToHex(spark.paint.color))).toBe(true);
    for (const c of inside) expect(light.has(c), c).toBe(true);
    const svg = text(file(set, 'favicon.svg'));
    expect(svg).toContain(`id="spark" cx=`);
    expect(svg).toMatch(/<circle id="spark"[^>]* fill="#ffd166"/);
    expect(svg).toContain('fill: #804000; fill-opacity: 1');
  });

  it('naming a colour that needs no variant, or no colour of the logo, is an error', async () => {
    const doc = tabColorShapes();
    const colors = await tabColors(doc, rasterizer);
    const bar = colors.find((c) => c.shapeIds[0] === 'bar')!;
    const mark = colors.find((c) => c.shapeIds[0] === 'mark')!;
    await expect(faviconSet(doc, rasterizer, { light: { [bar.key]: bar.paint } })).rejects.toThrow(/passes on the light tab/);
    await expect(faviconSet(doc, rasterizer, { light: { [mark.key]: mark.paint } })).rejects.toThrow(/doesn't border/);
    await expect(faviconSet(doc, rasterizer, { dark: { '#123456/1': bar.paint } })).rejects.toThrow(/no flat colour/);
    const spark = colors.find((c) => c.shapeIds[0] === 'spark')!;
    await expect(faviconSet(doc, rasterizer, { light: { [spark.key]: { ...spark.paint, color: { r: 0.5, g: 0, b: 0 } } } })).rejects.toThrow(/whole channels/);
    await expect(faviconSet(doc, rasterizer, { light: { [spark.key]: { ...spark.paint, opacity: 2 } } })).rejects.toThrow(/opacity from 0 to 1/);
  });
});

describe('faviconSet: app icons', { timeout: 60_000 }, () => {
  const doc = fixtures.find(([name]) => name === 'every-kind')![1];

  it('the tile is the background colour by default, and with it the manifest offers the 512 px icon as maskable', async () => {
    const set = await setOf('every-kind', doc);
    for (const f of ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png']) {
      const img = decodePng(file(set, f));
      expect(pixel(img, 0, 0)).toEqual([0xfa, 0xf8, 0xf9, 255]);
      for (let i = 3; i < img.data.length; i += 4) expect(img.data[i]).toBe(255);
    }
    const manifest = JSON.parse(text(file(set, 'site.webmanifest'))) as { icons: { src: string; purpose?: string }[] };
    expect(manifest.icons.filter((i) => i.purpose === 'maskable').map((i) => i.src)).toEqual(['icon-512.png']);
  });

  it('a tile of another colour, or none: then transparent, and nothing maskable', async () => {
    const red: Color = { r: 255, g: 0, b: 0 };
    const tiled = await faviconSet(doc, rasterizer, { tile: red, date: DATE });
    expect(pixel(decodePng(file(tiled, 'icon-192.png')), 0, 0)).toEqual([255, 0, 0, 255]);
    const bare = await faviconSet(doc, rasterizer, { tile: null, date: DATE });
    const img = decodePng(file(bare, 'icon-192.png'));
    expect(pixel(img, 0, 0)[3]).toBe(0);
    const manifest = JSON.parse(text(file(bare, 'site.webmanifest'))) as { icons: { purpose?: string }[] };
    expect(manifest.icons.some((i) => i.purpose)).toBe(false);
    // The tile is the transparent icon drawn over it.
    const tiledImg = decodePng(file(tiled, 'icon-192.png'));
    for (let p = 0; p < img.data.length; p += 4) {
      const a = img.data[p + 3]! / 255;
      for (let ch = 0; ch < 3; ch++) expect(Math.abs(tiledImg.data[p + ch]! - (img.data[p + ch]! * a + [255, 0, 0][ch]! * (1 - a)))).toBeLessThanOrEqual(1);
    }
  });

  it('app icons are the gradient version unless the flat one is picked', async () => {
    const flat512 = await faviconSet(doc, rasterizer, { tile: null, appVersions: { 512: 'flat' }, date: DATE });
    const flats = new Set(doc.shapes.map((s) => colorToHex(s.flat.color)));
    for (const c of insideColors(decodePng(file(flat512, 'icon-512.png')))) expect(flats.has(c), c).toBe(true);
    // Fades: hundreds of opaque colours that are no flat colour.
    const gradient = decodePng(file(flat512, 'icon-192.png'));
    const opaque = new Set<string>();
    for (let p = 0; p < gradient.data.length; p += 4) if (gradient.data[p + 3] === 255) opaque.add(colorToHex({ r: gradient.data[p]!, g: gradient.data[p + 1]!, b: gradient.data[p + 2]! }));
    expect([...opaque].filter((c) => !flats.has(c)).length).toBeGreaterThan(500);
  });
});

describe('faviconSet: seams', { timeout: 60_000 }, () => {
  // Where two shapes only touch, each edge is smoothed on its own and a faint
  // line of background shows between them. Drawn 16 times as large and
  // averaged down, at most 5% of the background shows through.
  const doc = touchingShapes();
  const box = logoBounds(doc)!;
  const outlines = exportSvg(touchingOutlines(), { version: 'flat' });

  /** Per pixel inside the outlines (fully covered when they are drawn alone), how much background shows. */
  function seams(icon: RgbaImage, reference: RgbaImage): number {
    let worst = 0;
    for (let p = 3; p < icon.data.length; p += 4) if (reference.data[p] === 255) worst = Math.max(worst, 1 - icon.data[p]! / 255);
    return worst;
  }

  it('in the .ico and the PNGs, at most 5% background shows where two shapes share a boundary', async () => {
    expect(logoBounds(touchingOutlines())).toEqual(box);
    const set = await faviconSet(doc, rasterizer, { tile: null, appVersions: { 180: 'flat' }, date: DATE });
    const icons: [number, RgbaImage, Bounds][] = [
      ...readIco(file(set, 'favicon.ico')).map(({ size, image }) => [size, image, iconFrame(doc, size, 'tab')!.viewBox] as [number, RgbaImage, Bounds]),
      ...(['apple-touch-icon.png', 'icon-192.png', 'icon-512.png'] as const).map((f) => {
        const image = decodePng(file(set, f));
        return [image.width, image, iconFrame(doc, image.width, 'app')!.viewBox] as [number, RgbaImage, Bounds];
      }),
    ];
    expect(icons.map(([size]) => size)).toEqual([16, 32, 48, 180, 192, 512]);
    let unsampled = 0;
    for (const [size, icon, viewBox] of icons) {
      const reference = await drawIcon(showing(outlines, viewBox, box), size, rasterizer);
      expect(seams(icon, reference), `${size} px`).toBeLessThanOrEqual(0.05);
      // Drawn once at the icon's size instead, the lines show through more.
      const once = await rasterizer.rasterize(showing(exportSvg(doc, { version: 'flat' }), viewBox, box), size, size);
      unsampled = Math.max(unsampled, seams(once, reference));
    }
    expect(unsampled).toBeGreaterThan(0.1);
    expect(FAVICON.SUPERSAMPLE).toBe(16);
  });
});

describe('faviconSet: samples', { timeout: 60_000 }, () => {
  // The sets the owner checks in browser tabs (fixtures/exports/README.md),
  // and the browser tests load (apps/web/e2e/favicon.spec.ts). Text files are
  // file snapshots, which `npx vitest run -u` rewrites; the images are
  // compared by pixel, and LR_UPDATE_SAMPLES=1 rewrites them.
  const dir = (name: string) => new URL(`../../../fixtures/exports/favicon/${name}/`, import.meta.url);

  /** Within 2 levels at every pixel, colour weighted by alpha: a nearly clear pixel's colour shows as little as it is drawn. */
  function sameImage(actual: RgbaImage, expected: RgbaImage, what: string) {
    expect([actual.width, actual.height], what).toEqual([expected.width, expected.height]);
    const a = actual.data;
    const e = expected.data;
    let worst = 0;
    for (let p = 0; p < a.length; p += 4) {
      worst = Math.max(worst, Math.abs(a[p + 3]! - e[p + 3]!));
      for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs((a[p + c]! * a[p + 3]!) / 255 - (e[p + c]! * e[p + 3]!) / 255));
    }
    expect(worst, what).toBeLessThanOrEqual(2);
  }

  it.each(fixtures)('%s: the committed set is what export makes now', async (name, doc) => {
    const set = await setOf(name, doc);
    mkdirSync(dir(name), { recursive: true });
    for (const f of set.files) {
      const path = new URL(f.name, dir(name));
      if (f.type.startsWith('image/') && f.type !== 'image/svg+xml') {
        if (process.env.LR_UPDATE_SAMPLES === '1' || (!existsSync(path) && !process.env.CI)) writeFileSync(path, f.bytes);
        const committed = new Uint8Array(readFileSync(path));
        if (f.name.endsWith('.ico')) {
          const a = readIco(f.bytes);
          const b = readIco(committed);
          expect(a.map((i) => i.size)).toEqual(b.map((i) => i.size));
          a.forEach((im, i) => sameImage(im.image, b[i]!.image, `${f.name} ${im.size}`));
        } else {
          sameImage(decodePng(f.bytes), decodePng(committed), f.name);
        }
      } else {
        await expect(text(f.bytes)).toMatchFileSnapshot(path.pathname);
      }
    }
    await expect(previewPage(name, set)).toMatchFileSnapshot(new URL('index.html', dir(name)).pathname);
  });
});

/** A page using the HTML snippet, showing each icon at its size on the current mode's tab background. */
function previewPage(name: string, set: FaviconSet): string {
  const tab = (mode: 'light' | 'dark') => colorToHex(tabBackground(mode));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${name}: favicon set</title>
${set.snippet.trim()}
<style>
  :root { color-scheme: light dark; background: ${tab('light')}; color: #15141a; font: 14px/1.5 system-ui, sans-serif; }
  @media (prefers-color-scheme: dark) { :root { background: ${tab('dark')}; color: #fbfbfe; } }
  body { margin: 2rem; }
  .row { display: flex; gap: 1.5rem; align-items: end; flex-wrap: wrap; margin: 1rem 0 2rem; }
  figure { margin: 0; text-align: center; }
  figcaption { font-size: 12px; opacity: 0.7; }
</style>
</head>
<body>
<h1>${name}</h1>
<p>Serve this folder as a site's root (for example <code>python3 -m http.server</code> in it) and open it in Chrome and in Firefox.
The tab shows the SVG favicon. Switch the system between light and dark mode: the tab icon and this page follow it.</p>
<h2>Tab icons</h2>
<div class="row">
  <figure><img src="favicon.svg" width="16" height="16" alt=""><figcaption>SVG, 16 px</figcaption></figure>
  <figure><img src="favicon.svg" width="32" height="32" alt=""><figcaption>SVG, 32 px</figcaption></figure>
  <figure><img src="favicon.svg" width="48" height="48" alt=""><figcaption>SVG, 48 px</figcaption></figure>
  <figure><img src="favicon.ico" width="32" height="32" alt=""><figcaption>.ico, light colours</figcaption></figure>
</div>
<h2>App icons</h2>
<div class="row">
  <figure><img src="apple-touch-icon.png" width="180" height="180" alt=""><figcaption>Apple touch icon, 180 px</figcaption></figure>
  <figure><img src="icon-192.png" width="192" height="192" alt=""><figcaption>192 px</figcaption></figure>
  <figure><img src="icon-512.png" width="512" height="512" alt=""><figcaption>512 px</figcaption></figure>
</div>
</body>
</html>
`;
}
