// What the small-size panel draws (docs/SMALL-SIZES.md): the magnified
// real-pixel view, the warnings marked on it, and the panel's choices.
import type { Color, RgbaImage, SmallSizeWarning, SmallSizeWarningKind, VersionPicture } from '@logo-rewind/engine';

/** Sizes up to this get the magnified view; larger ones are marked at actual size. */
export const MAGNIFIED_MAX = 64;
/** About how wide the magnified view is, in CSS px. */
const MAGNIFIED_WIDTH = 512;

export const KIND_LABELS: Record<SmallSizeWarningKind, string> = { thin: 'Thin', gap: 'Gap', contrast: 'Low contrast' };
/** Each kind's mark: distinct from each other, and drawn over a white edge so they show on any background. */
export const KIND_COLORS: Record<SmallSizeWarningKind, string> = { thin: '#d1006f', gap: '#0072e5', contrast: '#e66a00' };

/** CSS px per device px in the magnified view: whole, so every pixel is the same size, and at least 4, so the grid shows. */
export function magnification(side: number): number {
  return Math.max(4, Math.floor(MAGNIFIED_WIDTH / side));
}

/** A colour from a colour input's value, #rrggbb. */
export function hexColor(value: string): Color | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
  return m ? { r: parseInt(m[1]!, 16), g: parseInt(m[2]!, 16), b: parseInt(m[3]!, 16) } : null;
}

/** Something the panel can check: an SVG, and what to call it. */
export interface SmallSizeSource {
  key: 'compared' | 'current';
  label: string;
  svg: string;
}

/** The SVG opened for comparison, and the current version when it is drawn as shapes (its picture holds its SVG, which reads back exactly). */
export function smallSizeSources(compared: { name: string; svg: string } | null, picture: VersionPicture): SmallSizeSource[] {
  const out: SmallSizeSource[] = [];
  if (compared) out.push({ key: 'compared', label: `The compared SVG, ${compared.name}`, svg: compared.svg });
  if (picture.content.kind === 'shapes') out.push({ key: 'current', label: 'The current version', svg: picture.content.svg });
  return out;
}

/**
 * The edges round a set of pixels, as segments in pixel units: each side of
 * a pixel in the set whose neighbour there isn't. Joined, they outline it.
 */
export function outline(pixels: readonly number[], side: number): Array<[number, number, number, number]> {
  const set = new Set(pixels);
  const has = (x: number, y: number) => x >= 0 && y >= 0 && x < side && y < side && set.has(y * side + x);
  const out: Array<[number, number, number, number]> = [];
  for (const p of set) {
    const x = p % side;
    const y = Math.floor(p / side);
    if (!has(x, y - 1)) out.push([x, y, x + 1, y]);
    if (!has(x, y + 1)) out.push([x, y + 1, x + 1, y + 1]);
    if (!has(x - 1, y)) out.push([x, y, x, y + 1]);
    if (!has(x + 1, y)) out.push([x + 1, y, x + 1, y + 1]);
  }
  return out;
}

function imageData(image: RgbaImage): ImageData {
  return new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
}

/**
 * The magnified real-pixel view: each device px a square `zoom` CSS px
 * across, unsmoothed, with a grid between them, and every warning outlined;
 * the chosen one alone, filled, when there is one.
 */
export function drawMagnified(canvas: HTMLCanvasElement, preview: RgbaImage, zoom: number, warnings: readonly SmallSizeWarning[], chosen: number | null): void {
  const side = preview.width;
  const ratio = Math.max(1, Math.round(globalThis.devicePixelRatio || 1));
  const css = side * zoom;
  canvas.width = css * ratio;
  canvas.height = css * ratio;
  canvas.style.width = `${css}px`;
  canvas.style.height = `${css}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const source = document.createElement('canvas');
  source.width = side;
  source.height = side;
  source.getContext('2d')?.putImageData(imageData(preview), 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.drawImage(source, 0, 0, css, css);
  // The grid: a thin line between pixels, mid-grey at low opacity, so it shows on light and dark.
  ctx.strokeStyle = 'rgba(128, 128, 128, 0.45)';
  ctx.lineWidth = 1 / ratio;
  ctx.beginPath();
  for (let i = 1; i < side; i++) {
    ctx.moveTo(i * zoom, 0);
    ctx.lineTo(i * zoom, css);
    ctx.moveTo(0, i * zoom);
    ctx.lineTo(css, i * zoom);
  }
  ctx.stroke();
  const shown = chosen !== null && warnings[chosen] ? [warnings[chosen]] : warnings;
  if (chosen !== null && warnings[chosen]) fill(ctx, warnings[chosen], side, zoom);
  // Every white edge first, then every coloured one, so one warning's edge never hides another's colour.
  const edges = shown.map((w) => outline(w.pixels, side));
  stroke(ctx, edges, () => '#ffffff', 4, zoom);
  stroke(ctx, edges, (i) => KIND_COLORS[shown[i]!.kind], 2, zoom);
}

/** A larger size at actual size, each warning's pixels tinted in its kind's colour; the chosen one alone when there is one. */
export function drawMarked(canvas: HTMLCanvasElement, preview: RgbaImage, size: number, warnings: readonly SmallSizeWarning[], chosen: number | null): void {
  const side = preview.width;
  canvas.width = side;
  canvas.height = side;
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.putImageData(imageData(preview), 0, 0);
  warnings.forEach((w, i) => {
    if (chosen === null || i === chosen) fill(ctx, w, side, 1);
  });
}

function fill(ctx: CanvasRenderingContext2D, w: SmallSizeWarning, side: number, zoom: number): void {
  ctx.fillStyle = KIND_COLORS[w.kind];
  ctx.globalAlpha = 0.55;
  for (const p of w.pixels) ctx.fillRect((p % side) * zoom, Math.floor(p / side) * zoom, zoom, zoom);
  ctx.globalAlpha = 1;
}

function stroke(ctx: CanvasRenderingContext2D, edges: ReturnType<typeof outline>[], color: (i: number) => string, width: number, zoom: number): void {
  ctx.lineWidth = width;
  ctx.lineCap = 'square';
  edges.forEach((list, i) => {
    ctx.strokeStyle = color(i);
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of list) {
      ctx.moveTo(x1 * zoom, y1 * zoom);
      ctx.lineTo(x2 * zoom, y2 * zoom);
    }
    ctx.stroke();
  });
}
