// The history panel: every version of the open logo, Back and Forward, and a
// note when history won't survive a reload.
import type { VersionId } from '@logo-rewind/engine';
import { historyRows } from './history-tree.ts';
import { KEY_NAMES, type Platform } from './keys.ts';
import type { History, Saving } from './protocol.ts';

export interface HistoryPanelProps {
  history: History;
  platform: Platform;
  onGo: (version: VersionId) => void;
  onBack: () => void;
  onForward: () => void;
}

/** Why history won't survive a reload, in the visitor's words; null while it is being kept. */
export function savingNote(saving: Saving): string | null {
  if (saving.saved) return null;
  switch (saving.why) {
    case 'unavailable':
      return 'History won’t survive a reload: this browser isn’t letting the page store anything, as happens in some private windows.';
    case 'full':
      return 'History from here on won’t survive a reload: the browser has no more room for this site. A reload goes back to the last version kept.';
    case 'refused':
      return 'History from here on won’t survive a reload: the browser refused to store it. A reload goes back to the last version kept.';
  }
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
