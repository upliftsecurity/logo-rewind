// Every setting the phase 0 run uses, in one place, so the run can be
// reproduced. FINDINGS.md and README.md refer back to these values.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const p = (...parts) => path.join(ROOT, ...parts);

/**
 * The owner's inputs. The quantized palette size is picked by QUANT.ELBOW
 * unless `paletteSize` is set. `thinStroke` marks the input whose thin shapes
 * are used to test the overlay targets.
 */
export const INPUTS = [
  { id: 'concept-a-lotus', file: 'inputs/concept-a-lotus.png' },
  { id: 'concept-b-knot', file: 'inputs/concept-b-knot.png' },
  { id: 'concept-c-kansei', file: 'inputs/concept-c-kansei.png', thinStroke: true },
];

/**
 * Logos added after the phase 0 run, traced the same way (crop, quantize,
 * VTracer at its defaults) so phase 7's small-size notes and check have a
 * VTracer version of them (issue #9). They aren't measured, separated or on
 * the comparison page, and nothing in results/ or FINDINGS.md covers them.
 * `npm run small-size` writes their fixtures; check-fixtures reproduces them.
 */
export const SMALL_SIZE_INPUTS = [
  { id: 'concept-d-kansei-eye', file: '../../fixtures/logos/concept-d-kansei-eye/source.png' },
  { id: 'concept-e-kansei-orbit', file: '../../fixtures/logos/concept-e-kansei-orbit/source.png' },
];

/** Crop: the logo's longer side is scaled to LOGO_SIZE px, with MARGIN px of background around it. */
export const PREP = {
  LOGO_SIZE: 1024,
  MARGIN: 32,
  // A pixel belongs to the logo when it differs from the background by more
  // than this CIE76 distance; specks smaller than MIN_SPECK of the image area
  // are ignored when finding the logo's box.
  FG_DELTA_E: 12,
  MIN_SPECK: 0.0002,
  BORDER: 8, // width of the image border sampled for the background colour
};

export const QUANT = {
  SAMPLE_STRIDE: 3, // k-means trains on every 3rd pixel in each direction
  ITERATIONS: 40,
  SEED: 20261202,
  PRE_BLUR_SIGMA: 0.8, // light blur before assigning pixels, against speckle
  MODE_FILTER_PASSES: 1, // 3x3 majority filter passes after assignment
  // Palette size: the smallest k >= 3 where one more colour improves the mean
  // CIEDE2000 over the logo's pixels by less than this fraction.
  ELBOW: 0.1,
  // Edge-blend colours (anti-aliasing between two other colours) are dropped:
  // within BLEND_DELTA_E of a mix of two palette colours, and under BLEND_CORE
  // of their pixels survive an erosion of BLEND_ERODE px.
  BLEND_DELTA_E: 5,
  BLEND_CORE: 0.2,
  BLEND_ERODE: 1.5,
  // Slivers of a colour narrower than about 2 x SLIVER_RADIUS px (an opening
  // removes them) take the closest neighbouring colour.
  SLIVER_RADIUS: 1.5,
};

/** Tracer settings. VTracer uses its defaults (the umbrella's baseline). */
export const TRACERS = {
  potrace: {
    version: '1.16',
    // Potrace's defaults, written out (-t 2 -a 1 -O 0.2, coordinates in 1/10 px),
    // run once per colour layer of the quantized image.
    args: ['--svg', '--turdsize', '2', '--alphamax', '1', '--opttolerance', '0.2', '--unit', '10'],
  },
  vtracer: {
    version: '@visioncortex/vtracer 1.0.0 (WebAssembly build of vtracer 1.0.0)',
    options: {}, // defaults: color-cluster, stacked, spline, speckle 4, precision 6, layer diff 16, corner 60, length 4, splice 45, path precision 2, optimize 1
  },
  // VTracer 1.0 on the separated shapes: cutout (shared boundaries) and
  // curve simplification within 1.5 px (not the baseline; see FINDINGS.md).
  vtracerShapes: {
    version: '@visioncortex/vtracer 1.0.0',
    options: { hierarchical: 'cutout', simplify: 1.5 },
  },
  imagetracer: {
    version: 'imagetracerjs 1.2.6',
    // Defaults, except the palette, which is the quantized image's own palette
    // so ImageTracerJS doesn't re-quantize the shared starting point.
    options: { usePaletteFromQuantized: true },
  },
};

/** Small-size renders. */
export const RENDER = {
  SIZES: [16, 32, 64, 512],
  LIGHT_BG: [255, 255, 255],
  DARK_BG: [17, 17, 17],
};
