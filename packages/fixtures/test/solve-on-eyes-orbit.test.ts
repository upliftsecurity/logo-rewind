// Accepting suggestions on the eye, the transparent eye and the orbit
// (#7), checked as solved.ts says, and what the orbit alone shows: rings
// and bands kept round and without steps where solving moves them, an
// ellipse refused, and the seam frame round a missing gap.
import { describe, expect, test } from 'vitest';
import { solveAndStack, sharedBoundarySites, type AcceptedSuggestion, type Constraint, type LabelLayer, type Point } from '@logo-rewind/engine';
import { placementMiss } from '../src/placement.ts';
import { HAND_SUGGESTIONS, PARTED_NEAR, REFIT_TURN, SOLVED_EXACT, constraintMiss, framedTogether, handTogether, sharpestTurn, turnIntoCurve, withoutParted } from '../src/solve.ts';
import { SOLVE_FILES, acceptingSuggestionsOn, repaint, solved } from './solved.ts';

acceptingSuggestionsOn(SOLVE_FILES['solve-on-eyes-orbit']);

describe('accepting suggestions on the orbit', { timeout: 1_800_000 }, () => {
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
});
