// Steps for trying the timeline before the real ones arrive, offered in the
// dev server and the fixtures build the browser tests use. The production
// build leaves this module out (see vite.config.ts, `virtual:test-steps`).
import {
  SOURCE_LAYER_ID,
  multiply,
  svgToDocument,
  transformGeometry,
  type Color,
  type ImageLayer,
  type LabelLayer,
  type LabelPaint,
  type LogoDocument,
  type Matrix,
  type RasterLayer,
  type StepKind,
} from '@logo-rewind/engine';

export const TEST_LABELS_LAYER = 'test-labels';

/**
 * Puts an SVG's shapes, gradients and regions into the version, in place of
 * any it had, and its background colour if it gives one (`lr:background`), as
 * a redraw that removes a backdrop does. The SVG must be the logo's size.
 */
export const testShapes: StepKind<{ svg: string }> = {
  kind: 'test-shapes',
  run(input, { svg }) {
    const { document } = svgToDocument(svg);
    if (document.width !== input.width || document.height !== input.height) {
      throw new Error(`This SVG is ${document.width} × ${document.height}, and the logo is ${input.width} × ${input.height}. Use an SVG the logo’s size.`);
    }
    const background = document.background ?? input.background;
    return { ...input, background, gradients: document.gradients, shapes: document.shapes, regions: document.regions };
  },
  label: (_, output) => `Test shapes: ${output.shapes.length}`,
};

export interface CropParams {
  [key: string]: number;
  /** The part of the logo to keep, in its coordinates. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** New logo units per old. */
  scale: number;
}

/**
 * Crops and scales the logo's coordinates as separation does: the kept part
 * becomes the whole logo, `scale` times larger. The raster layers' bounds and
 * any shapes and shared gradients move with it; the pixels stay as they are.
 */
export const testCrop: StepKind<CropParams> = {
  kind: 'test-crop',
  run(input, { x, y, width, height, scale }) {
    if (!(width > 0 && height > 0 && scale > 0)) throw new Error('The crop needs a positive size and scale.');
    const m: Matrix = [scale, 0, 0, scale, -x * scale, -y * scale];
    const move = (b: RasterLayer['bounds']) => ({ x: (b.x - x) * scale, y: (b.y - y) * scale, width: b.width * scale, height: b.height * scale });
    return {
      ...input,
      width: width * scale,
      height: height * scale,
      layers: input.layers.map((l) => ({ ...l, bounds: move(l.bounds) })),
      gradients: input.gradients.map((g) => ({ ...g, gradient: { ...g.gradient, transform: multiply(m, g.gradient.transform ?? [1, 0, 0, 1, 0, 0]) } })),
      shapes: input.shapes.map((s) => ({ ...s, geometry: transformGeometry(s.geometry, m) })),
    };
  },
  label: (p) => `Test crop ×${p.scale}`,
};

/**
 * A shape-label map from the opened image's colours: each colour, to 2 bits a
 * channel, is one label, painted in the mean colour of its pixels. See-through
 * pixels are label 0.
 */
export const testLabels: StepKind<Record<string, never>> = {
  kind: 'test-labels',
  run(input) {
    const source = input.layers.find((l): l is ImageLayer => l.kind === 'image' && l.id === SOURCE_LAYER_ID);
    if (!source) throw new Error('This version has no opened image to take colours from.');
    const { width, height, data } = source.image;
    const labels = new Uint16Array(width * height);
    const byBucket = new Map<number, number>();
    const sums: number[][] = [];
    for (let i = 0; i < labels.length; i++) {
      if (data[i * 4 + 3]! < 128) continue;
      const r = data[i * 4]!;
      const g = data[i * 4 + 1]!;
      const b = data[i * 4 + 2]!;
      const bucket = ((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6);
      let label = byBucket.get(bucket);
      if (label === undefined) {
        label = byBucket.size + 1;
        byBucket.set(bucket, label);
        sums[label] = [0, 0, 0, 0];
      }
      labels[i] = label;
      const s = sums[label]!;
      s[0]! += r;
      s[1]! += g;
      s[2]! += b;
      s[3]! += 1;
    }
    const paints: LabelPaint[] = [];
    for (let label = 1; label <= byBucket.size; label++) {
      const [r, g, b, n] = sums[label]!;
      const color: Color = { r: Math.round(r! / n!), g: Math.round(g! / n!), b: Math.round(b! / n!) };
      const flat = { kind: 'solid' as const, color, opacity: 1 };
      paints.push({ labelId: label, flat, kind: 'solid', fit: flat, fitMean: 0, fitP95: 0 });
    }
    const layer: LabelLayer = { kind: 'labels', id: TEST_LABELS_LAYER, bounds: source.bounds, width, height, data: labels, paints };
    return { ...input, layers: [...input.layers.filter((l) => l.id !== TEST_LABELS_LAYER), layer] } satisfies LogoDocument;
  },
  label: (_, output) => {
    const layer = output.layers.find((l): l is LabelLayer => l.id === TEST_LABELS_LAYER);
    return `Test labels: ${layer?.paints?.length ?? 0}`;
  },
};

export const TEST_STEPS = [testShapes, testCrop, testLabels];
