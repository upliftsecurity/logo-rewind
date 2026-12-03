// Lettering (upliftsecurity/logo-rewind#6): the shapes that read as
// lettering, found when the shapes are fitted and flagged or unflagged by hand
// as steps. v1 fits letters like any other outline and matches them to no
// font (#1): the `lettering` flag is what tells later phases to leave them
// alone, and the app to show that no font was matched.
//
// A line of text is a row of letter-sized shapes on one baseline, with small
// parts such as an i's dot. Each shape is measured by its box: from the
// shape-label map, as fitting draws it, or from its outline when it has no
// label there.
import { shapeBounds } from '../export/frame.ts';
import type { StepKind } from '../model/step.ts';
import type { LogoDocument, Region, Shape } from '../model/types.ts';
import { tracedLabels } from '../trace/trace.ts';
import { withoutSpecks } from './clean.ts';
import { FIT } from './params.ts';
import { labelBoxes } from './stack.ts';

export const LETTERING = {
  /** A line of text has at least this many letters, not counting small parts. */
  MIN_LETTERS: 3,
  /** Share of the line's tallest letter's height: every letter's bottom lies this close to that letter's. */
  BASELINE: 0.05,
  /** A line's tallest letter is at most this many times as tall as its shortest: a capital beside an x-height. */
  HEIGHT_RATIO: 2,
  /** Share of the narrower letter's width: two neighbours on a line overlap across at most this much (kerning). */
  OVERLAP: 0.3,
  /** Share of the line's tallest letter's height: the widest gap between neighbours, a word space. */
  GAP: 1,
  /**
   * Share of the line's tallest letter's height: a small part, such as an i's
   * dot, is at most this wide and this tall, lies within this of the line's
   * letters across, and reaches at most this far above their top.
   */
  PART: 0.5,
};

/** The flag on a region of lettering. */
export const LETTERING_FLAG = 'lettering';

/** A flagging that can't be done; its message is shown to the user as it is. */
export class LetteringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LetteringError';
  }
}

/** A box in logo coordinates. */
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Item {
  shape: Shape;
  box: Box;
}

const wide = (b: Box) => b.x1 - b.x0;
const tall = (b: Box) => b.y1 - b.y0;

/**
 * Each shape's box in logo coordinates: its label's pixels in the label map
 * fitting fits, specks left out as fitting leaves them out, or else its
 * outline's bounds.
 */
function shapeBoxes(doc: LogoDocument): Item[] {
  const layer = tracedLabels(doc);
  let boxes = new Map<number, { x0: number; y0: number; x1: number; y1: number }>();
  if (layer) boxes = labelBoxes(withoutSpecks(layer.data, layer.width, layer.height, FIT.SPECK), layer.width, layer.height);
  const items: Item[] = [];
  for (const shape of doc.shapes) {
    const b = shape.labelId === undefined ? undefined : boxes.get(shape.labelId);
    if (b && layer) {
      const sx = layer.bounds.width / layer.width;
      const sy = layer.bounds.height / layer.height;
      items.push({ shape, box: { x0: layer.bounds.x + b.x0 * sx, y0: layer.bounds.y + b.y0 * sy, x1: layer.bounds.x + b.x1 * sx, y1: layer.bounds.y + b.y1 * sy } });
      continue;
    }
    const g = shapeBounds(shape.geometry);
    if (g) items.push({ shape, box: { x0: g.x, y0: g.y, x1: g.x + g.width, y1: g.y + g.height } });
  }
  return items;
}

/** The lines of text among the shapes: each its letters, left to right, then its small parts. */
function findLines(items: Item[]): Item[][] {
  const { MIN_LETTERS, BASELINE, HEIGHT_RATIO, OVERLAP, GAP, PART } = LETTERING;
  const taken = new Set<Item>();
  const lines: Item[][] = [];
  const byBottom = [...items].sort((a, b) => a.box.y1 - b.box.y1);
  /** The index of the first shape whose bottom lies at y or below it. */
  const from = (y: number) => {
    let [lo, hi] = [0, byBottom.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (byBottom[mid]!.box.y1 < y) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  // Each shape, tallest first, is tried as a line's tallest letter.
  for (const seed of [...items].sort((a, b) => tall(b.box) - tall(a.box))) {
    if (taken.has(seed) || tall(seed.box) <= 0) continue;
    const H = tall(seed.box);
    const on: Item[] = [];
    for (let k = from(seed.box.y1 - BASELINE * H); k < byBottom.length && byBottom[k]!.box.y1 <= seed.box.y1 + BASELINE * H; k++) {
      const t = byBottom[k]!;
      if (!taken.has(t) && tall(t.box) <= H && tall(t.box) * HEIGHT_RATIO >= H) on.push(t);
    }
    on.sort((a, b) => a.box.x0 - b.box.x0 || a.box.x1 - b.box.x1);
    // The run of neighbours through the seed, each overlapping the last only as kerning does, and no further from it than a word space.
    const next = (a: Item, b: Item) => a.box.x1 - b.box.x0 <= OVERLAP * Math.min(wide(a.box), wide(b.box)) && b.box.x0 - a.box.x1 <= GAP * H;
    let first = on.indexOf(seed);
    let last = first;
    while (first > 0 && next(on[first - 1]!, on[first]!)) first--;
    while (last + 1 < on.length && next(on[last]!, on[last + 1]!)) last++;
    const letters = on.slice(first, last + 1);
    if (letters.length < MIN_LETTERS) continue;
    for (const l of letters) taken.add(l);
    lines.push(letters);
  }
  for (const line of lines) {
    const H = Math.max(...line.map((l) => tall(l.box)));
    const x0 = Math.min(...line.map((l) => l.box.x0));
    const x1 = Math.max(...line.map((l) => l.box.x1));
    const top = Math.min(...line.map((l) => l.box.y0));
    const base = Math.max(...line.map((l) => l.box.y1));
    for (const p of items) {
      if (taken.has(p)) continue;
      const cx = (p.box.x0 + p.box.x1) / 2;
      const small = wide(p.box) <= PART * H && tall(p.box) <= PART * H;
      if (small && cx >= x0 - PART * H && cx <= x1 + PART * H && p.box.y0 >= top - PART * H && p.box.y1 <= base + BASELINE * H) {
        taken.add(p);
        line.push(p);
      }
    }
  }
  return lines.sort((a, b) => a[0]!.box.y1 - b[0]!.box.y1 || a[0]!.box.x0 - b[0]!.box.x0);
}

/** Shapes in reading order: left to right by their boxes, those without one last. */
const readingOrder = (a: Item | undefined, b: Item | undefined) =>
  (a?.box.x0 ?? Infinity) - (b?.box.x0 ?? Infinity) || (a?.box.y0 ?? Infinity) - (b?.box.y0 ?? Infinity) || 0;

/** A region of lettering holding these shapes, in reading order. */
function letteringRegion(id: string, items: Item[]): Region {
  const sorted = [...items].sort(readingOrder);
  return {
    id,
    flags: [LETTERING_FLAG],
    shapeIds: sorted.map((i) => i.shape.id),
    labelIds: [...new Set(sorted.flatMap((i) => (i.shape.labelId === undefined ? [] : [i.shape.labelId])))].sort((a, b) => a - b),
  };
}

/** The first `lettering-<n>` id no region in `taken` has. */
function freeId(taken: Set<string>): string {
  let n = 1;
  while (taken.has(`lettering-${n}`)) n++;
  taken.add(`lettering-${n}`);
  return `lettering-${n}`;
}

const isLettering = (r: Region) => r.flags.includes(LETTERING_FLAG);

/**
 * The document's regions with its lettering found afresh: a region flagged
 * `lettering` and nothing else goes, one flagged with other words too keeps
 * them without it, and each line of text found becomes a region flagged
 * `lettering`, top to bottom. Every other region stays as it is.
 */
export function findLettering(doc: LogoDocument): Region[] {
  const kept = doc.regions.flatMap((r) => (!isLettering(r) ? [r] : r.flags.length > 1 ? [{ ...r, flags: r.flags.filter((f) => f !== LETTERING_FLAG) }] : []));
  const ids = new Set(kept.map((r) => r.id));
  return [...kept, ...findLines(shapeBoxes(doc)).map((line) => letteringRegion(freeId(ids), line))];
}

/** The shapes a flagging names, checked: each one in the version, each named once. */
function named(doc: LogoDocument, shapes: unknown, what: 'flag' | 'unflag'): Shape[] {
  if (!Array.isArray(shapes) || shapes.length === 0) throw new LetteringError(`Choose one or more shapes to ${what}.`);
  return [...new Set(shapes)].map((id) => {
    const s = doc.shapes.find((t) => t.id === id);
    if (!s) throw new LetteringError(`This version has no shape ${String(id)}.`);
    return s;
  });
}

/**
 * Flags shapes as lettering: each joins the line of text it sits on, the
 * region of lettering whose letters' bottoms its own lies closest to among
 * those it shares at least half its height with, or else starts a region of
 * its own. Shapes already flagged stay where they are.
 */
export function flagLettering(doc: LogoDocument, shapes: string[]): LogoDocument {
  const chosen = named(doc, shapes, 'flag');
  const flagged = new Set(doc.regions.filter(isLettering).flatMap((r) => r.shapeIds));
  const adding = chosen.filter((s) => !flagged.has(s.id));
  if (!adding.length) throw new LetteringError(chosen.length === 1 ? 'That shape is already flagged as lettering.' : 'Those shapes are already flagged as lettering.');
  const items = new Map(shapeBoxes(doc).map((i) => [i.shape.id, i]));
  // Only regions flagged lettering alone take new shapes: one flagged with other words too would put them under those as well.
  type Line = { region: Region; items: Item[]; added: Shape[] };
  const lines: Line[] = doc.regions
    .filter((r) => r.flags.length === 1 && isLettering(r))
    .map((r) => ({ region: r, items: r.shapeIds.flatMap((id) => (items.has(id) ? [items.get(id)!] : [])), added: [] }));
  const ids = new Set(doc.regions.map((r) => r.id));
  for (const s of adding) {
    const it = items.get(s.id);
    let best: Line | undefined;
    let bestDrop = Infinity;
    for (const line of it && tall(it.box) > 0 ? lines : []) {
      if (!line.items.length) continue;
      const top = Math.min(...line.items.map((i) => i.box.y0));
      const base = Math.max(...line.items.map((i) => i.box.y1));
      const shared = Math.min(base, it!.box.y1) - Math.max(top, it!.box.y0);
      const drop = Math.abs(base - it!.box.y1);
      if (shared >= tall(it!.box) / 2 && drop < bestDrop) [best, bestDrop] = [line, drop];
    }
    if (!best) {
      best = { region: { id: freeId(ids), flags: [LETTERING_FLAG], shapeIds: [], labelIds: [] }, items: [], added: [] };
      lines.push(best);
    }
    best.added.push(s);
    if (it) best.items.push(it);
  }
  const changed = new Map(lines.filter((l) => l.added.length).map((l) => [l.region.id, l]));
  const grown = ({ region, added }: Line): Region => ({
    ...region,
    shapeIds: [...region.shapeIds, ...added.map((s) => s.id)].sort((a, b) => readingOrder(items.get(a), items.get(b))),
    labelIds: [...new Set([...region.labelIds, ...added.flatMap((s) => (s.labelId === undefined ? [] : [s.labelId]))])].sort((a, b) => a - b),
  });
  const regions = doc.regions.map((r) => (changed.has(r.id) ? grown(changed.get(r.id)!) : r));
  return { ...doc, regions: [...regions, ...lines.filter((l) => !doc.regions.includes(l.region)).map(grown)] };
}

/**
 * Unflags shapes as lettering: each leaves every region flagged lettering.
 * A region flagged lettering and nothing else that is left with no shapes
 * goes; one flagged with other words too keeps those for all its shapes, and
 * its other shapes stay lettering in a region of their own.
 */
export function unflagLettering(doc: LogoDocument, shapes: string[]): LogoDocument {
  const chosen = new Set(named(doc, shapes, 'unflag').map((s) => s.id));
  const flagged = new Set(doc.regions.filter(isLettering).flatMap((r) => r.shapeIds));
  if (![...chosen].some((id) => flagged.has(id))) throw new LetteringError(chosen.size === 1 ? 'That shape is not flagged as lettering.' : 'None of those shapes is flagged as lettering.');
  const ids = new Set(doc.regions.map((r) => r.id));
  const labelOf = new Map(doc.shapes.map((s) => [s.id, s.labelId]));
  const labelsOf = (ids: string[]) => new Set(ids.flatMap((s) => (labelOf.get(s) === undefined ? [] : [labelOf.get(s)!])));
  // The region's lettering without the chosen shapes, and without their labels unless a shape it keeps has one too.
  const without = (r: Region): Region => {
    const shapeIds = r.shapeIds.filter((s) => !chosen.has(s));
    const [gone, kept] = [labelsOf(r.shapeIds.filter((s) => chosen.has(s))), labelsOf(shapeIds)];
    return { id: r.id, flags: [LETTERING_FLAG], shapeIds, labelIds: r.labelIds.filter((l) => !gone.has(l) || kept.has(l)) };
  };
  const regions = doc.regions.flatMap((r): Region[] => {
    if (!isLettering(r) || !r.shapeIds.some((s) => chosen.has(s))) return [r];
    if (r.flags.length === 1) return r.shapeIds.every((s) => chosen.has(s)) ? [] : [{ ...r, ...without(r) }];
    const rest = { ...r, flags: r.flags.filter((f) => f !== LETTERING_FLAG) };
    return r.shapeIds.every((s) => chosen.has(s)) ? [rest] : [rest, { ...without(r), id: freeId(ids) }];
  });
  return { ...doc, regions };
}

export type LetteringParams = {
  /** The shapes to flag or unflag, by their ids. */
  shapes: string[];
};

/** Shapes in a timeline label, by their numbers in the shape-label map where they have one: "shapes 3, 4 and 5". */
export function shapeList(doc: LogoDocument, shapes: string[]): string {
  const names = [...new Set(shapes)].map((id) => {
    const l = doc.shapes.find((s) => s.id === id)?.labelId;
    return l === undefined ? id : String(l);
  });
  const list = names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.length === 1 ? 'shape' : 'shapes'} ${list}`;
}

/** Flagging shapes as lettering, as a timeline step. */
export const flagLetteringStep: StepKind<LetteringParams> = {
  kind: 'flag-lettering',
  run: (input, { shapes }) => flagLettering(input, shapes),
  label: ({ shapes }, output) => `Flagged ${shapeList(output, shapes)} as lettering`,
};

/** Unflagging shapes as lettering, as a timeline step. */
export const unflagLetteringStep: StepKind<LetteringParams> = {
  kind: 'unflag-lettering',
  run: (input, { shapes }) => unflagLettering(input, shapes),
  label: ({ shapes }, output) => `Flagged ${shapeList(output, shapes)} as not lettering`,
};
