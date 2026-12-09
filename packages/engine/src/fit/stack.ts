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
//
// Where that takes fewer points, the lower shape is instead drawn as one
// region: its own pixels and every pixel under the shapes above it may reach
// from them, its outline running along its own fitted outline where that
// bounds the region and in lines just inside the region under the shapes
// above. So a shape under several others keeps no hole repeating their
// outlines and no specks between them, and no curve or anchor point lands on
// a straight run.
//
// A shape that fades into the background on both sides of where it runs
// under shapes above, such as a glow behind a candle, goes across under them
// in one segment instead, where only those shapes lie between it and the
// shared boundary: its outline is then its fade and that segment, as a
// designer draws a glow behind a shape (closeUnder).
import { arcToCenter, pointOnCenterArc } from '../model/geometry.ts';
import type { Contour, Point, Segment } from '../model/types.ts';
import { squaredDistance } from '../small/distance.ts';
import { cubicAt, dist, toSegment, unit } from './curves.ts';
import { assemble, assembleDrawn, fitGap, orient, type ChainDrawing } from './draw.ts';
import { boundaryGraph, cornersOf, type BoundaryGraph, type ChainUse } from './graph.ts';
import type { Drawn } from './work.ts';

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
  /** Label px: where a hard limit sets a continuation's depth, or curves in its band would leave the shapes above (bandAt), its outline is drawn within this of that depth, or half the depth where that is less; its straight lines within this of their points. */
  TOLERANCE: 0.5,
  /**
   * Label px: how wide the band is that a continuation's curves run in,
   * centred on its depth, where its share sets that depth with room under
   * its hard limits for half the band (bandAt). Its depth is read off whole
   * pixels, so it steps by up to a pixel's diagonal from one to the next:
   * curves held within STACK.TOLERANCE of it follow those steps, one curve
   * for every few. Where a hard limit sets the depth, a band under it shows
   * more background at tab sizes and one past it shows the continuation at
   * 2048 px, so there curves keep within STACK.TOLERANCE. 2 is a guess: the
   * test logos' stacking checks pass at 2 px...
   */
  BAND: 2,
  /**
   * ...and the band reaches no shallower than a pixel at this size, px
   * across the logo's longer side, or than its depth where that is less: at
   * that size the measuring tools judge seams inside the logo, and a
   * continuation covering less of the pixel a shared boundary passes through
   * leaves background in it.
   */
  BAND_FLOOR_AT: 512,
  /**
   * Label px: along a straight run (#1's, a line of the fit), a continuation's
   * own outline keeps this far either side of the shared boundary, beyond
   * the 2 px band in which the measuring tools read the run, so it puts no
   * anchor point or curve on it: it starts this far inside the shape, and is
   * drawn only where it reaches this far into the shapes above.
   */
  INSET: 3,
  /**
   * Label px: along a circle the shape draws arcs of elsewhere, which the
   * measuring tools read drawn by any segment with half its length or more
   * within their 2 px band of it, a continuation starts this far inside the shape and is drawn
   * only where it reaches this far into the shapes above, all along, so its
   * ways in and out cross the band with less than half their length in it
   * (4 px of 10).
   */
  ROUND_INSET: 5,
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

/** The straight runs the measuring tools read on the map (#1's), from end to end, and its circles, with the band and end margin they read them in; map pixels. */
export interface MeasuredRuns {
  runs: { a: Point; b: Point }[];
  circles: { c: Point; r: number }[];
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
  return { label, x0, y0, w: ww, h: wh, kind, a, b, share, ins, cap, longer, lines: [], runs: { runs: [], circles: [], band: 0, endMargin: 0 } };
}

/** How far a pixel of the window lies inside where the shape may carry on (negative outside): positive on its own pixels. */
function room(r: Reach, k: number): number {
  const kind = r.kind[k]!;
  if (kind === 1) return 1;
  if (kind === 0) return -1;
  return Math.min(r.share[k]! * (r.a[k]! + r.b[k]!) - r.a[k]!, hardRoom(r, k));
}

/** On a pixel of a shape above that hides the shape, how far it lies inside its limits that keep a continuation hidden and short (negative outside): the share aside. */
function hardRoom(r: Reach, k: number): number {
  const a = r.a[k]!;
  return Math.min(r.cap - a, r.b[k]! - marginAt(r, a));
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

/** A stretch of a run of boundaries a shape shares with shapes above it: along a straight run of #1's (lines of the fit that draw one), along a circle the shape draws arcs of elsewhere (`round`), or neither. */
export interface SharedPart {
  drawing: ChainDrawing;
  straight: boolean;
  round?: boolean;
}

/**
 * The runs of boundaries shape `r.label` shares with shapes above it, as
 * the shape's outlines run them, each split into stretches along straight
 * runs and between them; with, for each run, where its outline goes before
 * and after it (which loop, and the uses either side).
 */
function sharedParts(r: Reach, g: BoundaryGraph, drawn: ChainDrawing[], covered: (other: number) => boolean): SharedPart[][] {
  const otherOf = (u: ChainUse) => (u.reversed ? g.chains[u.chain]!.right : g.chains[u.chain]!.left);
  // The circles the shape's own outline draws arcs of where nothing above covers it: where its boundary with a shape above is an arc of one, its circle runs on under that shape.
  const own: { c: Point; r: number }[] = [];
  for (const loop of g.outlines.get(r.label) ?? []) {
    for (const u of loop.filter((v) => !covered(otherOf(v)))) {
      const d = drawn[u.chain]!;
      let at = d.start;
      for (const { seg } of d.segs) {
        const arc = seg.kind === 'arc' ? arcToCenter(at, seg) : null;
        if (arc && Math.abs(arc.rx - arc.ry) < 1e-9) own.push({ c: { x: arc.cx, y: arc.cy }, r: arc.rx });
        at = seg.to;
      }
    }
  }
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
      runs.push(splitStraight({ start: run[0]!.start, segs: run.flatMap((d) => d.segs) }, r, own));
    }
  }
  return runs;
}

/**
 * A drawing split where it goes from lines of straight runs, and arcs along
 * `circles` (those the shape's own outline draws elsewhere), to other
 * segments and back.
 */
function splitStraight(d: ChainDrawing, r: Reach, circles: readonly { c: Point; r: number }[]): SharedPart[] {
  const parts: SharedPart[] = [];
  let at = d.start;
  for (const x of d.segs) {
    // A line of a straight run, unless it is its last STACK.RUN_END px: the measuring tools read no anchor there, so the outline may leave it.
    // An arc along one of the shape's own circles is kept as one too: carried on any other way, the outline would draw its circle with curves.
    const round = x.seg.kind === 'arc' && onCircle(circles, r.runs.band, at, x.seg);
    const straight = (x.seg.kind === 'line' && x.line >= 0 && !atRunEnd(at, x.seg.to, x.line, r)) || round;
    const last = parts[parts.length - 1];
    if (last && last.straight === straight && !!last.round === round) last.drawing.segs.push(x);
    else parts.push({ drawing: { start: at, segs: [x] }, straight, ...(round ? { round } : {}) });
    at = x.seg.to;
  }
  return parts;
}

/** Map px kept clear of where the measuring tools would read an anchor point on a straight run. */
const RUN_SLACK = 0.5;

/** Whether an arc from `at` lies along one of `circles`: its ends and middle within `band` of it. */
function onCircle(circles: readonly { c: Point; r: number }[], band: number, at: Point, arc: Segment): boolean {
  const pts = [at, pointOn(at, arc, 0.5), arc.to];
  return circles.some(({ c, r: radius }) => pts.every((q) => Math.abs(dist(q, c) - radius) <= band));
}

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
 * under them: in one segment across where it fades on both sides
 * (closeUnder, given which boundaries with the background fade, `fades`),
 * or else as everything it may cover in one region (regionStack) or
 * boundary by boundary (stackEach), whichever takes fewer points; boundary
 * by boundary where it shares a stretch of its own circle with a shape
 * above (SharedPart's `round`), which it keeps whole that way. A region
 * that takes no more points than the shape's cut outline is drawn without
 * trying the other way, which carries that outline on and so rarely takes
 * fewer, and on a shape under many others takes long. `pieces` holds what
 * it gains, on its own.
 */
export function stackShape(r: Reach, g: BoundaryGraph, drawn: ChainDrawing[], covered: (other: number) => boolean, notes: StackNote[], fades?: (chain: number) => boolean): { contours: Contour[]; pieces: Contour[] } {
  const across = fades ? closeUnder(r, g, drawn, covered, fades) : null;
  if (across) return across;
  r.edges = fittedEdges(r, g, drawn, covered);
  // Drawn as one region, its outline would leave its own circle under the shapes above it, and draw that circle with curves.
  const round = sharedParts(r, g, drawn, covered).some((run) => run.some((p) => p.round));
  const region = round ? null : regionStack(r, g, drawn, covered);
  const most = region ? pointsIn(region.contours) : Infinity;
  if (region && most <= pointsIn((g.outlines.get(r.label) ?? []).map((loop) => assemble(loop, drawn)))) return region;
  const kept: StackNote[] = [];
  const each = stackEach(r, g, drawn, covered, kept, most);
  if (!each) return region!;
  if (region && most <= pointsIn(each.contours)) return region;
  notes.push(...kept);
  return each;
}

/**
 * Shape `r.label`'s outlines, in map pixels, where every run of boundaries
 * it shares with shapes above it that hide it lies between two of its
 * boundaries with the background that fade (`fades`): each run drawn as one
 * segment between its ends under those shapes. That is a curve carrying its
 * fade on smoothly, as a designer draws a glow behind a shape, or else a
 * straight line: the first whose pixels between it and the run are all
 * those shapes', and which keeps STACK.MARGIN from anything else, so it
 * runs along neither the shared boundary nor their edges with anything else. Its
 * paint has faded out where the segment starts and ends, so within ENDS of
 * them it keeps no margin. A hole of it those shapes fill whole is left out.
 * Null where any run doesn't close so, or none does: stackShape then stacks
 * it as before. `pieces` holds what it gains, on its own.
 */
function closeUnder(r: Reach, g: BoundaryGraph, drawn: ChainDrawing[], covered: (other: number) => boolean, fades: (chain: number) => boolean): { contours: Contour[]; pieces: Contour[] } | null {
  const otherOf = (u: ChainUse) => (u.reversed ? g.chains[u.chain]!.right : g.chains[u.chain]!.left);
  const corners = (uses: ChainUse[]) => uses.flatMap((u) => cornersOf(g.chains[u.chain]!, u.reversed));
  // Whether the polygon holds pixels, all of them of shapes above that hide the shape.
  const coveredInside = (poly: Point[]) => {
    const inside = new Uint8Array(r.w * r.h);
    fillPolygon(poly, r, inside);
    let any = false;
    for (let k = 0; k < inside.length; k++) {
      if (inside[k] && r.kind[k] !== 2) return false;
      if (inside[k]) any = true;
    }
    return any;
  };
  const loops = g.outlines.get(r.label) ?? [];
  // First, without drawing anything: every shared run lies between two boundaries with the background that fade.
  for (const loop of loops) {
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const u = loop[i]!;
      const v = loop[(i + 1) % n]!;
      const into = covered(otherOf(v)) && !covered(otherOf(u));
      const outOf = covered(otherOf(u)) && !covered(otherOf(v));
      if ((into && (otherOf(u) !== 0 || !fades(u.chain))) || (outOf && (otherOf(v) !== 0 || !fades(v.chain)))) return null;
    }
  }
  const contours: Contour[] = [];
  const pieces: Contour[] = [];
  for (const loop of loops) {
    const n = loop.length;
    const shared = loop.map((u) => covered(otherOf(u)));
    if (!shared.some(Boolean)) contours.push(assemble(loop, drawn));
    else if (shared.every(Boolean)) {
      if (!isHole(g, loop) || !coveredInside(corners(loop))) return null;
      pieces.push(assembleDrawn(loop.map((u) => orient(drawn[u.chain]!, !u.reversed)).reverse()));
    } else {
      // From a boundary it keeps: each kept as fitted, each run of shared ones as one line.
      const start = shared.findIndex((x) => !x);
      const out: ChainDrawing[] = [];
      for (let i = 0; i < n; ) {
        const u = loop[(start + i) % n]!;
        if (!shared[(start + i) % n]) {
          out.push(orient(drawn[u.chain]!, u.reversed));
          i++;
        } else {
          const from = i;
          while (i < n && shared[(start + i) % n]) i++;
          const before = loop[(start + from + n - 1) % n]!;
          const after = loop[(start + i) % n]!;
          if (otherOf(before) !== 0 || otherOf(after) !== 0 || !fades(before.chain) || !fades(after.chain)) return null;
          const run = Array.from({ length: i - from }, (_, k) => loop[(start + from + k) % n]!);
          const ways = run.map((v) => orient(drawn[v.chain]!, v.reversed));
          const a = ways[0]!.start;
          const last = ways[ways.length - 1]!;
          const b = last.segs.length ? last.segs[last.segs.length - 1]!.seg.to : last.start;
          if (dist(a, b) < 1e-9) return null;
          // Its fade's way into a and out of b, carried on a third of the way across.
          const k = dist(a, b) / 3;
          const into = endWay(orient(drawn[before.chain]!, before.reversed), true);
          const onward = endWay(orient(drawn[after.chain]!, after.reversed), false);
          const tries: Segment[] = [{ kind: 'line', to: b }];
          if (into && onward) tries.unshift({ kind: 'cubic', c1: { x: a.x + k * into.x, y: a.y + k * into.y }, c2: { x: b.x - k * onward.x, y: b.y - k * onward.y }, to: b });
          const across = tries.find((seg) => {
            const along = samplesAlong(a, [seg]).map((q) => q.p);
            if (!coveredInside([...corners(run), ...along.slice(1, -1).reverse()])) return false;
            return along.every((p) => {
              if (dist(p, a) <= ENDS || dist(p, b) <= ENDS) return true;
              const x = Math.floor(p.x) - r.x0;
              const y = Math.floor(p.y) - r.y0;
              const at = y * r.w + x;
              return x >= 0 && y >= 0 && x < r.w && y < r.h && r.kind[at] === 2 && Math.min(r.a[at]!, r.b[at]!) >= STACK.MARGIN;
            });
          });
          if (!across) return null;
          const bridge: ChainDrawing = { start: a, segs: [{ seg: across, line: -1 }] };
          out.push(bridge);
          pieces.push(assembleDrawn([bridge, ...run.map((v) => orient(drawn[v.chain]!, !v.reversed)).reverse()]));
        }
      }
      contours.push(assembleDrawn(out));
    }
  }
  return pieces.length ? { contours, pieces } : null;
}

/** The way a drawing runs at its end (`end`) or its start, as a unit vector along it; null when it has no length there. */
function endWay(d: ChainDrawing, end: boolean): Point | null {
  if (!d.segs.length) return null;
  const s = d.segs[end ? d.segs.length - 1 : 0]!.seg;
  const from = end ? (d.segs.length > 1 ? d.segs[d.segs.length - 2]!.seg.to : d.start) : d.start;
  const p = end ? pointOn(from, s, 1 - 1e-3) : from;
  const q = end ? s.to : pointOn(from, s, 1e-3);
  return dist(p, q) > 1e-9 ? unit({ x: q.x - p.x, y: q.y - p.y }) : null;
}

/** Contours' points: their segments. */
function pointsIn(cs: Contour[]): number {
  return cs.reduce((n, c) => n + c.segments.length, 0);
}

/**
 * Shape `r.label`'s outlines stacked boundary by boundary, in map pixels: its
 * fitted outline, where it shares boundaries with shapes above it carried on
 * under them. Along a straight run the outline keeps its line, and the
 * continuation is an outline of its own in the same path (runPieces); between
 * straight runs the outline leaves the shared boundary itself (offsetRun).
 * `pieces` holds each continuation on its own. A loop the shape shares with
 * shapes above all the way round keeps its cut outline, with a note. Null
 * once it has drawn more than `most` segments, counted before lines of one
 * run are joined.
 */
function stackEach(r: Reach, g: BoundaryGraph, drawn: ChainDrawing[], covered: (other: number) => boolean, notes: StackNote[], most = Infinity): { contours: Contour[]; pieces: Contour[] } | null {
  const otherOf = (u: ChainUse) => (u.reversed ? g.chains[u.chain]!.right : g.chains[u.chain]!.left);
  const contours: Contour[] = [];
  const pieces: Contour[] = [];
  const own: Contour[] = [];
  const runs = sharedParts(r, g, drawn, covered);
  let next = 0;
  /** Whether what it has drawn, with `drawings` of the loop it is on, takes more than `most` segments. */
  const over = (drawings: ChainDrawing[]) => pointsIn(contours) + pointsIn(own) + drawings.reduce((n, d) => n + d.segs.length, 0) > most;
  for (const loop of g.outlines.get(r.label) ?? []) {
    if (over([])) return null;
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
      for (const [k, part] of parts.entries()) {
        if (over(drawings)) return null;
        if (!part.straight) drawings.push(offsetRun(part.drawing, r, pieces));
        else {
          drawings.push(part.drawing);
          // Its way in and out may start on the stretches either side, so it covers where they meet; along a circle, where those run on along the circle, it starts on the stretch itself.
          const prev = alongDrawing(parts[k - 1]?.drawing ?? before, STACK.STEP);
          const next = alongDrawing(parts[k + 1]?.drawing ?? after, STACK.STEP);
          const core = alongDrawing(part.drawing, STACK.STEP);
          const reach = part.round ? 0 : LEAD;
          const lead = prev.slice(Math.max(0, prev.length - 1 - reach), -1);
          own.push(...runPieces([...lead, ...core, ...next.slice(1, 1 + reach)], lead.length, lead.length + core.length - 1, r, !!part.round));
        }
      }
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
 * keeps), or leave the shape on its way in, its curves keep within
 * STACK.TOLERANCE of the depths; where they would still, the depth there
 * halves until it doesn't, or is too little to draw.
 */
function runPieces(pts: RunPoint[], first: number, last: number, r: Reach, round = false): Contour[] {
  const n = pts.length;
  if (last - first < 2) return [];
  // Depths along the run and the stretches beside it, so they fall to none only where the shared boundary ends; drawn along the run itself, points first to last.
  const { depth: all, hard } = runDepths(pts, r);
  const depth = pts.map((_, k) => (k >= first && k <= last ? all[k]! : 0));
  // Where the measuring tools read no anchor point on a straight run, as near its ends, a continuation may be shallower than STACK.INSET; along a circle (`round`) they read every segment
  // lying along it, ends or not, so there it never is.
  const least = (k: number) => (round ? STACK.ROUND_INSET : k >= first && k <= last && offRuns(r, pts[k]!.p) ? STACK.MIN_DEPTH : STACK.INSET);
  const out: Contour[] = [];
  const tight = new Uint8Array(n);
  for (let i = Math.max(1, first); i < Math.min(n - 1, last + 1); i++) {
    if (depth[i]! < least(i)) continue;
    let j = i;
    while (j + 1 < n - 1 && depth[j + 1]! >= least(j + 1)) j++;
    const piece = drawPiece(pts, depth, hard, i, j, r, first, last, tight, round);
    if (typeof piece === 'number') {
      // Where its curves leave the shapes above, they keep within STACK.TOLERANCE of its depth there before it gives any depth up.
      if (!tighten(tight, piece, i, j)) shallower(depth, piece, i, j, least);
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
 * bandAt's band round those points, joined to the stretch where the depth
 * falls to none, as it does at its ends. Where those curves would cross the
 * stretch or leave the shapes above (keeping the margin they keep), they
 * keep within STACK.TOLERANCE of the points; where those would too, the
 * depth there halves until they don't, or is none. Where a straight run's line (any
 * shape's) ends at one of its ends, an excursion leaves from that end
 * itself, or keeps enough of the stretch's own outline first that less than
 * LINE_SHARE of it lies along the line. Each continuation on its own (out
 * along its curves, back along the stretch) goes into `pieces`.
 */
function offsetRun(run: ChainDrawing, r: Reach, pieces: Contour[]): ChainDrawing {
  const pts = alongDrawing(run, STACK.STEP);
  const n = pts.length;
  if (n < 3) return run;
  const { depth, hard } = runDepths(pts, r);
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
  const tight = new Uint8Array(n);
  let cur = 0;
  for (let i = 1; i < n - 1; i++) {
    if (depth[i]! < STACK.MIN_DEPTH) continue;
    let j = i;
    while (j + 1 < n - 1 && depth[j + 1]! >= STACK.MIN_DEPTH) j++;
    // No sliver of the stretch's own outline is left before or after an excursion that starts or ends near its ends: within a pixel, or, next to a straight run's line, short enough to lie along it;
    // nor between two excursions, which meet where the first ended.
    const from = i - 1 - cur <= Math.max(2, cur ? 0 : head) ? cur : i - 1;
    const to = j + 1 >= n - 1 - Math.max(2, tail) ? n - 1 : j + 1;
    const drawnHere = excursion(pts, depth, hard, from, to, r, from === 0 ? atStart : [], to === n - 1 ? atEnd : [], tight);
    if (typeof drawnHere === 'number') {
      // Where its curves leave the shapes above, they keep within STACK.TOLERANCE of its depth there before it gives any depth up.
      if (!tighten(tight, drawnHere, i, j)) shallower(depth, drawnHere, i, j, () => STACK.MIN_DEPTH);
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
 * point `to`, within bandAt's band round the depths of the points between
 * (within STACK.TOLERANCE of them at those `tight`); where they would cross
 * the stretch or leave the shapes above, the stretch's point nearest that.
 */
function excursion(pts: RunPoint[], depth: number[], hard: number[], from: number, to: number, r: Reach, linesAtStart: Line2[], linesAtEnd: Line2[], tight: Uint8Array): Segment[] | number {
  const off: Point[] = [];
  const tol: number[] = [];
  let last = pts[from]!.p;
  for (let k = from + 1; k < to; k++) {
    const q = pts[k]!;
    const at = bandAt(r, depth[k]!, hard[k]!, 0, !!tight[k]);
    const c = { x: q.p.x + q.n.x * at.at, y: q.p.y + q.n.y * at.at };
    // Where the stretch turns away from the shapes above, the offsets fold back: leave those out.
    if (off.length && (c.x - last.x) * q.t.x + (c.y - last.y) * q.t.y <= 0) continue;
    off.push(c);
    tol.push(at.tol);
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


/**
 * Marks the points of i to j within 4 px of point `at` (moved into i to j)
 * as `tight`, so curves are drawn there within STACK.TOLERANCE of their
 * depth, as shallower halves them; false where that point already was.
 */
function tighten(tight: Uint8Array, at: number, i: number, j: number): boolean {
  const c = Math.min(Math.max(at, i), j);
  if (tight[c]) return false;
  for (let k = Math.max(i, c - 8); k <= Math.min(j, c + 8); k++) tight[k] = 1;
  return true;
}

/**
 * Where a continuation of shape `r.label` runs at a point it may reach
 * `depth` deep, and `hard` deep for its hard limits alone, no shallower than
 * `least`: how deep its curves aim and how far either side of that they may
 * be drawn. Where its share sets its depth with room under `hard` for half a
 * band, they run in a band STACK.BAND px wide centred on its depth
 * (STACK.BAND_FLOOR_AT); elsewhere, or `tight`, within STACK.TOLERANCE of
 * its depth, or half the depth where that is less, at least a quarter of a
 * pixel.
 */
function bandAt(r: Reach, depth: number, hard: number, least: number, tight: boolean): { at: number; tol: number } {
  const hi = depth + STACK.BAND / 2;
  if (tight || hi > hard) return { at: depth, tol: Math.max(0.25, Math.min(STACK.TOLERANCE, depth / 2)) };
  const lo = Math.max(least, depth - STACK.BAND / 2, Math.min(depth, r.longer / STACK.BAND_FLOOR_AT));
  return { at: (lo + hi) / 2, tol: (hi - lo) / 2 };
}

/** Next to a straight run's line, at most this share of what a stretch keeps of its own outline lies along it: the measuring tools count a segment as drawing a run when half of it does. */
const LINE_SHARE = 0.45;

/** How many run points (STACK.STEP apart) a continuation's outline takes to cross the shared boundary at either end. */
const LEAD = 8;

/**
 * One continuation's closed outline along a straight run, for run points i
 * to j (along a circle the measuring tools read, `round`, STACK.ROUND_INSET
 * in place of STACK.INSET throughout): from a point STACK.INSET inside the shape near i, straight across
 * the run to i's depth, the fewest curves within bandAt's band round the
 * depths to j's (within STACK.TOLERANCE of them at those `tight`; straight
 * lines where they come within STACK.INSET of the run, as they may near its
 * ends), straight back across to a point STACK.INSET inside near j, and
 * back along the run that far inside it. Its points either side of the run
 * lie more than the 2 px band from it, except where the measuring tools
 * read no anchor point there. Null when the shape has no room inside; where
 * it would cross the run or itself, leave the shapes above or the shape, or
 * pass a far edge of theirs too near (lineClear), the run point nearest
 * that.
 */
function drawPiece(
  pts: RunPoint[],
  depth: number[],
  hard: number[],
  i: number,
  j: number,
  r: Reach,
  coreFirst: number,
  coreLast: number,
  tight: Uint8Array,
  round = false,
): Contour | null | number | { hard: number } {
  const c = round ? STACK.ROUND_INSET : STACK.INSET;
  const at = (k: number, d: number): Point => ({ x: pts[k]!.p.x - pts[k]!.n.x * d, y: pts[k]!.p.y - pts[k]!.n.y * d });
  // Its way back runs inside the shape, STACK.INSET or at least just beyond the band, clear of the shape's edges with what it may not go under;
  // where the measuring tools read no anchor point on the run, as near its ends, it may run along the run itself; along a circle (`round`), never.
  const nearEnd = (k: number) => !round && k >= coreFirst && k <= coreLast && offRuns(r, pts[k]!.p);
  const room = (k: number): number | null => {
    // Deeper where the fitted line lies off the map's edge into the shape; along a circle, never nearer it than STACK.ROUND_INSET.
    for (const d of round ? [c, c + 1, c + 2, c + 3] : [c, STACK.LINE_BAND + 0.2, c + 1, c + 2, c + 3]) if (insideOwn(r, at(k, d), 1.5, d + 0.5)) return d;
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
  // Where its curves aim, and how far either side of that they may be drawn (bandAt), no shallower than the run's band.
  const bands = offK.map((k) => bandAt(r, depth[k]!, hard[k]!, c, !!tight[k]));
  const aim = offK.map((k, m) => ({ x: pts[k]!.p.x + pts[k]!.n.x * bands[m]!.at, y: pts[k]!.p.y + pts[k]!.n.y * bands[m]!.at }));
  const lines = (from: number, to: number): Segment[] => simplify(off.slice(from, to + 1), STACK.TOLERANCE).slice(1).map((to) => ({ kind: 'line', to }));
  const outer: Segment[] =
    p0 > p1
      ? lines(0, off.length - 1)
      : [
          ...lines(0, p0),
          ...(p1 > p0 ? fitGap(aim.slice(p0 + 1, p1), bands.slice(p0 + 1, p1).map((b) => b.tol), off[p0]!, off[p1]!, null, null) : []),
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
 * An outline's segments from `start` with each under a pixel (underPixel)
 * folded into the one before it, which ends where it ended, and a first one
 * into the one after it, which starts where it started: a fit's last split
 * can leave one, and the measuring tools would read it as drawing whatever
 * edge it lies along. The outline starts and ends where it did.
 */
function withoutTiny(start: Point, segs: Segment[]): Segment[] {
  const out: Segment[] = [];
  let at = start;
  // A tiny first segment folds into the one after it, which starts where it started.
  let lead: Point | null = null;
  for (const s of segs) {
    const from = at;
    at = s.to;
    const tiny = underPixel(from, [s]);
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

/** Whether the drawing from `from` along `segs` is under a pixel: its ends less than a pixel apart, and under a pixel and a half along it. */
function underPixel(from: Point, segs: Segment[]): boolean {
  let at = from;
  let along = 0;
  for (const s of segs) {
    along += approxLength(at, s);
    at = s.to;
  }
  return dist(from, at) < 1 && along < 1.5;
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

/**
 * How deep the shape may reach from each point of a run along its normal,
 * smoothed over 2 px either way, never deeper than it may reach there
 * (`depth`); and as deep as its hard limits alone allow, smoothed the same
 * way (`hard`), never shallower than `depth`.
 */
function runDepths(pts: RunPoint[], r: Reach): { depth: number[]; hard: number[] } {
  const n = pts.length;
  const raw = pts.map((q, i) => (i === 0 || i === n - 1 ? { depth: 0, hard: 0 } : depthAlong(q.p, q.n, r)));
  const smoothed = (v: number[]) => {
    const avg = slide(v, 4, (w) => w.reduce((s, x) => s + x, 0) / w.length);
    return avg.map((x, i) => (i === 0 || i === n - 1 ? 0 : Math.min(x, v[i]!)));
  };
  return { depth: smoothed(raw.map((d) => d.depth)), hard: smoothed(raw.map((d) => d.hard)) };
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
    const { depth, hard } = runDepths(pts, r);
    const least = straight ? STACK.INSET : STACK.MIN_DEPTH;
    const lead = straight ? LEAD : 1;
    for (let i = 1; i < n - 1; i++) {
      if (depth[i]! < least) continue;
      let j = i;
      while (j + 1 < n - 1 && depth[j + 1]! >= least) j++;
      const s = Math.max(0, i - lead);
      const e = Math.min(n - 1, j + lead);
      const poly: Point[] = [pts[s]!.p];
      for (let k = i; k <= j; k++) {
        const at = bandAt(r, depth[k]!, hard[k]!, straight ? STACK.INSET : 0, false).at;
        poly.push({ x: pts[k]!.p.x + pts[k]!.n.x * at, y: pts[k]!.p.y + pts[k]!.n.y * at });
      }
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

/**
 * How far from p along unit normal nrm the shape may reach (`depth`): until
 * `room` turns negative; and how far its hard limits alone allow (`hard`):
 * until hardRoom does. Both nothing if the normal doesn't lead onto a shape
 * above.
 */
function depthAlong(p: Point, nrm: Point, r: Reach): { depth: number; hard: number } {
  const step = 0.25;
  let entered = false;
  let depth = -1;
  let last = 0;
  for (let s = step; s <= r.cap + 2; s += step) {
    const q = { x: p.x + nrm.x * s, y: p.y + nrm.y * s };
    const k = kindAt(r, q);
    if (!entered) {
      // The fit lies within a couple of pixels of the map's edge: it may start on the shape's own pixels.
      if (k === 1 && s < 3) continue;
      if (k !== 2) return { depth: 0, hard: 0 };
      entered = true;
    }
    // Out to the far edge of the last pixel it may cover.
    if (k !== 2) break;
    const px = (Math.floor(q.y) - r.y0) * r.w + Math.floor(q.x) - r.x0;
    if (depth < 0 && room(r, px) < 0) depth = last;
    if (hardRoom(r, px) < 0) break;
    last = s;
  }
  return { depth: depth < 0 ? last : depth, hard: last };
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

/** Whether a loop of a shape's outline is a hole in it: the shape on its right, it runs anticlockwise on screen (y down). */
function isHole(g: BoundaryGraph, loop: ChainUse[]): boolean {
  let area = 0;
  for (const u of loop) {
    const pts = cornersOf(g.chains[u.chain]!, u.reversed);
    for (let i = 0; i + 1 < pts.length; i++) area += pts[i]!.x * pts[i + 1]!.y - pts[i + 1]!.x * pts[i]!.y;
    const c = g.chains[u.chain]!;
    if (c.closed && pts.length) area += pts[pts.length - 1]!.x * pts[0]!.y - pts[0]!.x * pts[pts.length - 1]!.y;
  }
  return area < 0;
}

/** Label px at most a new edge may lie inside where the shape may reach past a corner it skips, so it takes few lines. */
const HOLE_SLACK = 3;
/** Label px from each end of a new edge in which its lines may cross pixels the shapes above don't hide, as it leaves its own outline. */
const ENDS = 2.5;
/** How many corners past the last one a line may reach that a new edge's lines look ahead. */
const LOOKAHEAD = 12;
/** A new edge's line turning more than this (radians) from the one before skips the corner between them where it may. */
const SHARP_TURN = (120 * Math.PI) / 180;
/** Label px from a new edge's ends in which it may cross where the shape's room falls to none, leaving its own outline. */
const END_FREE = 3;
/** Label px from an anchor point of its own outline within which a shape's outline leaves it there. */
const SNAP = STACK.RUN_END;

/** A closed contour's segments run the other way, from its start. */
function reverseContour(c: Contour): Segment[] {
  const ends = [c.start, ...c.segments.map((s) => s.to)];
  if (dist(ends[ends.length - 1]!, c.start) > 1e-9) {
    ends.push(c.start);
  }
  const segs = [...c.segments];
  if (segs.length + 1 < ends.length) segs.push({ kind: 'line', to: c.start });
  const out: Segment[] = [];
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i]!;
    const to = ends[i]!;
    out.push(s.kind === 'line' ? { kind: 'line', to } : s.kind === 'cubic' ? { kind: 'cubic', c1: s.c2, c2: s.c1, to } : { ...s, sweep: !s.sweep, to });
  }
  return out;
}

/**
 * The shape's drawing of one loop from place a to place b, through the uses
 * between, in order, each segment with the run it draws, if any: none from a
 * place to itself, or with `whole` the loop round.
 */
function drawnBetween(uses: ChainDrawing[], a: { use: number; place: Place }, b: { use: number; place: Place }, whole = false): Drawn[] {
  const part = (d: ChainDrawing, p: Place, q: Place): Drawn[] => {
    if (q.seg < p.seg || (q.seg === p.seg && q.t <= p.t)) return [];
    const out: Drawn[] = [];
    for (let i = p.seg; i <= q.seg; i++) {
      const t0 = i === p.seg ? p.t : 0;
      const t1 = i === q.seg ? q.t : 1;
      if (t1 - t0 <= 1e-9) continue;
      const [seg] = between(d, { seg: i, t: t0 }, { seg: i, t: t1 });
      if (seg) out.push({ seg, line: d.segs[i]!.line });
    }
    return out;
  };
  const endOf = (d: ChainDrawing): Place => ({ seg: d.segs.length - 1, t: 1 });
  if (a.use === b.use && (a.place.seg < b.place.seg || (a.place.seg === b.place.seg && (whole ? a.place.t < b.place.t : a.place.t <= b.place.t)))) return part(uses[a.use]!, a.place, b.place);
  const out: Drawn[] = [...part(uses[a.use]!, a.place, endOf(uses[a.use]!))];
  for (let u = (a.use + 1) % uses.length; u !== b.use; u = (u + 1) % uses.length) out.push(...uses[u]!.segs);
  out.push(...part(uses[b.use]!, { seg: 0, t: 0 }, b.place));
  return out;
}

/**
 * Where a new edge of what a shape covers, from p0, fails: a point beyond
 * END_FREE of its ends not over a shape above where the shape may reach (the
 * room, or its margins' slack, onHiding), a point on a pixel's edge counting
 * by the pixels it touches, or not clear of their fitted far edges at the
 * fine sizes (clearOfEdges); an anchor point on a straight run the measuring
 * tools read; or a segment lying along a circle they read, which they would
 * read as drawing that circle without an arc. Null where none.
 */
function underFault(r: Reach, p0: Point, segs: Segment[], reach: Uint8Array): Point | null {
  const p1 = segs.length ? segs[segs.length - 1]!.to : p0;
  /** Whether the pixel at (x, y), map px, lies over a shape above where the shape may reach. */
  const hiddenAt = (x: number, y: number, q: Point) => {
    const px = Math.floor(x) - r.x0;
    const py = Math.floor(y) - r.y0;
    if (px < 0 || py < 0 || px >= r.w || py >= r.h) return false;
    const k = py * r.w + px;
    return r.kind[k] === 2 && (reach[k] === 1 || onHiding(r, q));
  };
  const E = 1e-6;
  let at = p0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    if (i > 0 && !offRuns(r, at)) return at;
    const steps = Math.max(1, Math.ceil(approxLength(at, s) / 0.25));
    let along = 0;
    for (let k = 0; k <= steps; k++) {
      const q = pointOn(at, s, k / steps);
      if (r.runs.circles.some(({ c, r: radius }) => Math.abs(dist(q, c) - radius) <= r.runs.band + RUN_SLACK)) along++;
      if (dist(q, p0) < END_FREE || dist(q, p1) < END_FREE) continue;
      if (![[0, 0], [E, E], [-E, E], [E, -E], [-E, -E]].some(([dx, dy]) => hiddenAt(q.x + dx!, q.y + dy!, q))) return q;
      if (kindAt(r, q) === 2 && !clearOfEdges(r, q)) return q;
    }
    if (along >= LINE_SHARE * (steps + 1)) return pointOn(at, s, 0.5);
    at = s.to;
  }
  return null;
}

/**
 * Leaves out of `reach` its pixels within a straight run's band beside a
 * line of the fit that draws one, where it doesn't reach across the band
 * along the line's normal; then what that cuts off from the shape's own
 * pixels.
 */
function thinAlongRuns(r: Reach, reach: Uint8Array): void {
  const { w, h, x0, y0 } = r;
  const band = STACK.LINE_BAND + 0.5;
  let dropped = false;
  for (const l of r.lines) {
    const len = dist(l.a, l.b);
    if (!len) continue;
    const ux = (l.b.x - l.a.x) / len;
    const uy = (l.b.y - l.a.y) / len;
    const xa = Math.max(0, Math.floor(Math.min(l.a.x, l.b.x) - band) - x0);
    const xb = Math.min(w - 1, Math.ceil(Math.max(l.a.x, l.b.x) + band) - x0);
    const ya = Math.max(0, Math.floor(Math.min(l.a.y, l.b.y) - band) - y0);
    const yb = Math.min(h - 1, Math.ceil(Math.max(l.a.y, l.b.y) + band) - y0);
    for (let y = ya; y <= yb; y++) {
      for (let x = xa; x <= xb; x++) {
        const k = y * w + x;
        if (!reach[k]) continue;
        const px = x + x0 + 0.5 - l.a.x;
        const py = y + y0 + 0.5 - l.a.y;
        const t = px * ux + py * uy;
        const across = px * uy - py * ux;
        // Near its ends, where a corner turns, the measuring tools read no anchor point.
        if (t < STACK.RUN_END || t > len - STACK.RUN_END || Math.abs(across) > band) continue;
        // Out across the band, away from the line, either side of it: the fit's line may lie a pixel off the map's edge.
        const across2 = (sgn: number) => {
          const qx = Math.floor(l.a.x + ux * t + uy * sgn * (band + 1)) - x0;
          const qy = Math.floor(l.a.y + uy * t - ux * sgn * (band + 1)) - y0;
          return qx >= 0 && qy >= 0 && qx < w && qy < h && reach[qy * w + qx] === 1;
        };
        if (!across2(1) && !across2(-1)) {
          reach[k] = 0;
          dropped = true;
        }
      }
    }
  }
  if (dropped) keepConnected(r, reach);
}

/** Points along segments drawn from `from`, EDGE_STEP apart or less, from `from` to their end: each with its segment and where along it. */
function samplesAlong(from: Point, segs: Segment[]): { i: number; t: number; p: Point }[] {
  const out = [{ i: 0, t: 0, p: from }];
  let at = from;
  segs.forEach((s, i) => {
    const steps = Math.max(1, Math.ceil(approxLength(at, s) / EDGE_STEP));
    for (let k = 1; k <= steps; k++) out.push({ i, t: k / steps, p: pointOn(at, s, k / steps) });
    at = s.to;
  });
  return out;
}

/** Whether point p lies beyond a straight run's band of the line through a and b. */
function offLine(r: Reach, p: Point, a: Point, b: Point): boolean {
  const len = dist(a, b);
  return !len || Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len > r.runs.band + RUN_SLACK;
}

/** Where a corner of the shape's outline lies: which loop, and which use of that loop starts at it or runs through it. */
interface CornerAt {
  loop: number;
  use: number;
}

/** A place on the shape's drawing: which loop, which use of it, where along that use, and the point there. */
interface PlaceAt extends CornerAt {
  place: Place;
  p: Point;
}

/**
 * A stretch of a shape's stacked outline along its own drawing, from a to b,
 * and the new edge from b to where the next such stretch starts. `bent`
 * where foldRunEnds moved an end of that edge.
 */
interface Leg {
  a: PlaceAt;
  b: PlaceAt;
  edge: Segment[];
  bent: boolean;
}

/**
 * Shape `r.label` stacked as everything it may cover, in map pixels: its own
 * pixels and, under the shapes above it that hide it, every pixel it may
 * reach from them (the reach's room); and all of a hole of it that holds only
 * shapes above that hide it. Its outlines run along its own fitted
 * boundaries wherever those bound that, and under the shapes above in few
 * lines or curves just inside where it may reach (regionEdge), so a shape
 * under others keeps no hole for each and no specks, and puts no curve or
 * anchor point on a straight run. `pieces` is what it gains, on its own.
 * Null where that can't be drawn cleanly; stackShape then carries it on
 * boundary by boundary.
 */
function regionStack(r: Reach, g: BoundaryGraph, drawn: ChainDrawing[], covered: (other: number) => boolean): { contours: Contour[]; pieces: Contour[] } | null {
  const { x0, y0, w, h } = r;
  const loops = g.outlines.get(r.label) ?? [];
  // Each loop's corners, and where each lies.
  const cornersAt = new Map<string, CornerAt[]>();
  loops.forEach((loop, li) => {
    loop.forEach((u, ui) => {
      const c = g.chains[u.chain]!;
      const pts = cornersOf(c, u.reversed);
      for (const p of c.closed ? pts : pts.slice(0, -1)) {
        const key = `${p.x},${p.y}`;
        const at = cornersAt.get(key);
        if (at) at.push({ loop: li, use: ui });
        else cornersAt.set(key, [{ loop: li, use: ui }]);
      }
    });
  });
  // Where it may reach, from its own pixels.
  const reach = new Uint8Array(w * h);
  for (let k = 0; k < reach.length; k++) if (r.kind[k] === 2 && room(r, k) >= 0) reach[k] = 1;
  keepConnected(r, reach);
  // A hole holding only shapes above that hide it, and specks of the shape, is covered whole: under them nothing of it shows.
  for (const loop of loops) {
    if (!loop.some((u) => covered(u.reversed ? g.chains[u.chain]!.right : g.chains[u.chain]!.left)) || !isHole(g, loop)) continue;
    const inside = new Uint8Array(w * h);
    fillPolygon(
      loop.flatMap((u) => cornersOf(g.chains[u.chain]!, u.reversed)),
      r,
      inside,
    );
    let only = true;
    for (let k = 0; k < inside.length && only; k++) if (inside[k] && r.kind[k] !== 2 && r.kind[k] !== 1) only = false;
    if (only) for (let k = 0; k < inside.length; k++) if (inside[k]) reach[k] = 1;
  }
  // Beside a straight run's line, where it reaches less than across the line's band, it doesn't: a new edge there would lie along the run.
  thinAlongRuns(r, reach);
  // Without spurs a pixel wide, which its new edges would have to go out to and back from.
  openReach(r, reach);
  // How far each point lies inside where its new edges may run, for those drawn in curves, made when first needed.
  let roomAt: ((q: Point) => number) | null = null;
  const inside = () => (roomAt ??= edgeRoom(r, reach));
  // What its outlines part: 2 its own pixels, 3 where it reaches, 1 the rest.
  const parts = new Uint8Array(w * h);
  for (let k = 0; k < parts.length; k++) parts[k] = r.kind[k] === 1 ? 2 : reach[k] ? 3 : 1;
  const pg = boundaryGraph(parts, w, h);
  // Each loop's drawing, use by use, and points along each, made when first needed.
  const usesOf = new Map<number, { uses: ChainDrawing[]; along: RunPoint[][] }>();
  const drawingOf = (li: number) => {
    let d = usesOf.get(li);
    if (!d) {
      const uses = loops[li]!.map((u) => orient(drawn[u.chain]!, u.reversed));
      d = { uses, along: uses.map((x) => alongDrawing(x, 0.25)) };
      usesOf.set(li, d);
    }
    return d;
  };
  /** The place on the shape's drawing nearest a corner of its outline, on the loop given or any. */
  const placeOf = (p: Point, loop?: number): { loop: number; use: number; place: Place; p: Point } | null => {
    let at = (cornersAt.get(`${p.x},${p.y}`) ?? []).filter((c) => loop === undefined || c.loop === loop);
    // A corner of boundaries drawn as a point, as those between the junctions of a point where lines meet are (meetingPoints,
    // knots.ts): the nearest place on any use of its loop, which runs past the map's pixels there to the point.
    const anyUse = at.length > 0 && at.every((c) => drawnAsPoint(drawingOf(c.loop).uses[c.use]!));
    if (anyUse) at = [...new Set(at.map((c) => c.loop))].flatMap((li) => loops[li]!.map((_, ui) => ({ loop: li, use: ui })));
    let best: { loop: number; use: number; place: Place; p: Point } | null = null;
    let bestD = Infinity;
    for (const c of at) {
      const { along } = drawingOf(c.loop);
      const n = along.length;
      // The corner's use, or the one before where it is that use's first corner.
      for (const u of anyUse ? [c.use] : [c.use, (c.use + n - 1) % n]) {
        for (const q of along[u]!) {
          const d = dist(q.p, p);
          if (d < bestD) {
            bestD = d;
            best = { loop: c.loop, use: u, place: q.place, p: q.p };
          }
        }
      }
    }
    if (!best) return best;
    // Near an anchor point of its own outline, where the sliver of a curve between would lie along a straight run's line, at that point.
    const d = drawingOf(best.loop).uses[best.use]!;
    const seg = d.segs[best.place.seg]!.seg;
    const from = best.place.seg > 0 ? d.segs[best.place.seg - 1]!.seg.to : d.start;
    if (seg.kind === 'cubic') {
      const sliver = (t0: number, t1: number) => {
        let on = 0;
        for (let k = 0; k <= 8; k++) if (r.lines.some((l) => nearLine(pointOn(from, seg, t0 + ((t1 - t0) * k) / 8), l))) on++;
        return on >= LINE_SHARE * 9;
      };
      if (dist(best.p, from) < SNAP && sliver(0, best.place.t)) best = { ...best, place: { seg: best.place.seg, t: 0 }, p: from };
      else if (dist(best.p, seg.to) < SNAP && sliver(best.place.t, 1)) best = { ...best, place: { seg: best.place.seg, t: 1 }, p: seg.to };
    }
    // Within a piece under a pixel of an anchor point of its own outline, at that point: the piece would be a segment the measuring tools
    // read, so the new edge that meets the outline here meets it there, in the shape and in its continuations alike.
    if (best.place.t > 0 && best.place.t < 1) {
      const [head, tail] = splitSegment(from, seg, best.place.t);
      const toStart = underPixel(from, [head]);
      const toEnd = underPixel(best.p, [tail]);
      if (toStart && (!toEnd || approxLength(from, head) <= approxLength(best.p, tail))) best = { ...best, place: { seg: best.place.seg, t: 0 }, p: from };
      else if (toEnd) best = { ...best, place: { seg: best.place.seg, t: 1 }, p: seg.to };
    }
    return best;
  };
  /** Where a place lies along its loop's drawing, in segments from the loop's start. */
  const along = (x: PlaceAt) => x.place.seg + x.place.t + drawingOf(x.loop).uses.slice(0, x.use).reduce((m, d) => m + d.segs.length, 0);
  /** How far along their loop's drawing place y lies after place x, in segments: from none up to less than the whole loop. */
  const ahead = (x: PlaceAt, y: PlaceAt) => {
    const n = drawingOf(x.loop).uses.reduce((m, d) => m + d.segs.length, 0);
    return (((along(y) - along(x)) % n) + n) % n;
  };
  /**
   * Where the straight run's line that place x lies on starts (end false) or
   * ends (end true) on the shape's drawing, where that line draws a boundary
   * it shares with a shape above that hides it, and the outline may leave it
   * there: null where x lies on no such line, or at that end of it.
   */
  const runEnd = (x: PlaceAt, end: boolean): PlaceAt | null => {
    if (x.place.t === (end ? 1 : 0)) return null;
    const u = loops[x.loop]![x.use]!;
    const c = g.chains[u.chain]!;
    if (!covered(u.reversed ? c.right : c.left)) return null;
    const d = drawingOf(x.loop).uses[x.use]!;
    const s = d.segs[x.place.seg]!;
    if (s.seg.kind !== 'line' || s.line < 0) return null;
    const p = end ? s.seg.to : x.place.seg > 0 ? d.segs[x.place.seg - 1]!.seg.to : d.start;
    if (!offRuns(r, p) && !onSharedLine(r, g, drawn, covered, p)) return null;
    return { loop: x.loop, use: x.use, place: { seg: x.place.seg, t: end ? 1 : 0 }, p };
  };
  /** Legs with leg j's new edge leaving where the straight run's line it leaves starts (foldRunEnds); null where it may not. */
  const leaveAtRunEnd = (legs: Leg[], j: number): Leg[] | null => {
    const m = legs.length;
    const L = legs[j]!.b;
    const T = runEnd(L, false);
    if (!T) return null;
    // Back to the leg whose own outline the line starts on, past legs wholly on the line, whose edges lie along it.
    const span = ahead(T, L);
    let q = j;
    for (;;) {
      const leg = legs[q]!;
      if (leg.a.loop !== T.loop) return null;
      if (ahead(leg.a, T) <= ahead(leg.a, leg.b)) break;
      if (ahead(T, leg.a) > span) return null;
      q = (q + m - 1) % m;
      if (q === j || legs[q]!.bent || samplesAlong(legs[q]!.b.p, legs[q]!.edge).some(({ p }) => offLine(r, p, T.p, L.p))) return null;
    }
    // In one line to the edge's first point off the line's band and the straight runs, then on as the edge went.
    const edge = legs[j]!.edge;
    const x = samplesAlong(L.p, edge).find(({ p }) => offLine(r, p, T.p, L.p) && offRuns(r, p));
    if (!x) return null;
    const from = x.i > 0 ? edge[x.i - 1]!.to : L.p;
    const rest = x.t < 1 ? [splitSegment(from, edge[x.i]!, x.t)[1]] : [];
    const bent = withoutTiny(T.p, [{ kind: 'line', to: x.p }, ...rest, ...edge.slice(x.i + 1)]);
    if (underFault(r, T.p, bent, reach)) return null;
    // Legs j + 1 round to q, with q's ending where the line starts and taking the edge.
    return Array.from({ length: (q - j + m) % m || m }, (_, k) => {
      const i = (j + 1 + k) % m;
      return i === q ? { ...legs[q]!, b: T, edge: bent, bent: true } : legs[i]!;
    });
  };
  /** Legs with leg j's new edge meeting its own outline where the straight run's line it meets ends (foldRunEnds); null where it may not. */
  const meetAtRunEnd = (legs: Leg[], j: number): Leg[] | null => {
    const m = legs.length;
    const M = legs[(j + 1) % m]!.a;
    const T = runEnd(M, true);
    if (!T) return null;
    // On to the leg whose own outline the line ends on, past legs wholly on the line, whose edges lie along it.
    const span = ahead(M, T);
    let q = (j + 1) % m;
    for (;;) {
      const leg = legs[q]!;
      if (leg.a.loop !== T.loop) return null;
      if (ahead(leg.a, T) <= ahead(leg.a, leg.b)) break;
      if (q === j || ahead(M, leg.b) > span || leg.bent || samplesAlong(leg.b.p, leg.edge).some(({ p }) => offLine(r, p, M.p, T.p))) return null;
      q = (q + 1) % m;
    }
    // The edge as it went to its last point off the line's band and the straight runs, then in one line to where the line ends.
    const edge = legs[j]!.edge;
    const start = legs[j]!.b.p;
    const x = samplesAlong(start, edge).findLast(({ p }) => offLine(r, p, M.p, T.p) && offRuns(r, p));
    if (!x) return null;
    const from = x.i > 0 ? edge[x.i - 1]!.to : start;
    const head = x.t >= 1 ? [edge[x.i]!] : x.t > 0 ? [splitSegment(from, edge[x.i]!, x.t)[0]] : [];
    const bent = withoutTiny(start, [...edge.slice(0, x.i), ...head, { kind: 'line', to: T.p }]);
    if (underFault(r, start, bent, reach)) return null;
    // Legs q round to j, with q's starting where the line ends and j's taking the edge.
    return Array.from({ length: ((j - q + m) % m) + 1 }, (_, k) => {
      const i = (q + k) % m;
      let leg = legs[i]!;
      if (i === q) leg = { ...leg, a: T };
      if (i === j) leg = { ...leg, edge: bent, bent: true };
      return leg;
    });
  };
  /**
   * Its legs with each new edge that leaves its own outline partway along a
   * straight run's line it shares with a shape above, where its outline
   * between there and where that line starts runs along the line (each edge
   * there within the run's band), leaving where the line starts instead: in
   * one line to the edge's first point off the straight runs. Likewise each
   * that meets its own outline partway along such a line, meeting it where
   * the line ends. So it carries on under the shape above all along their
   * shared line: where the two shapes only touch, the renderer smooths each
   * edge apart and lets the background show between them. A leg is kept as
   * it was where underFault finds a fault in the new line.
   */
  const foldRunEnds = (legs: Leg[]): Leg[] => {
    for (let changed = true; changed; ) {
      changed = false;
      for (let j = 0; j < legs.length && !changed; j++) {
        const next = leaveAtRunEnd(legs, j) ?? meetAtRunEnd(legs, j);
        if (next) {
          legs = next;
          changed = true;
        }
      }
    }
    return legs;
  };
  const contours: Contour[] = [];
  // Each new edge, from where it leaves the shape's own outline to where it meets it again, and the edge after it on its outline; and the
  // loops its outlines run along anywhere.
  const edges: { from: PlaceAt; to: PlaceAt; segs: Segment[]; next: number }[] = [];
  const rimmed = new Set<number>();
  for (const kl of pg.outlines.get(1) ?? []) {
    // Run with what the shape covers on the right.
    const rev = [...kl].reverse().map((u) => ({ chain: u.chain, reversed: !u.reversed }));
    const stretches: { other: number; closed: boolean; pts: Point[] }[] = [];
    for (const u of rev) {
      const c = pg.chains[u.chain]!;
      const st = { other: u.reversed ? c.left : c.right, closed: c.closed, pts: cornersOf(c, u.reversed).map((p) => ({ x: p.x + x0, y: p.y + y0 })) };
      // Stretches of one kind that follow on, where reach or its own pixels touch only diagonally, are one.
      const last = stretches[stretches.length - 1];
      if (last && last.other === st.other && !st.closed) last.pts.push(...st.pts.slice(1));
      else stretches.push(st);
    }
    if (stretches.length > 1 && stretches[0]!.other === stretches[stretches.length - 1]!.other) {
      const last = stretches.pop()!;
      stretches[0]!.pts = [...last.pts, ...stretches[0]!.pts.slice(1)];
    }
    if (stretches.every((st) => st.other !== 2 && st.other !== 3)) continue;
    if (stretches.some((st) => st.other !== 2 && st.other !== 3)) return null;
    if (stretches.every((st) => st.other === 2)) {
      // Its own outline, as fitted.
      const first = placeOf(stretches[0]!.pts[0]!);
      if (!first) return null;
      const loop = loops[first.loop]!;
      if (stretches.reduce((m, st) => m + st.pts.length - (st.closed ? 0 : 1), 0) !== loop.reduce((m, u) => m + g.chains[u.chain]!.corners.length - (g.chains[u.chain]!.closed ? 0 : 1), 0)) return null;
      contours.push(assemble(loop, drawn));
      rimmed.add(first.loop);
      continue;
    }
    if (stretches.some((st) => st.closed)) return null;
    const n = stretches.length;
    const firstRim = stretches.findIndex((st) => st.other === 2);
    // Wholly under the shapes above: a hole of what it covers that its own outline nowhere bounds.
    if (firstRim < 0) return null;
    // Where each stretch along its own outline starts and ends on its drawing. One whose drawing is under a pixel would be a segment the
    // measuring tools read: the new edge before it meets the outline where it ends instead, in the shape and in its continuations alike.
    const rims = new Map<number, { a: PlaceAt; b: PlaceAt }>();
    for (let i = 0; i < n; i++) {
      const st = stretches[i]!;
      if (st.other === 2) {
        const a = placeOf(st.pts[0]!);
        const b = a && placeOf(st.pts[st.pts.length - 1]!, a.loop);
        if (!a || !b) return null;
        const own = drawnBetween(drawingOf(a.loop).uses, a, b).map((d) => d.seg);
        rims.set(i, own.length && underPixel(a.p, own) ? { a: b, b } : { a, b });
      }
    }
    // Its legs, from the first stretch along its own outline. Stretches along its own outline and new edges alternate.
    let legs: Leg[] = [];
    for (let k = 0; k < n; k += 2) {
      const i = (firstRim + k) % n;
      const rim = rims.get(i);
      const st = stretches[(i + 1) % n]!;
      const meets = rims.get((i + 2) % n)?.a;
      if (!rim || st.other !== 3 || !meets) return null;
      const { a, b } = rim;
      // Its pieces under a pixel folded into it, where the continuations draw it too.
      legs.push({ a, b, edge: withoutTiny(b.p, regionEdge(r, st.pts, reach, inside, b.p, meets.p)), bent: false });
    }
    const firstMeets = legs[0]!.a;
    legs = foldRunEnds(legs);
    // Judged on the legs as foldRunEnds leaves them, where they are drawn: an edge that would fault, or end where no line draws on
    // across, only at an end foldRunEnds moves or a leg it drops, is drawn as one region all the same. Where it meets its own outline
    // (but where the first leg meets it) or leaves it on a straight run, the shape above's line draws on across it; and no new edge
    // has a fault (underFault).
    for (const { a, b, edge } of legs) {
      if (a !== firstMeets && !offRuns(r, a.p) && !onSharedLine(r, g, drawn, covered, a.p)) return null;
      if (!offRuns(r, b.p) && !onSharedLine(r, g, drawn, covered, b.p)) return null;
      if (underFault(r, b.p, edge, reach)) return null;
    }
    const pieces: Drawn[] = [];
    const firstEdge = edges.length;
    legs.forEach(({ a, b, edge }, k) => {
      pieces.push(...drawnBetween(drawingOf(a.loop).uses, a, b));
      rimmed.add(a.loop);
      pieces.push(...edge.map((seg) => ({ seg, line: -1 })));
      edges.push({ from: b, to: legs[(k + 1) % legs.length]!.a, segs: edge, next: edges.length + 1 });
    });
    edges[edges.length - 1]!.next = firstEdge;
    const contour = assembleDrawn([{ start: legs[0]!.a.p, segs: pieces }]);
    if (crossesItself(contour.start, contour.segments)) return null;
    contours.push(contour);
  }
  if (!contours.length) return null;
  // What it gains on its own: what it covers, less its own outlines. Where its outlines follow its own, neither is drawn here, so
  // nothing of it lies along an edge that shows: each new edge, then back along its own outline, under the shapes above, to where
  // the edge before it on that loop left it.
  const pieces: Contour[] = [];
  const done = new Set<number>();
  for (let e0 = 0; e0 < edges.length; e0++) {
    const start = edges[e0]!.from.p;
    const segs: Segment[] = [];
    let e = e0;
    while (!done.has(e)) {
      done.add(e);
      const { to, segs: edge } = edges[e]!;
      segs.push(...edge);
      const { uses } = drawingOf(to.loop);
      const n = uses.reduce((m, d) => m + d.segs.length, 0);
      let back = -1;
      let backBy = Infinity;
      edges.forEach((x, k) => {
        if (x.from.loop !== to.loop) return;
        // The edge after it, where the stretch of its own outline between them is of no length (rims), lies ahead of it: back the whole loop.
        const by = (((along(to) - along(x.from)) % n) + n) % n || (k === edges[e]!.next ? n : 0);
        if (by < backBy) [back, backBy] = [k, by];
      });
      if (back < 0) return null;
      const from = edges[back]!.from;
      if (backBy > 1e-9) segs.push(...orient({ start: from.p, segs: drawnBetween(uses, from, to, backBy === n) }, true).segs.map((d) => d.seg));
      if (dist(segs[segs.length - 1]!.to, from.p) > 1e-9) segs.push({ kind: 'line', to: from.p });
      e = back;
    }
    // Each edge is on one piece: a walk from one already drawn draws nothing; one that ends on another piece's edge can't be drawn.
    if (segs.length && e !== e0) return null;
    if (segs.length) pieces.push({ start, segments: segs, closed: true });
  }
  // A loop of its own its outlines nowhere run along, a hole it fills or a part of it wholly under the shapes above, bounds what it gains, run the other way.
  loops.forEach((loop, li) => {
    if (rimmed.has(li)) return;
    const c = assemble(loop, drawn);
    pieces.push({ start: c.start, segments: reverseContour(c), closed: true });
  });
  return { contours, pieces };
}

/** Whether a drawing is of no length: a boundary drawn as a point. */
function drawnAsPoint(d: ChainDrawing): boolean {
  return d.segs.every((x) => dist(x.seg.to, d.start) < 1e-9);
}

/**
 * Whether point p lies on a line of a straight run that a boundary the shape
 * shares with a shape above draws, away from that line's ends: the shape
 * above draws the run on across p, so an outline leaving the run there only
 * touches it, as a corner does.
 */
function onSharedLine(r: Reach, g: BoundaryGraph, drawn: ChainDrawing[], covered: (other: number) => boolean, p: Point): boolean {
  for (let c = 0; c < g.chains.length; c++) {
    const ch = g.chains[c]!;
    const shared = (ch.left === r.label && covered(ch.right)) || (ch.right === r.label && covered(ch.left));
    if (!shared) continue;
    let at = drawn[c]!.start;
    for (const x of drawn[c]!.segs) {
      if (x.seg.kind === 'line' && x.line >= 0 && toSegment(p, at, x.seg.to) < 0.5 && dist(p, at) > STACK.LINE_BAND && dist(p, x.seg.to) > STACK.LINE_BAND) return true;
      at = x.seg.to;
    }
  }
  return false;
}

/**
 * A new edge of what a shape covers, under the shapes above, from p0 to p1,
 * along the pixel edges `pts` between where it may reach (on their right)
 * and where not: lines from corner to corner of those pixel edges, each as
 * long as it may be, that pass on the side where it reaches of every corner
 * they skip, no further than HOLE_SLACK from it, over pixels of the shapes
 * above; a corner where it would turn back sharply is skipped where it may
 * be. So it lies where the shape may reach, but within ENDS of its ends.
 * Where curves in the same room take fewer segments (regionCurves), those:
 * where how far it may reach steps from pixel to pixel along a curve, the
 * lines follow each step that bends away from them. Where curves from end to
 * end can't be drawn so, as where how far it may reach turns a corner near
 * an end, its first and last lines with curves between. regionStack checks
 * it for faults (underFault) once foldRunEnds has moved its ends.
 */
function regionEdge(r: Reach, pts: Point[], reach: Uint8Array, inside: () => (q: Point) => number, p0: Point, p1: Point): Segment[] {
  const V = [p0, ...pts.slice(1, -1), p1];
  const lineOk = (a: Point, b: Point, i: number, j: number) => {
    const len = dist(a, b);
    if (len < 1e-9) return false;
    for (let k = i + 1; k < j; k++) {
      const m = V[k]!;
      const across = ((b.x - a.x) * (m.y - a.y) - (b.y - a.y) * (m.x - a.x)) / len;
      // The corner skipped lies on the line or on the side where it may not reach, within the slack.
      if (across > 1e-6 || -across > HOLE_SLACK) return false;
    }
    // Over pixels of the shapes above, where it reaches and clear of their fitted far edges, but where it leaves its own outline.
    const n = Math.max(1, Math.ceil(len / 0.5));
    for (let k = 1; k < n; k++) {
      const q = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n };
      if (dist(q, p0) < ENDS || dist(q, p1) < ENDS) continue;
      const x = Math.floor(q.x) - r.x0;
      const y = Math.floor(q.y) - r.y0;
      if (x < 0 || y < 0 || x >= r.w || y >= r.h) return false;
      const kk = y * r.w + x;
      if (r.kind[kk] !== 2 || (!reach[kk] && !onHiding(r, q)) || !clearOfEdges(r, q)) return false;
    }
    return true;
  };
  // The corners it runs through, by index: from each, the furthest it may reach in one line.
  const via: number[] = [0];
  let i = 0;
  while (i < V.length - 1) {
    let best = i + 1;
    for (let j = i + 2; j < V.length && j - best <= LOOKAHEAD; j++) if (lineOk(V[i]!, V[j]!, i, j)) best = j;
    via.push(best);
    i = best;
  }
  // A corner where it would turn back sharply, as a step a pixel wide can make it, is skipped where it may be.
  for (let changed = true; changed; ) {
    changed = false;
    for (let k = 1; k + 1 < via.length; k++) {
      const a = V[via[k - 1]!]!;
      const b = V[via[k]!]!;
      const c = V[via[k + 1]!]!;
      const u = unit({ x: b.x - a.x, y: b.y - a.y });
      const v = unit({ x: c.x - b.x, y: c.y - b.y });
      if (u.x * v.x + u.y * v.y > Math.cos(SHARP_TURN)) continue;
      if (lineOk(a, c, via[k - 1]!, via[k + 1]!)) {
        via.splice(k, 1);
        changed = true;
        break;
      }
      // Else through another corner between, where it turns least.
      let best = -1;
      let bestCos = u.x * v.x + u.y * v.y;
      for (let m = via[k - 1]! + 1; m < via[k + 1]!; m++) {
        if (m === via[k]) continue;
        const q = V[m]!;
        const u2 = unit({ x: q.x - a.x, y: q.y - a.y });
        const v2 = unit({ x: c.x - q.x, y: c.y - q.y });
        const cos = u2.x * v2.x + u2.y * v2.y;
        if (cos > bestCos && lineOk(a, q, via[k - 1]!, m) && lineOk(q, c, m, via[k + 1]!)) {
          best = m;
          bestCos = cos;
        }
      }
      if (best >= 0) {
        via[k] = best;
        changed = true;
        break;
      }
    }
  }
  const lines = via.slice(1).map((k) => ({ kind: 'line' as const, to: V[k]! }));
  if (lines.length < 2) return lines;
  return regionCurves(r, V, reach, inside(), lines.length) ?? (via.length > 3 && via[1]! < via[via.length - 2]! ? regionCurves(r, V, reach, inside(), lines.length, via[1]!, via[via.length - 2]!) : null) ?? lines;
}

/**
 * Label px a new edge drawn in curves aims inside the pixel edges of where
 * the shape may reach, and at first may be drawn either side of that. The
 * further in, the fewer curves it takes, but where a hard limit sets how far
 * it reaches, the more background shows at 16 px (STACK.BAND); half a pixel
 * in, it follows each step of those edges. 0.75 is a guess between the two.
 */
const CURVE_AIM = 0.75;

/** Label px either side of a point along a new edge's pixel edges over which their direction there is read: a guess, a few pixels' steps. */
const TANGENT_SPAN = 4;

/** Pixel edges either side of a point along them that regionCurves reads exact distances to: each is at least a pixel long, so these reach twice CURVE_AIM + HOLE_SLACK along them; edgeRoom reads any further. */
const EDGE_WINDOW = Math.ceil(2 * (CURVE_AIM + HOLE_SLACK)) + 2;

/** Label px: how near a fault of a new edge drawn in curves its aims are drawn closer, and how close at most. Both guesses. */
const FAULT_NEAR = 4;
const FAULT_TOL = 0.1;

/** Samples along a new edge drawn in curves, EDGE_STEP apart, either side of the last corner's nearest that curveFaults looks for the next corner's in: 100 px. */
const CORNER_WINDOW = 400;

/**
 * A new edge of what a shape covers as regionEdge's, from V's first point to
 * its last along the pixel edges V between: from V's point `from` to its
 * point `to` in the fewest curves (fitGap) that lie in the same room as its
 * lines, over pixels of the shapes above where it may reach, with every
 * corner they pass on the side where it may not reach, no further than
 * HOLE_SLACK from it; and in a line from its first point to `from`, and from
 * `to` to its last. The curves aim CURVE_AIM inside where it may reach, read
 * off how far each point lies from where it may not run (`inside`, edgeRoom;
 * exactly from the pixel edges V near it), and run within
 * CURVE_AIM of that (or of how far it lies, where less); where the edge
 * faults (curveFaults), within half as much there, and so on to FAULT_TOL.
 * They aim nowhere within END_FREE of `from` and `to`, nor where no point on
 * the way in has room. Null where it can't be drawn so in fewer than `most`
 * segments.
 */
function regionCurves(r: Reach, V: Point[], reach: Uint8Array, inside: (q: Point) => number, most: number, from = 0, to = V.length - 1): Segment[] | null {
  const n = V.length;
  const p0 = V[from]!;
  const p1 = V[to]!;
  const cum = [0];
  for (let k = 1; k < n; k++) cum.push(cum[k - 1]! + dist(V[k - 1]!, V[k]!));
  const total = cum[n - 1]!;
  /** The point s px along the pixel edges. */
  let seg = 0;
  const at = (s: number): Point => {
    const x = Math.min(Math.max(s, 0), total);
    while (seg > 0 && cum[seg]! > x) seg--;
    while (seg < n - 2 && cum[seg + 1]! < x) seg++;
    const len = cum[seg + 1]! - cum[seg]!;
    const t = len > 0 ? (x - cum[seg]!) / len : 0;
    return { x: V[seg]!.x + (V[seg + 1]!.x - V[seg]!.x) * t, y: V[seg]!.y + (V[seg + 1]!.y - V[seg]!.y) * t };
  };
  /** The mean of the points within TANGENT_SPAN of s px along them. */
  const mean = (s: number): Point => {
    let x = 0;
    let y = 0;
    let c = 0;
    for (let d = -TANGENT_SPAN; d <= TANGENT_SPAN; d += 0.5) {
      const q = at(s + d);
      x += q.x;
      y += q.y;
      c++;
    }
    return { x: x / c, y: y / c };
  };
  // Each px along, inward from the pixel edges: the first point that far inside, or where it has the most room.
  const aims: Point[] = [];
  const tols: number[] = [];
  for (let s = cum[from]! + END_FREE; s <= cum[to]! - END_FREE; s++) {
    const a = mean(s - 1);
    const b = mean(s + 1);
    const u = unit({ x: b.x - a.x, y: b.y - a.y });
    const c = at(s);
    // How far a point lies from these pixel edges, near this one: exactly, where `inside` reads it off pixel centres.
    const near = seg;
    const fromEdges = (q: Point) => {
      let d = Infinity;
      for (let i = Math.max(0, near - EDGE_WINDOW); i < Math.min(n - 1, near + EDGE_WINDOW); i++) d = Math.min(d, toSegment(q, V[i]!, V[i + 1]!));
      return d;
    };
    const deep = CURVE_AIM;
    let most = -Infinity;
    let mostAt = 0;
    for (let t = 0; t < deep + HOLE_SLACK; t += 0.1) {
      const q = { x: c.x - u.y * t, y: c.y + u.x * t };
      const g = Math.min(inside(q), fromEdges(q));
      if (g > most) [most, mostAt] = [g, t];
      if (g >= deep) break;
    }
    if (most > 0) {
      aims.push({ x: c.x - u.y * mostAt, y: c.y + u.x * mostAt });
      tols.push(Math.min(deep, most));
    }
  }
  if (aims.length < 2) return null;
  // Tolerances only shrink, to FAULT_TOL, so this ends.
  for (;;) {
    const segs: Segment[] = [...(from > 0 ? [{ kind: 'line' as const, to: p0 }] : []), ...fitGap(aims, tols, p0, p1, null, null), ...(to < n - 1 ? [{ kind: 'line' as const, to: V[n - 1]! }] : [])];
    // Drawing closer takes more curves, so once they take as many segments as its lines, they never take fewer.
    if (segs.length >= most) return null;
    const faults = curveFaults(r, V, segs, reach);
    if (!faults.length) return segs;
    let closer = false;
    aims.forEach((q, k) => {
      if (tols[k]! > FAULT_TOL && faults.some((f) => dist(q, f) < FAULT_NEAR)) {
        tols[k] = Math.max(FAULT_TOL, tols[k]! / 2);
        closer = true;
      }
    });
    if (!closer) return null;
  }
}

/**
 * How far a point lies inside where a shape's new edges may run, over
 * pixels of the shapes above where it may reach (`reach`), read off pixel
 * centres less half a pixel: none outside.
 */
function edgeRoom(r: Reach, reach: Uint8Array): (q: Point) => number {
  const not = new Uint8Array(r.w * r.h);
  for (let k = 0; k < not.length; k++) not[k] = r.kind[k] === 2 && reach[k] ? 0 : 1;
  const d2 = squaredDistance(not, r.w, r.h);
  const D = (x: number, y: number) => (x < 0 || y < 0 || x >= r.w || y >= r.h ? 0 : Math.sqrt(d2[y * r.w + x]!));
  return (q) => {
    const fx = q.x - r.x0 - 0.5;
    const fy = q.y - r.y0 - 0.5;
    const x = Math.floor(fx);
    const y = Math.floor(fy);
    const tx = fx - x;
    const ty = fy - y;
    return (D(x, y) * (1 - tx) + D(x + 1, y) * tx) * (1 - ty) + (D(x, y + 1) * (1 - tx) + D(x + 1, y + 1) * tx) * ty - 0.5;
  };
}

/**
 * Where a new edge drawn in curves from V's first point to its last fails:
 * underFault's first fault; a curve lying along a straight run's line, which
 * the measuring tools would read as drawing the run; and each corner of the
 * pixel edges V it passes, beyond ENDS of its ends, on the side where the
 * shape may reach, or further than HOLE_SLACK from it.
 */
function curveFaults(r: Reach, V: Point[], segs: Segment[], reach: Uint8Array): Point[] {
  const n = V.length;
  const p0 = V[0]!;
  const p1 = V[n - 1]!;
  const out: Point[] = [];
  const under = underFault(r, p0, segs, reach);
  if (under) out.push(under);
  let from = p0;
  for (const s of segs) {
    if (s.kind === 'cubic') {
      const pts = samplesAlong(from, [s]).map((q) => q.p);
      if (r.lines.some((l) => pts.filter((p) => nearLine(p, l)).length >= LINE_SHARE * pts.length)) out.push(pointOn(from, s, 0.5));
    }
    from = s.to;
  }
  const qs = samplesAlong(p0, segs).map((q) => q.p);
  // The samples nearest each corner, in order: the corners and the samples run the same way, so a window round the last's suffices.
  let j = 0;
  for (let k = 1; k < n - 1; k++) {
    const m = V[k]!;
    if (dist(m, p0) < ENDS || dist(m, p1) < ENDS) continue;
    let best = j;
    let bestD = Infinity;
    for (let i = Math.max(0, j - CORNER_WINDOW); i < Math.min(qs.length, j + CORNER_WINDOW); i++) {
      const d = dist(qs[i]!, m);
      if (d < bestD) [best, bestD] = [i, d];
    }
    j = best;
    const q = qs[best]!;
    const a = qs[Math.max(0, best - 1)]!;
    const b = qs[Math.min(qs.length - 1, best + 1)]!;
    const across = ((b.x - a.x) * (m.y - q.y) - (b.y - a.y) * (m.x - q.x)) / Math.max(1e-9, dist(a, b));
    if (bestD > HOLE_SLACK || across > 1e-6) out.push(m);
  }
  return out;
}

/**
 * Leaves out of `reach` each pixel that, with its own pixels counted in, has
 * no 2 × 2 block of them round it: spurs and threads a pixel wide. What that
 * cuts off from the shape's own pixels goes too.
 */
function openReach(r: Reach, reach: Uint8Array): void {
  const { w, h } = r;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && (reach[y * w + x] === 1 || r.kind[y * w + x] === 1);
  const drop: number[] = [];
  for (let k = 0; k < reach.length; k++) {
    if (!reach[k]) continue;
    const x = k % w;
    const y = (k - x) / w;
    let block = false;
    for (const [dx, dy] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
      if (on(x + dx!, y + dy!) && on(x + dx! + 1, y + dy!) && on(x + dx!, y + dy! + 1) && on(x + dx! + 1, y + dy! + 1)) {
        block = true;
        break;
      }
    }
    if (!block) drop.push(k);
  }
  if (!drop.length) return;
  for (const k of drop) reach[k] = 0;
  keepConnected(r, reach);
}

/** Leaves out of `reach` what no longer connects to shape `r.label`'s own pixels, edge to edge. */
function keepConnected(r: Reach, reach: Uint8Array): void {
  const { w, h } = r;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let k = 0; k < reach.length; k++) {
    if (!reach[k]) continue;
    const x = k % w;
    const y = (k - x) / w;
    if ((x > 0 && r.kind[k - 1] === 1) || (x + 1 < w && r.kind[k + 1] === 1) || (y > 0 && r.kind[k - w] === 1) || (y + 1 < h && r.kind[k + w] === 1)) {
      seen[k] = 1;
      stack.push(k);
    }
  }
  while (stack.length) {
    const k = stack.pop()!;
    const x = k % w;
    const y = (k - x) / w;
    for (const j of [x > 0 ? k - 1 : -1, x + 1 < w ? k + 1 : -1, y > 0 ? k - w : -1, y + 1 < h ? k + w : -1]) {
      if (j < 0 || seen[j] || !reach[j]) continue;
      seen[j] = 1;
      stack.push(j);
    }
  }
  for (let k = 0; k < reach.length; k++) if (reach[k] && !seen[k]) reach[k] = 0;
}
