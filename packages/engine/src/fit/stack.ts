// Stacking (upliftsecurity/logo-rewind#6): where two shapes share a
// boundary, the upper one's outline draws it and the lower one carries on
// underneath, as a designer draws it, so no line of background shows
// between them. Along a straight run the lower shape keeps its fitted
// outline, the run still one line, and gains a closed outline of its own for
// each continuation, in the same path: from inside the shape, across the
// shared boundary, along a curve inside the shapes above at a depth, and
// back. Elsewhere its outline leaves the shared boundary and runs under the
// shapes above at the depth, back to the boundary where it ends. The depth is a share of the way across the shapes above toward their
// edges with anything it may not go under (the background, shapes below it,
// shapes whose paint doesn't hide it), chosen boundary by boundary
// (balance.ts); no further than a pixel of a 16 px icon; and clear of those
// edges by a margin that keeps it hidden at the sizes the measuring tools
// draw. Where there is no room, as where a shape above narrows to a point,
// there is none.
import { arcToCenter, pointOnCenterArc } from '../model/geometry.ts';
import type { Contour, Point, Segment } from '../model/types.ts';
import { squaredDistance } from '../small/distance.ts';
import { cubicAt, dist, toSegment, unit } from './curves.ts';
import { assemble, assembleDrawn, fitGap, orient, type ChainDrawing } from './draw.ts';
import type { BoundaryGraph, ChainUse } from './graph.ts';

export const STACK = {
  /** Share of the logo's longer side a continuation reaches at most: a pixel of a 16 px icon. */
  REACH: 1 / 16,
  /** Label px: a continuation keeps at least this far (pixel centre to centre) from where the shapes above meet anything it may not go under. */
  MARGIN: 1.5,
  /**
   * The sizes, px across the logo's longer side, at which a continuation
   * stays hidden: drawn at each, it is never in a pixel with an edge of the
   * shapes above unless that pixel lies within one pixel of the shared
   * boundary. So wherever it lies more than a pixel at one of these sizes from
   * the shape it carries on from, it keeps a pixel's diagonal (and SLACK) from
   * those edges. The measuring tools check stacking at the same sizes.
   */
  HIDDEN_AT: [16, 32, 512, 2048],
  /** Label px added to that diagonal: how far the fit may draw an edge from the map's pixels, and half a pixel from a centre to its edge. */
  SLACK: 0.5,
  /** Label px: a continuation's outline is drawn within this of its depth, or half the depth where that is less. */
  TOLERANCE: 0.5,
  /**
   * Label px: along a straight run (#1's, a line of the fit), a continuation's
   * own outline keeps this far either side of the shared boundary, beyond
   * the 2 px band in which the measuring tools read the run, so it puts no
   * anchor point or curve on it: it starts this far inside the shape, and is
   * drawn only where it reaches this far into the shapes above.
   */
  INSET: 3,
  /** Label px: elsewhere, a depth below this is none, and the outline keeps to the shared boundary. */
  MIN_DEPTH: 0.25,
  /** Label px at a straight run's ends in which the measuring tools read no anchor point. */
  RUN_END: 6,
  /** Label px: the band round a straight run's line, a little wider than the measuring tools' 2 px. */
  LINE_BAND: 2.2,
  /** Label px between the points a shared run is followed by. */
  STEP: 0.5,
  /** Depth when nothing else is chosen: halfway across the shapes above. */
  DEPTH: 0.5,
};

/** What stacking needs to know about the shapes: their painting order and whether their paint hides what lies under it. */
export interface StackOrder {
  /** Whether shape `upper` is painted above shape `lower` (labels). */
  above(upper: number, lower: number): boolean;
  /** A label's place in the painting order: higher is painted later. */
  rank(label: number): number;
  /** Whether shape `label`'s paint hides what lies under it, wherever it draws. */
  opaque(label: number): boolean;
}

/** Where one shape may carry on under the shapes above it, on a window of the map. */
export interface Reach {
  label: number;
  /** The window, in map pixels. */
  x0: number;
  y0: number;
  w: number;
  h: number;
  /** 1 on the shape's own pixels, 2 on pixels of shapes above that hide it there, 0 elsewhere. */
  kind: Uint8Array;
  /** Distance from each pixel to the shape (a) and to the nearest pixel it may not go under (b), pixel centre to centre. */
  a: Float64Array;
  b: Float64Array;
  /** On pixels of shapes above: the share of the way across them the shape may reach there. */
  share: Float32Array;
  /** On the shape's own pixels: the distance to the nearest pixel not its own, centre to centre. */
  ins: Float64Array;
  /** Label px: how far it may reach at most. */
  cap: number;
  /** Label px: the logo's longer side. */
  longer: number;
  /** The fit's lines that draw straight runs (`id`, the run), near the shape: a continuation's curves keep off them. */
  lines: { a: Point; b: Point; id: number }[];
  /** The straight runs the measuring tools read, near the shape: a continuation's anchor points keep off them, but for their ends. */
  runs: MeasuredRuns;
  /** Points along the fitted boundaries near the shape: those two shapes share, and the shapes above's edges with what it may not go under. */
  edges?: { shared: PointGrid; far: PointGrid };
}

/** Points in square cells, to find those near a point. */
interface PointGrid {
  cell: number;
  cells: Map<number, Point[]>;
}

function pointGrid(pts: Point[], cell: number): PointGrid {
  const cells = new Map<number, Point[]>();
  for (const p of pts) {
    const key = Math.floor(p.x / cell) * 65536 + Math.floor(p.y / cell);
    const c = cells.get(key);
    if (c) c.push(p);
    else cells.set(key, [p]);
  }
  return { cell, cells };
}

/** The distance from q to the nearest point of the grid, if less than `within`; else `within`. */
function nearestIn(grid: PointGrid, q: Point, within: number): number {
  let best = within;
  const r = Math.ceil(within / grid.cell);
  const cx = Math.floor(q.x / grid.cell);
  const cy = Math.floor(q.y / grid.cell);
  for (let x = cx - r; x <= cx + r; x++) {
    for (let y = cy - r; y <= cy + r; y++) {
      for (const p of grid.cells.get(x * 65536 + y) ?? []) {
        const d = Math.hypot(p.x - q.x, p.y - q.y);
        if (d < best) best = d;
      }
    }
  }
  return best;
}

/** The straight runs the measuring tools read on the map (#1's), from end to end, with the band and end margin they read them in; map pixels. */
export interface MeasuredRuns {
  runs: { a: Point; b: Point }[];
  band: number;
  endMargin: number;
}

type Box = { x0: number; y0: number; x1: number; y1: number };

/** Each label's bounding box in the map. */
export function labelBoxes(data: ArrayLike<number>, w: number, h: number): Map<number, Box> {
  const boxes = new Map<number, Box>();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = data[y * w + x]!;
      if (!l) continue;
      const b = boxes.get(l);
      if (!b) boxes.set(l, { x0: x, y0: y, x1: x + 1, y1: y + 1 });
      else {
        if (x < b.x0) b.x0 = x;
        if (x + 1 > b.x1) b.x1 = x + 1;
        if (y < b.y0) b.y0 = y;
        if (y + 1 > b.y1) b.y1 = y + 1;
      }
    }
  }
  return boxes;
}

/**
 * Where shape `label` may carry on: the shapes above it that hide it, the
 * distances the depth rule reads, and the share of the way across each shape
 * above it reaches (`depth`), on a window round the shape wide enough that
 * nothing beyond it changes them. Null when no shape above it that hides it
 * touches it.
 */
export function reachOf(label: number, data: Uint16Array, w: number, h: number, box: Box, longer: number, order: StackOrder, depth: (upper: number) => number): Reach | null {
  const cap = STACK.REACH * longer;
  const pad = Math.ceil(3 * cap) + 2;
  const x0 = Math.max(0, box.x0 - pad);
  const y0 = Math.max(0, box.y0 - pad);
  const x1 = Math.min(w, box.x1 + pad);
  const y1 = Math.min(h, box.y1 + pad);
  const ww = x1 - x0;
  const wh = y1 - y0;
  const kind = new Uint8Array(ww * wh);
  const own = new Uint8Array(ww * wh);
  const blocked = new Uint8Array(ww * wh);
  const share = new Float32Array(ww * wh);
  const upperShare = new Map<number, number>();
  for (let y = 0; y < wh; y++) {
    for (let x = 0; x < ww; x++) {
      const l = data[(y0 + y) * w + x0 + x]!;
      const k = y * ww + x;
      if (l === label) {
        kind[k] = 1;
        own[k] = 1;
        continue;
      }
      let s = upperShare.get(l);
      if (s === undefined) {
        s = l !== 0 && order.above(l, label) && order.opaque(l) ? depth(l) : -1;
        upperShare.set(l, s);
      }
      if (s >= 0) {
        kind[k] = 2;
        share[k] = s;
      } else blocked[k] = 1;
    }
  }
  let touches = false;
  for (let y = 0; y < wh && !touches; y++) {
    for (let x = 0; x < ww; x++) {
      const k = y * ww + x;
      if (kind[k] !== 1) continue;
      if ((x > 0 && kind[k - 1] === 2) || (x < ww - 1 && kind[k + 1] === 2) || (y > 0 && kind[k - ww] === 2) || (y < wh - 1 && kind[k + ww] === 2)) {
        touches = true;
        break;
      }
    }
  }
  if (!touches) return null;
  const a = squaredDistance(own, ww, wh);
  const b = squaredDistance(blocked, ww, wh);
  const notOwn = new Uint8Array(ww * wh);
  for (let k = 0; k < notOwn.length; k++) notOwn[k] = own[k] ? 0 : 1;
  const ins = squaredDistance(notOwn, ww, wh);
  for (let k = 0; k < a.length; k++) {
    a[k] = Math.sqrt(a[k]!);
    b[k] = Math.sqrt(b[k]!);
    ins[k] = Math.sqrt(ins[k]!);
  }
  return { label, x0, y0, w: ww, h: wh, kind, a, b, share, ins, cap, longer, lines: [], runs: { runs: [], band: 0, endMargin: 0 } };
}

/** How far a pixel of the window lies inside where the shape may carry on (negative outside): positive on its own pixels. */
function room(r: Reach, k: number): number {
  const kind = r.kind[k]!;
  if (kind === 1) return 1;
  if (kind === 0) return -1;
  const a = r.a[k]!;
  const b = r.b[k]!;
  return Math.min(r.share[k]! * (a + b) - a, r.cap - a, b - marginAt(r, a));
}

/** Label px between the points fittedEdges takes along each boundary. */
const EDGE_STEP = 0.25;

/**
 * Points along the fitted boundaries in the reach's window, every
 * EDGE_STEP: those two shapes share, and those between a shape above that
 * hides the shape and anything it may not go under (the shapes above's far
 * edges).
 */
function fittedEdges(r: Reach, g: BoundaryGraph, drawn: ChainDrawing[], covered: (other: number) => boolean): { shared: PointGrid; far: PointGrid } {
  const shared: Point[] = [];
  const far: Point[] = [];
  const x1 = r.x0 + r.w;
  const y1 = r.y0 + r.h;
  const blocked = (l: number) => l !== r.label && !covered(l);
  g.chains.forEach((c, i) => {
    const isShared = c.left !== 0 && c.right !== 0;
    const isFar = (covered(c.left) && blocked(c.right)) || (covered(c.right) && blocked(c.left));
    if (!isShared && !isFar) return;
    if (!c.corners.some((p) => p.x >= r.x0 && p.x <= x1 && p.y >= r.y0 && p.y <= y1)) return;
    const d = drawn[i]!;
    const out = isShared ? shared : far;
    let at = d.start;
    out.push(at);
    for (const { seg } of d.segs) {
      const n = Math.max(1, Math.ceil(approxLength(at, seg) / EDGE_STEP));
      for (let k = 1; k <= n; k++) out.push(pointOn(at, seg, k / n));
      at = seg.to;
    }
  });
  return { shared: pointGrid(shared, 4), far: pointGrid(far, 4) };
}

/** Label px: the sizes in STACK.HIDDEN_AT whose pixel is less than this are clearOfEdges'; the fit draws within a pixel of the map, so larger pixels' are marginAt's. */
const FINE_PIXEL = 1;

/** Label px added to a pixel's diagonal in clearOfEdges: how far the renderer's coverage may reach past an edge. */
const EDGE_SLACK = 0.1;

/**
 * Whether point q, on a continuation's outline under the shapes above,
 * shares no pixel with their far edges at the fine sizes in STACK.HIDDEN_AT
 * unless that pixel lies within one pixel of a shared boundary, where the
 * measuring tools don't judge it: measured on the fitted boundaries
 * themselves, which near where boundaries meet can lie a pixel off the map's.
 * The coarse sizes, whose pixels are many times the fit's tolerance, are
 * marginAt's.
 */
function clearOfEdges(r: Reach, q: Point): boolean {
  if (!r.edges) return true;
  const fine = STACK.HIDDEN_AT.map((size) => r.longer / size).filter((pixel) => pixel < FINE_PIXEL);
  if (!fine.length) return true;
  const reach = Math.max(...fine.map((pixel) => Math.SQRT2 * pixel + EDGE_SLACK));
  const f = nearestIn(r.edges.far, q, reach);
  if (f >= reach) return true;
  const s = nearestIn(r.edges.shared, q, Math.max(...fine) + EDGE_SLACK);
  return fine.every((pixel) => s <= pixel || f >= Math.SQRT2 * pixel + EDGE_SLACK);
}

/** Whether a straight line from a to b, where it lies on the shapes above, is clear of their far edges (clearOfEdges). */
function lineClear(r: Reach, a: Point, b: Point): boolean {
  const n = Math.max(1, Math.ceil(dist(a, b) / EDGE_STEP));
  for (let k = 0; k <= n; k++) {
    const q = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
    if (kindAt(r, q) === 2 && !clearOfEdges(r, q)) return false;
  }
  return true;
}

/**
 * How far a continuation keeps from the edges of the shapes above it may not
 * go under, where it lies `a` from the shape (label px, pixel centre to
 * centre): STACK.MARGIN, or for the largest size in STACK.HIDDEN_AT whose
 * pixel is less than `a`, that pixel's diagonal and STACK.SLACK.
 */
function marginAt(r: Reach, a: number): number {
  let m = STACK.MARGIN;
  for (const size of STACK.HIDDEN_AT) {
    const pixel = r.longer / size;
    if (a > pixel) m = Math.max(m, Math.SQRT2 * pixel + STACK.SLACK);
  }
  return m;
}

/** Whether point p lies on a pixel of a shape above that hides the shape, within its curve's tolerance of the margin it keeps there. */
function onHiding(r: Reach, p: Point): boolean {
  const x = Math.floor(p.x) - r.x0;
  const y = Math.floor(p.y) - r.y0;
  if (x < 0 || y < 0 || x >= r.w || y >= r.h) return false;
  const k = y * r.w + x;
  return r.kind[k] === 2 && r.b[k]! >= Math.max(1, marginAt(r, r.a[k]! - 1) - 1);
}

function kindAt(r: Reach, p: Point): number {
  const x = Math.floor(p.x) - r.x0;
  const y = Math.floor(p.y) - r.y0;
  return x < 0 || y < 0 || x >= r.w || y >= r.h ? 0 : r.kind[y * r.w + x]!;
}

/** Why a shape keeps part of its cut outline where it could carry on: for tests and debugging. */
export interface StackNote {
  label: number;
  reason: string;
}

/** A stretch of a run of boundaries a shape shares with shapes above it: along a straight run of #1's (lines of the fit that draw one) or not. */
export interface SharedPart {
  drawing: ChainDrawing;
  straight: boolean;
}

/**
 * The runs of boundaries shape `r.label` shares with shapes above it, as
 * the shape's outlines run them, each split into stretches along straight
 * runs and between them; with, for each run, where its outline goes before
 * and after it (which loop, and the uses either side).
 */
function sharedParts(r: Reach, g: BoundaryGraph, drawn: ChainDrawing[], covered: (other: number) => boolean): SharedPart[][] {
  const otherOf = (u: ChainUse) => (u.reversed ? g.chains[u.chain]!.right : g.chains[u.chain]!.left);
  const runs: SharedPart[][] = [];
  for (const loop of g.outlines.get(r.label) ?? []) {
    const shared = loop.map((u) => covered(otherOf(u)));
    if (!shared.some(Boolean) || shared.every(Boolean)) continue;
    const start = shared.findIndex((x) => !x);
    for (let i = 0; i < loop.length; ) {
      if (!shared[(start + i) % loop.length]) {
        i++;
        continue;
      }
      const run: ChainDrawing[] = [];
      while (i < loop.length && shared[(start + i) % loop.length]) {
        const v = loop[(start + i) % loop.length]!;
        run.push(orient(drawn[v.chain]!, v.reversed));
        i++;
      }
      runs.push(splitStraight({ start: run[0]!.start, segs: run.flatMap((d) => d.segs) }, r));
    }
  }
  return runs;
}

/** A drawing split where it goes from lines of straight runs to other segments and back. */
function splitStraight(d: ChainDrawing, r: Reach): SharedPart[] {
  const parts: SharedPart[] = [];
  let at = d.start;
  for (const x of d.segs) {
    // A line of a straight run, unless it is its last STACK.RUN_END px: the measuring tools read no anchor there, so the outline may leave it.
    const straight = x.seg.kind === 'line' && x.line >= 0 && !atRunEnd(at, x.seg.to, x.line, r);
    const last = parts[parts.length - 1];
    if (last && last.straight === straight) last.drawing.segs.push(x);
    else parts.push({ drawing: { start: at, segs: [x] }, straight });
    at = x.seg.to;
  }
  return parts;
}

/** Map px kept clear of where the measuring tools would read an anchor point on a straight run. */
const RUN_SLACK = 0.5;

/**
 * Whether an anchor point at p would be read on none of the straight runs
 * the measuring tools read: off each run's band, or within its end margin,
 * where an anchor belongs to the run's corner.
 */
function offRuns(r: Reach, p: Point): boolean {
  const { band, endMargin } = r.runs;
  for (const { a, b } of r.runs.runs) {
    const len = dist(a, b);
    if (!len) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const t = (p.x - a.x) * ux + (p.y - a.y) * uy;
    const across = (p.x - a.x) * uy - (p.y - a.y) * ux;
    if (Math.abs(across) <= band + RUN_SLACK && t > endMargin - RUN_SLACK && t < len - endMargin + RUN_SLACK) return false;
  }
  return true;
}

/** Whether the line from a to b, of straight run `id`, is no longer than STACK.RUN_END and ends where the run's lines end. */
function atRunEnd(a: Point, b: Point, id: number, r: Reach): boolean {
  if (dist(a, b) > STACK.RUN_END) return false;
  const lines = r.lines.filter((l) => l.id === id);
  if (!lines.length) return false;
  // The run's extent along its own direction.
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const len = Math.hypot(ux, uy) || 1;
  const t = (p: Point) => ((p.x - a.x) * ux + (p.y - a.y) * uy) / len;
  const ts = lines.flatMap((l) => [t(l.a), t(l.b)]);
  const lo = Math.min(...ts);
  const hi = Math.max(...ts);
  return Math.min(t(a), t(b)) - lo < 0.5 || hi - Math.max(t(a), t(b)) < 0.5;
}

/**
 * Shape `r.label`'s outlines stacked (stack.ts' opening), in map pixels: its
 * fitted outline, where it shares boundaries with shapes above it carried on
 * under them. Along a straight run the outline keeps its line, and the
 * continuation is an outline of its own in the same path (runPieces); between
 * straight runs the outline leaves the shared boundary itself (offsetRun).
 * `pieces` holds each continuation on its own. A loop the shape shares with
 * shapes above all the way round keeps its cut outline, with a note.
 */
export function stackShape(r: Reach, g: BoundaryGraph, drawn: ChainDrawing[], covered: (other: number) => boolean, notes: StackNote[]): { contours: Contour[]; pieces: Contour[] } {
  const otherOf = (u: ChainUse) => (u.reversed ? g.chains[u.chain]!.right : g.chains[u.chain]!.left);
  const contours: Contour[] = [];
  const pieces: Contour[] = [];
  const own: Contour[] = [];
  r.edges = fittedEdges(r, g, drawn, covered);
  const runs = sharedParts(r, g, drawn, covered);
  let next = 0;
  for (const loop of g.outlines.get(r.label) ?? []) {
    const shared = loop.map((u) => covered(otherOf(u)));
    if (!shared.some(Boolean) || shared.every(Boolean)) {
      if (shared.every(Boolean)) notes.push({ label: r.label, reason: 'a loop it shares with shapes above all the way round keeps its cut outline' });
      contours.push(assemble(loop, drawn));
      continue;
    }
    // From a kept boundary, each kept one as fitted and each run of shared ones carried on, in the order sharedParts found them.
    const start = shared.findIndex((x) => !x);
    const drawings: ChainDrawing[] = [];
    for (let i = 0; i < loop.length; ) {
      if (!shared[(start + i) % loop.length]) {
        const u = loop[(start + i) % loop.length]!;
        drawings.push(orient(drawn[u.chain]!, u.reversed));
        i++;
        continue;
      }
      while (i < loop.length && shared[(start + i) % loop.length]) i++;
      const parts = runs[next++]!;
      const after = orient(drawn[loop[(start + i) % loop.length]!.chain]!, loop[(start + i) % loop.length]!.reversed);
      const before = drawings[drawings.length - 1]!;
      parts.forEach((part, k) => {
        if (!part.straight) {
          drawings.push(offsetRun(part.drawing, r, pieces));
          return;
        }
        drawings.push(part.drawing);
        // Its way in and out may start on the stretches either side, so it covers where they meet.
        const prev = alongDrawing(parts[k - 1]?.drawing ?? before, STACK.STEP);
        const next = alongDrawing(parts[k + 1]?.drawing ?? after, STACK.STEP);
        const core = alongDrawing(part.drawing, STACK.STEP);
        const lead = prev.slice(Math.max(0, prev.length - 1 - LEAD), -1);
        own.push(...runPieces([...lead, ...core, ...next.slice(1, 1 + LEAD)], lead.length, lead.length + core.length - 1, r));
      });
    }
    contours.push(assembleDrawn(drawings));
  }
  // The continuations along straight runs are outlines of their own, in the same path.
  pieces.push(...own);
  return { contours: [...contours, ...own], pieces };
}

/** A place along a drawing: segment index and how far along it (0 to 1). */
interface Place {
  seg: number;
  t: number;
}

/** A point along a run of shared boundaries. */
export interface RunPoint {
  p: Point;
  place: Place;
  /** Unit normal to the left of the run's direction (y down): toward the shapes above. */
  n: Point;
  /** Unit tangent. */
  t: Point;
}

/**
 * The continuations along a straight run the shape shares with shapes above
 * it (its points `first` to `last`, the shape on their right; points either
 * side are where the stretches beside it run, for the way in and out):
 * followed every STACK.STEP px, at each point as deep along its normal as
 * the shape may reach, smoothed; wherever that is at least STACK.INSET (or,
 * where the measuring tools read no anchor point on a straight run, as near
 * its ends, STACK.MIN_DEPTH), a closed outline (drawPiece). Where one would
 * cross the run or itself, leave the shapes above (keeping the margin it
 * keeps), or leave the shape on its way in, the depth there halves until it
 * doesn't, or is too little to draw.
 */
function runPieces(pts: RunPoint[], first: number, last: number, r: Reach): Contour[] {
  const n = pts.length;
  if (last - first < 2) return [];
  // Depths along the run and the stretches beside it, so they fall to none only where the shared boundary ends; drawn along the run itself, points first to last.
  const all = runDepths(pts, r).depth;
  const depth = pts.map((_, k) => (k >= first && k <= last ? all[k]! : 0));
  // Where the measuring tools read no anchor point on a straight run, as near its ends, a continuation may be shallower than STACK.INSET.
  const least = (k: number) => (k >= first && k <= last && offRuns(r, pts[k]!.p) ? STACK.MIN_DEPTH : STACK.INSET);
  const out: Contour[] = [];
  for (let i = Math.max(1, first); i < Math.min(n - 1, last + 1); i++) {
    if (depth[i]! < least(i)) continue;
    let j = i;
    while (j + 1 < n - 1 && depth[j + 1]! >= least(j + 1)) j++;
    const piece = drawPiece(pts, depth, i, j, r, first, last);
    if (typeof piece === 'number') {
      shallower(depth, piece, i, j, least);
      i -= 1;
      continue;
    }
    if (piece && 'hard' in piece) {
      // No room inside there however shallow: none for a pixel either way.
      for (let k = Math.max(i, piece.hard - 2); k <= Math.min(j, piece.hard + 2); k++) depth[k] = 0;
      i -= 1;
      continue;
    }
    if (piece) out.push(piece);
    i = j;
  }
  return out;
}

/**
 * A stretch of shared boundaries between straight runs (as fitted, the shape
 * on its right) redrawn to carry on under the shapes above: followed every
 * STACK.STEP px, at each point as deep along its normal as the shape may
 * reach, smoothed; where the depth is some, the fewest curves within
 * tolerance of those points, joined to the stretch where the depth falls to
 * none, as it does at its ends. Where those curves would cross the stretch
 * or leave the shapes above (keeping the margin they keep), the depth there
 * halves until they don't, or is none. Where a straight run's line (any
 * shape's) ends at one of its ends, an excursion leaves from that end
 * itself, or keeps enough of the stretch's own outline first that less than
 * LINE_SHARE of it lies along the line. Each continuation on its own (out
 * along its curves, back along the stretch) goes into `pieces`.
 */
function offsetRun(run: ChainDrawing, r: Reach, pieces: Contour[]): ChainDrawing {
  const pts = alongDrawing(run, STACK.STEP);
  const n = pts.length;
  if (n < 3) return run;
  const { depth } = runDepths(pts, r);
  // Straight runs' lines (any shape's) through the stretch's ends.
  const through = (p: Point) => r.lines.filter((l) => nearLine(p, l) && Math.min(dist(p, l.a), dist(p, l.b)) < 0.5 + STACK.LINE_BAND);
  // Next to a straight run's line, the stretch keeps its own outline until less than LINE_SHARE of what it keeps lies along the line, so nothing it keeps reads as drawing the run.
  // The fewest points of its own outline it keeps from an end before a continuation leaves it, short of none.
  const keepFrom = (line: { a: Point; b: Point }, order: number[]): number => {
    let on = 0;
    let m = 0;
    for (; m < order.length; m++) {
      if (nearLine(pts[order[m]!]!.p, line)) on++;
      if (on <= LINE_SHARE * (m + 1)) break;
    }
    return m;
  };
  const idx = [...Array(n).keys()];
  const atStart = through(pts[0]!.p);
  const atEnd = through(pts[n - 1]!.p);
  const head = Math.max(0, ...atStart.map((l) => keepFrom(l, idx)));
  const tail = Math.max(0, ...atEnd.map((l) => keepFrom(l, idx.slice().reverse())));
  const segs: Segment[] = [];
  let cur = 0;
  for (let i = 1; i < n - 1; i++) {
    if (depth[i]! < STACK.MIN_DEPTH) continue;
    let j = i;
    while (j + 1 < n - 1 && depth[j + 1]! >= STACK.MIN_DEPTH) j++;
    // No sliver of the stretch's own outline is left before or after an excursion that starts or ends near its ends: within a pixel, or, next to a straight run's line, short enough to lie along it.
    const from = i - 1 <= Math.max(2, head) ? 0 : i - 1;
    const to = j + 1 >= n - 1 - Math.max(2, tail) ? n - 1 : j + 1;
    const drawnHere = excursion(pts, depth, from, to, r, from === 0 ? atStart : [], to === n - 1 ? atEnd : []);
    if (typeof drawnHere === 'number') {
      shallower(depth, drawnHere, i, j, () => STACK.MIN_DEPTH);
      i = from;
      continue;
    }
    i = j;
    segs.push(...between(run, pts[cur]!.place, pts[from]!.place), ...drawnHere);
    const back = orient({ start: pts[from]!.p, segs: between(run, pts[from]!.place, pts[to]!.place).map((seg) => ({ seg, line: -1 })) }, true);
    pieces.push({ start: pts[from]!.p, segments: [...drawnHere, ...back.segs.map((d) => d.seg)], closed: true });
    cur = to;
  }
  segs.push(...between(run, pts[cur]!.place, pts[n - 1]!.place));
  let at = run.start;
  const kept: Segment[] = [];
  for (const x of segs) {
    if (dist(x.to, at) > 1e-9) kept.push(x);
    at = x.to;
  }
  return { start: run.start, segs: kept.map((seg) => ({ seg, line: -1 })) };
}

/**
 * The curves of one excursion off a stretch, from its point `from` to its
 * point `to`, through the points between at their depth; where they would
 * cross the stretch or leave the shapes above, the stretch's point nearest
 * that.
 */
function excursion(pts: RunPoint[], depth: number[], from: number, to: number, r: Reach, linesAtStart: Line2[], linesAtEnd: Line2[]): Segment[] | number {
  const off: Point[] = [];
  const tol: number[] = [];
  let last = pts[from]!.p;
  for (let k = from + 1; k < to; k++) {
    const q = pts[k]!;
    const d = depth[k]!;
    const c = { x: q.p.x + q.n.x * d, y: q.p.y + q.n.y * d };
    // Where the stretch turns away from the shapes above, the offsets fold back: leave those out.
    if (off.length && (c.x - last.x) * q.t.x + (c.y - last.y) * q.t.y <= 0) continue;
    off.push(c);
    tol.push(Math.max(0.25, Math.min(STACK.TOLERANCE, d / 2)));
    last = c;
  }
  // From an end a straight run's line passes through, it crosses that line's band straight, so no curve lies along the run.
  const inBand = (p: Point, lines: Line2[]) => lines.some((l) => nearLine(p, l));
  let lo = 0;
  while (lo < off.length && inBand(off[lo]!, linesAtStart)) lo++;
  let hi = off.length - 1;
  while (hi >= lo && inBand(off[hi]!, linesAtEnd)) hi--;
  if (hi < lo) return (from + to) >> 1;
  const cutStart = lo > 0;
  const cutEnd = hi < off.length - 1;
  const p0 = cutStart ? off[lo]! : pts[from]!.p;
  const p1 = cutEnd ? off[hi]! : pts[to]!.p;
  const a = cutStart ? lo + 1 : 0;
  const b = cutEnd ? hi : off.length;
  const inner = off.slice(a, Math.max(a, b));
  const innerTol = tol.slice(a, Math.max(a, b));
  const start: Segment[] = cutStart ? [{ kind: 'line', to: p0 }] : [];
  const end: Segment[] = cutEnd ? [{ kind: 'line', to: pts[to]!.p }] : [];
  const curves = dist(p0, p1) > 1e-9 ? fitGap(inner, innerTol, p0, p1, null, null) : [];
  const segs = withoutTiny(pts[from]!.p, [...start, ...curves, ...end]);
  const fault = clearPiece(pts[from]!.p, segs, pts, from, to, r);
  return fault < 0 ? segs : fault;
}

/** A straight line between two points. */
type Line2 = { a: Point; b: Point };

/**
 * Halves the depths of points i to j within 4 px of point `at` (moved into
 * i to j), a depth below `least` there becoming none, then drawn again; so
 * each retry draws less, and a stretch that never draws clear ends with none.
 */
function shallower(depth: number[], at: number, i: number, j: number, least: (k: number) => number): void {
  const c = Math.min(Math.max(at, i), j);
  for (let k = Math.max(i, c - 8); k <= Math.min(j, c + 8); k++) depth[k] = depth[k]! / 2 < least(k) ? 0 : depth[k]! / 2;
}


/** Next to a straight run's line, at most this share of what a stretch keeps of its own outline lies along it: the measuring tools count a segment as drawing a run when half of it does. */
const LINE_SHARE = 0.45;

/** How many run points (STACK.STEP apart) a continuation's outline takes to cross the shared boundary at either end. */
const LEAD = 8;

/**
 * One continuation's closed outline along a straight run, for run points i
 * to j: from a point STACK.INSET inside the shape near i, straight across
 * the run to i's depth, the fewest curves within tolerance through the
 * depths to j's (straight lines where they come within STACK.INSET of the
 * run, as they may near its ends), straight back across to a point
 * STACK.INSET inside near j, and back along the run that far inside it. Its
 * points either side of the run lie more than the 2 px band from it, except
 * where the measuring tools read no anchor point there. Null when the shape
 * has no room inside; where it would cross the run or itself, leave the
 * shapes above or the shape, or pass a far edge of theirs too near
 * (lineClear), the run point nearest that.
 */
function drawPiece(
  pts: RunPoint[],
  depth: number[],
  i: number,
  j: number,
  r: Reach,
  coreFirst: number,
  coreLast: number,
): Contour | null | number | { hard: number } {
  const c = STACK.INSET;
  const at = (k: number, d: number): Point => ({ x: pts[k]!.p.x - pts[k]!.n.x * d, y: pts[k]!.p.y - pts[k]!.n.y * d });
  // Its way back runs inside the shape, STACK.INSET or at least just beyond the band, clear of the shape's edges with what it may not go under;
  // where the measuring tools read no anchor point on the run, as near its ends, it may run along the run itself.
  const nearEnd = (k: number) => k >= coreFirst && k <= coreLast && offRuns(r, pts[k]!.p);
  const room = (k: number): number | null => {
    // Deeper where the fitted line lies off the map's edge into the shape.
    for (const d of [c, STACK.LINE_BAND + 0.2, c + 1, c + 2, c + 3]) if (insideOwn(r, at(k, d), 1.5, d + 0.5)) return d;
    return nearEnd(k) ? 0 : null;
  };
  const inside = (k: number): Point => at(k, room(k) ?? c);
  const roomy = (k: number) => room(k) !== null;
  // Where the shape has no room inside along the run itself, the piece splits there.
  for (let k = i; k <= j; k++) if (!roomy(k)) return { hard: k };
  // The way in and out: as far out within LEAD of the ends as there is room inside all the way.
  let s = i;
  while (s > Math.max(0, i - LEAD) && roomy(s - 1)) s--;
  let e = j;
  while (e < Math.min(pts.length - 1, j + LEAD) && roomy(e + 1)) e++;
  const off: Point[] = [];
  const offK: number[] = [];
  let last: Point | null = null;
  for (let k = i; k <= j; k++) {
    const q = pts[k]!;
    const o = { x: q.p.x + q.n.x * depth[k]!, y: q.p.y + q.n.y * depth[k]! };
    // Where the run turns away from the shapes above, the offsets fold back: leave those out.
    if (last && (o.x - last.x) * q.t.x + (o.y - last.y) * q.t.y <= 0) continue;
    off.push(o);
    offK.push(k);
    last = o;
  }
  if (off.length < 2) return null;
  // Its outer edge: curves where it lies beyond the run's band, and straight lines where it comes nearer, as it may near the run's ends, so no curve lies along the run.
  let p0 = 0;
  while (p0 < off.length && depth[offK[p0]!]! < c) p0++;
  let p1 = off.length - 1;
  while (p1 >= p0 && depth[offK[p1]!]! < c) p1--;
  const lines = (from: number, to: number): Segment[] => simplify(off.slice(from, to + 1), STACK.TOLERANCE).slice(1).map((to) => ({ kind: 'line', to }));
  const outer: Segment[] =
    p0 > p1
      ? lines(0, off.length - 1)
      : [
          ...lines(0, p0),
          ...(p1 > p0 ? fitGap(off.slice(p0 + 1, p1), Array(Math.max(0, p1 - p0 - 1)).fill(STACK.TOLERANCE), off[p0]!, off[p1]!, null, null) : []),
          ...lines(p1, off.length - 1),
        ];
  // Where the way in or out leaves the shapes or the shape, a shorter one; elsewhere, the run point nearest where it leaves.
  for (;;) {
    // The way back in straight lines, so none of it reads as a curve along the run.
    const back: Point[] = [];
    for (let k = e; k >= s; k--) back.push(inside(k));
    const inner: Segment[] = simplify(back, STACK.TOLERANCE).slice(1).map((to) => ({ kind: 'line', to }));
    const segments = withoutTiny(inside(s), [{ kind: 'line', to: off[0]! }, ...outer, { kind: 'line', to: inside(e) }, ...inner]);
    let fault = clearPiece(inside(s), segments, pts, s, e, r, true);
    // The ways in and out, straight lines that may start on the stretches either side of the run and pass where its boundary ends, keep clear of the fitted edges there.
    if (fault < 0 && !lineClear(r, inside(s), off[0]!)) {
      if (s < i) {
        s++;
        continue;
      }
      fault = i;
    }
    if (fault < 0 && !lineClear(r, off[off.length - 1]!, inside(e))) {
      if (e > j) {
        e--;
        continue;
      }
      fault = j;
    }
    // An outline that crosses itself winds back on part of what it covers, and in the shape's path that part would cut a hole in the shape.
    const crossing = fault < 0 ? crossesItself(inside(s), segments) : null;
    if (crossing) fault = nearestRunPoint(pts, crossing, s, e);
    if (fault < 0) return { start: inside(s), segments, closed: true };
    if (fault < i && s < i) s++;
    else if (fault > j && e > j) e--;
    else return fault;
  }
}

/**
 * A closed outline's segments from `start` with each shorter than a pixel
 * folded into the one before it, which ends where it ended: a fit's last
 * split can leave one, and the measuring tools would read it as drawing
 * whatever edge it lies along.
 */
function withoutTiny(start: Point, segs: Segment[]): Segment[] {
  const out: Segment[] = [];
  let at = start;
  // A tiny first segment folds into the one after it, which starts where it started.
  let lead: Point | null = null;
  for (const s of segs) {
    const from = at;
    at = s.to;
    const tiny = dist(from, s.to) < 1 && approxLength(from, s) < 1.5;
    if (tiny && !out.length && segs.length > 1 && !lead) {
      lead = from;
      continue;
    }
    if (lead) {
      const dx = lead.x - from.x;
      const dy = lead.y - from.y;
      out.push(s.kind === 'cubic' ? { ...s, c1: { x: s.c1.x + dx, y: s.c1.y + dy } } : s);
      lead = null;
      continue;
    }
    if (out.length && tiny) {
      const prev = out[out.length - 1]!;
      out[out.length - 1] = prev.kind === 'cubic' ? { ...prev, c2: { x: prev.c2.x + s.to.x - from.x, y: prev.c2.y + s.to.y - from.y }, to: s.to } : { ...prev, to: s.to };
      continue;
    }
    out.push(s);
  }
  return out;
}

/** A polyline's points with those within `tol` of the line between their neighbours left out (Douglas–Peucker). */
function simplify(pts: Point[], tol: number): Point[] {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = -1;
    let farD = tol;
    for (let k = a + 1; k < b; k++) {
      const d = toSegment(pts[k]!, pts[a]!, pts[b]!);
      if (d > farD) {
        farD = d;
        far = k;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

/** Whether point p lies on the shape's own pixels at least `clear` (centre to centre) from any other, and `blocked` from any it may not go under. */
function insideOwn(r: Reach, p: Point, clear: number, blocked = clear): boolean {
  const x = Math.floor(p.x) - r.x0;
  const y = Math.floor(p.y) - r.y0;
  if (x < 0 || y < 0 || x >= r.w || y >= r.h) return false;
  const k = y * r.w + x;
  return r.kind[k] === 1 && r.ins[k]! >= clear && r.b[k]! >= blocked;
}

/**
 * Where a continuation's outline, from `start`, leaves the shapes above (on
 * the far side of the run, more than a pixel from it) or the shape (on its
 * side): the nearest run point, or −1 if nowhere. An outline of its `own`
 * may lie on either: what counts is the pixel under it.
 */
function clearPiece(start: Point, segs: Segment[], pts: RunPoint[], from: number, to: number, r: Reach, own = false): number {
  let at = start;
  const lo = Math.max(0, from - 20);
  const hi = Math.min(pts.length - 1, to + 20);
  const nearest = (q: Point) => {
    let best = lo;
    let bestD = Infinity;
    for (let k = lo; k <= hi; k++) {
      const e = dist(q, pts[k]!.p);
      if (e < bestD) {
        bestD = e;
        best = k;
      }
    }
    return best;
  };
  for (const s of segs) {
    const steps = Math.max(1, Math.ceil(approxLength(at, s) / 0.25));
    // A curve that lies along a straight run's line would read as drawing it.
    if (s.kind !== 'line') {
      let along = 0;
      for (let i = 0; i <= steps; i++) if (r.lines.some((l) => nearLine(pointOn(at, s, i / steps), l))) along++;
      if (along >= LINE_SHARE * (steps + 1)) {
        return nearest(pointOn(at, s, 0.5));
      }
    }
    for (let i = 0; i <= steps; i++) {
      const q = pointOn(at, s, i / steps);
      let best = lo;
      let bestD = Infinity;
      for (let k = lo; k <= hi; k++) {
        const e = dist(q, pts[k]!.p);
        if (e < bestD) {
          bestD = e;
          best = k;
        }
      }
      const p = pts[best]!;
      // An outline of its own may lie on the shape too; one the shape's outline runs along must stay on the run's far side.
      const across = own ? (kindAt(r, q) === 1 ? -1 : 1) : (q.x - p.p.x) * p.n.x + (q.y - p.p.y) * p.n.y;
      if (bestD > 1 && (across > 0 ? !onHiding(r, q) : !insideOwn(r, q, 1))) {
        return best;
      }
    }
    at = s.to;
  }
  return -1;
}

/** The run point (of points `from` to `to`) nearest q. */
function nearestRunPoint(pts: RunPoint[], q: Point, from: number, to: number): number {
  let best = from;
  let bestD = Infinity;
  for (let k = from; k <= to; k++) {
    const e = dist(q, pts[k]!.p);
    if (e < bestD) {
      bestD = e;
      best = k;
    }
  }
  return best;
}

/** A turn sharper than this, degrees, turns an outline straight back on itself. */
const FOLD = 170;

/** Where a closed outline from `start` crosses itself or turns straight back on itself (its segments as fine lines), or null. */
function crossesItself(start: Point, segs: Segment[]): Point | null {
  const poly: Point[] = [start];
  let at = start;
  for (const s of segs) {
    const n = s.kind === 'line' ? 1 : Math.max(2, Math.ceil(approxLength(at, s) / 0.5));
    for (let i = 1; i <= n; i++) poly.push(pointOn(at, s, i / n));
    at = s.to;
  }
  if (dist(poly[poly.length - 1]!, start) > 1e-9) poly.push(start);
  for (let i = poly.length - 1; i > 0; i--) if (dist(poly[i]!, poly[i - 1]!) < 1e-6) poly.splice(i, 1);
  const m = poly.length - 1;
  const cosFold = Math.cos((FOLD * Math.PI) / 180);
  for (let i = 0; i < m; i++) {
    const a = poly[(i + m - 1) % m]!;
    const b = poly[i]!;
    const c = poly[i + 1]!;
    const u = unit({ x: b.x - a.x, y: b.y - a.y });
    const v = unit({ x: c.x - b.x, y: c.y - b.y });
    if (u.x * v.x + u.y * v.y < cosFold) return b;
  }
  const side = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (let i = 0; i < m; i++) {
    const a = poly[i]!;
    const b = poly[i + 1]!;
    for (let j = i + 2; j < m; j++) {
      if (i === 0 && j === m - 1) continue;
      const c = poly[j]!;
      const d = poly[j + 1]!;
      if (Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x) || Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)) continue;
      const d1 = side(c, d, a);
      const d2 = side(c, d, b);
      const d3 = side(a, b, c);
      const d4 = side(a, b, d);
      if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
        const t = d1 / (d1 - d2);
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      }
    }
  }
  return null;
}

/** Whether p lies within STACK.LINE_BAND of a line, or of its ends' 2 px beyond. */
function nearLine(p: Point, l: { a: Point; b: Point }): boolean {
  const dx = l.b.x - l.a.x;
  const dy = l.b.y - l.a.y;
  const len = Math.hypot(dx, dy);
  if (!len) return false;
  const t = ((p.x - l.a.x) * dx + (p.y - l.a.y) * dy) / len;
  if (t < -2 || t > len + 2) return false;
  return Math.abs(((p.x - l.a.x) * dy - (p.y - l.a.y) * dx) / len) <= STACK.LINE_BAND;
}

/** How deep the shape may reach from each point of a run along its normal (raw), and that smoothed over 2 px either way, never deeper than it may reach there. */
function runDepths(pts: RunPoint[], r: Reach): { raw: number[]; depth: number[] } {
  const n = pts.length;
  const raw = pts.map((q, i) => (i === 0 || i === n - 1 ? 0 : depthAlong(q.p, q.n, r)));
  const avg = slide(raw, 4, (w) => w.reduce((s, v) => s + v, 0) / w.length);
  return { raw, depth: avg.map((v, i) => (i === 0 || i === n - 1 ? 0 : Math.min(v, raw[i]!))) };
}

/** The points every STACK.STEP px along each stretch of the runs of boundaries shape `r.label` shares with shapes above it, and whether it lies along a straight run. */
export function sharedRuns(r: Reach, g: BoundaryGraph, drawn: ChainDrawing[], covered: (other: number) => boolean): { pts: RunPoint[]; straight: boolean }[] {
  return sharedParts(r, g, drawn, covered).flatMap((parts) => parts.map((part) => ({ pts: alongDrawing(part.drawing, STACK.STEP), straight: part.straight })));
}

/**
 * The pixels of the shapes above the continuations cover at the reach's
 * current depths, as their outlines run before they are fitted (runPieces,
 * drawPiece): 1 on each such pixel whose centre lies between a run and its
 * depths, where they reach STACK.INSET, and the ways in and out.
 */
export function carriedPixels(r: Reach, runs: { pts: RunPoint[]; straight: boolean }[]): Uint8Array {
  const out = new Uint8Array(r.w * r.h);
  for (const { pts, straight } of runs) {
    const n = pts.length;
    if (n < 3) continue;
    const { depth } = runDepths(pts, r);
    const least = straight ? STACK.INSET : STACK.MIN_DEPTH;
    const lead = straight ? LEAD : 1;
    for (let i = 1; i < n - 1; i++) {
      if (depth[i]! < least) continue;
      let j = i;
      while (j + 1 < n - 1 && depth[j + 1]! >= least) j++;
      const s = Math.max(0, i - lead);
      const e = Math.min(n - 1, j + lead);
      const poly: Point[] = [pts[s]!.p];
      for (let k = i; k <= j; k++) poly.push({ x: pts[k]!.p.x + pts[k]!.n.x * depth[k]!, y: pts[k]!.p.y + pts[k]!.n.y * depth[k]! });
      for (let k = e; k >= s; k--) poly.push(pts[k]!.p);
      fillPolygon(poly, r, out);
      i = j;
    }
  }
  for (let k = 0; k < out.length; k++) if (r.kind[k] !== 2) out[k] = 0;
  return out;
}

/** Marks the window's pixels whose centres lie inside a polygon (map pixels), nonzero. */
function fillPolygon(poly: Point[], r: Reach, out: Uint8Array): void {
  let ya = Infinity;
  let yb = -Infinity;
  for (const p of poly) {
    ya = Math.min(ya, p.y);
    yb = Math.max(yb, p.y);
  }
  const crossings: { x: number; w: number }[] = [];
  for (let y = Math.max(r.y0, Math.floor(ya)); y <= Math.min(r.y0 + r.h - 1, Math.ceil(yb)); y++) {
    const cy = y + 0.5;
    crossings.length = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      if ((a.y <= cy) === (b.y <= cy)) continue;
      crossings.push({ x: a.x + ((cy - a.y) * (b.x - a.x)) / (b.y - a.y), w: b.y > a.y ? 1 : -1 });
    }
    crossings.sort((p, q) => p.x - q.x);
    let wind = 0;
    for (let c = 0; c + 1 < crossings.length; c++) {
      wind += crossings[c]!.w;
      if (!wind) continue;
      for (let x = Math.max(r.x0, Math.ceil(crossings[c]!.x - 0.5)); x <= Math.min(r.x0 + r.w - 1, Math.floor(crossings[c + 1]!.x - 0.5)); x++) out[(y - r.y0) * r.w + x - r.x0] = 1;
    }
  }
}

/** How far from p along unit normal nrm the shape may reach: until `room` turns negative, or nothing if the normal doesn't lead onto a shape above. */
function depthAlong(p: Point, nrm: Point, r: Reach): number {
  const step = 0.25;
  let entered = false;
  let last = 0;
  for (let s = step; s <= r.cap + 2; s += step) {
    const q = { x: p.x + nrm.x * s, y: p.y + nrm.y * s };
    const k = kindAt(r, q);
    if (!entered) {
      // The fit lies within a couple of pixels of the map's edge: it may start on the shape's own pixels.
      if (k === 1 && s < 3) continue;
      if (k !== 2) return 0;
      entered = true;
    }
    // Out to the far edge of the last pixel it may cover.
    if (k !== 2 || room(r, (Math.floor(q.y) - r.y0) * r.w + Math.floor(q.x) - r.x0) < 0) return last;
    last = s;
  }
  return last;
}

/** `f` of each window of values within `half` either side. */
function slide(v: number[], half: number, f: (w: number[]) => number): number[] {
  return v.map((_, i) => f(v.slice(Math.max(0, i - half), Math.min(v.length, i + half + 1))));
}

/** Points along a drawing about `step` apart, with their places, directions and normals toward the left. */
function alongDrawing(d: ChainDrawing, step: number): RunPoint[] {
  // Each segment finely, then points `step` apart along the way (a curve's own parameter bunches them where its handles are long).
  const raw: { p: Point; place: Place }[] = [{ p: d.start, place: { seg: 0, t: 0 } }];
  let at = d.start;
  let owed = step;
  d.segs.forEach(({ seg: s }, i) => {
    const fine = Math.max(8, Math.ceil(approxLength(at, s) * 8));
    let prev = at;
    for (let j = 1; j <= fine; j++) {
      const p = pointOn(at, s, j / fine);
      let len = dist(prev, p);
      let from = prev;
      while (len >= owed) {
        const u = owed / len;
        const q = { x: from.x + (p.x - from.x) * u, y: from.y + (p.y - from.y) * u };
        raw.push({ p: q, place: { seg: i, t: (j - 1 + u * (len / dist(prev, p))) / fine } });
        len -= owed;
        from = q;
        owed = step;
      }
      owed -= len;
      prev = p;
    }
    at = s.to;
  });
  const last = d.segs.length - 1;
  if (dist(raw[raw.length - 1]!.p, at) > 1e-9) raw.push({ p: at, place: { seg: last, t: 1 } });
  else raw[raw.length - 1] = { p: at, place: { seg: last, t: 1 } };
  return raw.map((q, i) => {
    const a = raw[Math.max(0, i - 2)]!.p;
    const b = raw[Math.min(raw.length - 1, i + 2)]!.p;
    const t = unit({ x: b.x - a.x, y: b.y - a.y });
    return { ...q, t, n: { x: t.y, y: -t.x } };
  });
}

/** Segment s, drawn from `at`, split at t: the part before and the part after. */
function splitSegment(at: Point, s: Segment, t: number): [Segment, Segment] {
  const p = pointOn(at, s, t);
  if (s.kind === 'cubic') {
    const lerp = (a: Point, b: Point, u: number) => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
    const ab = lerp(at, s.c1, t);
    const bc = lerp(s.c1, s.c2, t);
    const cd = lerp(s.c2, s.to, t);
    const abc = lerp(ab, bc, t);
    const bcd = lerp(bc, cd, t);
    return [
      { kind: 'cubic', c1: ab, c2: abc, to: p },
      { kind: 'cubic', c1: bcd, c2: cd, to: s.to },
    ];
  }
  if (s.kind === 'arc') {
    const c = arcToCenter(at, s);
    if (c) {
      return [
        { ...s, largeArc: Math.abs(c.sweepAngle * t) > Math.PI, to: p },
        { ...s, largeArc: Math.abs(c.sweepAngle * (1 - t)) > Math.PI, to: s.to },
      ];
    }
  }
  return [
    { kind: 'line', to: p },
    { kind: 'line', to: s.to },
  ];
}

/** The part of a drawing between two places along it, p before q. */
function between(d: ChainDrawing, p: Place, q: Place): Segment[] {
  if (q.seg < p.seg || (q.seg === p.seg && q.t <= p.t)) return [];
  const out: Segment[] = [];
  for (let i = p.seg; i <= q.seg; i++) {
    let x = d.segs[i]!.seg;
    let from = i > 0 ? d.segs[i - 1]!.seg.to : d.start;
    const t0 = i === p.seg ? p.t : 0;
    const t1 = i === q.seg ? q.t : 1;
    if (t1 - t0 <= 1e-9) continue;
    if (t0 > 0) {
      const after = splitSegment(from, x, t0)[1];
      from = pointOn(from, x, t0);
      x = after;
    }
    if (t1 < 1) x = splitSegment(from, x, (t1 - t0) / (1 - t0))[0];
    out.push(x);
  }
  return out;
}

function approxLength(at: Point, s: Segment): number {
  if (s.kind === 'cubic') return (dist(at, s.to) + dist(at, s.c1) + dist(s.c1, s.c2) + dist(s.c2, s.to)) / 2;
  if (s.kind === 'arc') {
    const c = arcToCenter(at, s);
    if (c) return Math.abs(c.sweepAngle) * Math.max(c.rx, c.ry);
  }
  return dist(at, s.to);
}

/** A point on segment s, drawn from `at`, at t (0 to 1). */
function pointOn(at: Point, s: Segment, t: number): Point {
  if (s.kind === 'cubic') return cubicAt({ p0: at, c1: s.c1, c2: s.c2, p3: s.to }, t);
  if (s.kind === 'arc') {
    const c = arcToCenter(at, s);
    if (c) return pointOnCenterArc(c, c.startAngle + c.sweepAngle * t);
  }
  return { x: at.x + (s.to.x - at.x) * t, y: at.y + (s.to.y - at.y) * t };
}
