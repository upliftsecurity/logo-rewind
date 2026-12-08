// The circles the notes list (#11): matched with the circles found, each with
// the one nearest it and no found circle standing for two (#138); and a noted
// circle other parts cut into arcs, such as a round window's inner edge that
// its cross cuts into four, found from those arcs. Real geometry finds a
// circle whole, or as a round part running on into another part over more
// than half its turn; arcs cut apart are neither.
import { CIRCLE, REAL_GEOMETRY, fitCircle, frameFromLabels, growStretch, labelsOnFrame, roundSeed, traceOutlines, type CutCircle, type LabelLayer, type Point } from '@logo-rewind/engine';

/** A circle by its centre and radius, on the frame. */
export interface Round {
  cx: number;
  cy: number;
  r: number;
}

/** Frame px: how far a found circle's centre, and its radius, may each lie from a noted one's and be it. The notes give it roughly, so a sixth of its radius and 4 px. */
export function slackOf(noted: Round): number {
  return noted.r / 6 + 4;
}

/** Whether a found circle may be the noted one: centre and radius each within its slack. */
export function isNoted(found: Round, noted: Round): boolean {
  const slack = slackOf(noted);
  return Math.hypot(found.cx - noted.cx, found.cy - noted.cy) <= slack && Math.abs(found.r - noted.r) <= slack;
}

/**
 * Each noted circle paired with a found one that may be it (isNoted): the
 * nearest pairs first, by centre and radius together, so each noted circle
 * gets the nearest found circle no nearer noted circle took. Each found circle
 * stands for one noted circle at most. By the noted circles' order: the found
 * circle paired with each, or undefined.
 */
export function pairNearest<T extends Round>(noted: readonly Round[], found: readonly T[]): (T | undefined)[] {
  const pairs: { i: number; j: number; d: number }[] = [];
  noted.forEach((n, i) =>
    found.forEach((f, j) => {
      if (isNoted(f, n)) pairs.push({ i, j, d: Math.hypot(f.cx - n.cx, f.cy - n.cy, f.r - n.r) });
    }),
  );
  pairs.sort((a, b) => a.d - b.d);
  const out: (T | undefined)[] = noted.map(() => undefined);
  const taken = new Set<number>();
  for (const { i, j } of pairs) {
    if (out[i] !== undefined || taken.has(j)) continue;
    out[i] = found[j];
    taken.add(j);
  }
  return out;
}

/** An outline arcs are found on: its points on the frame, and whether it closes on itself. */
export interface Outline {
  pts: Point[];
  closed: boolean;
}

/** The shape-label map's outlines on the frame, every label's, as real geometry traces them. */
export function mapOutlines(labels: LabelLayer): Outline[] {
  const f = frameFromLabels(labels);
  const data = labelsOnFrame(f, labels);
  const out: Outline[] = [];
  for (const l of new Set(data)) {
    if (l === 0) continue;
    const mask = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) mask[i] = data[i] === l ? 1 : 0;
    for (const pts of traceOutlines(mask, f.width, f.height)) out.push({ pts, closed: true });
  }
  return out;
}

/**
 * The arcs of an outline that may be the noted circle's: stretches within
 * CIRCLE.TOLERANCE of the circle fitted to them, of radius CIRCLE.MIN_RADIUS
 * or more, that circle being the noted one. Each is grown from a seed of
 * outline points near the noted circle, as real geometry grows a round part
 * (`growStretch`); none overlaps a longer one.
 */
function arcsOn({ pts, closed }: Outline, noted: Round): Point[][] {
  const n = pts.length;
  const seed = roundSeed(CIRCLE);
  if (n < seed) return [];
  // A point on a circle that is the noted one lies within twice the slack of the noted circle: its centre and its radius each off by up to the slack.
  const reach = 2 * slackOf(noted);
  const near = (p: Point) => Math.abs(Math.hypot(p.x - noted.cx, p.y - noted.cy) - noted.r) <= reach;
  const index = (k: number) => ((k % n) + n) % n;
  const span = (i: number, j: number) => {
    const s: Point[] = [];
    for (let k = i; k <= j; k++) s.push(pts[index(k)]!);
    return s;
  };
  const fits = (i: number, j: number) => (closed ? j - i + 1 < n : i >= 0 && j < n) && fitCircle(span(i, j)).max <= CIRCLE.TOLERANCE;
  const grown: [number, number][] = [];
  // Points a stretch was grown along: a seed among them grows the same stretch again.
  const seen = new Uint8Array(n);
  for (let s = 0; s < n; s += seed >> 1) {
    if (seen[s] || !near(pts[s]!)) continue;
    const g = growStretch(fits, s, seed);
    if (!g) continue;
    for (let k = g[0]; k <= g[1]; k++) seen[index(k)] = 1;
    const c = fitCircle(span(g[0], g[1]));
    if (c.r >= CIRCLE.MIN_RADIUS && isNoted(c, noted)) grown.push(g);
  }
  // Longest first: one overlapping a longer one is the same arc grown from another seed.
  const own = new Uint8Array(n);
  const kept: Point[][] = [];
  for (const [lo, hi] of grown.sort((a, b) => b[1] - b[0] - (a[1] - a[0]))) {
    let clash = false;
    for (let k = lo; k <= hi && !clash; k++) clash = own[index(k)] === 1;
    if (clash) continue;
    for (let k = lo; k <= hi; k++) own[index(k)] = 1;
    kept.push(span(lo, hi));
  }
  return kept;
}

/** An arc placed on a circle as a round part is: where it starts, seen from the centre, and how far round it turns, signed the way its points run. */
function placeArc(c: Round, pts: readonly Point[]): { start: number; turn: number } {
  let turn = 0;
  for (let k = 1; k < pts.length; k++) {
    let d = Math.atan2(pts[k]!.y - c.cy, pts[k]!.x - c.cx) - Math.atan2(pts[k - 1]!.y - c.cy, pts[k - 1]!.x - c.cx);
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    turn += d;
  }
  return { start: Math.atan2(pts[0]!.y - c.cy, pts[0]!.x - c.cx), turn };
}

/** Radians two arcs on one circle share. */
function shared(a: { start: number; turn: number }, b: { start: number; turn: number }): number {
  const tau = 2 * Math.PI;
  // Each from its lower end, turning the positive way.
  const lowA = a.turn < 0 ? a.start + a.turn : a.start;
  const lowB = b.turn < 0 ? b.start + b.turn : b.start;
  const [la, lb] = [Math.abs(a.turn), Math.abs(b.turn)];
  // B's start round from A's, and B again a turn back: A runs from 0 to la.
  const from = (((lowB - lowA) % tau) + tau) % tau;
  const overlap = (lo: number) => Math.max(0, Math.min(la, lo + lb) - Math.max(0, lo));
  return overlap(from) + overlap(from - tau);
}

/**
 * An arc's points but those within REAL_GEOMETRY.END_MARGIN px of either end,
 * along it: past where its circle ends, the outline stays within TOLERANCE of
 * it for a few px into the part that cuts it, as the check leaves out too.
 */
function inner(pts: readonly Point[]): Point[] {
  const step = (k: number, l: number) => Math.hypot(pts[k]!.x - pts[l]!.x, pts[k]!.y - pts[l]!.y);
  let a = 0;
  for (let d = 0; a < pts.length - 1 && d < REAL_GEOMETRY.END_MARGIN; a++) d += step(a, a + 1);
  let b = pts.length - 1;
  for (let d = 0; b > a && d < REAL_GEOMETRY.END_MARGIN; b--) d += step(b, b - 1);
  return pts.slice(a, b + 1);
}

/**
 * The circles, each the noted one, that other parts cut into arcs: each from
 * arcs on two to REAL_GEOMETRY.MAX_ARCS outlines (arcsOn), one on each, whose
 * points lie within CIRCLE.TOLERANCE of one circle, END_MARGIN px at each end
 * left out (`inner`), no two sharing more than TOLERANCE px of it, together
 * going more than half way round it. Arcs are taken longest first, each
 * circle from the longest arc not yet used and every other that joins it. A
 * circle held by more than MAX_ARCS arcs is none: #1 asks for one circle or
 * at most four arcs.
 */
export function cutCircles(outlines: readonly Outline[], noted: Round): CutCircle[] {
  const arcs = outlines
    .flatMap((o, k) => arcsOn(o, noted).map((pts) => ({ pts, inner: inner(pts), outline: k })))
    .filter((a) => a.inner.length >= 2)
    .sort((a, b) => b.pts.length - a.pts.length);
  const used = new Uint8Array(arcs.length);
  const out: CutCircle[] = [];
  for (let i = 0; i < arcs.length; i++) {
    if (used[i]) continue;
    const group = [i];
    let circle = fitCircle(arcs[i]!.inner);
    for (let j = i + 1; j < arcs.length; j++) {
      if (used[j] || group.some((g) => arcs[g]!.outline === arcs[j]!.outline)) continue;
      const c = fitCircle([...group, j].flatMap((g) => arcs[g]!.inner));
      if (c.max > CIRCLE.TOLERANCE) continue;
      const placed = [...group, j].map((g) => placeArc(c, arcs[g]!.pts));
      const apart = placed.every((a, x) => placed.every((b, y) => y <= x || shared(a, b) * c.r <= CIRCLE.TOLERANCE));
      if (!apart) continue;
      group.push(j);
      circle = c;
    }
    for (const g of group) used[g] = 1;
    if (group.length < 2 || group.length > REAL_GEOMETRY.MAX_ARCS || !isNoted(circle, noted)) continue;
    const placed = group.map((g) => placeArc(circle, arcs[g]!.pts));
    if (placed.reduce((t, a) => t + Math.abs(a.turn), 0) <= Math.PI) continue;
    out.push({ cx: circle.cx, cy: circle.cy, r: circle.r, max: circle.max, arcs: placed });
  }
  return out;
}
