// Back and Forward from the keyboard: ⌘Z and ⇧⌘Z on a Mac; Ctrl+Z,
// Ctrl+Shift+Z and Ctrl+Y elsewhere.

export type Platform = 'mac' | 'other';

interface PlatformHints {
  userAgentData?: { platform?: string };
  platform?: string;
}

/** Whether the page runs on a Mac (or an iPhone or iPad), from the browser's platform. */
export function detectPlatform(nav: PlatformHints): Platform {
  const name = nav.userAgentData?.platform || nav.platform || '';
  return /mac|iphone|ipad|ipod/i.test(name) ? 'mac' : 'other';
}

/** The keys' names, for the buttons' titles. */
export const KEY_NAMES: Record<Platform, { back: string; forward: string }> = {
  mac: { back: '⌘Z', forward: '⇧⌘Z' },
  other: { back: 'Ctrl+Z', forward: 'Ctrl+Shift+Z or Ctrl+Y' },
};

type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** Which way a key press goes through history, or null if it isn't one of the keys. */
export function historyKey(e: KeyPress, platform: Platform): 'back' | 'forward' | null {
  if (e.altKey) return null;
  const held = platform === 'mac' ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!held) return null;
  // The letter on the key, or where Z and Y are for a layout without Latin letters.
  const letter = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.code === 'KeyZ' ? 'z' : e.code === 'KeyY' ? 'y' : '';
  if (letter === 'z') return e.shiftKey ? 'forward' : 'back';
  if (letter === 'y' && platform === 'other' && !e.shiftKey) return 'forward';
  return null;
}

const NOT_TEXT = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']);

/** Whether a key press is meant for a text field: one that has focus keeps its own undo. */
export function inTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && !NOT_TEXT.has(target.type);
}
