// The favicon set (docs/EXPORT.md, "Favicons"): the .ico, the app-icon PNGs,
// the SVG favicon that follows light and dark mode, the manifest and the
// HTML snippet, together in one zip.
import type { Bounds, Color, LogoDocument, RgbaImage, SolidPaint } from '../model/types.ts';
import type { Rasterizer } from '../raster/rasterizer.ts';
import { colorToHex, isValidColor } from '../model/color.ts';
import { createImage, resizeArea } from '../image/image.ts';
import { encodePng } from '../image/png.ts';
import { compositeOver } from '../measure/color-math.ts';
import { element, type XmlElement } from '../svg/xml.ts';
import { iconFrame, type IconKind } from './frame.ts';
import { encodeIco } from './ico.ts';
import { cleanSvg, svgFileText, type CleanSvg, type SvgVersion } from './svg.ts';
import { needsVariant, paintKey, samePaint, tabColors, writtenPaint, type TabColor, type TabMode } from './tab-colors.ts';
import { encodeUtf8 } from './utf8.ts';
import { encodeZip } from './zip.ts';

/** The sizes of the app icons, px: the Apple touch icon, then the manifest's two. */
export type AppIconSize = 180 | 192 | 512;

export const FAVICON = {
  /** The .ico's images, px. */
  ICO_SIZES: [16, 32, 48] as const,
  /** The app icons, px. */
  APP_SIZES: [180, 192, 512] as const,
  /**
   * Each PNG and .ico image is drawn this many times its size, then scaled
   * down by averaging. Where two shapes only touch, the faint line of
   * background between them thins to about 1/16 of what drawing at the
   * icon's size leaves; where four shapes meet at a point, two such lines
   * cross in one pixel, and 8 times would leave up to 5.5% there.
   */
  SUPERSAMPLE: 16,
  /** Px: the largest side drawn in one piece. A larger drawing is made in square tiles of whole icon pixels, at most this side. */
  MAX_TILE: 2048,
};

/** The files of the set, by what they are. */
export const FAVICON_FILES = {
  ico: 'favicon.ico',
  svg: 'favicon.svg',
  appleTouchIcon: 'apple-touch-icon.png',
  icon192: 'icon-192.png',
  icon512: 'icon-512.png',
  manifest: 'site.webmanifest',
  snippet: 'head-snippet.html',
};

const APP_FILES: Record<AppIconSize, string> = {
  180: FAVICON_FILES.appleTouchIcon,
  192: FAVICON_FILES.icon192,
  512: FAVICON_FILES.icon512,
};

export interface FaviconOptions {
  /** The version each app icon is drawn in. Default 'gradient' for each; the tab icons are always flat. */
  appVersions?: Partial<Record<AppIconSize, SvgVersion>>;
  /**
   * The colour of the solid tile behind the logo in the app icons, or null
   * for none, leaving them transparent. Default: the document's background,
   * none when it has none.
   */
  tile?: Color | null;
  /**
   * The colour the tab icons draw each flat colour in on a light tab, by
   * TabColor key, for colours that need a variant there (needsVariant). Any
   * colour will do, a failing one included. A colour that needs a variant and
   * isn't named gets its suggestion. Naming a colour that doesn't need one is
   * a RangeError.
   */
  light?: Readonly<Record<string, SolidPaint>>;
  /** As `light`, on a dark tab. */
  dark?: Readonly<Record<string, SolidPaint>>;
  /** The files' date in the zip. Default: now. */
  date?: Date;
}

/** One file of the set. */
export interface FaviconFile {
  name: string;
  /** Its media type. */
  type: string;
  bytes: Uint8Array;
}

/** What one flat colour is drawn in by the tab icons. */
export interface TabPaint {
  key: string;
  light: SolidPaint;
  dark: SolidPaint;
}

export interface FaviconSet {
  /** The files, in the zip's order. */
  files: FaviconFile[];
  /** Every file in one zip, at its root. */
  zip: Uint8Array;
  /** The HTML to paste into a page's <head>, also in the set as FAVICON_FILES.snippet. */
  snippet: string;
  /** The light and dark check of the flat colours (tabColors). */
  colors: TabColor[];
  /** The colours the tab icons draw, each flat colour once, in the order of `colors`. */
  tabPaints: TabPaint[];
  /** The tab icon as each mode shows it: the SVG favicon in that mode's colours, with no <style>. For previews. */
  tabIcons: Record<TabMode, string>;
}

/** The tree showing `viewBox`, a square of the document, as wide and high as the square is in document units. */
function framed(svg: CleanSvg, viewBox: Bounds): XmlElement {
  const attributes = new Map(svg.root.attributes);
  const n = (v: number) => String(Math.round(v * 1e6) / 1e6);
  attributes.set('width', n(viewBox.width));
  attributes.set('height', n(viewBox.height));
  attributes.set('viewBox', [viewBox.x - svg.box.x, viewBox.y - svg.box.y, viewBox.width, viewBox.height].map(n).join(' '));
  return { ...svg.root, attributes };
}

/** The square of the document an icon kind shows (it is the same at every size). */
function frameOf(doc: LogoDocument, kind: IconKind): Bounds {
  return iconFrame(doc, 1, kind)!.viewBox;
}

/** The SVG with its root's viewBox replaced. */
function withViewBox(svg: string, v: Bounds): string {
  const open = /<svg\b[^>]*>/.exec(svg)!;
  const tag = open[0].replace(/\sviewBox\s*=\s*("[^"]*"|'[^']*')/, ` viewBox="${[v.x, v.y, v.width, v.height].join(' ')}"`);
  return svg.slice(0, open.index) + tag + svg.slice(open.index + open[0].length);
}

/**
 * Draws a square SVG as an icon `size` px across: drawn FAVICON.SUPERSAMPLE
 * times as large, in tiles no larger than FAVICON.MAX_TILE, then scaled down
 * by averaging. Straight alpha, transparent where nothing is drawn.
 */
export async function drawIcon(svg: string, size: number, rasterizer: Rasterizer): Promise<RgbaImage> {
  if (!Number.isInteger(size) || size < 1) throw new RangeError(`An icon is a whole number of px across, not ${size}`);
  const k = FAVICON.SUPERSAMPLE;
  const step = Math.max(1, Math.floor(FAVICON.MAX_TILE / k));
  if (size <= step) return resizeArea(await rasterizer.rasterize(svg, size * k, size * k), size, size);
  const m = /<svg\b[^>]*\sviewBox\s*=\s*["']([^"']*)["']/.exec(svg);
  if (!m) throw new Error('The SVG has no viewBox');
  const [x, y, w, h] = m[1]!.trim().split(/[\s,]+/).map(Number) as [number, number, number, number];
  const out = createImage(size, size);
  for (let ty = 0; ty < size; ty += step) {
    for (let tx = 0; tx < size; tx += step) {
      const tw = Math.min(step, size - tx);
      const th = Math.min(step, size - ty);
      const part = withViewBox(svg, { x: x + (tx * w) / size, y: y + (ty * h) / size, width: (tw * w) / size, height: (th * h) / size });
      const tile = resizeArea(await rasterizer.rasterize(part, tw * k, th * k), tw, th);
      for (let row = 0; row < th; row++) out.data.set(tile.data.subarray(row * tw * 4, (row + 1) * tw * 4), ((ty + row) * size + tx) * 4);
    }
  }
  return out;
}

/** The paint each colour is drawn in for one mode, checked against the colours that need one. */
function modePaints(colors: TabColor[], mode: TabMode, picked: Readonly<Record<string, SolidPaint>> = {}): Map<string, SolidPaint> {
  const out = new Map<string, SolidPaint>();
  for (const c of colors) {
    if (!needsVariant(c, mode)) {
      out.set(c.key, c.paint);
      continue;
    }
    out.set(c.key, writtenPaint(picked[c.key] ?? c[mode].suggestion!));
  }
  for (const [key, paint] of Object.entries(picked)) {
    const c = colors.find((x) => x.key === key);
    if (!c) throw new RangeError(`The logo has no flat colour ${key}`);
    if (!isValidColor(paint.color) || !(paint.opacity >= 0 && paint.opacity <= 1)) {
      throw new RangeError(`The ${mode}-mode colour picked for ${key} needs whole channels from 0 to 255 and an opacity from 0 to 1`);
    }
    if (!needsVariant(c, mode)) {
      throw new RangeError(
        c.borders ? `${key} passes on the ${mode} tab, so it keeps its colour` : `${key} doesn't border the tab background, so it keeps its colour`,
      );
    }
  }
  return out;
}

const css = (p: SolidPaint) => `fill: ${colorToHex(p.color)}; fill-opacity: ${p.opacity}`;

/**
 * The SVG favicon: `root`, the flat version in its light-mode colours on the
 * tab square, with a <style> that paints each colour that has a different
 * dark-mode one in that when the page is in dark mode.
 */
function svgFavicon(doc: LogoDocument, root: XmlElement, light: Map<string, SolidPaint>, dark: Map<string, SolidPaint>): string {
  // One class per colour that changes, numbered in the order of `light`.
  const classes = new Map<string, string>();
  for (const [key, paint] of light) if (!samePaint(paint, dark.get(key)!)) classes.set(key, `dark-${classes.size + 1}`);
  if (!classes.size) return svgFileText(root);
  const classOf = new Map(doc.shapes.map((s) => [s.id, classes.get(paintKey(s.flat))]));
  const children = root.children.map((child) => {
    const cls = child.type === 'element' ? classOf.get(child.attributes.get('id') ?? '') : undefined;
    if (!cls || child.type !== 'element') return child;
    return { ...child, attributes: new Map([...child.attributes, ['class', cls]]) };
  });
  const rules = [...classes].map(([key, cls]) => `.${cls} { ${css(dark.get(key)!)} }`).join(' ');
  const style = element('style', {}, [{ type: 'text', text: `@media (prefers-color-scheme: dark) { ${rules} }` }]);
  return svgFileText({ ...root, children: [style, ...children] });
}

/** The HTML for a page's <head>, naming the files at the site's root. */
export function faviconSnippet(): string {
  return [
    // "32x32": with no size Chrome takes the .ico over the SVG, and with "any" it downloads both.
    `<link rel="icon" href="/${FAVICON_FILES.ico}" sizes="32x32">`,
    `<link rel="icon" href="/${FAVICON_FILES.svg}" type="image/svg+xml">`,
    `<link rel="apple-touch-icon" href="/${FAVICON_FILES.appleTouchIcon}">`,
    `<link rel="manifest" href="/${FAVICON_FILES.manifest}">`,
    '',
  ].join('\n');
}

/** The web app manifest: the 192 and 512 px icons, and the 512 px one as maskable when it has a tile. */
function manifest(tiled: boolean): string {
  const icon = (size: 192 | 512, purpose?: string) => ({ src: APP_FILES[size], sizes: `${size}x${size}`, type: 'image/png', ...(purpose ? { purpose } : {}) });
  const icons = [icon(192), icon(512)];
  if (tiled) icons.push(icon(512, 'maskable'));
  return `${JSON.stringify({ icons }, null, 2)}\n`;
}

/**
 * Makes the favicon set of a document (docs/EXPORT.md, "Favicons"). The tab
 * icons (the .ico and the SVG favicon) are the flat version on the tab
 * square; the .ico in the light-mode colours. The app icons are on the app
 * square, in the version picked, on the tile when there is one. Throws as
 * exportSvg does, and a RangeError for a variant named for a colour that
 * doesn't need one.
 */
export async function faviconSet(doc: LogoDocument, rasterizer: Rasterizer, options: FaviconOptions = {}): Promise<FaviconSet> {
  const colors = await tabColors(doc, rasterizer);
  const light = modePaints(colors, 'light', options.light);
  const dark = modePaints(colors, 'dark', options.dark);
  const tile = options.tile === undefined ? doc.background : options.tile;
  const files: FaviconFile[] = [];

  // A shape whose flat colour is fully transparent has no colour to check; it keeps its own.
  const tabTreeIn = (paints: Map<string, SolidPaint>) =>
    framed(cleanSvg({ ...doc, shapes: doc.shapes.map((s) => ({ ...s, flat: paints.get(paintKey(s.flat)) ?? s.flat })) }, 'flat'), frameOf(doc, 'tab'));
  const tabTree = tabTreeIn(light);
  const tabSvg = svgFileText(tabTree);
  const ico = [];
  for (const size of FAVICON.ICO_SIZES) ico.push({ size, png: encodePng(await drawIcon(tabSvg, size, rasterizer)) });
  files.push({ name: FAVICON_FILES.ico, type: 'image/x-icon', bytes: encodeIco(ico) });
  files.push({ name: FAVICON_FILES.svg, type: 'image/svg+xml', bytes: encodeUtf8(svgFavicon(doc, tabTree, light, dark)) });

  const appFrame = frameOf(doc, 'app');
  const appSvgs = new Map<SvgVersion, string>();
  for (const size of FAVICON.APP_SIZES) {
    const version = options.appVersions?.[size] ?? 'gradient';
    let svg = appSvgs.get(version);
    if (!svg) appSvgs.set(version, (svg = svgFileText(framed(cleanSvg(doc, version), appFrame))));
    const icon = await drawIcon(svg, size, rasterizer);
    files.push({ name: APP_FILES[size], type: 'image/png', bytes: encodePng(tile ? compositeOver(icon, tile) : icon) });
  }

  files.push({ name: FAVICON_FILES.manifest, type: 'application/manifest+json', bytes: encodeUtf8(manifest(tile !== null)) });
  const snippet = faviconSnippet();
  files.push({ name: FAVICON_FILES.snippet, type: 'text/html', bytes: encodeUtf8(snippet) });

  return {
    files,
    zip: encodeZip(files, options.date ?? new Date()),
    snippet,
    colors,
    tabPaints: colors.map((c) => ({ key: c.key, light: light.get(c.key)!, dark: dark.get(c.key)! })),
    tabIcons: { light: tabSvg, dark: svgFileText(tabTreeIn(dark)) },
  };
}
