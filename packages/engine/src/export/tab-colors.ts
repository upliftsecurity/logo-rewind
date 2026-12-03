// Light and dark for the tab icons (docs/EXPORT.md, "Light and dark"): which
// flat colours border the tab background, how each fares on a light and a
// dark tab, and a variant of the same hue for each that falls short.
import type { Bounds, Color, LogoDocument, SolidPaint } from '../model/types.ts';
import type { Rasterizer } from '../raster/rasterizer.ts';
import { colorToHex, colorsEqual } from '../model/color.ts';
import { MIN_GRAPHIC_CONTRAST, TAB_BACKGROUND_DARK, TAB_BACKGROUND_LIGHT, contrastRatio, labToRgb, rgbToLab } from '../measure/color-math.ts';
import type { Frame } from '../measure/frame.ts';
import { elementRaster, renderOnFrame } from '../measure/render.ts';
import { iconFrame } from './frame.ts';
import { ExportError, SVG_EXPORT } from './svg.ts';
import { withoutGlows } from '../model/glow.ts';

export const TAB_COLORS = {
  /** Px across the square a tab icon shows, drawn this large to find which shapes border the background. */
  FRAME: 1024,
};

/** The tab's colour scheme. */
export type TabMode = 'light' | 'dark';

const hex = (s: string): Color => ({ r: parseInt(s.slice(1, 3), 16), g: parseInt(s.slice(3, 5), 16), b: parseInt(s.slice(5, 7), 16) });

/** The tab background each mode is judged on: TAB_BACKGROUND_LIGHT and TAB_BACKGROUND_DARK. */
export function tabBackground(mode: TabMode): Color {
  return hex(mode === 'light' ? TAB_BACKGROUND_LIGHT : TAB_BACKGROUND_DARK);
}

/** How one flat colour fares on one tab background. */
export interface ModeCheck {
  /** Its contrast ratio, drawn at its opacity over the background. */
  ratio: number;
  /** Whether the ratio reaches MIN_GRAPHIC_CONTRAST. */
  passes: boolean;
  /**
   * For a colour that borders the background and doesn't pass: the same hue
   * made darker or lighter until it does. Null otherwise.
   */
  suggestion: SolidPaint | null;
}

/** One flat colour of the logo, as the tab icons draw it. */
export interface TabColor {
  /** Names the colour: its hex and its opacity as the flat SVG writes them, `#ffd166/1`. */
  key: string;
  /** The colour as written: whole channels, opacity to SVG_EXPORT.FINE_PLACES. */
  paint: SolidPaint;
  /** The shapes painted in it, in painting order. */
  shapeIds: string[];
  /** Whether a shape painted in it shows an edge against the tab background. */
  borders: boolean;
  light: ModeCheck;
  dark: ModeCheck;
}

/** Whether a colour gets a variant in that mode: it borders the background and falls short of MIN_GRAPHIC_CONTRAST there. */
export function needsVariant(c: TabColor, mode: TabMode): boolean {
  return c.borders && !c[mode].passes;
}

const opacityAsWritten = (v: number) => Math.round(v * 10 ** SVG_EXPORT.FINE_PLACES) / 10 ** SVG_EXPORT.FINE_PLACES;

/** A flat colour as the flat SVG writes it. */
export function writtenPaint(p: SolidPaint): SolidPaint {
  return { kind: 'solid', color: { ...p.color }, opacity: opacityAsWritten(p.opacity) };
}

/** The key naming a flat colour (TabColor.key). */
export function paintKey(p: SolidPaint): string {
  return `${colorToHex(p.color)}/${opacityAsWritten(p.opacity)}`;
}

/** Whether two flat colours are written the same. */
export function samePaint(a: SolidPaint, b: SolidPaint): boolean {
  return colorsEqual(a.color, b.color) && opacityAsWritten(a.opacity) === opacityAsWritten(b.opacity);
}

function passes(p: SolidPaint, background: Color): boolean {
  return contrastRatio(p.color, background, p.opacity) >= MIN_GRAPHIC_CONTRAST;
}

/**
 * The sRGB colour at CIELAB lightness L and hue angle h with as much chroma,
 * up to C, as sRGB holds there, rounded to whole channels.
 */
function hueAt(L: number, C: number, h: number): Color {
  const at = (c: number) => labToRgb(L, c * Math.cos(h), c * Math.sin(h));
  // Within half a step of the range, a channel rounds into it.
  const fits = (rgb: number[]) => rgb.every((v) => v >= -0.5 && v <= 255.5);
  let rgb = at(C);
  if (!fits(rgb)) {
    let lo = 0;
    let hi = C;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (fits(at(mid))) lo = mid;
      else hi = mid;
    }
    rgb = at(lo);
  }
  const channel = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
  return { r: channel(rgb[0]), g: channel(rgb[1]), b: channel(rgb[2]) };
}

/**
 * The colour's hue at the CIELAB lightness nearest its own that passes on
 * the background, at the given opacity, or null when no lightness does.
 */
function nearestLightness(color: Color, opacity: number, background: Color): { paint: SolidPaint; change: number } | null {
  const [L0, a0, b0] = rgbToLab(color.r, color.g, color.b);
  const C = Math.hypot(a0, b0);
  const h = Math.atan2(b0, a0);
  const make = (L: number): SolidPaint => ({ kind: 'solid', color: hueAt(L, C, h), opacity });
  let best: { paint: SolidPaint; change: number } | null = null;
  for (const end of [0, 100]) {
    if (!passes(make(end), background)) continue;
    // Where it starts to pass, found by halving between its own lightness
    // and that end.
    let fail = L0;
    let pass = end;
    for (let i = 0; i < 40; i++) {
      const mid = (fail + pass) / 2;
      if (passes(make(mid), background)) pass = mid;
      else fail = mid;
    }
    const change = Math.abs(pass - L0);
    if (!best || change < best.change) best = { paint: make(pass), change };
  }
  return best;
}

/**
 * A variant of a flat colour that reaches MIN_GRAPHIC_CONTRAST on the
 * background, or null when the colour already does. The same hue, made darker
 * or lighter in CIELAB, keeping its chroma where sRGB holds it, by as little
 * as passes. A see-through colour that no lightness lifts enough at its
 * opacity is made more opaque instead, by as little as passes; if even fully
 * opaque it falls short, it is made opaque and then darker or lighter.
 */
export function suggestVariant(paint: SolidPaint, background: Color): SolidPaint | null {
  const p = writtenPaint(paint);
  if (passes(p, background)) return null;
  const atOpacity = nearestLightness(p.color, p.opacity, background);
  if (atOpacity) return atOpacity.paint;
  const k = 10 ** SVG_EXPORT.FINE_PLACES;
  if (passes({ ...p, opacity: 1 }, background)) {
    // Seen over the background, the colour moves steadily away from it as
    // opacity rises: the least opacity that passes is found by halving.
    let fail = Math.round(p.opacity * k);
    let pass = k;
    while (pass - fail > 1) {
      const mid = Math.floor((fail + pass) / 2);
      if (passes({ ...p, opacity: mid / k }, background)) pass = mid;
      else fail = mid;
    }
    return { ...p, opacity: pass / k };
  }
  const opaque = nearestLightness(p.color, 1, background);
  if (!opaque) throw new Error(`No colour reaches ${MIN_GRAPHIC_CONTRAST}:1 on ${colorToHex(background)}`);
  return opaque.paint;
}

const BLACK = { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 } as const;

/**
 * Indexes into `doc.shapes` of the shapes that show an edge against the tab
 * background, on the tab icon's square drawn TAB_COLORS.FRAME px across: a
 * pixel where the shape is the topmost one covering at least half of it,
 * next to (8 neighbours) a pixel the shapes together cover less than half of,
 * or to the square's edge. Where two shapes only touch, each covers less than
 * half of the pixels along the line between them, but together they cover
 * them, so that line isn't background.
 */
async function borderingShapes(doc: LogoDocument, viewBox: Bounds, rasterizer: Rasterizer): Promise<Set<number>> {
  const F = TAB_COLORS.FRAME;
  const f: Frame = { width: F, height: F, scale: F / viewBox.width, originX: viewBox.x, originY: viewBox.y };
  const top = await elementRaster(doc, f, rasterizer);
  const all: LogoDocument = { ...withoutGlows(doc), gradients: [], shapes: doc.shapes.map((s) => ({ ...s, paint: BLACK, flat: BLACK })) };
  const union = (await renderOnFrame(all, f, rasterizer)).data;
  const background = (x: number, y: number) => x < 0 || y < 0 || x >= F || y >= F || union[(y * F + x) * 4 + 3]! < 128;
  const out = new Set<number>();
  for (let y = 0; y < F; y++) {
    for (let x = 0; x < F; x++) {
      const t = top[y * F + x]!;
      if (t === 0 || out.has(t - 1)) continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && background(x + dx, y + dy)) out.add(t - 1);
        }
      }
    }
  }
  return out;
}

function modeCheck(paint: SolidPaint, borders: boolean, mode: TabMode): ModeCheck {
  const background = tabBackground(mode);
  const ratio = contrastRatio(paint.color, background, paint.opacity);
  const ok = ratio >= MIN_GRAPHIC_CONTRAST;
  return { ratio, passes: ok, suggestion: borders && !ok ? suggestVariant(paint, background) : null };
}

/**
 * Checks the logo's flat colours for the tab icons: each colour once, in the
 * order the shapes are painted, with whether it borders the tab background
 * and its contrast on the light and the dark tab, with a suggested variant
 * where it borders the background and falls short. Shapes whose flat colour
 * is fully transparent draw nothing, so they are left out.
 */
export async function tabColors(doc: LogoDocument, rasterizer: Rasterizer): Promise<TabColor[]> {
  const framed = iconFrame(doc, TAB_COLORS.FRAME, 'tab');
  if (!framed) throw new ExportError('The document has no shapes to export');
  const drawn = doc.shapes.filter((s) => opacityAsWritten(s.flat.opacity) > 0);
  const bordering = await borderingShapes({ ...doc, shapes: drawn }, framed.viewBox, rasterizer);
  const byKey = new Map<string, { paint: SolidPaint; shapes: { id: string; order: number }[]; borders: boolean }>();
  drawn.forEach((s, i) => {
    const key = paintKey(s.flat);
    let entry = byKey.get(key);
    if (!entry) byKey.set(key, (entry = { paint: writtenPaint(s.flat), shapes: [], borders: false }));
    entry.shapes.push({ id: s.id, order: s.order });
    if (bordering.has(i)) entry.borders = true;
  });
  return [...byKey.entries()]
    .map(([key, e]) => {
      const shapes = e.shapes.sort((a, b) => a.order - b.order);
      return {
        first: shapes[0]!.order,
        color: {
          key,
          paint: e.paint,
          shapeIds: shapes.map((s) => s.id),
          borders: e.borders,
          light: modeCheck(e.paint, e.borders, 'light'),
          dark: modeCheck(e.paint, e.borders, 'dark'),
        },
      };
    })
    .sort((a, b) => a.first - b.first)
    .map((c) => c.color);
}
