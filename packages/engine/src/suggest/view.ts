// What finding suggestions works on (find.ts): the fit of the shape-label
// map as phase 4 makes it, its pieces in logo coordinates, and the words the
// suggestions are put in.
import type { AcceptedSuggestion, Constraint, EdgesLayer, LabelLayer, LogoDocument, Matrix, PieceRef, Point } from '../model/types.ts';
import type { Circle } from '../fit/curves.ts';
import { fitBoundaries } from '../fit/fit.ts';
import { originalEdges, type OriginalEdges } from '../fit/original.ts';
import { LETTERING_FLAG } from '../fit/lettering.ts';
import { LabelContractError, frameFromLabels } from '../measure/frame.ts';
import type { BoundaryGraph } from '../fit/graph.ts';
import type { SmoothEnds } from '../fit/knots.ts';
import { pieceRef, pieceSamples } from '../fit/solve.ts';
import { drawsNothing, type ChainWork, type Feature, type Piece } from '../fit/work.ts';
import { SEPARATION_LAYERS } from '../separate/separate.ts';
import { tracedLabels } from '../trace/trace.ts';

/** What a suggestion does, as the Suggestions panel groups them. */
export type SuggestionKind = 'symmetry' | 'sizes' | 'lines' | 'round' | 'placement' | 'missing-gap' | 'paint';

/**
 * A suggestion: the constraints accepting it holds the outlines to, what it
 * asks (`description`, which says how far off the shapes are) and what
 * accepting it did (`label`, for the timeline), the shapes it changes, by
 * label, and the suggestions it can't be accepted with, by id.
 */
export interface Suggestion extends AcceptedSuggestion {
  kind: SuggestionKind;
  description: string;
  shapes: number[];
  /** How far off the shapes are, logo px: the most any point moves to hold it, roughly. */
  off: number;
  /**
   * Logo px: where it makes whole edges exact circles (an edge a little out
   * of round made one circle, a ring's two made circles of one centre), the
   * circle each edge lies nearest, outer first, which accepting it draws the
   * edge as (within 0.1 px where other shapes touch the edge). Absent from
   * every other suggestion.
   */
  circles?: Circle[];
  conflicts: string[];
}

export const FIND = {
  /** Share of a piece's samples on a fade above which it is left out: a fade has no exact line. */
  FADE_SHARE: 0.5,
  /** Logo px: a relationship that holds within this already isn't suggested. */
  HOLDS: 0.001,
  /** Logo px: lines shorter than this aren't suggested. */
  MIN_LINE: 40,
  /** Degrees: a line this close to horizontal, vertical or 45° is suggested at it. */
  DIRECTION: 2,
  /** Degrees and logo px: lines this close in direction, each end this close to the other's line, are suggested as one. */
  ONE_LINE_ANGLE: 1,
  ONE_LINE_NEAR: 1.5,
  /** Logo px: a shape drawn wholly as circles this close to one centre is round (the eye's iris): symmetric about any line through it. */
  ROUND: 3,
};

/** The fit suggestions are found on, in logo coordinates. */
export interface FitView {
  g: BoundaryGraph;
  work: ChainWork[];
  features: Feature[];
  /** Where outlines pass smoothly through junctions (knots.ts), as solving reads them. */
  smooth: SmoothEnds;
  m: Matrix;
  /** The label map the fit is of (specks removed), and its size. */
  data: Uint16Array;
  w: number;
  h: number;
  /** Lettering labels. */
  lettering: ReadonlySet<number>;
  /** Each shape's place in the painting order, by label: higher is painted over lower. */
  order: ReadonlyMap<number, number>;
  /** Logo px per label px. */
  scale: number;
  /** Measuring-frame px per logo px (measure/frame.ts), which #1's tolerances are given on; null for a map coarser than the label contract, which has no frame. */
  frame: number | null;
  /** Pieces suggestions may name: not on lettering, not mostly fading. */
  pieces: FoundPiece[];
  /** Each chain's samples' piece among `pieces`, by index; −1 for a piece left out. */
  owner: Int32Array[];
}

/** A piece of the fit a suggestion may name. */
export interface FoundPiece {
  c: number;
  i: number;
  piece: Piece;
  /** The regions either side, the lower first; 0 the background. */
  labels: [number, number];
  /** Its samples in logo coordinates, in chain order. */
  pts: Point[];
  /** Its length, logo px. */
  length: number;
  ref: PieceRef;
}

export const toLogo = (m: Matrix, p: Point): Point => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

/** The fit of a document's shape-label map, as solving starts from it, with the pieces suggestions may name. */
export function fitView(doc: LogoDocument): FitView | null {
  const layer = tracedLabels(doc);
  if (!layer || !doc.shapes.some((s) => s.labelId !== undefined)) return null;
  const edges = doc.layers.find((l): l is EdgesLayer => l.kind === 'edges' && l.id === SEPARATION_LAYERS.edges);
  const order = new Map(doc.shapes.filter((s) => s.labelId !== undefined).map((s) => [s.labelId!, s.order]));
  return viewOf(layer, edges, new Set(doc.regions.filter((r) => r.flags.includes(LETTERING_FLAG)).flatMap((r) => r.labelIds)), order, originalEdges(doc));
}

function viewOf(layer: LabelLayer, edges: EdgesLayer | undefined, lettering: ReadonlySet<number>, order: ReadonlyMap<number, number>, original?: OriginalEdges): FitView {
  const { g, work, features, m, data, smooth } = fitBoundaries(layer, edges, undefined, original);
  const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  const frame = frameScale(layer);
  const pieces: FoundPiece[] = [];
  const owner = work.map((cw) => new Int32Array(cw.samples.length).fill(-1));
  g.chains.forEach((ch, c) => {
    if (lettering.has(ch.left) || lettering.has(ch.right)) return;
    const cw = work[c]!;
    cw.pieces.forEach((piece, i) => {
      const idx = pieceSamples(cw, i);
      if (!idx.length || drawsNothing(cw, i)) return;
      const fade = idx.reduce((n, k) => n + cw.fade[k]!, 0) / idx.length;
      if (fade > FIND.FADE_SHARE) return;
      for (const k of idx) owner[c]![k] = pieces.length;
      pieces.push({ c, i, piece, labels: [Math.min(ch.left, ch.right), Math.max(ch.left, ch.right)], pts: idx.map((k) => toLogo(m, cw.samples[k]!)), length: idx.length * scale, ref: pieceRef(g, work, m, c, i) });
    });
  });
  return { g, work, features, smooth: smooth!, m, data, w: layer.width, h: layer.height, lettering, order, scale, frame, pieces, owner };
}

/** Measuring-frame px per logo px for a label map; null for one coarser than the label contract. */
function frameScale(layer: LabelLayer): number | null {
  try {
    return frameFromLabels(layer).scale;
  } catch (e) {
    if (e instanceof LabelContractError) return null;
    throw e;
  }
}

/** The shapes a piece lies on (not the background). */
export const shapesOf = (p: FoundPiece): number[] => p.labels.filter((l) => l !== 0);

/** A list of labels in order, each once. */
export const uniq = (ls: Iterable<number>): number[] => [...new Set(ls)].sort((a, b) => a - b);

/** "shape 4", "shapes 4 and 5", "shapes 1, 2 and 3". */
export function shapeWords(ls: readonly number[]): string {
  if (ls.length === 1) return `shape ${ls[0]}`;
  return `shapes ${ls.slice(0, -1).join(', ')} and ${ls[ls.length - 1]}`;
}

/** A number of logo px as the descriptions give it: whole px from 10, else one place. */
export function px(d: number): string {
  if (d >= 9.95) return `${Math.round(d)} px`;
  if (d >= 0.095) return `${d.toFixed(1)} px`;
  return 'less than 0.1 px';
}

/** "1 line", "2 lines". */
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A place in a found suggestion's id: x and y rounded, joined with "_", since an id can't hold a comma (ID_PATTERN). */
export const placeKey = (at: Point) => `${Math.round(at.x)}_${Math.round(at.y)}`;

/** A candidate suggestion before ids and conflicts are given. */
export type Found = Omit<Suggestion, 'id' | 'conflicts'> & { key: string };

export const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** Shapes drawn wholly as circles of nearly one centre (FIND.ROUND), such as the eye's iris: that centre, and the piece of the largest circle. */
export function roundShapes(view: FitView): Map<number, { c: Point; piece: FoundPiece }> {
  const out = new Map<number, { c: Point; piece: FoundPiece }>();
  const centres = new Map<number, Point[]>();
  const bad = new Set<number>();
  view.g.chains.forEach((ch, c) => {
    // A piece that draws nothing (drawsNothing) draws no part of either shape.
    for (const p of view.work[c]!.pieces.filter((_, i) => !drawsNothing(view.work[c]!, i))) {
      for (const l of [ch.left, ch.right]) {
        if (!l) continue;
        if (!p.circle || p.line || (p.kind !== 'arc' && p.kind !== 'feature')) bad.add(l);
        else (centres.get(l) ?? centres.set(l, []).get(l)!).push(toLogo(view.m, { x: p.circle.cx, y: p.circle.cy }));
      }
    }
  });
  for (const [l, cs] of centres) {
    if (bad.has(l)) continue;
    const c = { x: cs.reduce((s, p) => s + p.x, 0) / cs.length, y: cs.reduce((s, p) => s + p.y, 0) / cs.length };
    const pieces = view.pieces.filter((p) => p.labels.includes(l) && p.piece.circle);
    if (!pieces.length || !cs.every((p) => Math.hypot(p.x - c.x, p.y - c.y) <= FIND.ROUND)) continue;
    out.set(l, { c, piece: pieces.reduce((a, b) => (b.piece.circle!.r > a.piece.circle!.r ? b : a)) });
  }
  return out;
}
