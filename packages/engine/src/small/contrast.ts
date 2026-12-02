// Low contrast against the background (docs/SMALL-SIZES.md, "Low contrast"):
// which colours count, and where each is drawn.
import type { Color, LogoDocument } from '../model/types.ts';
import { colorToHex } from '../model/color.ts';
import { contrastRatio } from '../measure/color-math.ts';
import { isBackgroundLike, paintGradient } from './backdrop.ts';

/** In the gradient version, a gradient stop counts when its opacity is at least this. */
export const MIN_STOP_OPACITY = 0.5;

/** One colour that can be judged for contrast, and the shapes that draw it. */
export interface DrawnColor {
  color: Color;
  opacity: number;
  /** Indexes into the document's shapes. */
  shapes: number[];
}

/**
 * The colours of a version that count for contrast, each once: every flat
 * colour in the flat version; every gradient stop (or solid colour) with an
 * opacity of at least MIN_STOP_OPACITY in the gradient version. Background-like
 * colours are cut out, so they never count. Only shapes in `touching` count.
 */
export function drawnColors(doc: LogoDocument, flat: boolean, background: Color | null, touching: ReadonlySet<number>): DrawnColor[] {
  const byKey = new Map<string, DrawnColor>();
  const add = (color: Color, opacity: number, shape: number) => {
    if (background && isBackgroundLike(color, background)) return;
    const key = `${colorToHex(color)}/${opacity}`;
    let entry = byKey.get(key);
    if (!entry) byKey.set(key, (entry = { color, opacity, shapes: [] }));
    if (!entry.shapes.includes(shape)) entry.shapes.push(shape);
  };
  doc.shapes.forEach((s, i) => {
    if (!touching.has(i)) return;
    if (flat) {
      add(s.flat.color, s.flat.opacity, i);
      return;
    }
    const g = paintGradient(doc, s.paint);
    if (g) {
      for (const stop of g.stops) if (stop.opacity >= MIN_STOP_OPACITY) add(stop.color, stop.opacity, i);
    } else if (s.paint.kind === 'solid' && s.paint.opacity >= MIN_STOP_OPACITY) {
      add(s.paint.color, s.paint.opacity, i);
    }
  });
  return [...byKey.values()];
}

/**
 * Shapes that touch the background: on the element raster (each pixel's
 * topmost shape covering half of it, as index + 1, 0 for none), a pixel of the
 * shape next to a pixel that shows less than half logo (`logo` is 0 there), or
 * outside the frame. Where two shapes only meet, neither may cover half of a
 * pixel on the line between them, but together they cover it, so that line
 * isn't background.
 */
export function touchingBackground(top: Int32Array, logo: Uint8Array, w: number, h: number, isBackground: (shape: number) => boolean): Set<number> {
  const out = new Set<number>();
  const bgAt = (x: number, y: number) => x < 0 || y < 0 || x >= w || y >= h || !logo[y * w + x];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = top[y * w + x]!;
      if (t === 0 || isBackground(t - 1) || out.has(t - 1)) continue;
      if (bgAt(x - 1, y) || bgAt(x + 1, y) || bgAt(x, y - 1) || bgAt(x, y + 1) || bgAt(x - 1, y - 1) || bgAt(x + 1, y - 1) || bgAt(x - 1, y + 1) || bgAt(x + 1, y + 1)) {
        out.add(t - 1);
      }
    }
  }
  return out;
}

/** The contrast a colour is seen with: drawn over the background at its opacity. */
export function seenContrast(c: DrawnColor, background: Color): number {
  return contrastRatio(c.color, background, c.opacity);
}
