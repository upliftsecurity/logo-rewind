// What the history panel says when history won't survive a reload.
import type { Saving } from './protocol.ts';

/** Why history won't survive a reload, in the visitor's words; null while it is being kept. */
export function savingNote(saving: Saving): string | null {
  if (saving.saved) return null;
  if (saving.why === 'unavailable') {
    return 'History won’t survive a reload: this browser isn’t letting the page store anything, as happens in some private windows.';
  }
  const why = saving.why === 'full' ? 'the browser has no more room for this site' : 'the browser refused to store it';
  return saving.kept
    ? `History from here on won’t survive a reload: ${why}. A reload goes back to the last version kept.`
    : `This logo’s history won’t survive a reload: ${why}. Nothing of it was kept, so a reload won’t bring it back.`;
}
