// The export panel's plain workings: the visitor's choices for the favicon
// set and what they send the worker, contrast as the panel shows it, the
// names of downloaded files, and the images inside an .ico.
import {
  MIN_GRAPHIC_CONTRAST,
  colorToHex,
  contrastRatio,
  needsVariant,
  tabBackground,
  type AppIconSize,
  type Color,
  type SolidPaint,
  type SvgVersion,
  type TabColor,
  type TabMode,
} from '@logo-rewind/engine';
import type { FaviconChoices } from './protocol.ts';

export const TAB_MODES: readonly TabMode[] = ['light', 'dark'];

/** The app icons, as the panel names them. */
export const APP_ICON_NAMES: Record<AppIconSize, string> = {
  180: 'Apple touch icon, 180 px',
  192: 'App icon, 192 px',
  512: 'App icon, 512 px',
};

/** What the visitor picked for a colour that needs a variant in one mode. */
export type VariantPick =
  /** The suggested variant. */
  | { kind: 'suggestion' }
  /** The colour as it is, though it falls short. */
  | { kind: 'keep' }
  /** Another colour of the logo, by TabColor key. */
  | { kind: 'logo'; key: string }
  /** Any colour, at the colour's own opacity. */
  | { kind: 'any'; color: Color };

export interface ExportChoices {
  appVersions: Record<AppIconSize, SvgVersion>;
  /** The tile's colour, null for none, or 'background' for the logo's background colour (none when it has none). */
  tile: Color | null | 'background';
  /** By mode, then by TabColor key. A colour not named gets its suggestion. */
  picks: Record<TabMode, Record<string, VariantPick>>;
}

export const DEFAULT_CHOICES: ExportChoices = {
  appVersions: { 180: 'gradient', 192: 'gradient', 512: 'gradient' },
  tile: 'background',
  picks: { light: {}, dark: {} },
};

/** The pick for a colour in a mode: the suggestion unless the visitor picked otherwise. */
export function pickOf(choices: ExportChoices, mode: TabMode, key: string): VariantPick {
  return choices.picks[mode][key] ?? { kind: 'suggestion' };
}

/** The colour a pick stands for. A pick of a colour the logo doesn't have falls back to the suggestion. */
export function pickedPaint(c: TabColor, mode: TabMode, pick: VariantPick, colors: readonly TabColor[]): SolidPaint {
  const suggestion = c[mode].suggestion ?? c.paint;
  switch (pick.kind) {
    case 'suggestion':
      return suggestion;
    case 'keep':
      return c.paint;
    case 'logo':
      return colors.find((x) => x.key === pick.key)?.paint ?? suggestion;
    case 'any':
      return { kind: 'solid', color: pick.color, opacity: c.paint.opacity };
  }
}

/**
 * The choices as the worker takes them: a colour for each one that needs a
 * variant and isn't on its suggestion. Picks for colours that need no
 * variant are left out, since naming one is an error.
 */
export function faviconChoices(choices: ExportChoices, colors: readonly TabColor[]): FaviconChoices {
  const picked = (mode: TabMode) => {
    const out: Record<string, SolidPaint> = {};
    for (const c of colors) {
      const pick = choices.picks[mode][c.key];
      if (pick && pick.kind !== 'suggestion' && needsVariant(c, mode)) out[c.key] = pickedPaint(c, mode, pick, colors);
    }
    return out;
  };
  return { appVersions: choices.appVersions, tile: choices.tile, light: picked('light'), dark: picked('dark') };
}

/** A colour's contrast on a mode's tab, and whether it reaches MIN_GRAPHIC_CONTRAST. */
export function contrastOn(paint: SolidPaint, mode: TabMode): { ratio: number; passes: boolean } {
  const ratio = contrastRatio(paint.color, tabBackground(mode), paint.opacity);
  return { ratio, passes: ratio >= MIN_GRAPHIC_CONTRAST };
}

/** A contrast ratio to one decimal place, rounded down, so one just short of 3:1 never reads as 3.0:1. */
export function formatRatio(ratio: number): string {
  return `${(Math.floor(ratio * 10 + 1e-9) / 10).toFixed(1)}:1`;
}

/** A colour as `#rrggbb`, from a colour input. */
export function hexColor(hex: string): Color {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new RangeError(`Not a #rrggbb colour: ${hex}`);
  return { r: parseInt(m[1]!, 16), g: parseInt(m[2]!, 16), b: parseInt(m[3]!, 16) };
}

/** A colour as the panel names it: its hex, with its opacity when it is see-through. */
export function paintName(p: SolidPaint): string {
  const hex = colorToHex(p.color);
  return p.opacity < 1 ? `${hex} at ${Math.round(p.opacity * 100)}%` : hex;
}

/** A downloaded file's name: the opened image's name without its extension, then `suffix`. */
export function exportName(imageName: string, suffix: string): string {
  const base = imageName.replace(/\.[^./\\]*$/, '').trim() || 'logo';
  return `${base}${suffix}`;
}

/** The images in an .ico, each as its side in px and its PNG bytes. */
export function icoImages(ico: Uint8Array): { size: number; png: Uint8Array }[] {
  const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);
  const out = [];
  for (let i = 0; i < view.getUint16(4, true); i++) {
    const at = 6 + 16 * i;
    const length = view.getUint32(at + 8, true);
    const offset = view.getUint32(at + 12, true);
    // A side of 256 is written as 0.
    out.push({ size: ico[at] || 256, png: ico.subarray(offset, offset + length) });
  }
  return out;
}
