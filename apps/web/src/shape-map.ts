// Working with a version's shape map on the page: which shape is under a
// point, what to draw over the map to show the shapes and the ones selected,
// and what separation's warnings say.
import type { PictureContent, RgbaImage, SeparationWarning } from '@logo-rewind/engine';

export type ShapeMapContent = Extract<PictureContent, { kind: 'shape-map' }>;

/** The shape under a point in logo coordinates; 0 for the background or off the map. */
export function shapeAt(content: ShapeMapContent, x: number, y: number): number {
  const { bounds, labels } = content;
  const lx = Math.floor(((x - bounds.x) * labels.width) / bounds.width);
  const ly = Math.floor(((y - bounds.y) * labels.height) / bounds.height);
  if (lx < 0 || ly < 0 || lx >= labels.width || ly >= labels.height) return 0;
  return labels.data[ly * labels.width + lx]!;
}

/** How many shapes the map holds. */
export function shapeCount(content: ShapeMapContent): number {
  const seen = new Set<number>();
  for (const l of content.labels.data) if (l) seen.add(l);
  return seen.size;
}

/** The accent the page uses, for the shapes selected. */
export const ACCENT = [79, 91, 213];

/**
 * What to draw over the shape map, pixel for pixel: each shape's outline,
 * dark on a light shape and light on a dark one, so shapes of one colour that
 * touch can be told apart; and the shapes selected, tinted, with their
 * outlines in the accent colour.
 */
export function shapeOverlay(content: ShapeMapContent, selected: readonly number[]): RgbaImage {
  const { width: w, height: h, data } = content.labels;
  const shown = content.image.data;
  const chosen = new Set(selected);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i++) {
    const l = data[i]!;
    const x = i % w;
    const y = (i - x) / w;
    const edge =
      (x > 0 && data[i - 1] !== l) || (x < w - 1 && data[i + 1] !== l) || (y > 0 && data[i - w] !== l) || (y < h - 1 && data[i + w] !== l);
    const o = i * 4;
    if (chosen.has(l)) {
      out.set(edge ? [...ACCENT, 255] : [...ACCENT, 110], o);
    } else if (edge && l) {
      const light = 0.2126 * shown[o]! + 0.7152 * shown[o + 1]! + 0.0722 * shown[o + 2]! > 140;
      out.set(light ? [0, 0, 0, 150] : [255, 255, 255, 170], o);
    }
  }
  return { width: w, height: h, data: out };
}

/** "8", "8 and 9", "3, 4 and 7". */
export function listNumbers(ids: readonly number[]): string {
  return ids.length < 2 ? ids.join('') : `${ids.slice(0, -1).join(', ')} and ${ids[ids.length - 1]}`;
}

/** What separation's warnings say, one line per kind. */
export function warningLines(warnings: readonly SeparationWarning[]): string[] {
  const lines: string[] = [];
  const order = warnings.filter((w) => w.kind === 'shading-order');
  const places = order.reduce((n, w) => n + w.places.length, 0);
  if (places) {
    lines.push(
      `Shading decides which shape is on top in ${places === 1 ? 'one place' : `${places} places`}, boxed on the picture. The split may be wrong there.`,
    );
  }
  for (const w of warnings) {
    if (w.kind === 'texture') {
      lines.push(`Texture or photo-like detail covers ${Math.max(1, Math.round(w.share * 100))}% of the shapes, boxed on the picture. It won’t be rebuilt.`);
    } else if (w.kind === 'sparkles') {
      lines.push(`${w.count === 1 ? 'One sparkle' : `${w.count} sparkles`}, boxed on the picture. ${w.count === 1 ? 'It' : 'They'} won’t be rebuilt.`);
    }
  }
  return lines;
}
