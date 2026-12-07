// Straight runs and circles found along the original's own hard edges, by the
// rules real geometry uses on the shape-label map (#11, "What is scored"). The
// real-geometry check finds its runs and circles on v1's separation, so a run
// or circle separation lost would go unchecked; each one found here must also
// be found there.
import {
  CIRCLE,
  REAL_GEOMETRY,
  STRAIGHT_RUN,
  across,
  addCircle,
  along,
  checkFeatures,
  compositeOver,
  fitLine,
  hardEdges,
  imageToLab,
  outlineCircle,
  roundParts,
  straightRuns,
  type Color,
  type Frame,
  type ImageLayer,
  type LabelLayer,
  type Line,
  type LogoDocument,
  type MeasuredCircle,
  type Point,
  type RealGeometryReport,
} from '@logo-rewind/engine';

/** Chaining the detector's centre lines into lines. */
export const EDGE_FEATURES = {
  /** Points at each end of a line used for its direction where lines meet. */
  TANGENT_POINTS: 8,
  /** Degrees: two lines meeting at a junction carry on as one when their directions differ by less than this. */
  CARRY_ON: 20,
  /** Frame px: an open line whose ends are this close is closed. */
  CLOSE_GAP: 4,
};

/** A straight run found on the original, on the frame. */
export interface EdgeRun {
  line: Line;
  t0: number;
  t1: number;
  /** px: how far its middle stands off the line between its ends (StraightRun.bow). */
  bow: number;
  /** Its own curve, at its start, middle and end (StraightRun.curve). */
  curve: readonly [Point, Point, Point];
  from: Point;
  to: Point;
  length: number;
}

/** The original's straight runs and circles, on the frame. */
export interface EdgeFeatures {
  runs: EdgeRun[];
  /** Whole circles, and circles' round parts that run on into another part. */
  circles: MeasuredCircle[];
  /** The centre lines chained, as frame points, with whether each closes on itself. */
  lines: { pts: Point[]; closed: boolean }[];
}

/**
 * Pixel neighbours along a 1 px wide line: the four side neighbours, and a
 * corner neighbour only where no side neighbour already joins the two, so a
 * line turning a corner has no shortcut across it.
 */
function neighbours(on: Uint8Array, w: number, h: number, i: number): number[] {
  const x = i % w;
  const y = (i - x) / w;
  const set = (u: number, v: number) => u >= 0 && v >= 0 && u < w && v < h && on[v * w + u] === 1;
  const out: number[] = [];
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const) {
    if (set(x + dx, y + dy)) out.push((y + dy) * w + x + dx);
  }
  for (const [dx, dy] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const) {
    if (set(x + dx, y + dy) && !set(x + dx, y) && !set(x, y + dy)) out.push((y + dy) * w + x + dx);
  }
  return out;
}

/**
 * A 1 px wide line mask chained into pixel paths: each runs from a junction
 * or an end to the next, and a loop with neither is one closed path.
 */
export function chainPixels(on: Uint8Array, w: number, h: number): { path: number[]; closed: boolean }[] {
  const adj = new Map<number, number[]>();
  for (let i = 0; i < on.length; i++) if (on[i]) adj.set(i, neighbours(on, w, h, i));
  const seen = new Set<string>();
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const out: { path: number[]; closed: boolean }[] = [];
  const isNode = (i: number) => adj.get(i)!.length !== 2;
  const walk = (start: number, next: number) => {
    const path = [start, next];
    seen.add(key(start, next));
    let prev = start;
    let cur = next;
    while (!isNode(cur) && cur !== start) {
      const n = adj.get(cur)!.find((m) => m !== prev && !seen.has(key(cur, m)));
      if (n === undefined) break;
      seen.add(key(cur, n));
      path.push(n);
      prev = cur;
      cur = n;
    }
    return path;
  };
  for (const [i, ns] of adj) {
    if (!isNode(i)) continue;
    for (const m of ns) if (!seen.has(key(i, m))) out.push({ path: walk(i, m), closed: false });
  }
  // Loops with no junction: every pixel has two neighbours.
  for (const [i, ns] of adj) {
    if (isNode(i) || seen.has(key(i, ns[0]!))) continue;
    const path = walk(i, ns[0]!);
    if (path[path.length - 1] === i) path.pop();
    out.push({ path, closed: true });
  }
  return out;
}

interface End {
  line: number;
  /** 0: the line's start; 1: its end. */
  side: 0 | 1;
}

/** The direction a line leaves its end in, away from the end: from the end to a point a few along. */
function outward(pts: readonly Point[], side: 0 | 1): Point {
  const k = Math.min(EDGE_FEATURES.TANGENT_POINTS, pts.length - 1);
  const a = side === 0 ? pts[0]! : pts[pts.length - 1]!;
  const b = side === 0 ? pts[k]! : pts[pts.length - 1 - k]!;
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
}

/**
 * Lines that meet at a junction joined where one carries straight on into
 * another: a straight edge with another edge standing on it is one line, as
 * the map's outline along it is. Each end joins at most one other, the
 * straightest pair first.
 */
export function carryOn(lines: { pts: Point[]; closed: boolean; ends: [number, number] }[]): { pts: Point[]; closed: boolean }[] {
  const atNode = new Map<number, End[]>();
  lines.forEach((l, i) => {
    if (l.closed) return;
    for (const side of [0, 1] as const) {
      const node = l.ends[side];
      if (!atNode.has(node)) atNode.set(node, []);
      atNode.get(node)!.push({ line: i, side });
    }
  });
  const link = new Map<string, End>();
  const id = (e: End) => `${e.line}:${e.side}`;
  const straight = -Math.cos((EDGE_FEATURES.CARRY_ON * Math.PI) / 180);
  for (const ends of atNode.values()) {
    const pairs: { a: End; b: End; dot: number }[] = [];
    for (let i = 0; i < ends.length; i++) {
      for (let j = i + 1; j < ends.length; j++) {
        const a = ends[i]!;
        const b = ends[j]!;
        if (a.line === b.line && lines[a.line]!.pts.length < 3) continue;
        const da = outward(lines[a.line]!.pts, a.side);
        const db = outward(lines[b.line]!.pts, b.side);
        const dot = da.x * db.x + da.y * db.y;
        if (dot < straight) pairs.push({ a, b, dot });
      }
    }
    pairs.sort((p, q) => p.dot - q.dot);
    for (const { a, b } of pairs) {
      if (link.has(id(a)) || link.has(id(b))) continue;
      link.set(id(a), b);
      link.set(id(b), a);
    }
  }
  const used = new Set<number>();
  const out: { pts: Point[]; closed: boolean }[] = [];
  const follow = (first: End) => {
    const pts: Point[] = [];
    let at: End | undefined = first;
    let closed = false;
    while (at && !used.has(at.line)) {
      used.add(at.line);
      const l: Point[] = lines[at.line]!.pts;
      const seq = at.side === 0 ? l : [...l].reverse();
      // The junction pixel ends both lines: keep it once.
      pts.push(...(pts.length ? seq.slice(1) : seq));
      const other: End = { line: at.line, side: at.side === 0 ? 1 : 0 };
      at = link.get(id(other));
      if (at && at.line === first.line && at.side === first.side) closed = true;
    }
    if (closed) pts.pop();
    return { pts, closed };
  };
  lines.forEach((l, i) => {
    if (l.closed) {
      used.add(i);
      out.push({ pts: l.pts, closed: true });
    }
  });
  // Lines with a free end first, then what is left (loops through junctions).
  lines.forEach((_, i) => {
    for (const side of [0, 1] as const) {
      if (!used.has(i) && !link.has(id({ line: i, side }))) out.push(follow({ line: i, side }));
    }
  });
  lines.forEach((_, i) => {
    if (!used.has(i)) out.push(follow({ line: i, side: 0 }));
  });
  return out;
}

/**
 * The original's hard-edge centre lines on the frame, chained: detected at
 * the original's own pixels over each backdrop it is measured on, each point
 * placed where the detector puts the edge across its pixel.
 */
export function edgeLines(f: Frame, original: ImageLayer, backgrounds: readonly Color[]): { pts: Point[]; closed: boolean }[] {
  const img = original.image;
  const { width: w, height: h } = img;
  const thin = new Uint8Array(w * h);
  const ox = new Float32Array(w * h);
  const oy = new Float32Array(w * h);
  for (const bg of backgrounds) {
    const e = hardEdges(imageToLab(compositeOver(img, bg)), w, h);
    for (let i = 0; i < w * h; i++) {
      if (e.thin[i] && !thin[i]) {
        thin[i] = 1;
        ox[i] = e.offsetX[i]!;
        oy[i] = e.offsetY[i]!;
      }
    }
  }
  const sx = (f.scale * original.bounds.width) / w;
  const sy = (f.scale * original.bounds.height) / h;
  const tx = (original.bounds.x - f.originX) * f.scale;
  const ty = (original.bounds.y - f.originY) * f.scale;
  const at = (i: number): Point => {
    const x = i % w;
    const y = (i - x) / w;
    return { x: (x + 0.5 + ox[i]!) * sx + tx, y: (y + 0.5 + oy[i]!) * sy + ty };
  };
  const chained = chainPixels(thin, w, h).map(({ path, closed }) => ({
    pts: path.map(at),
    closed,
    ends: [path[0]!, path[path.length - 1]!] as [number, number],
  }));
  const inFrame = (p: Point) => p.x >= 0 && p.y >= 0 && p.x <= f.width && p.y <= f.height;
  return carryOn(chained)
    .filter((l) => l.pts.some(inFrame))
    .map((l) => {
      const a = l.pts[0]!;
      const b = l.pts[l.pts.length - 1]!;
      return { pts: l.pts, closed: l.closed || (l.pts.length > 8 && Math.hypot(a.x - b.x, a.y - b.y) <= EDGE_FEATURES.CLOSE_GAP) };
    });
}

/** Whether two runs are one: in line within `band` and 2°, overlapping by more than half the shorter (real geometry's rule). */
export function sameRun(a: { line: Line; t0: number; t1: number }, b: { line: Line; t0: number; t1: number }, band: number = REAL_GEOMETRY.BAND): boolean {
  const cos = Math.abs(a.line.dx * b.line.dx + a.line.dy * b.line.dy);
  if (cos < Math.cos((2 * Math.PI) / 180)) return false;
  if (Math.abs(across(a.line, { x: b.line.cx, y: b.line.cy })) > band) return false;
  const b0 = along(a.line, { x: b.line.cx + b.line.dx * b.t0, y: b.line.cy + b.line.dy * b.t0 });
  const b1 = along(a.line, { x: b.line.cx + b.line.dx * b.t1, y: b.line.cy + b.line.dy * b.t1 });
  const lo = Math.max(a.t0, Math.min(b0, b1));
  const hi = Math.min(a.t1, Math.max(b0, b1));
  return hi - lo > 0.5 * Math.min(a.t1 - a.t0, b.t1 - b.t0);
}

/** A run between two points, as a line with its extent. */
export function runBetween(from: Point, to: Point): { line: Line; t0: number; t1: number } {
  const line = fitLine([from, to]);
  const t0 = along(line, from);
  const t1 = along(line, to);
  return { line, t0: Math.min(t0, t1), t1: Math.max(t0, t1) };
}

/**
 * The straight runs and circles of the original's hard edges, by real
 * geometry's rules: runs on every line (an open one followed out and back,
 * so it reads as an outline), circles and round parts on lines that close.
 */
export function edgeFeatures(f: Frame, original: ImageLayer, backgrounds: readonly Color[]): EdgeFeatures {
  const lines = edgeLines(f, original, backgrounds);
  const runs: EdgeRun[] = [];
  const circles: MeasuredCircle[] = [];
  const band = REAL_GEOMETRY.BAND;
  for (const l of lines) {
    const outline = l.closed ? l.pts : [...l.pts, ...[...l.pts].reverse()];
    const own = straightRuns(outline, STRAIGHT_RUN);
    if (l.closed) {
      const c = outlineCircle(l.pts, CIRCLE);
      if (c) addCircle(circles, c, band);
      else for (const part of roundParts(l.pts, CIRCLE, own)) addCircle(circles, part, band);
    }
    for (const run of own) {
      const r = { line: run.line, t0: run.t0, t1: run.t1, bow: run.bow, curve: run.curve };
      const k = runs.findIndex((q) => sameRun(q, r, band));
      const at = (t: number): Point => ({ x: r.line.cx + r.line.dx * t, y: r.line.cy + r.line.dy * t });
      const edge: EdgeRun = { ...r, from: at(r.t0), to: at(r.t1), length: r.t1 - r.t0 };
      if (k < 0) runs.push(edge);
      else if (edge.length > runs[k]!.length) runs[k] = edge;
    }
  }
  return { runs, circles, lines };
}

/**
 * The original's runs and circles, each with whether the separation's
 * real-geometry check found it too, and, for one it didn't, whether the
 * result draws it with real geometry all the same (null when found).
 */
export interface EdgeFeatureMatch {
  runs: (EdgeRun & { found: boolean; drawn: boolean | null })[];
  circles: (MeasuredCircle & { found: boolean; drawn: boolean | null })[];
  /** Runs and circles the original has that the separation doesn't. */
  unfound: number;
  /** Of those, the ones the result doesn't draw with real geometry: gaps in the target. */
  missed: number;
}

/** Whether two circles are one: centres and radii within `band`. */
export function sameCircle(a: { cx: number; cy: number; r: number }, b: { cx: number; cy: number; r: number }, band: number = REAL_GEOMETRY.BAND): boolean {
  return Math.hypot(a.cx - b.cx, a.cy - b.cy) <= band && Math.abs(a.r - b.r) <= band;
}

/**
 * The original's runs and circles matched with those real geometry found on
 * the separation (`onMap`, its report on `result`). Each one the separation
 * lacks is checked on the result directly, with real geometry's own checks.
 */
export function matchFeatures(original: EdgeFeatures, onMap: RealGeometryReport, result: LogoDocument, labels: LabelLayer): EdgeFeatureMatch {
  const mapRuns = onMap.straightRuns.map((r) => runBetween(r.from, r.to));
  const runFound = original.runs.map((r) => mapRuns.some((m) => sameRun(r, m)));
  const circleFound = original.circles.map((c) => onMap.circles.some((m) => sameCircle(c, m)));
  const direct = checkFeatures(result, labels, {
    runs: original.runs.filter((_, i) => !runFound[i]),
    circles: original.circles.filter((_, i) => !circleFound[i]),
  });
  let r = 0;
  let c = 0;
  const runs = original.runs.map((run, i) => ({ ...run, found: runFound[i]!, drawn: runFound[i] ? null : direct.straightRuns[r++]!.pass }));
  const circles = original.circles.map((circle, i) => ({ ...circle, found: circleFound[i]!, drawn: circleFound[i] ? null : direct.circles[c++]!.pass }));
  const all = [...runs, ...circles];
  return { runs, circles, unfound: all.filter((f) => !f.found).length, missed: all.filter((f) => f.drawn === false).length };
}
