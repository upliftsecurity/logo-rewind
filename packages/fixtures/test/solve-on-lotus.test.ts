// Accepting suggestions on the lotus (#7), checked as solved.ts says, and
// what the lotus alone shows: reverting a mirrored paint, and the shared
// frame holding a petal the first suggestion lengthens.
import { describe, expect, test } from 'vitest';
import { acceptSuggestion, revertSuggestion, sharedBoundarySites } from '@logo-rewind/engine';
import { HAND_SUGGESTIONS, framedTogether } from '../src/solve.ts';
import { SOLVE_FILES, acceptingSuggestionsOn, comparable, maxDiff, repaint, solved } from './solved.ts';

acceptingSuggestionsOn(SOLVE_FILES['solve-on-lotus']);

describe('accepting suggestions on the lotus', { timeout: 1_800_000 }, () => {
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
});
