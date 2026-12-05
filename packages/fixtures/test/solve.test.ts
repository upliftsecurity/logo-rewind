// Accepting suggestions on the test logos (#7, pull requests 1, 2 and 5): each
// separated and corrected as phase 2's tests do, traced, fitted and stacked
// as phase 4's do, and repainted as phase 4b's do, then solved with
// hand-written suggestions (HAND_SUGGESTIONS), symmetries included, each on
// its own and all together (one of each conflicting pair, HAND_CONFLICTS,
// whose second stops, saying why, once the first is accepted). Each holds exactly, a symmetry but where it pairs
// nothing (noPartner, and where solving keeps a boundary's own fit, only at the
// knot's dark ends), about one line or centre; the result depends only on
// the set; the same shapes touch and the painting order stays; the lettering
// doesn't change; #6's stacking and seam checks and #13's glow checks pass on
// the solved logo, along shared boundaries at tab sizes judged against the
// logo unsolved too, signed or gaps and darkening apart (solvedSeamPasses);
// paint only moves with its outlines, but where a mirrored paint makes it
// mirror images (MIRRORED_EXACT); the steps replay and the SVG form reads
// back; and accepting takes no longer than separating. Every check runs on
// each suggestion on its own and on all together, but #6's check that the
// stacked shapes are the cut shapes with their continuations, which runs on
// all together: it takes minutes a logo.
import { NodeRasterizer, loadTracer } from '@logo-rewind/raster-node';
import { describe, expect, test } from 'vitest';
import {
  SolveError,
  StepRegistry,
  acceptSuggestion,
  acceptSuggestionStep,
  documentToSvg,
  fitAndStack,
  localBounds,
  ownGradientToLogoSpace,
  repaintShapes,
  revertSuggestion,
  revertSuggestionStep,
  seamsAlongBoundaries,
  seamsInside,
  sharedBoundarySites,
  solveAndStack,
  svgToDocument,
  symmetryMiss,
  traceStep,
  typedToPath,
  withoutGlows,
  type AcceptedSuggestion,
  type Constraint,
  type Gradient,
  type LabelLayer,
  type LogoDocument,
  type Matrix,
  type Point,
  type SolveAndStack,
  type SymmetryConstraint,
} from '@logo-rewind/engine';
import { fixtureIds, loadManifest } from '../src/node.ts';
import { glowAloneGap, glowOutlineMatch, opaquePaint, withPaintOf } from '../src/repaint.ts';
import { HAND_CONFLICTS, PARTED_NEAR, HAND_SUGGESTIONS, REFIT_TURN, SEAM_JUDGED_LENGTH, SOLVED_BOUNDARY_SEAM, SOLVED_EXACT, SOLVED_PIXEL_CHANGE, SOLVED_SIDE_SEAM, SOLVE_TIME_SHARE, constraintMiss, framedTogether, seamJudgedBy, sharedBoundaryLength, solvedPixelsChange, withoutParted, solvedSeamCeiling, solvedSeamPasses, handTogether, touchingShapes, turnIntoCurve, sharpestTurn, type SeamSides } from '../src/solve.ts';
import { EYE, K, handSymmetryMiss, keptAtMost } from '../src/symmetry.ts';
import { placementMiss } from '../src/placement.ts';
import { MIRRORED_EXACT, paintHeld, paintMiss } from '../src/paint.ts';
import { BOUNDARY_SEAM, GLOW_BOUNDARY_SEAM, HIDDEN, INSIDE_SEAM, JUNCTION_SEAM, SEAM_SIZES, TAB_SIZES, continuationsShow, sameRegion } from '../src/stack.ts';
import { TIMED_ROUNDS, corrected, digest, fastestRuns, timed } from './separated.ts';

const rasterizer = new NodeRasterizer();
const tracer = loadTracer();
/**
 * Collects garbage, and lets the event loop turn so the pixels the rasterizer
 * read are let go: they lie outside the JavaScript heap, where they don't
 * prompt a collection, and are freed only once one has run.
 */
async function collect(): Promise<void> {
  (globalThis as { gc?: () => void }).gc!();
  await new Promise((done) => setImmediate(done));
}

const repainted = new Map<string, LogoDocument>();
/** The logo fitted, stacked and repainted: what suggestions are accepted on. */
function repaint(id: string): LogoDocument {
  let doc = repainted.get(id);
  if (!doc) {
    const fitted = { ...fitAndStack({ ...traceStep(tracer).run(corrected(id), {}), version: `${id}-traced` }).stacked, version: `${id}-fitted` };
    doc = { ...repaintShapes(fitted), version: `${id}-repainted` };
    repainted.set(id, doc);
  }
  return doc;
}

const solvedSets = new Map<string, { s: SolveAndStack; ms: number }>();
/** The repainted logo solved with a set of its hand-written suggestions, and how long that took. */
function solved(id: string, set: readonly AcceptedSuggestion[]): { s: SolveAndStack; ms: number } {
  const key = `${id}:${set.map((a) => a.id).join('+')}`;
  let out = solvedSets.get(key);
  if (!out) {
    let s!: SolveAndStack;
    const ms = timed(() => (s = solveAndStack(repaint(id), set)));
    out = { s, ms: ms };
    solvedSets.set(key, out);
  }
  return out;
}

const isSymmetry = (c: Constraint): c is SymmetryConstraint => c.kind === 'mirror' || c.kind === 'turn';

/** The heights of the eye's end on the K's line (where the K is on its outline's other side at its leftmost), collected while measuring the eye's symmetry across its horizontal line. */
function symmetryMissWithEnd(s: SolveAndStack, across: SymmetryConstraint, end: number[]): void {
  const left = localBounds(typedToPath(s.cut.shapes.find((sh) => sh.labelId === EYE)!.geometry))!.x;
  symmetryMiss(s.cut, across, SOLVED_EXACT, (p, _image, other) => {
    if (other === K && p.x <= left + SOLVED_EXACT) end.push(p.y);
    return false;
  });
}

/** Each suggestion on its own, then all of them together. */
// Each on its own, and all that hold together (one of each conflicting pair).
const sets = (id: string) => [...HAND_SUGGESTIONS[id]!.map((a) => [a]), handTogether(id)];
const named = (set: readonly AcceptedSuggestion[]) => set.map((a) => a.id).join(' + ');

/** The largest difference between any two numbers in the same place in two values; Infinity where they differ otherwise. */
function maxDiff(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b);
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return a === b ? 0 : Infinity;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length || ka.some((k) => !kb.includes(k))) return Infinity;
  return Math.max(0, ...ka.map((k) => maxDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])));
}
const comparable = (d: LogoDocument) => digest({ ...d, version: '' });

/** The box of a geometry in logo coordinates. */
const boxOf = (g: Parameters<typeof typedToPath>[0]) => localBounds(typedToPath(g))!;

/** A gradient's transform in logo coordinates, as the map from its own coordinates. */
const placed = (g: Gradient): Matrix => g.transform ?? [1, 0, 0, 1, 0, 0];

describe('accepting suggestions on the test logos', { timeout: 1_800_000 }, () => {
  const ids = fixtureIds();

  test.each(ids)('%s: with none accepted, solving gives the repainted logo', (id) => {
    const doc = repaint(id);
    expect(maxDiff(comparable(solved(id, []).s.stacked), comparable(doc))).toBe(0);
  });

  test.each(ids)(`%s: each hand-written suggestion, on its own and all together, holds within ${SOLVED_EXACT} px, a symmetry on every boundary it pairs, a mirrored paint within ${MIRRORED_EXACT}`, (id) => {
    for (const set of sets(id)) {
      const { s } = solved(id, set);
      expect(s.stacked.accepted!.map((a) => a.id)).toEqual(set.map((a) => a.id).sort());
      for (const a of set) {
        a.constraints.forEach((c, i) => {
          if (c.kind === 'paint') {
            expect(paintMiss(s, c), `${named(set)}: ${a.label}, paint of ${c.shapes.join(', ')}`).toBeLessThanOrEqual(MIRRORED_EXACT);
            return;
          }
          if (!isSymmetry(c)) {
            const misses = placementMiss(s, c, SOLVED_EXACT);
            if (misses) for (const m of misses) expect(m.miss, `${named(set)}: ${a.label}, ${c.kind}: ${m.what}`).toBeLessThanOrEqual(m.within);
            else expect(constraintMiss(s.cut, c as Parameters<typeof constraintMiss>[1]), `${named(set)}: ${a.label}, ${c.kind}`).toBeLessThanOrEqual(SOLVED_EXACT);
            return;
          }
          const m = handSymmetryMiss(id, a.id, i, s.cut, s.own, c, SOLVED_EXACT);
          const where = m.unpaired.map((u) => `${u.between.join('|')} from (${u.from.x.toFixed(1)}, ${u.from.y.toFixed(1)}), ${u.length.toFixed(1)} px, ${u.worst.toFixed(4)} px off`).join('; ');
          expect(m.worst, `${named(set)}: ${a.label}, ${c.kind} ${i}: ${where}`).toBeLessThanOrEqual(SOLVED_EXACT);
          expect(m.points.length).toBeGreaterThan(500);
          // Kept as fitted: the points left out lie at most STEP (0.5 px) apart along the outline.
          expect(m.kept.length * 0.5, `${named(set)}: ${a.label}, ${c.kind} ${i}: px kept as fitted`).toBeLessThanOrEqual(keptAtMost(id, a.id));
        });
      }
    }
  });

  test.each(ids.filter((id) => HAND_SUGGESTIONS[id]!.some((a) => a.constraints.some(isSymmetry))))(`%s: with all its suggestions accepted, its symmetries turn about one line or centre (within ${SOLVED_EXACT} px)`, (id) => {
    const { s } = solved(id, handTogether(id));
    const found = handTogether(id).flatMap((a) => a.constraints.flatMap((c, i) => (isSymmetry(c) ? [{ c, centre: handSymmetryMiss(id, a.id, i, s.cut, s.own, c, SOLVED_EXACT).centre }] : [])));
    const xs = found.filter(({ c }) => c.kind === 'turn' || c.axis === 'vertical').map(({ centre }) => centre.x);
    const ys = found.filter(({ c }) => c.kind === 'turn' || c.axis === 'horizontal').map(({ centre }) => centre.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(SOLVED_EXACT);
    if (ys.length) expect(Math.max(...ys) - Math.min(...ys)).toBeLessThanOrEqual(SOLVED_EXACT);
  });

  test.each(ids.filter((id) => id.startsWith('concept-d-kansei-eye')))(`%s: with the eye made symmetric, on its own and with all, its two points lie at one height and its end on the K’s line is centred on it (within ${SOLVED_EXACT} px)`, (id) => {
    const sym = HAND_SUGGESTIONS[id]!.find((a) => a.id === 'eye-sym')!;
    for (const set of [[sym], handTogether(id)]) {
      const { s } = solved(id, set);
      const across = sym.constraints[1] as SymmetryConstraint;
      // The end: the eye's outline where the K is on its other side.
      const end: number[] = [];
      const height = handSymmetryMiss(id, sym.id, 1, s.cut, s.own, across, SOLVED_EXACT).centre.y;
      symmetryMissWithEnd(s, across, end);
      expect(end.length, named(set)).toBeGreaterThan(10);
      expect(Math.abs((Math.min(...end) + Math.max(...end)) / 2 - height), named(set)).toBeLessThanOrEqual(SOLVED_EXACT);
      // The right point: the outline's rightmost point.
      const eye = typedToPath(s.cut.shapes.find((sh) => sh.labelId === EYE)!.geometry);
      const ends = eye.kind === 'path' ? eye.contours.flatMap((c) => [c.start, ...c.segments.map((g) => g.to)]) : [];
      const right = ends.reduce((a, b) => (b.x > a.x ? b : a));
      expect(Math.abs(right.y - height), named(set)).toBeLessThanOrEqual(SOLVED_EXACT);
    }
  });

  test.each(ids)('%s: the same shapes touch, and the painting order stays', (id) => {
    const doc = repaint(id);
    const before = [...touchingShapes(solved(id, []).s.labels)].sort();
    for (const set of sets(id)) {
      const { s } = solved(id, set);
      expect([...touchingShapes(s.labels)].sort(), named(set)).toEqual(before);
      expect(s.stacked.shapes.map((sh) => [sh.id, sh.order, sh.labelId])).toEqual(doc.shapes.map((sh) => [sh.id, sh.order, sh.labelId]));
    }
  });

  test.each(ids.filter((id) => HAND_SUGGESTIONS[id]!.length >= 3))('%s: accepting A, B and C, then reverting B, gives the same document as accepting A and C (every number within 1e-9); B a symmetry where the logo has one', (id) => {
    const doc = repaint(id);
    const all = handTogether(id);
    const symmetry = all.find((a) => a.constraints.some(isSymmetry));
    const [a, b, c] = symmetry ? [all[0], symmetry, all[1]] : all;
    const reverted = revertSuggestion(acceptSuggestion(acceptSuggestion(acceptSuggestion(doc, a!), b!), c!), b!.id);
    const direct = acceptSuggestion(acceptSuggestion(doc, c!), a!);
    expect(maxDiff(comparable(reverted), comparable(direct))).toBeLessThanOrEqual(1e-9);
    // And reverting those gives back the repainted logo.
    expect(maxDiff(comparable(revertSuggestion(revertSuggestion(direct, a!.id), c!.id)), comparable(doc))).toBeLessThanOrEqual(1e-9);
  });

  test.each(ids)('%s: each suggestion on its own and all together, paint only moves with its outlines: each own gradient with its shape’s visible outline’s box, each glow’s with the glow’s; but what a mirrored paint holds', (id) => {
    const doc = repaint(id);
    const base = solved(id, []).s;
    for (const set of sets(id)) paintFollows(doc, base, solved(id, set).s, set);
  });

  test('concept-a-lotus: accepting a symmetry, the mirrored paint and another suggestion, then reverting the paint, gives the same document as accepting the other two (every number within 1e-9), and reverting those the repainted logo', () => {
    const id = 'concept-a-lotus';
    const doc = repaint(id);
    const all = HAND_SUGGESTIONS[id]!;
    const [a, b, c] = [all.find((x) => x.id === 'lotus-sym-2')!, all.find((x) => x.id === 'lotus-paint')!, all.find((x) => x.id === 'lotus-2')!];
    const reverted = revertSuggestion(acceptSuggestion(acceptSuggestion(acceptSuggestion(doc, a), b), c), b.id);
    const direct = acceptSuggestion(acceptSuggestion(doc, c), a);
    expect(maxDiff(comparable(reverted), comparable(direct))).toBeLessThanOrEqual(1e-9);
    expect(maxDiff(comparable(revertSuggestion(revertSuggestion(reverted, a.id), c.id)), comparable(doc))).toBeLessThanOrEqual(1e-9);
  });

  test.each(ids.filter((id) => loadManifest(id).hasLettering))('%s: each suggestion on its own and all together leaves the lettering exactly as it is', (id) => {
    const doc = repaint(id);
    const letters = new Set(doc.regions.filter((r) => r.flags.includes('lettering')).flatMap((r) => r.shapeIds));
    expect(letters.size).toBeGreaterThan(0);
    const base = solved(id, []).s;
    for (const set of sets(id)) {
      const { s } = solved(id, set);
      for (const [k, before] of doc.shapes.entries()) {
        if (!letters.has(before.id)) continue;
        expect(s.stacked.shapes[k], `${named(set)}: ${before.id}`).toEqual(before);
        expect(s.cut.shapes[k], `${named(set)}: ${before.id}, cut`).toEqual(base.cut.shapes[k]);
      }
    }
  });

  /** Each own gradient moved with its shape's visible outline's box, each glow's with the glow's; nothing else about paint changed, but what the set's mirrored paints hold (paintMiss checks those). */
  function paintFollows(doc: LogoDocument, base: SolveAndStack, s: SolveAndStack, accepted: readonly AcceptedSuggestion[]): void {
    const set = named(accepted);
    const held = paintHeld(accepted);
    const labelOf = new Map(doc.shapes.map((sh) => [sh.id, sh.labelId]));
    doc.shapes.forEach((before, k) => {
      const after = s.stacked.shapes[k]!;
      if (held.shapes.has(before.labelId!)) return;
      expect(after.flat, `${set}: ${before.id}`).toEqual(before.flat);
      expect(after.paint.kind, `${set}: ${before.id}`).toBe(before.paint.kind);
      const own = (sh: typeof before, cutDoc: LogoDocument) => {
        const g = sh.paint.kind === 'gradient' ? sh.paint.gradient : sh.fitted;
        return g ? { g: ownGradientToLogoSpace(sh.geometry, g), box: boxOf(cutDoc.shapes[k]!.geometry) } : null;
      };
      const was = own(before, base.cut);
      const now = own(after, s.cut);
      if (!was || !now) {
        expect(after.paint, `${set}: ${before.id}`).toEqual(before.paint);
        return;
      }
      // The gradient as a share of the visible outline's box: the same before and after.
      const share = (m: Matrix, box: ReturnType<typeof boxOf>): Matrix => [m[0] / box.width, m[1] / box.height, m[2] / box.width, m[3] / box.height, (m[4] - box.x) / box.width, (m[5] - box.y) / box.height];
      expect(maxDiff(share(placed(now.g), now.box), share(placed(was.g), was.box)), `${set}: ${after.id}`).toBeLessThanOrEqual(1e-9);
      expect(maxDiff({ ...now.g, transform: 0 }, { ...was.g, transform: 0 }), `${set}: ${after.id}`).toBe(0);
    });
    (doc.glows ?? []).forEach((glow, i) => {
      if (held.glows.has(glow.shapeIds.map((sid) => labelOf.get(sid)!).sort((x, y) => x - y).join(' '))) return;
      const box = (g: LogoDocument['glows'] & object) => boxOf(g[i]!.geometry);
      for (const gid of glow.gradientIds) {
        const was = doc.gradients.find((g) => g.id === gid)!.gradient;
        const now = s.stacked.gradients.find((g) => g.id === gid)!.gradient;
        const b0 = box(doc.glows!);
        const b1 = box(s.stacked.glows!);
        const m0 = placed(was);
        const m1 = placed(now);
        const at = (m: Matrix, b: typeof b0, x: number, y: number) => ({ x: (m[0] * x + m[2] * y + m[4] - b.x) / b.width, y: (m[1] * x + m[3] * y + m[5] - b.y) / b.height });
        for (const [x, y] of [[0, 0], [100, 0], [0, 100]] as const) expect(maxDiff(at(m1, b1, x, y), at(m0, b0, x, y)), `${set}: ${glow.id}`).toBeLessThanOrEqual(1e-9);
      }
    });
  }

  test.each(ids)('%s: all its suggestions accepted, every continuation is drawn, and the stacked shapes are the cut shapes with their continuations', (id) => {
    const { s } = solved(id, handTogether(id));
    for (const shape of s.pieces.shapes.filter((p) => p.id.endsWith('-continuations'))) {
      const own = shape.id.slice(0, -'-continuations'.length);
      expect(sameRegion(s.stacked, s.cut, s.pieces, own), own).toEqual([]);
    }
  });

  test.each(ids)(`%s: each suggestion on its own and all together, no pixel lying wholly inside the logo shows more than ${INSIDE_SEAM * 100}% background, at ${SEAM_SIZES.join(', ')} px; near where three regions meet, no more than ${JUNCTION_SEAM * 100}%`, async (id) => {
    for (const set of sets(id)) {
      const { s } = solved(id, set);
      const shut = withoutGlows(opaquePaint(s.stacked));
      for (const size of SEAM_SIZES) {
        const seam = await seamsInside(shut, s.labels, size, rasterizer, withPaintOf(s.cut, shut));
        expect(seam.worst, `${named(set)}, ${size} px (${seam.judged} pixels judged)`).toBeLessThanOrEqual(INSIDE_SEAM);
        expect(seam.worstNearJunctions, `${named(set)}, ${size} px near junctions (${seam.nearJunctions} pixels judged)`).toBeLessThanOrEqual(JUNCTION_SEAM);
        await collect();
      }
    }
  });

  test.each(ids.filter((id) => id !== 'concept-c-kansei'))(
    `%s: each suggestion on its own and all together, along shared boundaries at ${TAB_SIZES.join(' and ')} px, with and without any glow, within #6's and #13's limits or at most ${SOLVED_BOUNDARY_SEAM * 100} points more seam than unsolved, in one frame; or its gap and darkening shares each at most ${SOLVED_SIDE_SEAM * 100} points more, no boundary pixel more than ${SOLVED_PIXEL_CHANGE} of 255 darker or more see-through`,
    async (id) => {
      const unsolved = solved(id, []).s;
      const glows = (repaint(id).glows ?? []).length > 0;
      const before = new Map<string, SeamSides | null>();
      for (const set of sets(id)) {
        const { s } = solved(id, set);
        // The shared boundaries a missing gap parts on purpose left out.
        const parted = set.flatMap((a) => a.constraints.flatMap((c) => (c.kind === 'missing-gap' ? [{ front: c.front, behind: c.behind }] : [])));
        const frame = withoutParted(framedTogether(unsolved.labels, s.labels), s.labels, parted);
        for (const size of TAB_SIZES) {
          for (const withGlow of glows ? [false, true] : [false]) {
            const drawn = (d: LogoDocument) => (withGlow ? d : withoutGlows(d));
            // The unsolved fit measured once in each frame.
            const key = `${frame === unsolved.labels ? 'own' : named(set)}:${size}:${withGlow}`;
            if (!before.has(key)) before.set(key, await seamsAlongBoundaries(drawn(unsolved.stacked), frame, size, rasterizer));
            const was = before.get(key);
            const now = await seamsAlongBoundaries(drawn(s.stacked), frame, size, rasterizer);
            await collect();
            const pc = (v: number) => `${(v * 100).toFixed(3)}%`;
            const against = was && now ? `${pc(now.mean)} against ${pc(was.mean)} unsolved; gaps ${pc(now.gaps)} against ${pc(was.gaps)}, darkening ${pc(now.darkening)} against ${pc(was.darkening)}` : 'no shared boundary';
            const where = `${named(set)}, ${size} px${withGlow ? ', glow drawn' : ''}`;
            // No one place changed much.
            const guard = async (how: string) => {
              const px = await solvedPixelsChange(drawn(unsolved.stacked), drawn(s.stacked), frame, size, rasterizer);
              const at = (p: Point | null) => (p ? ` at (${p.x.toFixed(0)}, ${p.y.toFixed(0)})` : '');
              expect(Math.max(px.darker, px.seeThrough), `${where}, ${how}: a pixel ${px.darker.toFixed(1)} of 255 darker${at(px.darkerAt)}, ${px.seeThrough.toFixed(1)} more see-through${at(px.seeThroughAt)}`).toBeLessThanOrEqual(SOLVED_PIXEL_CHANGE);
            };
            const length = sharedBoundaryLength(frame, size);
            if (seamJudgedBy(length) === 'guard') {
              // Too little shared boundary left to judge for its shares to measure a seam.
              await guard(`${length.toFixed(2)} device px of shared boundary, by the per-pixel guard alone (${against})`);
              continue;
            }
            const route = solvedSeamPasses(withGlow ? GLOW_BOUNDARY_SEAM : BOUNDARY_SEAM, was!, now!);
            expect(route, `${where}: ${against}`).not.toBeNull();
            // Passing by its sides apart.
            if (route === 'split') await guard(`by gaps and darkening apart (${against})`);
          }
        }
      }
    },
  );

  test(`a solved logo's shared-boundary seams may reach #6's limit, or ${SOLVED_BOUNDARY_SEAM * 100} points past the unsolved fit's where that is already near or past it`, () => {
    expect(SOLVED_BOUNDARY_SEAM).toBe(0.0005);
    expect(solvedSeamCeiling(BOUNDARY_SEAM, 0.01)).toBe(BOUNDARY_SEAM);
    expect(solvedSeamCeiling(BOUNDARY_SEAM, -0.01)).toBe(BOUNDARY_SEAM);
    expect(solvedSeamCeiling(GLOW_BOUNDARY_SEAM, 0.01985)).toBeCloseTo(0.02035, 12);
    expect(solvedSeamCeiling(BOUNDARY_SEAM, -0.0179)).toBeCloseTo(0.0184, 12);
  });

  test(`each side of a solved logo's shared-boundary seam share, judged apart, may reach #6's limit, or ${SOLVED_SIDE_SEAM * 100} points past the unsolved fit's same side`, () => {
    expect(SOLVED_SIDE_SEAM).toBe(0.0017);
    const unsolved = { mean: -0.015, gaps: 0.017, darkening: 0.002 };
    expect(solvedSeamPasses(BOUNDARY_SEAM, unsolved, { mean: -0.0181, gaps: 0.0186, darkening: 0.0005 })).toBe('split');
    expect(solvedSeamPasses(BOUNDARY_SEAM, unsolved, { mean: -0.0183, gaps: 0.0188, darkening: 0.0005 })).toBeNull();
  });

  test(`a solved logo's shared-boundary seams pass on the signed share, or on its gap and darkening shares each within their own ceilings`, () => {
    const unsolved = { mean: 0.0187, gaps: 0.0019, darkening: 0.0206 };
    // Within the signed ceiling, however the sides moved.
    expect(solvedSeamPasses(GLOW_BOUNDARY_SEAM, unsolved, { mean: 0.0199, gaps: 0.03, darkening: 0.0499 })).toBe('signed');
    expect(solvedSeamPasses(BOUNDARY_SEAM, unsolved, { mean: -0.0175, gaps: 0.0175, darkening: 0 })).toBe('signed');
    // Past it only because a gap closed, with no more darkening than the unsolved fit's and 0.17 points.
    expect(solvedSeamPasses(GLOW_BOUNDARY_SEAM, unsolved, { mean: 0.0213, gaps: 0.0009, darkening: 0.0222 })).toBe('split');
    // Past it, with the darkening side past its own ceiling too.
    expect(solvedSeamPasses(GLOW_BOUNDARY_SEAM, unsolved, { mean: 0.0215, gaps: 0.0009, darkening: 0.0224 })).toBeNull();
    // Past it, with the gap side past its own ceiling (#6's limit).
    expect(solvedSeamPasses(BOUNDARY_SEAM, { mean: 0.001, gaps: 0.002, darkening: 0.003 }, { mean: -0.0185, gaps: 0.0186, darkening: 0.0001 })).toBeNull();
  });

  test(`a tab size with less than ${SEAM_JUDGED_LENGTH} device px of shared boundary left to judge is judged by the per-pixel guard alone, and one with more by the routes`, () => {
    expect(SEAM_JUDGED_LENGTH).toBe(2);
    const SIZE = 1024;
    // Two squares 400 px apart side to side, side by side along `edge` px: drawn 800 px across at 16 px, a fiftieth of a pixel each.
    const map = (edge: number): LabelLayer => {
      const data = new Uint16Array(SIZE * SIZE);
      for (let y = 300; y < 700; y++) for (let x = 100; x < 900; x++) if (x < 500 || x >= 524 || y < 300 + edge) data[y * SIZE + x] = x < 512 ? 1 : 2;
      return { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: SIZE, height: SIZE }, width: SIZE, height: SIZE, data };
    };
    const under = sharedBoundaryLength(map(99), 16);
    const over = sharedBoundaryLength(map(101), 16);
    expect(under).toBeCloseTo(99 / 50, 9);
    expect(over).toBeCloseTo(101 / 50, 9);
    expect(seamJudgedBy(under)).toBe('guard');
    expect(seamJudgedBy(over)).toBe('routes');
    expect(seamJudgedBy(SEAM_JUDGED_LENGTH)).toBe('routes');
    // At 32 px, the shorter is long enough to judge.
    expect(seamJudgedBy(sharedBoundaryLength(map(99), 32))).toBe('routes');
  });

  test(`no pixel a shared boundary passes through, averaged over the placements, may be more than ${SOLVED_PIXEL_CHANGE} of 255 darker or more see-through solved: a strip of background opened between two squares is found`, async () => {
    expect(SOLVED_PIXEL_CHANGE).toBe(40);
    const SIZE = 1024;
    const data = new Uint16Array(SIZE * SIZE);
    for (let y = 300; y < 700; y++) for (let x = 100; x < 900; x++) data[y * SIZE + x] = x < 512 ? 1 : 2;
    const labels: LabelLayer = { kind: 'labels', id: 'shapes', bounds: { x: 0, y: 0, width: SIZE, height: SIZE }, width: SIZE, height: SIZE, data };
    const paint = (r: number, b: number) => ({ kind: 'solid' as const, color: { r, g: 40, b }, opacity: 1 });
    // The left square carried 40 px under the right one; or cut `gap` px short of it.
    const pair = (left: number, gap: number): LogoDocument => ({
      version: 'v-1', width: SIZE, height: SIZE, background: null, layers: [], gradients: [], regions: [],
      shapes: [
        { id: 'left', order: 1, labelId: 1, geometry: { kind: 'rect', x: 100, y: 300, width: left - gap, height: 400, rotation: 0 }, paint: paint(200, 40), flat: paint(200, 40) },
        { id: 'right', order: 2, labelId: 2, geometry: { kind: 'rect', x: 512, y: 300, width: 388, height: 400, rotation: 0 }, paint: paint(40, 200), flat: paint(40, 200) },
      ],
    });
    const unsolved = pair(452, 0);
    const same = await solvedPixelsChange(unsolved, unsolved, labels, 16, rasterizer, 32);
    expect([same.darker, same.seeThrough]).toEqual([0, 0]);
    // Half a pixel of background at 16 px (64 px a pixel) between them.
    const opened = await solvedPixelsChange(unsolved, pair(412, 32), labels, 16, rasterizer, 32);
    expect(opened.seeThrough).toBeGreaterThan(SOLVED_PIXEL_CHANGE);
    expect(Math.abs(opened.seeThroughAt!.x - 512)).toBeLessThan(1);
  });

  test('the shared frame holds the solved lotus, whose petal’s tip the first suggestion lengthens, and keeps the unsolved fit’s shared boundaries', () => {
    const id = 'concept-a-lotus';
    const unsolved = solved(id, []).s.labels;
    const lengthened = solved(id, [HAND_SUGGESTIONS[id]![0]!]).s.labels;
    const frame = framedTogether(unsolved, lengthened);
    expect(frame).not.toBe(unsolved);
    const top = (l: typeof unsolved) => Math.floor(l.data.findIndex((v) => v !== 0) / l.width);
    expect(top(lengthened)).toBeLessThan(top(unsolved));
    expect(top(frame)).toBe(top(lengthened));
    expect(sharedBoundarySites(frame)).toEqual(sharedBoundarySites(unsolved));
    expect(framedTogether(unsolved, unsolved)).toBe(unsolved);
  });

  test(`moving a ring’s centre keeps it round: with the orbit’s lower-left ring moved onto the orbit, its outer edge either side of the band is one circle (within ${SOLVED_EXACT} px)`, () => {
    const id = 'concept-e-kansei-orbit';
    const { s } = solved(id, [HAND_SUGGESTIONS[id]!.find((a) => a.id === 'orbit-6')!]);
    const at = (x: number, y: number) => ({ labels: [0, 3] as [number, number], at: { x, y } });
    expect(constraintMiss(s.cut, { kind: 'circle', pieces: [at(263.5, 615), at(260.5, 538)] })).toBeLessThanOrEqual(SOLVED_EXACT);
  });

  test('holding the orbit’s outer edge to one ellipse round its right end too is refused: there it runs into the upper-right ring, and its end would meet the ring past where the band’s inner edge does', () => {
    const at = (x: number, y: number) => ({ labels: [0, 3] as [number, number], at: { x, y } });
    const whole: AcceptedSuggestion = {
      id: 'orbit-whole',
      label: 'Made the orbit’s whole outer edge arcs of one ellipse',
      constraints: [{ kind: 'ellipse', pieces: [at(194.5, 456), at(339, 582.5), at(897.5, 342), at(630.5, 492), at(479.5, 546)] }],
    };
    expect(() => solveAndStack(repaint('concept-e-kansei-orbit'), [whole])).toThrow(/arc past its other end/);
  });

  test(`a line moved to hold a width leaves no kink where the curve beyond it starts: with the orbit’s lower stretch held one width, the outline where it runs into the curve round its right end turns at most ${REFIT_TURN}° more sharply than on the fit (#66)`, () => {
    const id = 'concept-e-kansei-orbit';
    const at = ([x, y]: [number, number]) => ({ labels: [0, 3] as [number, number], at: { x, y } });
    const width = (...pts: [number, number][]): Constraint => ({ kind: 'width', pieces: pts.map(at) });
    const lower: AcceptedSuggestion = { id: 'orbit-lower', label: 'Gave the orbit’s lower stretch one width', constraints: [width([690, 446.5], [630.5, 492])] };
    const end = { x: 767, y: 411 };
    const before = turnIntoCurve(solved(id, []).s.cut, 3, end);
    const after = turnIntoCurve(solved(id, [lower]).s.cut, 3, end);
    // The lower stretch's inner line moved about 2 px, its end with it.
    expect(Math.hypot(after.at.x - before.at.x, after.at.y - before.at.y)).toBeGreaterThan(1.5);
    expect(Math.hypot(after.at.x - before.at.x, after.at.y - before.at.y)).toBeLessThan(6);
    expect(after.turn).toBeLessThanOrEqual(before.turn + REFIT_TURN);
  });

  test(`a band made one width runs on from its straight sides into its curves without a step: with the orbit’s 9 bands given one width, the outline turns at most ${REFIT_TURN}° more sharply than on the fit where the lower stretch’s inner line runs into the curve round its right end, and along the outer side, from where its line ends round into that curve, at most ${REFIT_TURN}° more sharply than the fit’s sharpest turn there (#70)`, () => {
    const id = 'concept-e-kansei-orbit';
    const at = ([x, y]: [number, number]) => ({ labels: [0, 3] as [number, number], at: { x, y } });
    // The 9 bands #67 finds on the orbit, as it finds them. Among them: the lower stretch's two lines; its inner line and
    // the outer curve round the right end; and the two curves round the right end.
    const sides: [number, number][] = [
      [525.5, 513], [479.5, 546], [630.5, 492], [525.5, 513], [897.5, 342], [895, 318.5], [263.5, 615], [265.5, 596], [779, 191.5],
      [822.5, 216], [260.5, 538], [265.5, 596], [194.5, 456], [218.5, 458], [690, 446.5], [630.5, 492], [690, 446.5], [897.5, 342],
    ];
    const width: Constraint = { kind: 'width', pieces: sides.map(at) };
    const bands: AcceptedSuggestion = { id: 'orbit-bands', label: 'Gave 9 bands of the orbit one width', constraints: [width] };
    const fit = solved(id, []).s.cut;
    const { s } = solved(id, [bands]);
    const inner = { x: 767, y: 411 };
    const before = turnIntoCurve(fit, 3, inner);
    const after = turnIntoCurve(s.cut, 3, inner);
    // The lower stretch turned, and its inner line's end moved about 5 px.
    expect(Math.hypot(after.at.x - before.at.x, after.at.y - before.at.y)).toBeGreaterThan(4);
    expect(after.turn).toBeLessThanOrEqual(before.turn + REFIT_TURN);
    const [from, to] = [{ x: 705, y: 460 }, { x: 810, y: 405 }];
    expect(sharpestTurn(s.cut, 3, from, to)).toBeLessThanOrEqual(sharpestTurn(fit, 3, from, to) + REFIT_TURN);
    for (const m of placementMiss(s, width, SOLVED_EXACT)!) expect(m.miss, m.what).toBeLessThanOrEqual(m.within);
  });

  test('the seam frame leaves out only what a missing gap parts: nothing where the two shapes it names still lie side by side, and with the orbit’s gap cut, only boundaries between the orbit and the K, the same with all its suggestions, centring moving both', () => {
    const id = 'concept-e-kansei-orbit';
    const unsolved = solved(id, []).s.labels;
    const parted = [{ front: 3, behind: 1 }];
    expect(withoutParted(unsolved, unsolved, parted)).toBe(unsolved);
    const cut = solved(id, [HAND_SUGGESTIONS[id]!.find((a) => a.id === 'orbit-7')!]).s.labels;
    const frame = withoutParted(framedTogether(unsolved, cut), cut, parted);
    // The two labels either side of a site.
    const pairAt = (l: LabelLayer, p: Point) => {
      const [a, b] = Number.isInteger(p.x) ? [[p.x - 1, Math.floor(p.y)], [p.x, Math.floor(p.y)]] : [[Math.floor(p.x), p.y - 1], [Math.floor(p.x), p.y]];
      return [l.data[a![1]! * l.width + a![0]!]!, l.data[b![1]! * l.width + b![0]!]!].sort().join(':');
    };
    const key = (p: Point) => `${p.x},${p.y}`;
    const kept = new Set(sharedBoundarySites(frame).map(key));
    const dropped = sharedBoundarySites(unsolved).filter((p) => !kept.has(key(p)));
    expect(dropped.length).toBeGreaterThan(0);
    expect(new Set(dropped.map((p) => pairAt(unsolved, p)))).toEqual(new Set(['1:3']));
    expect(sharedBoundarySites(frame).every((p) => pairAt(frame, p) === pairAt(unsolved, p))).toBe(true);
    // With all its suggestions the K and the orbit lie side by side a few pixels from where they did (centring moves both 2 px,
    // and the orbit's inner edge, held one width from its ellipse up to the K, meets it about 5 px higher): each of their
    // boundaries the gap alone leaves is judged where the solved map still has them side by side within PARTED_NEAR, and only there.
    const every = solved(id, handTogether(id)).s.labels;
    const judged = new Set(sharedBoundarySites(withoutParted(framedTogether(unsolved, every), every, parted)).map(key));
    const touch = sharedBoundarySites(every).filter((p) => pairAt(every, p) === '1:3');
    const still = (p: Point) => touch.some((q) => Math.abs(q.x - p.x) <= PARTED_NEAR && Math.abs(q.y - p.y) <= PARTED_NEAR);
    const sites = sharedBoundarySites(frame);
    expect(sites.filter(still).length).toBeGreaterThan(0);
    for (const p of sites) expect(judged.has(key(p)), key(p)).toBe(still(p));
    expect([...judged].every((k) => kept.has(k))).toBe(true);
  });

  test.each(ids)(`%s: each suggestion on its own and all together, the continuations stay hidden at ${SEAM_SIZES.join(', ')} px`, async (id) => {
    for (const set of sets(id)) {
      const { s } = solved(id, set);
      const painted = opaquePaint(s.stacked);
      const pieces = withPaintOf(s.pieces, painted);
      const cut = withPaintOf(s.cut, painted);
      for (const size of SEAM_SIZES) {
        const h = await continuationsShow(pieces, cut, s.labels, size, rasterizer);
        expect(h.worst, `${named(set)}, ${size} px${h.at ? ` at (${h.at.x.toFixed(0)}, ${h.at.y.toFixed(0)})` : ''}`).toBeLessThanOrEqual(HIDDEN);
        await collect();
      }
    }
  });

  test.each(ids.filter((id) => loadManifest(id).sharedGlows.length > 0))('%s: each suggestion on its own and all together, its glow runs exactly along its shapes’ visible parts, with no line where two of them meet', async (id) => {
    for (const set of sets(id)) {
      const { s } = solved(id, set);
      const glow = s.stacked.glows![0]!;
      const m = glowOutlineMatch(glow, s.cut);
      expect(m.off, `${named(set)}: furthest from the shapes’ outlines, px`).toBeLessThanOrEqual(0.01);
      expect(Math.abs(m.area.glow - m.area.shapes) / m.area.shapes, named(set)).toBeLessThanOrEqual(1e-4);
      expect(Math.abs(m.length.glow - m.length.outer) / m.length.outer, named(set)).toBeLessThanOrEqual(1e-3);
      for (const size of SEAM_SIZES) {
        const gap = await glowAloneGap(s.stacked, glow, s.labels, size, rasterizer);
        expect(gap.worst, `${named(set)}, ${size} px, ${gap.judged} pixels judged`).toBeLessThanOrEqual(1);
        await collect();
      }
    }
  });

  test.each(Object.keys(HAND_CONFLICTS))('%s: with one of two conflicting suggestions accepted, accepting the other stops, saying why', (id) => {
    const named1 = (x: string) => HAND_SUGGESTIONS[id]!.find((a) => a.id === x)!;
    for (const [a, b] of HAND_CONFLICTS[id]!) {
      const one = acceptSuggestion(repaint(id), named1(a));
      expect(() => acceptSuggestion(one, named1(b)), `${a} then ${b}`).toThrow(SolveError);
    }
  });

  test.each(ids)('%s: both steps replay, and the solved logo reads back exactly from its SVG form', (id) => {
    const doc = repaint(id);
    const steps = new StepRegistry().register(acceptSuggestionStep).register(revertSuggestionStep);
    const [a, b] = HAND_SUGGESTIONS[id]!;
    const one = steps.apply('accept-suggestion', { suggestion: a! }, doc, `${id}-1`);
    const two = steps.apply('accept-suggestion', { suggestion: b! }, one.document, `${id}-2`);
    const back = steps.apply('revert-suggestion', { id: a!.id, label: a!.label }, two.document, `${id}-3`);
    expect(steps.label(one.step.kind, one.step.params, one.document)).toBe(a!.label);
    expect(steps.label(back.step.kind, back.step.params, back.document)).toBe(`Reverted “${a!.label}”`);
    for (const [r, input] of [[one, doc], [two, one.document], [back, two.document]] as const) expect(comparable(steps.replay(r.step, input))).toEqual(comparable(r.document));
    const { document, warnings } = svgToDocument(documentToSvg(two.document));
    expect(warnings).toEqual([]);
    expect(comparable(document)).toEqual(comparable(two.document));
  });

  test.each(ids)(`%s: accepting a suggestion and reverting one each take at most ${SOLVE_TIME_SHARE * 100}% of the time separating takes, each the fastest of ${TIMED_ROUNDS} runs`, (id) => {
    const doc = repaint(id);
    const all = handTogether(id);
    const most = solved(id, all.slice(0, -1)).s.stacked;
    const accept = fastestRuns(id, solved(id, all).ms, () => timed(() => acceptSuggestion(most, all[all.length - 1]!)));
    expect(accept.step, `accepting ${Math.round(accept.step)} ms, separating ${Math.round(accept.separating)} ms`).toBeLessThanOrEqual(SOLVE_TIME_SHARE * accept.separating);
    const every = solved(id, all).s.stacked;
    const revert = fastestRuns(id, Infinity, () => timed(() => revertSuggestion(every, all[0]!.id)));
    expect(revert.step, `reverting ${Math.round(revert.step)} ms, separating ${Math.round(revert.separating)} ms`).toBeLessThanOrEqual(SOLVE_TIME_SHARE * revert.separating);
    void doc;
  });
});
