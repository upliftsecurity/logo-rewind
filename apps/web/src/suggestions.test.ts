import { expect, test } from 'vitest';
import type { Constraint, Suggestion, SuggestionKind } from '@logo-rewind/engine';
import { acceptParams, acceptedPart, conflictLine, revertParams, suggestionRows } from './suggestions.ts';

const line: Constraint = { kind: 'direction', angle: 90, pieces: [{ labels: [0, 3], at: { x: 10, y: 20 } }] } as unknown as Constraint;

const suggestion = (id: string, kind: SuggestionKind, conflicts: string[] = []): Suggestion => ({
  id,
  label: `Made ${id}`,
  constraints: [line],
  kind,
  description: `Make ${id}?`,
  shapes: [3],
  off: 1,
  conflicts,
});

/** Two symmetries, a line conflicting with the first, a width, and a line conflicting with both the first and the width. */
const found = [
  suggestion('mirror-v-1-2', 'symmetry', ['direction-90', 'line-2']),
  suggestion('symmetric-v-3', 'symmetry'),
  suggestion('band-1', 'sizes', ['line-2']),
  suggestion('direction-90', 'lines', ['mirror-v-1-2']),
  suggestion('line-2', 'lines', ['band-1', 'mirror-v-1-2']),
];

test('suggestions are numbered in the order found and grouped by kind, each group under its heading', () => {
  const { groups, others } = suggestionRows({ found, accepted: [] });
  expect(groups.map((g) => [g.name, g.rows.map((r) => [r.number, r.suggestion.id])])).toEqual([
    ['Symmetry', [[1, 'mirror-v-1-2'], [2, 'symmetric-v-3']]],
    ['Equal sizes', [[3, 'band-1']]],
    ['Lines', [[4, 'direction-90'], [5, 'line-2']]],
  ]);
  expect(others).toEqual([]);
});

test('conflicts are named by number; with none accepted, nothing is blocked', () => {
  const rows = suggestionRows({ found, accepted: [] }).groups.flatMap((g) => g.rows);
  expect(rows.map((r) => [r.conflicts, r.blockedBy, r.accepted])).toEqual([
    [[4, 5], [], false],
    [[], [], false],
    [[5], [], false],
    [[1], [], false],
    [[1, 3], [], false],
  ]);
  expect(rows.map(conflictLine)).toEqual(['Conflicts with 4 and 5.', '', 'Conflicts with 5.', 'Conflicts with 1.', 'Conflicts with 1 and 3.']);
});

test('an accepted suggestion is marked so, and those it conflicts with are blocked until it is reverted', () => {
  const rows = suggestionRows({ found, accepted: [acceptedPart(found[0]!)] }).groups.flatMap((g) => g.rows);
  expect(rows.map((r) => [r.accepted, r.blockedBy])).toEqual([
    [true, []],
    [false, []],
    [false, []],
    [false, [1]],
    [false, [1]],
  ]);
  expect(rows.map(conflictLine)).toEqual([
    '',
    '',
    'Conflicts with 5.',
    'Conflicts with 1, which is accepted: revert it to accept this one.',
    'Conflicts with 1, which is accepted: revert it to accept this one.',
  ]);
  const both = suggestionRows({ found, accepted: [acceptedPart(found[0]!), acceptedPart(found[2]!)] }).groups.flatMap((g) => g.rows);
  expect(conflictLine(both[4]!)).toBe('Conflicts with 1 and 3, which are accepted: revert them to accept this one.');
});

test('an accepted suggestion that isn’t among those found is listed apart, to revert', () => {
  const gone = { id: 'gap-1', label: 'Made a gap', constraints: [line] };
  const { groups, others } = suggestionRows({ found, accepted: [gone, acceptedPart(found[1]!)] });
  expect(others).toEqual([gone]);
  expect(groups[0]!.rows.map((r) => r.accepted)).toEqual([false, true]);
});

test('the steps are given only what the suggestion holds once accepted', () => {
  expect(acceptParams(found[0]!)).toEqual({ suggestion: { id: 'mirror-v-1-2', label: 'Made mirror-v-1-2', constraints: [line] } });
  expect(revertParams(found[0]!)).toEqual({ id: 'mirror-v-1-2', label: 'Made mirror-v-1-2' });
});
