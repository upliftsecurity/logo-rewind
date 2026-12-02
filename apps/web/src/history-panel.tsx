// The history panel: every version of the open logo, Back and Forward, marks
// for comparing two versions, and a note when history won't survive a reload.
import type { VersionId } from '@logo-rewind/engine';
import { historyRows } from './history-tree.ts';
import { KEY_NAMES, type Platform } from './keys.ts';
import type { History } from './protocol.ts';
import { savingNote } from './saving-note.ts';

export interface HistoryPanelProps {
  history: History;
  platform: Platform;
  /** The size cap in bytes, for the note. */
  cap: number;
  /** The versions marked to compare, at most two. */
  marked: readonly VersionId[];
  onMark: (version: VersionId, marked: boolean) => void;
  onGo: (version: VersionId) => void;
  onBack: () => void;
  onForward: () => void;
}

export function HistoryPanel({ history, platform, cap, marked, onMark, onGo, onBack, onForward }: HistoryPanelProps) {
  const keys = KEY_NAMES[platform];
  const note = savingNote(history.saving, cap);
  return (
    <aside class="history" aria-label="History" data-testid="history">
      <h2>History</h2>
      {note && (
        <p class="note" role="status" data-testid="history-note" title={history.saving.saved ? undefined : history.saving.detail}>
          {note}
        </p>
      )}
      <div class="history-moves">
        <button type="button" data-testid="back" disabled={!history.back} title={`Back (${keys.back})`} onClick={onBack}>
          Back
        </button>
        <button type="button" data-testid="forward" disabled={!history.forward} title={`Forward (${keys.forward})`} onClick={onForward}>
          Forward
        </button>
      </div>
      {history.versions.length > 1 && <p class="hint">Mark two versions to compare them.</p>}
      <ol class="versions" data-testid="versions">
        {historyRows(history.versions).map((row) => {
          const current = row.version === history.current;
          return (
            <li
              key={row.version}
              aria-level={row.depth + 1}
              class={row.branch ? 'branch' : undefined}
              style={{ paddingInlineStart: `${row.depth * 1.25}rem` }}
              data-testid="version"
              data-version={row.version}
              data-depth={row.depth}
              data-current={String(current)}
            >
              {history.versions.length > 1 && (
                <input
                  type="checkbox"
                  class="mark"
                  data-testid="compare-mark"
                  aria-label={`Compare ${row.label}`}
                  checked={marked.includes(row.version)}
                  onChange={(e) => onMark(row.version, e.currentTarget.checked)}
                />
              )}
              <button type="button" aria-current={current ? 'true' : undefined} onClick={() => onGo(row.version)}>
                {row.label}
              </button>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
