// The Suggestions panel (upliftsecurity/logo-rewind#7), on a repainted
// version: the fixes a designer would make, open and accepted, by kind,
// found once the visitor asks. Choosing an open one previews it in the main
// view; Accept and Revert each run a step, so each makes a version.
import { useMemo } from 'preact/hooks';
import type { AcceptedSuggestion, Suggestion } from '@logo-rewind/engine';
import type { SuggestionList } from './protocol.ts';
import { conflictLine, suggestionRows, type SuggestionRow } from './suggestions.ts';

/** Where the version's suggestions are: not asked for yet, being found, found, or not, and why. */
export type SuggestionsState = { kind: 'idle' } | { kind: 'finding' } | { kind: 'listed'; list: SuggestionList } | { kind: 'error'; message: string };

export interface SuggestionsPanelProps {
  /** The version the state is for. */
  version: string;
  state: SuggestionsState;
  /** The suggestion previewed, by id, or null. */
  previewing: string | null;
  /** Whether a request is out: nothing new starts until it is answered. */
  busy: boolean;
  /** Finds them: for this version, and from then on for each repainted version of the logo shown. */
  onFind: () => void;
  onPreview: (id: string | null) => void;
  onAccept: (suggestion: Suggestion) => void;
  onRevert: (accepted: AcceptedSuggestion) => void;
}

export function SuggestionsPanel({ version, state, previewing, busy, onFind, onPreview, onAccept, onRevert }: SuggestionsPanelProps) {
  const rows = useMemo(() => (state.kind === 'listed' ? suggestionRows(state.list) : null), [state]);
  const count = rows ? rows.groups.reduce((n, g) => n + g.rows.length, 0) : 0;

  const row = (r: SuggestionRow) => {
    const { suggestion: s } = r;
    const conflicts = conflictLine(r);
    return (
      <li
        key={s.id}
        value={r.number}
        class={r.accepted ? 'suggestion accepted' : 'suggestion'}
        data-testid="suggestion"
        data-suggestion={s.id}
        data-kind={s.kind}
        data-number={r.number}
        data-accepted={String(r.accepted)}
      >
        {r.accepted ? (
          <p class="suggestion-text">
            <span class="accepted-mark">Accepted</span> <span data-testid="suggestion-text">{s.label}.</span>
          </p>
        ) : (
          <button
            type="button"
            class="suggestion-text"
            data-testid="suggestion-preview"
            aria-pressed={previewing === s.id}
            title={previewing === s.id ? 'Stop previewing it' : 'Preview it over the original image'}
            onClick={() => onPreview(previewing === s.id ? null : s.id)}
          >
            <span data-testid="suggestion-text">{s.description}</span>
          </button>
        )}
        {conflicts && (
          <p class={r.blockedBy.length ? 'conflicts blocked' : 'conflicts'} data-testid="suggestion-conflicts">
            {conflicts}
          </p>
        )}
        {r.accepted ? (
          <button type="button" data-testid="suggestion-revert" disabled={busy} title="Make a version without it" onClick={() => onRevert(s)}>
            Revert
          </button>
        ) : (
          <button
            type="button"
            data-testid="suggestion-accept"
            disabled={busy || r.blockedBy.length > 0}
            title="Make a version with it"
            onClick={() => onAccept(s)}
          >
            Accept
          </button>
        )}
      </li>
    );
  };

  return (
    <section class="suggestions" aria-label="Suggestions" data-testid="suggestions" data-version={version} data-state={state.kind}>
      <h2>Suggestions</h2>
      {state.kind === 'idle' && (
        <>
          <p class="hint">
            Find the fixes a designer would make, such as making mirror images exact, giving corners one radius or making lines vertical. Preview each, then accept it or
            skip it. Finding them can take a few seconds.
          </p>
          <button type="button" data-testid="find-suggestions" disabled={busy} onClick={onFind}>
            Find suggestions
          </button>
        </>
      )}
      {state.kind === 'finding' && (
        <p class="hint" data-testid="suggestions-finding">
          Looking for fixes a designer would make…
        </p>
      )}
      {state.kind === 'error' && (
        <p class="error" role="alert">
          {state.message}
        </p>
      )}
      {rows && count === 0 && rows.others.length === 0 && (
        <p class="hint" data-testid="suggestions-none">
          No suggestions for this logo.
        </p>
      )}
      {rows && count > 0 && (
        <p class="hint">
          Choose one to preview it over the original image. Accepting or reverting one makes a version, and two that conflict can’t both be accepted.
        </p>
      )}
      {rows?.groups.map((g) => (
        <div class="suggestion-group" key={g.kind} data-testid="suggestion-group" data-kind={g.kind}>
          <h3>{g.name}</h3>
          <ol>{g.rows.map(row)}</ol>
        </div>
      ))}
      {rows && rows.others.length > 0 && (
        <div class="suggestion-group" data-testid="suggestion-group" data-kind="other">
          <h3>Accepted, no longer found</h3>
          <ul>
            {rows.others.map((a) => (
              <li key={a.id} class="suggestion accepted" data-testid="suggestion" data-suggestion={a.id} data-accepted="true">
                <p class="suggestion-text">
                  <span class="accepted-mark">Accepted</span> <span data-testid="suggestion-text">{a.label}.</span>
                </p>
                <button type="button" data-testid="suggestion-revert" disabled={busy} title="Make a version without it" onClick={() => onRevert(a)}>
                  Revert
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
