// Joining decided pixels into parts, and the rules that keep part of one from
// warning: tapering tips, specks, and pixels too faint to be seen to thin.
import type { Color } from '../model/types.ts';
import { contrastRatio } from '../measure/color-math.ts';
import { GAP, THIN, type Collector } from './thin.ts';

/** One connected thin part of the logo, or one connected narrow part of the background. */
export interface Part {
  kind: typeof THIN | typeof GAP;
  /** Its pixels' keys in the collector. */
  keys: number[];
  /** Whether a piece of it at least `speck` across is under 0.9 of the limit: then it isn't borderline. */
  clear: boolean;
  /** How many separate places it meets thick logo (for a gap, wide background). */
  contacts: number;
  /** How far it reaches from the thick logo (wide background), along itself, target px; Infinity when it meets none. */
  reach: number;
  /** Whether, near where it meets it, the logo (background) is big: a circle the tip rule's body across fits within its look distance. */
  big: boolean;
  /** Its area, target px²: its thin (narrow) pixels, without joined spots. */
  area: number;
  /** The widest circle inside its thin (narrow) pixels, across, target px. */
  width: number;
}

const NEIGHBOURS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];

/** How many 8-connected pieces a set of keys forms. */
function pieces(c: Collector, keys: Set<number>): number {
  const seen = new Set<number>();
  let count = 0;
  for (const start of keys) {
    if (seen.has(start)) continue;
    count++;
    seen.add(start);
    const stack = [start];
    while (stack.length) {
      const k = stack.pop()!;
      const x = c.x(k);
      const y = c.y(k);
      for (const [dx, dy] of NEIGHBOURS) {
        const nk = c.key(x + dx, y + dy);
        if (keys.has(nk) && !seen.has(nk)) {
          seen.add(nk);
          stack.push(nk);
        }
      }
    }
  }
  return count;
}

/** The size of the largest 8-connected piece of a set of keys. */
function largestPiece(c: Collector, keys: Set<number>): number {
  const seen = new Set<number>();
  let largest = 0;
  for (const start of keys) {
    if (seen.has(start)) continue;
    seen.add(start);
    const stack = [start];
    let size = 0;
    while (stack.length) {
      const k = stack.pop()!;
      size++;
      const x = c.x(k);
      const y = c.y(k);
      for (const [dx, dy] of NEIGHBOURS) {
        const nk = c.key(x + dx, y + dy);
        if (keys.has(nk) && !seen.has(nk)) {
          seen.add(nk);
          stack.push(nk);
        }
      }
    }
    largest = Math.max(largest, size);
  }
  return largest;
}

/**
 * The decided pixels joined into 8-connected parts of each kind. `scale` is
 * analysis px per target px. A part's pixels under 0.9 of the limit make it
 * more than borderline only in a piece of at least `speck` target px²: the
 * square corners of a bar 0.95 px wide are under 0.9 too.
 */
export function joinParts(c: Collector, scale: number, speck: number): Part[] {
  const parts: Part[] = [];
  const done = new Uint8Array(c.keys.length);
  for (let s = 0; s < c.keys.length; s++) {
    if (done[s]) continue;
    const kind = c.kind[s]! as typeof THIN | typeof GAP;
    done[s] = 1;
    const members = [s];
    for (let m = 0; m < members.length; m++) {
      const k = c.keys[members[m]!]!;
      const x = c.x(k);
      const y = c.y(k);
      for (const [dx, dy] of NEIGHBOURS) {
        const j = c.index.get(c.key(x + dx, y + dy));
        if (j !== undefined && !done[j] && c.kind[j] === kind) {
          done[j] = 1;
          members.push(j);
        }
      }
    }
    const under = new Set<number>();
    let reach = 0;
    let inside = 0;
    let big = false;
    let thinPixels = 0;
    const contact = new Set<number>();
    for (const j of members) {
      if (c.clear[j]) under.add(c.keys[j]!);
      if (!c.island[j]) thinPixels++;
      reach = Math.max(reach, c.reach[j]!);
      inside = Math.max(inside, c.inside[j]!);
      const k = c.keys[j]!;
      const x = c.x(k);
      const y = c.y(k);
      for (const [dx, dy] of NEIGHBOURS) {
        const nk = c.key(x + dx, y + dy);
        const at = c.contact.get(nk);
        if (at && at[0] === kind) {
          contact.add(nk);
          if (at[1]) big = true;
        }
      }
    }
    if (!thinPixels) continue; // a joined spot alone is no thin part
    parts.push({
      kind,
      keys: members.map((j) => c.keys[j]!),
      clear: under.size >= speck * scale * scale && largestPiece(c, under) >= speck * scale * scale,
      contacts: contact.size ? pieces(c, contact) : 0,
      reach: contact.size ? reach / scale : Infinity,
      big,
      area: thinPixels / (scale * scale),
      width: Math.max(0, 2 * inside - 1) / scale,
    });
  }
  return parts;
}

/** Whether a pixel's colour is under `faint` contrast against the background, drawn at its opacity. */
function isFaint(px: [number, number, number, number] | null, background: Color, faint: number): boolean {
  return px !== null && contrastRatio({ r: px[0], g: px[1], b: px[2] }, background, px[3] / 255) < faint;
}

/**
 * The pixels of a part that can be seen to thin (or close) on `background`:
 * a thin pixel drawn under `faint` contrast is dropped, and so is every
 * pixel of a gap within `across` analysis px (one target px, a gap's widest)
 * of a pixel whose nearest logo is drawn under it, so a gap beside a faint
 * part drops on both its sides.
 */
export function visibleKeys(c: Collector, part: Part, background: Color, faint: number, across: number): number[] {
  if (part.kind === THIN) return part.keys.filter((k) => !isFaint(c.color[c.index.get(k)!]!, background, faint));
  const inPart = new Set(part.keys);
  const dist = new Map<number, number>();
  const queue: number[] = [];
  for (const k of part.keys) {
    if (isFaint(c.color[c.index.get(k)!]!, background, faint)) {
      dist.set(k, 0);
      queue.push(k);
    }
  }
  if (!queue.length) return part.keys;
  // Spread along the gap, chamfer distances (1 across, √2 diagonally).
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q]!;
    const d = dist.get(k)!;
    const x = c.x(k);
    const y = c.y(k);
    for (const [dx, dy] of NEIGHBOURS) {
      const nk = c.key(x + dx, y + dy);
      if (!inPart.has(nk)) continue;
      const nd = d + (dx && dy ? Math.SQRT2 : 1);
      if (nd > across) continue;
      const old = dist.get(nk);
      if (old === undefined || nd < old) {
        dist.set(nk, nd);
        queue.push(nk);
      }
    }
  }
  return part.keys.filter((k) => !dist.has(k));
}
