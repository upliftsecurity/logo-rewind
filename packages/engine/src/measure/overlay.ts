// The overlay-match score and colour difference of a result against the
// original and its shape-label map, to the umbrella issue's targets.
import type { Color, ImageLayer, LabelLayer, LogoDocument, Paint, Point } from '../model/types.ts';
import type { Rasterizer } from '../raster/rasterizer.ts';
import { compositeOver, deltaE2000, imageToLab, rgbToLab } from './color-math.ts';
import {
  frameFromLabels,
  labelsOnFrame,
  measurementBackgrounds,
  likeOriginalOnFrame,
  originalEnlargement,
  originalHardEdges,
  originalOnFrame,
  type Frame,
  type HardEdgeLookup,
} from './frame.ts';
import { hardEdges } from './hard-edges.ts';
import { dilate, erode, insideDistance, nearestRank } from './raster-ops.ts';
import { elementRaster, renderOnFrame, viewSvg } from './render.ts';
import { filterSites, findSites, longestStretch, nearestDistances, sitePositions, type Sites } from './sites.ts';
import { centreLinePoints } from './frame.ts';

/**
 * The umbrella issue's targets (upliftsecurity/logo-rewind#1, "How we know v1
 * works"). measureOverlay takes changes to any of them in `targets`.
 */
export const TARGETS = {
  /** IoU a judged shape must reach. */
  IOU: 0.98,
  /** Shapes are judged by IoU when larger than this share of the logo's area... */
  IOU_MIN_AREA_SHARE: 0.02,
  /** ...and at least this thick (the largest circle that fits inside, frame px). */
  IOU_MIN_THICKNESS: 100,
  /**
   * Edge distances are measured on a frame where the original is enlarged at
   * most this much. An original's own pixels can place an edge only to about
   * 0.45 of a pixel: anti-aliasing that measures coverage in quarter pixels,
   * and a shape showing through along an outline it shares with the shape
   * drawn over it, together put it that far off, which at 5x is 2.3 frame px.
   * So for an original enlarged more than this (a logo under 256 px across),
   * edges and false edges are measured against the same lines in px of a
   * frame scaled down until the original is enlarged exactly this much.
   */
  EDGE_MAX_ENLARGEMENT: 4,
  EDGE_NEAR: 2,
  EDGE_NEAR_SHARE: 0.99,
  EDGE_FAR: 4,
  EDGE_FAR_SHARE: 0.995,
  /** Result edges more than EDGE_FAR from every original edge, as a share of the original's edge length. */
  FALSE_EDGE_SHARE: 0.05,
  COLOR_MEAN: 5,
  COLOR_P95: 10,
  /** Both outlines are shrunk by this much (frame px) before colour is compared. */
  COLOR_INSET: 2,
};

export type Targets = typeof TARGETS;

export interface EdgeReport {
  /** Length of the original's hard edges, frame px. */
  length: number;
  /** Share of `length` within 2 edge px of a result edge. */
  within2Share: number;
  /** Share of `length` within 4 edge px of a result edge. */
  within4Share: number;
  /** Distance (edge px) that 99% of the edge length is within. */
  p99: number;
  /** Largest distance, edge px. */
  max: number;
  /** The longest connected stretch of edge further than 4 edge px from the result, frame px. */
  longestFarStretch: number;
  /** Frame pixels per pixel of the original. */
  enlargement: number;
  /**
   * Frame px per edge px, the px edge distances are measured in: 1, or
   * enlargement / EDGE_MAX_ENLARGEMENT for an original enlarged more than that.
   */
  edgePx: number;
  pass: boolean;
  /**
   * The part of `length` inside shapes (more than 3 edge px from every shape
   * boundary), such as folds in shading that phase 2 didn't split at, and
   * the share of it within 2 edge px of a result edge.
   */
  insideShapes: { length: number; within2Share: number };
}

export interface FalseEdgeReport {
  /** Length of result edges further than 4 edge px (see EdgeReport.edgePx) from every original edge, frame px. */
  length: number;
  /** That length over the original's hard-edge length. */
  share: number;
  pass: boolean;
}

export interface ColorReport {
  /** Pixels compared: inside both the original's and the result's outline, each shrunk by 2 px. */
  pixels: number;
  mean: number;
  p95: number;
}

export interface ShapeReport {
  labelId: number;
  /** Share of the logo's labelled area. */
  areaShare: number;
  /** Diameter of the largest circle that fits inside (twice the largest inside distance), frame px. */
  thickness: number;
  /** Share of the outline's length on a hard edge of the original, for information. */
  hardOutlineShare: number;
  /** Ids of the result shapes matched to this label. */
  elements: string[];
  iou: number;
  iouJudged: boolean;
  /** Null when the shape isn't judged by IoU. */
  iouPass: boolean | null;
  /** Null when the two outlines, each shrunk by 2 px, don't overlap. */
  color: ColorReport | null;
  colorJudged: boolean;
  /** Null when not judged; false when judged but there is nothing to compare. */
  colorPass: boolean | null;
}

export interface OverlayReport {
  frame: Frame;
  /** Logo against background: the union of all shapes in each. */
  silhouetteIoU: number;
  edges: EdgeReport;
  falseEdges: FalseEdgeReport;
  shapes: ShapeReport[];
  /**
   * Result shapes that cover mostly background and match no label. Shapes
   * painted in the background colour aren't listed: they draw background.
   */
  unmatchedElements: string[];
  pass: boolean;
}

export interface OverlayInput {
  /** The result: its shapes are measured. */
  result: LogoDocument;
  /** The original image, placed in the result's logo coordinates. */
  original: ImageLayer;
  /** Phase 2's shape-label map, under the label contract (see frameFromLabels). */
  labels: LabelLayer;
  /** The original's background colour, or null when it is transparent. */
  background: Color | null;
  rasterizer: Rasterizer;
  /**
   * Labels painted in a solid colour or a simple fade, which the colour target
   * judges. Every shape is judged when this is left out.
   */
  colorJudgedLabels?: readonly number[];
  /** Changes to the targets; the rest stay at TARGETS. */
  targets?: Partial<Targets>;
}

function weightedQuantile(values: Float64Array, weights: Float64Array, q: number): number {
  const idx = Array.from(values.keys()).sort((a, b) => values[a]! - values[b]!);
  let total = 0;
  for (const w of weights) total += w;
  let acc = 0;
  for (const k of idx) {
    acc += weights[k]!;
    if (acc >= q * total - 1e-9) return values[k]!;
  }
  return idx.length ? values[idx[idx.length - 1]!]! : 0;
}

/** Distance from each target site to the nearest site of any of the seed sets, plus extra seed points. */
function siteDistances(targets: Sites, seeds: Sites[], extra: readonly Point[] = []): Float64Array {
  const q = sitePositions(targets);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const s of seeds) {
    for (let k = 0; k < s.count; k++) {
      xs.push(s.gx[k]! / 2);
      ys.push(s.gy[k]! / 2);
    }
  }
  for (const p of extra) {
    xs.push(p.x);
    ys.push(p.y);
  }
  return nearestDistances(q.x, q.y, xs, ys);
}

/** Site positions and lengths as growable arrays. */
function pointsOf(s: Sites): { x: number[]; y: number[]; w: number[] } {
  const p = { x: [] as number[], y: [] as number[], w: [] as number[] };
  for (let k = 0; k < s.count; k++) {
    p.x.push(s.gx[k]! / 2);
    p.y.push(s.gy[k]! / 2);
    p.w.push(s.weight[k]!);
  }
  return p;
}

function isHardSite(s: Sites, k: number, w: number, hard: HardEdgeLookup): boolean {
  const centre = (i: number): [number, number] => [(i % w) + 0.5, Math.floor(i / w) + 0.5];
  return hard.isHardAt(...centre(s.p[k]!)) || hard.isHardAt(...centre(s.q[k]!));
}

/** Below this CIEDE2000 difference from the background, a solid opaque paint is the background. */
const BACKDROP_DELTA_E = 2;

function paintsBackground(paint: Paint, bg: Color): boolean {
  if (paint.kind !== 'solid' || paint.opacity < 1) return false;
  const c = paint.color;
  return deltaE2000(...rgbToLab(c.r, c.g, c.b), ...rgbToLab(bg.r, bg.g, bg.b)) < BACKDROP_DELTA_E;
}

/** Measures a result against the original and its shape-label map. */
export async function measureOverlay(input: OverlayInput): Promise<OverlayReport> {
  const { result, original, rasterizer } = input;
  const T: Targets = { ...TARGETS, ...input.targets };
  const frame = frameFromLabels(input.labels);
  const { width: w, height: h } = frame;
  const n = w * h;
  const backgrounds = measurementBackgrounds(input.background);
  const labels = labelsOnFrame(frame, input.labels);
  const originals = originalOnFrame(frame, original, backgrounds);
  const hard = originalHardEdges(frame, original, backgrounds);
  const enlargement = originalEnlargement(frame, original);
  // Edge px: px of the frame, or of the frame scaled down until the original
  // is enlarged EDGE_MAX_ENLARGEMENT times. Scaling the distances measured
  // here is the same as measuring there, with the result drawn finer.
  const edgePx = Math.max(1, enlargement / T.EDGE_MAX_ENLARGEMENT);
  const nearLine = T.EDGE_NEAR * edgePx;
  const farLine = T.EDGE_FAR * edgePx;

  // The result: drawn, and as an element raster.
  const drawn = await renderOnFrame(result, frame, rasterizer);
  const renders = backgrounds.map((bg) => compositeOver(drawn, bg));
  const elements = await elementRaster(result, frame, rasterizer);

  // Label ids present, and which label each result shape stands for.
  const labelIds = [...new Set(labels)].filter((l) => l !== 0).sort((a, b) => a - b);
  const present = new Set(labelIds);
  const elementLabel = new Int32Array(result.shapes.length + 1);
  // Shapes painted in the background colour (a backdrop rectangle, a hole
  // drawn on top) draw background, as phase 0 counted them.
  const backdrop = new Uint8Array(result.shapes.length + 1);
  result.shapes.forEach((s, j) => {
    backdrop[j + 1] = input.background && paintsBackground(s.paint, input.background) ? 1 : 0;
  });
  {
    const counts = result.shapes.map(() => new Map<number, number>());
    for (let i = 0; i < n; i++) {
      const e = elements[i]!;
      if (!e) continue;
      const m = counts[e - 1]!;
      m.set(labels[i]!, (m.get(labels[i]!) ?? 0) + 1);
    }
    result.shapes.forEach((s, j) => {
      if (backdrop[j + 1]) return; // background, whatever it covers
      if (s.labelId !== undefined && present.has(s.labelId)) {
        elementLabel[j + 1] = s.labelId;
        return;
      }
      let best = 0;
      let bestN = 0;
      for (const [l, c] of counts[j]!) if (c > bestN || (c === bestN && l < best)) [best, bestN] = [l, c];
      elementLabel[j + 1] = best;
    });
  }
  const resultLabel = new Uint16Array(n);
  for (let i = 0; i < n; i++) resultLabel[i] = elementLabel[elements[i]!]!;

  // Reference edges: every hard edge of the original, where the original
  // itself puts it (the detector's centre lines, placed to a fraction of a
  // pixel), as phase 0 measured. Edges that fade aren't hard, which leaves
  // out the umbrella's two exclusions: a shape fading into the background,
  // and shading darkening to it beside a hard edge. The label map only tells
  // edges inside shapes (centre lines more than 3 edge px from every shape
  // boundary, such as folds in shading) from the rest, for the report.
  const labelSites = findSites(labels, w, h);
  const hardLabel = new Uint8Array(labelSites.count);
  for (let k = 0; k < labelSites.count; k++) hardLabel[k] = isHardSite(labelSites, k, w, hard) ? 1 : 0;
  const boundarySites = filterSites(labelSites, (k) => hardLabel[k] === 1);
  const allBoundary = sitePositions(labelSites);
  const toBoundary = nearestDistances(
    hard.centreLines.map((p) => p.x),
    hard.centreLines.map((p) => p.y),
    allBoundary.x,
    allBoundary.y,
  );
  const ref = { x: [] as number[], y: [] as number[], w: [] as number[] };
  // A centre line runs through pixel centres, up to 1 px from its boundary's sites.
  const onBoundary = (T.EDGE_NEAR + 1) * edgePx;
  const add = (k: number) => {
    ref.x.push(hard.centreLines[k]!.x);
    ref.y.push(hard.centreLines[k]!.y);
    ref.w.push(hard.centreLineLengths[k]!);
  };
  hard.centreLines.forEach((_, k) => {
    if (toBoundary[k]! <= onBoundary) add(k);
  });
  const boundaryCount = ref.x.length;
  hard.centreLines.forEach((_, k) => {
    if (toBoundary[k]! > onBoundary) add(k);
  });
  const refLength = ref.w.reduce((a, b) => a + b, 0);

  // Result edges: wherever the topmost shape changes, plus hard edges the
  // drawing shows inside a shape (a gradient's sharp step), from chains at
  // least 20 px long.
  const resultSites = findSites(elements, w, h);
  const renderBand = new Uint8Array(n);
  const renderThin = new Uint8Array(n);
  for (const img of renders) {
    const e = hardEdges(imageToLab(img), w, h);
    for (let i = 0; i < n; i++) {
      renderBand[i] = renderBand[i]! | e.band[i]!;
      renderThin[i] = renderThin[i]! | e.thin[i]!;
    }
  }
  const res = pointsOf(resultSites);
  // Only the drawn edges away from shape changes: where both exist, the
  // shapes' own outlines are exact and the detector's lines are not.
  const drawnLines = centreLinePoints(renderThin, w, h).points;
  const toShapes = nearestDistances(
    drawnLines.map((p) => p.x),
    drawnLines.map((p) => p.y),
    res.x,
    res.y,
  );
  drawnLines.forEach((p, k) => {
    if (toShapes[k]! <= T.EDGE_NEAR) return;
    res.x.push(p.x);
    res.y.push(p.y);
  });

  // Edge deviation.
  const dist = nearestDistances(ref.x, ref.y, res.x, res.y);
  const sum = (from: number, to: number, keep: (d: number) => boolean) => {
    let t = 0;
    for (let k = from; k < to; k++) if (keep(dist[k]!)) t += ref.w[k]!;
    return t;
  };
  const near = sum(0, ref.w.length, (d) => d <= nearLine);
  const mid = sum(0, ref.w.length, (d) => d <= farLine);
  let max = 0;
  for (const d of dist) if (d > max) max = d;
  const within2Share = refLength ? near / refLength : 1;
  const within4Share = refLength ? mid / refLength : 1;
  const insideLength = sum(boundaryCount, ref.w.length, () => true);
  // Neighbouring points along a line: sites are at most √2 px apart; centre
  // lines found on a coarser original are as far apart as its pixels.
  let reach = 1.5;
  for (const l of hard.centreLineLengths) reach = Math.max(reach, 1.1 * l);
  const insideNear = sum(boundaryCount, ref.w.length, (d) => d <= nearLine);
  const edges: EdgeReport = {
    length: refLength,
    within2Share,
    within4Share,
    p99: ref.w.length ? weightedQuantile(dist, Float64Array.from(ref.w), 0.99) / edgePx : 0,
    max: max / edgePx,
    longestFarStretch: longestStretch(ref.x, ref.y, ref.w, (k) => dist[k]! > farLine, reach),
    enlargement,
    edgePx,
    pass: within2Share >= T.EDGE_NEAR_SHARE && within4Share >= T.EDGE_FAR_SHARE,
    insideShapes: { length: insideLength, within2Share: insideLength > 0 ? insideNear / insideLength : 1 },
  };

  // False edges: result edges a person can see (hard in the drawing) more
  // than 4 edge px from every hard edge of the original: its hard boundaries
  // and every hard-edge centre line, inside shapes or not, followed along its
  // length.
  const renderNear = dilate(renderBand, w, h, 1.5);
  const visible = filterSites(resultSites, (k) => renderNear[resultSites.p[k]!] === 1 || renderNear[resultSites.q[k]!] === 1);
  const falseDist = siteDistances(visible, [boundarySites], hard.centreLineTrace);
  let falseLength = 0;
  for (let k = 0; k < visible.count; k++) if (falseDist[k]! > farLine) falseLength += visible.weight[k]!;
  const falseShare = refLength ? falseLength / refLength : falseLength > 0 ? Infinity : 0;
  const falseEdges: FalseEdgeReport = { length: falseLength, share: falseShare, pass: falseShare <= T.FALSE_EDGE_SHARE };

  // Per shape.
  let logoArea = 0;
  for (let i = 0; i < n; i++) if (labels[i]) logoArea++;
  // Colour compares like with like: an original enlarged onto the frame
  // blurs every edge by its own pixel size, so the result is drawn at the
  // original's pixel size and enlarged the same way.
  const colorRenders =
    enlargement > 1
      ? likeOriginalOnFrame(
          frame,
          original,
          await rasterizer.rasterize(viewSvg(result, original.bounds), original.image.width, original.image.height),
          backgrounds,
        )
      : renders;
  const origLab = originals.map(imageToLab);
  const renderLab = colorRenders.map(imageToLab);
  const judgedColor = input.colorJudgedLabels ? new Set(input.colorJudgedLabels) : null;
  // Each label's box, joined with the box of the result pixels matched to it,
  // so per-shape work stays inside the shape's own area.
  const boxes = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < n; i++) {
    for (const l of [labels[i]!, resultLabel[i]!]) {
      if (!l) continue;
      const x = i % w;
      const y = (i - x) / w;
      const b = boxes.get(l);
      if (!b) boxes.set(l, [x, y, x, y]);
      else {
        if (x < b[0]) b[0] = x;
        if (y < b[1]) b[1] = y;
        if (x > b[2]) b[2] = x;
        if (y > b[3]) b[3] = y;
      }
    }
  }
  const shapes: ShapeReport[] = labelIds.map((l) => {
    const [bx0, by0, bx1, by1] = boxes.get(l)!;
    const pad = Math.ceil(T.COLOR_INSET) + 1;
    const x0 = Math.max(0, bx0 - pad);
    const y0 = Math.max(0, by0 - pad);
    const cw = Math.min(w - 1, bx1 + pad) - x0 + 1;
    const ch = Math.min(h - 1, by1 + pad) - y0 + 1;
    const at = (cx: number, cy: number) => (y0 + cy) * w + x0 + cx;
    const mine = new Uint8Array(cw * ch);
    const theirs = new Uint8Array(cw * ch);
    let area = 0;
    let inter = 0;
    let union = 0;
    for (let cy = 0; cy < ch; cy++) {
      for (let cx = 0; cx < cw; cx++) {
        const i = at(cx, cy);
        const c = cy * cw + cx;
        const a = labels[i] === l;
        const b = resultLabel[i] === l;
        if (a) {
          mine[c] = 1;
          area++;
        }
        if (b) theirs[c] = 1;
        if (a && b) inter++;
        if (a || b) union++;
      }
    }
    const inside = insideDistance(mine, cw, ch);
    let maxInside = 0;
    for (const d of inside) if (d > maxInside) maxInside = d;
    let outline = 0;
    let hardOutline = 0;
    for (let k = 0; k < labelSites.count; k++) {
      if (labels[labelSites.p[k]!] !== l && labels[labelSites.q[k]!] !== l) continue;
      outline += labelSites.weight[k]!;
      if (hardLabel[k]) hardOutline += labelSites.weight[k]!;
    }
    const areaShare = area / logoArea;
    const thickness = 2 * maxInside;
    const hardOutlineShare = outline ? hardOutline / outline : 0;
    const iou = union ? inter / union : 0;
    const iouJudged = areaShare > T.IOU_MIN_AREA_SHARE && thickness >= T.IOU_MIN_THICKNESS;

    // Colour, where both outlines (each shrunk by 2 px) overlap; for a
    // transparent original, the worse of the two backdrops per pixel.
    const inner = erode(mine, cw, ch, T.COLOR_INSET);
    const innerResult = erode(theirs, cw, ch, T.COLOR_INSET);
    const de: number[] = [];
    for (let cy = 0; cy < ch; cy++) {
      for (let cx = 0; cx < cw; cx++) {
        const c = cy * cw + cx;
        if (!inner[c] || !innerResult[c]) continue;
        const i = at(cx, cy);
        let worst = 0;
        for (let b = 0; b < backgrounds.length; b++) {
          const o = origLab[b]!;
          const r = renderLab[b]!;
          const d = deltaE2000(o[i * 3]!, o[i * 3 + 1]!, o[i * 3 + 2]!, r[i * 3]!, r[i * 3 + 1]!, r[i * 3 + 2]!);
          if (d > worst) worst = d;
        }
        de.push(worst);
      }
    }
    let color: ColorReport | null = null;
    if (de.length) {
      const sorted = Float64Array.from(de).sort();
      let sum = 0;
      for (const v of de) sum += v;
      color = { pixels: de.length, mean: sum / de.length, p95: nearestRank(sorted, 0.95) };
    }
    const colorJudged = judgedColor ? judgedColor.has(l) : true;
    return {
      labelId: l,
      areaShare,
      thickness,
      hardOutlineShare,
      elements: result.shapes.filter((_, j) => elementLabel[j + 1] === l).map((s) => s.id),
      iou,
      iouJudged,
      iouPass: iouJudged ? iou >= T.IOU : null,
      color,
      colorJudged,
      colorPass: colorJudged ? (color ? color.mean <= T.COLOR_MEAN && color.p95 <= T.COLOR_P95 : false) : null,
    };
  });

  let si = 0;
  let su = 0;
  for (let i = 0; i < n; i++) {
    const a = labels[i] !== 0;
    const b = elements[i] !== 0 && !backdrop[elements[i]!];
    if (a && b) si++;
    if (a || b) su++;
  }
  const unmatchedElements = result.shapes.filter((_, j) => elementLabel[j + 1] === 0 && !backdrop[j + 1]).map((s) => s.id);
  const pass =
    edges.pass &&
    falseEdges.pass &&
    shapes.every((s) => s.iouPass !== false && s.colorPass !== false);
  return { frame, silhouetteIoU: su ? si / su : 1, edges, falseEdges, shapes, unmatchedElements, pass };
}
