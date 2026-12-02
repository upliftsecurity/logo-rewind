// The history panel: every version of the open logo, Back and Forward, and a
// note when history won't survive a reload.
import type { VersionId } from '@logo-rewind/engine';
import { historyRows } from './history-tree.ts';
import { KEY_NAMES, type Platform } from './keys.ts';
import type { History } from './protocol.ts';
import { savingNote } from './saving-note.ts';

export interface HistoryPanelProps {
  history: History;
  platform: Platform;
  onGo: (version: VersionId) => void;
  onBack: () => void;
  onForward: () => void;
}

export function HistoryPanel({ history, platform, onGo, onBack, onForward }: HistoryPanelProps) {
  const keys = KEY_NAMES[platform];
  const note = savingNote(history.saving);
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
