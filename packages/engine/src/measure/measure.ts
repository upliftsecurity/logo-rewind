// One call for every measurement of a result against its original.
import { measureOverlay, type OverlayInput, type OverlayReport } from './overlay.ts';
import { countPoints, type PointCount } from './points.ts';
import { checkRealGeometry, type RealGeometryOptions, type RealGeometryReport } from './real-geometry.ts';
import { baselinePoints, type Tracer } from '../trace/trace.ts';

/** The umbrella's point target: at least 60% fewer points than the baseline. */
export const POINT_TARGET = {
  /** A result may use at most this share of the baseline's points. */
  MAX_SHARE: 0.4,
};

export interface MeasureInput extends OverlayInput {
  /** Changes to the real-geometry limits (the overlay's go in `targets`). */
  realGeometry?: RealGeometryOptions;
  /** VTracer, to count the point baseline. Without it the report has no baseline. */
  tracer?: Tracer;
}

export interface PointReport extends PointCount {
  /** The umbrella's baseline: VTracer at its defaults on phase 0's shape-label image (baselinePoints); null without a tracer. */
  baseline: number | null;
  /** `total` as a share of `baseline`; null without one. */
  share: number | null;
  /** Whether `share` is at most POINT_TARGET.MAX_SHARE; null without a baseline. */
  pass: boolean | null;
}

export interface MeasureReport {
  overlay: OverlayReport;
  realGeometry: RealGeometryReport;
  points: PointReport;
}

/**
 * Measures a result: overlay match and colour against the original and its
 * shape-label map, real geometry along the original's outlines, and points,
 * against the baseline when given a tracer.
 */
export async function measureResult(input: MeasureInput): Promise<MeasureReport> {
  const overlay = await measureOverlay(input);
  const count = countPoints(input.result);
  const baseline = input.tracer ? baselinePoints(input.labels, input.background, input.tracer) : null;
  const share = baseline ? count.total / baseline : null;
  return {
    overlay,
    realGeometry: checkRealGeometry(input.result, input.labels, input.realGeometry),
    points: { ...count, baseline, share, pass: share === null ? null : share <= POINT_TARGET.MAX_SHARE },
  };
}
