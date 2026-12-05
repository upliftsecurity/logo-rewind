// v1's separation against the notes (#11, "What is scored"): each shape the
// notes list should come out as a shape of its own. A shape separation joins
// to another shape, or drops into the background, fails the shape target when
// it is over 2% of the logo and at least 100 px thick, measured on the
// original; a smaller one, or one split in pieces, is reported. A shape
// painted in the background's colour counts as background, as the measuring
// tools count it.
import {
  BACKGROUND_DELTA_E,
  SEPARATION_LAYERS,
  SOURCE_LAYER_ID,
  TARGETS,
  compositeOver,
  deltaE2000,
  frameFromLabels,
  hardEdges,
  imageToLab,
  labelsOnFrame,
  rgbToLab,
  type Color,
  type ImageLayer,
  type LabelLayer,
  type LogoDocument,
} from '@logo-rewind/engine';
import { labelAt, type FixtureShape, type Point } from '@logo-rewind/fixtures';

/** A shape's size on the original, on the measuring frame. */
export interface ShapeSize {
  /** Share of the logo's labelled area. */
  areaShare: number;
  /** Twice the largest distance from inside it to outside, frame px. */
  thickness: number;
  /**
   * False when hard edges don't close the shape off (it runs into the image's
   * border or over half of it), so its size isn't known; it then counts as
   * over the bar.
   */
  bounded: boolean;
}

export interface NotedShapeCheck {
  shape: string;
  paint: FixtureShape['paint'];
  /** Painted in the background's colour (under 2 ΔE2000 from it): counted as background. */
  backgroundColoured: boolean;
  /** The labels under its points (0 where a point lies on background). */
  labels: number[];
  /** Points that lie on background though the shape isn't the background's colour. */
  droppedPoints: Point[];
  /** Other noted shapes sharing a label with it. */
  joinedWith: string[];
  /** Split: its points lie in more than one label. Pieces another shape cuts apart are each a label of their own, so this is for information. */
  pieces: number;
  /** Its size on the original, when it is joined or dropped; null otherwise. */
  size: ShapeSize | null;
  /** Joined or dropped, and over the shape target's bar (or of unknown size): it fails the shape target. */
  fails: boolean;
}

export interface SeparationCheck {
  shapes: NotedShapeCheck[];
  /** Labels no noted shape's point lies in, with their share of the logo's labelled area. */
  unclaimed: { label: number; areaShare: number }[];
  /** No noted shape fails. */
  pass: boolean;
}

/** The median colour of the 5 × 5 pixels around a point, so one noisy pixel doesn't decide it; null where it is mostly see-through. */
function colourAt(img: ImageLayer['image'], [x, y]: Point): Color | null {
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  let clear = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const u = Math.min(img.width - 1, Math.max(0, x + dx));
      const v = Math.min(img.height - 1, Math.max(0, y + dy));
      const i = (v * img.width + u) * 4;
      if (img.data[i + 3]! < 128) clear++;
      rs.push(img.data[i]!);
      gs.push(img.data[i + 1]!);
      bs.push(img.data[i + 2]!);
    }
  }
  if (clear > 12) return null;
  const mid = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1]!;
  return { r: mid(rs), g: mid(gs), b: mid(bs) };
}

function backgroundLike(c: Color | null, background: Color | null): boolean {
  if (c === null) return true;
  if (background === null) return false;
  return deltaE2000(...rgbToLab(c.r, c.g, c.b), ...rgbToLab(background.r, background.g, background.b)) < BACKGROUND_DELTA_E;
}

/** Squared Euclidean distance transform of a 1D row (Felzenszwalb and Huttenlocher). */
function edt1(f: Float64Array, n: number): Float64Array {
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    d[q] = (q - v[k]!) ** 2 + f[v[k]!]!;
  }
  return d;
}

/** The largest distance from a pixel inside the mask to the nearest pixel outside it. */
export function largestInsideDistance(mask: Uint8Array, w: number, h: number): number {
  const INF = 1e12;
  const g = new Float64Array(w * h);
  const col = new Float64Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) col[y] = mask[y * w + x] ? INF : 0;
    const d = edt1(col, h);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y]!;
  }
  let best = 0;
  const row = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) row[x] = g[y * w + x]!;
    const d = edt1(row, w);
    for (let x = 0; x < w; x++) if (mask[y * w + x]) best = Math.max(best, d[x]!);
  }
  return Math.sqrt(best);
}

/**
 * A shape's pixels in the original: grown from its points over pixels off the
 * original's hard edges and unlike the background, then one pixel on into the
 * edge band it stops at, which straddles its outline.
 */
export function shapeOnOriginal(original: ImageLayer, background: Color | null, points: readonly Point[]): { mask: Uint8Array; bounded: boolean } {
  const img = original.image;
  const { width: w, height: h } = img;
  const seen = compositeOver(img, background ?? { r: 255, g: 255, b: 255 });
  const band = hardEdges(imageToLab(seen), w, h).band;
  const mask = new Uint8Array(w * h);
  const stack: number[] = [];
  const lab = (i: number) => rgbToLab(seen.data[i * 4]!, seen.data[i * 4 + 1]!, seen.data[i * 4 + 2]!);
  const bg = background ? rgbToLab(background.r, background.g, background.b) : null;
  const open = (i: number) => !band[i] && !(bg && deltaE2000(...lab(i), ...bg) < BACKGROUND_DELTA_E) && img.data[i * 4 + 3]! >= 128;
  for (const [x, y] of points) {
    const i = y * w + x;
    if (!mask[i] && open(i)) {
      mask[i] = 1;
      stack.push(i);
    }
  }
  let count = stack.length;
  let bounded = true;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    const y = (i - x) / w;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) bounded = false;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (j >= 0 && !mask[j] && open(j)) {
        mask[j] = 1;
        stack.push(j);
        count++;
      }
    }
  }
  if (count > (w * h) / 2) bounded = false;
  // One pixel on into the edge band around it.
  const grown = mask.slice();
  for (let i = 0; i < w * h; i++) {
    if (mask[i] || !band[i]) continue;
    const x = i % w;
    if ((x > 0 && mask[i - 1]) || (x < w - 1 && mask[i + 1]) || (i >= w && mask[i - w]) || (i + w < w * h && mask[i + w])) grown[i] = 1;
  }
  return { mask: grown, bounded };
}

/** A shape's size on the original, on the measuring frame of the separation's map. */
export function shapeSize(original: ImageLayer, background: Color | null, labels: LabelLayer, points: readonly Point[]): ShapeSize {
  const f = frameFromLabels(labels);
  const onFrame = labelsOnFrame(f, labels);
  let labelled = 0;
  for (const l of onFrame) if (l) labelled++;
  const { mask, bounded } = shapeOnOriginal(original, background, points);
  let area = 0;
  for (const v of mask) area += v;
  const sx = (f.scale * original.bounds.width) / original.image.width;
  const sy = (f.scale * original.bounds.height) / original.image.height;
  return { areaShare: (area * sx * sy) / labelled, thickness: 2 * largestInsideDistance(mask, original.image.width, original.image.height) * Math.sqrt(sx * sy), bounded };
}

/** Whether a shape of this size is judged by IoU: over 2% of the logo and at least 100 px thick, or of unknown size. */
export function overBar(size: ShapeSize): boolean {
  return !size.bounded || (size.areaShare > TARGETS.IOU_MIN_AREA_SHARE && size.thickness >= TARGETS.IOU_MIN_THICKNESS);
}

/**
 * v1's separation (`doc`, holding the opened image and the shape-label map)
 * against the notes' shapes. `labels` is the map sizes are measured on: the
 * separation's own, or that map enlarged to the label contract.
 */
export function checkSeparation(doc: LogoDocument, shapes: readonly FixtureShape[], labels = doc.layers.find((l) => l.id === SEPARATION_LAYERS.labels) as LabelLayer): SeparationCheck {
  const original = doc.layers.find((l) => l.id === SOURCE_LAYER_ID) as ImageLayer;
  const owners = new Map<number, Set<string>>();
  const base = shapes.map((s) => {
    const backgroundColoured = s.points.every((p) => backgroundLike(colourAt(original.image, p), doc.background));
    const at = s.points.map((p) => labelAt(doc, p));
    if (!backgroundColoured) for (const l of at) if (l) owners.set(l, (owners.get(l) ?? new Set()).add(s.id));
    return { s, backgroundColoured, at };
  });
  const checks = base.map(({ s, backgroundColoured, at }): NotedShapeCheck => {
    const droppedPoints = backgroundColoured ? [] : s.points.filter((_, i) => at[i] === 0);
    const joinedWith = backgroundColoured ? [] : [...new Set(at.flatMap((l) => [...(owners.get(l) ?? [])]))].filter((id) => id !== s.id).sort();
    const pieces = new Set(at.filter((l) => l !== 0)).size;
    const size = droppedPoints.length || joinedWith.length ? shapeSize(original, doc.background, labels, s.points) : null;
    return { shape: s.id, paint: s.paint, backgroundColoured, labels: at, droppedPoints, joinedWith, pieces, size, fails: size !== null && overBar(size) };
  });
  const claimed = new Set(base.flatMap((b) => b.at));
  const f = frameFromLabels(labels);
  const onFrame = labelsOnFrame(f, labels);
  const counts = new Map<number, number>();
  let labelled = 0;
  for (const l of onFrame) {
    if (!l) continue;
    labelled++;
    counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  const unclaimed = [...counts]
    .filter(([l]) => !claimed.has(l))
    .map(([label, n]) => ({ label, areaShare: n / labelled }))
    .sort((a, b) => a.label - b.label);
  return { shapes: checks, unclaimed, pass: checks.every((c) => !c.fails) };
}
