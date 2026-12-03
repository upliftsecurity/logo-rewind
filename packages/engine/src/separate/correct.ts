// Corrections to a separation, as timeline steps: merging shapes it split
// apart, and splitting a shape it joined.
//
// A correction changes the shape-label map and what follows from it, and
// nothing else. Shape numbers stay as they are: a merge keeps the lowest of
// the shapes' numbers, and a split keeps the shape's number for its largest
// piece and gives the others new ones. The shapes it makes get their paint
// fitted again, as separation fits it; the outlines, the shading-order
// warnings and the glows' shapes follow; the paint samples, the glow layers
// and every other shape's paint stay as they are.
import type {
  Color,
  EdgesLayer,
  ImageLayer,
  LabelLayer,
  LabelPaint,
  LogoDocument,
  Region,
  RgbaImage,
  SeparationWarning,
  ShadingOrderWarning,
} from '../model/types.ts';
import type { StepKind } from '../model/step.ts';
import { SOURCE_LAYER_ID } from '../image/prepare.ts';
import { compositeOver, imageToLab } from '../measure/color-math.ts';
import { resampleRect, resampleRgbaRect, standInBackground } from './crop.ts';
import { OUTLINE } from './matte.ts';
import { SEGMENT, growInto } from './segment.ts';
import { SEPARATION_LAYERS, shapePaints, type GlowOver } from './separate.ts';

export type MergeParams = {
  /** The shapes to merge, by their numbers in the shape-label map. */
  shapes: number[];
};

export type SplitParams = {
  /** The shape to split, by its number in the shape-label map. */
  shape: number;
  /** The line to cut it along, through two or more points in logo coordinates. */
  cut: [number, number][];
};

/** A correction that can't be made; its message is shown to the user as it is. */
export class CorrectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CorrectionError';
  }
}

/** The layers of a separation a correction works on. */
interface Separated {
  source: ImageLayer;
  labels: LabelLayer;
  samples: ImageLayer;
  edges: EdgesLayer;
}

/** The version's separation layers; a version without them can't be corrected. */
function separated(doc: LogoDocument, what: 'merge' | 'split'): Separated {
  const find = (id: string, kind: string) => doc.layers.find((l) => l.id === id && l.kind === kind);
  const labels = find(SEPARATION_LAYERS.labels, 'labels') as LabelLayer | undefined;
  const samples = find(SEPARATION_LAYERS.paintSamples, 'image') as ImageLayer | undefined;
  const edges = find(SEPARATION_LAYERS.edges, 'edges') as EdgesLayer | undefined;
  const source = find(SOURCE_LAYER_ID, 'image') as ImageLayer | undefined;
  if (!labels || !samples || !edges || !source || !labels.paints) {
    throw new CorrectionError(`This version has no separated shapes to ${what}. Separate the logo into shapes first.`);
  }
  const { width: w, height: h } = labels;
  if (samples.image.width !== w || samples.image.height !== h || edges.width !== w || edges.height !== h || w !== doc.width || h !== doc.height) {
    throw new CorrectionError(`This version’s shapes don’t line up with its logo, so they can’t be ${what === 'merge' ? 'merged' : 'split'}.`);
  }
  return { source, labels, samples, edges };
}

/** The shapes a label map holds. */
function shapesIn(data: Uint16Array): Set<number> {
  const seen = new Set<number>();
  for (const l of data) if (l) seen.add(l);
  return seen;
}

function checkShape(id: unknown, present: Set<number>): number {
  if (typeof id !== 'number' || !Number.isInteger(id) || !present.has(id)) {
    throw new CorrectionError(`This version has no shape ${String(id)}.`);
  }
  return id;
}

/** "3", "3 and 4", "3, 4 and 7". */
function numbers(ids: readonly number[]): string {
  return ids.length < 2 ? ids.join('') : `${ids.slice(0, -1).join(', ')} and ${ids[ids.length - 1]}`;
}

/**
 * The frame separation split, rebuilt from the version: the opened image
 * cropped and scaled as the source layer's bounds record, over the
 * background colour, or over the stand-in separation lays an image with
 * transparency over.
 */
export function separationFrame(doc: LogoDocument, s: { labels: LabelLayer; source: ImageLayer }): { frame: RgbaImage; background: Color } {
  const { width: w, height: h } = s.labels;
  const { source } = s;
  const scale = source.bounds.width / source.image.width;
  const x = -source.bounds.x / scale;
  const y = -source.bounds.y / scale;
  if (doc.background) return { frame: resampleRect(source.image, doc.background, x, y, w / scale, h / scale, w, h), background: doc.background };
  const cut = resampleRgbaRect(source.image, x, y, w / scale, h / scale, w, h);
  const background = standInBackground(cut);
  return { frame: compositeOver(cut, background), background };
}

/**
 * The glows as paint fitting needs them: each glow's colour, its opacity at
 * each frame pixel (from its layer), and the shapes it lies over, as
 * `labelsOf` renames them.
 */
export function glowsOver(doc: LogoDocument, w: number, h: number, labelsOf: (l: number) => number[]): GlowOver[] {
  const glows: GlowOver[] = [];
  for (const r of doc.regions) {
    if (!r.flags.includes('glow')) continue;
    const layer = doc.layers.find((l): l is ImageLayer => l.id === r.layerIds?.[0] && l.kind === 'image');
    const color = layer && glowColour(layer.image);
    if (!layer || !color) continue;
    const opacity = new Float32Array(w * h);
    const { image, bounds } = layer;
    for (let gy = 0; gy < image.height; gy++) {
      const Y = Math.round(bounds.y + ((gy + 0.5) * bounds.height) / image.height - 0.5);
      if (Y < 0 || Y >= h) continue;
      for (let gx = 0; gx < image.width; gx++) {
        const X = Math.round(bounds.x + ((gx + 0.5) * bounds.width) / image.width - 0.5);
        if (X < 0 || X >= w) continue;
        opacity[Y * w + X] = image.data[(gy * image.width + gx) * 4 + 3]! / 255;
      }
    }
    glows.push({ labelIds: r.labelIds.flatMap(labelsOf), color, opacity, regionId: r.id });
  }
  return glows;
}

/** A glow layer's one colour: that of its first pixel with any opacity. */
function glowColour(image: RgbaImage): Color | null {
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3]) return { r: d[i]!, g: d[i + 1]!, b: d[i + 2]! };
  return null;
}

/**
 * The outlines after a correction: each pixel of the shapes it made is on an
 * outline when a 4-neighbour is another shape, the background or off the
 * map. An outline pixel keeps its mark; one new to an outline (along a cut)
 * is a hard edge, as a cut is where two shapes meet.
 */
function correctedOutlines(old: Uint8Array, labels: Uint16Array, w: number, h: number, made: Set<number>): Uint8Array {
  const out = new Uint8Array(old);
  for (let i = 0; i < labels.length; i++) {
    const l = labels[i]!;
    if (!made.has(l)) continue;
    const x = i % w;
    const y = (i - x) / w;
    const edge =
      x === 0 || y === 0 || x === w - 1 || y === h - 1 || labels[i - 1] !== l || labels[i + 1] !== l || labels[i - w] !== l || labels[i + w] !== l;
    out[i] = edge ? old[i] || OUTLINE.HARD : OUTLINE.NONE;
  }
  return out;
}

/** The version with its corrected label map, paints, outlines, warnings and glow regions; every other layer kept as it is. */
function corrected(
  doc: LogoDocument,
  s: Separated,
  data: Uint16Array,
  made: number[],
  paints: LabelPaint[],
  warnings: SeparationWarning[] | undefined,
  regions: Region[],
): LogoDocument {
  const { width: w, height: h } = s.labels;
  const labels: LabelLayer = { ...s.labels, data, paints, ...(warnings ? { warnings } : {}) };
  const edges: EdgesLayer = { ...s.edges, data: correctedOutlines(s.edges.data, data, w, h, new Set(made)) };
  return {
    ...doc,
    layers: doc.layers.map((l) => (l === s.labels ? labels : l === s.edges ? edges : l)),
    regions,
  };
}

/**
 * The paints after a correction: every shape's but those it made or removed,
 * then the made ones fitted again as separation fits them, each pixel at the
 * opacity the paint samples give it, by shape number.
 */
function correctedPaints(
  doc: LogoDocument,
  s: Separated,
  frame: { frame: RgbaImage; background: Color },
  data: Uint16Array,
  made: number[],
  gone: Set<number>,
  labelsOf: (l: number) => number[],
): LabelPaint[] {
  const { width: w, height: h } = s.labels;
  const alpha = new Float32Array(w * h);
  const a = s.samples.image.data;
  for (let i = 0; i < alpha.length; i++) alpha[i] = a[i * 4 + 3]! / 255;
  const fresh = shapePaints(frame.frame, Int32Array.from(data), made, { alpha, background: frame.background }, glowsOver(doc, w, h, labelsOf));
  const remade = new Set(made);
  return [...s.labels.paints!.filter((p) => !remade.has(p.labelId) && !gone.has(p.labelId)), ...fresh].sort((a, b) => a.labelId - b.labelId);
}

/** Regions with their shapes renamed: each label becomes the labels `labelsOf` gives, without repeats, in order. */
function correctedRegions(regions: Region[], labelsOf: (l: number) => number[]): Region[] {
  return regions.map((r) => {
    const ids = [...new Set(r.labelIds.flatMap(labelsOf))].sort((a, b) => a - b);
    return ids.length === r.labelIds.length && ids.every((l, k) => l === r.labelIds[k]) ? r : { ...r, labelIds: ids };
  });
}

/**
 * Merges shapes into one: every pixel of each takes the lowest of their
 * numbers, and the merged shape's paint is fitted again. Shading-order
 * warnings between them go; others naming them name the merged shape.
 */
export function mergeShapes(doc: LogoDocument, shapes: number[]): LogoDocument {
  const s = separated(doc, 'merge');
  if (!Array.isArray(shapes)) throw new CorrectionError('Choose two or more shapes to merge.');
  const present = shapesIn(s.labels.data);
  const ids = [...new Set(shapes.map((id) => checkShape(id, present)))].sort((a, b) => a - b);
  if (ids.length < 2) throw new CorrectionError('Choose two or more shapes to merge.');
  const keep = ids[0]!;
  const gone = new Set(ids.slice(1));
  const to = (l: number) => (gone.has(l) ? keep : l);
  const data = s.labels.data.map(to);
  const labelsOf = (l: number) => [to(l)];
  const paints = correctedPaints(doc, s, separationFrame(doc, s), data, [keep], gone, labelsOf);
  const warnings = s.labels.warnings && mergedWarnings(s.labels.warnings, to);
  return corrected(doc, s, data, [keep], paints, warnings, correctedRegions(doc.regions, labelsOf));
}

/**
 * Warnings after a merge: shading-order warnings name the merged shape, one
 * between two merged shapes goes, and two that now name the same shapes in
 * the same order become one, with the places of both.
 */
function mergedWarnings(warnings: SeparationWarning[], to: (l: number) => number): SeparationWarning[] {
  const out: SeparationWarning[] = [];
  const byPair = new Map<string, number>();
  for (const wn of warnings) {
    if (wn.kind !== 'shading-order') {
      out.push(wn);
      continue;
    }
    const pair: [number, number] = [to(wn.labelIds[0]), to(wn.labelIds[1])];
    if (pair[0] === pair[1]) continue;
    const key = pair.join(' ');
    const k = byPair.get(key);
    if (k === undefined) {
      byPair.set(key, out.length);
      out.push(pair[0] === wn.labelIds[0] && pair[1] === wn.labelIds[1] ? wn : { ...wn, labelIds: pair });
    } else {
      const prev = out[k] as ShadingOrderWarning;
      out[k] = { ...prev, places: [...prev.places, ...wn.places] };
    }
  }
  return out;
}

const N8 = [-1, -1, 0, -1, 1, -1, -1, 0, 1, 0, -1, 1, 0, 1, 1, 1];

/** 8-connected components of `mask`: 1..n per pixel (0 off the mask), and each one's area. */
function components(mask: Uint8Array, w: number, h: number): { of: Int32Array; area: number[] } {
  const of = new Int32Array(w * h);
  const area = [0];
  const queue = new Int32Array(w * h);
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || of[start]) continue;
    const c = area.length;
    let n = 0;
    let head = 0;
    queue[n++] = start;
    of[start] = c;
    while (head < n) {
      const i = queue[head++]!;
      const x = i % w;
      const y = (i - x) / w;
      for (let k = 0; k < 16; k += 2) {
        const nx = x + N8[k]!;
        const ny = y + N8[k + 1]!;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (mask[j] && !of[j]) {
          of[j] = c;
          queue[n++] = j;
        }
      }
    }
    area.push(n);
  }
  return { of, area };
}

/**
 * Marks the pixels a line from (x0, y0) to (x1, y1) passes through, in map
 * pixels, stepping across or down one pixel at a time: a 4-connected line, so
 * no 8-connected path crosses it.
 */
function markLine(out: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number): void {
  let x = Math.floor(x0);
  let y = Math.floor(y0);
  const xe = Math.floor(x1);
  const ye = Math.floor(y1);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  let tx = ax ? (sx > 0 ? x + 1 - x0 : x0 - x) / ax : Infinity;
  let ty = ay ? (sy > 0 ? y + 1 - y0 : y0 - y) / ay : Infinity;
  for (let steps = Math.abs(xe - x) + Math.abs(ye - y); ; steps--) {
    if (x >= 0 && y >= 0 && x < w && y < h) out[y * w + x] = 1;
    if (steps <= 0) break;
    if (tx < ty) {
      tx += 1 / ax;
      x += sx;
    } else {
      ty += 1 / ay;
      y += sy;
    }
  }
}

/**
 * Splits a shape along a cut: a line through two or more points, in logo
 * coordinates, drawn across the shape where it should divide. The cut must
 * divide at least one connected part of the shape into pieces at least as
 * large as the smallest shape separation keeps. Of those pieces, the largest
 * keeps the shape's number and the others become shapes of their own, with
 * new numbers; the pixels on the cut, and slivers it cuts off, join the
 * piece next to them closest in colour, and parts of the shape the cut
 * doesn't divide (it may have several, cut apart by another shape) join the
 * nearest piece. Each piece's paint is fitted again. A cut is a hard edge in
 * the outlines; a shading-order warning naming the shape names the piece its
 * places lie on, and a glow over the shape lies over every piece.
 */
export function splitShape(doc: LogoDocument, shape: number, cut: [number, number][]): LogoDocument {
  const s = separated(doc, 'split');
  const present = shapesIn(s.labels.data);
  checkShape(shape, present);
  if (!Array.isArray(cut) || cut.length < 2 || !cut.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) {
    throw new CorrectionError('A cut needs two or more points.');
  }
  const { width: w, height: h, bounds } = s.labels;
  const old = s.labels.data;
  const onCut = new Uint8Array(w * h);
  const px = ([x, y]: [number, number]): [number, number] => [((x - bounds.x) * w) / bounds.width, ((y - bounds.y) * h) / bounds.height];
  for (let k = 1; k < cut.length; k++) markLine(onCut, w, h, ...px(cut[k - 1]!), ...px(cut[k]!));

  const inShape = new Uint8Array(w * h);
  const rest = new Uint8Array(w * h);
  for (let i = 0; i < old.length; i++) {
    if (old[i] !== shape) continue;
    inShape[i] = 1;
    if (!onCut[i]) rest[i] = 1;
  }
  const parts = components(inShape, w, h);
  const pieces = components(rest, w, h);
  const minArea = SEGMENT.MIN_REGION * w * h;
  // The large pieces in each part: a part with two or more is divided.
  const large = new Map<number, number[]>();
  const partOf = new Int32Array(pieces.area.length);
  for (let i = 0; i < old.length; i++) {
    const p = pieces.of[i]!;
    if (!p || partOf[p]) continue;
    partOf[p] = parts.of[i]!;
    if (pieces.area[p]! >= minArea) large.set(partOf[p]!, [...(large.get(partOf[p]!) ?? []), p]);
  }
  const divided = new Set([...large].filter(([, ps]) => ps.length >= 2).map(([part]) => part));
  if (!divided.size) {
    throw new CorrectionError(`This cut doesn’t divide shape ${shape}. Draw it right across the shape, from one side to the other, where it should come apart.`);
  }
  // Each large piece of a divided part is a group, for now numbered 1..n.
  const group = new Int32Array(pieces.area.length);
  let groups = 0;
  for (const part of divided) for (const p of large.get(part)!) group[p] = ++groups;
  const work = new Int32Array(w * h);
  for (let i = 0; i < old.length; i++) {
    if (!inShape[i]) continue;
    const g = group[pieces.of[i]!]!;
    work[i] = g || (divided.has(parts.of[i]!) ? -1 : -2);
  }
  // The cut and slivers in divided parts join the group next to them closest in colour.
  const frame = separationFrame(doc, s);
  const frameLab = imageToLab(frame.frame);
  const mean = Array.from({ length: groups + 1 }, () => [0, 0, 0, 0]);
  for (let i = 0; i < work.length; i++) {
    const g = work[i]!;
    if (g <= 0) continue;
    const m = mean[g]!;
    for (let c = 0; c < 3; c++) m[c]! += frameLab[i * 3 + c]!;
    m[3]!++;
  }
  for (const m of mean) for (let c = 0; c < 3; c++) m[c]! /= m[3]! || 1;
  const grow = Int32Array.from(work, (v) => (v === -1 ? -1 : v > 0 ? v : 0));
  growInto(grow, w, h, (i, g) => {
    if (g <= 0) return Infinity;
    const m = mean[g]!;
    return Math.hypot(frameLab[i * 3]! - m[0]!, frameLab[i * 3 + 1]! - m[1]!, frameLab[i * 3 + 2]! - m[2]!);
  });
  for (let i = 0; i < work.length; i++) if (work[i] === -1) work[i] = grow[i]! > 0 ? grow[i]! : -2;
  // Parts the cut doesn't divide join the nearest group.
  const nearest = nearestGroup(work, w, h);
  const partGroup = new Map<number, { g: number; d: number }>();
  for (let i = 0; i < work.length; i++) {
    if (work[i] !== -2) continue;
    const part = parts.of[i]!;
    const best = partGroup.get(part);
    const n = nearest.group[i]!;
    const d = nearest.distance[i]!;
    if (!best || d < best.d || (d === best.d && n < best.g)) partGroup.set(part, { g: n, d });
  }
  for (let i = 0; i < work.length; i++) if (work[i] === -2) work[i] = partGroup.get(parts.of[i]!)!.g;

  // The largest group keeps the shape's number; the others get new ones.
  const area = new Array<number>(groups + 1).fill(0);
  for (const g of work) if (g > 0) area[g]!++;
  const byArea = Array.from({ length: groups }, (_, k) => k + 1).sort((a, b) => area[b]! - area[a]! || a - b);
  let max = 0;
  for (const l of present) if (l > max) max = l;
  if (max + groups - 1 > 65535) throw new CorrectionError('This logo has too many shapes for a shape-label map to hold another.');
  const number = new Int32Array(groups + 1);
  byArea.forEach((g, k) => {
    number[g] = k === 0 ? shape : max + k;
  });
  const data = new Uint16Array(old);
  for (let i = 0; i < data.length; i++) if (work[i]! > 0) data[i] = number[work[i]!]!;
  const made = byArea.map((g) => number[g]!);
  const labelsOf = (l: number) => (l === shape ? made : [l]);
  const paints = correctedPaints(doc, s, frame, data, made, new Set(), labelsOf);
  const warnings = s.labels.warnings?.flatMap((wn) => (wn.kind === 'shading-order' && wn.labelIds.includes(shape) ? splitWarning(wn, data, w, h, bounds, made) : [wn]));
  return corrected(doc, s, data, made, paints, warnings, correctedRegions(doc.regions, labelsOf));
}

/** For each pixel, the nearest pixel of a group (> 0 in `work`): its group and the distance in steps, 8-connected. */
function nearestGroup(work: Int32Array, w: number, h: number): { group: Int32Array; distance: Int32Array } {
  const group = new Int32Array(w * h);
  const distance = new Int32Array(w * h).fill(-1);
  const queue = new Int32Array(w * h);
  let n = 0;
  for (let i = 0; i < work.length; i++) {
    if (work[i]! > 0) {
      group[i] = work[i]!;
      distance[i] = 0;
      queue[n++] = i;
    }
  }
  for (let head = 0; head < n; head++) {
    const i = queue[head]!;
    const x = i % w;
    const y = (i - x) / w;
    for (let k = 0; k < 16; k += 2) {
      const nx = x + N8[k]!;
      const ny = y + N8[k + 1]!;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (distance[j]! >= 0) continue;
      distance[j] = distance[i]! + 1;
      group[j] = group[i]!;
      queue[n++] = j;
    }
  }
  return { group, distance };
}

/**
 * A shading-order warning naming a shape that was split: each of its places
 * goes to the piece with the most pixels in it (or within 4 px of it), and
 * there is one warning per piece that has any.
 */
function splitWarning(
  wn: ShadingOrderWarning,
  data: Uint16Array,
  w: number,
  h: number,
  bounds: LabelLayer['bounds'],
  made: number[],
): SeparationWarning[] {
  const at = wn.labelIds.indexOf(made[0]!);
  const byPiece = new Map<number, typeof wn.places>();
  for (const place of wn.places) {
    const x0 = Math.max(0, Math.floor(((place.x - bounds.x) * w) / bounds.width) - 4);
    const y0 = Math.max(0, Math.floor(((place.y - bounds.y) * h) / bounds.height) - 4);
    const x1 = Math.min(w - 1, Math.ceil(((place.x + place.width - bounds.x) * w) / bounds.width) + 4);
    const y1 = Math.min(h - 1, Math.ceil(((place.y + place.height - bounds.y) * h) / bounds.height) + 4);
    const count = new Map<number, number>();
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const l = data[y * w + x]!;
      if (made.includes(l)) count.set(l, (count.get(l) ?? 0) + 1);
    }
    let piece = made[0]!;
    let most = 0;
    for (const l of made) if ((count.get(l) ?? 0) > most) [piece, most] = [l, count.get(l)!];
    byPiece.set(piece, [...(byPiece.get(piece) ?? []), place]);
  }
  return made
    .filter((l) => byPiece.has(l))
    .map((l) => {
      const labelIds: [number, number] = [...wn.labelIds];
      labelIds[at] = l;
      return { ...wn, labelIds, places: byPiece.get(l)! };
    });
}

/** Merging shapes, as a timeline step. */
export const mergeShapesStep: StepKind<MergeParams> = {
  kind: 'merge-shapes',
  run: (input, { shapes }) => mergeShapes(input, shapes),
  label: ({ shapes }) => `Merged shapes ${numbers([...new Set(shapes)].sort((a, b) => a - b))}`,
};

/** Splitting a shape along a cut, as a timeline step. */
export const splitShapeStep: StepKind<SplitParams> = {
  kind: 'split-shape',
  run: (input, { shape, cut }) => splitShape(input, shape, cut),
  label: ({ shape }) => `Split shape ${shape}`,
};
