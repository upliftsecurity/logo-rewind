// What the page says about keeping history: why it won't survive a reload,
// and the size cap.
import type { Saving } from './protocol.ts';

/** A size cap in the visitor's words, such as "250 MB". */
export function capSize(cap: number): string {
  return `${Number((cap / 1e6).toPrecision(3))} MB`;
}

/** Why history won't survive a reload, in the visitor's words; null while it is being kept. `cap` is the size cap in bytes. */
export function savingNote(saving: Saving, cap: number): string | null {
  if (saving.saved) return null;
  if (saving.why === 'unavailable') {
    return 'History won’t survive a reload: this browser isn’t letting the page store anything, as happens in some private windows.';
  }
  const why = {
    full: 'the browser has no more room for this site',
    refused: 'the browser refused to store it',
    cap: `this logo’s history would take more than the ${capSize(cap)} kept for history`,
    'cap-open': `the ${capSize(cap)} kept for history is taken by logos open in other tabs`,
  }[saving.why];
  return saving.kept
    ? `History from here on won’t survive a reload: ${why}. A reload goes back to the last version kept.`
    : `This logo’s history won’t survive a reload: ${why}. Nothing of it was kept, so a reload won’t bring it back.`;
}
