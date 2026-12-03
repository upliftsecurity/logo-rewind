import { expect, test } from 'vitest';
import { historyRows, madeBy } from './history-tree.ts';

const v = (version: string, input: string | null, kind = 'test') => ({ version, input, kind, label: version });

test('each version is followed by its branches, indented, then by the line it is on', () => {
  // a → b → c; from b, d → e; from b again, f; from a, g.
  const rows = historyRows([v('a', null), v('b', 'a'), v('c', 'b'), v('d', 'b'), v('e', 'd'), v('f', 'b'), v('g', 'a')]);
  expect(rows.map((r) => `${'  '.repeat(r.depth)}${r.branch ? '↳' : ''}${r.version}`)).toEqual([
    'a',
    '  ↳g',
    'b',
    '  ↳d',
    '  e',
    '  ↳f',
    'c',
  ]);
});

test('a long line of steps', () => {
  const versions = [v('0', null), ...Array.from({ length: 5000 }, (_, i) => v(String(i + 1), String(i)))];
  const rows = historyRows(versions);
  expect(rows).toHaveLength(5001);
  expect(rows.every((r) => r.depth === 0)).toBe(true);
});

test('whether a step of a kind made a version or one it was made from', () => {
  // open → trace → fit → flag; from trace, a second fit; from open, a trace.
  const versions = [v('a', null, 'open'), v('b', 'a', 'trace'), v('c', 'b', 'fit'), v('d', 'c', 'flag-lettering'), v('e', 'b', 'fit'), v('f', 'a', 'trace')];
  expect(['a', 'b', 'c', 'd', 'e', 'f'].filter((x) => madeBy(versions, x, 'fit'))).toEqual(['c', 'd', 'e']);
  expect(madeBy(versions, 'missing', 'fit')).toBe(false);
});
