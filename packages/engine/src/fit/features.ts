// Features: #1's straight runs, whole circles and circles' round parts, which
// fitting must draw as one line and as arcs of one circle (the real-geometry check).
import { LabelContractError, frameFromLabels, labelsOnFrame, type Frame } from '../measure/frame.ts';
import {
  CIRCLE,
  STRAIGHT_RUN,
  along,
  circleBins,
  fitCircle as outlineFit,
  fitLine as fitOutlineLine,
  flatEnough,
  intoPart,
  nearOwnLine,
  outlineCircle,
  roundParts,
  roundSeed,
  straightRuns,
  traceOutlines,
  type Circle as OutlineCircle,
  type Line as OutlineLine,
  type RoundPart,
} from '../measure/outline.ts';
import { REAL_GEOMETRY, sameRun } from '../measure/real-geometry.ts';
import type { LabelLayer, Point } from '../model/types.ts';
import { fitCircle, fitLine, lineAlong, lineOffset, unit, type Line } from './curves.ts';
import type { BoundaryGraph, ChainUse } from './graph.ts';
import { corners, touchedCircle } from './knots.ts';
import type { OriginalEdges } from './original.ts';
import { DEG, FIT, angleBetween } from './params.ts';
import type { ChainWork, Feature, Ref } from './work.ts';

/** A shape's outline as samples in order, each with the chain sample it is. */
function loopSamples(loop: ChainUse[], work: ChainWork[]): { pts: Point[]; refs: Ref[] } {
  const pts: Point[] = [];
  const refs: Ref[] = [];
  for (const u of loop) {
    const s = work[u.chain]!.samples;
    const n = s.length;
    for (let i = 0; i < n; i++) {
      const k = u.reversed ? n - 1 - i : i;
      pts.push(s[k]!);
      refs.push({ chain: u.chain, k });
    }
  }
  return { pts, refs };
}

/** The indexes of the longest stretch of `on` round a closed outline, in order; null when it is all on or all off. */
function longestOn(on: boolean[]): number[] | null {
  const n = on.length;
  const start = on.findIndex((v) => !v);
  if (start < 0) return null;
  let best: number[] | null = null;
  let i = 0;
  while (i < n) {
    if (on[(start + i) % n]) {
      let j = i;
      while (j + 1 < n && on[(start + j + 1) % n]) j++;
      if (!best || j - i + 1 > best.length) best = Array.from({ length: j - i + 1 }, (_, k) => (start + i + k) % n);
      i = j + 1;
    } else i++;
  }
  return best;
}

/** The least-squares line through the points, those within `margin` of either end (along it) aside. */
function coreLine(pts: Point[], margin: number): Line {
  const L = fitLine(pts);
  const t = pts.map((p) => lineAlong(L, p));
  const lo = Math.min(...t) + margin;
  const hi = Math.max(...t) - margin;
  const core = pts.filter((_, i) => t[i]! >= lo && t[i]! <= hi);
  return core.length >= 2 ? fitLine(core) : L;
}

/**
 * #1's circle rule with its tolerance half a pixel wider. The map's outline
 * steps from pixel to pixel, lying up to half a pixel off the edge it follows
 * (REAL_GEOMETRY.OUTLINE_STEP), so an edge within #1's 2 px of a circle can lie
 * up to 2.5 px off it on the map, where the check finds no circle; a search
 * along the original's own edges finds it. A whole outline so is a circle. A
 * round part is a stretch of an outline, and with the tolerance wider, a
 * stretch of curves meant as no circle can read as one, as the orbit's
 * letter stroke ends do, a slanted cut with a rounded corner: a round part so
 * is one only where the original's own edges along it lie within #1's 2 px
 * of one circle (onOriginal).
 */
const NEAR_CIRCLE = { ...CIRCLE, TOLERANCE: CIRCLE.TOLERANCE + REAL_GEOMETRY.OUTLINE_STEP };

/**
 * Whether the original's own hard edges (`edges`, on the frame) bear out a
 * round part found within NEAR_CIRCLE: those within its way round and
 * NEAR_CIRCLE's tolerance and a pixel more of its circle lie within #1's
 * 2 px of the circle fitted to them, and fill at least CIRCLE.MIN_COVERAGE
 * of its way round, in circleBins' bins.
 */
function onOriginal(part: RoundPart, edges: readonly Point[]): boolean {
  const turn = Math.abs(part.turn);
  const on = edges.filter((p) => Math.abs(Math.hypot(p.x - part.cx, p.y - part.cy) - part.r) <= NEAR_CIRCLE.TOLERANCE + 1 && intoPart(part, Math.atan2(p.y - part.cy, p.x - part.cx)) <= turn);
  if (on.length < roundSeed(CIRCLE) || outlineFit(on).max > CIRCLE.TOLERANCE) return false;
  const bins = Math.max(1, Math.round((circleBins(part.r) * turn) / (2 * Math.PI)));
  const filled = new Uint8Array(bins);
  for (const p of on) filled[Math.min(bins - 1, Math.floor((intoPart(part, Math.atan2(p.y - part.cy, p.x - part.cx)) / turn) * bins))] = 1;
  return filled.reduce((n, v) => n + v, 0) >= CIRCLE.MIN_COVERAGE * bins;
}

/**
 * #1's straight runs, whole circles and circles' round parts, found on the
 * measuring frame exactly as the measuring tools find them (#1 sets their
 * sizes at the 1024 scale); the whole circles the map's pixel step hides
 * from that search (NEAR_CIRCLE), and the round parts it hides that the
 * original image's own edges (`original`) bear out (onOriginal); and the other straight stretches that
 * run from a corner (straightFromCorners), each matched to the stretch of its
 * shape's outline it lies along; each sample's feature goes in its chain's
 * `owner`.
 */
export function findFeatures(g: BoundaryGraph, work: ChainWork[], layer: LabelLayer, original?: OriginalEdges): Feature[] {
  // A map coarser than the label contract has no measuring frame, so no runs
  // or circles of #1's to keep; separation never makes one.
  let frame: Frame;
  try {
    frame = frameFromLabels(layer);
  } catch (e) {
    if (e instanceof LabelContractError) return [];
    throw e;
  }
  const frameLabels = labelsOnFrame(frame, layer);
  const sx = layer.bounds.width / layer.width;
  const sy = layer.bounds.height / layer.height;
  const toFrame = (p: Point): Point => ({ x: (layer.bounds.x + p.x * sx - frame.originX) * frame.scale, y: (layer.bounds.y + p.y * sy - frame.originY) * frame.scale });
  const fromFrame = (p: Point): Point => ({ x: (p.x / frame.scale + frame.originX - layer.bounds.x) / sx, y: (p.y / frame.scale + frame.originY - layer.bounds.y) / sy });
  const features: Feature[] = [];
  const members: Ref[][] = [];
  // Two runs that overlap and lie in line (one edge seen from the shapes
  // either side of it, or one shape's straight edge carrying on another's)
  // become one line, which draws both, where `join` allows; otherwise the
  // later keeps the longest stretch left free.
  const add = (F: Feature, refs: Ref[], join = true) => {
    if (F.kind === 'line' && join) {
      const others = new Set(refs.map((r) => work[r.chain]!.owner[r.k]!).filter((o) => o >= 0 && features[o]!.kind === 'line'));
      for (const o of others) {
        const G = features[o]!;
        if (angleBetween({ x: G.line!.dx, y: G.line!.dy }, { x: F.line!.dx, y: F.line!.dy }) > 2 * DEG && angleBetween({ x: G.line!.dx, y: G.line!.dy }, { x: -F.line!.dx, y: -F.line!.dy }) > 2 * DEG) continue;
        const union = [...members[o]!, ...refs.filter((r) => work[r.chain]!.owner[r.k]! < 0)];
        const L = fitLine(union.map((r) => work[r.chain]!.samples[r.k]!));
        if (!union.every((r) => Math.abs(lineOffset(L, work[r.chain]!.samples[r.k]!)) <= STRAIGHT_RUN.TOLERANCE + 0.5)) continue;
        for (const r of union) work[r.chain]!.owner[r.k] = o;
        members[o] = union;
        G.line = L;
        return;
      }
    }
    // The longest stretch of the run's samples no other feature holds; where
    // that is too short, a sample another run's line holds within RUN_CORE of
    // that line's end is free for this one too: there it is the corner the two
    // runs meet at, such as where one shape's point touches another's straight
    // edge, and would otherwise cut this run in two.
    const ends = new Map<number, [number, number]>();
    const atEnd = (o: number, p: Point) => {
      const G = features[o]!;
      if (F.kind !== 'line' || G.kind !== 'line') return false;
      let e = ends.get(o);
      if (!e) {
        const ts = members[o]!.map((r) => lineAlong(G.line!, work[r.chain]!.samples[r.k]!));
        e = [Math.min(...ts), Math.max(...ts)];
        ends.set(o, e);
      }
      const t = lineAlong(G.line!, p);
      return t <= e[0] + FIT.RUN_CORE || t >= e[1] - FIT.RUN_CORE;
    };
    const longestFree = (isFree: (r: Ref) => boolean) => {
      let best: Ref[] = [];
      let cur: Ref[] = [];
      for (const r of refs) {
        if (isFree(r)) cur.push(r);
        else {
          if (cur.length > best.length) best = cur;
          cur = [];
        }
      }
      return cur.length > best.length ? cur : best;
    };
    let free = longestFree((r) => work[r.chain]!.owner[r.k]! < 0);
    if (free.length < refs.length * 0.8) {
      free = longestFree((r) => {
        const o = work[r.chain]!.owner[r.k]!;
        return o < 0 || atEnd(o, work[r.chain]!.samples[r.k]!);
      });
    }
    // Where a shape's straight side touches another shape's circle, the map
    // gives the two a boundary that lies within tolerance of both. A sample a
    // circle holds on such a boundary, which the run's line touches, is free
    // for the run to pass where the run holds samples of its own either side
    // of it, and stays the circle's: the boundary is the point they touch at
    // (touchPoints).
    const touching = new Set(F.kind === 'line' ? refs.filter((r) => touchedCircle(g, work, features, F.line!, r) >= 0) : []);
    if (free.length < refs.length * 0.8 && touching.size) {
      const passing = longestFree((r) => {
        const o = work[r.chain]!.owner[r.k]!;
        return o < 0 || atEnd(o, work[r.chain]!.samples[r.k]!) || touching.has(r);
      });
      // Only where the side runs on past the stretch it touches the circle along, both ways.
      if (passing.length && !touching.has(passing[0]!) && !touching.has(passing[passing.length - 1]!)) free = passing;
    }
    if (free.length < refs.length * 0.8) return;
    const id = features.length;
    const held = free.filter((r) => !touching.has(r));
    features.push(F);
    members.push(held);
    const taken = new Set<number>();
    for (const r of held) {
      const o = work[r.chain]!.owner[r.k]!;
      if (o >= 0) taken.add(o);
      work[r.chain]!.owner[r.k] = id;
    }
    for (const o of taken) members[o] = members[o]!.filter((r) => work[r.chain]!.owner[r.k] === o);
  };

  // Every shape's own runs and circles: the measuring tools list a run two
  // shapes share once, and leave out a long run that a short one overlaps,
  // but each shape's outline draws all of its own.
  const runs: { line: OutlineLine; t0: number; t1: number; label: number }[] = [];
  // Each circle with the tolerance it was found within.
  const circles: (OutlineCircle & { label: number; tol: number })[] = [];
  const parts: (RoundPart & { label: number; tol: number })[] = [];
  let edges: Point[] | null = null;
  const mask = new Uint8Array(frame.width * frame.height);
  for (const label of [...g.outlines.keys()].sort((a, b) => a - b)) {
    for (let i = 0; i < mask.length; i++) mask[i] = frameLabels[i] === label ? 1 : 0;
    for (const outline of traceOutlines(mask, frame.width, frame.height)) {
      const c = outlineCircle(outline);
      if (c) circles.push({ ...c, label, tol: CIRCLE.TOLERANCE });
      else {
        const own = straightRuns(outline);
        // #1's round parts, as the check reads the outline; only where it finds none, a whole circle the map's step hides.
        const found = roundParts(outline, CIRCLE, own);
        const near = found.length ? null : outlineCircle(outline, NEAR_CIRCLE);
        if (near) circles.push({ ...near, label, tol: NEAR_CIRCLE.TOLERANCE });
        for (const part of found) parts.push({ ...part, label, tol: CIRCLE.TOLERANCE });
        // Where it finds neither, the round parts the map's step hides, that the original's own edges bear out.
        if (!found.length && !near && original) {
          for (const part of roundParts(outline, NEAR_CIRCLE, own)) if (onOriginal(part, (edges ??= original(frame)))) parts.push({ ...part, label, tol: NEAR_CIRCLE.TOLERANCE });
        }
        for (const run of own) runs.push({ line: run.line, t0: run.t0, t1: run.t1, label });
      }
    }
  }
  const loopsOf = new Map<number, { pts: Point[]; refs: Ref[]; onFrame: Point[] }[]>();
  const loopData = (label: number) => {
    let d = loopsOf.get(label);
    if (!d) {
      d = (g.outlines.get(label) ?? []).map((loop) => {
        const { pts, refs } = loopSamples(loop, work);
        return { pts, refs, onFrame: pts.map(toFrame) };
      });
      loopsOf.set(label, d);
    }
    return d;
  };
  for (const c of circles) {
    for (const { pts, refs, onFrame } of loopData(c.label)) {
      if (onFrame.every((p) => Math.abs(Math.hypot(p.x - c.cx, p.y - c.cy) - c.r) <= c.tol + 1)) {
        add({ kind: 'circle', line: null, circle: fitCircle(pts) }, refs);
        break;
      }
    }
  }
  // One run seen from the shapes either side of it, which the measuring tools
  // check once as the longer: the longer goes first, so it takes the stretch
  // whole and the shorter joins it. Otherwise runs keep their order.
  const ordered: typeof runs = [];
  const placed = new Set<number>();
  runs.forEach((r, i) => {
    if (placed.has(i)) return;
    const group = runs.flatMap((q, j) => (!placed.has(j) && (j === i || sameRun(r, q, REAL_GEOMETRY.BAND)) ? [j] : []));
    group.sort((a, b) => runs[b]!.t1 - runs[b]!.t0 - (runs[a]!.t1 - runs[a]!.t0));
    for (const j of group) {
      placed.add(j);
      ordered.push(runs[j]!);
    }
  });
  // Then the straight stretches that run from a corner which the measuring
  // tools' search passes over (straightFromCorners), longest first.
  const more: typeof runs = [];
  for (const label of [...g.outlines.keys()].sort((a, b) => a - b)) {
    for (const { pts, refs, onFrame } of loopData(label)) {
      const at = corners({ samples: pts, fade: Uint8Array.from(refs, (r) => work[r.chain]!.fade[r.k]!) }, true);
      for (const run of straightFromCorners(onFrame, at)) {
        if (!runs.some((q) => q.label === label && sameRun(q, run, REAL_GEOMETRY.BAND))) more.push({ ...run, label });
      }
    }
  }
  more.sort((a, b) => b.t1 - b.t0 - (a.t1 - a.t0));
  const extra = new Set(more);
  for (const r of [...ordered, ...more]) {
    let best: Ref[] = [];
    for (const { refs, onFrame } of loopData(r.label)) {
      const stretch = longestOn(
        onFrame.map((p) => {
          const t = (p.x - r.line.cx) * r.line.dx + (p.y - r.line.cy) * r.line.dy;
          const a = (p.x - r.line.cx) * r.line.nx + (p.y - r.line.cy) * r.line.ny;
          return Math.abs(a) <= STRAIGHT_RUN.TOLERANCE + 0.5 && t >= r.t0 - 1 && t <= r.t1 + 1;
        }),
      );
      if (stretch && stretch.length > best.length) best = stretch.map((k) => refs[k]!);
    }
    // The run's line fitted without the pixels its corners round, so long as
    // it stays near the run's own line (as the measuring tools fitted it).
    if (best.length >= 2) {
      const c = fromFrame({ x: r.line.cx, y: r.line.cy });
      const d = unit({ x: r.line.dx / sx, y: r.line.dy / sy });
      const own: Line = { cx: c.x, cy: c.y, dx: d.x, dy: d.y };
      const tight = coreLine(best.map((q) => work[q.chain]!.samples[q.k]!), FIT.RUN_CORE);
      const ends = [r.t0, r.t1].map((t) => fromFrame({ x: r.line.cx + r.line.dx * t, y: r.line.cy + r.line.dy * t }));
      const line = ends.every((e) => Math.abs(lineOffset(tight, e)) <= FIT.RUN_DRIFT) ? tight : own;
      // A stretch only the search from corners finds stays a line of its own:
      // joined to a run's line, it could carry that line on into a curve.
      add({ kind: 'line', line, circle: null }, best, !extra.has(r));
    }
  }
  // A round part: the longest stretch of its shape's outline on its circle,
  // within the way round the part goes (past that, a tangent running on from
  // it stays near the circle for a while, and is the next part's). After the
  // runs: where a run meets it at a slight angle, both hold the stretch where
  // the outline follows both, and a short run needs it more (placeKnots
  // then puts their join where the run's line meets the circle).
  for (const c of parts) {
    const within = (p: Point) => intoPart(c, Math.atan2(p.y - c.cy, p.x - c.cx)) <= Math.abs(c.turn);
    let best: Ref[] = [];
    for (const { refs, onFrame } of loopData(c.label)) {
      const stretch = longestOn(onFrame.map((p) => Math.abs(Math.hypot(p.x - c.cx, p.y - c.cy) - c.r) <= c.tol + 1 && within(p)));
      if (stretch && stretch.length > best.length) best = stretch.map((k) => refs[k]!);
    }
    if (best.length >= 8) add({ kind: 'circle', line: null, circle: fitCircle(best.map((r) => work[r.chain]!.samples[r.k]!)), part: true }, best);
  }
  return features;
}

/**
 * The stretches of a closed outline that run from its corners (`at`, indexes
 * into `pts`) and that #1's rule calls straight: at least MIN_LENGTH long,
 * within TOLERANCE of their line, bowing less than a circle of MIN_RADIUS
 * would. From each corner either way, as far as the outline stays within
 * tolerance, cut back to where it bows too much; the longest first, leaving
 * out any that is the same run as one kept (sameRun). Each side of a corner
 * is read from a few samples out, as sideTowards reads one, and both sides of
 * one corner count. The measuring tools' search (straightRuns)
 * goes on from where its last try ended, so it can pass a straight stretch
 * over: one before a curve that a try runs on into and is then too bowed, or
 * one a try starts partway along. Only a stretch from a corner is drawn as a
 * line, as a straight edge is: one that runs on into curves at both ends, such
 * as the middle of a wave's slope between a crest and a trough, or along a
 * curve that flattens out, is part of that curve, which #1's rule can find
 * straight there but a line would put points in.
 */
function straightFromCorners(pts: readonly Point[], at: readonly number[], o = STRAIGHT_RUN): { line: OutlineLine; t0: number; t1: number }[] {
  const n = pts.length;
  // The m + 1 points from k on, going `dir` (1 or -1) round the outline.
  const walk = (k: number, dir: number, m: number) => Array.from({ length: m + 1 }, (_, s) => pts[(((k + dir * s) % n) + n) % n]!);
  // How far the outline stays straight from sample s on, going `dir`.
  const reachFrom = (s: number, dir: number) => {
    const fits = (m: number) => nearOwnLine(walk(s, dir, m), o.TOLERANCE);
    // The furthest the outline stays within tolerance: doubling, then halving.
    let good = 1;
    while (good * 2 < n && fits(good * 2)) good *= 2;
    let bad = Math.min(good * 2, n);
    while (bad - good > 1) {
      const mid = (good + bad) >> 1;
      if (fits(mid)) good = mid;
      else bad = mid;
    }
    // Cut back to where it bows too much.
    if (!flatEnough(walk(s, dir, good), o.MIN_RADIUS)) {
      let lo = 1;
      let hi = good;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (flatEnough(walk(s, dir, mid), o.MIN_RADIUS)) lo = mid;
        else hi = mid;
      }
      good = lo;
    }
    return good;
  };
  // Each side of a corner read as sideTowards reads one: the map's pixels
  // round the corner off, and a stretch from the corner's own sample bends
  // there, so the shortest ones read as bowing. From FIT.TIP_SKIP samples out,
  // or a further TIP_SKIP at a time up to FIT.TIP_MAX_SKIP, the first that
  // runs on for FIT.TIP_MIN_EVIDENCE samples: from further out, a line can
  // turn to follow a gentle curve further on.
  const side = (k: number, dir: number) => {
    let s = k;
    let m = 0;
    for (let skip = FIT.TIP_SKIP; skip <= FIT.TIP_MAX_SKIP && m < FIT.TIP_MIN_EVIDENCE; skip += FIT.TIP_SKIP) {
      s = (((k + dir * skip) % n) + n) % n;
      m = reachFrom(s, dir);
    }
    return { s, m };
  };
  const sides = new Map(at.map((k) => [k, [side(k, 1), side(k, -1)] as const]));
  const sideOf = (k: number, dir: number) => sides.get(k)![dir > 0 ? 0 : 1];
  const found: { a: number; m: number; k: number }[] = [];
  for (const k of at) {
    for (const dir of [1, -1]) {
      const { s, m } = sideOf(k, dir);
      // As long as it runs from the corner.
      const [p, q] = [pts[k]!, walk(s, dir, m)[m]!];
      if (Math.hypot(q.x - p.x, q.y - p.y) >= o.MIN_LENGTH) found.push({ a: dir > 0 ? s : (((s - m) % n) + n) % n, m, k });
    }
  }
  found.sort((x, y) => y.m - x.m);
  // Each runs along its line from its corner: the samples rounding the corner off that lie on the line are its too.
  const stretches = found.map(({ a, m, k }) => {
    const seg = walk(a, 1, m);
    const line = fitOutlineLine(seg);
    const ts = [...seg, pts[k]!].map((p) => along(line, p));
    return { line, t0: Math.min(...ts), t1: Math.max(...ts) };
  });
  // One straight edge found from corners at both ends is one stretch. Two edges meeting at a corner that turns little each run a
  // few samples past it within tolerance, and both stay.
  const kept: typeof stretches = [];
  for (const x of stretches) if (!kept.some((y) => sameRun(x, y, REAL_GEOMETRY.BAND))) kept.push(x);
  return kept;
}
