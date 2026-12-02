// The test logos as phase 2 separates them: the corrections each needs to
// reach its manifest's shapes (#4), and where a manifest point falls in a
// separated document. Phase 2's tests, phase 3's and the browser tests share
// them.
import { SEPARATION_LAYERS, SOURCE_LAYER_ID, type ImageLayer, type LabelLayer, type LogoDocument } from '@logo-rewind/engine';
import type { Point } from './manifest.ts';

/**
 * The merge corrections each logo needs to reach its manifest's shapes, as
 * the manifest shapes to merge back together, in order. #4 allows at most 5
 * on the knot, and elsewhere only at junctions under 3 px wide, one merge or
 * split each: the wordmark K in concept-c-kansei meets its arms through a
 * bridge 1 to 2 px wide (fixtures/logos/README.md).
 */
export const SEPARATION_CORRECTIONS: Readonly<Record<string, readonly string[]>> = {
  'concept-c-kansei': ['letter-K'],
};

/** The frame pixel of a separated document under a manifest point (a pixel of source.png). */
export function framePoint(doc: LogoDocument, [x, y]: Point): [number, number] {
  const source = doc.layers.find((l) => l.id === SOURCE_LAYER_ID) as ImageLayer;
  const s = source.bounds.width / source.image.width;
  return [Math.round(source.bounds.x + (x + 0.5) * s - 0.5), Math.round(source.bounds.y + (y + 0.5) * s - 0.5)];
}

/** Separation's shape-label map. */
export function separationLabels(doc: LogoDocument): LabelLayer {
  return doc.layers.find((l) => l.id === SEPARATION_LAYERS.labels) as LabelLayer;
}

/** The label under a manifest point in a separated document. */
export function labelAt(doc: LogoDocument, p: Point): number {
  const labels = separationLabels(doc);
  const [fx, fy] = framePoint(doc, p);
  return labels.data[fy * labels.width + fx]!;
}
