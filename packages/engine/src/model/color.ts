import type { Color } from './types.ts';

/** `#rrggbb`, lower case. */
export function colorToHex(c: Color): string {
  const h = (v: number) => v.toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

export function isValidColor(c: Color): boolean {
  return [c.r, c.g, c.b].every((v) => Number.isInteger(v) && v >= 0 && v <= 255);
}

export function colorsEqual(a: Color, b: Color): boolean {
  return a.r === b.r && a.g === b.g && a.b === b.b;
}

/** A CSS colour as read from SVG: a colour plus its own alpha. */
export interface ParsedColor {
  color: Color;
  alpha: number;
}

// CSS's 16 basic colour keywords plus the few that turn up in hand-written SVG.
const NAMED: Record<string, string> = {
  black: '000000',
  silver: 'c0c0c0',
  gray: '808080',
  grey: '808080',
  white: 'ffffff',
  maroon: '800000',
  red: 'ff0000',
  purple: '800080',
  fuchsia: 'ff00ff',
  magenta: 'ff00ff',
  green: '008000',
  lime: '00ff00',
  olive: '808000',
  yellow: 'ffff00',
  navy: '000080',
  blue: '0000ff',
  teal: '008080',
  aqua: '00ffff',
  cyan: '00ffff',
  orange: 'ffa500',
};

const clampByte = (v: number) => Math.min(255, Math.max(0, Math.round(v)));

/**
 * Parses a CSS colour value as used in SVG paint: #rgb, #rgba, #rrggbb,
 * #rrggbbaa, rgb()/rgba() with numbers or percentages, a basic keyword, or
 * `transparent`. Returns null for anything else (including `none`).
 */
export function parseCssColor(value: string): ParsedColor | null {
  const v = value.trim().toLowerCase();
  if (v === 'transparent') return { color: { r: 0, g: 0, b: 0 }, alpha: 0 };
  const named = NAMED[v];
  if (named) return parseCssColor(`#${named}`);
  let m = /^#([0-9a-f]{3,8})$/.exec(v);
  if (m) {
    const hex = m[1]!;
    if (hex.length === 3 || hex.length === 4) {
      const d = [...hex].map((ch) => parseInt(ch + ch, 16));
      return { color: { r: d[0]!, g: d[1]!, b: d[2]! }, alpha: hex.length === 4 ? d[3]! / 255 : 1 };
    }
    if (hex.length === 6 || hex.length === 8) {
      const d = [0, 2, 4, 6].map((i) => parseInt(hex.slice(i, i + 2), 16));
      return { color: { r: d[0]!, g: d[1]!, b: d[2]! }, alpha: hex.length === 8 ? d[3]! / 255 : 1 };
    }
    return null;
  }
  m = /^rgba?\(([^)]*)\)$/.exec(v);
  if (m) {
    const parts = m[1]!.split(/\s*[,/]\s*|\s+/).filter(Boolean);
    if (parts.length !== 3 && parts.length !== 4) return null;
    const channel = (p: string) => (p.endsWith('%') ? (parseFloat(p) * 255) / 100 : parseFloat(p));
    const rgb = parts.slice(0, 3).map(channel);
    if (rgb.some((x) => !Number.isFinite(x))) return null;
    let alpha = 1;
    if (parts[3] !== undefined) {
      alpha = parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
      if (!Number.isFinite(alpha)) return null;
    }
    return {
      color: { r: clampByte(rgb[0]!), g: clampByte(rgb[1]!), b: clampByte(rgb[2]!) },
      alpha: Math.min(1, Math.max(0, alpha)),
    };
  }
  return null;
}
