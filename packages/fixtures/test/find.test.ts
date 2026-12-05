// Finding suggestions on the test logos (#7, pull requests 4 and 5): each separated
// and corrected as phase 2's tests do, traced, fitted and stacked as phase
// 4's do, and repainted as phase 4b's do. The suggestions found cover every
// relationship its manifest lists, by kind and shapes (RELATIONSHIPS), with
// at most FOUND_OTHERS more, and none changes or names lettering; none
// mirrors or quarter-turns the knot but its star on its own, and none centres
// the eye's K outline on the wordmark. Each, accepted on its own and all
// together (one of each conflicting pair), holds within SOLVED_EXACT (a width
// along curves within SOLVED_WIDTH, a mirrored paint within MIRRORED_EXACT),
// and a band whose side one makes an arc or an ellipse keeps its width along
// that side; the lotus's mirrored paints keep its colour target; accepting the second of two conflicting
// suggestions stops, saying why; accepting one leaves what is found as it was;
// and finding takes no longer than separating.
import { NodeRasterizer, loadTracer } from '@logo-rewind/raster-node';
import { describe, expect, test } from 'vitest';
import {
  ID_PATTERN,
  SolveError,
  acceptSuggestion,
  findSuggestions,
  fitAndStack,
  repaintShapes,
  solveAndStack,
  symmetryMiss,
  traceStep,
  type Constraint,
  type LabelLayer,
  type LogoDocument,
  type SolveAndStack,
  type Suggestion,
  type SymmetryConstraint,
} from '@logo-rewind/engine';
import { fixtureIds, loadManifest } from '../src/node.ts';
import { HAND_SUGGESTIONS, constraintMiss, SOLVED_EXACT, SOLVE_TIME_SHARE } from '../src/solve.ts';
import { FOUND_OTHERS, RELATIONSHIPS, covers } from '../src/suggestions.ts';
import { foundKeptAtMost, foundNoPartner } from '../src/symmetry.ts';
import { SOLVED_WIDTH, bandAlong, lookMoved, placementMiss, ringMoves, widthMiss } from '../src/placement.ts';
import { labelAt } from '../src/separation.ts';
import { MIRRORED_EXACT, paintMiss } from '../src/paint.ts';
import { colorJudgedLabels, measureRepaint } from '../src/repaint.ts';
import { corrected, fastestRuns, separation, timed } from './separated.ts';

const tracer = loadTracer();
const rasterizer = new NodeRasterizer();

const repainted = new Map<string, LogoDocument>();
/** The logo fitted, stacked and repainted: what suggestions are found on. */
function repaint(id: string): LogoDocument {
  let doc = repainted.get(id);
  if (!doc) {
    const fitted = { ...fitAndStack({ ...traceStep(tracer).run(corrected(id), {}), version: `${id}-traced` }).stacked, version: `${id}-fitted` };
    doc = { ...repaintShapes(fitted), version: `${id}-repainted` };
    repainted.set(id, doc);
  }
  return doc;
}

const finds = new Map<string, { found: Suggestion[]; ms: number }>();
/** The suggestions found on the repainted logo, and how long finding them took. */
function found(id: string): { found: Suggestion[]; ms: number } {
  let out = finds.get(id);
  if (!out) {
    const doc = repaint(id);
    let f!: Suggestion[];
    const ms = timed(() => (f = findSuggestions(doc)));
    out = { found: f, ms };
    finds.set(id, out);
  }
  return out;
}

const unsolvedCuts = new Map<string, LogoDocument>();
/** The logo's cut outlines with nothing accepted: where pieces are named. */
function unsolved(id: string): LogoDocument {
  let cut = unsolvedCuts.get(id);
  if (!cut) unsolvedCuts.set(id, (cut = solveAndStack(repaint(id), []).cut));
  return cut;
}

/** A manifest shape's label on the logo. */
const labelOf = (id: string) => {
  const manifest = loadManifest(id);
  return (shape: string) => labelAt(repaint(id), manifest.shapes.find((s) => s.id === shape)!.points[0]!);
};

/** The suggestions that hold together: all but the later of each conflicting pair. */
function together(fs: Suggestion[]): Suggestion[] {
  const out: Suggestion[] = [];
  for (const s of fs) if (!s.conflicts.some((c) => out.some((o) => o.id === c))) out.push(s);
  return out;
}

const isSymmetry = (c: Constraint): c is SymmetryConstraint => c.kind === 'mirror' || c.kind === 'turn';

/** The least share of a side made an arc or an ellipse that bandAlong measures its band along (the rest meets other outlines). */
const BAND_ALONG_SHARE = 0.9;

/** Every way a solved logo can miss its accepted suggestions' constraints, each over what it may miss by. */
function misses(id: string, s: SolveAndStack, set: readonly Suggestion[]): string[] {
  const out: string[] = [];
  // Pieces looked for where rings the set moves went.
  lookMoved(s.cut, ringMoves(unsolved(id), s, set));
  for (const a of set) {
    // A band whose side it makes an arc or an ellipse keeps its width along all of that side, not only where solving held it.
    const round = a.constraints.flatMap((c) => (c.kind === 'circle' || c.kind === 'ellipse' ? c.pieces : []));
    const widths = a.constraints.flatMap((c) => (c.kind === 'width' ? [{ c, width: widthMiss(s, c).width }] : []));
    if (round.length && widths.length) {
      const m = bandAlong(s, widths, round);
      if (m.miss > SOLVED_WIDTH) out.push(`${a.id}: a band along a side made an arc or an ellipse off its width by ${m.miss}`);
      if (m.share < BAND_ALONG_SHARE) out.push(`${a.id}: a band measured along ${m.share} of a side made an arc or an ellipse`);
    }
    for (const c of a.constraints) if (c.kind === 'paint' && paintMiss(s, c) > MIRRORED_EXACT) out.push(`${a.id}: paint off by ${paintMiss(s, c)}`);
    for (const c of a.constraints.filter((x) => x.kind !== 'paint')) {
      if (isSymmetry(c)) {
        const m = symmetryMiss(s.cut, c, SOLVED_EXACT, foundNoPartner(id, c, s.cut), s.own);
        if (m.worst > SOLVED_EXACT) out.push(`${a.id}: ${c.kind} off by ${m.worst}`);
        if (m.kept.length * 0.5 > foundKeptAtMost(id, c)) out.push(`${a.id}: ${c.kind} keeps ${m.kept.length * 0.5} px as fitted`);
        continue;
      }
      // A width's pair a symmetry in the set draws as a copy of another is held as that copy: the symmetry's own check holds it.
      const copied = (pair: number) =>
        c.kind === 'width' &&
        set.some((b) => b.constraints.some((d) => isSymmetry(d) && [c.pieces[2 * pair]!, c.pieces[2 * pair + 1]!].every((p) => p.labels.every((l) => l === 0 || d.shapes.flat(2).includes(l)))));
      const ms = placementMiss(s, c, SOLVED_EXACT);
      if (ms && c.kind === 'width') {
        const w = widthMiss(s, c);
        const unheld = w.unheld.filter((pair) => !copied(pair));
        if (unheld.length) out.push(`${a.id}: width, pairs held nowhere: ${unheld.join(', ')}`);
        if (w.exact > SOLVED_EXACT) out.push(`${a.id}: width, lines or circles off by ${w.exact}`);
        if (w.curves > SOLVED_WIDTH) out.push(`${a.id}: width, along curves off by ${w.curves}`);
      } else if (ms) for (const m of ms) m.miss > m.within && out.push(`${a.id}: ${c.kind}, ${m.what}: off by ${m.miss}`);
      else {
        const m = constraintMiss(s.cut, c as Parameters<typeof constraintMiss>[1]);
        if (m > SOLVED_EXACT) out.push(`${a.id}: ${c.kind} off by ${m}`);
      }
    }
  }
  return out;
}

describe('finding suggestions on the test logos', { timeout: 1_800_000 }, () => {
  const ids = fixtureIds();

  test.each(ids)(`%s: the suggestions cover every relationship its manifest lists, with at most ${FOUND_OTHERS} others`, (id) => {
    const { found: fs } = found(id);
    const manifest = loadManifest(id);
    const table = RELATIONSHIPS[id]!;
    const of = labelOf(id);
    // Every relationship named.
    expect(new Set(table.map((r) => r.relationship))).toEqual(new Set(manifest.relationships.map((_, i) => i)));
    const cut = solveAndStack(repaint(id), []).cut;
    const used = new Set<string>();
    for (const r of table) {
      if ('found' in r) {
        for (const f of r.found) {
          const by = fs.filter((s) => covers(s, f, of));
          expect(by.length, `${r.name}: ${f.kind} of ${f.shapes.join(', ')}`).toBeGreaterThan(0);
          by.forEach((s) => used.add(s.id));
        }
      } else if ('holds' in r) {
        for (const c of r.holds) expect(constraintMiss(cut, c as Parameters<typeof constraintMiss>[1]), r.name).toBeLessThanOrEqual(SOLVED_EXACT);
      }
    }
    const others = fs.filter((s) => !used.has(s.id));
    expect(others.map((s) => s.description).length, others.map((s) => s.description).join('\n')).toBeLessThanOrEqual(FOUND_OTHERS);
  });

  test.each(ids)('%s: no suggestion changes lettering or names a piece of it', (id) => {
    const doc = repaint(id);
    const lettering = new Set(doc.regions.filter((r) => r.flags.includes('lettering')).flatMap((r) => r.labelIds));
    for (const s of found(id).found) {
      expect(s.shapes.filter((l) => lettering.has(l)), s.id).toEqual([]);
      for (const c of s.constraints) {
        const named = 'pieces' in c && c.pieces ? [...c.pieces, ...(c.kind === 'on' ? c.onto : [])] : [];
        for (const p of named) expect(p.labels.filter((l) => lettering.has(l)), s.id).toEqual([]);
        if (isSymmetry(c)) expect(c.shapes.flat(2).filter((l) => lettering.has(l)), s.id).toEqual([]);
        if (c.kind === 'centred') expect(c.shapes.filter((l) => lettering.has(l)), s.id).toEqual([]);
      }
    }
  });

  test.each(ids)('%s: every suggestion has an id a document can keep accepted, so it can be written as SVG', (id) => {
    for (const s of found(id).found) expect(s.id).toMatch(ID_PATTERN);
  });

  test('concept-b-knot: no suggestion mirrors or quarter-turns the knot, but its star on its own', () => {
    const star = labelOf('concept-b-knot')('star');
    for (const s of found('concept-b-knot').found) {
      for (const c of s.constraints) {
        if (c.kind === 'mirror' || (c.kind === 'turn' && c.angle === 90)) expect(c.shapes.flat(2), s.id).toEqual([star]);
      }
    }
  });

  test('concept-e-kansei-orbit: making the orbit one ellipse moves it where it meets the K’s stem, not the stem', () => {
    const id = 'concept-e-kansei-orbit';
    const k = labelOf(id)('k');
    // The stem's left edge on the solved map, row by row from above the orbit to below where it passes behind it: x 375 as fitted.
    const edge = (L: LabelLayer, y: number) => {
      const s = L.width / L.bounds.width;
      for (let x = 330; x < 420; x += 0.5) if (L.data[Math.floor((y - L.bounds.y) * s) * L.width + Math.floor((x - L.bounds.x) * s)] === k) return x;
      return null;
    };
    const ellipse = found(id).found.find((s) => s.constraints.some((c) => c.kind === 'ellipse'))!;
    const hand = HAND_SUGGESTIONS[id]!.find((a) => a.id === 'orbit-4')!;
    for (const set of [[], [ellipse], [hand]]) {
      const L = solveAndStack(repaint(id), set).labels;
      for (let y = 200; y <= 540; y += 5) expect(edge(L, y), `${set.map((a) => a.id).join('')} at y ${y}`).toBe(375);
    }
  });

  test.each(ids.filter((id) => id.startsWith('concept-d-kansei-eye')))('%s: centring on the wordmark takes the iris’s centre, not the K outline’s', (id) => {
    const iris = labelOf(id)('iris');
    const centring = found(id).found.flatMap((s) => s.constraints.filter((c) => c.kind === 'centred'));
    expect(centring.length).toBeGreaterThan(0);
    for (const c of centring) {
      expect(c.kind === 'centred' && c.pieces?.length, 'named by the iris').toBeTruthy();
      for (const p of c.kind === 'centred' ? c.pieces! : []) expect(p.labels).toContain(iris);
    }
  });

  test.each(ids)(`%s: each suggestion accepted on its own, and all together (one of each conflicting pair), holds within ${SOLVED_EXACT} px`, (id) => {
    const doc = repaint(id);
    const fs = found(id).found;
    for (const set of [...fs.map((s) => [s]), together(fs)]) {
      const s = solveAndStack(doc, set);
      expect(misses(id, s, set), set.map((a) => a.id).join(' + ')).toEqual([]);
    }
  });

  test('concept-a-lotus: with its mirrored paints accepted, on their own and with all its suggestions, every shape the colour target judges still meets it, the glow drawn', async () => {
    const id = 'concept-a-lotus';
    const doc = repaint(id);
    const fs = found(id).found;
    const paints = fs.filter((s) => s.kind === 'paint');
    expect(paints.length).toBe(5);
    const judged = colorJudgedLabels(doc, separation(id).manifest);
    for (const set of [paints, together(fs)]) {
      const { repainted } = await measureRepaint(solveAndStack(doc, set).stacked, judged, rasterizer);
      for (const sh of repainted.shapes.filter((r) => r.colorJudged)) {
        expect(sh.colorPass, `${set.map((a) => a.id).join(' + ')}: shape ${sh.labelId} ${sh.color ? `${sh.color.mean.toFixed(2)} / ${sh.color.p95.toFixed(2)}` : 'nothing compared'}`).toBe(true);
      }
    }
  });

  test.each(ids)('%s: accepting the second of two conflicting suggestions stops, saying why', (id) => {
    const doc = repaint(id);
    const fs = found(id).found;
    for (const a of fs) {
      for (const bid of a.conflicts) {
        const b = fs.find((s) => s.id === bid)!;
        expect(b.conflicts, `${b.id} conflicts with ${a.id} both ways`).toContain(a.id);
        expect(() => acceptSuggestion(acceptSuggestion(doc, a), b)).toThrow(SolveError);
      }
    }
  });

  test.each(ids)('%s: with a suggestion accepted, the same suggestions are found', (id) => {
    const fs = found(id).found;
    const accepted = acceptSuggestion(repaint(id), fs[0]!);
    expect(findSuggestions(accepted)).toEqual(fs);
  });

  test.each(ids)('%s: finding the suggestions takes no longer than separating', (id) => {
    const { step, separating } = fastestRuns(id, found(id).ms, () => timed(() => findSuggestions(repaint(id))));
    expect(step).toBeLessThanOrEqual(SOLVE_TIME_SHARE * separating);
  });
});

