// A test watermark on another tool's result (#11, "Compared with
// Vectorizer.AI"). Vectorizer.AI's free test mode writes rows of letters, all
// painted one grey, across the whole image, and they cross every logo: every
// measure counts them. Only a straight run or circle no letter comes near is
// judged on its own.
import { countPoints, renderOnFrame, type Color, type LogoDocument, type Point, type Rasterizer } from '@logo-rewind/engine';
import type { Score } from './score.ts';

export const WATERMARK = {
  /** Frame px: a run or circle is clear of the watermark when no letter comes this close to it, the edge target's outer tolerance. */
  CLEARANCE: 4,
  /** Frame px between the points checked along a run or circle. */
  STEP: 0.5,
};

/** A straight run or circle, and whether the watermark comes near it. */
export interface WatermarkFeature {
  /** Found on the separation, or only along the original's edges. */
  on: 'separation' | 'original';
  /** Within CLEARANCE of a letter, so not judged. */
  crossed: boolean;
  /** Drawn as one segment, or with arcs. */
  drawn: boolean;
}

export interface WatermarkRun extends WatermarkFeature {
  from: Point;
  to: Point;
  length: number;
  /** For a run on the separation, real geometry's check of it: anchors breaking it, the share its own segment draws, and the kinds of segment drawing it. */
  check?: { anchorsInside: number; coverage: number; segmentKinds: string[] };
}

export interface WatermarkCircle extends WatermarkFeature {
  cx: number;
  cy: number;
  r: number;
}

/** What the watermark adds to a result, and the runs and circles it leaves clear. */
export interface WatermarkEffect {
  /** The colour its letters are painted. */
  color: Color;
  /** Its shapes. */
  letters: number;
  /** The points its shapes draw, counted as the point target counts them. */
  letterPoints: number;
  runs: WatermarkRun[];
  circles: WatermarkCircle[];
}

/** The shapes of `doc` painted exactly `color`: a watermark's letters. */
export function watermarkShapes(doc: LogoDocument, color: Color): string[] {
  return doc.shapes.filter((s) => s.paint.kind === 'solid' && s.paint.color.r === color.r && s.paint.color.g === color.g && s.paint.color.b === color.b).map((s) => s.id);
}

const BLACK = { kind: 'solid', color: { r: 0, g: 0, b: 0 }, opacity: 1 } as const;

/**
 * The watermark's effect on a scored result: its letters (`letters`, shape
 * ids of `result`) drawn on the score's frame, and each straight run and
 * circle the score checks (on the separation, and those found only along the
 * original's edges) with whether a letter comes within CLEARANCE of it.
 */
export async function watermarkEffect(result: LogoDocument, letters: readonly string[], color: Color, s: Score, rasterizer: Rasterizer): Promise<WatermarkEffect> {
  const f = s.report.overlay.frame;
  const only: LogoDocument = { ...result, gradients: [], shapes: result.shapes.filter((x) => letters.includes(x.id)).map((x) => ({ ...x, paint: BLACK, flat: BLACK })) };
  delete (only as { glows?: unknown }).glows;
  const mask = (await renderOnFrame(only, f, rasterizer)).data;
  const reach = WATERMARK.CLEARANCE;
  const near = (p: Point) => {
    for (let y = Math.floor(p.y - reach); y <= Math.ceil(p.y + reach); y++) {
      for (let x = Math.floor(p.x - reach); x <= Math.ceil(p.x + reach); x++) {
        if (x < 0 || y < 0 || x >= f.width || y >= f.height) continue;
        if (Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y) > reach) continue;
        if (mask[(y * f.width + x) * 4 + 3]! > 0) return true;
      }
    }
    return false;
  };
  const runCrossed = (from: Point, to: Point) => {
    const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / WATERMARK.STEP));
    for (let i = 0; i <= n; i++) if (near({ x: from.x + ((to.x - from.x) * i) / n, y: from.y + ((to.y - from.y) * i) / n })) return true;
    return false;
  };
  const circleCrossed = (c: { cx: number; cy: number; r: number }) => {
    const n = Math.max(8, Math.ceil((2 * Math.PI * c.r) / WATERMARK.STEP));
    for (let i = 0; i < n; i++) if (near({ x: c.cx + c.r * Math.cos((2 * Math.PI * i) / n), y: c.cy + c.r * Math.sin((2 * Math.PI * i) / n) })) return true;
    return false;
  };
  const runs: WatermarkRun[] = [
    ...s.report.realGeometry.straightRuns.map((r): Omit<WatermarkRun, 'crossed'> => ({
      on: 'separation',
      from: r.from,
      to: r.to,
      length: r.length,
      drawn: r.pass,
      check: { anchorsInside: r.anchorsInside, coverage: r.coverage, segmentKinds: [...r.segmentKinds] },
    })),
    ...s.features.runs.filter((r) => !r.found).map((r): Omit<WatermarkRun, 'crossed'> => ({ on: 'original', from: r.from, to: r.to, length: r.length, drawn: r.drawn === true })),
  ].map((r) => ({ ...r, crossed: runCrossed(r.from, r.to) }));
  const circles: WatermarkCircle[] = [
    ...s.report.realGeometry.circles.map((c) => ({ on: 'separation' as const, cx: c.cx, cy: c.cy, r: c.r, drawn: c.pass })),
    ...s.features.circles.filter((c) => !c.found).map((c) => ({ on: 'original' as const, cx: c.cx, cy: c.cy, r: c.r, drawn: c.drawn === true })),
  ].map((c) => ({ ...c, crossed: circleCrossed(c) }));
  return { color, letters: letters.length, letterPoints: countPoints(only).total, runs, circles };
}
