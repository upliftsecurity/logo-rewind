// Features: #1's straight runs and whole circles, which fitting must draw as
// one line and as arcs of one circle (the real-geometry check); a run that
// visibly bows, as one curve (#91).
import { LabelContractError, frameFromLabels, labelsOnFrame, type Frame } from '../measure/frame.ts';
import { CIRCLE, STRAIGHT_RUN, offCurve, outlineCircle, straightRuns, traceOutlines, type Circle as OutlineCircle, type Line as OutlineLine } from '../measure/outline.ts';
import { REAL_GEOMETRY, sameRun } from '../measure/real-geometry.ts';
import type { LabelLayer, Point } from '../model/types.ts';
import { fitCircle, fitLine, lineAlong, lineOffset, unit, type Line } from './curves.ts';
import type { BoundaryGraph, ChainUse } from './graph.ts';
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
 * #1's straight runs and whole circles, found on the measuring frame exactly
 * as the measuring tools find them (#1 sets their sizes at the 1024 scale),
 * each matched to the stretch of its shape's outline it lies along; each
 * sample's feature goes in its chain's `owner`.
 */
export function findFeatures(g: BoundaryGraph, work: ChainWork[], layer: LabelLayer): Feature[] {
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
  // become one line, which draws both; otherwise the later keeps the longest
  // stretch left free.
  const add = (F: Feature, refs: Ref[]) => {
    if (F.kind === 'line') {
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
    if (free.length < refs.length * 0.8) return;
    const id = features.length;
    features.push(F);
    members.push(free);
    const taken = new Set<number>();
    for (const r of free) {
      const o = work[r.chain]!.owner[r.k]!;
      if (o >= 0) taken.add(o);
      work[r.chain]!.owner[r.k] = id;
    }
    for (const o of taken) members[o] = members[o]!.filter((r) => work[r.chain]!.owner[r.k] === o);
  };

  // Every shape's own runs and circles: the measuring tools list a run two
  // shapes share once, and leave out a long run that a short one overlaps,
  // but each shape's outline draws all of its own.
  const runs: { line: OutlineLine; t0: number; t1: number; bow: number; curve: [Point, Point, Point]; label: number }[] = [];
  const circles: (OutlineCircle & { label: number })[] = [];
  const mask = new Uint8Array(frame.width * frame.height);
  for (const label of [...g.outlines.keys()].sort((a, b) => a - b)) {
    for (let i = 0; i < mask.length; i++) mask[i] = frameLabels[i] === label ? 1 : 0;
    for (const outline of traceOutlines(mask, frame.width, frame.height)) {
      const c = outlineCircle(outline);
      if (c) circles.push({ ...c, label });
      else for (const run of straightRuns(outline)) runs.push({ line: run.line, t0: run.t0, t1: run.t1, bow: run.bow, curve: run.curve, label });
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
      if (onFrame.every((p) => Math.abs(Math.hypot(p.x - c.cx, p.y - c.cy) - c.r) <= CIRCLE.TOLERANCE + 1)) {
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
  // A run's stretch: the longest stretch of its shape's outline near its
  // line, or, along its own curve, near that curve, so a curve's stretch ends
  // where the outline leaves the curve.
  const stretchOf = (r: (typeof runs)[number], bows: boolean): Ref[] => {
    let best: Ref[] = [];
    for (const { refs, onFrame } of loopData(r.label)) {
      const n = onFrame.length;
      const on = onFrame.map((p) => {
        const t = (p.x - r.line.cx) * r.line.dx + (p.y - r.line.cy) * r.line.dy;
        const a = bows ? offCurve(r.line, r.curve, p) : (p.x - r.line.cx) * r.line.nx + (p.y - r.line.cy) * r.line.ny;
        return Math.abs(a) <= STRAIGHT_RUN.TOLERANCE + 0.5 && t >= r.t0 - 1 && t <= r.t1 + 1;
      });
      // The longest stretch on the run, round the closed outline.
      const start = on.findIndex((v) => !v);
      if (start < 0) continue;
      let i = 0;
      while (i < n) {
        if (!on[(start + i) % n]) {
          i++;
          continue;
        }
        let j = i;
        while (j + 1 < n && on[(start + j + 1) % n]) j++;
        if (j - i + 1 > best.length) best = Array.from({ length: j - i + 1 }, (_, k) => refs[(start + i + k) % n]!);
        i = j + 1;
      }
    }
    return best;
  };
  const stretches = ordered.map((r) => stretchOf(r, false));
  // Samples a flat run holds, which only a line may draw.
  const flat = new Set<string>();
  ordered.forEach((r, i) => {
    if (r.bow < REAL_GEOMETRY.VISIBLE_BOW) for (const q of stretches[i]!) flat.add(`${q.chain}:${q.k}`);
  });
  ordered.forEach((r, ri) => {
    // A run that visibly bows holds its stretch along its curve for one
    // curve, which follows the run's own curve; but a line draws it where a
    // flat run shares more than a few of those samples, since only a line
    // draws the flat one, or where more than a few of them lie on each of two
    // boundaries, since a shape's outline is drawn boundary by boundary and
    // only lines join across where boundaries meet.
    if (r.bow >= REAL_GEOMETRY.VISIBLE_BOW) {
      const curved = stretchOf(r, true);
      const onChains = new Map<number, number>();
      for (const q of curved) onChains.set(q.chain, (onChains.get(q.chain) ?? 0) + 1);
      const sharedFlat = curved.filter((q) => flat.has(`${q.chain}:${q.k}`)).length;
      if (curved.length >= 2 && sharedFlat < FIT.MIN_SPAN && [...onChains.values()].filter((k) => k >= FIT.MIN_SPAN).length <= 1) {
        add({ kind: 'bow', line: null, circle: null, curve: r.curve.map(fromFrame) as [Point, Point, Point] }, curved);
        return;
      }
    }
    const best = stretches[ri]!;
    // The run's line fitted without the pixels its corners round, so long as
    // it stays near the run's own line (as the measuring tools fitted it).
    if (best.length >= 2) {
      const c = fromFrame({ x: r.line.cx, y: r.line.cy });
      const d = unit({ x: r.line.dx / sx, y: r.line.dy / sy });
      const own: Line = { cx: c.x, cy: c.y, dx: d.x, dy: d.y };
      const tight = coreLine(best.map((q) => work[q.chain]!.samples[q.k]!), FIT.RUN_CORE);
      const ends = [r.t0, r.t1].map((t) => fromFrame({ x: r.line.cx + r.line.dx * t, y: r.line.cy + r.line.dy * t }));
      const line = ends.every((e) => Math.abs(lineOffset(tight, e)) <= FIT.RUN_DRIFT) ? tight : own;
      add({ kind: 'line', line, circle: null }, best);
    }
  });
  return features;
}
