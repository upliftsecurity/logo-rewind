// A result scored against its original on every automatic target in #1's
// "How we know v1 works", as #11 sets out: the measuring tools' own reports,
// the original's straight runs and circles that v1's separation lacks checked
// on the result, the circles the notes list (one drawn out of round counted
// where v1 offers to make it one exact circle, #84; one other parts cut into
// arcs found from them, #138), and separation against the notes.
import {
  SEPARATION_LAYERS,
  SOURCE_LAYER_ID,
  FRAME,
  checkFeatures,
  frameFromLabels,
  logoToFrame,
  measureResult,
  type CircleCheck,
  type Color,
  type CutCircle,
  type Frame,
  type ImageLayer,
  type LabelLayer,
  type LogoDocument,
  type MeasureReport,
  type Rasterizer,
  type Suggestion,
  type Tracer,
} from '@logo-rewind/engine';
import { labelAt } from '@logo-rewind/fixtures';
import { edgeFeatures, matchFeatures, sameCircle, type EdgeFeatureMatch, type EdgeFeatures } from './edge-features.ts';
import { cutCircles, isNoted, mapOutlines, pairNearest, type Outline, type Round } from './noted-circles.ts';
import type { EvaluationManifest, NotedCircle } from './notes.ts';
import { checkSeparation, type SeparationCheck } from './separation-check.ts';

/** What a result is measured against: v1's separation of the logo (the opened image and its shape-label map) and the notes. */
export interface Reference {
  /** v1's separated document: it holds the opened image and the shape-label map. */
  separated: LogoDocument;
  manifest: EvaluationManifest;
}

/** What the reference gives every result of the same logo: worked out once. */
export interface Prepared {
  reference: Reference;
  original: ImageLayer;
  /** The shape-label map the measures use: separation's, or that map enlarged when it falls short of the label contract. */
  labels: LabelLayer;
  /**
   * Label pixels across the logo's longer side in separation's map, and
   * whether the map was enlarged for measuring because that is under the
   * label contract's 1,000 (docs/MEASURING.md, "The frame").
   */
  labelSize: { across: number; enlarged: number };
  /** The labels the colour target judges, and those it leaves out. */
  colour: ColourJudging;
  /** The original's own straight runs and circles. */
  features: EdgeFeatures;
  /** Circles other parts cut into arcs, each one a noted circle may be (cutCircles): on the map's outlines, and along the original's edges. */
  cutCircles: { map: CutCircle[]; original: CutCircle[] };
  separation: SeparationCheck;
}

/** Which labels the colour target judges, and why the others are left out. */
export interface ColourJudging {
  /** The labels judged. */
  judged: number[];
  /** Judged though the notes leave their shape's paint undetermined. */
  undetermined: number[];
  /** Judged though no noted shape's point lies in them. */
  unclaimed: number[];
  /** Left out, each with why. */
  leftOut: { label: number; reason: string }[];
}

/**
 * The labels the colour target judges (#11): every label but those of shapes
 * the notes call complex shading. Whether a shape is complex is never
 * decided by v1's own fit, which is what the colour target scores: a shape
 * the notes leave undetermined is judged and reported as such, and so is a
 * label no noted shape lies in.
 */
export function colourJudgedLabels(reference: Reference): ColourJudging {
  const { separated, manifest } = reference;
  const labels = separated.layers.find((l) => l.id === SEPARATION_LAYERS.labels) as LabelLayer;
  const kinds = new Map<number, Set<string>>();
  for (const s of manifest.shapes) {
    for (const p of s.points) {
      const l = labelAt(separated, p);
      if (l) kinds.set(l, (kinds.get(l) ?? new Set()).add(s.paint));
    }
  }
  const out: ColourJudging = { judged: [], undetermined: [], unclaimed: [], leftOut: [] };
  for (const { labelId: l } of [...(labels.paints ?? [])].sort((a, b) => a.labelId - b.labelId)) {
    const k = kinds.get(l);
    if (k && [...k].every((paint) => paint === 'complex-shading')) {
      out.leftOut.push({ label: l, reason: 'the notes call its shape complex shading' });
      continue;
    }
    out.judged.push(l);
    if (!k) out.unclaimed.push(l);
    else if (k.has('undetermined') && !k.has('solid') && !k.has('simple-fade')) out.undetermined.push(l);
  }
  return out;
}

/** The backgrounds an original is measured over: its own, or white and black when it is transparent (the measuring tools' rule). */
function backgroundsOf(background: Color | null): Color[] {
  return background ? [background] : [
    { r: 255, g: 255, b: 255 },
    { r: 0, g: 0, b: 0 },
  ];
}

/** Label pixels across the logo's longer side: the box of the labelled pixels, as the frame takes it. */
export function labelsAcross(labels: LabelLayer): number {
  const { width: w, height: h, data } = labels;
  let [u0, v0, u1, v1] = [w, h, -1, -1];
  for (let v = 0; v < h; v++) {
    for (let u = 0; u < w; u++) {
      if (!data[v * w + u]) continue;
      if (u < u0) u0 = u;
      if (u > u1) u1 = u;
      if (v < v0) v0 = v;
      if (v > v1) v1 = v;
    }
  }
  if (u1 < 0) return 0;
  const across = (u1 + 1 - u0) * (labels.bounds.width / w);
  const down = (v1 + 1 - v0) * (labels.bounds.height / h);
  return across >= down ? u1 + 1 - u0 : v1 + 1 - v0;
}

/**
 * The map the measures use. A map under the label contract's 1,000 pixels
 * across is enlarged pixel for pixel, each label pixel a block of k × k, so
 * the frame takes it: its outlines stay where they were, placed no more
 * finely than the map's own pixels.
 */
export function measuringLabels(labels: LabelLayer): { labels: LabelLayer; across: number; enlarged: number } {
  const across = labelsAcross(labels);
  if (across >= FRAME.MIN_LABEL_SIZE) return { labels, across, enlarged: 1 };
  const k = Math.ceil(FRAME.MIN_LABEL_SIZE / across);
  const { width: w, height: h, data } = labels;
  const out = new Uint16Array(w * k * h * k);
  for (let y = 0; y < h * k; y++) for (let x = 0; x < w * k; x++) out[y * w * k + x] = data[Math.floor(y / k) * w + Math.floor(x / k)]!;
  return { labels: { ...labels, width: w * k, height: h * k, data: out }, across, enlarged: k };
}

/** Each circle other parts cut into arcs that one of the noted circles may be, on `outlines`: each listed once. */
function cutCirclesOn(outlines: readonly Outline[], noted: readonly Round[]): CutCircle[] {
  const out: CutCircle[] = [];
  for (const n of noted) for (const c of cutCircles(outlines, n)) if (!out.some((o) => sameCircle(o, c))) out.push(c);
  return out;
}

/** Works out what every result of a logo is measured against. */
export function prepare(reference: Reference): Prepared {
  const { separated, manifest } = reference;
  const original = separated.layers.find((l) => l.id === SOURCE_LAYER_ID) as ImageLayer;
  const measuring = measuringLabels(separated.layers.find((l) => l.id === SEPARATION_LAYERS.labels) as LabelLayer);
  const f = frameFromLabels(measuring.labels);
  const features = edgeFeatures(f, original, backgroundsOf(separated.background));
  const noted = manifest.circles.map((c) => onFrame(c, original, f));
  return {
    reference,
    original,
    labels: measuring.labels,
    labelSize: { across: measuring.across, enlarged: measuring.enlarged },
    colour: colourJudgedLabels(reference),
    features,
    cutCircles: noted.length ? { map: cutCirclesOn(mapOutlines(measuring.labels), noted), original: cutCirclesOn(features.lines, noted) } : { map: [], original: [] },
    separation: checkSeparation(separated, manifest.shapes, measuring.labels),
  };
}

/** A circle the notes list, as the scorecard names it. */
export interface NotedCircleScore {
  id: string;
  shape: string;
  /** Where the notes put it, on the frame. */
  noted: { cx: number; cy: number; r: number };
  /**
   * found-on-map: found on the separation, whole or as a round part by real geometry, or cut into arcs (`arcs`), and checked on the result;
   * found-on-original: only along the original's edges, and checked on the result;
   * offered: no found circle is matched with it, and v1 offers to make its edge one exact circle (`suggestion`);
   * not-found: no found circle is matched with it (no outline there is within 2 px of a circle, whole, as a round part or cut into two to four arcs, but those `nearerTo` other noted circles), and no suggestion it was scored with (`offers`) makes it one.
   * Each found or offered circle stands for one noted circle at most, the nearest it (pairNearest).
   */
  status: 'found-on-map' | 'found-on-original' | 'offered' | 'not-found';
  /** Whether it is met: drawn with arcs, as real geometry checks a circle, or offered; null when not found. */
  pass: boolean | null;
  /** For one found cut into arcs by other parts (CutCircle): how many. */
  arcs?: number;
  /** For one no found circle is matched with: the other noted circles, by id, that found circles it could be stand for, each nearer them. Absent when there are none. */
  nearerTo?: string[];
  /** For one offered: the suggestion, by id, and how far the edge lies off the circles it makes, frame px. */
  suggestion?: { id: string; off: number };
}

/** Each target's verdict, as #1 groups them: true when met. */
export interface Verdicts {
  /** At most 40% of the baseline's points. */
  points: boolean;
  /** Every straight run and circle drawn with real geometry: those on the separation, those along the original's edges it lacks, and every noted circle found, or else offered as one exact circle. */
  realGeometry: boolean;
  /** Every shape judged by IoU reaches 0.98, and no noted shape joined or dropped over the bar. */
  shapes: boolean;
  /** 99% of edge length within 2 px, 99.5% within 4 px. */
  edges: boolean;
  falseEdges: boolean;
  colour: boolean;
}

export interface Score {
  report: MeasureReport;
  /** The map's size: see Prepared's labelSize. */
  labelSize: Prepared['labelSize'];
  /** Frame px to the image's own pixels: x_image = x_frame · scale + x, likewise y. Lengths are in frame px. */
  toImage: { scale: number; x: number; y: number };
  /** The original's own runs and circles, matched with the separation's and checked on the result. */
  features: EdgeFeatureMatch;
  notedCircles: NotedCircleScore[];
  /** Whether the noted circles were scored with the suggestions v1 offers on its result (ScoreOptions.suggestions). */
  offers: boolean;
  separation: SeparationCheck;
  colour: ColourJudging;
  verdicts: Verdicts;
}

/** A noted circle in the frame's px. */
function onFrame(c: NotedCircle, original: ImageLayer, f: Frame): Round {
  const { bounds, image } = original;
  const s = bounds.width / image.width;
  return {
    cx: (bounds.x + (c.centre[0] + 0.5) * s - f.originX) * f.scale,
    cy: (bounds.y + (c.centre[1] + 0.5) * (bounds.height / image.height) - f.originY) * f.scale,
    r: c.radius * s * f.scale,
  };
}

/** A circle found that a noted one may stand for: where it was found, whether it is met, and how many arcs, for a cut one. */
interface FoundCircle extends Round {
  status: 'found-on-map' | 'found-on-original';
  pass: boolean | null;
  arcs?: number;
}

/**
 * Each noted circle, matched with the found circle nearest it (pairNearest),
 * each found circle standing for one noted circle at most. The circles found
 * are those real geometry found on the map, whole or as round parts; those
 * along the original's edges that the map lacks; and those other parts cut
 * into arcs (Prepared.cutCircles, checked on the result as `cutChecks` says),
 * on the map and then along the original's edges. A circle found twice counts
 * once, as the first. A noted circle none is matched with is offered where
 * one of `suggestions` makes an edge one exact circle nearest it that is no
 * matched found circle (#84: a part meant as a circle the image draws a
 * little out of round is met when v1 offers that, its edges judged as v1
 * draws them).
 */
function scoreNotedCircles(prepared: Prepared, onMap: readonly CircleCheck[], features: EdgeFeatureMatch, cutChecks: readonly CircleCheck[], suggestions: readonly Suggestion[]): NotedCircleScore[] {
  const f = frameFromLabels(prepared.labels);
  const found: FoundCircle[] = [];
  const add = (c: FoundCircle) => {
    if (!found.some((o) => sameCircle(o, c))) found.push(c);
  };
  const round = (c: Round): Round => ({ cx: c.cx, cy: c.cy, r: c.r });
  for (const m of onMap) add({ ...round(m), status: 'found-on-map', pass: m.pass });
  for (const o of features.circles) if (!o.found) add({ ...round(o), status: 'found-on-original', pass: o.drawn });
  const { map, original } = prepared.cutCircles;
  map.forEach((c, i) => add({ ...round(c), status: 'found-on-map', pass: cutChecks[i]!.pass, arcs: c.arcs.length }));
  original.forEach((c, i) => add({ ...round(c), status: 'found-on-original', pass: cutChecks[map.length + i]!.pass, arcs: c.arcs.length }));
  const circles = prepared.reference.manifest.circles;
  const noted = circles.map((c) => onFrame(c, prepared.original, f));
  const matched = pairNearest(noted, found);
  // The circles suggestions make edges, in the frame's px, but those a matched found circle already stands for.
  const offered = suggestions
    .flatMap((s) =>
      (s.circles ?? []).map((c) => {
        const at = logoToFrame(f, { x: c.cx, y: c.cy });
        return { id: s.id, off: s.off * f.scale, cx: at.x, cy: at.y, r: c.r * f.scale };
      }),
    )
    .filter((o) => !matched.some((m) => m && sameCircle(m, o)));
  const left = noted.flatMap((_, i) => (matched[i] ? [] : [i]));
  const made = pairNearest(left.map((i) => noted[i]!), offered);
  return circles.map((c, i) => {
    const at = { id: c.id, shape: c.shape, noted: noted[i]! };
    const m = matched[i];
    if (m) return { ...at, status: m.status, pass: m.pass, ...(m.arcs === undefined ? {} : { arcs: m.arcs }) };
    const others = circles.filter((_, j) => matched[j] && isNoted(matched[j], noted[i]!)).map((d) => d.id);
    const nearer = others.length ? { nearerTo: others } : {};
    const o = made[left.indexOf(i)];
    if (o) return { ...at, status: 'offered', pass: true, suggestion: { id: o.id, off: o.off }, ...nearer };
    return { ...at, status: 'not-found', pass: null, ...nearer };
  });
}

/** What score takes besides the result: see score. */
export interface ScoreOptions {
  /** The suggestions v1 offers on its result (findSuggestions), which a noted circle drawn out of round may be met by. */
  suggestions?: readonly Suggestion[];
}

/** Scores v1's result against the reference. */
export async function score(result: LogoDocument, prepared: Prepared, rasterizer: Rasterizer, tracer: Tracer, { suggestions }: ScoreOptions = {}): Promise<Score> {
  const { separated } = prepared.reference;
  const report = await measureResult({
    result,
    original: prepared.original,
    labels: prepared.labels,
    background: separated.background,
    rasterizer,
    tracer,
    colorJudgedLabels: prepared.colour.judged,
  });
  const features = matchFeatures(prepared.features, report.realGeometry, result, prepared.labels);
  const { map, original } = prepared.cutCircles;
  const cutChecks = map.length + original.length ? checkFeatures(result, prepared.labels, { runs: [], circles: [...map, ...original] }).circles : [];
  const notedCircles = scoreNotedCircles(prepared, report.realGeometry.circles, features, cutChecks, suggestions ?? []);
  const o = report.overlay;
  const verdicts: Verdicts = {
    points: report.points.pass === true,
    realGeometry: report.realGeometry.pass && features.missed === 0 && notedCircles.every((c) => c.pass === true),
    shapes: o.shapes.every((s) => s.iouPass !== false) && prepared.separation.pass,
    edges: o.edges.pass,
    falseEdges: o.falseEdges.pass,
    colour: o.shapes.filter((s) => s.colorJudged).every((s) => s.colorPass === true),
  };
  const f = report.overlay.frame;
  const { bounds, image } = prepared.original;
  const px = image.width / bounds.width;
  const toImage = { scale: px / f.scale, x: (f.originX - bounds.x) * px, y: (f.originY - bounds.y) * px };
  return { report, labelSize: prepared.labelSize, toImage, features, notedCircles, offers: suggestions !== undefined, separation: prepared.separation, colour: prepared.colour, verdicts };
}

