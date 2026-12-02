// One call for every measurement of a result against its original.
import { measureOverlay, type OverlayInput, type OverlayReport } from './overlay.ts';
import { countPoints, type PointCount } from './points.ts';
import { checkRealGeometry, type RealGeometryOptions, type RealGeometryReport } from './real-geometry.ts';

export interface MeasureInput extends OverlayInput {
  /** Changes to the real-geometry limits (the overlay's go in `targets`). */
  realGeometry?: RealGeometryOptions;
}

export interface MeasureReport {
  overlay: OverlayReport;
  realGeometry: RealGeometryReport;
  points: PointCount;
}

/**
 * Measures a result: overlay match and colour against the original and its
 * shape-label map, real geometry along the original's outlines, and points.
 */
export async function measureResult(input: MeasureInput): Promise<MeasureReport> {
  const overlay = await measureOverlay(input);
  return {
    overlay,
    realGeometry: checkRealGeometry(input.result, input.labels, input.realGeometry),
    points: countPoints(input.result),
  };
}
