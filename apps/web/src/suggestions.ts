// The Suggestions panel's list (upliftsecurity/logo-rewind#7): every
// suggestion found on a version, grouped by kind in the order found and
// numbered once for the version, so a conflict can name the suggestion it is
// with; each open or accepted, and an open one blocked while one it conflicts
// with is accepted. What is found doesn't depend on what is accepted, so the
// numbers stay as they are when one is accepted or reverted.
import type { AcceptedSuggestion, JsonValue, Suggestion, SuggestionKind } from '@logo-rewind/engine';
import type { SuggestionList } from './protocol.ts';

/** Each kind's heading in the panel. */
export const KIND_NAMES: Record<SuggestionKind, string> = {
  symmetry: 'Symmetry',
  sizes: 'Equal sizes',
  lines: 'Lines',
  round: 'Circles and ellipses',
  placement: 'Placement',
  'missing-gap': 'Missing gaps',
  paint: 'Mirrored paint',
};

export interface SuggestionRow {
  suggestion: Suggestion;
  /** Its number in the list, from 1. */
  number: number;
  accepted: boolean;
  /** The numbers of the suggestions it conflicts with, in order. */
  conflicts: number[];
  /** Those of them accepted: while any is, this one can't be. */
  blockedBy: number[];
}

export interface SuggestionGroup {
  kind: SuggestionKind;
  name: string;
  rows: SuggestionRow[];
}

export interface SuggestionRows {
  /** The suggestions found, by kind, in the order found. */
  groups: SuggestionGroup[];
  /** Suggestions the version has accepted that aren't among those found. */
  others: AcceptedSuggestion[];
}

/** A version's suggestions as the panel lists them; see the top of this file. */
export function suggestionRows({ found, accepted }: SuggestionList): SuggestionRows {
  const ids = new Set(accepted.map((a) => a.id));
  const number = new Map(found.map((s, i) => [s.id, i + 1]));
  const numbers = (list: readonly string[]) => list.flatMap((id) => (number.has(id) ? [number.get(id)!] : [])).sort((a, b) => a - b);
  const groups: SuggestionGroup[] = [];
  found.forEach((suggestion, i) => {
    let group = groups.at(-1);
    if (group?.kind !== suggestion.kind) groups.push((group = { kind: suggestion.kind, name: KIND_NAMES[suggestion.kind], rows: [] }));
    group.rows.push({
      suggestion,
      number: i + 1,
      accepted: ids.has(suggestion.id),
      conflicts: numbers(suggestion.conflicts),
      blockedBy: numbers(suggestion.conflicts.filter((id) => ids.has(id))),
    });
  });
  return { groups, others: accepted.filter((a) => !number.has(a.id)) };
}

const and = new Intl.ListFormat('en', { type: 'conjunction' });
const listed = (numbers: readonly number[]) => and.format(numbers.map(String));

/** What a row says about its conflicts: none, those it has, or which accepted one stops it being accepted. Empty for an accepted row. */
export function conflictLine(row: SuggestionRow): string {
  if (row.accepted || !row.conflicts.length) return '';
  if (row.blockedBy.length) {
    const one = row.blockedBy.length === 1;
    return `Conflicts with ${listed(row.blockedBy)}, which ${one ? 'is' : 'are'} accepted: revert ${one ? 'it' : 'them'} to accept this one.`;
  }
  return `Conflicts with ${listed(row.conflicts)}.`;
}

/** What a suggestion holds once accepted: what the `accept-suggestion` step is given, and what a preview solves with. */
export function acceptedPart({ id, label, constraints }: AcceptedSuggestion): AcceptedSuggestion {
  return { id, label, constraints };
}

/** The `accept-suggestion` step's params. */
export function acceptParams(suggestion: AcceptedSuggestion): JsonValue {
  return { suggestion: acceptedPart(suggestion) } as unknown as JsonValue;
}

/** The `revert-suggestion` step's params. */
export function revertParams({ id, label }: AcceptedSuggestion): JsonValue {
  return { id, label };
}
